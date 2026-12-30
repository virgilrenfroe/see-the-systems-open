const DATA = await fetch("sky-exa.json").then(r => r.json());
const CONFIG = await fetch("sky-exa-config.json").then(r => r.ok ? r.json() : {}).catch(() => ({}));
const API_BASE = String(CONFIG.apiBase || "").replace(/\/$/, "");
function apiUrl(name){
  return API_BASE ? (API_BASE + "/demos/api/" + name) : ("api/" + name);
}

const $ = (id) => document.getElementById(id);
const card = $("v2card");
const bar = $("v2bar");
const statusEl = $("v2status");
const panel = $("panel");
const chip = $("controlsChip");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const KIND = {
  smoke: {label: "Wildfire smoke", color: "#e8925a"},
  dust: {label: "Dust", color: "#d9b36a"},
  volcano: {label: "Volcanic haze", color: "#c79bea"},
  clear: {label: "Clear sky", color: "#6fbdf2"},
  haze: {label: "Haze", color: "#b9c3d1"},
};
function kindOf(text){
  const t = String(text || "").toLowerCase();
  if (/clear|clarity|pristine|blue sky|bluer|lockdown|contrail/.test(t) && !/smoke|dust|ash plume|volcanic ash/.test(t)) return "clear";
  if (/smoke|wildfire|bushfire|fire/.test(t)) return "smoke";
  if (/dust|sahara|calima|gobi/.test(t)) return "dust";
  if (/volcan|ash/.test(t)) return "volcano";
  if (/pollution|haze|pm2/.test(t)) return "haze";
  return "haze";
}

function esc(s){return String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[c]));}
function blank(v){return v == null || v === "" || v === "None";}

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const MON_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function readableDate(iso){
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso || "";
  return MONTHS[Number(m[2]) - 1] + " " + Number(m[3]) + ", " + m[1];
}
function shortDate(iso){
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso || "";
  return MON_SHORT[Number(m[2]) - 1] + " " + Number(m[3]);
}

/* ---------- lab controls ---------- */
function slider(id){ return document.getElementById(id); }
function setSlider(id, value){
  const el = slider(id);
  el.value = String(value);
  el.dispatchEvent(new Event("input", {bubbles:true}));
}
const anims = {};
let instantSky = false;
function animateSlider(id, target, ms = 1100){
  const el = slider(id);
  cancelAnimationFrame(anims[id] || 0);
  if (reduceMotion || instantSky) { setSlider(id, Math.round(target)); return; }
  const start = Number(el.value);
  const t0 = performance.now();
  function step(now){
    const p = Math.min(1, (now - t0) / ms);
    const e = p < .5 ? 4*p*p*p : 1 - Math.pow(-2*p + 2, 3) / 2;
    el.value = String(Math.round(start + (target - start) * e));
    el.dispatchEvent(new Event("input", {bubbles:true}));
    if (p < 1) anims[id] = requestAnimationFrame(step);
  }
  anims[id] = requestAnimationFrame(step);
}
window.__skySmoke = 0;
function animateSmoke(target, ms = 1100){
  cancelAnimationFrame(anims.smoke || 0);
  const start = window.__skySmoke || 0;
  if (reduceMotion || instantSky) { window.__skySmoke = target; slider("elevation").dispatchEvent(new Event("input", {bubbles:true})); return; }
  const t0 = performance.now();
  function step(now){
    const p = Math.min(1, (now - t0) / ms);
    const e = p < .5 ? 4*p*p*p : 1 - Math.pow(-2*p + 2, 3) / 2;
    window.__skySmoke = start + (target - start) * e;
    slider("elevation").dispatchEvent(new Event("input", {bubbles:true}));
    if (p < 1) anims.smoke = requestAnimationFrame(step);
  }
  anims.smoke = requestAnimationFrame(step);
}

/* ---------- shared sky color mapping ---------- */
const scClamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const scSmooth = (lo, hi, v) => { const t = scClamp((v - lo) / (hi - lo)); return t * t * (3 - 2 * t); };
const scRGB = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const scMix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scLinear = a => a.map(v => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4));
const scRamp = (a, b, t) => scMix(scRGB(a), scRGB(b), scClamp(t));

const SC_REPORTED = {
  deepred: ["#8f302e", "#cb5140", "#f06b43", "Deep red"],
  red: ["#ad3f32", "#dc6745", "#f5804b", "Red haze"],
  redorange: ["#bd502d", "#e98143", "#f58c48", "Red-orange"],
  orange: ["#d97826", "#f0a34e", "#ffb35a", "Orange haze"],
  yellow: ["#cdad43", "#e6cd79", "#ffe59a", "Yellow haze"],
  brown: ["#a87a43", "#d0a76e", "#e9b979", "Ochre haze"],
  gray: ["#858b91", "#b8babc", "#e2ded3", "Grey haze"],
  white: ["#bec8cc", "#e1e4df", "#fff4df", "Pale haze"],
  blue: ["#0757bd", "#4b9de2", "#fff3d7", "Blue sky"],
  purple: ["#613783", "#bf6496", "#f5a0b0", "Purple twilight"],
  pink: ["#aa608e", "#ec9b91", "#ffc1a0", "Pink haze"],
};

function reportedSkyColor(value) {
  if (blank(value)) return null;
  let text = String(value).toLowerCase();
  // Ignore colors that describe only the sun or streetlights.
  const clauses = text.split(/[;.](?:\s|$)/);
  const skyClauses = clauses.filter(c => !(/\b(sun|sunlight|streetlights)\b/.test(c) && !/\b(sky|skies|haze)\b/.test(c)))
    .map(c => c.replace(/\bwith (?:a |an )?(?:[a-z-]+\s+){0,3}(?:sun|streetlights)\b.*$/, ""));
  text = skyClauses.join("; ");
  const re = /\b(blood[- ]red|deep reds?|crimson|red[- ]orange|orange[- ]red|reddish|reddened|reds?|red|rust(?:y)?|orange|yellowish|yellow|golden|ochre|ocher|brown(?:ish)?|sepia|tan|purples?|violet|magenta|pink(?:ish)?|gr[ae]y(?:ish)?|whitish|white|milky|blue|bluish|azure)\b/g;
  const found = [];
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(?:no|not|without)\s+$/.test(before)) continue;
    const w = m[1];
    let key;
    if (/blood|deep red|crimson/.test(w)) key = "deepred";
    else if (/red.?orange|orange.?red/.test(w)) key = "redorange";
    else if (/^red/.test(w)) key = "red";
    else if (/orange/.test(w)) key = "orange";
    else if (/yellow|golden/.test(w)) key = "yellow";
    else if (/rust|ochre|ocher|brown|sepia|tan/.test(w)) key = "brown";
    else if (/purple|violet|magenta/.test(w)) key = "purple";
    else if (/pink/.test(w)) key = "pink";
    else if (/gr[ae]y/.test(w)) key = "gray";
    else if (/whit|milk/.test(w)) key = "white";
    else key = "blue";
    found.push({key, index:m.index, end:m.index + w.length});
  }
  if (!found.length) return null;
  const first = found[0];
  const p = SC_REPORTED[first.key];
  let out = {top:scRGB(p[0]), bottom:scRGB(p[1]), sun:scRGB(p[2]), label:p[3], key:first.key};
  const second = found[1];
  if (second && /^\s*(?:\/|-|or|and)\s*$/.test(text.slice(first.end, second.index))) {
    const q = SC_REPORTED[second.key];
    out.top = scMix(out.top, scRGB(q[0]), .4);
    out.bottom = scMix(out.bottom, scRGB(q[1]), .4);
    out.sun = scMix(out.sun, scRGB(q[2]), .4);
    if (first.key === "gray" && second.key === "orange") {
      out.top = scRGB("#ad7650"); out.bottom = scRGB("#d3a17a"); out.sun = scRGB("#efaa71");
      out.label = "Grey-orange";
    } else if (first.key === "orange" && second.key === "gray") {
      out.top = scRGB("#c86d2d"); out.bottom = scRGB("#df9b5d");
      out.label = "Deep orange";
    } else if (first.key !== second.key && ["red","deepred"].includes(first.key) && second.key === "orange") {
      out.label = "Red-orange";
    }
  }
  if (first.key === "blue" && /deep blue|deeply blue|dark blue/.test(text)) {
    out.top = scRGB("#0347ad"); out.bottom = scRGB("#318ddd"); out.label = "Deep blue";
  } else if (first.key === "blue") {
    out.label = "Blue sky";
  }
  if (first.key === "orange" && /\bdeep\b/.test(text.slice(0, first.index))) {
    out.top = scMix(out.top, scRGB("#b9571d"), .3);
    out.label = "Deep orange";
  }
  // A color mentioned only for sunset should apply only when the sun is low.
  const clauseStart = text.lastIndexOf(";", first.index) + 1;
  const clauseEnd = text.indexOf(";", first.index);
  const clause = text.slice(clauseStart, clauseEnd < 0 ? undefined : clauseEnd);
  out.twilightOnly = /\b(sunsets?|sunrises?|twilight)\b/.test(clause);
  return out;
}

function skyCause(text) {
  const t = String(text || "").toLowerCase()
    .replace(/\b(?:no|without)\s+(?:reported\s+)?(?:smoke|dust|haze|pollution|ash)\b/g, " ");
  if (/\b(clear|clearer|clarity|pristine|clean air|blue sky|blue daytime)\b/.test(t) && !/smoke|dust|volcan|\bash\b/.test(t)) return "clear";
  if (/volcan|erupt|\bash\b/.test(t)) return "volcano";
  if (/dust|sahara|calima|gobi|sandstorm|sand storm/.test(t)) return "dust";
  if (/smoke|wildfire|bushfire|\bfires?\b|burning/.test(t)) return "smoke";
  if (/pollut|smog|urban|emission|pm\s*2|air pollut/.test(t)) return "pollution";
  if (/humid|fog|mist|moisture|vapou?r|marine/.test(t)) return "humid";
  if (/haze|hazy/.test(t)) return "humid";
  return "unknown";
}

function colorNumber(value) {
  if (blank(value)) return null;
  const s = String(value).replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (/\b(?:not reported|not available|no (?:aod|data|measurement|value))\b/i.test(s)) return null;
  const cleaned = s.replace(/\b(?:aod|optical depth)\s*\(\s*\d+(?:\.\d+)?\s*µm\s*\)/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:nm|µm\s+wavelength)\b/gi, " ")
    .replace(/\bPM\s*(?:2\.5|10|1)\b/gi, " ")
    .replace(/\bGOES-?\d+\b/gi, " ")
    .replace(/\b(?:19|20)\d\d\b/g, " ");
  const m = cleaned.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function colorIntensity(rec) {
  const values = [];
  const aodText = String(rec.aod ?? "");
  if (!/no single .*aod/i.test(aodText)) {
    const aod = colorNumber(rec.aod);
    if (aod != null) values.push(1 - Math.exp(-aod / 1.65));
  }
  const pm = colorNumber(rec.pm25);
  if (pm != null) values.push(1 - Math.exp(-pm / 190));
  const pm10 = colorNumber(rec.pm10);
  if (pm10 != null) values.push(1 - Math.exp(-pm10 / 500));
  const vt = String(rec.visibility ?? "");
  const vm = vt.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|miles?|mi|m|met(?:er|re)s?)\b/i);
  if (vm) {
    let km = Number(vm[1]);
    const unit = vm[2].toLowerCase();
    if (unit.startsWith("mi")) km *= 1.609;
    else if (!unit.startsWith("k")) km /= 1000;
    values.push(Math.exp(-km / 5));
  } else if (/dropped to a few met/i.test(vt)) {
    values.push(1);
  }
  if (values.length) {
    const avg = values.reduce((a,b) => a+b, 0) / values.length;
    return scClamp(.7 * Math.max(...values) + .3 * avg);
  }
  const desc = [rec.kind, rec.cause, rec.skyColor, rec.context].filter(v => !blank(v)).join(" ").toLowerCase();
  if (/very unhealthy|severe|extreme|worst|50 times|completely obscured/.test(desc)) return .82;
  if (/thick|dense|heavy|blankets?|covers/.test(desc)) return .68;
  if (/thin|light smoke|slight|mild|high-altitude/.test(desc)) return .32;
  return .5;
}

function skyPaletteFor(rec) {
  let causeText = [rec.kind, rec.cause].filter(v => !blank(v)).join(" ");
  let cause = skyCause(causeText);
  if (cause === "unknown" || (cause === "humid" && !blank(rec.context))) {
    const fallback = skyCause(rec.context);
    if (fallback !== "unknown" && (cause === "unknown" || fallback !== "humid")) cause = fallback;
  }
  const reported = reportedSkyColor(rec.skyColor);
  const intensity = colorIntensity(rec);
  const i = intensity;

  return elevation => {
    const low = 1 - scSmooth(4, 32, Number(elevation));
    const blueTop = scRGB("#0757b8"), blueBottom = scRGB("#4c9cdd");
    let top, bottom, sun, label;

    if (cause === "clear" || (cause === "unknown" && !reported)) {
      top = cause === "clear" ? scRGB("#0349b0") : blueTop;
      bottom = cause === "clear" ? scRGB("#368fda") : blueBottom;
      sun = scRamp("#fff4dc", "#ffad65", low);
      label = cause === "clear" ? "Deep blue" : "Blue sky";
      if (cause === "unknown") label = "Blue sky";
    } else if (cause === "smoke") {
      const fullTop = i < .5 ? scRamp("#c7ad50", "#d49a32", i * 2) : scRamp("#d49a32", "#c65a1c", (i-.5)*2);
      const fullBottom = i < .5 ? scRamp("#e0ca7c", "#e9b957", i*2) : scRamp("#e9b957", "#e88939", (i-.5)*2);
      const amount = .38 + .62 * scSmooth(0, .65, i);
      top = scMix(blueTop, fullTop, amount);
      bottom = scMix(blueBottom, fullBottom, amount);
      sun = scRamp("#ffe39a", "#ff7c2d", i);
      label = i < .3 ? "Pale yellow haze" : i < .58 ? "Yellow smoke" : i < .82 ? "Orange smoke" : "Deep orange";
    } else if (cause === "dust") {
      top = scRamp("#bc9653", "#9f4431", scSmooth(.25, .95, i));
      bottom = scRamp("#d8bd83", "#d07449", scSmooth(.25, .95, i));
      const amount = .5 + .5 * scSmooth(0, .6, i);
      top = scMix(blueTop, top, amount);
      bottom = scMix(blueBottom, bottom, amount);
      sun = scRamp("#f2cb83", "#ed804b", i);
      label = i > .72 ? "Red dust haze" : "Ochre haze";
    } else if (cause === "volcano") {
      const dayTop = scMix(blueTop, scRGB(/ash/.test(causeText.toLowerCase()) ? "#8d8580" : "#93a5b2"), .35 + .5*i);
      const dayBottom = scMix(blueBottom, scRGB("#c4b8a9"), .45 + .45*i);
      top = scMix(dayTop, scRGB("#663987"), low);
      bottom = scMix(dayBottom, scRGB("#e75d55"), low);
      sun = scMix(scRGB("#f4e3c7"), scRGB("#ff945b"), low);
      label = low > .45 ? "Volcanic twilight" : (/ash/.test(causeText.toLowerCase()) ? "Ashen haze" : "Pale volcanic haze");
    } else if (cause === "pollution") {
      top = scMix(blueTop, scRamp("#bbc1c3", "#8d9091", i), .35 + .65*scSmooth(0,.6,i));
      bottom = scMix(blueBottom, scRamp("#dce0dc", "#bcbdb7", i), .4 + .6*scSmooth(0,.6,i));
      sun = scRamp("#faf0d9", "#dfd8c8", i);
      label = "Grey-white";
    } else {
      top = scMix(blueTop, scRamp("#a8c5d4", "#c3d3d7", i), .5 + .45*i);
      bottom = scMix(blueBottom, scRGB("#dfe7e5"), .65 + .3*i);
      sun = scRamp("#fff5df", "#f2e8d2", i);
      label = "Pale haze";
    }

    if (reported) {
      let rt = reported.top, rb = reported.bottom, rs = reported.sun, rl = reported.label;
      if (cause === "volcano" && /purple|violet|pink/.test(String(rec.skyColor).toLowerCase())) {
        rt = scRGB("#713d91"); rb = scRGB("#e75b55"); rs = scRGB("#ffbd72");
        rl = low > .45 ? "Red-purple" : "Reddish haze";
        if (low <= .45) { rt = scMix(rt, scRGB("#a96b70"), (1-low)*.35); }
      } else if (reported.key !== "blue") {
        // Measurements change intensity without replacing the reported hue.
        const baseTop = cause === "clear" ? blueTop : scMix(blueTop, rt, .72);
        const baseBottom = scMix(blueBottom, rb, .78);
        rt = scMix(baseTop, rt, scSmooth(0, .8, i));
        rb = scMix(baseBottom, rb, scSmooth(0, .8, i));
        rt = scMix(rt, rt.map(v => v * .88), scSmooth(.65, 1, i));
      } else if (cause !== "clear") {
        rt = scMix(rt, top, .2);
        rb = scMix(rb, bottom, .2);
      }
      const amount = reported.twilightOnly ? low : 1;
      top = scMix(top, rt, amount);
      bottom = scMix(bottom, rb, amount);
      sun = scMix(sun, rs, amount);
      if (amount >= .5) label = rl;
    }

    if (cause !== "volcano") {
      const warm = reported && ["deepred","red","redorange","orange"].includes(reported.key) ? "#bd4930" :
        (cause === "pollution" || cause === "humid" ? "#c6a69a" : "#d98262");
      bottom = scMix(bottom, scRGB(warm), low * (cause === "clear" ? .65 : .38));
      top = scMix(top, top.map(v => v * .76), low * .65);
      sun = scMix(sun, scMix(sun, scRGB("#ff783e"), .65), low);
      if (low > .65 && (cause === "clear" || cause === "unknown") && (!reported || reported.key === "blue")) label = "Dusk blue";
    }

    const mid = scMix(bottom, top, .4);
    const sunMax = Math.max(...sun);
    const ratio = sun[1] / Math.max(sunMax, .001);
    const blueRatio = sun[2] / Math.max(sunMax, .001);
    const sunLabel = blueRatio > .72 ? "Warm white" :
      ratio > .84 ? "Golden" : ratio > .66 ? "Orange" : ratio > .46 ? "Orange-red" : "Deep red";
    return {weight:1, top:scLinear(top), bottom:scLinear(bottom), sky:scLinear(mid), sun:scLinear(sun), label, sunLabel,
      cause, intensity, reported:!!reported};
  };
}

function blendSkyVisual(A, B, p) {
  if (!A && !B) return null;
  const wa = (A ? A.weight : 0) * (1-p), wb = (B ? B.weight : 0) * p;
  const weight = wa + wb;
  if (weight <= .00001) return null;
  const out = {...(p < .5 && A ? A : (B || A)), weight};
  for (const key of ["top","bottom","sky","sun"]) {
    out[key] = [0,1,2].map(i => ((A ? A[key][i] : 0)*wa + (B ? B[key][i] : 0)*wb) / weight);
  }
  return out;
}

let skyVisualNow = null;
function setSkyPalette(target, ms = 1100) {
  cancelAnimationFrame(anims.smoke || 0);
  window.__skySmoke = 0;
  const from = skyVisualNow;
  let fromDepth = from ? (from.depth || 0) + 1 : 0;
  let initial = from;
  if (fromDepth > 3 && from) {
    const snapshot = from(Number(slider("elevation").value));
    initial = () => snapshot;
    fromDepth = 0;
  }
  function update(p) {
    if (p >= 1) skyVisualNow = target;
    else {
      skyVisualNow = elev => blendSkyVisual(initial ? initial(elev) : null, target ? target(elev) : null, p);
      skyVisualNow.depth = fromDepth;
    }
    slider("elevation").dispatchEvent(new Event("input", {bubbles:true}));
  }
  if (reduceMotion || instantSky) { update(1); return; }
  const t0 = performance.now();
  function step(now) {
    const p = Math.min(1, (now-t0)/ms);
    const e = p < .5 ? 4*p*p*p : 1-Math.pow(-2*p+2,3)/2;
    update(e);
    if (p < 1) anims.smoke = requestAnimationFrame(step);
  }
  anims.smoke = requestAnimationFrame(step);
}
window.__skyVisual = elevation => skyVisualNow ? skyVisualNow(elevation) : null;
window.__skyPaletteFor = skyPaletteFor;

const SKY_COLOR_NOTE = "Colors are approximations based on reported sky color, cause, measurements, and sun height.";

document.getElementById("reset")?.addEventListener("click", () => setSkyPalette(null, 500));
document.getElementById("clear")?.addEventListener("click", () => setSkyPalette(null, 500));

/* ---------- sun ---------- */
function sunElevation(lat, lon, dateStr, hourLocal, tz){
  const [y,m,d] = dateStr.split("-").map(Number);
  const utcHour = hourLocal - tz;
  const day = Date.UTC(y, m-1, d, 0, 0, 0) / 86400000 + 2440587.5 + utcHour/24;
  const jc = (day - 2451545) / 36525;
  const gmls = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const gmas = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eqctr = Math.sin(gmas*Math.PI/180) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + Math.sin(2*gmas*Math.PI/180) * (0.019993 - 0.000101 * jc) + Math.sin(3*gmas*Math.PI/180) * 0.000289;
  const sal = gmls + eqctr;
  const omega = 125.04 - 1934.136 * jc;
  const lambda = sal - 0.00569 - 0.00478 * Math.sin(omega*Math.PI/180);
  const eps = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega*Math.PI/180);
  const decl = Math.asin(Math.sin(eps*Math.PI/180) * Math.sin(lambda*Math.PI/180)) * 180/Math.PI;
  const yv = Math.tan(eps*Math.PI/360) ** 2;
  const eqtime = 4 * (yv*Math.sin(2*gmls*Math.PI/180) - 2*0.016708634*Math.sin(gmas*Math.PI/180) + 4*0.016708634*yv*Math.sin(gmas*Math.PI/180)*Math.cos(2*gmls*Math.PI/180) - 0.5*yv*yv*Math.sin(4*gmls*Math.PI/180) - 1.25*0.016708634*0.016708634*Math.sin(2*gmas*Math.PI/180)) * 180/Math.PI;
  const tst = (hourLocal * 60 + eqtime + 4 * lon - 60 * tz) % 1440;
  let ha = tst / 4 - 180;
  if (ha < -180) ha += 360;
  const latr = lat*Math.PI/180, declr = decl*Math.PI/180, har = ha*Math.PI/180;
  const cosz = Math.sin(latr)*Math.sin(declr) + Math.cos(latr)*Math.cos(declr)*Math.cos(har);
  return 90 - Math.acos(Math.max(-1, Math.min(1, cosz))) * 180/Math.PI;
}

function parseHour(text, tz){
  if (blank(text)) return {hour: null, why: ""};
  const s = String(text);
  const uncertain = /not specified|not reported|model timestamp|satellite image time|instrument times/i.test(s);
  const localNamed = s.match(/(\d{1,2})(?::(\d{2}))?\s*(?:[–-]\s*(\d{1,2})(?::(\d{2}))?\s*)?(CEST|CET|EDT|EST|PDT|PST|AEST|AEDT|local time|local)/i);
  const utc = s.match(/(\d{1,2})(?::(\d{2}))?\s*(?:[–-]\s*\d{1,2}(?::\d{2})?\s*)?UTC/i);
  if (!uncertain || localNamed) {
    if (localNamed && /UTC/i.test(s)) {
      let h = Number(localNamed[1]) + (localNamed[2] ? Number(localNamed[2]) / 60 : 0);
      if (localNamed[3]) h = (h + Number(localNamed[3]) + (localNamed[4] ? Number(localNamed[4]) / 60 : 0)) / 2;
      return {hour: h, why: "local"};
    }
    if (utc && tz != null) {
      let h = Number(utc[1]) + (utc[2] ? Number(utc[2]) / 60 : 0);
      h = (h + Number(tz) + 24) % 24;
      return {hour: h, why: "utc"};
    }
    if (!uncertain) {
      const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.m\.|p\.m\.|am|pm)?/i);
      if (m && !/^(19|20)\d\d/.test(m[0])) {
        let h = Number(m[1]);
        const min = m[2] ? Number(m[2]) / 60 : 0;
        const ap = (m[3] || "").toLowerCase();
        if (ap.startsWith("p") && h < 12) h += 12;
        if (ap.startsWith("a") && h === 12) h = 0;
        if (h <= 23) {
          // a range like 12:00–13:00
          const range = s.match(/(\d{1,2})(?::(\d{2}))?\s*[–-]\s*(\d{1,2})(?::(\d{2}))?/);
          if (range && !ap) {
            const h2 = Number(range[3]) + (range[4] ? Number(range[4]) / 60 : 0);
            if (h2 > h && h2 <= 24) return {hour: (h + min + h2) / 2, why: "local"};
          }
          return {hour: h + min, why: "local"};
        }
      }
    }
  }
  if (/sunrise|dawn/i.test(s)) return {hour: 6.5, why: "dawn"};
  if (/morning/i.test(s)) return {hour: 8.5, why: "morning"};
  if (/noon|midday/i.test(s)) return {hour: 12, why: "noon"};
  if (/afternoon/i.test(s)) return {hour: 15, why: "afternoon"};
  if (/sunset|evening/i.test(s)) return {hour: 18, why: "evening"};
  return {hour: null, why: ""};
}

function firstNumber(text){
  if (blank(text)) return null;
  const s = String(text).replace(/,/g, "");
  const near = s.match(/(?:AOD|optical depth|PM\s*2\.?5|visibility)[^0-9]{0,48}(\d+(?:\.\d+)?)/i);
  if (near) return Number(near[1]);
  const approx = s.match(/~\s*(\d+(?:\.\d+)?)/);
  if (approx) return Number(approx[1]);
  const cleaned = s.replace(/\b(19|20)\d\d\b/g, " ").replace(/GOES-?\d+/gi, " ");
  const m = cleaned.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function hazeFrom(rec){
  const aodText = String(rec.aod || "");
  const aodMissing = /no aod|no aerosol optical/i.test(aodText);
  const aod = aodMissing ? null : firstNumber(aodText);
  if (aod != null) {
    return {haze: Math.max(0, Math.min(100, Math.round((aod / 3) * 100))), aod, basis: "aod"};
  }
  const pm = firstNumber(rec.pm25);
  if (pm != null && /\d/.test(String(rec.pm25))) {
    return {haze: Math.max(0, Math.min(100, Math.round((pm / 400) * 100))), aod: null, pm, basis: "pm"};
  }
  const visText = String(rec.visibility || "");
  const vis = firstNumber(visText);
  if (vis != null && /km|m\b|mile|metre|meter/i.test(visText)) {
    let km = vis;
    if (/\bm\b|metre|meter/i.test(visText) && !/km/i.test(visText)) km = vis / 1000;
    if (/mile/i.test(visText)) km = vis * 1.609;
    return {haze: Math.max(0, Math.min(100, Math.round((1 - Math.min(km, 20) / 20) * 100))), aod: null, basis: "visibility"};
  }
  const color = String(rec.skyColor || "") + " " + String(rec.kind || "");
  const k = kindOf(rec.kind + " " + (rec.cause || ""));
  if (k === "clear") return {haze: 4, aod: null, basis: "clear"};
  if (/orange|red|haze|hazy|dust|smoke|grey|gray/i.test(color)) return {haze: 62, aod: null, basis: "words"};
  return {haze: null, aod: null, basis: "none"};
}

function smokeFor(rec, hz){
  const k = kindOf([rec.kind, rec.cause].filter(Boolean).join(" "));
  const color = String(rec.skyColor || "");
  if (k === "smoke" || k === "dust") {
    let s;
    if (hz.aod != null) s = hz.aod / 2.2;
    else if (hz.haze != null) s = 0.35 + 0.6 * (hz.haze / 100);
    else s = 0.55;
    if (/orange|red|crimson|blood|rust|sepia|yellow/i.test(color)) s = Math.max(s, 0.68);
    return Math.max(0.4, Math.min(1, s));
  }
  if (k === "volcano" && /orange|red|crimson|blood/i.test(color) && !/sunrise|sunset|dawn/i.test(String(rec.localTime || "") + " " + String(rec.kind || ""))) {
    return 0.35;
  }
  return 0;
}

function applySky(rec){
  const tz = rec.tz == null ? 0 : Number(rec.tz);
  const t = parseHour(rec.localTime, tz);
  const usedHour = t.hour == null ? 12 : t.hour;
  let elev = null;
  const notes = [];
  if (rec.lat != null && rec.lon != null && rec.date && /^\d{4}-\d{2}-\d{2}$/.test(rec.date)) {
    elev = sunElevation(Number(rec.lat), Number(rec.lon), rec.date, usedHour, tz);
    const clamped = Math.max(2, Math.min(90, Math.round(elev)));
    animateSlider("elevation", clamped);
    const hh = Math.floor(usedHour), mm = Math.round((usedHour - hh) * 60);
    const clock = ((hh % 12) || 12) + ":" + String(mm).padStart(2, "0") + (hh >= 12 ? " p.m." : " a.m.");
    if (elev < 2) notes.push("The sun was below or near the horizon. The lab stops at 2°, so it is shown there.");
    else if (t.hour == null) notes.push("Sun height is calculated for local noon, because no clock time was reported.");
    else if (t.why === "morning" || t.why === "afternoon" || t.why === "dawn" || t.why === "evening") notes.push("Sun height is calculated for " + t.why + " (" + clock + " local time).");
    else notes.push("Sun height is calculated for " + clock + " local time.");
  }
  const hz = hazeFrom(rec);
  if (hz.haze != null) animateSlider("haze", hz.haze);
  const smoke = smokeFor(rec, hz);
  setSkyPalette(skyPaletteFor(rec));
  return {notes, elev, hz, smoke, hour: usedHour, timeWhy: t.why};
}

/* ---------- records ---------- */
const timeline = DATA.timeline.map((ev, i) => ({...ev, i})).sort((a, b) => a.date.localeCompare(b.date) || a.shortPlace.localeCompare(b.shortPlace));
const exampleDates = ["2023-06-07", "2022-03-15", "2009-09-23"];
const examples = DATA.examples.map((ex, i) => ({...ex, date: exampleDates[i]}));

function firstSentence(text){
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const m = s.match(/^.*?[.!?](?=\s+[A-Z“"]|$)/);
  let out = m ? m[0] : s;
  if (out.length > 150) {
    const cut = out.slice(0, 150);
    const br = Math.max(cut.lastIndexOf(","), cut.lastIndexOf(";"), cut.lastIndexOf(" as "));
    out = (br > 60 ? cut.slice(0, br) : cut.replace(/\s+\S*$/, "")).replace(/[,;]$/, "") + ".";
  }
  return out;
}

function shortSky(text){
  if (blank(text)) return null;
  const s = String(text);
  if (/blood|crimson/i.test(s)) return "Blood red";
  if (/orange-gray|orange-grey|orange\/gray/i.test(s)) return "Orange";
  if (/red-orange|orange\/red|orange \/ red/i.test(s)) return "Orange";
  if (/orange/i.test(s)) return "Orange";
  if (/red/i.test(s)) return "Red";
  if (/yellow/i.test(s)) return "Yellow";
  if (/grey|gray/i.test(s)) return "Grey";
  if (/hazy|haze/i.test(s)) return "Hazy";
  if (/deep blue|pristine/i.test(s)) return "Deep blue";
  if (/blue/i.test(s)) return "Blue";
  if (/dust/i.test(s)) return "Dusty";
  return s.split(/[;,(]/)[0].slice(0, 16);
}
function shortAod(text){
  if (blank(text) || /no aod/i.test(String(text))) return null;
  let s = String(text).replace(/\(?\d+(?:\.\d+)?\s*(?:µm|um|nm)\)?/gi, " ");
  const range = s.match(/range\s*(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)/i);
  if (range) return range[1] + "–" + range[2];
  const m = s.match(/(?:~|about|around|near)?\s*(>|<|greater than|above|over)?\s*(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const pre = m[1] ? "> " : (/~/.test(s.slice(Math.max(0, m.index - 2), m.index + 1)) ? "~" : "");
  return pre + m[2];
}
function shortPm(text){
  if (blank(text)) return null;
  const s = String(text).replace(/,/g, "").replace(/PM\s*2\.5/gi, "PM");
  const range = s.match(/(\d+)\s*[–-]\s*(\d+)/);
  if (range) return range[1] + "–" + range[2];
  const m = s.match(/(>|<|~|above|over)?\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const pre = m[1] ? (m[1] === "~" ? "~" : "> ") : "";
  return pre + m[2];
}
function shortVis(text){
  if (blank(text)) return null;
  const s = String(text);
  const m = s.match(/~?\s*(\d+(?:\.\d+)?)\s*(km|m\b|mile)/i);
  if (!m) return null;
  return (/~/.test(s.slice(Math.max(0, m.index - 1), m.index + 2)) ? "~" : "") + m[1] + " " + (m[2].toLowerCase() === "m" ? "m" : m[2].toLowerCase());
}

function hostOf(url){
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
function shortTitle(src){
  const host = hostOf(src.url);
  if (host) return host;
  let t = String(src.title || "Source").replace(/\s+/g, " ").trim();
  if (t.length > 28) t = t.slice(0, 26).replace(/\s+\S*$/, "") + "…";
  return t;
}
function sourcesHtml(items){
  const seen = new Set();
  const list = (items || []).filter(s => s && s.url && !seen.has(s.url) && seen.add(s.url)).slice(0, 3);
  if (!list.length) return "";
  return "<div class='srcs'>" + list.map(s => "<a href='" + esc(s.url) + "' target='_blank' rel='noopener' title='" + esc(s.title || s.url) + "'>" + esc(shortTitle(s)) + "</a>").join("") + "</div>";
}
function confHtml(conf){
  if (!conf) return "";
  const c = String(conf).toLowerCase();
  const label = c.charAt(0).toUpperCase() + c.slice(1) + " confidence";
  return "<span class='conf " + esc(c) + "'><i></i>" + esc(label) + "</span>";
}

/* ---------- card ---------- */
let cardMode = null;
function poweredBy(){
  return "<p class='powered'><img src='../assets/exa-logomark-white.svg' alt='' width='14' height='13'><span>Powered by Exa</span></p>";
}
function openCard(html, mode){
  cardMode = mode;
  card.innerHTML = "<button type='button' class='close' aria-label='Close'>×</button>" + html;
  const kick = card.querySelector(".kicker");
  if (kick) kick.insertAdjacentHTML("beforeend", poweredBy());
  else card.insertAdjacentHTML("beforeend", poweredBy());
  card.hidden = false;
  requestAnimationFrame(() => card.classList.add("show"));
  syncTabs();
  relayout();
}
function closeCard(){
  card.classList.remove("show");
  card.hidden = true;
  cardMode = null;
  syncTabs();
  relayout();
}
card.addEventListener("click", (e) => { if (e.target.closest(".close")) closeCard(); });

function figuresHtml(figs){
  const f = figs.filter(x => x && x.value != null && x.value !== "").slice(0, 3);
  while (f.length < 3) f.push(null);
  if (!f.some(Boolean)) return "";
  return "<div class='figs'>" + f.map(x => x ? "<div class='fig' title='" + esc(x.title || "") + "'><b>" + esc(x.value) + "</b><span>" + esc(x.label) + "</span></div>" : "<div class='fig'><b>—</b><span>Not reported</span></div>").join("") + "</div>";
}

function skyFigures(rec, applied){
  const figs = [];
  const sky = shortSky(rec.skyColor);
  if (sky) figs.push({value: sky, label: "Reported sky", title: rec.skyColor});
  const aod = shortAod(rec.aod);
  if (aod) figs.push({value: aod, label: "Haze thickness (AOD)", title: rec.aod});
  const pm = shortPm(rec.pm25);
  if (pm) figs.push({value: pm, label: "Fine particles, PM2.5", title: rec.pm25});
  const vis = shortVis(rec.visibility);
  if (vis && figs.length < 3) figs.push({value: vis, label: "Visibility", title: rec.visibility});
  if (applied && applied.elev != null && figs.length < 3) figs.push({value: Math.max(0, applied.elev).toFixed(0) + "°", label: "Sun height (calculated)"});
  if (figs.length < 2 && applied && applied.hz && applied.hz.haze != null) figs.push({value: applied.hz.haze + "%", label: "Haze setting (approx.)"});
  return figs;
}

function approxNote(rec, applied){
  const parts = [];
  parts.push(SKY_COLOR_NOTE);
  if (applied.hz && applied.hz.basis === "words") parts.push("No particle measurement was reported, so the haze is a rough stand-in.");
  if (applied.hz && applied.hz.basis === "none") parts.push("No measurement was reported, so the haze was left as it was.");
  return parts;
}

function translationHtml(t){
  if (!t) return "";
  const safe = v => esc(v).replace(/'/g, "&#39;");
  return "<small class='translated' title='" + safe(t.original) + "' aria-label='" + safe("Translated from " + t.language + ". Original: " + t.original) + "'>Translated from " + safe(t.language) + "</small>";
}

function evidenceHtml(view){
  const k = KIND[view.kindKey] || KIND.haze;
  return "<p class='kicker'>" + esc(view.kicker) + "</p>" +
    "<h2>" + esc(view.place) + "</h2>" +
    "<p class='date'>" + esc(view.date) + "</p>" +
    (view.summary ? "<p class='sum'>" + esc(view.summary) + "</p>" + translationHtml(view.translation) : "") +
    figuresHtml(view.figs) +
    "<div class='meta'>" + confHtml(view.confidence) + "<span class='kind'><span class='dot' style='display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;background:" + k.color + "'></span>" + esc(view.kindLabel || k.label) + "</span></div>" +
    view.notes.map(n => "<p class='note'>" + esc(n) + "</p>").join("") +
    view.approx.map(n => "<p class='note approx'>" + esc(n) + "</p>").join("") +
    sourcesHtml(view.sources) +
    (view.foot ? "<p class='note'>" + esc(view.foot) + "</p>" : "");
}

let current = null; // {type, rec, view}

function timelineView(ev){
  const applied = applySky({lat: ev.lat, lon: ev.lon, tz: ev.tz, date: ev.date, localTime: ev.localTime, aod: ev.aod, pm25: ev.pm25, visibility: ev.visibility, skyColor: ev.skyColor, kind: ev.kind, context: ev.quote});
  const cites = ev.citations && ev.citations.length ? ev.citations : (ev.sourceUrl ? [{title: ev.sourceTitle, url: ev.sourceUrl}] : []);
  const summary = ev.translation ? ev.translation.text : (firstSentence(ev.quote) || ev.name);
  const translation = ev.translation ? {language: ev.translation.language, original: ev.quote} : null;
  return {
    kicker: "Timeline · Exa Agent",
    translation,
    place: ev.shortPlace || ev.place,
    date: readableDate(ev.date) + (ev.dateLabel && ev.dateLabel !== ev.date ? "–" + ev.dateLabel.split("/")[1] : ""),
    summary,
    figs: skyFigures(ev, applied),
    confidence: ev.confidence,
    kindKey: kindOf(ev.kind),
    kindLabel: ev.kind ? ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1) : "",
    notes: applied.notes,
    approx: approxNote(ev, applied),
    sources: cites,
    foot: "",
    label: (ev.shortPlace || ev.place) + " · " + readableDate(ev.date),
  };
}

function exampleView(ex){
  const c = ex.content || {};
  const applied = applySky({lat: ex.lat, lon: ex.lon, tz: ex.tz, date: ex.date, localTime: c.local_time, aod: c.aerosol_optical_depth, pm25: c.pm25_ug_m3, visibility: c.visibility, skyColor: c.sky_color, kind: c.cause, cause: c.cause, context: c.summary});
  const cites = [];
  for (const g of ex.grounding || []) for (const cite of g.citations || []) cites.push(cite);
  const confs = (ex.grounding || []).map(g => g.confidence).filter(Boolean);
  const confidence = confs.length ? (confs.filter(x => x === "high").length >= confs.length / 2 ? "high" : "medium") : "";
  let place = c.place || ex.query;
  if (place.length > 28) place = place.split(/,| and /)[0];
  return {
    kicker: ex.live ? "Live lookup · Exa Deep Search" : "Search · Exa Deep Search",
    place,
    date: readableDate(ex.date),
    summary: firstSentence(c.summary),
    figs: skyFigures({skyColor: c.sky_color, aod: c.aerosol_optical_depth, pm25: c.pm25_ug_m3, visibility: c.visibility}, applied),
    confidence,
    kindKey: kindOf((c.cause || "") + " " + (c.sky_color || "")),
    kindLabel: "",
    notes: applied.notes,
    approx: approxNote({skyColor: c.sky_color}, applied),
    sources: cites,
    foot: ex.note || "",
    label: place + " · " + readableDate(ex.date),
  };
}

function showEvidence(view, mode){
  current = view;
  openCard(evidenceHtml(view), mode || "evidence");
  statusEl.textContent = view.label;
}

/* ---------- timeline UI ---------- */
const tl = $("v2timeline");
const nowTag = $("v2now");
function dayNum(iso){ return Date.parse(iso + "T00:00:00Z") / 86400000; }
const tMin = dayNum("2006-01-01"), tMax = dayNum("2026-01-01");
function posOf(iso){ return 2 + 96 * (dayNum(iso) - tMin) / (tMax - tMin); }

let selectedTl = -1;
function buildTimeline(){
  let html = "<div class='track'></div>";
  for (let y = 2006; y <= 2025; y += 1) {
    const p = posOf(y + "-01-01");
    html += "<span class='tick' style='left:" + p + "%'></span>";
    if (y % 2 === 0 || innerWidth > 700) {
      if (innerWidth > 520 || y % 4 === 2) html += "<span class='yr' style='left:" + p + "%'>" + y + "</span>";
    }
  }
  timeline.forEach((ev, idx) => {
    const k = KIND[kindOf(ev.kind)] || KIND.haze;
    html += "<button type='button' class='mk' data-tl='" + idx + "' style='left:" + posOf(ev.date) + "%;--c:" + k.color + "' aria-label='" + esc((ev.shortPlace || ev.place) + ", " + readableDate(ev.date)) + "' title='" + esc((ev.shortPlace || ev.place) + " · " + readableDate(ev.date)) + "'></button>";
  });
  html += "<span class='thumb' id='v2thumb'></span>";
  tl.innerHTML = html;
  spreadMarkers();
}
function spreadMarkers(){
  const marks = [...tl.querySelectorAll(".mk")];
  marks.forEach(b => { b.style.marginTop = "0px"; });
  const width = tl.getBoundingClientRect().width || 600;
  const placed = [];
  marks.forEach(b => {
    const x = (parseFloat(b.style.left) / 100) * width;
    const gap = innerWidth <= 700 ? 9 : 13;
    let row = 0;
    while (placed.some(p => p.row === row && Math.abs(p.x - x) < gap)) row++;
    if (row > 2) row = 2;
    placed.push({x, row});
    const shift = row === 0 ? 0 : (row === 1 ? -7 : 7);
    b.style.marginTop = shift + "px";
  });
}
function markTimeline(idx){
  selectedTl = idx;
  tl.querySelectorAll(".mk").forEach(b => b.classList.toggle("on", Number(b.dataset.tl) === idx));
  const thumb = $("v2thumb");
  const tag = $("v2now");
  if (idx < 0) { tag.classList.remove("show"); tag.textContent = ""; thumb.style.opacity = "0"; return; }
  const ev = timeline[idx];
  const p = posOf(ev.date) + "%";
  thumb.style.opacity = "1";
  thumb.style.left = p;
  tag.textContent = (ev.shortPlace || ev.place) + " · " + shortDate(ev.date) + ", " + ev.date.slice(0, 4);
  tag.classList.add("show");
}
function selectTimeline(idx, open = true){
  idx = Math.max(0, Math.min(timeline.length - 1, idx));
  const view = timelineView(timeline[idx]);
  markTimeline(idx);
  if (open) showEvidence(view, "evidence");
  else { current = view; statusEl.textContent = view.label; }
}

tl.addEventListener("click", (e) => {
  const b = e.target.closest(".mk");
  if (b) { selectTimeline(Number(b.dataset.tl)); return; }
  const r = tl.getBoundingClientRect();
  const pct = ((e.clientX - r.left) / r.width) * 100;
  let best = 0, bd = Infinity;
  timeline.forEach((ev, idx) => { const d = Math.abs(posOf(ev.date) - pct); if (d < bd) { bd = d; best = idx; } });
  selectTimeline(best);
});

/* ---------- search ---------- */
const MON_RE = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)";
function monthNum(name){
  const n = name.toLowerCase().replace("sept", "sep").slice(0, 3);
  return MON_SHORT.findIndex(m => m.toLowerCase() === n) + 1;
}
function pad(n){ return String(n).padStart(2, "0"); }
function parseQuery(text){
  let s = " " + text.trim() + " ";
  let date = "";
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) { date = m[1] + "-" + pad(m[2]) + "-" + pad(m[3]); s = s.replace(m[0], " "); }
  if (!date && (m = s.match(new RegExp("\\b" + MON_RE + "\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})\\b", "i")))) {
    date = m[3] + "-" + pad(monthNum(m[1])) + "-" + pad(m[2]); s = s.replace(m[0], " ");
  }
  if (!date && (m = s.match(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?" + MON_RE + "\\.?\\s*,?\\s*(\\d{4})\\b", "i")))) {
    date = m[3] + "-" + pad(monthNum(m[2])) + "-" + pad(m[1]); s = s.replace(m[0], " ");
  }
  if (!date && (m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/))) {
    date = m[3] + "-" + pad(m[1]) + "-" + pad(m[2]); s = s.replace(m[0], " ");
  }
  if (!date && (m = s.match(new RegExp("\\b" + MON_RE + "\\.?\\s+(\\d{4})\\b", "i")))) {
    date = m[2] + "-" + pad(monthNum(m[1])); s = s.replace(m[0], " ");
  }
  const place = s.replace(/\b(on|in|the sky|sky|over)\b/gi, " ").replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
  return {place, date};
}
function norm(s){ return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim(); }
const ALIASES = {"nyc": "new york", "new york city": "new york", "ny": "new york", "spain": "madrid", "a coruna": "coruna"};
function placeMatch(query, target){
  let q = norm(query);
  q = ALIASES[q] || q;
  const t = norm(target);
  if (!q) return false;
  if (t.includes(q) || q.includes(t)) return true;
  const words = q.split(" ").filter(w => w.length > 2);
  return words.length > 0 && words.every(w => t.includes(w));
}

let liveOn = false;
async function refreshLive(){
  try {
    const r = await fetch(apiUrl("status.json"));
    if (r.ok) liveOn = !!(await r.json()).live;
    else liveOn = false;
  } catch { liveOn = false; }
}

function dateMatch(queryDate, eventDate){
  if (!queryDate) return true;
  return eventDate === queryDate || eventDate.startsWith(queryDate);
}
function findSavedAll(place, date){
  const hits = [];
  examples.forEach((ex, i) => {
    const placeOk = !place || placeMatch(place, ex.query + " " + (ex.content.place || ""));
    if (placeOk && dateMatch(date, ex.date)) hits.push({type:"example", ex, i});
  });
  timeline.forEach((ev, idx) => {
    const placeOk = !place || placeMatch(place, ev.place + " " + ev.shortPlace + " " + ev.name);
    if (!placeOk || !dateMatch(date, ev.date)) return;
    const sameExample = hits.some(hit => hit.type === "example" && hit.ex.date === ev.date && placeMatch(hit.ex.content.place || hit.ex.query, ev.shortPlace || ev.place));
    if (!sameExample) hits.push({type:"timeline", idx, ev});
  });
  WEEK.forEach((w, n) => {
    const src = DATA.week[w.i] || {};
    const placeOk = !place || placeMatch(place, w.place + " " + (src.title || ""));
    if (placeOk && dateMatch(date, src.date)) hits.push({type:"week", n, w, src});
  });
  return hits;
}
function findSaved(place, date){
  const hits = findSavedAll(place, date);
  return hits[0] || null;
}

function savedChoiceButtons(hits){
  const rows = hits && hits.length ? hits : [
    ...examples.map((ex, i) => ({type:"example", ex, i})),
    ...timeline.map((ev, idx) => ({type:"timeline", idx, ev}))
  ];
  return rows.map(hit => {
    if (hit.type === "example") return "<button type='button' data-ex='" + hit.i + "'><span class='what'>" + esc(hit.ex.query) + "</span></button>";
    if (hit.type === "week") return "<button type='button' data-week='" + hit.n + "'><span class='what'>" + esc(hit.w.place + " · " + readableDate(hit.src.date)) + "</span></button>";
    const ev = hit.ev || timeline[hit.idx];
    return "<button type='button' data-tlpick='" + hit.idx + "'><span class='what'>" + esc((ev.shortPlace || ev.place) + " · " + readableDate(ev.date)) + "</span></button>";
  }).join("");
}
function showSavedChoices(message, hits){
  openCard("<p class='kicker'>Search</p><h2>Saved skies</h2><p class='sum'>" + esc(message) + "</p><div class='list'>" +
    savedChoiceButtons(hits) +
    "</div><p class='note'>Pick a saved sky, or a marker on the timeline.</p>", "evidence");
}
function openHit(hit){
  if (hit.type === "example") {
    const view = exampleView(hit.ex);
    markTimeline(-1);
    nowTag.textContent = view.place + " · " + view.date;
    nowTag.classList.add("show");
    showEvidence(view, "evidence");
  } else if (hit.type === "week") showWeekItem(hit.n);
  else selectTimeline(hit.idx);
}

async function runSearch(text, opts){
  const savedOnly = !!(opts && opts.savedOnly) || demoRunning;
  const {place, date} = parseQuery(text);
  if (!place && !date) { showSavedChoices("Pick a saved sky, or type a place or a date."); return; }
  const hits = findSavedAll(place, date);
  if (hits.length === 1) { openHit(hits[0]); return; }
  if (hits.length > 1) { showSavedChoices("Several saved skies match that place or date.", hits); return; }
  if (!savedOnly && liveOn && place && date && date.length === 10) {
    statusEl.textContent = "Looking up that sky";
    openCard("<p class='kicker'>Live lookup · Exa Deep Search</p><h2>" + esc(place) + "</h2><p class='date'>" + esc(readableDate(date)) + "</p><p class='sum'>Asking Exa what sources reported about this sky…</p>", "evidence");
    try {
      const res = await fetch(apiUrl("sky"), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({place, date})});
      const ex = await res.json();
      if (res.ok) { markTimeline(-1); showEvidence(exampleView({...ex, date, live: true}), "evidence"); return; }
      showSavedChoices((ex && ex.error) || "That lookup did not finish. Pick a saved sky.");
      await refreshLive();
      return;
    } catch {
      showSavedChoices("That lookup did not finish. Pick a saved sky.");
      liveOn = false;
      return;
    }
  }
  if (!savedOnly && liveOn && place && (!date || date.length !== 10)) {
    showSavedChoices("Add a date, like Delhi, March 30 2020, to look up a new sky. These skies are already saved.");
    return;
  }
  showSavedChoices("No saved sky matches that place or date. Pick one of these saved skies.");
}

$("skyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runSearch($("skyQuery").value);
});
document.querySelectorAll("[data-suggest]").forEach(b => b.addEventListener("click", () => {
  $("skyQuery").value = b.dataset.suggest;
  runSearch(b.dataset.suggest);
}));

/* ---------- claims ---------- */
const claims = DATA.claims;
const CLAIM_LABELS = ["NYC smoke, June 2023", "Colorful sunsets"];
function illustrateClaim(text, i){
  const t = text.toLowerCase();
  if (i === 0 || (/new york|june 7|2023/.test(t) && /smoke|orange/.test(t))) {
    markTimeline(-1);
    exampleView(examples[0]);
    return "The lab shows the saved New York sky for June 7, 2023.";
  }
  if (/sunset|sunrise|dust|pollution|red sun|colou?rful/.test(t)) {
    animateSlider("elevation", 3);
    animateSlider("haze", 6);
    setSkyPalette(skyPaletteFor({kind:'clear'}));
    markTimeline(-1);
    return "The lab shows a low sun in clear air, which turns the sun red along its longer path.";
  }
  if (/ocean|reflect|sea/.test(t)) {
    animateSlider("elevation", 60);
    animateSlider("haze", 0);
    setSkyPalette(skyPaletteFor({kind:'clear'}));
    return "The lab shows a high sun and clear air: the sky is blue because air scatters blue light more than red.";
  }
  if (/blue/.test(t)) {
    animateSlider("elevation", 60);
    animateSlider("haze", 4);
    setSkyPalette(skyPaletteFor({kind:'clear'}));
    return "The lab shows a high sun in clear air.";
  }
  if (/smoke|orange|haze|dust/.test(t)) {
    animateSlider("haze", 70);
    setSkyPalette(skyPaletteFor({kind: /dust/.test(t) ? "dust" : (/pollution/.test(t) ? "pollution" : (/smoke|orange/.test(t) ? "smoke" : "humid haze")), skyColor: /orange/.test(t) ? "orange" : ""}));
    return "The lab shows thick smoke or dust haze.";
  }
  return "The lab was not moved, because the claim does not point to one sky.";
}

function verdictWords(v){
  return {supported: "Sources support this", mixed: "Sources are mixed", not_supported: "Sources do not support this"}[v] || "No verdict";
}

function claimHtml(c, illustration, extra){
  const v = c.verdict || "";
  return "<p class='kicker'>Check a claim · Exa Decisions</p>" +
    "<p class='claimtext'>“" + esc(c.claim) + "”</p>" +
    (v ? "<div class='verdict " + esc(v) + "'>" + esc(verdictWords(v)) + "</div>" : "") +
    "<div class='meta'>" + (c.confidence != null ? confHtml(Number(c.confidence) >= 0.8 ? "high" : Number(c.confidence) >= 0.5 ? "medium" : "low") : "") + (c.confidence != null ? "<span class='kind'>Score " + esc(Number(c.confidence).toFixed(2)) + "</span>" : "") + "</div>" +
    (illustration ? "<p class='note'>" + esc(illustration) + "</p>" : "") +
    sourcesHtml(c.sources) +
    (liveOn && !demoRunning ? "<form class='claimform' id='claimForm'><input id='claimInput' type='text' maxlength='240' placeholder='Type a claim to check' aria-label='Claim to check' autocomplete='off'><button type='submit'>Check</button></form>" : "") +
    "<div class='saved'>" + claims.map((x, n) => "<button type='button' class='chip' data-claim='" + n + "'>" + esc(CLAIM_LABELS[n] || ("Saved claim " + (n + 1))) + "</button>").join("") + "</div>" +
    (extra ? "<p class='note'>" + esc(extra) + "</p>" : "");
}
function showClaimPicker(){
  const form = liveOn && !demoRunning ? "<form class='claimform' id='claimForm'><input id='claimInput' type='text' maxlength='240' placeholder='Type a claim to check' aria-label='Claim to check' autocomplete='off'><button type='submit'>Check</button></form>" : "";
  openCard("<p class='kicker'>Check a claim · Exa Decisions</p><h2>Saved claims</h2><p class='sum'>" +
    (liveOn && !demoRunning ? "Type a claim, or pick a saved one." : "Pick a saved claim to see the recorded verdict and sources.") +
    "</p>" + form + "<div class='list'>" +
    claims.map((c, n) => "<button type='button' data-claim='" + n + "'><span class='what'>" + esc(c.claim) + "</span></button>").join("") +
    "</div>", "claim");
}

function showClaim(i){
  const c = claims[i];
  const ill = illustrateClaim(c.claim, i);
  openCard(claimHtml(c, ill), "claim");
  statusEl.textContent = "Claim check";
}

async function checkClaim(text){
  const claim = text.trim();
  if (!claim) return;
  const savedIdx = claims.findIndex(c => norm(c.claim) === norm(claim));
  if (savedIdx >= 0) { showClaim(savedIdx); return; }
  if (!liveOn || demoRunning) {
    showClaimPicker();
    return;
  }
  openCard(claimHtml({claim, verdict: "", sources: []}, "", "Checking with Exa Decisions…"), "claim");
  try {
    const res = await fetch(apiUrl("claim"), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({claim})});
    const data = await res.json();
    if (!res.ok) {
      showClaimPicker();
      await refreshLive();
      return;
    }
    openCard(claimHtml(data, illustrateClaim(claim, -1)), "claim");
  } catch {
    showClaimPicker();
    liveOn = false;
  }
}

/* ---------- this week ---------- */
const WEEK = [
  {i: 8, place: "Canary Islands", lat: 28.36, lon: -14.02, tz: 0, kind: "dust", skyColor: "Orange sky", haze: 70, line: "Orange sky over the Canary Islands. It’s calima.", translation: {language: "Polish", original: "Pomarańczowe niebo nad Wyspami Kanaryjskimi. To kalima."}},
  {i: 15, place: "Fuerteventura", lat: 28.5, lon: -13.86, tz: 0, kind: "dust", skyColor: "", pm: "PM10 above 1,500 µg/m³", haze: 85, line: "Calima left PM10 above 1,500 µg/m³ in Puerto del Rosario."},
  {i: 14, place: "Madeira", lat: 32.65, lon: -16.91, tz: 0, kind: "dust", skyColor: "", haze: 60, line: "A cloud of dust from North Africa is hanging over Madeira this Christmas."},
  {i: 5, place: "Kota Kinabalu", lat: 5.98, lon: 116.07, tz: 8, kind: "haze", skyColor: "", haze: 75, line: "Air quality reached a very unhealthy level, with an Air Pollutant Index reading of 235."},
  {i: 6, place: "Bangkok", lat: 13.76, lon: 100.5, tz: 7, kind: "haze", skyColor: "", pm: "PM2.5 peak 53.6 µg/m³", haze: 40, line: "PM2.5 peaked at 53.6 µg/m³ in Bang Khun Thian."},
  {i: 3, place: "Southwest Colorado", lat: 37.27, lon: -107.88, tz: -7, kind: "smoke", skyColor: "", haze: 55, line: "Air quality declines in La Plata County and San Juan County as smoke from wildfires blankets Southwest Colorado."},
  {i: 7, place: "Santarém, Pará", lat: -2.44, lon: -54.7, tz: -3, kind: "smoke", skyColor: "", haze: 65, line: "Smoke from wildfires covers Santarém."},
  {i: 1, place: "Western Europe", lat: 50.85, lon: 4.35, tz: 1, kind: "smoke", skyColor: "", haze: 40, line: "High-altitude winds carried smoke from North America and Siberia into Western Europe."},
  {i: 17, place: "Kīlauea", lat: 19.42, lon: -155.29, tz: -10, kind: "volcano", skyColor: "", haze: 35, line: "Ash plume to 24,000 ft (7,300 m) as of Dec 28, 23:26 UTC. Sky color not reported."},
  {i: 19, place: "Popocatépetl", lat: 19.02, lon: -98.62, tz: -6, kind: "volcano", skyColor: "", haze: 35, line: "Ash plume to 20,000 ft (6,100 m) as of Dec 29, 03:11 UTC. Sky color not reported."},
];
const weekDates = DATA.week.map(w => w.date).filter(Boolean).sort();
const weekLabel = weekDates.length ? (readableDate(weekDates[0]).replace(/, \d{4}$/, "") + "–" + readableDate(weekDates[weekDates.length - 1])) : "Saved recent skies";
if ($("weekBtn") && weekDates.length) $("weekBtn").textContent = "Dec 20–29, 2026";

function showWeek(){
  openCard("<p class='kicker'>Recent skies · Exa search</p><h2>December 20–29, 2026</h2><p class='sum'>Saved smoke, dust, haze and ash reports from those dates. Pick one to set the lab.</p><div class='list'>" +
    WEEK.map((w, n) => {
      const src = DATA.week[w.i];
      const k = KIND[w.kind] || KIND.haze;
      return "<button type='button' data-week='" + n + "'><span class='when'>" + esc(shortDate(src.date)) + "</span><span class='what'><span class='tag' style='--c:" + k.color + "'>" + esc(k.label) + "</span>" + esc(w.place) + "<br><span style='color:#9fb0c9'>" + esc(w.line) + "</span>" + translationHtml(w.translation) + "</span></button>";
    }).join("") + "</div><p class='note'>Stories whose saved text is dated years earlier are left out. Each line below comes from the saved title or quote.</p>", "week");
}
function showWeekItem(n){
  const w = WEEK[n];
  const src = DATA.week[w.i];
  const elev = sunElevation(w.lat, w.lon, src.date, 12, w.tz);
  animateSlider("elevation", Math.max(2, Math.min(90, Math.round(elev))));
  animateSlider("haze", w.haze);
  setSkyPalette(skyPaletteFor({
    kind: w.kind, cause: w.line, skyColor: w.skyColor,
    pm25: w.pm && w.pm.startsWith("PM2.5") ? w.pm : null,
    pm10: w.pm && w.pm.startsWith("PM10") ? w.pm : null,
    context: [w.line, src.quote].filter(Boolean).join(" ")
  }));
  markTimeline(-1);
  const figs = [{value: Math.round(elev) + "°", label: "Sun height at local noon"}];
  if (w.pm) {
    const amount = (String(w.pm).replace(/PM\s*2\.5|PM\s*10/gi, " ").match(/\d+(?:\.\d+)?/) || [])[0];
    figs.push({value: amount || w.pm, label: w.pm.startsWith("PM10") ? "PM10 µg/m³" : "PM2.5 µg/m³"});
  }
  figs.push({value: w.haze + "%", label: "Haze setting (approx.)"});
  openCard("<p class='kicker'>Recent sky · " + esc(readableDate(src.date)) + "</p><h2>" + esc(w.place) + "</h2>" +
    "<p class='sum'>" + esc(w.line) + "</p>" + translationHtml(w.translation) +
    figuresHtml(figs) +
    "<p class='note'>Sun height is calculated for local noon. No clock time was reported.</p>" +
    "<p class='note approx'>" + SKY_COLOR_NOTE + " Haze is also approximate.</p>" +
    sourcesHtml([{title: src.title, url: src.url}]) +
    "<div class='saved'><button type='button' class='chip' id='backWeek'>Back to December 20–29, 2026</button></div>", "week");
  statusEl.textContent = w.place + " · " + readableDate(src.date);
}

/* ---------- tabs and card clicks ---------- */
function syncTabs(){
  $("evidenceBtn").setAttribute("aria-pressed", String(!card.hidden && cardMode === "evidence"));
  $("claimBtn").setAttribute("aria-pressed", String(!card.hidden && cardMode === "claim"));
  $("weekBtn").setAttribute("aria-pressed", String(!card.hidden && cardMode === "week"));
}
$("evidenceBtn").addEventListener("click", () => {
  if (!card.hidden && cardMode === "evidence") { closeCard(); return; }
  if (current) openCard(evidenceHtml(current), "evidence");
  else selectTimeline(selectedTl < 0 ? timeline.findIndex(e => e.date === "2023-06-07") : selectedTl);
});
$("claimBtn").addEventListener("click", () => {
  if (!card.hidden && cardMode === "claim") { closeCard(); return; }
  showClaimPicker();
});
$("weekBtn").addEventListener("click", () => {
  if (!card.hidden && cardMode === "week") { closeCard(); return; }
  showWeek();
});
card.addEventListener("submit", (e) => {
  if (e.target.id === "claimForm") { e.preventDefault(); checkClaim($("claimInput").value); }
});
card.addEventListener("click", (e) => {
  const ex = e.target.closest("[data-ex]");
  if (ex) { markTimeline(-1); showEvidence(exampleView(examples[Number(ex.dataset.ex)]), "evidence"); }
  const pick = e.target.closest("[data-tlpick]");
  if (pick) selectTimeline(Number(pick.dataset.tlpick));
  const c = e.target.closest("[data-claim]");
  if (c) showClaim(Number(c.dataset.claim));
  const w = e.target.closest("[data-week]");
  if (w) showWeekItem(Number(w.dataset.week));
  if (e.target.id === "backWeek") showWeek();
});

/* ---------- controls ---------- */
function setControls(open){
  panel.classList.toggle("v2-open", open);
  panel.classList.toggle("collapsed", false);
  chip.setAttribute("aria-expanded", String(open));
  chip.textContent = open ? "Hide controls" : "Controls";
  relayout();
}
const metrics = document.querySelector(".metrics");
if (metrics && !panel.querySelector(".metrics-copy")) {
  const copy = metrics.cloneNode(true);
  copy.classList.add("metrics-copy");
  copy.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
  const sec = document.createElement("section");
  sec.innerHTML = "<h3>Readings</h3>";
  sec.appendChild(copy);
  $("panelBody").prepend(sec);
  const sync = () => {
    const src = metrics.querySelectorAll("b"), dst = copy.querySelectorAll("b");
    src.forEach((b, i) => { if (dst[i]) { dst[i].innerHTML = b.innerHTML; dst[i].setAttribute("style", b.getAttribute("style") || ""); } });
  };
  new MutationObserver(sync).observe(metrics, {subtree: true, childList: true, characterData: true, attributes: true});
  sync();
}
chip.addEventListener("click", () => setControls(!panel.classList.contains("v2-open")));
setControls(false);

/* ---------- layout ---------- */
window.__skyFrame = (w, h, controlsOpen) => {
  const mobile = w <= 700;
  const barTop = bar.getBoundingClientRect().top;
  const nav = document.querySelector(".hud");
  const navBottom = nav ? nav.getBoundingClientRect().bottom : 12;
  let left = 12, right = w - 12, top = Math.max(12, navBottom + 8), bottom = barTop - 10;
  if (!card.hidden) {
    const c = card.getBoundingClientRect();
    if (mobile) top = Math.max(top, c.bottom + 8);
    else left = Math.max(left, c.right + 12);
  }
  if (controlsOpen) {
    const p = panel.getBoundingClientRect();
    if (mobile) top = Math.max(top, p.bottom + 8);
    else right = Math.min(right, p.left - 12);
  }
  if (bottom - top < 120) bottom = top + 120;
  if (right - left < 120) right = left + 120;
  return {left, right, top, bottom};
};
function relayout(){
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}
function placeCard(){
  const b = bar.getBoundingClientRect();
  if (innerWidth <= 700) {
    const nav = document.querySelector(".hud");
    const navBottom = nav ? nav.getBoundingClientRect().bottom : 8;
    card.style.left = "8px";
    card.style.right = "8px";
    card.style.width = "auto";
    card.style.top = Math.round(navBottom + 8) + "px";
    card.style.bottom = "auto";
    card.style.maxHeight = Math.round(innerHeight * 0.38) + "px";
  } else {
    const width = innerWidth >= 1380 ? 360 : 348;
    card.style.left = Math.max(12, b.left) + "px";
    card.style.right = "auto";
    card.style.width = width + "px";
    card.style.top = "auto";
    const nav = document.querySelector(".hud");
    const navBottom = nav ? nav.getBoundingClientRect().bottom : 12;
    card.style.bottom = (innerHeight - b.top + 12) + "px";
    card.style.maxHeight = Math.max(180, b.top - navBottom - 16) + "px";
  }
}
window.addEventListener("resize", placeCard);
placeCard();

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (!card.hidden) closeCard(); if (panel.classList.contains("v2-open")) setControls(false); }
  if (e.target.matches("input, textarea")) return;
  if (e.key === "ArrowRight") selectTimeline((selectedTl < 0 ? -1 : selectedTl) + 1);
  if (e.key === "ArrowLeft") selectTimeline((selectedTl < 0 ? timeline.length : selectedTl) - 1);
});

buildTimeline();
window.addEventListener("resize", () => spreadMarkers());
window.addEventListener("resize", () => { /* year labels depend on width only a little */ });
const startIdx = timeline.findIndex(e => e.date === "2023-06-07" && /New York/.test(e.shortPlace || ""));
markTimeline(startIdx);
instantSky = true;
current = exampleView(examples[0]);
instantSky = false;
showEvidence(current, "evidence");
statusEl.textContent = current.label;
// The lab finishes its own startup after this module, so apply the opening sky again once it has settled.
setTimeout(() => {
  if (demoRunning || (cardMode && cardMode !== "evidence")) return;
  instantSky = true;
  current = exampleView(examples[0]);
  instantSky = false;
  if (!cardMode) showEvidence(current, "evidence");
}, 700);
await refreshLive();
setTimeout(relayout, 300);

/* ---------- guided demo ---------- */
const playDemo = $("playDemo");
const stopDemo = $("stopDemo");
const demoHud = $("demoHud");
const demoCaption = $("demoCaption");
let demoTimer = 0;
var demoRunning = false;
let demoIgnore = false;

function timelineIndex(date, place){
  return timeline.findIndex(e => e.date === date && new RegExp(place, "i").test((e.shortPlace || "") + " " + (e.place || "")));
}

const DEMO_STEPS = [
  {caption: "Search a saved sky: New York, June 7 2023.", run: () => { $("skyQuery").value = "New York, June 7 2023"; return runSearch("New York, June 7 2023"); }},
  {caption: "Timeline: London, April 21 2010, a clear blue sky.", run: () => selectTimeline(timelineIndex("2010-04-21", "London"))},
  {caption: "Timeline: Sydney, September 23 2009, red dust.", run: () => selectTimeline(timelineIndex("2009-09-23", "Sydney"))},
  {caption: "Timeline: Queensland coast, January 17 2022, volcanic sunrise.", run: () => selectTimeline(timelineIndex("2022-01-17", "Queensland"))},
  {caption: "Check a saved claim about the New York smoke sky.", run: () => showClaim(0)},
  {caption: "A saved report from December 25, 2026.", run: () => showWeekItem(0)},
];

function setDemoUi(on){
  demoHud.hidden = !on;
  playDemo.hidden = on;
  playDemo.setAttribute("aria-pressed", String(on));
}

function stopGuidedDemo(){
  demoRunning = false;
  clearTimeout(demoTimer);
  demoTimer = 0;
  setDemoUi(false);
  demoCaption.textContent = "";
}

async function runDemoStep(index){
  if (!demoRunning) return;
  if (index >= DEMO_STEPS.length) { stopGuidedDemo(); return; }
  const step = DEMO_STEPS[index];
  demoCaption.textContent = step.caption;
  demoIgnore = true;
  try { await step.run(); } catch {}
  demoIgnore = false;
  demoTimer = setTimeout(() => runDemoStep(index + 1), 4200);
}

function startGuidedDemo(){
  stopGuidedDemo();
  demoRunning = true;
  setDemoUi(true);
  runDemoStep(0);
}

playDemo?.addEventListener("click", startGuidedDemo);
stopDemo?.addEventListener("click", stopGuidedDemo);
document.addEventListener("pointerdown", (e) => {
  if (!demoRunning || demoIgnore) return;
  if (e.target.closest("#stopDemo, #demoHud, #playDemo")) return;
  stopGuidedDemo();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && demoRunning) stopGuidedDemo();
});

if (new URLSearchParams(location.search).get("demo") === "1") {
  setTimeout(startGuidedDemo, 900);
}
