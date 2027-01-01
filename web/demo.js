// demo.js - the MGU demo's page (demo/server.js): the centre display as kit/emu/web/emu-app.js draws it (the app's
// renderer stream through the car's draw engine, gfx/mgu-gfx.js as WebAssembly; mouse = touchscreen, keyboard / wheel =
// iDrive controller; the HMI's app list), the cluster and the HUD the AK Cluster apps draw (WebGL), and the panel: one
// car for every app, the open app's settings. Sections marked "from kit/emu/web/emu-app.js" are that file's.
import { makeCockpit } from './cockpit.js';
import { makeLights } from './lights.js';
import { makeHud } from './hud.js';
import { makeMapView } from './mapview.js';
import { makeAdas } from './adas.js';
import { makeReplay } from './replay.js';
import { makeRoad } from './road.js';
import { decodeEtc2 } from './etc2.js';
const W = 1920, H = 720;
const $ = (s) => document.querySelector(s);
const el = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => { if (k === 'on') Object.entries(v).forEach(([n, f]) => e.addEventListener(n, f)); else if (k in e) e[k] = v; else e.setAttribute(k, v); });
  kids.forEach((k) => e.append(k));
  return e;
};
let canvas = $('#screen');
const stage = $('#stage');

/* ---------------- the renderer (may not be built yet) (from kit/emu/web/emu-app.js) ---------------- */
// One renderer per app connection run; a new one (fresh canvas, the old one destroyed) for another app, after the
// WebGL context was lost, or when the shared glyph atlases are full (reset() keeps them, as the car's daemon does).
let gfx = null, gfxErr = null, gfxMod = null, gfxApp = null, gfxGen = 0, errSeen = 0;
let pending = null;         // bytes that come while a new renderer is being made wait for it
let awaitReset = false;     // a replay was asked for: bytes before its 'reset' are dropped
const gfxLog = (l) => (s) => addLog([[l, 'renderer: ' + s]]);
const gfxTries = { app: null, n: 0 };
async function newGfx(app, replayAfter) {
  const gen = ++gfxGen;
  gfxApp = app; errSeen = 0;
  if (gfx) { try { gfx.destroy(); } catch (e) { /* lost already */ } gfx = null; }
  pending = [];
  const c = el('canvas', { id: 'screen', width: W, height: H });
  canvas.replaceWith(c); canvas = c;
  let g = null;
  const t0 = performance.now();
  try { g = await gfxMod.createGfx(c, { log: gfxLog('debug'), warn: gfxLog('warn'), onLost: () => { if (gen === gfxGen) renew('WebGL context lost'); } }); } catch (e) { gfxErr = e; console.warn('renderer:', e); }
  if (gen !== gfxGen) { if (g) g.destroy(); return; }    // a newer one was asked for meanwhile
  const ms = Math.round(performance.now() - t0);
  if (ms > 1500) addLog([['warn', 'renderer: made in ' + ms + ' ms']]);
  gfx = g; if (g) gfxErr = null;
  const q = pending; pending = null;
  if (replayAfter) { awaitReset = true; send({ t: 'replay' }); } else q.forEach(onBinary);
}
/** a new renderer with the connection so far (the server replays it) */
function renew(why) { addLog([['warn', 'renderer: ' + why + ': starting a new one']]); newGfx(gfxApp, true); }
try { gfxMod = await import('./gfx/mgu-gfx.js'); await newGfx(null); } catch (e) { gfxErr = e; console.warn('renderer:', e); }

/* ---------------- WebSocket ---------------- */
let ws = null;
const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
// (1.35.0) The panel and the physical stalk share ONE hold state. Release only after the last source is released.
const BC = (() => {
  const sources = new Map();
  let down = false, releaseOnReconnect = false;
  function sync() {
    const next = [...sources.values()].some(s => s.pointers.size || s.keys.size);
    if (next === down) return;
    down = next;
    if (ws && ws.readyState === 1) send({ t: 'key', k: 'bc', down });
    else if (!down) releaseOnReconnect = true;
  }
  function clear() {
    for (const s of sources.values()) { s.pointers.clear(); s.keys.clear(); }
    sync();
  }
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
  function bind(target) {
    const s = { pointers: new Set(), keys: new Set() };
    sources.set(target, s);
    target.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      target.focus({ preventScroll: true });
      try { target.setPointerCapture(e.pointerId); } catch (_) { /* already ended */ }
      s.pointers.add(e.pointerId); sync();
    });
    const up = e => { s.pointers.delete(e.pointerId); sync(); };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => target.addEventListener(ev, up));
    target.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault(); e.stopPropagation(); s.keys.add(e.key); sync();
    });
    target.addEventListener('keyup', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault(); e.stopPropagation(); s.keys.delete(e.key); sync();
    });
    target.addEventListener('blur', () => { s.keys.clear(); sync(); });
    // A click is not a second press; down/up already carry the actual held interval.
    target.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
  }
  return { bind, clear, reconnected() {
    if (releaseOnReconnect) { send({ t: 'key', k: 'bc', down: false }); releaseOnReconnect = false; }
  } };
})();
const Held = { hud: false };        // (1.26.0) an app holds the HUD's slot (its layers on 'hud')
const S = { apps: [], order: null, hidden: [], app: null, spec: null, values: {}, stack: [], closed: true, status: 'connecting', conn: { on: false }, focus: null, titles: {}, auto: [] };
// what arrived from the app (for the stats and "renderer not built")
const rx = { frames: 0, msgs: 0, bytes: 0, types: {}, sawFrame: false, feedErr: null };
const NAMES = { 1: 'HELLO', 2: 'PLACE', 3: 'SHOW', 4: 'ATLAS', 5: 'RAMP', 6: 'LAYER', 7: 'FRAME', 8: 'DROP_LAYER', 9: 'IMAGE/CLAIM', 10: 'GRAB/IMAGE', 11: 'DROP_IMAGE', 12: 'FPS', 13: 'VIDEO', 14: 'DROP_VIDEO',
  0x4d520001: 'X_MODE', 0x4d520002: 'X_GRAB', 0x4d520003: 'X_PIXMAP', 0x4d520004: 'X_PIXELS', 0x4d520005: 'X_PALETTE' };

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { send({ t: 'fps', n: 60 }); BC.reconnected(); conn(true); };
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') { onText(JSON.parse(e.data)); return; }
    if (awaitReset) return;
    const u8 = new Uint8Array(e.data);
    if (pending) pending.push(u8); else onBinary(u8);
  };
  ws.onclose = () => { BC.clear(); conn(false); setStatus('disconnected'); setTimeout(connect, 1000); };
}
function conn(on) { const c = $('#conn'); c.textContent = on ? '연결됨' : '연결 끊김'; c.className = 'pill ' + (on ? 'running' : 'disconnected'); }

function onBinary(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let show = false;
  for (let o = 0; o + 8 <= u8.length;) {
    const t = dv.getUint32(o, true), len = dv.getUint32(o + 4, true);
    rx.types[t] = (rx.types[t] || 0) + 1; rx.msgs++;
    if (t === 7) { rx.frames++; rx.sawFrame = true; }
    if (t === 3) show = true;
    o += 8 + len;
  }
  rx.bytes += u8.length;
  if (!gfx) return;
  let r = 0;
  try { r = gfx.feed(u8); } catch (e) { r = -1; rx.feedErr = e; }
  if (r === 1) { const ms = gfx.stats().lastMs; draws.n++; draws.sum += ms; if (ms > draws.max) draws.max = ms; }
  if (r < 0 && gfx.stats().lost) return;      // (onLost makes a new renderer)
  // a malformed message: the car's daemon ends the connection ("bad message"); the app reconnects
  if (r < 0 && !rx.dropped) {
    rx.dropped = true;
    const why = (gfx.stats().error || (rx.feedErr && rx.feedErr.message) || 'bad message');
    addLog([['error', 'renderer: client dropped: ' + why]]);
    send({ t: 'drop', why });
  }
  if (show || (r === 1 && !$('#overlay').hidden)) overlay();
}

function onText(m) {
  switch (m.t) {
  case 'hello':
    S.app = m.app; S.titles = m.titles || {}; S.auto = m.auto || [];
    S.signs = m.signs; if (Road) Road.signs(m.signs);
    $('#ver').textContent = 'v' + m.demo;
    $('#src').textContent = (m.sources || []).map((s) => s.name + ': ' + (s.missing ? '없음' : (s.branch || '?') + ' ' + (s.commit || '') + (s.date ? ' (' + s.date + ')' : ''))).join('\n') + (m.python ? '' : '\nPython 3 없음: idrive7-apps 앱은 빌드할 수 없습니다');
    if (m.cluster) { geoNow = m.cluster; Cluster.geo(m.cluster); }
    // (1.45.0: no drive log's screen without AK Cluster ADAS)
    { const b = $('#viewSeg [data-v="replay"]'), there = (m.apps || []).indexOf('akakingj_cluster_adas') >= 0; b.hidden = !there; if (!there && View.mode === 'replay') View.set('presentation'); }
    S.apps = m.apps || []; S.order = Array.isArray(m.order) ? m.order : null; S.hidden = m.hidden || [];
    buildPicker(S.apps, S.titles);
    // (1.24.1) what serves one app only: shown while that app is there (data-needs: its ids, any of them)
    document.querySelectorAll('[data-needs]').forEach((e) => { e.hidden = !e.dataset.needs.split(/\s+/).some((id) => (m.apps || []).indexOf(id) >= 0); });
    if (m.bg) { const b = $('#bgimg'); b.src = '/bg?' + Date.now(); b.hidden = false; }
    $('#log').replaceChildren();
    break;
  case 'order': S.order = Array.isArray(m.ids) ? m.ids : null; buildPicker(S.apps, S.titles); break;
  case 'hidden': S.hidden = m.ids || []; buildPicker(S.apps, S.titles); break;
  case 'spec': S.spec = m.spec; S.values = m.values || {}; S.app = m.spec.id; P.busy = null; picker(); buildSettings(); renderHmi(); $('#appname').textContent = m.spec.title; $('#version').textContent = m.spec.version; break;
  case 'settings': S.values = m.values; syncSettings(); break;
  case 'status': setStatus(m.s, m.text, m.app); break;
  case 'reset':
    awaitReset = false; rx.feedErr = null; rx.dropped = false; rx.types = {};
    if (!gfxMod) break;
    if (!gfx || (gfxApp !== null && m.app !== gfxApp) || gfx.stats().atlasFull) newGfx(m.app);
    else { gfxApp = m.app; errSeen = 0; gfx.reset(); }
    break;
  case 'log': addLog(m.lines); break;
  case 'conn': S.conn = m; break;
  case 'screens': S.stack = m.stack; S.closed = !!m.closed; renderHmi(); picker(); break;
  case 'focus': S.focus = m.id; renderHmi(); break;
  case 'soft': { const s = $('#soft'); if (m.png) { s.src = 'data:image/png;base64,' + m.png; s.hidden = false; } else { s.hidden = true; s.removeAttribute('src'); } break; }
  case 'note': toast(m.s, true); break;
  case 'gong': gong(m.type); break;
  // the demo's own: the car, the background apps, the cluster
  case 'veh': Car.update(m); Replay.update(m.rp); break;
  case 'rpInfo': Replay.info(m); break;          // (1.44.0) the drive log's player
  case 'rpOver': Replay.over(m); break;
  case 'bg': bgList(m.apps); break;
  case 'cluster-reset': Cluster.reset(m.fs); break;
  case 'cluster': Cluster.layers(m.app, m.layers, m.fsNew); break;
  case 'mapwin': Cluster.mapWin(m.r); break;
  default: break;
  }
  overlay();
}
/* ---------------- frames: tick after each drawn one, stats (from kit/emu/web/emu-app.js) ---------------- */
// over one window (about a second), sent to the app as the car's renderer would
let shown = 0, lastStat = performance.now();
// each draw (gfx.feed draws on arrival, between two refreshes too): the CPU time of its draw calls, not the GPU's
const draws = { n: 0, sum: 0, max: 0 };
function raf(now) {
  // the frames received were drawn on arrival (gfx.feed); this refresh shows them: the app may send the next
  if (rx.sawFrame) { rx.sawFrame = false; shown++; send({ t: 'tick' }); }
  if (now - lastStat >= 1000) {
    let st = null;
    try { st = gfx ? gfx.stats() : null; } catch (e) { /* destroyed */ }
    if (st) {
      // errors the car's renderer sends the app (ERROR): logged here and passed on
      if (st.errors.count > errSeen) st.errors.last.slice(0, Math.min(4, st.errors.count - errSeen)).reverse().forEach((s) => { addLog([['warn', 'renderer error: ' + s]]); send({ t: 'rerror', s }); });
      errSeen = st.errors.count;
      if (st.atlasFull && !pending) renew('glyph atlas full');
    }
    const dt = (now - lastStat) / 1000, per = (x) => Math.round(x / dt), fps = per(shown);
    const avg = draws.n ? draws.sum / draws.n : null, max = draws.n ? draws.max : null;
    if (st) send({ t: 'gstats', fps, avgMs: avg || 0, maxMs: max || 0 });
    const c = S.conn;
    shown = 0; draws.n = draws.sum = draws.max = 0; lastStat = now;
    // (no renderer and none being made, e.g. WebGL busy for a moment: try again, three times for an app)
    if (!gfx && pending === null && gfxMod && c.on) { if (gfxTries.app !== c.app) { gfxTries.app = c.app; gfxTries.n = 0; } if (gfxTries.n++ < 3) renew('none made'); }
    overlay();
  }
  requestAnimationFrame(raf);
}
const kb = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' kB');

/* ---------------- what covers the screen ---------------- */
function overlay() {
  const o = $('#overlay');
  let html = null;
  if (S.status === 'disconnected') html = '<div>데모가 꺼져 있습니다</div><div class="mono">mgu_demo.bat 을 다시 실행하세요</div>';
  else if (S.status === 'exited') html = '<div>앱이 종료됐습니다</div><div class="mono">로그를 보고, 패널의 [다시 빌드]를 누르세요</div>';
  else if (S.closed) html = null;                // (the HMI's app list shows)
  else if (S.status === 'building' || S.status === 'starting') html = '<div>' + esc(S.titles[S.next || S.app] || S.next || S.app || '') + '</div><div class="mono">' + (S.status === 'building' ? '빌드 중…' : '시작 중…') + '</div>';
  else if (!gfx) {
    const top = Object.entries(rx.types).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${NAMES[t] || t} ${n}`).join(' · ');
    html = '<div>렌더러를 만들지 못했습니다 (WebGL 2 필요)</div><div class="mono">' + esc(gfxErr ? String(gfxErr.message || gfxErr).slice(0, 140) : '') +
      '</div><div class="mono">received ' + rx.msgs + ' messages, ' + rx.frames + ' frames, ' + kb(rx.bytes) + (top ? '<br>' + top : '') + '</div>';
  } else if (menuOnly()) {
    // an HMI-native screen (a menu): the HMI draws it on the car, the demo does not
    const m = topScreen(), btns = (m.items || []).filter((i) => i[0] === 'button').map((i) => i[2] || i[1]);
    html = '<div>' + esc(m.title || m.name) + ': 차에서는 HMI가 직접 그리는 메뉴 화면입니다</div><div class="mono">패널 [앱] 탭의 HMI 메뉴에서 누르세요' +
      (btns.length ? ': ' + esc(btns.join(' · ')) : '') + '</div>';
  }
  o.hidden = html === null;
  if (html !== null && o.dataset.html !== html) { o.innerHTML = html; o.dataset.html = html; }
}
/** the shown screen (the top of the app's stack) from the app's spec */
const topScreen = () => ((S.spec && S.spec.screens) || []).find((s) => s.name === S.stack[S.stack.length - 1]);
/** a menu screen on top and no surface of the app's shown (#soft, the HMI's image of a canvas screen, is not the menu) */
function menuOnly() {
  const m = topScreen();
  if (!m || m.kind !== 'menu') return false;
  try { return !gfx.stats().visible; } catch (e) { return false; }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* ---------------- touch: the mouse on the screen, in screen px (from kit/emu/web/emu-app.js) ---------------- */
let down = null;
const at = (e) => { const r = stage.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) * W / r.width), y: Math.round((e.clientY - r.top) * H / r.height) }; };
stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, #picker')) return;
  try { stage.setPointerCapture(e.pointerId); } catch (x) { /* a pointer already gone */ }
  stage.focus({ preventScroll: true });
  down = e.pointerId;
  send(Object.assign({ t: 'touch', phase: 1 }, at(e)));
});
stage.addEventListener('pointermove', (e) => { if (down === e.pointerId) send(Object.assign({ t: 'touch', phase: 2 }, at(e))); });
const up = (e) => { if (down !== e.pointerId) return; down = null; send(Object.assign({ t: 'touch', phase: 3 }, at(e))); };
stage.addEventListener('pointerup', up);
stage.addEventListener('pointercancel', up);
// the focus ring only when Tab brought the focus here: Safari and Edge count stage.focus() (above, and at load) as :focus-visible
let tabbed = false;
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbed = true; }, true);
document.addEventListener('pointerdown', () => { tabbed = false; stage.classList.remove('kbd-focus'); }, true);
stage.addEventListener('focus', () => stage.classList.toggle('kbd-focus', tabbed));
stage.addEventListener('blur', () => stage.classList.remove('kbd-focus'));

/* ---------------- the controller: wheel and keys ---------------- */
let wheel = 0;
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  wheel += e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY * 3 : e.deltaY / 60;
  const n = Math.trunc(wheel);
  if (n) { wheel -= n; Ctl.turn(n); }
}, { passive: false });
const TILT = { ArrowUp: 'N', ArrowRight: 'E', ArrowDown: 'S', ArrowLeft: 'W' };
/** the controller, whoever uses it (the mouse wheel, the keys, the drawn one): the app picker has it while it shows
 * (the app is not on screen; BACK and HOME leave it there), the app otherwise; the drawn controller shows each move */
let Cockpit = null, Lights = null, Hud = null, Adas = null, Road = null;
const Ctl = {
  turn(n) { if (Cockpit) Cockpit.turn(n); if (S.closed) pickMove(n); else send({ t: 'ccu', turn: n }); },
  press(on) { if (Cockpit) Cockpit.press(on); if (S.closed) { if (on) pickOpen(P.focus); } else send({ t: 'ccu', press: on }); },
  tilt(d) { if (Cockpit) Cockpit.tilt(d); if (S.closed) { if (d) pickMove({ N: -5, S: 5, E: 1, W: -1 }[d]); } else send({ t: 'ccu', tilt: d }); },
  back() { if (Cockpit) Cockpit.btn('back'); if (!S.closed) send({ t: 'hmi', a: 'back' }); },
  home() { if (Cockpit) Cockpit.btn('home'); if (!S.closed) send({ t: 'hmi', a: 'home' }); },
};
// keys belong to the panel's controls while one has the focus (and to the browser with a modifier)
const held = new Set();
const typing = (e) => !!(e.target.closest && e.target.closest('#panel, input, select, textarea, button')) || e.metaKey || e.ctrlKey || e.altKey;
document.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  const k = e.key;
  // the app picker has the controller while it shows (the app is not on screen); BACK and HOME leave it there
  if (k === '[' || k === ']') Ctl.turn(k === ']' ? 1 : -1);
  else if (k === 'Enter') { if (!e.repeat) { held.add(k); Ctl.press(true); } }
  else if (TILT[k]) { if (!e.repeat) { held.add(k); Ctl.tilt(TILT[k]); } }
  else if (k === 'Backspace') Ctl.back();
  else if (k === 'h' || k === 'H' || k === 'Home') Ctl.home();
  else if (k === 'o' || k === 'O') { if (S.closed) pickOpen(P.tiles.findIndex((t) => t.id === S.app)); else send({ t: 'hmi', a: 'open' }); }
  else return;
  e.preventDefault();
});
document.addEventListener('keyup', (e) => {
  if (!held.delete(e.key)) return;              // (only a press or push this page sent)
  if (e.key === 'Enter') Ctl.press(false);
  else if (TILT[e.key]) Ctl.tilt(null);
});
window.addEventListener('blur', () => { if (held.size) { held.clear(); Ctl.press(false); Ctl.tilt(null); } else { send({ t: 'ccu', press: false }); send({ t: 'ccu', tilt: null }); } });

/* ---------------- panel: app, HMI ---------------- */
const STATUS_KO = { idle: '대기', connecting: '연결 중', building: '빌드 중', starting: '시작 중', running: '실행 중', exited: '종료됨', 'build-error': '빌드 실패', disconnected: '데모 꺼짐' };
function setStatus(s, text, app) {
  S.status = s;
  const p = $('#status'); p.textContent = STATUS_KO[s] || s; p.className = 'pill ' + s;
  if (app && (s === 'building' || s === 'starting')) { $('#appname').textContent = S.titles[app] || app; S.next = app; }
  const b = $('#builderr');
  if (s === 'build-error') { b.textContent = text || ''; b.hidden = false; b.closest('details').open = true; toast('빌드 실패: 설정 > 개발자 > 소스 · 빌드 정보를 보세요 (이전에 빌드된 앱이 있으면 그대로 실행)'); } else if (s === 'running') { b.hidden = true; toast(null); }
  if (s === 'build-error' && P.busy) { P.busy = null; picker(); }
  overlay();
}
let toastT = null;
function toast(t, info) { const e = $('#toast'); clearTimeout(toastT); e.hidden = !t; e.classList.toggle('info', !!info); e.textContent = t || ''; if (t) toastT = setTimeout(() => { e.hidden = true; }, 6000); }
/* (1.39.0) a sound an app asked of the car's gong player: the car's own sounds are not here, so a beep - its pitch by the name,
   three short ones for a warning. The browser plays nothing before the page's first click or key. */
let audio = null;
const wakeAudio = () => { try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch (e) { audio = null; } };
['pointerdown', 'keydown'].forEach((k) => window.addEventListener(k, wakeAudio, { capture: true, passive: true }));
function gong(type) {
  const ready = !!audio && audio.state === 'running';
  toast('알림음 ' + type + (ready ? ' · 데모의 비프음 (실차 소리와 다름)' : ' · 화면을 한 번 누르면 다음부터 소리가 납니다'), true);
  if (!ready) return;
  let h = 0;
  for (const c of type) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const f = 440 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16, 19, 21][h % 10] / 12), warn = /FAILURE|ERROR|TOR|ASILA|^(I?WA|CWA|IWS)$/.test(type);
  for (let i = 0; i < (warn ? 3 : 1); i++) {
    const t = audio.currentTime + 0.02 + i * 0.2, len = warn ? 0.14 : 0.9, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len + 0.02);
  }
}
$('#restart').onclick = () => send({ t: 'restart' });
$('#shot').onclick = () => screenshot().catch((e) => { console.warn('screenshot:', e); toast('저장 실패: ' + (e.message || e)); });

/* ---------------- screenshot: the centre display as shown, a 1920 x 720 PNG (from kit/emu/web/emu-app.js) ---------------- */
// The HMI around the app (the stage's other parts: a copy of their HTML drawn as an SVG image, at 1920 x 720, so
// --u is 1 px) under the renderer's own picture of the app (gfx.readPixels, see-through where the HMI shows).
async function screenshot() {
  const out = el('canvas', { width: W, height: H }), g = out.getContext('2d');
  const copy = stage.cloneNode(true);
  copy.querySelectorAll('canvas, #overlay, #toast').forEach((e) => e.remove());
  copy.classList.remove('kbd-focus');
  copy.style.cssText = `width:${W}px;height:${H}px;border-radius:0;box-shadow:none`;
  // an SVG image loads nothing: its pictures go in as data URLs
  await Promise.all([...copy.querySelectorAll('img')].map(async (im) => {
    if (im.hidden || !im.getAttribute('src') || im.src.startsWith('data:')) return;
    try {
      const b = await (await fetch(im.src)).blob();
      im.src = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    } catch (e) { im.remove(); }
  }));
  const css = [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join('\n'); } catch (e) { return ''; } }).join('\n');
  const bs = getComputedStyle(document.body);       // (the copy is outside <body>: its font and colour come along)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="font:${bs.font.replace(/"/g, "'")};color:${bs.color}"><style>${css.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</style>${new XMLSerializer().serializeToString(copy)}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  g.drawImage(img, 0, 0, W, H);
  // the app, as the renderer shows it (not while the HMI's app picker has the screen)
  if (gfx && getComputedStyle(canvas).visibility !== 'hidden') {
    const px = gfx.readPixels(), layer = el('canvas', { width: W, height: H });
    layer.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), W, H), 0, 0);
    g.drawImage(layer, 0, 0);
  }
  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  const a = el('a', { href: URL.createObjectURL(blob), download: `mgu-${S.app || 'screen'}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
document.querySelectorAll('[data-hmi]').forEach((b) => { b.onclick = () => send({ t: 'hmi', a: b.dataset.hmi }); });

function renderHmi() {
  $('#soft').style.visibility = S.stack.length ? '' : 'hidden';       // the app's screen is gone: so is the HMI's image of it
  // a menu the car's HMI draws, not the demo: its entries, pressed as the HMI would
  const top = topScreen(), menu = !!top && top.kind !== 'canvas';
  const btns = menu ? (top.items || []).filter((i) => i[0] === 'button').map((i) => [i[1], i[2]]) : [];
  $('#hmiMenu').hidden = !btns.length;
  $('#hmibtns').replaceChildren(...btns.map(([id, label]) => el('button', { textContent: label || id, title: id, className: id === S.focus ? 'focus' : '', on: { click: () => send({ t: 'click', id }) } })));
}

/* ---------------- panel: settings, from the app's app.json (in Korean, as the Store builds it) ---------------- */
function buildSettings() {
  const f = $('#settings');
  f.replaceChildren();
  let sec = null;
  for (const s of S.spec.settings || []) {
    if (s.hidden) continue;
    if (typeof s.section === 'string' && s.section !== sec) { sec = s.section; f.append(el('div', { className: 'sec', textContent: sec })); }
    const id = 'set-' + s.key;
    let c;
    if (s.type === 'bool') c = el('input', { type: 'checkbox', id });
    else if (s.type === 'choice' || (s.type === 'number' && s.steps)) {
      const opts = s.type === 'choice' ? s.options : s.steps.map((v) => [v, (s.labels && s.labels[String(v)]) || v + (s.unit ? ' ' + s.unit : '')]);
      c = el('select', { id }, ...opts.map((o, i) => el('option', { value: String(i), textContent: o[1] })));
      c._vals = opts.map((o) => o[0]);
    } else c = el('input', { type: s.type === 'number' ? 'number' : 'text', id });
    c.dataset.key = s.key;
    c.onchange = () => {
      const v = c.type === 'checkbox' ? c.checked : c._vals ? c._vals[Number(c.value)] : s.type === 'number' ? Number(c.value) : c.value;
      send({ t: 'set', k: s.key, v });
    };
    f.append(el('div', { className: 'set-row' }, el('label', { htmlFor: id, textContent: s.label || s.key, title: s.key }), c));
  }
  syncSettings();
}
function syncSettings() {
  document.querySelectorAll('#settings [data-key]').forEach((c) => {
    if (c === document.activeElement && c.tagName !== 'SELECT') return;
    const v = S.values[c.dataset.key];
    if (c.type === 'checkbox') c.checked = !!v;
    else if (c._vals) { const i = c._vals.findIndex((x) => x === v || String(x) === String(v)); c.value = String(Math.max(0, i)); }
    else c.value = v == null ? '' : v;
  });
}

/* ---------------- panel: the apps that start with the car ---------------- */
const BG_KO = { running: '실행 중', front: '화면에 열림', building: '빌드 중', error: '빌드 실패', off: '꺼짐' };
function bgList(apps) {
  $('#bglist').replaceChildren(...Object.keys(apps).flatMap((id) => [el('span', { textContent: S.titles[id] || id }), el('span', { className: 'st ' + apps[id], textContent: BG_KO[apps[id]] || apps[id] })]));
}

/* ---------------- panel: the car (the server's; every app and the cluster get it) ---------------- */
const SLIDERS = [
  ['주행', [['speed', '속도', 0, 260, 1, 'km/h'], ['rpm', 'rpm', 0, 8000, 50, ''], ['gear', '기어 단수', 0, 8, 1, ''], ['pedal', '가속 페달', 0, 100, 1, '%'], ['throttle', '스로틀', 0, 100, 1, '%'],
    ['gLong', '종G', -1.2, 1.2, 0.01, 'g'], ['gLat', '횡G', -1.2, 1.2, 0.01, 'g'], ['steer', '조향각', -450, 450, 5, '°'], ['yaw', '요레이트', -40, 40, 1, '°/s']]],
  ['엔진', [['torque', '토크', 0, 800, 1, 'Nm'], ['boostActual', '부스트', -0.8, 2.6, 0.01, 'bar'], ['timing', '점화시기', -5, 40, 0.5, '°'], ['hpfp', '고압 연료', 0, 2500, 5, 'bar'], ['lpfp', '저압 연료', 0, 8, 0.1, 'bar']]],
  ['온도', [['oil', '오일', 20, 150, 1, '°C'], ['coolant', '냉각수', 20, 130, 1, '°C'], ['gearbox', '미션오일', 20, 130, 1, '°C'], ['iat', '흡기온', -10, 80, 1, '°C'], ['outside', '외기온', -20, 45, 1, '°C']]],
  ['연료·타이어', [['fuelPct', '연료', 0, 100, 1, '%'], ['frange', '주행가능거리', 0, 900, 5, 'km'], ['tyreP', '타이어 공기압', 1.6, 3.2, 0.01, 'bar'], ['tyreT', '타이어 온도', 0, 90, 1, '°C']]],
  ['PHEV', [['soc', '배터리', 0, 100, 1, '%'], ['kw', '배터리 출력', -60, 100, 0.5, 'kW'], ['battTemp', '배터리 온도', -5, 50, 1, '°C'], ['erange', '전기 주행거리', 0, 80, 1, 'km']]],
];
const STAGES = ['P', 'R', 'N', 'D', 'S', 'M'];
// the car's kind: the Car profile's Engine (every app follows it); the demo drives as such a car
const KINDS = [['petrol', '가솔린'], ['diesel', '디젤'], ['m', 'M'], ['phev', '하이브리드']];
const MODES = [['COMFORT', 'Comfort'], ['SPORT', 'Sport'], ['SPORT+', 'Sport+'], ['ECO PRO', 'Eco Pro']];
const WAZE = [['off', '안 씀'], ['cluster', '계기판에'], ['hud', 'HUD에']];
/* (1.22.0) the map's picture at Waze's place: the demo's stand-in, or ChairPlay's AltScreen window - the iPhone's CarPlay
   map for a car's instrument cluster (github.com/NumberOneBot/ChairPlay, installed apart: none of its code here) - through
   the browser's window sharing (a secure page: http://127.0.0.1 or localhost). The choice is kept; the window is picked
   again on each page load, as the browser asks.
   (1.25.0) what the map slot holds, drawn by the demo (mapview.js): the phone's map (Waze), the car's own map, Turn View's
   front camera; the car's own map and the camera are the car's, so they show whatever the Waze setting says. While an
   app has switched Turn View on (AK Cluster Plus's "Turn View camera", AK Cluster' Turn View centre), the slot shows the camera, as on the car */
const MAPSRC = [['mock', 'Waze'], ['stock', '순정 지도'], ['turnview', '턴뷰 카메라'], ['chairplay', 'ChairPlay 창']];
const MAPKIND = { mock: 'phone', stock: 'own', turnview: 'front', sidecam: 'side' };
const MAPSRC_KEY = 'mguDemo.mapSrc';
let mapSrc = (() => { try { const v = localStorage.getItem(MAPSRC_KEY); return MAPSRC.some(([k]) => k === v) ? v : 'mock'; } catch (e) { return 'mock'; } })();
let mapStream = null, mapNote = '';
// (1.33.0) AK Blind Spot's side camera, while its video program (the demo's) shows one, before everything else
const mapEff = () => (Car.side ? 'sidecam' : Car.tv ? 'turnview' : mapSrc);
const mapOn = (x) => mapEff() === 'stock' || mapEff() === 'turnview' || mapEff() === 'sidecam' || x.waze === 'cluster';
function mapPicture() {
  const eff = mapEff(), live = eff === 'chairplay' && !!mapStream;
  [['#map', '지도 자리 (Waze)'], ['#hudMap', 'Waze 지도: HUD']].forEach(([sel, mock]) => {
    const el = $(sel), v = el.querySelector('video');
    el.classList.toggle('live', live);
    if (sel === '#map') el.classList.toggle('drawn', !!MAPKIND[eff]);
    if (sel === '#hudMap') el.classList.toggle('cp', eff === 'chairplay');
    el.querySelector('.mapLabel').textContent = eff !== 'chairplay' ? mock : 'ChairPlay 창을 고르세요 (패널 [표시] > 지도 화면)';
    if (v.srcObject !== (live ? mapStream : null)) { v.srcObject = live ? mapStream : null; if (live) v.play().catch(() => {}); }
  });
  $('#mapTvNote').textContent = Car.side ? 'AK Blind Spot: ' + (Car.side.camera === 'left' ? '왼쪽' : '오른쪽') + ' 측면 카메라가 지도 자리에 나옵니다 (데모 그림)'
    : Car.tv ? '계기판 앱이 턴뷰 카메라를 켰습니다 (AK Cluster Plus · AK Cluster의 턴뷰 가운데): 지도 자리에 카메라가 나옵니다' : '';
  // (1.37.2) the same by the indicator's buttons: a theme without the map in its centre covers the camera, as on the car
  $('#sideNote').textContent = Car.side ? 'AK Blind Spot: ' + (Car.side.camera === 'left' ? '왼쪽' : '오른쪽') + ' 측면 카메라 켜짐 · 계기판 가운데가 지도일 때 보입니다 (순정, 또는 AK Cluster의 가운데 표시를 Waze로)' : '';
  $('#mapPickRow').style.display = mapSrc === 'chairplay' ? '' : 'none';
  $('#mapPick').textContent = mapStream ? 'ChairPlay 창 다시 고르기' : 'ChairPlay 창 고르기';
  $('#mapPickNote').textContent = mapNote;
  segSync($('#mapSrcSeg'), mapSrc);
}
async function pickChairPlay() {
  const md = navigator.mediaDevices;
  if (!md || !md.getDisplayMedia) {
    mapNote = '이 주소에서는 창 공유를 쓸 수 없습니다: http://127.0.0.1:' + (location.port || '8077') + '/ 로 여세요';
    mapPicture(); return;
  }
  try {
    const s = await md.getDisplayMedia({ video: { displaySurface: 'window', frameRate: { ideal: 30 }, cursor: 'never' }, audio: false, selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'exclude' });
    if (mapStream) mapStream.getTracks().forEach((t) => t.stop());
    mapStream = s;
    const t = s.getVideoTracks()[0];
    // (a shared window's track label is the browser's own id, not its title: not shown)
    mapNote = '보는 중 · 창을 최소화하면 멈춥니다 (가려지는 것은 괜찮음)';
    if (t) t.addEventListener('ended', () => { if (mapStream !== s) return; mapStream = null; mapNote = '창 공유가 끝났습니다 - 다시 고르세요'; mapPicture(); });
  } catch (e) {
    mapNote = mapStream ? mapNote : '창을 고르지 않았습니다';
  }
  mapPicture();
}
const INDS = [['off', '끔'], ['left', '◀ 왼쪽'], ['right', '오른쪽 ▶'], ['both', '⚠ 비상등']];
const NIGHTS = [[false, '낮'], [true, '밤']];
const PHASE_KO = { idle: '정차', accel: '가속', cruise: '순항', brake: '감속', limit: '리미터' };
const Car = { mode: 'auto', v: {}, extra: {}, els: {}, sendT: null, sentAt: 0 };
/** (1.32.0) the ambient light: each module's colour on the cabin picture (data-loc: its location) and in the panel */
let ambDots = '';
function paintAmbient() {
  const a = Car.amb, g = document.querySelector('#sceneBg .g20-night-ambient');
  if (!a || !g) return;
  const rgb = (c) => 'rgb(' + c.join(',') + ')';
  g.querySelectorAll('.amb').forEach((e) => {
    const l = a.lights.find((x) => x.loc === Number(e.dataset.loc));
    if (!l) return;
    e.style.stroke = rgb(l.rgb); e.style.color = rgb(l.rgb); e.style.opacity = String(Math.max(0, Math.min(1, l.bright / 100)));
  });
  const box = $('#ambLights');
  if (box) {
    const key = a.lights.map((l) => l.rgb.join('.') + (l.ours ? '*' : '') + l.bright).join('|');
    if (box.dataset.k !== key) {
      box.dataset.k = key;
      box.replaceChildren(...a.lights.map((l) => el('i', { className: l.ours ? 'ours' : '', title: 'LIN ' + (l.bus + 1) + ' · ' + l.nad + ' · 0x' + l.loc.toString(16) + (l.ours ? ' · Ambient config ' + l.bright + '%' : ' · 차의 색'), style: 'background:' + rgb(l.rgb) + ';opacity:' + Math.max(0.25, l.bright / 100) })));
    }
  }
  if (a.palette && ambDots !== a.palette.join('|')) {
    ambDots = a.palette.join('|');
    $('#ambSlotSeg').querySelectorAll('button').forEach((b) => {
      const c = a.palette[Number(b.dataset.v)];
      if (c && !b.querySelector('.dot')) b.prepend(el('span', { className: 'dot', style: 'background:' + rgb(c) }));
    });
  }
  segSync($('#ambSlotSeg'), a.slot);
}
/** (1.34.0) the held keys and the rows of M MODE and the wheel heating */
function paintKeys() {
  const k = Car.keys || {};
  segSync($('#mModeSeg'), (Car.extra && Car.extra.mMode) || 'road');
  segSync($('#wheelHeatSeg'), !!(Car.extra && Car.extra.wheelHeat));
  document.querySelectorAll('#bcBtn, [data-stalk="bc"]').forEach(b => {
    b.classList.toggle('on', !!k.bc);
    b.setAttribute('aria-pressed', String(!!k.bc));
  });
  $('#keyNote').textContent = k.cancel ? 'CANCEL 누르는 중' : k.bc ? 'BC 누르는 중' : '';
}
function seg(box, items, onPick) {
  box.replaceChildren(...items.map(([v, t]) => el('button', { textContent: t, 'data-v': String(v), on: { click: () => onPick(v) } })));
}
const segSync = (box, v) => box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
function buildCar() {
  $('#vehmode').querySelectorAll('button').forEach((b) => { b.onclick = () => { send({ t: 'vehmode', mode: b.dataset.v }); }; });
  // (1.41.0) START/STOP: the car switched on, the ignition alone, off (someone in it), asleep
  seg($('#pwrSeg'), [['on', '시동 켬'], ['ignition', '점화만'], ['off', '시동 끔'], ['sleep', '차량 슬립']], (v) => send({ t: 'pwr', s: v }));
  // (1.42.0) the song on the front screen (made up, no sound): what the head unit tells the apps
  seg($('#musicSeg'), [['play', '재생'], ['pause', '일시정지'], ['off', '없음']], (v) => send({ t: 'music', op: v }));
  $('#musicPrev').onclick = () => send({ t: 'music', op: 'prev' }); $('#musicNext').onclick = () => send({ t: 'music', op: 'next' });
  $('#pwrBtn').onclick = () => send({ t: 'pwr', s: Car.pwr === 'on' || Car.pwr === 'starting' ? 'off' : 'on' });
  seg($('#stageSeg'), STAGES.map((s) => [s, s]), (v) => manualSet({ stage: v, gear: /^[DSM]$/.test(v) ? Math.max(1, Car.v.gear || 1) : 0 }));
  seg($('#modeSeg'), MODES, (v) => manualSet({ driveMode: v }, true));
  seg($('#kindSeg'), KINDS, (v) => send({ t: 'vtype', v }));
  seg($('#hudSizeSeg'), [['full', '전체 보기'], ['low', '줄여 보기']], (v) => send({ t: 'extra', k: 'hudSize', v }));
  seg($('#limitSeg'), [[0, '없음'], [30, '30'], [50, '50'], [60, '60'], [80, '80'], [100, '100'], [120, '120']], (v) => send({ t: 'extra', k: 'limit', v }));
  seg($('#guideSeg'), [[false, '끔'], [true, '켬']], (v) => send({ t: 'extra', k: 'guiding', v }));
  // (1.30.2) the cruise control: on (at the last set speed, as the wheel's RES) / off; SET: the speed (while off: the next start's)
  const accIn = () => { const n = Number($('#accSpeedIn').value); return Number.isInteger(n) && n >= 30 && n <= 210 ? n : 0; };
  seg($('#assistSeg'), [[false, '끔'], [true, '켬']], (on) => send({ t: 'extra', k: 'assist', v: on ? (Car.extra.assistResume || 60) : 0 }));
  seg($('#assistGapSeg'), [1, 2, 3, 4].map(n => [n, n + '단계']), (v) => send({ t: 'extra', k: 'assistGap', v }));
  $('#accSpeedApply').onclick = () => {
    const n = accIn(); if (!n) return;
    send({ t: 'extra', k: (Number(Car.extra.assist) || 0) > 0 ? 'assist' : 'assistResume', v: n });
    $('#accSpeedIn').blur();                  // (so the wheel's + / − show in it again)
  };
  $('#accSpeedIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#accSpeedApply').click(); });
  seg($('#wazeSeg'), WAZE, (v) => send({ t: 'extra', k: 'waze', v }));
  seg($('#mapSrcSeg'), MAPSRC, (v) => { mapSrc = v; try { localStorage.setItem(MAPSRC_KEY, v); } catch (e) { /* as it is */ } mapPicture(); });
  $('#mapPick').onclick = pickChairPlay;
  $('#mapView').onclick = () => send({ t: 'mapView' });
  mapPicture();
  seg($('#indSeg'), INDS, (v) => send({ t: 'extra', k: 'indicator', v }));
  // (1.31.1) the HUD's place on the windscreen (driver's view): two sliders, or drag the HUD itself; this browser keeps it
  {
    const KEY = 'mguDemo.hudPos', X = $('#hudPosX'), Y = $('#hudPosY');
    let pos = { x: 0, y: 0 };
    try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && Number.isFinite(j.x) && Number.isFinite(j.y)) pos = j; } catch (e) { /* none kept */ }
    const clamp = (n, a, b) => Math.max(a, Math.min(b, Math.round(n)));
    const put = (x, y, keep) => {
      pos = { x: clamp(x, -400, 400), y: clamp(y, -200, 400) };
      const g = $('#grid'); g.style.setProperty('--hudX', pos.x + 'px'); g.style.setProperty('--hudY', pos.y + 'px');
      X.value = pos.x; Y.value = pos.y;
      $('#hudPosXv').textContent = (pos.x > 0 ? '+' : '') + pos.x; $('#hudPosYv').textContent = (pos.y > 0 ? '+' : '') + pos.y;
      if (keep) try { localStorage.setItem(KEY, JSON.stringify(pos)); } catch (e) { /* not kept */ }
    };
    put(pos.x, pos.y, false);
    X.oninput = () => put(Number(X.value), pos.y, true);
    Y.oninput = () => put(pos.x, Number(Y.value), true);
    $('#hudPosReset').onclick = () => put(0, 0, true);
    // dragging it: the scene's units (the pointer's move over the scale k)
    const hud = $('#cHud');
    hud.addEventListener('pointerdown', (e) => {
      if (!document.body.classList.contains('real') || document.body.classList.contains('focus-display') || e.button !== 0) return;
      const k = parseFloat(getComputedStyle($('#grid')).getPropertyValue('--k')) || 1, x0 = e.clientX, y0 = e.clientY, p0 = { ...pos };
      hud.setPointerCapture(e.pointerId); hud.classList.add('dragging'); e.preventDefault();
      const move = (ev) => put(p0.x + (ev.clientX - x0) / k, p0.y + (ev.clientY - y0) / k, false);
      const up = () => { hud.removeEventListener('pointermove', move); hud.classList.remove('dragging'); put(pos.x, pos.y, true); };
      hud.addEventListener('pointermove', move); hud.addEventListener('pointerup', up, { once: true }); hud.addEventListener('pointercancel', up, { once: true });
    });
    hud.addEventListener('dblclick', () => { if (document.body.classList.contains('real')) put(0, 0, true); });
  }
  // (1.34.0) M MODE, the steering wheel heating, the BC button (held: down while the mouse or a finger is on it)
  seg($('#mModeSeg'), [['road', 'ROAD'], ['sport', 'SPORT'], ['track', 'TRACK']], (v) => send({ t: 'extra', k: 'mMode', v }));
  seg($('#wheelHeatSeg'), [[false, '열선 끔'], [true, '열선 켬']], (v) => send({ t: 'extra', k: 'wheelHeat', v }));
  BC.bind($('#bcBtn'));
  // (1.32.0) the ambient light's colour as BMW's menu sets it (Ambient config takes it as the driver's own)
  seg($('#ambSlotSeg'), Array.from({ length: 12 }, (_, i) => [i + 1, String(i + 1)]), (v) => send({ t: 'extra', k: 'ambSlot', v }));
  // (1.31.0) the engine's tests
  $('#knockBtn').onclick = () => send({ t: 'knock' });
  $('#limiterBtn').onclick = () => send({ t: 'limiter' });
  $('#hazardDash').onclick = () => send({ t: 'extra', k: 'indicator', v: Car.extra.indicator === 'both' ? 'off' : 'both' });
  seg($('#nightSeg'), NIGHTS, (v) => send({ t: 'extra', k: 'night', v }));
  // (1.29.0) the odometer and the trip: each sent as it is changed (an empty trip: no value)
  const put = (k, v) => send({ t: 'extra', k, v });
  $('#odoIn').onchange = (e) => { const n = Number(e.target.value); if (e.target.value !== '' && n >= 0) put('odo', n); };
  $('#tripIn').onchange = (e) => { const n = Number(e.target.value); put('trip', e.target.value === '' ? -1 : Math.max(0, n)); };
  const tripTime = () => { const h = Math.max(0, Number($('#tripH').value) | 0), m = Math.max(0, Math.min(59, Number($('#tripM').value) | 0)); put('tripMin', Math.min(59999, h * 60 + m)); };
  $('#tripH').onchange = tripTime; $('#tripM').onchange = tripTime;
  $('#tripZero').onclick = () => { put('trip', 0); put('tripMin', 0); };
  $('#tripWrap').onclick = () => { put('trip', 65530); put('tripMin', 6000); };
  $('#tripNone').onclick = () => put('trip', -1);
  const box = $('#sliders');
  SLIDERS.forEach(([group, list]) => {
    const g = el('div', { className: 'vgroup', id: 'vg-' + group }, el('div', { textContent: group }));
    list.forEach(([k, label, min, max, step, unit]) => {
      const out = el('span');
      const r = el('input', { type: 'range', min, max, step, id: 'veh-' + k, 'aria-label': label });
      r.oninput = () => { Car.v[k] = Number(r.value); show(k); manualSet({ [k]: Number(r.value) }); };
      Car.els[k] = { r, out, step, unit };
      g.append(el('div', { className: 'slider' }, el('label', { htmlFor: 'veh-' + k, textContent: label }), r, out));
    });
    box.append(g);
  });
}
function show(k) {
  const e = Car.els[k], v = Number(Car.v[k]);
  if (!e || !isFinite(v)) return;
  if (document.activeElement !== e.r) e.r.value = v;
  e.out.textContent = (e.step < 1 ? v.toFixed(e.step < 0.1 ? 2 : 1) : Math.round(v)) + (e.unit ? ' ' + e.unit : '');
}
/** a value set by hand: manual mode (the drive stops where it is); at most 30 updates a second; driveMode keeps the drive going */
function manualSet(v, keepAuto) {
  Object.assign(Car.v, v);
  if (keepAuto && Car.mode === 'auto') { send({ t: 'vehset', v, keep: true }); syncCar(); return; }
  Car.mode = 'manual'; syncCar();
  Car.pend = Object.assign(Car.pend || {}, v);
  const go = () => { Car.sendT = null; Car.sentAt = performance.now(); send({ t: 'vehset', v: Car.pend }); Car.pend = null; };
  if (!Car.sendT) Car.sendT = setTimeout(go, Math.max(0, Car.sentAt + 33 - performance.now()));
}
Car.update = (m) => {
  Car.mode = m.mode; Car.extra = m.extra || {}; Car.pwr = m.pwr || 'on'; Car.music = m.music || null;
  Car.nav = m.nav || null; Car.world = m.adas || null;
  if (Car.tv !== !!m.tv) { Car.tv = !!m.tv; mapPicture(); }
  { const sc = m.sidecam || null; if (JSON.stringify(sc) !== JSON.stringify(Car.side || null)) { const was = !!Car.side; Car.side = sc; if (was !== !!sc) mapPicture(); } }
  // (a value being dragged here stays as the hand has it)
  Object.keys(m.v).forEach((k) => { if (!Car.els[k] || document.activeElement !== Car.els[k].r) Car.v[k] = m.v[k]; });
  Car.phase = m.phase; Car.kind = m.kind || 'petrol'; Car.kindFrom = m.kindFrom;
  Car.indAt = m.indAt || 0; Car.knock = m.knock || null; Car.amb = m.amb || null; paintAmbient(); Car.keys = m.keys || null; paintKeys();      // (1.30.0: the turn signal's beat start, the knock test)
  syncCar();
  if (Adas) Adas.update(Car.extra, m.adas, m.go);
  if (Road) Road.update(Car.extra, m.road, Car.v && Car.v.speed);
};
function syncCar() {
  segSync($('#vehmode'), Car.mode);
  { const s = Car.music, t = (x) => Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0');
    segSync($('#musicSeg'), !s ? 'off' : s.play ? 'play' : 'pause');
    $('#musicNote').textContent = s ? s.title + ' · ' + s.artist + ' · ' + t(s.elapsed) + ' / ' + t(s.total) + ' (지어낸 곡, 소리 없음)' : ''; }
  { const p = Car.pwr || 'on', name = { on: '시동 켬', ignition: '점화만', starting: '시동 거는 중', ending: '시동 끄는 중', living: '시동 끔', parked: '차량 슬립' }[p];
    segSync($('#pwrSeg'), p === 'parked' ? 'sleep' : p === 'living' || p === 'ending' ? 'off' : p === 'starting' ? 'on' : p);
    $('#pwrNote').textContent = p === 'living' ? '사람이 차 안에 있음 · 30초 뒤 슬립' : p === 'starting' || p === 'ending' ? name : '';
    $('#pwrBtn').textContent = name; $('#pwrBtn').dataset.p = p;
    document.body.classList.toggle('pwr-off', p === 'ending' || p === 'living' || p === 'parked'); document.body.classList.toggle('pwr-sleep', p === 'parked');
    $('#sleepView').hidden = p !== 'parked'; }
  $('#phase').textContent = Car.mode === 'auto' ? (PHASE_KO[Car.phase] || '') : '';
  segSync($('#stageSeg'), Car.v.stage); segSync($('#modeSeg'), Car.v.driveMode); segSync($('#wazeSeg'), Car.extra.waze);
  segSync($('#indSeg'), Car.extra.indicator || 'off'); segSync($('#nightSeg'), !!Car.extra.night); document.body.classList.toggle('scene-night', !!Car.extra.night);
  const hazard = Car.extra.indicator === 'both';
  $('#hazardDash').setAttribute('aria-pressed', String(hazard));
  $('#hazardDash').title = hazard ? '비상등 끄기' : '비상등 켜기';
  { // (the odometer and the trip as they go on; a box being typed in is left alone)
    const x = Car.extra, set = (id, v) => { const e = $(id); if (e && document.activeElement !== e && e.value !== String(v)) e.value = v; };
    if (typeof x.odo === 'number') set('#odoIn', Math.floor(x.odo));
    if (typeof x.trip === 'number') set('#tripIn', x.trip < 0 ? '' : x.trip.toFixed(1));
    if (typeof x.tripMin === 'number') { set('#tripH', Math.floor(x.tripMin / 60)); set('#tripM', x.tripMin % 60); }
  }
  {
    const k = Car.knock && Car.knock.retard ? '노킹: 점화 지각 ' + Car.knock.retard + '°' + (Car.knock.flag ? ' · 감지' : '') : '';
    $('#engTest').textContent = k || (Car.mode === 'auto' && Car.phase === 'limit' ? '리미터: ' + Math.round(Number(Car.v.rpm) || 0) + ' rpm · ' + (Car.v.gear | 0) + '단' : '');
  }
  segSync($('#kindSeg'), Car.kind || 'petrol');
  $('#studioMMode').hidden = Car.kind !== 'm';
  segSync($('#hudSizeSeg'), Car.extra.hudSize || 'full'); segSync($('#limitSeg'), Car.extra.limit === undefined ? 60 : Car.extra.limit); segSync($('#guideSeg'), Car.extra.guiding === true); segSync($('#assistSeg'), (Number(Car.extra.assist) || 0) > 0);
  {
    const x = Car.extra, speed = Number(x.assist) || 0, gap = Car.world && Car.world.demoAccGap, step = Number(x.assistGap) || 2;
    const input = $('#accSpeedIn');
    if (document.activeElement !== input) input.value = speed || x.assistResume || 60;
    segSync($('#assistGapSeg'), step);
    const numGap = gap && Number.isFinite(gap.measured) ? ' · 앞차 ' + gap.measured.toFixed(1) + ' m' : ' · 앞차 없음';
    $('#accGapNote').textContent = 'ACC ' + (speed ? speed + ' km/h' : '대기') + ' · 거리 ' + step + '단계' + (gap ? ' · 데모 목표 ' + gap.target.toFixed(1) + ' m' + numGap : '');
    const status = $('#accReadout'); status.hidden = !speed && !x.assistGapControl;
    status.textContent = (speed ? 'ACC ' + speed + ' km/h' : 'ACC 대기') + ' · 거리 ' + step + '/4';
  }
  $('#kindNote').textContent = Car.kindFrom === 'profile' ? '카프로필 엔진 설정대로' : '카프로필 엔진: 자동 (데모 차량 신호로 감지)';
  // (the drive battery's values: a plug-in hybrid's only; the ignition timing: not a diesel's)
  const pg = document.getElementById('vg-PHEV'); if (pg) pg.style.display = Car.kind === 'phev' ? '' : 'none';
  const tm = Car.els.timing; if (tm) tm.r.parentNode.style.display = Car.kind === 'diesel' ? 'none' : '';
  $('#sliders').classList.toggle('auto', Car.mode === 'auto');
  Object.keys(Car.els).forEach(show);
  if (Cockpit) Cockpit.veh();
}

/* ---------------- the cluster and the HUD: what the AK Cluster apps make (demo/preload.js), drawn as the KOMBI would ----------------
 * Each app's layers on the cluster render service's targets: 'panel' (the whole cluster, 1920 x 720), 'map' (the map's
 * place, 1088 x 480) and 'hud' (800 x 480). Effects: the app's own GLSL on a quad (WebGL); images: its RGBA pixels;
 * assets: textures the effects sample. Drawn in the service's order: class (ambient, content, overlay, alert), z, the
 * order they were made. */
/** the cluster as stock (the caption's choice, kept in the browser): no app's whole-panel layout, the stock dials */
const Stock = (() => {
  const KEY = 'mguDemo.stock';
  let on = false;
  try { on = localStorage.getItem(KEY) === 'on'; } catch (e) { /* the apps' */ }
  return { get on() { return on; }, set(v) { on = v; try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch (e) { /* this visit */ } } };
})();
const VS = '#version 100\nattribute vec2 a_position;\nuniform mat4 u_mvp;\nvarying vec2 v_uv;\nvoid main() {\n    v_uv = vec2(a_position.x, 1.0 - a_position.y);\n    gl_Position = u_mvp * vec4(a_position, 0.0, 1.0);\n}';
// (1.37.0) an image layer among the effects, in its own place (z) as cluster-render draws it: the panel's were drawn over
// every effect, so a dial's face lay over its needle
const IMG_FS = '\u0000image';
const IMG_SRC = 'precision mediump float;\nvarying vec2 v_uv;\nuniform sampler2D u_img;\nuniform float u_op;\nvoid main() { vec4 c = texture2D(u_img, v_uv); gl_FragColor = vec4(c.rgb, c.a * u_op); }';
/** a layer's place, turned about its pivot (L.rot: degrees clockwise; L.px0, L.py0 in its px, else its middle) */
function mvpOf(L, W, H) {
  if (!L.rot) return new Float32Array([2 * L.w / W, 0, 0, 0, 0, 2 * L.h / H, 0, 0, 0, 0, 1, 0, 2 * L.x / W - 1, 1 - 2 * (L.y + L.h) / H, 0, 1]);
  const a = L.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), px = L.px0 == null ? L.w / 2 : L.px0, py = L.py0 == null ? L.h / 2 : L.py0;
  // (the quad's 0,0 is the layer's bottom left; y down in px)
  const at = (x, y) => [L.x + px + (x - px) * c - (y - py) * s, L.y + py + (x - px) * s + (y - py) * c];
  const o = at(0, L.h), r = at(L.w, L.h), u = at(0, 0);
  return new Float32Array([2 * (r[0] - o[0]) / W, -2 * (r[1] - o[1]) / H, 0, 0, 2 * (u[0] - o[0]) / W, -2 * (u[1] - o[1]) / H, 0, 0, 0, 0, 1, 0, 2 * o[0] / W - 1, 1 - 2 * o[1] / H, 0, 1]);
}
const CLS = { ambient: 0, content: 1, overlay: 2, alert: 3 };
const APP_ORDER = ['akakingj_cluster_layouts', 'akakingj_cluster_adas', 'akakingj_cluster_centre', 'akakingj_cluster_info'];
const Cluster = (() => {
  const FS = {};                       // shader id -> GLSL
  const apps = new Map();              // app -> layers
  const px = new Map();                // 'app/key' -> { rev, data: Uint8Array }
  const errors = new Set();
  let geo = { map: { x: 416, y: 120, w: 1088, h: 480 }, stripY: 646 };
  const STRIP_TRIM = 18;          // (AK Cluster' STRIP_TRIM_MAX, AK Cluster Plus's Panel.STRIP_TRIM_MAX: the row above the gear's window)
  // where the map shows: its slot on the stock cluster; over a layout only in the layout's map window (map_window.js)
  let win = null, panelOn = false, lens = true;
  const mapRect = () => (panelOn ? win : geo.map);
  // (1.22.1) the map's picture (Waze's stand-in, ChairPlay's window): in the window an app hosts it in (AK Cluster
  // Layouts), else in its own slot under the apps' layers, as on the car - seen where an app leaves it open (AK Cluster
  // Plus' opening over the slot); the apps' own map layers still only where mapRect() says
  const picRect = () => win || (panelOn && !lens ? null : geo.map);
  // (1.25.2) over a whole panel the slot shows only where AK Cluster Plus opens over it; any other app (AK Cluster
  // Layouts with its centre off: the map given back, its layers over the slot) covers it - no map through their glass
  const b64 = (s) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };

  function renderer(cv) {
    const gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) errors.add(gl.getShaderInfoLog(s) + '\n' + String(src).slice(0, 160)); return s; };
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const vs = sh(gl.VERTEX_SHADER, VS);
    const progs = {}, tex = new Map();       // tex: 'app/key' -> { t, of: the picture (px) it holds }
    // (1.25.4) a clear 1x1 texture for each sampler a layer leaves unbound or whose picture has not come yet - else the
    // sampler reads what the layer before bound on its unit, and that layer's picture shows through this one's
    const blank = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, blank); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const program = (id) => {
      // (1.42.1) an app started again numbers its shaders anew (demo/preload.js fsIds): the same id with another source is
      // made again, the old program let go
      const src = id === IMG_FS ? IMG_SRC : FS[id], old = progs[id];
      if (old && old.src === src) return old;
      if (!src) return { bad: true };
      if (old && old.p) gl.deleteProgram(old.p);
      const p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, src)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { errors.add('link: ' + gl.getProgramInfoLog(p)); return (progs[id] = { bad: true, src }); }
      const smp = [];      // its samplers, each given a texture at every draw
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
        const u = gl.getActiveUniform(p, i);
        if (u && u.type === gl.SAMPLER_2D && u.size === 1) smp.push({ n: u.name.replace(/\[0\]$/, ''), l: gl.getUniformLocation(p, u.name) });
      }
      return (progs[id] = { src, p, aloc: gl.getAttribLocation(p, 'a_position'), locs: {}, smp, mvp: gl.getUniformLocation(p, 'u_mvp'), time: gl.getUniformLocation(p, 'u_time') });
    };
    const loc = (pr, n, arr) => { const k = n + (arr ? '[]' : ''); if (!(k in pr.locs)) pr.locs[k] = gl.getUniformLocation(pr.p, arr ? n + '[0]' : n) || gl.getUniformLocation(pr.p, n); return pr.locs[k]; };
    /** the asset's texture, uploaded again when its pixels came anew ((1.42.1) not by their rev: an app started again counts
     *  it from 0 too) */
    function texture(key, a) {
      const p = px.get(key);
      if (!p) return null;
      let e = tex.get(key);
      if (e && e.of === p) return e.t;
      if (!e) { e = { t: gl.createTexture(), of: null }; tex.set(key, e); }
      gl.bindTexture(gl.TEXTURE_2D, e.t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const fmt = a.fmt === 'r8' ? gl.LUMINANCE : gl.RGBA;
      if (a.fmt === 'r8' || a.fmt === 'rgba8') gl.texImage2D(gl.TEXTURE_2D, 0, fmt, a.w, a.h, 0, fmt, gl.UNSIGNED_BYTE, p.data);
      // (1.43.0) ETC2 (AK Cluster ADAS' cars, AK Cluster Store's animations): unpacked here, as WebGL 1 has none on most PCs
      else if (a.fmt === 'etc2rgba' || a.fmt === 'etc2rgb') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, a.w, a.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, decodeEtc2(p.data, a.w, a.h, a.fmt === 'etc2rgba'));
      const f = a.smp === 'bilinear' ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      e.of = p;
      return e.t;
    }
    return {
      draw(list, assets, W, H) {
        gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const T = performance.now() / 1000;
        for (const [app, L] of list) {
          const pr = program(L.kind === 'image' ? IMG_FS : L.fs); if (pr.bad) continue;
          const pic = L.kind === 'image' ? texture(app + '/' + L.k, { fmt: 'rgba8', w: L.iw, h: L.ih, smp: 'bilinear' }) : null;
          if (L.kind === 'image' && !pic) continue;
          gl.useProgram(pr.p);
          gl.enableVertexAttribArray(pr.aloc); gl.vertexAttribPointer(pr.aloc, 2, gl.FLOAT, false, 0, 0);
          gl.uniformMatrix4fv(pr.mvp, false, mvpOf(L, W, H));
          if (pic) { gl.uniform1f(loc(pr, 'u_op', false), L.op == null ? 1 : L.op); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic); pr.smp.forEach(({ l }) => gl.uniform1i(l, 0)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); continue; }
          // (1.25.3) each layer its own values, as cluster-render keeps them: the layers of one shader share its program
          // here, so a value the layer before set and this one does not (AK Cluster' cruise mark u_cc, sent to the
          // speedometer only) goes back to 0 - else the next gauge of the same kind drew the speedometer's green mark
          const put = (l, w, v) => { if (w === 16) gl.uniformMatrix4fv(l, false, v); else if (w === 1) gl.uniform1fv(l, v); else if (w === 2) gl.uniform2fv(l, v); else if (w === 3) gl.uniform3fv(l, v); else gl.uniform4fv(l, v); };
          const was = pr.last || {}, now = {};
          for (const n in L.u) {
            const [v, t] = L.u[n], l = loc(pr, n, !!t); if (!l) continue;
            const ww = t === 'mat4' ? 16 : t === 'vec4' ? 4 : t === 'vec3' ? 3 : t === 'vec2' ? 2 : t === 'float' ? 1 : v.length;
            put(l, ww, v);
            now[n] = { l, w: ww, len: v.length };
          }
          for (const n in was) if (!(n in now)) put(was[n].l, was[n].w, new Float32Array(was[n].len));
          pr.last = now;
          if (pr.time) gl.uniform1f(pr.time, T);
          pr.smp.forEach(({ n, l }, unit) => {
            const key = L.b && L.b[n] != null ? app + '/' + L.b[n] : null, a = key && assets.get(key);
            gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, (a && texture(key, a)) || blank); gl.uniform1i(l, unit);
          });
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      },
      forget(keep) { tex.forEach((e, k) => { if (!keep.has(k)) { gl.deleteTexture(e.t); tex.delete(k); } }); },
    };
  }
  const R = { panel: renderer($('#glPanel')), map: renderer($('#glMap')) };
  const hudGl = document.createElement('canvas'); hudGl.width = 800; hudGl.height = 480;
  R.hud = renderer(hudGl);
  const imgCache = new Map();          // 'app/key' -> { of, cv }
  function imageOf(key, L) {
    const p = px.get(key);
    if (!p || !L.iw || !L.ih || p.data.length < L.iw * L.ih * 4) return null;
    let e = imgCache.get(key);
    if (e && e.of === p) return e.cv;
    if (!e) { e = { cv: document.createElement('canvas'), of: null }; imgCache.set(key, e); }
    e.cv.width = L.iw; e.cv.height = L.ih;
    e.cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.data.buffer, p.data.byteOffset, L.iw * L.ih * 4), L.iw, L.ih), 0, 0);
    e.of = p;
    return e.cv;
  }
  let dirty = true, timeUsed = false;
  function draw() {
    const all = [];
    const assets = new Map();
    apps.forEach((layers, app) => layers.forEach((L) => { if (L.kind === 'asset') assets.set(app + '/' + L.k, L); else all.push([app, L]); }));
    const order = (a) => { const i = APP_ORDER.indexOf(a); return i < 0 ? 9 : i; };
    const num = (k) => Number(String(k).split(':').pop()) || 0;
    all.sort((a, b) => (CLS[a[1].cls] ?? 1) - (CLS[b[1].cls] ?? 1) || (a[1].z - b[1].z) || order(a[0]) - order(b[0]) || num(a[1].k) - num(b[1].k));
    const vis = all.filter(([, L]) => L.vis && L.w > 0 && L.h > 0);
    const on = (t, kind) => vis.filter(([, L]) => L.target === t && L.kind === kind);
    // (the cluster as stock: the apps' whole-panel layers left out, their map layers kept, as the stock cluster shows them)
    const panelFx = Stock.on ? [] : on('panel', 'effect');
    if (R.panel) R.panel.draw(Stock.on ? [] : vis.filter(([, L]) => L.target === 'panel' && (L.kind === 'effect' || L.kind === 'image')), assets, 1920, 720);
    panelOn = panelFx.length > 0;
    lens = panelFx.some(([a]) => a === 'akakingj_cluster_id8');
    const mr = mapRect();
    if (R.map) R.map.draw(mr ? on('map', 'effect') : [], assets, 1088, 480);
    const hudFx = on('hud', 'effect');
    // (1.26.0) an app's layer on the HUD (shown or not): cluster-render holds the HUD's slot, BMW's guidance card parked
    // behind it (Redline's nav.js); BMW's speed and limit sign keep their own places
    Held.hud = all.some(([, L]) => L.target === 'hud');
    if (R.hud) R.hud.draw(hudFx, assets, 800, 480);
    timeUsed = vis.some(([, L]) => L.kind === 'effect' && FS[L.fs] && /u_time/.test(FS[L.fs]));
    // images: the map's over the cluster, the HUD's on the HUD
    const o = $('#ovl').getContext('2d'); o.clearRect(0, 0, 1920, 720);
    const h = $('#hud2d').getContext('2d'); h.clearRect(0, 0, 800, 480);
    if (hudFx.length) h.drawImage(hudGl, 0, 0);
    vis.filter(([, L]) => L.kind === 'image').forEach(([app, L]) => {
      const cv = imageOf(app + '/' + L.k, L);
      if (!cv) return;
      if (L.target === 'panel' && (Stock.on || R.panel)) return;       // (drawn among the effects above)
      const g = L.target === 'hud' ? h : o;
      let x = L.x, y = L.y, w = L.w, hh = L.h;
      if (L.target === 'map') { if (!mr) return; const k = mr.w / 1088, ky = mr.h / 480; x = mr.x + L.x * k; y = mr.y + L.y * ky; w = L.w * k; hh = L.h * ky; }
      g.save(); g.globalAlpha = L.op == null ? 1 : L.op; g.drawImage(cv, x, y, w, hh); g.restore();
    });
    // what shows of the stock cluster: nothing over the whole panel (no layout shown) -> the sketch of the stock dials
    placeMap(mr, picRect());
    $('#clusterNote').style.display = 'none';
    $('#mock').style.display = $('#mockTop').style.display = panelOn ? 'none' : '';
    $('#map').classList.toggle('stock', !panelOn);       // (1.25.0: the stock cluster shows the slot's middle 746 of 1088)
    // (the KOMBI draws its AUTO H under the apps' layers: over a layout only the layout's own word - AK Cluster' auto_hold.js -
    // shows, the stand-in light only on the stock cluster)
    const ah = document.querySelector('#telltaleView g[data-k="autoH"]'); if (ah) ah.style.display = panelOn ? 'none' : '';
    const used = new Set([...px.keys()]);
    Object.values(R).forEach((r) => r && r.forget(used));
    imgCache.forEach((e, k) => { if (!used.has(k)) imgCache.delete(k); });
    const err = $('#clusterErr');
    if (errors.size) { err.style.display = 'block'; err.textContent = '셰이더 오류:\n' + Array.from(errors).slice(0, 4).join('\n\n'); } else err.style.display = 'none';
    $('#clusterInfo').textContent = (!panelOn ? '순정 스타일 모형' + (apps.size ? ' · ' : '') : '') + Array.from(apps.keys()).map((a) => (S.titles[a] || a) + ' ' + apps.get(a).filter((L) => L.kind !== 'asset' && L.vis).length).join(' · ') + (apps.size ? ' 레이어' : '');
  }
  let placed = '';
  function placeMap(r, pic) {
    const k = JSON.stringify([r, pic]);
    if (k === placed) return;
    placed = k;
    [[$('#glMap'), r], [$('#map'), pic]].forEach(([e, q]) => { if (q) Object.assign(e.style, { left: q.x / 19.2 + '%', top: q.y / 7.2 + '%', width: q.w / 19.2 + '%', height: q.h / 7.2 + '%' }); e.style.visibility = q ? '' : 'hidden'; });
  }
  function blink() {
    // (the turn signals by the driver camera: the indicators, the hazard lights, or switched on in the panel; about the cluster's flash)
    const t = Lights ? Lights.turn() : { l: false, r: false };
    $('#turnL').style.display = t.l ? 'block' : 'none';
    $('#turnR').style.display = t.r ? 'block' : 'none';
    $('#hazardDash').classList.toggle('flash', Car.extra.indicator === 'both' && t.l && t.r);
  }
  function frame() {
    blink();
    if (Lights) Lights.frame();
    if (dirty || timeUsed) { dirty = false; try { draw(); } catch (e) { console.warn('cluster:', e); } }
    strip();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return {
    redraw() { dirty = true; },
    // (the strip's readings sit below the trim the apps' "BMW 하단바 켜짐" draws over its top: 18 px, as on the car)
    geo(g) { geo = g; Object.assign($('#strip').style, { top: (g.stripY + STRIP_TRIM) / 7.2 + '%', height: (720 - g.stripY - STRIP_TRIM) / 7.2 + '%' }); placed = ''; dirty = true; glassView(); },
    mapWin(r) { win = r || null; placed = ''; dirty = true; },
    reset(fs) { Object.keys(FS).forEach((k) => delete FS[k]); Object.assign(FS, fs || {}); apps.clear(); px.clear(); errors.clear(); dirty = true; },
    layers(app, layers, fsNew) {
      Object.assign(FS, fsNew || {});
      if (!layers || !layers.length) { apps.delete(app); [...px.keys()].forEach((k) => { if (k.startsWith(app + '/')) px.delete(k); }); dirty = true; return; }
      const keep = new Set();
      layers.forEach((L) => {
        const key = app + '/' + L.k;
        keep.add(key);
        if (L.px) { px.set(key, { rev: L.rev, data: b64(L.px) }); delete L.px; }
      });
      [...px.keys()].forEach((k) => { if (k.startsWith(app + '/') && !keep.has(k)) px.delete(k); });
      apps.set(app, layers);
      dirty = true;
    },
  };
})();

/* ---------------- the real car's glass: what of the panel shows on the car (AK Cluster' layout_common.js) ----------------
 * glass: the slanted top corners and the driver camera's cowl hide what is under them, as on the car;
 * guides: also the KOMBI's own places a layout keeps clear of (warning lights, gear and eDrive boxes, an M car's
 * boxes, the bottom strip, the map) */
let geoNow = null;
// one choice for the car's look: off, the LCD and its border, and the glass over them, with or without the guides
const CV_KEY = 'mguDemo.carLook';
const CV_ALL = ['off', 'lcd', 'glass', 'guides'];
let carView = (() => { try { const v = localStorage.getItem(CV_KEY); return CV_ALL.indexOf(v) >= 0 ? v : 'glass'; } catch (e) { return 'glass'; } })();
function glassView(g) {
  if (g) geoNow = g;
  g = geoNow || {};
  const sv = $('#glassView');
  $('#carView').value = carView;
  $('#cluster').classList.toggle('car', carView !== 'off');
  if (carView === 'off' || carView === 'lcd') { sv.innerHTML = ''; return; }
  const out = [];
  // the corners: hidden (black), the glass's edge a thin line, the right one the left's mirror. (1.40.1) 27 px above the
  // app's inCorner, a place its layouts keep clear of: the owner's photo has the edge at y 160 at x 1858 and 125 at
  // 1808 (AK Cluster' auto_hold.js), so AUTO H shows whole
  if (g.corner && g.corner.length > 1) {
    const L = g.corner.map(([x, y]) => [x, y - 27]), R = L.map(([x, y]) => [1920 - x, y]);
    const poly = (pts, corner) => '<path d="M' + corner + ' L' + pts.map((p) => p.join(' ')).join(' L') + ' Z" fill="#000"/>';
    out.push(poly(L, '0 0'), poly(R, '1920 0'));
    out.push('<polyline points="' + L.map((p) => p.join(',')).join(' ') + '" fill="none" stroke="#3b424c" stroke-width="3"/>');
    out.push('<polyline points="' + R.map((p) => p.join(',')).join(' ') + '" fill="none" stroke="#3b424c" stroke-width="3"/>');
  }
  // the camera's cowl over the top middle: dark, its lower corners rounded, the camera's lens in it
  if (g.notch) {
    const n = g.notch, r = Math.min(36, n.h / 2), x2 = n.x + n.w, y2 = n.y + n.h;
    out.push('<path d="M' + n.x + ' ' + n.y + ' V' + (y2 - r) + ' Q' + n.x + ' ' + y2 + ' ' + (n.x + r) + ' ' + y2 + ' H' + (x2 - r) + ' Q' + x2 + ' ' + y2 + ' ' + x2 + ' ' + (y2 - r) + ' V' + n.y + ' Z" fill="#07080a" stroke="#3b424c" stroke-width="3"/>');
    const cx = n.x + n.w / 2, cy = n.y + n.h * 0.42;
    out.push('<circle cx="' + cx + '" cy="' + cy + '" r="15" fill="#111419" stroke="#2a3038" stroke-width="3"/><circle cx="' + cx + '" cy="' + cy + '" r="6" fill="#1d2b3d"/>');
    [-44, 44].forEach((dx) => out.push('<circle cx="' + (cx + dx) + '" cy="' + cy + '" r="5" fill="#1a1216"/>'));   // (its infrared lights)
    if (carView === 'guides') out.push('<text x="' + cx + '" y="' + (y2 - 14) + '" fill="#8792a0" font-size="20" text-anchor="middle" font-family="Malgun Gothic, sans-serif">운전자 카메라</text>');
  }
  if (carView === 'guides') {
    const rect = (b, label, color) => {
      if (!b) return;
      out.push('<rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" fill="' + color + '14" stroke="' + color + '" stroke-width="2.5" stroke-dasharray="10 7"/>');
      out.push('<text x="' + (b.x + 8) + '" y="' + (b.y + 22) + '" fill="' + color + '" font-size="18" font-family="Malgun Gothic, sans-serif">' + label + '</text>');
    };
    rect(g.telltales, '순정 경고등', '#ffb74d');
    rect(g.gearbox, '기어 표시 박스 (하단바 숨김일 때)', '#4fc3f7');
    rect(g.edrive, 'eDrive (PHEV)', '#81c784');
    (g.mHoles || []).forEach((b, i) => rect(b, 'M 박스 ' + (i + 1), '#ce93d8'));
    rect(g.map, '지도 자리', '#90a4ae');
    if (isFinite(g.stripY)) out.push('<line x1="0" x2="1920" y1="' + g.stripY + '" y2="' + g.stripY + '" stroke="#ef9a9a" stroke-width="2.5" stroke-dasharray="14 8"/><text x="12" y="' + (g.stripY - 8) + '" fill="#ef9a9a" font-size="18" font-family="Malgun Gothic, sans-serif">순정 하단 줄</text>');
  }
  sv.innerHTML = out.join('');
}
$('#clusterSrc').value = Stock.on ? 'stock' : 'apps';
$('#clusterSrc').onchange = (e) => { Stock.set(e.target.value === 'stock'); Cluster.redraw(); };
$('#carView').onchange = (e) => { carView = e.target.value; try { localStorage.setItem(CV_KEY, carView); } catch (x) { /* this visit only */ } glassView(); };

/* Original G20-era inspired stock fallback: 1920x720, two cached layers.
 * The real app canvases, map slot, bottom strip and telltales are deliberately left alone.
 * Values and indicators always come from the demo's car, not from the illustration. */
const Mock = (() => {
  const W = 1920, H = 720, FONT = '"Segoe UI", Arial, sans-serif';
  const palette = {
    COMFORT: { accent: '#d65d39', bright: '#ffac75', edge: '#54221c' },
    SPORT: { accent: '#f34d37', bright: '#ff9071', edge: '#68191b' },
    'SPORT+': { accent: '#ff3a2d', bright: '#ff9e69', edge: '#731419' },
    'ECO PRO': { accent: '#50a7e3', bright: '#99d8ff', edge: '#203b59' }
  };
  const cv = () => Object.assign(document.createElement('canvas'), { width: W, height: H });
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
  const mix = (a, b, t) => a + (b - a) * t;
  // One continuous sweeping scale, restrained by two straight end sections.
  // The reference informs the black/glowing instrument aesthetic, not a bitmap or a traced shape.
  // Measured from bottom to top, then mirrored for the counterclockwise tachometer.
  const points = [[609, 607]], distances = []; let len = 0;
  function segment(b) {
    const a=points[points.length-1], n=Math.max(2,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/4));
    for(let i=1;i<=n;i++) points.push([mix(a[0],b[0],i/n),mix(a[1],b[1],i/n)]);
  }
  function curve(b,c,d) {
    const a=points[points.length-1];
    for(let i=1;i<=54;i++){
      const t=i/54,u=1-t;
      points.push([0,1].map(k=>u*u*u*a[k]+3*u*u*t*b[k]+3*u*t*t*c[k]+t*t*t*d[k]));
    }
  }
  segment([335,607]);
  curve([268,607],[218,568],[186,517]);
  curve([132,431],[98,354],[122,291]);
  curve([151,217],[239,138],[314,123]);
  segment([629,62]);
  points.forEach((p, i) => { if (i) len += Math.hypot(p[0]-points[i-1][0], p[1]-points[i-1][1]); distances.push(len); });
  function pos(t, inset=0, right=false) {
    const l = clamp(t, 0, 1)*len;
    let i = 1; while (i < distances.length-1 && distances[i] < l) i++;
    const a = points[i-1], b = points[i], z = (l-distances[i-1])/(distances[i]-distances[i-1] || 1);
    const dx = b[0]-a[0], dy = b[1]-a[1], n = Math.hypot(dx,dy) || 1;
    const x = mix(a[0], b[0], z)-dy/n*inset, y = mix(a[1],b[1],z)+dx/n*inset;
    return [right ? W-x : x, y];
  }
  function rail(c, right, start, end, inset, color, width) {
    if (end <= start) return;
    const n = Math.max(2, Math.ceil((end-start)*200));
    c.beginPath();
    for (let i=0;i<=n;i++) { const p=pos(mix(start,end,i/n),inset,right); i ? c.lineTo(...p) : c.moveTo(...p); }
    c.strokeStyle=color; c.lineWidth=width; c.lineCap='round'; c.lineJoin='round'; c.stroke();
  }
  function line(c, a, b, color, w) {
    c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.strokeStyle=color; c.lineWidth=w; c.lineCap='round'; c.stroke();
  }
  function label(c, value, x, y, size, color='#e9edf1', weight=500, align='center') {
    c.font=weight+' '+size+'px '+FONT; c.textAlign=align; c.textBaseline='middle'; c.fillStyle=color; c.fillText(String(value),x,y);
  }
  const cache = {};
  function under(mapVisible) {
    const key = mapVisible ? 'underLive' : 'under';
    if (cache[key]) return cache[key];
    const out=cv(), c=out.getContext('2d'), map=cv(), m=map.getContext('2d');
    c.fillStyle='#030406'; c.fillRect(0,0,W,H);
    if(mapVisible) return (cache[key]=out);  // the app/map slot owns the middle; no duplicate route behind it
    // An understated illustrative map. Intentionally sparse so the numbers and app data dominate.
    const glow=m.createRadialGradient(958,383,28,958,383,430);
    glow.addColorStop(0,'#111c2d'); glow.addColorStop(.67,'#080e18'); glow.addColorStop(1,'#00000000');
    m.fillStyle=glow; m.fillRect(0,0,W,H);
    function road(pts,color,width){
      m.beginPath(); pts.forEach((p,i)=>i?m.lineTo(...p):m.moveTo(...p));
      m.lineJoin='round';m.lineCap='round';m.strokeStyle=color;m.lineWidth=width;m.stroke();
    }
    road([[653,196],[815,225],[907,198],[1020,105],[1190,128]],'#354050',3.5);
    road([[815,225],[842,287],[917,319],[1050,267],[1210,280]],'#303b4a',3);
    road([[733,501],[844,471],[921,405],[1044,395],[1158,435],[1281,388]],'#344151',4);
    road([[1030,395],[1098,518],[1215,557]],'#2a3646',3);
    road([[798,595],[889,542],[960,481],[970,402],[941,325],[1049,267],[1102,188]],'#697687',5);
    m.globalCompositeOperation='destination-in';
    const fade=m.createRadialGradient(958,350,115,958,350,460);
    fade.addColorStop(0,'#fff');fade.addColorStop(.62,'#ffffffd9');fade.addColorStop(1,'#ffffff00');
    m.fillStyle=fade;m.fillRect(0,0,W,H);c.drawImage(map,0,0);
    c.save();c.shadowColor='#e56739';c.shadowBlur=12;
    c.fillStyle='#e87d46';c.beginPath();c.moveTo(960,462);c.lineTo(940,495);c.lineTo(960,484);c.lineTo(980,495);c.closePath();c.fill();
    c.restore();
    return (cache[key]=out);
  }
  function dialBase(mode, kind) {
    const key=mode+'|'+kind;
    if(cache[key]) return cache[key];
    const canvas=cv(), c=canvas.getContext('2d'), p=palette[mode] || palette.COMFORT;
    for(const right of [false,true]) {
      const rpmMax=kind==='diesel'?6:8, max=right?rpmMax:260, step=right?.2:10;
      // A single clean silver outline. The colour is a dim inner light, not a second raised bezel.
      c.save();
      c.shadowColor=p.accent;c.shadowBlur=18;
      rail(c,right,0,1,27,p.edge,10);
      c.restore();
      rail(c,right,0,1,0,'#ced4db',2.8);
      rail(c,right,0,1,27,p.edge,4);
      if(right) rail(c,true,kind==='diesel'?4.6/6:6.4/8,1,27,'#c13831',5);
      const units=Math.round(max/step);
      for(let i=0;i<=units;i++){
        const val=i*step, t=i/units, major=right?i%5===0:i%2===0;
        const hi=right && val>=(kind==='diesel'?4.6:6.4);
        const tick=hi?'#e66f64':major?'#dce1e6':'#858a91';
        line(c,pos(t,3,right),pos(t,major?22:13,right),tick,major?2.5:1.4);
        if(major) {
          const point=pos(t,53,right);
          label(c,Math.round(val),point[0],point[1],right?33:29,hi?'#e9a09a':'#e2e6ea',500);
        }
      }
    }
    // Separate datum for the readouts; does not cross the map slot.
    for(const right of [false,true]){
      const x=right?1343:310, width=267;
      const grad=c.createLinearGradient(x,0,x+width,0); grad.addColorStop(0,'#73808c00'); grad.addColorStop(.22,'#53606c'); grad.addColorStop(.78,'#53606c'); grad.addColorStop(1,'#73808c00');
      line(c,[x,409],[x+width,409],grad,2);
    }
    return (cache[key]=canvas);
  }
  // Compact auxiliary instruments outside the main scales; no overlap with the speed/RPM data.
  function sideGauge(c,right,raw,caption,high) {
    const p=clamp(raw,0,100)/100,x=right?1852:68,top=442,bottom=584,h=bottom-top,dir=right?-1:1;
    const g=c.createLinearGradient(x,top,x,bottom);g.addColorStop(0,high?'#c44737':'#c5cdd5');g.addColorStop(1,'#5c748a');
    c.fillStyle='#222931';c.fillRect(x-3,top,6,h);
    c.fillStyle=g;c.fillRect(x-3,bottom-h*p,6,h*p);
    const y=bottom-h*p;
    line(c,[x-9,y],[x+9,y],high?'#e96550':'#e2e8ee',3);
    for(let i=0;i<=4;i++){
      const yy=top+i*h/4;
      line(c,[x+dir*12,yy],[x+dir*(i%2===0?23:18),yy],'#69727c',1.5);
    }
    label(c,right?'H':'F',x+dir*34,top,20,'#b4bdc6',500);
    label(c,right?'C':'E',x+dir*34,bottom,20,'#b4bdc6',500);
    label(c,caption,x+dir*14,618,21,high?'#ef7b61':'#d2d8df',500);
  }
  let lastMapVisible=null;
  function draw(v, x, kind='petrol') {
    const mapVisible=mapOn(x || {});
    if(lastMapVisible!==mapVisible){ $('#mock').getContext('2d').drawImage(under(mapVisible),0,0); lastMapVisible=mapVisible; }
    const mode=palette[v.driveMode]?v.driveMode:'COMFORT', p=palette[mode], c=$('#mockTop').getContext('2d'), rpmMax=kind==='diesel'?6:8;
    c.clearRect(0,0,W,H); c.drawImage(dialBase(mode,kind),0,0);
    const speed=clamp(v.speed,0,260), rpm=clamp(v.rpm,0,rpmMax*1000);
    for(const [right,t] of [[false,speed/260],[true,rpm/(rpmMax*1000)]]){
      c.save(); c.shadowColor=p.accent;c.shadowBlur=16;
      rail(c,right,0,t,27,p.accent,5); c.restore();
      rail(c,right,0,t,27,p.bright,1.4);
      line(c,pos(t,-3,right),pos(t,32,right),'#f1e5db',3.5);
      line(c,pos(t,32,right),pos(t,42,right),p.bright,3);
    }
    label(c,Math.round(Number(v.speed)||0),443,353,104,'#f2f3f5',600);
    label(c,'km/h',443,398,25,'#bfc8cc',500);
    const stage=String(v.stage||'P'), gear=(stage==='M'||stage==='S')?stage+(v.gear||''):stage;
    label(c,gear,1474,351,100,'#f4f5f6',600);
    label(c,mode,1474,397,25,p.bright,500);
    label(c,'1/min × 1000',1474,263,23,'#a8b2b9',500);
    if(Number.isFinite(Number(v.fuelPct))) sideGauge(c,false,v.fuelPct,Math.round(v.fuelPct)+'%',Number(v.fuelPct)<12);
    if(Number.isFinite(Number(v.coolant))) sideGauge(c,true,(Number(v.coolant)-20)/110*100,Math.round(v.coolant)+'°C',Number(v.coolant)>115);
    const limit=Number(x&&x.limit);
    if(limit>0){
      c.fillStyle='#f7f7f5'; c.beginPath(); c.arc(675,518,31,0,Math.PI*2); c.fill();
      c.strokeStyle='#d43c39'; c.lineWidth=6; c.beginPath(); c.arc(675,518,26,0,Math.PI*2); c.stroke();
      label(c,limit,675,518,limit>=100?21:26,'#131619',700);
    }
  }
  return { draw };
})();
function drawMock() { Mock.draw(Car.v || {}, Car.extra || {}, Car.kind); }
drawMock();
let stripLast = 0;
function strip() {
  const now = performance.now();
  if (now - stripLast < 200) return;
  stripLast = now;
  const d = Car.v, x = Car.extra || {};
  if (d.speed === undefined) return;
  if ($('#mock').style.display !== 'none') Mock.draw(d, x, Car.kind);
  const n = new Date(), hh = n.getHours(), mm = String(n.getMinutes()).padStart(2, '0');
  $('#sRange').querySelector('b').textContent = String(Math.round(d.frange));
  $('#sTime').textContent = hh + ':' + mm;
  $('#sMode').textContent = d.driveMode === 'SPORT+' ? 'SPORT PLUS' : d.driveMode;
  $('#sGear').textContent = /^[DSM]$/.test(d.stage) ? d.stage + (d.gear || '') : d.stage;
  // (the stock cluster's bottom row: range, time, place, outside temperature; its drive mode and gear are by the rev scale)
  const stockRow = $('#mock').style.display !== 'none';
  $('#sMode').style.visibility = $('#sGear').style.visibility = stockRow ? 'hidden' : '';
  $('#sTemp').textContent = (d.outside >= 0 ? '+' : '') + Number(d.outside).toFixed(1) + '°C';
  $('#map').style.display = mapOn(x) ? 'flex' : 'none';
  $('#hudMap').style.display = x.waze === 'hud' ? 'block' : 'none';
  $('#hudBox').classList.toggle('low', x.hudSize === 'low');
  if (Hud) Hud.draw(d, x, x.waze === 'hud', Car.nav, Held.hud, Car.world && Car.world.lead != null);
}
// (1.25.0) the map slot's drawn picture, about 30 a second while it shows
let MapView = null, mapDrawn = 0;
function mapLoop(now) {
  requestAnimationFrame(mapLoop);
  if (!MapView || now - mapDrawn < 30) return;
  mapDrawn = now;
  const m = $('#map'), kind = m.style.display !== 'none' && m.style.visibility !== 'hidden' ? MAPKIND[mapEff()] : null;
  const r = m.getBoundingClientRect(), cr = $('#cluster').getBoundingClientRect();
  MapView.draw(kind && r.width > 0 ? kind : null, r.width * 1920 / (cr.width || 1), r.height * 720 / (cr.height || 1), m.classList.contains('stock'));
}
/** the strip's readings into a 1920 x 720 picture (the cluster's PNG), where the page shows them */
function stripTo(g) {
  const cr = $('#cluster').getBoundingClientRect(), k = 1920 / cr.width;
  g.save(); g.textBaseline = 'middle';
  $('#strip').querySelectorAll(':scope > span').forEach((e) => {
    if (e.style.visibility === 'hidden') return;
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    g.font = cs.fontWeight + ' ' + parseFloat(cs.fontSize) * k + 'px ' + cs.fontFamily; g.fillStyle = cs.color;
    const mid = cs.textAlign === 'center';
    g.textAlign = mid ? 'center' : 'left';
    g.fillText(e.textContent.replace(/\s+/g, ' ').trim(), (r.left + (mid ? r.width / 2 : 0) - cr.left) * k, (r.top + r.height / 2 - cr.top) * k);
  });
  g.restore();
}
$('#shotCluster').onclick = () => {
  const out = el('canvas', { width: 1920, height: 720 }), g = out.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 1920, 720);
  ['#mock', '#map', '#strip', '#glPanel', '#mockTop', '#ovl'].forEach((s) => {
    const c = $(s);
    if (getComputedStyle(c).visibility === 'hidden' && s !== '#map') return;      // (the car switched off)
    if (s === '#strip') { stripTo(g); return; }
    if (s === '#map') {      // (1.25.0) the map slot's picture: the demo's drawing, or ChairPlay's window
      if (c.style.display === 'none' || c.style.visibility === 'hidden') return;
      const r = c.getBoundingClientRect(), cr = $('#cluster').getBoundingClientRect(), v = c.querySelector('video');
      const src = c.classList.contains('live') ? v : c.classList.contains('drawn') ? $('#mapCv') : null;
      if (src) { try { g.drawImage(src, (r.left - cr.left) * 1920 / cr.width, (r.top - cr.top) * 720 / cr.height, r.width * 1920 / cr.width, r.height * 720 / cr.height); } catch (e) { /* not ready */ } }
      return;
    }
    if (c.style.display !== 'none') g.drawImage(c, 0, 0);
  });
  const m = $('#glMap'), r = m.getBoundingClientRect(), cr = $('#cluster').getBoundingClientRect();
  g.drawImage(m, (r.left - cr.left) * 1920 / cr.width, (r.top - cr.top) * 720 / cr.height, r.width * 1920 / cr.width, r.height * 720 / cr.height);
  out.toBlob((b) => { const a = el('a', { href: URL.createObjectURL(b), download: 'cluster-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, 'image/png');
};

/* ---------------- log ---------------- */
function addLog(lines) {
  const box = $('#log'), stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
  for (const [l, s] of lines) box.append(el('div', { className: l, textContent: s }));
  while (box.childElementCount > 600) box.firstChild.remove();
  if (stick) box.scrollTop = box.scrollHeight;
}
$('#clearlog').onclick = () => $('#log').replaceChildren();

/* ---------------- the HMI's app picker ("Installed Apps") (from kit/emu/web/emu-app.js) ----------------
 * Shown while the user has left the app (BACK on its last screen, HOME): the server's {t:'screens', closed}. The app
 * is then hidden as on the car (no SHOW, no ticks); the knob, push and press move the focus here. The current app's
 * tile opens it again ({t:'hmi', a:'open'}), another app's tile starts that one ({t:'app'}: it opens once started).
 * Sizes in the screen's 1920 x 720 px (emu.css .pk-*). */
// the order of the tiles on the car (the user's photo of it); apps not listed follow by name
// (the demo: Car profile and the AK Cluster apps first, then the car's own order)
const ORDER = ['car_profile', 'akakingj_cluster_layouts', 'akakingj_cluster_adas', 'akakingj_cluster_centre', 'akakingj_cluster_info', 'akakingj_cluster_themes', 'idv7lol', 'brake_test', 'warmup', 'service', 'redline', 'gforce', 'ak_water_cup', 'ak_air_flow', 'edrive', 'dyno', 'dtc_scanner', 'draggy', 'doom', 'car_vitals'];
const PK = { cols: 5, row: 236, padTop: 18, padBottom: 30, view: 640, track: 590 };   // (emu.css: grid rows, padding, .pk-body / .pk-bar height)
const P = { tiles: [], all: [], focus: 0, scroll: 0, busy: null, shown: false };
// (1.24.0) the user's order (a tile held and dragged; kept in the demo's data): its apps first, new ones after in the car's order
// (1.38.1) without the apps the user has hidden (panel, 앱 숨기기); P.all: every app in that order
function buildPicker(apps, titles) {
  const car = ORDER.filter((k) => apps.includes(k)).concat(apps.filter((a) => !ORDER.includes(a)));
  const ids = S.order ? S.order.filter((k) => apps.includes(k)).concat(car.filter((a) => !S.order.includes(a))) : car;
  const was = P.tiles[P.focus] && P.tiles[P.focus].id;
  P.all = ids;
  P.tiles = ids.filter((id) => !S.hidden.includes(id)).map((id) => ({ id, title: titles[id] || id }));
  $('.pk-grid').replaceChildren(...P.tiles.map((t, i) => {
    const icon = el('img', { src: '/icon/' + encodeURIComponent(t.id) + '.png', alt: '', draggable: false });
    t.el = el('div', { className: 'pk-tile', role: 'option', 'aria-label': t.title, 'data-i': i }, icon, el('span', { textContent: t.title }));
    return t.el;
  }));
  if (!P.tiles.length) $('.pk-grid').append(el('div', { className: 'pk-none', textContent: '앱을 모두 숨겼습니다. 패널 [앱] 탭의 앱 숨기기에서 다시 꺼내세요' }));
  hideList(titles);
  if (was && P.shown) { const i = P.tiles.findIndex((t) => t.id === was); if (i >= 0) pickFocus(i); }
  $('#orderReset').disabled = !S.order;
  picker();
}
/** the panel's list of the apps, a tick for each one shown in the picker */
function hideList(titles) {
  const n = P.all.length - P.tiles.length;
  $('#hideCount').textContent = n ? n + '개 숨김' : '모두 보임';
  $('#hideReset').disabled = !n;
  const at = document.activeElement && document.activeElement.dataset.hide;    // (the keyboard's place in the list)
  $('#hideList').replaceChildren(...P.all.map((id) => {
    const box = el('input', { type: 'checkbox', checked: !S.hidden.includes(id), 'data-hide': id });
    box.onchange = () => send({ t: 'hide', id, on: !box.checked });
    return el('label', {}, box, el('img', { src: '/icon/' + encodeURIComponent(id) + '.png', alt: '' }), el('span', { textContent: titles[id] || id }));
  }));
  if (at) { const b = $(`#hideList [data-hide="${CSS.escape(at)}"]`); if (b) b.focus({ preventScroll: true }); }
}
/** show or hide the picker for S.closed; on showing, the focus goes to the current app's tile */
function picker() {
  const on = S.closed && P.all.length > 0;
  if (on && !P.shown) { const i = P.tiles.findIndex((t) => t.id === S.app); pickFocus(i < 0 ? 0 : i); }
  P.shown = on;
  $('#picker').hidden = !on;
  stage.classList.toggle('pk', on);              // (the HMI's chrome: the picker's look, or a running app's)
  P.tiles.forEach((t) => t.el.classList.toggle('busy', t.id === P.busy));
  overlay();
}
const pkRows = () => Math.ceil(P.tiles.length / PK.cols);
const pkMax = () => Math.max(0, PK.padTop + pkRows() * PK.row + PK.padBottom - PK.view);
function pickScroll(y) {
  P.scroll = Math.max(0, Math.min(pkMax(), y));
  $('.pk-grid').style.transform = `translateY(calc(var(--u) * ${-P.scroll}))`;
  const content = PK.view + pkMax(), th = Math.max(40, PK.track * PK.view / content), tb = $('.pk-thumb');
  tb.style.height = `calc(var(--u) * ${th})`;
  tb.style.top = `calc(var(--u) * ${pkMax() ? (PK.track - th) * P.scroll / pkMax() : 0})`;
  $('.pk-bar').hidden = !pkMax();
}
function pickFocus(i) {
  P.focus = Math.max(0, Math.min(P.tiles.length - 1, i));
  P.tiles.forEach((t, k) => { t.el.classList.toggle('focus', k === P.focus); t.el.setAttribute('aria-selected', k === P.focus); });
  // the focused row whole in view
  const top = PK.padTop + Math.floor(P.focus / PK.cols) * PK.row;
  if (top < P.scroll + PK.padTop) pickScroll(top - PK.padTop);
  else if (top + PK.row > P.scroll + PK.view) pickScroll(top + PK.row - PK.view + PK.padBottom);
  else pickScroll(P.scroll);
}
const pickMove = (d) => pickFocus(P.focus + d);
function pickOpen(i) {
  const t = P.tiles[i];
  if (!t) return;
  pickFocus(i);
  if (t.id === P.busy) return;                    // (starting already)
  // the running app's tile opens it again; while another one starts, the running app's tile switches back to it
  if (t.id === S.app && !P.busy) { send({ t: 'hmi', a: 'open' }); return; }
  P.busy = t.id; picker();
  toast(null);
  send({ t: 'app', id: t.id });
}
// touch: a tap opens, a drag scrolls (in screen px: the stage's CSS size maps back to 1920 wide)
// (1.24.0) a tile held (0.5 s, not moved) lifts: dragged, it takes the place of the tile under it; near the top or the
// bottom the list scrolls. Let go: the order is sent to the server, which keeps it (data/app-order.json)
{
  const body = $('.pk-body');
  const HOLD = 500, EDGE = 90;
  let d = null;
  const pos = (e) => { const r = body.getBoundingClientRect(); return { x: (e.clientX - r.left) * d.k, y: (e.clientY - r.top) * d.k }; };
  function lift() {
    const t = P.tiles[d.i];
    if (!t) return;
    d.lift = true; d.moved = false;
    pickFocus(d.i);
    const r = t.el.getBoundingClientRect(), b = body.getBoundingClientRect(), p = pos(d.last);
    d.gx = p.x - (r.left - b.left) * d.k; d.gy = p.y - (r.top - b.top) * d.k;    // (where in the tile it was taken)
    d.ghost = t.el.cloneNode(true);
    d.ghost.className = 'pk-tile pk-ghost';
    d.ghost.style.width = `calc(var(--u) * ${r.width * d.k})`; d.ghost.style.height = `calc(var(--u) * ${r.height * d.k})`;
    body.appendChild(d.ghost);
    t.el.classList.add('lift');
    follow();
    d.edge = setInterval(edge, 30);
  }
  function follow() {
    const p = pos(d.last);
    d.ghost.style.left = `calc(var(--u) * ${p.x - d.gx})`; d.ghost.style.top = `calc(var(--u) * ${p.y - d.gy})`;
    // the place: the tile whose middle is nearest the pointer
    let best = -1, bd = Infinity;
    P.tiles.forEach((t, k) => { const r = t.el.getBoundingClientRect(), dx = r.left + r.width / 2 - d.last.clientX, dy = r.top + r.height / 2 - d.last.clientY, q = dx * dx + dy * dy; if (q < bd) { bd = q; best = k; } });
    if (best < 0 || best === d.i) return;
    const [t] = P.tiles.splice(d.i, 1);
    P.tiles.splice(best, 0, t);
    const grid = $('.pk-grid'), after = P.tiles[best + 1];
    grid.insertBefore(t.el, after ? after.el : null);
    P.tiles.forEach((x, k) => { x.el.dataset.i = k; });
    d.i = best; d.moved = true;
    pickFocus(best);
  }
  function edge() {
    if (!d || !d.lift) return;
    const y = pos(d.last).y;
    const v = y < EDGE ? -(EDGE - y) / 4 : y > PK.view - EDGE ? (y - PK.view + EDGE) / 4 : 0;
    if (v) { pickScroll(P.scroll + Math.max(-24, Math.min(24, v))); follow(); }
  }
  function drop() {
    clearInterval(d.edge);
    if (d.ghost) d.ghost.remove();
    P.tiles.forEach((t) => t.el.classList.remove('lift'));
    if (d.moved) {
      // a hidden app keeps its place: after the app it followed
      const ids = P.tiles.map((t) => t.id);
      P.all.forEach((id, k) => { if (!ids.includes(id)) ids.splice(k ? ids.indexOf(P.all[k - 1]) + 1 : 0, 0, id); });
      S.order = P.all = ids;
      $('#orderReset').disabled = false; send({ t: 'order', ids: S.order });
    }
  }
  body.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    try { body.setPointerCapture(e.pointerId); } catch (x) { /* gone */ }
    stage.focus({ preventScroll: true });           // (the keys drive the picker from here on)
    const tile = e.target.closest('.pk-tile');
    d = { id: e.pointerId, y: e.clientY, s: P.scroll, k: W / stage.getBoundingClientRect().width, i: tile ? Number(tile.dataset.i) : -1, drag: false, lift: false, last: e };
    if (tile) { const me = d; d.hold = setTimeout(() => { if (d === me && !d.drag) lift(); }, HOLD); }
  });
  body.addEventListener('pointermove', (e) => {
    if (!d || d.id !== e.pointerId) return;
    d.last = e;
    if (d.lift) { follow(); return; }
    const dy = (e.clientY - d.y) * d.k;
    if (!d.drag && Math.abs(dy) > 14) { d.drag = true; clearTimeout(d.hold); }
    if (d.drag) pickScroll(d.s - dy);
  });
  const end = (e) => {
    if (!d || d.id !== e.pointerId) return;
    const x = d; clearTimeout(x.hold);
    if (x.lift) { drop(); d = null; return; }
    d = null;
    if (e.type === 'pointerup' && !x.drag && x.i >= 0) pickOpen(x.i);
  };
  body.addEventListener('pointerup', end);
  body.addEventListener('pointercancel', end);
  body.addEventListener('contextmenu', (e) => e.preventDefault());   // (a long touch: no menu)
}
$('#orderReset').onclick = () => send({ t: 'order', ids: null });
$('#hideReset').onclick = () => send({ t: 'hide' });

/* ---------------- layout: the cluster over the centre display, both 1920 x 720, as large as fit; the panel at the right ---------------- */
/** the page as the car sits: two columns of the same width, the HUD over the cluster (left), the centre display over
 * the driver's seat (right); the cluster and the centre display at their 1920 x 720, the HUD at 800 x 480 as tall as
 * the centre display, the driver's seat the cluster's height (taller when there is room). Narrow: one column (the
 * cluster, the centre display, the driver's seat, the HUD). */
const CHAMBER = 0.06;           // (the housing's chamber lights on one side: this much of the screen's width, as the stock housing's)
function layout() {
  const vw = document.documentElement.clientWidth;
  const narrow = vw < 1000;
  document.body.classList.toggle('narrow', narrow);
  // (1.45.0) the drive log's screen: the cluster large, room at the right for the figures
  const rpView = View.mode === 'replay' && !View.focus, focus = View.focus || (rpView ? 'cluster' : '');
  document.body.classList.toggle('rpview', rpView); $('#rpHead').hidden = $('#rpPanel').hidden = !rpView;
  document.body.classList.toggle('focus-display', !!focus);
  document.body.dataset.focus = focus;
  const presentation = View.mode === 'presentation' && !focus;
  const real = View.mode === 'real' && !narrow && !focus;
  document.body.classList.toggle('real', real);
  document.body.classList.toggle('presentation', presentation);
  View.tools(real || presentation);
  const m = $('#main'), cs = getComputedStyle(m), px = (k) => parseFloat(cs[k]) || 0;
  const g = $('#grid'), gs = getComputedStyle(g), gap = parseFloat(gs.columnGap) || 12, rgap = parseFloat(gs.rowGap) || 8;
  const aw = m.getBoundingClientRect().width - px('paddingLeft') - px('paddingRight') - (rpView && !narrow ? $('#rpPanel').offsetWidth + 14 : 0);
  const bar = ($('#viewbar').offsetHeight || 0) + px('rowGap') + (rpView ? $('#rpHead').offsetHeight + px('rowGap') : 0);
  if (rpView) document.body.style.setProperty('--rp-top', Math.round($('#rpHead').getBoundingClientRect().bottom + 10) + 'px');
  document.body.style.setProperty('--studio-drawer-top', Math.max(8, Math.min($('#viewbar').getBoundingClientRect().bottom + 10, window.innerHeight - 220)) + 'px');
  if (!presentation) { g.classList.remove('studio-no-hud','studio-only-hud','studio-only-seat'); g.style.removeProperty('--screen-max'); }
  if (focus) {
    // Single-screen inspection: fit source aspect ratio, do not change the canvas or exported screenshot pixels.
    const available = narrow ? Math.max(280, window.innerHeight - bar - 75) : m.clientHeight - px('paddingTop') - px('paddingBottom') - bar - ($('#legend').offsetHeight || 0) - 38;
    const h = Math.max(180, available - 22);
    const ar = focus === 'hud' ? ($('#hudBox').classList.contains('low') ? 800 / 264 : 800 / 480) : focus === 'cluster' ? W / H * (1 + 2.3 * CHAMBER) : W / H;
    const w = Math.floor(Math.max(200, Math.min(aw, focus === 'seat' ? aw : h * ar)));
    g.style.gridTemplateColumns = ''; g.style.gridTemplateRows = ''; g.style.gridTemplateAreas = ''; g.style.width = w + 'px'; g.style.height = '';
    if (focus === 'stage') stage.style.width = w + 'px';
    if (focus === 'hud') $('#hudBox').style.width = w + 'px';
    if (focus === 'cluster') {
      const cw = Math.round(w / (1 + 2.3 * CHAMBER)); $('#cluster').style.width = cw + 'px';
      document.querySelectorAll('.chamber').forEach(e => { e.style.width = Math.round(cw * CHAMBER) + 'px'; });
    }
    if (focus === 'seat') $('#cockpit').style.height = Math.round(Math.min(h, Math.max(250, w * .50))) + 'px';
    return;
  }
  if (presentation) {
    // (1.40.0) the road and the HUD, the two displays large, the controls: a row for each that shows, the displays as large as the height lets them
    const hud = !Hide.off('hud'), cluster = !Hide.off('cluster'), mgu = !Hide.off('stage'), seat = !Hide.off('seat') && !document.body.classList.contains('rp');      // (1.44.0: no controls under the drive log's bar)
    const rows = [], sizes = [];
    if (hud) { rows.push(narrow ? '"hud"' : '"hud hud"'); sizes.push('var(--road-h)'); }
    if (narrow) {
      if (cluster) rows.push('"cluster"');
      if (mgu) rows.push('"stage"');
      if (seat) rows.push('"seat"');
    } else {
      if (cluster || mgu) {
        rows.push(cluster && mgu ? '"cluster stage"' : cluster ? '"cluster cluster"' : '"stage stage"');
        sizes.push('minmax(0,1fr)');
      }
      if (seat) { rows.push('"seat seat"'); sizes.push(cluster || mgu ? 'var(--controls-h)' : 'minmax(0,1fr)'); }
      if (!cluster && !mgu && !seat && hud) sizes[0] = 'minmax(0,1fr)';
    }
    g.classList.toggle('studio-no-hud', !hud);
    g.classList.toggle('studio-only-hud', hud && !cluster && !mgu && !seat);
    g.classList.toggle('studio-only-seat', seat && !cluster && !mgu && !hud);
    g.style.width = ''; g.style.height = '';
    g.style.gridTemplateColumns = ''; g.style.gridTemplateAreas = rows.join(' ');
    g.style.gridTemplateRows = narrow ? '' : sizes.join(' ');
    g.style.setProperty('--k', Math.max(.2, aw / 1600));
    if (!narrow && (cluster || mgu)) {
      const rh = parseFloat(getComputedStyle(g).gridTemplateRows.split(' ')[hud ? 1 : 0]);
      g.style.setProperty('--screen-max', Math.max(240, (rh - 46) * W / H + 24) + 'px');
    } else g.style.removeProperty('--screen-max');
    stage.style.width = ''; $('#cluster').style.width = ''; $('#hudBox').style.width = '';
    document.querySelectorAll('.chamber').forEach(e => e.style.width = '');
    $('#cockpit').style.height = '';
    return;
  }
  if (real) {
    // (the scene: 1600 x 1000 units, as large as it fits; everything in it placed in those units by the stylesheet)
    const ah = m.clientHeight - px('paddingTop') - px('paddingBottom') - bar - ($('#legend').offsetHeight || 0) - px('rowGap');
    const k = Math.max(0.2, Math.min(aw / 1600, ah / 1000));
    g.style.gridTemplateColumns = ''; g.style.gridTemplateRows = ''; g.style.gridTemplateAreas = '';
    g.style.width = Math.floor(1600 * k) + 'px'; g.style.height = Math.floor(1000 * k) + 'px'; g.style.setProperty('--k', k);
    $('#cluster').style.width = Math.round(468 * k) + 'px'; stage.style.width = Math.round(526 * k) + 'px';
    document.querySelectorAll('.chamber').forEach((e) => { e.style.width = Math.round(468 * k * CHAMBER) + 'px'; });
    $('#hudBox').style.width = Math.round(500 * k) + 'px'; $('#cockpit').style.height = '';
    return;
  }
  g.style.width = ''; g.style.height = '';
  const cap = $('#capCluster').offsetHeight || 18;
  if (narrow) {
    const w = Math.floor(aw);
    g.style.gridTemplateColumns = ''; g.style.gridTemplateRows = ''; g.style.gridTemplateAreas = '';
    stage.style.width = w + 'px'; $('#cluster').style.width = Math.round(w / (1 + 2.3 * CHAMBER)) + 'px';
    document.querySelectorAll('.chamber').forEach((e) => { e.style.width = Math.round(w / (1 + 2.3 * CHAMBER) * CHAMBER) + 'px'; });
    $('#hudBox').style.width = Math.min(w, 420) + 'px'; $('#cockpit').style.height = '';
    return;
  }
  // (보기 > 표시: the rows and columns of the cells shown; one cell left in a row spans it)
  const on = (k) => !Hide.off(k), rows = [['hud', 'stage'], ['cluster', 'seat']].map((r) => r.filter(on)).filter((r) => r.length);
  const nr = Math.max(1, rows.length), nc = Math.max(1, ...rows.map((r) => r.length));
  const fixed = nr * (cap + 4) + (nr - 1) * rgap + ($('#legend').offsetHeight || 0) + px('rowGap') + bar;
  const ah = m.clientHeight - px('paddingTop') - px('paddingBottom') - fixed;
  const w = Math.max(240, Math.floor(Math.min((aw - gap * (nc - 1)) / nc, ah / (nr * H / W))));
  const h = Math.round(w * H / W), spare = Math.max(0, ah - nr * h);
  // (the HUD as tall as the centre display, the rows lined up; room to spare: a taller driver's seat)
  const seatH = Math.round(Math.max(h, Math.min(h + spare, w * 0.5)));
  g.style.gridTemplateAreas = rows.map((r) => '"' + (nc === 2 && r.length === 1 ? r[0] + ' ' + r[0] : r.join(' ')) + '"').join(' ') || '"stage"';
  g.style.gridTemplateColumns = nc === 2 ? w + 'px ' + w + 'px' : w + 'px';
  g.style.gridTemplateRows = rows.map((r) => (cap + 4 + (r.indexOf('seat') >= 0 ? seatH : h)) + 'px').join(' ');
  // (the cluster in its housing: the chamber lights' columns beside it, all in the column's width)
  if (stage.style.width !== w + 'px') stage.style.width = w + 'px';
  const cw = Math.round(w / (1 + 2.3 * CHAMBER));
  $('#cluster').style.width = cw + 'px';
  document.querySelectorAll('.chamber').forEach((e) => { e.style.width = Math.round(cw * CHAMBER) + 'px'; });
  $('#hudBox').style.width = Math.round(h * 800 / 480) + 'px';
  $('#cockpit').style.height = seatH + 'px';
}
/** the view (1.40.0): the presentation (the default), from the driver's seat, or set out; in the first two the captions' tools sit in the bar */
const View = (() => {
  const KEY = 'mguStudio.view';
  let mode = 'presentation', focus = '', toolsShown = false;
  try { const saved = localStorage.getItem(KEY); if (['real','presentation','grid','replay'].includes(saved)) mode = saved; } catch (e) { /* default */ }
  const TOOLS = [['label.cv2', '#capCluster'], ['label.cv', '#capCluster'], ['#shotCluster', '#capCluster', '📷 계기판'], ['#shot', '#capStage', '📷 MGU']];
  const v = {
    get mode() { return mode; },
    get focus() { return focus; },
    setFocus(value) { focus = ['hud','stage','cluster','seat'].includes(value) ? value : ''; $('#focusSelect').value = focus; $('#hideSeg').querySelectorAll('button').forEach(b => { b.disabled = !!focus; }); layout(); },
    tools(on) {
      if (toolsShown === on) return; toolsShown = on;
      TOOLS.forEach(([sel, home, label]) => {
        const e = $(sel); if (!e) return;
        if (on) { if (e.dataset.text === undefined) e.dataset.text = e.textContent; $('#vbTools').append(e); if (label) e.textContent = label; }
        else { $(home).append(e); if (label && e.dataset.text !== undefined) e.textContent = e.dataset.text; }
      });
    },
    set(value) { mode = value; try { localStorage.setItem(KEY, mode); } catch (e) { /* this visit */ } segSync($('#viewSeg'), mode); v.setFocus(''); },
  };
  seg($('#viewSeg'), [['real', '운전석'], ['presentation', '프리젠테이션'], ['grid', '나눠 보기'], ['replay', '로그 재생']], v.set);
  segSync($('#viewSeg'), mode);
  $('#focusSelect').addEventListener('change', (e) => v.setFocus(e.target.value));
  return v;
})();
/** 보기 > 표시: the HUD, the head unit, the cluster, the driver's seat each hidden or shown (the apps keep running; kept
 *  in this browser). At least one stays shown. */
const Hide = (() => {
  const KEY = 'mguDemo.hide', CELLS = { hud: '#cHud', stage: '#cStage', cluster: '#cCluster', seat: '#cCockpit' };
  let off = {};
  try { off = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { off = {}; }
  const sync = () => {
    Object.keys(CELLS).forEach((k) => { const c = $(CELLS[k]); if (c) c.classList.toggle('off', !!off[k]); });
    $('#hideSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', !off[b.dataset.v]));
  };
  const h = {
    off: (k) => !!off[k],
    toggle(k) {
      if (!off[k] && Object.keys(CELLS).filter((x) => !off[x]).length <= 1) return;   // (the last one shown stays)
      off[k] = !off[k];
      try { localStorage.setItem(KEY, JSON.stringify(off)); } catch (e) { /* this visit */ }
      sync(); layout();
    },
  };
  seg($('#hideSeg'), [['hud', 'HUD'], ['stage', '헤드유닛'], ['cluster', '계기판'], ['seat', '운전석']], (k) => h.toggle(k));
  sync();
  return h;
})();
const ro = new ResizeObserver(() => layout());
ro.observe($('#main'));
window.addEventListener('resize', layout);
const clock = () => { $('#hmi-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };   // (24 h, as the car)
setInterval(clock, 10000); clock();

// the driver's seat beside the cluster (the wheel, the pedals, the centre console); the cluster's lights; the HUD's picture
Cockpit = makeCockpit({ $, el, ctl: Ctl, manualSet, send, car: Car, bindBc: BC.bind });
Lights = makeLights({ $, el, send, car: Car });
Hud = makeHud({ $ });
MapView = makeMapView({ cv: $('#mapCv'), get: () => ({ v: Car.v || {}, x: Car.extra || {}, nav: Car.nav, world: Car.world, side: Car.side || null }) });
requestAnimationFrame(mapLoop);
const Replay = makeReplay({ $, el, send, view: View });
Adas = makeAdas({ $, el, send, seg, segSync });
Road = makeRoad({ $, el, send, seg, segSync });
if (S.signs) Road.signs(S.signs);
buildCar();
layout();
// (1.40.0) the settings, a drawer over the page (it takes no width from the displays). Closed, the keys are the controller's again;
// only who came by Tab goes back to the button
{
  const panel = $('#panel'), button = $('#studioSettings');
  const open = (on) => {
    panel.hidden = !on; document.body.classList.toggle('studio-panel-open', on);
    button.setAttribute('aria-expanded', String(on)); button.textContent = on ? '설정 닫기' : '설정';
    if (on) $('#studioClose').focus({preventScroll:true}); else (tabbed ? button : stage).focus({preventScroll:true});
  };
  button.onclick = () => open(panel.hidden); $('#studioClose').onclick = () => open(false);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); open(false); } });
}
// (1.28.0) the settings' tabs, five since 1.40.0: only the sections of one shown; the last one looked at kept
{
  const KEY = 'mguDemo.tab', tabs = [...document.querySelectorAll('#tabs button')];
  const show = (t) => {
    tabs.forEach((b) => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    document.querySelectorAll('#panel > section[data-tab]').forEach((sec) => { sec.hidden = sec.dataset.tab !== t; });
    $('#panel').scrollTop = 0;
    try { localStorage.setItem(KEY, t); } catch (e) { /* not kept */ }
  };
  tabs.forEach((b) => { b.onclick = () => show(b.dataset.tab); });
  let t = 'car';
  try { t = localStorage.getItem(KEY) || 'car'; } catch (e) { /* the first */ }
  show(tabs.some((b) => b.dataset.tab === t) ? t : 'car');
}

connect();
requestAnimationFrame(raf);
stage.focus();
