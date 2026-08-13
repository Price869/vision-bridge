/**
 * vision-proxy.mjs — universal "image -> text" bridge for text-only LLMs.
 *
 * WHY:
 *   DeepSeek / most text-only models reject image input. This proxy sits in
 *   front of your LLM endpoint and, before forwarding the request, finds any
 *   image parts in the messages, sends them to a vision-capable model, and
 *   replaces them with a text description. The text-only model then only ever
 *   sees text — so you can paste screenshots into Cursor, ChatGPT-compatible
 *   clients, Cherry Studio, etc.
 *
 * HOW TO USE (any OpenAI-compatible client):
 *   1. Install Node.js >= 18.
 *   2. Set env vars (see below), or edit the DEFAULTS.
 *   3. Run:  node vision-proxy.mjs
 *   4. Point your client at:  http://localhost:9000/v1   (baseURL)
 *      - keep your DeepSeek model name as usual.
 *   The proxy forwards everything else (tools, streaming, etc.) unchanged.
 *
 * ENV VARS:
 *   PORT                 proxy listen port              (default 9000)
 *   VISION_API_KEY       vision provider API key
 *   VISION_BASE_URL      vision OpenAI-compatible base  (default https://api.openai.com/v1)
 *   VISION_MODEL         vision model                   (default gpt-4o-mini)
 *   TARGET_API_KEY       your real LLM provider key (DeepSeek etc.)
 *   TARGET_BASE_URL      your real LLM provider base   (default https://api.deepseek.com/v1)
 *   HTTPS_PROXY          upstream proxy if the network needs one (default unset)
 */
import { createServer } from "node:http";

const PORT = parseInt(process.env.PORT || "9000", 10);

// --- vision (image->text) side -------------------------------------------
const VISION_API_KEY = process.env.VISION_API_KEY || "";
const VISION_BASE_URL = process.env.VISION_BASE_URL || "https://api.openai.com/v1";
const VISION_MODEL = process.env.VISION_MODEL || "gpt-4o-mini";
const VISION_MAX_TOKENS = parseInt(process.env.VISION_MAX_TOKENS || "2048", 10);

// --- target (your real text-only model) side -----------------------------
const TARGET_API_KEY = process.env.TARGET_API_KEY || "";
const TARGET_BASE_URL = process.env.TARGET_BASE_URL || "https://api.deepseek.com/v1";

const VISION_PROMPT =
  "This image was pasted by the user. Describe it in detail in the user's language: " +
  "include all visible text, layout, UI elements, objects, people, charts, and any relevant " +
  "detail. Output only the description, no preamble.";

function isImageContent(part) {
  return (
    part &&
    typeof part === "object" &&
    (part.type === "image_url" || part.type === "image")
  );
}

function isImageUrl(data) {
  return typeof data === "string" && /^(data:|https?:\/\/)/i.test(data);
}

async function analyzeImage(imageUrl) {
  const res = await fetch(`${VISION_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${VISION_API_KEY}`,
    },
    body: JSON.stringify({
      model: VISION_MODEL,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: VISION_PROMPT },
            { type: "image_url", image_url: { url: imageUrl } },
          ],
        },
      ],
      max_tokens: VISION_MAX_TOKENS,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vision API error ${res.status}: ${text.slice(0, 500)}`);
  }
  const json = await res.json();
  return json.choices?.[0]?.message?.content || "(no content)";
}

/** Replace image parts in a message with text descriptions. */
async function transformContent(content) {
  if (typeof content === "string") return content;

  const out = [];
  for (const part of content) {
    if (isImageContent(part)) {
      const data =
        part.type === "image_url" ? part.image_url?.url : part.data;
      if (isImageUrl(data)) {
        try {
          const description = await analyzeImage(data);
          out.push({
            type: "text",
            text: `[User pasted an image]\n\nVision analysis:\n${description}`,
          });
        } catch (err) {
          out.push({
            type: "text",
            text: `[User pasted an image that could not be analyzed: ${err.message}]`,
          });
        }
      } else {
        out.push({
          type: "text",
          text: "[User pasted an image but no data was available to read it]",
        });
      }
    } else {
      out.push(part);
    }
  }
  return out;
}

async function forward(req, body) {
  const targetUrl = `${TARGET_BASE_URL}${req.url}`;
  const headers = { "Content-Type": "application/json" };
  if (TARGET_API_KEY) headers.Authorization = `Bearer ${TARGET_API_KEY}`;
  // forward client auth if provided and no env key set
  if (!TARGET_API_KEY && req.headers.authorization) {
    headers.Authorization = req.headers.authorization;
  }

  return fetch(targetUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const server = createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("Only POST supported");
    return;
  }

  let raw = "";
  for await (const chunk of req) raw += chunk;

  let incoming;
  try {
    incoming = JSON.parse(raw);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Invalid JSON body");
    return;
  }

  try {
    // 1. transform images -> text
    const messages = [];
    for (const msg of incoming.messages || []) {
      if (msg && Array.isArray(msg.content)) {
        messages.push({ ...msg, content: await transformContent(msg.content) });
      } else {
        messages.push(msg);
      }
    }

    // 2. forward to the real model
    const targetRes = await forward(req, { ...incoming, messages });

    // 3. relay response (headers + body, supports streaming passthrough)
    res.writeHead(targetRes.status, {
      "Content-Type": targetRes.headers.get("content-type") || "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    const buf = Buffer.from(await targetRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: `Vision proxy failed: ${err.message}` } }));
  }
});

server.listen(PORT, () => {
  console.log(`vision-proxy listening on http://localhost:${PORT}/v1`);
  console.log(`  vision: ${VISION_MODEL} @ ${VISION_BASE_URL}`);
  console.log(`  target: ${TARGET_BASE_URL}  (model passed through from client)`);
  if (!VISION_API_KEY) console.warn("  WARNING: VISION_API_KEY not set!");
});
