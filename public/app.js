import { STRINGS } from "./i18n.js";
import "./strings-extra.js";
import {
  RELATIONS, SLOTS, VITALS, addDays, adherence, adviceKey, classifyVital, demoFamily, dueReminders, formatVital, isActiveOn,
  isOngoing, mergeRecords, migrate, perDay, rangeFlag, stockDays, syncPlan, toFahrenheit, todayKey, trend,
} from "./logic.js";
import { cloudReady, currentUser, initCloud, pull, push, sendReset, signIn, signOut, signUp, wipe } from "./cloud.js";
import {
  $, ago, chips, confirmDialog, download, empty, errText, esc, field, fmtDate, fmtNum, fmtTime, fmtWhen, icon,
  loc, md, options, postJson, setLang, shrinkImage, t, toBase64, toast, uid, weekday,
} from "./ui.js";

// ---------- state: one notebook per family member, stored only in this browser ----------

const KEY = "kshema.v1";
const PILL_COLORS = ["#2A7FA8", "#D08A1E", "#C2416B", "#7C5BD6", "#8A6A3B", "#3F8F6B"];
const REPORT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const BLOOD = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

const blankPerson = (name = "", relation = "self") => ({
  id: uid(), name, relation,
  profile: { age: "", sex: "", blood: "", conditions: "", allergies: "", emergencyName: "", emergencyPhone: "", doctorName: "", doctorPhone: "" },
  meds: [], taken: {}, vitals: [], appts: [], reports: [], chat: [],
});

const blank = () => {
  const p = blankPerson();
  return {
    v: 2, notified: {}, activeId: p.id, people: [p],
    settings: { lang: "en", theme: "system", textSize: "normal", consent: false, slotTimes: { morning: "08:00", afternoon: "14:00", night: "21:00" } },
  };
};

// Fill anything missing so older saves and restored files still load.
function normalize(saved) {
  const b = blank();
  const s = migrate(saved) || b;
  const people = (s.people?.length ? s.people : b.people).map((p) => {
    const d = blankPerson();
    return { ...d, ...p, profile: { ...d.profile, ...p.profile } };
  });
  return {
    ...b, ...s, people,
    activeId: people.some((p) => p.id === s.activeId) ? s.activeId : people[0].id,
    settings: { ...b.settings, ...s.settings, slotTimes: { ...b.settings.slotTimes, ...s.settings?.slotTimes } },
    notified: s.notified || {},
  };
}

function load() {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return blank();
  }
}

let state = load();
let busy = false;
let aiProvider = "local";
let view = "today";
let range = 30; // readings chart window, days
const justTicked = new Set(); // doses whose bubble should pop on the next render

const person = () => state.people.find((p) => p.id === state.activeId) ?? state.people[0];
const nameOf = (p) => p.name || t(`rel_${p.relation}`);
const ageText = (n) => t(Number(n) === 1 ? "ageN1" : "ageN", { n });
// "For you" rather than "For Me" when the notebook is the user's own and has no name.
const isYou = (p) => p.relation === "self" && !p.name;
// Nothing entered yet for anyone: only then may the demo family be loaded (it replaces the people list).
const isBlank = () => state.people.every((x) => !x.meds.length && !x.vitals.length && !x.appts.length && !x.reports.length);
const forLine = (p) => (isYou(p) ? t("forYou") : t("forName", { name: nameOf(p) }));

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    toast(t("storageFull"));
  }
  if (currentUser()) queuePush(); // even before the server has answered, so no change misses the upload
}

// ---------- account sync: this browser keeps a copy, the account keeps the master ----------

const SYNCED = "kshema.synced"; // the account version (its updated_at) this device last matched
const BASE = "kshema.base"; // the records as that version had them, so two devices' changes can be merged
const DIRTY = "kshema.unsynced"; // this device has changes the account hasn't received yet (survives reloads)
let pushTimer = 0;
let pushing = null;
let unsynced = localStorage.getItem(DIRTY) === "1";
let edits = 0; // counts changes, so an upload that was already on its way can't mark a newer change as sent
// Versions are database timestamps with microseconds; compare them to the millisecond (all a browser parses).
const msOf = (v) => Date.parse(String(v).replace(/(\.\d{3})\d+/, "$1"));
const sameVersion = (a, b) => !!a && !!b && (a === b || msOf(a) === msOf(b));

function matched(version, data) {
  localStorage.setItem(SYNCED, version);
  try {
    localStorage.setItem(BASE, JSON.stringify(data));
  } catch {
    localStorage.removeItem(BASE); // no room: a later merge keeps everything instead of applying deletions
  }
}

function queuePush() {
  edits++;
  unsynced = true;
  localStorage.setItem(DIRTY, "1");
  clearTimeout(pushTimer);
  pushTimer = setTimeout(flushPush, 1200);
}

// One upload at a time; callers share the one in progress.
function flushPush() {
  clearTimeout(pushTimer);
  if (!unsynced || !currentUser() || !cloudReady()) return Promise.resolve();
  return (pushing ??= upload().finally(() => (pushing = null)));
}

async function upload() {
  const sending = edits;
  try {
    for (let tries = 0; ; tries++) {
      const data = structuredClone(state);
      try {
        matched(await push(data, localStorage.getItem(SYNCED)), data);
        break;
      } catch (e) {
        if (e.message !== "conflict" || tries >= 2) throw e;
        await mergeAccount(); // another device saved first: fold its changes in, then try again
      }
    }
  } catch (e) {
    if (e.message === "signed_out") toast(t("authSignedOut"));
    return; // offline or a server error: the change stays here and goes up on the next save or when back online
  }
  if (sending !== edits) return void setTimeout(flushPush); // changed during the upload: send that too
  unsynced = false;
  localStorage.removeItem(DIRTY);
}
addEventListener("online", () => unsynced && flushPush());

// The account has a version this device hasn't seen, and this device has changes of its own: keep both.
async function mergeAccount() {
  // A reply is streaming into the current records: merging now would swap them out from under it. The change
  // stays marked unsynced and uploads (merging then) on the save after the reply.
  const row = await pull();
  if (busy) throw new Error("busy"); // checked after the pull too: a question may have been sent meanwhile
  if (!row) return localStorage.removeItem(SYNCED); // the account was emptied elsewhere: upload this device's copy
  let base;
  try {
    base = JSON.parse(localStorage.getItem(BASE)) ?? undefined;
  } catch {}
  state = normalize(mergeRecords(base, state, row.data));
  state.owner = currentUser().id;
  localStorage.setItem(KEY, JSON.stringify(state));
  matched(row.updated_at, row.data);
  render();
}

// On sign-in: take the account's records, give it this device's, or ask (see syncPlan).
async function syncDown() {
  const user = currentUser();
  const row = await pull();
  // Same account as this device's copy: changes the account hasn't received go up (merged if needed);
  // otherwise download only when the account has a newer version.
  if (state.owner === user.id) {
    if (unsynced || !row) return flushPush();
    if (sameVersion(row.updated_at, localStorage.getItem(SYNCED))) return;
  }
  const plan = syncPlan({ localBlank: isBlank(), localOwner: state.owner, remoteExists: !!row }, user.id);
  if (plan === "ask" && !(await confirmDialog(t("replaceLocal"), { okLabel: t("useAccount"), danger: false }))) {
    await signOut();
    state.settings.guest = true;
    save();
    return toast(t("signedOut"));
  }
  if (plan === "upload") {
    state.owner = user.id;
    save();
    await flushPush();
  } else {
    const lang = state.settings.lang;
    state = normalize(row.data);
    state.owner = user.id;
    state.settings.lang ||= lang;
    localStorage.setItem(KEY, JSON.stringify(state));
    matched(row.updated_at, row.data);
  }
  render();
}

// Coming back to the tab picks up changes made on another device, unless this one has unsent changes
// (those merge when they upload).
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !cloudReady() || !currentUser() || unsynced || busy) return;
  const row = await pull().catch(() => null);
  if (row && !sameVersion(row.updated_at, localStorage.getItem(SYNCED)) && !unsynced && !busy && !$("dialog[open]")) {
    state = normalize(row.data);
    state.owner = currentUser().id;
    localStorage.setItem(KEY, JSON.stringify(state));
    matched(row.updated_at, row.data);
    render();
  }
});

let authMode = "in";
function openSignIn() {
  const up = authMode === "up";
  openSheet(t("signInTitle"), `
    <p>${esc(t("signInBody"))}</p>
    <div class="seg" role="radiogroup" aria-label="${esc(t("signInTitle"))}">
      <button type="button" role="radio" aria-checked="${!up}" data-action="auth-mode" data-v="in">${esc(t("signInTab"))}</button>
      <button type="button" role="radio" aria-checked="${up}" data-action="auth-mode" data-v="up">${esc(t("signUpTab"))}</button></div>
    ${field(t("email"), `<input type="email" name="email" autocomplete="email" required>`)}
    ${field(t("password"), `<input type="password" name="password" minlength="6" autocomplete="${up ? "new-password" : "current-password"}" autocapitalize="none" spellcheck="false" required>`, up ? t("passwordHint") : "")
      .replace(/(<input[^>]*>)/, `<div class="pw">$1<button type="button" class="pw-toggle" data-action="toggle-pw" aria-pressed="false" aria-label="${esc(t("showPasswordLabel"))}">${icon("eye", 18)}<span>${esc(t("showPassword"))}</span></button></div>`)}
    <p class="auth-error" role="alert"></p>
    ${up ? "" : `<button type="button" class="link-btn" data-action="forgot">${esc(t("forgot"))}</button>`}
    <div class="demo-offer">
      <button type="button" class="btn quiet" data-action="guest">${esc(t("guest"))}</button>
      ${isBlank() ? `<button type="button" class="btn quiet" data-action="load-demo">${icon("users")}${esc(t("tryDemo"))}</button>` : ""}
      <p class="hint">${esc(t("guestHint"))}</p></div>`,
  async (fd) => {
    const email = String(fd.get("email")).trim();
    try {
      await (up ? signUp : signIn)(email, String(fd.get("password")));
      await syncDown();
    } catch (e) {
      $("#sheet .auth-error").textContent = errText(e.message);
      return false; // keep the sheet open to try again
    }
    sheetLocked = false;
    toast(t("signedInAs", { email }));
    if (!state.settings.consent) setTimeout(openWelcome);
  }, { submitLabel: up ? t("signUpTab") : t("signInTab"), locked: !currentUser() && !state.settings.guest, full: !currentUser() && !state.settings.guest });
  fitPw(); document.fonts?.ready.then(fitPw); // again once the web font has its real width
}
// Typed text stops before the Show/Hide button, whose width depends on the language and text size.
function fitPw() {
  const b = $("#sheet .pw-toggle");
  if (b) b.previousElementSibling.style.paddingRight = `${b.offsetWidth + 8}px`;
}

async function leaveAccount(wipeIt) {
  if (!(await confirmDialog(t(wipeIt ? "wipeCloudConfirm" : "signOutConfirm"), { okLabel: t(wipeIt ? "wipeCloud" : "signOut"), danger: wipeIt }))) return;
  try {
    if (wipeIt) await wipe();
    else await flushPush();
  } catch (e) {
    return toast(errText(e.message));
  }
  // flushPush keeps failures to itself; signing out now would erase changes the account never got.
  if (!wipeIt && unsynced) return toast(errText(navigator.onLine ? "sync_failed" : "offline"));
  await signOut();
  const lang = state.settings.lang;
  localStorage.removeItem(KEY);
  localStorage.removeItem(SYNCED);
  localStorage.removeItem(BASE);
  localStorage.removeItem(DIRTY);
  unsynced = false;
  state = blank();
  state.settings.lang = lang;
  location.hash = "#today";
  render();
  openSignIn();
}

function prune() {
  const oldest = addDays(todayKey(), -90);
  for (const p of state.people) for (const k of Object.keys(p.taken)) if (k < oldest) delete p.taken[k];
  for (const [k, at] of Object.entries(state.notified)) if (Date.now() - at > 3 * 864e5) delete state.notified[k];
}

const upcomingAppts = (p) =>
  p.appts.filter((a) => new Date(`${a.date}T${a.time}`) > new Date()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
const latestVitals = (p) =>
  Object.keys(VITALS).map((type) => p.vitals.filter((v) => v.type === type).sort((a, b) => a.at.localeCompare(b.at)).at(-1)).filter(Boolean);
const doseLine = (m, s) =>
  [t("tablets", { n: fmtNum(m.pattern[s]) }), m.strength, m.food !== "anytime" && t(m.food)].filter(Boolean).join(", ");
const FLAG_MARK = { high: "↑", low: "↓", abnormal: "!" };

// ---------- shared pieces ----------

const pageHead = (title, actions = "", sub = "") =>
  `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div>${actions ? `<div class="head-actions">${actions}</div>` : ""}</div>`;
const backLink = (to = "more") =>
  `<a class="back" href="#${to}">${icon("back", 18)}${esc(t(to === "more" ? "navMore" : "navAsk"))}</a>`;
const emptyState = (text, action = "") => `<div class="empty"><p>${esc(text)}</p>${action}</div>`;
const levelBadge = (v) => {
  const lvl = classifyVital(v);
  return `<span class="badge lvl-${lvl}">${esc(t(`lvl_${lvl}`))}</span>`;
};

// A person's avatar: their colour and the first letter of their name (first grapheme, so Kannada and Hindi names work).
const initial = (name) => {
  const g = [...new Intl.Segmenter().segment(name.trim())].map((x) => x.segment);
  let out = g[0] ?? "";
  for (let i = 1; i < g.length && /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D]$/.test(out); i++) out += g[i]; // ends in a virama: join the next letter
  return out.toUpperCase();
};
const cover = (p, size = "") =>
  `<span class="cover ${size}" style="--cover:${esc(p.color || "#E9A45B")}" aria-hidden="true">${esc(initial(nameOf(p)))}</span>`;

// tel: opens the phone's dialer with 108 filled in; the person still presses call.
const callBtn = () => `<a class="btn danger small" href="tel:108" aria-label="${esc(t("call108"))}">${icon("phone", 16)}108</a>`;

function callLinks(mental) {
  return `<ul class="calls">
    <li><a class="call primary" href="tel:112">${icon("phone")}${esc(t("call112"))}</a></li>
    <li><a class="call" href="tel:108">${icon("phone")}${esc(t("call108"))}</a></li>
    ${mental ? `<li><a class="call" href="tel:14416">${icon("phone")}${esc(t("call14416"))}</a></li>` : ""}
  </ul>`;
}

// ---------- Today ----------

function nextSlot(p, key) {
  const now = new Date();
  const active = p.meds.filter((m) => isActiveOn(m, key));
  for (const [s, slot] of SLOTS.entries()) {
    const due = active.filter((m) => Number(m.pattern[s]) > 0 && !p.taken[key]?.[`${m.id}:${slot}`]);
    if (due.length) return { slot, s, due, late: now - new Date(`${key}T${state.settings.slotTimes[slot]}`) > 3600e3 };
  }
  return null;
}

function alertsFor(p, key) {
  const notes = [];
  // Today's dangerous readings: the worst one in full with a call button, the rest as short rows to Readings,
  // so a bad day doesn't push the medicines off the screen.
  const danger = latestVitals(p).filter((v) => Date.now() - new Date(v.at) < 864e5 && adviceKey(v))
    .sort((a, b) => (classifyVital(b) === "urgent") - (classifyVital(a) === "urgent"));
  danger.forEach((v, i) => notes.push(i
    ? `<a class="note danger compact" href="#readings">${icon("alert", 18)}<p><strong>${esc(t(v.type))} ${esc(formatVital(v))}</strong> ${esc(t(`lvl_${classifyVital(v)}`))}</p>${icon("chevron", 16)}</a>`
    : `<div class="note danger" role="alert">${icon("alert", 18)}<p><strong>${esc(t(v.type))} ${esc(formatVital(v))}</strong> ${esc(t(adviceKey(v)))}</p>${callBtn()}</div>`));
  const refills = p.meds.filter((m) => isOngoing(m, key)).map((m) => [m, stockDays(m)]).filter(([, d]) => d !== null && d <= 5);
  if (refills.length) notes.push(`<div class="note">${icon("pill", 18)}<p><strong>${esc(t("refillSoon"))}</strong> ${refills.map(([m, d]) => esc(`${m.name}: ${t("daysLeft", { n: d })}`)).join("; ")}</p></div>`);
  const next = upcomingAppts(p)[0];
  if (next && new Date(`${next.date}T${next.time}`) - Date.now() < 2 * 864e5) {
    notes.push(`<a class="note" href="#visits">${icon("calendar", 18)}<p><strong>${esc(next.doctor)}</strong> ${esc(fmtDate(next.date, { weekday: "long" }))}, ${esc(fmtTime(next.time))}</p></a>`);
  }
  return notes.join("");
}

function viewToday() {
  const p = person();
  const key = todayKey();
  const h = new Date().getHours();
  const active = p.meds.filter((m) => isActiveOn(m, key));
  let due = 0;
  let done = 0;
  // The day's doses as a blister strip: one row per time of day, one bubble per medicine.
  const rows = SLOTS.map((slot, s) => {
    const meds = active.filter((m) => Number(m.pattern[s]) > 0);
    if (!meds.length) return "";
    let slotDone = 0;
    const bumped = meds.some((m) => justTicked.has(`${m.id}:${slot}`));
    const cells = meds.map((m) => {
      const k = `${m.id}:${slot}`;
      const at = p.taken[key]?.[k];
      due++;
      if (at) { done++; slotDone++; }
      const when = at ? new Date(at).toLocaleTimeString(loc(), { hour: "numeric", minute: "2-digit" }) : "";
      return `<li><button type="button" class="blister${at ? " is-taken" : ""}${justTicked.has(k) ? " fresh" : ""}" data-action="toggle-dose" data-id="${m.id}" data-slot="${slot}"
        aria-pressed="${!!at}" aria-label="${esc(`${m.name}, ${doseLine(m, s)}, ${t(slot)}. ${at ? `${t("takenAt")} ${when}` : t("markTaken2")}`)}">
        <span class="well" style="--pill:${esc(m.color)}" aria-hidden="true"><span class="capsule"></span>${icon("check", 24)}</span>
        <span class="b-name" title="${esc(`${m.name} ${m.strength}`.trim())}">${esc(m.name)}</span>
        <span class="b-meta">${esc(at ? when : doseLine(m, s))}</span>
      </button></li>`;
    }).join("");
    return `<section class="strip-row" aria-labelledby="slot-${slot}">
      <h3 id="slot-${slot}"><span>${esc(t(slot))} <time>${esc(fmtTime(state.settings.slotTimes[slot]))}</time></span><span class="${bumped ? "bump" : ""}">${esc(t("ofN", { done: slotDone, due: meds.length }))}</span></h3>
      <ul class="cells">${cells}</ul>
    </section>`;
  }).join("");
  justTicked.clear();

  const next = nextSlot(p, key);
  const left = due - done;
  const greeting = t(h < 12 ? "goodMorning" : h < 17 ? "goodAfternoon" : "goodEvening");
  // The count is wrapped so it can roll to its new value when a dose is taken.
  const counted = (key) => esc(t(key, { n: "\u0000" })).replace("\u0000", `<span class="roll" data-n="${left}">${left}</span>`);
  const headline = !active.length ? esc(greeting) : left === 0 ? esc(t("allDoneHead")) : counted(left === 1 ? "dosesLeft1" : "dosesLeft");
  const nextText = next
    ? (next.late ? t("overdueSlot", { slot: t(next.slot) }) : t("nextSlot", { slot: t(next.slot), time: fmtTime(state.settings.slotTimes[next.slot]) }))
    : "";
  const strip = !active.length
    ? `<div class="strip empty-strip">
        <div class="cells" aria-hidden="true"><span class="well"></span><span class="well"></span><span class="well"></span></div>
        <p>${esc(t("emptyStripHint"))}</p>
        <div class="btn-row"><a class="btn" href="#meds">${icon("plus")}${esc(t("addMed"))}</a>
          ${isBlank() ? `<button class="btn quiet" data-action="load-demo">${icon("users")}${esc(t("tryDemo"))}</button>` : ""}</div>
      </div>`
    : `<div class="strip${next?.late ? " late" : ""}" role="group" aria-label="${esc(t("todaysDoses"))}">
        ${rows}
        ${next
          ? `<button class="btn big press" data-action="take-slot" data-slot="${next.slot}">${icon("check")}${esc(t("markSlotTaken", { slot: t(next.slot) }))}</button>`
          : `<p class="strip-done">${icon("check")}${esc(t("allDone"))}</p>`}
      </div>`;

  const latest = latestVitals(p);
  return `
  <div class="today">
    <div class="day-head">
      <h1>${headline}</h1>
      ${nextText ? `<p class="next-line${next?.late ? " late" : ""}">${esc(nextText)}</p>` : ""}
      <p class="sub"><span>${esc(new Date().toLocaleDateString(loc(), { weekday: "long", day: "numeric", month: "long" }))}</span> <span>${esc(forLine(p))}</span></p>
    </div>
    <div class="today-grid">
      <div class="today-main">
        ${state.demo ? `<div class="note demo">${icon("users", 18)}<p>${esc(t("demoNote"))}</p><button class="btn small quiet" data-action="delete-all">${esc(t("startOwn"))}</button></div>` : ""}
        ${alertsFor(p, key)}
        ${strip}
      </div>
      <aside class="today-side">
        <section aria-labelledby="latest-h">
          <h2 id="latest-h" class="side-h">${esc(t("latestReadings"))}</h2>
          ${latest.length
            ? `<div class="vital-tiles">${latest.map((v) => {
                const lvl = classifyVital(v);
                return `<a class="vital-tile lvl-${lvl}" href="#readings"><span class="vt-type">${esc(t(v.type))}</span>
                  <strong>${esc(formatVital(v))}<small>${VITALS[v.type].unit}</small></strong>
                  <span class="lvl-word lvl-${lvl}">${esc(t(`lvl_${lvl}`))}</span><span class="vt-when">${esc(ago(v.at))}</span></a>`;
              }).join("")}</div>`
            : `<p class="quiet">${esc(t("noReadings"))}</p>`}
        </section>
        <nav class="quick" aria-label="${esc(t("quickActions"))}">
          <button class="quick-btn" data-action="open-vital">${icon("activity")}<span>${esc(t("logReading"))}</span></button>
          <a class="quick-btn" href="#check">${icon("stetho")}<span>${esc(t("notWell"))}</span></a>
          <a class="quick-btn" href="#id">${icon("id")}<span>${esc(t("medicalId"))}</span></a>
        </nav>
        ${reminderCard()}
      </aside>
    </div>
  </div>`;
}

function reminderCard() {
  if (!("Notification" in window)) return "";
  if (Notification.permission === "granted") return `<p class="quiet small">${icon("bell", 16)} ${esc(t("remindersOn"))}</p>`;
  if (Notification.permission === "denied") return "";
  return `<section class="card soft"><p>${esc(t("remindersHint"))}</p>
    <button class="btn quiet" data-action="enable-reminders">${icon("bell")}${esc(t("enableReminders"))}</button></section>`;
}

// ---------- Medicines ----------

function medRow(m, key) {
  const days = stockDays(m);
  const ended = m.end && m.end < key;
  const label = SLOTS.map((s, i) => `${t(s)} ${m.pattern[i]}`).join(", ");
  return `<article class="med${ended ? " ended" : ""}" style="--pill:${esc(m.color)}">
    <span class="med-dot" aria-hidden="true"></span>
    <div class="med-body">
      <h3>${esc(m.name)} ${m.strength ? `<small>${esc(m.strength)}</small>` : ""}</h3>
      ${perDay(m)
        ? `<p class="dosage" aria-label="${esc(label)}">${m.pattern.map((n) => `<span${Number(n) ? "" : ' class="zero"'}>${fmtNum(n)}</span>`).join('<span class="dash" aria-hidden="true">-</span>')}</p>`
        : `<p class="sos-tag">${esc(t("asNeeded"))}</p>`}
      <p class="quiet">${esc([m.food === "anytime" ? t("anytime") : t(m.food), m.days?.length ? m.days.map((d) => weekday(d)).join(", ") : t("everyDay"),
        m.end ? t("until", { date: fmtDate(m.end) }) : t("ongoing")].join(". "))}</p>
      ${days !== null ? `<p class="${days <= 5 ? "warn-text" : "quiet"}">${esc(t("daysLeft", { n: days }))}</p>` : ""}
      ${m.notes ? `<p class="quiet">${esc(m.notes)}</p>` : ""}
    </div>
    <div class="row-actions">
      <button class="icon-btn" data-action="open-med" data-id="${m.id}" aria-label="${esc(`${t("edit")} ${m.name}`)}">${icon("pencil", 18)}</button>
      <button class="icon-btn" data-action="del-med" data-id="${m.id}" aria-label="${esc(`${t("delete")} ${m.name}`)}">${icon("trash", 18)}</button>
    </div>
  </article>`;
}

function viewMeds() {
  const p = person();
  const key = todayKey();
  const days = adherence(p.meds, p.taken, key, 7);
  const tot = days.reduce((a, d) => [a[0] + d.done, a[1] + d.due], [0, 0]);
  const week = tot[1]
    ? `<section class="card"><div class="card-head"><h2>${esc(t("last7"))}</h2><p class="quiet">${esc(t("takenOf", { done: tot[0], due: tot[1] }))}</p></div>
        <ol class="week">${days.map((d) => `<li aria-label="${esc(t("adherenceDay", { date: fmtDate(d.key, { weekday: "long", day: "numeric" }), done: d.done, due: d.due }))}">
          <span class="bar${d.due ? "" : " none"}"><span style="--f:${d.due ? d.done / d.due : 0}"></span></span>
          <span aria-hidden="true">${esc(fmtDate(d.key, { weekday: "narrow" }))}</span></li>`).join("")}</ol></section>`
    : "";
  return `${pageHead(t("navMeds"), `
      <label class="btn quiet">${icon("camera")}${esc(t("scanRx"))}<input type="file" class="sr-only" id="rx-file" accept="image/*,application/pdf"></label>
      <button class="btn" data-action="open-med">${icon("plus")}${esc(t("addMed"))}</button>`, esc(forLine(p)))}
    ${week}
    <div class="list">${p.meds.map((m) => medRow(m, key)).join("") || emptyState(t("noMedsYet"))}</div>`;
}

// ---------- Readings and trend charts ----------

// Usual healthy ranges drawn behind each chart; BP has one per line (upper 90-130, lower 60-80).
const BANDS = { bp: [[90, 130], [60, 80]], sugar: [[70, 140]], pulse: [[50, 100]], spo2: [[95, 100]], temp: [[97, 100.4]] };

// One SVG line chart per reading type; BP draws upper and lower as two series.
function chart(tr, type) {
  const pts = tr.list;
  if (pts.length < 2) return `<p class="quiet small">${esc(t("needTwo"))}</p>`;
  // A narrower drawing on phones so the axis labels stay readable once the SVG scales to fit.
  const W = innerWidth < 600 ? 360 : 520, H = 220, L = 44, R = 16, T = 14, B = 30;
  const series = type === "bp"
    ? [["sys", "s-1", t("systolicShort")], ["dia", "s-2", t("diastolicShort")]]
    : [["value", "s-1", t(type)]];
  const ys = pts.flatMap((v) => series.map(([f]) => Number(v.values[f])));
  const bands = BANDS[type] || [];
  let lo = Math.min(...ys, ...bands.map((b) => b[0]));
  let hi = Math.max(...ys, ...bands.map((b) => b[1]));
  const pad = (hi - lo || 10) * 0.12;
  lo -= pad;
  hi += pad;
  const t0 = new Date(pts[0].at).getTime();
  const t1 = new Date(pts.at(-1).at).getTime();
  const x = (v) => L + ((new Date(v.at) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (n) => T + (1 - (n - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad].map((n) => Math.round(n));
  const lines = series.map(([f, cls, name]) => {
    const d = pts.map((v, i) => `${i ? "L" : "M"}${x(v).toFixed(1)} ${y(Number(v.values[f])).toFixed(1)}`).join(" ");
    const dots = pts.map((v) => `<circle class="${cls}" cx="${x(v).toFixed(1)}" cy="${y(Number(v.values[f])).toFixed(1)}" r="4.5"><title>${esc(`${name}: ${v.values[f]} ${VITALS[type].unit}, ${fmtWhen(v.at)}`)}</title></circle>`).join("");
    return `<path class="line ${cls}" d="${d}"/>${dots}`;
  }).join("");
  const legend = [
    ...(series.length > 1 ? series.map(([, cls, name]) => `<span><i class="${cls}"></i>${esc(name)}</span>`) : []),
    ...(bands.length ? [`<span><i class="band-key"></i>${esc(t("normalBand"))}</span>`] : []),
  ].join("");
  return `<figure class="chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("chartLabel", { type: t(type), n: pts.length, days: range }))}">
      ${bands.map((b) => `<rect class="band" x="${L}" y="${y(b[1]).toFixed(1)}" width="${W - L - R}" height="${(y(b[0]) - y(b[1])).toFixed(1)}"/>`).join("")}
      ${ticks.map((n) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(n).toFixed(1)}" y2="${y(n).toFixed(1)}"/><text class="tick" x="${L - 8}" y="${(y(n) + 4).toFixed(1)}" text-anchor="end">${n}</text>`).join("")}
      <text class="tick" x="${L}" y="${H - 8}">${esc(fmtDate(todayKey(new Date(pts[0].at))))}</text>
      <text class="tick" x="${W - R}" y="${H - 8}" text-anchor="end">${esc(fmtDate(todayKey(new Date(pts.at(-1).at))))}</text>
      ${lines}
    </svg>
    ${legend ? `<figcaption class="legend">${legend}</figcaption>` : ""}
  </figure>`;
}

function statRow(tr, type) {
  if (!tr.main) return "";
  const val = (k) => (type === "bp" ? `${Math.round(tr.main[k])}/${Math.round(tr.dia[k])}` : tr.main[k]);
  return `<dl class="stats">
    <div><dt>${esc(t("average"))}</dt><dd>${esc(val("avg"))}</dd></div>
    <div><dt>${esc(t("highest"))}</dt><dd>${esc(val("max"))}</dd></div>
    <div><dt>${esc(t("lowest"))}</dt><dd>${esc(val("min"))}</dd></div>
    <div><dt>${esc(t("inRangeShort"))}</dt><dd>${tr.inRange}/${tr.list.length}</dd></div>
  </dl>`;
}

function viewReadings() {
  const p = person();
  const alerts = latestVitals(p).filter((v) => Date.now() - new Date(v.at) < 864e5).map((v) => [v, adviceKey(v)]).filter(([, k]) => k);
  const types = Object.keys(VITALS);
  const cards = types.map((type) => {
    const last = p.vitals.filter((v) => v.type === type).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    if (!last) return "";
    const tr = trend(p.vitals, type, range);
    return `<section class="card reading lvl-${classifyVital(last)}">
      <div class="card-head"><h2>${esc(t(type))}</h2>${levelBadge(last)}</div>
      <p class="big-val"><strong>${esc(formatVital(last))}</strong> ${VITALS[type].unit}<span class="quiet small"> ${esc(ago(last.at))}${last.context ? `, ${esc(t(last.context))}` : ""}</span></p>
      ${chart(tr, type)}
      ${statRow(tr, type)}
      <button class="link-btn" data-action="open-vital" data-type="${type}">${icon("plus", 16)}${esc(t("logReading"))}</button>
    </section>`;
  }).join("");
  const missing = types.filter((type) => !p.vitals.some((v) => v.type === type));
  const recent = [...p.vitals].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15);
  return `${pageHead(t("navVitals"), `<button class="btn" data-action="open-vital">${icon("plus")}${esc(t("logReading"))}</button>`, esc(forLine(p)))}
    ${alerts.map(([v, k]) => `<div class="note danger" role="alert">${icon("alert", 18)}<p><strong>${esc(t(v.type))} ${esc(formatVital(v))}</strong> ${esc(t(k))}</p>${callBtn()}</div>`).join("")}
    ${p.vitals.length ? `<div class="seg" role="radiogroup" aria-label="${esc(t("showLast"))}">${[7, 30, 90].map((d) =>
      `<button role="radio" aria-checked="${range === d}" data-action="range" data-days="${d}">${esc(t("daysN", { n: d }))}</button>`).join("")}</div>` : ""}
    <div class="readings-grid">${cards}</div>
    ${missing.length ? `<div class="add-row">${missing.map((type) => `<button class="chip-btn" data-action="open-vital" data-type="${type}">${icon("plus", 16)}${esc(t(type))}</button>`).join("")}</div>` : ""}
    ${recent.length ? `<details class="card"><summary><h2>${esc(t("allReadings"))}</h2></summary><ul class="readings">${recent.map((v) =>
      `<li><span class="r-type">${esc(t(v.type))}</span><span class="r-val"><strong>${esc(formatVital(v))}</strong> ${VITALS[v.type].unit}</span>
        ${levelBadge(v)}<span class="quiet small">${esc(fmtWhen(v.at))}</span>
        <button class="icon-btn" data-action="del-vital" data-id="${v.id}" aria-label="${esc(t("delete"))}">${icon("trash", 16)}</button></li>`).join("")}</ul></details>`
      : emptyState(t("noReadings"))}`;
}

// ---------- Ask (chat, reports, voice) ----------

const speech = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const SPEECH_LANG = { en: "en-IN", kn: "kn-IN", hi: "hi-IN" };
let listening = null;

function msgHtml(m, i) {
  if (m.role === "flag") {
    return `<div class="msg flag" role="alert"><h3>${esc(t("emergencyTitle"))}</h3><p>${esc(t("emergencyBody"))}</p>${callLinks(m.kinds.includes("selfharm"))}</div>`;
  }
  if (m.role === "user") return `<div class="msg user"><p class="bubble">${esc(m.content)}</p></div>`;
  const body = m.pending && !m.content
    ? `<span class="typing"><span></span><span></span><span></span>${esc(m.status || t("thinking"))}</span>`
    : md(m.content);
  const speak = !m.pending && !m.error ? readBtn(i) : "";
  return `<div class="msg bot${m.error ? " err" : ""}"><div class="bubble">${body}${speak}</div></div>`;
}

function viewAsk() {
  const p = person();
  const intro = p.chat.length
    ? ""
    : `<div class="ask-intro"><p>${esc(t("askIntro"))}</p><div class="chips">${["try1", "try2", "try3"]
        .map((k) => `<button class="chip-btn" data-action="suggest" data-text="${esc(t(k))}">${esc(t(k))}</button>`).join("")}</div></div>`;
  return `<div class="ask">
    ${pageHead(t("navAsk"), p.chat.length ? `<button class="btn quiet small" data-action="clear-chat"${busy ? " disabled" : ""}>${esc(t("clearChat"))}</button>` : "", esc(forLine(p)))}
    <a class="check-cta" href="#check">${icon("stetho", 22)}<span><strong>${esc(t("notWell"))}</strong>${esc(t("checkCta"))}</span>${icon("chevron", 18)}</a>
    <div id="chat-log" class="chat-log" aria-live="polite" aria-busy="${busy}">${intro}${p.chat.map(msgHtml).join("")}</div>
    <form id="composer" class="composer">
      <label class="icon-btn attach" title="${esc(t("attach"))}">
        <input type="file" class="sr-only" id="report-file" accept="${REPORT_TYPES.join(",")}"${busy ? " disabled" : ""}>
        <span class="sr-only">${esc(t("attach"))}</span>${icon("clip")}</label>
      <label class="sr-only" for="msg">${esc(t("messagePlaceholder"))}</label>
      <textarea id="msg" name="msg" rows="1" enterkeyhint="send" placeholder="${esc(t("messagePlaceholder"))}"></textarea>
      ${speech ? `<button type="button" class="icon-btn mic${listening ? " on" : ""}" data-action="mic" aria-pressed="${!!listening}" aria-label="${esc(t("speak"))}">${icon("mic")}</button>` : ""}
      <button class="send" aria-label="${esc(t("send"))}"${busy ? " disabled" : ""}>${icon("send")}</button>
    </form>
  </div>`;
}

// Everything the assistant should know about the open person, as plain text.
function buildContext(p) {
  const key = todayKey();
  const pr = p.profile;
  const lines = [`Today: ${key}`];
  const prof = [
    `Name: ${nameOf(p)} (the app user's ${p.relation === "self" ? "own record" : p.relation})`, pr.age && `Age: ${pr.age}`, pr.sex && `Sex: ${pr.sex}`,
    pr.blood && `Blood group: ${pr.blood}`, pr.conditions && `Conditions: ${pr.conditions}`, pr.allergies && `Allergies: ${pr.allergies}`,
  ].filter(Boolean);
  lines.push(`Profile: ${prof.join("; ")}`);
  const meds = p.meds.filter((m) => isOngoing(m, key));
  if (meds.length) {
    lines.push("Current medicines (dose pattern is morning-afternoon-night):");
    for (const m of meds) {
      const food = m.food === "anytime" ? "any time" : `${m.food} food`;
      const days = m.days?.length ? `, only on ${m.days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join("/")}` : "";
      lines.push(`- ${m.name} ${m.strength} ${perDay(m) ? m.pattern.join("-") : "as needed (SOS)"}, ${food}${days}${m.notes ? `, note: ${m.notes}` : ""}`);
    }
    // Up to yesterday, so today's not-yet-due doses don't read as missed.
    const wk = adherence(p.meds, p.taken, addDays(key, -1), 7).reduce((a, d) => [a[0] + d.done, a[1] + d.due], [0, 0]);
    if (wk[1]) lines.push(`Doses marked taken in the 7 days before today: ${wk[0]} of ${wk[1]}`);
  }
  const readings = Object.keys(VITALS).flatMap((type) => p.vitals.filter((v) => v.type === type).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3));
  if (readings.length) {
    lines.push("Recent readings:");
    for (const v of readings) {
      lines.push(`- ${STRINGS.en[v.type]}: ${formatVital(v)} ${VITALS[v.type].unit}${v.context ? ` (${STRINGS.en[v.context]})` : ""} on ${todayKey(new Date(v.at))} [${classifyVital(v)}]`);
    }
  }
  const up = upcomingAppts(p).slice(0, 3);
  if (up.length) {
    lines.push("Upcoming appointments:");
    for (const a of up) lines.push(`- ${a.doctor}${a.specialty ? ` (${a.specialty})` : ""} on ${a.date} ${a.time}${a.clinic ? ` at ${a.clinic}` : ""}`);
  }
  for (const r of p.reports.slice(0, 5)) {
    lines.push(`Report: ${r.title}${r.patient ? `, for ${r.patient}` : ""}${r.date ? `, ${r.date}` : ""}${r.lab ? `, ${r.lab}` : ""}`);
    for (const x of r.results) lines.push(`  - ${x.test}: ${x.value} ${x.unit} (ref ${x.range || "n/a"}) [${x.flag}]`);
    if (!r.results.length && r.summary) lines.push(`  Summary: ${r.summary}`);
  }
  return lines.join("\n");
}

function renderChatLog() {
  const log = $("#chat-log");
  if (!log) return;
  log.innerHTML = person().chat.map(msgHtml).join("");
  log.setAttribute("aria-busy", busy);
  scrollChatEnd();
}

// Shows the newest message fully above the sticky message box (and its Read aloud button with it).
function scrollChatEnd() {
  const last = $("#chat-log")?.lastElementChild, box = $(".composer");
  if (!last || !box) return;
  const gap = last.getBoundingClientRect().bottom - box.getBoundingClientRect().top + 12;
  if (gap > 0) window.scrollBy(0, gap);
}

let painting = false;
function paintReply(m) {
  if (painting) return;
  painting = true;
  requestAnimationFrame(() => {
    painting = false;
    if (!m.pending) return; // the reply already finished and was drawn with its Read aloud button
    const el = $("#chat-log .msg.bot:last-child .bubble");
    if (el) el.innerHTML = md(m.content);
    scrollChatEnd();
  });
}

async function ask(text) {
  text = text.trim();
  if (busy || !text) return;
  const p = person();
  busy = true;
  p.chat = p.chat.slice(-100); // keeps browser storage from filling up
  p.chat.push({ role: "user", content: text, at: Date.now() });
  const reply = { role: "assistant", content: "", at: Date.now(), pending: true };
  p.chat.push(reply);
  if (view === "ask") render();
  const history = p.chat.filter((m) => (m.role === "user" || m.role === "assistant") && m.content && !m.error).map(({ role, content }) => ({ role, content }));
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-20), context: buildContext(p), lang: state.settings.lang }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "failed");
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (!line.startsWith("data: ")) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === "text") {
          reply.content += ev.text;
          paintReply(reply);
        } else if (ev.type === "redflag") {
          p.chat.splice(p.chat.indexOf(reply), 0, { role: "flag", kinds: ev.kinds, at: Date.now() });
          renderChatLog();
          openEmergency(ev.kinds.includes("selfharm"));
        } else if (ev.type === "error") {
          throw new Error(ev.code);
        }
      }
    }
    if (!reply.content) throw new Error("failed");
  } catch (err) {
    reply.error = true;
    reply.content = errText(err.message);
  }
  reply.pending = false;
  busy = false;
  save();
  if (view === "ask") {
    render();
    $("#msg")?.focus();
  }
}

async function readFile(file) {
  if (!REPORT_TYPES.includes(file.type)) throw new Error("bad_file");
  const pdf = file.type === "application/pdf";
  // The online host takes requests up to 4.5 MB and base64 adds a third, so PDFs stop at 3 MB.
  if (file.size > (pdf ? 3 : 25) * 1024 * 1024) throw new Error("too_large");
  const upload = pdf ? file : await shrinkImage(file).catch(() => Promise.reject(new Error("bad_file")));
  return { mediaType: upload.type, data: await toBase64(upload) };
}

async function attachReport(file) {
  if (!file || busy) return;
  const p = person();
  busy = true;
  const note = { role: "assistant", content: "", at: Date.now(), pending: true, status: t("readingReport") };
  p.chat.push(note);
  if (view !== "ask") location.hash = "#ask";
  render();
  try {
    const json = await postJson("/api/report", { ...(await readFile(file)), name: file.name, lang: state.settings.lang });
    if (!json.is_report) {
      note.content = t("notAReport");
      note.error = true;
    } else {
      const rep = {
        id: uid(), file: file.name, addedAt: Date.now(), title: json.title || file.name,
        patient: json.patient, date: json.date, lab: json.lab, summary: json.summary,
        results: (json.results ?? []).map((x) => ({ ...x, flag: rangeFlag(x.value, x.range) ?? x.flag })),
      };
      p.reports.unshift(rep);
      const flagged = rep.results.filter((x) => FLAG_MARK[x.flag]);
      note.content = `**${t("reportAdded")}: ${rep.title}**${rep.date ? ` (${rep.date})` : ""}\n\n${rep.summary}` +
        (flagged.length ? `\n\n${flagged.map((x) => `- ${x.test}: ${x.value} ${x.unit} ${FLAG_MARK[x.flag]} (${x.range})`).join("\n")}` : "");
    }
  } catch (err) {
    note.content = errText(err.message);
    note.error = true;
  }
  note.pending = false;
  busy = false;
  save();
  render();
}

function toggleMic() {
  if (listening) return listening.stop();
  const rec = new speech();
  rec.lang = SPEECH_LANG[state.settings.lang];
  rec.interimResults = true;
  const box = $("#msg");
  const before = box.value ? `${box.value} ` : "";
  rec.onresult = (e) => (box.value = before + [...e.results].map((r) => r[0].transcript).join(""));
  rec.onerror = (e) => e.error !== "aborted" && toast(t(e.error === "not-allowed" ? "micBlocked" : "micFailed"));
  rec.onend = () => {
    listening = null;
    $(".mic")?.classList.remove("on");
    $(".mic")?.setAttribute("aria-pressed", "false");
  };
  listening = rec;
  rec.start();
  $(".mic").classList.add("on");
  $(".mic").setAttribute("aria-pressed", "true");
}

// ---------- Read aloud ----------
// The device's own voice when it has one for the language (instant, offline). Most phones and laptops
// have no Kannada voice and many no Hindi one; then Gemini speaks it through /api/speak.
let reading = null; // { i, loading, stop }
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const plainText = (s) => s.replace(/^[-*•]\s+/gm, "").replace(/\*+/g, "").replace(/^#+\s*/gm, "");

function readBtn(i) {
  const on = reading?.i === i;
  const label = on ? t(reading.loading ? "readLoading" : "stopReading") : t("readAloud");
  return `<button class="link-btn small read-btn${on && reading.loading ? " loading" : ""}" data-action="speak" data-i="${i}" aria-pressed="${on}">${icon(on ? "stop" : "speaker", 16)}${esc(label)}</button>`;
}
function showReading(i) {
  const b = $(`.read-btn[data-i="${i}"]`);
  if (b) b.outerHTML = readBtn(i);
}
function stopReading() {
  const r = reading;
  if (!r) return;
  reading = null;
  r.stop?.();
  showReading(r.i);
}

// Pieces of whole sentences up to `max` characters: the device voice cuts off long text in some
// browsers, and the server takes one short piece at a time.
// The first piece is shorter so speech starts sooner; the rest is fetched while it plays.
function speechChunks(text, max, first = max) {
  const out = [];
  for (const s of text.split(/(?<=[.!?।])\s+|\n+/)) {
    for (let k = 0; k < s.length; k += max) {
      const part = s.slice(k, k + max).trim();
      if (!part) continue;
      if (out.length && out.at(-1).length + part.length < (out.length === 1 ? first : max)) out[out.length - 1] += ` ${part}`;
      else out.push(part);
    }
  }
  return out;
}

// undefined while the browser's voice list hasn't loaded yet (Chrome loads it late), null if no voice fits.
function deviceVoice(lang) {
  const all = "speechSynthesis" in globalThis ? speechSynthesis.getVoices() : [];
  if (!all.length) return "speechSynthesis" in globalThis ? undefined : null;
  const want = SPEECH_LANG[lang].toLowerCase();
  const norm = (v) => v.lang.toLowerCase().replace("_", "-");
  // A natural-sounding voice for the exact region first, e.g. an Indian English voice over a US one.
  const score = (v) => (norm(v) === want ? 4 : 0) + (/natural|neural|premium|enhanced/i.test(v.name) ? 2 : 0) + (/google/i.test(v.name) ? 1 : 0);
  return all.filter((v) => norm(v).startsWith(want.slice(0, 2))).sort((a, b) => score(b) - score(a))[0] ?? null;
}

async function speak(i) {
  const again = reading?.i === i;
  stopReading();
  if (again) return; // the button reads "Stop reading" while it speaks
  const m = person().chat[i];
  if (!m) return;
  const lang = state.settings.lang;
  const text = plainText(m.content);
  // iOS plays audio only from a tap; starting a silent clip now lets the Gemini voice play later.
  const audio = new Audio(SILENT);
  audio.play().catch(() => {});
  const r = (reading = { i, loading: true });
  showReading(i);
  // Picked without waiting when possible: iOS speaks only straight from the tap.
  let voice = deviceVoice(lang);
  if (voice === undefined) {
    await new Promise((ok) => { speechSynthesis.addEventListener("voiceschanged", ok, { once: true }); setTimeout(ok, 800); });
    voice = deviceVoice(lang) ?? null;
    if (reading !== r) return;
  }

  if (voice) {
    const parts = speechChunks(text, 220);
    r.stop = () => speechSynthesis.cancel();
    parts.forEach((p, k) => {
      const u = new SpeechSynthesisUtterance(p);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 0.95;
      if (k === parts.length - 1) u.onend = u.onerror = () => reading === r && stopReading();
      speechSynthesis.speak(u);
    });
    r.loading = false;
    return showReading(i);
  }

  const ctrl = new AbortController();
  const urls = [];
  r.stop = () => { ctrl.abort(); audio.pause(); urls.forEach((u) => URL.revokeObjectURL(u)); };
  const fetchPart = async (p) => {
    const res = await fetch("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: p, lang }), signal: ctrl.signal });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "failed");
    const url = URL.createObjectURL(await res.blob());
    urls.push(url);
    return url;
  };
  try {
    const parts = speechChunks(text, 300, 120);
    let next = fetchPart(parts[0]);
    for (let k = 0; k < parts.length; k++) {
      const url = await next;
      if (k + 1 < parts.length) (next = fetchPart(parts[k + 1])).catch(() => {}); // fetched while this piece plays
      if (reading !== r) return;
      if (r.loading) { r.loading = false; showReading(i); }
      audio.src = url;
      await audio.play();
      await new Promise((ok, fail) => { audio.onended = ok; audio.onerror = fail; });
    }
  } catch (e) {
    if (reading === r) toast(errText(e.message || "failed"));
  }
  if (reading === r) stopReading();
}

// ---------- Guided symptom check ----------

const SYMPTOMS = ["fever", "headache", "cough", "stomach", "vomiting", "dizziness", "pain", "rash", "breathless", "other"];
const DANGERS = ["d_chest", "d_breath", "d_faint", "d_weak", "d_confused", "d_bleed", "d_fever", "d_neck"];

function viewCheck() {
  const p = person();
  return `${backLink("ask")}${pageHead(t("checkTitle"), "", esc(forLine(p)))}
  <form id="check-form" class="check">
    <fieldset class="card danger-q"><legend><h2>${esc(t("q_danger"))}</h2></legend>
      <p class="quiet small">${esc(t("q_dangerHint"))}</p>
      ${chips("danger", DANGERS.map((d) => [d, t(d)]), [], "checkbox")}</fieldset>
    <fieldset class="card"><legend><h2>${esc(t("q_main"))}</h2></legend>${chips("symptom", SYMPTOMS.map((s) => [s, t(`sym_${s}`)]), [], "checkbox")}</fieldset>
    <fieldset class="card"><legend><h2>${esc(t("q_since"))}</h2></legend>${chips("since", ["today", "1-3", "4-7", "week"].map((s) => [s, t(`since_${s}`)]), "")}</fieldset>
    <fieldset class="card"><legend><h2>${esc(t("q_how"))}</h2></legend>${chips("severity", ["mild", "moderate", "severe"].map((s) => [s, t(`sev_${s}`)]), "")}</fieldset>
    <div class="card">${field(t("q_more"), `<textarea name="more" rows="3"></textarea>`, t("q_moreHint"))}</div>
    <button class="btn big">${icon("stetho")}${esc(t("checkGo"))}</button>
  </form>`;
}

function submitCheck(fd) {
  const p = person();
  const danger = fd.getAll("danger");
  const symptoms = fd.getAll("symptom");
  if (!danger.length && !symptoms.length && !fd.get("more").trim()) return toast(t("checkEmpty"));
  // Fixed rule, no AI: any danger sign shows the emergency numbers first.
  if (danger.length) openEmergency(false, t("checkDanger"));
  const en = (k) => STRINGS.en[k];
  const pr = p.profile;
  const text = [
    `Guided symptom check for ${nameOf(p)}${pr.age ? `, age ${pr.age}` : ""}${pr.sex ? `, ${pr.sex}` : ""}.`,
    symptoms.length && `Main symptoms: ${symptoms.map((s) => en(`sym_${s}`)).join(", ")}.`,
    fd.get("since") && `Since: ${en(`since_${fd.get("since")}`)}.`,
    fd.get("severity") && `Severity: ${en(`sev_${fd.get("severity")}`)}.`,
    danger.length && `Warning signs present: ${danger.map(en).join(", ")}.`,
    fd.get("more").trim() && `More details: ${fd.get("more").trim()}`,
    "What should we do next?",
  ].filter(Boolean).join(" ");
  location.hash = "#ask";
  ask(text);
}

// ---------- More: visits, reports, family, medical ID, summary, settings, help ----------

function viewMore() {
  const groups = [
    ["menuRecords", [["visits", "calendar"], ["reports", "file"], ["family", "users"], ["id", "id"], ["summary", "printer"], ["check", "stetho"]]],
    ["menuApp", [["settings", "settings"], ["help", "help"], ["privacy", "lock"]]],
  ];
  return `${pageHead(t("navMore"))}
    <div class="seg lang-seg" role="radiogroup" aria-label="${esc(t("language"))}">${[["en", "English"], ["kn", "ಕನ್ನಡ"], ["hi", "हिन्दी"]].map(([v, l]) =>
      `<button role="radio" lang="${v}" aria-checked="${state.settings.lang === v}" data-action="lang" data-lang="${v}">${l}</button>`).join("")}</div>
    <div class="menu-groups">${groups.map(([head, items]) => `<section><h2 class="sub-head">${esc(t(head))}</h2>
      <ul class="menu">${items.map(([id, ic]) => `<li><a href="#${id}">${icon(ic, 22)}<span><strong>${esc(t(`nav_${id}`))}</strong><span class="quiet small">${esc(t(`navHint_${id}`))}</span></span>${icon("chevron", 18)}</a></li>`).join("")}</ul>
    </section>`).join("")}</div>`;
}

function visitCard(a) {
  const d = new Date(`${a.date}T00:00`);
  return `<article class="visit card">
    <p class="cal" aria-hidden="true"><span>${esc(d.toLocaleDateString(loc(), { month: "short" }))}</span><strong>${d.getDate()}</strong></p>
    <div class="visit-body">
      <h3>${esc(a.doctor)}${a.specialty ? ` <small>${esc(a.specialty)}</small>` : ""}</h3>
      <p>${esc(fmtDate(a.date, { weekday: "long", day: "numeric", month: "long" }))}, ${esc(fmtTime(a.time))}</p>
      ${a.clinic ? `<p class="quiet">${esc(a.clinic)}</p>` : ""}
      ${a.notes ? `<p class="notes">${esc(a.notes)}</p>` : ""}
    </div>
    <div class="row-actions">
      <button class="icon-btn" data-action="ics" data-id="${a.id}" aria-label="${esc(t("addToCalendar"))}" title="${esc(t("addToCalendar"))}">${icon("download", 18)}</button>
      <button class="icon-btn" data-action="open-visit" data-id="${a.id}" aria-label="${esc(t("edit"))}">${icon("pencil", 18)}</button>
      <button class="icon-btn" data-action="del-visit" data-id="${a.id}" aria-label="${esc(t("delete"))}">${icon("trash", 18)}</button>
    </div>
  </article>`;
}

function viewVisits() {
  const p = person();
  const up = upcomingAppts(p);
  const past = p.appts.filter((a) => !up.includes(a)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 10);
  return `${backLink()}${pageHead(t("nav_visits"), `<button class="btn" data-action="open-visit">${icon("plus")}${esc(t("addVisit"))}</button>`, esc(forLine(p)))}
    <h2 class="sub-head">${esc(t("upcoming"))}</h2>
    ${up.length ? `<div class="list">${up.map(visitCard).join("")}</div>` : emptyState(t("noVisits"))}
    ${past.length ? `<h2 class="sub-head">${esc(t("past"))}</h2><div class="list past">${past.map(visitCard).join("")}</div>` : ""}`;
}

function reportCard(r) {
  const flagged = r.results.filter((x) => FLAG_MARK[x.flag]);
  return `<article class="report card">
    <div class="card-head"><div><h3>${esc(r.title)}</h3><p class="quiet small">${esc([r.patient && t("reportFor", { name: r.patient }), r.date, r.lab].filter(Boolean).join(", "))}</p></div>
      <button class="icon-btn" data-action="del-report" data-id="${r.id}" aria-label="${esc(`${t("delete")} ${r.title}`)}">${icon("trash", 18)}</button></div>
    <p>${esc(r.summary)}</p>
    ${r.results.length ? `<p class="${flagged.length ? "warn-text" : "ok-text"}">${esc(flagged.length ? t("needsAttention", { n: flagged.length }) : t("allInRange"))}</p>
    <div class="table-wrap"><table><thead><tr><th scope="col">${esc(t("test"))}</th><th scope="col">${esc(t("result"))}</th><th scope="col">${esc(t("range"))}</th></tr></thead><tbody>
      ${r.results.map((x) => `<tr class="${FLAG_MARK[x.flag] ? "flagged" : ""}"><th scope="row">${esc(x.test)}</th>
        <td>${esc(x.value)} ${esc(x.unit)}${FLAG_MARK[x.flag] ? ` <span class="flag">${FLAG_MARK[x.flag]} ${esc(t(`flag_${x.flag}`))}</span>` : ""}</td><td>${esc(x.range)}</td></tr>`).join("")}
    </tbody></table></div>` : ""}
  </article>`;
}

function viewReports() {
  const p = person();
  return `${backLink()}${pageHead(t("nav_reports"), `<label class="btn">${icon("upload")}${esc(t("addReport"))}<input type="file" class="sr-only" id="report-file" accept="${REPORT_TYPES.join(",")}"></label>`, esc(forLine(p)))}
    ${p.reports.length ? `<div class="list">${p.reports.map(reportCard).join("")}</div>` : emptyState(t("noReports"))}`;
}

function viewFamily() {
  return `${backLink()}${pageHead(t("nav_family"), `<button class="btn" data-action="open-person">${icon("plus")}${esc(t("addPerson"))}</button>`)}
    <p class="quiet">${esc(t("familyHint"))}</p>
    <ul class="family">${state.people.map((p) => `<li class="card person${p.id === state.activeId ? " active" : ""}" style="--cover:${esc(p.color || "#E9A45B")}">
      ${cover(p, "lg")}
      <div class="person-body"><h3>${esc(nameOf(p))}</h3><p class="quiet small">${esc([t(`rel_${p.relation}`), p.profile.age && ageText(p.profile.age), p.profile.blood].filter(Boolean).join(", "))}</p>
        <p class="quiet small">${esc(t("countLine", { meds: p.meds.length, readings: p.vitals.length }))}</p></div>
      <div class="person-actions">
        ${p.id === state.activeId ? `<span class="badge lvl-ok">${esc(t("openNow"))}</span>` : `<button class="btn quiet small" data-action="switch" data-id="${p.id}">${esc(t("open"))}</button>`}
        <button class="icon-btn" data-action="open-person" data-id="${p.id}" aria-label="${esc(`${t("edit")} ${nameOf(p)}`)}">${icon("pencil", 18)}</button>
        ${state.people.length > 1 ? `<button class="icon-btn" data-action="del-person" data-id="${p.id}" aria-label="${esc(`${t("delete")} ${nameOf(p)}`)}">${icon("trash", 18)}</button>` : ""}
      </div></li>`).join("")}</ul>`;
}

function idText(p) {
  const pr = p.profile;
  const meds = p.meds.filter((m) => isOngoing(m, todayKey()));
  return [
    `${t("medicalId")}: ${nameOf(p)}`, pr.age && `${t("age")}: ${pr.age}`, pr.blood && `${t("bloodGroup")}: ${pr.blood}`,
    `${t("allergies")}: ${pr.allergies || t("noneKnown")}`, pr.conditions && `${t("conditions")}: ${pr.conditions}`,
    meds.length && `${t("navMeds")}: ${meds.map((m) => `${m.name} ${m.strength}`.trim()).join(", ")}`,
    pr.emergencyName && `${t("emergencyContact")}: ${pr.emergencyName} ${pr.emergencyPhone}`,
    pr.doctorName && `${t("doctor")}: ${pr.doctorName} ${pr.doctorPhone}`,
  ].filter(Boolean).join("\n");
}

const telLink = (num, label) => `<a href="tel:${esc(String(num).replace(/[^\d+]/g, ""))}">${esc(label)}</a>`;

function viewId() {
  const p = person();
  const pr = p.profile;
  const meds = p.meds.filter((m) => isOngoing(m, todayKey()));
  const row = (label, value, cls = "") => `<div class="id-row ${cls}"><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  return `${backLink()}${pageHead(t("medicalId"), `
      <button class="btn quiet" data-action="copy-id">${icon("copy")}${esc(t("copy"))}</button>
      <button class="btn quiet" data-action="print">${icon("printer")}${esc(t("print"))}</button>`)}
    <article class="id-card printable" aria-labelledby="id-name">
      <header>${cover(p, "lg")}<div><p class="quiet small">${esc(t("medicalId"))}</p><h2 id="id-name">${esc(nameOf(p))}</h2>
        <p>${esc([pr.age && ageText(pr.age), pr.sex && t(pr.sex)].filter(Boolean).join(", "))}</p></div>
        ${pr.blood ? `<p class="blood" aria-label="${esc(`${t("bloodGroup")} ${pr.blood}`)}">${esc(pr.blood)}</p>` : ""}</header>
      <dl>
        ${row(t("allergies"), esc(pr.allergies || t("noneKnown")), pr.allergies ? "alert" : "")}
        ${row(t("conditions"), esc(pr.conditions || t("noneKnown")))}
        ${row(t("navMeds"), meds.length ? esc(meds.map((m) => `${m.name} ${m.strength}`.trim()).join(", ")) : esc(t("noneKnown")))}
        ${row(t("emergencyContact"), pr.emergencyName ? `${esc(pr.emergencyName)}${pr.emergencyPhone ? ` ${telLink(pr.emergencyPhone, pr.emergencyPhone)}` : ""}` : esc(t("notAdded")))}
        ${row(t("doctor"), pr.doctorName ? `${esc(pr.doctorName)}${pr.doctorPhone ? ` ${telLink(pr.doctorPhone, pr.doctorPhone)}` : ""}` : esc(t("notAdded")))}
      </dl>
    </article>
    <p class="quiet small">${esc(t("idHint"))}</p>
    <button class="btn quiet" data-action="open-person" data-id="${p.id}">${icon("pencil")}${esc(t("editDetails"))}</button>`;
}

// A one-page printable summary to hand the doctor.
function viewSummary() {
  const p = person();
  const pr = p.profile;
  const key = todayKey();
  const meds = p.meds.filter((m) => isOngoing(m, key));
  const days = adherence(p.meds, p.taken, addDays(key, -1), 30).reduce((a, d) => [a[0] + d.done, a[1] + d.due], [0, 0]);
  const rows = Object.keys(VITALS).map((type) => {
    const tr = trend(p.vitals, type, 30);
    if (!tr.main) return "";
    const fmt = (k) => (type === "bp" ? `${Math.round(tr.main[k])}/${Math.round(tr.dia[k])}` : tr.main[k]);
    const last = tr.list.at(-1);
    return `<tr><th scope="row">${esc(t(type))} <small>${VITALS[type].unit}</small></th><td>${esc(fmt("avg"))}</td><td>${esc(fmt("min"))} to ${esc(fmt("max"))}</td>
      <td>${esc(formatVital(last))} <small>${esc(fmtDate(todayKey(new Date(last.at))))}</small></td><td>${tr.inRange}/${tr.list.length}</td></tr>`;
  }).join("");
  const flagged = p.reports.slice(0, 5).flatMap((r) => r.results.filter((x) => FLAG_MARK[x.flag]).map((x) => ({ ...x, report: r })));
  const next = upcomingAppts(p)[0];
  return `${backLink()}${pageHead(t("nav_summary"), `<button class="btn" data-action="print">${icon("printer")}${esc(t("printSave"))}</button>`)}
  <article class="summary printable">
    <header><div><h2>${esc(t("summaryFor", { name: nameOf(p) }))}</h2>
      <p>${esc([pr.age && ageText(pr.age), pr.sex && t(pr.sex), pr.blood && `${t("bloodGroup")} ${pr.blood}`].filter(Boolean).join(", "))}</p></div>
      <p class="quiet small">${esc(t("madeOn", { date: new Date().toLocaleDateString(loc(), { day: "numeric", month: "long", year: "numeric" }) }))}</p></header>
    <p><strong>${esc(t("allergies"))}:</strong> ${esc(pr.allergies || t("noneKnown"))}. <strong>${esc(t("conditions"))}:</strong> ${esc(pr.conditions || t("noneKnown"))}.</p>
    <h3>${esc(t("navMeds"))}</h3>
    ${meds.length ? `<table><thead><tr><th>${esc(t("medName"))}</th><th>${esc(t("pattern"))}</th><th>${esc(t("food"))}</th></tr></thead><tbody>${meds.map((m) =>
      `<tr><th scope="row">${esc(`${m.name} ${m.strength}`.trim())}</th><td>${perDay(m) ? m.pattern.map(fmtNum).join("-") : esc(t("asNeeded"))}${m.days?.length ? ` (${esc(m.days.map((d) => weekday(d)).join(", "))})` : ""}</td><td>${esc(m.food === "anytime" ? t("anytime") : t(m.food))}</td></tr>`).join("")}</tbody></table>
      ${days[1] ? `<p>${esc(t("adherence30", { pct: Math.round((days[0] / days[1]) * 100), done: days[0], due: days[1] }))}</p>` : ""}` : `<p>${esc(t("noMeds"))}</p>`}
    <h3>${esc(t("readings30"))}</h3>
    ${rows ? `<table><thead><tr><th></th><th>${esc(t("average"))}</th><th>${esc(t("rangeLowHigh"))}</th><th>${esc(t("latest"))}</th><th>${esc(t("inRangeShort"))}</th></tr></thead><tbody>${rows}</tbody></table>` : `<p>${esc(t("noReadings"))}</p>`}
    ${flagged.length ? `<h3>${esc(t("flaggedLabs"))}</h3><ul>${flagged.map((x) => `<li>${esc(`${x.test}: ${x.value} ${x.unit} ${FLAG_MARK[x.flag]} (${x.range})`)} <small>${esc([x.report.title, x.report.date].filter(Boolean).join(", "))}</small></li>`).join("")}</ul>` : ""}
    ${next?.notes ? `<h3>${esc(t("questionsFor", { doctor: next.doctor }))}</h3><p class="pre">${esc(next.notes)}</p>` : ""}
    <p class="quiet small">${esc(t("summaryFoot"))}</p>
  </article>`;
}

function viewSettings() {
  const s = state.settings;
  const seg = (name, pairs, cur) => `<div class="seg" role="radiogroup">${pairs.map(([v, l]) =>
    `<button type="button" role="radio" aria-checked="${cur === v}" data-action="${name}" data-v="${v}">${esc(l)}</button>`).join("")}</div>`;
  return `${backLink()}${pageHead(t("nav_settings"))}
  <section class="card"><h2>${esc(t("appearance"))}</h2>${seg("theme", [["system", t("themeSystem")], ["light", t("themeLight")], ["dark", t("themeDark")]], s.theme)}
    <h2>${esc(t("textSize"))}</h2>${seg("textsize", [["normal", t("textNormal")], ["large", t("textLarge")]], s.textSize)}</section>
  <form id="times-form" class="card"><h2>${esc(t("doseTimes"))}</h2><div class="row-3">
    ${SLOTS.map((slot) => field(t(slot), `<input type="time" name="slot-${slot}" value="${esc(s.slotTimes[slot])}" required>`)).join("")}</div>
    <button class="btn quiet">${esc(t("save"))}</button></form>
  ${reminderCard()}
  ${!cloudReady() ? "" : currentUser()
    ? `<section class="card"><h2>${esc(t("account"))}</h2><p>${esc(t("accountOn", { email: currentUser().email }))}</p>
        <div class="btn-row"><button class="btn quiet" data-action="sign-out">${icon("back")}${esc(t("signOut"))}</button>
        <button class="btn quiet danger-text" data-action="wipe-cloud">${icon("trash")}${esc(t("wipeCloud"))}</button></div></section>`
    : `<section class="card soft"><h2>${esc(t("account"))}</h2><p>${esc(t("accountPitch"))}</p>
        <button class="btn" data-action="open-signin">${icon("lock")}${esc(t("openSignIn"))}</button></section>`}
  <section class="card"><h2>${esc(t("yourData"))}</h2><p class="quiet">${esc(t("privacy"))}</p>
    <div class="btn-row">
      <button class="btn quiet" data-action="export">${icon("download")}${esc(t("exportData"))}</button>
      <label class="btn quiet">${icon("upload")}${esc(t("importData"))}<input type="file" id="import-file" class="sr-only" accept="application/json,.json"></label>
      <button class="btn quiet danger-text" data-action="delete-all">${icon("trash")}${esc(t("deleteAll"))}</button>
    </div></section>`;
}

// Privacy and terms: what is stored where, what goes to the AI, and what Kshema is not.
function privacyHtml() {
  const list = (keys) => `<ul>${keys.filter(Boolean).map((k) => `<li>${esc(t(k))}</li>`).join("")}</ul>`;
  return `<section class="card prose"><h2>${esc(t("privacyH"))}</h2>${list(["pv1", cloudReady() && "pv4", "pv2", aiProvider === "gemini" && "pv2g", "pv3"])}</section>
    <section class="card prose"><h2>${esc(t("termsH"))}</h2>${list(["tm1", "tm2", "tm3"])}</section>`;
}

function viewPrivacy() {
  return `${backLink()}${pageHead(t("nav_privacy"))}<div class="privacy-page">${privacyHtml()}</div>`;
}

function viewHelp() {
  return `${backLink()}${pageHead(t("nav_help"))}
    <div class="faq">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<details class="card"><summary><h2>${esc(t(`faq${n}q`))}</h2></summary><p>${esc(t(`faq${n}a`))}</p></details>`).join("")}</div>
    <div class="btn-row"><a class="btn quiet" href="#privacy">${icon("lock")}${esc(t("nav_privacy"))}</a></div>`;
}

const VIEWS = {
  today: viewToday, meds: viewMeds, readings: viewReadings, ask: viewAsk, more: viewMore, check: viewCheck,
  visits: viewVisits, reports: viewReports, family: viewFamily, id: viewId, summary: viewSummary, settings: viewSettings, help: viewHelp,
  privacy: viewPrivacy,
};
const TAB_OF = { check: "ask", visits: "more", reports: "more", family: "more", id: "more", summary: "more", settings: "more", help: "more", privacy: "more" };
const NAV = [["today", "today", "navToday"], ["meds", "pill", "navMeds"], ["readings", "activity", "navVitals"], ["ask", "chat", "navAsk"], ["more", "more", "navMore"]];

// ---------- shell ----------

function applySettings() {
  const s = state.settings;
  setLang(s.lang);
  document.documentElement.lang = s.lang;
  if (s.theme === "light" || s.theme === "dark") document.documentElement.dataset.theme = s.theme;
  else delete document.documentElement.dataset.theme;
  // The phone's status bar follows the band; a theme picked by hand overrides the system one.
  const band = { light: "#26357a", dark: "#232a66" };
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    m.content = band[s.theme === "light" || s.theme === "dark" ? s.theme : m.media.includes("dark") ? "dark" : "light"];
  }
  document.documentElement.dataset.text = s.textSize;
}

function render() {
  applySettings();
  const p = person();
  $(".skip").textContent = t("skip");
  $("#who").innerHTML = `${cover(p)}<span class="who-name" title="${esc(nameOf(p))}">${esc(nameOf(p))}</span>${icon("chevron", 16)}`;
  $("#who").setAttribute("aria-label", t("switchPerson", { name: nameOf(p) }));
  $("#search-btn").setAttribute("aria-label", t("search"));
  $("#search-btn").innerHTML = icon("search");
  $(".sos").innerHTML = `${icon("phone", 18)}<span>${esc(t("sos"))}</span>`;
  $(".sos").setAttribute("aria-label", t("sos"));
  renderDock();
  $("#main").innerHTML = VIEWS[view]();
  rollCount();
  if (view === "ask") scrollChatEnd();
}

// The dock is built once per language. A turmeric copy of it sits on top, clipped to the active tab,
// so moving the clip slides the highlight and its colours change in one piece.
function renderDock() {
  const nav = $("#tabs");
  const tab = TAB_OF[view] || view;
  if (nav.dataset.lang !== state.settings.lang) {
    const links = NAV.map(([id, ic, label]) => `<a href="#${id}" data-tab="${id}">${icon(ic, 22)}<span>${esc(t(label))}</span></a>`).join("");
    nav.innerHTML = `<div class="dock-links">${links}</div><div class="dock-active" aria-hidden="true" inert>${links}</div>`;
    nav.dataset.lang = state.settings.lang;
    nav.classList.add("still");
  }
  nav.querySelectorAll(".dock-links a").forEach((a) => (a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  placeDock();
  requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.remove("still")));
}

function placeDock() {
  const nav = $("#tabs");
  const a = nav.querySelector(".dock-links [aria-current]");
  const copy = nav.querySelector(".dock-active");
  if (!a || !copy) return;
  const right = a.parentElement.offsetWidth - a.offsetLeft - a.offsetWidth;
  copy.style.clipPath = `inset(0 ${right}px 0 ${a.offsetLeft}px round 999px)`;
}
addEventListener("resize", placeDock);
document.fonts?.ready.then(placeDock);

// The doses-left number rolls to its new value instead of swapping.
let lastLeft = null;
function rollCount() {
  const el = $(".day-head .roll");
  const n = el ? Number(el.dataset.n) : null;
  if (el && lastLeft !== null && n !== lastLeft && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const dir = n < lastLeft ? -1 : 1;
    el.animate(
      [{ transform: `translateY(${dir * 45}%)`, opacity: 0, filter: "blur(3px)" }, { transform: "none", opacity: 1, filter: "none" }],
      { duration: 280, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
  }
  lastLeft = n;
}

let enterTimer = 0;
// Screens stagger in only when opened, never on the re-renders that follow a tap.
// "enter": the staggered rise after signing in. "swap": a quick fade between tabs, which people
// tap often, so the new screen is readable at once instead of building up for half a second.
function enterMain(kind = "enter") {
  const main = $("#main");
  main.classList.remove("enter", "swap");
  void main.offsetWidth; // restart the animation when tabs are tapped quickly
  main.classList.add(kind);
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => main.classList.remove(kind), kind === "enter" ? 900 : 200);
}

// Closes the sheet. The first-visit sign-in page lifts away while the app rises in behind it.
function closeSheet() {
  const d = $("#sheet");
  if (!d.open) return;
  const wasGate = sheetLocked || d.classList.contains("full");
  sheetLocked = false;
  if (wasGate) enterMain();
  if (!d.classList.contains("full") || matchMedia("(prefers-reduced-motion: reduce)").matches) return d.close();
  d.classList.add("leaving");
  setTimeout(() => d.classList.contains("leaving") && d.close(), 420);
}

function route(focus = true) {
  if ($("#sheet").open && !sheetLocked && !$("#sheet").classList.contains("leaving")) $("#sheet").close();
  stopReading();
  const v = location.hash.slice(1);
  view = VIEWS[v] ? v : "today";
  lastLeft = null;
  enterMain("swap");
  render();
  if (focus) {
    $("#main").focus({ preventScroll: true });
    if (view !== "ask") window.scrollTo(0, 0);
  }
}

// ---------- sheets (forms in a bottom sheet / dialog) ----------

let sheetSubmit = null;
let sheetLocked = false;

function openSheet(title, body, onSubmit, { submitLabel = t("save"), locked = false, full = false } = {}) {
  const d = $("#sheet");
  if (d.classList.contains("leaving")) d.close(); // a new sheet replaces the one lifting away
  d.classList.remove("leaving");
  d.classList.toggle("full", full); // a full-screen page rather than a sheet (first-visit sign-in)
  sheetSubmit = onSubmit;
  sheetLocked = locked;
  d.innerHTML = `<form class="sheet-form">
    <header class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2>
      ${locked ? "" : `<button type="button" class="icon-btn" data-action="close-sheet" aria-label="${esc(t("close"))}">${icon("x")}</button>`}</header>
    <div class="sheet-body">${body}</div>
    ${onSubmit ? `<footer class="sheet-foot">
      ${locked ? "" : `<button type="button" class="btn quiet" data-action="close-sheet">${esc(t("cancel"))}</button>`}
      <button class="btn">${esc(submitLabel)}</button></footer>` : ""}
  </form>`;
  if (!d.open) d.showModal();
  d.querySelector(".sheet-body :is(input:not([type=checkbox]):not([type=radio]), select, textarea)")?.focus();
}

function medFields(m, prefix = "") {
  const n = (k) => `${prefix}${k}`;
  return `${field(t("medName"), `<input name="${n("name")}" required value="${esc(m.name)}" autocomplete="off">`)}
    ${field(t("strength"), `<input name="${n("strength")}" value="${esc(m.strength)}">`, t("strengthHint"))}
    <fieldset><legend>${esc(t("pattern"))}</legend><p class="hint">${esc(t("patternHint"))}</p>
      <div class="pattern-inputs">${SLOTS.map((s, i) => `<label><span>${esc(t(s))}</span>
        <input type="number" name="${n(`p${i}`)}" min="0" max="10" step="0.5" inputmode="decimal" value="${esc(m.pattern?.[i] ?? 0)}" required></label>`)
        .join('<span class="dash" aria-hidden="true">-</span>')}</div></fieldset>
    ${field(t("food"), `<select name="${n("food")}">${options(["before", "after", "with", "anytime"].map((f) => [f, t(f)]), m.food)}</select>`)}`;
}

const medFromForm = (fd, prefix = "") => ({
  pattern: [0, 1, 2].map((i) => Math.max(0, Number(fd.get(`${prefix}p${i}`)) || 0)),
  name: fd.get(`${prefix}name`).trim(), strength: fd.get(`${prefix}strength`).trim(), food: fd.get(`${prefix}food`),
});

function openMed(id) {
  const p = person();
  const m = p.meds.find((x) => x.id === id) ?? { name: "", strength: "", pattern: [1, 0, 1], food: "after", start: todayKey(), end: "", stock: "", notes: "" };
  openSheet(id ? t("editMed") : t("addMed"), `${medFields(m)}
    <fieldset><legend>${esc(t("days"))}</legend><p class="hint">${esc(t("daysHint"))}</p>
      <div class="chips">${[0, 1, 2, 3, 4, 5, 6].map((d) => `<label class="chip"><input type="checkbox" name="days" value="${d}"${!m.days?.length || m.days.includes(d) ? " checked" : ""}><span>${esc(weekday(d))}</span></label>`).join("")}</div></fieldset>
    <div class="row-2">
      ${field(t("startDate"), `<input type="date" name="start" value="${esc(m.start)}" required>`)}
      ${field(t("endDate"), `<input type="date" name="end" value="${esc(m.end)}" min="${esc(m.start)}">`, t("endHint"))}
    </div>
    ${field(t("stock"), `<input type="number" name="stock" min="0" max="9999" inputmode="numeric" value="${esc(m.stock)}">`, t("stockHint"))}
    ${field(t("notes"), `<input name="notes" value="${esc(m.notes)}">`)}`,
  (fd) => {
    const days = fd.getAll("days").map(Number);
    const item = {
      ...m, ...medFromForm(fd), id: m.id ?? uid(), color: m.color ?? PILL_COLORS[p.meds.length % PILL_COLORS.length],
      days: days.length === 7 ? [] : days, start: fd.get("start"), end: fd.get("end"),
      stock: empty(fd.get("stock")) ? "" : Number(fd.get("stock")), notes: fd.get("notes").trim(),
    };
    const i = p.meds.findIndex((x) => x.id === item.id);
    i >= 0 ? (p.meds[i] = item) : p.meds.push(item);
  });
}

const vitalFields = (type) => {
  const num = (name, label, min, max, step = 1) =>
    field(label, `<input type="number" name="${name}" min="${min}" max="${max}" step="${step}" inputmode="decimal" required>`);
  const unit = VITALS[type].unit;
  switch (type) {
    case "bp": return `<div class="row-2">${num("sys", `${t("systolic")} (${unit})`, 50, 260)}${num("dia", `${t("diastolic")} (${unit})`, 30, 160)}</div>`;
    case "sugar": return num("value", `${t("value")} (${unit})`, 20, 600) + field(t("sugarWhen"), `<select name="context">${options(["fasting", "afterMeal", "random"].map((c) => [c, t(c)]), "fasting")}</select>`);
    case "weight": return num("value", `${t("value")} (${unit})`, 2, 300, 0.1);
    case "pulse": return num("value", `${t("value")} (${unit})`, 20, 250);
    case "spo2": return num("value", `${t("value")} (${unit})`, 50, 100);
    case "temp": return num("value", `${t("value")} (°F / °C)`, 30, 110, 0.1);
  }
};

function openVital(type = "bp") {
  const now = new Date();
  const local = new Date(now - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  openSheet(t("logReading"), `
    ${field(t("type"), `<select name="type" data-action="vital-type">${options(Object.keys(VITALS).map((k) => [k, t(k)]), type)}</select>`)}
    <div class="vital-fields">${vitalFields(type)}</div>
    ${field(t("when"), `<input type="datetime-local" name="at" value="${local}" max="${local}" required>`)}`,
  (fd) => {
    const type = fd.get("type");
    const values = Object.fromEntries(VITALS[type].fields.map((f) => [f, Number(fd.get(f))]));
    if (type === "temp") values.value = toFahrenheit(values.value);
    const v = { id: uid(), type, values, context: fd.get("context") || "", at: new Date(fd.get("at")).toISOString() };
    person().vitals.push(v);
    const advice = adviceKey(v);
    if (advice) setTimeout(() => openEmergency(false, t(advice)));
  });
}

function openVisit(id) {
  const p = person();
  const a = p.appts.find((x) => x.id === id) ?? { doctor: p.profile.doctorName || "", specialty: "", clinic: "", date: "", time: "10:00", notes: "" };
  openSheet(id ? t("edit") : t("addVisit"), `
    ${field(t("doctor"), `<input name="doctor" required value="${esc(a.doctor)}">`)}
    ${field(t("specialty"), `<input name="specialty" value="${esc(a.specialty)}">`)}
    ${field(t("clinic"), `<input name="clinic" value="${esc(a.clinic)}">`)}
    <div class="row-2">${field(t("date"), `<input type="date" name="date" required value="${esc(a.date)}">`)}${field(t("time"), `<input type="time" name="time" required value="${esc(a.time)}">`)}</div>
    ${field(t("visitNotes"), `<textarea name="notes" rows="3">${esc(a.notes)}</textarea>`)}`,
  (fd) => {
    const item = { id: a.id ?? uid(), ...Object.fromEntries(["doctor", "specialty", "clinic", "date", "time", "notes"].map((k) => [k, fd.get(k).trim()])) };
    const i = p.appts.findIndex((x) => x.id === item.id);
    i >= 0 ? (p.appts[i] = item) : p.appts.push(item);
  });
}

function openPerson(id) {
  const p = state.people.find((x) => x.id === id) ?? blankPerson("", "mother");
  const pr = p.profile;
  openSheet(id ? t("editDetails") : t("addPerson"), `
    <div class="row-2">${field(t("personName"), `<input name="name" required value="${esc(p.name)}" autocomplete="off">`)}
      ${field(t("relation"), `<select name="relation">${options(RELATIONS.map((r) => [r, t(`rel_${r}`)]), p.relation)}</select>`)}</div>
    <div class="row-3">${field(t("age"), `<input name="age" type="number" min="0" max="120" inputmode="numeric" value="${esc(pr.age)}">`)}
      ${field(t("sex"), `<select name="sex"><option value=""></option>${options([["female", t("female")], ["male", t("male")], ["other", t("other")]], pr.sex)}</select>`)}
      ${field(t("bloodGroup"), `<select name="blood">${options(BLOOD.map((b) => [b, b || t("unknown")]), pr.blood)}</select>`)}</div>
    ${field(t("conditions"), `<input name="conditions" value="${esc(pr.conditions)}">`, t("conditionsHint"))}
    ${field(t("allergies"), `<input name="allergies" value="${esc(pr.allergies)}">`, t("allergiesHint"))}
    <div class="row-2">${field(t("emergencyContact"), `<input name="emergencyName" value="${esc(pr.emergencyName)}" autocomplete="off">`)}
      ${field(t("phone"), `<input name="emergencyPhone" type="tel" inputmode="tel" value="${esc(pr.emergencyPhone)}">`)}</div>
    <div class="row-2">${field(t("doctor"), `<input name="doctorName" value="${esc(pr.doctorName)}">`)}
      ${field(t("phone"), `<input name="doctorPhone" type="tel" inputmode="tel" value="${esc(pr.doctorPhone)}">`)}</div>`,
  (fd) => {
    const g = (k) => String(fd.get(k) ?? "").trim();
    const item = {
      ...p, name: g("name"), relation: g("relation"),
      profile: Object.fromEntries(Object.keys(pr).map((k) => [k, g(k)])),
      color: p.color ?? ["#B98A5C", "#8E9B6A", "#6F8FAF", "#B5767A", "#9A8458"][state.people.length % 5],
    };
    const i = state.people.findIndex((x) => x.id === item.id);
    if (i >= 0) state.people[i] = item;
    else {
      state.people.push(item);
      state.activeId = item.id;
    }
  });
}

function openWho() {
  openSheet(t("whoseNotebook"), `<ul class="who-list">${state.people.map((p) => `<li><button type="button" class="who-row${p.id === state.activeId ? " active" : ""}" data-action="switch" data-id="${p.id}" aria-current="${p.id === state.activeId}">
      ${cover(p)}<span><strong>${esc(nameOf(p))}</strong><span class="quiet small">${esc(t(`rel_${p.relation}`))}</span></span>${p.id === state.activeId ? icon("check") : ""}</button></li>`).join("")}</ul>
    <button type="button" class="btn quiet" data-action="open-person">${icon("plus")}${esc(t("addPerson"))}</button>`, null);
}

function openSearch() {
  openSheet(t("search"), `${field(t("searchHint"), `<input type="search" id="search-q" autocomplete="off" enterkeyhint="search">`)}<div id="search-results" aria-live="polite"></div>`, null);
}

function runSearch(q) {
  q = q.trim().toLowerCase();
  const out = [];
  if (q.length >= 2) {
    for (const p of state.people) {
      const hit = (s) => String(s || "").toLowerCase().includes(q);
      for (const m of p.meds) if (hit(m.name) || hit(m.notes)) out.push([p, "meds", `${m.name} ${m.strength}`, t("navMeds")]);
      for (const r of p.reports) {
        if (hit(r.title) || hit(r.summary)) out.push([p, "reports", r.title, t("nav_reports")]);
        for (const x of r.results) if (hit(x.test)) out.push([p, "reports", `${x.test}: ${x.value} ${x.unit}`, r.title]);
      }
      for (const a of p.appts) if (hit(a.doctor) || hit(a.clinic) || hit(a.notes)) out.push([p, "visits", `${a.doctor}, ${fmtDate(a.date)}`, t("nav_visits")]);
    }
  }
  $("#search-results").innerHTML = q.length < 2 ? "" : out.length
    ? `<ul class="results">${out.slice(0, 30).map(([p, to, title, where]) => `<li><button type="button" data-action="go" data-id="${p.id}" data-to="${to}">
        <strong>${esc(title)}</strong><span class="quiet small">${esc(`${nameOf(p)}, ${where}`)}</span></button></li>`).join("")}</ul>`
    : `<p class="quiet">${esc(t("noResults"))}</p>`;
}

function openWelcome() {
  const p = person();
  openSheet(t("welcomeTitle"), `
    <p>${esc(t("welcomeBody"))}</p>
    <div class="seg" role="radiogroup" aria-label="${esc(t("language"))}">${[["en", "English"], ["kn", "ಕನ್ನಡ"], ["hi", "हिन्दी"]].map(([v, l]) =>
      `<button type="button" role="radio" lang="${v}" aria-checked="${state.settings.lang === v}" data-action="welcome-lang" data-lang="${v}">${l}</button>`).join("")}</div>
    <h3>${esc(t("firstWho"))}</h3>
    <div class="row-2">${field(t("personName"), `<input name="name" value="${esc(p.name)}" autocomplete="off" required>`)}
      ${field(t("relation"), `<select name="relation">${options(RELATIONS.map((r) => [r, t(`rel_${r}`)]), p.relation === "self" && !p.name ? "mother" : p.relation)}</select>`)}</div>
    <p class="privacy">${esc(t("privacy"))}</p>
    <details class="privacy-more"><summary>${esc(t("readPrivacy"))}</summary>${privacyHtml()}</details>
    ${isBlank() ? `<div class="demo-offer"><button type="button" class="btn quiet" data-action="load-demo">${icon("users")}${esc(t("tryDemo"))}</button><p class="hint">${esc(t("demoHint"))}</p></div>` : ""}`,
  (fd) => {
    p.name = fd.get("name").trim();
    p.relation = fd.get("relation");
    state.settings.consent = true;
  }, { submitLabel: t("agree"), locked: true });
}

function openEmergency(mental = true, message = "") {
  const p = person();
  const pr = p.profile;
  const d = $("#emergency");
  d.innerHTML = `<h2 id="em-title">${esc(t("emergencyTitle"))}</h2><p>${esc(message || t("emergencyBody"))}</p>
    ${callLinks(mental)}
    <div class="em-id"><p class="quiet small">${esc(t("forParamedics", { name: nameOf(p) }))}</p>
      <p>${esc([pr.age && ageText(pr.age), pr.blood && `${t("bloodGroup")} ${pr.blood}`, `${t("allergies")}: ${pr.allergies || t("noneKnown")}`].filter(Boolean).join(", "))}</p>
      ${pr.emergencyPhone ? `<a class="call" href="tel:${esc(pr.emergencyPhone.replace(/[^\d+]/g, ""))}">${icon("phone")}${esc(`${pr.emergencyName || t("emergencyContact")} ${pr.emergencyPhone}`)}</a>` : ""}</div>
    <button type="button" class="btn quiet" data-action="close-emergency">${esc(t("close"))}</button>`;
  if (!d.open) d.showModal();
}

// ---------- prescription photo to medicines ----------

async function scanPrescription(file) {
  if (!file || busy) return;
  busy = true;
  openSheet(t("scanRx"), `<div class="skeleton" aria-busy="true"><span></span><span></span><span></span></div><p class="quiet">${esc(t("readingRx"))}</p>`, null);
  try {
    const json = await postJson("/api/prescription", { ...(await readFile(file)), lang: state.settings.lang });
    busy = false;
    if (!json.is_prescription || !json.medicines?.length) {
      $("#sheet").close();
      return toast(t("notRx"));
    }
    const list = json.medicines.map((m) => ({ name: m.name, strength: m.strength, pattern: m.as_needed ? [0, 0, 0] : m.pattern, food: m.food, days: m.days }));
    openSheet(t("checkRx"), `<p class="note">${icon("alert", 18)}<span>${esc(t("checkRxHint"))}</span></p>
      ${list.map((m, i) => `<fieldset class="rx-item"><legend><label class="chip"><input type="checkbox" name="keep" value="${i}" checked><span>${esc(t("addThis"))}</span></label></legend>
        ${medFields(m, `m${i}-`)}
        ${field(t("forDays"), `<input type="number" name="m${i}-days" min="0" max="365" inputmode="numeric" value="${esc(m.days || "")}">`, t("forDaysHint"))}</fieldset>`).join("")}`,
    (fd) => {
      const p = person();
      const start = todayKey();
      for (const i of fd.getAll("keep")) {
        const n = Number(fd.get(`m${i}-days`));
        p.meds.push({
          ...medFromForm(fd, `m${i}-`), id: uid(), color: PILL_COLORS[p.meds.length % PILL_COLORS.length],
          days: [], start, end: n > 0 ? addDays(start, n - 1) : "", stock: "", notes: t("fromRx", { date: json.date || fmtDate(start) }),
        });
      }
      location.hash = "#meds";
    }, { submitLabel: t("addSelected") });
  } catch (err) {
    busy = false;
    $("#sheet").close();
    toast(errText(err.message));
  }
}

// ---------- calendar file, data restore, reminders ----------

function downloadIcs(a) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const text = (s) => String(s || "").replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  const start = new Date(`${a.date}T${a.time}`);
  const alarm = (trigger) => ["BEGIN:VALARM", `TRIGGER:${trigger}`, "ACTION:DISPLAY", `DESCRIPTION:${text(a.doctor)}`, "END:VALARM"];
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Kshema//EN", "BEGIN:VEVENT", `UID:${a.id}@kshema`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 30 * 6e4))}`, `SUMMARY:${text(a.doctor + (a.specialty ? ` (${a.specialty})` : ""))}`,
    `LOCATION:${text(a.clinic)}`, `DESCRIPTION:${text(a.notes)}`, ...alarm("-P1D"), ...alarm("-PT1H"), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  download(`visit-${a.date}.ics`, ics, "text/calendar");
}

// Restore a file made by "Download my data". Rendering escapes every field, so a tampered
// file can't inject markup; it is checked only for the right shape.
async function restore(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const lists = ["meds", "vitals", "appts", "reports", "chat"];
    const bad = (o) => typeof o !== "object" || !o || lists.some((k) => k in o && !Array.isArray(o[k]));
    if (bad(data) || (data.people && (!Array.isArray(data.people) || data.people.some(bad)))) throw new Error();
    if (!(await confirmDialog(t("importConfirm"), { okLabel: t("importData"), danger: false }))) return;
    state = normalize(data);
    save();
    render();
    toast(t("importDone"));
  } catch {
    toast(t("importBad"));
  }
}

// shortcut: browser notifications only fire while a Kshema tab is open; the app version
// should use native scheduled notifications. Calendar files (.ics) cover visits.
function checkReminders() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  let fired = false;
  for (const p of state.people) {
    for (const r of dueReminders({ meds: p.meds, taken: p.taken, appts: p.appts, slotTimes: state.settings.slotTimes })) {
      const key = `${p.id}:${r.key}`;
      if (state.notified[key]) continue;
      state.notified[key] = Date.now();
      fired = true;
      const who = nameOf(p);
      const [title, body] = r.kind === "dose"
        ? [`${who}: ${t("remindDose", { name: r.med.name })}`, t("remindDoseBody", { slot: t(r.slot), dose: t("tablets", { n: fmtNum(r.med.pattern[SLOTS.indexOf(r.slot)]) }), food: r.med.food === "anytime" ? "" : t(r.med.food) })]
        : [`${who}: ${t("remindVisit", { doctor: r.appt.doctor })}`, t("remindVisitBody", { when: r.lead === 1 ? t("inAnHour") : `${fmtDate(r.appt.date)} ${fmtTime(r.appt.time)}`, clinic: r.appt.clinic })];
      new Notification(title, { body, icon: "icon.svg", tag: key });
    }
  }
  if (fired) save();
}

// ---------- events ----------

async function confirmThen(msg, fn) {
  if (await confirmDialog(msg)) {
    fn();
    save();
    render();
  }
}

function toggleDose(id, slot) {
  const p = person();
  const key = todayKey();
  const day = (p.taken[key] ||= {});
  const m = p.meds.find((x) => x.id === id);
  if (!m) return;
  const n = Number(m.pattern[SLOTS.indexOf(slot)]);
  const k = `${id}:${slot}`;
  const tracked = !empty(m.stock);
  if (day[k]) {
    delete day[k];
    if (tracked) m.stock = Number(m.stock) + n; // Number(): an imported backup may hold "30"
  } else {
    day[k] = Date.now();
    justTicked.add(k);
    if (tracked) m.stock = Math.max(0, m.stock - n);
  }
}

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.tagName === "SELECT") return;
  const { action, id } = el.dataset;
  const p = person();
  switch (action) {
    case "sos": return openEmergency(true);
    case "who": return openWho();
    case "search": return openSearch();
    case "close-emergency": return $("#emergency").close();
    case "close-sheet": return $("#sheet").close();
    case "toggle-pw": {
      const input = el.parentElement.querySelector("input");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      el.setAttribute("aria-pressed", String(show));
      el.setAttribute("aria-label", t(show ? "hidePasswordLabel" : "showPasswordLabel"));
      el.innerHTML = `${icon(show ? "eyeOff" : "eye", 18)}<span>${esc(t(show ? "hidePassword" : "showPassword"))}</span>`;
      return fitPw();
    }
    case "open-med": return openMed(id);
    case "open-vital": return openVital(el.dataset.type);
    case "open-visit": return openVisit(id);
    case "open-person": return openPerson(id);
    case "toggle-dose": {
      toggleDose(id, el.dataset.slot);
      save();
      render();
      return $(`[data-action="toggle-dose"][data-id="${id}"][data-slot="${el.dataset.slot}"]`)?.focus();
    }
    case "take-slot": {
      const key = todayKey();
      const s = SLOTS.indexOf(el.dataset.slot);
      for (const m of p.meds.filter((x) => isActiveOn(x, key) && Number(x.pattern[s]) > 0 && !p.taken[key]?.[`${x.id}:${el.dataset.slot}`])) toggleDose(m.id, el.dataset.slot);
      save();
      return render();
    }
    case "switch": {
      state.activeId = id;
      save();
      if ($("#sheet").open) $("#sheet").close();
      render();
      return toast(t("nowShowing", { name: nameOf(person()) }));
    }
    case "go": {
      state.activeId = id;
      save();
      $("#sheet").close();
      location.hash = `#${el.dataset.to}`;
      return render();
    }
    case "range":
      range = Number(el.dataset.days);
      return render();
    case "del-med": return confirmThen(t("confirmDelete"), () => (p.meds = p.meds.filter((m) => m.id !== id)));
    case "del-vital": return confirmThen(t("confirmDelete"), () => (p.vitals = p.vitals.filter((v) => v.id !== id)));
    case "del-visit": return confirmThen(t("confirmDelete"), () => (p.appts = p.appts.filter((a) => a.id !== id)));
    case "del-report": return confirmThen(t("confirmDelete"), () => (p.reports = p.reports.filter((r) => r.id !== id)));
    case "del-person": {
      const who = state.people.find((x) => x.id === id);
      return confirmThen(t("deletePersonConfirm", { name: nameOf(who) }), () => {
        state.people = state.people.filter((x) => x.id !== id);
        if (state.activeId === id) state.activeId = state.people[0].id;
      });
    }
    case "ics": return downloadIcs(p.appts.find((a) => a.id === id));
    case "suggest": return ask(el.dataset.text);
    case "clear-chat": return confirmThen(t("confirmClear"), () => (p.chat = []));
    case "mic": return toggleMic();
    case "speak": return speak(Number(el.dataset.i));
    case "copy-id":
      // The clipboard API is missing on plain-http pages (e.g. a phone on the Wi-Fi address), so fall back to the message.
      await (navigator.clipboard?.writeText(idText(p)) ?? Promise.reject()).then(() => toast(t("copied")), () => toast(t("copyFailed")));
      return;
    case "print": return window.print();
    case "enable-reminders":
      await Notification.requestPermission();
      checkReminders();
      return render();
    case "export": return download(`kshema-${todayKey()}.json`, JSON.stringify(state, null, 2), "application/json");
    case "auth-mode":
      authMode = el.dataset.v;
      return openSignIn();
    case "forgot": {
      const email = $("#sheet [name=email]")?.value.trim();
      if (!email) return ($("#sheet .auth-error").textContent = t("needEmail"));
      return sendReset(email).then(() => toast(t("resetSent")), (e) => ($("#sheet .auth-error").textContent = errText(e.message)));
    }
    case "guest":
      state.settings.guest = true;
      save();
      closeSheet();
      if (!state.settings.consent) openWelcome();
      return;
    case "open-signin":
      authMode = "in";
      return openSignIn();
    case "sign-out": return leaveAccount(false);
    case "wipe-cloud": return leaveAccount(true);
    case "load-demo": {
      if (!isBlank()) return; // never replace real records
      state.people = demoFamily();
      state.activeId = state.people[0].id;
      state.settings.consent = true;
      state.settings.guest = true;
      state.demo = true;
      save();
      closeSheet();
      if (location.hash !== "#today") location.hash = "#today";
      render();
      return toast(t("demoLoaded"));
    }
    case "delete-all":
      // Signed in, the emptied notebook uploads too, so say it clears the account everywhere.
      return confirmThen(t(currentUser() ? "deleteAllConfirmAccount" : "deleteAllConfirm"), () => {
        const lang = state.settings.lang;
        localStorage.removeItem(KEY);
        state = blank();
        state.settings.lang = lang;
        setTimeout(openWelcome);
      });
    case "lang":
    case "welcome-lang":
      state.settings.lang = el.dataset.lang;
      save();
      render();
      if (action === "welcome-lang") openWelcome();
      return;
    case "theme":
      state.settings.theme = el.dataset.v;
      save();
      return render();
    case "textsize":
      state.settings.textSize = el.dataset.v;
      save();
      return render();
  }
});

document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.dataset.action === "vital-type") $("#sheet .vital-fields").innerHTML = vitalFields(el.value);
  else if (el.name === "days" && !el.form.querySelector('[name="days"]:checked')) el.checked = true; // a medicine needs a day
  else if (el.name === "start" && el.form?.end) el.form.end.min = el.value;
  else if (el.name === "danger" && el.checked) openEmergency(false, t("checkDanger")); // at once, as the form promises: no scrolling to "Check"
  else if (el.name === "sys" || el.name === "dia") {
    const f = el.form;
    f.dia.setCustomValidity(f.sys.value && f.dia.value && +f.sys.value <= +f.dia.value ? t("bpOrder") : "");
  } else if (el.id === "report-file") attachReport(el.files[0]);
  else if (el.id === "rx-file") scanPrescription(el.files[0]);
  else if (el.id === "import-file") restore(el.files[0]);
});

document.addEventListener("input", (e) => {
  if (e.target.id === "search-q") runSearch(e.target.value);
});

document.addEventListener("submit", (e) => {
  const form = e.target;
  e.preventDefault();
  if (form.closest("#sheet")) {
    const finish = (result) => {
      if (result === false) return;
      closeSheet();
      save();
      render();
      $("#main").focus({ preventScroll: true });
    };
    const result = sheetSubmit?.(new FormData(form));
    if (result instanceof Promise) {
      const btn = form.querySelector(".sheet-foot .btn:last-child");
      if (btn) btn.disabled = true;
      result.then(finish, () => {}).finally(() => btn && (btn.disabled = false));
    } else finish(result);
  } else if (form.id === "composer") {
    const text = form.msg.value;
    form.msg.value = "";
    listening?.stop();
    ask(text);
  } else if (form.id === "check-form") submitCheck(new FormData(form));
  else if (form.id === "times-form") {
    const fd = new FormData(form);
    for (const slot of SLOTS) state.settings.slotTimes[slot] = fd.get(`slot-${slot}`);
    save();
    toast(t("profileSaved"));
  }
});

// Enter sends, Shift+Enter adds a line.
document.addEventListener("keydown", (e) => {
  if (e.target.id === "msg" && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
});

$("#sheet").addEventListener("cancel", (e) => sheetLocked && e.preventDefault());
window.addEventListener("hashchange", () => route());

prune();
route(false);
start();

async function start() {
  const info = await fetch("/api/info").then((r) => r.json()).catch(() => ({})); // offline: no AI and no account check
  if (info.provider) aiProvider = info.provider;
  initCloud(info);
  if (cloudReady() && currentUser()) await syncDown().catch((e) => e.message !== "offline" && toast(errText(e.message)));
  else if (cloudReady() && !state.settings.guest) return openSignIn();
  if (!state.settings.consent) openWelcome();
  if (["ask", "settings", "privacy"].includes(view)) render();
}
setInterval(checkReminders, 30_000);
checkReminders();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
