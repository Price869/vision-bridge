import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const API_KEY = process.env.VISION_API_KEY || "";
const BASE_URL = process.env.VISION_BASE_URL || "https://api.openai.com/v1";
const MODEL = process.env.VISION_MODEL || "gpt-4o-mini";
const MAX_TOKENS = parseInt(process.env.VISION_MAX_TOKENS || "1024", 10);

// If your network needs an upstream proxy to reach the vision API, set
// HTTPS_PROXY in the MCP server env. No proxy is hardcoded here.
if (!API_KEY) {
  console.error("[vision-bridge] WARNING: VISION_API_KEY not set; analyze_image will fail until configured.");
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function mimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
  };
  return map[ext] || "image/png";
}

async function analyzeViaAPI(imageUrl, prompt, imagePath) {
  let content;
  if (imagePath) {
    const data = readFileSync(imagePath);
    const mime = mimeFromExt(imagePath);
    content = [
      { type: "text", text: prompt },
      {
        type: "image_url",
        image_url: { url: `data:${mime};base64,${data.toString("base64")}` },
      },
    ];
  } else {
    content = [
      { type: "text", text: prompt },
      { type: "image_url", image_url: { url: imageUrl } },
    ];
  }

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content }],
      max_tokens: MAX_TOKENS,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vision API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content || "(no content)";
}

const server = new McpServer(
  { name: "vision-bridge", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.tool(
  "analyze_image",
  "Analyze an image file or URL using a vision-capable model, and return a text description. Use this when the user asks about an image and your current model cannot see images.",
  {
    source: z
      .string()
      .describe("Absolute file path to a local image, or an http(s) URL to an image."),
    prompt: z
      .string()
      .optional()
      .describe("Optional specific question about the image. Defaults to describing the image in detail."),
  },
  async ({ source, prompt }) => {
    try {
      const isUrl = /^https?:\/\//i.test(source);
      const resolvedPrompt =
        prompt || "Describe this image in detail. Include any text, layout, objects, people, and visual style visible in it. Answer in the user's language.";
      if (isUrl) {
        const text = await analyzeViaAPI(source, resolvedPrompt, null);
        return { content: [{ type: "text", text }] };
      }
      const filePath = path.isAbsolute(source) ? source : path.resolve(__dirname, source);
      const text = await analyzeViaAPI("", resolvedPrompt, filePath);
      return { content: [{ type: "text", text }] };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: `analyze_image failed: ${err.message}` }],
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
