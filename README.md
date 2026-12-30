# BilingualType

> **纯前端、零服务器的外语与双语轻小说沉浸式打字阅读学习应用**  
> *Zero-server, zero-build pure frontend web app for practicing foreign-language typing (English-first, with native bilingual light novel support), ready for GitHub Pages.*

🌐 **在线使用（GitHub Pages）**：**[https://lamerh.github.io/bilingual-type/](https://lamerh.github.io/bilingual-type/)**

---

## 核心特性

- **零构建纯原生前端架构（Zero-Build ES Modules）**
  - 无后端、无 Node 构建流程，所有电子书、进度、生词本与 API Key 均保存在本地浏览器（`IndexedDB` + `localStorage`），**文件绝不上传至任何服务器**。
- **原生解析 `Bilingual EPUB Studio` 全部 4 种双语格式**
  - 无缝兼容配套开源工具 [Bilingual EPUB Studio](https://lamerh.github.io/bilingual-epub-studio/) 合成的双语轻小说（中英 / 中日 / 英法等）：
    1. **EPUB3 弹窗双语（`popup`）**：自动剥离原文段尾的 `[译]` 角标（避免误敲），精准关联章末脚注作为对照字幕；
    2. **原生折叠双语（`details`）**：剥离 `<summary>` 标签并将折叠译文自动绑定至对应原文段；
    3. **上下对照双语（`parallel`）**：智能识别 `.bt-src` / `.bt-trans` 顺序及 1:N / N:1 合并，自动按文本脚本判定真实语种；
    4. **双语书换芯 / 野生双语（`swap`）**：自动识别 `koboSpan` / `opacity: 0.4` 原文与相邻译文。
  - 同时完美支持**纯单语 EPUB**、**多文件批量导入**、**`.txt` 文件**与**自定义粘贴文章/双语交替行**。
  - **TOC 跨插图逻辑分章** + 自动提取真实封面与高清内页插图（阅读模式可赏图）+ 日文 `<ruby>` 振假名保留且不污染打字文本。
- **极致打字体验 & 护眼阅读双模式**
  - **长章节自动分页（默认约 280 词/页，支持 200~450 词自定义）**：轻小说单章数千词也不会造成 DOM 卡顿，左右箭头顺滑翻页，进度精确保存至页内字符。
  - **智能标点归一化**：自动将轻小说常见的弯引号 `“”` `‘’`、省略号 `…` 与破折号 `—` 映射为标准键盘标点，并支持重音字母宽容匹配。
  - **4 种双语字幕策略（快捷键 `Shift + Tab`）**：盲打隐藏（**按住 `Tab` 临时偷看当前段译文**）、当前段跟随、敲完本段揭晓、全文对照。
  - **触感反馈**：硬件加速平滑光标、交互式底部虚拟键盘（高亮下一键与对应 Shift + 指法分区）、Web Audio API 实时程序化合成音效（机械轴 / 复古打字机+换行铃 / 轻柔薄膜）、失焦自动模糊暂停且不污染 WPM。
  - **一键切换阅读模式**：切换舒适衬线排版、查看高清插图、保留文内生词虚线高亮与整段 TTS 朗读。
- **三层查词、AI 语境精讲、TTS 朗读与生词本**
  - **第 1 层（0ms 离线兜底）**：内置基于开源 **ECDICT（MIT）** 筛选的高频 ~26,000 词分片本地英汉词库（`dict/a.json` ~ `dict/z.json`，按首字母按需懒加载 + 英语词形还原），无任何 CORS 风险、断网也能秒查音标与中文释义。
  - **第 2 层（CORS 在线翻译补充）**：针对多词短语、生僻词或日语/法语划词，自动使用支持浏览器 CORS 的 MyMemory 免费接口补充译文并本地缓存。
  - **第 3 层（BYOK AI 结合整句精讲）**：设置中心内置 **Gemini（OpenAI 兼容端点）**、**DeepSeek**、**OpenAI**、**本地 Ollama** 一键预设，填入自有 API Key（仅存本地 `localStorage`）即可把「选中词 + 完整原句 + 原书参考译文」发给 AI 流式精讲。
  - **TTS 与生词本**：浏览器原生 `Web Speech API` 点词/整段/完句自动朗读；生词本保留原句与出处，支持一键导出 **Anki `.tsv`** / **Markdown**，并可一键生成**「生词原句打字特训」**。
- **书架文件夹 / 系列合集管理（v1.3 新增）**
  - 支持在书架新建任意彩色标签的「文件夹 / 系列合集」，批量勾选多卷轻小说归入同一系列，书架首页以叠放 3D 书封卡片清爽展示；批量导入时也支持直接选定目标合集。
  - **云端待载入书籍（幽灵书架）同样完整保留文件夹归属与进度统计**，且支持在合集内或顶部提示条一键多选批量重新载入原 `.epub` 文件自动认主。
  - 合集分类信息基于确定性书籍指纹保存，**全自动随 GitHub Gist 云同步、本地目录镜像、轻量 `.json` 与完整 `.btbackup.zip` 一起备份与还原**。
- **四层纯前端防丢、本地镜像与跨设备云同步（v1.1 新增）**
  - **本地零丢失底座**：基于内容 SHA-256 确定性指纹识别电子书（换设备重新导入同一本 EPUB 自动续接全部进度）、按章节绝对段号定位（调整分页字数不偏移）、`pagehide`/`visibilitychange` 同步热备刷盘与 `navigator.storage.persist()` 持久存储保护。
  - **GitHub Secret Gist 跨设备无感云同步**：仅需勾选 `gist` 单一最小权限 Token，自动双向智能合并多端进度、生词（含删除墓碑）、打卡统计、粘贴短文与书架目录；换新设备后书架展示「云端记录卡片」，点击拖入原 `.epub` 秒级认主续读。
  - **本地 / 网盘目录自动镜像（Chrome / Edge 桌面端）**：通过浏览器原生 File System Access API 绑定任意硬盘目录（推荐直接选 OneDrive / 坚果云 / 百度网盘同步盘），连同已导入的轻小说正文与高清插图一起自动备份；浏览器重启权限到期时主动提供一键重新授权横幅。
  - **离线便携包备份**：支持导出/智能合并导入轻量 `.json` 存档与含全部小说+插图的完整 **`.btbackup.zip`** 压缩包（导出时自动剥离 API Key 与 Token）。
- **统计看板**
  - WPM 速度趋势曲线、近 16 周每日打卡热力图、QWERTY 易错按键热力图。

---

## 本地运行与预览

本仓库无需安装 Node.js 或任何前端构建依赖，使用任意静态 HTTP 服务器即可运行：

```bash
# Python 3
python -m http.server 8000

# 或使用 uv
uv run --no-project python -m http.server 8000
```

随后在浏览器打开 `http://localhost:8000` 即可体验（内置 3 本公版中英双语经典示例书，零门槛上手）。

---

## 一键部署到 GitHub Pages

1. 在 GitHub 新建一个公开仓库（例如 `bilingual-type`），将本目录代码推送至 `main` 分支：
   ```bash
   git remote add origin https://github.com/<你的用户名>/bilingual-type.git
   git branch -M main
   git push -u origin main
   ```
2. 打开仓库页面 → **Settings** → **Pages**：
   - **Source** 选择 **Deploy from a branch**；
   - **Branch** 选择 **`main`**，目录选择 **`/ (root)`**，点击 **Save**。
3. 等待约 1 分钟，即可通过 `https://<你的用户名>.github.io/bilingual-type/` 在线访问！

> **提示**：如果你已将 [Bilingual EPUB Studio](https://lamerh.github.io/bilingual-epub-studio/) 部署在同一 GitHub 账号下，两者可作为独立工具配合使用，且同源架构也为未来的免下载一键直传预留了扩展空间。

---

## 快捷键速查

| 快捷键 / 操作 | 说明 |
| :--- | :--- |
| 按住 `Tab` | 临时偷看当前段落的双语译文，松手即隐（不抢焦点） |
| `Shift + Tab` | 循环切换 4 种双语字幕模式（隐 / 跟 / 完 / 全） |
| `Ctrl + Enter` | TTS 朗读当前正在练习的段落 |
| `Ctrl + /` | 打开快捷键速查弹窗 |
| 单击单词 / 拖动划词 | 打开查词与 AI 语境精讲浮窗（自动静默暂停 WPM 计时） |
| `Esc` | 关闭查词浮窗或生词本侧边栏 |

---

## 远期规划（Roadmap）

- [ ] 日文罗马音直敲练习模式（基于 `<ruby>` / 假名自动转 Hepburn 罗马音）
- [ ] 同源 GitHub Pages 与 Bilingual EPUB Studio 之间的 `IndexedDB` / `postMessage` 一键直传联动
- [ ] 听写模式（Dictation Mode：先听 TTS 朗读再盲打）

---

## 开源致谢与协议

- 离线分片英汉词库数据筛选自开源项目 [skywind3000/ECDICT](https://github.com/skywind3000/ECDICT)（MIT License），可通过 `python tools/build_ecdict_shards.py` 重新自定义词量并生成分片。
- 本项目采用 [MIT License](LICENSE) 开源。仓库不包含也不接受提交任何受版权保护的电子书文件。
