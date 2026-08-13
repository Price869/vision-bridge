# VisionBridge — 给"纯文本模型"装上眼睛

## 这是什么

DeepSeek 这类模型**不支持图片输入**——你粘贴截图它会报 "cannot read image"。
VisionBridge 在中间加一层转换：

```
你粘贴的图片
   │
   ▼
[视觉模型]  (支持看图，如 gpt-4o-mini / qwen3.5-omni-flash)
   │  识别图片，输出文字描述
   ▼
[文字模型]  (DeepSeek，只看文字)
   │  正常回答
   ▼
  你
```

**本质一句话：用"便宜的视觉模型"把图片翻译成文字，再喂给 DeepSeek。**
任何不支持图片的文本模型，都能"看到"你粘贴的截图。

> **隐私说明**：本目录所有文件不含任何密钥、账号、机器路径、代理地址等
> 敏感信息。密钥一律通过环境变量配置，请看下文。

---

## 相比其他方案的优势

| 方案 | 要做的操作 | 本地文件 | 模型成本 | 上下文 | 上手 |
|---|---|---|---|---|---|
| **VisionBridge**（本方案） | **直接粘贴截图**（opencode）或改 baseURL（其他客户端） | **不落盘**，图片以 base64 内存内联 | 视觉识别 ~0.1 元/次 | **不中断**，始终同一次对话 | 一个文件/一条命令 |
| 切换到视觉模型（Claude/GPT） | 手动切模型 → 提问 → 切回来 | 无 | 贵（多模态模型价高） | 丢失 / 需要重新发起 | 繁琐 |
| 手动存图 + 用 OCR/工具分析 | 保存到本地 → 开工具 → 复制结果 | **要落盘** | 低 | 丢失 | 每张图 3+ 步 |
| 让模型自己调 MCP 视觉工具 | 需客户端支持 MCP 且模型主动调 | 不一定 | 低 | 中断 | 依赖客户端 |

核心优势：

1. **直接粘贴，不用保存到本地** — 在 opencode 里 `Ctrl+V` 粘贴截图即自动识别；
   在其他客户端只需把 baseURL 指向代理。全程不需要把截图存成文件、
   不需要手动开任何工具。

2. **不切换模型、不中断对话** — 你始终用 DeepSeek 这一条对话，
   图片转换在"背后"完成，上下文和话题延续不受影响。

3. **不落盘、随粘随转** — 图片以 base64 数据内联在请求里，只存在于内存，
   不写临时文件、不产生图片残留在磁盘。

4. **成本低** — 视觉识别用的是便宜的轻量模型（gpt-4o-mini / qwen3.5-omni-flash），
   一次约 0.1 元，远低于多模态大模型。

5. **跨终端通用** — 同一个思路三种形态（代理 / MCP / 插件），
   Cursor、Cherry Studio、Claude Desktop、opencode 都能用。

6. **隐私可控** — 图片只发送到你**自己配置**的视觉服务，密钥走环境变量，
   代码零硬编码。

---

## Why VisionBridge (English summary)

> **Paste an image, get an answer — no saving, no switching, no local files.**
>
> VisionBridge bridges screenshots to text-only LLMs (DeepSeek, etc.) so they
> can "see" what you paste. Compared to mainstream alternatives:
>
> - **Paste directly, nothing to save** — Ctrl+V in opencode converts
>   automatically; in any other OpenAI-compatible client, just point your
>   baseURL at the proxy. No saving the image to disk, no extra tools.
> - **No model switching, no context break** — stay on DeepSeek in one
>   conversation; conversion happens behind the scenes.
> - **Nothing touches disk** — images are sent as in-memory base64 data URLs,
>   no temp files, no residue on your machine.
> - **Cheap** — uses a small vision model (gpt-4o-mini / qwen3.5-omni-flash),
>   ~0.01 USD per image, far cheaper than multimodal big models.
> - **Universal** — one idea, three forms (proxy / MCP / opencode plugin):
>   works with Cursor, Cherry Studio, Claude Desktop, opencode, and more.
> - **Privacy-first** — images go only to the vision service *you* configure;
>   keys come from env vars, zero hardcoded secrets in code.

---

## 你需要的两样东西

1. **一个支持图片的 API**（视觉模型）。
   - 需要一个 OpenAI 兼容的视觉 API（`/v1/chat/completions`，`image_url` 传图）。
   - 常见选择：`https://api.openai.com/v1`（gpt-4o-mini）、各类 OpenAI 兼容网关（如 geekai、硅基流动、OpenRouter）自带的视觉模型。
   - 需要 **VISION_API_KEY** 和视觉模型名。

2. **Node.js >= 18**（运行本目录里的代码）。

---

## 三种接入方式（按你的终端选一个）

### 方式 A：任何 OpenAI 兼容客户端 —— 用 `vision-proxy.mjs`（最通用）

Cursor、Cherry Studio、LobeChat、自写脚本等，只要支持自定义 API 地址，都能用。

**原理**：起一个本地代理，监听 `9000` 端口。你把客户端的 API 地址改成
`http://localhost:9000/v1`，模型名填你真正的文本模型（如 `deepseek-chat`）。
代理收到请求 → 把消息里的图片转成文字 → 转发给真正的 DeepSeek。

**步骤**：
```bash
# 1. 设置环境变量（Windows: set / Linux/mac: export）
set PORT=9000
set VISION_API_KEY=你的视觉API密钥
set VISION_BASE_URL=https://你的视觉服务/v1
set VISION_MODEL=gpt-4o-mini
set TARGET_API_KEY=你的DeepSeek密钥
set TARGET_BASE_URL=https://api.deepseek.com/v1
# 网络访问视觉服务慢/不通时，加代理：
# set HTTPS_PROXY=http://127.0.0.1:7890

# 2. 启动
node vision-proxy.mjs

# 3. 客户端配置
#    API 地址(baseURL): http://localhost:9000/v1
#    模型名: 你的真实文本模型，如 deepseek-chat
#    密钥: 随便填（或留空）
```

**注意**：代理只改图片，其余（工具调用、流式输出）原样透传。视觉模型消耗的是
`VISION_API_KEY` 的钱，文本模型消耗的是 `TARGET_API_KEY` 的钱。

---

### 方式 B：支持 MCP 的终端（Cursor、Claude Desktop、Cherry Studio 等）—— 用 `mcp-server/`

很多客户端支持 MCP（Model Context Protocol）。模型遇到图片时，会**主动调用**
`analyze_image` 工具来"看图"。

**步骤**：
```bash
# 1. 安装依赖
cd mcp-server
npm install

# 2. 在客户端里添加 MCP server（以 Cursor 为例，项目根目录 .cursor/mcp.json）：
# {
#   "mcpServers": {
#     "vision-bridge": {
#       "command": "node",
#       "args": ["C:/绝对路径/mcp-server/index.js"],
#       "env": {
#         "VISION_API_KEY": "你的视觉API密钥",
#         "VISION_BASE_URL": "https://你的视觉服务/v1",
#         "VISION_MODEL": "gpt-4o-mini",
#         "HTTPS_PROXY": "http://127.0.0.1:7890"   // 网络需要时
#       }
#     }
#   }
# }

# 3. 在对话里粘贴图片，然后告诉模型"分析这张图片"
```

客户端支持的 MCP 配置位置：
- **Cursor**：`.cursor/mcp.json` 或 Settings → MCP
- **Claude Desktop**：`claude_desktop_config.json`
- **Cherry Studio / LobeChat**：设置 → 工具 / MCP

---

### 方式 C：opencode —— 用 `opencode-plugin/vision-bridge.ts`（全自动）

opencode 1.17.x 用户可自动转换：**粘贴图片后无需任何提示，自动识别**。

**步骤**：
```bash
# 1. 把 vision-bridge.ts 放到配置目录的 plugins/ 下
#    Windows:  C:\Users\你的用户名\.config\opencode\plugins\
#    macOS/Linux: ~/.config/opencode/plugins/

# 2. 设环境变量（在启动 opencode 的 shell 里）：
#    VISION_API_KEY=你的视觉API密钥
#    VISION_BASE_URL=https://你的视觉服务/v1
#    VISION_MODEL=gpt-4o-mini
#    （可选）HTTPS_PROXY=http://127.0.0.1:7890

# 3. 完全退出并重启 opencode，粘贴截图测试。
```

> 插件格式说明：这是 opencode **函数式插件**格式
> `export default async () => ({ "experimental.chat.messages.transform": ... })`，
> 在 1.17.x 实测有效。新版 opencode（v2 插件 API）可能不兼容，届时用方式 A 或 B。

---

## 环境变量速查

| 变量 | 作用 | 默认值 |
|---|---|---|
| `VISION_API_KEY` | 视觉模型密钥 | 无（必填） |
| `VISION_BASE_URL` | 视觉服务地址 | `https://api.openai.com/v1` |
| `VISION_MODEL` | 视觉模型名 | `gpt-4o-mini` |
| `VISION_MAX_TOKENS` | 描述最大长度 | `2048` |
| `TARGET_API_KEY` | 真实文本模型密钥（方式 A） | 无 |
| `TARGET_BASE_URL` | 真实文本模型地址（方式 A） | `https://api.deepseek.com/v1` |
| `PORT` | 代理端口（方式 A） | `9000` |
| `HTTPS_PROXY` | 上游网络代理（访问慢/不通时） | 无 |

---

## 常见问题

**1. 报 "Vision API error 4xx"**
- 401/403：VISION_API_KEY 不对或服务不认你的密钥。
- 400 且提到 image size：图片过小（小于 10px）或格式不支持，换正常截图。

**2. 报 "fetch failed" / 连接超时（国内网络）**
- 你的网络访问视觉服务（如 api.openai.com）不通。
- 设置 `HTTPS_PROXY=http://127.0.0.1:代理端口`（Clash/V2Ray 等本地代理）。
- 验证：`curl -x http://127.0.0.1:7890 https://你的视觉服务/v1/models`。

**3. 代理启动了但客户端连不上**
- 确认客户端 baseURL 是 `http://localhost:9000/v1`（含 `/v1`）。
- 确认端口没被占用：换 `PORT` 或用 `netstat -ano | findstr 9000`。

**4. 费用**
- 视觉识别一次约 0.01~0.1 元（取决于模型和服务商），远低于文本模型成本。
- 图片发送时以 base64 内联，**不会上传到第三方存储**，但会发送到你配置的视觉服务。

**5. 密钥安全**
- 本包不含任何密钥。所有密钥通过环境变量注入。
- 分享前请确认：代码里没有你的密钥、机器名、代理端口等个人信息。

---

## 目录结构

```
VisionBridge/
├── README.md                # 本文件
├── vision-proxy.mjs         # 方式 A：通用 OpenAI 兼容代理
├── mcp-server/              # 方式 B：MCP 工具（analyze_image）
│   ├── index.js
│   └── package.json
└── opencode-plugin/         # 方式 C：opencode 全自动插件
    └── vision-bridge.ts
```

## 原理细节（给想自己改的人）

- 视觉部分走 **OpenAI 兼容** `POST {base}/chat/completions`，`content` 数组里
  放 `{ type: "image_url", image_url: { url: "data:image/png;base64,..." } }`。
- 图片以 base64 data URL 形式内联传输，不依赖文件路径，跨机器通用。
- 代理/插件只改"含图片的用户消息"，其余消息和参数（tools、temperature、stream）
  全部原样转发。
