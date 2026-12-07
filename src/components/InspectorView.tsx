import React, { useEffect, useMemo, useRef, useState } from "react"

import { JsonTree } from "~components/JsonTree"
import { useTheme } from "~hooks/useTheme"
import type {
  BgEventMessage,
  PanelCommand,
  WsConnection,
  WsDirection,
  WsFrame
} from "~types/ws"
import {
  formatBytes,
  formatTime,
  isProductionLikeUrl,
  parseWsPayload
} from "~utils/protocol"

interface InspectorViewProps {
  tabId: number
  mode?: "devtools" | "standalone"
}

export const InspectorView: React.FC<InspectorViewProps> = ({
  tabId,
  mode = "devtools"
}) => {
  const [theme, toggleTheme] = useTheme()
  const [connections, setConnections] = useState<WsConnection[]>([])
  const [frames, setFrames] = useState<WsFrame[]>([])
  const [paused, setPaused] = useState(false)
  const [preserveLog, setPreserveLog] = useState(false)

  const [selectedConnId, setSelectedConnId] = useState<string>("ALL")
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null)
  const [directionFilter, setDirectionFilter] = useState<"all" | WsDirection>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [unpackNestedJson, setUnpackNestedJson] = useState(true)
  const [maskSensitive, setMaskSensitive] = useState(true)
  const [detailTab, setDetailTab] = useState<"parsed" | "raw">("parsed")

  const [replayOpen, setReplayOpen] = useState(false)
  const [replayConnId, setReplayConnId] = useState<string>("")
  const [replayDraft, setReplayDraft] = useState<string>("")
  const [replayStatus, setReplayStatus] = useState<string | null>(null)
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null)

  const listEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!tabId || tabId < 0) return

    const port = chrome.runtime.connect({ name: `devtools-panel-${tabId}` })

    const onMessage = (msg: BgEventMessage) => {
      if (msg.type === "SNAPSHOT") {
        setConnections(msg.snapshot.connections)
        setFrames(msg.snapshot.frames)
        setPaused(msg.snapshot.paused)
        setPreserveLog(msg.snapshot.preserveLog)
        setSelectedConnId((prev) =>
          prev === "ALL" || msg.snapshot.connections.some((c) => c.id === prev)
            ? prev
            : "ALL"
        )
        setSelectedFrameId((prev) =>
          prev && msg.snapshot.frames.some((f) => f.id === prev) ? prev : null
        )
        setReplayConnId((prev) =>
          prev && msg.snapshot.connections.some((c) => c.id === prev) ? prev : ""
        )
        return
      }
      if (msg.type === "CONNECTION_UPDATE") {
        setConnections((prev) => {
          const idx = prev.findIndex((c) => c.id === msg.connection.id)
          if (idx === -1) return [...prev, msg.connection]
          const next = [...prev]
          next[idx] = msg.connection
          return next
        })
        return
      }
      if (msg.type === "FRAME_ADDED") {
        setFrames((prev) => {
          let next = prev
          if (msg.updatedPairedFrame) {
            const paired = msg.updatedPairedFrame
            next = prev.map((f) => (f.id === paired.id ? paired : f))
          }
          const appended = [...next, msg.frame]
          return appended.length > 1000 ? appended.slice(-1000) : appended
        })
        return
      }
      if (msg.type === "CLEARED") {
        setFrames([])
        setSelectedFrameId(null)
        return
      }
      if (msg.type === "PAUSED_CHANGED") {
        setPaused(msg.paused)
        return
      }
      if (msg.type === "PRESERVE_LOG_CHANGED") {
        setPreserveLog(msg.preserveLog)
      }
    }

    port.onMessage.addListener(onMessage)
    return () => {
      port.onMessage.removeListener(onMessage)
      port.disconnect()
    }
  }, [tabId])

  const sortedConnections = useMemo(() => {
    const isActive = (status: WsConnection["status"]) =>
      status === "open" || status === "connecting"
    return [...connections].sort((a, b) => {
      const activeDiff = Number(isActive(b.status)) - Number(isActive(a.status))
      if (activeDiff !== 0) return activeDiff
      return b.createdAt - a.createdAt
    })
  }, [connections])

  const openConnections = useMemo(
    () => sortedConnections.filter((c) => c.status === "open"),
    [sortedConnections]
  )

  useEffect(() => {
    if (!replayConnId && openConnections.length > 0) {
      setReplayConnId(openConnections[0].id)
    }
  }, [openConnections, replayConnId])

  const filteredFrames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return frames.filter((f) => {
      if (selectedConnId !== "ALL" && f.connectionId !== selectedConnId) return false
      if (directionFilter !== "all" && f.direction !== directionFilter) return false
      if (!q) return true
      return (
        (f.msgType?.toLowerCase().includes(q) ?? false) ||
        (f.refMsgId?.toLowerCase().includes(q) ?? false) ||
        (f.summary?.toLowerCase().includes(q) ?? false) ||
        f.rawData.toLowerCase().includes(q)
      )
    })
  }, [frames, selectedConnId, directionFilter, searchQuery])

  const selectedFrame = useMemo(
    () => frames.find((f) => f.id === selectedFrameId) ?? null,
    [frames, selectedFrameId]
  )

  const parsedPayload = useMemo(() => {
    if (!selectedFrame) return null
    return parseWsPayload(selectedFrame.rawData, {
      unpackNestedJson,
      maskSensitive
    })
  }, [selectedFrame, unpackNestedJson, maskSensitive])

  const sendCommand = (cmd: PanelCommand) => {
    chrome.runtime.sendMessage(cmd)
  }

  const handleClear = () => {
    sendCommand({ type: "CLEAR_TAB", tabId })
  }

  const handleTogglePause = () => {
    sendCommand({ type: "SET_PAUSED", tabId, paused: !paused })
  }

  const handleTogglePreserveLog = () => {
    sendCommand({ type: "SET_PRESERVE_LOG", tabId, preserveLog: !preserveLog })
  }

  const handleExport = () => {
    const exported = filteredFrames.map((f) => ({
      ...f,
      parsed: parseWsPayload(f.rawData, {
        unpackNestedJson,
        maskSensitive
      }).value
    }))
    const blob = new Blob([JSON.stringify(exported, null, 2)], {
      type: "application/json"
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `ws-inspector-tab-${tabId}-${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedNotice(label)
      setTimeout(() => setCopiedNotice(null), 1500)
    } catch {
      setCopiedNotice("复制失败")
      setTimeout(() => setCopiedNotice(null), 1500)
    }
  }

  const handleLoadToReplay = (frame: WsFrame) => {
    setReplayOpen(true)
    setReplayConnId(frame.connectionId)
    try {
      setReplayDraft(JSON.stringify(JSON.parse(frame.rawData), null, 2))
    } catch {
      setReplayDraft(frame.rawData)
    }
    setReplayStatus(null)
  }

  const handleReplaySend = () => {
    if (!replayConnId) {
      setReplayStatus("请先选择一个活跃的 WebSocket 连接")
      return
    }
    if (!replayDraft.trim()) {
      setReplayStatus("发送内容不能为空")
      return
    }
    setReplayStatus("发送中…")
    chrome.runtime.sendMessage(
      {
        type: "REPLAY_SEND",
        tabId,
        connectionId: replayConnId,
        data: replayDraft
      } satisfies PanelCommand,
      (res: { ok?: boolean; error?: string } | undefined) => {
        if (chrome.runtime.lastError) {
          setReplayStatus(`失败: ${chrome.runtime.lastError.message}`)
          return
        }
        if (res?.ok) {
          setReplayStatus("已发送（请查看左侧时间线中的新 ↑ 帧）")
        } else {
          setReplayStatus(`失败: ${res?.error ?? "未知错误"}`)
        }
      }
    )
  }

  const targetReplayConn = connections.find((c) => c.id === replayConnId)
  const isProdReplay = targetReplayConn
    ? isProductionLikeUrl(targetReplayConn.url)
    : false

  return (
    <div className="wsi-root">
      {/* Top Toolbar */}
      <div className="wsi-toolbar">
        <div className="wsi-brand">
          <span
            className={`wsi-dot ${openConnections.length > 0 ? "wsi-dot-open" : "wsi-dot-closed"}`}
          />
          <span>WS 调试助手</span>
          {mode === "standalone" && (
            <span className="wsi-badge wsi-badge-unpack">Tab #{tabId}</span>
          )}
        </div>

        <input
          className="wsi-input"
          type="text"
          placeholder="搜索 MsgType / refMsgId / 报文关键词…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        <div className="wsi-seg" role="group" aria-label="方向过滤">
          {(
            [
              ["all", "全部"],
              ["send", "↑ 发送"],
              ["receive", "↓ 接收"],
              ["system", "事件"]
            ] as const
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={directionFilter === val ? "active" : ""}
              onClick={() => setDirectionFilter(val)}>
              {lbl}
            </button>
          ))}
        </div>

        <label className="wsi-toggle" title="自动将 message / Content 等字段里的 JSON 字符串展开为可折叠树">
          <input
            type="checkbox"
            checked={unpackNestedJson}
            onChange={(e) => setUnpackNestedJson(e.target.checked)}
          />
          展开嵌套 JSON
        </label>

        <label className="wsi-toggle" title="自动对 accessToken / token / password / secret 等敏感字段脱敏">
          <input
            type="checkbox"
            checked={maskSensitive}
            onChange={(e) => setMaskSensitive(e.target.checked)}
          />
          敏感脱敏
        </label>

        <label className="wsi-toggle" title="勾选后刷新页面不会清空上一页的连接与消息帧">
          <input
            type="checkbox"
            checked={preserveLog}
            onChange={handleTogglePreserveLog}
          />
          保留日志
        </label>

        <div className="wsi-spacer" />

        <button
          type="button"
          className={`wsi-btn ${paused ? "wsi-btn-danger" : ""}`}
          onClick={handleTogglePause}>
          {paused ? "▶ 继续录制" : "⏸ 暂停"}
        </button>
        <button type="button" className="wsi-btn" onClick={handleClear}>
          清空
        </button>
        <button type="button" className="wsi-btn" onClick={handleExport}>
          导出 JSON
        </button>
        <button
          type="button"
          className={`wsi-btn ${replayOpen ? "wsi-btn-active" : ""}`}
          onClick={() => setReplayOpen((v) => !v)}>
          ⚡ 发包测试
        </button>
        <button
          type="button"
          className="wsi-btn"
          title="切换浅色 / 深色主题"
          onClick={toggleTheme}>
          {theme === "dark" ? "☀ 浅色" : "🌙 深色"}
        </button>
      </div>

      {/* Main 3-Pane Content */}
      <div className="wsi-main">
        {/* Left: Connections */}
        <div className="wsi-pane">
          <div className="wsi-pane-header">
            <span>WebSocket 连接 ({connections.length})</span>
            <span>{openConnections.length} 在线</span>
          </div>
          <div className="wsi-scroll">
            <div
              className={`wsi-conn-item ${selectedConnId === "ALL" ? "selected" : ""}`}
              onClick={() => setSelectedConnId("ALL")}>
              <div className="wsi-conn-top">
                <span className="wsi-conn-url">全部连接</span>
              </div>
              <div className="wsi-conn-meta">
                <span>共 {frames.length} 帧</span>
              </div>
            </div>

            {sortedConnections.map((conn) => (
              <div
                key={conn.id}
                className={`wsi-conn-item ${selectedConnId === conn.id ? "selected" : ""}`}
                onClick={() => setSelectedConnId(conn.id)}
                title={conn.url}>
                <div className="wsi-conn-top">
                  <span className={`wsi-dot wsi-dot-${conn.status}`} />
                  <span className="wsi-conn-url">{conn.url}</span>
                </div>
                <div className="wsi-conn-meta">
                  <span>↑{conn.sentCount}</span>
                  <span>↓{conn.receivedCount}</span>
                  <span>{formatBytes(conn.totalBytes)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Center: Frame Timeline */}
        <div className="wsi-pane">
          <div className="wsi-pane-header">
            <span>消息帧 ({filteredFrames.length})</span>
            <span>点击 ACK 耗时可跳配对帧</span>
          </div>
          <div className="wsi-scroll">
            {filteredFrames.length === 0 ? (
              <div className="wsi-empty">
                <div>暂无捕获的 WebSocket 帧</div>
                <div style={{ fontSize: 11 }}>
                  如果页面在安装扩展前已建立连接，请刷新目标页面以挂载 Hook。
                </div>
              </div>
            ) : (
              filteredFrames.map((frame) => {
                const dirIcon =
                  frame.direction === "send"
                    ? "↑"
                    : frame.direction === "receive"
                      ? "↓"
                      : "•"
                return (
                  <div
                    key={frame.id}
                    className={`wsi-frame-row ${selectedFrameId === frame.id ? "selected" : ""}`}
                    onClick={() => setSelectedFrameId(frame.id)}>
                    <span className={`wsi-dir wsi-dir-${frame.direction}`}>
                      {dirIcon}
                    </span>
                    <span className="wsi-time">{formatTime(frame.timestamp)}</span>
                    <span style={{ display: "flex", gap: 4, alignItems: "center", overflow: "hidden" }}>
                      {frame.msgType && (
                        <span className="wsi-badge wsi-badge-type" title={frame.msgType}>
                          {frame.msgType}
                        </span>
                      )}
                      {typeof frame.ackLatencyMs === "number" && (
                        <span
                          className="wsi-badge wsi-badge-ack"
                          title="点击跳转到配对的请求/响应帧"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (frame.pairedFrameId) {
                              setSelectedFrameId(frame.pairedFrameId)
                            }
                          }}>
                          {frame.ackLatencyMs}ms
                        </span>
                      )}
                    </span>
                    <span className="wsi-summary" title={frame.summary}>
                      {frame.summary}
                    </span>
                    <span className="wsi-size">
                      {frame.size > 0 ? formatBytes(frame.size) : "-"}
                    </span>
                  </div>
                )
              })
            )}
            <div ref={listEndRef} />
          </div>
        </div>

        {/* Right: Detail & Replay */}
        <div className="wsi-pane">
          <div className="wsi-pane-header">
            <span>报文详情</span>
            {selectedFrame && (
              <div style={{ display: "flex", gap: 6 }}>
                {copiedNotice && (
                  <span className="wsi-badge wsi-badge-ack">{copiedNotice}</span>
                )}
                <button
                  type="button"
                  className="wsi-btn"
                  onClick={() =>
                    handleCopy(
                      parsedPayload?.isJson
                        ? JSON.stringify(parsedPayload.value, null, 2)
                        : selectedFrame.rawData,
                      "已复制"
                    )
                  }>
                  复制{maskSensitive ? "脱敏" : ""}JSON
                </button>
                {selectedFrame.direction !== "system" && (
                  <button
                    type="button"
                    className="wsi-btn"
                    onClick={() => handleLoadToReplay(selectedFrame)}>
                    编辑并重放
                  </button>
                )}
              </div>
            )}
          </div>

          {!selectedFrame ? (
            <div className="wsi-scroll">
              <div className="wsi-empty">
                <div>选择一条消息帧查看结构化解析</div>
                <div style={{ fontSize: 11 }}>
                  支持自动展开 SCRM / 通用嵌套 JSON 字段，并对 accessToken 等敏感字段自动脱敏。
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="wsi-detail-meta">
                <span className="wsi-meta-kv">
                  <span className="wsi-meta-k">时间:</span>
                  <span className="wsi-meta-v">{formatTime(selectedFrame.timestamp)}</span>
                </span>
                {selectedFrame.msgType && (
                  <span className="wsi-meta-kv">
                    <span className="wsi-meta-k">MsgType:</span>
                    <span className="wsi-meta-v">{selectedFrame.msgType}</span>
                  </span>
                )}
                {selectedFrame.refMsgId && (
                  <span className="wsi-meta-kv">
                    <span className="wsi-meta-k">refMsgId:</span>
                    <span className="wsi-meta-v">{selectedFrame.refMsgId}</span>
                  </span>
                )}
                {typeof selectedFrame.ackLatencyMs === "number" && (
                  <span className="wsi-meta-kv">
                    <span className="wsi-meta-k">ACK 往返:</span>
                    <span
                      className="wsi-badge wsi-badge-ack"
                      onClick={() => {
                        if (selectedFrame.pairedFrameId) {
                          setSelectedFrameId(selectedFrame.pairedFrameId)
                        }
                      }}>
                      {selectedFrame.ackLatencyMs} ms (跳转配对帧)
                    </span>
                  </span>
                )}
                {parsedPayload && parsedPayload.unpackedPaths.length > 0 && (
                  <span className="wsi-badge wsi-badge-unpack">
                    已展开 {parsedPayload.unpackedPaths.length} 处嵌套 JSON
                  </span>
                )}
                {parsedPayload && parsedPayload.maskedPaths.length > 0 && (
                  <span className="wsi-badge wsi-badge-mask">
                    已脱敏 {parsedPayload.maskedPaths.length} 个敏感字段
                  </span>
                )}
              </div>

              <div className="wsi-detail-tabs">
                <button
                  type="button"
                  className={`wsi-btn ${detailTab === "parsed" ? "wsi-btn-active" : ""}`}
                  onClick={() => setDetailTab("parsed")}>
                  结构化树
                </button>
                <button
                  type="button"
                  className={`wsi-btn ${detailTab === "raw" ? "wsi-btn-active" : ""}`}
                  onClick={() => setDetailTab("raw")}>
                  Raw 原始报文
                </button>
              </div>

              <div className="wsi-scroll">
                <div className="wsi-code-area">
                  {detailTab === "parsed" && parsedPayload?.isJson ? (
                    <JsonTree
                      data={parsedPayload.value}
                      unpackedPaths={new Set(parsedPayload.unpackedPaths)}
                      maskedPaths={new Set(parsedPayload.maskedPaths)}
                    />
                  ) : (
                    <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                      {selectedFrame.rawData}
                    </pre>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Optional Replay Sender Drawer */}
          {replayOpen && (
            <div className="wsi-replay">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 11 }}>发包测试 (Replay)</strong>
                <select
                  className="wsi-input"
                  style={{ flex: 1, minWidth: 120 }}
                  value={replayConnId}
                  onChange={(e) => setReplayConnId(e.target.value)}>
                  <option value="">-- 选择活跃连接 --</option>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id} disabled={c.status !== "open"}>
                      [{c.status}] {c.url}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="wsi-btn wsi-btn-primary"
                  onClick={handleReplaySend}>
                  发送帧
                </button>
              </div>

              {isProdReplay && (
                <div className="wsi-replay-warn">
                  ⚠ 当前目标地址疑似非本地/测试环境，向线上 WebSocket 发送指令可能触发真实业务或设备动作，请务必确认后再发送！
                </div>
              )}

              <textarea
                className="wsi-textarea"
                placeholder='输入要发送的 JSON 或文本，例如 {"MsgType":"HeartBeatReq","Content":"{}"}'
                value={replayDraft}
                onChange={(e) => setReplayDraft(e.target.value)}
              />

              {replayStatus && (
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  {replayStatus}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
