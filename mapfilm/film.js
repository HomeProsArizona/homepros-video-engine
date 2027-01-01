// HomePros map films — satellite map style (approved Dec 2, 2026; rules in project doc claude/map-film-style-rules.md).
// 1080×1920, 24 fps. One engine, data per film in films/<id>/ (film.json, geo.json, maps.json, align-<lang>.json).
// Query: ?f=<id>&lang=es|en&card=josh|danae
// Imagery: USGS National Map (public domain). Boundaries: U.S. Census Bureau TIGERweb.
const Q = new URLSearchParams(location.search);
const FID = Q.get('f') || 'cte01', LANG = Q.get('lang') === 'en' ? 'en' : 'es', CARD = Q.get('card') || (LANG === 'es' ? 'josh' : 'danae');
const J = async u => (await fetch(u)).json();
const FD_ = `films/${FID}/`;
const [F, GEOF, MAPS, ALL, AL, SH, CARDS] = await Promise.all([J(FD_ + 'film.json'), J(FD_ + 'geo.json'), J(FD_ + 'maps.json'), J('maps/mosaics.json'), J(FD_ + `align-${LANG}.json`), J('shared/acs21.json'), J('shared/cards.json')]);
const L = o => (o && typeof o === 'object' && !Array.isArray(o) && (o.es !== undefined || o.en !== undefined)) ? o[LANG] : o;
const HUBIMG = CARD === 'hub' ? await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('hub card')); im.src = `shared/endcard-hub-${LANG}.png`; }) : null;
const PHOTOS = await Promise.all((F.photos || []).map(ph => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok({ ...ph, im }); im.onerror = () => no(new Error('photo ' + ph.src)); im.src = FD_ + ph.src; })));
const CT = CARDS[CARD] || CARDS.josh, BROKER = CARD === 'danae' ? 'HOMEPROS ADVANTAGE' : 'HOMEPROS';
const MOS = ALL.filter(m => m.z <= 9 || MAPS.includes(m.name));
const IMG = {};
await Promise.all(MOS.map(m => new Promise((ok, no) => { const im = new Image(); im.onload = () => { IMG[m.name] = im; ok(); }; im.onerror = () => no(new Error('map ' + m.name)); im.src = 'maps/' + m.name + '.jpg'; })));
await Promise.all(['900 40px BigShoulders', '800 40px BigShoulders', '600 40px Outfit', '700 40px Outfit', '800 40px Outfit'].map(f => document.fonts.load(f, 'AÁÉÍÓÚÑ¿?$0▼')));

const cv = document.getElementById('c'), g = cv.getContext('2d');
const W = 1080, H = 1920, VO = 0.3, AX = 510, AY = 770;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, d) => clamp((t - a) / d);
const eo = x => 1 - Math.pow(1 - clamp(x), 3);
const eio = x => { x = clamp(x); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const back = x => { x = clamp(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const COL = { org: '#FF7A1A', yel: '#FFD23F', dark: 'rgba(13,15,21,.86)', red: '#E5392F' };
const FDS = 'BigShoulders', FT = 'Outfit';
const CUE = k => AL.cues[k] !== undefined ? VO + AL.cues[k] : null;
const VEND = VO + AL.dur, END = VEND + .45, DUR = +(END + 3.6).toFixed(3);

// ---------------- projection ----------------
const U = lon => (lon + 180) / 360, V = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
let CAM = { u: 0, v: 0, z: 5 };
const WZ = () => 256 * Math.pow(2, CAM.z);
const P = (lon, lat) => [AX + (U(lon) - CAM.u) * WZ(), AY + (V(lat) - CAM.v) * WZ()];
function ringsPath(rings) { const p = new Path2D(); for (const r of rings) { r.forEach(([x, y], i) => { const [a, b] = P(x, y); i ? p.lineTo(a, b) : p.moveTo(a, b); }); p.closePath(); } return p; }
function ringsLen(rings) { let s = 0; for (const r of rings) for (let i = 1; i < r.length; i++) { const a = P(...r[i - 1]), b = P(...r[i]); s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; }
function unionBox(bs) { return [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))]; }
function fit([x0, y0, x1, y1], bw = 860, bh = 560, zmax = 14.2) {
  const du = Math.max(1e-6, U(x1) - U(x0)), dv = Math.max(1e-6, V(y0) - V(y1));
  return { u: (U(x0) + U(x1)) / 2, v: (V(y0) + V(y1)) / 2, z: Math.min(zmax, Math.log2(Math.min(bw / du, bh / dv) / 256)) };
}
const AZR = SH.az, AZB = unionBox(AZR.map(r => [Math.min(...r.map(p => p[0])), Math.min(...r.map(p => p[1])), Math.max(...r.map(p => p[0])), Math.max(...r.map(p => p[1]))]));
const AZV = fit(AZB, 900, 1000);

// ---------------- stops & timeline ----------------
const STOPS = F.stops.map((s, i) => {
  const geo = s.keys.map(k => { const g = GEOF[k]; if (!g) throw new Error('geo ' + k); return g; });
  const box = unionBox(geo.map(g => g.bbox));
  const view = s.z ? { u: U((box[0] + box[2]) / 2), v: V((box[1] + box[3]) / 2), z: s.z } : fit(box, s.keys.length > 1 ? 820 : 860, s.keys.length > 1 ? 520 : 560);
  const name = CUE(s.cue); if (name === null) throw new Error('cue ' + s.cue);
  const subs = (s.subcues || []).map(c => CUE(c));
  return { ...s, i, geo, box, view, name, val: s.vcue ? CUE(s.vcue) : name + .55, subs };
});
const T_LIST = CUE('list'), T_CTA = CUE('cta'), T21 = CUE('n21'), T_SRC = CUE('src') ?? VO + 3;
const KEYS = [{ t: 0, d: 0, u: AZV.u, v: AZV.v + .004, z: 5.25 }, { t: 0, d: Math.min(2.7, STOPS[0].name - 1.4), u: AZV.u, v: AZV.v, z: AZV.z }];
let prev = AZV;
STOPS.forEach((s, k) => {
  const dz = Math.min(prev.z, s.view.z), dist = Math.hypot(s.view.u - prev.u, s.view.v - prev.v) * 256 * Math.pow(2, dz);
  const bump = k === 0 ? 0 : clamp(Math.log2(Math.max(1, dist / 700)), 0, 3.4) + (dist > 300 ? .25 : 0);
  s.fd = bump > 1.2 ? 1.3 : .95; s.fs = s.name - s.fd + .2;
  if (k === 0) KEYS.push({ t: KEYS[1].d, d: Math.max(.1, s.fs - KEYS[1].d), u: AZV.u, v: AZV.v, z: AZV.z + .22, lin: 1 });
  KEYS.push({ t: s.fs, d: s.fd, u: s.view.u, v: s.view.v, z: s.view.z, bump });
  prev = s.view;
});
STOPS.forEach((s, k) => {
  const nxt = k < STOPS.length - 1 ? STOPS[k + 1].fs : (T_LIST ? T_LIST - .45 : END);
  s.hold = nxt; const hd = nxt - s.fs - s.fd;
  KEYS.push({ t: s.fs + s.fd, d: Math.max(.1, hd), u: s.view.u, v: s.view.v, z: s.view.z + Math.min(.45, .05 * hd + .1), lin: 1 });
});
let ALLV = null;
if (T_LIST) {
  ALLV = fit(unionBox((F.listStops ? STOPS.filter(s => F.listStops.includes(s.cue)) : STOPS).map(s => s.box)), 820, 360); ALLV.z = Math.min(ALLV.z, 12.5); ALLV.v += 30 / (256 * Math.pow(2, ALLV.z + .12));
  KEYS.push({ t: T_LIST - .45, d: 1.1, u: ALLV.u, v: ALLV.v, z: ALLV.z, bump: .3 });
  KEYS.push({ t: T_LIST + .65, d: Math.max(.1, END - T_LIST), u: ALLV.u, v: ALLV.v, z: ALLV.z + .25, lin: 1 });
}
KEYS.sort((a, b) => a.t - b.t);
function camAt(t) {
  let s = { u: KEYS[0].u, v: KEYS[0].v, z: KEYS[0].z };
  for (const k of KEYS.slice(1)) {
    if (t < k.t) break;
    const x = k.d <= 0 ? 1 : seg(t, k.t, k.d), e = k.lin ? x : eio(x);
    s = { u: lerp(s.u, k.u, e), v: lerp(s.v, k.v, e), z: lerp(s.z, k.z, e) - (k.bump || 0) * Math.sin(Math.PI * e) * (x < 1 ? 1 : 0) };
  }
  return s;
}
const CUR = t => { if (T_LIST && t >= T_LIST - .45) return -1; let k = -1; STOPS.forEach((s, i) => { if (t >= s.fs) k = i; }); return k; };

// ---------------- map ----------------
function drawMap() {
  const Wz = WZ();
  for (const m of MOS) {
    const a = m.z <= 4 ? 1 : clamp((CAM.z - (m.z - 1.35)) / .5);
    if (a <= 0) continue;
    const S = 256 * Math.pow(2, m.z), x = AX + (m.px / S - CAM.u) * Wz, y = AY + (m.py / S - CAM.v) * Wz, w = m.w / S * Wz, h = m.h / S * Wz;
    const cx0 = Math.max(0, x), cy0 = Math.max(0, y), cx1 = Math.min(W, x + w), cy1 = Math.min(H, y + h);
    if (cx1 <= cx0 || cy1 <= cy0) continue;
    const k = m.w / w;
    g.globalAlpha = a;
    g.drawImage(IMG[m.name], (cx0 - x) * k, (cy0 - y) * k, (cx1 - cx0) * k, (cy1 - cy0) * k, cx0, cy0, cx1 - cx0, cy1 - cy0);
  }
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(8,10,18,.10)'; g.fillRect(0, 0, W, H);
  const vg = g.createRadialGradient(AX, AY, 380, AX, AY, 1250); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.45)'); g.fillStyle = vg; g.fillRect(0, 0, W, H);
  const tg = g.createLinearGradient(0, 0, 0, 560); tg.addColorStop(0, 'rgba(0,0,0,.55)'); tg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = tg; g.fillRect(0, 0, W, 560);
  const bg = g.createLinearGradient(0, 1050, 0, H); bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(1, 'rgba(0,0,0,.45)'); g.fillStyle = bg; g.fillRect(0, 1050, W, H - 1050);
}

// ---------------- type ----------------
let TX = [];
function font(s, w, f, ls = 0) { g.font = `${w} ${s}px ${f}`; g.letterSpacing = `${ls}px`; }
function note(text, x0, y, s, w) { TX.push({ id: text, text, x0, y0: y - s * .8, x1: x0 + w, y1: y + s * .2 }); }
function outlined(text, x, y, s, w = 900, f = FDS, color = '#fff', ls = 0) {
  font(s, w, f, ls); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.lineJoin = 'round'; g.lineWidth = s * .14; g.strokeStyle = 'rgba(0,0,0,.92)'; g.strokeText(text, x, y);
  g.save(); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = s * .25; g.shadowOffsetY = s * .06; g.fillStyle = color; g.fillText(text, x, y); g.restore();
  const tw = g.measureText(text).width; note(text, x, y, s, tw); return tw;
}
function boxed(text, x, y, s, bg, fg = '#111', w = 900, f = FDS, ls = 0) {
  font(s, w, f, ls); const tw = g.measureText(text).width, px = s * .16, h = s * 1.02;
  g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 18; g.shadowOffsetY = 6;
  g.fillStyle = bg; g.beginPath(); g.roundRect(x, y - s * .84, tw + px * 2, h, s * .14); g.fill(); g.restore();
  g.fillStyle = fg; g.textAlign = 'left'; g.fillText(text, x + px, y); note(text, x + px, y, s, tw); return tw + px * 2;
}
function pill(text, cx, y, s, bg, fg, w = 700, f = FT, ls = 0, maxW = 960) {
  font(s, w, f, ls); let tw = g.measureText(text).width; while (tw > maxW - s * 1.4 && s > 16) { s -= 1; font(s, w, f, ls); tw = g.measureText(text).width; }
  const px = s * .7, h = s * 1.7;
  g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 14; g.fillStyle = bg; g.beginPath(); g.roundRect(cx - tw / 2 - px, y - h * .68, tw + px * 2, h, h / 2); g.fill(); g.restore();
  g.fillStyle = fg; g.textAlign = 'left'; g.fillText(text, cx - tw / 2, y); note(text, cx - tw / 2, y, s, tw);
}
function popScale(t, t0, d = .18, k = .22) { const x = seg(t, t0, d); return x <= 0 ? 0 : 1 + k * (1 - eo(x)) * Math.sin(Math.PI * Math.min(1, x * 1.2)); }
function withScale(s, cx, cy, fn) { if (s <= 0) return; g.save(); g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy); fn(); g.restore(); }
function fmt(v, o) { const d = o.dec || 0; return (o.pre || '') + Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) + (o.suf || ''); }
const fitSize = (text, maxW, s, w = 900, f = FDS, ls = 0) => { font(s, w, f, ls); while (g.measureText(text).width > maxW && s > 20) { s -= 2; font(s, w, f, ls); } return s; };

// ---------------- layers ----------------
function drawArizona(t) {
  const appear = seg(t, .55, .45); if (appear <= 0) return;
  const fillA = (1 - seg(t, STOPS[0].fs, .8)) * .92;
  const [cx, cy] = P((AZB[0] + AZB[2]) / 2, (AZB[1] + AZB[3]) / 2);
  const s = .6 + .4 * back(appear);
  g.save(); g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy);
  const p = ringsPath(AZR);
  if (fillA > 0) {
    g.save(); g.translate(0, 16 * fillA); g.globalAlpha = fillA; g.fillStyle = '#7A2A06'; g.fill(p); g.restore();
    g.globalAlpha = fillA; g.fillStyle = '#F26B1D'; g.fill(p);
    g.save(); g.clip(p); g.globalAlpha = fillA * .35; g.strokeStyle = '#FFE2B8'; g.lineWidth = 2;
    for (let y = -400; y < H + 400; y += 9) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + 4); g.stroke(); } g.restore();
    g.globalAlpha = 1;
  }
  g.save(); g.shadowColor = '#FF9A3D'; g.shadowBlur = 30; g.strokeStyle = '#FFB066'; g.lineWidth = 5; g.globalAlpha = Math.min(1, appear * 1.5); g.stroke(p); g.restore();
  g.restore();
  const la = fillA * appear;
  if (la > .02) { g.globalAlpha = la; font(92, 900, FDS, 4); const tw = g.measureText('ARIZONA').width; outlined('ARIZONA', cx - tw / 2, cy - 40, 92, 900, FDS, '#fff', 4); g.globalAlpha = 1; }
}
function drawDots(t) {
  if (!T21) return;
  const out = 1 - seg(t, STOPS[0].fs + .2, .6);
  if (t < T21 || out <= 0) return;
  SH.places.forEach((p, i) => {
    const s = back(seg(t, T21 + i * .045, .22)); if (s <= 0) return;
    const [x, y] = P(p.lon, p.lat);
    g.globalAlpha = out; g.save(); g.shadowColor = COL.yel; g.shadowBlur = 16;
    g.fillStyle = '#111'; g.beginPath(); g.arc(x, y, 12 * s, 0, 7); g.fill();
    g.fillStyle = COL.yel; g.beginPath(); g.arc(x, y, 8 * s, 0, 7); g.fill(); g.restore();
  });
  g.globalAlpha = 1;
  const b = popScale(t, T21 + .1, .2, .25);
  if (b > 0) withScale(b * out, 860, 640, () => { g.globalAlpha = out; boxed(F.dotsLabel || '21', 800, 690, 110, COL.yel, '#111'); g.globalAlpha = 1; });
}
function pin(x, y, s, a) {
  g.save(); g.globalAlpha = Math.min(1, a * 2); g.translate(x, y); g.scale(s, s);
  g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(0, 2, 16, 6, 0, 0, 7); g.fill();
  g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 12; g.shadowOffsetY = 4;
  g.fillStyle = COL.red; g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-8, -18, -28, -34, -28, -56); g.arc(0, -56, 28, Math.PI, 0); g.bezierCurveTo(28, -34, 8, -18, 0, 0); g.fill();
  g.shadowColor = 'transparent'; g.fillStyle = '#fff'; g.beginPath(); g.arc(0, -56, 11, 0, 7); g.fill();
  g.restore();
}
function drawStop(t, s, k) {
  const active = k === CUR(t), dim = active ? 1 : .55;
  s.geo.forEach((gg, j) => {
    const t0 = (s.subs[j] ?? s.name) - .15; if (t < t0) return;
    if (gg.rings.length) {
      const p = ringsPath(gg.rings), len = ringsLen(gg.rings), draw = eo(seg(t, t0, .7));
      const [bx0, by0] = P(gg.bbox[0], gg.bbox[3]), [bx1, by1] = P(gg.bbox[2], gg.bbox[1]); const cover = clamp(((Math.min(W, bx1) - Math.max(0, bx0)) * (Math.min(H, by1) - Math.max(0, by0))) / (W * H)); g.save(); g.globalAlpha = (CAM.z > 13.2 || cover > .2 ? .08 : .30) * draw * dim; g.fillStyle = s.water ? '#4FC3F7' : COL.yel; g.fill(p); g.restore();
      g.save(); g.setLineDash([len * draw, len * 2 + 10]); g.shadowColor = s.water ? '#4FC3F7' : COL.yel; g.shadowBlur = active ? 28 : 12;
      g.strokeStyle = s.water ? '#B3E5FC' : '#FFE680'; g.lineWidth = active ? 6 : 3.5; g.globalAlpha = dim; g.stroke(p); g.restore();
    }
    const d = seg(t, t0 + .2, .4); if (d <= 0) return;
    const [x, y0] = P(gg.lon, gg.lat), y = y0 - (1 - back(d)) * 140 * (d < 1 ? 1 : 0);
    if (!s.noPin) pin(x, y, active ? 1.1 : .8, d);
    if (!F.noTags && !s.noPin && (j === 0 || s.subs.length)) {
      const tag = s.subs.length ? (s.subRanks?.[j] ?? s.rank) : L(s.rank);
      const lb = popScale(t, t0 + .5, .2);
      if (lb > 0 && tag) withScale(lb, x, y - 110, () => { const txt = /^\d/.test(String(tag)) ? '#' + tag : String(tag); font(40, 900, FDS); const tw = g.measureText(txt).width; boxed(txt, x - tw / 2 - 7, y - (active ? 112 : 88), active ? 40 : 32, COL.org, '#fff'); });
    }
  });
}
function drawCard(t) {
  const k = CUR(t); if (k < 0) return;
  const s = STOPS[k];
  if (s.noCard) return;
  const inn = eo(seg(t, s.name - .1, .3)), out = seg(t, s.hold, .2);
  if (inn <= 0 || out >= 1) return;
  // which entry: multi-place stops show the place being read
  let j = 0; s.subs.forEach((c, i) => { if (t >= c - .1) j = i; });
  const name = s.subs.length ? L(s.subNames[j]) : L(s.name_) ?? L(s.label_name) ?? L(s.title);
  const rank = s.subs.length ? (s.subRanks?.[j] ?? '') : L(s.rank);
  const valObj = s.subs.length ? (s.subVals?.[j] ?? null) : s;
  const y = 1080 + (1 - inn) * 60 + out * 60;
  g.save(); g.globalAlpha = inn * (1 - out);
  g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30; g.fillStyle = COL.dark; g.beginPath(); g.roundRect(60, y, 860, 178, 34); g.fill(); g.shadowColor = 'transparent';
  g.fillStyle = COL.org; g.beginPath(); g.arc(150, y + 89, 56, 0, 7); g.fill();
  const rs = String(rank ?? ''); font(rs.length > 2 ? 40 : 78, 900, FDS); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(rs, 150, y + (rs.length > 2 ? 104 : 116)); g.textAlign = 'left';
  const lab = (L(s.label) ?? L(F.label)) + (L(s.sub) ? '  ·  ' + L(s.sub) : '');
  const ls = fitSize(lab, 640, 26, 700, FT, 3); font(ls, 700, FT, 3); g.fillStyle = 'rgba(255,255,255,.72)'; g.fillText(lab, 236, y + 58); note(lab, 236, y + 58, ls, 600);
  let vtxt = null, cnt = 0;
  if (valObj && (valObj.num !== undefined || valObj.value !== undefined)) {
    const vt = s.subs.length ? (s.subs[j] + .5) : s.val;
    cnt = seg(t, vt, .55);
    if (cnt > 0) vtxt = valObj.num !== undefined ? fmt(cnt >= 1 ? valObj.num : valObj.num * eo(cnt), { pre: valObj.pre ?? s.pre, suf: L(valObj.suf ?? s.suf), dec: valObj.dec ?? s.dec }) : L(valObj.value);
  }
  font(80, 900, FDS, 1);
  const full = valObj && valObj.num !== undefined ? fmt(valObj.num, { pre: valObj.pre ?? s.pre, suf: L(valObj.suf ?? s.suf), dec: valObj.dec ?? s.dec }) : (valObj && L(valObj.value)) || '';
  const pw = full ? g.measureText(full).width : 0;
  const nm = String(name).toUpperCase(), ns = fitSize(nm, 890 - pw - 40 - 236, 76, 900, FDS, 1);
  font(ns, 900, FDS, 1); g.fillStyle = '#fff'; g.fillText(nm, 236, y + 138); note(nm, 236, y + 138, ns, g.measureText(nm).width);
  if (vtxt) {
    const sc = cnt >= 1 ? popScale(t, (s.subs.length ? s.subs[j] + .5 : s.val) + .55, .18, .2) : 1;
    font(80, 900, FDS, 1); const tw = g.measureText(vtxt).width;
    withScale(sc, 890 - tw / 2, y + 110, () => { g.fillStyle = COL.yel; g.fillText(vtxt, 890 - tw, y + 140); });
    if (cnt >= 1) note(vtxt, 890 - tw, y + 140, 80, tw);
  }
  g.restore();
}
function drawStats(t) {
  for (const st of F.stats || []) {
    const t0 = CUE(st.cue); if (t0 === null) continue;
    const t1 = st.until ? CUE(st.until) : t0 + (st.dur || 2.8);
    if (t < t0 || t > t1 + .25) continue;
    const out = seg(t, t1, .25), cy = st.y || 700;
    const cnt = st.num !== undefined ? seg(t, t0 + .1, .6) : 1;
    const so = { ...st, suf: L(st.suf), pre: L(st.pre) }; const txt = st.num !== undefined ? fmt(cnt >= 1 ? st.num : st.num * eo(cnt), so) : L(st.text);
    const s = popScale(t, t0, .22, .25) * (1 - out);
    withScale(s, 510, cy, () => {
      const sz = fitSize(txt, 900, st.size || 150); font(sz, 900, FDS, 2); const tw = g.measureText(txt).width + sz * .32;
      boxed(txt, 510 - tw / 2, cy + sz * .35, sz, st.color === 'org' ? COL.org : COL.yel, st.color === 'org' ? '#fff' : '#111', 900, FDS, 2);
      if (st.label) pill(L(st.label), 510, cy + sz * .35 + 78, 32, 'rgba(13,15,21,.86)', '#fff', 800, FT, 2);
    });
  }
}
function drawList(t) {
  if (!T_LIST || t < T_LIST - .1 || t >= END) return;
  const rows = (F.list || STOPS.filter(s => s.num !== undefined || s.value !== undefined).map(s => ({ rank: L(s.rank), name: L(s.name_) ?? L(s.title), num: s.num, pre: s.pre, suf: s.suf, dec: s.dec, value: s.value })));
  const a = eo(seg(t, T_LIST - .1, .3)), n = rows.length, rh = n > 5 ? 50 : 58, ph = 112 + n * rh + 40, y0 = 1360 - ph;
  g.save(); g.globalAlpha = a;
  g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30; g.fillStyle = COL.dark; g.beginPath(); g.roundRect(60, y0, 860, ph, 34); g.fill(); g.shadowColor = 'transparent';
  const lh = L(F.listHead) ?? L(F.label); font(26, 700, FT, 3); g.fillStyle = COL.yel; g.fillText(lh, 100, y0 + 50); note(lh, 100, y0 + 50, 26, 500);
  rows.forEach((r, k) => {
    const e = eo(seg(t, T_LIST + k * .09, .25)); if (e <= 0) return;
    const y = y0 + 112 + k * rh; g.globalAlpha = a * e;
    const sz = n > 5 ? 44 : 50; font(sz, 900, FDS);
    g.fillStyle = k === 0 ? COL.org : 'rgba(255,255,255,.55)'; g.fillText(String(L(r.rank) ?? k + 1), 100, y);
    const tx = r.num !== undefined ? fmt(r.num, { pre: r.pre, suf: L(r.suf), dec: r.dec }) : (L(r.value) || ''); const tw = g.measureText(tx).width;
    const nm = String(L(r.name)).toUpperCase(); const ns = fitSize(nm, 880 - tw - 40 - 160, sz, 900, FDS);
    font(ns, 900, FDS); g.fillStyle = '#fff'; g.fillText(nm, 160, y); note(nm, 160, y, ns, 300);
    font(sz, 900, FDS); g.fillStyle = k === 0 ? COL.yel : '#fff'; g.fillText(tx, 880 - tw, y); note(tx, 880 - tw, y, sz, tw);
  });
  const ln = L(F.listNote); if (ln) { g.globalAlpha = a; font(22, 600, FT); g.fillStyle = 'rgba(255,255,255,.65)'; g.fillText(ln, 100, y0 + ph - 22); note(ln, 100, y0 + ph - 22, 22, 600); }
  g.restore();
}
function drawTitle(t) {
  if (seg(t, .1, .2) <= 0) return;
  const s1 = popScale(t, .1, .22, .18);
  withScale(s1, 510, 200, () => pill(L(F.kicker), 510, 212, 30, COL.org, '#fff', 800, FT, 5));
  const lines = L(F.title), size = Math.min(...lines.map(line => { let s = 104; for (;;) { let tw = 0; for (const [txt, hl] of line) { font(s, 900, FDS, 1); tw += g.measureText(txt).width + (hl ? s * .32 : 0); } if (tw <= 960 || s < 50) return s; s -= 2; } }));
  lines.forEach((line, li) => {
    const s = popScale(t, .25 + li * .2, .22, .18); if (s <= 0) return;
    let tw = 0; for (const [txt, hl] of line) { font(size, 900, FDS, 1); tw += g.measureText(txt).width + (hl ? size * .32 : 0); }
    const y = 342 + li * (size + 8); let x = 510 - tw / 2;
    withScale(s, 510, y - 40, () => { for (const [txt, hl] of line) x += hl ? boxed(txt, x, y, size, COL.yel, '#111', 900, FDS, 1) : outlined(txt, x, y, size, 900, FDS, '#fff', 1); });
  });
  const s2 = popScale(t, T_SRC - .05, .2, .15);
  if (s2 > 0) withScale(s2, 510, 300 + lines.length * (size + 8) + 46, () => pill(L(F.source), 510, 300 + lines.length * (size + 8) + 48, 28, 'rgba(13,15,21,.82)', '#fff', 600, FT, 0, 980));
}
// captions: 1–3 words at a time, break after punctuation
const CH = [];
{ let cur = [];
  const push = () => { if (cur.length) CH.push(cur); cur = []; };
  for (const [d, s, e, hl] of AL.tokens) {
    font(82, 900, FDS, 1); const tw = g.measureText(cur.map(c => c[0]).concat(d).join(' ').toUpperCase()).width;
    if (cur.length >= 3 || (cur.length && tw > 860)) push();
    cur.push([d, s, e, hl]);
    if (/[.?!;:,]$/.test(d)) push();
  }
  push(); }
function drawCaption(t) {
  if (t >= END) return;
  let ci = -1; CH.forEach((ch, i) => { if (t >= VO + ch[0][1] - .02) ci = i; });
  if (ci < 0) return;
  const ch = CH[ci]; if (t > VO + ch[ch.length - 1][2] + 1.0) return;
  const gap = 22, items = ch.map(([w, s, e, hl]) => { const u = w.toUpperCase().replace(/[.,;:]+$/, ''); return { w: u, s: VO + s, hl, tw: 0 }; });
  let size = 82; const measure = () => { font(size, 900, FDS, 1); items.forEach(it => it.tw = g.measureText(it.w).width + (it.hl ? size * .32 : 0)); return items.reduce((a, b) => a + b.tw, 0) + gap * (items.length - 1); };
  let total = measure(); while (total > 900 && size > 50) { size -= 4; total = measure(); }
  let x = 500 - total / 2; const y = 1450;
  for (const it of items) {
    const sc = popScale(t, it.s - .02, .14, .3);
    if (sc > 0) withScale(sc, x + it.tw / 2, y - 30, () => { it.hl ? boxed(it.w, x, y, size, COL.org, '#fff', 900, FDS, 1) : outlined(it.w, x, y, size, 900, FDS, '#fff', 1); });
    x += it.tw + gap;
  }
}
function drawCTA(t) {
  if (!T_CTA || t < T_CTA || t >= END) return;
  const c = L(F.cta).map(x => x.replace('{BROKER}', BROKER));
  const s = popScale(t, T_CTA, .22, .3), s2 = popScale(t, T_CTA + (F.ctaLag?.[LANG] ?? .45), .22, .3);
  withScale(s, 510, 680, () => { const sz = fitSize(c[0], 940, 130, 900, FDS, 2); font(sz, 900, FDS, 2); const tw = g.measureText(c[0]).width; outlined(c[0], 510 - tw / 2, 722, sz, 900, FDS, '#fff', 2); });
  withScale(s2, 510, 820, () => { const sz = fitSize(c[1], 900, 130, 900, FDS, 2); font(sz, 900, FDS, 2); const tw = g.measureText(c[1]).width + sz * .32; boxed(c[1], 510 - tw / 2, 868, sz, COL.org, '#fff', 900, FDS, 2); });
}
function drawEnd(t) {
  const a = seg(t, END, .3); if (a <= 0) return;
  TX = [];
  g.fillStyle = `rgba(10,12,18,${.82 * a})`; g.fillRect(0, 0, W, H);
  if (HUBIMG) { const k = eo(seg(t, END, .45)); g.globalAlpha = k; g.drawImage(HUBIMG, 0, (1 - k) * 40, W, H); g.globalAlpha = 1; return; }
  const s = popScale(t, END + .15, .25, .2); if (s <= 0) return;
  withScale(s, 540, 760, () => {
    pin(540, 620, 1.6, 1);
    const n = CT[0].toUpperCase(), sz = fitSize(n, 940, 128, 900, FDS, 2); font(sz, 900, FDS, 2); let tw = g.measureText(n).width; outlined(n, 540 - tw / 2, 820, sz, 900, FDS, '#fff', 2);
    font(54, 700, FT); tw = g.measureText(CT[1]).width; g.fillStyle = COL.yel; g.fillText(CT[1], 540 - tw / 2, 912); note(CT[1], 540 - tw / 2, 912, 54, tw);
    const s3 = fitSize(CT[2], 940, 54, 700, FT); font(s3, 700, FT); tw = g.measureText(CT[2]).width; g.fillStyle = '#fff'; g.fillText(CT[2], 540 - tw / 2, 984); note(CT[2], 540 - tw / 2, 984, s3, tw);
    if (CT[3]) { font(70, 900, FDS, 3); tw = g.measureText(CT[3]).width; boxed(CT[3], 540 - tw / 2 - 11, 1110, 70, COL.org, '#fff', 900, FDS, 3); }
  });
}
function drawPhoto(t) {
  for (const ph of PHOTOS) {
    const c0 = CUE(ph.cue); if (c0 === null) continue;
    const t0 = c0 + (ph.off || 0), t1 = ph.until ? CUE(ph.until) + (ph.uoff || 0) : t0 + (ph.dur || 4);
    if (t < t0 || t > t1 + .3) continue;
    const inn = eo(seg(t, t0, .35)), out = seg(t, t1, .3), a = inn * (1 - out);
    const im = ph.im, mw = ph.w || 860, mh = ph.h || 410, ar = im.width / im.height;
    let fw = mw, fh = mw / ar; if (fh > mh) { fh = mh; fw = mh * ar; }
    const cx = 510, cy = (ph.y || 838) + (1 - inn) * 50, x = cx - fw / 2, y = cy - fh / 2;
    g.save(); g.globalAlpha = a; g.translate(cx, cy); g.rotate((ph.tilt ?? -1.2) * Math.PI / 180 * (1 - .4 * inn)); g.translate(-cx, -cy);
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 40; g.fillStyle = '#fff'; g.fillRect(x - 12, y - 12, fw + 24, fh + 24); g.shadowColor = 'transparent';
    g.save(); g.beginPath(); g.rect(x, y, fw, fh); g.clip();
    const z = 1 + .07 * clamp((t - t0) / Math.max(1, t1 - t0)), zw = fw * z, zh = fh * z;
    g.drawImage(im, cx - zw / 2 + (ph.pan || 0) * (z - 1) * fw, cy - zh / 2, zw, zh);
    const cr = L(ph.credit);
    if (cr) { const gr = g.createLinearGradient(0, y + fh - 64, 0, y + fh); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.72)'); g.fillStyle = gr; g.fillRect(x, y + fh - 64, fw, 64);
      let fs = 20; font(fs, 600, FT); while (g.measureText(cr).width > fw - 36 && fs > 13) { fs--; font(fs, 600, FT); } g.fillStyle = 'rgba(255,255,255,.9)'; g.fillText(cr, x + 18, y + fh - 16); note(cr, x + 18, y + fh - 16, fs, g.measureText(cr).width); }
    g.restore();
    g.restore();
  }
}
function render(t) {
  TX = [];
  g.setTransform(1, 0, 0, 1, 0, 0);
  CAM = camAt(t);
  drawMap(); drawArizona(t); drawDots(t);
  STOPS.forEach((s, k) => drawStop(t, s, k));
  if (t < END) { drawTitle(t); drawStats(t); drawPhoto(t); drawCard(t); drawList(t); drawCTA(t); drawCaption(t); }
  drawEnd(t);
}
function events() {
  const ev = [], E = (t, type, o = {}) => ev.push({ t: +Math.max(0, t).toFixed(3), type, ...o });
  E(0, 'rise', { dur: 2.7 }); E(.55, 'pop'); E(.1, 'tick'); E(.25, 'tick'); E(.45, 'tick'); E(T_SRC - .05, 'tick');
  if (T21) for (let i = 0; i < 21; i++) E(T21 + i * .045, 'dot', { i });
  STOPS.forEach(s => {
    E(s.fs, 'whoosh', { dur: s.fd, far: s.fd > 1 ? 1 : 0 });
    const ts = s.subs.length ? s.subs : [s.name]; ts.forEach(x => E(x + .05, 'pin'));
    if (!s.noCard) { E(s.name - .1, 'card'); (s.subs.length ? s.subs.map(x => x + .5) : (s.num !== undefined ? [s.val] : [])).forEach(x => { E(x, 'count', { dur: .55 }); E(x + .55, 'stamp'); }); }
  });
  for (const st of F.stats || []) { const t0 = CUE(st.cue); if (t0 !== null) { E(t0, 'thunk'); if (st.num !== undefined) E(t0 + .1, 'count', { dur: .6 }); } }
  for (const ph of PHOTOS) { const c0 = CUE(ph.cue); if (c0 !== null) E(c0 + (ph.off || 0), 'card'); }
  if (T_LIST) { E(T_LIST - .45, 'whoosh', { dur: 1.1, far: 1 }); const n = (F.list || STOPS).length; for (let k = 0; k < n; k++) E(T_LIST + k * .09, 'tick'); }
  if (T_CTA) { E(T_CTA, 'thunk'); E(T_CTA + (F.ctaLag?.[LANG] ?? .45), 'thunk'); }
  E(END, 'end');
  return ev.sort((a, b) => a.t - b.t);
}
window.DUR = DUR; window.EV = events(); window.render = render;
window.TEXTS = t => { render(t); return TX; };
window.READY = true;
