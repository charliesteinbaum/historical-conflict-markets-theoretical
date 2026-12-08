/* Pure replay math, ported from the original canvas page. */

export const DAY = 86400000;
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const RANGES = [["1W", 7], ["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["2Y", 730], ["5Y", 1826]];
export const SPEEDS = [["0.5×", 60], ["1×", 30], ["2×", 15], ["4×", 7]];

export function parseD(s) {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function fmtDate(t) {
  const d = new Date(t);
  return MON[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
}

export function fmtP(v) {
  if (v <= 0) return "0%";
  if (v < 1) return "<1%";
  if (v >= 100) return "100%";
  if (v > 99) return ">99%";
  return Math.round(v) + "%";
}

export function cents(v) {
  const yes = v > 0 && v < 1 ? "<1" : String(Math.round(v));
  const no = v > 0 && v < 1 ? ">99" : String(100 - Math.round(v));
  return { yes, no };
}

export function move(prev, next) {
  if (prev === null || prev === undefined) return 0;
  return Math.round(next) - Math.round(prev);
}

export function expand(w) {
  return w.pts.map((p) => {
    const raw = typeof p[1] === "number" ? [p[1]] : p[1];
    const s = raw.reduce((a, b) => a + b, 0);
    return { t: parseD(p[0]), v: [...raw, Math.max(0, 100 - s)], text: p[2] };
  });
}

export function idxAt(pts, t) {
  let k = 0;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].t <= t) k = i;
    else break;
  }
  return k;
}

export function winner(w) {
  const p = expand(w);
  const v = p[p.length - 1].v;
  let b = 0;
  v.forEach((x, i) => { if (x > v[b]) b = i; });
  return w.o[b];
}

export function makeTicks(a, b) {
  const out = [];
  const days = (b - a) / DAY;
  const da = new Date(a);
  if (days > 365 * 4) {
    const step = Math.max(1, Math.ceil(days / 365 / 6));
    let y = da.getUTCFullYear() + 1;
    while (y % step !== 0) y++;
    for (; Date.UTC(y, 0, 1) <= b; y += step) out.push({ t: Date.UTC(y, 0, 1), label: String(y) });
  } else if (days > 75) {
    const months = days / 30.4;
    const step = [1, 2, 3, 4, 6, 12].find((s) => months / s <= 6) ?? 12;
    let yy = da.getUTCFullYear();
    let mm = da.getUTCMonth() + 1;
    if (mm > 11) { mm = 0; yy++; }
    while (mm % step !== 0) { mm++; if (mm > 11) { mm = 0; yy++; } }
    for (let guard = 0; guard < 40; guard++) {
      const t = Date.UTC(yy, mm, 1);
      if (t > b) break;
      out.push({
        t,
        label: mm === 0 ? String(yy) : MON[mm] + (days > 300 ? " '" + String(yy).slice(2) : ""),
      });
      mm += step;
      while (mm > 11) { mm -= 12; yy++; }
    }
  } else {
    const step = Math.max(1, Math.ceil(days / 6));
    for (let t = Date.UTC(da.getUTCFullYear(), da.getUTCMonth(), da.getUTCDate() + 1); t <= b; t += step * DAY) {
      const d = new Date(t);
      out.push({ t, label: MON[d.getUTCMonth()] + " " + d.getUTCDate() });
    }
  }
  return out;
}

export function viewWindow(pts, now, rangeKey) {
  const start = pts[0].t;
  const end = pts[pts.length - 1].t;
  const span = Math.max(DAY, end - start);
  const ranges = RANGES.filter((r) => r[1] * DAY < span * 0.6).slice(-3);
  const rr = ranges.find((r) => r[0] === rangeKey);
  let d0 = start;
  let d1 = end;
  if (rr) {
    const R = rr[1] * DAY;
    d0 = Math.max(start, now - R);
    d1 = Math.min(end, d0 + R);
  }
  const visEnd = Math.min(now, d1);
  return { start, end, span, ranges, d0, d1, visEnd };
}

export function geometry(W) {
  const narrow = W < 560;
  const H = narrow ? 240 : 310;
  const padL = 6;
  const padR = 44;
  const padT = 14;
  const padB = 34;
  const pw = W - padL - padR;
  const ph = H - padT - padB;
  const axisY = padT + ph;
  const xOf = (d0, d1) => (t) => padL + (d1 === d0 ? 0 : (t - d0) / (d1 - d0)) * pw;
  const yOf = (v) => padT + (1 - v / 100) * ph;
  return { W, narrow, H, padL, padR, padT, padB, pw, ph, axisY, xOf, yOf };
}

export function buildPath(pts, seriesIndex, d0, visEnd, x, y) {
  let v = pts[idxAt(pts, d0)].v[seriesIndex];
  let d = "M" + x(d0).toFixed(1) + "," + y(v).toFixed(1);
  for (const p of pts) {
    if (p.t > d0 && p.t <= visEnd) {
      d += "H" + x(p.t).toFixed(1) + "V" + y(p.v[seriesIndex]).toFixed(1);
      v = p.v[seriesIndex];
    }
  }
  d += "H" + x(visEnd).toFixed(1);
  return { d, v };
}

export function visibleMarkers(pts, d0, visEnd) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].t >= d0 && pts[i].t <= visEnd) out.push({ t: pts[i].t, i });
  }
  return out;
}

export function visibleTicks(d0, d1, x, padL, padR, W, narrow) {
  let ticks = makeTicks(d0, d1).filter((k) => x(k.t) > padL + 14 && x(k.t) < W - padR - 14);
  if (narrow && ticks.length > 4) ticks = ticks.filter((_, i) => i % 2 === 0);
  return ticks;
}

export function timeFromPointer({ px, py, d0, d1, visEnd, padL, pw, axisY, markers, x }) {
  let t = pw === 0 || d1 === d0 ? d0 : d0 + ((px - padL) / pw) * (d1 - d0);
  t = Math.max(d0, Math.min(visEnd, t));
  const SNAP = 8;
  let best = -1;
  let bestDx = SNAP + 1;
  for (const m of markers) {
    const dx = Math.abs(x(m.t) - px);
    if (dx <= SNAP && dx < bestDx) { bestDx = dx; best = m.i; }
  }
  if (best >= 0) {
    const marker = markers.find((m) => m.i === best);
    return { t: marker.t, snapped: true, i: best };
  }
  return { t, snapped: false, i: null };
}

export function statusText(war, now, end, playing) {
  const resolved = !war.ongoing && now >= end;
  if (war.ongoing && now >= end) return "Ongoing · as of " + fmtDate(end);
  if (resolved) return "Resolved · " + winner(war);
  if (playing) return "Replaying · " + fmtDate(now);
  return "Paused at " + fmtDate(now);
}
