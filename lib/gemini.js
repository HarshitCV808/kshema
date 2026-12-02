// Google Gemini, used when GEMINI_API_KEY is set (the online demo on Vercel).
// Free-tier requests may be used by Google to improve its products, so the page tells
// demo users to enter made-up details only.
import { HttpError } from "./local-ai.js";

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.6-flash";
// Free-tier Flash models often answer 503 "high demand" or 429 (quota, counted per model); the lighter model is the fallback.
const FALLBACK = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
const MODELS = [...new Set([GEMINI_MODEL, FALLBACK])];
// No response headers by then counts as overloaded. A streamed chat reply starts within seconds;
// report reading sends its headers only once the whole answer is ready, so it gets longer.
const firstByteMs = (method) => (method.startsWith("stream") ? 12_000 : 30_000);
// Low thinking keeps replies quick; the fixed safety rules run outside the model anyway.
const THINKING = { thinkingConfig: { thinkingLevel: "LOW" } };

async function call(method, body, signal, models = MODELS) {
  for (const [i, model] of models.entries()) {
    const last = i === models.length - 1;
    const slow = new AbortController();
    const wait = firstByteMs(method);
    const timer = setTimeout(() => slow.abort(), wait);
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, slow.signal]) : slow.signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err; // the visitor left
      if (!slow.signal.aborted) throw new HttpError(502, "offline");
      console.error("gemini:", model, "sent nothing for", wait / 1000, "s");
      if (last) throw new HttpError(503, "busy");
      continue;
    } finally {
      clearTimeout(timer); // only the wait for headers is limited, never a reply that is streaming
    }
    if (res.ok) return res;
    const detail = await res.text();
    console.error("gemini:", model, res.status, detail.slice(0, 300));
    if ([429, 500, 503].includes(res.status) && !last) continue; // overloaded or out of free quota: try the lighter model (its quota is separate)
    if ([429, 500, 503].includes(res.status)) throw new HttpError(429, "busy"); // free-tier limit or overload
    if ([401, 403].includes(res.status) || /API key/i.test(detail)) throw new HttpError(503, "missing_key");
    throw new HttpError(502, "failed");
  }
}

// Reply text from one response chunk, skipping the model's internal thought parts.
const textOf = (r) =>
  (r.candidates?.[0]?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");

export async function* geminiStream(system, messages, signal) {
  const res = await call("streamGenerateContent?alt=sse", {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: THINKING,
  }, signal);
  let buf = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const ev = JSON.parse(line.slice(5));
      if (ev.promptFeedback?.blockReason) throw new HttpError(422, "refused");
      const text = textOf(ev);
      if (text) yield text;
    }
  }
}

// One answer constrained to a JSON schema. Gemini reads PDFs and images directly.
export async function geminiJson(prompt, { schema, file }) {
  const res = await call("generateContent", {
    contents: [{ role: "user", parts: [...(file ? [{ inlineData: file }] : []), { text: prompt }] }],
    generationConfig: { ...THINKING, responseMimeType: "application/json", responseJsonSchema: schema },
  });
  try {
    return JSON.parse(textOf(await res.json()));
  } catch {
    throw new HttpError(502, "failed");
  }
}

// Read-aloud for phones with no Kannada or Hindi voice. Gemini's speech models answer with a WAV file.
const TTS_MODELS = [...new Set([process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"])];
export async function geminiSpeech(text) {
  const res = await call("generateContent", {
    contents: [{ role: "user", parts: [{ text: `Say in a warm, calm, unhurried voice: ${text}` }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Sulafat" } } } },
  }, undefined, TTS_MODELS);
  const audio = (await res.json()).candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!audio?.data) throw new HttpError(502, "failed");
  return audio;
}
