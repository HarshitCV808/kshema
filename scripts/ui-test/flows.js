// Clicks through every main flow of the page and reports PASS or FAIL for each. Run with: npm run test:ui
(async () => {
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const S = () => JSON.parse(localStorage.getItem("kshema.v1"));
  const P = () => { const s = S(); return s.people.find((p) => p.id === s.activeId); };
  const go = async (h) => { location.hash = h; await w(200); };
  const click = async (sel) => { const el = typeof sel === "string" ? $(sel) : sel; if (!el) throw new Error("missing " + sel); el.click(); await w(150); };
  const fill = (name, v) => {
    const el = $(`#sheet [name="${name}"]`); if (!el) throw new Error("no field " + name);
    el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const submit = async () => { const f = $("#sheet form"); if (!f.checkValidity()) throw new Error("form invalid: " + [...f.elements].filter((e) => !e.checkValidity()).map((e) => e.name).join(",")); f.requestSubmit(); await w(250); };
  const confirm = async (v) => { if (!$("#confirm").open) throw new Error("confirm box did not open"); await click(`#confirm button[value="${v}"]`); if ($("#confirm").open) throw new Error("confirm box stayed open"); };
  const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}: expected ${b}, got ${a}`); };
  const ok = (c, m) => { if (!c) throw new Error(m); };
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const results = [];
  const test = async (name, fn) => {
    try { await fn(); results.push("PASS " + name); } catch (e) { results.push("FAIL " + name + ": " + e.message); }
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
    await w(120);
  };

  await test("delete medicine, Delete", async () => { await go("#meds"); const n = P().meds.length; await click('[data-action="del-med"]'); await confirm("yes"); eq(P().meds.length, n - 1, "medicines"); });
  await test("delete medicine, Cancel", async () => { const n = P().meds.length; await click('[data-action="del-med"]'); await confirm("no"); eq(P().meds.length, n, "medicines"); });
  await test("add medicine", async () => { const n = P().meds.length; await click('.page-head [data-action="open-med"]'); fill("name", "Testmed"); fill("strength", "5 mg"); fill("p0", "1"); await submit(); eq($("#sheet").open, false, "sheet closed"); eq(P().meds.length, n + 1, "medicines"); });
  await test("edit medicine", async () => { await click('.med [data-action="open-med"]'); fill("name", "Renamed"); await submit(); ok(P().meds.some((m) => m.name === "Renamed"), "renamed medicine not saved"); });
  await test("new medicine shows on Today", async () => { await go("#today"); ok([...document.querySelectorAll(".b-name")].some((e) => e.textContent === "Testmed"), "Testmed bubble missing"); });
  await test("tick a dose on Today", async () => { const b = $('.blister[aria-pressed="false"]'); await click(b); ok(Object.keys(P().taken[today] || {}).length > 0, "dose not saved"); });
  await test("untick a dose", async () => { const n = Object.keys(P().taken[today]).length; await click('.blister[aria-pressed="true"]'); eq(Object.keys(P().taken[today]).length, n - 1, "taken count"); });
  await test("mark all taken", async () => { const btn = $(".press"); if (!btn) return; const slot = btn.dataset.slot; await click(btn); ok(Object.keys(P().taken[today]).some((k) => k.endsWith(":" + slot)), "slot not taken"); });
  await test("log BP reading", async () => { await go("#readings"); const n = P().vitals.length; await click('.page-head [data-action="open-vital"]'); fill("sys", "128"); fill("dia", "84"); await submit(); eq(P().vitals.length, n + 1, "readings"); });
  await test("change reading type to sugar", async () => { const n = P().vitals.length; await click('.page-head [data-action="open-vital"]'); fill("type", "sugar"); await w(100); fill("value", "110"); await submit(); eq(P().vitals.length, n + 1, "readings"); });
  await test("reading range buttons", async () => { await click('[data-action="range"][data-days="7"]'); eq($('[data-action="range"][data-days="7"]').getAttribute("aria-checked"), "true", "7 days chosen"); });
  await test("delete reading", async () => { const n = P().vitals.length; await click('[data-action="del-vital"]'); await confirm("yes"); eq(P().vitals.length, n - 1, "readings"); });
  await test("add visit", async () => { await go("#visits"); const n = P().appts.length; await click('.page-head [data-action="open-visit"]'); fill("doctor", "Dr. Test"); fill("date", tomorrow); fill("time", "11:00"); await submit(); eq(P().appts.length, n + 1, "visits"); });
  await test("delete visit", async () => { const n = P().appts.length; await click('[data-action="del-visit"]'); await confirm("yes"); eq(P().appts.length, n - 1, "visits"); });
  await test("delete lab report", async () => { await go("#reports"); const n = P().reports.length; if (!n) return; await click('[data-action="del-report"]'); await confirm("yes"); eq(P().reports.length, n - 1, "reports"); });
  await test("add family member", async () => { await go("#family"); const n = S().people.length; await click('.page-head [data-action="open-person"]'); fill("name", "Ajji"); fill("relation", "grandmother"); await submit(); eq(S().people.length, n + 1, "people"); });
  await test("edit family member", async () => { await click('.person [data-action="open-person"]'); fill("age", "70"); await submit(); ok(S().people.some((p) => p.profile.age === "70"), "age not saved"); });
  await test("switch person (Family)", async () => { const before = S().activeId; await click('[data-action="switch"]'); ok(S().activeId !== before, "active person unchanged"); });
  await test("delete family member", async () => { const n = S().people.length; await click('[data-action="del-person"]'); await confirm("yes"); eq(S().people.length, n - 1, "people"); });
  await test("switch person (top chip)", async () => { await go("#today"); const before = S().activeId; await click("#who"); ok($("#sheet").open, "switcher did not open"); await click('.who-row:not(.active)'); ok(S().activeId !== before, "unchanged"); eq($("#sheet").open, false, "switcher closed"); });
  await test("search opens a result", async () => { await click("#search-btn"); const i = $("#search-q"); i.value = "thyro"; i.dispatchEvent(new Event("input", { bubbles: true })); await w(100); const r = $("#search-results button"); ok(r, "no results"); await click(r); eq($("#sheet").open, false, "search closed"); });
  await test("emergency opens and closes", async () => { await click(".sos"); ok($("#emergency").open, "not open"); await click('[data-action="close-emergency"]'); eq($("#emergency").open, false, "still open"); });
  await test("ticking a danger sign opens the emergency screen at once", async () => { await go("#check"); const c = $('[name="danger"]'); c.click(); await w(200); ok($("#emergency").open, "emergency did not open on tick"); $("#emergency").close(); c.click(); });
  await test("symptom check without danger goes to Ask", async () => { await go("#check"); const c = $('[name="symptom"]'); c.click(); $("#check-form").requestSubmit(); await w(400); eq(location.hash, "#ask", "page"); });
  await test("a finished reply keeps its Read aloud button", async () => {
    await go("#ask"); await w(1500); // the symptom check's own question may still be answering
    const real = window.fetch; // a fast stand-in reply: the last repaint used to wipe the button on phones
    window.fetch = async (u, o) => String(u).includes("/api/chat") ? new Response("data: {\"type\":\"text\",\"text\":\"Rest and drink water.\"}\n\ndata: {\"type\":\"done\"}\n\n", { status: 200 }) : real(u, o);
    try { $("#msg").value = "headache"; $("#msg").form.requestSubmit(); await w(400); } finally { window.fetch = real; }
    ok($("#chat-log .msg.bot:last-child .read-btn"), "no Read aloud button on the reply");
  });
  await test("clear chat", async () => { await w(1500); const b = $('[data-action="clear-chat"]'); if (!b || b.disabled) return; await click(b); await confirm("yes"); eq(P().chat.length, 0, "chat"); });
  await test("Medical ID copy", async () => { await go("#id"); await click('[data-action="copy-id"]'); });
  await test("theme dark and back", async () => { await go("#settings"); await click('[data-action="theme"][data-v="dark"]'); eq(document.documentElement.dataset.theme, "dark", "theme"); await click('[data-action="theme"][data-v="system"]'); });
  await test("text size large and back", async () => { await click('[data-action="textsize"][data-v="large"]'); eq(document.documentElement.dataset.text, "large", "text"); await click('[data-action="textsize"][data-v="normal"]'); });
  await test("dose times save", async () => { const f = $("#times-form"); f.querySelector('[name="slot-morning"]').value = "07:30"; f.requestSubmit(); await w(150); eq(S().settings.slotTimes.morning, "07:30", "morning time"); });
  await test("language switch", async () => { await go("#more"); await click('[data-action="lang"][data-lang="kn"]'); eq(document.documentElement.lang, "kn", "lang"); await click('[data-action="lang"][data-lang="en"]'); });
  await test("every screen renders", async () => { for (const h of ["today", "meds", "readings", "ask", "more", "check", "visits", "reports", "family", "id", "summary", "settings", "help", "privacy"]) { await go("#" + h); ok($("main").children.length > 0, h + " empty"); } });
  await test("delete all data, then welcome", async () => { await go("#settings"); await click('[data-action="delete-all"]'); await confirm("yes"); await w(200); ok($("#sheet").open, "welcome did not open"); eq(S().people[0].meds.length, 0, "data cleared"); });
  await test("welcome: demo family", async () => { await click('#sheet [data-action="load-demo"]'); eq($("#sheet").open, false, "welcome closed"); eq(S().people.length, 2, "demo people"); });
  await test("demo: Start my own", async () => { await go("#today"); await click('.note.demo [data-action="delete-all"]'); await confirm("yes"); await w(200); ok($("#sheet").open, "welcome did not reopen"); });
  await test("welcome: own name", async () => { fill("name", "Harshit"); fill("relation", "self"); await submit(); eq($("#sheet").open, false, "welcome closed"); eq(S().people[0].name, "Harshit", "name"); });
  await test("several dangerous readings: worst in full with a 108 call, the rest as short rows", async () => {
    for (const [type, value] of [["sugar", "45"], ["spo2", "86"]]) {
      await go("#readings"); await click('.page-head [data-action="open-vital"]');
      const sel = $("#sheet [name=type]"); sel.value = type; sel.dispatchEvent(new Event("change", { bubbles: true })); await w(50);
      fill("value", value); await submit(); await w(100); $("#emergency")?.close();
    }
    await go("#today");
    ok($('.note.danger:not(.compact) a[href="tel:108"]'), "no 108 call button on the main alert");
    ok(document.querySelectorAll(".note.danger.compact").length >= 1, "no short row for the second reading");
  });
  return results;
})()
