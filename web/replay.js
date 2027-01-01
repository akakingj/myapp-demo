// replay.js - (1.44.0) the drive log's player: a log file of AK Cluster ADAS opened here is driven again by the demo
// (demo/replay.js reads it, demo/server.js drives it). (1.45.0) Its own screen (the bar above: 로그 재생): the cluster large, this
// moment's figures at the right - each as the log has it, worked out, or not there -, and the bar at the foot: play, back and on,
// how fast, a stretch again and again, the speed over the whole drive and how far the road drawn now was from the one drawn on
// the car (where it was played at 1x or slower), the moments to jump to. Over the cluster, in orange, the road as it was drawn
// on the car. In the other views the bar alone. The file goes to this PC's demo only and is kept nowhere.
const WHY = { missed: '굽은 길 놓침', 'none there': '없는 굽은 길', turn: '교차로', swing: '길 흔들림' };
const KINDS = [['bend', '굽은 길', '#ffa046'], ['turn', '교차로', '#5adcb4'], ['lane', '차로 변경', '#7cc4ff'], ['light', '신호등', '#ff7b7b'], ['sign', '표지판', '#e6d36a'], ['cruise', '크루즈', '#c39bff']];
const SIGN = { children: '어린이 보호', give_way: '양보', no_stopping: '주정차 금지', no_entry: '진입금지', bump: '과속방지턱', speed_hump: '과속방지턱', crossing: '횡단보도', crosswalk: '횡단보도', road_works: '공사 중', stop: '일시정지', crossroad: '교차로',
  curve_left: '좌로 굽은 도로', curve_right: '우로 굽은 도로', double_bend_left: '이중 굽은 도로', junction_left: '좌합류', junction_right: '우합류', narrow_both: '폭 좁아짐', traffic_lights: '신호기', slippery: '미끄러움', wild_animal: '야생동물', downhill: '내리막', uphill: '오르막',
  railway: '철길', two_way: '양측방', bicycle: '자전거', riverside: '강변', priority_road: '우선도로', aircraft: '비행기', no_cars: '자동차 금지', no_through: '통행금지', roundabout: '회전교차로', no_passing: '앞지르기 금지' };
const TURN = ['', '회전', '갈림길', '회전교차로', '목적지'], FAR = [10, 35, 50], OFF_M = 0.5;
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const side = (y) => (Math.abs(y) < 0.05 ? '0.0' : (y > 0 ? '왼 ' : '오 ') + Math.abs(y).toFixed(1));

export function makeReplay({ $, el: make, send, view }) {
  const el = (tag, attrs, kids) => make(tag, attrs, ...(kids || []));
  const bar = $('#rpBar'), cv = $('#rpGraph'), c = cv.getContext('2d'), over = $('#rpOver'), o = over.getContext('2d');
  let I = null, R = null, held = null, overAt = 0, mine = false, dev = [], devAt = -1, drawn = null;
  const shown = Object.assign({}, ...KINDS.map(([k]) => ({ [k]: k === 'bend' || k === 'turn' })));
  const file = $('#rpFile'), note = $('#rpNote');
  $('#rpOpen').onclick = () => file.click();
  file.onchange = () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    if (f.size > 8 << 20) { note.textContent = '파일이 너무 큽니다 (8 MB까지).'; return; }
    note.textContent = '읽는 중: ' + f.name; mine = true;
    f.text().then((text) => send({ t: 'rp', op: 'load', text, name: f.name.slice(0, 80) })).catch(() => { note.textContent = '파일을 읽지 못했습니다.'; });
  };
  const op = (x) => send(Object.assign({ t: 'rp' }, x));
  const at = () => (R ? R.at : 0);
  $('#rpPlay').onclick = () => op({ op: R && R.play ? 'pause' : 'play' });
  $('#rpFirst').onclick = () => op({ op: 'seek', at: 0 });
  $('#rpBack').onclick = () => op({ op: 'seek', at: at() - 10 });
  $('#rpOn').onclick = () => op({ op: 'seek', at: at() + 10 });
  $('#rpClose').onclick = () => op({ op: 'close' });
  $('#rpCmp').onchange = () => op({ op: 'cmp', v: $('#rpCmp').checked });
  $('#rpA').onclick = () => op({ op: 'ab', set: 'a' }); $('#rpB').onclick = () => op({ op: 'ab', set: 'b' });
  $('#rpLoop').onclick = () => op({ op: 'ab', set: 'loop' }); $('#rpAbOff').onclick = () => op({ op: 'ab', set: 'off' });
  const RATES = [0.5, 1, 2, 4];
  const rates = RATES.map((v) => el('button', { type: 'button', textContent: v + 'x', title: v > 1 ? '훑어보기용: 앱이 길을 조금 일찍 바꿔 그립니다' : '검증용', on: { click: () => op({ op: 'rate', v }) } }));
  $('#rpRate').replaceChildren(...rates);
  // (a moment jumped to: from 4 s before it)
  const jump = (way) => {
    const t = at() + 4, l = (I ? I.events : []).filter((e) => shown[e.k] && (way > 0 ? e.t > t + 0.5 : e.t < at() - 0.5)), e = way > 0 ? l[0] : l[l.length - 1];
    if (e) op({ op: 'seek', at: Math.max(0, e.t - 4), play: true });
  };
  $('#rpPrev').onclick = () => jump(-1); $('#rpNext').onclick = () => jump(1);

  const PAD = 46, W = () => cv.width - PAD - 12, X = (t) => PAD + W() * Math.min(1, t / Math.max(1, I.end));      // (I.end: a car left standing at the drive's end is not drawn out)
  const timeOf = (e) => { const r = cv.getBoundingClientRect(); return Math.max(0, Math.min(I.end, ((e.clientX - r.left) * cv.width / r.width - PAD) / W() * I.end)); };
  cv.onpointerdown = (e) => { if (!I) return; held = timeOf(e); cv.setPointerCapture(e.pointerId); draw(); };
  cv.onpointermove = (e) => { if (held !== null) { held = timeOf(e); $('#rpTime').textContent = mmss(held) + ' / ' + mmss(I.dur); draw(); } };
  cv.onpointerup = () => { if (held !== null) op({ op: 'seek', at: held }); held = null; };
  cv.onpointercancel = () => { held = null; };

  function draw() {
    if (!I || bar.hidden) return;
    const k = window.devicePixelRatio || 1, w = Math.max(300, Math.round(cv.clientWidth * k)), h = Math.max(80, Math.round(cv.clientHeight * k));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const big = document.body.classList.contains('rpview'), px = (n) => n * k, H = h - px(18), foot = big ? H * 0.56 : H, top = px(15), max = Math.max(40, Math.ceil(Math.max(...I.v) / 40) * 40), Y = (v) => foot - (foot - top) * v / max;
    c.clearRect(0, 0, w, h); c.font = px(11) + 'px "Malgun Gothic", sans-serif'; c.lineWidth = 1;
    const ab = R && R.ab || {};
    if (ab.a !== null && ab.a !== undefined) { const x1 = X(ab.a), x2 = X(ab.b === null ? ab.a : ab.b); c.fillStyle = ab.on ? '#2a5f9a88' : '#2a4a7055'; c.fillRect(x1, top - px(4), Math.max(px(2), x2 - x1), H - top + px(4)); }
    c.fillStyle = '#93a5bb'; c.strokeStyle = '#31415a';
    for (let v = 0; v <= max; v += 40) { c.beginPath(); c.moveTo(PAD, Y(v)); c.lineTo(w - 12, Y(v)); c.stroke(); c.textAlign = 'right'; c.fillText(v, PAD - px(5), Y(v) + px(4)); }
    c.textAlign = 'center';
    const step = I.end > 900 ? 300 : I.end > 480 ? 120 : 60;
    for (let t = 0; t <= I.end - step / 6; t += step) c.fillText(mmss(t), X(t), h - px(4));
    if (I.end < I.dur) { c.textAlign = 'right'; c.fillText('이 뒤 ' + mmss(I.dur - I.end) + '은 서 있음', w - 12, h - px(4)); c.textAlign = 'center'; }
    c.strokeStyle = '#5abeff'; c.lineWidth = px(1.6); c.beginPath();
    I.v.forEach((v, i) => { if (i * I.every > I.end) return; if (i) c.lineTo(X(i * I.every), Y(v)); else c.moveTo(X(0), Y(v)); }); c.stroke();
    KINDS.forEach(([kind, , colour]) => { if (!shown[kind]) return; c.fillStyle = colour; I.events.forEach((e) => { if (e.k !== kind) return; const x = X(e.t); c.beginPath(); c.moveTo(x - px(5), foot + 1); c.lineTo(x + px(5), foot + 1); c.lineTo(x, foot - px(8)); c.fill(); }); });
    if (big) {
      // (how far apart the two roads were, 35 m on, in each second played)
      const a = foot + px(20), f = H, top2 = 2, Z = (m) => f - (f - a) * Math.min(top2, m) / top2, bw = Math.max(px(1.5), W() / I.end);
      c.textAlign = 'left'; c.fillStyle = '#ffb066'; c.fillText('길 차이 (35 m 앞)', PAD + px(4), a - px(4)); c.fillStyle = '#7f90a5'; c.fillText('1x 이하로 재생한 곳만 그려집니다', PAD + px(112), a - px(4));
      c.textAlign = 'right'; c.strokeStyle = '#31415a'; c.lineWidth = 1; [0, 1, 2].forEach((m) => { c.beginPath(); c.moveTo(PAD, Z(m)); c.lineTo(w - 12, Z(m)); c.stroke(); c.fillStyle = '#93a5bb'; c.fillText(m + ' m', PAD - px(5), Z(m) + px(4)); });
      dev.forEach((d, i) => { if (!d || i > I.end) return; const m = d.sum / d.n; c.fillStyle = m > OFF_M ? '#ff9a3c' : '#4f7f66'; const y = Math.min(Z(m), f - px(2)); c.fillRect(X(i), y, bw, f - y); });
    }
    c.textAlign = 'center'; c.fillStyle = '#9cc8ff'; if (ab.a !== null && ab.a !== undefined) c.fillText('A', X(ab.a), px(10)); if (ab.b !== null && ab.b !== undefined) c.fillText('B', X(ab.b), px(10));
    if (R) { const x = X(held !== null ? held : R.at); c.strokeStyle = '#fff'; c.lineWidth = px(1.6); c.beginPath(); c.moveTo(x, px(6)); c.lineTo(x, H + px(2)); c.stroke(); c.fillStyle = '#fff'; c.beginPath(); c.arc(x, px(7), px(4.5), 0, 7); c.fill(); }
  }
  // (the page laid out anew over the bar)
  const fit = () => { document.body.style.setProperty('--rp-h', (bar.hidden ? 0 : bar.offsetHeight) + 'px'); window.dispatchEvent(new Event('resize')); };
  new ResizeObserver(() => { if (!bar.hidden && parseFloat(document.body.style.getPropertyValue('--rp-h')) !== bar.offsetHeight) fit(); else draw(); }).observe(bar);
  window.addEventListener('resize', draw);
  const wipe = () => { if (overAt) { o.clearRect(0, 0, over.width, over.height); overAt = 0; } };
  setInterval(() => { if (overAt && Date.now() - overAt > 600) { wipe(); drawn = null; $('#rpOff').textContent = ''; } }, 300);

  /* this moment's figures: [what, the figure, how we have it] */
  const HOW = { log: '기록', est: '추정', none: '없음' };
  let factsKey = '';
  function facts(n) {
    if (!n) return;
    const cr = n.cruise, g = n.guide, L = n.light;
    const rows = [['속도', Math.round(n.v) + ' km/h', 'log'], ['RPM', n.rpm.toLocaleString('ko-KR'), n.rpmHow], ['기어', n.gear + '단', n.gearHow],
      ['핸들', Math.abs(n.st) < 1 ? '가운데' : (n.st > 0 ? '왼쪽 ' : '오른쪽 ') + Math.abs(n.st) + '°', n.stHow], ['방향지시등', { left: '왼쪽', right: '오른쪽' }[n.ind] || '꺼짐', 'log'],
      ['크루즈', cr ? (cr.on ? (cr.set ? cr.set + ' km/h · ' : '') + cr.bars + '칸' : '꺼짐') : '-', cr ? 'log' : 'none'],
      ['차선', n.lines ? n.lines + '개' + (n.range ? ' · ' + n.range + ' m까지' : '') : '안 보임', 'log'],
      ['주변 차', n.cars === null ? '-' : n.cars + '대' + (n.lead ? ' · 앞차 ' + Math.round(n.lead) + ' m' : ''), n.cars === null ? 'none' : 'log'],
      ['신호등', L ? { red: '빨강', green: '초록', yellow: '노랑' }[L.colour] + (L.arrow ? ' + 좌회전' : '') + ' · ' + L.m + ' m' : '없음', 'log'],
      ['표지판', n.signs.length ? n.signs.map((s) => SIGN[s] || s).join(', ') : '없음', 'log']];
    if (g) rows.push(['길 안내', g.m.toFixed(0) + ' m 앞 ' + (g.deg ? (g.deg > 0 ? '왼쪽 ' : '오른쪽 ') : '') + (TURN[g.kind] || ''), 'log']);
    const key = JSON.stringify(rows) + n.step; if (key === factsKey) return; factsKey = key;
    $('#rpRows').replaceChildren(...rows.map(([a, b, h]) => el('div', { className: 'rpFact' + (h === 'none' ? ' none' : '') }, [el('span', { textContent: a }), el('b', { textContent: b }), el('em', { className: h, textContent: HOW[h] })])));
    $('#rpStep').textContent = n.step < 0.5 ? '이 구간의 기록: 0.2초마다 (자세한 기록)' : '이 구간의 기록: 1초마다, 그 사이는 이어서 계산';
  }
  function diff(range) {
    const t = $('#rpDiff tbody'), d = drawn, row = (name, f) => el('tr', {}, [el('th', { textContent: name })].concat(FAR.map((x, i) => {
      const out = d && (!range || x > range);
      return el('td', { textContent: d ? f(i) : '-', className: (out ? 'out' : '') + (name === '차이' && d && Math.abs(d.was[i] - d.now[i]) > OFF_M ? ' far' : ''), title: out ? '그때 카메라가 차선을 본 거리보다 멉니다' : '' });
    })));
    t.replaceChildren(row('차에서', (i) => side(d.was[i])), row('지금', (i) => side(d.now[i])), row('차이', (i) => Math.abs(d.was[i] - d.now[i]).toFixed(1)));
  }

  return {
    /** the log just read (or why it was not) */
    info(m) {
      if (m.error) { note.textContent = m.error; mine = false; return; }
      I = m.info || null; R = null; dev = []; devAt = -1; drawn = null; factsKey = '';
      if (I) { let n = I.v.length - 1; while (n > 0 && !(I.v[n] > 0)) n--; const end = (n + 1) * I.every + 15; I.end = I.dur - end > 60 && end > 30 ? end : I.dur; }
      $('#rpEmpty').hidden = !!I; $('#rpFacts').hidden = !I; $('#rpName').textContent = $('#rpLess').textContent = '';
      $('#rpOpen').textContent = I ? '다른 로그 열기' : '로그 파일 열기';
      if (!I) { bar.hidden = true; document.body.classList.remove('rp'); note.textContent = ''; wipe(); fit(); return; }
      note.textContent = m.name;
      $('#rpName').textContent = (I.began ? I.began + ' 출발 · ' : '') + I.km + ' km · ADAS ' + I.version + ' 로그';
      const less = [I.hasCars ? '' : '주변 차', I.hasRpm ? '' : 'RPM · 기어'].filter(Boolean).join(', ');
      $('#rpLess').textContent = less ? less + ' 기록 없음' + (I.hasRpm ? '' : ' (RPM · 기어는 속도로 추정)') : '';
      $('#rpParts').replaceChildren(...I.parts.map((p) => el('button', { type: 'button', className: p.why === 'turn' ? 'turn' : 'bad', textContent: mmss(Math.max(0, p.at)) + ' ' + (WHY[p.why] || p.why), title: '4초 앞부터 자세한 기록으로 재생', on: { click: () => op({ op: 'seek', at: p.from, play: true }) } })));
      $('#rpPartsRow').hidden = !I.parts.length;
      $('#rpKinds').replaceChildren(...KINDS.map(([k, name, colour]) => { const n = I.events.filter((e) => e.k === k).length, b = el('button', { type: 'button', disabled: !n, on: { click: () => { shown[k] = !shown[k]; b.classList.toggle('on', shown[k]); draw(); } } }, [el('i', { style: 'background:' + colour }), name + ' ' + n]); b.classList.toggle('on', shown[k] && !!n); return b; }));
      diff(0);
      bar.hidden = false; document.body.classList.add('rp');
      if (mine) { mine = false; view.set('replay'); }
      fit(); draw();
    },
    update(r) {
      if (!I) return;
      R = r || null; if (!R) return;
      $('#rpPlay').textContent = R.play ? '멈춤' : '재생'; $('#rpPlay').classList.toggle('on', R.play);
      if (held === null) $('#rpTime').textContent = (R.warm ? '맞추는 중 · ' : '') + mmss(R.at) + ' / ' + mmss(I.dur);
      rates.forEach((b, i) => b.classList.toggle('on', RATES[i] === R.rate));
      $('#rpFor').textContent = R.rate > 1 ? '훑어보기용' : '검증용'; $('#rpFor').classList.toggle('look', R.rate > 1);
      const q = R.ab || {}, has = (x) => x !== null && x !== undefined;
      $('#rpA').classList.toggle('on', has(q.a)); $('#rpA').textContent = has(q.a) ? 'A ' + mmss(q.a) : 'A 시작점'; $('#rpB').classList.toggle('on', has(q.b)); $('#rpB').textContent = has(q.b) ? 'B ' + mmss(q.b) : 'B 끝점';
      $('#rpLoop').classList.toggle('on', !!q.on); $('#rpAbOff').hidden = !has(q.a) && !has(q.b);
      if (document.activeElement !== $('#rpCmp')) $('#rpCmp').checked = R.cmp;
      if (!R.on || !R.cmp) wipe();
      if (!R.on) { drawn = null; $('#rpOff').textContent = ''; }
      if (!R.warm) facts(R.now);
      diff(R.now && R.now.range);
      draw();
    },
    /** the road as the car had it, in the app's own view: two lines' points on the panel; and how far aside each goes */
    over(m) {
      if (!R || !R.on || m.warm) return;
      drawn = m;
      if (R.play && R.rate <= 1) { const i = Math.floor(m.at); if (i !== devAt) { devAt = i; dev[i] = { sum: 0, n: 0 }; } dev[i].sum += Math.abs(m.was[1] - m.now[1]); dev[i].n++; }
      o.clearRect(0, 0, over.width, over.height); overAt = Date.now();
      if (R.cmp) {
        o.strokeStyle = '#ff9a3c'; o.lineWidth = 5; o.setLineDash([16, 12]); o.lineJoin = 'round';
        m.lines.forEach((l) => { o.beginPath(); l.forEach((p, i) => (i ? o.lineTo(p[0], p[1]) : o.moveTo(p[0], p[1]))); o.stroke(); });
      }
      const s = (y) => (Math.abs(y) < 0.1 ? '직진' : (y > 0 ? '왼쪽 ' : '오른쪽 ') + Math.abs(y).toFixed(1) + ' m');
      $('#rpOff').textContent = R.cmp ? '35 m 앞: 차에서 ' + s(m.was[1]) + ' · 지금 ' + s(m.now[1]) : '';
    },
  };
}
