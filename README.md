# chrome-ext-websocket (WS 调试助手)

基于 [Plasmo](https://github.com/PlasmoHQ/plasmo) + React + TypeScript 构建的 **Chrome WebSocket 抓包、协议解析与联调扩展**。

## 核心特性

- **零侵入主世界 Hook**：在 `document_start` 阶段透明代理 `window.WebSocket`（保留原生原型链与静态常量），无需开启 `chrome.debugger` 黄色警告条。
- **双模式调试界面 + 浅/深色主题切换**：
  - **DevTools 面板**：按 `F12` → 切换到 **`WS 调试助手`** 面板。
  - **独立标签页模式**：点击浏览器右上角扩展图标 → **独立窗口打开**，大屏实时监控目标 Tab 流量。
  - **自动跟随浏览器浅/深色主题**，支持右上角一键切换并在 Popup / DevTools / 独立窗口间实时同步记忆。
- **嵌套 JSON 自动展开**：自动识别并递归展开 `message`、`Content` 等字符串字段内包裹的 JSON（非常适合 SCRM / IM 网关等二次封装 JSON 协议），并在树节点上标记 `unpacked`。
- **请求/ACK 往返配对**：自动提取 `MsgType` / `msgType`、`refMsgId`、`Seq`，按 `refMsgId` 自动计算发送帧与回执帧之间的往返耗时（ms），点击耗时徽章可一键跳转配对帧。
- **默认敏感字段脱敏**：默认开启脱敏，自动对 `accessToken`、`token`、`password`、`secret`、`authorization`、`sign` 等字段打码并标记 `masked`，复制和导出 JSON 均可保持脱敏。
- **编辑与测试发包（Replay）**：支持将已捕获帧载入发包器编辑并向指定活跃连接重放；对疑似非本地/测试环境的 WS 地址自动展示红色高危警示条。

## 快速安装使用（推荐，无需 Node 环境）

1. 前往本仓库右侧的 **[Releases](../../releases)** 页面，下载最新版本的 `ws-devtools-chrome-mv3-vX.Y.Z.zip`。
2. 将压缩包解压到一个固定目录（请勿删除解压后的目录）。
3. 打开 Chrome / Edge 浏览器，地址栏输入 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
4. 开启右上角 **开发者模式**。
5. 点击 **加载已解压的扩展程序**，选中刚才解压出来的文件夹即可生效。
6. 刷新目标网页，按 `F12` 切换到 **`WS 调试助手`** 面板，或点击工具栏图标打开 Popup / 独立窗口。

## 本地开发与构建

```bash
# 安装依赖
pnpm install

# 开发模式（支持热更新）
pnpm dev

# 生产构建
pnpm build

# 打包为可分发的 ZIP（产物：build/chrome-mv3-prod.zip）
pnpm package

# 类型检查
pnpm typecheck
```

## 发版流程（GitHub Releases）

推送符合 `v*` 格式的 Tag（例如 `v0.1.0`）后，GitHub Actions（[`.github/workflows/release.yml`](.github/workflows/release.yml)）会自动执行类型检查、构建、打包，并创建带 ZIP 附件的 GitHub Release：

```bash
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin v0.1.0
```

## 目录结构

```text
src/
├── background/index.ts         # Tab 级内存环形缓冲区、refMsgId ACK 配对、Port 广播与 Badge
├── contents/ws-hook.ts         # MAIN world WebSocket 代理与测试重放执行器
├── contents/ws-bridge.ts       # ISOLATED world 双向消息桥接
├── devtools/index.tsx          # Chrome DevTools 面板注册入口
├── tabs/devtools-panel.tsx     # DevTools 自定义面板页面
├── tabs/standalone.tsx         # 独立标签页调试入口
├── popup.tsx                   # 扩展工具栏 Popup 概览
├── components/
│   ├── InspectorView.tsx       # 三栏调试主界面
│   └── JsonTree.tsx            # 可折叠 JSON 语法高亮树
├── utils/protocol.ts           # 嵌套 JSON 展开、敏感脱敏、协议元信息提取
└── types/ws.ts                 # 共享类型与桥接协议定义
```
