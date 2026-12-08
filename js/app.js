import { WARS } from "./data.js?v=5";
import {
  DAY,
  SPEEDS,
  expand,
  idxAt,
  viewWindow,
  geometry,
  buildPath,
  visibleMarkers,
  visibleTicks,
  timeFromPointer,
  statusText,
  fmtDate,
  fmtP,
  cents,
  move,
} from "./model.js?v=5";

const SVGNS = "http://www.w3.org/2000/svg";
const INITIAL = Math.max(0, WARS.findIndex((w) => w.id === "civilwar"));

const state = {
  wi: INITIAL,
  now: 0,
  playing: false,
  dur: 30,
  range: "All",
  hoverT: null,
  hoverSnap: null,
  pinT: null,
  pinSnap: null,
  hl: null,
  W: 900,
};

let raf = 0;
const seriesCache = new Map();

const $ = (id) => document.getElementById(id);

function bind(el, type, fn) {
  if (el) el.addEventListener(type, fn);
}

function setText(el, value) {
  if (el) el.textContent = value;
}

function child(parent, selector) {
  return parent ? parent.querySelector(selector) : null;
}

const els = {
  select: $("war-select"),
  prev: $("prev-war"),
  next: $("next-war"),
  cat: $("cat"),
  question: $("question"),
  markA: $("mark-a"),
  markB: $("mark-b"),
  markC: $("mark-c"),
  legend: $("legend"),
  box: $("chart-box"),
  svg: $("chart"),
  tip: $("tooltip"),
  cursor: $("cursor-date"),
  ranges: $("ranges"),
  play: $("play"),
  scrub: $("scrub"),
  speeds: $("speeds"),
  status: $("status"),
  kicker: $("event-kicker"),
  unpin: $("unpin"),
  eventText: $("event-text"),
  deltas: $("event-deltas"),
  rows: $("rows"),
  rules: $("rules"),
};

function seriesOf(war) {
  let pts = seriesCache.get(war.id);
  if (!pts) {
    pts = expand(war);
    seriesCache.set(war.id, pts);
  }
  return pts;
}

function cssColor(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

const FALLBACK_COLORS = ["#5AA9F6", "#F5A524", "#A3ABBA"];

function sideColors(war) {
  const assigned = war.c || [];
  return war.o.map((_, i) => assigned[i] || FALLBACK_COLORS[Math.min(i, FALLBACK_COLORS.length - 1)]);
}

function svgEl(name, attrs, parent) {
  const node = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

function startLoop() {
  stopLoop();
  let last = performance.now();
  const tick = (ts) => {
    if (!state.playing) return;
    const dt = Math.min(100, ts - last);
    last = ts;
    const pts = seriesOf(WARS[state.wi]);
    const end = pts[pts.length - 1].t;
    const span = Math.max(DAY, end - pts[0].t);
    state.now = Math.min(end, state.now + (span * dt) / (state.dur * 1000));
    if (state.now >= end) {
      state.playing = false;
      state.now = end;
      raf = 0;
      render();
      return;
    }
    render();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

function selectWar(i, opts = {}) {
  const n = WARS.length;
  state.wi = ((i % n) + n) % n;
  const pts = seriesOf(WARS[state.wi]);
  state.now = pts[pts.length - 1].t;
  state.playing = false;
  stopLoop();
  state.range = "All";
  state.hoverT = null;
  state.hoverSnap = null;
  state.pinT = null;
  state.pinSnap = null;
  state.hl = null;
  render();
  const market = document.getElementById("market");
  if (opts.scroll && market) market.scrollIntoView({ behavior: "smooth", block: "start" });
}

function togglePlay() {
  const pts = seriesOf(WARS[state.wi]);
  const start = pts[0].t;
  const end = pts[pts.length - 1].t;
  if (state.playing) {
    state.playing = false;
    stopLoop();
    render();
    return;
  }
  state.pinT = null;
  state.pinSnap = null;
  state.hoverT = null;
  state.hoverSnap = null;
  if (state.now >= end) state.now = start;
  state.playing = true;
  startLoop();
  render();
}

function layoutOf() {
  const war = WARS[state.wi];
  const pts = seriesOf(war);
  const win = viewWindow(pts, state.now, state.range);
  const geo = geometry(state.W);
  const x = geo.xOf(win.d0, win.d1);
  const y = geo.yOf;
  const T = Math.min(state.now, state.hoverT ?? state.pinT ?? state.now);
  const ei = idxAt(pts, T);
  const showCross = state.hoverT !== null || state.pinT !== null;
  const snapI = state.hoverT !== null ? state.hoverSnap : (state.pinT !== null ? state.pinSnap : null);
  const snapText = snapI != null && pts[snapI] ? pts[snapI].text : null;
  return { war, pts, ...win, ...geo, x, y, T, ei, ev: pts[ei], prev: ei > 0 ? pts[ei - 1] : null, showCross, snapText };
}

function pointerSample(e) {
  return { x: e.clientX, y: e.clientY, pointerType: e.pointerType || "mouse", buttons: e.buttons };
}

function timeAt(sample, L) {
  if (!els.svg) return null;
  const rect = els.svg.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const px = (sample.x - rect.left) * (L.W / rect.width);
  const py = (sample.y - rect.top) * (L.H / rect.height);
  const markers = visibleMarkers(L.pts, L.d0, L.visEnd);
  return timeFromPointer({
    px, py,
    d0: L.d0, d1: L.d1, visEnd: L.visEnd,
    padL: L.padL, pw: L.pw, axisY: L.axisY,
    markers, x: L.x,
  });
}

function applyHit(sample, hit) {
  if (sample.pointerType === "mouse") {
    state.hoverT = hit.t;
    state.hoverSnap = hit.snapped ? hit.i : null;
    return;
  }
  if (!sample.buttons && sample.kind !== "down") return;
  state.hoverT = null;
  state.hoverSnap = null;
  if (hit.snapped) {
    state.pinT = hit.t;
    state.pinSnap = hit.i;
  } else {
    state.pinT = null;
    state.pinSnap = null;
  }
}

function onPointerMove(sample) {
  const L = layoutOf();
  const hit = timeAt(sample, L);
  if (!hit) return;
  if (sample.pointerType === "mouse") {
    state.hoverT = hit.t;
    state.hoverSnap = hit.snapped ? hit.i : null;
  } else if (sample.buttons) {
    applyHit(sample, hit);
  } else return;
  render();
}

function onPointerDown(sample) {
  const L = layoutOf();
  const hit = timeAt(sample, L);
  if (!hit) return;
  state.playing = false;
  stopLoop();
  if (sample.pointerType !== "mouse") {
    applyHit({ ...sample, kind: "down", buttons: 1 }, hit);
  } else {
    state.pinT = hit.t;
    state.pinSnap = hit.snapped ? hit.i : null;
  }
  render();
}

function ensureLegend(war, colors) {
  if (!els.legend) return;
  if (els.legend.dataset.war === war.id) return;
  els.legend.dataset.war = war.id;
  els.legend.replaceChildren();
  war.o.forEach((name, i) => {
    const item = document.createElement("span");
    item.className = "legend-item";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.background = colors[i];
    dot.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = name;
    const pct = document.createElement("b");
    pct.className = "legend-pct";
    item.append(dot, label, pct);
    els.legend.appendChild(item);
  });
}

function ensureRanges(labels) {
  if (!els.ranges) return;
  const key = labels.join("|");
  if (els.ranges.dataset.key === key) return;
  els.ranges.dataset.key = key;
  els.ranges.replaceChildren();
  for (const label of labels) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      state.range = label;
      render();
    });
    els.ranges.appendChild(btn);
  }
}

function ensureRows(war, colors) {
  if (!els.rows) return;
  if (els.rows.dataset.war === war.id) return;
  els.rows.dataset.war = war.id;
  els.rows.replaceChildren();
  war.o.forEach((name, i) => {
    const row = document.createElement("div");
    row.className = "outcome";
    row.addEventListener("mouseenter", () => { state.hl = i; render(); });
    row.addEventListener("mouseleave", () => { state.hl = null; render(); });

    const nameEl = document.createElement("div");
    nameEl.className = "outcome-name";
    const dot = document.createElement("i");
    dot.className = "dot lg";
    dot.style.background = colors[i];
    dot.setAttribute("aria-hidden", "true");
    const nameText = document.createElement("span");
    nameText.textContent = name;
    nameEl.append(dot, nameText);

    const price = document.createElement("div");
    price.className = "outcome-price";
    const big = document.createElement("span");
    big.className = "big";
    const delta = document.createElement("span");
    delta.className = "delta";
    price.append(big, delta);

    const quotes = document.createElement("div");
    quotes.className = "quotes";
    quotes.title = "Theoretical market: no trading";
    const yes = document.createElement("span");
    yes.className = "quote yes";
    const no = document.createElement("span");
    no.className = "quote no";
    quotes.append(yes, no);

    row.append(nameEl, price, quotes);
    els.rows.appendChild(row);
  });
}

function ensureDeltas(war, colors) {
  if (!els.deltas) return;
  if (els.deltas.dataset.war === war.id) return;
  els.deltas.dataset.war = war.id;
  els.deltas.replaceChildren();
  war.o.forEach((name, i) => {
    const item = document.createElement("span");
    item.className = "delta-item";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.background = colors[i];
    dot.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    item.append(dot, document.createTextNode(name + " "), text);
    els.deltas.appendChild(item);
  });
}

function renderChart(L, colors) {
  const { svg } = els;
  if (!svg) return;
  svg.setAttribute("viewBox", "0 0 " + L.W + " " + L.H);
  svg.style.height = L.H + "px";
  svg.setAttribute("aria-label", L.war.q + ". Estimated probability chart. Illustrative, not a real market.");
  svg.replaceChildren();

  const grid = cssColor("--grid", "#2C3442");
  const sub = cssColor("--sub", "#8E98A9");
  const text = cssColor("--text", "#E8ECF2");
  const panel = cssColor("--panel", "#12171F");

  for (const g of [0, 20, 40, 60, 80, 100]) {
    svgEl("line", {
      x1: L.padL, x2: L.W - L.padR, y1: L.y(g), y2: L.y(g),
      stroke: grid, "stroke-dasharray": "1 4",
    }, svg);
    const label = svgEl("text", {
      x: L.W - L.padR + 8, y: L.y(g) + 4, "font-size": 11, fill: sub,
    }, svg);
    label.textContent = g + "%";
  }

  const ticks = visibleTicks(L.d0, L.d1, L.x, L.padL, L.padR, L.W, L.narrow);
  for (const k of ticks) {
    const node = svgEl("text", {
      x: L.x(k.t), y: L.H - 6, "font-size": 11, fill: sub, "text-anchor": "middle",
    }, svg);
    node.textContent = k.label;
  }

  L.war.o.forEach((_, i) => {
    const path = buildPath(L.pts, i, L.d0, L.visEnd, L.x, L.y);
    const g = svgEl("g", { opacity: state.hl === null || state.hl === i ? 1 : 0.25 }, svg);
    svgEl("path", {
      d: path.d, fill: "none", stroke: colors[i],
      "stroke-width": state.hl === i ? 2.6 : 1.8, "stroke-linejoin": "round",
    }, g);
    const ex = L.x(L.visEnd);
    const ey = L.y(path.v);
    svgEl("circle", { cx: ex, cy: ey, r: 7, fill: colors[i], opacity: 0.22 }, g);
    svgEl("circle", { cx: ex, cy: ey, r: 3.6, fill: colors[i] }, g);
  });

  const markers = visibleMarkers(L.pts, L.d0, L.visEnd);
  for (const m of markers) {
    const on = m.i === L.ei;
    svgEl("circle", {
      class: "marker",
      cx: L.x(m.t), cy: L.axisY, r: on ? 5 : 3.8,
      fill: on ? text : panel,
      stroke: on ? text : sub,
      "stroke-width": 1.4,
    }, svg);
  }

  if (L.showCross) {
    const cross = svgEl("g", { "pointer-events": "none" }, svg);
    const hx = L.x(L.T);
    svgEl("line", {
      x1: hx, x2: hx, y1: L.padT, y2: L.axisY,
      stroke: sub, "stroke-dasharray": "3 3",
    }, cross);
    L.ev.v.forEach((v, i) => {
      svgEl("circle", {
        cx: hx, cy: L.y(v), r: 4, fill: colors[i], stroke: panel, "stroke-width": 1.5,
      }, cross);
    });
  }
}

function renderTooltip(L) {
  const tip = els.tip;
  if (!tip) return;
  if (!L.showCross) {
    tip.hidden = true;
    tip.replaceChildren();
    return;
  }
  tip.hidden = false;
  tip.replaceChildren();
  if (L.snapText) {
    const title = document.createElement("div");
    title.className = "tip-title";
    title.textContent = L.snapText;
    tip.appendChild(title);
  }
  const date = document.createElement("div");
  date.className = "tip-date";
  date.textContent = fmtDate(L.T);
  tip.appendChild(date);
  const colors = sideColors(L.war);
  L.war.o.forEach((name, i) => {
    const row = document.createElement("div");
    row.className = "tip-row";
    const left = document.createElement("span");
    left.className = "tip-name";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.background = colors[i];
    const nm = document.createElement("span");
    nm.textContent = name;
    left.append(dot, nm);
    const pct = document.createElement("b");
    pct.className = "tip-pct";
    pct.textContent = fmtP(L.ev.v[i]);
    row.append(left, pct);
    tip.appendChild(row);
  });

  const boxW = (els.box && els.box.clientWidth) || L.W;
  const margin = 8;
  const maxW = Math.max(120, Math.min(280, boxW - margin * 2));
  tip.style.maxWidth = maxW + "px";
  const scale = boxW / L.W;
  const px = L.x(L.T) * scale;
  const tipW = Math.min(tip.offsetWidth || 180, maxW);
  let left = px > boxW * 0.55 ? px - tipW - 10 : px + 10;
  left = Math.max(margin, Math.min(left, boxW - tipW - margin));
  tip.style.right = "auto";
  tip.style.left = left + "px";
}

function renderMark(count, colors) {
  if (els.markA) els.markA.setAttribute("fill", colors[0]);
  if (els.markB) els.markB.setAttribute("fill", colors[1]);
  if (!els.markC) return;
  els.markC.setAttribute("fill", colors[2] || colors[1]);
  els.markC.style.display = count > 2 ? "" : "none";
}

function render() {
  const L = layoutOf();
  const { war } = L;
  const colors = sideColors(war);

  if (els.select) {
    if (els.select.value !== war.id) els.select.value = war.id;
    els.select.title = war.span + " · " + war.name;
  }
  if (els.cat) {
    els.cat.replaceChildren(document.createTextNode("Wars · " + war.cat + " · "));
    const years = document.createElement("span");
    years.className = "years";
    years.textContent = war.span;
    els.cat.appendChild(years);
  }
  setText(els.question, war.q);
  renderMark(war.o.length, colors);

  ensureLegend(war, colors);
  if (els.legend) [...els.legend.children].forEach((item, i) => {
    const dot = child(item, ".dot");
    const pct = child(item, ".legend-pct");
    if (dot) dot.style.background = colors[i];
    if (pct) pct.style.color = colors[i];
    setText(pct, fmtP(L.ev.v[i]));
  });

  renderChart(L, colors);
  renderTooltip(L);

  setText(child(els.cursor, "span"), fmtDate(L.T));
  const labels = [...L.ranges.map((r) => r[0]), "All"];
  ensureRanges(labels);
  if (els.ranges) [...els.ranges.children].forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.textContent === state.range));
  });

  if (els.play) {
    els.play.setAttribute("aria-label", state.playing ? "Pause" : "Play");
    els.play.replaceChildren();
    if (state.playing) {
      const pause = svgEl("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" }, els.play);
      svgEl("rect", { x: 2, y: 1, width: 3.5, height: 12, fill: "currentColor" }, pause);
      svgEl("rect", { x: 8.5, y: 1, width: 3.5, height: 12, fill: "currentColor" }, pause);
    } else {
      const play = svgEl("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" }, els.play);
      svgEl("path", { d: "M3 1.5L12.5 7L3 12.5Z", fill: "currentColor" }, play);
    }
  }

  if (els.scrub) {
    els.scrub.min = String(L.start);
    els.scrub.max = String(L.end);
    els.scrub.step = String(Math.max(1, Math.round(L.span / 1000)));
    if (document.activeElement !== els.scrub) els.scrub.value = String(state.now);
    els.scrub.setAttribute("aria-valuetext", fmtDate(state.now));
  }

  if (els.speeds) [...els.speeds.querySelectorAll("button")].forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.dur) === state.dur));
  });

  const resolved = !war.ongoing && state.now >= L.end;
  setText(els.status, statusText(war, state.now, L.end, state.playing));
  if (els.status) els.status.classList.toggle("resolved", resolved);

  const crossLabel = L.showCross ? "Development as of this date" : "Latest development";
  setText(els.kicker, crossLabel + " · " + fmtDate(L.ev.t));
  if (els.unpin) els.unpin.hidden = state.pinT === null;
  setText(els.eventText, L.ev.text);
  if (els.eventText) els.eventText.setAttribute("aria-live", state.playing ? "off" : "polite");

  ensureDeltas(war, colors);
  if (els.deltas) [...els.deltas.children].forEach((item, i) => {
    const dot = child(item, ".dot");
    if (dot) dot.style.background = colors[i];
    const before = L.prev ? L.prev.v[i] : null;
    const after = L.ev.v[i];
    const dd = move(before, after);
    const text = child(item, "span");
    if (!text) return;
    text.replaceChildren();
    const strong = document.createElement("b");
    strong.textContent = before === null ? "opens at " + fmtP(after) : fmtP(before) + " → " + fmtP(after);
    text.append(strong);
    if (dd !== 0) {
      const arrow = document.createElement("span");
      arrow.className = dd > 0 ? "up" : "down";
      arrow.textContent = (dd > 0 ? "▲" : "▼") + Math.abs(dd);
      text.append(document.createTextNode(" "), arrow);
    }
  });

  ensureRows(war, colors);
  if (els.rows) [...els.rows.children].forEach((row, i) => {
    const dot = child(row, ".dot");
    if (dot) dot.style.background = colors[i];
    const v = L.ev.v[i];
    const dd = L.prev ? move(L.prev.v[i], v) : 0;
    const c = cents(v);
    const big = child(row, ".big");
    if (big) big.style.color = colors[i];
    setText(big, fmtP(v));
    const delta = child(row, ".delta");
    if (delta) {
      delta.textContent = dd !== 0 ? (dd > 0 ? "▲ " : "▼ ") + Math.abs(dd) + "%" : "";
      delta.className = "delta" + (dd > 0 ? " up" : dd < 0 ? " down" : "");
    }
    setText(child(row, ".quote.yes"), "Yes " + c.yes + "¢");
    setText(child(row, ".quote.no"), "No " + c.no + "¢");
  });

  setText(els.rules, war.r);
}

function buildChrome() {
  if (!els.select || !els.speeds) return;
  for (const w of WARS) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = w.span + " · " + w.name;
    els.select.appendChild(opt);
  }

  for (const [label, dur] of SPEEDS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.dataset.dur = String(dur);
    btn.addEventListener("click", () => {
      state.dur = dur;
      render();
    });
    els.speeds.appendChild(btn);
  }
}

function init() {
  if (WARS.length !== 21 || WARS[state.wi].id !== "civilwar") {
    throw new Error("War catalog is incomplete");
  }
  buildChrome();
  state.now = seriesOf(WARS[state.wi])[seriesOf(WARS[state.wi]).length - 1].t;

  bind(els.prev, "click", () => selectWar(state.wi - 1));
  bind(els.next, "click", () => selectWar(state.wi + 1));
  bind(els.select, "change", () => {
    const i = WARS.findIndex((w) => w.id === els.select.value);
    if (i >= 0) selectWar(i);
  });
  bind(els.play, "click", togglePlay);
  bind(els.scrub, "input", () => {
    state.playing = false;
    stopLoop();
    state.pinT = null;
    state.pinSnap = null;
    state.hoverT = null;
    state.hoverSnap = null;
    state.now = Number(els.scrub.value);
    render();
  });
  bind(els.unpin, "click", () => {
    state.pinT = null;
    state.pinSnap = null;
    render();
  });
  bind(els.svg, "pointermove", (e) => onPointerMove(pointerSample(e)));
  bind(els.svg, "pointerdown", (e) => onPointerDown(pointerSample(e)));
  bind(els.svg, "pointerleave", (e) => {
    if ((e.pointerType || "mouse") !== "mouse") return;
    if (state.hoverT === null) return;
    state.hoverT = null;
    state.hoverSnap = null;
    render();
  });
  document.addEventListener("pointerdown", (e) => {
    if ((e.pointerType || "mouse") === "mouse") return;
    if (els.svg && (e.target === els.svg || els.svg.contains(e.target))) return;
    if (state.pinT === null && state.hoverT === null) return;
    state.pinT = null;
    state.pinSnap = null;
    state.hoverT = null;
    state.hoverSnap = null;
    render();
  }, true);

  const box = els.box;
  const measure = () => {
    const w = Math.max(280, Math.round(box.clientWidth || 0));
    if (!w || w === state.W) return;
    state.W = w;
    render();
  };
  state.W = Math.max(280, Math.round(box.clientWidth || 900));
  render();
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(measure);
    ro.observe(box);
  } else {
    window.addEventListener("resize", measure);
  }
}

init();
