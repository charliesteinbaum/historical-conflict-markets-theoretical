import { WARS } from "./data.js";
import {
  DAY,
  SPEEDS,
  expand,
  idxAt,
  winner,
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
} from "./model.js";

const SVGNS = "http://www.w3.org/2000/svg";
const INITIAL = Math.max(0, WARS.findIndex((w) => w.id === "civilwar"));

const state = {
  wi: INITIAL,
  now: 0,
  playing: false,
  dur: 30,
  range: "All",
  hoverT: null,
  pinT: null,
  hl: null,
  W: 900,
};

let raf = 0;
const seriesCache = new Map();

const $ = (id) => document.getElementById(id);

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
  tableBody: document.querySelector("#market-table tbody"),
  theme: $("theme-toggle"),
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

function palette() {
  return [cssColor("--s0", "#5AA9F6"), cssColor("--s1", "#F5A524"), cssColor("--s2", "#A3ABBA")];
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
  state.pinT = null;
  state.hl = null;
  render();
  if (opts.scroll) document.getElementById("market").scrollIntoView({ behavior: "smooth", block: "start" });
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
  state.hoverT = null;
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
  return { war, pts, ...win, ...geo, x, y, T, ei, ev: pts[ei], prev: ei > 0 ? pts[ei - 1] : null, showCross };
}

function pointerSample(e) {
  return { x: e.clientX, y: e.clientY, pointerType: e.pointerType || "mouse", buttons: e.buttons };
}

function timeAt(sample, L) {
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

function onPointerMove(sample) {
  const L = layoutOf();
  const t = timeAt(sample, L);
  if (t === null) return;
  if (sample.pointerType === "mouse") state.hoverT = t;
  else if (sample.buttons) state.pinT = t;
  else return;
  render();
}

function onPointerDown(sample) {
  const L = layoutOf();
  const t = timeAt(sample, L);
  if (t === null) return;
  state.playing = false;
  stopLoop();
  state.pinT = t;
  if (sample.pointerType !== "mouse") state.hoverT = null;
  render();
}

function ensureLegend(war, colors) {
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
  if (!L.showCross) {
    tip.hidden = true;
    tip.replaceChildren();
    return;
  }
  tip.hidden = false;
  tip.replaceChildren();
  const date = document.createElement("div");
  date.className = "tip-date";
  date.textContent = fmtDate(L.T);
  tip.appendChild(date);
  const colors = palette();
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

  const boxW = els.box.clientWidth || L.W;
  const scale = boxW / L.W;
  const px = L.x(L.T) * scale;
  const tipW = tip.offsetWidth || 180;
  const tipLeft = px > boxW * 0.6;
  if (tipLeft) {
    tip.style.left = "auto";
    tip.style.right = Math.max(8, boxW - px + 10) + "px";
  } else {
    tip.style.right = "auto";
    tip.style.left = Math.max(8, Math.min(px + 10, boxW - tipW - 8)) + "px";
  }
}

function renderMark(count, colors) {
  els.markA.setAttribute("fill", colors[0]);
  els.markB.setAttribute("fill", colors[1]);
  els.markC.setAttribute("fill", colors[2] || colors[1]);
  els.markC.style.display = count > 2 ? "" : "none";
}

function render() {
  const L = layoutOf();
  const colors = palette();
  const { war } = L;

  if (els.select.value !== war.id) els.select.value = war.id;
  els.select.title = war.span + " · " + war.name;
  els.cat.replaceChildren(document.createTextNode("Wars · " + war.cat + " · "));
  const years = document.createElement("span");
  years.className = "years";
  years.textContent = war.span;
  els.cat.appendChild(years);
  els.question.textContent = war.q;
  renderMark(war.o.length, colors);

  ensureLegend(war, colors);
  [...els.legend.children].forEach((item, i) => {
    item.querySelector(".dot").style.background = colors[i];
    item.querySelector(".legend-pct").textContent = fmtP(L.ev.v[i]);
  });

  renderChart(L, colors);
  renderTooltip(L);

  els.cursor.querySelector("span").textContent = fmtDate(L.T);
  const labels = [...L.ranges.map((r) => r[0]), "All"];
  ensureRanges(labels);
  [...els.ranges.children].forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.textContent === state.range));
  });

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

  els.scrub.min = String(L.start);
  els.scrub.max = String(L.end);
  els.scrub.step = String(Math.max(1, Math.round(L.span / 1000)));
  if (document.activeElement !== els.scrub) els.scrub.value = String(state.now);
  els.scrub.setAttribute("aria-valuetext", fmtDate(state.now));

  [...els.speeds.querySelectorAll("button")].forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.dur) === state.dur));
  });

  const resolved = !war.ongoing && state.now >= L.end;
  els.status.textContent = statusText(war, state.now, L.end, state.playing);
  els.status.classList.toggle("resolved", resolved);

  const crossLabel = L.showCross ? "Development as of this date" : "Latest development";
  els.kicker.textContent = crossLabel + " · " + fmtDate(L.ev.t);
  els.unpin.hidden = state.pinT === null;
  els.eventText.textContent = L.ev.text;
  els.eventText.setAttribute("aria-live", state.playing ? "off" : "polite");

  ensureDeltas(war, colors);
  [...els.deltas.children].forEach((item, i) => {
    item.querySelector(".dot").style.background = colors[i];
    const before = L.prev ? L.prev.v[i] : null;
    const after = L.ev.v[i];
    const dd = move(before, after);
    const text = item.querySelector("span");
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
  [...els.rows.children].forEach((row, i) => {
    row.querySelector(".dot").style.background = colors[i];
    const v = L.ev.v[i];
    const dd = L.prev ? move(L.prev.v[i], v) : 0;
    const c = cents(v);
    row.querySelector(".big").textContent = fmtP(v);
    const delta = row.querySelector(".delta");
    delta.textContent = dd !== 0 ? (dd > 0 ? "▲ " : "▼ ") + Math.abs(dd) + "%" : "";
    delta.className = "delta" + (dd > 0 ? " up" : dd < 0 ? " down" : "");
    row.querySelector(".quote.yes").textContent = "Yes " + c.yes + "¢";
    row.querySelector(".quote.no").textContent = "No " + c.no + "¢";
  });

  els.rules.textContent = war.r;

  [...els.tableBody.children].forEach((tr, i) => {
    const on = i === state.wi;
    if (on) tr.setAttribute("aria-current", "true");
    else tr.removeAttribute("aria-current");
  });
}

function buildChrome() {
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

  for (const [i, w] of WARS.entries()) {
    const tr = document.createElement("tr");
    tr.tabIndex = 0;
    const cells = [w.name, w.span, w.o.join(" · "), w.ongoing ? "Ongoing" : winner(w)];
    cells.forEach((value, col) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (col === 3) {
        td.className = "result" + (w.ongoing ? " ongoing" : "");
      }
      tr.appendChild(td);
    });
    const open = () => selectWar(i, { scroll: true });
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    els.tableBody.appendChild(tr);
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("hcm-theme", theme); } catch { /* private mode */ }
  const light = theme === "light";
  els.theme.setAttribute("aria-pressed", String(light));
  els.theme.textContent = light ? "Dark mode" : "Light mode";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = light ? "#f3f5f8" : "#0a0e14";
}

function init() {
  if (WARS.length !== 21 || WARS[state.wi].id !== "civilwar") {
    throw new Error("War catalog is incomplete");
  }
  buildChrome();
  state.now = seriesOf(WARS[state.wi])[seriesOf(WARS[state.wi]).length - 1].t;

  els.prev.addEventListener("click", () => selectWar(state.wi - 1));
  els.next.addEventListener("click", () => selectWar(state.wi + 1));
  els.select.addEventListener("change", () => {
    const i = WARS.findIndex((w) => w.id === els.select.value);
    if (i >= 0) selectWar(i);
  });
  els.play.addEventListener("click", togglePlay);
  els.scrub.addEventListener("input", () => {
    state.playing = false;
    stopLoop();
    state.pinT = null;
    state.hoverT = null;
    state.now = Number(els.scrub.value);
    render();
  });
  els.unpin.addEventListener("click", () => {
    state.pinT = null;
    render();
  });
  els.svg.addEventListener("pointermove", (e) => onPointerMove(pointerSample(e)));
  els.svg.addEventListener("pointerdown", (e) => onPointerDown(pointerSample(e)));
  els.svg.addEventListener("pointerleave", (e) => {
    if ((e.pointerType || "mouse") !== "mouse") return;
    if (state.hoverT === null) return;
    state.hoverT = null;
    render();
  });
  els.theme.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(next);
    render();
  });

  const box = els.box;
  const measure = () => {
    const w = Math.max(280, Math.round(box.clientWidth || 0));
    if (!w || w === state.W) return;
    state.W = w;
    render();
  };
  state.W = Math.max(280, Math.round(box.clientWidth || 900));
  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  render();
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(measure);
    ro.observe(box);
  } else {
    window.addEventListener("resize", measure);
  }
}

init();
