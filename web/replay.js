// replay.js - (1.44.0) the drive log's player: a log file of AK Cluster ADAS opened here is driven again by the demo
// (demo/replay.js reads it, demo/server.js drives it). The bar at the page's foot: play, 10 s back and on, how fast, the
// speed over the whole drive (pressed: to there), the moments that went wrong; over the cluster, in orange, the road as it
// was drawn on the car. The file goes to this PC's demo only and is kept nowhere.
const WHY = { missed: '굽은 길 놓침', 'none there': '없는 굽은 길', turn: '교차로', swing: '길 흔들림' };
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export function makeReplay({ $, el, send }) {
  const bar = $('#rpBar'), cv = $('#rpGraph'), c = cv.getContext('2d'), over = $('#rpOver'), o = over.getContext('2d');
  let I = null, R = null, held = false, overAt = 0;
  const file = $('#rpFile'), note = $('#rpNote');
  const open = () => file.click();
  $('#rpOpen').onclick = open; $('#rpOpen2').onclick = open;
  file.onchange = () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    if (f.size > 8 << 20) { note.textContent = '파일이 너무 큽니다 (8 MB까지).'; return; }
    note.textContent = '읽는 중: ' + f.name;
    f.text().then((text) => send({ t: 'rp', op: 'load', text, name: f.name.slice(0, 80) })).catch(() => { note.textContent = '파일을 읽지 못했습니다.'; });
  };
  const op = (x) => send(Object.assign({ t: 'rp' }, x));
  $('#rpPlay').onclick = () => op({ op: R && R.play ? 'pause' : 'play' });
  $('#rpBack').onclick = () => op({ op: 'seek', at: (R ? R.at : 0) - 10 });
  $('#rpOn').onclick = () => op({ op: 'seek', at: (R ? R.at : 0) + 10 });
  $('#rpClose').onclick = () => op({ op: 'close' });
  $('#rpCmp').onchange = () => op({ op: 'cmp', v: $('#rpCmp').checked });
  const rates = [0.5, 1, 2, 4].map((v) => el('button', { type: 'button', textContent: v + 'x', on: { click: () => op({ op: 'rate', v }) } }));
  $('#rpRate').replaceChildren(...rates);
  const PAD = 30, X = (t) => PAD + (cv.width - PAD - 12) * t / Math.max(1, I.dur);
  const seek = (e) => { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * cv.width / r.width; op({ op: 'seek', at: Math.max(0, Math.min(I.dur, (x - PAD) / (cv.width - PAD - 12) * I.dur)) }); };
  cv.onpointerdown = (e) => { if (!I) return; held = true; cv.setPointerCapture(e.pointerId); seek(e); };
  cv.onpointermove = (e) => { if (held) seek(e); };
  cv.onpointerup = cv.onpointercancel = () => { held = false; };

  function draw() {
    if (!I || bar.hidden) return;
    const w = Math.max(300, Math.round(cv.clientWidth * (window.devicePixelRatio || 1)));
    if (cv.width !== w) cv.width = w;
    const H = cv.height, top = 14, foot = H - 20, max = Math.max(40, Math.ceil(Math.max(...I.v) / 40) * 40), Y = (v) => foot - (foot - top) * v / max;
    c.clearRect(0, 0, w, H); c.font = '12px "Malgun Gothic", sans-serif'; c.fillStyle = '#93a5bb'; c.strokeStyle = '#31415a'; c.lineWidth = 1;
    for (let v = 0; v <= max; v += 40) { c.beginPath(); c.moveTo(PAD, Y(v)); c.lineTo(w - 12, Y(v)); c.stroke(); c.textAlign = 'right'; c.fillText(v, PAD - 5, Y(v) + 4); }
    c.textAlign = 'center';
    const step = I.dur > 900 ? 300 : I.dur > 300 ? 120 : 60;
    for (let t = 0; t <= I.dur; t += step) c.fillText(mmss(t), X(t), H - 4);
    c.strokeStyle = '#5abeff'; c.lineWidth = 2; c.beginPath();
    I.v.forEach((v, i) => { if (i) c.lineTo(X(i * I.every), Y(v)); else c.moveTo(X(0), Y(v)); }); c.stroke();
    I.parts.forEach((p) => { const x = X(p.at); c.fillStyle = p.why === 'turn' ? '#5adcb4' : '#ffa046'; c.beginPath(); c.moveTo(x - 5, foot + 1); c.lineTo(x + 5, foot + 1); c.lineTo(x, foot - 8); c.fill(); });
    if (R) { const x = X(R.at); c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, 6); c.lineTo(x, foot + 3); c.stroke(); c.fillStyle = '#fff'; c.beginPath(); c.arc(x, 7, 5, 0, 7); c.fill(); }
  }
  // (the page laid out anew over the bar)
  const fit = () => { document.body.style.setProperty('--rp-h', bar.offsetHeight + 'px'); window.dispatchEvent(new Event('resize')); };
  window.addEventListener('resize', draw);
  const wipe = () => { if (overAt) { o.clearRect(0, 0, over.width, over.height); overAt = 0; } };
  setInterval(() => { if (overAt && Date.now() - overAt > 600) { wipe(); $('#rpOff').textContent = ''; } }, 300);

  return {
    /** the log just read (or why it was not) */
    info(m) {
      if (m.error) { note.textContent = m.error; return; }
      I = m.info || null; R = null;
      if (!I) { bar.hidden = true; document.body.classList.remove('rp'); note.textContent = ''; wipe(); fit(); return; }
      note.textContent = '열림: ' + m.name;
      $('#rpName').textContent = (I.began ? I.began + ' 출발 · ' : '') + I.km + ' km · ADAS ' + I.version;
      $('#rpLess').textContent = [I.hasCars ? '' : '주변 차', I.hasRpm ? '' : 'RPM · 기어'].filter(Boolean).join(', ') + (I.hasCars && I.hasRpm ? '' : ' 기록 없음' + (I.hasRpm ? '' : ' (RPM · 기어는 속도로 추정)'));
      $('#rpParts').replaceChildren(...I.parts.map((p) => el('button', { type: 'button', className: p.why === 'turn' ? 'turn' : 'bad', textContent: mmss(Math.max(0, p.at)) + ' ' + (WHY[p.why] || p.why), title: '4초 앞부터 자세한 기록으로 재생', on: { click: () => op({ op: 'seek', at: p.from, play: true }) } })));
      $('#rpPartsRow').hidden = !I.parts.length;
      bar.hidden = false; document.body.classList.add('rp'); fit(); draw();
    },
    update(r) {
      if (!I) return;
      R = r || null; if (!R) return;
      $('#rpPlay').textContent = R.play ? '멈춤' : '재생'; $('#rpPlay').classList.toggle('on', R.play);
      $('#rpTime').textContent = mmss(R.at) + ' / ' + mmss(I.dur);
      rates.forEach((b, i) => b.classList.toggle('on', [0.5, 1, 2, 4][i] === R.rate));
      if (document.activeElement !== $('#rpCmp')) $('#rpCmp').checked = R.cmp;
      if (!R.cmp || !R.on) { wipe(); $('#rpOff').textContent = ''; }
      draw();
    },
    /** the road as the car had it, in the app's own view: two lines' points on the panel */
    over(m) {
      if (!R || !R.cmp || !R.on) return;
      o.clearRect(0, 0, over.width, over.height); overAt = Date.now();
      o.strokeStyle = '#ff9a3c'; o.lineWidth = 5; o.setLineDash([16, 12]); o.lineJoin = 'round';
      m.lines.forEach((l) => { o.beginPath(); l.forEach((p, i) => (i ? o.lineTo(p[0], p[1]) : o.moveTo(p[0], p[1]))); o.stroke(); });
      const side = (y) => (Math.abs(y) < 0.1 ? '직진' : (y > 0 ? '왼쪽 ' : '오른쪽 ') + Math.abs(y).toFixed(1) + ' m');
      $('#rpOff').textContent = '35 m 앞: 차에서 ' + side(m.was) + ' · 지금 ' + side(m.now);
    },
  };
}
