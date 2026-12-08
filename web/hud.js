// hud.js - the HUD's own picture, as the car's Head-Up Display shows it (the owner's display guide: full image, or
// reduced height; 1.23.0: placed as the owner's picture of the HUD at work): the street's name, the turn with its distance, the speed with the speed limit's sign,
// the lanes to take; with the driving assistant on (full image): the car ahead and the distance kept to it, steering
// assist, the cruise control's set speed, the next limit and no overtaking. Drawn line by line (original drawings), the demo's values; an app's HUD layers (Waze on the
// HUD) go over it as on the car. Reduced height: the same rows in a lower, shorter picture.
const FONT = 'Segoe UI, "Malgun Gothic", Arial, sans-serif';
// (1.23.0) the figures narrow, as on the HUD: Windows' Bahnschrift semi-condensed, else a narrow face
const NUM = 'Bahnschrift, "Arial Narrow", "DejaVu Sans Condensed", "Roboto Condensed", sans-serif';
function numFont(c, px, weight) { c.font = (weight || 600) + ' ' + px + 'px ' + NUM; try { c.fontStretch = 'semi-condensed'; } catch (e) { /* older */ } }
function textFont(c, px, weight) { c.font = (weight || 600) + ' ' + px + 'px ' + FONT; try { c.fontStretch = 'normal'; } catch (e) { /* older */ } }

export function makeHud({ $ }) {
  const cv = $('#hudMock'), c = cv.getContext('2d');
  const S = { dist: 300, lastT: 0 };

  function sign(x, y, r, n) {           // a speed limit's sign: white, a red ring, the number
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.strokeStyle = '#d8191b'; c.lineWidth = r * 0.22; c.beginPath(); c.arc(x, y, r * 0.86, 0, 7); c.stroke();
    c.fillStyle = '#111'; c.font = '700 ' + Math.round(r * (n >= 100 ? 0.78 : 0.95)) + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), x, y + r * 0.05);
  }
  function car(x, y, w) {               // the car ahead, from behind
    const h = w * 0.62;
    c.fillStyle = '#c9ced6'; c.beginPath(); c.moveTo(x - w * 0.36, y - h * 0.55); c.lineTo(x + w * 0.36, y - h * 0.55); c.lineTo(x + w * 0.46, y - h * 0.1); c.lineTo(x - w * 0.46, y - h * 0.1); c.closePath(); c.fill();
    c.fillStyle = '#5a626d'; c.fillRect(x - w * 0.3, y - h * 0.48, w * 0.6, h * 0.28);
    c.fillStyle = '#d8dde4'; c.fillRect(x - w * 0.5, y - h * 0.12, w, h * 0.42);
    c.fillStyle = '#e04a3f'; c.fillRect(x - w * 0.46, y - h * 0.04, w * 0.2, h * 0.1); c.fillRect(x + w * 0.26, y - h * 0.04, w * 0.2, h * 0.1);
    c.fillStyle = '#2a2f36'; c.fillRect(x - w * 0.44, y + h * 0.28, w * 0.18, h * 0.14); c.fillRect(x + w * 0.26, y + h * 0.28, w * 0.18, h * 0.14);
  }
  // (1.23.0: compact, in the HUD's free left part - the car ahead 250, 148 to the wheel at 250, 283 (under AK HUD Info's
  // blind-spot cars at 100 - 145, over the speed's row at 326); the set speed, the next
  // limit and no overtaking in a column at 156 - clear of the speed's row and AK HUD Info's signs down the middle)
  function assist(x, y, set, next, noPass) {    // the driving assistant: the car ahead, the distance (green bars), the lanes kept, steering, the set speed
    const G = '#4cd964';
    car(x, y + 18, 54);
    for (let i = 0; i < 4; i++) {
      const t = y + 40 + i * 12, half = 28 + i * 6;
      c.fillStyle = 'rgba(76,217,100,' + (0.95 - i * 0.12) + ')'; c.beginPath(); c.moveTo(x - half, t); c.lineTo(x + half, t); c.lineTo(x + half + 3, t + 8); c.lineTo(x - half - 3, t + 8); c.closePath(); c.fill();
    }
    c.strokeStyle = G; c.lineWidth = 3.5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x - 40, y + 30); c.lineTo(x - 66, y + 96); c.moveTo(x + 40, y + 30); c.lineTo(x + 66, y + 96); c.stroke();
    // steering assist: the wheel, and the lane change it may make (the arrow out to the left)
    c.beginPath(); c.arc(x, y + 120, 15, 0, 7); c.stroke();
    c.beginPath(); c.moveTo(x - 15, y + 117); c.lineTo(x + 15, y + 117); c.moveTo(x, y + 120); c.lineTo(x, y + 135); c.stroke();
    c.beginPath(); c.moveTo(x - 24, y + 112); c.lineTo(x - 44, y + 90); c.stroke();
    c.fillStyle = G; c.beginPath(); c.moveTo(x - 50, y + 82); c.lineTo(x - 36, y + 86); c.lineTo(x - 46, y + 97); c.closePath(); c.fill();
    // the column at the left: the next limit, no overtaking, the set speed under its symbol (an arc with a mark)
    const cx = 156;
    if (next) {
      const sy = y + 12;
      c.fillStyle = '#fff'; c.beginPath(); c.arc(cx, sy, 17, 0, 7); c.fill(); c.strokeStyle = '#111'; c.lineWidth = 2.5; c.beginPath(); c.arc(cx, sy, 14.5, 0, 7); c.stroke();
      c.fillStyle = '#111'; c.font = '700 ' + (next >= 100 ? 13 : 16) + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(next), cx, sy + 1);
    }
    if (noPass) noPassing(cx, y + 54, 17);
    c.strokeStyle = G; c.lineWidth = 3.5;
    c.beginPath(); c.arc(cx, y + 104, 15, Math.PI * 1.15, Math.PI * 1.85); c.stroke();
    c.beginPath(); c.moveTo(cx - 8, y + 86); c.lineTo(cx - 12, y + 79); c.stroke();
    c.fillStyle = G; numFont(c, 30, 700); c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(String(set), cx, y + 132);
  }
  function noPassing(x, y, r) {         // no overtaking: a red ring, a red car beside a black one
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.strokeStyle = '#d8191b'; c.lineWidth = r * 0.22; c.beginPath(); c.arc(x, y, r * 0.86, 0, 7); c.stroke();
    const one = (cx, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(cx - r * 0.17, y - r * 0.24); c.lineTo(cx + r * 0.17, y - r * 0.24); c.lineTo(cx + r * 0.25, y - r * 0.02); c.lineTo(cx + r * 0.25, y + r * 0.2); c.lineTo(cx - r * 0.25, y + r * 0.2); c.lineTo(cx - r * 0.25, y - r * 0.02); c.closePath(); c.fill(); c.fillStyle = '#fff'; c.fillRect(cx - r * 0.12, y - r * 0.18, r * 0.24, r * 0.12); };
    one(x - r * 0.27, '#d8191b'); one(x + r * 0.27, '#111');
  }
  /* (1.23.0) placed as the owner's picture of the car's HUD at work (Dec 5 2026, 1920 x 1080: this 800 x 480 at 2.08
     from 108, 210 - fitted on AK HUD Info's light, signs, camera and readouts, which it draws as there): the content in
     the HUD's middle - the limit and the speed at the foot on the left, the street, the turn with its distance and the
     lanes on the right; AK HUD Info's layers between and around them. Original drawings, the shapes of that picture. */
  const ORANGE = '#ff8a2a', PEACH = '#ffd2a6', GREY = '#8d97a4';
  function turnArrow(x, y, w, h) {      // the turn: a stem up from the left, curving right into the head; orange, paler down the stem
    const g = c.createLinearGradient(x, y + h, x + w, y);
    g.addColorStop(0, PEACH); g.addColorStop(0.55, '#ffab5e'); g.addColorStop(1, ORANGE);
    const sw = w * 0.27;
    c.strokeStyle = g; c.lineWidth = sw; c.lineCap = 'butt'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(x + sw / 2, y + h); c.lineTo(x + sw / 2, y + h * 0.56);
    c.quadraticCurveTo(x + sw / 2, y + h * 0.3, x + w * 0.45, y + h * 0.3); c.lineTo(x + w * 0.6, y + h * 0.3); c.stroke();
    c.fillStyle = ORANGE; c.beginPath(); c.moveTo(x + w, y + h * 0.3); c.lineTo(x + w * 0.58, y); c.lineTo(x + w * 0.58, y + h * 0.6); c.closePath(); c.fill();
  }
  function lanes(x, y, w, h, n, take) { // the lanes: n of them, solid at the sides, dashed between; straight on, the one to take with the turn (orange)
    const lw = w / n;
    c.strokeStyle = GREY; c.lineWidth = 2; c.lineCap = 'butt';
    c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + h); c.moveTo(x + w, y); c.lineTo(x + w, y + h); c.stroke();
    c.setLineDash([4, 4]); c.beginPath(); for (let i = 1; i < n; i++) { c.moveTo(x + i * lw, y); c.lineTo(x + i * lw, y + h); } c.stroke(); c.setLineDash([]);
    for (let i = 0; i < n; i++) {
      const cx = x + i * lw + lw / 2, turn = i === take, col = turn ? ORANGE : '#a9b3c0';
      c.strokeStyle = c.fillStyle = col; c.lineWidth = 2.6; c.lineCap = 'butt';
      c.beginPath();
      if (turn) { c.moveTo(cx - lw * 0.18, y + h * 0.95); c.lineTo(cx - lw * 0.18, y + h * 0.55); c.quadraticCurveTo(cx - lw * 0.18, y + h * 0.36, cx + lw * 0.05, y + h * 0.36); c.lineTo(cx + lw * 0.12, y + h * 0.36); }
      else { c.moveTo(cx, y + h * 0.95); c.lineTo(cx, y + h * 0.22); }
      c.stroke();
      c.beginPath();
      if (turn) { const ax = cx + lw * 0.32, ay = y + h * 0.36; c.moveTo(ax, ay); c.lineTo(ax - lw * 0.22, ay - h * 0.13); c.lineTo(ax - lw * 0.22, ay + h * 0.13); }
      else { c.moveTo(cx, y + h * 0.04); c.lineTo(cx - lw * 0.15, y + h * 0.26); c.lineTo(cx + lw * 0.15, y + h * 0.26); }
      c.closePath(); c.fill();
    }
  }
  /** v: the car's values; x: the extras (limit, hudSize full | low, guiding: a route guided, assist: the driving assistant's set speed, 0 off); waze: the app's map is on the HUD */
  function draw(v, x, waze, route) {
    const now = performance.now(), dt = Math.min(1, (now - (S.lastT || now)) / 1000); S.lastT = now;
    const speed = Math.round(Number(v.speed) || 0), low = x.hudSize === 'low', nav = x.guiding === true && !waze, limit = Number(x.limit) || 0;
    // (the turn coming nearer at the car's speed; passed: the next one)
    S.dist -= (Number(v.speed) || 0) / 3.6 * dt; if (S.dist < 0) S.dist = 400;
    if (route && typeof route.dist === 'number') S.dist = route.dist;      // (1.25.0: the server's, which the map pictures and Turn View show too)
    const H = low ? 264 : 480;
    if (cv.height !== H) cv.height = H;
    c.clearRect(0, 0, 800, H);
    // (reduced height: the apps' layers show their lower 264 rows, so the same places 216 higher; the street, above, left out)
    const dy = low ? -216 : 0;
    c.textBaseline = 'alphabetic';
    if (nav) {
      if (!low) { c.fillStyle = '#f2f4f7'; textFont(c, 25, 700); c.textAlign = 'center'; c.fillText('세종대로', 588, 177); }
      const d = S.dist >= 100 ? Math.round(S.dist / 50) * 50 : Math.round(S.dist / 10) * 10;
      // (reduced height: the turn left of the lanes, its distance right of them - clear of AK HUD Info's readouts under them)
      if (low) { turnArrow(502, 38, 34, 34); c.fillStyle = '#f2f4f7'; numFont(c, 26); c.textAlign = 'left'; c.fillText(d + ' m', 642, 66); }
      else { turnArrow(521, 203, 45, 44); c.fillStyle = '#f2f4f7'; numFont(c, 27); c.textAlign = 'left'; c.fillText(d + ' m', 580, 220); }
      lanes(547, 256 + dy, 82, 33, 3, 2);
    }
    const acc = Number(x.assist) || 0;
    if (acc && !low) assist(250, 148, acc, limit && limit < 100 ? 100 : limit && limit < 120 ? 120 : 0, !!limit);
    if (limit) sign(172, 352 + dy, 26, limit);
    // the speed: its figures ending at 294 on a bar, km/h beside on its own bar (the sign leaves the baseline in the middle)
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#fff'; numFont(c, 50, 700); c.textAlign = 'right';
    c.fillText(String(speed), 294, 373 + dy);
    const sw = c.measureText(String(speed)).width;
    numFont(c, 21, 700); c.textAlign = 'left'; c.fillText('km/h', 303, 349 + dy);
    c.fillStyle = 'rgba(235,238,242,.9)';
    c.fillRect(Math.min(221, 294 - sw - 4), 326 + dy, Math.max(72, sw + 4), 3); c.fillRect(301, 326 + dy, 40, 3);
    if (acc && limit && low) noPassing(372, 352 + dy, 20);
  }
  return { draw };
}
