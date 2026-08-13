/**
 * vision-bridge plugin
 *
 * opencode 1.17.x plugin format:
 *   default export = (input) => Promise<Hooks>
 *
 * Hooks:
 *   "experimental.chat.messages.transform": async (input, output) => { ... }
 *     - output.messages: array of messages, each with .info/.parts
 *
 * Converts pasted images into text descriptions via an OpenAI-compatible
 * vision API so a text-only model (deepseek) can "see" them.
 *
 * CONFIGURATION (all via environment variables, nothing hardcoded):
 *   VISION_API_KEY   vision provider API key            (required)
 *   VISION_BASE_URL  vision OpenAI-compatible base      (default https://api.openai.com/v1)
 *   VISION_MODEL     vision model                       (default gpt-4o-mini)
 *   VISION_MAX_TOKENS max description tokens            (default 2048)
 *   HTTPS_PROXY      upstream proxy if network needs one (optional)
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const API_KEY = process.env.VISION_API_KEY || "";
const BASE_URL = process.env.VISION_BASE_URL || "https://api.openai.com/v1";
const MODEL = process.env.VISION_MODEL || "gpt-4o-mini";
const MAX_TOKENS = parseInt(process.env.VISION_MAX_TOKENS || "2048", 10);

if (!API_KEY) {
  console.warn("[vision-bridge] WARNING: VISION_API_KEY is not set; image pasting will not work until you set it.");
}
console.log(`[vision-bridge] plugin loaded (model=${MODEL}, proxy=${process.env.HTTPS_PROXY ?? "none"})`);

function isImage(mime) {
  return typeof mime === "string" && mime.toLowerCase().startsWith("image/");
}

async function partToDataUrl(part) {
  const mime = part.mime || part.mediaType || "image/png";
  const data = part.data ?? part.url;

  if (typeof data === "string") {
    if (data.startsWith("data:")) return data;
    if (/^file:\/\//i.test(data)) {
      return `data:${mime};base64,${readFileSync(fileURLToPath(data)).toString("base64")}`;
    }
    if (/^https?:\/\//i.test(data)) {
      const res = await fetch(data);
      if (!res.ok) throw new Error(`fetch image ${data}: HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      return `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
    }
    if (existsSync(data)) {
      return `data:${mime};base64,${readFileSync(data).toString("base64")}`;
    }
    return `data:${mime};base64,${data}`;
  }

  if (data instanceof Uint8Array) {
    return `data:${mime};base64,${Buffer.from(data).toString("base64")}`;
  }

  throw new Error(`unsupported file part data: ${typeof data}`);
}

async function analyzeImage(dataUrl) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "This image was pasted by the user. Describe it in detail in the user's language: " +
                "include all visible text, layout, UI elements, objects, people, charts, and any " +
                "relevant detail. Output only the description, no preamble.",
            },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      max_tokens: MAX_TOKENS,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vision API error ${res.status}: ${text.slice(0, 500)}`);
  }
  const json = await res.json();
  return json.choices?.[0]?.message?.content || "(no content)";
}

export default async function visionBridge() {
  return {
    "experimental.chat.messages.transform": async (input, output) => {
      if (!output?.messages) return;

      for (const message of output.messages) {
        if (!message || typeof message !== "object" || !Array.isArray(message.parts)) continue;
        for (let i = 0; i < message.parts.length; i++) {
          const part = message.parts[i];
          const mediaType = part?.mediaType ?? part?.mime;
          if (part && part.type === "file" && isImage(mediaType)) {
            try {
              const dataUrl = await partToDataUrl(part);
              const description = await analyzeImage(dataUrl);
              const name = part.filename ? ` (from file: ${part.filename})` : "";
              message.parts[i] = {
                type: "text",
                text: `[User pasted an image${name}]\n\nVision analysis:\n${description}`,
              };
            } catch (err) {
              message.parts[i] = {
                type: "text",
                text: `[User pasted an image that could not be analyzed: ${err.message}]`,
              };
            }
          }
        }
      }
    },
  };
}
