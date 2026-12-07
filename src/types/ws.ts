export const BRIDGE_CHANNEL = "__WS_INSPECTOR_BRIDGE__"

export type WsConnectionStatus =
  | "connecting"
  | "open"
  | "closing"
  | "closed"
  | "error"

export type WsDirection = "send" | "receive" | "system"

export type WsPayloadType = "text" | "binary" | "event"

export interface WsConnection {
  id: string
  tabId: number
  url: string
  protocols: string[]
  status: WsConnectionStatus
  createdAt: number
  closedAt?: number
  closeCode?: number
  closeReason?: string
  sentCount: number
  receivedCount: number
  totalBytes: number
}

export interface WsFrame {
  id: string
  connectionId: string
  tabId: number
  url: string
  direction: WsDirection
  timestamp: number
  payloadType: WsPayloadType
  rawData: string
  size: number
  msgType?: string
  refMsgId?: string
  seq?: string
  ackLatencyMs?: number
  pairedFrameId?: string
  summary?: string
}

export interface TabWsSnapshot {
  tabId: number
  paused: boolean
  preserveLog: boolean
  connections: WsConnection[]
  frames: WsFrame[]
}

export type HookEventPayload =
  | {
      kind: "connect"
      connectionId: string
      url: string
      protocols: string[]
      timestamp: number
    }
  | {
      kind: "open"
      connectionId: string
      url: string
      timestamp: number
    }
  | {
      kind: "send" | "receive"
      connectionId: string
      url: string
      payloadType: WsPayloadType
      rawData: string
      size: number
      timestamp: number
    }
  | {
      kind: "close"
      connectionId: string
      url: string
      code: number
      reason: string
      wasClean: boolean
      timestamp: number
    }
  | {
      kind: "error"
      connectionId: string
      url: string
      timestamp: number
    }

export interface PageToBridgeMessage {
  channel: typeof BRIDGE_CHANNEL
  source: "page"
  payload: HookEventPayload
}

export interface BridgeToPageMessage {
  channel: typeof BRIDGE_CHANNEL
  source: "extension"
  action: "REPLAY_SEND"
  connectionId: string
  data: string
  requestId: string
}

export interface BridgeReplayResultMessage {
  channel: typeof BRIDGE_CHANNEL
  source: "page-replay-result"
  requestId: string
  ok: boolean
  error?: string
}

export type PanelCommand =
  | { type: "GET_SNAPSHOT"; tabId: number }
  | { type: "CLEAR_TAB"; tabId: number }
  | { type: "SET_PAUSED"; tabId: number; paused: boolean }
  | { type: "SET_PRESERVE_LOG"; tabId: number; preserveLog: boolean }
  | {
      type: "REPLAY_SEND"
      tabId: number
      connectionId: string
      data: string
    }

export type BgEventMessage =
  | { type: "SNAPSHOT"; snapshot: TabWsSnapshot }
  | { type: "CONNECTION_UPDATE"; connection: WsConnection }
  | { type: "FRAME_ADDED"; frame: WsFrame; updatedPairedFrame?: WsFrame }
  | { type: "CLEARED"; tabId: number }
  | { type: "PAUSED_CHANGED"; tabId: number; paused: boolean }
  | { type: "PRESERVE_LOG_CHANGED"; tabId: number; preserveLog: boolean }
