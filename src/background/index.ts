import type {
  BgEventMessage,
  HookEventPayload,
  PanelCommand,
  TabWsSnapshot,
  WsConnection,
  WsFrame
} from "~types/ws"
import { extractProtocolMeta } from "~utils/protocol"

const MAX_FRAMES_PER_TAB = 1000

interface TabStore {
  paused: boolean
  preserveLog: boolean
  connections: Map<string, WsConnection>
  frames: WsFrame[]
  // Map of `${connectionId}:${refMsgId}` -> latest send frame for ACK latency pairing
  pendingRefSends: Map<string, WsFrame>
}

const tabStores = new Map<number, TabStore>()
const connectedPorts = new Map<number, Set<chrome.runtime.Port>>()
let frameCounter = 0

function getOrCreateStore(tabId: number): TabStore {
  let store = tabStores.get(tabId)
  if (!store) {
    store = {
      paused: false,
      preserveLog: false,
      connections: new Map(),
      frames: [],
      pendingRefSends: new Map()
    }
    tabStores.set(tabId, store)
  }
  return store
}

function buildSnapshot(tabId: number): TabWsSnapshot {
  const store = getOrCreateStore(tabId)
  return {
    tabId,
    paused: store.paused,
    preserveLog: store.preserveLog,
    connections: Array.from(store.connections.values()),
    frames: store.frames
  }
}

function broadcastToTab(tabId: number, message: BgEventMessage): void {
  const ports = connectedPorts.get(tabId)
  if (!ports) return
  for (const port of ports) {
    try {
      port.postMessage(message)
    } catch {
      ports.delete(port)
    }
  }
}

function updateBadge(tabId: number): void {
  const store = tabStores.get(tabId)
  if (!store) {
    void chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {})
    return
  }

  let openCount = 0
  for (const conn of store.connections.values()) {
    if (conn.status === "open") openCount++
  }

  const totalFrames = store.frames.length
  const text =
    openCount > 0
      ? String(openCount)
      : totalFrames > 0
        ? String(Math.min(totalFrames, 999))
        : ""
  const color = openCount > 0 ? "#16a34a" : "#64748b"

  void chrome.action.setBadgeText({ tabId, text }).catch(() => {})
  void chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {})
}

function appendFrame(tabId: number, store: TabStore, frame: WsFrame): WsFrame | undefined {
  let updatedPairedFrame: WsFrame | undefined

  if (frame.direction === "send" && frame.refMsgId) {
    const key = `${frame.connectionId}:${frame.refMsgId}`
    store.pendingRefSends.set(key, frame)
  } else if (frame.direction === "receive" && frame.refMsgId) {
    const key = `${frame.connectionId}:${frame.refMsgId}`
    const sendFrame = store.pendingRefSends.get(key)
    if (sendFrame) {
      const latency = Math.max(0, frame.timestamp - sendFrame.timestamp)
      frame.ackLatencyMs = latency
      frame.pairedFrameId = sendFrame.id
      sendFrame.ackLatencyMs = latency
      sendFrame.pairedFrameId = frame.id
      updatedPairedFrame = sendFrame
    }
  }

  store.frames.push(frame)
  if (store.frames.length > MAX_FRAMES_PER_TAB) {
    store.frames.splice(0, store.frames.length - MAX_FRAMES_PER_TAB)
  }

  return updatedPairedFrame
}

function handleHookEvent(tabId: number, event: HookEventPayload): void {
  const store = getOrCreateStore(tabId)

  let conn = store.connections.get(event.connectionId)
  if (!conn) {
    // Ignore orphan close/error events from connections already cleared on reload
    if (event.kind === "close" || event.kind === "error") {
      return
    }
    conn = {
      id: event.connectionId,
      tabId,
      url: event.url,
      protocols: event.kind === "connect" ? event.protocols : [],
      status: "connecting",
      createdAt: event.timestamp,
      sentCount: 0,
      receivedCount: 0,
      totalBytes: 0
    }
    store.connections.set(event.connectionId, conn)
  }

  if (event.kind === "connect") {
    conn.status = "connecting"
    conn.protocols = event.protocols
    broadcastToTab(tabId, { type: "CONNECTION_UPDATE", connection: { ...conn } })
    updateBadge(tabId)
    return
  }

  if (event.kind === "open") {
    conn.status = "open"
    conn.url = event.url || conn.url
    broadcastToTab(tabId, { type: "CONNECTION_UPDATE", connection: { ...conn } })
    if (!store.paused) {
      const frame: WsFrame = {
        id: `f_${Date.now().toString(36)}_${++frameCounter}`,
        connectionId: event.connectionId,
        tabId,
        url: conn.url,
        direction: "system",
        timestamp: event.timestamp,
        payloadType: "event",
        rawData: JSON.stringify({ event: "OPEN", url: conn.url }),
        size: 0,
        msgType: "WS_OPEN",
        summary: `Connected → ${conn.url}`
      }
      appendFrame(tabId, store, frame)
      broadcastToTab(tabId, { type: "FRAME_ADDED", frame })
    }
    updateBadge(tabId)
    return
  }

  if (event.kind === "close") {
    conn.status = "closed"
    conn.closedAt = event.timestamp
    conn.closeCode = event.code
    conn.closeReason = event.reason
    broadcastToTab(tabId, { type: "CONNECTION_UPDATE", connection: { ...conn } })
    if (!store.paused) {
      const frame: WsFrame = {
        id: `f_${Date.now().toString(36)}_${++frameCounter}`,
        connectionId: event.connectionId,
        tabId,
        url: conn.url,
        direction: "system",
        timestamp: event.timestamp,
        payloadType: "event",
        rawData: JSON.stringify({
          event: "CLOSE",
          code: event.code,
          reason: event.reason,
          wasClean: event.wasClean
        }),
        size: 0,
        msgType: "WS_CLOSE",
        summary: `Closed (code=${event.code}${event.reason ? `, ${event.reason}` : ""})`
      }
      appendFrame(tabId, store, frame)
      broadcastToTab(tabId, { type: "FRAME_ADDED", frame })
    }
    updateBadge(tabId)
    return
  }

  if (event.kind === "error") {
    conn.status = "error"
    broadcastToTab(tabId, { type: "CONNECTION_UPDATE", connection: { ...conn } })
    if (!store.paused) {
      const frame: WsFrame = {
        id: `f_${Date.now().toString(36)}_${++frameCounter}`,
        connectionId: event.connectionId,
        tabId,
        url: conn.url,
        direction: "system",
        timestamp: event.timestamp,
        payloadType: "event",
        rawData: JSON.stringify({ event: "ERROR", url: conn.url }),
        size: 0,
        msgType: "WS_ERROR",
        summary: `WebSocket Error (${conn.url})`
      }
      appendFrame(tabId, store, frame)
      broadcastToTab(tabId, { type: "FRAME_ADDED", frame })
    }
    updateBadge(tabId)
    return
  }

  // send / receive
  if (event.kind === "send") {
    conn.sentCount += 1
  } else {
    conn.receivedCount += 1
  }
  conn.totalBytes += event.size
  if (conn.status === "connecting") {
    conn.status = "open"
  }
  broadcastToTab(tabId, { type: "CONNECTION_UPDATE", connection: { ...conn } })

  if (store.paused) {
    updateBadge(tabId)
    return
  }

  const meta =
    event.payloadType === "text"
      ? extractProtocolMeta(event.rawData)
      : { summary: event.rawData }

  const frame: WsFrame = {
    id: `f_${Date.now().toString(36)}_${++frameCounter}`,
    connectionId: event.connectionId,
    tabId,
    url: conn.url,
    direction: event.kind,
    timestamp: event.timestamp,
    payloadType: event.payloadType,
    rawData: event.rawData,
    size: event.size,
    msgType: meta.msgType,
    refMsgId: meta.refMsgId,
    seq: meta.seq,
    summary: meta.summary
  }

  const updatedPairedFrame = appendFrame(tabId, store, frame)
  broadcastToTab(tabId, {
    type: "FRAME_ADDED",
    frame,
    updatedPairedFrame: updatedPairedFrame ? { ...updatedPairedFrame } : undefined
  })
  updateBadge(tabId)
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "WS_HOOK_EVENT") {
    const tabId = sender.tab?.id
    if (typeof tabId === "number") {
      handleHookEvent(tabId, message.payload as HookEventPayload)
    }
    return false
  }

  const cmd = message as PanelCommand | undefined
  if (!cmd || typeof cmd !== "object") return false

  if (cmd.type === "GET_SNAPSHOT") {
    sendResponse(buildSnapshot(cmd.tabId))
    return false
  }

  if (cmd.type === "CLEAR_TAB") {
    const store = getOrCreateStore(cmd.tabId)
    store.frames = []
    store.pendingRefSends.clear()
    for (const [id, conn] of store.connections.entries()) {
      if (conn.status === "closed" || conn.status === "error") {
        store.connections.delete(id)
      } else {
        conn.sentCount = 0
        conn.receivedCount = 0
        conn.totalBytes = 0
      }
    }
    broadcastToTab(cmd.tabId, {
      type: "SNAPSHOT",
      snapshot: buildSnapshot(cmd.tabId)
    })
    updateBadge(cmd.tabId)
    sendResponse({ ok: true })
    return false
  }

  if (cmd.type === "SET_PAUSED") {
    const store = getOrCreateStore(cmd.tabId)
    store.paused = cmd.paused
    broadcastToTab(cmd.tabId, {
      type: "PAUSED_CHANGED",
      tabId: cmd.tabId,
      paused: cmd.paused
    })
    sendResponse({ ok: true })
    return false
  }

  if (cmd.type === "SET_PRESERVE_LOG") {
    const store = getOrCreateStore(cmd.tabId)
    store.preserveLog = cmd.preserveLog
    broadcastToTab(cmd.tabId, {
      type: "PRESERVE_LOG_CHANGED",
      tabId: cmd.tabId,
      preserveLog: cmd.preserveLog
    })
    sendResponse({ ok: true })
    return false
  }

  if (cmd.type === "REPLAY_SEND") {
    chrome.tabs.sendMessage(
      cmd.tabId,
      {
        type: "REPLAY_SEND",
        connectionId: cmd.connectionId,
        data: cmd.data
      },
      (response) => {
        if (chrome.runtime.lastError) {
          sendResponse({
            ok: false,
            error: chrome.runtime.lastError.message
          })
          return
        }
        sendResponse(response ?? { ok: false, error: "No response from tab." })
      }
    )
    return true
  }

  return false
})

chrome.runtime.onConnect.addListener((port) => {
  const match = /^(?:devtools-panel|popup)-(\d+)$/.exec(port.name)
  if (!match) return

  const tabId = Number(match[1])
  let ports = connectedPorts.get(tabId)
  if (!ports) {
    ports = new Set()
    connectedPorts.set(tabId, ports)
  }
  ports.add(port)

  port.postMessage({
    type: "SNAPSHOT",
    snapshot: buildSnapshot(tabId)
  } satisfies BgEventMessage)

  port.onDisconnect.addListener(() => {
    const set = connectedPorts.get(tabId)
    if (set) {
      set.delete(port)
      if (set.size === 0) {
        connectedPorts.delete(tabId)
      }
    }
  })
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== "loading") return
  const store = tabStores.get(tabId)
  if (!store || store.preserveLog) return

  store.connections.clear()
  store.frames = []
  store.pendingRefSends.clear()
  broadcastToTab(tabId, {
    type: "SNAPSHOT",
    snapshot: buildSnapshot(tabId)
  })
  updateBadge(tabId)
})

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStores.delete(tabId)
  connectedPorts.delete(tabId)
})
