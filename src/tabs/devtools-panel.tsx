import React from "react"

import { InspectorView } from "~components/InspectorView"

import "~styles/inspector.css"

function DevToolsPanelPage() {
  const tabId = chrome.devtools?.inspectedWindow?.tabId ?? -1
  return <InspectorView tabId={tabId} mode="devtools" />
}

export default DevToolsPanelPage
