import type { PlasmoCSConfig } from "plasmo"

import {
  BRIDGE_CHANNEL,
  type BridgeReplayResultMessage,
  type BridgeToPageMessage,
  type HookEventPayload,
  type PageToBridgeMessage,
  type WsPayloadType
} from "~types/ws"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  run_at: "document_start",
  world: "MAIN",
  all_frames: true
}

const INSTALLED_FLAG = "__WS_INSPECTOR_HOOK_INSTALLED__"

function formatBinaryPreview(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer)
  const previewLen = Math.min(bytes.length, 64)
  const hexParts: string[] = []
  for (let i = 0; i < previewLen; i++) {
    hexParts.push(bytes[i].toString(16).padStart(2, "0"))
  }
  const suffix = bytes.length > previewLen ? ` … (+${bytes.length - previewLen} bytes)` : ""
  return `[Binary ${bytes.length} bytes] ${hexParts.join(" ")}${suffix}`
}

function serializePayload(
  data: unknown,
  onReady: (payloadType: WsPayloadType, rawData: string, size: number) => void
): void {
  try {
    if (typeof data === "string") {
      const size = new Blob([data]).size
      onReady("text", data, size)
      return
    }
    if (data instanceof ArrayBuffer) {
      onReady("binary", formatBinaryPreview(data), data.byteLength)
      return
    }
    if (ArrayBuffer.isView(data)) {
      const slice = data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      )
      onReady("binary", formatBinaryPreview(slice), data.byteLength)
      return
    }
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      const size = data.size
      data
        .arrayBuffer()
        .then((buf) => {
          onReady("binary", formatBinaryPreview(buf), size)
        })
        .catch(() => {
          onReady("binary", `[Blob ${size} bytes]`, size)
        })
      return
    }
    const text = String(data)
    onReady("text", text, text.length)
  } catch {
    onReady("text", "[Unserializable payload]", 0)
  }
}

function postToBridge(payload: HookEventPayload): void {
  try {
    const msg: PageToBridgeMessage = {
      channel: BRIDGE_CHANNEL,
      source: "page",
      payload
    }
    window.postMessage(msg, "*")
  } catch {
    // Ignore cross-origin or teardown errors
  }
}

function installWebSocketHook(): void {
  const win = window as unknown as Record<string, unknown>
  if (win[INSTALLED_FLAG]) return
  const NativeWebSocket = window.WebSocket
  if (!NativeWebSocket) return

  win[INSTALLED_FLAG] = true

  let seq = 0
  const activeSockets = new Map<string, WebSocket>()

  const PatchedWebSocket = function (
    this: unknown,
    url: string | URL,
    protocols?: string | string[]
  ): WebSocket {
    const ws =
      protocols !== undefined
        ? new NativeWebSocket(url, protocols)
        : new NativeWebSocket(url)

    const connectionId = `ws_${Date.now().toString(36)}_${++seq}`
    const urlStr = typeof url === "string" ? url : url.toString()
    const protocolList =
      typeof protocols === "string"
        ? [protocols]
        : Array.isArray(protocols)
          ? protocols
          : []

    activeSockets.set(connectionId, ws)

    postToBridge({
      kind: "connect",
      connectionId,
      url: urlStr,
      protocols: protocolList,
      timestamp: Date.now()
    })

    ws.addEventListener("open", () => {
      postToBridge({
        kind: "open",
        connectionId,
        url: ws.url || urlStr,
        timestamp: Date.now()
      })
    })

    ws.addEventListener("message", (event: MessageEvent) => {
      const ts = Date.now()
      serializePayload(event.data, (payloadType, rawData, size) => {
        postToBridge({
          kind: "receive",
          connectionId,
          url: ws.url || urlStr,
          payloadType,
          rawData,
          size,
          timestamp: ts
        })
      })
    })

    ws.addEventListener("error", () => {
      postToBridge({
        kind: "error",
        connectionId,
        url: ws.url || urlStr,
        timestamp: Date.now()
      })
    })

    ws.addEventListener("close", (event: CloseEvent) => {
      activeSockets.delete(connectionId)
      postToBridge({
        kind: "close",
        connectionId,
        url: ws.url || urlStr,
        code: event.code,
        reason: event.reason || "",
        wasClean: event.wasClean,
        timestamp: Date.now()
      })
    })

    const originalSend = ws.send.bind(ws)
    ws.send = function (
      data: string | ArrayBufferLike | Blob | ArrayBufferView
    ): void {
      const ts = Date.now()
      serializePayload(data, (payloadType, rawData, size) => {
        postToBridge({
          kind: "send",
          connectionId,
          url: ws.url || urlStr,
          payloadType,
          rawData,
          size,
          timestamp: ts
        })
      })
      return originalSend(data)
    }

    return ws
  } as unknown as typeof WebSocket

  PatchedWebSocket.prototype = NativeWebSocket.prototype
  Object.setPrototypeOf(PatchedWebSocket, NativeWebSocket)

  Object.defineProperties(PatchedWebSocket, {
    CONNECTING: { value: NativeWebSocket.CONNECTING },
    OPEN: { value: NativeWebSocket.OPEN },
    CLOSING: { value: NativeWebSocket.CLOSING },
    CLOSED: { value: NativeWebSocket.CLOSED }
  })

  window.WebSocket = PatchedWebSocket

  // Listen for manual replay/send commands from DevTools panel
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window) return
    const msg = event.data as BridgeToPageMessage | undefined
    if (
      !msg ||
      msg.channel !== BRIDGE_CHANNEL ||
      msg.source !== "extension" ||
      msg.action !== "REPLAY_SEND"
    ) {
      return
    }

    const sendResult = (ok: boolean, error?: string) => {
      const reply: BridgeReplayResultMessage = {
        channel: BRIDGE_CHANNEL,
        source: "page-replay-result",
        requestId: msg.requestId,
        ok,
        error
      }
      window.postMessage(reply, "*")
    }

    const ws = activeSockets.get(msg.connectionId)
    if (!ws) {
      sendResult(false, "WebSocket instance not found or already closed.")
      return
    }
    if (ws.readyState !== NativeWebSocket.OPEN) {
      sendResult(false, `WebSocket is not OPEN (readyState=${ws.readyState}).`)
      return
    }
    try {
      ws.send(msg.data)
      sendResult(true)
    } catch (err) {
      sendResult(false, err instanceof Error ? err.message : String(err))
    }
  })
}

installWebSocketHook()
