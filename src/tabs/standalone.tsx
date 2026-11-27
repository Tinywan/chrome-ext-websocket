import React, { useMemo } from "react"

import { InspectorView } from "~components/InspectorView"

import "~styles/inspector.css"

function StandalonePage() {
  const tabId = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get("tabId")
    const parsed = raw ? Number(raw) : NaN
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : -1
  }, [])

  if (tabId < 0) {
    return (
      <div className="wsi-root">
        <div className="wsi-empty">
          <div style={{ fontSize: 14, color: "var(--text-primary)" }}>
            未指定要监听的标签页 ID
          </div>
          <div>
            请点击浏览器右上角的 WS 调试助手 图标，在目标页面点击「独立窗口打开」。
          </div>
        </div>
      </div>
    )
  }

  return <InspectorView tabId={tabId} mode="standalone" />
}

export default StandalonePage
