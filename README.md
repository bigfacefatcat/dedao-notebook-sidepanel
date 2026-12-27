# DeepScribe — 得到伴读导出侧边栏 (`dedao-notebook-sidepanel`)

> **专为得到网页版（`dedao.cn`）打造的零构建 Chrome / Edge 个人学习伴读与紧凑型 PDF / Markdown 导出侧边栏。**  
> Lightweight Manifest V3 Side Panel extension for capturing your own purchased books on **Dedao (`*.dedao.cn`)** into compact, illustration-preserving PDFs and Markdown for **NotebookLM** personal study (comics, study guides, audio overviews).

[![Manifest V3](https://img.shields.io/badge/Chrome_%26_Edge-Manifest_V3-2a7e4f)](manifest.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-b56c19)](LICENSE)

> **声明 / Personal Study Only**  
> 本工具严格限定仅在 `dedao.cn` 及其子域名运行，**不破解 DRM、不抓取加密后端接口、不提供任何付费墙绕过能力**，仅对你自己在浏览器中已登录打开的正版书页进行本地可视化采集与整理，供个人导入 NotebookLM 辅助学习使用。请尊重版权，切勿传播或公开分享导出文件。

---

## 为什么做 DeepScribe？ / Core Highlights

很多在得到购买的正版好书包含大量**图表、配图与版式细节**，纯文本提取会丢失配图，直接存 PNG 截图又会导致整本书 PDF 动辄 300MB+ 难以导入 NotebookLM。**DeepScribe** 采用与 [DeepRead](https://github.com/bigfacefatcat/kindle-deepseek-sidepanel) 一脉相承的极简墨水屏侧边栏设计：

- **体积小、不损原文、100% 保留书中插图**：
  - 智能识别并直读得到阅读器 `<canvas>`（单栏/双栏全兼容，受限时自动无缝切换为阅读区精准截屏裁剪）；
  - 自动裁切多余白边 + 自适应分辨率 + 高品质 JPEG 直封纯 JS **PDF 1.4 引擎**（零二次重编码膨胀）；
  - **省体积档（默认）300 页含全彩插图电子书仅约 25–35 MB**，并支持按 180 页 / 85 MB 自动分卷，轻松直传 NotebookLM！
- **断点续采 & 本地书架（IndexedDB）**：
  - 采集进度实时持久化在浏览器本地 IndexedDB 中，随时暂停、删除空白/错页、改书名，下次打开点击「断点续采」无缝继续；
  - 内置 `32×32` 感知墨迹指纹去重 + 书末/试读结束自动检测，自然翻页节奏（默认 2.2s + 随机抖动）温和不伤账号。
- **三档协同输出（Store 版 & Local macOS 增强版双版本同步）**：
  - **Store 版（`-store.zip`）**：100% 纯浏览器零依赖，开箱即用导出紧凑高清 PDF 与 DOM 文本 Markdown；
  - **Local / macOS 增强版（`-macos-full.zip`）**：附带零 `pip` 依赖的原生 **Apple Vision + CoreText** 本地桥接（`tools/macos_ocr_bridge.py`，端口 `18992`，与 DeepRead 的 `18991` 互不冲突），离线毫秒级中文 OCR，一键生成**「压缩原图 + 隐形中文文字层」双层可搜索 PDF**！
  - **可选 DeepSeek 导读整理（BYOK）**：填入自己的 DeepSeek API Key（仅存本机 `chrome.storage.local`），导出 Markdown 时自动生成适合 NotebookLM 的学习导读大纲与漫画/图解场景提炼。

---

## 工作原理 / Architecture

```mermaid
flowchart LR
    A["dedao.cn 个人已购阅读页"] --> B["Canvas 直读 / 阅读区精准裁剪"]
    B --> C["智能裁白边 + 紧凑 JPEG + 32x32 指纹去重"]
    C --> D["浏览器本地 IndexedDB 断点续采书架"]
    D --> E["纯 JS PDF 1.4 引擎（自动分卷）"]
    D --> F["macOS Apple Vision 离线桥接 (:18992)"]
    F --> G["双层可搜索 PDF（原图 + 隐形中文文字层）"]
    D --> H["Markdown 导出 + 可选 DeepSeek 导读大纲"]
```

---

## 快速安装（本地免商店 & Chrome Web Store 同步双版本）

> 详细图文避坑与排障指南见 👉 [**《本地安装与使用手册》**](docs/INSTALL_CN.md)  
> Chrome Web Store / Edge Add-ons 提审文案见 👉 [**`STORE_LISTING.md`**](STORE_LISTING.md)

### 方式 1：本地直接加载（Chrome / Edge 通用）
1. 克隆本仓库或从 Releases 下载 `dedao-notebook-sidepanel-v*-store.zip`（或 `-macos-full.zip`）并解压到固定目录。
2. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`），开启 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择包含 `manifest.json` 的文件夹。
4. 点击右上角拼图图标将 **DeepScribe** 钉到工具栏，打开 `https://www.dedao.cn` 进入你的已购电子书阅读器，点击图标即可呼出侧边栏！

### 方式 2：macOS 进阶可选 — 开启 Apple Vision 离线双层可搜索 PDF
如果你使用 macOS，只需在终端运行（无需安装任何第三方 Python 包）：

```bash
python3 tools/macos_ocr_bridge.py
```

首次运行会自动通过 `swiftc -O` 编译原生 `vision_ocr.swift` 并在 `http://127.0.0.1:18992` 就绪。回到 DeepScribe 侧边栏点击右上角 `↻`，看到绿色 **「Apple Vision 在线」** 即可使用「批量本地 OCR」和「双层可搜索 PDF」导出。

---

## 打包发布（同步生成 Store 版 + Local macOS 增强版）

```bash
python3 scripts/package_release.py
```

将在 `dist/` 目录同步生成两个干净的发布包：
- `dist/dedao-notebook-sidepanel-v1.0.0-store.zip` — 供 Chrome Web Store / Edge Add-ons 上架及免商店本地安装
- `dist/dedao-notebook-sidepanel-v1.0.0-macos-full.zip` — 同源扩展 + macOS Apple Vision 离线 OCR / 双层 PDF 桥接脚本

---

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Alt + Shift + C` | 单页补采当前得到书页 |
| `Alt + Shift + S` | 开始 / 暂停自动翻页采集 |
