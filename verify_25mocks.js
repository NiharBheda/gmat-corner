const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { compileDashboard } = require("./build.js");

const FIX_DIR = path.join(__dirname, "test_fixtures", "inbox25");
fs.mkdirSync(FIX_DIR, { recursive: true });

// Build realistic 25-mock sequence in Obsidian _inbox JSON schema
const SUB_VR = ["Reading Comprehension", "Critical Reasoning", "Identify Stated Idea", "Identify Inferred Idea", "Analysis/Critique", "Plan/Construct"];
const SUB_QR = ["Algebra", "Arithmetic", "Counting/Sets/Series/Prob/Stats", "Equal/Unequal/ALG", "Rates/Ratios/Percent", "Value/Order/Factors", "Pure Contexts", "Real Contexts"];
const SUB_DI = ["Math Related", "Non-Math Related", "Data Sufficiency", "Graphs and Tables", "Two-part analysis", "Multi-source reasoning"];

for (let i = 1; i <= 25; i++) {
  const dt = new Date(Date.UTC(2026, 11, 8 + i));
  const dateStr = dt.toISOString().slice(0, 10);
  const vrS = Math.min(88, 79 + Math.floor(i * 0.35) + (i % 3 === 0 ? 1 : 0));
  const qrS = Math.min(87, 74 + Math.floor(i * 0.48) - (i % 4 === 0 ? 1 : 0));
  const diS = Math.min(85, 72 + Math.floor(i * 0.5) + (i % 2));
  const sum = vrS + qrS + diS;
  const total = Math.min(725, Math.round((515 + (sum - 225) * 6.4) / 10) * 10 + 5);

  const mkQList = (sec, cnt) => {
    const arr = [];
    let rem = 45.0;
    for (let q = 1; q <= cnt; q++) {
      const ok = ((q + i) % 3 !== 0) || (q <= 7 && i > 10);
      const t = ok ? (q % 9 === 0 ? 3.35 : 1.75) : (q % 8 === 0 ? 3.85 : (rem < 2 ? 0.45 : 2.15));
      const st = (!ok && sec === "DI" && q === cnt && i === 2) ? "Not Answered" : (ok ? "Correct" : "Incorrect");
      const qt = sec === "VR" ? (q % 4 <= 2 && q > 1 ? "Reading Comprehension" : "Critical Reasoning")
        : sec === "QR" ? (q % 2 === 0 ? "Real Contexts" : "Pure Contexts")
        : (q % 4 === 1 ? "Multi-source reasoning" : q % 3 === 0 ? "Data Sufficiency" : q % 2 === 0 ? "Graphs and Tables" : "Two-part analysis");
      const setId = (sec === "VR" && qt === "Reading Comprehension") ? `Set_V${i}_${Math.ceil(q / 4)}`
        : (sec === "DI" && qt === "Multi-source reasoning") ? `Set_D${i}_1` : null;
      arr.push({
        q,
        item_id: `${sec[0]}99_M${i}_Q${q}`,
        format: "Multiple Choice",
        set_id: setId,
        domain: sec === "VR" ? null : sec === "QR" ? (q % 2 === 0 ? "Arithmetic" : "Algebra") : (q % 2 === 0 ? "Math Related" : "Non-Math Related"),
        question_type: qt,
        skill: sec === "VR" ? (q % 2 === 0 ? "Analysis/Critique" : "Identify Inferred Idea") : null,
        status: st,
        your_answer: st === "Not Answered" ? "" : ok ? "2" : "1",
        correct_answer: "2",
        time_taken_min: t,
        time_remaining_before_min: Math.max(0, Math.round(rem * 10) / 10),
        time_pressure_index: Math.round(((45 - rem) / 20) * 10) / 10,
        adaptive_phase: q <= 7 ? "Q1-7 (Early)" : q <= 14 ? "Q8-14 (Mid)" : "Q15+ (Late)",
        impact_tier: !ok && t >= 3.5 ? "CRITICAL_NEGATIVE" : ok ? "MODERATE_POSITIVE" : "MODERATE_NEGATIVE",
        impact_note: "Stress test telemetry note",
        sub_topic: qt === "Data Sufficiency" ? "DS Math (Value)" : qt,
        error_mode: ok ? null : (t < 0.75 ? "Time-Pressure Rush" : qt === "Data Sufficiency" ? "DS Boundary Miss" : "Concept Gap"),
        topic_short: `${sec} Topic M${i} Q${q}`,
        summary: `Stem summary for Mock ${i} ${sec} Q${q}.`,
        solution: `Opt 2 solves M${i} ${sec} Q${q} cleanly.`
      });
      rem = Math.max(0, rem - t);
    }
    return arr;
  };

  const vrQs = mkQList("VR", 23);
  const qrQs = mkQList("QR", 21);
  const diQs = mkQList("DI", 20);

  const mockObj = {
    mock_name: `GMAT Official PE${Math.ceil(i / 4)} Take ${((i - 1) % 4) + 1}`,
    provider: "GMAC Official Prep",
    date: dateStr,
    sequence: String(i).padStart(2, "0"),
    section_order: "VR -> QR -> [10m Break] -> DI",
    overall: { total_score: total, percentile: `${Math.min(99, 30 + i * 2)}th`, five_year_mean: 546, section_sum: sum },
    sections: {
      VR: {
        scaled_score: vrS, percentile: "75th", five_year_mean: 79,
        total_questions: 23, correct: vrQs.filter(x => x.status === "Correct").length, incorrect: vrQs.filter(x => x.status !== "Correct").length, unanswered: 0, total_time_min: 44.8,
        sub_scores: SUB_VR.map(n => ({ name: n, score: Math.min(90, Math.max(65, vrS + (n.length % 5) - 2)), percentile: "70th", mean: 79 })),
        review_summary: "Questions Edited: 1"
      },
      QR: {
        scaled_score: qrS, percentile: "65th", five_year_mean: 77.7,
        total_questions: 21, correct: qrQs.filter(x => x.status === "Correct").length, incorrect: qrQs.filter(x => x.status !== "Correct").length, unanswered: 0, total_time_min: 44.6,
        sub_scores: SUB_QR.map(n => ({ name: n, score: Math.min(90, Math.max(65, qrS + (n.length % 5) - 2)), percentile: "60th", mean: 77.7 })),
        review_summary: "Questions Edited: 1"
      },
      DI: {
        scaled_score: diS, percentile: "68th", five_year_mean: 74.4,
        total_questions: 20, correct: diQs.filter(x => x.status === "Correct").length, incorrect: diQs.filter(x => x.status === "Incorrect").length, unanswered: diQs.filter(x => x.status === "Not Answered").length, total_time_min: 44.9,
        sub_scores: SUB_DI.map(n => ({ name: n, score: Math.min(90, Math.max(65, diS + (n.length % 5) - 2)), percentile: "62nd", mean: 74.4 })),
        review_summary: "Questions Edited: 1"
      }
    },
    questions: { VR: vrQs, QR: qrQs, DI: diQs }
  };

  fs.writeFileSync(path.join(FIX_DIR, `Mock_${String(i).padStart(2, "0")} - Mock Analysis (${dateStr}).json`), JSON.stringify(mockObj));
}

const compiled = compileDashboard(FIX_DIR);
const outHtmlPath = path.join(__dirname, "test_fixtures", "stress25.html");
fs.writeFileSync(outHtmlPath, compiled.html, "utf8");

// Parse script and run syntax + full runtime VM check
const m = compiled.html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
if (!m) throw new Error("Missing inline script");
const jsCode = m[1];
new vm.Script(jsCode); // strict syntax verification

function makeEl(id, extra = {}) {
  return Object.assign({
    id, innerHTML: "", textContent: "", className: "", value: "", clientWidth: 980, width: 980, height: 290,
    dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getContext() {
      return {
        scale() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
        closePath() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, fillText() {},
        save() {}, restore() {}, setLineDash() {}
      };
    },
    getBoundingClientRect() { return { left: 0, width: 980, right: 200 }; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  }, extra);
}

const els = {};
const navBtns = ["overview", "skills", "ledger"].map(tab => {
  const b = makeEl("nav-" + tab, { dataset: { tab } });
  if (tab === "ledger") els["nav-ledger"] = b;
  return b;
});
["app", "countdown", "hdr-trend-lbl", "hdr-trend", "hdr-closure", "modal-title", "modal-body",
  "modal-backdrop", "modal-close", "trajCanvas", "trajTooltip", "ekgCanvas", "ekgTooltip",
  "ctx-sel", "l-mock", "l-mode", "l-redrill", "l-sort", "l-search", "ledger-tbody", "ledger-count", "ledger-pager"
].forEach(id => els[id] = makeEl(id));

const ctx = {
  console, Math, Date, JSON, Object, Array, Number, String, Boolean, Set, Map,
  location: { hash: "" }, name: "",
  setTimeout(fn) { fn(); return 1; }, clearTimeout() {},
  document: {
    documentElement: {},
    body: makeEl("body"),
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector() { return null; },
    querySelectorAll(sel) { return sel === ".gc-tab" ? navBtns : []; },
    addEventListener() {}
  },
  getComputedStyle() { return { getPropertyValue() { return "#888888"; } }; },
  addEventListener() {},
  devicePixelRatio: 1
};
Object.defineProperty(ctx, "localStorage", { get() { throw new Error("SecurityError"); } });
ctx.window = ctx;

vm.createContext(ctx);
vm.runInContext(jsCode, ctx);

const tabLens = {};
navBtns.forEach(b => {
  b.onclick();
  tabLens[b.dataset.tab] = els.app.innerHTML.length;
});
ctx.openForensic("m25", 2, "DI");
const pagerText = els["ledger-pager"].innerHTML;
if (!pagerText.includes("Page 1 / 32")) throw new Error("Expected 32 pages for 1600 Qs, got: " + pagerText);

console.log(`STRESS25_OK mocks=${compiled.mocksCount} qs=${compiled.qsCount} bytes=${compiled.html.length} nav=${els["nav-ledger"].textContent} trend="${els["hdr-trend"].textContent}" pages=32 tabs=${JSON.stringify(tabLens)}`);
