// Account test: against a Kshema server configured with a Supabase project (or a stand-in), checks
// sign-up, sign-in on a second device, sync both ways, wrong passwords, guest mode and sign-out.
// Usage: node scripts/ui-test/accounts.mjs http://localhost:3478/  (needs: npx playwright install webkit)
// Locally, run it against scripts/ui-test/fake-supabase.mjs (see that file).
import { webkit } from "playwright";

const SITE = process.argv[2] || "http://localhost:3478/";
const email = `test${Date.now()}@example.com`;
const password = "kshema-test-1";
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message.split("\n")[0]}`); }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

const browser = await webkit.launch();
const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
const laptop = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
for (const p of [phone, laptop]) p.on("pageerror", (e) => errors.push(e.message));
const sheet = (p) => p.locator("#sheet");
const records = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("kshema.v1") || "null"));
// Networks are slow: wait up to 10 s for a condition on a device's records instead of guessing a delay.
const until = async (p, test, ms = 10000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await p.waitForTimeout(250)) if (test(await records(p))) return true;
  return false;
};

await check("first visit opens the sign-in sheet", async () => {
  await phone.goto(SITE);
  await sheet(phone).getByRole("heading", { name: "Sign in to Kshema" }).waitFor({ timeout: 5000 });
});
await check("the password can be shown and hidden", async () => {
  await phone.fill("#sheet [name=password]", "abc");
  await phone.getByRole("button", { name: "Show password" }).click();
  ok((await phone.getAttribute("#sheet [name=password]", "type")) === "text", "password not shown");
  await phone.getByRole("button", { name: "Hide password" }).click();
  ok((await phone.getAttribute("#sheet [name=password]", "type")) === "password", "password not hidden again");
  await phone.fill("#sheet [name=password]", "");
});
await check("create an account, then the welcome", async () => {
  await phone.getByRole("radio", { name: "Create account" }).click();
  await phone.fill("#sheet [name=email]", email);
  await phone.fill("#sheet [name=password]", password);
  await phone.locator("#sheet .sheet-foot .btn").last().click();
  await sheet(phone).getByRole("heading", { name: "Welcome to Kshema" }).waitFor({ timeout: 5000 });
  await phone.fill("#sheet [name=name]", "Amma");
  await phone.locator("#sheet .sheet-foot .btn").last().click();
  await phone.waitForTimeout(300);
  ok(!(await sheet(phone).isVisible()), "welcome still open");
});
await check("add a medicine on the phone", async () => {
  await phone.goto(SITE + "#meds");
  await phone.locator('.page-head [data-action="open-med"]').click();
  await phone.fill("#sheet [name=name]", "Metformin");
  await phone.fill("#sheet [name=p0]", "1");
  await phone.locator("#sheet .sheet-foot .btn").last().click();
  ok(await until(phone, () => true) && (await phone.waitForFunction(() => !localStorage.getItem("kshema.unsynced"), null, { timeout: 10000 }), true), "medicine never uploaded");
});
await check("wrong password is refused and the sheet stays", async () => {
  await laptop.goto(SITE);
  await laptop.fill("#sheet [name=email]", email);
  await laptop.fill("#sheet [name=password]", "wrong-password");
  await laptop.locator("#sheet .sheet-foot .btn").last().click();
  await laptop.locator("#sheet .auth-error", { hasText: "don't match" }).waitFor({ timeout: 5000 });
});
await check("signing in on the laptop brings the phone's medicine", async () => {
  await laptop.fill("#sheet [name=password]", password);
  await laptop.locator("#sheet .sheet-foot .btn").last().click();
  ok(await until(laptop, (r) => r?.people?.[0]?.meds?.some((m) => m.name === "Metformin")), "medicine not on the laptop");
});
await check("a reading logged on the laptop reaches the phone", async () => {
  await laptop.goto(SITE + "#readings");
  await laptop.locator('.page-head [data-action="open-vital"]').click();
  await laptop.fill("#sheet [name=sys]", "128");
  await laptop.fill("#sheet [name=dia]", "84");
  await laptop.locator("#sheet .sheet-foot .btn").last().click();
  await laptop.waitForFunction(() => !localStorage.getItem("kshema.unsynced"), null, { timeout: 10000 });
  await phone.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // coming back to the tab
  ok(await until(phone, (r) => r?.people?.[0]?.vitals?.some((v) => v.values.sys === 128)), "reading not on the phone");
});
await check("phone and laptop editing at once keep both changes", async () => {
  const add = async (p, name) => {
    await p.evaluate(() => (location.hash = "#meds"));
    await p.locator('.page-head [data-action="open-med"]').click();
    await p.fill("#sheet [name=name]", name);
    await p.fill("#sheet [name=p0]", "1");
    await p.locator("#sheet .sheet-foot .btn").last().click();
  };
  await Promise.all([add(phone, "Phone pill"), add(laptop, "Laptop pill")]); // neither has seen the other's
  for (const p of [phone, laptop]) await p.waitForFunction(() => !localStorage.getItem("kshema.unsynced"), null, { timeout: 15000 });
  for (const p of [phone, laptop]) await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const both = (r) => ["Phone pill", "Laptop pill", "Metformin"].every((n) => r?.people?.[0]?.meds?.some((m) => m.name === n));
  ok(await until(phone, both), "phone is missing a medicine");
  ok(await until(laptop, both), "laptop is missing a medicine");
});
await check("creating the same account again is refused", async () => {
  const p = await (await browser.newContext()).newPage();
  await p.goto(SITE);
  await p.getByRole("radio", { name: "Create account" }).click();
  await p.fill("#sheet [name=email]", email);
  await p.fill("#sheet [name=password]", password);
  await p.locator("#sheet .sheet-foot .btn").last().click();
  await p.locator("#sheet .auth-error", { hasText: "already exists" }).waitFor({ timeout: 5000 });
});
await check("guest mode keeps working without an account", async () => {
  const p = await (await browser.newContext()).newPage();
  await p.goto(SITE);
  await p.getByRole("button", { name: "Continue without an account" }).click();
  await sheet(p).getByRole("heading", { name: "Welcome to Kshema" }).waitFor({ timeout: 5000 });
  await p.fill("#sheet [name=name]", "Guest");
  await p.locator("#sheet .sheet-foot .btn").last().click();
  await p.reload();
  await p.waitForTimeout(800);
  ok(!(await sheet(p).isVisible()), "sign-in shown again to a guest");
});
await check("signing out offline keeps changes the account hasn't received", async () => {
  await phone.goto(SITE + "#meds");
  await phone.context().setOffline(true);
  await phone.locator('.page-head [data-action="open-med"]').click();
  await phone.fill("#sheet [name=name]", "Offline pill");
  await phone.fill("#sheet [name=p0]", "1");
  await phone.locator("#sheet .sheet-foot .btn").last().click();
  await phone.evaluate(() => (location.hash = "#settings"));
  await phone.getByRole("button", { name: "Sign out" }).click();
  await phone.locator('#confirm button[value="yes"]').click();
  await phone.waitForTimeout(500);
  ok((await records(phone))?.people?.[0]?.meds?.some((m) => m.name === "Offline pill"), "offline change erased by sign-out");
  await phone.context().setOffline(false);
  await phone.evaluate(() => dispatchEvent(new Event("online")));
  await phone.waitForFunction(() => !localStorage.getItem("kshema.unsynced"), null, { timeout: 10000 });
});
await check("sign out clears the phone and returns to sign-in", async () => {
  await phone.goto(SITE + "#settings");
  await phone.getByRole("button", { name: "Sign out" }).click();
  await phone.locator('#confirm button[value="yes"]').click();
  await sheet(phone).getByRole("heading", { name: "Sign in to Kshema" }).waitFor({ timeout: 5000 });
  const r = await records(phone);
  ok(!r?.people?.some((p) => p.meds.length), "records left on the device after sign-out");
});

console.log(results.join("\n"));
console.log(`page errors: ${errors.length ? errors.join(" | ") : "none"}`);
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) || errors.length ? 1 : 0);
