'use strict';
/**
 * mgu_demo_update.js - the MGU demo's launcher (github.com/akakingj/myapp-demo; mgu_demo.bat runs it): fetches the
 * newest code of the demo itself and of the repositories you chose into src\, then starts the demo. Only Node is
 * needed (git when it is there; otherwise the branch's tarball from GitHub, unpacked with tar, which Windows 10 and
 * later have).
 *
 *   node mgu_demo_update.js [the demo's own options, e.g. --port 8080]
 *
 * The repositories (1.24.0): demo_repos.txt beside mgu_demo.bat - asked for on the first start (Enter: the defaults),
 * changed by editing it, asked again when it is deleted:
 *   apps=owner/name[@branch]      the MGU apps (an idrive7-apps repository; default cauliflowermossgrape/idrive7-apps)
 *   cluster=owner/name[@branch]   the cluster apps (AK Cluster and the like; none: without them)
 *   styles=owner/name[@branch]    AK Cluster Plus's repository (none: without it)
 *   themes=owner/name[@branch]    AK Cluster New's repository (1.36.0; none, or no such line: without it)
 *   store=owner/name[@branch]     AK Cluster Store's repository (1.37.0; none, or no such line: without it)
 *   adas=owner/name[@branch]      AK Cluster ADAS's repository (1.43.1; none, or no such line: without it)
 * owner/name or its https://github.com/ address; no @branch: the repository's default branch. APPS_REPO, CLUSTER_REPO,
 * STYLES_REPO, THEMES_REPO, STORE_REPO, ADAS_REPO (and *_BRANCH) set in mgu_demo.bat win over the file. The demo itself: DEMO_REPO, DEMO_BRANCH (default
 * akakingj/myapp-demo, main).
 *
 * A repository that is already the newest is left as it is; with no internet the code there is used as it is.
 *
 * (1.21.1) A private repository without git: a GitHub token that can read it (a fine-grained one with Contents: read,
 * or a classic one with repo) in github_token.txt beside mgu_demo.bat, one line, or in GITHUB_TOKEN. It goes to
 * api.github.com only (the tarball's redirect carries GitHub's own short-lived link), and is never shown or written.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const readline = require('readline');
const { spawnSync, spawn } = require('child_process');

const HERE = __dirname;
const SRC = path.join(HERE, 'src');
const CONF = path.join(HERE, 'demo_repos.txt');
const say = (s) => console.log(s);
const DEFAULT_APPS = 'cauliflowermossgrape/idrive7-apps';

// (1.21.1) the token: github_token.txt's first line that is not empty or a # note, else GITHUB_TOKEN; '' with neither
const TOKEN = (() => {
    try {
        const t = fs.readFileSync(path.join(HERE, 'github_token.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l && l[0] !== '#');
        if (t) return t;
    } catch (e) { /* no file */ }
    return String(process.env.GITHUB_TOKEN || '').trim();
})();

/** owner/name[@branch] or https://github.com/owner/name(.git)[@branch] -> { repo, branch } (branch '' = the default);
 *  none / off / - / empty -> null; anything else: undefined (not an address) */
function parseRepo(v) {
    let s = String(v == null ? '' : v).trim();
    if (!s || /^(none|off|-|없음)$/i.test(s)) return null;
    let branch = '';
    const at = s.lastIndexOf('@');
    if (at > 0) { branch = s.slice(at + 1).trim(); s = s.slice(0, at).trim(); }
    s = s.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '').replace(/\/tree\/([^/]+)$/, (m, b) => { if (!branch) branch = b; return ''; });
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s) || (branch && !/^[A-Za-z0-9_./-]+$/.test(branch))) return undefined;
    return { repo: s, branch };
}
function readConf() {
    try {
        const o = {};
        fs.readFileSync(CONF, 'utf8').split(/\r?\n/).forEach((l) => { const m = /^\s*(apps|cluster|styles|themes|store|adas)\s*=\s*(.*?)\s*$/i.exec(l); if (m) o[m[1].toLowerCase()] = m[2]; });
        return o;
    } catch (e) { return null; }
}
function writeConf(o) {
    const t = ['# MGU 데모가 받을 저장소 (계정/저장소 또는 https://github.com/계정/저장소, 브랜치는 뒤에 @브랜치)',
        '# 바꾸려면 이 파일을 고치고, 처음처럼 다시 물어보게 하려면 이 파일을 지우세요. none = 쓰지 않음',
        '# apps: iDrive 7 앱 저장소 (idrive7-apps 형식)   cluster: 계기판 앱 저장소   styles: AK Cluster Plus 저장소   themes: AK Cluster New 저장소   store: AK Cluster Store 저장소   adas: AK Cluster ADAS 저장소',
        'apps=' + o.apps, 'cluster=' + o.cluster, 'styles=' + o.styles, 'themes=' + o.themes, 'store=' + (o.store || 'none'), 'adas=' + (o.adas || 'none'), ''];
    try { fs.writeFileSync(CONF, t.join('\r\n')); } catch (e) { say('  demo_repos.txt 를 쓰지 못했습니다: ' + e.message); }
}
async function ask(rl, q, def) {
    return new Promise((res) => rl.question(q, (a) => res(String(a || '').trim() || def)));
}
/** the repositories as chosen: demo_repos.txt (asked for and written on the first start), mgu_demo.bat's over it */
async function chosen() {
    let o = readConf();
    if (!o) {
        o = { apps: DEFAULT_APPS, cluster: 'none', styles: 'none', themes: 'none', store: 'none', adas: 'none' };
        if (process.stdin.isTTY) {
            const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
            say('');
            say('처음 실행: 데모에서 돌릴 앱 저장소를 정합니다 (나중에 demo_repos.txt 에서 바꿀 수 있습니다)');
            say('  계정/저장소 또는 GitHub 주소, 브랜치를 정하려면 뒤에 @브랜치 (예: ' + DEFAULT_APPS + '@main)');
            for (;;) { const a = await ask(rl, '  앱 저장소 [Enter: ' + DEFAULT_APPS + '] : ', DEFAULT_APPS); if (parseRepo(a)) { o.apps = a; break; } say('  GitHub 저장소 주소가 아닙니다. 다시 넣어 주세요.'); }
            for (;;) { const a = await ask(rl, '  계기판 앱 저장소 (없으면 Enter) : ', 'none'); if (parseRepo(a) !== undefined) { o.cluster = a; break; } say('  GitHub 저장소 주소가 아닙니다. 다시 넣어 주세요.'); }
            rl.close();
        }
        writeConf(o);
        say('  저장했습니다: demo_repos.txt');
    }
    const pick = (key, envRepo, envBranch, def, optional) => {
        let v = process.env[envRepo] !== undefined && process.env[envRepo] !== '' ? process.env[envRepo] : o[key];
        let r = parseRepo(v === undefined ? def : v);
        if (r === undefined) { say('  ' + key + '=' + v + ' 은(는) GitHub 저장소 주소가 아닙니다 - ' + (optional ? '쓰지 않습니다' : def + ' 를 받습니다')); r = optional ? null : parseRepo(def); }
        if (r && process.env[envBranch]) r.branch = process.env[envBranch];
        return r;
    };
    const demo = parseRepo(process.env.DEMO_REPO || 'akakingj/myapp-demo') || parseRepo('akakingj/myapp-demo');
    if (process.env.DEMO_BRANCH) demo.branch = process.env.DEMO_BRANCH;
    if (!demo.branch) demo.branch = 'main';
    return [
        Object.assign({ name: 'myapp-demo', label: '데모' }, demo),
        Object.assign({ name: 'apps', label: '앱' }, pick('apps', 'APPS_REPO', 'APPS_BRANCH', DEFAULT_APPS, false)),
        ...[['cluster', '계기판', 'CLUSTER_REPO', 'CLUSTER_BRANCH'], ['styles', 'AK Cluster Plus', 'STYLES_REPO', 'STYLES_BRANCH'], ['themes', 'AK Cluster New', 'THEMES_REPO', 'THEMES_BRANCH'], ['store', 'AK Cluster Store', 'STORE_REPO', 'STORE_BRANCH'], ['adas', 'AK Cluster ADAS', 'ADAS_REPO', 'ADAS_BRANCH']].map(([k, label, e, eb]) => {
            const r = pick(k, e, eb, 'none', true);
            return r ? Object.assign({ name: k, label, optional: true }, r) : null;
        }).filter(Boolean),
    ];
}
/** the repository's default branch (GitHub's API; main when it cannot say) */
async function defaultBranch(repo) {
    try { const j = await get('https://api.github.com/repos/' + repo, true); return j && j.default_branch ? j.default_branch : 'main'; } catch (e) { return 'main'; }
}

// (1.21.1: an address as it may be shown - no query, where a redirect's short-lived link keeps its key)
const shown = (url) => String(url).split('?')[0];
function get(url, asJson, hops) {
    return new Promise((res, rej) => {
        const headers = { 'User-Agent': 'mgu-demo', Accept: asJson ? 'application/vnd.github+json' : '*/*' };
        // (1.21.1) the token to GitHub's API only, never to the host a redirect names
        if (TOKEN && new URL(url).hostname === 'api.github.com') headers.Authorization = 'Bearer ' + TOKEN;
        const rq = https.get(url, { headers, timeout: 30000 }, (r) => {
            if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && (hops || 0) < 5) { r.resume(); res(get(new URL(r.headers.location, url).toString(), asJson, (hops || 0) + 1)); return; }
            if (r.statusCode !== 200) { r.resume(); const e = new Error('HTTP ' + r.statusCode + ' ' + shown(url)); e.status = r.statusCode; rej(e); return; }
            const parts = [];
            r.on('data', (d) => parts.push(d));
            r.on('end', () => { const b = Buffer.concat(parts); if (!asJson) { res(b); return; } try { res(JSON.parse(b.toString('utf8'))); } catch (e) { rej(e); } });
            r.on('error', rej);
        });
        rq.on('timeout', () => rq.destroy(new Error('timeout ' + shown(url))));
        rq.on('error', rej);
    });
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const hasGit = () => { try { return spawnSync('git', ['--version'], { windowsHide: true }).status === 0; } catch (e) { return false; } };

async function update(r) {
    const dir = path.join(SRC, r.name), mark = path.join(dir, '.demo-source.json');
    // a clone made by hand: git pull
    if (fs.existsSync(path.join(dir, '.git')) && hasGit()) {
        // (a clone of another repository under the same folder name: pointed at this one)
        const url = spawnSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true });
        const want = 'https://github.com/' + r.repo + '.git';
        if (url.status === 0 && url.stdout.trim().replace(/\.git$/, '').toLowerCase() !== want.replace(/\.git$/, '').toLowerCase()) {
            say('  ' + r.label + ': 받는 곳을 ' + r.repo + ' 로');
            spawnSync('git', ['-C', dir, 'remote', 'set-url', 'origin', want], { stdio: 'inherit' });
            spawnSync('git', ['-C', dir, 'fetch', 'origin', r.branch], { stdio: 'inherit' });
            spawnSync('git', ['-C', dir, 'reset', '--hard', 'origin/' + r.branch], { stdio: 'inherit' });
        }
        // (1.21.1: git's own windows, the GitHub login among them, not hidden)
        // on the branch asked for (a clone of another branch: fetched and switched to it, local changes kept or refused)
        const cur = spawnSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', windowsHide: true });
        if (cur.status === 0 && cur.stdout.trim() !== r.branch) {
            say('  ' + r.label + ': ' + r.branch + ' 브랜치로');
            spawnSync('git', ['-C', dir, 'fetch', 'origin', r.branch], { stdio: 'inherit' });
            const co = spawnSync('git', ['-C', dir, 'checkout', r.branch], { stdio: 'inherit' });
            if (co.status !== 0) say('  ' + r.label + ': ' + r.branch + ' 브랜치로 바꾸지 못했습니다 - 지금 브랜치로 실행합니다');
        }
        say('  ' + r.label + ': git pull');
        const p = spawnSync('git', ['-C', dir, 'pull', '--ff-only'], { stdio: 'inherit' });
        if (p.status !== 0) say('  ' + r.label + ': git pull 실패 - 지금 있는 코드로 실행합니다');
        return;
    }
    // (1.24.0) the folder holds another repository's download (the address was changed): fetched again
    const had = readJson(mark);
    if (had && had.repo && had.repo.toLowerCase() !== r.repo.toLowerCase()) say('  ' + r.label + ': 받는 곳을 ' + r.repo + ' 로');
    let info = null, infoErr = null;
    try { info = await get('https://api.github.com/repos/' + r.repo + '/commits/' + encodeURIComponent(r.branch), true); } catch (e) { infoErr = e; /* rate limit or offline: the tarball by branch */ }
    const local = readJson(mark);
    if (info && local && local.sha === info.sha && (!local.repo || local.repo.toLowerCase() === r.repo.toLowerCase()) && fs.existsSync(dir) && fs.readdirSync(dir).length > 1) {
        say('  ' + r.label + ' ' + r.repo + ' (' + r.branch + '): 최신 ' + info.sha.slice(0, 7));
        return;
    }
    const ref = info ? info.sha : 'refs/heads/' + r.branch;
    say('  ' + r.label + ' ' + r.repo + ' (' + r.branch + '): 받는 중' + (info ? ' ' + info.sha.slice(0, 7) : '') + ' ...');
    let tgz;
    // (1.21.1) with a token, GitHub's API's tarball (a private repository's too; it redirects to a short-lived link)
    const tarball = TOKEN ? 'https://api.github.com/repos/' + r.repo + '/tarball/' + (info ? info.sha : encodeURIComponent(r.branch)) : 'https://codeload.github.com/' + r.repo + '/tar.gz/' + ref;
    try { tgz = await get(tarball); } catch (e) {
        if (TOKEN && [401, 403, 404].indexOf(e.status || (infoErr && infoErr.status)) >= 0)
            say('  ' + r.label + ': github_token.txt 의 토큰으로 ' + r.repo + ' 를 읽지 못했습니다 (HTTP ' + (e.status || infoErr.status) + ') -' +
                ' 토큰이 만료되었거나, 이 저장소의 Contents 읽기 권한이 없습니다 (classic 토큰이면 repo 권한)');
        // (1.14.0) not as a download (a repository that needs a GitHub login): a git clone, once - git asks for the
        // login (Git for Windows: a browser window) and remembers it; from then on it is updated with git pull above
        // (also over an older download: a git clone replaces it only once it has come whole)
        if (hasGit()) {
            say('  ' + r.label + ': git clone (GitHub 로그인 창이 뜨면 로그인하세요) ...');
            const tmp = path.join(SRC, '.clone-' + r.name);
            fs.rmSync(tmp, { recursive: true, force: true });
            const c = spawnSync('git', ['clone', '--depth', '1', '--branch', r.branch, 'https://github.com/' + r.repo + '.git', tmp], { stdio: 'inherit' });
            if (c.status === 0) { fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir); say('  ' + r.label + ': 받음 (git)'); return; }
            fs.rmSync(tmp, { recursive: true, force: true });
        }
        say('  ' + r.label + ': 받지 못했습니다 (' + e.message + ')' + (fs.existsSync(dir) ? ' - 지금 있는 코드로 실행합니다' : r.optional ? ' - 이 저장소 없이 실행합니다' : ''));
        // (1.21.1) a private repository with neither a token nor git: what to do, said plainly
        if (!TOKEN && !hasGit() && e.status === 404)
            say('  [!] 비공개 저장소는 그냥은 받을 수 없습니다. 둘 중 하나가 필요합니다:\n' +
                '      - mgu_demo.bat 옆에 github_token.txt 를 만들고 읽기 전용 GitHub 토큰 한 줄을 넣기\n' +
                '      - Git for Windows(https://git-scm.com) 설치 후 처음 한 번 GitHub 로그인');
        return;
    }
    const tmp = fs.mkdtempSync(path.join(SRC, '.new-'));
    const file = path.join(tmp, 'src.tar.gz');
    fs.writeFileSync(file, tgz);
    const t = spawnSync('tar', ['-xzf', 'src.tar.gz'], { cwd: tmp, windowsHide: true, encoding: 'utf8' });
    const top = fs.readdirSync(tmp).filter((d) => d !== 'src.tar.gz' && fs.statSync(path.join(tmp, d)).isDirectory());
    if (t.status !== 0 || top.length !== 1) {
        say('  ' + r.label + ': 압축을 풀지 못했습니다 (' + String(t.stderr || t.error || '').trim().slice(0, 200) + ')');
        fs.rmSync(tmp, { recursive: true, force: true });
        return;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(path.join(tmp, top[0]), dir);
    fs.rmSync(tmp, { recursive: true, force: true });
    const c = info && info.commit;
    fs.writeFileSync(mark, JSON.stringify({ repo: r.repo, branch: r.branch, sha: info ? info.sha : '', commit: info ? info.sha.slice(0, 7) : '', date: c && c.committer ? String(c.committer.date).slice(0, 16).replace('T', ' ') : '',
        message: c ? String(c.message).split('\n')[0].slice(0, 120) : '', fetched: new Date().toISOString() }, null, 1));
    say('  ' + r.label + ': ' + (c ? String(c.message).split('\n')[0].slice(0, 80) : '받음'));
}

(async () => {
    fs.mkdirSync(SRC, { recursive: true });
    const repos = await chosen();
    say('');
    say('최신 코드 확인 (GitHub' + (TOKEN ? ', github_token.txt 의 토큰으로' : '') + ')');
    for (const r of repos) {
        try { if (!r.branch) r.branch = await defaultBranch(r.repo); await update(r); } catch (e) { say('  ' + r.label + ': ' + e.message); }
    }
    // (a repository given up in demo_repos.txt: its folder stays, unused - so it comes back at once if chosen again)
    // this launcher itself as myapp-demo has it now (a fix reaches the PC without a new zip; from the next start)
    try {
        const mine = path.join(SRC, 'myapp-demo', 'launcher', 'mgu_demo_update.js');
        const next = fs.readFileSync(mine, 'utf8');
        if (next.indexOf('mgu_demo_update.js') > 0 && next !== fs.readFileSync(__filename, 'utf8')) {
            fs.writeFileSync(__filename, next);
            say('  런처(mgu_demo_update.js)를 새 버전으로 바꿨습니다');
            if (!process.env.MGU_DEMO_RELAUNCHED) {
                const p = spawnSync(process.execPath, [__filename].concat(process.argv.slice(2)), { stdio: 'inherit', env: Object.assign({}, process.env, { MGU_DEMO_RELAUNCHED: '1' }) });
                process.exit(p.status == null ? 1 : p.status);
            }
        }
    } catch (e) { /* as it is */ }
    // Python 3 builds the apps repository's apps (kit/tools/build.py), as the MGU Store does
    const py = (process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3']]).some(([c, ...a]) => {
        try { const p = spawnSync(c, a.concat(['-c', 'import sys; print(sys.version_info[0])']), { encoding: 'utf8', windowsHide: true }); return p.status === 0 && p.stdout.trim() === '3'; } catch (e) { return false; }
    });
    if (!py) say('\n[!] Python 3가 없습니다: 앱 저장소의 앱은 빌드되지 않습니다.\n    python.org 에서 설치하면서 "Add python.exe to PATH"를 체크하세요. (계기판 앱은 Python 없이도 됩니다)\n');
    // (1.24.0) the demo started from here: the folders of what came
    const server = path.join(SRC, 'myapp-demo', 'server.js');
    if (!fs.existsSync(server)) { say('\n데모(src\\myapp-demo)를 받지 못했습니다. 인터넷 연결을 확인하고 다시 실행하세요.'); process.exit(1); }
    const has = (n) => fs.existsSync(path.join(SRC, n)) && repos.some((r) => r.name === n);
    const argv = [server, '--apps', path.join(SRC, 'apps')]
        .concat(has('cluster') ? ['--cluster', path.join(SRC, 'cluster')] : [])
        .concat(has('styles') ? ['--styles', path.join(SRC, 'styles')] : [])
        .concat(has('themes') ? ['--themes', path.join(SRC, 'themes')] : [])
        .concat(has('store') ? ['--store', path.join(SRC, 'store')] : [])
        .concat(has('adas') ? ['--adas', path.join(SRC, 'adas')] : [])
        .concat(['--data', path.join(HERE, 'data')], process.argv.slice(2));
    say('\n데모를 시작합니다. 이 창을 닫으면 데모가 꺼집니다.');
    const child = spawn(process.execPath, argv, { stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code == null ? 1 : code));
})();
