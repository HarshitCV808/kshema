import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { findRedFlags } from "./lib/redflags.js";
import { LANGS, LEVELS, REPORT_PROMPT, REPORT_SCHEMA, RX_PROMPT, RX_SCHEMA, SYSTEM_PROMPT } from "./lib/prompts.js";
import { HttpError, LOCAL_MODEL, localJson, localStream, pdfText } from "./lib/local-ai.js";
import { GEMINI_MODEL, geminiJson, geminiSpeech, geminiStream } from "./lib/gemini.js";

const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// Only this computer can reach the site by default, so nobody on the same Wi-Fi can use your
// AI (or your API credit). Set HOST=0.0.0.0 to test from a phone on your network.
const HOST = process.env.HOST || "127.0.0.1";
const MODEL = "claude-opus-5-5";
// Which AI answers: Claude if an Anthropic key is set, else Gemini if a Gemini key is set
// (the online demo), else the free local model through Ollama.
const PROVIDER = process.env.ANTHROPIC_API_KEY ? "claude" : process.env.GEMINI_API_KEY ? "gemini" : "local";
const PROVIDER_NAME = { claude: MODEL, gemini: `${GEMINI_MODEL} (Google)`, local: `${LOCAL_MODEL} via Ollama` }[PROVIDER];
// Server-side refusal fallback: if a safety classifier declines (health topics can trip
// one by mistake), the API re-runs the request on Anthropic's recommended fallback model.
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
// Accounts are on only when a Supabase project is configured. The anon key is meant to be public:
// row-level security in the database, not this key, keeps each account's records private.
// Settings are often pasted with extra words around them, so the address and key are picked out of the
// value; anything unusable turns accounts off with a log line instead of crashing the whole site.
export function supabaseConfig(env) {
  if (!env.SUPABASE_URL && !env.SUPABASE_ANON_KEY) return null;
  const url = env.SUPABASE_URL?.match(/https:\/\/[a-z0-9-]+\.supabase\.co|http:\/\/(?:localhost|127\.0\.0\.1):\d+/i)?.[0]; // localhost: a stand-in for tests
  const anonKey = env.SUPABASE_ANON_KEY?.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_publishable_[\w-]+/)?.[0];
  if (url && anonKey) return { url, anonKey };
  console.error(`Accounts are off: ${url ? "" : "SUPABASE_URL should be like https://abc.supabase.co. "}${anonKey ? "" : "SUPABASE_ANON_KEY should be the anon or publishable key."}`);
  return null;
}
const SUPABASE = supabaseConfig(process.env);
const MAX_BODY = 15 * 1024 * 1024; // reports arrive as base64
const REPORT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

let client;
const anthropic = () => (client ??= new Anthropic());

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, "too_large");
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_json");
  }
}

// Map errors to codes the page translates. Most specific first.
function errorCode(err) {
  if (err instanceof HttpError) return err.code;
  if (err instanceof Anthropic.AuthenticationError || /api key|apiKey|credentials/i.test(err?.message)) return "missing_key";
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) return "busy";
  if (err instanceof Anthropic.APIConnectionError) return "offline";
  return "failed";
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const lang = (code) => LANGS[code] || LANGS.en;

// Trust boundary: the page sends history, but we only pass well-formed text turns,
// merged so roles alternate and the last turn is the user's.
// The newest question alone is screened for red flags. cleanMessages merges an unanswered earlier
// question into it, and that one already raised its alarm, so it must not raise it again.
export const latestUserText = (raw) =>
  String(raw.findLast((m) => m?.role === "user" && typeof m.content === "string")?.content ?? "").slice(0, 4000);

export function cleanMessages(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, "bad_messages");
  const out = [];
  for (const m of raw.slice(-24)) {
    if (!["user", "assistant"].includes(m?.role) || typeof m.content !== "string") continue;
    const content = m.content.trim().slice(0, 4000);
    if (!content) continue;
    const prev = out.at(-1);
    if (prev?.role === m.role) prev.content += `\n\n${content}`;
    else out.push({ role: m.role, content });
  }
  while (out[0]?.role === "assistant") out.shift();
  if (out.at(-1)?.role !== "user") throw new HttpError(400, "bad_messages");
  return out;
}

async function* claudeStream(patient, messages, signal) {
  const stream = anthropic().beta.messages.stream(
    {
      model: MODEL,
      max_tokens: 16000,
      ...FALLBACK,
      output_config: { effort: "medium" },
      system: [
        { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
        { type: "text", text: patient },
      ],
      messages,
    },
    { signal },
  );
  for await (const ev of stream) {
    if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
  }
  if ((await stream.finalMessage()).stop_reason === "refusal") throw new HttpError(422, "refused");
}

async function chat(req, res) {
  const body = await readJson(req);
  const messages = cleanMessages(body.messages);
  const flags = findRedFlags(latestUserText(body.messages));
  const record = String(body.context || "").slice(0, 20000);

  const levels = (LEVELS[body.lang] || LEVELS.en).map((l) => `**${l}**`).join(", ");
  let patient = `Reply in ${lang(body.lang)}. Write the next-step level with exactly one of these labels, in this order of urgency: ${levels}.\n\nPatient record (entered by the patient, may be incomplete):\n${record || "Nothing recorded yet."}`;
  if (flags.length) {
    patient += `\n\nSAFETY: the latest message matched emergency warning signs (${flags.join(", ")}). Open your reply by telling them to call 112 or 108 now${flags.includes("selfharm") ? " and give Tele-MANAS 14416" : ""}.`;
  }

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  if (flags.length) send({ type: "redflag", kinds: flags });

  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const system = `${SYSTEM_PROMPT}\n\n${patient}`;
    const text =
      PROVIDER === "claude" ? claudeStream(patient, messages, abort.signal)
      : PROVIDER === "gemini" ? geminiStream(system, messages, abort.signal)
      : localStream(system, messages, abort.signal);
    for await (const t of text) send({ type: "text", text: t });
    send({ type: "done" });
  } catch (err) {
    if (!res.destroyed) send({ type: "error", code: errorCode(err) });
    console.error("chat:", err?.message);
  }
  res.end();
}

// Read a document (PDF or photo) into JSON matching `schema`, with whichever AI is configured.
async function extract(body, prompt, schema) {
  if (!REPORT_TYPES.includes(body.mediaType) || typeof body.data !== "string" || !body.data) {
    throw new HttpError(400, "bad_file");
  }
  const pdf = body.mediaType === "application/pdf";
  if (PROVIDER === "gemini") return geminiJson(prompt, { schema, file: { mimeType: body.mediaType, data: body.data } });
  if (PROVIDER === "local") {
    if (!pdf) return localJson(prompt, { schema, images: [body.data] });
    const text = await pdfText(body.data);
    if (text.replace(/\s/g, "").length < 40) throw new HttpError(422, "scanned_pdf");
    return localJson(`${prompt}\n\nDocument text:\n${text.slice(0, 40000)}`, { schema });
  }
  const file = pdf
    ? { type: "document", source: { type: "base64", media_type: body.mediaType, data: body.data } }
    : { type: "image", source: { type: "base64", media_type: body.mediaType, data: body.data } };
  const msg = await anthropic().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    ...FALLBACK,
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: [file, { type: "text", text: prompt }] }],
  });
  if (msg.stop_reason === "refusal") throw new HttpError(422, "refused");
  try {
    return JSON.parse(msg.content.find((b) => b.type === "text")?.text);
  } catch {
    throw new HttpError(502, "failed");
  }
}

async function report(req, res) {
  const body = await readJson(req);
  sendJson(res, 200, await extract(body, `${REPORT_PROMPT}\nWrite title and summary in ${lang(body.lang)}.`, REPORT_SCHEMA));
}

// A short piece of a reply as speech. The page sends ~300 characters at a time: a long reply
// as one WAV would pass Vercel's 4.5 MB response limit, and short pieces start playing sooner.
async function speak(req, res) {
  const body = await readJson(req);
  const text = String(body.text || "").trim().slice(0, 400);
  if (!text) throw new HttpError(400, "failed");
  if (PROVIDER !== "gemini") throw new HttpError(501, "no_voice");
  const audio = await geminiSpeech(text);
  res.writeHead(200, { "content-type": audio.mimeType, "cache-control": "no-store" });
  res.end(Buffer.from(audio.data, "base64"));
}

// Prescription photo to a draft medicine list; the page asks the family to check every line.
async function prescription(req, res) {
  const body = await readJson(req);
  const out = await extract(body, RX_PROMPT, RX_SCHEMA);
  // Trust boundary: keep only well-formed doses so a misread can't break the page.
  out.medicines = (Array.isArray(out.medicines) ? out.medicines : []).slice(0, 20).map((m) => ({
    name: String(m.name || "").slice(0, 80),
    strength: String(m.strength || "").slice(0, 40),
    pattern: [0, 1, 2].map((i) => Math.min(10, Math.max(0, Number(m.pattern?.[i]) || 0))),
    food: ["before", "after", "with", "anytime"].includes(m.food) ? m.food : "after",
    days: Math.min(365, Math.max(0, Math.round(Number(m.days) || 0))),
    as_needed: Boolean(m.as_needed),
  })).filter((m) => m.name);
  sendJson(res, 200, out);
}

async function serveStatic(req, res) {
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    return sendJson(res, 400, { error: "bad_path" });
  }
  const file = normalize(join(PUBLIC, path === "/" ? "index.html" : path));
  if (!file.startsWith(PUBLIC)) return sendJson(res, 403, { error: "forbidden" });
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", ...SECURITY_HEADERS });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "not_found" });
  }
}

// Pages may only load scripts from this server and fonts from Google Fonts. Inline style
// attributes are allowed because the page sets per-medicine colours with them.
const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self' blob: data:; " +
    `img-src 'self' data: blob:; connect-src 'self'${SUPABASE ? ` ${new URL(SUPABASE.url).origin}` : ""}; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'`,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// Public-demo protection: each visitor gets 20 AI requests per 10 minutes and the whole site
// 300 per hour, so one person can't use up a free API quota.
// shortcut: counts live in memory and reset on restart; use a shared store if there are several servers.
const hits = new Map();
export function allowRequest(ip, now = Date.now()) {
  const recent = (k, ms) => (hits.get(k) ?? []).filter((t) => now - t < ms);
  const mine = recent(ip, 600e3);
  const all = recent("*", 3600e3);
  if (mine.length >= 20 || all.length >= 300) return false;
  if (hits.size > 5000) hits.clear(); // keeps memory bounded if many visitors pass through
  hits.set(ip, [...mine, now]);
  hits.set("*", [...all, now]);
  return true;
}

// One handler for both the local server and the Vercel functions in api/.
export async function handle(req, res) {
  try {
    if (req.method === "GET" && req.url === "/api/info") return sendJson(res, 200, { provider: PROVIDER, supabase: SUPABASE });
    if (req.method === "POST" && req.url.startsWith("/api/")) {
      // Behind a host's proxy (Vercel, Render) the visitor's address is the first x-forwarded-for entry.
      const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
      if (!allowRequest(ip)) return sendJson(res, 429, { error: "busy" });
    }
    if (req.method === "POST" && req.url === "/api/chat") return await chat(req, res);
    if (req.method === "POST" && req.url === "/api/report") return await report(req, res);
    if (req.method === "POST" && req.url === "/api/prescription") return await prescription(req, res);
    if (req.method === "POST" && req.url === "/api/speak") return await speak(req, res);
    if (req.method === "GET") return await serveStatic(req, res);
    sendJson(res, 405, { error: "method_not_allowed" });
  } catch (err) {
    console.error(req.url, err?.message);
    const code = errorCode(err);
    const status = err.status || (code === "missing_key" ? 503 : 500);
    if (!res.headersSent) sendJson(res, status, { error: code });
    else res.end();
  }
}

const server = http.createServer(handle);

// Tests import this file for its helpers, so only listen when run directly.
if (import.meta.main) server.listen(PORT, HOST, () =>
  console.log(`Kshema running at http://${HOST === "127.0.0.1" ? "localhost" : HOST}:${PORT} (assistant: ${PROVIDER_NAME})`),
);
