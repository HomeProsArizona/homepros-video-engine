// HomePros Content Studio — render engine
// Job in → HeyGen avatar clips → branded hook frame + captions + end card → finished MP4s in the bucket.
// Safe to restart: HeyGen video IDs are saved the moment they're submitted, so a restart never pays twice.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { chromium } from 'playwright-core';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const env = process.env;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const W = 1080, H = 1920, FPS = 30;

// ---------- storage (Railway bucket, or local folder when testing) ----------
const s3 = env.BUCKET ? new S3Client({
  endpoint: env.BUCKET_ENDPOINT, region: env.BUCKET_REGION || 'auto', forcePathStyle: false,
  credentials: { accessKeyId: env.BUCKET_ACCESS_KEY_ID, secretAccessKey: env.BUCKET_SECRET_ACCESS_KEY },
}) : null;
async function getJSON(key) {
  if (!s3) { const f = path.join(ROOT, 'local-store', key); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; }
  try { const r = await s3.send(new GetObjectCommand({ Bucket: env.BUCKET, Key: key })); return JSON.parse(await r.Body.transformToString()); }
  catch (e) { if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null; throw e; }
}
async function putFile(key, body, type) {
  if (!s3) { const f = path.join(ROOT, 'local-store', key); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return 'file://' + f; }
  await s3.send(new PutObjectCommand({ Bucket: env.BUCKET, Key: key, Body: body, ContentType: type }));
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: env.BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 });
}
const putJSON = (key, obj) => putFile(key, JSON.stringify(obj, null, 2), 'application/json');

// ---------- script parsing (accepts JSON, or the Content Studio text format) ----------
export function parseScript(text) {
  const t = text.trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const get = re => (t.match(re) || [])[1]?.trim();
  const job = {
    number: get(/SCRIPT\s*#\s*(\d+)/i),
    style: get(/Hook style:\s*([^\n|]+)/i),
    topic: get(/Topic:\s*([^\n]+)/i),
    chip: get(/Chip:\s*([^\n]+)/i),
    kicker: get(/Kicker:\s*([^\n]+)/i),
    keyword: get(/Keyword:\s*([^\n]+)/i),
    audience: get(/Audience:\s*([A-Z]+)/i),
    lang: (get(/Language:\s*([A-Z]{2})/i) || 'ES').toUpperCase(),
    variants: [],
  };
  // Single-hook format ("Hook — spoken: / screen:"). Older A/B/C scripts still parse; only the first hook is used.
  for (const k of ['', 'A', 'B', 'C']) {
    const spoken = get(new RegExp(`Hook ${k}\\s*[—-]+\\s*spoken:\\s*([^\\n]+)`, 'i'));
    const screen = get(new RegExp(`Hook ${k}\\s*[—-]+\\s*spoken:[^\\n]*\\n\\s*screen:\\s*([^\\n]+)`, 'i'));
    if (spoken && screen) { job.variants.push({ key: k || 'A', spoken, screen }); break; }
  }
  job.body = get(/Body:\s*\n([\s\S]*?)\n\s*CTA:/i)?.replace(/\s*\n\s*/g, ' ');
  job.cta = get(/CTA:\s*([^\n]+)/i);
  job.caption = get(/Caption:\s*([^\n]+)/i);
  job.hashtags = get(/Hashtags:\s*([^\n]+)/i);
  // Optional effect fields (body section only): Headline, Callouts (comma list), Checklist (comma list), Snap (a line of the body)
  job.headline = get(/Headline:\s*([^\n]+)/i);
  job.callouts = get(/Callouts:\s*([^\n]+)/i)?.split(',').map(x => x.trim()).filter(Boolean);
  job.checklist = get(/Checklist:\s*([^\n]+)/i)?.split(',').map(x => x.trim()).filter(Boolean);
  job.snap = get(/Snap:\s*([^\n]+)/i);
  // Optional pops (on top of everything, may cover the face), each "spoken phrase = text":
  //   Slam: full-screen keyword (*word* = gold box, / = new line) · Stamp: red stamp · Versus: "A: line | B: line" cards
  const pops = re => [...t.matchAll(re)].map(m => m[1].split('=')).filter(x => x.length >= 2).map(([ph, ...t]) => ({ phrase: ph.trim(), text: t.join('=').trim() }));
  job.slams = pops(/^Slam:\s*([^\n]+)/gim);
  job.stamps = pops(/^Stamp:\s*([^\n]+)/gim);
  job.versus = pops(/^Versus:\s*([^\n]+)/gim);
  // Optional music bed under the body: a file in assets/music, "on" (rotate by script number) or "off". MUSIC=1 turns it on for every job.
  job.music = get(/Music:\s*([^\n]+)/i);
  // Optional: background plate for the body (file in assets/backgrounds/). Unset = rotate through the set by script number.
  job.bg = get(/Background:\s*([^\n]+)/i);
  // Optional: ZOOMS=multi adds 2 punch-ins on short sentences besides the Snap line
  job.zooms = get(/Zooms:\s*([^\n]+)/i);
  return job;
}
function validate(job) {
  const errs = [];
  if (!job.variants?.length) errs.push('no hooks found');
  for (const v of job.variants || []) {
    const lines = v.screen.split('/').map(s => s.trim()).filter(Boolean);
    if (lines.length < 2 || lines.length > 5) errs.push(`hook ${v.key}: screen needs 2-5 lines`);
    for (const l of lines) if (l.replace(/\*/g, '').length > 14) errs.push(`hook ${v.key}: screen line too long "${l}"`);
    if (lines.filter(l => /^\*.+\*$/.test(l)).length !== 1) errs.push(`hook ${v.key}: needs exactly one *PUNCH* line`);
  }
  if (!job.body) errs.push('body missing');
  if (!job.cta) errs.push('CTA missing');
  const kw = (job.keyword || 'CASA').toUpperCase();
  const spoken = [job.variants?.[0]?.spoken, job.body, job.cta].filter(Boolean).join(' ');
  const ac = acronyms(spoken, kw);
  if (ac.length) errs.push(`acronym(s) in spoken text, the voice would spell them out: ${ac.join(', ')} (write them out in words, or add to PRONOUNCE)`);
  // Brokerage name is on screen (logo + license line on every frame), so it is not required in the spoken script.
  return errs;
}
const plain = s => s.replace(/\*/g, '');
// Words the Spanish voice would spell letter by letter. Spoken text only; captions and screen keep the original.
// ITIN is said the Spanish way, "í-tin" (any case: ITIN, Itin, itin).
export const PRONOUNCE = { BINSR: 'binser', ITIN: 'ítin' };
const speakable = s => plain(s).replace(/\b[A-ZÁÉÍÓÚÑ]{2,}\b/g, w => PRONOUNCE[w] ?? w).replace(/(^|[^\p{L}])itin(?![\p{L}])/giu, '$1ítin');
// Acronyms the voice would spell out: any ALL-CAPS word of 2+ letters that is not the CTA keyword and not in PRONOUNCE.
const acronyms = (s, keyword) => [...new Set((plain(s).match(/\b[A-ZÁÉÍÓÚÑ]{2,}\b/g) || []).filter(w => w !== keyword && !(w in PRONOUNCE)))];
const words = s => plain(s).split(/\s+/).filter(Boolean).length;

// ---------- HeyGen ----------
const HG = 'https://api.heygen.com';
async function hg(method, p, body) {
  if (env.MOCK_HEYGEN) return mockHeygen(method, p, body);
  const r = await fetch(HG + p, { method, headers: { 'X-Api-Key': env.HEYGEN_API_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = { raw: txt.slice(0, 400) }; }
  if (!r.ok || j.error) throw new Error(`HeyGen ${p} ${r.status}: ${JSON.stringify(j.error || j).slice(0, 400)}`);
  return j;
}
// Avatar 6 (ENGINE=a6 or a6turbo): HeyGen's newer model, only on the v3 Application API. Same green-screen
// approach as FX mode: HeyGen cuts Josh out onto green, the engine keys it and builds the scene itself.
const A6 = { a6: 'heygen-avatar-6', a6turbo: 'heygen-avatar-6-turbo' };
async function submitClipA6(text, job) {
  const body = { type: 'avatar', avatar_id: job.avatarId, script: speakable(text), voice_id: job.voiceId,
    engine: { type: A6[job.engine] }, resolution: '1080p', aspect_ratio: '9:16', title: 'HomePros A6 test' };
  if (job.bgUrl || job.green) {
    body.remove_background = true;
    body.background = job.green ? { type: 'color', value: '#00FF00' } : { type: 'image', url: job.bgUrl };
  }
  const j = await hg('POST', '/v3/videos', body);
  const id = j.data?.video_id || j.video_id || j.data?.id;
  if (!id) throw new Error('Avatar 6 submit: no video id in ' + JSON.stringify(j).slice(0, 300));
  return 'v3:' + id;
}
async function submitClip(text, job) {
  if (A6[job.engine]) return submitClipA6(text, job);
  const character = job.avatarType === 'avatar'
    ? { type: 'avatar', avatar_id: job.avatarId, avatar_style: 'normal' }
    : { type: 'talking_photo', talking_photo_id: job.avatarId, use_avatar_iv_model: job.engine !== 'iii' };
  // Background swap: HeyGen cuts the avatar out of its own background (matting) and puts our image behind it.
  if (job.bgUrl || job.green) character.matting = true;
  const scene = { character, voice: { type: 'text', input_text: speakable(text), voice_id: job.voiceId } };
  if (job.green) scene.background = { type: 'color', value: '#00FF00' }; // FX mode: engine keys the green and builds the scene itself
  else if (job.bgUrl) scene.background = { type: 'image', url: job.bgUrl, fit: 'cover' };
  const j = await hg('POST', '/v2/video/generate', {
    video_inputs: [scene],
    dimension: { width: W, height: H },
  });
  return j.data.video_id;
}
async function waitClip(id) {
  if (id.startsWith('v3:')) {
    const v = id.slice(3);
    for (let i = 0; i < 160; i++) {
      const j = await hg('GET', `/v3/videos/${v}`);
      const d = j.data || j;
      if (d.status === 'completed') return d.video_url;
      if (d.status === 'failed' || d.status === 'cancelled') throw new Error(`HeyGen A6 render ${v} ${d.status}: ${JSON.stringify(d.failure_code || d.error || d).slice(0, 300)}`);
      await sleep(15000);
    }
    throw new Error(`HeyGen A6 render ${v} timed out`);
  }
  for (let i = 0; i < 120; i++) {
    const j = await hg('GET', `/v1/video_status.get?video_id=${id}`);
    const d = j.data || {};
    if (d.status === 'completed') return d.video_url;
    if (d.status === 'failed') throw new Error(`HeyGen render ${id} failed: ${JSON.stringify(d.error).slice(0, 300)}`);
    await sleep(15000);
  }
  throw new Error(`HeyGen render ${id} timed out`);
}
function mockHeygen(method, p, body) { // local testing only: fake clip whose length follows the word count
  if (method === 'POST') return { data: { video_id: 'mock:' + Math.max(2, words(body.video_inputs[0].voice.input_text) / 2.6).toFixed(2) } };
  return { data: { status: 'completed', video_url: p.split('video_id=')[1] } };
}
async function download(url, out) {
  if (url.startsWith('mock:')) {
    const d = url.slice(5);
    run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=s=720x1280:r=25:d=${d}`, '-f', 'lavfi', '-i', `sine=frequency=330:duration=${d}`, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out]);
    return;
  }
  const r = await fetch(url); if (!r.ok) throw new Error(`download ${r.status}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}

// FRAME=full: full-body looks render small with feet showing. Scale the avatar up (knees up) and keep the head
// near the top, so the face reads on a phone and there is no floor to float over. FG_SCALE / FG_HEAD tune it.
const FULL = env.FRAME === 'full';
// REALISM (default on with FRAME=full): soft-focus background like a real camera, a touch of softness on the avatar
// so both share one look, and light film grain over the whole frame so nothing reads as a pasted green screen.
const HOOK_FACE = env.HOOK_FACE ? env.HOOK_FACE === '1' : FULL;
const REAL = env.REALISM ? env.REALISM === '1' : FULL;
const bgSoft = () => REAL ? `,gblur=sigma=${env.BG_BLUR || 9}` : '';
const fgSoft = () => REAL ? `,gblur=sigma=${env.FG_SOFT || 0.6}` : '';
const grain = () => REAL ? `,noise=alls=${env.GRAIN || 5}:allf=t` : '';
function fullFrame(topAt) {
  if (!FULL) return '';
  const S = Number(env.FG_SCALE || 1.5), head = Number(env.FG_HEAD || 0.267), top = topAt ?? Number(env.FG_TOP || 0.12);
  const sw = Math.round(W * S / 2) * 2, sh = Math.round(H * S / 2) * 2;
  const x = Math.round((sw - W) / 2), y = Math.max(0, Math.round(H * (head * S - top)));
  return `,scale=${sw}:${sh},crop=${W}:${H}:${x}:${y}`;
}
// HeyGen API wallet balance in USD (null if unavailable). Used to log the real cost of each batch.
async function wallet() {
  if (env.MOCK_HEYGEN) return null;
  try { const j = await hg('GET', '/v3/users/me'); const b = Number(j.data?.wallet?.remaining_balance); return isNaN(b) ? null : b; }
  catch (e) { log('wallet check failed:', e.message); return null; }
}

// ---------- media helpers ----------
function run(cmd, args) { execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] }); }
const size = f => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', f]).toString().trim();
const dur = f => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
function fontsCSS() {
  const f = (fam, w, file) => `@font-face{font-family:"${fam}";font-weight:${w};font-display:block;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(ROOT, 'fonts', file)).toString('base64')}) format("woff2")}`;
  return [600, 700, 800, 900].map(w => f('Montserrat', w, `montserrat-latin-${w}-normal.woff2`)).join('') + f('JetBrains Mono', 500, 'jetbrains-mono-latin-500-normal.woff2');
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
function fill(name, vars) {
  let h = fs.readFileSync(path.join(ROOT, 'templates', name), 'utf8').replace('/*FONTS*/', fontsCSS()).replace('/*BASE*/', fs.readFileSync(path.join(ROOT, 'templates', 'base.css'), 'utf8'));
  for (const [k, v] of Object.entries(vars)) h = h.replaceAll(`{{${k}}}`, v);
  return h;
}
let browser;
async function page(html, work, name) {
  browser ||= await chromium.launch({ executablePath: env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
  const f = path.join(work, name); fs.writeFileSync(f, html);
  const p = await browser.newPage({ viewport: { width: W, height: H } });
  await p.goto('file://' + f); await p.waitForFunction('window.__ready === true', null, { timeout: 30000 });
  return p;
}
async function renderAnim(html, seconds, out, work) {
  const p = await page(html, work, path.basename(out) + '.html');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'veryfast', out]);
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) {
    await p.evaluate(ms => window.seek(ms), (i / FPS) * 1000);
    const png = await p.screenshot({ type: 'png' });
    if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((res, rej) => ff.on('close', c => c ? rej(new Error('ffmpeg ' + c)) : res())); await p.close();
}
async function renderPNG(html, out, work) {
  const p = await page(html, work, path.basename(out) + '.html');
  fs.writeFileSync(out, await p.screenshot({ type: 'png', omitBackground: true })); await p.close();
}
function hookLines(screen) {
  return screen.split('/').map(s => s.trim()).filter(Boolean).map(l => {
    const m = l.match(/^\*(.+)\*$/);
    return `<span class="ln"><span>${m ? `<span class="hl">${esc(m[1])}</span>` : esc(l)}</span></span>`;
  }).join('');
}
// Captions: 2-3 word chunks, timed by character length across the spoken duration. *words* in the body turn gold.
function captionsASS(body, seconds) {
  const toks = body.split(/\s+/).filter(Boolean).map(w => ({ w: plain(w).toUpperCase(), gold: /\*/.test(w) }));
  const chunks = []; let cur = [];
  for (const t of toks) { cur.push(t); const len = cur.map(x => x.w).join(' ').length; if (cur.length === 3 || len > 16 || /[.,;:?!]$/.test(t.w)) { chunks.push(cur); cur = []; } }
  if (cur.length) chunks.push(cur);
  const start = 0.15, end = Math.max(start + 1, seconds - 0.25);
  const total = chunks.reduce((s, c) => s + c.map(x => x.w).join(' ').length + 2, 0);
  const ts = s => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = (s % 60).toFixed(2).padStart(5, '0'); return `${h}:${String(m).padStart(2, '0')}:${x}`; };
  let t = start; const ev = [];
  for (const c of chunks) {
    const d = (end - start) * (c.map(x => x.w).join(' ').length + 2) / total;
    const txt = c.map(x => x.gold ? `{\\c&H00BFFD&}${x.w}{\\c&HFFFFFF&}` : x.w).join(' ');
    ev.push(`Dialogue: 0,${ts(t)},${ts(t + d)},Cap,,0,0,0,,{\\fad(60,0)}${txt}`); t += d;
  }
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Cap,${env.CAPTION_FONT || 'Montserrat Thin Black'},92,&H00FFFFFF,&H00FFFFFF,&H000B0B0B,&H64000000,0,0,0,0,100,100,-1,0,1,7,3,5,80,80,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
    ev.map(e => e.replace('{\\fad', '{\\pos(540,1060)\\fad')).join('\n') + '\n';
}

let CLIPSEC = 0; // seconds of HeyGen video rendered fresh in this batch (for $/minute)
// ---------- main ----------
// A job can hold one script or a whole batch (several "SCRIPT #" blocks). Each script runs on its own;
// one bad script is skipped and logged, the rest still render.
async function main() {
  const raw = env.JOB_B64 ? Buffer.from(env.JOB_B64, 'base64').toString('utf8') : (env.JOB_FILE ? fs.readFileSync(env.JOB_FILE, 'utf8') : null);
  if (!raw) { log('No job set. Idle.'); return; }
  const scripts = raw.trim().startsWith('{') ? [raw] : raw.split(/(?=SCRIPT\s*#\s*\d+)/i).map(s => s.trim()).filter(s => /SCRIPT\s*#/i.test(s));
  log(`Batch: ${scripts.length} script(s)`);
  const before = await wallet();
  // Cost meter: HeyGen auto-reload can top up the wallet mid-batch and hide spending in a simple before/after.
  // Read the balance every 15s and add up only the drops (spend) and the rises (reloads) separately.
  const meter = { last: before, spent: 0, reloads: 0 };
  const tick = async () => { const b = await wallet(); if (b == null || meter.last == null) { meter.last ??= b; return; }
    if (b < meter.last - 0.001) { meter.spent += meter.last - b; log(`WALLET -$${(meter.last - b).toFixed(2)} (now $${b.toFixed(2)})`); }
    else if (b > meter.last + 0.001) { meter.reloads += b - meter.last; log(`WALLET RELOAD +$${(b - meter.last).toFixed(2)} (now $${b.toFixed(2)})`); }
    meter.last = b; };
  const timer = before != null ? setInterval(() => { tick().catch(() => {}); }, 15000) : null;
  let rendered = 0;
  const name = s => (s.match(/SCRIPT\s*#\s*\d+/i) || ['?'])[0];
  // Pass 1: send every script's clips to HeyGen up front so they render side by side (same cost, much less waiting).
  for (const s of scripts) {
    try { if (await runOne(s, true)) rendered++; } catch (e) { log('SUBMIT FAILED:', name(s), e.message); }
  }
  // Pass 2: wait for each script's clips and build the finished video.
  for (const s of scripts) {
    try { await runOne(s); } catch (e) { log('SCRIPT FAILED:', name(s), e.message); }
  }
  if (timer) { clearInterval(timer); await new Promise(r => setTimeout(r, 20000)); await tick(); } // let late charges land
  if (timer) log(`COST TRUE: spent $${meter.spent.toFixed(2)} (reloads +$${meter.reloads.toFixed(2)} excluded) on ${rendered} new video(s), ${CLIPSEC.toFixed(1)}s of new HeyGen video` +
    (rendered ? `, $${(meter.spent / rendered).toFixed(2)} per video` : '') + (CLIPSEC ? `, $${(meter.spent / CLIPSEC * 60).toFixed(2)} per minute` : ''));
  const after = await wallet();
  if (before != null && after != null) {
    const spent = before - after;
    log(`COST batch: wallet $${before.toFixed(2)} -> $${after.toFixed(2)}, spent $${spent.toFixed(2)} on ${rendered} new video(s)` +
      (rendered ? `, ~$${(spent / rendered).toFixed(2)} per video` : ''));
  }
  log('BATCH DONE');
}
async function runOne(raw, submitOnly = false) {
  const parsed = parseScript(raw);
  const isAgent = /agent/i.test(parsed.audience || '');
  // AGENT scripts use their own look when AGENT_AVATAR_ID is set (suit); CONSUMER scripts use AVATAR_ID (striped shirt).
  const job = { avatarId: (isAgent && env.AGENT_AVATAR_ID) || env.AVATAR_ID, avatarType: (isAgent && env.AGENT_AVATAR_ID ? env.AGENT_AVATAR_TYPE : env.AVATAR_TYPE) || 'talking_photo',
    voiceId: env.VOICE_ID, engine: env.ENGINE || 'iv', count: '', ...parsed };
  const en = job.lang === 'EN'; job.en = en;
  // Optional background image from assets/backgrounds/ (already 1080x1920, so it fills the portrait frame).
  // AGENT_BACKGROUND / BACKGROUND = file name, e.g. "studio.jpg". Unset = avatar keeps its own background.
  job.background = (isAgent && env.AGENT_BACKGROUND) || env.BACKGROUND || '';
  job.green = env.FX === '1';
  if (job.only) job.variants = job.variants.filter(v => job.only.includes(v.key));
  const errs = validate(job);
  if (errs.length) { log('JOB REJECTED:', errs.join(' | ')); return; }
  job.count ||= job.number ? (env.SERIES_TOTAL ? `${String(job.number).padStart(2, '0')} / ${env.SERIES_TOTAL}` : `#${String(job.number).padStart(2, '0')}`) : '';
  job.chip ||= job.number ? `Mito #${String(job.number).padStart(2, '0')}` : 'HomePros';
  job.kicker ||= 'Nadie te lo dice';
  const id = crypto.createHash('sha1').update(JSON.stringify([job.variants, job.body, job.cta, job.avatarId, job.voiceId, job.engine, job.avatarType, ...(job.background ? [job.background] : []), ...(job.green ? ['green'] : [])])).digest('hex').slice(0, 12);
  if (A6[job.engine] && !job.lookChecked) {
    try { const l = await hg('GET', `/v3/avatars/looks/${job.avatarId}`); log('A6 look engines:', JSON.stringify(l.data?.supported_api_engines ?? l.data ?? l).slice(0, 300)); }
    catch (e) { log('A6 look check failed:', e.message); }
  }
  if (job.background && !job.green) {
    const f = path.join(ROOT, 'assets', 'backgrounds', path.basename(job.background));
    if (!fs.existsSync(f)) { log('JOB REJECTED: background not found', job.background); return; }
    job.bgUrl = await putFile(`assets/backgrounds/${path.basename(f)}`, fs.readFileSync(f), 'image/jpeg');
  }
  const pre = `jobs/${job.number ? 'script' + String(job.number).padStart(2, '0') + '-' : ''}${id}`;
  const state = (await getJSON(`${pre}/state.json`)) || { clips: {} };
  // RECOMPOSE=1 rebuilds a finished job from the clips HeyGen already rendered (no new HeyGen cost).
  if (state.done && env.RECOMPOSE === '1') { log('Recomposing from existing clips'); delete state.done; }
  if (state.done) { if (submitOnly) return false; log('Already finished:'); for (const u of Object.values(state.outputs)) log('RESULT', `SCRIPT ${job.number ?? id}`, 'done', u); return; }

  // cost guard: estimate seconds before spending anything
  const texts = { body: job.body, cta: job.cta, ...Object.fromEntries(job.variants.map(v => ['hook' + v.key, v.spoken])) };
  const estSec = Object.values(texts).reduce((s, t) => s + words(t) / 2.6 + 0.6, 0);
  const rate = { talking_photo: { iv: 0.0385, iii: 0.0165 }, avatar: { iv: 0.0805, iii: 0.01, v: 0.12, a6: 0.10, a6turbo: 0.05 } }[job.avatarType]?.[job.engine] ?? 0.12;
  log(`Job ${pre}: ${job.variants.length} hook(s), ~${estSec.toFixed(0)}s of avatar video, est. $${(estSec * rate).toFixed(2)}`);
  if (estSec > Number(env.MAX_SECONDS || 150)) { log(`JOB REJECTED: ~${estSec.toFixed(0)}s exceeds MAX_SECONDS`); return; }

  // VOICE_ID=list: print this account's Josh avatars/looks and voices, render nothing
  if (job.voiceId === 'list') {
    try { const vj = await hg('GET', '/v2/voices'); for (const v of (vj.data?.voices || []).filter(v => /josh|marquez/i.test(v.name))) log('LIST VOICE:', v.voice_id, '|', v.name, '|', v.language || ''); } catch (e) { log('LIST voices failed:', e.message); }
    try { const aj = await hg('GET', '/v2/avatars'); for (const a of [...(aj.data?.avatars || []), ...(aj.data?.talking_photos || [])].filter(a => /josh|marquez/i.test(a.avatar_name || a.talking_photo_name || ''))) log('LIST AVATAR:', a.avatar_id || a.talking_photo_id, '|', a.avatar_name || a.talking_photo_name, '|', a.type || ''); } catch (e) { log('LIST avatars failed:', e.message); }
    try { const gj = await hg('GET', '/v2/avatar_group.list?include_public=false'); for (const g of (gj.data?.avatar_group_list || [])) { log('LIST GROUP:', g.id, '|', g.name); try { const lj = await hg('GET', `/v2/avatar_group/${g.id}/avatars`); for (const a of (lj.data?.avatar_list || [])) log('LIST LOOK:', a.id || a.avatar_id, '|', a.name || a.avatar_name, '|', a.status || ''); } catch (e) { log('LIST looks failed:', e.message); } } } catch (e) { log('LIST groups failed:', e.message); }
    try { const l = await hg('GET', `/v3/avatars/looks/${job.avatarId}`); log('CURRENT LOOK engines:', JSON.stringify(l.data?.supported_api_engines ?? l.data ?? l).slice(0, 200)); } catch {}
    return;
  }
  // Voice check: confirm the voice exists in this HeyGen account before spending anything
  if (env.VOICE_CHECK) {
    try {
      const vj = await hg('GET', '/v2/voices');
      const list = vj.data?.voices || [];
      const hit = list.find(v => v.voice_id === job.voiceId);
      log('VOICE CHECK:', hit ? `found ${job.voiceId} (${hit.name}, ${hit.language || ''})` : `NOT FOUND ${job.voiceId}`);
      for (const v of list.filter(v => /josh|marquez|eleven|clone/i.test(`${v.name} ${v.type || ''} ${v.provider || ''}`)).slice(0, 15))
        log('VOICE CANDIDATE:', v.voice_id, '|', v.name, '|', v.language || '', '|', v.type || v.provider || '');
      if (!hit) { log('JOB REJECTED: voice not in HeyGen account'); return; }
    } catch (e) { log('VOICE CHECK failed:', e.message); }
  }
  // CLIPS='{"body":"<heygen video id>",...}' uses clips that already exist in HeyGen instead of rendering new ones
  if (env.CLIPS) Object.assign(state.clips, env.CLIPS.trim().startsWith('{') ? JSON.parse(env.CLIPS) : Object.fromEntries(env.CLIPS.split(',').map(x => x.split('=')).map(([k, ...v]) => [k.trim(), v.join('=').trim()])));
  if (env.CLIPS) log('Reusing HeyGen clips (no new HeyGen cost):', JSON.stringify(state.clips));
  // 1. submit every clip once (IDs saved immediately)
  for (const [k, t] of Object.entries(texts)) if (!state.clips[k]) {
    state.clips[k] = await submitClip(t, job); job.newClips = true; await putJSON(`${pre}/state.json`, state); log('submitted', k, state.clips[k]);
  }
  if (submitOnly) return !!job.newClips;
  // 2. wait + download
  const work = fs.mkdtempSync('/tmp/job-');
  const clip = {};
  for (const [k, vid] of Object.entries(state.clips)) { const url = await waitClip(vid); clip[k] = path.join(work, 'clip-' + k + '.mp4'); await download(url, clip[k]); if (job.newClips) CLIPSEC += dur(clip[k]); log('clip ready', k, dur(clip[k]).toFixed(1) + 's', size(clip[k])); }

  // 3. shared pieces: body segment with name card + captions, end card with CTA voice
  await renderPNG(fill('card.html', { CARD_MODE: FULL ? 'full' : env.CARD_MODE === 'cover' ? 'cover' : '', LIVE: en ? 'HomePros · Real Estate' : 'HomePros · Bienes raíces' }), path.join(work, 'card.png'), work);
  const bodyLen = dur(clip.body);
  fs.writeFileSync(path.join(work, 'cap.ass'), captionsASS(job.body, bodyLen));
  const fontsdir = path.join(ROOT, 'fonts');
  const blurIn = makeBlurMask(work, bodyLen);
  const fx = env.FX === '1' ? await buildFx(job, bodyLen, work) : null;
  const pops = fx ? await buildPops(job, bodyLen, work) : null;
  const music = pickMusic(job);
  if (music) log('music', path.basename(music));
  const idx = 2 + (blurIn.length ? 1 : 0);
  // One version per video: ZOOMS=multi (production default) = Snap + 2 extra punch-ins; otherwise the Snap punch-in only
  const zmode = (job.zooms || env.ZOOMS || '').toLowerCase();
  const versions = [['', fx ? (/multi|ab/.test(zmode) ? fx.zoomsB : fx.zoomsA) : null]];
  const bg = fx ? pickBackground(job) : null;
  if (bg) log('background', path.basename(bg));
  for (const [tag, zooms] of versions) {
    const extra = [];
    let base = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1`;
    const sfx = fx ? fx.sfxFor(zooms, tag, pops?.sfx || []) : null;
    if (fx) {
      // GREEN mode: key the avatar off its green background, then stack background photo -> back effects -> avatar
      extra.push('-loop', '1', '-t', (bodyLen + 1).toFixed(2), '-i', bg, '-i', fx.back, '-i', fx.front || fx.back);
      if (sfx) extra.push('-i', sfx);
      const [ib, iback] = [idx, idx + 1];
      base = `[${ib}:v]scale=${W}:${H},fps=${FPS},setsar=1${bgSoft()}[bgi];[${iback}:v]setpts=PTS-STARTPTS[bk];[bgi][bk]overlay=0:0:eof_action=pass[bgx];` +
        `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1${fullFrame()},chromakey=0x00FF00:0.16:0.06,despill=type=green${matchFilter(bg)}${fgSoft()}[fg];` +
        `[bgx][fg]overlay=0:0:shortest=1${grain()}`;
    }
    const front = fx?.front ? `[o0];[${idx + 2}:v]setpts=PTS-STARTPTS+${fx.frontStart.toFixed(3)}/TB[fr];[o0][fr]overlay=0:0:eof_action=pass` : '';
    // extra inputs after the effects track: pops layer, then music
    let next = idx + 3 + (sfx ? 1 : 0), popIn = null, musIn = null;
    if (pops) { extra.push('-i', pops.file); popIn = next++; }
    if (music) { extra.push('-stream_loop', '-1', '-i', music); musIn = next++; }
    const popF = pops ? `[o1];[${popIn}:v]setpts=PTS-STARTPTS+${pops.start.toFixed(3)}/TB[pp];[o1][pp]overlay=0:0:eof_action=pass` : '';
    // audio: voice (+ effects) (+ music ducked under the voice, very low)
    const mv = Number(env.MUSIC_VOL || 0.14);
    const aVoice = `[0:a]aresample=48000,aformat=channel_layouts=stereo${music ? ',asplit=2[va][vk]' : '[va]'}`;
    const aSfx = sfx ? `;[${idx + 3}:a]aresample=48000,aformat=channel_layouts=stereo[sa]` : '';
    const aMus = music ? `;[${musIn}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${bodyLen.toFixed(2)},volume=${mv},afade=t=in:d=0.8,afade=t=out:st=${Math.max(0, bodyLen - 1.2).toFixed(2)}:d=1.2[m0];[m0][vk]sidechaincompress=threshold=0.02:ratio=5:attack=20:release=400[mu]` : '';
    const parts = ['[va]', sfx ? '[sa]' : '', music ? '[mu]' : ''].filter(Boolean);
    const audio = `${aVoice}${aSfx}${aMus};${parts.join('')}${parts.length > 1 ? `amix=inputs=${parts.length}:duration=first:normalize=0` : 'anull'}[a]`;
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', clip.body, '-i', path.join(work, 'card.png'), ...blurIn, ...extra, '-filter_complex',
      `${base}${blurFilter()}${fx ? snapFilter(zooms) : motionFilter(job.body, bodyLen)}[v];[v][1:v]overlay=0:0,ass=${path.join(work, 'cap.ass')}:fontsdir=${fontsdir}${fx?.front ? front : ''}${pops ? (fx?.front ? popF : popF.replace('[o1]', '[o0]').replace('[o1][pp]', '[o0][pp]')) : ''}[o];${audio}`,
      '-map', '[o]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '160k', path.join(work, `seg-body${tag}.mp4`)]);
  }
  const ctaLen = dur(clip.cta), endLen = Math.max(3.6, ctaLen + 1.0);
  const kw = (job.keyword || (/agent/i.test(job.audience || '') ? (en ? 'AGENT' : 'AGENTE') : (en ? 'HOUSE' : 'CASA'))).toUpperCase().replace(/[^A-ZÁÉÍÓÚÑ]/g, '');
  const agent = /agent/i.test(job.audience || '');
  const endVars = en
    ? { Q: agent ? 'Are you an agent?' : 'Got this question?', KW: esc(kw), N: String(kw.length), W: (kw.length * 1.1).toFixed(1), COMMENT: 'Comment',
        SUB: agent ? "I'll send you the info by message." : "I'll send you the answer by message.<br>No pressure, no commitment.",
        DISCLAIMER: 'Educational information. Not legal or financial advice.' }
    : { Q: agent ? '¿Eres agente?' : '¿Tienes esta duda?', KW: esc(kw), N: String(kw.length), W: (kw.length * 1.1).toFixed(1), COMMENT: 'Comenta',
        SUB: agent ? 'Te mando la información por mensaje.' : 'Te mando la respuesta por mensaje.<br>Sin pena, sin compromiso.',
        DISCLAIMER: 'Información educativa. No es asesoría legal ni financiera.' };
  await renderAnim(fill('end.html', endVars), endLen, path.join(work, 'end.mp4'), work);
  voiceOver(path.join(work, 'end.mp4'), clip.cta, endLen, path.join(work, 'seg-end.mp4'), 0.35);

  // progress bar strip (gradient), slid across the whole video
  run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `gradients=s=${W}x10:c0=0x147EFB:c1=0xFDBF00:x0=0:y0=0:x1=${W}:y1=0:d=1`, '-frames:v', '1', path.join(work, 'bar.png')]);

  // 4. one finished video per hook variant
  const outputs = {};
  for (const v of job.variants) for (const [tag] of versions) {
    const hk = clip['hook' + v.key], hookLen = Math.max(2.8, dur(hk) + 0.35);
    if (HOOK_FACE && bg) {
      // Hook over Josh's face (not a black card), so the first frame and the Instagram grid cover show him.
      // Head sits lower (FG_TOP 0.21) so it survives the 3:4 grid crop; the headline sits in the lower half.
      const ov = path.join(work, `hookface${v.key}.mov`);
      await renderAlpha(fill('hook-face.html', { CHIP: esc(job.chip), KICKER: esc(job.kicker), LINES: hookLines(v.screen) }), hookLen, ov, work);
      run('ffmpeg', ['-y', '-loglevel', 'error', '-i', hk, '-loop', '1', '-t', (hookLen + 0.5).toFixed(2), '-i', bg, '-i', ov, '-filter_complex',
        `[1:v]scale=${W}:${H},fps=${FPS},setsar=1${bgSoft()}[bg];` +
        `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1${fullFrame(0.21)},chromakey=0x00FF00:0.16:0.06,despill=type=green${matchFilter(bg)}${fgSoft()},tpad=stop_mode=clone:stop_duration=2[fg];` +
        `[bg][fg]overlay=0:0${grain()}[b];[b][2:v]overlay=0:0[v];[0:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`,
        '-map', '[v]', '-map', '[a]', '-t', hookLen.toFixed(3), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '160k', path.join(work, `seg-hook${v.key}.mp4`)]);
    } else {
    await renderAnim(fill('hook.html', { CHIP: esc(job.chip), KICKER: esc(job.kicker), COUNT: esc(job.count), LINES: hookLines(v.screen) }), hookLen, path.join(work, `hook${v.key}.mp4`), work);
    voiceOver(path.join(work, `hook${v.key}.mp4`), hk, hookLen, path.join(work, `seg-hook${v.key}.mp4`), 0.0);
    }
    const out = path.join(work, `final-${v.key}${tag}.mp4`);
    const total = hookLen + dur(path.join(work, `seg-body${tag}.mp4`)) + endLen;
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(work, `seg-hook${v.key}.mp4`), '-i', path.join(work, `seg-body${tag}.mp4`), '-i', path.join(work, 'seg-end.mp4'), '-loop', '1', '-i', path.join(work, 'bar.png'), '-filter_complex',
      `[0:v][0:a][1:v][1:a][2:v][2:a]concat=n=3:v=1:a=1[cv][ca];[cv][3:v]overlay=x='-${W}+${W}*t/${total.toFixed(3)}':y=0:shortest=1[v];[ca]loudnorm=I=-14:TP=-1.5:LRA=11[a]`,
      '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', out]);
    const name = `HomePros-${job.number ? 'Script' + String(job.number).padStart(2, '0') : id}${job.variants.length > 1 ? '-Hook' + v.key : ''}${tag}.mp4`;
    outputs[v.key + tag] = await putFile(`${pre}/${name}`, fs.readFileSync(out), 'video/mp4');
    log('RESULT', `SCRIPT ${job.number ?? id}${tag}`, `${dur(out).toFixed(1)}s`, outputs[v.key + tag]);
  }
  await putJSON(`${pre}/state.json`, { ...state, done: true, outputs, caption: job.caption, hashtags: job.hashtags });
  log('JOB DONE', pre);
  return !!job.newClips;
}
// BLUR_BOX="x,y,w,h" (1080x1920 coordinates): blurs a band of the avatar video, e.g. captions burned into the
// avatar's training footage. Applied before the name card and our captions, so those stay sharp on top.
// BLUR_AVATAR limits the blur to the avatar whose footage has the burned-in text; other avatars are left alone.
const blurBox = () => { if (env.BLUR_AVATAR && env.AVATAR_ID !== env.BLUR_AVATAR) return null; const b = (env.BLUR_BOX || '').split(',').map(Number); return b.length === 4 && !b.some(isNaN) ? b : null; };
// soft-edged mask so the blurred band fades out instead of showing a hard rectangle
function makeBlurMask(work, seconds) {
  const b = blurBox(); if (!b) return [];
  const [, , w, h] = b, f = path.join(work, 'blurmask.png'), e = 26;
  run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}`, '-vf',
    `drawbox=x=${e}:y=${e}:w=${w - 2 * e}:h=${h - 2 * e}:color=white:t=fill,gblur=sigma=${e / 2},format=gray`, '-frames:v', '1', f]);
  return ['-loop', '1', '-t', (seconds + 1).toFixed(2), '-i', f]; // bounded so the encode always ends
}
function blurFilter() {
  const b = blurBox(); if (!b) return '';
  const [x, y, w, h] = b;
  return `,split[bg][bb];[2:v]format=gray[mk];[bb]crop=${w}:${h}:${x}:${y},gblur=sigma=30,format=yuva420p[b0];[b0][mk]alphamerge=shortest=1[bl];[bg][bl]overlay=${x}:${y}:shortest=1`;
}
// MOTION=1: punch-in "camera cuts". Shots follow the script's sentences (same timing model as the captions),
// alternating wide and tight (+15%, anchored low so the covered captions stay behind the bar), plus a quick
// white flash where the hook hands off to the body. Name bar and captions are drawn later, so they never move.
function motionShots(body, seconds) {
  const sents = plain(body).split(/(?<=[.?!])\s+/).map(x => x.trim()).filter(Boolean);
  const total = sents.reduce((a, x) => a + x.length + 2, 0), start = 0.15, end = Math.max(1, seconds - 0.25);
  let t = start; const shots = [];
  for (const x of sents) { const d = (end - start) * (x.length + 2) / total; shots.push([t, t + d]); t += d; }
  const merged = []; // no shot shorter than 1.6s; split anything longer than 5.5s
  for (const sh of shots) { const last = merged[merged.length - 1]; if (last && last[1] - last[0] < 1.6) last[1] = sh[1]; else merged.push([...sh]); }
  const out = [];
  for (const [a, b] of merged) { if (b - a > 5.5) { const m = (a + b) / 2; out.push([a, m], [m, b]); } else out.push([a, b]); }
  if (out.length) { out[0][0] = 0; out[out.length - 1][1] = seconds + 1; }
  return out;
}
function motionFilter(body, seconds) {
  if (env.MOTION !== '1') return '';
  const z = Number(env.MOTION_ZOOM || 1.15), zw = Math.round(W * z / 2) * 2, zh = Math.round(H * z / 2) * 2;
  const ay = Number(env.MOTION_ANCHOR_Y || 1100); // point that stays put when punching in
  const cx = Math.round((zw - W) / 2), cy = Math.max(0, Math.min(zh - H, Math.round(ay * z - ay)));
  const tight = motionShots(body, seconds).filter((_, i) => i % 2 === 1).map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join('+') || '0';
  return `,split[mw][mt];[mt]scale=${zw}:${zh},crop=${W}:${H}:${cx}:${cy}[mz];[mw][mz]overlay=0:0:enable='${tight}',fade=t=in:st=0:d=0.18:color=white`;
}
// ---------- body effects (FX=1) ----------
// When a phrase is spoken, estimated from its position in the body text (same timing model as the captions).
function phraseTime(body, phrase, seconds) {
  const norm = x => plain(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const b = norm(body), i = b.indexOf(norm(phrase).trim());
  if (i < 0) return null;
  const start = 0.15, end = Math.max(1, seconds - 0.25);
  return start + (end - start) * i / b.length;
}
// Punch-ins: [[start,end,zoom],...]. The Snap line gets +12%; optional extra ones (+8%) on short sentences.
function snapFilter(zooms) {
  if (!zooms?.length) return '';
  let f = '', n = 0;
  for (const [a, b, z] of zooms) {
    const zw = Math.round(W * z / 2) * 2, zh = Math.round(H * z / 2) * 2, ay = 1100;
    const cx = Math.round((zw - W) / 2), cy = Math.round(ay * z - ay);
    f += `,split[sw${n}][st${n}];[st${n}]scale=${zw}:${zh},crop=${W}:${H}:${cx}:${cy}[sz${n}];[sw${n}][sz${n}]overlay=0:0:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})'`;
    n++;
  }
  return f;
}
// ---------- backgrounds ----------
const BG_DIR = path.join(ROOT, 'assets', 'backgrounds');
function pickBackground(job) {
  if (job.bg && fs.existsSync(path.join(BG_DIR, path.basename(job.bg)))) return path.join(BG_DIR, path.basename(job.bg));
  if (job.bg) log('background not found, rotating instead:', job.bg);
  const all = fs.readdirSync(BG_DIR).filter(f => /\.(jpe?g|png)$/i.test(f) && (env.BG_ROTATE_STUDIO === '1' || f !== 'studio.jpg')).sort();
  if (!all.length) return path.join(BG_DIR, path.basename(env.BACKGROUND || 'studio.jpg'));
  return path.join(BG_DIR, all[Number(job.number || 0) % all.length]);
}
// Nudge the keyed avatar toward the background's brightness so it doesn't look pasted on (small, bounded change).
function matchFilter(bg) {
  if (env.BG_MATCH === '0') return '';
  try {
    const out = spawnSync('ffmpeg', ['-v', 'error', '-i', bg, '-vf', 'scale=64:-1,signalstats,metadata=print:file=-', '-f', 'null', '-'], { encoding: 'utf8' }).stdout;
    const y = Number((out.match(/YAVG=([\d.]+)/) || [])[1]);
    if (!y) return '';
    const b = Math.max(-0.04, Math.min(0.05, (y - 95) / 1400)); // studio plate ≈ 95 average luma
    return Math.abs(b) < 0.005 ? '' : `,eq=brightness=${b.toFixed(3)}`;
  } catch { return ''; }
}
// ---------- sound effects (HyperFrames rules: few and exact, peak one frame after the picture, rotate takes) ----------
const SFX = { pop: 0.119, 'click-soft': 0.072, whoosh: 0.162, 'whoosh-short': 0.162, 'impact-bass-1': 0.073, riser: 10.03 };
function buildSfx(events, seconds, work, tag = '') {
  const ev = events.filter(e => e.t >= 0 && e.t < seconds);
  if (!ev.length || env.SFX === '0') return null;
  const ins = [], parts = [];
  ev.forEach((e, i) => {
    const f = path.join(ROOT, 'assets', 'sfx', e.name + '.mp3');
    if (e.name === 'riser') { ins.push('-ss', (SFX.riser - e.len).toFixed(2), '-i', f); } else ins.push('-i', f);
    const start = e.name === 'riser' ? e.t - e.len : e.t + 1 / FPS - (SFX[e.name] || 0);
    parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${e.vol},adelay=${Math.max(0, Math.round(start * 1000))}:all=1[e${i}]`);
  });
  const out = path.join(work, `sfx${tag}.wav`);
  run('ffmpeg', ['-y', '-loglevel', 'error', ...ins, '-filter_complex',
    `${parts.join(';')};${ev.map((_, i) => `[e${i}]`).join('')}amix=inputs=${ev.length}:normalize=0:duration=longest,apad,atrim=0:${seconds.toFixed(3)}[a]`,
    '-map', '[a]', '-ar', '48000', out]);
  return out;
}
// transparent animation (alpha) for overlays
async function renderAlpha(html, seconds, out, work) {
  const p = await page(html, work, path.basename(out) + '.html');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-c:v', 'qtrle', '-pix_fmt', 'argb', out]);
  const n = Math.max(1, Math.round(seconds * FPS));
  for (let i = 0; i < n; i++) {
    await p.evaluate(ms => window.seek(ms), (i / FPS) * 1000);
    const png = await p.screenshot({ type: 'png', omitBackground: true });
    if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((res, rej) => ff.on('close', c => c ? rej(new Error('ffmpeg ' + c)) : res())); await p.close();
}
async function buildFx(job, bodyLen, work) {
  const T = ph => phraseTime(job.body, ph, bodyLen);
  // back layer: magazine headline behind the head, first ~2.8s
  const back = path.join(work, 'fx-back.mov');
  await renderAlpha(fill('fx-back.html', { HEADLINE: esc((job.headline || job.topic || '').toUpperCase()) }), job.headline ? 3.0 : 0.1, back, work);
  // front layer: callouts (left) + checklist (right), timed to when each word is spoken
  const items = [];
  for (const c of job.callouts || []) { const t = T(c); if (t != null) items.push({ kind: 'call', text: c, t }); }
  for (const c of job.checklist || []) { const t = T(c); if (t != null) items.push({ kind: 'check', text: c, t }); }
  const snapT = job.snap ? T(job.snap) : null;
  const snap = snapT != null ? [snapT, Math.min(bodyLen - 0.3, snapT + Math.max(1.4, plain(job.snap).length / 15))] : null;
  // zoomsA = the Snap line only; zoomsB = Snap + 2 extra punch-ins on short sentences
  const zoomsA = snap ? [[snap[0], snap[1], 1.12]] : [];
  const zoomsB = [...zoomsA, ...extraZooms(job.body, bodyLen, zoomsA, items)];
  // sound: whoosh on the headline, pop per callout, alternating soft click/pop per checklist item,
  // short riser into a bass hit on the Snap line, whoosh on each extra punch-in
  const sfxFor = (zooms, tag, more = []) => {
    const ev = [...more];
    if (job.headline) ev.push({ name: 'whoosh-short', t: 0.35, vol: 0.35 });
    let k = 0;
    for (const x of items) ev.push(x.kind === 'call' ? { name: 'pop', t: x.t + 0.25, vol: 0.4 } : { name: k++ % 2 ? 'pop' : 'click-soft', t: x.t + 0.22, vol: 0.45 });
    if (snap) ev.push({ name: 'riser', t: snap[0], len: 1.2, vol: 0.22 }, { name: 'impact-bass-1', t: snap[0], vol: 0.45 });
    for (const z of zooms.slice(1)) ev.push({ name: 'whoosh', t: z[0], vol: 0.3 });
    return buildSfx(ev, bodyLen, work, tag);
  };
  if (!items.length) return { back, front: null, frontStart: 0, snap, zoomsA, zoomsB, sfxFor };
  const s0 = Math.max(0, Math.min(...items.map(x => x.t)) - 0.3);
  const groupEnd = kind => { const ts = items.filter(x => x.kind === kind).map(x => x.t); return ts.length ? Math.max(...ts) + 2.6 : 0; };
  const endCall = groupEnd('call'), endCheck = groupEnd('check');
  const seconds = Math.min(bodyLen, Math.max(endCall, endCheck) + 0.6) - s0;
  const html = (kind, end) => items.filter(x => x.kind === kind).map((x, i) =>
    `<div class="${kind}" style="--in:${((x.t - s0) * 1000).toFixed(0)}ms;--out:${((end - s0) * 1000).toFixed(0)}ms;--i:${i}"><span>${esc(x.text)}</span></div>`).join('');
  const front = path.join(work, 'fx-front.mov');
  await renderAlpha(fill('fx-front.html', { EXTRA: FULL ? '.calls{top:1180px}.checks{top:1180px;right:44px}' : '', CALLS: html('call', endCall), CHECKS: html('check', endCheck) }), seconds, front, work);
  log('fx', `${items.length} item(s) from ${s0.toFixed(1)}s`, snap ? `snap ${snap.map(x => x.toFixed(1)).join('-')}` : '');
  return { back, front, frontStart: s0, snap, zoomsA, zoomsB, sfxFor };
}
// Pops: slam / stamp / versus moments on top of everything, timed to their spoken line (they may cover the face).
async function buildPops(job, bodyLen, work) {
  const T = ph => phraseTime(job.body, ph, bodyLen);
  const items = [];
  const rich = x => esc(x).replace(/\s*\/\s*/g, '\n').replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  for (const p of job.slams || []) { const t = T(p.phrase); if (t != null) items.push({ kind: 'slam', t, len: 1.5, text: p.text }); else log('pop phrase not in body:', p.phrase); }
  for (const p of job.stamps || []) { const t = T(p.phrase); if (t != null) items.push({ kind: 'stamp', t, len: 1.6, text: p.text }); else log('pop phrase not in body:', p.phrase); }
  for (const p of job.versus || []) { const t = T(p.phrase); if (t != null) items.push({ kind: 'vs', t, len: 4.4, text: p.text }); else log('pop phrase not in body:', p.phrase); }
  if (!items.length) return null;
  // never on top of the opening headline (it fills the first ~3 s of the body)
  const t0 = job.headline ? 3.2 : 0.2;
  for (const x of items) { if (x.t < t0) log('pop moved after the headline:', x.kind); x.t = Math.max(t0, Math.min(x.t, bodyLen - x.len - 0.2)); }
  const s0 = Math.max(0, Math.min(...items.map(x => x.t)) - 0.2);
  const end = Math.min(bodyLen, Math.max(...items.map(x => x.t + x.len)) + 0.4);
  const ms = v => ((v - s0) * 1000).toFixed(0) + 'ms';
  const html = items.map(x => {
    const v = `--in:${ms(x.t)};--in2:${ms(x.t + 0.5)};--out:${ms(x.t + x.len - 0.25)}`;
    if (x.kind === 'slam') return `<div class="pop slam" style="${v}"><div class="t">${rich(x.text)}</div></div>`;
    if (x.kind === 'stamp') return `<div class="pop stamp" style="${v}"><span>${rich(x.text)}</span></div>`;
    const [a, b] = x.text.split('|').map(s => s.trim()), card = (c, k, s) => { const [h, ...d] = s.split(':'); return `<div class="c ${c}"><div class="k">${k}</div><div><h3>${esc(h.trim())}</h3><p>${esc(d.join(':').trim())}</p></div></div>`; };
    return `<div class="pop vs" style="${v}">${card('c1', 'A', a || '')}<div class="mid">VS</div>${card('c2', 'B', b || '')}</div>`;
  }).join('');
  const out = path.join(work, 'fx-pop.mov');
  await renderAlpha(fill('fx-pop.html', { POPS: html }), end - s0, out, work);
  // sound for each pop (added to the body's effects track)
  const sfx = [];
  for (const x of items) {
    if (x.kind === 'slam') sfx.push({ name: 'whoosh-short', t: x.t - 0.05, vol: 0.4 }, { name: 'impact-bass-2', t: x.t + 0.1, vol: 0.45 });
    if (x.kind === 'stamp') sfx.push({ name: 'impact-bass-1', t: x.t + 0.08, vol: 0.5 });
    if (x.kind === 'vs') sfx.push({ name: 'whoosh', t: x.t, vol: 0.3 }, { name: 'pop', t: x.t + 0.55, vol: 0.4 });
  }
  log('pops', items.map(x => `${x.kind}@${x.t.toFixed(1)}`).join(' '));
  return { file: out, start: s0, sfx, spans: items.map(x => [x.t, x.t + x.len]) };
}
const MUSIC_DIR = path.join(ROOT, 'assets', 'music');
function pickMusic(job) {
  const m = (job.music || '').trim();
  if (/^off$/i.test(m) || (!m && env.MUSIC !== '1')) return null;
  const all = fs.existsSync(MUSIC_DIR) ? fs.readdirSync(MUSIC_DIR).filter(f => /\.(mp3|m4a|wav)$/i.test(f)).sort() : [];
  if (m && !/^on$/i.test(m) && fs.existsSync(path.join(MUSIC_DIR, path.basename(m)))) return path.join(MUSIC_DIR, path.basename(m));
  return all.length ? path.join(MUSIC_DIR, all[Number(job.number || 0) % all.length]) : null;
}
// 2 extra punch-ins (+8%) on the shortest sentences, at least 4s away from the Snap line and from each other,
// and not in the same second as a callout/checklist pop.
function extraZooms(body, seconds, taken, items) {
  const sents = plain(body).split(/(?<=[.?!;])\s+/).map(x => x.trim()).filter(x => x && !/^Soy Josh/i.test(x));
  const cands = sents.map(x => ({ x, t: phraseTime(body, x, seconds), n: words(x) })).filter(c => c.t != null && c.n <= 9).sort((a, b) => a.n - b.n);
  const out = [];
  for (const c of cands) {
    const all = [...taken, ...out];
    if (all.some(z => Math.abs(z[0] - c.t) < 4)) continue;
    if (items.some(i => Math.abs(i.t - c.t) < 0.8)) continue;
    if (c.t < 1.5 || c.t > seconds - 2) continue;
    out.push([c.t, Math.min(seconds - 0.3, c.t + Math.max(1.2, c.x.length / 15)), 1.08]);
    if (out.length === 2) break;
  }
  return out;
}
// silent animation + voice clip → one segment of exact length
function voiceOver(videoIn, voiceClip, seconds, out, delay) {
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', videoIn, '-i', voiceClip, '-filter_complex',
    `[0:v]fps=${FPS},setsar=1[v];[1:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(delay * 1000)}:all=1,apad[a]`,
    '-map', '[v]', '-map', '[a]', '-t', seconds.toFixed(3), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '160k', out]);
}

main().catch(e => { log('JOB FAILED:', e.message); }).finally(async () => {
  if (browser) await browser.close();
  if (env.STAY_ALIVE !== '0') { log('Idle (set a new JOB_B64 to run another).'); setInterval(() => {}, 1 << 30); }
});
