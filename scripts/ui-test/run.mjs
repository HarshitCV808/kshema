// Browser test: starts the server, opens the page in headless Chrome with the demo family,
// runs flows.js inside the page and exits non-zero if any flow fails or the page throws.
// Needs Google Chrome (or set CHROME to another Chromium-based browser).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const PORT = 3477;
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [w, h] = (process.argv[2] || "390x844").split("x").map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// No AI key is passed, so nothing here can reach an outside service.
const server = spawn(process.execPath, ["server.js"], { cwd: root, env: { PATH: process.env.PATH, PORT: String(PORT) }, stdio: "ignore" });
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9337", `--user-data-dir=${mkdtempSync(tmpdir() + "/kshema-ui-")}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
const quit = (code) => { chrome.kill(); server.kill(); process.exit(code); };

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  target = await fetch("http://127.0.0.1:9337/json/list").then((r) => r.json()).then((l) => l.find((t) => t.type === "page")).catch(() => null);
}
if (!target) { console.error("Chrome did not start. Set CHROME to your browser's path."); quit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id);
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.split("\n")[0] || m.params.exceptionDetails.text);
};
const cmd = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const run = async (expression) => (await cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

await cmd("Runtime.enable");
await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
await cmd("Page.navigate", { url: `http://localhost:${PORT}/` });
await sleep(1500);
await run(`import("/logic.js").then((m) => { localStorage.setItem("kshema.v1", JSON.stringify({ v: 2, notified: {}, activeId: "demo-amma",
  settings: { lang: "en", theme: "system", textSize: "normal", consent: true }, people: m.demoFamily() })); return 1; })`);
await run("location.reload(); 1");
await sleep(2000);
const results = (await run(readFileSync(new URL("./flows.js", import.meta.url), "utf8"))) || ["FAIL flows did not run"];
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed${errors.length ? `; page errors: ${errors.join(" | ")}` : ""}`);
ws.close();
quit(failed || errors.length ? 1 : 0);
