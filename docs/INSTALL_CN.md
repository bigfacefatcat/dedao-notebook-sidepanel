# DeepScribe 本地安装与 NotebookLM 使用手册

## 1. 1 分钟本地安装（Chrome / Edge 通用）

1. 下载最新版本的 `dedao-notebook-sidepanel-v1.0.0-store.zip`（macOS 如需离线双层可搜索 PDF 请下载 `-macos-full.zip`），解压到一个**不会被误删的固定目录**（如 Mac 的 `~/Documents/DeepScribe` 或 Windows 的 `D:\Tools\DeepScribe`）。
2. 在浏览器地址栏打开：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 开启 **「开发者模式」**（Edge 为「开发人员模式」）。
4. 点击 **「加载已解压的扩展程序」**，选中包含 `manifest.json` 的文件夹。
5. 点击浏览器右上角拼图图标 🧩，把 **DeepScribe** 钉到工具栏。

## 2. 推荐的 NotebookLM 最佳学习工作流

1. 登录 [得到网页版](https://www.dedao.cn)，打开你自己已购买的电子书阅读页，翻到第 1 页（或你想开始采集的章节）。
2. 点击浏览器右上角 **DeepScribe** 图标打开右侧边栏，确认顶部绿灯显示 **「已连接得到页面」**。
3. 在右上角 `⚙` 设置中推荐选择：
   - **省体积（推荐 NotebookLM）**：1100px 宽度 + JPEG 68%，**保留全彩插图与图表**，300 页整本书仅约 25–35 MB。
   - 如整本书基本是纯文字，可勾选 **「灰度模式」** 再省约 30% 体积。
4. 点击 **「▶ 开始自动翻页采集」**：
   - 插件会以温和的自然翻页节奏逐页采集并实时保存在本地 IndexedDB；
   - 你可以随时点击 **「■ 暂停自动采集」**，下次打开同一本书点击 **「▶ 断点续采」** 接着采。
5. 采集完成后：
   - **直接导出紧凑 PDF**（全平台开箱即用）：把 `.pdf` 直接拖进 [NotebookLM](https://notebooklm.google.com/)，即可生成学习导读、问答或漫画分镜！
   - **macOS 用户进阶（双层可搜索 PDF）**：先在终端运行 `python3 tools/macos_ocr_bridge.py`，再点 **「双层可搜索 PDF」**，即可得到同时包含原图插画与 Apple Vision 高精度中文文字层的 PDF！
   - **搭配 DeepSeek 导读**：在 `⚙` 中填入 DeepSeek API Key 并勾选「导出 Markdown 时调用 DeepSeek 生成结构化导读摘要」，可将 PDF 与导读 Markdown 一并上传给 NotebookLM。

## 3. 常见问题排障

- **点击图标后提示「未检测到得到网页」**：请确保当前浏览器窗口中已打开 `dedao.cn` 域名下的页面，然后点击侧边栏右上角 `↻` 刷新检测。
- **翻页后没有自动继续**：部分书籍章节切换较慢，可在 `⚙` 中将「翻页间隔」从 `2.2` 秒调大到 `3.0` 秒。
- **和 DeepRead 同时使用会冲突吗？**：完全不会！DeepRead 仅在 `read.amazon.*` 运行且桥接端口为 `18991`；DeepScribe 仅在 `dedao.cn` 运行且桥接端口为 `18992`，两者可同时开启。
