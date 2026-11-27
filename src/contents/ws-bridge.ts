import type { PlasmoCSConfig } from "plasmo"

import {
  BRIDGE_CHANNEL,
  type BridgeReplayResultMessage,
  type BridgeToPageMessage,
  type PageToBridgeMessage
} from "~types/ws"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  run_at: "document_start",
  all_frames: true
}

const pendingReplays = new Map<
  string,
  (result: { ok: boolean; error?: string }) => void
>()

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window) return
  const data = event.data as
    | PageToBridgeMessage
    | BridgeReplayResultMessage
    | undefined

  if (!data || data.channel !== BRIDGE_CHANNEL) return

  if (data.source === "page") {
    try {
      chrome.runtime.sendMessage(
        { type: "WS_HOOK_EVENT", payload: data.payload },
        () => {
          // Consume lastError silently if background is waking up or context invalidated
          void chrome.runtime.lastError
        }
      )
    } catch {
      // Extension context may be invalidated after reload
    }
    return
  }

  if (data.source === "page-replay-result") {
    const resolver = pendingReplays.get(data.requestId)
    if (resolver) {
      pendingReplays.delete(data.requestId)
      resolver({ ok: data.ok, error: data.error })
    }
  }
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "REPLAY_SEND") {
    const requestId = `replay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const timeout = setTimeout(() => {
      if (pendingReplays.has(requestId)) {
        pendingReplays.delete(requestId)
        sendResponse({ ok: false, error: "Replay timeout (no response from page)." })
      }
    }, 3000)

    pendingReplays.set(requestId, (result) => {
      clearTimeout(timeout)
      sendResponse(result)
    })

    const forward: BridgeToPageMessage = {
      channel: BRIDGE_CHANNEL,
      source: "extension",
      action: "REPLAY_SEND",
      connectionId: message.connectionId,
      data: message.data,
      requestId
    }
    window.postMessage(forward, "*")
    return true
  }
  return false
})
