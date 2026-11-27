import React, { useEffect, useState } from "react"

import { useTheme } from "~hooks/useTheme"
import type { BgEventMessage, TabWsSnapshot } from "~types/ws"
import { formatTime } from "~utils/protocol"

import "~styles/inspector.css"

function PopupIndex() {
  const [theme, toggleTheme] = useTheme()
  const [tabId, setTabId] = useState<number>(-1)
  const [tabUrl, setTabUrl] = useState<string>("")
  const [snapshot, setSnapshot] = useState<TabWsSnapshot | null>(null)

  useEffect(() => {
    let port: chrome.runtime.Port | null = null

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const active = tabs[0]
      if (!active?.id) return
      setTabId(active.id)
      setTabUrl(active.url || "")

      port = chrome.runtime.connect({ name: `popup-${active.id}` })
      port.onMessage.addListener((msg: BgEventMessage) => {
        if (msg.type === "SNAPSHOT") {
          setSnapshot(msg.snapshot)
          return
        }
        if (msg.type === "CONNECTION_UPDATE") {
          setSnapshot((prev) => {
            if (!prev) return prev
            const idx = prev.connections.findIndex(
              (c) => c.id === msg.connection.id
            )
            const nextConns =
              idx === -1
                ? [...prev.connections, msg.connection]
                : prev.connections.map((c, i) =>
                    i === idx ? msg.connection : c
                  )
            return { ...prev, connections: nextConns }
          })
          return
        }
        if (msg.type === "FRAME_ADDED") {
          setSnapshot((prev) =>
            prev
              ? { ...prev, frames: [...prev.frames, msg.frame].slice(-1000) }
              : prev
          )
          return
        }
        if (msg.type === "CLEARED") {
          setSnapshot((prev) => (prev ? { ...prev, frames: [] } : prev))
        }
      })
    })

    return () => {
      port?.disconnect()
    }
  }, [])

  const openStandalone = () => {
    if (tabId < 0) return
    const url = chrome.runtime.getURL(`tabs/standalone.html?tabId=${tabId}`)
    void chrome.tabs.create({ url })
  }

  const openConns =
    snapshot?.connections.filter((c) => c.status === "open").length ?? 0
  const totalConns = snapshot?.connections.length ?? 0
  const totalFrames = snapshot?.frames.length ?? 0
  const recentFrames = (snapshot?.frames ?? []).slice(-5).reverse()

  return (
    <div className="wsi-popup">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
          <span
            className={`wsi-dot ${openConns > 0 ? "wsi-dot-open" : "wsi-dot-closed"}`}
          />
          <span>WS 调试助手</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="wsi-btn"
            title="切换浅色 / 深色主题"
            onClick={toggleTheme}>
            {theme === "dark" ? "☀" : "🌙"}
          </button>
          <button
            type="button"
            className="wsi-btn wsi-btn-primary"
            disabled={tabId < 0}
            onClick={openStandalone}>
            独立窗口打开
          </button>
        </div>
      </div>

      {tabUrl && (
        <div
          style={{
            fontSize: 11,
            color: "var(--text-muted)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap"
          }}
          title={tabUrl}>
          {tabUrl}
        </div>
      )}

      <div className="wsi-stat-grid">
        <div className="wsi-stat-card">
          <span className="wsi-stat-val" style={{ color: "var(--green)" }}>
            {openConns}
          </span>
          <span className="wsi-stat-lbl">在线连接</span>
        </div>
        <div className="wsi-stat-card">
          <span className="wsi-stat-val">{totalConns}</span>
          <span className="wsi-stat-lbl">历史连接</span>
        </div>
        <div className="wsi-stat-card">
          <span className="wsi-stat-val" style={{ color: "var(--blue)" }}>
            {totalFrames}
          </span>
          <span className="wsi-stat-lbl">已捕获帧</span>
        </div>
      </div>

      <div>
        <div style={{ fontSize: 11, color: "var(--text-secondary)", marginBottom: 6 }}>
          最近消息（按 F12 → WS 调试助手 查看完整面板）
        </div>
        {recentFrames.length === 0 ? (
          <div
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: 12,
              color: "var(--text-muted)",
              textAlign: "center",
              fontSize: 11
            }}>
            当前页面暂未捕获 WebSocket 流量（若已建连请刷新页面）
          </div>
        ) : (
          <div
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              overflow: "hidden"
            }}>
            {recentFrames.map((f) => (
              <div
                key={f.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 8px",
                  borderBottom: "1px solid var(--border)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11
                }}>
                <span className={`wsi-dir wsi-dir-${f.direction}`}>
                  {f.direction === "send" ? "↑" : f.direction === "receive" ? "↓" : "•"}
                </span>
                <span className="wsi-time">{formatTime(f.timestamp)}</span>
                <span className="wsi-summary" style={{ flex: 1 }}>
                  {f.msgType || f.summary}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default PopupIndex
