#!/usr/bin/env node
/**
 * GMAT Corner Compiler — compiles Obsidian GMAT_2026/_inbox JSON & Markdown
 * analyses into a single-file dashboard (workspace index.html + Artifact HTML).
 */
const fs = require("fs");
const path = require("path");

const APP_DIR = __dirname;
const DEFAULT_CONFIG_PATH = path.join(APP_DIR, "config.json");

function loadConfig(configPath = process.env.GMAT_CONFIG_PATH || DEFAULT_CONFIG_PATH) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing config file: ${configPath}`);
  }
  const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (!cfg.inboxDir) throw new Error("config.json missing required field: inboxDir");
  if (!Array.isArray(cfg.outputs) || !cfg.outputs.length) throw new Error("config.json missing required array: outputs");
  if (!cfg.thresholds || !cfg.thresholds.par || !cfg.thresholds.bailCut) throw new Error("config.json missing thresholds table");
  return cfg;
}

function parseArgs(argv) {
  let configPath = process.env.GMAT_CONFIG_PATH || DEFAULT_CONFIG_PATH;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--config" && argv[i + 1]) configPath = path.resolve(argv[++i]);
  }
  const cfg = loadConfig(configPath);
  const opts = {
    cfg,
    inbox: process.env.GMAT_INBOX_DIR || cfg.inboxDir,
    outs: []
  };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--inbox" && argv[i + 1]) opts.inbox = argv[++i];
    else if (argv[i] === "--out" && argv[i + 1]) opts.outs.push(argv[++i]);
  }
  if (!opts.outs.length) {
    opts.outs = cfg.outputs.map(o => path.isAbsolute(o) ? o : path.join(APP_DIR, o));
  }
  return opts;
}

function validateMockSchema(d, filename) {
  const fail = msg => { throw new Error(`Schema error in ${filename}: ${msg}`); };
  if (!d || typeof d !== "object") fail("root JSON must be an object");
  if (!d.mock_name || typeof d.mock_name !== "string") fail("missing string 'mock_name'");
  if (!d.date || !/^\d{4}-\d{2}-\d{2}/.test(String(d.date))) fail("missing or invalid ISO 'date'");
  if (!d.overall || typeof d.overall.total_score !== "number" || typeof d.overall.section_sum !== "number") {
    fail("missing numeric 'overall.total_score' or 'overall.section_sum'");
  }
  if (!d.sections || !d.questions) fail("missing 'sections' or 'questions' object");
  for (const sec of ["VR", "QR", "DI"]) {
    const s = d.sections[sec];
    if (!s || typeof s.scaled_score !== "number" || typeof s.total_questions !== "number") {
      fail(`missing numeric sections.${sec}.scaled_score or total_questions`);
    }
    const qList = d.questions[sec];
    if (!Array.isArray(qList) || qList.length === 0) {
      fail(`missing non-empty questions.${sec} array`);
    }
    qList.forEach((q, i) => {
      if (typeof q.q !== "number") fail(`questions.${sec}[${i}] missing numeric 'q'`);
      if (!q.item_id) fail(`questions.${sec}[${i}] missing 'item_id'`);
      if (!q.status) fail(`questions.${sec}[${i}] missing 'status'`);
      if (typeof q.time_taken_min !== "number") fail(`questions.${sec}[${i}] missing numeric 'time_taken_min'`);
      if (typeof q.time_remaining_before_min !== "number") fail(`questions.${sec}[${i}] missing numeric 'time_remaining_before_min'`);
      if (q.correct_answer == null || q.correct_answer === "") fail(`questions.${sec}[${i}] missing 'correct_answer'`);
    });
  }
}

const TIER_MAP = {
  HIGH_POSITIVE: "HIGH+",
  MODERATE_POSITIVE: "MOD+",
  LOW_POSITIVE: "LOW+",
  MODERATE_NEGATIVE: "MOD-",
  HIGH_NEGATIVE: "HIGH-",
  CRITICAL_NEGATIVE: "CRIT-"
};

const QTYPE_SHORT = {
  "Reading Comprehension": "RC",
  "Critical Reasoning": "CR",
  "Pure Contexts": "Pure",
  "Real Contexts": "Real",
  "Graphs and Tables": "G&T",
  "Two-part analysis": "TPA",
  "Two-Part Analysis": "TPA",
  "Multi-source reasoning": "MSR",
  "Multi-Source Reasoning": "MSR",
  "Data Sufficiency": "DS"
};

const SKILL_SHORT = {
  "Analysis/Critique": "Analysis / Critique",
  "Identify Inferred Idea": "Inferred Idea",
  "Identify Stated Idea": "Stated Idea",
  "Plan/Construct": "Plan / Construct"
};

function normalizeFormat(fmt) {
  const s = String(fmt || "Multiple Choice").trim();
  if (/^(graph|graphics|chart)$/i.test(s)) return "Graph / Chart";
  if (/^two-?part(\s+table)?$/i.test(s)) return "Two-Part Table";
  if (/^(msr|multi-?source)$/i.test(s)) return "Multi-Source";
  if (/^interlinear/i.test(s)) return "Dropdown";
  return s;
}

function normalizeSlash(s) {
  return String(s || "").replace(/\s*\/\s*/g, " / ");
}

function normalizeErrorCategory(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/rush|timeout/i.test(s)) return "Clock Rush / NA";
  if (/sink/i.test(s)) return "Time Sink";
  if (/boundary|constraint|ordering|sign|plug-in/i.test(s)) return "Boundary / Edge Case";
  if (/misread|inversion|contradiction|contrast|reversal|detail/i.test(s)) return "Misread / Inversion";
  if (/scope|causation|confounder|logic|elimination|mechanism/i.test(s)) return "Scope / Logic Trap";
  if (/setup|percent|share|decimal|unit|calculation|unreduced/i.test(s)) return "Setup / Translation";
  return "Concept / Formula";
}

function parseReviewCounts(summary) {
  const s = String(summary || "");
  const ed = s.match(/Questions Edited:\s*(\d+)/i);
  const rv = s.match(/Questions Reviewed[^:]*:\s*(\d+)/i);
  return {
    edits: ed ? Number(ed[1]) : 0,
    reviewed: rv ? Number(rv[1]) : 0
  };
}

function cleanText(s, maxLen = 200) {
  const flat = String(s || "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  const cut = flat.slice(0, maxLen - 1);
  const dot = cut.lastIndexOf(". ");
  return (dot > maxLen * 0.55 ? cut.slice(0, dot + 1) : cut.trim() + "…");
}

function parseSolutionsMd(mdPath, label = "") {
  const out = {};
  if (!mdPath || !fs.existsSync(mdPath)) {
    console.warn(`[WARN] Solutions Markdown not found for ${label || mdPath}`);
    return out;
  }
  const txt = fs.readFileSync(mdPath, "utf8");
  let sec = null;
  let curQ = null;
  let buf = [];
  const flush = () => {
    if (sec && curQ !== null) {
      out[`${sec}_Q${curQ}`] = cleanText(buf.join(" "), 230);
    }
    buf = [];
  };
  for (const line of txt.split(/\r?\n/)) {
    const secM = line.match(/^#\s+(VR|QR|DI)\b/i);
    if (secM) {
      flush();
      sec = secM[1].toUpperCase();
      curQ = null;
      continue;
    }
    const qM = line.match(/^\*\*Q(\d+)\*\*/);
    if (qM && sec) {
      flush();
      curQ = Number(qM[1]);
      continue;
    }
    if (/^=+$/.test(line.trim())) continue;
    if (curQ !== null && line.trim()) buf.push(line.trim());
  }
  flush();
  if (!Object.keys(out).length) console.warn(`[WARN] Solutions Markdown yielded 0 parsed items: ${mdPath}`);
  return out;
}

function parseQuestionTextMd(mdPath, label = "") {
  const out = { qs: {}, sets: {} };
  if (!mdPath || !fs.existsSync(mdPath)) {
    console.warn(`[WARN] Question Text Markdown not found for ${label || mdPath}`);
    return out;
  }
  const txt = fs.readFileSync(mdPath, "utf8");
  let sec = null;
  let curQ = null;
  let curSet = null;
  let buf = [];
  const flush = () => {
    if (sec && curQ !== null) {
      const joined = buf.filter(l => !/^\s*\d+\.\s/.test(l) && !/^\s*[A-E]\.\s/.test(l) && l !== "---").join(" ");
      out.qs[`${sec}_Q${curQ}`] = cleanText(joined, 140);
    }
    buf = [];
  };
  for (const line of txt.split(/\r?\n/)) {
    const secM = line.match(/^#\s+(VR|QR|DI)\b/i);
    if (secM) {
      flush();
      sec = secM[1].toUpperCase();
      curQ = null;
      curSet = null;
      continue;
    }
    const setM = line.match(/^##\s+Shared Stimulus\s*\(([^)]+)\)/i);
    if (setM) {
      flush();
      curQ = null;
      curSet = setM[1].trim();
      continue;
    }
    if (curSet && !out.sets[curSet] && line.trim() && line.trim() !== "---") {
      const words = line.replace(/[^A-Za-z0-9\s-]/g, " ").trim().split(/\s+/).slice(0, 3).join(" ");
      if (words) out.sets[curSet] = words;
      curSet = null;
    }
    const qM = line.match(/^###\s+(VR|QR|DI)\s+Q(\d+)/i);
    if (qM) {
      flush();
      sec = qM[1].toUpperCase();
      curQ = Number(qM[2]);
      curSet = null;
      continue;
    }
    if (curQ !== null && line.trim()) buf.push(line.trim());
  }
  flush();
  if (!Object.keys(out.qs).length) console.warn(`[WARN] Question Text Markdown yielded 0 parsed items: ${mdPath}`);
  return out;
}

function makeShortMockName(name, idx) {
  const s = String(name || `Mock ${idx}`)
    .replace(/^GMAT\s+Official\s+/i, "")
    .replace(/\(\d+\s+of\s+unlimited\)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const pe = s.match(/^(PE\d+)\s+Take\s+(\d+)/i);
  if (pe) return `${pe[1].toUpperCase()} Take ${pe[2]}`;
  return s.length > 22 ? s.slice(0, 21).trim() + "…" : s;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildSubScores(rawSections) {
  const find = (sec, name) => {
    const list = (rawSections[sec] && rawSections[sec].sub_scores) || [];
    return list.find(x => x.name.toLowerCase() === name.toLowerCase()) || null;
  };
  const pick = (label, sec, rawName, group) => {
    const m = find(sec, rawName);
    return m ? [label, sec, m.score, m.mean, m.percentile || "", group] : null;
  };
  return [
    pick("Reading Comprehension", "VR", "Reading Comprehension", "Format"),
    pick("Critical Reasoning", "VR", "Critical Reasoning", "Format"),
    pick("Stated Idea", "VR", "Identify Stated Idea", "RC Skill"),
    pick("Inferred Idea", "VR", "Identify Inferred Idea", "RC Skill"),
    pick("Analysis / Critique", "VR", "Analysis/Critique", "CR Skill"),
    pick("Plan / Construct", "VR", "Plan/Construct", "CR Skill"),
    pick("Arithmetic", "QR", "Arithmetic", "Content"),
    pick("Algebra", "QR", "Algebra", "Content"),
    pick("Rates / Ratios / Percent", "QR", "Rates/Ratios/Percent", "Skill"),
    pick("Value / Order / Factors", "QR", "Value/Order/Factors", "Skill"),
    pick("Equal / Unequal / ALG", "QR", "Equal/Unequal/ALG", "Skill"),
    pick("Counting / Sets / Stats", "QR", "Counting/Sets/Series/Prob/Stats", "Skill"),
    pick("Pure Contexts", "QR", "Pure Contexts", "Context"),
    pick("Real Contexts", "QR", "Real Contexts", "Context"),
    pick("Graphs & Tables", "DI", "Graphs and Tables", "Type"),
    pick("Two-Part Analysis", "DI", "Two-part analysis", "Type"),
    pick("Multi-Source Reasoning", "DI", "Multi-source reasoning", "Type"),
    pick("Data Sufficiency", "DI", "Data Sufficiency", "Type"),
    pick("Math Related", "DI", "Math Related", "Domain"),
    pick("Non-Math Related", "DI", "Non-Math Related", "Domain")
  ].filter(Boolean);
}

function compileDashboard(inboxDir, cfg = loadConfig()) {
  const th = cfg.thresholds;
  const overridesPath = path.join(APP_DIR, "notes_overrides.json");
  const overrides = fs.existsSync(overridesPath)
    ? JSON.parse(fs.readFileSync(overridesPath, "utf8"))
    : { sets: {}, items: {} };

  if (!fs.existsSync(inboxDir)) throw new Error("Inbox directory not found: " + inboxDir);
  const files = fs.readdirSync(inboxDir)
    .filter(f => /- Mock Analysis \(.+\)\.json$/i.test(f));
  if (!files.length) throw new Error("No '* - Mock Analysis (*.json)' files found in " + inboxDir);

  const loaded = files.map(f => {
    const full = path.join(inboxDir, f);
    const data = JSON.parse(fs.readFileSync(full, "utf8"));
    validateMockSchema(data, f);
    const seqNum = parseInt(String(data.sequence || "").match(/\d+/)?.[0] || "999", 10);
    const basePrefix = f.replace(/\s*-\s*Mock Analysis\s*\([^)]+\)\.json$/i, "");
    const solFile = fs.readdirSync(inboxDir).find(x => x.startsWith(basePrefix) && /- Solutions/i.test(x) && x.endsWith(".md"));
    const qtFile = fs.readdirSync(inboxDir).find(x => x.startsWith(basePrefix) && /- Question Text/i.test(x) && x.endsWith(".md"));
    const solPath = solFile ? path.join(inboxDir, solFile) : "";
    const qtPath = qtFile ? path.join(inboxDir, qtFile) : "";
    return { f, data, seqNum, solMap: parseSolutionsMd(solPath, f), qtMap: parseQuestionTextMd(qtPath, f) };
  });

  loaded.sort((a, b) => {
    const dc = String(a.data.date || "").localeCompare(String(b.data.date || ""));
    if (dc !== 0) return dc;
    if (a.seqNum !== b.seqNum) return a.seqNum - b.seqNum;
    return a.f.localeCompare(b.f);
  });

  const MOCKS = loaded.map((entry, idx) => {
    const num = idx + 1;
    const d = entry.data;
    const secOut = {};
    const qsOut = [];
    const setsOut = {};
    let zyTotal = 0;
    let hitTotal = 0;
    let missTimeTotal = 0, slowExcessTotal = 0, rushTimeTotal = 0;

    for (const sec of ["VR", "QR", "DI"]) {
      const sRaw = d.sections[sec];
      const qList = (d.questions && d.questions[sec]) || [];
      const par = th.par[sec];
      const zySec = round2(qList.filter(q => q.status !== "Correct").reduce((acc, q) => acc + Number(q.time_taken_min || 0), 0));
      const hitSec = round2(qList.filter(q => q.status === "Correct").reduce((acc, q) => acc + Number(q.time_taken_min || 0), 0));
      zyTotal += zySec;
      hitTotal += hitSec;
      const rev = parseReviewCounts(sRaw.review_summary);
      secOut[sec] = {
        score: sRaw.scaled_score,
        pct: sRaw.percentile || "",
        mean: sRaw.five_year_mean,
        cor: sRaw.correct,
        tot: sRaw.total_questions,
        na: sRaw.unanswered || 0,
        zy: zySec,
        time: sRaw.total_time_min,
        par,
        cut: th.bailCut[sec],
        edits: rev.edits,
        reviewed: rev.reviewed
      };

      for (const q of qList) {
        const ov = (overrides.items && overrides.items[q.item_id]) || {};
        const keySecQ = `${sec}_Q${q.q}`;
        const domRaw = sec === "VR"
          ? (SKILL_SHORT[q.skill] || normalizeSlash(q.skill || ""))
          : sec === "DI"
            ? (q.domain === "Math Related" ? "Math" : q.domain === "Non-Math Related" ? "Non-Math" : normalizeSlash(q.domain || ""))
            : normalizeSlash(q.domain || "");
        const qType = QTYPE_SHORT[q.question_type] || q.question_type || "";
        const setId = q.set_id || null;
        const ctx = sec === "QR"
          ? (qType === "Pure" || qType === "Real" ? qType : "NA")
          : sec === "DI"
            ? (domRaw || "NA")
            : "NA";
        const dom = domRaw;
        if (setId && !setsOut[setId]) {
          setsOut[setId] = ov.setLabel || (overrides.sets && overrides.sets[setId]) || entry.qtMap.sets[setId] || setId.replace(/^Set_/, "");
        }
        const tier = TIER_MAP[q.impact_tier] || q.impact_tier || "MOD-";
        const topicShort = q.topic_short || ov.topicShort || `${q.sub_topic || qType || sec} Q${q.q}`;
        const summary = q.summary || ov.summary || entry.qtMap.qs[keySecQ] || q.impact_note || `${q.sub_topic || qType} item (${q.item_id}).`;
        const solution = q.solution || ov.solution || entry.solMap[keySecQ] || q.impact_note || "";

        const t = round2(Number(q.time_taken_min || 0));
        const rawQuad = q.outcome_quadrant || (q.status !== "Correct" ? (t >= th.sinkMin ? "Time Sink" : t < th.rushMax ? "Forced Rush" : "Standard Miss") : (t >= th.slowHitMin ? "Costly Win" : "Sweet Spot"));
        const quad = (q.status === "Correct" && t > 0 && t < th.buzzerMax) ? "Buzzer Save" : rawQuad;
        const primaryLeak = q.status !== "Correct"
          ? (t >= th.sinkMin ? "Time Sink" : t < th.rushMax ? "Clock Rush / NA" : "Accuracy Miss")
          : (t >= th.slowHitMin ? "Slow Hit" : null);

        if (q.status !== "Correct") {
          if (t < th.rushMax) rushTimeTotal += t;
          else missTimeTotal += t;
        } else if (t >= th.slowHitMin) {
          slowExcessTotal += Math.max(0, t - par);
        }

        qsOut.push({
          q: q.q,
          sec,
          id: q.item_id,
          dom,
          qType,
          subTopic: normalizeSlash(q.sub_topic || qType),
          setId,
          ctx,
          status: q.status,
          marked: q.your_answer || "",
          key: q.correct_answer || "",
          time: t,
          remBefore: round2(Number(q.time_remaining_before_min || 0)),
          tpi: round2(Number(q.time_pressure_index || 0)),
          tier,
          err: normalizeErrorCategory(q.error_mode),
          errRaw: q.error_mode || null,
          topic: topicShort,
          summary,
          solution,
          format: normalizeFormat(q.format),
          quad,
          debt: q.cumulative_time_debt_min != null ? round2(Number(q.cumulative_time_debt_min)) : 0,
          primaryLeak
        });
      }
    }

    const short = makeShortMockName(d.mock_name, num);
    const attemptType = (/take\s*([2-9]|\d{2,})|retake/i.test(d.mock_name || "")) ? "Retake" : "Fresh";
    const waste = {
      missTime: round2(missTimeTotal),
      slowHitExcess: round2(slowExcessTotal),
      rushTime: round2(rushTimeTotal),
      total: round2(missTimeTotal + slowExcessTotal + rushTimeTotal)
    };
    return {
      id: "m" + num,
      idx: num,
      name: d.mock_name,
      short,
      attemptType,
      provider: d.provider || "GMAC Official Prep",
      date: d.date,
      order: d.section_order || "VR -> QR -> [10m Break] -> DI",
      total: d.overall.total_score,
      pct: d.overall.percentile || "",
      sum: d.overall.section_sum,
      mean: d.overall.five_year_mean || 546,
      zy: round2(zyTotal),
      waste,
      hitT: round2(hitTotal),
      sec: secOut,
      sets: setsOut,
      subScores: buildSubScores(d.sections),
      qs: qsOut
    };
  });

  const tpl = fs.readFileSync(path.join(APP_DIR, "template.html"), "utf8");
  const markerMocks = "/*__COMPILED_MOCKS__*/";
  const markerCfg = "/*__APP_CONFIG__*/";
  if (!tpl.includes(markerMocks)) throw new Error("Template missing placeholder " + markerMocks);
  if (!tpl.includes(markerCfg)) throw new Error("Template missing placeholder " + markerCfg);
  const appCfg = {
    examDate: cfg.examDate,
    targetScore: cfg.targetScore,
    scoreSteps: cfg.scoreSteps,
    sectionTargets: cfg.sectionTargets,
    thresholds: cfg.thresholds
  };
  const banner = "<!-- AUTO-GENERATED FROM template.html BY build.js — DO NOT EDIT DIRECTLY -->\n";
  const compiledHtml = banner + tpl
    .replace(markerCfg, JSON.stringify(appCfg))
    .replace(markerMocks, JSON.stringify(MOCKS));
  return {
    html: compiledHtml,
    mocksCount: MOCKS.length,
    qsCount: MOCKS.reduce((s, m) => s + m.qs.length, 0)
  };
}

if (require.main === module) {
  const opts = parseArgs(process.argv);
  const res = compileDashboard(opts.inbox, opts.cfg);
  for (const outPath of opts.outs) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, res.html, "utf8");
    console.log(`BUILT ${outPath} (mocks=${res.mocksCount}, qs=${res.qsCount})`);
  }
}

module.exports = { loadConfig, validateMockSchema, normalizeErrorCategory, compileDashboard };
