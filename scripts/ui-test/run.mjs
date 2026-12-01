// Browser test: starts the server, opens the page with the demo family in WebKit (Safari's engine)
// and Chromium, at phone and laptop sizes, runs flows.js inside the page and fails if any flow fails
// or the page throws. Browsers come from: npx playwright install webkit chromium
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const PORT = 3477;
const URL_ = `http://localhost:${PORT}/`;
const flows = readFileSync(new URL("./flows.js", import.meta.url), "utf8").replace(/^\/\/.*\n/, "");
const engines = { webkit, chromium };
const sizes = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

// No AI key is passed, so nothing here can reach an outside service.
const server = spawn(process.execPath, ["server.js"], { cwd: root, env: { PATH: process.env.PATH, PORT: String(PORT) }, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));

let failed = 0;
try {
  for (const [name, engine] of Object.entries(engines)) {
    const browser = await engine.launch();
    for (const viewport of sizes) {
      const page = await browser.newPage({ viewport, isMobile: name === "chromium" && viewport.width < 700 });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(URL_);
      await page.evaluate(() => import("/logic.js").then((m) => localStorage.setItem("kshema.v1", JSON.stringify({
        v: 2, notified: {}, activeId: "demo-amma", settings: { lang: "en", theme: "system", textSize: "normal", consent: true }, people: m.demoFamily(),
      }))));
      await page.reload();
      await page.waitForTimeout(800);
      const results = await page.evaluate(flows);
      const bad = results.filter((r) => r.startsWith("FAIL"));
      failed += bad.length + errors.length;
      console.log(`${name} ${viewport.width}px: ${results.length - bad.length} passed, ${bad.length} failed${errors.length ? `, page errors: ${errors.join(" | ")}` : ""}`);
      for (const b of bad) console.log("  " + b);
      await page.close();
    }
    await browser.close();
  }
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
