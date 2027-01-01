'use strict';
/**
 * demo/replay.js - (1.44.0) a drive out of AK Cluster ADAS's log, to be driven again in the demo: the log's "--- trace ---"
 * (a row a second of the whole drive, five a second round the moments that went wrong) and, from its "--- drive ---", what
 * was only noted as it changed (the traffic light, the signs, the cruise control, the lines beside our lane).
 *
 *   parse(text) -> the drive, or throws an Error the page can show
 *   sample(D, t) -> what the car told at t (s): { v, yaw, st, left, right, lines, c, dc, head, range, width, crossed,
 *                   drawn { c, dc, r }, light, signs, cruise, cars, rpm, gear }
 *   info(D) -> what the page draws its bar from
 *
 * A column as text: each step from the value before as a letter (a 0, b 1, B -1 ...), {n} a bigger one, ~ nothing there,
 * =n; the last one n times more. The log has no place and no name in it, and none is made of it. Nothing is written down.
 */
// how many steps to one
const SCALE = { v: 2, yaw: 10, st: 1, cc: 1e4, cd: 1e6, cl: 1e4, cr: 1e4, ch: 1e3, rg: 1, yl: 20, yr: 20, pl: 20, pr: 20, w: 20, la: 0.02, fl: 1, bc: 1e4, bd: 1e6, br: 1,
    // (asked of the app: the cars the camera sees, four places; the engine and the gear)
    rp: 0.02, ge: 1, ld: 1,
    // (1.45.0) the directions' next turn: m ahead, which way (degrees, + left), its kind
    gd: 1, ga: 1, gk: 1 };
const SLOTS = [1, 2, 3, 4];
SLOTS.forEach((n) => { SCALE['i' + n] = 1; SCALE['k' + n] = 1; SCALE['x' + n] = 5; SCALE['y' + n] = 10; SCALE['m' + n] = 1; });
const KIND = ['', 'sedan', 'truck', 'bike', 'cyclist', 'pedestrian'], MOVE = ['', 'same', 'oncoming', 'stopped', 'parked'];
const F = { left: 1, right: 2, other: 16, crossL: 64, crossR: 128, dashL: 256, dashR: 512 };
const num = (v) => typeof v === 'number' && isFinite(v);
const fine = 0.2, MAX_ROWS = 20000;

function column(s) {
    const out = []; let was = 0, last = null;
    const put = (c) => {
        if (out.length > MAX_ROWS) throw new Error('로그의 기록이 너무 깁니다.');
        if (c === '~') { out.push(null); return; }
        if (c[0] === '{') was += Number(c.slice(1, -1)); else { const k = c.charCodeAt(0); was += k >= 97 ? k - 97 : 65 - k; }
        out.push(was);
    };
    for (const m of s.matchAll(/=(\d+);|\{-?\d+\}|[a-zA-Z~]/g)) {
        if (m[1] === undefined) { last = m[0]; put(last); } else if (last) for (let k = Math.min(Number(m[1]), MAX_ROWS + 1); k > 0; k--) put(last);
    }
    return out;
}
function rowsOf(text) {
    const cols = [];
    text.split('\n').forEach((l) => { const m = /^(\w+):(.*)$/.exec(l); if (m && SCALE[m[1]]) cols.push([m[1], column(m[2])]); });
    const n = cols.reduce((a, c) => Math.max(a, c[1].length), 0), rows = [];
    for (let i = 0; i < n; i++) { const r = {}; cols.forEach(([k, v]) => { r[k] = num(v[i]) ? v[i] / SCALE[k] : null; }); rows.push(r); }
    return rows;
}
const section = (text, name) => { const a = text.indexOf('--- ' + name + ' ---'); if (a < 0) return ''; const b = text.indexOf('\n--- ', a + 8); return text.slice(a, b < 0 ? undefined : b); };
const secs = (s) => { const m = /^(\d+):(\d\d)$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/* "4.6 edge, 1.5 dashed, -1.3 yellow solid" -> the lines, m aside (+ left) */
function linesIn(s) {
    const out = [];
    s.split(' -> ')[0].split(',').forEach((x) => { const m = /^\s*(-?[\d.]+)\s+(yellow\s+)?(\S+)/.exec(x); if (m) out.push({ y: Number(m[1]), yellow: !!m[2], type: /dash/.test(m[3]) ? 'DASHED' : /curb/.test(m[3]) ? 'CURB' : /edge/.test(m[3]) ? 'ROAD_EDGE' : 'SOLID' }); });
    return out;
}
function notesOf(text) {
    const N = { light: [], lines: [], signs: [], cruise: [], speeds: [] };
    let sec = '';
    text.split('\n').forEach((l) => {
        const h = /^\[(.+?)\]/.exec(l); if (h) { sec = h[1]; return; }
        const m = /^(\d+:\d\d) (-?\d+) (.*)$/.exec(l); if (!m) return;
        const t = secs(m[1]), s = m[3];
        N.speeds.push({ t, v: Number(m[2]) });
        if (/^traffic light/.test(sec)) N.light.push({ t, s });
        else if (/^lanes/.test(sec)) { if (/^no lines/.test(s)) N.lines.push({ t, l: [] }); else if (/^-?[\d.]+ (yellow )?\S+.* -> /.test(s)) N.lines.push({ t, l: linesIn(s) }); }
        else if (/^signs/.test(sec)) N.signs.push({ t, l: s === 'none' ? [] : s.split(',').map((x) => x.trim().split(' ')[0]) });
        else if (/^assist/.test(sec)) { const c = /^cruise (\w+), wheel (\w+)(?:.*?set (-|\d+))?(?:.*?(\d) bars)?/.exec(s); if (c) N.cruise.push({ t, on: c[1] === 'on', wheel: c[2], set: Number(c[3]) || 0, bars: Number(c[4]) || 2 }); }
    });
    return N;
}
/* the lights one after another: each one's colours as noted, then "read, m off at m driven: 57 at 0, 51.5 at 4, #49 at 30": how far it
   was by the metres we had driven since it was first seen (#: another light from there). Its first colour's distance says where that was */
function lightsOf(list, odo) {
    const out = []; let cols = [], end = null;
    list.forEach((e) => {
        const c = /^(red|green|yellow|-)( \+ left arrow)?, (?:([\d.]+) m|-)/.exec(e.s);
        if (c) { if (end !== null) { cols = []; end = null; } cols.push({ t: e.t, colour: c[1] === '-' ? null : c[1], arrow: !!c[2], m: c[3] ? Number(c[3]) : null }); return; }
        if (e.s === 'none') { end = e.t; return; }
        const r = /^read, m off at m driven: (.*)$/.exec(e.s); if (!r || !cols.length) return;
        const q = r[1].split(',').map((x) => { const m = /(#?)([\d.]+) at ([\d.]+)/.exec(x); return m && { next: !!m[1], m: Number(m[2]), at: Number(m[3]) }; }).filter(Boolean);
        const first = cols.find((x) => x.m !== null), hit = first && q.slice().sort((a, b) => Math.abs(a.m - first.m) - Math.abs(b.m - first.m))[0];
        if (hit) out.push({ from: first.t, to: end === null ? e.t : end, odo0: odo(first.t) - hit.at, q, cols });
        cols = []; end = null;
    });
    return out;
}

/* (1.44.2) up to 0.5.2 a row was every fifth look of a timer that came late: about 1.02 s of the drive, not 1. How long it was in this log,
   and how late the first one: where the speeds noted in "--- drive ---" with their time lie best on the rows' own. Only while
   we moved (standing still says nothing); too few of them: 1.02. -> { k, late } */
function paceOf(D, speeds) {
    const V = D.rows.map((r) => r.v || 0), n = V.length, e = D.every;
    const at = (x) => { const i = Math.max(0, Math.min(n - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i)); return V[i] + (V[i + 1] - V[i]) * f; };
    const q = speeds.filter((s) => s.t >= D.lost && (s.v > 0 || at((s.t - D.lost) / e) > 0));
    if (q.length < 25 || Math.max(...q.map((s) => s.v)) < 15) return { k: 1.02, late: 0 };
    let best = null;
    const step = Math.max(1, Math.ceil(q.length / 400)), p = q.filter((s, i) => i % step === 0);
    for (let k = 1; k <= 1.05001; k += 0.0004) for (let late = -1; late <= 2.001; late += 0.1) {
        let c = 0; for (const s of p) c += Math.min(6, Math.abs(at((s.t - D.lost * k - late) / (k * e)) - s.v));
        if (!best || c < best.c) best = { c, k, late };
    }
    return { k: Math.round(best.k * 1e4) / 1e4, late: Math.round(best.late * 10) / 10 };
}

function parse(text) {
    text = String(text || '').replace(/\r/g, '');
    const head = /=== AK Cluster ADAS ([\d.]+) ===/.exec(text), tr = section(text, 'trace');
    if (!head && !tr) throw new Error('AK Cluster ADAS의 로그 파일이 아닙니다.');
    if (!tr || !/\[all every/.test(tr)) throw new Error('이 로그에는 재생할 주행 기록이 없습니다. AK Cluster ADAS 0.4.1부터 들어 있습니다.');
    const D = { version: head ? head[1] : '', every: 1, rows: [], parts: [] };
    const lost = /\((\d+) s before that left out\)/.exec(tr); D.lost = lost ? Number(lost[1]) : 0;
    tr.split(/\n(?=\[)/).forEach((b) => {
        const a = /^\[all every ([\d.]+) s\]\n([\s\S]*)/.exec(b), p = /^\[(.+) at (-?\d+) s, off ([\d.]+), every ([\d.]+) s\]\n([\s\S]*)/.exec(b);
        if (a) { D.every = Math.max(0.2, Number(a[1]) || 1); D.rows = rowsOf(a[2]); } else if (p) D.parts.push({ why: p[1], at: Number(p[2]) - D.lost, off: Number(p[3]), rows: rowsOf(p[5]) });
    });
    if (D.rows.length < 2) throw new Error('이 로그의 주행 기록이 너무 짧습니다.');
    const dr = section(text, 'drive'), b = /began (\d+:\d\d)/.exec(dr), N = notesOf(dr), ver = D.version.split('.').map(Number);
    D.dur = (D.rows.length - 1) * D.every; D.fine = fine;
    // (a moment's own rows start 4 s before it, but the log's second can be some seconds early: where the rows both have are the same)
    D.parts = D.parts.filter((p) => p.rows.length > 5 && p.at > -6 && p.at < D.dur + 6).sort((a, b) => a.at - b.at);
    D.parts.forEach((p) => {
        let best = 0; p.from = p.at - 4;
        for (let s = -25; s <= 50; s++) {
            const from = p.at - 4 + s * fine; let n = 0;
            D.rows.forEach((r, i) => { const j = Math.round((i * D.every - from) / fine), q = p.rows[j]; if (q && Math.abs(from + j * fine - i * D.every) < 0.05 && q.v === r.v && q.yaw === r.yaw && q.rg === r.rg && q.yl === r.yl) n++; });
            if (n > best) { best = n; p.from = from; }
        }
        if (best) p.at = p.from + 4;
        p.to = p.from + (p.rows.length - 1) * fine;
    });
    // (1.44.2: all of it to the drive's own seconds; from 0.5.3 on a row is a second by the clock)
    const old = !(ver[0] > 0 || ver[1] > 5 || (ver[1] === 5 && ver[2] >= 3)), W = old ? paceOf(D, N.speeds) : { k: 1, late: 0 };
    D.pace = W.k; D.every *= W.k; D.fine *= W.k; D.dur *= W.k; D.parts.forEach((p) => { p.at *= W.k; p.from *= W.k; p.to *= W.k; });
    D.odo = [0]; for (let i = 1; i < D.rows.length; i++) D.odo.push(D.odo[i - 1] + ((D.rows[i - 1].v || 0) + (D.rows[i].v || 0)) / 7.2 * D.every);
    D.began = b ? b[1] : '';
    Object.keys(N).forEach((k) => N[k].forEach((e) => { e.t -= D.lost * W.k + W.late; }));
    D.lights = lightsOf(N.light, (t) => odoAt(D, t)); D.lines = N.lines; D.signs = N.signs; D.cruise = N.cruise;
    D.hasCars = D.rows.some((r) => num(r.i1)); D.hasRpm = D.rows.some((r) => num(r.rp));
    // (0.5.0 on: the wheel's own angle; before, another figure was read in its place - then from the way the car turned)
    D.wheel = ver[0] > 0 || ver[1] >= 5;
    // (1.44.1) the lines' heading: degrees as the camera sends it up to 0.4, radians in the log from 0.5.0 on; the car's way is degrees
    D.headBy = D.wheel ? 180 / Math.PI : 1;
    return D;
}
function odoAt(D, t) { const x = Math.max(0, Math.min(D.rows.length - 1, t / D.every)), i = Math.floor(x), j = Math.min(i + 1, D.odo.length - 1); return D.odo[i] + (D.odo[j] - D.odo[i]) * (x - i); }
const lastOf = (list, t) => { let r = null; for (const e of list) { if (e.t > t) break; r = e; } return r; };

function sample(D, t) {
    const p = D.parts.find((q) => t >= q.from && t < q.to), rows = p ? p.rows : D.rows, x = p ? (t - p.from) / D.fine : Math.max(0, t) / D.every;
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor(x))), A = rows[i], B = rows[Math.min(i + 1, rows.length - 1)], f = Math.max(0, Math.min(1, x - i));
    const mix = (k) => (num(A[k]) && num(B[k]) ? A[k] + (B[k] - A[k]) * f : num(A[k]) ? A[k] : null);
    const fl = A.fl || 0, v = mix('v') || 0, yaw = mix('yaw') || 0, yl = mix('yl'), yr = mix('yr');
    // (a line that became another one from one row to the next, as we crossed it: not slid over the road)
    const own = (k, y) => (num(A[k]) && num(B[k]) && Math.abs(A[k] - B[k]) > 1.2 ? A[k] : y), L = own('yl', yl), R = own('yr', yr);
    const lines = [], n = lastOf(D.lines, t + 0.5), known = n && t - n.t < 20 ? n.l : [];
    const near = (y) => known.find((k) => Math.abs(k.y - y) < 0.7);
    if (num(L)) { const k = near(L); lines.push({ y: L, type: fl & F.dashL ? 'DASHED' : k && k.type !== 'DASHED' ? k.type : 'SOLID', yellow: !!(k && k.yellow) }); }
    if (num(R)) { const k = near(R); lines.push({ y: R, type: fl & F.dashR ? 'DASHED' : k && k.type !== 'DASHED' ? k.type : 'SOLID', yellow: !!(k && k.yellow) }); }
    known.forEach((k) => { if ((num(L) && k.y > L + 1.2) || (num(R) && k.y < R - 1.2)) lines.push(k); });
    let st = D.wheel ? mix('st') : null;
    if (!num(st)) st = v > 4 ? Math.max(-500, Math.min(500, 13 * 57.3 * Math.atan(2.85 * yaw / 57.3 / (v / 3.6)))) : 0;
    const o = { v, yaw, st, left: !!(fl & F.left), right: !!(fl & F.right), crossed: fl & F.crossL ? 'left' : fl & F.crossR ? 'right' : null, lines, c: mix('cc') || 0, dc: mix('cd') || 0, head: (mix('ch') || 0) * D.headBy,
        range: mix('rg') || 0, width: mix('w'), drawn: { c: mix('bc') || 0, dc: mix('bd') || 0, r: mix('br') || 0 }, rpm: mix('rp'), gear: num(A.ge) ? A.ge : null, light: null, signs: [], cruise: lastOf(D.cruise, t), cars: [], lead: num(A.ld) ? A.ld : null };
    const li = D.lights.find((q) => t >= q.from && t < q.to);
    if (li) {
        const went = odoAt(D, t) - li.odo0, c = lastOf(li.cols, t) || li.cols[0]; let q = li.q[0], k = 0;
        li.q.forEach((z) => { if (z.at <= went) { q = z; if (z.next) k++; } });
        const m = q.m - (went - q.at); if (m > 2 && c.colour) o.light = { colour: c.colour, arrow: c.arrow, m, id: 4 + (D.lights.indexOf(li) * 7 + k) % 55 };
    }
    const s = lastOf(D.signs, t); if (s) o.signs = s.l;
    // (1.45.0) what the log had of it: a row a second or five of them (between two it is drawn on), and what it never had
    o.step = p ? D.fine : D.every; o.seen = num(A.rg); o.guide = num(A.gd) ? { m: mix('gd'), deg: num(A.ga) ? A.ga : null, kind: A.gk || 0 } : null;
    SLOTS.forEach((n) => {
        if (!num(A['i' + n]) || !num(A['x' + n]) || !num(A['y' + n])) return;
        const same = A['i' + n] === B['i' + n], z = (k) => (same ? mix(k + n) : A[k + n]);
        o.cars.push({ id: A['i' + n], type: KIND[A['k' + n]] || 'sedan', x: z('x'), y: z('y'), move: MOVE[A['m' + n]] || 'same' });
    });
    return o;
}
/* (1.45.0) the moments of the drive the page can mark and jump to: [{ k, t }], a few seconds apart of a kind */
function eventsOf(D) {
    const out = [], put = (k, t) => { if (t >= 0 && t <= D.dur && !out.some((e) => e.k === k && Math.abs(e.t - t) < 3)) out.push({ k, t: Math.round(t * 10) / 10 }); };
    D.parts.forEach((p) => put(p.why === 'turn' ? 'turn' : 'bend', p.at));
    D.rows.forEach((r, i) => { const a = (r.fl || 0) & (F.crossL | F.crossR), b = i ? (D.rows[i - 1].fl || 0) & (F.crossL | F.crossR) : 0; if (a && a !== b) put('lane', i * D.every); });
    D.lights.forEach((l) => put('light', l.from));
    let was = ''; D.signs.forEach((s) => { if (s.l.some((n) => was.split(',').indexOf(n) < 0)) put('sign', s.t); was = s.l.join(); });
    let on = null; D.cruise.forEach((c) => { if (c.on !== on) { if (on !== null || c.on) put('cruise', c.t); on = c.on; } });
    return out.sort((a, b) => a.t - b.t);
}
const info = (D) => ({ events: eventsOf(D),  version: D.version, began: D.began, dur: D.dur, every: D.every, km: Math.round(D.odo[D.odo.length - 1] / 10) / 100, v: D.rows.map((r) => r.v || 0), hasCars: D.hasCars, hasRpm: D.hasRpm,
    parts: D.parts.map((p) => ({ why: p.why, at: p.at, from: Math.max(0, p.from), off: p.off })) });
module.exports = { parse, sample, info, column };
