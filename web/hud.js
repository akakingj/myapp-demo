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

  function sign(x, y, r, n) {           // a speed limit's sign: white, a red ring, the number
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.strokeStyle = '#d8191b'; c.lineWidth = r * 0.22; c.beginPath(); c.arc(x, y, r * 0.86, 0, 7); c.stroke();
    c.fillStyle = '#111'; c.font = '700 ' + Math.round(r * (n >= 100 ? 0.78 : 0.95)) + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), x, y + r * 0.05);
  }
  function car(x, y) {                  // the car ahead, from behind: 40 wide, 33 high, standing at y
    const P = (col, pts) => { c.fillStyle = col; c.beginPath(); pts.forEach(([a, b], i) => c[i ? 'lineTo' : 'moveTo'](x + a, y + b)); c.closePath(); c.fill(); };
    P('#d9dcd6', [[-13, -32], [13, -32], [16, -28], [19.5, -16], [19.5, -4], [17, -1], [-17, -1], [-19.5, -4], [-19.5, -16], [-16, -28]]);
    P('#2b2f33', [[-12.5, -27], [12.5, -27], [15.5, -18], [-15.5, -18]]);
    P('#6b5a52', [[-18, -12], [18, -12], [16, -5.5], [-16, -5.5]]);
    P('#b8392c', [[-18, -12], [-8, -11], [-9, -8], [-17, -8]]); P('#b8392c', [[18, -12], [8, -11], [9, -8], [17, -8]]);
    P('#e6e4da', [[-7, -10], [7, -10], [6, -5.5], [-6, -5.5]]);
    P('#f3f1e6', [[-19.5, -8], [-13, -5], [-13, -2.5], [-18.5, -2.5]]); P('#f3f1e6', [[19.5, -8], [13, -5], [13, -2.5], [18.5, -2.5]]);
  }
  // BMW's driving assistant as photos of the car's HUD show it (Dec 16 and 28 2026): one small block right over the
  // speed, its places measured in the photos (Dec 16's against AK HUD Info's rev counter and toll gate, whose places are
  // known). (1.40.3) The cruise control's parts in its green, the lines and the wheel in the
  // steering assist's colour. The cruise's chosen distance (1 - 4) is always that many separate bars
  // up from the wheel, never one filled band (the photos' glare only runs them together). A car ahead (lead) stands right
  // on the top bar, so a shorter distance has it lower; without one no car. Nothing over y 218
  function assist(set, stw, gapLevel, lead) {
    const cx = 275, on = stw && stw !== 'off', n = Number.isInteger(gapLevel) ? Math.max(1, Math.min(4, gapLevel)) : 4;
    const ACC = '#9fe63c', G = stw === 'yellow' ? '#e2d43a' : stw === 'red' ? '#ff4b3e' : ACC;
    const BOT = 287, STEP = 7.3, half = (y) => 29 - (BOT - y) * 0.275, top = BOT - n * STEP;
    const band = (y0, y1) => { c.beginPath(); c.moveTo(cx - half(y0), y0); c.lineTo(cx + half(y0), y0); c.lineTo(cx + half(y1), y1); c.lineTo(cx - half(y1), y1); c.closePath(); c.fill(); };
    c.fillStyle = c.strokeStyle = ACC; c.lineCap = 'round';
    if (set > 0) {
      // the cruise control's mark (an arc, a ball on a stem) over the set speed
      c.lineWidth = 3; c.beginPath(); c.arc(327, 251, 24.5, Math.PI * 1.5 - 0.68, Math.PI * 1.5 + 0.68); c.stroke();
      c.lineWidth = 2.4; c.beginPath(); c.moveTo(319, 227); c.lineTo(316.5, 222); c.stroke();
      c.beginPath(); c.arc(316, 221.5, 2.3, 0, 7); c.fill();
      numFont(c, 23, 600); c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(String(set), 327, 255);
      if (lead) car(cx, top - 4.5);
      c.fillStyle = ACC;
      for (let k = 0; k < n; k++) band(BOT - (k + 1) * STEP + 2, BOT - k * STEP);
    }
    if (on) {
      const y0 = set > 0 && lead ? 261 + (4 - n) * 4 : 261, x0 = 30 + (y0 - 261) * 0.457;
      c.fillStyle = c.strokeStyle = G; c.lineWidth = 4;
      c.beginPath(); c.moveTo(cx - x0, y0); c.lineTo(cx - 46, 296); c.moveTo(cx + x0, y0); c.lineTo(cx + 46, 296); c.stroke();
      // the wheel: its rim, a hub, two spokes across and one down; see-through between them
      const wy = 299.5;
      c.save(); c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(cx, wy, 20, 0, 7); c.fill(); c.restore();
      c.lineWidth = 3.4; c.beginPath(); c.arc(cx, wy, 19.5, 0, 7); c.stroke();
      c.beginPath(); c.ellipse(cx, wy + 0.5, 12.5, 8.5, 0, 0, 7); c.fill();
      c.fillRect(cx - 19, wy - 1, 38, 5);
      c.beginPath(); c.moveTo(cx - 8, wy + 5); c.lineTo(cx + 8, wy + 5); c.lineTo(cx + 4.5, wy + 19); c.lineTo(cx - 4.5, wy + 19); c.closePath(); c.fill();
    }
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
  /** v: the car's values; x: the extras (limit, hudSize full | low, guiding: a route guided, assist: the driving assistant's set speed, 0 off); waze: the app's map is on the HUD; lead: the camera has a car ahead in our lane */
  function draw(v, x, waze, route, held, lead) {
    const speed = Math.round(Number(v.speed) || 0), low = x.hudSize === 'low', nav = x.guiding === true && !waze && !held, limit = Number(x.limit) || 0;
    // the next turn's distance: the server's (Nav), as the map pictures and Turn View show it
    const dist = route && typeof route.dist === 'number' ? route.dist : 300;
    const H = low ? 264 : 480;
    if (cv.height !== H) cv.height = H;
    c.clearRect(0, 0, 800, H);
    // (reduced height: the apps' layers show their lower 264 rows, so the same places 216 higher; the street, above, left out)
    const dy = low ? -216 : 0;
    c.textBaseline = 'alphabetic';
    if (nav) {
      if (!low) { c.fillStyle = '#f2f4f7'; textFont(c, 25, 700); c.textAlign = 'center'; c.fillText('세종대로', 588, 177); }
      const d = dist >= 100 ? Math.round(dist / 50) * 50 : Math.round(dist / 10) * 10;
      // (reduced height: the turn left of the lanes, its distance right of them - clear of AK HUD Info's readouts under them)
      if (low) { turnArrow(502, 38, 34, 34); c.fillStyle = '#f2f4f7'; numFont(c, 26); c.textAlign = 'left'; c.fillText(d + ' m', 642, 66); }
      else { turnArrow(521, 203, 45, 44); c.fillStyle = '#f2f4f7'; numFont(c, 27); c.textAlign = 'left'; c.fillText(d + ' m', 580, 220); }
      lanes(547, 256 + dy, 82, 33, 3, 2);
    }
    const acc = Number(x.assist) || 0, stw = (x.adas && x.adas.stw) || 'off';
    if ((acc || stw !== 'off') && !low) assist(acc, stw, x.assistGap, !!lead);
    if (limit) sign(178, 355 + dy, 26, limit);
    // the speed: its figures ending at 299 on a bar, km/h beside on its own bar (the sign leaves the baseline in the middle)
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#fff'; numFont(c, 50, 700); c.textAlign = 'right';
    c.fillText(String(speed), 299, 374 + dy);
    const sw = c.measureText(String(speed)).width;
    numFont(c, 17, 700); c.textAlign = 'left'; c.fillText('km/h', 306, 350 + dy);
    c.fillStyle = 'rgba(235,238,242,.9)';
    c.fillRect(Math.min(223, 298 - sw - 4), 328 + dy, Math.max(76, sw + 5), 3); c.fillRect(304, 328 + dy, 40, 3);
    if (acc && limit && low) noPassing(376, 355 + dy, 20);
  }
  return { draw };
}
