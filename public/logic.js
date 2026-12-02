// Pure helpers shared by the page and the tests. No DOM access here.

export const SLOTS = ["morning", "afternoon", "night"];

export const VITALS = {
  bp: { unit: "mmHg", fields: ["sys", "dia"] },
  sugar: { unit: "mg/dL", fields: ["value"] },
  weight: { unit: "kg", fields: ["value"] },
  pulse: { unit: "bpm", fields: ["value"] },
  spo2: { unit: "%", fields: ["value"] },
  temp: { unit: "°F", fields: ["value"] },
};

const pad = (n) => String(n).padStart(2, "0");

export function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(key, n) {
  const d = new Date(`${key}T00:00`);
  d.setDate(d.getDate() + n);
  return todayKey(d);
}

// Within the course dates, whatever the weekday.
export const isOngoing = (med, key) => (!med.start || med.start <= key) && (!med.end || med.end >= key);

// med.days lists weekdays (0 = Sunday) for medicines not taken daily, e.g. weekly vitamin D.
// Empty or missing means every day.
export function isActiveOn(med, key) {
  const onDay = !med.days?.length || med.days.includes(new Date(`${key}T00:00`).getDay());
  return onDay && isOngoing(med, key);
}

export const perDay = (med) => med.pattern.reduce((a, b) => a + Number(b || 0), 0);

// Days of tablets left at the prescribed pattern; null when stock isn't tracked.
export function stockDays(med) {
  const daily = (perDay(med) * (med.days?.length || 7)) / 7; // average use, so weekly doses last weeks
  if (med.stock === "" || med.stock == null || !daily) return null;
  return Math.max(0, Math.floor(Number(med.stock) / daily));
}

// One entry per day, oldest first: how many doses were due and how many were marked taken.
export function adherence(meds, taken, endKey, days = 7) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = addDays(endKey, -i);
    let due = 0;
    let done = 0;
    for (const m of meds) {
      if (!isActiveOn(m, key)) continue;
      SLOTS.forEach((slot, s) => {
        if (Number(m.pattern[s]) > 0) {
          due++;
          if (taken[key]?.[`${m.id}:${slot}`]) done++;
        }
      });
    }
    out.push({ key, due, done });
  }
  return out;
}

// low | ok | watch | high | urgent. Thresholds follow common adult reference ranges;
// they flag readings for attention, they do not diagnose.
export function classifyVital(v) {
  const x = Number(v.values.value);
  switch (v.type) {
    case "bp": {
      const sys = Number(v.values.sys);
      const dia = Number(v.values.dia);
      if (sys >= 180 || dia >= 120 || sys < 80) return "urgent";
      if (sys >= 140 || dia >= 90) return "high"; // before "low": 165/58 is high BP with a low lower number
      if (sys < 90 || dia < 60) return "low";
      if (sys >= 130 || dia >= 80) return "watch";
      return "ok";
    }
    case "sugar": {
      if (x < 54 || x >= 400) return "urgent";
      if (x < 70) return "low";
      const fasting = v.context === "fasting";
      if (x >= (fasting ? 126 : 200)) return "high";
      if (x >= (fasting ? 100 : 140)) return "watch";
      return "ok";
    }
    case "pulse":
      if (x < 40 || x > 130) return "urgent";
      if (x < 50) return "low";
      if (x > 100) return "high";
      return "ok";
    case "spo2":
      if (x < 90) return "urgent";
      if (x < 95) return "low";
      return "ok";
    case "temp":
      if (x >= 104 || x < 95) return "urgent";
      if (x >= 102) return "high";
      if (x >= 100.4) return "watch";
      return "ok";
    default:
      return "ok";
  }
}

// Which first-aid message (an i18n key) a reading needs, or null. Low sugar gets advice even
// when not "urgent", because it gets worse within minutes.
export function adviceKey(v) {
  const lvl = classifyVital(v);
  const x = Number(v.values.value);
  if (v.type === "sugar" && (lvl === "low" || (lvl === "urgent" && x < 70))) return "adv_sugar_low";
  if (lvl !== "urgent") return null;
  if (v.type === "bp") return Number(v.values.sys) < 90 ? "adv_bp_low" : "adv_bp_high";
  if (v.type === "sugar") return "adv_sugar_high";
  if (v.type === "temp") return x < 95 ? "adv_temp_low" : "adv_temp_high";
  return `adv_${v.type}`; // pulse, spo2
}

// Indian thermometers show °F or °C. A body temperature under 50 can only be Celsius.
export const toFahrenheit = (x) => (x < 50 ? Math.round((x * 1.8 + 32) * 10) / 10 : x);

// Check a lab value against its printed range ("70 - 100", "< 200", "> 40"), so report flags
// don't rely on the AI's arithmetic. null when either can't be read as numbers.
export function rangeFlag(value, range) {
  const v = Number(String(value).trim());
  const r = String(range || "").replace(/[–—]/g, "-").toLowerCase().trim();
  if (!r || !Number.isFinite(v)) return null;
  const num = "(\\d+(?:\\.\\d+)?)";
  let m;
  if ((m = r.match(new RegExp(`^${num}\\s*(?:-|to)\\s*${num}$`)))) return v < +m[1] ? "low" : v > +m[2] ? "high" : "normal";
  if ((m = r.match(new RegExp(`^(?:<=?|≤|up ?to|less than|below)\\s*${num}$`)))) return v > +m[1] ? "high" : "normal";
  if ((m = r.match(new RegExp(`^(?:>=?|≥|more than|above|greater than)\\s*${num}$`)))) return v < +m[1] ? "low" : "normal";
  return null;
}

export function formatVital(v) {
  return v.type === "bp" ? `${v.values.sys}/${v.values.dia}` : String(v.values.value);
}

const HOUR = 3600e3;

// Reminders that should fire at `now`: doses up to 1 h after their slot time while not
// yet taken, and appointments 24 h and 1 h before they start.
export function dueReminders({ meds, taken, appts, slotTimes }, now = new Date()) {
  const key = todayKey(now);
  const out = [];
  for (const m of meds) {
    if (!isActiveOn(m, key)) continue;
    SLOTS.forEach((slot, s) => {
      if (!(Number(m.pattern[s]) > 0)) return;
      const at = new Date(`${key}T${slotTimes[slot]}`);
      const late = now - at;
      if (late >= 0 && late < HOUR && !taken[key]?.[`${m.id}:${slot}`]) {
        out.push({ key: `dose:${key}:${m.id}:${slot}`, kind: "dose", med: m, slot });
      }
    });
  }
  for (const a of appts) {
    const at = new Date(`${a.date}T${a.time}`);
    for (const lead of [1, 24]) { // nearest first, so the 1-hour reminder isn't hidden by the 24-hour one
      if (now >= at - lead * HOUR && now < at) {
        // Date and time in the key so an edited (rescheduled) visit reminds again.
        out.push({ key: `appt:${a.id}:${a.date}T${a.time}:${lead}`, kind: "appt", appt: a, lead });
        break; // only the nearest reminder
      }
    }
  }
  return out;
}

// Readings of one type within the last `days` days (oldest first), with summary numbers.
// For BP the numbers are of the upper (systolic) value; dia stats come along separately.
export function trend(vitals, type, days, now = new Date()) {
  const from = now - days * 864e5;
  const list = vitals.filter((v) => v.type === type && new Date(v.at) >= from).sort((a, b) => a.at.localeCompare(b.at));
  const stat = (xs) => (xs.length ? { avg: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10, min: Math.min(...xs), max: Math.max(...xs) } : null);
  const main = list.map((v) => Number(type === "bp" ? v.values.sys : v.values.value));
  return {
    list,
    main: stat(main),
    dia: type === "bp" ? stat(list.map((v) => Number(v.values.dia))) : null,
    inRange: list.filter((v) => classifyVital(v) === "ok").length,
  };
}

const RELATIONS = ["self", "mother", "father", "spouse", "grandmother", "grandfather", "child", "other"];
export { RELATIONS };

// Saved data from the single-person version becomes the first person in the family.
export function migrate(saved) {
  if (!saved || typeof saved !== "object") return null;
  if (Array.isArray(saved.people)) return saved;
  const p = saved.profile || {};
  return {
    v: 2,
    settings: saved.settings || {},
    notified: saved.notified || {},
    activeId: "p1",
    people: [{
      id: "p1", name: p.name || "", relation: "self",
      profile: { age: p.age || "", sex: p.sex || "", conditions: p.conditions || "", allergies: p.allergies || "" },
      meds: saved.meds || [], taken: saved.taken || {}, vitals: saved.vitals || [],
      appts: saved.appts || [], reports: saved.reports || [], chat: saved.chat || [],
    }],
  };
}

// A made-up family so a first visitor (or a viva examiner) can see every screen working.
// Everything is fictional: names, numbers, the clinic and the phone number (all zeros).
export function demoFamily(now = new Date()) {
  const key = todayKey(now);
  const at = (daysAgo, h, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysAgo);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const taken = {};
  for (let i = 1; i <= 8; i++) {
    taken[addDays(key, -i)] = { "dm1:morning": 1, "dm1:night": 1, "dm2:morning": 1, ...(i % 3 ? { "dm3:night": 1 } : {}) };
  }
  // Today's morning doses are ticked only once the morning has passed.
  const morning = new Date(now);
  morning.setHours(8, 12, 0, 0);
  if (now > morning) taken[key] = { "dm1:morning": morning.getTime(), "dm2:morning": morning.getTime() };
  const bp = [[146, 92], [142, 90], [150, 94], [138, 88], [144, 91], [136, 86], [140, 88], [134, 84], [138, 86], [132, 84], [136, 85], [130, 82]];
  const sugar = [148, 141, 152, 138, 135, 129, 133, 126, 124, 128];
  const start = addDays(key, -60);
  const amma = {
    id: "demo-amma", name: "Amma", relation: "mother", color: "#E9A45B",
    profile: { age: "64", sex: "female", blood: "B+", conditions: "Type 2 diabetes, high BP", allergies: "Sulfa drugs",
      emergencyName: "Ravi (son)", emergencyPhone: "+91 00000 00000", doctorName: "Dr. Kavitha Rao", doctorPhone: "" },
    meds: [
      { id: "dm1", color: "#2A7FA8", name: "Metformin", strength: "500 mg", pattern: [1, 0, 1], food: "after", days: [], start, end: "", stock: 22, notes: "" },
      { id: "dm2", color: "#D08A1E", name: "Amlodipine", strength: "5 mg", pattern: [1, 0, 0], food: "anytime", days: [], start, end: "", stock: 30, notes: "" },
      { id: "dm3", color: "#C2416B", name: "Atorvastatin", strength: "10 mg", pattern: [0, 0, 1], food: "after", days: [], start, end: "", stock: 4, notes: "" },
      { id: "dm4", color: "#3F8F6B", name: "Vitamin D3", strength: "60000 IU", pattern: [1, 0, 0], food: "with", days: [0], start, end: addDays(key, 30), stock: 6, notes: "" },
      { id: "dm5", color: "#8A6A3B", name: "Paracetamol", strength: "650 mg", pattern: [0, 0, 0], food: "after", days: [], start, end: "", stock: 10, notes: "For fever or pain" },
    ],
    taken,
    vitals: [
      ...bp.map(([sys, dia], i) => ({ id: `db${i}`, type: "bp", values: { sys, dia }, context: "", at: at(Math.round(28 - i * 2.4), 8) })),
      ...sugar.map((value, i) => ({ id: `ds${i}`, type: "sugar", values: { value }, context: "fasting", at: at(27 - i * 3, 7) })),
      { id: "dw1", type: "weight", values: { value: 68.5 }, context: "", at: at(10, 7) },
      { id: "dw2", type: "weight", values: { value: 68.1 }, context: "", at: at(3, 7) },
      { id: "dp1", type: "pulse", values: { value: 82 }, context: "", at: at(1, 8) },
    ],
    appts: [{ id: "da1", doctor: "Dr. Kavitha Rao", specialty: "Diabetology", clinic: "Sample Clinic, Jayanagar", date: addDays(key, 1), time: "10:30",
      notes: "Ask if Metformin dose should change\nBring HbA1c report" }],
    reports: [{ id: "dr1", file: "sample.pdf", addedAt: now.getTime(), title: "Diabetes and cholesterol", patient: "Amma (demo)", date: "", lab: "Sample Diagnostics",
      summary: "Fasting sugar, HbA1c and LDL cholesterol are above the reference range. Kidney function is normal. Discuss the flagged values with your doctor.",
      results: [
        { test: "Fasting Blood Sugar", value: "132", unit: "mg/dL", range: "70 - 100", flag: "high" },
        { test: "HbA1c", value: "7.4", unit: "%", range: "4.0 - 5.6", flag: "high" },
        { test: "LDL Cholesterol", value: "138", unit: "mg/dL", range: "< 100", flag: "high" },
        { test: "Serum Creatinine", value: "0.9", unit: "mg/dL", range: "0.6 - 1.1", flag: "normal" },
      ] }],
    chat: [],
  };
  const appa = {
    id: "demo-appa", name: "Appa", relation: "father", color: "#6F8FAF",
    profile: { age: "69", sex: "male", blood: "O+", conditions: "Thyroid", allergies: "", emergencyName: "", emergencyPhone: "", doctorName: "", doctorPhone: "" },
    meds: [{ id: "dn1", color: "#2A7FA8", name: "Thyronorm", strength: "50 mcg", pattern: [1, 0, 0], food: "before", days: [], start, end: "", stock: "", notes: "" }],
    taken: {}, vitals: [], appts: [], reports: [], chat: [],
  };
  return [amma, appa];
}

// What signing in does with the records already on this device. An account with nothing saved takes
// this device's records; an empty device, or one already holding this account, takes the account's;
// anything else (a guest's or another account's records) needs the person to choose.
export function syncPlan({ localBlank, localOwner, remoteExists }, userId) {
  if (!remoteExists) return "upload";
  if (localBlank || localOwner === userId) return "download";
  return "ask";
}

// Two devices changed the same account's records since they last matched (`base`): keep both sets of changes.
// Lists of things with ids (people, medicines, readings, visits, reports) and keyed maps (doses taken) merge
// item by item; an item deleted on one side stays deleted unless the other side edited it. Where both sides
// changed the same plain value, this device (`mine`) wins. Without a base (an older device), nothing is deleted.
export function mergeRecords(base, mine, theirs) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const obj = (x) => x && typeof x === "object" && !Array.isArray(x);
  const byId = (x) => Array.isArray(x) && x.length > 0 && x.every((i) => obj(i) && typeof i.id === "string");
  // one entry (item or key) seen as base/mine/theirs; undefined means missing on that side
  const pick = (b, m, t) => {
    if (m === undefined && t === undefined) return undefined;
    if (m === undefined) return b !== undefined && same(t, b) ? undefined : t; // deleted here, untouched there
    if (t === undefined) return b !== undefined && same(m, b) ? undefined : m; // deleted there, untouched here
    return merge(b, m, t);
  };
  function merge(b, m, t) {
    if (same(m, t) || same(t, b)) return m;
    if (same(m, b)) return t;
    if ((byId(m) || byId(t)) && Array.isArray(m) && Array.isArray(t)) {
      const find = (list, id) => (Array.isArray(list) ? list.find((i) => i?.id === id) : undefined);
      const ids = [...new Set([...t, ...m].map((i) => i.id))];
      return ids.map((id) => pick(find(b, id), find(m, id), find(t, id))).filter((x) => x !== undefined);
    }
    if (obj(m) && obj(t)) {
      const out = {};
      for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
        const v = pick(obj(b) ? b[k] : undefined, m[k], t[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return m;
  }
  return merge(base, mine, theirs);
}
