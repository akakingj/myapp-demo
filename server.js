'use strict';
/**
 * server.js - the MGU demo (github.com/akakingj/myapp-demo): every app of an MGU apps repository (an idrive7-apps one,
 * cauliflowermossgrape/idrive7-apps by default) and, if given, of a cluster apps repository, running on your computer as
 * in the car, in one browser window:
 *
 *   - the centre display (the MGU): the HMI's app list, an app's own screen when its icon is tapped (touch, the iDrive
 *     knob from the keyboard and mouse wheel), drawn by the car's own draw engine (kit/emu/web/gfx, WebAssembly)
 *   - the instrument cluster and the HUD: what the AK Cluster apps draw there, from their own code, as the KOMBI draws
 *     it (their GLSL, WebGL)
 *   - one car for every app: an automatic drive or your own values (the panel), and each app's settings
 *
 *   node server.js --apps <apps repository> [--cluster <cluster apps repository>] [--styles <AK Cluster Plus's repository>]
 *     [--themes <AK Cluster New's repository>] [--store <AK Cluster Store's repository>]
 *     [--adas <AK Cluster ADAS's repository>]
 *                  [--data <folder>] [--port 8077] [--no-open]
 *   (Windows: launcher/mgu_demo.bat, which fetches the newest code of the demo and of the repositories you chose first)
 *   (1.24.0: a repository of its own; the apps repository given with --apps - beside it as before when the demo sits in
 *   one, in its demo/ folder)
 *
 * The apps are not copied or changed for the demo: each is built from apps/<id> as the MGU Store builds it (the apps
 * repo: its kit/tools/build.py --preview-only --language ko; the cluster repo: its tools/mgu/stage.js) and run with
 * their own kit (kit/tools/hu-stub.js). preload.js stands in for the car around them (signals, the cluster's renderer, /dev/shm).
 * So a change to an app shows here as it is, with nothing to change in the demo; a save while the demo runs rebuilds
 * and restarts that app.
 *
 * Apps that start with the car (app.json "autostart" / "startType" or "mguAppStartType": "autostart": Car profile, the AK
 * Cluster apps, AK Blind Spot, Warm-Up, Ambient config) run all the time in the background, as in the car, so the cluster is drawn whichever app
 * is on the centre display. One app at a time is on the centre display (the renderer's socket); tapping an autostart
 * app's icon brings that very app to the front (it restarts once).
 *
 * Built on kit/tools/emu.js (the live emulator, commit 512e8e6): its WebSocket, renderer daemon, ticks, touch and
 * controller are kept as they are (marked "from kit/tools/emu.js" below).
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync, fork, exec } = require('child_process');

const DEMO_VERSION = '1.45.0';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = (k) => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
/** (1.24.0) the apps repository (an idrive7-apps one: apps/<id>, its kit): --apps, DEMO_APPS, or the repository the demo
 *  sits in (its demo/ folder, as before) */
const isApps = (p) => !!p && fs.existsSync(path.join(p, 'apps')) && fs.existsSync(path.join(p, 'kit', 'tools', 'build.py'));
const A = (() => {
    const c = [opt('--apps', null), process.env.DEMO_APPS, path.join(__dirname, '..')].filter(Boolean).map((p) => path.resolve(p));
    const a = c.find(isApps);
    if (!a) {
        console.error('MGU demo: no apps repository (apps/ and kit/tools/build.py) - node server.js --apps <folder>');
        process.exit(2);
    }
    return a;
})();
const WEB = path.join(__dirname, 'web');
const GFX = path.join(A, 'kit', 'emu', 'web', 'gfx');            // the car's draw engine as WebAssembly (GPL-3.0-or-later), the apps repository's
const PRELOAD = path.join(__dirname, 'preload.js');
let PORT = Number(opt('--port', 8077));
const OPEN = !flag('--no-open');
const BG = (() => { const b = opt('--bg', null); return b ? path.resolve(b) : null; })();
const Touch = { on: !flag('--no-touch') };
/** the cluster apps' repository (optional): --cluster or DEMO_CLUSTER */
const B = (() => {
    const o = opt('--cluster', null);
    const c = [o, process.env.DEMO_CLUSTER].filter(Boolean).map((p) => path.resolve(p));
    return c.find((p) => fs.existsSync(path.join(p, 'apps')) && fs.existsSync(path.join(p, 'tools', 'mgu', 'stage.js'))) || null;
})();
/** AK Cluster Plus's repository (optional): --styles or DEMO_STYLES. Only its app akakingj_cluster_id8 is listed (any
 *  other folder there is not run); it is built with its own kit and run with the apps repository's hu-stub.js (the same
 *  MGU App Kit). Without it the demo runs without that app. */
const STYLES_APP = 'akakingj_cluster_id8';
const C = (() => {
    const o = opt('--styles', null);
    const c = [o, process.env.DEMO_STYLES].filter(Boolean).map((p) => path.resolve(p));
    return c.find((p) => fs.existsSync(path.join(p, 'apps', STYLES_APP, 'app.json')) && fs.existsSync(path.join(p, 'kit', 'tools', 'build.py'))) || null;
})();
/** (1.36.0) AK Cluster New's repository (optional): --themes or DEMO_THEMES. Every app
 *  there that no other repository has is listed. Its kit is its author's own:
 *  built by it (THEMES_BUILD below) and run with its own hu-stub.js. Without it the demo runs without those apps. */
const D = (() => {
    const o = opt('--themes', null);
    const c = [o, process.env.DEMO_THEMES].filter(Boolean).map((p) => path.resolve(p));
    return c.find((p) => fs.existsSync(path.join(p, 'apps')) && ['build.py', 'hu-stub.js'].every((f) => fs.existsSync(path.join(p, 'kit', 'tools', f)))) || null;
})();
/** (1.37.0) AK Cluster Store's repository (optional): --store or DEMO_STORE. Its
 *  app idv7lol is built with its own kit into the demo's data and run with the apps repository's hu-stub.js (the same
 *  MGU App Kit). Without it the demo runs without that app. */
const STORE_APP = 'idv7lol';
const S = (() => {
    const o = opt('--store', null);
    const c = [o, process.env.DEMO_STORE].filter(Boolean).map((p) => path.resolve(p));
    return c.find((p) => fs.existsSync(path.join(p, 'apps', STORE_APP, 'app.json')) && fs.existsSync(path.join(p, 'kit', 'tools', 'build.py'))) || null;
})();
/** (1.43.1) AK Cluster ADAS's repository (optional): --adas or DEMO_ADAS. Its one app, staged by its own
 *  tools/mgu/stage.js as the cluster repository's apps. It goes before the cluster repository, whose older copy of the
 *  app is not taken then. */
const ADAS_APP = 'akakingj_cluster_adas';
const F = (() => {
    const o = opt('--adas', null);
    const c = [o, process.env.DEMO_ADAS].filter(Boolean).map((p) => path.resolve(p));
    return c.find((p) => fs.existsSync(path.join(p, 'apps', ADAS_APP, 'app.json')) && fs.existsSync(path.join(p, 'tools', 'mgu', 'stage.js'))) || null;
})();
/** the demo's own files (each app's settings, the shared /dev/shm files, the cluster apps' staged code): --data */
const DATA = path.resolve(opt('--data', path.join(__dirname, '.data')));
const SHM = path.join(DATA, 'shm');
const STAGE = path.join(DATA, 'stage');
[DATA, SHM, STAGE, path.join(SHM, 'run', 'waze-on-cluster')].forEach((d) => fs.mkdirSync(d, { recursive: true }));
let HOSTS = [];
const setHosts = () => { HOSTS = ['localhost:' + PORT, '127.0.0.1:' + PORT]; };
setHosts();
// the renderer's socket: a named pipe on Windows (demo/preload.js lets kit/renderd.js take it)
const SOCK = process.platform === 'win32' ? '\\\\.\\pipe\\mgu-demo-' + process.pid : path.join(os.tmpdir(), 'mgu-demo-' + process.pid + '.sock');
// (1.25.0) Turn View's control socket, as the apps reach it (TURNVIEW_CTL: AK Cluster Plus's centre.js reads it so)
const TV_SOCK = process.platform === 'win32' ? '\\\\.\\pipe\\mgu-demo-tv-' + process.pid : path.join(os.tmpdir(), 'mgu-demo-tv-' + process.pid + '.sock');
const MAX_MSG = 24 << 20;                       // a bigger message ends the connection (PROTOCOL.md "Framing")
const PAGE_BEHIND = 8 << 20, PAGE_GONE = 64 << 20;   // bytes queued to a page: frames wait for it / it is closed

/* ---------------- Python for the apps repository's build (kit/tools/build.py) ---------------- */
const PY = (() => {
    const c = process.env.DEMO_PYTHON ? [[process.env.DEMO_PYTHON]] : process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']];
    for (const [cmd, ...a] of c) {
        try {
            const r = spawnSync(cmd, a.concat(['-c', 'import sys; print(sys.version_info[0])']), { encoding: 'utf8', windowsHide: true, timeout: 15000 });
            if (r.status === 0 && String(r.stdout).trim() === '3') return { cmd, args: a };
        } catch (e) { /* not this one */ }
    }
    return null;
})();

/* ---------------- the apps: both repositories ----------------
   (1.34.0) each app by its own name, as app.json has it: English in every language, as the car's list and the installed
   app show it (the owner's, 2026-12-21: "한글이든 뭐든 스토어 및 설치 앱 이름 자체는 영어로 해라"; kit/runtime/i18n.js) */
let REG = {};
function scanApps() {
    const reg = {};
    [[A, 'A'], [F, 'F'], [B, 'B'], [C, 'C'], [D, 'D'], [S, 'E']].forEach(([root, repo]) => {
        if (!root) return;
        let dirs = [];
        try { dirs = fs.readdirSync(path.join(root, 'apps')); } catch (e) { return; }
        dirs.forEach((id) => {
            if (repo === 'B' && !/^akakingj_/.test(id)) return;        // (the cluster repository: the AK apps only)
            if (repo === 'E' && id !== STORE_APP) return;
            if (repo === 'F' && id !== ADAS_APP) return;
            if (repo === 'C' && id !== STYLES_APP) return;   // (its one app: AK Cluster Plus)
            if (reg[id]) return;
            let j;
            try { j = JSON.parse(fs.readFileSync(path.join(root, 'apps', id, 'app.json'), 'utf8')); } catch (e) { return; }
            reg[id] = { id, root, repo, title: j.title || id, version: j.version || '', auto: !!(j.autostart || j.startType === 'autostart' || j.mguAppStartType === 'autostart'),
                hasDemo: (j.settings || []).some((s) => s.key === 'demo'), hasShow: (j.settings || []).some((s) => s.key === 'show') };
        });
    });
    REG = reg;
    return reg;
}
scanApps();
const listApps = () => Object.keys(REG).sort();
const appTitles = () => listApps().reduce((o, id) => { o[id] = REG[id].title; return o; }, {});
let appId = null;                                // the app on the centre display (none: the app list)

/** apps/<id> built as the Store builds it: { dir } (the staged tree hu-stub.js runs), or { error } */
function buildApp(id) {
    const a = REG[id];
    if (!a) return Promise.resolve({ error: 'no app ' + id });
    if (a.repo === 'B' || a.repo === 'F') {
        // the repository's own stager (JavaScript; as its build.py --language ko for what runs here)
        return new Promise((res) => setImmediate(() => {
            try {
                const f = require.resolve(path.join(a.root, 'tools', 'mgu', 'stage.js'));
                delete require.cache[f];
                res({ dir: require(f).stageApp(id, STAGE, 'ko') });
            } catch (e) { res({ error: String(e && e.stack || e) }); }
        }));
    }
    if ((a.repo === 'D' || a.repo === 'E') && PY) return buildAside(id);
    if (!PY) return Promise.resolve({ error: 'Python 3 was not found: the apps repository\'s apps are built with kit/tools/build.py.\nInstall Python 3 (python.org, "Add to PATH") and start the demo again.' });
    // (AK Cluster Plus: its own kit/tools/build.py in its own tree, in Korean as the Store builds it)
    const root = a.repo === 'C' ? C : A, lang = ['--language', 'ko'];
    return new Promise((res) => {
        let out = '';
        const p = spawn(PY.cmd, PY.args.concat([path.join(root, 'kit', 'tools', 'build.py'), '--preview-only'], lang, [id]), { cwd: root, windowsHide: true });
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { out += d; });
        p.on('error', (e) => { out += String(e); });
        p.on('close', (code) => res(code === 0 ? { dir: path.join(root, 'dist', id), out } : { error: out || 'build.py exit ' + code }));
    });
}

/** (1.36.0) an app of AK Cluster New's repository. Its build.py makes only the installable package (no --preview-only) and
 *  wants BMW's oap-sdk beside it; the demo needs neither, so build.py is run as it is with its SDK and dist folders set to
 *  the demo's data (a stand-in for the SDK, as its own bench has): nothing is written into the repository. In Korean when
 *  its kit has Korean, else English. */
const THEMES_BUILD = "import sys, os; sys.dont_write_bytecode = True; tools, work = sys.argv[1:3]; sys.path.insert(0, tools); import build; "
    + "build.SDK = os.path.join(work, 'oap-sdk'); build.DIST = os.path.join(work, 'dist'); sys.argv = ['build.py'] + sys.argv[3:]; build.main()";
function buildAside(id) {
    const root = REG[id].root, work = path.join(DATA, REG[id].repo === 'E' ? 'store' : 'themes');
    const sdk = path.join(work, 'oap-sdk'), tools = path.join(root, 'kit', 'tools');
    fs.mkdirSync(sdk, { recursive: true });
    fs.writeFileSync(path.join(sdk, 'index.js'), "'use strict';\n// BENCH_STUB: stands in for BMW's oap-sdk, for the MGU demo only.\nthrow new Error('BENCH_STUB oap-sdk');\n");
    fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ name: 'oap-sdk', version: '0.0.0-bench-stub', main: 'index.js' }) + '\n');
    // (Korean needs its words and its letters: AK Cluster Store's kit has the words only, its app is English)
    const lang = ['runtime/locales/ko.json', 'localization/fonts/korean.json'].every((f) => fs.existsSync(path.join(root, 'kit', f))) ? ['--language', 'ko'] : [];
    // (AK Cluster Store's kit stages a preview only, without the package)
    if (REG[id].repo === 'E') lang.push('--preview-only');
    return new Promise((res) => {
        let out = '';
        const p = spawn(PY.cmd, PY.args.concat(['-c', THEMES_BUILD, tools, work], lang, [id]), { cwd: root, windowsHide: true });
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { out += d; });
        p.on('error', (e) => { out += String(e); });
        p.on('close', (code) => res(code === 0 ? { dir: path.join(work, 'dist', id), out } : { error: out || 'build.py exit ' + code }));
    });
}

/** first run of an app here: the car's data (setting "demo" Auto), and the AK Cluster shown on the cluster */
function seedSettings(id, dir) {
    const f = path.join(dir, 'settings.json');
    if (fs.existsSync(f)) return;
    const a = REG[id], v = {};
    if (a.hasDemo) v.demo = 'auto';                 // (the demo's car comes as the car's signals)
    if (a.hasShow && id === 'akakingj_cluster_layouts') v.show = 'on';
    // (1.36.0) AK Cluster New starts with the car and draws the whole cluster: off until a theme is picked, so it does not
    // lie over AK Cluster; its repository's apps in km/h, °C and bar, 24 h
    if (a.repo === 'D') { v.units = 'metric'; v.clock = '24h'; }
    if (id === 'akakingj_cluster_themes') { v.hudLayout = 'off'; v.byMode = false; }
    // (1.37.0) AK Cluster Store's clock is UTC plus its own offset: this PC's
    if (id === STORE_APP) v.utcOffset = String(-new Date().getTimezoneOffset());
    if (Object.keys(v).length) fs.writeFileSync(f, JSON.stringify(v, null, 1));
}
const dataDir = (id) => { const d = path.join(DATA, 'apps', id); fs.mkdirSync(d, { recursive: true }); return d; };

/** (1.17.0) an app with a signal survey (app.json "survey": AK HUD Info's camera signs, lights, the car's position):
 *  what the car's catalog would declare when it is installed - demo/catalog.json, what the demo sends - fitted by the
 *  app's own kit (survey_fit.js) into its kit/survey-signals.json, as the installer writes it on the car */
const CATALOG = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8')); } catch (e) { return null; } })();
function surveyFor(id, dir) {
    const a = REG[id];
    let survey = null;
    try { survey = JSON.parse(fs.readFileSync(path.join(a.root, 'apps', id, 'app.json'), 'utf8')).survey || null; } catch (e) { return; }
    const kit = path.join(dir, 'source', 'javascript', 'kit'), fitFile = path.join(kit, 'survey_fit.js');
    if (!survey || !CATALOG || !fs.existsSync(fitFile)) return;
    try {
        delete require.cache[require.resolve(fitFile)];
        const fit = require(fitFile);
        const report = fit.fit({ proxies: {} }, survey, CATALOG, null);
        report.demo = 'the MGU demo\'s catalog (demo/catalog.json)';
        fs.writeFileSync(path.join(kit, fit.REQUEST || 'survey-request.json'), JSON.stringify(survey, null, 1));
        fs.writeFileSync(path.join(kit, fit.REPORT || 'survey-signals.json'), JSON.stringify(report, null, 1));
    } catch (e) { appLog('warn', 'demo: ' + id + ': signal survey list not made (' + (e && e.message || e) + ')'); }
}
/** an app's process: hu-stub.js of its own repository, demo/preload.js first; fg: on the renderer's socket */
function forkApp(id, dir, fg, closed) {
    const a = REG[id], data = dataDir(id);
    seedSettings(id, data);
    surveyFor(id, dir);
    const env = Object.assign({}, process.env, { DEMO_SHM: SHM, DEMO_APP: id, MGU_EMU_CLOSED: closed ? '1' : '' });
    delete env.MGU_RENDERD_FILE;
    if (fg) env.MGU_RENDERD_SOCKET = SOCK; else delete env.MGU_RENDERD_SOCKET;
    env.TURNVIEW_CTL = TV_SOCK;
    if (a.repo !== 'A') env.KIT_DIR = path.join(dir, 'source', 'javascript', 'kit');
    if (a.repo === 'C') env.MGU_EMU_BACKGROUND = '1';            // (MGU Styles draws the cluster from impl.background)
    // (MGU Styles' tree has no hu-stub.js: the apps repository's runs it, the app with its own kit)
    const stub = path.join(a.repo === 'C' || a.repo === 'E' ? A : a.root, 'kit', 'tools', 'hu-stub.js');
    return fork(stub, [dir, data], { cwd: data, env, execArgv: ['-r', PRELOAD], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
}

/* ---------------- WebSocket (RFC 6455), server side (from kit/tools/emu.js) ---------------- */
const pages = new Set();
class Ws {
    constructor(sock, head) {
        this.sock = sock; this.buf = Buffer.alloc(0); this.frag = null; this.open = true; this.stale = false;
        sock.setNoDelay(true);
        sock.on('data', (d) => this._data(d));
        sock.on('close', () => { this.open = false; pages.delete(this); });
        sock.on('error', () => {});
        // a page that fell behind has missed frames: it gets the connection so far once it has read its backlog
        sock.on('drain', () => { if (this.stale && this.open) { this.stale = false; replay(this); } });
        if (head && head.length) this._data(head);
    }
    _data(d) {
        this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
        for (;;) {
            const b = this.buf;
            if (b.length < 2) return;
            const fin = b[0] & 0x80, op = b[0] & 15, masked = b[1] & 0x80;
            let len = b[1] & 127, o = 2;
            if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); o = 4; } else if (len === 127) { if (b.length < 10) return; len = b.readUInt32BE(2) * 4294967296 + b.readUInt32BE(6); o = 10; }
            if (!masked) { this.close(1002); return; }               // a client's frames are always masked
            if (len > 12 << 20) { this.close(1009); return; }
            const mo = o;
            o += 4;
            if (b.length < o + len) return;
            const p = Buffer.from(b.slice(o, o + len));
            for (let i = 0; i < p.length; i++) p[i] ^= b[mo + (i & 3)];
            this.buf = b.slice(o + len);
            if (op === 8) { this.close(); return; }
            if (op === 9) { this._frame(10, p); continue; }
            if (op === 10) continue;
            if (op === 0 && this.frag) {
                this.frag.parts.push(p);
                if (this.frag.parts.reduce((n, x) => n + x.length, 0) > 12 << 20) { this.close(1009); return; }
                if (fin) { const f = this.frag; this.frag = null; this._msg(f.op, Buffer.concat(f.parts)); }
                continue;
            }
            if (!fin) { this.frag = { op, parts: [p] }; continue; }
            this._msg(op, p);
        }
    }
    _msg(op, p) {
        if (op !== 1) return;
        let m;
        try { m = JSON.parse(p.toString('utf8')); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        try { onPage(this, m); } catch (e) { console.error('page message: ' + (e.stack || e)); }
    }
    _frame(op, p) {
        if (!this.open) return;
        const n = p.length, h = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
        h[0] = 0x80 | op;
        if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h.writeUInt16BE(n, 2); } else { h[1] = 127; h.writeUInt32BE(Math.floor(n / 4294967296), 2); h.writeUInt32BE(n >>> 0, 6); }
        this.sock.write(h); this.sock.write(p);
    }
    send(x) {
        if (!this.open) return;
        const q = this.sock.writableLength;
        if (q > PAGE_GONE) { this.sock.destroy(); this.open = false; pages.delete(this); return; }
        if (Buffer.isBuffer(x)) {
            // frames for a page that does not keep up wait (it gets a replay when it has caught up)
            if (q > PAGE_BEHIND) { this.stale = true; return; }
            if (this.stale) return;
            this._frame(2, x);
        } else this._frame(1, Buffer.from(JSON.stringify(x)));
    }
    close(code) {
        if (!this.open) return;
        const p = Buffer.alloc(2); p.writeUInt16BE(code || 1000, 0);
        this._frame(8, p); this.open = false; pages.delete(this); this.sock.end();
    }
}
const toPages = (x) => pages.forEach((w) => w.send(x));


/* ---------------- http: the page, /gfx, /icon, /ws (this computer only: 127.0.0.1, Host and Origin checked) ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.map': 'application/json' };
// another site's page in the browser (Origin) or a DNS name pointed at 127.0.0.1 (Host) gets nothing
const ours = (req) => HOSTS.indexOf(String(req.headers.host)) >= 0 && (!req.headers.origin || HOSTS.some((h) => req.headers.origin === 'http://' + h));
const inside = (f, dir) => f.indexOf(dir + path.sep) === 0;
const server = http.createServer((req, res) => {
    const fail = (code) => { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(String(code)); };
    try {
        if (!ours(req)) { fail(403); return; }
        let u;
        try { u = decodeURIComponent(req.url.split('?')[0]); } catch (e) { fail(400); return; }
        if (u.indexOf('\0') >= 0) { fail(400); return; }
        // an app's tile icon: /icon/<id>.png, for the apps the demo has only
        const ic = /^\/icon\/([A-Za-z0-9_-]+)\.png$/.exec(u);
        if (ic && !REG[ic[1]]) { fail(404); return; }
        let f;
        if (ic) f = path.join(REG[ic[1]].root, 'apps', ic[1], 'icon.png');
        else if (u === '/bg' && BG) f = BG;
        else if (u.indexOf('/gfx/') === 0) { f = path.join(GFX, path.normalize(u.slice(5)).replace(/^([/\\])+/, '')); if (!inside(f, GFX)) { fail(403); return; } }
        else { f = path.join(WEB, u === '/' ? 'index.html' : path.normalize(u).replace(/^([/\\])+/, '')); if (!inside(f, WEB)) { fail(403); return; } }
        fs.readFile(f, (e, d) => {
            if (e) { fail(404); return; }
            // (cross-origin isolated: a finer performance.now() for the draw times; everything the page loads is from here)
            res.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store',
                'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' });
            res.end(d);
        });
    } catch (e) { fail(500); }
});
server.on('clientError', (e, sock) => { try { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (x) { sock.destroy(); } });
server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    if (req.url.split('?')[0] !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !ours(req)) { sock.destroy(); return; }
    const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
    const ws = new Ws(sock, head);
    pages.add(ws);
    ws.send(hello());
    if (Rp.D) ws.send(rpInfo());
    if (App.spec) ws.send({ t: 'spec', spec: App.spec, values: App.values });
    ws.send({ t: 'screens', stack: App.stack, closed: App.closed });
    ws.send(App.status);
    ws.send({ t: 'log', lines: App.log.slice(-300) });
    ws.send(vehMsg());
    ws.send(bgMsg());
    clusterReplay(ws);
    if (App.soft) ws.send({ t: 'soft', png: App.soft });
    replay(ws);
});
// (1.24.0) the order of the app picker's tiles as the user has dragged them (data/app-order.json); none: the car's order
const ORDER_FILE = path.join(DATA, 'app-order.json');
let appOrder = null;
try { const o = JSON.parse(fs.readFileSync(ORDER_FILE, 'utf8')); if (Array.isArray(o) && o.every((x) => typeof x === 'string')) appOrder = o; } catch (e) { /* the car's order */ }
function setOrder(ids) {
    const ok = Array.isArray(ids) && ids.length > 0 && ids.length <= 300 && ids.every((x) => typeof x === 'string' && x.length > 0 && x.length < 100);
    appOrder = ok ? Array.from(new Set(ids)) : null;
    try { if (appOrder) fs.writeFileSync(ORDER_FILE, JSON.stringify(appOrder)); else fs.rmSync(ORDER_FILE, { force: true }); } catch (e) { /* not kept */ }
    toPages({ t: 'order', ids: appOrder });
}
// (1.38.1) the apps the user has hidden from the app picker (data/app-hidden.json). Only the tile goes: an app that starts with the car runs on
const HIDDEN_FILE = path.join(DATA, 'app-hidden.json');
let appHidden = [];
try { const o = JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8')); if (Array.isArray(o)) appHidden = o.filter((x) => typeof x === 'string'); } catch (e) { /* none hidden */ }
/** hide an app's tile or show it again; no id: show them all */
function setHidden(id, on) {
    if (id === undefined) appHidden = [];
    else if (listApps().includes(id)) { appHidden = appHidden.filter((x) => x !== id); if (on) appHidden.push(id); }
    try { if (appHidden.length) fs.writeFileSync(HIDDEN_FILE, JSON.stringify(appHidden)); else fs.rmSync(HIDDEN_FILE, { force: true }); } catch (e) { /* not kept */ }
    toPages({ t: 'hidden', ids: appHidden });
}
function hello() {
    return { t: 'hello', apps: listApps(), titles: appTitles(), order: appOrder, hidden: appHidden, auto: listApps().filter((id) => REG[id].auto), repo: listApps().reduce((o, id) => { o[id] = REG[id].repo; return o; }, {}),
        app: appId, bg: !!BG, touch: Touch.on, demo: DEMO_VERSION, cluster: clusterGeometry(), sources: sourcesInfo(), python: !!PY,
        signs: ROAD.SIGNS };      // (1.25.4: the panel's sign buttons from road.js's one list)
}
/** what each repository is (the launcher writes .demo-source.json: branch and commit) */
function sourcesInfo() {
    const one = (root, name) => {
        if (!root) return { name, missing: true };
        let s = {};
        try { s = JSON.parse(fs.readFileSync(path.join(root, '.demo-source.json'), 'utf8')); } catch (e) { /* not from the launcher */ }
        if (!s.commit) { try { s.commit = spawnSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout.trim(); } catch (e) { /* no git */ } }
        if (!s.branch) { try { s.branch = spawnSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout.trim(); } catch (e) { /* no git */ } }
        // (1.24.0: named by the repository the launcher fetched it from, else by its folder)
        return Object.assign({}, s, { name: s.repo || (root ? path.basename(root) : name) });
    };
    return [one(A, '앱 저장소'), one(B, '계기판 저장소')].concat(C ? [one(C, 'AK Cluster Plus')] : [], D ? [one(D, 'AK Cluster New')] : [], S ? [one(S, 'AK Cluster Store')] : [], F ? [one(F, 'AK Cluster ADAS')] : []);
}
/** the cluster's glass as the car shows it, from AK Cluster' layout_common.js (its own measurements of the car):
 *  the map's place, the car's bottom strip, the driver camera's cowl, the slanted top corners, the stock warning
 *  lights, the KOMBI's dark boxes (gear readout, eDrive, an M car's two) */
function clusterGeometry() {
    const g = { map: { x: 416, y: 120, w: 1088, h: 480 }, stripY: 646 };
    if (!B) return g;
    const f = path.join(B, 'apps', 'akakingj_cluster_layouts', 'layout_common.js');
    try {
        Object.keys(require.cache).forEach((k) => { if (k.indexOf(path.join(B, 'apps', 'akakingj_cluster_layouts')) === 0) delete require.cache[k]; });
        const C = require(f), box = (b) => (b && isFinite(b.x) && isFinite(b.w) ? { x: b.x, y: b.y, w: b.w, h: b.h } : null);
        if (box(C.MAP)) g.map = box(C.MAP);
        if (isFinite(C.STRIP_Y)) g.stripY = C.STRIP_Y;
        g.notch = box(C.NOTCH); g.telltales = box(C.TELLTALES); g.gearbox = box(C.GEARBOX_HOLE); g.edrive = box(C.EDRIVE_HOLE);
        g.mHoles = Array.isArray(C.M_HOLES) ? C.M_HOLES.map(box).filter(Boolean) : [];
        // the hidden top corners (inCorner): their edge, found point by point along the top
        if (typeof C.inCorner === 'function') {
            const edge = [];
            for (let x = 0; x <= 960; x += 8) {
                if (!C.inCorner(x, 0)) { edge.push([x, 0]); break; }
                let lo = 0, hi = 720;
                while (hi - lo > 0.5) { const m = (lo + hi) / 2; if (C.inCorner(x, m)) lo = m; else hi = m; }
                edge.push([x, Math.round(lo * 10) / 10]);
            }
            if (edge.length > 1) g.corner = edge;            // (the left one; the right one is its mirror)
        }
    } catch (e) {
        try {
            const src = fs.readFileSync(f, 'utf8');
            const m = src.match(/MAP\s*=\s*\{\s*x:\s*(\d+),\s*y:\s*(\d+),\s*w:\s*(\d+),\s*h:\s*(\d+)/);
            if (m) g.map = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
            const sy = src.match(/STRIP_Y\s*=\s*(\d+)/);
            if (sy) g.stripY = +sy[1];
        } catch (x) { /* the defaults */ }
    }
    return g;
}

/* ---------------- renderer daemon (kit/renderd/PROTOCOL.md), ticks, touch, the controller (from kit/tools/emu.js) ---------------- */
const M = { HELLO: 1, PLACE: 2, SHOW: 3, ATLAS: 4, RAMP: 5, LAYER: 6, FRAME: 7, DROP_LAYER: 8, M9: 9, M10: 10, DROP_IMAGE: 11, FPS: 12, VIDEO: 13, DROP_VIDEO: 14 };
const E = { READY: 101, TICK: 102, ERROR: 103, STATS: 104, CCU: 105, TOUCH: 105, CLOSED: 106 };
const X = { MODE: 0x4d520001, GRAB: 0x4d520002, PIXMAP: 0x4d520003, PIXELS: 0x4d520004, PALETTE: 0x4d520005, READY: 0x4d520101, STATE: 0x4d520102, CCU: 0x4d520103 };
// shortest payload per type (bytes), as kit/renderd/src/main.c checks them; shorter: "bad message"
const MIN = { 2: 28, 3: 4, 4: 12, 5: 8, 6: 12, 8: 4, 9: 4, 10: 4, 11: 4, 12: 4, 13: 8, 14: 4 };
MIN[X.MODE] = 4; MIN[X.GRAB] = 4; MIN[X.PIXMAP] = 20; MIN[X.PIXELS] = 4; MIN[X.PALETTE] = 4 + 768;
const SCREEN = { w: 1920, h: 720 };
const BACK_COL = { w: 84, h: 530, head: 76 };   // the HMI's home (in its strip) and back arrow column: must match display.js HMI.left / colEnd / status.h
const T0 = Date.now();
let R = null;                                   // the app's connection
let pageFps = 60;
// late: no tick 200 ms after a frame; stalled: the pages do not paint (frames count as drawn when they come);
// reading: a stalled frame waits for the pages to take it; pageAt: the last page tick (ms)
const Tick = { busy: false, want: false, n: 0, last: 0, timer: null, headless: null, late: null, stalled: false, reading: null, pageAt: 0 };
/** a new app connection: no timer of the old one ticks it */
function tickReset() {
    clearTimeout(Tick.late); clearTimeout(Tick.reading); clearImmediate(Tick.reading);
    Object.assign(Tick, { busy: false, want: false, late: null, stalled: false, reading: null, pageAt: 0 });
}

/** A daemon->client message: u32 words (any number: written as its low 32 bits) or a raw payload. */
function msg(type, words, raw) {
    const p = raw || Buffer.alloc(words.length * 4);
    if (!raw) words.forEach((w, i) => p.writeUInt32LE((Number(w) || 0) >>> 0, i * 4));
    const b = Buffer.alloc(8 + p.length + ((4 - (p.length & 3)) & 3));
    b.writeUInt32LE(type, 0); b.writeUInt32LE(b.length - 8, 4); p.copy(b, 8);
    return b;
}
let connSent = '';
const connInfo = () => (R ? { t: 'conn', on: true, app: R.app, dialect: R.dialect || 'undecided', shown: R.visible, grab: R.grab, claims: R.claims.length, place: R.place, fps: R.fps } : { t: 'conn', on: false });
/** the renderer's view to the pages, when it changed */
const connChanged = () => { const c = connInfo(), j = JSON.stringify(c); if (j !== connSent) { connSent = j; toPages(c); } };
const toApp = (b) => { if (R && !R.sock.destroyed) R.sock.write(b); };
class Bad extends Error {}

const daemon = net.createServer((sock) => {
    if (R) { R.sock.destroy(); R = null; }
    const c = R = {
        sock, id: App.childId || appId, app: '?', dialect: null, visible: false, onScreen: false, grab: false, claims: [], place: null, fps: 0,
        cache: { hello: null, mode: null, place: null, claim: null, grab: null, fps: null, show: null, frame: null, res: new Map() },
        parts: [], n: 0, need: 8, gesture: null,
    };
    tickReset();
    toPages({ t: 'reset', app: c.id });
    const drop = (why) => { appLog('error', 'renderer: bad message (' + why + '), connection closed'); sock.destroy(); };
    sock.on('data', (d) => {
        if (R !== c || sock.destroyed) return;
        c.parts.push(d); c.n += d.length;
        if (c.n < c.need) return;
        const b = c.parts.length === 1 ? c.parts[0] : Buffer.concat(c.parts, c.n);
        let o = 0, bad = null;
        while (b.length - o >= 8) {
            const type = b.readUInt32LE(o), len = b.readUInt32LE(o + 4);
            if (len > MAX_MSG) { bad = len + ' bytes'; break; }
            if (b.length - o < 8 + len) break;
            try { handle(c, type, b.slice(o + 8, o + 8 + len), b.slice(o, o + 8 + len)); } catch (e) { bad = 'type ' + type + ': ' + (e instanceof Bad ? e.message : e); break; }
            o += 8 + len;
        }
        if (o) toPages(b.slice(0, o));
        if (bad) { drop(bad); return; }
        const rest = b.slice(o);
        c.parts = rest.length ? [Buffer.from(rest)] : []; c.n = rest.length;
        // the size is known from the header: a message over the limit ends the connection before it is buffered
        c.need = rest.length >= 8 ? 8 + rest.readUInt32LE(4) : 8;
        if (c.need > 8 + MAX_MSG) drop(rest.readUInt32LE(4) + ' bytes');
    });
    sock.on('error', () => {});
    sock.on('close', () => { if (R === c) { R = null; connChanged(); } });
});
daemon.on('error', (e) => { console.error('emu: renderer socket: ' + e.message); cleanup(1); });

/** One client->renderer message: what the daemon must know (dialect, placement, claims, grab, ticks) and the replay cache. Throws Bad for a malformed one. */
function handle(c, type, p, whole) {
    const C = c.cache, u = (i) => p.readUInt32LE(i * 4);
    if (MIN[type] && p.length < MIN[type]) throw new Bad(p.length + ' bytes');
    const res = (key, keep) => { C.res.delete(key); if (keep) C.res.set(key, [whole]); };
    switch (type) {
    case M.HELLO: {
        const f = p.toString('utf8').split('\0');
        c.app = f[0];
        C.hello = whole;
        c.touch = Touch.on;                 // (what this connection was offered: the app reads it here only)
        if (f.slice(1).indexOf('proto=mgu-render/1') >= 0) {
            c.dialect = 'native';
            // version 1, layer mode, caps: touch routing (if on) | controller gate | pixmaps; no embed; app area; pixmap side; 60 Hz
            toApp(msg(X.READY, [1, 1, (c.touch ? 1 : 0) | 2 | 8, 0, 0, 0, 0, 108, 82, 1790, 638, 2048, 60000]));
        }
        toApp(msg(E.READY, [4, SCREEN.w, SCREEN.h, c.touch ? 1 : 0]));
        appLog('info', 'renderer: ' + c.app + ' connected' + (c.dialect ? ', mgu-render/1' : ''));
        connChanged();
        break;
    }
    case X.MODE: C.mode = whole; if (c.place) wantTick(); break;
    case M.PLACE: {
        const pl = { x: p.readInt32LE(0), y: p.readInt32LE(4), w: p.readInt32LE(8), h: p.readInt32LE(12), s: p.readFloatLE(16), ox: p.readFloatLE(20), oy: p.readFloatLE(24) };
        if (pl.w < 1 || pl.h < 1 || pl.w > 4096 || pl.h > 4096 || !(pl.s > 0.05 && pl.s < 8)) throw new Bad('placement');
        // a new size or scale: the renderer drops the app's resources (the app sends them again)
        if (!c.place || pl.w !== c.place.w || pl.h !== c.place.h || pl.s !== c.place.s) C.res.clear();
        c.place = pl; C.place = whole;
        wantTick();
        break;
    }
    case M.SHOW:
        c.visible = !!u(0); C.show = whole;
        if (c.visible) wantTick(); else state(c);
        connChanged();
        break;
    case M.ATLAS: if (12 + u(1) * u(2) > p.length || u(1) > 4096 || u(2) > 4096) throw new Bad('atlas size'); res('atlas:' + u(0), true); break;
    case M.RAMP: if (u(1) > 64 || p.length < 8 + u(1) * 4) throw new Bad('ramp'); res('ramp:' + u(0), true); break;
    case M.LAYER: res('layer:' + u(0), true); break;
    case M.DROP_LAYER: res('layer:' + u(0), false); break;
    case M.FRAME:
        C.frame = whole;
        Tick.busy = true; wantTick();
        // nobody watching: take frames at 10 a second
        if (!pages.size && !Tick.headless) Tick.headless = setTimeout(() => { Tick.headless = null; drawn(); }, 100);
        else if (pages.size) late();
        break;
    case M.M9: {
        // upstream IMAGE or IterioDev's CLAIM (src/dialect.c)
        const w = p.length >= 12 ? u(1) : 0, h = p.length >= 12 ? u(2) : 0;
        if (!c.dialect) c.dialect = w >= 1 && w <= 4096 && h >= 1 && h <= 4096 && p.length >= 12 + w * h * 4 ? 'upstream' : 'iterio';
        if (c.dialect === 'upstream') {
            if (w < 1 || h < 1 || w > 4096 || h > 4096 || p.length < 12 + w * h * 4) throw new Bad('image size');
            res('img:' + u(0), true);
            break;
        }
        const n = u(0);
        if (n > 16 || p.length < 4 + n * 16) throw new Bad('claims');
        c.claims = [];
        for (let i = 0; i < n; i++) c.claims.push({ x: p.readFloatLE(4 + i * 16), y: p.readFloatLE(8 + i * 16), w: p.readFloatLE(12 + i * 16), h: p.readFloatLE(16 + i * 16) });
        C.claim = whole;
        connChanged();
        break;
    }
    case M.M10:
        if (!c.dialect) c.dialect = p.length === 4 ? 'upstream' : 'iterio';
        if (c.dialect === 'upstream') { c.grab = !!u(0); C.grab = whole; connChanged(); break; }
        if (p.length < 12 || u(1) < 1 || u(2) < 1 || u(1) > 1024 || u(2) > 1024 || p.length !== 12 + u(1) * u(2) * 4) throw new Bad('image size');
        res('img:' + u(0), true);
        break;
    case M.DROP_IMAGE: if (!c.dialect) c.dialect = 'iterio'; res('img:' + u(0), false); break;
    case M.FPS: if (c.dialect !== 'upstream') { c.fps = Math.min(1000, u(0)); C.fps = whole; connChanged(); } break;
    case M.VIDEO: if (c.dialect !== 'upstream') res('video:' + u(0), true); break;
    case M.DROP_VIDEO: res('video:' + u(0), false); break;
    case X.GRAB: c.grab = !!u(0); C.grab = whole; connChanged(); break;
    case X.PIXMAP: {
        const w = u(1), h = u(2), f = u(3);
        // (a bad size or format is the renderer's ERROR, not a dropped client: nothing to keep then)
        if (w < 1 || h < 1 || w > 2048 || h > 2048 || f < 1 || f > 3) { res('img:' + u(0), false); break; }
        C.res.delete('img:' + u(0));
        C.res.set('img:' + u(0), { pixmap: whole, w, h, bpp: f === 3 ? 1 : 4, px: null });
        break;
    }
    case X.PIXELS: pixels(C.res.get('img:' + u(0)), p); break;
    case X.PALETTE: res('pal:' + u(0), true); break;
    default: break;
    }
}

/**
 * X_PIXELS: the rects written into a copy of the pixmap here, so the replay is one full write
 * however many updates came (memory: the pixmap's size, at most 16 MiB).
 */
function pixels(e, p) {
    if (p.length < 8) throw new Bad('pixel rects');
    const n = p.readUInt32LE(4);
    if (n < 1 || n > 64 || p.length < 8 + n * 16) throw new Bad('pixel rects');
    if (!e || !e.pixmap) return;                    // no such pixmap: the renderer's ERROR
    if (!e.px) e.px = Buffer.alloc(e.w * e.h * e.bpp);
    let o = 8 + n * 16;
    for (let i = 0; i < n; i++) {
        const x = p.readUInt32LE(8 + i * 16), y = p.readUInt32LE(12 + i * 16), w = p.readUInt32LE(16 + i * 16), h = p.readUInt32LE(20 + i * 16);
        const row = w * e.bpp;
        if (x + w > e.w || y + h > e.h || o + row * h > p.length) throw new Bad('pixel rect');
        for (let r = 0; r < h; r++) p.copy(e.px, ((y + r) * e.w + x) * e.bpp, o + r * row, o + (r + 1) * row);
        o += row * h;
    }
}

/** A page that connects now (or made a new renderer) gets the connection so far: HELLO, placement, the resources, the last frame. */
function replay(ws) {
    ws.send(connInfo());
    if (!R || !R.cache.hello) return;
    const C = R.cache, list = [C.hello, C.mode, C.place];
    C.res.forEach((v, k) => {
        if (Array.isArray(v)) { list.push.apply(list, v); return; }
        list.push(v.pixmap);
        if (v.px) {
            const head = Buffer.alloc(24);
            head.writeUInt32LE(Number(k.slice(4)), 0); head.writeUInt32LE(1, 4); head.writeUInt32LE(v.w, 16); head.writeUInt32LE(v.h, 20);
            list.push(msg(X.PIXELS, null, Buffer.concat([head, v.px])));
        }
    });
    list.push(C.claim, C.grab, C.fps, C.show, C.frame);
    ws.send({ t: 'reset', app: R.id });
    ws.send(Buffer.concat(list.filter(Boolean)));
}

/** X_STATE (native): mode, on screen (shown with a frame drawn), in front (always: no foreground gate here). */
function state(c) {
    const on = c.visible && !!c.cache.frame;
    if (on === c.onScreen) return;
    if (c.dialect === 'native') toApp(msg(X.STATE, [1, on ? 1 : 0, 1]));
    c.onScreen = on;
    connChanged();
}

/* TICK: the app sends its next frame when the last one is drawn (the page's {t:'tick'}), at most fps a second */
function wantTick() { Tick.want = true; pump(); }
/**
 * A page ticks from requestAnimationFrame, which a page that is not painted (a background tab, a hidden pane, a
 * minimised window) does not run: no tick 200 ms after a frame, and the frames count as drawn when they come (pump
 * keeps the FPS cap, and a frame still queued to a page holds the next: the pages' reading paces it) until a page
 * ticks at a refresh rate again (two ticks within 100 ms: a hidden pane's stray tick about once a second is not).
 */
function late() {
    if (Tick.stalled) { afterRead(); return; }
    if (!Tick.late) Tick.late = setTimeout(() => { Tick.late = null; if (Tick.busy && pages.size) { Tick.stalled = true; drawn(); } }, 200);
}
/**
 * Stalled: the frame counts as drawn once nothing is queued to a page (written to the socket; polled, as 'drain'
 * comes only after a write over the socket's high-water mark). One wait at a time; a page that goes holds nothing.
 */
function afterRead() {
    if (Tick.reading) return;
    const poll = () => {
        Tick.reading = null;
        if (!Tick.stalled || !Tick.busy) return;
        if (Array.from(pages).some((x) => x.open && x.sock.writableLength)) { Tick.reading = setTimeout(poll, 2); return; }
        drawn();
    };
    Tick.reading = setImmediate(poll);
}
function drawn() { Tick.busy = false; if (R) state(R); pump(); }
function pump() {
    // (no ticks for a hidden app: it is not on screen, as when the user left it for the app picker)
    if (!R || !R.visible || !Tick.want || Tick.busy || Tick.timer) return;
    const caps = [pageFps, R.fps].filter((x) => x > 0), cap = caps.length ? Math.min.apply(null, caps) : 0;
    const wait = cap ? Tick.last + 1000 / cap - Date.now() : 0;
    if (wait > 1) { Tick.timer = setTimeout(() => { Tick.timer = null; pump(); }, wait); return; }
    Tick.want = false; Tick.last = Date.now();
    toApp(msg(E.TICK, [++Tick.n, Date.now() - T0]));
}

/* touch: a gesture that starts inside a claim is the app's (TOUCH, logical px); one outside goes to the HMI, which
   hides a claiming app (CLOSED). Without touch routing every gesture is the HMI's. The HMI's part: home and back in
   its column; a tap released elsewhere goes to the app process, which presses the HMI bar button under it (if any). */
function touch(m) {
    const c = R, x = Number(m.x), y = Number(m.y), ph = Number(m.phase);
    if (!isFinite(x) || !isFinite(y) || [1, 2, 3].indexOf(ph) < 0) return;
    if (ph === 1) {
        let mine = false;
        if (c && c.touch && c.visible && c.place && c.claims.length) {
            const lx = (x - c.place.x - c.place.ox) / c.place.s, ly = (y - c.place.y - c.place.oy) / c.place.s;
            mine = c.claims.some((r) => lx >= r.x && lx < r.x + r.w && ly >= r.y && ly < r.y + r.h);
            if (!mine) {
                // hidden until the app shows itself again: a page that connects meanwhile draws nothing
                toApp(msg(E.CLOSED, [])); c.visible = false; c.cache.show = msg(M.SHOW, [0]); state(c); connChanged();
            }
        }
        // the HMI's own column (the app's surface leaves it see-through): home at the top, back below
        const col = x < BACK_COL.w && y < BACK_COL.h;
        if (col) {
            const a = y < BACK_COL.head ? 'home' : 'back';
            toChild({ t: 'hmi', a }); appLog('info', 'HMI: ' + a);
        }
        // (with touch routing too: a tap outside the claims is the HMI's, so it presses an HMI bar button there, as on the car)
        Hmi.down = mine || col ? null : { x, y };
        if (c) c.gesture = mine;
    }
    if (ph === 3 && Hmi.down) {
        const d = Hmi.down;
        Hmi.down = null;
        if (Math.abs(x - d.x) < 30 && Math.abs(y - d.y) < 30) toChild({ t: 'tap', x: d.x, y: d.y });
    }
    if (!c || !c.gesture || !c.place) return;
    const lx = (x - c.place.x - c.place.ox) / c.place.s, ly = (y - c.place.y - c.place.oy) / c.place.s;
    const b = Buffer.alloc(12);
    b.writeUInt32LE(ph, 0); b.writeFloatLE(lx, 4); b.writeFloatLE(ly, 8);
    toApp(msg(E.TOUCH, null, b));
    if (ph === 3) c.gesture = false;
}
const Hmi = { down: null };          // a gesture the HMI has (where it went down)

/* the iDrive controller: FrontCCU state (knob counter, press, push). To the app as X_CCU / CCU while it grabs (and is
   shown); the FrontCCU signal always; the HMI moves its focus when nobody grabs */
const Ccu = { seq: 0, knob: 0, pb: 0, df: 0 };
const TILT = { N: 1, E: 4, S: 7, W: 10 };       // FrontCCU deflection, short push (display.js TILT, doom controls.js DEFL)
function ccu(m) {
    if (m.turn) {
        let n = Math.max(-64, Math.min(64, Math.round(Number(m.turn)) || 0));
        while (n) { const s = Math.max(-16, Math.min(16, n)); n -= s; Ccu.knob = (Ccu.knob + s) & 0xffff; ccuSend(); }
        return;
    }
    if (m.press !== undefined) Ccu.pb = m.press ? 1 : 0;
    if (m.tilt !== undefined) Ccu.df = TILT[m.tilt] || 0;
    ccuSend();
}
function ccuSend() {
    Ccu.seq = (Ccu.seq + 1) & 255;
    const grabbed = !!(R && R.grab && R.visible);
    if (grabbed) {
        const b = Buffer.alloc(8);
        b[0] = Ccu.seq; b.writeUInt16BE(Ccu.knob, 1); b[3] = Ccu.pb; b[4] = Ccu.df;
        toApp(msg(R.dialect === 'native' ? X.CCU : E.CCU, null, b));
    }
    toChild({ t: 'ccu', grabbed, ev: { seq: Ccu.seq, knob: Ccu.knob, pb: Ccu.pb, df: Ccu.df } });
}

// STATS once a second: the page's renderer numbers (the panel's figures are the page's own, in one window)
let gstats = null;
const u32 = (x) => Math.max(0, Math.min(0xffffffff, Math.round(Number(x)) || 0));
setInterval(() => {
    try {
        if (R && R.visible && gstats) toApp(msg(E.STATS, [u32(gstats.fps), u32(gstats.avgMs * 1000), u32(gstats.maxMs * 1000)].concat(R.dialect === 'native' ? [0] : [])));
    } catch (e) { console.error('emu: stats: ' + e); }
}, 1000).unref();


/* ---------------- the page's messages ---------------- */
function onPage(ws, m) {
    switch (m.t) {
    case 'tick': {
        // (stalled: a page that paints again ticks twice within 100 ms; a lone tick leaves the server's pace as it is)
        const now = Date.now();
        if (!Tick.stalled || now - Tick.pageAt < 100) { clearTimeout(Tick.late); Tick.late = null; Tick.stalled = false; }
        Tick.pageAt = now;
        if (Tick.busy) drawn();
        break;
    }
    case 'fps': pageFps = Math.max(0, Math.min(1000, Number(m.n) || 0)); pump(); break;
    case 'gstats': gstats = { fps: m.fps, avgMs: m.avgMs, maxMs: m.maxMs }; break;
    case 'touch': touch(m); break;
    case 'ccu': ccu(m); break;
    case 'hmi':
        if (['back', 'home', 'open'].indexOf(m.a) < 0) break;
        appLog('info', 'HMI: ' + m.a + (m.screen ? ' ' + m.screen : ''));
        if (m.a === 'open') {
            App.openNext = false;                       // (the app shown now is the one asked for)
            if (!App.child) { App.openNext = true; if (!App.building && appId) build(); break; }   // crashed: start it, opened
        }
        toChild({ t: 'hmi', a: m.a, screen: m.screen && String(m.screen) });
        break;
    case 'click': toChild({ t: 'click', id: String(m.id) }); break;
    case 'set': toChild({ t: 'set', k: String(m.k), v: m.v }); break;
    // another app (its tile in the app list): opened when it has started
    case 'app': if (REG[m.id] && m.id !== appId) { appId = m.id; App.openNext = true; build(); } else if (m.id === appId && !App.child && !App.building) { App.openNext = true; build(); } break;
    case 'restart': if (appId) build(); break;
    case 'order': setOrder(m.ids); break;
    case 'hide': setHidden(m.id, m.on === true); break;
    // the car (demo/preload.js gives it to every app): the automatic drive or the panel's values
    // (1.31.0) the engine's tests: a knock (the engine unit's knock retard and flag, demo/preload.js answers them as the
    // DME does), the rev limiter (a full-throttle pull to the cut in a held gear, twice, then the upshift)
    // (1.34.0) the steering wheel's keys held: Cancel (its RES / CANCEL key, the body controller reports it) and the left
    // stalk's BC button (the light service's stalk switches): Engine Config's steering wheel shortcut holds one of them
    case 'key': if ((m.k === 'cancel' || m.k === 'bc') && typeof m.down === 'boolean' && Veh.keys[m.k] !== m.down) {
        Veh.keys[m.k] = m.down; toPages(vehMsg()); vehSend();
    } break;
    case 'knock': Veh.knockAt = Date.now(); appLog('info', 'demo: knock (2 s)'); toPages(vehMsg()); break;
    case 'limiter': {
        const K = KINDS[kindNow()];
        Veh.mode = 'auto';
        const d = Veh.v, room = K.limiter - 1800;
        let g = Math.max(2, d.gear | 0);
        while (g > 2 && d.speed / KMH_PER_1000[g] * 1000 < 2500) g--;          // (low enough to pull)
        while (g < 8 && d.speed / KMH_PER_1000[g] * 1000 > room) g++;          // (and with room to climb)
        Object.assign(d, { stage: 'D', gear: g });
        d.rpm = Math.max(K.idle || 1500, d.speed / KMH_PER_1000[g] * 1000);
        Veh.auto = { phase: 'limit', t: 0, hit: 0, hold: 0 };
        appLog('info', 'demo: rev limiter (' + K.limiter + ' rpm, gear ' + g + ')'); toPages(vehMsg()); break;
    }
    case 'music': Music.cmd(m.op); toPages(vehMsg()); break;
    case 'pwr': pwrSet(m.s); break;
    case 'vehmode': goEnd(); if (m.mode !== 'manual' && Pwr.s !== 'on') pwrNow(); Veh.mode = m.mode === 'manual' ? 'manual' : 'auto'; if (Veh.mode === 'auto') Veh.auto = { phase: 'idle', t: 0 }; toPages(vehMsg()); break;
    case 'vehset':
        goEnd();
        if (m.v && typeof m.v === 'object') {
            if (!m.keep) Veh.mode = 'manual';             // (keep: the drive mode, set while the drive goes on)
            Object.keys(m.v).forEach((k) => {
                if (!Object.prototype.hasOwnProperty.call(VEH0, k)) return;
                if (Pwr.s !== 'on' && PWR_DRIVE.indexOf(k) >= 0) return;      // (switched off: nothing drives)
                const x = m.v[k];
                if (typeof VEH0[k] === 'number' && isFinite(Number(x))) Veh.v[k] = Number(x);
                else if (typeof VEH0[k] === 'string' && typeof x === 'string' && x.length < 40) Veh.v[k] = x;
            });
            if (/^[DSM]$/.test(Veh.v.stage) && !(Veh.v.gear >= 1)) Veh.v.gear = 1;
            if (!/^[DSM]$/.test(Veh.v.stage)) Veh.v.gear = 0;
            vehSend();
            pages.forEach((w) => { if (w !== ws) w.send(vehMsg()); });
        }
        break;
    // the car's kind (the panel's buttons): the demo's, and the Car profile's Engine, which every app follows
    case 'vtype':
        if (KINDS[m.v]) {
            const was = kindNow();
            Veh.extra.vtype = m.v;
            if (REG.car_profile) setIn('car_profile', 'engine', m.v);
            profileEngine = m.v;            // (the profile's file follows within a second)
            if (kindNow() !== was) kindChanged('the panel');
        }
        break;
    // the cluster's warning and indicator lights switched on in the panel (all: the bulb check, or all off)
    case 'tt': {
        const KEYS = ['turnL', 'turnR', 'high', 'highAssist', 'low', 'side', 'fogFront', 'fogRear', 'engine', 'dscOff', 'brakeRed', 'tpms', 'lane', 'abs', 'dsc', 'autoH', 'park', 'steer', 'beltRear', 'belt', 'airbag'];
        const tt = Object.assign({}, Veh.extra.tt);
        if (typeof m.all === 'boolean') KEYS.forEach((k) => { if (m.all) tt[k] = true; else delete tt[k]; });
        else if (KEYS.indexOf(m.k) >= 0) { if (m.v) tt[m.k] = true; else delete tt[m.k]; }
        Veh.extra.tt = tt; toPages(vehMsg());
        break;
    }
    // (1.16.0) the road users the front camera sees: placed, moved, taken away; the light ahead; the steering assist
    case 'adas':
        goEnd();
        Veh.extra.adas = ADAS.apply(Veh.extra.adas, m);
        toPages(vehMsg());
        break;
    // (1.39.0) AK Cluster on the cluster at its ADAS page (its ADAS look is hidden since 0.129.0)
    case 'adasView': adasPage(); break;
    case 'adasApp': adasApp(); break;
    case 'rp': rpCmd(ws, m); break;
    // (1.39.0) AK HUD Info's departure alerts tried: the car ahead moves off, the light turns green
    case 'goTest': goStart(m.v); break;
    // (1.22.0) the map on the cluster: AK Cluster' Waze centre (a round-dial layout - 20's if it has none), the map's
    // place on the cluster, for Waze's stand-in or ChairPlay's window
    case 'mapView': {
        const L = 'akakingj_cluster_layouts';
        let cur = null;
        try { cur = JSON.parse(fs.readFileSync(path.join(dataDir(L), 'settings.json'), 'utf8')).layout; } catch (e) { /* the default */ }
        const ROUND = ['analog_sport', 'classic', 'ko2', 'retro_m', 'id6m'];
        if (cur && ROUND.indexOf(cur) < 0) setIn(L, 'layout', 'analog_sport');
        [['show', 'on'], ['centre', 'map']].forEach(([k, v]) => setIn(L, k, v));
        Veh.extra.waze = 'cluster'; writeWaze(); vehSend(); toPages(vehMsg());
        appLog('info', 'demo: AK Cluster: the map between the round dials (Waze centre), the map on the cluster');
        break;
    }
    // (1.17.0) the road's signs and the public lists' drive (demo/road.js)
    case 'road': roadOp(m); break;
    case 'extra':
        if (m.k === 'tt' || m.k === 'adas' || m.k === 'road') break;
        if (m.k === 'hudSize' && ['full', 'low'].indexOf(m.v) < 0) break;
        if (m.k === 'limit' && [0, 30, 50, 60, 80, 100, 120].indexOf(m.v) < 0) break;
        /* G20_DEMO_ACC_1 */
        if (m.k === 'assist' && !(Number.isInteger(m.v) && (m.v === 0 || (m.v >= 30 && m.v <= 210)))) break;
        if (m.k === 'assistResume' && !(Number.isInteger(m.v) && m.v >= 30 && m.v <= 210)) break;
        if (m.k === 'assistGap' && !(Number.isInteger(m.v) && m.v >= 1 && m.v <= 4)) break;
        if (m.k === 'assistGapControl') break; // internal simulator flag, changed only by selecting a gap
        // (1.29.0) the odometer and the trip computer's distance and driving time, as the panel sets them (a trip of -1:
        // no value, as the car sends for "since delivery"; past 65,535 km it is sent wrapped, as the car's 16 bits)
        if (m.k === 'odo' && !(Number.isFinite(m.v) && m.v >= 0 && m.v < 2000000)) break;
        if (m.k === 'trip' && !(Number.isFinite(m.v) && (m.v === -1 || (m.v >= 0 && m.v < 2000000)))) break;
        if (m.k === 'tripMin' && !(Number.isInteger(m.v) && m.v >= 0 && m.v < 60000)) break;
        // (1.34.0) the steering wheel heating (on / off) and M MODE (an M car's ROAD / SPORT / TRACK)
        if (m.k === 'mMode' && ['road', 'sport', 'track'].indexOf(m.v) < 0) break;
        // (1.32.0) the ambient light's colour slot, as BMW's menu (FARBAUSWAHL_1..12)
        if (m.k === 'ambSlot' && !(Number.isInteger(m.v) && m.v >= 1 && m.v <= AMB_SLOTS)) break;
        if (m.k === 'odo' || m.k === 'trip') m.v = m.v === -1 ? -1 : Math.round(m.v * 10) / 10;
        if (Object.prototype.hasOwnProperty.call(EXTRA0, m.k) && typeof m.v === typeof EXTRA0[m.k]) {
            if (m.k === 'indicator' && ['off', 'left', 'right', 'both'].indexOf(m.v) < 0) break;
            if (m.k === 'vtype') break;
            if (m.k === 'indicator' && m.v !== Veh.extra.indicator) Veh.indAt = Date.now();
            Veh.extra[m.k] = m.v;
            if (m.k === 'assist' && m.v > 0) Veh.extra.assistResume = m.v;
            if (m.k === 'assistGap') Veh.extra.assistGapControl = true;
            writeWaze(); vehSend(); toPages(vehMsg());
        }
        break;
    // the page's renderer found a malformed message: end the connection as the car's daemon does
    case 'drop': if (R) { appLog('error', 'renderer: bad message (' + String(m.why).slice(0, 200) + '), connection closed'); R.sock.destroy(); } break;
    // what the car's renderer sends the app as ERROR (an upload past its limits, a bad pixmap, ...)
    case 'rerror': if (R) toApp(msg(E.ERROR, null, Buffer.from(String(m.s).slice(0, 256)))); break;
    case 'replay': replay(ws); break;
    default: break;
    }
}

/* ---------------- the app on the centre display: build, child process, live reload ---------------- */
const App = { closed: true, opened: false, openNext: false, child: null, childId: null, gen: 0, exiting: null, deferred: null, loading: false, dirs: {},
    status: { t: 'status', s: 'idle', app: null, text: '' }, log: [], spec: null, values: null, stack: [], soft: null, building: false, again: false };
function appLog(l, s) {
    const lines = String(s).replace(/\s+$/, '').split('\n').map((x) => [l, x]);
    App.log.push.apply(App.log, lines);
    if (App.log.length > 2000) App.log.splice(0, App.log.length - 1500);
    toPages({ t: 'log', lines });
    if (l === 'error' || /^(demo|renderer):/.test(s)) console.log((l === 'error' ? '! ' : '  ') + lines.map((x) => x[1]).join('\n    '));
}
function setStatus(s, text, id) { App.status = { t: 'status', s, app: id || appId, text: text || '' }; toPages(App.status); console.log('demo: ' + (id || appId) + ' ' + s); }
const toChild = (m) => { if (App.child && App.child.connected) App.child.send(m); };

function build() {
    if (!appId) return;
    // (also not while a new app loads its modules: the build would rewrite them under it)
    if (App.building || App.loading) { App.again = true; return; }
    const id = appId, t0 = Date.now();
    App.building = true;
    setStatus('building', '', id);
    // one process an app: its background copy goes first
    bgStop(id).then(() => queuedBuild(id)).then((r) => {
        App.building = false;
        if (App.again || id !== appId) { App.again = false; build(); return; }
        if (r.error) {
            appLog('error', 'demo: ' + id + ' did not build\n' + r.error);
            // a newly chosen app that does not build: the one running stays the current app
            if (App.childId && id !== App.childId && App.child) { appId = App.childId; App.openNext = false; }
            setStatus('build-error', r.error, id);
            if (App.deferred && !App.child) start(App.deferred);
            bgSync();
            return;
        }
        App.dirs[id] = r.dir;
        appLog('info', 'demo: built ' + id + ' in ' + (Date.now() - t0) + ' ms');
        start(id);
    });
}

/** The running app goes; cb once it has exited (an app on its way out is waited for, whoever asked first). */
function stop(cb) {
    const ch = App.child;
    App.child = null;
    if (ch && ch.exitCode === null && ch.signalCode === null) {
        App.exiting = new Promise((res) => {
            const k = setTimeout(() => ch.kill('SIGKILL'), 1500);
            ch.once('exit', () => { clearTimeout(k); res(); });
        });
        ch.kill('SIGTERM');
    }
    (App.exiting || Promise.resolve()).then(cb);
}

/** The built app in a new child on the renderer's socket (the newest start wins). */
function start(id) {
    const gen = ++App.gen;
    stop(() => {
        if (gen !== App.gen || App.child) return;
        if (App.building) { App.deferred = id; return; }
        App.deferred = null;
        setStatus('starting', '', id);
        App.stack = []; App.soft = null;
        toPages({ t: 'soft', png: null });              // (the old app's picture in the HMI goes)
        // the user left the app (the app list shows): a rebuilt app starts without opening; a newly chosen app opens
        App.opened = false;
        const ch = App.child = forkApp(id, App.dirs[id], true, App.closed && !App.openNext);
        App.openNext = false;
        App.childId = id; App.loading = true;
        Owner.set(id, ch);
        bgSync();                                       // (the app that was in front goes on in the background, if it starts with the car)
        const loaded = () => { if (App.child !== ch && App.child) return; App.loading = false; if (App.again) { App.again = false; build(); } };
        const lines = (l) => (d) => { if (App.child === ch) String(d).split('\n').filter((x) => x.trim()).forEach((x) => appLog(l, x)); };
        ch.stdout.on('data', lines('info'));
        ch.stderr.on('data', lines('error'));
        ch.on('error', (e) => appLog('error', 'demo: app process: ' + e.message));
        ch.on('message', (m) => {
            if (m.t === 'cluster') { onCluster(id, ch, m); return; }
            if (m.t === 'amb') { onAmbient(m); return; }
            if (m.t === 'gong') { onGong(m); return; }
            if (m.t === 'rpOver') { if (Rp.on) toPages(m); return; }
            if (m.t === 'sidecam') { onSidecam(m); return; }
            if (App.child !== ch) return;
            if (m.t === 'log') appLog(m.l, m.s);
            else if (m.t === 'loaded') loaded();
            else if (m.t === 'spec') {
                App.spec = m.spec; App.values = m.values;
                toPages({ t: 'spec', spec: m.spec, values: m.values });
                setStatus('running', '', id);
                vehSendTo(ch);
            } else if (m.t === 'settings') { App.values = m.values; toPages(m); }
            else if (m.t === 'screens') {
                // closed: the app's last screen went (BACK, HOME) - the HMI's app list shows until it is opened again
                App.stack = m.stack;
                if (m.stack.length) { App.opened = true; App.closed = false; } else if (App.opened) App.closed = true;
                toPages({ t: 'screens', stack: m.stack, closed: App.closed });
            }
            else if (m.t === 'soft') { App.soft = m.png; toPages({ t: 'soft', png: m.png }); }
            else if (m.t === 'focus' || m.t === 'note') toPages(m);
        });
        ch.on('exit', (code, sig) => {
            if (Owner.get(id) === ch) { Owner.delete(id); clusterGone(id); }
            if (App.child === ch || !App.child) loaded();
            if (App.child !== ch) return;
            App.child = null;
            setStatus('exited', 'exit ' + (sig || code), id);
            appLog('error', 'demo: the app exited (' + (sig || 'code ' + code) + '); save a file or press Restart');
        });
    });
}


/* ---------------- the apps that start with the car: always running, in the background ---------------- */
const Bg = new Map();          // id -> { child, building, stopping, error }
const Owner = new Map();       // id -> the process whose cluster layers count (one process an app)
const isFront = (id) => id === appId || id === App.childId;
function bgSync() {
    listApps().forEach((id) => {
        const want = REG[id].auto && !isFront(id), b = Bg.get(id);
        if (want && !b) bgStart(id);
        else if (!want && b) bgStop(id);
    });
    toPages(bgMsg());
}
function bgStart(id) {
    const b = { child: null, building: true, stopping: false, error: false };
    Bg.set(id, b);
    queuedBuild(id).then((r) => {
        b.building = false;
        if (Bg.get(id) !== b || b.stopping) return;
        if (r.error) { b.error = true; appLog('error', 'demo: ' + id + ' (background) did not build\n' + r.error); toPages(bgMsg()); return; }
        const ch = b.child = forkApp(id, r.dir, false, true);
        Owner.set(id, ch);
        const errLines = (d) => String(d).split('\n').filter((x) => x.trim()).forEach((x) => appLog('error', '[' + id + '] ' + x));
        ch.stdout.on('data', () => {});
        ch.stderr.on('data', errLines);
        ch.on('error', (e) => appLog('error', '[' + id + '] ' + e.message));
        ch.on('message', (m) => {
            if (m.t === 'amb') onAmbient(m);
            else if (m.t === 'gong') onGong(m);
            else if (m.t === 'rpOver') { if (Rp.on) toPages(m); }
            else if (m.t === 'sidecam') onSidecam(m);
            else if (m.t === 'cluster') onCluster(id, ch, m);
            else if (m.t === 'log' && m.l === 'error') appLog('error', '[' + id + '] ' + m.s);
            else if (m.t === 'spec') vehSendTo(ch);
        });
        ch.on('exit', (code, sig) => {
            if (Owner.get(id) === ch) { Owner.delete(id); clusterGone(id); }
            if (Bg.get(id) === b) {
                Bg.delete(id);
                if (!b.stopping) { appLog('warn', 'demo: ' + id + ' (background) exited (' + (sig || code) + '): again in 3 s'); setTimeout(bgSync, 3000); }
            }
            toPages(bgMsg());
        });
        toPages(bgMsg());
    });
}
/** the background copy goes (resolves once it has exited) */
function bgStop(id) {
    const b = Bg.get(id);
    if (!b) return Promise.resolve();
    b.stopping = true;
    Bg.delete(id);
    const ch = b.child;
    toPages(bgMsg());
    if (!ch || ch.exitCode !== null || ch.signalCode !== null) return Promise.resolve();
    return new Promise((res) => {
        const k = setTimeout(() => { try { ch.kill('SIGKILL'); } catch (e) { /* gone */ } }, 1500);
        ch.once('exit', () => { clearTimeout(k); res(); });
        ch.kill('SIGTERM');
    });
}
function bgMsg() {
    const apps = {};
    listApps().filter((id) => REG[id].auto).forEach((id) => {
        const b = Bg.get(id);
        apps[id] = isFront(id) ? 'front' : !b ? 'off' : b.error ? 'error' : b.building ? 'building' : 'running';
    });
    return { t: 'bg', apps };
}

/* ---------------- the car: one for every app (demo/preload.js: kit/sim.js and data.js give these) ---------------- */
// (the cluster demo's car: tools/cluster_demo.html in the cluster apps' repository)
const VEH0 = { pedal: 0, throttle: 3, speed: 0, rpm: 750, gear: 0, stage: 'P', driveMode: 'COMFORT', boostActual: -0.6, torque: 20, timing: 10, hpfp: 60, lpfp: 5.2,
    oil: 96, coolant: 90, gearbox: 78, iat: 31, outside: 20, fuelPct: 55, frange: 520, steer: 0, yaw: 0, gLat: 0, gLong: 0, tyreP: 2.5, tyreT: 25, soc: 70, kw: 0, battTemp: 26, erange: 30 };
const ADAS = require('./adas');
const REPLAY = require('./replay.js');          // (1.44.0) a drive out of AK Cluster ADAS's log
const ROAD = require('./road');
const EXTRA0 = { waze: 'cluster', hudPct: 70, night: false, indicator: 'off', vtype: 'petrol', hudSize: 'full', guiding: false, limit: 60, assist: 0, assistResume: 60, assistGap: 2, assistGapControl: false, tt: {}, adas: ADAS.DEFAULT(), road: ROAD.DEFAULT() , odo: 12345, trip: 123.4, tripMin: 95 , ambSlot: 1 , wheelHeat: false, mMode: 'road' };   // hudSize: full | low (the car's HUD setting); guiding: a route being guided (the HUD's guidance shows); limit: the speed limit's sign (0: none); assist: the driving assistant's set speed (0: off); tt: the warning lights switched on   // indicator: off | left | right | both (hazards)
/* ---------------- the car's kind: petrol, diesel, an M car, a plug-in hybrid ----------------
 * The Car profile's Engine decides (every app follows it); left to Auto, the demo's own (EXTRA vtype), which the car's
 * signals then say (Vehicle2 typeEngine, a plug-in hybrid's drive mode names and battery: demo/preload.js). The panel's
 * buttons set the Car profile's Engine, so the two agree. Each kind drives as such a car: its idle, shift point and
 * gearing, boost, torque; a plug-in hybrid electric at first and slowing down (the engine stopped), its battery. */
const KINDS = {
    petrol: { name: '가솔린', limiter: 7000, idle: 750, shift: 6200, cruise: 2600, boost: 1.15, boostIdle: -0.6, torque: 350, rate: 2600, hpfp: [60, 250], timing: [10, 6, 24], top: 150, typeEngine: 'BENZIN_DIREKTEINSPRITZUNG' },
    diesel: { name: '디젤', limiter: 5000, idle: 800, shift: 4300, cruise: 1800, boost: 2.1, boostIdle: 0.02, torque: 400, rate: 1500, hpfp: [300, 1900], timing: [0, 0, 0], top: 150, typeEngine: 'DIESEL_DIREKTEINSPRITZUNG' },
    m: { name: 'M', limiter: 7200, idle: 850, shift: 7000, cruise: 2800, boost: 1.7, boostIdle: -0.6, torque: 650, rate: 3800, hpfp: [60, 350], timing: [10, 4, 26], top: 200, typeEngine: 'BENZIN_DIREKTEINSPRITZUNG' },
    phev: { name: '하이브리드', limiter: 6500, idle: 0, shift: 5800, cruise: 2300, boost: 1.0, boostIdle: 0, torque: 300, rate: 2400, hpfp: [60, 220], timing: [10, 6, 24], top: 150, typeEngine: 'HYBRIDMOTOR', ev: true },
};
const PROFILE_FILE = () => path.join(SHM, 'car-profile.json');
let profileEngine = null, profileAt = 0;
/** the Car profile's Engine (diesel, petrol, m, phev), or null: Auto / left to each app / no profile */
function readProfile() {
    try {
        const st = fs.statSync(PROFILE_FILE());
        if (st.mtimeMs === profileAt) return;
        profileAt = st.mtimeMs;
        const e = ((JSON.parse(fs.readFileSync(PROFILE_FILE(), 'utf8')) || {}).values || {}).engine;
        const was = kindNow();
        profileEngine = KINDS[e] ? e : null;
        if (kindNow() !== was) kindChanged('the Car profile');
    } catch (e) { if (profileAt) { profileAt = 0; const was = kindNow(); profileEngine = null; if (kindNow() !== was) kindChanged('no Car profile'); } }
}
const kindNow = () => profileEngine || (KINDS[Veh.extra.vtype] ? Veh.extra.vtype : 'petrol');
function kindChanged(why) {
    const K = KINDS[kindNow()], d = Veh.v;
    appLog('info', 'demo: the car: ' + kindNow() + ' (' + why + ')');
    // (from standing again, idling as this car does)
    if (Veh.mode === 'auto') { Veh.auto = { phase: 'idle', t: 0 }; Object.assign(d, { speed: 0, stage: 'P', gear: 0 }); }
    d.rpm = K.idle; d.boostActual = K.boostIdle; d.hpfp = K.hpfp[0]; d.timing = K.timing[0];
    vehSend(); toPages(vehMsg());
}
/** a setting of a running app (the front or the background copy), or its settings file (read when it starts) */
function setIn(id, k, v) {
    const ch = App.childId === id && App.child ? App.child : (Bg.get(id) || {}).child;
    if (ch && ch.connected) { try { ch.send({ t: 'set', k, v }); return; } catch (e) { /* gone: the file */ } }
    const f = path.join(dataDir(id), 'settings.json');
    let o = {};
    try { o = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (e) { /* none yet */ }
    o[k] = v;
    try { fs.writeFileSync(f, JSON.stringify(o, null, 1)); } catch (e) { /* next time */ }
}
const Veh = { mode: 'auto', v: Object.assign({}, VEH0), extra: Object.assign({}, EXTRA0), auto: { phase: 'idle', t: 0 }, keys: { cancel: false, bc: false } };
try { const s = JSON.parse(fs.readFileSync(path.join(DATA, 'car.json'), 'utf8')); Object.assign(Veh.extra, s.extra || {}); if (s.mode === 'manual') { Veh.mode = 'manual'; Object.assign(Veh.v, s.v || {}); } } catch (e) { /* the defaults */ }
if (!Veh.extra.tt || typeof Veh.extra.tt !== 'object' || Array.isArray(Veh.extra.tt)) Veh.extra.tt = {};
Veh.extra.adas = ADAS.clean(Veh.extra.adas);          // (1.16.0: the road users the front camera sees, demo/adas.js)
Veh.extra.road = ROAD.clean(Veh.extra.road);          // (1.17.0: the road's signs and the public lists' drive, demo/road.js)
/* ---------------- (1.17.0) the road: the signs the front camera reads, the public lists' places ----------------
   (the position the drive makes goes to the apps' processes only: never to car.json, a log or the page) */
const INFO_DIR = B ? path.join(B, 'apps', 'akakingj_cluster_info') : null;
const Drive = ROAD.makeDrive(INFO_DIR && fs.existsSync(path.join(INFO_DIR, 'speed_cams.js')) ? INFO_DIR : null, (s) => appLog('info', s));
const Road = { signAt: 0, autoI: 0, last: null };
const Route = ROAD.makeRoute();          // (1.19.0) BMW's own route's speed cameras (Guidance.conclusiveDart)
Route.set(Veh.extra.road.route);
const signName = (type) => (ROAD.SIGNS.find((s) => s[0] === type) || [type, type])[1];
function sendSign(type, side, x) {
    if (Array.isArray(type)) { sendSigns(type.map((ty) => ({ type: ty, side, x }))); return; }
    const v = ROAD.signEvent(type, side, x);
    children().forEach((c) => { try { c.send({ t: 'roadSign', v }); } catch (e) { /* gone */ } });
    Road.last = { type, name: signName(type), side, x, at: Date.now() };
}
/* (1.17.1) several signs in one event (the panel's 여러 장 함께), each where it was chosen */
/** (1.45.0) fresh: in place of those the apps still keep (the drive log's); none: those go */
function sendSigns(list, fresh) {
    const v = ROAD.signsEvent(list), got = v.trafficSignRecognition.trafficSign;
    if (!got.length && !fresh) return;
    children().forEach((c) => { try { c.send({ t: 'roadSign', v: got.length ? v : null, fresh: !!fresh }); } catch (e) { /* gone */ } });
    if (!got.length) return;
    Road.last = { list: got.map((s, i) => ({ type: s.type, name: signName(s.type), side: list.find((l) => l.type === s.type).side, x: s.location.x })), at: Date.now() };
}
function roadOp(m) {
    const r = Veh.extra.road;
    if (m.op === 'side' && ROAD.SIDES[m.v]) r.side = m.v;
    else if (m.op === 'x' && ROAD.XS.indexOf(m.v) >= 0) r.x = m.v;
    else if (m.op === 'auto') { r.auto = m.v === true; Road.signAt = 0; }
    else if (m.op === 'sign' && ROAD.TYPES.indexOf(m.type) >= 0) sendSign(m.type, r.side, r.x);
    else if (m.op === 'signs' && Array.isArray(m.list)) sendSigns(m.list.filter((s) => s && ROAD.SIDES[s.side] && ROAD.XS.indexOf(s.x) >= 0).map((s) => ({ type: s.type, side: s.side, x: s.x })));
    else if (m.op === 'drive' && ROAD.DRIVES.indexOf(m.v) >= 0) {
        const why = Drive.set(m.v);
        r.drive = why ? 'off' : m.v;
        if (why) appLog('warn', 'demo: public list drive: ' + why);
    } else if (m.op === 'route' && ROAD.ROUTES.indexOf(m.v) >= 0) {
        r.route = m.v; Route.set(m.v);
    } else if (m.op === 'view') {
        // AK Cluster' KO 1 (its warning signs beside the speed limit), the no stopping signs on; AK HUD Info's distances
        [['layout', 'ko1'], ['show', 'on'], ['sliSign', 'on'], ['noStoppingSigns', 'on']].forEach(([k, v]) => setIn('akakingj_cluster_layouts', k, v));
        [['sliSign', true]].forEach(([k, v]) => setIn(STYLES_APP, k, v));
        // (AK HUD Info: each distance its own - the camera's, a bump's, the light's)
        [['speedCams', 'on'], ['roadSigns', 'on'], ['trafficLight', 'on'], ['camDist', 'on'], ['bumpDist', 'on'], ['lightDist', 'on']].forEach(([k, v]) => setIn('akakingj_cluster_info', k, v));
        appLog('info', 'demo: AK Cluster: KO 1, its signs on; AK Cluster Plus: its signs on; AK HUD Info: cameras, signs, the light and their distances on');
    }
    toPages(vehMsg());
}
if (Veh.extra.road.drive !== 'off' && Drive.set(Veh.extra.road.drive)) Veh.extra.road.drive = 'off';
/* (1.25.0) the route's next turn, the demo's own (the HUD's since 1.12, the map pictures', Turn View's maneuver): right into
   을지로, 300 m on, coming nearer at the car's speed; passed, the next one 400 m on. Shown while a route is guided */
const Nav = {
    dist: 300,
    step(dt, kmh) { this.dist -= (Number(kmh) || 0) / 3.6 * dt; if (this.dist < 0) this.dist += 400; },
    info() { return { on: Veh.extra.guiding === true, dist: Math.round(this.dist), dir: 'right', street: '세종대로', next: '을지로' }; },
};
/* (1.25.0) Turn View (IterioDev's car app: on the car its tool draws the front camera in the cluster's map slot) as its
   control socket answers: the state pushed on each connection, {op:'set', settings:{enabled}} switching it. AK Cluster
   AK Cluster Plus' "Turn View camera" centre and AK Cluster's Turn View centre (0.96.0, turn_view.js) switch it on (and off when they leave); while on, the pages show the camera's
   picture in the map slot. Off at each start, as on the car */
const TV = { on: false };
// (the maneuver's text: the distance to it, as AK Cluster Plus's turn card shows it - its figures' face: digits, small letters)
const navDist = (d) => (d >= 100 ? Math.round(d / 50) * 50 : Math.max(0, Math.round(d / 10) * 10)) + ' m';
function tvState() {
    const g = Veh.extra.guiding === true;
    return { state: { settings: { enabled: TV.on }, status: { camera: TV.on ? 'decoding' : 'off', route: g ? 'active' : 'none',
        maneuver: g ? { kind: 'intersection', angle: 90, side: 1, exit: 0, text: navDist(Nav.dist) } : { kind: 'ignored' } } } };
}
const tvServer = net.createServer((sock) => {
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    let buf = '';
    const tell = () => { try { sock.write(JSON.stringify(tvState()) + '\n'); } catch (e) { /* gone */ } };
    tell();
    sock.on('data', (d) => {
        buf += d;
        if (buf.length > 65536) { sock.destroy(); return; }
        let n;
        while ((n = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, n); buf = buf.slice(n + 1);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (m && m.op === 'set' && m.settings && typeof m.settings.enabled === 'boolean') {
                if (TV.on !== m.settings.enabled) { TV.on = m.settings.enabled; appLog('info', 'demo: Turn View camera ' + (TV.on ? 'on (an app switched it on: the map slot shows the camera)' : 'off')); toPages(vehMsg()); }
                tell();
            }
        }
    });
});
tvServer.on('error', (e) => appLog('error', 'demo: Turn View socket: ' + e.message));
/* (1.26.0) BMW's guidance as the apps read it while the panel's route (길 안내) is on: guidanceState ACTIVE, the next
   turn (Nav) as the conclusive dart - an intersection, right, its distance, the street - and the lanes (Guidance
   currentLaneGuiding, sent on by preload.js with the turn, which also answers GuidanceEventList.queryContent with it:
   Redline's and AK HUD Info's own directions on the HUD). A camera route's dart (Route) goes first while one is due;
   its own state rules then. Once a second, and once more when the route goes off. No position in any of it */
const Guide = { route: 'INACTIVE', at: 0, nav: false };
function turnDart(n) {
    return { maneuver: { intersection: { direction: 'RIGHT', formattedDistance: { distance: navDist(n.dist).replace(' m', ''), unit: 'METER', rawDistance: n.dist },
        description: { elements: [{ text: n.next }] } } } };
}
function guideStep(r, now) {
    if (r) Guide.route = r.state;
    const n = Nav.info(), cam = Guide.route === 'ACTIVE';
    const nav = { on: n.on, dist: n.dist, next: n.next };
    if (cam) return r ? { state: 'ACTIVE', dart: r.dart && r.dart.maneuver ? r.dart : n.on ? turnDart(n) : {}, nav } : null;
    if (r) return Object.assign({}, r, { nav });                      // (the camera route just ended)
    if (!n.on && !Guide.nav) return null;
    if (n.on === Guide.nav && now - Guide.at < 1000) return null;
    Guide.at = now; Guide.nav = n.on;
    return n.on ? { state: 'ACTIVE', dart: turnDart(n), nav } : { state: 'INACTIVE', dart: {}, nav };
}
/** each tick: the auto round of signs, the drive's position (once a second), a bump's own sign, the drive's light */
/* (1.29.0) the odometer and the trip as the car counts them: the road driven (by 0.1 km), the driving time while the
   engine runs (by the minute); kept in car.json with the panel's figures */
const Dist = { km: 0, sec: 0 };
function distStep(dt) {
    const x = Veh.extra, v = Veh.v;
    Dist.km += Math.max(0, Number(v.speed) || 0) / 3600 * dt;
    if (Dist.km >= 0.1) {
        const s = Math.floor(Dist.km * 10) / 10;
        Dist.km -= s;
        x.odo = Math.round(((Number(x.odo) || 0) + s) * 10) / 10;
        if (x.trip >= 0) x.trip = Math.round((x.trip + s) * 10) / 10;
    }
    if ((Number(v.rpm) || 0) > 300) {
        Dist.sec += dt;
        if (Dist.sec >= 60) { Dist.sec -= 60; x.tripMin = Math.min(59999, (x.tripMin | 0) + 1); }
    }
}
function roadStep(dt, now) {
    const r = Veh.extra.road;
    distStep(dt);
    if (r.auto && now - Road.signAt >= ROAD.AUTO_MS) {
        Road.signAt = now;
        const [type, side] = ROAD.AUTO_SIGNS[Road.autoI++ % ROAD.AUTO_SIGNS.length];
        sendSign(type, side, r.x);
    }
    Nav.step(dt, Veh.v.speed);
    const g = guideStep(Route.step(dt, Veh.v.speed, now), now);
    if (g) children().forEach((c) => { try { c.send({ t: 'guide', g }); } catch (e) { /* gone */ } });
    const fix = Drive.step(dt, Veh.v.speed, now);
    if (fix) children().forEach((c) => { try { c.send({ t: 'pos', p: fix }); } catch (e) { /* gone */ } });
    if (Drive.bumpSign()) sendSign('DS_ONE_BUMP', 'right', 60);
    // (the light drive: the camera sees the light from 150 m, red, with no distance of its own - the list's then)
    const a = Drive.kind() === 'light' ? Drive.ahead() : null;
    if (a !== null && a < 150 && a > -10 && Veh.world && Veh.world.light === 'none') Veh.world = Object.assign({}, Veh.world, { light: 'red', lightNoX: true });
}
delete Veh.extra.hudNav; delete Veh.extra.acc;          // (1.12.0's names: the HUD's guidance and assistant, now off until switched on)
const KMH_PER_1000 = [0, 9, 15, 23, 31, 39, 48, 57, 66];
function stepAuto(dt) {
    const a = Veh.auto, d = Veh.v, kind = kindNow(), K = KINDS[kind];
    a.t += dt;
    const near = (v, to, rate) => v + Math.max(-rate * dt, Math.min(rate * dt, to - v)), prev = d.speed;
    const input = () => d.speed / KMH_PER_1000[Math.max(1, d.gear)] * 1000;        // (the gearbox's input: the engine's when it runs)
    // a plug-in hybrid: electric to 60 km/h when pulling away, and below 45 slowing down; its engine stopped then
    const ev = K.ev && (a.phase === 'idle' || (a.phase === 'accel' && d.speed < 60 && !a.engine) || (a.phase === 'brake' && d.speed < 45));
    if (K.ev && a.phase === 'accel' && d.speed >= 60) a.engine = true;
    if (a.phase === 'limit') {
        // (1.31.0) the rev limiter: full throttle in a held gear up to the cut, the fuel cut bouncing the revs under it
        // (6 a second, 150 rpm: a plateau Redline's limiter.js learns), lifting once between the two hits, then the upshift
        const L = K.limiter, g = Math.max(1, d.gear);
        d.pedal = near(d.pedal, a.lift ? 0 : 100, 600); d.throttle = near(d.throttle, a.lift ? 2 : 100, 500);
        d.boostActual = near(d.boostActual, a.lift ? K.boostIdle : K.boost, 4); d.torque = near(d.torque, a.lift ? 0 : K.torque, 1500);
        if (a.lift) {
            a.lift -= dt; d.rpm = Math.max(L - 900, d.rpm - 2500 * dt);
            if (a.lift <= 0) a.lift = 0;
        } else if (d.rpm < L - 20 && !a.hold) {
            d.rpm = Math.min(L, d.rpm + Math.max(900, K.rate / Math.max(1, g * 0.55)) * dt);
        } else {
            a.hold += dt;
            d.rpm = L - 150 * ((a.hold * 6) % 1);                        // (cut, recover, cut ...)
            d.torque = ((a.hold * 6) % 1) < 0.5 ? K.torque * 0.2 : K.torque;
            if (a.hold > 1.6) {
                a.hold = 0; a.hit++;
                if (a.hit < 2) a.lift = 0.5;                                // (off the throttle a moment, then again)
                else { if (d.gear < 8) d.gear++; d.rpm = input(); Veh.auto = { phase: 'accel', t: 0 }; }
            }
        }
        if (Veh.auto.phase === 'limit') d.speed = d.rpm / 1000 * KMH_PER_1000[g];
    } else if (a.phase === 'idle') {
        Object.assign(d, { stage: 'P', gear: 0, speed: 0 }); d.rpm = near(d.rpm, K.idle, 3000); d.boostActual = near(d.boostActual, K.boostIdle, 2); d.torque = near(d.torque, K.ev ? 0 : 20, 300); d.pedal = 0; d.throttle = K.ev ? 0 : 3;
        if (a.t > 2) { Veh.auto = { phase: 'accel', t: 0 }; d.stage = 'D'; d.gear = 1; }
    } else if (a.phase === 'accel') {
        if (ev) {                                   // (the electric motor alone: the speed rises, the engine stays off)
            d.speed = Math.min(60, d.speed + 11 * dt);
            while (d.gear < 8 && input() > 3000) d.gear++;
            d.rpm = near(d.rpm, 0, 4000); d.boostActual = near(d.boostActual, 0, 2); d.torque = near(d.torque, 0, 600); d.throttle = 0; d.pedal = near(d.pedal, 45, 300);
        } else {
            if (K.ev && d.rpm < 500) d.rpm = input();      // (the engine starting at speed)
            d.rpm = Math.min(K.shift + 100, d.rpm + K.rate * dt / Math.max(1, d.gear * 0.55)); d.speed = d.rpm / 1000 * KMH_PER_1000[d.gear];
            d.boostActual = near(d.boostActual, K.boost, 3); d.torque = near(d.torque, K.torque, 900); d.pedal = near(d.pedal, 100, 400); d.throttle = near(d.throttle, 100, 300);
            d.timing = near(d.timing, K.timing[1], 20); d.hpfp = near(d.hpfp, K.hpfp[1], 1200);
            if (d.rpm >= K.shift && d.gear < 8) { d.gear++; d.rpm = input(); }
        }
        if (d.speed >= K.top) Veh.auto = { phase: 'cruise', t: 0 };
    } else if (a.phase === 'cruise') {
        while (d.gear < 8 && input() > K.cruise) d.gear++;
        d.speed = near(d.speed, 120, 15); d.rpm = input();
        d.boostActual = near(d.boostActual, kind === 'diesel' ? 0.5 : 0.05, 2); d.torque = near(d.torque, K.torque / 4, 600); d.pedal = near(d.pedal, 22, 200); d.throttle = near(d.throttle, kind === 'diesel' ? 100 : 14, 200);
        d.timing = near(d.timing, K.timing[2], 20); d.hpfp = near(d.hpfp, K.hpfp[0] + (K.hpfp[1] - K.hpfp[0]) * 0.2, 600);
        d.steer = 60 * Math.sin(a.t * 1.3); d.yaw = 6 * Math.sin(a.t * 1.3); d.gLat = 0.35 * Math.sin(a.t * 1.3);
        if (a.t > 5) Veh.auto = { phase: 'brake', t: 0 };
    } else {
        d.speed = Math.max(0, d.speed - 32 * dt);
        while (d.gear > 1 && input() < 1200) d.gear--;
        d.rpm = ev ? near(d.rpm, 0, 4000) : Math.max(K.idle || 750, input());
        d.boostActual = near(d.boostActual, ev ? 0 : K.boostIdle - 0.05, 2); d.torque = near(d.torque, 0, 600); d.pedal = 0; d.throttle = ev ? 0 : 2; d.timing = near(d.timing, K.timing[0] + 4, 20);
        d.steer = near(d.steer, 0, 120); d.yaw = near(d.yaw, 0, 20); d.gLat = near(d.gLat, 0, 1);
        if (d.speed <= 0) Veh.auto = { phase: 'idle', t: 0 };
    }
    d.gLong = Math.max(-1.2, Math.min(1.2, ((d.speed - prev) / 3.6 / Math.max(dt, 0.001)) / 9.81));
    const hard = (Veh.auto.phase === 'accel' || Veh.auto.phase === 'limit') && !ev;
    d.oil = near(d.oil, hard ? (kind === 'm' ? 112 : 108) : 98, 0.6); d.coolant = near(d.coolant, hard ? 96 : 90, 0.4);
    d.iat = near(d.iat, hard ? 42 : 30, 1.5); d.tyreT = near(d.tyreT, hard ? 45 : 35, 0.5);
    // the drive battery (a plug-in hybrid's): out while driving electric or helping, in while slowing down; its range
    if (K.ev) {
        const ph = Veh.auto.phase;
        d.kw = ev && ph === 'accel' ? near(d.kw, 70, 120) : ph === 'brake' ? near(d.kw, -40, 120) : ph === 'accel' ? near(d.kw, 25, 120) : near(d.kw, ph === 'idle' ? 1 : -4, 60);
        d.soc = Math.max(15, Math.min(95, d.soc - d.kw * dt / 12 / 36 * 4));      // (12 kWh, four times as fast: to be seen)
        if (d.soc <= 15.5) d.soc = 80;
        d.erange = Math.round(d.soc * 0.55);
    }
}
/* ---------------- (1.41.0) START/STOP: the car switched on and off, down to its sleep ----------------
   The car's own states (VehicleCondition: demo/preload.js sends them by name), in its order. Off: standing in P, drive
   readiness ending (12), someone in the car (5), and PWR_SLEEP later parked (2): the displays dark, the engine and gearbox
   units silent. On: (from the sleep someone in it first,) drive readiness starting (8), the engine cranked, then ready to
   drive (10). Auto start-stop (rpm 0, still on) is none of it. AK Cluster Plus plays its ceremonies by these states. */
const PWR_DRIVE = ['rpm', 'speed', 'stage', 'gear', 'pedal', 'throttle', 'torque', 'gLong', 'gLat'];
const PWR_WAKE = 800, PWR_START = 1200, PWR_CRANK = 500, PWR_FLARE = 700, PWR_END = 1200, PWR_SLEEP = 30000;
const Pwr = { s: 'on', at: 0, go: null, flare: false };          // go: 'on' / 'sleep', where it is on its way to
if (Veh.mode === 'manual' && !(Veh.v.rpm > 300)) Veh.v.rpm = KINDS[kindNow()].idle;        // (left switched off last time: on again)
function pwrTo(s) { Pwr.s = s; Pwr.at = Date.now(); vehSend(); toPages(vehMsg()); }
const pwrIdle = () => { Veh.v.rpm = KINDS[kindNow()].idle; Veh.v.throttle = 3; };
/** on at once (the automatic drive or a test asked for while off) */
function pwrNow() { if (Pwr.s === 'on') return; Pwr.go = null; Pwr.flare = false; pwrIdle(); pwrTo('on'); }
function pwrSet(to) {
    const s = Pwr.s, up = s === 'on' || s === 'ignition' || s === 'starting';
    if (to === 'on') {
        if (s === 'on' || s === 'starting') return;
        Pwr.go = 'on';
        if (s === 'parked') pwrTo('living'); else pwrTo('starting');
        return;
    }
    if (to !== 'off' && to !== 'sleep' && to !== 'ignition') return;
    goEnd();
    Veh.mode = 'manual'; Pwr.flare = false; Pwr.go = to === 'sleep' ? 'sleep' : null;
    Object.assign(Veh.v, { rpm: 0, speed: 0, stage: 'P', gear: 0, pedal: 0, throttle: 0, torque: 0, gLong: 0, gLat: 0 });
    Veh.extra.assist = 0;                                         // (the cruise control does not come back by itself)
    if (to === 'ignition') pwrTo('ignition');
    else if (up) pwrTo('ending');
    else if (to === 'sleep') pwrTo('parked');
    else if (s === 'parked') pwrTo('living');                     // (someone gets in)
}
function pwrStep(now) {
    const t = now - Pwr.at, idle = KINDS[kindNow()].idle;
    if (Pwr.s === 'on') {
        if (Pwr.flare) { if (t > PWR_FLARE || Veh.v.speed > 0) { Pwr.flare = false; if (Veh.v.speed <= 0) Veh.v.rpm = idle; } else Veh.v.rpm = Math.round(idle * (1.45 - 0.45 * t / PWR_FLARE)); }
    } else if (Pwr.s === 'starting') {
        if (idle && t > PWR_CRANK) Veh.v.rpm = 220;
        if (t >= PWR_START) { Pwr.go = null; pwrIdle(); Pwr.flare = idle > 0; pwrTo('on'); }
    } else if (Pwr.s === 'ending') { if (t >= PWR_END) pwrTo('living'); }
    else if (Pwr.s === 'living') {
        if (Pwr.go === 'on') { if (t >= PWR_WAKE) pwrTo('starting'); }
        else if (t >= (Pwr.go === 'sleep' ? 8000 : PWR_SLEEP)) { Pwr.go = null; pwrTo('parked'); }      // (8 s: the switch-off's own picture first)
    }
}
/* ---------------- (1.42.0) the song playing on the front screen ----------------
   Made-up songs (nobody's music: their names, artists and covers are the demo's own, web/assets/demo-cover-<n>.png); no
   sound, only what the head unit says of it. demo/preload.js sends it as HmiMediaState, the cover too. */
const SONGS = [{ title: '밤의 고속도로', artist: '데모 밴드', album: '첫 번째 드라이브', total: 214 },
    { title: 'Slow Circles', artist: 'Studio Demo Trio', album: 'Test Pressing', total: 187 },
    { title: '비 오는 날 창밖으로 천천히 흘러가는 도시의 불빛들', artist: '긴 제목 시험단', album: '긴 이름의 앨범', total: 263 }];
const Music = (() => {
    const st = Object.assign({ on: true, play: true, i: 0, at: 0 }, Veh.extra.music && typeof Veh.extra.music === 'object' ? Veh.extra.music : {});
    if (!SONGS[st.i]) st.i = 0;
    let last = Date.now();
    st.at = 0;
    const keep = () => { Veh.extra.music = { on: !!st.on, play: !!st.play, i: st.i }; };
    const go = (d) => { st.i = (st.i + d + SONGS.length) % SONGS.length; st.at = 0; };
    keep();
    return {
        /** { n (its cover's number), title, artist, album, total, elapsed (s), play }, or null: none */
        now() {
            const t = Date.now(), dt = Math.min(1, (t - last) / 1000); last = t;
            if (!st.on) return null;
            if (st.play && Pwr.s !== 'parked') st.at += dt;
            if (st.at >= SONGS[st.i].total) { go(1); keep(); }
            return Object.assign({ n: st.i + 1, elapsed: Math.floor(st.at), play: !!st.play }, SONGS[st.i]);
        },
        cmd(op) {
            if (op === 'play') { st.on = true; st.play = true; } else if (op === 'pause') { st.on = true; st.play = false; } else if (op === 'off') st.on = false;
            else if (op === 'next' || op === 'prev') { st.on = true; go(op === 'next' ? 1 : -1); } else return;
            keep();
        },
    };
})();
/** what each app gets: the panel's values and what follows from them */
function vehOut() {
    const v = Veh.v, P = v.tyreP, T = v.tyreT, kind = kindNow(), K = KINDS[kind];
    const o = Object.assign({}, v, {
        pwr: Pwr.s, song: Pwr.s === 'parked' ? null : Music.now(), engineOn: v.rpm > 300, boostTarget: Math.max(0, v.boostActual + 0.05), battMin: v.battTemp - 1, battMax: v.battTemp + 1,
        indicator: Veh.extra.indicator, night: !!Veh.extra.night, vtype: kind, typeEngine: K.typeEngine,
        limit: Veh.extra.limit | 0, assist: Veh.extra.assist | 0,
        assistGap: Veh.extra.assistGap,
        odo: Veh.extra.odo, trip: Veh.extra.trip, tripMin: Veh.extra.tripMin,
        // (1.31.0) the knock test (the engine unit's knock retard, degrees, and its flag) and the turn signal's beat start
        knock: knockNow(), indAt: Veh.indAt || 0,
        keys: Veh.keys, wheelHeat: !!Veh.extra.wheelHeat, mMode: Veh.extra.mMode || 'road',     // (1.34.0)
        amb: ambOut(),                                                      // (1.32.0) the ambient light
        // (AUTO H on the console: on, and holding the car while it stands - demo/preload.js sends it as the car's StandStillFunction)
        autoHold: (Veh.extra.tt || {}).autoH ? (v.speed < 1 ? 2 : 1) : 0,
        // (1.16.0) what the front camera sees now (demo/adas.js): demo/preload.js sends it as the camera's events
        rpClock: Rp.on ? rpSpeed() : 1,                                    // (1.45.0) how fast the log's time goes
        rp: Rp.on && Rp.s ? Object.assign({ t: Rp.t, warm: !!Rp.warm }, Rp.s.drawn) : null,                       // (1.44.0)
        park: parkNow(), adas: Veh.world || ADAS.world(Veh.extra.adas, Date.now()),
        tyres: { p: { FL: P - 0.02, FR: P, RL: P + 0.1, RR: P + 0.08 }, t: { FL: T - 1, FR: T, RL: T + 2, RR: T + 1 } },
    });
    // (no drive battery on a petrol, diesel or M car: none of its values)
    if (!K.ev) ['soc', 'kw', 'battTemp', 'battMin', 'battMax', 'erange'].forEach((k) => { delete o[k]; });
    if (kind === 'diesel') delete o.timing;
    return o;
}
/* ---------------- (1.32.0) the ambient light, as Ambient config drives it ----------------
   Two ways, as on the car (apps/ambient_config): BMW's own colour slots (ComfortFunctionIuK ambientLightInteriorColour,
   1..12: demo/preload.js takes the set and sends {t:'amb', k:'slot'}; the status goes back to every app once a second),
   and any colour on each LED module through the body controller's two LIN buses (UDS 2E DA5E / E3D1 to BDC 0x40:
   demo/preload.js answers for the BDC and sends {t:'amb', k:'lin'}). A module shows its colour for the seconds asked,
   then the car's own colour again; off gives the car's colour at once. The lights: a G20's 19, as the app's lin.js has
   them (bus, NAD, location). Which colour a slot is depends on the car: these are the demo's. */
const AMB_SLOTS = 12;
const AMB_SLOT_RGB = [null, [255, 138, 61], [255, 74, 61], [255, 206, 74], [245, 245, 240], [64, 140, 255], [96, 220, 255],
    [90, 240, 170], [118, 226, 82], [170, 110, 255], [255, 100, 200], [214, 160, 100], [168, 180, 200]];
const AMB_LIGHTS = [[0, 1, 0x0f], [0, 2, 0x0e], [0, 3, 0x0c], [0, 4, 0x12], [0, 5, 0x22], [0, 6, 0x10], [0, 7, 0x04],
    [1, 1, 0x15], [1, 2, 0x17], [1, 3, 0x13], [1, 4, 0x01], [1, 5, 0x03], [1, 6, 0x08], [1, 7, 0x07], [1, 8, 0x05], [1, 9, 0x0b],
    [1, 10, 0x21], [1, 11, 0x09], [1, 12, 0x02]];
const Amb = {};                // 'bus:nad' -> { rgb, bright, until }: what Ambient config put on the module
let ambWrites = 0;
function onAmbient(m) {
    if (m.k === 'slot') {
        const n = Number(m.v);
        if (!Number.isInteger(n) || n < 1 || n > AMB_SLOTS) return;
        if (n !== Veh.extra.ambSlot) appLog('info', 'demo: ambient colour ' + n + ' (set by an app, as in BMW\'s menu)');
        Veh.extra.ambSlot = n;
    } else if (m.k === 'lin') {
        const bus = m.bus, nad = m.nad | 0, now = Date.now();
        if (bus !== 0 && bus !== 1) return;
        ambWrites++;
        AMB_LIGHTS.filter((l) => l[0] === bus && (nad === 0 || l[1] === nad)).forEach(([b, n]) => {
            const k = b + ':' + n, was = Amb[k] && Amb[k].until > now ? Amb[k].rgb : AMB_SLOT_RGB[Veh.extra.ambSlot || 1];
            if (!m.on) { delete Amb[k]; return; }
            const rgb = [0, 1, 2].map((i) => (m.rgb[i] === 0xff ? was[i] : Math.max(0, Math.min(254, m.rgb[i] | 0))));   // (FF: no change)
            Amb[k] = { rgb, bright: Math.max(0, Math.min(100, m.bright | 0)), until: now + Math.max(1, Math.min(254, m.secs | 0)) * 1000 };
        });
    } else return;
    toPages(vehMsg());
}
function ambOut() {
    const now = Date.now(), slot = Veh.extra.ambSlot || 1, car = AMB_SLOT_RGB[slot];
    let ours = 0;
    const lights = AMB_LIGHTS.map(([bus, nad, loc]) => {
        const o = Amb[bus + ':' + nad], on = !!(o && o.until > now);
        if (on) ours++;
        return { bus, nad, loc, rgb: on ? o.rgb : car, bright: on ? o.bright : 100, ours: on };
    });
    return { slot, ours, writes: ambWrites, lights };
}

/* (1.33.0) AK Blind Spot's side camera on the cluster: what the demo's video program (demo/preload.js) shows now, the
   page draws it in the map's place (web/mapview.js); gone when the app stops renewing it */
let Side = null;
function onSidecam(m) {
    const was = !!Side;
    Side = m.show && (m.show.camera === 'left' || m.show.camera === 'right') ? { show: m.show, at: Date.now() } : null;
    if (!!Side !== was) appLog('info', 'demo: side camera ' + (Side ? Side.show.camera + ' on the cluster (AK Blind Spot)' : 'off the cluster'));
    toPages(vehMsg());
}
const sideNow = () => (Side && Date.now() - Side.at < 3000 ? Side.show : null);

/** (1.31.0) the knock test: 3 degrees retarded and the flag for a second, 1.5 the next, then none */
function knockNow() {
    const t = Date.now() - (Veh.knockAt || 0);
    return t < 1000 ? { retard: 3, flag: 1 } : t < 2000 ? { retard: 1.5, flag: 0 } : { retard: 0, flag: 0 };
}
const vehMsg = () => ({ t: 'veh', rp: rpNow(), pwr: Pwr.s, music: Music.now(), nav: Nav.info(), go: goNow(), sidecam: sideNow(), keys: Veh.keys, indAt: Veh.indAt || 0, knock: knockNow(), amb: Object.assign(ambOut(), { palette: AMB_SLOT_RGB }), tv: TV.on, mode: Veh.mode, v: Veh.v, extra: Veh.extra, phase: Veh.auto.phase, kind: kindNow(), kindFrom: profileEngine ? 'profile' : 'demo', adas: Veh.world || null,
    road: Object.assign({ drive: Drive.info(), route: Route.info(), last: Road.last && Date.now() - Road.last.at < 10000 ? Road.last : null, info: !!INFO_DIR }) });
const children = () => [App.child].concat(Array.from(Bg.values()).map((b) => b.child)).filter((c) => c && c.connected);
/** the car's own signals, as kit/tools/hu-stub.js feeds them (its "manual" signals: raw values, 20 a second): the apps
 *  see a live car, not their demo drive (the setting "demo" goes to Auto there) */
function sigOf() {
    const v = Veh.v, st = String(v.stage || 'P');
    return { rpm: v.rpm, speed: v.speed, coolant: v.coolant, oil: v.oil, gLong: v.gLong, gLat: v.gLat, torque: v.torque,
        gear: /^[DSM]$/.test(st) ? 'D' + Math.max(1, Math.min(9, v.gear | 0 || 1)) : st === 'R' ? 'R' : st === 'N' ? 'N' : 'P' };
}
function vehSendTo(ch) { if (ch && ch.connected) { try { ch.send({ t: 'veh', v: vehOut() }); ch.send({ t: 'sig', mode: 'manual', v: sigOf() }); } catch (e) { /* gone */ } } }
function vehSend() { const m = { t: 'veh', v: vehOut() }, g = { t: 'sig', mode: 'manual', v: sigOf() }; children().forEach((c) => { try { c.send(m); c.send(g); } catch (e) { /* gone */ } }); }
/* ---------------- (1.39.0) AK HUD Info's departure alerts, tried with one press ----------------
   Its go_alert.js speaks once a stop: so the car first rolls (10 km/h), stands in D, and then the car ahead moves off from
   7 m, or the light turns from red to green with nobody ahead. The car, its speed and the road as they were come back after. */
let Go = null;          // { kind, at, keep: { mode, v, adas } }
const GO_ROLL = 1.2, GO_LEAD = 5, GO_GREEN = 6.2, GO_END = 11, GO_Z = 9;
function goStart(kind) {
    goEnd();
    if (kind !== 'lead' && kind !== 'light') return;
    if (Pwr.s !== 'on') pwrNow();
    Go = { kind, at: Date.now(), keep: { mode: Veh.mode, v: Object.assign({}, Veh.v), adas: Veh.extra.adas } };
    Veh.mode = 'manual';
    Object.assign(Veh.v, { stage: 'D', gear: 1, speed: 10, rpm: 1100, pedal: 0, gLong: 0, gLat: 0 });
    Veh.extra.adas = ADAS.clean({ mode: 'manual', light: kind === 'light' ? 'red' : 'none', objs: kind === 'lead' ? [{ id: 1, type: 'sedan', lat: 0, z: GO_Z, move: 'same' }] : [] });
    appLog('info', 'demo: departure alert test: ' + (kind === 'lead' ? 'the car ahead moves off' : 'the light turns green'));
}
function goStep(now) {
    if (!Go) return;
    const t = (now - Go.at) / 1000;
    if (t >= GO_END) { goEnd(); return; }
    if (t >= GO_ROLL) { Veh.v.speed = 0; Veh.v.rpm = 750; }
    if (Go.kind === 'lead') { const x = Math.max(0, Math.min(1, (t - GO_LEAD) / 3)); if (Veh.extra.adas.objs[0]) Veh.extra.adas.objs[0].z = GO_Z + 20 * x * x; }
    else if (t >= GO_GREEN) Veh.extra.adas.light = 'green';
}
function goEnd() {
    rpHold();
    if (!Go) return;
    const k = Go.keep;
    Go = null;
    Veh.mode = k.mode; Object.assign(Veh.v, k.v); Veh.extra.adas = k.adas;
    if (Veh.mode === 'auto') Veh.auto = { phase: 'idle', t: 0 };
    vehSend(); toPages(vehMsg());
}
/** The test under way, for the panel: { kind, step: roll | wait | go }, or null. */
const goNow = () => { if (!Go) return null; const t = (Date.now() - Go.at) / 1000; return { kind: Go.kind, step: t < GO_ROLL ? 'roll' : t < (Go.kind === 'lead' ? GO_LEAD : GO_GREEN) ? 'wait' : 'go' }; };
/** An app asked the car's gong player for a sound: the page's beep (the car's own sounds are not here). */
function onGong(m) {
    const type = /^[A-Z0-9_]{1,24}$/.test(m.type) ? m.type : '?';
    appLog('info', 'demo: gong ' + type + ' (a beep on the page, not the car\'s sound)');
    toPages({ t: 'gong', type });
}
/** AK Cluster on the cluster, a round theme at its ADAS page (its pages.js says which it is), BC turning the pages on from it. */
function adasPage() {
    const L = 'akakingj_cluster_layouts';
    let s = {}, P = null;
    try { s = JSON.parse(fs.readFileSync(path.join(dataDir(L), 'settings.json'), 'utf8')) || {}; } catch (e) { /* the defaults */ }
    try { P = require(path.join(REG[L].dir, 'pages.js')); } catch (e) { /* not here: the numbers below */ }
    const pageOf = (id) => { try { return P.pagesOf(id).find((p) => P.kindOf(id, p) === 'drive') || 0; } catch (e) { return { analog_sport: 3, id6m: 3, classic: 3, ko1: 3, ko2: 3, twin_cowl: 3, jdm2: 4 }[id] || 0; } };
    const id = pageOf(s.layout) ? s.layout : 'analog_sport', page = pageOf(id);
    if (s.layout !== id) setIn(L, 'layout', id);
    const by = s.pagesBy && s.pagesBy[id];
    if (by && Array.isArray(by.off) && by.off.includes(page)) setIn(L, 'pagesBy', Object.assign({}, s.pagesBy, { [id]: Object.assign({}, by, { off: by.off.filter((p) => p !== page) }) }));
    [['centre', 'info'], ['adasLive', 'on'], ['bcShort', 'pages'], ['pageNow', Object.assign({}, s.pageNow, { [id]: page })], ['show', 'on']].forEach(([k, v]) => setIn(L, k, v));
    appLog('info', 'demo: AK Cluster: ' + id + ' at its ADAS page (' + page + ')');
}
function childUp(id) { const c = App.childId === id && App.child ? App.child : (Bg.get(id) || {}).child; return !!(c && c.connected); }
/** (1.43.0) AK Cluster ADAS (the app) on the cluster, with all it draws: the automatic scene, the lanes, the steering assist. */
function adasApp() {
    const A = 'akakingj_cluster_adas';
    if (!REG[A]) { appLog('warn', 'demo: AK Cluster ADAS\'s repository is not here (demo_repos.txt: adas=)'); return; }
    goEnd();
    if (Pwr.s !== 'on') pwrNow();
    adasUp();
    [{ op: 'mode', v: 'auto' }, { op: 'lanes', v: 'straight' }, { op: 'stw', v: 'green' }].forEach((m) => { Veh.extra.adas = ADAS.apply(Veh.extra.adas, m); });
    toPages(vehMsg());
    appLog('info', 'demo: AK Cluster ADAS on the cluster, the automatic scene, straight lanes, the steering assist green');
}
/** AK Cluster ADAS shown on the cluster, and its page on the centre display */
function adasUp() {
    const A = 'akakingj_cluster_adas';
    setIn(A, 'show', 'on');
    if (appId !== A) { appId = A; App.openNext = true; build(); }
    // an app just starting takes the cluster over from another only by a change while it runs: said again once it is up
    if (!childUp(A)) { let n = 0; const iv = setInterval(() => { if (childUp(A)) { clearInterval(iv); setTimeout(() => setIn(A, 'show', 'on'), 1500); } else if (++n > 60) clearInterval(iv); }, 500); }
}
/* ---------------- (1.44.0) the drive log's player ----------------
   A log file of AK Cluster ADAS opened in the page is driven again: its speed, its way, the lines, the light, the signs and
   the cruise control go to every app as the car's own signals, and the app draws the road anew. What the demo's car was
   doing comes back when the replay is closed, or when something else takes the car. The file is kept in memory only. */
const Rp = { D: null, name: '', t: 0, rate: 1, play: false, on: false, cmp: true, s: null, keep: null, n: 0, was: null, signAt: 0, signs: '', warm: null, last: 0, now: null, ab: { a: null, b: null, on: false } };
// the signs by the names the app's log has them under (its road_signs.js artOf)
const RP_SIGN = { children: 'DS_CHILDREN', give_way: 'GIVE_WAY', no_stopping: 'NO_STANDING_ANYTIME', no_entry: 'NO_ENTRY', bump: 'DS_ONE_BUMP', crossing: 'DS_PEDESTRIAN_CROSSING', road_works: 'DS_ROAD_WORKS', stop: 'STOP_SIGN',
    speed_hump: 'DS_ONE_BUMP', crosswalk: 'DS_PEDESTRIAN_CROSSING', crossroad: 'DS_CROSS_ROAD', curve_left: 'DS_BEND_LEFT', curve_right: 'DS_BEND_RIGHT', double_bend_left: 'DS_DOUBLE_BEND_LEFT_FIRST', junction_left: 'DS_ROAD_FROM_LEFT__DEGREE',
    junction_right: 'DS_ROAD_FROM_RIGHT__DEGREE', narrow_both: 'DS_ROAD_NARROW_BOTH_SIDES', traffic_lights: 'DS_TRAFFIC_LIGHT', slippery: 'DS_SPLIPPERY_ROAD', wild_animal: 'DS_ANIMAL_CROSSING', downhill: 'DS_RIGHT_DOWNWARDS', uphill: 'DS_RIGHT_UPWARDS',
    railway: 'DS_TRAIN_CROSS', two_way: 'DS_TWO_WAY_TRAFFIC', bicycle: 'DS_BYCICLE_CROSSING', riverside: 'DS_RIVER_BANK', priority_road: 'DS_CROSS_ROAD_SMALL_ROAD', aircraft: 'DS_LOW_FLYING_AIRCRAFT', no_cars: 'VEHICLES_PROHIBITED',
    no_through: 'ALL_VEHICLES_PROHIBITED', roundabout: 'ROUNDABOUT_SIGN', no_passing: 'NO_PASSING_SIGN' };
/* (@V) a jump starts WARM_S before the moment asked for and runs there WARM_X as fast: the app works its road out of the seconds
   before, and what it still had of another moment is gone by then. How fast the log's time goes now: 0 paused */
const WARM_S = 5, WARM_X = 4;
const rpSpeed = () => (!Rp.on || !Rp.play ? 0 : Rp.warm ? WARM_X : Rp.rate);
const rpNow = () => (Rp.D ? { at: Math.round((Rp.warm ? Rp.warm.to : Rp.t) * 10) / 10, play: Rp.warm ? Rp.warm.play : Rp.play, warm: !!Rp.warm, rate: Rp.rate, cmp: Rp.cmp, on: Rp.on, ab: Rp.ab, now: Rp.now } : null);
function rpSeek(at, play) {
    rpTake();
    at = Math.max(0, Math.min(Rp.D.dur, at));
    Rp.warm = { to: at, play }; Rp.t = at - WARM_S; Rp.play = true;
    Rp.was = null; Rp.cross = null; Rp.signs = ''; Veh.v.gLong = 0;
    sendSigns([], true);
}
const rpChild = () => { const id = 'akakingj_cluster_adas', b = Bg.get(id); return App.childId === id && App.child ? App.child : b && b.child; };
function rpTake() {
    if (Rp.on) return;
    goEnd();
    if (Pwr.s !== 'on') pwrNow();
    const x = Veh.extra;
    Rp.keep = { mode: Veh.mode, v: Object.assign({}, Veh.v), x: { indicator: x.indicator, limit: x.limit, assist: x.assist, assistGap: x.assistGap } };
    Rp.on = true; Rp.was = null; Rp.signs = ''; Rp.last = 0;
    adasUp();
}
/** the demo's own car again; the log stays open */
function rpHold() {
    if (!Rp.on) return;
    const k = Rp.keep;
    Rp.on = Rp.play = false; Rp.s = Rp.now = Rp.keep = Rp.warm = null;
    sendSigns([], true);
    Veh.mode = k.mode; Object.assign(Veh.v, k.v); Object.assign(Veh.extra, k.x);
    if (Veh.mode === 'auto') Veh.auto = { phase: 'idle', t: 0 };
}
function rpCmd(ws, m) {
    if (m.op === 'load') {
        let D;
        try { D = REPLAY.parse(m.text); } catch (e) { ws.send({ t: 'rpInfo', error: e.message }); return; }
        if (!REG.akakingj_cluster_adas) { ws.send({ t: 'rpInfo', error: 'AK Cluster ADAS 앱이 없어 재생할 수 없습니다.' }); return; }
        rpHold();
        Object.assign(Rp, { D, name: String(m.name || '').slice(0, 80), t: 0, rate: 1, ab: { a: null, b: null, on: false } });
        rpSeek(0, true);
        toPages(rpInfo());
        appLog('info', 'demo: a drive log opened, ' + Math.round(D.dur) + ' s');
    } else if (!Rp.D) return;
    else if (m.op === 'play') { if (Rp.warm) Rp.warm.play = true; else if (Rp.t >= Rp.D.dur) rpSeek(0, true); else if (!Rp.on) rpSeek(Rp.t, true); else Rp.play = true; }
    else if (m.op === 'pause') { if (Rp.warm) Rp.warm.play = false; else Rp.play = false; }
    else if (m.op === 'seek' && isFinite(Number(m.at))) rpSeek(Number(m.at), m.play === true || (Rp.warm ? Rp.warm.play : Rp.play));
    else if (m.op === 'rate' && [0.5, 1, 2, 4].indexOf(m.v) >= 0) Rp.rate = m.v;
    else if (m.op === 'cmp') Rp.cmp = m.v === true;
    // (1.45.0) a stretch driven again and again, from A to B; asked for with no points: five seconds each way
    else if (m.op === 'ab') {
        const q = Rp.ab, at = Rp.warm ? Rp.warm.to : Rp.t, D = Rp.D.dur;
        if (m.set === 'a') { q.a = at; if (q.b !== null && q.b < q.a + 1) q.b = null; } else if (m.set === 'b') { q.b = at; if (q.a !== null && q.a > q.b - 1) q.a = null; }
        else if (m.set === 'off') Rp.ab = { a: null, b: null, on: false };
        else if (m.set === 'loop') { if (q.on) q.on = false; else { if (q.a === null) q.a = Math.max(0, (q.b === null ? at : q.b) - 5); if (q.b === null) q.b = Math.min(D, Math.max(at, q.a) + 5); if (q.b - q.a < 1) q.a = Math.max(0, q.b - 5); q.on = true; rpSeek(q.a, true); } }
        if (q.a === null || q.b === null) q.on = false;
    }
    else if (m.op === 'close') { rpHold(); Rp.D = null; toPages(rpInfo()); }
    toPages(vehMsg());
}
const rpInfo = () => ({ t: 'rpInfo', name: Rp.name, info: Rp.D ? REPLAY.info(Rp.D) : null });
function rpStep(now) {
    if (!Rp.on) return;
    const dt = Rp.last ? Math.min(0.2, (now - Rp.last) / 1000) : 0, by = rpSpeed();
    Rp.last = now;
    Rp.t += dt * by;
    if (Rp.warm) { if (Rp.t >= Rp.warm.to) { Rp.t = Rp.warm.to; Rp.play = Rp.warm.play; Rp.warm = null; } } else if (Rp.play && Rp.ab.on && Rp.t >= Rp.ab.b && Rp.t - dt * by < Rp.ab.b + 0.5) rpSeek(Rp.ab.a, true);
    else if (Rp.play && Rp.t >= Rp.D.dur) { Rp.t = Rp.D.dur; Rp.play = false; }
    const s = Rp.s = REPLAY.sample(Rp.D, Rp.t), still = !by, d = Veh.v, kmh = s.v, was = Rp.was;
    // (the log of an app without them: the gear and the rpm an easy drive has at that speed)
    let g = s.gear, rpm = s.rpm;
    if (!(g >= 1)) { g = 1; while (g < 8 && kmh / KMH_PER_1000[g + 1] * 1000 > 1350) g++; }
    const rpmWas = typeof rpm === 'number';                      // (1.45.0: a 0 in the log is an engine standing, not a missing one)
    if (!rpmWas) rpm = Math.max(800, kmh / KMH_PER_1000[g] * 1000);
    const acc = was && !still && now > was.at ? Math.max(-9, Math.min(9, (kmh - was.v) / 3.6 / ((now - was.at) / 1000 * by))) / 9.81 : 0;
    Veh.mode = 'manual';
    Object.assign(d, { stage: 'D', gear: g, speed: kmh, rpm: Math.round(rpm), yaw: s.yaw, steer: Math.round(s.st * 10) / 10, gLat: Math.round(kmh / 3.6 * s.yaw / 57.3 / 9.81 * 100) / 100, gLong: still ? d.gLong : Math.round((d.gLong * 0.8 + acc * 0.2) * 1000) / 1000 });
    Rp.was = { v: kmh, at: now };
    const x = Veh.extra, c = s.cruise, ind = s.left ? 'left' : s.right ? 'right' : 'off';
    if (x.indicator !== ind) { x.indicator = ind; Veh.indAt = ind === 'off' ? 0 : now; }
    x.limit = 0; x.assist = c && c.on ? c.set : 0; if (c && c.on) x.assistGap = Math.max(1, Math.min(4, c.bars));
    if (s.crossed && s.crossed !== Rp.cross) Rp.n++;
    Rp.cross = s.crossed;
    const L = s.lines, li = s.light;
    const objs = s.cars.map((o) => ({ id: o.id, type: o.type, lat: -o.y, z: o.x, y: Math.round(o.y * 100) / 100, move: o.move, tube: Math.abs(o.y - s.c * o.x * o.x / 2) < 1.75 ? 'ego' : o.y > 0 ? 'left' : 'right', cut: null }));
    Veh.world = { objs, light: li ? li.colour : 'none', arrow: !!(li && li.arrow), lead: objs.some((o) => o.id === s.lead) ? s.lead : null, stw: c && c.on && /^(green|yellow|red)$/.test(c.wheel) ? c.wheel : 'off',
        lightX: li ? Math.min(252, Math.round(li.m / 0.5)) : undefined, lightId: li ? li.id : undefined,
        lanes: L.length ? { mode: 'log', log: true, c: s.c, dc: s.dc, head: s.head, range: s.range || 30, p: 0, bounds: L.map((q) => q.y), kinds: L.map((q) => q.type), yellow: L.map((q) => q.yellow), n: Rp.n, dir: s.crossed, width: s.width || 3.2 } : null };
    // (the signs: in place of those before as the log has them, none when it has none - 1.45.0 -, and every 2 s while they stand)
    const key = s.signs.join(), other = key !== Rp.signs;
    if (other || (key && now - Rp.signAt > 2000)) { const q = s.signs.map((n) => RP_SIGN[n]).filter((n) => n && ROAD.TYPES.indexOf(n) >= 0); sendSigns(q.slice(0, 3).map((type) => ({ type, side: 'right', x: 30 })), other); Rp.signAt = now; }
    Rp.signs = key;
    // (1.45.0) this moment's figures for the page: how: 'log' as recorded, 'est' worked out from others, 'none' not in this log
    const how = (x) => (x ? 'log' : 'est');
    Rp.now = { v: kmh, rpm: Math.round(rpm), rpmHow: how(rpmWas), gear: g, gearHow: how(s.gear >= 1), st: Math.round(s.st), stHow: how(Rp.D.wheel), cruise: c ? { on: c.on, set: c.set, bars: c.bars, wheel: c.wheel } : null, cars: Rp.D.hasCars ? s.cars.length : null,
        lead: (s.cars.find((o) => o.id === s.lead) || {}).x || null, lines: L.length, range: s.seen ? Math.round(s.range) : null, light: li ? { colour: li.colour, arrow: li.arrow, m: Math.round(li.m) } : null, signs: s.signs, guide: s.guide, ind, step: s.step };
}
/* (1.45.0) faster than the clock: as many steps, and as many looks of the camera for AK Cluster ADAS, in a second of the log as at 1x */
(function rpFast() {
    const by = rpSpeed();
    if (by > 1) { rpStep(Date.now()); vehSendTo(rpChild()); }
    setTimeout(rpFast, by > 1 ? 50 / by : 50).unref();
})();
/* (1.43.0) the traffic light comes nearer as the car drives: its distance (m) goes down by the speed; passed, the next one
   (another ID) is LIGHT_GAP m on. Standing, it stays. The camera sees it from 120 m (0.5 m a unit, 255 none). In the
   automatic scene a light the moving car is about to pass is green. The departure tests' light: 30 m, as it was. */
const LIGHT_GAP = { auto: 250, manual: 130 }, LIGHT_SEEN = 120;
const Light = { d: 60, id: 4, key: '' };
function lightStep(w, dt) {
    if (!w || w.light === 'none' || Go) { if (!Go && w) Light.key = ''; return w; }
    const mode = Veh.extra.adas.mode, v = Math.max(0, Number(Veh.v.speed) || 0) / 3.6 * (Veh.v.stage === 'R' ? -1 : 1);
    if (Light.key !== mode) { Light.key = mode; Light.d = 60; }
    Light.d = Math.min(LIGHT_GAP.auto, Light.d - v * dt);
    if (Light.d < 2) { Light.d = LIGHT_GAP[mode] || LIGHT_GAP.auto; Light.id = Light.id >= 60 ? 4 : Light.id + 1; }
    if (Light.d > LIGHT_SEEN) return Object.assign({}, w, { light: 'none', arrow: false });
    return Object.assign({}, w, { light: mode === 'auto' && v > 1.5 && Light.d < 45 ? 'green' : w.light, lightX: Math.round(Light.d / 0.5), lightId: Light.id });
}
/* (1.43.0) in reverse: a wall behind, nearer on the left, and a post at the front right corner. It comes nearer with the car's
   speed, down to 25 cm; standing in R it goes slowly nearer and off again, so the whole range is seen without driving */
const Park = { on: false, d: 180, t: 0 };
function parkStep(dt) {
    const on = Veh.v.stage === 'R' && Pwr.s === 'on';
    if (on && !Park.on) { Park.d = 180; Park.t = 0; }
    Park.on = on;
    if (!on) return;
    const v = Math.max(0, Number(Veh.v.speed) || 0);
    if (v > 0) { Park.d = Math.max(25, Park.d - v / 3.6 * 100 * dt); return; }
    Park.t += dt;
    if (Park.t > 1) Park.d = 105 + 75 * Math.cos((Park.t - 1) * 2 * Math.PI / 14);
}
function parkNow() {
    if (!Park.on) return null;
    const cm = (x) => { const n = Math.round(x); return n > 150 ? 253 : Math.max(20, n); };
    return { rear: [24, 12, 5, 0, 52, 38, 24, 12].map((x) => cm(Park.d + x)), front: [253, 253, 253, 253, 70, 95, 253, 253] };
}
// The following adjustment is a visual demonstration, not an ACC physics or safety model.
// The simulator's actual vehicle speed remains independently controlled.
let demoGapTrack = null;
function demoAccWorld(w, dt) {
    const level = Math.max(1, Math.min(4, Number(Veh.extra.assistGap) || 2));
    const actualSpeed = Math.max(0, Number(Veh.v.speed) || 0);
    const target = Math.round(Math.max(7, Math.min(85, 5 + actualSpeed / 3.6 * [1, 1.4, 1.8, 2.2][level - 1])) * 10) / 10;
    const lead = w && w.lead != null && w.objs.find(o => o.id === w.lead);
    let measured = lead ? lead.z : null;
    if (lead && !Go && Veh.extra.assist > 0 && Veh.extra.assistGapControl) {
        // Keep the selected lead ahead of the ego vehicle and in front of any other same-lane vehicle.
        const next = w.objs.filter(o => o.id !== lead.id && o.tube === 'ego' && o.z > lead.z && /sedan|truck|bike/.test(o.type)).sort((a,b) => a.z - b.z)[0];
        const limited = Math.max(2, Math.min(target, next ? next.z - 3 : 85));
        const previous = demoGapTrack && demoGapTrack.id === lead.id ? demoGapTrack.z : lead.z;
        const delta = Math.max(-18 * dt, Math.min(18 * dt, limited - previous));
        const z = Math.round(Math.max(2, previous + delta) * 100) / 100;
        demoGapTrack = { id: lead.id, z };
        const L = w.lanes;
        const y = Math.round((-lead.lat - (L ? L.p : 0) + (L ? L.c * z * z / 2 : 0)) * 100) / 100;
        w = Object.assign({}, w, { objs: w.objs.map(o => o.id === lead.id ? Object.assign({}, o, { z, y }) : o) });
        measured = z;
    } else demoGapTrack = null;
    return Object.assign({}, w, { demoAccGap: { level, target, measured } });
}
// Normalize older saved simulator state; no data from a real car is used.
if (!Number.isInteger(Veh.extra.assistGap) || Veh.extra.assistGap < 1 || Veh.extra.assistGap > 4) Veh.extra.assistGap = 2;
if (!Number.isInteger(Veh.extra.assistResume) || Veh.extra.assistResume < 30 || Veh.extra.assistResume > 210) Veh.extra.assistResume = 60;
if (Veh.extra.assist > 0 && Veh.extra.assist <= 210) Veh.extra.assistResume = Veh.extra.assist;
let vehLast = Date.now(), vehPage = 0, vehSaved = '';
setInterval(() => {
    const now = Date.now(), dt = Math.min(0.2, (now - vehLast) / 1000);
    vehLast = now;
    if (now - (readProfile.at || 0) > 1000) { readProfile.at = now; readProfile(); }
    pwrStep(now);
    if (Veh.mode === 'auto') stepAuto(dt);
    goStep(now);
    if (!Rp.on) Veh.world = lightStep(demoAccWorld(ADAS.world(Veh.extra.adas, now), dt), dt);
    parkStep(dt);
    roadStep(dt, now);
    if (!(rpSpeed() > 1)) rpStep(now);
    vehSend();
    if (pages.size && now - vehPage >= 100) { vehPage = now; toPages(vehMsg()); }
    const keep = JSON.stringify({ mode: Veh.mode, v: Veh.mode === 'manual' ? Veh.v : undefined, extra: Veh.extra });
    if (!Go && !Rp.on && keep !== vehSaved) { vehSaved = keep; try { fs.writeFileSync(path.join(DATA, 'car.json'), keep); } catch (e) { /* not kept */ } }
}, 50).unref();
/** the Waze map's place (Cluster Info reads waze-on-cluster's status.json to put its panel on the map) */
function writeWaze() {
    const w = Veh.extra.waze, pct = Number(Veh.extra.hudPct) || 70;
    const s = { state: w === 'cluster' ? 'showing' : 'hidden', target: 'map', cluster: w === 'cluster' ? 1 : 0, hud: w === 'hud' ? 1 : 0,
        hud_state: w === 'hud' ? 'showing' : 'hidden', hud_width_pct: pct, hud_x: 0, hud_y: 0 };
    try { fs.writeFileSync(path.join(SHM, 'run', 'waze-on-cluster', 'status.json'), JSON.stringify(s)); } catch (e) { /* the panel goes */ }
}

/* ---------------- the cluster: each app's layers (demo/preload.js), to the page ---------------- */
const Cl = new Map();          // id -> { layers, px: Map(key -> { rev, px }) }
const FS = {};                 // a shader's id -> its GLSL
function onCluster(id, ch, m) {
    if (Owner.get(id) !== ch) return;                 // (a process on its way out)
    const fsNew = m.fsNew || {};
    Object.assign(FS, fsNew);
    let st = Cl.get(id);
    if (!st) { st = { layers: [], px: new Map() }; Cl.set(id, st); }
    const layers = m.layers || [], keys = new Set();
    layers.forEach((L) => { keys.add(L.k); if (L.px) st.px.set(L.k, { rev: L.rev, px: L.px }); });
    st.px.forEach((v, k) => { if (!keys.has(k)) st.px.delete(k); });
    st.layers = layers.map((L) => { if (!L.px) return L; const o = Object.assign({}, L); delete o.px; return o; });
    toPages({ t: 'cluster', app: id, layers, fsNew });
    // (1.22.0) the map's window an app hosts the map in (preload.js), for the page's map place
    const mh = m.mapHost && m.mapHost.w > 0 ? m.mapHost : null;
    if (JSON.stringify(mh) !== JSON.stringify(MapHosts.get(id) || null)) { if (mh) MapHosts.set(id, mh); else MapHosts.delete(id); readMapWin(); }
}
/** the layout's map window (AK Cluster' map_window.js writes it for Waze on cluster while the layout shows the map): the
 *  page draws the map's place there, over the layout; none while a layout covers the map */
let mapWin = null, mapWinSent = 'x';
const MapHosts = new Map();    // (1.22.0) an app -> the window it hosts the map in (Layouts 0.60 and later: no file)
function readMapWin() {
    let r = null;
    try {
        const f = path.join(SHM, 'cluster-info', 'map_window.txt'), st = fs.statSync(f);
        const m = /^panel (\d+) (\d+) (\d+) (\d+)/.exec(fs.readFileSync(f, 'utf8'));
        if (m && Date.now() - st.mtimeMs < 3500) r = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
    } catch (e) { /* none */ }
    if (!r) for (const h of MapHosts.values()) { r = h; break; }
    mapWin = r;
    const j = JSON.stringify(r);
    if (j !== mapWinSent) { mapWinSent = j; toPages({ t: 'mapwin', r }); }
}
setInterval(readMapWin, 500).unref();
function clusterGone(id) { if (MapHosts.delete(id)) readMapWin(); if (Cl.delete(id)) toPages({ t: 'cluster', app: id, layers: [], fsNew: {} }); }
function clusterReplay(ws) {
    ws.send({ t: 'cluster-reset', fs: FS });
    ws.send({ t: 'mapwin', r: mapWin });
    Cl.forEach((st, id) => ws.send({ t: 'cluster', app: id, fsNew: {}, layers: st.layers.map((L) => { const p = st.px.get(L.k); return p ? Object.assign({}, L, { px: p.px, rev: p.rev }) : L; }) }));
}

/* ---------------- live reload: a save under apps/ or a kit rebuilds the apps it touches ---------------- */
let watchers = [];
/** a file app.json's assets name (the build downloads it into the app's folder) */
function assetOf(root, id, rel) {
    try {
        const a = JSON.parse(fs.readFileSync(path.join(root, 'apps', id, 'app.json'), 'utf8')).assets;
        const f = rel.split(/[/\\]/).slice(1).join('/');
        return Array.isArray(a) && a.some((x) => x && x.file && (f === x.file || f.indexOf(x.file + '.') === 0));
    } catch (e) { return false; }
}
function watchAll() {
    watchers.forEach((w) => w.close());
    const dirs = [[A, 'apps'], [A, 'kit/runtime'], [B, 'apps'], [B, 'shared'], [B, 'kit/runtime'], [C, 'apps'], [C, 'kit/runtime'], [D, 'apps'], [D, 'shared'], [D, 'kit/runtime'], [S, 'apps'], [S, 'kit/runtime'], [F, 'apps'], [F, 'kit/runtime']].filter(([r]) => r).map(([r, d]) => [r, path.join(r, d)]);
    let t = null, hit = new Set(), rescan = false;
    const kick = (root, dir) => (ev, f) => {
        if (f && /(^|[/\\])\.|~$|\.swp$|\.tmp$/.test(String(f))) return;            // editor temp files
        const rel = String(f || '');
        if (path.basename(dir) === 'apps') {
            const id = rel.split(/[/\\]/)[0];
            if (REG[id] && assetOf(root, id, rel)) return;                        // (a file the build downloads, as Doom's WAD: not a change)
            if (!REG[id] || /app\.json$/.test(rel)) rescan = true;
            if (id) hit.add(id);
        } else listApps().filter((id) => REG[id].root === root).forEach((id) => hit.add(id));
        clearTimeout(t);
        t = setTimeout(() => {
            const ids = Array.from(hit); hit = new Set();
            if (rescan) { rescan = false; scanApps(); toPages(hello()); }
            appLog('info', 'demo: changed: ' + ids.filter((id) => REG[id]).join(', '));
            if (appId && ids.indexOf(appId) >= 0) build();
            ids.filter((id) => Bg.has(id)).forEach((id) => { bgStop(id).then(() => bgSync()); });
        }, 300);
    };
    watchers = dirs.filter(([, d]) => fs.existsSync(d)).map(([root, d]) => {
        let w;
        try { w = fs.watch(d, { recursive: true }, kick(root, d)); } catch (e) { w = fs.watch(d, kick(root, d)); }   // (recursive: macOS, Windows, Linux on Node 20+)
        w.on('error', (e) => appLog('warn', 'demo: watching ' + d + ': ' + e.message));
        return w;
    });
}
// (one build of an app at a time: the background copy and the front one share its folder)
const buildQ = {};
const buildOnce = buildApp;
function queuedBuild(id) { const p = (buildQ[id] || Promise.resolve()).then(() => buildOnce(id)); buildQ[id] = p.catch(() => {}); return p; }

/* ---------------- go ---------------- */
function openBrowser(url) {
    const cmd = process.platform === 'win32' ? 'start "" "' + url + '"' : process.platform === 'darwin' ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
    exec(cmd, () => {});
}
if (process.platform !== 'win32') { [SOCK, TV_SOCK].forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* none */ } }); }
tvServer.listen(TV_SOCK);
let tries = 0;
server.on('listening', () => {
    const url = 'http://127.0.0.1:' + PORT + '/';
    const src = sourcesInfo().map((s) => s.name + (s.missing ? ' (없음)' : ' ' + (s.branch || '') + ' ' + (s.commit || ''))).join(' · ');
    console.log('');
    console.log('MGU demo ' + DEMO_VERSION + '   ' + url);
    console.log('  ' + src);
    console.log('  apps: ' + listApps().length + (B ? '' : '  (no cluster apps repository: --cluster <folder>, optional)') + (PY ? '' : '  (no Python 3: the apps repository\'s apps cannot be built)'));
    console.log('  (close this window or Ctrl+C to stop the demo)');
    writeWaze();
    watchAll();
    bgSync();
    if (OPEN) openBrowser(url);
});
server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && tries++ < 20) { PORT++; setHosts(); server.listen(PORT, '127.0.0.1'); return; }
    console.error('demo: ' + e.message); cleanup(1);
});
daemon.listen(SOCK, () => server.listen(PORT, '127.0.0.1'));
function cleanup(code) {
    watchers.forEach((w) => w.close());
    [App.child].concat(Array.from(Bg.values()).map((b) => b.child)).forEach((ch) => { if (ch) { try { ch.kill('SIGKILL'); } catch (e) { /* gone */ } } });
    if (process.platform !== 'win32') { [SOCK, TV_SOCK].forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* gone */ } }); }
    process.exit(code || 0);
}
process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));
process.on('exit', () => { [App.child].concat(Array.from(Bg.values()).map((b) => b.child)).forEach((ch) => { if (ch) { try { ch.kill('SIGKILL'); } catch (e) { /* gone */ } } }); });
