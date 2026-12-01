// Worst realistic data for Kshema (break-ui): long Indian names, Kannada script, combination medicines,
// half tablets, eight doses in one slot, dangerous readings, a long lab report, counts of exactly 1.
// Run in the page: it replaces this browser's records. Dev only.
(() => {
  const d = new Date();
  const key = (n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const at = (daysAgo, h) => { const x = new Date(d); x.setDate(x.getDate() - daysAgo); x.setHours(h, 0, 0, 0); return x.toISOString(); };
  const med = (id, name, strength, pattern, extra = {}) => ({ id, color: ["#2A7FA8", "#D08A1E", "#C2416B", "#3F8F6B", "#8A6A3B", "#7C5BD6"][id.length % 6], name, strength, pattern, food: "after", days: [], start: key(-30), end: "", stock: 30, notes: "", ...extra });
  const long = {
    id: "w1", name: "Sri Venkata Lakshmi Narasimha Rao", relation: "grandfather", color: "#6F8FAF",
    profile: { age: "88", sex: "male", blood: "AB-", conditions: "Type 2 diabetes, hypertension, chronic kidney disease stage 3, atrial fibrillation, benign prostatic hyperplasia",
      allergies: "Penicillin, sulfa drugs, ibuprofen, iodinated contrast, peanuts", emergencyName: "Bartholomew Venkataraghavan Subramanian (grandson, Hyderabad)",
      emergencyPhone: "+91 00000 00000", doctorName: "Dr. Annapurna Chandrashekaraiah-Ramaswamy", doctorPhone: "" },
    meds: [
      med("a", "Glimepiride + Metformin Hydrochloride (Sustained Release)", "1 mg/500 mg", [1, 0, 1]),
      med("bb", "Telmisartan + Amlodipine + Hydrochlorothiazide", "40/5/12.5 mg", [0.5, 0, 0], { food: "before" }),
      med("ccc", "Apixaban", "2.5 mg", [1, 0, 1]),
      med("dddd", "Tamsulosin", "0.4 mg", [0, 0, 1]),
      med("eeeee", "Pantoprazole", "40 mg", [1, 0, 0], { food: "before" }),
      med("ffffff", "Atorvastatin", "20 mg", [0, 0, 1]),
      med("g", "Vitamin B12 (Methylcobalamin)", "1500 mcg", [1, 0, 0]),
      med("hh", "Calcium Carbonate + Vitamin D3", "500 mg/250 IU", [1, 1, 0], { stock: 1 }),
      med("iii", "Isosorbide Mononitrate", "30 mg", [1, 0, 0]),
      med("jjjj", "Paracetamol", "650 mg", [0, 0, 0], { notes: "Only for fever above 100 °F or pain; at most 4 tablets in 24 hours; ask the doctor before using for more than 3 days" }),
    ],
    taken: {},
    vitals: [
      { id: "v1", type: "bp", values: { sys: 182, dia: 121 }, context: "", at: at(0, 7) },
      { id: "v2", type: "sugar", values: { value: 45 }, context: "random", at: at(0, 6) },
      { id: "v3", type: "weight", values: { value: 112.4 }, context: "", at: at(2, 7) },
      { id: "v4", type: "temp", values: { value: 104.2 }, context: "", at: at(0, 5) },
      { id: "v5", type: "spo2", values: { value: 88 }, context: "", at: at(0, 5) },
      { id: "v6", type: "pulse", values: { value: 132 }, context: "", at: at(0, 5) },
    ],
    appts: [{ id: "p1", doctor: "Dr. Annapurna Chandrashekaraiah-Ramaswamy", specialty: "Interventional Cardiology and Electrophysiology", clinic: "Sri Jayadeva Institute of Cardiovascular Sciences and Research, Bannerghatta Road", date: key(1), time: "07:45",
      notes: "Ask about stopping Apixaban before the dental extraction on the 14th; bring all 10 medicine strips; https://example.com/a-very-long-link-to-a-shared-report-folder-that-has-no-spaces-in-it" }],
    reports: [{ id: "r1", file: "x.pdf", addedAt: Date.now(), title: "Comprehensive Metabolic Panel with Lipid Profile, HbA1c and Thyroid Function", patient: "Sri Venkata Lakshmi Narasimha Rao", date: key(-3), lab: "Sample Diagnostics",
      summary: "Several values are outside the reference range. Creatinine is more than double the upper limit, so contact a doctor today.",
      results: Array.from({ length: 22 }, (_, i) => ({ test: i % 4 ? `Test number ${i + 1}` : "Estimated Glomerular Filtration Rate (CKD-EPI 2021)", value: String(10 + i * 7.25), unit: i % 3 ? "mg/dL" : "mL/min/1.73m²", range: i % 2 ? "70 - 100" : "> 90", flag: ["high", "low", "normal", "abnormal"][i % 4] })) }],
    chat: [{ role: "user", content: "Here is the link the doctor sent: https://example.com/reports/2026/12/01/patient-record-with-a-very-long-identifier-0123456789abcdef", at: Date.now() }],
  };
  const short = { id: "w2", name: "Jo", relation: "child", color: "#B5767A", profile: { age: "1", sex: "", blood: "", conditions: "", allergies: "", emergencyName: "", emergencyPhone: "", doctorName: "", doctorPhone: "" },
    meds: [{ id: "k", color: "#2A7FA8", name: "ORS", strength: "", pattern: [1, 0, 0], food: "anytime", days: [], start: key(-1), end: key(1), stock: "", notes: "" }], taken: {}, vitals: [{ id: "z", type: "temp", values: { value: 99.1 }, context: "", at: at(0, 9) }], appts: [], reports: [], chat: [] };
  const kannada = { id: "w3", name: "ಶ್ರೀನಿವಾಸ ಮೂರ್ತಿ", relation: "father", color: "#9A8458", profile: { age: "71", sex: "male", blood: "O+", conditions: "", allergies: "", emergencyName: "", emergencyPhone: "", doctorName: "", doctorPhone: "" },
    meds: [], taken: {}, vitals: [], appts: [], reports: [], chat: [] };
  const extra = ["Ammamma", "Ajji", "Thatha", "Doddappa"].map((n, i) => ({ ...kannada, id: "x" + i, name: n, relation: "other", color: "#B98A5C" }));
  localStorage.setItem("kshema.v1", JSON.stringify({ v: 2, notified: {}, activeId: "w1", people: [long, short, kannada, ...extra],
    settings: { lang: "en", theme: "system", textSize: "normal", consent: true, guest: true, slotTimes: { morning: "08:00", afternoon: "14:00", night: "21:00" } } }));
  return 1;
})()
