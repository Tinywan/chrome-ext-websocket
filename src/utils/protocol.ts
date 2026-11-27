export interface ProtocolMeta {
  msgType?: string
  refMsgId?: string
  seq?: string
  summary: string
}

export interface ParseOptions {
  unpackNestedJson: boolean
  maskSensitive: boolean
}

export interface ParsedPayloadResult {
  isJson: boolean
  value: unknown
  unpackedPaths: string[]
  maskedPaths: string[]
}

const SENSITIVE_KEY_PATTERN =
  /^(access_?token|token|password|passwd|pwd|secret|app_?secret|authorization|cookie|private_?key|sign|signature|api_?key)$/i

export function maskSecretValue(val: string): string {
  if (!val) return val
  if (val.length <= 6) {
    return "***"
  }
  if (val.length <= 12) {
    return `${val.slice(0, 2)}***${val.slice(-2)}`
  }
  return `${val.slice(0, 4)}***${val.slice(-4)}`
}

function tryParseJsonString(input: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = input.trim()
  if (
    !(
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    )
  ) {
    return { ok: false }
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    return { ok: false }
  }
}

function transformValue(
  value: unknown,
  keyName: string | null,
  path: string,
  options: ParseOptions,
  unpackedPaths: string[],
  maskedPaths: string[],
  depth: number
): unknown {
  if (depth > 8) return value

  if (typeof value === "string") {
    if (options.maskSensitive && keyName && SENSITIVE_KEY_PATTERN.test(keyName)) {
      maskedPaths.push(path)
      return maskSecretValue(value)
    }

    if (options.unpackNestedJson) {
      const nested = tryParseJsonString(value)
      if (nested.ok) {
        unpackedPaths.push(path)
        return transformValue(
          nested.value,
          null,
          path,
          options,
          unpackedPaths,
          maskedPaths,
          depth + 1
        )
      }
    }

    return value
  }

  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      transformValue(
        item,
        null,
        `${path}[${idx}]`,
        options,
        unpackedPaths,
        maskedPaths,
        depth + 1
      )
    )
  }

  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    const result: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(record)) {
      const nextPath = path ? `${path}.${k}` : k
      result[k] = transformValue(
        v,
        k,
        nextPath,
        options,
        unpackedPaths,
        maskedPaths,
        depth + 1
      )
    }
    return result
  }

  return value
}

export function parseWsPayload(
  raw: string,
  options: ParseOptions
): ParsedPayloadResult {
  const unpackedPaths: string[] = []
  const maskedPaths: string[] = []

  const parsed = tryParseJsonString(raw)
  if (!parsed.ok) {
    return {
      isJson: false,
      value: raw,
      unpackedPaths,
      maskedPaths
    }
  }

  const transformed = transformValue(
    parsed.value,
    null,
    "",
    options,
    unpackedPaths,
    maskedPaths,
    0
  )

  return {
    isJson: true,
    value: transformed,
    unpackedPaths,
    maskedPaths
  }
}

function readFirstStringField(
  obj: Record<string, unknown>,
  keys: string[]
): string | undefined {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim()
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(val)
    }
  }
  return undefined
}

export function extractProtocolMeta(raw: string): ProtocolMeta {
  const parsed = tryParseJsonString(raw)
  if (!parsed.ok || parsed.value === null || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    const clean = raw.replace(/\s+/g, " ").trim()
    return {
      summary: clean.length > 90 ? `${clean.slice(0, 90)}…` : clean || "(empty)"
    }
  }

  const obj = parsed.value as Record<string, unknown>

  const msgType = readFirstStringField(obj, [
    "MsgType",
    "msgType",
    "msg_type",
    "type",
    "cmd",
    "action",
    "event"
  ])

  let refMsgId = readFirstStringField(obj, [
    "refMsgId",
    "RefMsgId",
    "ref_msg_id",
    "msgId",
    "MsgId",
    "requestId",
    "reqId",
    "traceId"
  ])

  const seq = readFirstStringField(obj, ["Seq", "seq", "id"])

  // Also check nested Content / message JSON for refMsgId or inner hint (common in SCRM protocol)
  const nestedRaw =
    typeof obj.Content === "string"
      ? obj.Content
      : typeof obj.message === "string"
        ? obj.message
        : undefined

  let nestedSnippet = ""
  if (nestedRaw) {
    const nestedParsed = tryParseJsonString(nestedRaw)
    if (
      nestedParsed.ok &&
      nestedParsed.value !== null &&
      typeof nestedParsed.value === "object" &&
      !Array.isArray(nestedParsed.value)
    ) {
      const nestedObj = nestedParsed.value as Record<string, unknown>
      if (!refMsgId) {
        refMsgId = readFirstStringField(nestedObj, [
          "refMsgId",
          "RefMsgId",
          "msgId",
          "MsgId",
          "TaskId",
          "taskId"
        ])
      }
      const previewKeys = Object.keys(nestedObj).slice(0, 4)
      nestedSnippet = previewKeys.length > 0 ? `{${previewKeys.join(", ")}}` : ""
    }
  }

  const parts: string[] = []
  if (msgType) parts.push(msgType)
  if (refMsgId) parts.push(`ref:${refMsgId}`)
  if (nestedSnippet) {
    parts.push(nestedSnippet)
  } else {
    const clean = raw.replace(/\s+/g, " ").trim()
    parts.push(clean.length > 72 ? `${clean.slice(0, 72)}…` : clean)
  }

  return {
    msgType,
    refMsgId,
    seq,
    summary: parts.join(" · ")
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  const ss = String(d.getSeconds()).padStart(2, "0")
  const ms = String(d.getMilliseconds()).padStart(3, "0")
  return `${hh}:${mm}:${ss}.${ms}`
}

export function isProductionLikeUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("192.168.") ||
      host.startsWith("10.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local") ||
      host.includes("dev") ||
      host.includes("test") ||
      host.includes("staging")
    ) {
      return false
    }
    return true
  } catch {
    return true
  }
}
