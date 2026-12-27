# Chrome Web Store / Edge Add-ons 上架资料（DeepScribe）

## 1. 基本信息
- **扩展名称**：DeepScribe — 得到伴读导出（Dedao2PDF）
- **简称**：DeepScribe
- **分类**：效率工具（Productivity）
- **语言**：简体中文
- **上传包**：运行 `python3 scripts/package_release.py` 后上传 `dist/dedao-notebook-sidepanel-v1.0.0-store.zip`

## 2. 一句话简介（Short Description，≤ 132 字符）
专为得到网页版（dedao.cn）打造的个人学习伴读与紧凑型 PDF / Markdown 导出侧边栏，支持断点续采与原图保留，方便导入 NotebookLM 学习。

## 3. 详细说明（Detailed Description）
DeepScribe 是一款极简、纯本地运行的 Chrome / Edge 侧边栏辅助学习工具，仅在得到网页版（`dedao.cn` 及其子域名）运行，帮助你将自己合法购买的电子书整理为体积小巧、保留全部插图与排版的个人学习 PDF 或 Markdown，方便导入 NotebookLM 制作导读、思维导图或学习漫画。

### 核心特性
- **严格限定站点**：仅在 `dedao.cn` 及子域名生效，不读取任何其他网页。
- **体积小且保留全部插图**：采用智能裁白边 + 高品质 JPEG 直封纯 JS PDF 引擎，300 页含插图电子书仅约 25–45 MB，轻松满足 NotebookLM 上传限制。
- **断点续采与本地书架**：内置 IndexedDB 持久化缓存，随时暂停、删除错页、下次一键续采，并支持按页数自动分卷。
- **可选 DeepSeek 导读整理（BYOK）**：填入自己的 DeepSeek API Key，一键生成适合 NotebookLM 的结构化学习导读大纲。
- **100% 本地隐私**：无中转服务器、无埋点统计，仅用于个人正版书籍辅助学习。

## 4. 权限说明（Permission Justifications — 审核必填）
- `sidePanel`：在浏览器右侧提供极简墨水屏风格伴读与导出控制面板。
- `storage`：在本地 `chrome.storage.local` 保存用户的主题、压缩档位及可选 DeepSeek API Key。
- `activeTab` & `tabs`：识别当前打开的 `dedao.cn` 阅读标签页，支持截屏裁剪兜底。
- `scripting`：当用户在安装插件前已打开 `dedao.cn` 页面时，按需注入阅读区采集脚本。
- `downloads`：将本地封装好的 PDF / Markdown 文件保存到用户电脑。
- `host_permissions`：仅包含 `https://dedao.cn/*`、`https://*.dedao.cn/*`（阅读页采集）以及 `https://api.deepseek.com/*`（用户主动配置 API Key 后直连 DeepSeek）。

## 5. 隐私政策链接
`https://github.com/bigfacefatcat/dedao-notebook-sidepanel/blob/main/PRIVACY.md`
