import { test } from "node:test";
import assert from "node:assert/strict";
import { geminiJson, geminiSpeech, geminiStream } from "../lib/gemini.js";
import { allowRequest } from "../server.js";

// Fake Gemini responses: the real API needs a key, so these check our request and parsing.
function fakeFetch(status, body) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(body, { status });
  };
  return calls;
}

test("streamed Gemini reply: text only, thoughts skipped, roles mapped", async () => {
  const chunk = (parts) => `data: ${JSON.stringify({ candidates: [{ content: { parts } }] })}\r\n\r\n`;
  const calls = fakeFetch(200, chunk([{ text: "hidden", thought: true }]) + chunk([{ text: "Drink " }]) + chunk([{ text: "water." }]));
  let out = "";
  for await (const t of geminiStream("rules", [{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }, { role: "user", content: "fever" }])) out += t;
  assert.equal(out, "Drink water.");
  assert.match(calls[0].url, /:streamGenerateContent\?alt=sse$/);
  assert.deepEqual(calls[0].body.contents.map((c) => c.role), ["user", "model", "user"]);
  assert.equal(calls[0].body.systemInstruction.parts[0].text, "rules");
});

test("report extraction sends the file inline and parses JSON", async () => {
  const calls = fakeFetch(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"is_report":true}' }] } }] }));
  const out = await geminiJson("read it", { schema: { type: "object" }, file: { mimeType: "application/pdf", data: "QUJD" } });
  assert.deepEqual(out, { is_report: true });
  assert.deepEqual(calls[0].body.contents[0].parts[0], { inlineData: { mimeType: "application/pdf", data: "QUJD" } });
  assert.equal(calls[0].body.generationConfig.responseMimeType, "application/json");
});

test("Gemini errors become codes the page understands", async () => {
  fakeFetch(429, "quota");
  await assert.rejects(geminiJson("x", { schema: {} }), { code: "busy" });
  fakeFetch(400, '{"error":{"message":"API key not valid"}}');
  await assert.rejects(geminiJson("x", { schema: {} }), { code: "missing_key" });
});

test("an overloaded model falls back to the lighter one", async () => {
  const urls = [];
  const replies = [new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }),
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), { status: 200 })];
  globalThis.fetch = async (url) => (urls.push(url), replies.shift());
  assert.deepEqual(await geminiJson("x", { schema: {} }), { ok: true });
  assert.equal(urls.length, 2);
  assert.match(urls[0], /gemini-3\.6-flash:/);
  assert.match(urls[1], /gemini-3\.5-flash-lite:/);
  fakeFetch(503, "busy"); // both overloaded: the page is told to try again
  await assert.rejects(geminiJson("x", { schema: {} }), { code: "busy" });
});

test("a used-up free quota on the main model falls back too (quotas are per model)", async () => {
  const urls = [];
  const replies = [new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 429 }),
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), { status: 200 })];
  globalThis.fetch = async (url) => (urls.push(url), replies.shift());
  assert.deepEqual(await geminiJson("x", { schema: {} }), { ok: true });
  assert.match(urls[1], /gemini-3\.5-flash-lite:/);
});

test("read-aloud asks a speech model for audio and falls back to the lighter one", async () => {
  const calls = [];
  const replies = [new Response("busy", { status: 503 }),
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: "UklGRg==" } }] } }] }), { status: 200 })];
  globalThis.fetch = async (url, init) => (calls.push({ url, body: JSON.parse(init.body) }), replies.shift());
  assert.deepEqual(await geminiSpeech("ಜ್ವರ"), { mimeType: "audio/wav", data: "UklGRg==" });
  assert.match(calls[0].url, /gemini-3\.8-flash-tts:/);
  assert.match(calls[1].url, /gemini-3\.8-flash-lite-tts:/);
  assert.deepEqual(calls[0].body.generationConfig.responseModalities, ["AUDIO"]);
  assert.match(calls[0].body.contents[0].parts[0].text, /ಜ್ವರ$/);
});

test("rate limit: 20 AI requests per visitor per 10 minutes", () => {
  const t = 1_000_000;
  for (let i = 0; i < 20; i++) assert.ok(allowRequest("1.2.3.4", t + i));
  assert.equal(allowRequest("1.2.3.4", t + 21), false);
  assert.ok(allowRequest("5.6.7.8", t + 22)); // other visitors unaffected
  assert.ok(allowRequest("1.2.3.4", t + 600e3 + 1)); // window passes
});
