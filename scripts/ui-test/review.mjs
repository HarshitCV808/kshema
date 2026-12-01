// Full-format review: every screen at 320/390/768/1024/1440 px in English, Kannada and Hindi, normal and
// large text, light and dark. Reports layout overflow, accessibility problems (axe), page errors, offline
// use and print. Usage: node scripts/ui-test/review.mjs http://localhost:3479/
import { chromium, webkit } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const SITE = process.argv[2] || "http://localhost:3479/";
const VIEWS = ["today", "meds", "readings", "ask", "more", "check", "visits", "reports", "family", "id", "summary", "settings", "help", "privacy"];
const findings = new Set();
const note = (s) => findings.add(s);

async function open(browser, { width, height, lang = "en", textSize = "normal", theme = "light" }) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => note(`page error (${width}px ${lang}): ${e.message}`));
  await page.goto(SITE);
  await page.evaluate(({ lang, textSize }) => import("/logic.js").then((m) => localStorage.setItem("kshema.v1", JSON.stringify({
    v: 2, notified: {}, activeId: "demo-amma", people: m.demoFamily(),
    settings: { lang, theme: "system", textSize, consent: true, guest: true, slotTimes: { morning: "08:00", afternoon: "14:00", night: "21:00" } },
  }))), { lang, textSize });
  await page.reload();
  await page.waitForTimeout(500);
  return { ctx, page };
}

const overflow = () => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page ${document.documentElement.scrollWidth}px wide`);
  for (const el of document.querySelectorAll("main *, .top *")) {
    const r = el.getBoundingClientRect();
    if (r.width && r.right > vw + 1 && !el.closest(".table-wrap, .chart")) { out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${el.textContent.trim().slice(0, 24)}"`); break; }
  }
  // text cut off inside its own box (not scroll areas)
  for (const el of document.querySelectorAll("main button, main a, .tabs a, .top button, main h1, main h2, main h3")) {
    if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow !== "visible" && !el.closest(".table-wrap")) { out.push(`clipped: ${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 24)}"`); break; }
  }
  // dock items narrower than a 44px tap target
  for (const a of document.querySelectorAll(".dock-links a")) if (a.getBoundingClientRect().width < 44) { out.push(`dock tab under 44px: "${a.textContent.trim()}"`); break; }
  return out;
};

const engines = { chromium, webkit };
for (const [engineName, engine] of Object.entries(engines)) {
  const browser = await engine.launch();
  for (const width of [320, 390, 768, 1024, 1440]) for (const lang of ["en", "kn", "hi"]) for (const textSize of ["normal", "large"]) {
    if (engineName === "webkit" && (lang !== "en" || textSize !== "normal")) continue; // WebKit: layout only, English
    const { ctx, page } = await open(browser, { width, height: width < 700 ? 844 : 900, lang, textSize });
    for (const v of VIEWS) {
      await page.evaluate((h) => (location.hash = h), "#" + v);
      await page.waitForTimeout(120);
      for (const o of await page.evaluate(overflow)) note(`${engineName} ${width}px ${lang} ${textSize} #${v}: ${o}`);
    }
    await ctx.close();
  }
  await browser.close();
}

// Accessibility: axe on every screen, light and dark, at phone and desktop sizes.
{
  const browser = await chromium.launch();
  for (const theme of ["light", "dark"]) for (const width of [390, 1440]) {
    const { ctx, page } = await open(browser, { width, height: 900, theme });
    for (const v of VIEWS) {
      await page.evaluate((h) => (location.hash = h), "#" + v);
      await page.waitForTimeout(400); // let the entrance animation finish so colours are final
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      for (const x of r.violations) note(`axe ${theme} ${width}px #${v}: ${x.id} (${x.impact}) x${x.nodes.length}: ${x.nodes[0].target.join(" ")} ${x.nodes[0].failureSummary?.split("\n")[1]?.trim() ?? ""}`.slice(0, 260));
    }
    // the sheets: add medicine, emergency
    for (const [h, sel] of [["#meds", '.page-head [data-action="open-med"]'], ["#today", ".sos"], ["#today", "#who"]]) {
      await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(200);
      await page.click(sel); await page.waitForTimeout(500);
      const r = await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      for (const x of r.violations) note(`axe ${theme} ${width}px sheet ${sel}: ${x.id} (${x.impact}) x${x.nodes.length}: ${x.nodes[0].target.join(" ")}`);
      await page.keyboard.press("Escape"); await page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
    }
    await ctx.close();
  }

  // Offline: load once, go offline, reload; the app shell and records must still open.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(SITE);
  await page.waitForTimeout(1500); // service worker installs
  await page.reload(); await page.waitForTimeout(800);
  await ctx.setOffline(true);
  await page.reload().catch((e) => note(`offline reload failed: ${e.message}`));
  await page.waitForTimeout(800);
  const offline = await page.evaluate(() => ({ title: document.title, tabs: document.querySelectorAll(".dock-links a").length, font: document.fonts.check("700 20px 'Bricolage Grotesque'") })).catch(() => null);
  if (!offline?.tabs) note(`offline: app did not open (${JSON.stringify(offline)})`);
  else if (!offline.font) note("offline: heading font not cached");
  await ctx.close();

  // Print: the doctor summary and medical ID print without the app chrome.
  const p2 = (await open(browser, { width: 1024, height: 900 })).page;
  await p2.emulateMedia({ media: "print" });
  for (const v of ["summary", "id"]) {
    await p2.evaluate((h) => (location.hash = h), "#" + v); await p2.waitForTimeout(300);
    const chrome = await p2.evaluate(() => [".top", ".tabs", ".back"].filter((s) => { const e = document.querySelector(s); return e && getComputedStyle(e).display !== "none"; }));
    if (chrome.length) note(`print #${v}: still shows ${chrome.join(", ")}`);
    await p2.pdf({ path: `/tmp/kshema-${v}.pdf` }).catch(() => {});
  }
  await browser.close();
}

console.log(findings.size ? [...findings].join("\n") : "no findings");
console.log(`\n${findings.size} findings`);
