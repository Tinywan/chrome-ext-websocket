import React, { useState } from "react"

interface JsonTreeProps {
  data: unknown
  unpackedPaths?: Set<string>
  maskedPaths?: Set<string>
  path?: string
  keyName?: string
  depth?: number
}

export const JsonTree: React.FC<JsonTreeProps> = ({
  data,
  unpackedPaths,
  maskedPaths,
  path = "",
  keyName,
  depth = 0
}) => {
  const [collapsed, setCollapsed] = useState(depth >= 3)

  const isUnpacked = path !== "" && unpackedPaths?.has(path)
  const isMasked = path !== "" && maskedPaths?.has(path)

  const renderBadges = () => (
    <>
      {isUnpacked && (
        <span className="wsi-badge wsi-badge-unpack" title="自动展开的嵌套 JSON 字符串">
          unpacked
        </span>
      )}
      {isMasked && (
        <span className="wsi-badge wsi-badge-mask" title="敏感字段已自动脱敏">
          masked
        </span>
      )}
    </>
  )

  if (data === null) {
    return (
      <div className="jtree-node jtree-line">
        <span style={{ width: 14 }} />
        {keyName !== undefined && <span className="jtree-key">"{keyName}": </span>}
        <span className="jtree-null">null</span>
      </div>
    )
  }

  if (typeof data !== "object") {
    const cls =
      typeof data === "string"
        ? "jtree-str"
        : typeof data === "number"
          ? "jtree-num"
          : "jtree-bool"
    const formatted = typeof data === "string" ? `"${data}"` : String(data)
    return (
      <div className="jtree-node jtree-line">
        <span style={{ width: 14 }} />
        {keyName !== undefined && <span className="jtree-key">"{keyName}": </span>}
        <span className={cls}>{formatted}</span>
        {renderBadges()}
      </div>
    )
  }

  const isArray = Array.isArray(data)
  const entries = isArray
    ? data.map((v, i) => [String(i), v] as const)
    : Object.entries(data as Record<string, unknown>)

  const openChar = isArray ? "[" : "{"
  const closeChar = isArray ? "]" : "}"

  if (entries.length === 0) {
    return (
      <div className="jtree-node jtree-line">
        <span style={{ width: 14 }} />
        {keyName !== undefined && <span className="jtree-key">"{keyName}": </span>}
        <span className="jtree-brace">
          {openChar}
          {closeChar}
        </span>
        {renderBadges()}
      </div>
    )
  }

  return (
    <div className="jtree-node">
      <div className="jtree-line">
        <button
          type="button"
          className="jtree-toggle"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? "▶" : "▼"}
        </button>
        {keyName !== undefined && <span className="jtree-key">"{keyName}": </span>}
        <span className="jtree-brace">
          {openChar}
          {collapsed ? ` … ${entries.length} ${isArray ? "items" : "keys"} ${closeChar}` : ""}
        </span>
        {renderBadges()}
      </div>
      {!collapsed && (
        <>
          <div className="jtree-children">
            {entries.map(([k, v]) => {
              const childPath = isArray
                ? `${path}[${k}]`
                : path
                  ? `${path}.${k}`
                  : k
              return (
                <JsonTree
                  key={childPath}
                  data={v}
                  keyName={isArray ? undefined : k}
                  path={childPath}
                  unpackedPaths={unpackedPaths}
                  maskedPaths={maskedPaths}
                  depth={depth + 1}
                />
              )
            })}
          </div>
          <div className="jtree-line">
            <span style={{ width: 14 }} />
            <span className="jtree-brace">{closeChar}</span>
          </div>
        </>
      )}
    </div>
  )
}
