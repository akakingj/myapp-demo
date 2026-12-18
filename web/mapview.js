// mapview.js - (1.25.0) the pictures in the cluster's map slot, drawn by the demo: a phone map (as Waze on the cluster
// shows it), the car's own map, and Turn View's front camera. Stand-ins with the layouts of those screens - original
// drawings, none of their artwork or logos. They move at the car's speed; with a route guided (the panel's 길 안내) they
// show the route and its next turn, the one the HUD shows (the server's Nav: right into 을지로).
// The demo's street only (세종대로): no place of the user's, ever.

const FONT = '"Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
const NUM = 'Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
// (1.25.4) the front camera's kinds (adas.js TYPES): what has wheels shows on the maps; the camera sees them all
const ROAD = new Set(['sedan', 'truck', 'bike', 'cyclist']);
// width, height (m) seen from behind
const LOOK = { sedan: [1.8, 1.45], truck: [2.4, 3.2], bike: [0.7, 1.6], cyclist: [0.6, 1.7], pedestrian: [0.5, 1.7] };

export function makeMapView({ cv, get }) {
  const c = cv.getContext('2d');
  const S = { odo: 0, lastT: 0, kind: null };
  let W = 1088, H = 480, k = 1;
  // (what is seen of the slot: the stock cluster its middle 746 of 1088; AK Cluster Layouts' window between the round dials,
  // about its middle half, under the driver camera's cover at the top middle - the readings stay in there, clear of the top)
  const VX0 = () => W * 0.25, VX1 = () => W * 0.75, VTOP = () => H * 0.16;

  const rr = (x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  const font = (px, wt, f) => { c.font = (wt || 600) + ' ' + Math.round(px * k) + 'px ' + (f || FONT); };
  const distText = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + ' km' : (d >= 100 ? Math.round(d / 50) * 50 : Math.max(0, Math.round(d / 10) * 10)) + ' m');
  /** a right turn's arrow (our own shape): a stem up, bending right into a head; at x, y (its box's top left), size s */
  function turnArrow(x, y, s, col, dir) {
    c.save(); c.translate(x + s / 2, y + s / 2); if (dir === 'left') c.scale(-1, 1);
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = s * 0.16; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(-s * 0.22, s * 0.46); c.lineTo(-s * 0.22, -s * 0.02); c.quadraticCurveTo(-s * 0.22, -s * 0.2, 0, -s * 0.2); c.lineTo(s * 0.14, -s * 0.2); c.stroke();
    c.beginPath(); c.moveTo(s * 0.44, -s * 0.2); c.lineTo(s * 0.12, -s * 0.44); c.lineTo(s * 0.12, s * 0.04); c.closePath(); c.fill();
    c.restore();
  }
  const clock = (plusMin) => { const n = new Date(Date.now() + plusMin * 60000); return n.getHours() + ':' + String(n.getMinutes()).padStart(2, '0'); };

  /* ------------------------------------------------------------------ the phone's map, from above (Waze's layout) */
  function phone(v, x, nav, world) {
    const night = !!x.night, g = nav && nav.on;
    const P = night ? { bg: '#1d2836', block: '#243245', road: '#3d4d63', edge: '#506580', main: '#566b86', txt: '#c9d5e3', card: '#2c3e55', cardTxt: '#ffffff', bar: '#16212e' }
      : { bg: '#e9e6df', block: '#dcd8cf', road: '#ffffff', edge: '#cfcac0', main: '#fff7dc', txt: '#4a5361', card: '#ffffff', cardTxt: '#1f2a37', bar: '#ffffff' };
    const ppm = 0.8 * k, cx = W / 2, cy = H * 0.7;
    const Y = (m) => cy - m * ppm;                    // m ahead -> y
    c.fillStyle = P.bg; c.fillRect(0, 0, W, H);
    // blocks: a city grid passing by (every 110 m a street across; parks now and then)
    const step = 110, off = S.odo % step;
    for (let i = -2; i < 6; i++) {
      const m0 = i * step - off;
      for (let j = -4; j <= 4; j++) {
        if (j === 0) continue;
        const bx = cx + (j > 0 ? 1 : -1) * 22 * k + (Math.abs(j) - 1) * (j > 0 ? 1 : -1) * 120 * k + (j < 0 ? -104 * k : 0);
        c.fillStyle = (Math.abs(i * 7 + j * 3 + Math.floor(S.odo / step)) % 9 === 0) ? (night ? '#21402f' : '#cfe5c4') : P.block;
        rr(bx, Y(m0 + step - 10), 104 * k, (step - 20) * ppm, 6 * k); c.fill();
      }
    }
    // the streets across, the main road up the middle
    c.fillStyle = P.road;
    for (let i = -2; i < 6; i++) { const m = i * step - off - 5; c.fillRect(0, Y(m + 5) - 5 * k, W, 10 * k); }
    for (let j = 1; j <= 4; j++) [-1, 1].forEach((sd) => { c.fillRect(cx + sd * (22 * k + (j - 1) * 120 * k + 112 * k) - 5 * k + (sd < 0 ? -8 * k : 0), 0, 10 * k, H); });
    c.fillStyle = P.edge; c.fillRect(cx - 21 * k, 0, 42 * k, H);
    c.fillStyle = P.main; c.fillRect(cx - 18 * k, 0, 36 * k, H);
    // the turn's street: at the turn's distance (guided), with its name
    const tm = g ? nav.dist : null;
    if (g) {
      c.fillStyle = P.edge; c.fillRect(cx, Y(tm) - 12 * k, W, 24 * k);
      c.fillStyle = P.main; c.fillRect(cx, Y(tm) - 10 * k, W, 20 * k);
      // the route: up to the turn, then right (a light-blue band, a darker edge)
      c.lineCap = 'round'; c.lineJoin = 'round';
      [[night ? '#0d5c99' : '#1f78c8', 22], [night ? '#33b5ff' : '#3fb2f5', 14]].forEach(([col, w]) => {
        c.strokeStyle = col; c.lineWidth = w * k; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx, Y(tm)); c.lineTo(W + 20, Y(tm)); c.stroke();
      });
      font(15, 600); c.fillStyle = P.txt; c.textAlign = 'left'; c.textBaseline = 'bottom';
      c.fillText(nav.next, cx + 150 * k, Y(tm) - 14 * k);
    }
    // the street's own name along the road
    c.save(); c.translate(cx - 30 * k, cy - 90 * k); c.rotate(-Math.PI / 2); font(14, 600); c.fillStyle = P.txt; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('세종대로', 0, 0); c.restore();
    // other cars: small dots where the camera sees them
    (world && world.objs || []).forEach((o) => { if (!ROAD.has(o.type) || o.z < 2 || o.z > 250) return; c.fillStyle = night ? '#8fa3bb' : '#9aa3ae'; rr(cx + o.lat * 4 * k - 4 * k, Y(o.z) - 7 * k, 8 * k, 14 * k, 3 * k); c.fill(); });
    // our car: a chevron (our own), white with a blue rim
    c.save(); c.translate(cx, cy); c.beginPath(); c.moveTo(0, -20 * k); c.lineTo(14 * k, 14 * k); c.lineTo(0, 6 * k); c.lineTo(-14 * k, 14 * k); c.closePath();
    c.fillStyle = '#ffffff'; c.strokeStyle = '#2a8ae0'; c.lineWidth = 4 * k; c.lineJoin = 'round'; c.stroke(); c.fill(); c.restore();
    // the next turn: a card at the top left - the arrow, the distance, the street
    if (g) {
      const bx = VX0() + 4 * k, by = VTOP(), bw = 250 * k, bh = 86 * k;
      c.fillStyle = P.card; c.shadowColor = '#0006'; c.shadowBlur = 12 * k; rr(bx, by, bw, bh, 14 * k); c.fill(); c.shadowBlur = 0;
      turnArrow(bx + 10 * k, by + 12 * k, 62 * k, P.cardTxt, nav.dir);
      font(30, 700, NUM); c.fillStyle = P.cardTxt; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(distText(nav.dist), bx + 86 * k, by + 42 * k);
      font(19, 600); c.fillStyle = night ? '#b7c6d8' : '#556070'; c.fillText(nav.next, bx + 86 * k, by + 70 * k);
    }
    // the bottom bar: arrival, time, distance left (guided); the speed in a round badge
    if (g) {
      const bh = 46 * k, by = H - bh - 10 * k, bw = Math.min(VX1() - VX0() - 110 * k, 400 * k), bx = W / 2 - bw / 2 + 40 * k;
      c.fillStyle = P.bar; c.shadowColor = '#0005'; c.shadowBlur = 10 * k; rr(bx, by, bw, bh, bh / 2); c.fill(); c.shadowBlur = 0;
      font(22, 700, NUM); c.fillStyle = P.cardTxt; c.textAlign = 'center'; c.textBaseline = 'middle';
      font(20, 700, NUM); c.fillText(clock(12) + ' 도착  ·  12분  ·  4.2 km', bx + bw / 2, by + bh / 2 + 1);
    }
    const sp = Math.round(Number(v.speed) || 0), r = 30 * k, sx = VX0() + 6 * k + r, sy = H - 14 * k - r;
    c.fillStyle = P.bar; c.strokeStyle = night ? '#506580' : '#cfd4da'; c.lineWidth = 3 * k; c.beginPath(); c.arc(sx, sy, r, 0, Math.PI * 2); c.fill(); c.stroke();
    font(24, 700, NUM); c.fillStyle = P.cardTxt; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(sp), sx, sy - 3 * k);
    font(10, 600); c.fillText('km/h', sx, sy + 14 * k);
  }

  /* --------------------------------------------- a ground plane seen from behind and above (the car's map, the camera) */
  function camera(hc, zc, yh, yCar) {
    const f = (yCar - yh) * zc / hc;
    return {
      f,
      P: (xm, zm) => { const s = f / Math.max(0.5, zm + zc); return [W / 2 + xm * s, yh + hc * s]; },
      poly(pts, fill) { c.beginPath(); pts.forEach(([xm, zm], i) => { const [px, py] = this.P(xm, zm); if (i) c.lineTo(px, py); else c.moveTo(px, py); }); c.closePath(); c.fillStyle = fill; c.fill(); },
    };
  }

  /* ------------------------------------------------------------------ the car's own map: 3D, from behind and above */
  function own(v, x, nav, world) {
    const night = !!x.night, g = nav && nav.on;
    const P = night ? { sky0: '#0b0f14', sky1: '#1a222c', ground: '#1c232c', block: '#262f3a', top: '#2f3a47', road: '#3a4552', txt: '#d6dde6', route: '#2f8fff', routeEdge: '#9cc9ff' }
      : { sky0: '#b9c7d6', sky1: '#e4e8ec', ground: '#e3e5e2', block: '#d2d5d6', top: '#c4c9cd', road: '#ffffff', txt: '#2a3240', route: '#2f7fe8', routeEdge: '#1a5cb8' };
    const yh = H * 0.24, cam = camera(55, 55, yh, H * 0.8);
    const sky = c.createLinearGradient(0, 0, 0, yh); sky.addColorStop(0, P.sky0); sky.addColorStop(1, P.sky1);
    c.fillStyle = sky; c.fillRect(0, 0, W, yh + 1);
    c.fillStyle = P.ground; c.fillRect(0, yh, W, H - yh);
    const FAR = 900, step = 90, off = S.odo % step, RW = 9;
    // blocks both sides, flat with a lighter roof edge (far first)
    for (let i = Math.ceil(FAR / step); i >= -1; i--) {
      const z0 = i * step - off + 8, z1 = z0 + step - 16;
      if (z1 < -50) continue;
      for (let j = 0; j < 5; j++) [-1, 1].forEach((sd) => {
        const x0 = sd * (RW + 6 + j * 60), x1 = sd * (RW + 6 + j * 60 + 48);
        cam.poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], (i + j) % 4 === 0 ? P.top : P.block);
      });
    }
    // streets across, the main road
    for (let i = Math.ceil(FAR / step); i >= -1; i--) { const z = i * step - off; cam.poly([[-400, z - 4], [400, z - 4], [400, z + 4], [-400, z + 4]], P.road); }
    cam.poly([[-RW, -60], [RW, -60], [RW, FAR], [-RW, FAR]], P.road);
    // the route: up the road to the turn, then right
    if (g) {
      const t = nav.dist, w = 3.2;
      cam.poly([[-w - 0.8, -60], [w + 0.8, -60], [w + 0.8, t + w + 0.8], [-w - 0.8, t + w + 0.8]], P.routeEdge);
      cam.poly([[0, t - w - 0.8], [400, t - w - 0.8], [400, t + w + 0.8], [0, t + w + 0.8]], P.routeEdge);
      cam.poly([[-w, -60], [w, -60], [w, t + w], [-w, t + w]], P.route);
      cam.poly([[0, t - w], [400, t - w], [400, t + w], [0, t + w]], P.route);
      // the turn's arrow on the route, just before it
      if (t > 8) {
        const a = [[-1.2, t - 26], [1.2, t - 26], [1.2, t - 10], [4.5, t - 10], [4.5, t - 13], [9, t - 7.5], [4.5, t - 2], [4.5, t - 5], [-1.2, t - 5]];
        cam.poly(a, '#ffffff');
      }
      const [lx, ly] = cam.P(14, t); font(15, 600); c.fillStyle = P.txt; c.textAlign = 'left'; c.textBaseline = 'bottom'; if (ly > yh + 6) c.fillText(nav.next, lx, ly - 4 * k);
    }
    // other cars on the road
    (world && world.objs || []).forEach((o) => { if (!ROAD.has(o.type) || o.z < 3 || o.z > 300) return; cam.poly([[o.lat - 0.9, o.z], [o.lat + 0.9, o.z], [o.lat + 0.9, o.z + 4.4], [o.lat - 0.9, o.z + 4.4]], night ? '#6d7d90' : '#8c96a2'); });
    // our car: a blue arrowhead on the road
    const [ax, ay] = cam.P(0, 0);
    c.save(); c.translate(ax, ay); c.beginPath(); c.moveTo(0, -22 * k); c.lineTo(17 * k, 12 * k); c.lineTo(0, 4 * k); c.lineTo(-17 * k, 12 * k); c.closePath();
    c.fillStyle = night ? '#ffffff' : '#1b4f9c'; c.strokeStyle = night ? '#2f8fff' : '#ffffff'; c.lineWidth = 3 * k; c.lineJoin = 'round'; c.stroke(); c.fill(); c.restore();
    // the street now, at the foot; the next turn at the top (within the middle the stock cluster shows)
    font(18, 600); c.fillStyle = P.txt; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.fillText('세종대로', W / 2, H - 10 * k);
    if (g) {
      const bx = VX0() + 4 * k, by = Math.max(VTOP(), yh + 10 * k);
      c.fillStyle = night ? '#000a' : '#ffffffd0'; rr(bx, by, 200 * k, 64 * k, 10 * k); c.fill();
      turnArrow(bx + 8 * k, by + 8 * k, 48 * k, night ? '#ffffff' : '#1b2533', nav.dir);
      font(26, 700, NUM); c.fillStyle = night ? '#ffffff' : '#1b2533'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(distText(nav.dist), bx + 66 * k, by + 33 * k);
    }
  }

  /* -------------------------------------------- Turn View: the front camera, the turn's chevrons laid on the road */
  function front(v, x, nav, world) {
    const night = !!x.night, g = nav && nav.on;
    const yh = H * 0.46, cam = camera(1.35, 2.5, yh, H * 1.18);
    const sky = c.createLinearGradient(0, 0, 0, yh);
    if (night) { sky.addColorStop(0, '#05070a'); sky.addColorStop(1, '#1a1f27'); } else { sky.addColorStop(0, '#8fa4b8'); sky.addColorStop(1, '#d3dbe2'); }
    c.fillStyle = sky; c.fillRect(0, 0, W, yh + 1);
    // the road: asphalt to the horizon, darker near
    const rd = c.createLinearGradient(0, yh, 0, H);
    if (night) { rd.addColorStop(0, '#272a2f'); rd.addColorStop(1, '#141619'); } else { rd.addColorStop(0, '#8d9095'); rd.addColorStop(1, '#55585d'); }
    c.fillStyle = rd; c.fillRect(0, yh, W, H - yh);
    const FAR = 400, tz = g ? nav.dist : null;
    // the buildings both sides: blocks of fronts, a gap where a street crosses (every 110 m; the turn's street)
    const step = 110, off = S.odo % step;
    const gaps = []; for (let i = -1; i < FAR / step + 1; i++) gaps.push(i * step - off + 55);
    if (tz !== null) gaps.push(tz);
    const fronts = [];
    for (let z = 0; z < FAR; z += 22) {
      const z0 = z - (S.odo % 22), z1 = z0 + 20;
      if (gaps.some((q) => z1 > q - 10 && z0 < q + 10)) continue;
      [-1, 1].forEach((sd) => fronts.push({ z0, z1, sd, h: 9 + (Math.abs(Math.floor((z + S.odo) / 22) * 7 + sd * 3) % 5) * 4 }));
    }
    fronts.sort((a, b) => b.z0 - a.z0).forEach((b) => {
      const xs = b.sd * 12, [x0, y0] = cam.P(xs, Math.max(0.2, b.z0)), [x1, y1] = cam.P(xs, b.z1);
      const s0 = cam.f / (Math.max(0.2, b.z0) + 2.5), s1 = cam.f / (b.z1 + 2.5);
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.lineTo(x1, y1 - (b.h - 1.35) * s1 - 1.35 * s1); c.lineTo(x0, y0 - (b.h - 1.35) * s0 - 1.35 * s0); c.closePath();
      const sh = Math.min(1, b.z0 / FAR);
      c.fillStyle = night ? `rgb(${24 + sh * 10},${27 + sh * 10},${33 + sh * 10})` : `rgb(${96 + sh * 70},${101 + sh * 70},${108 + sh * 70})`;
      c.fill();
      if (night) {   // lit windows
        c.fillStyle = '#e3c27a55';
        for (let r = 1; r < b.h / 3; r++) { const [wx, wy] = cam.P(xs, (b.z0 + b.z1) / 2); const s = cam.f / ((b.z0 + b.z1) / 2 + 2.5); if ((r + b.h) % 3) c.fillRect(wx - (b.sd > 0 ? 0 : 1.5 * s), wy - (r * 3) * s, 1.5 * s, 1.2 * s); }
      }
    });
    // the sidewalks, the lane lines (3 lanes of 3.5 m, ours the middle), dashes passing by
    const L = 3.5;
    cam.poly([[-12, 0.2], [-1.5 * L, 0.2], [-1.5 * L, FAR], [-12, FAR]], night ? '#2c2f35' : '#9b9da0');
    cam.poly([[1.5 * L, 0.2], [12, 0.2], [12, FAR], [1.5 * L, FAR]], night ? '#2c2f35' : '#9b9da0');
    const line = (xm, dashed, col) => {
      for (let z = dashed ? -(S.odo % 12) : 0; z < FAR; z += dashed ? 12 : FAR) {
        const z0 = Math.max(0.3, z), z1 = dashed ? z + 6 : FAR;
        if (z1 <= 0.3) continue;
        cam.poly([[xm - 0.08, z0], [xm + 0.08, z0], [xm + 0.08, z1], [xm - 0.08, z1]], col);
      }
    };
    line(-1.5 * L, false, '#e9e9e2'); line(1.5 * L, false, '#e9e9e2'); line(-0.5 * L, true, '#f2f2ea'); line(0.5 * L, true, '#f2f2ea');
    // the crossing street: the road widens across, a stop line
    if (tz !== null && tz > 1) { cam.poly([[-1.5 * L, tz - 9], [40, tz - 9], [40, tz + 9], [-1.5 * L, tz + 9]], night ? '#1f2226' : '#75787d'); cam.poly([[-1.5 * L, tz - 10.5], [1.5 * L, tz - 10.5], [1.5 * L, tz - 10], [-1.5 * L, tz - 10]], '#f0f0e8'); }
    // the others: cars and trucks from behind (their rear lights), bikes, people
    (world && world.objs || []).slice().sort((a, b) => b.z - a.z).forEach((o) => {
      if (o.z < 2 || o.z > 180 || o.move === 'oncoming') return;
      const [wd, ht] = LOOK[o.type] || LOOK.sedan;
      const [px, py] = cam.P(o.lat, o.z), s = cam.f / (o.z + 2.5), w = wd * s, h = ht * s;
      c.fillStyle = night ? '#0d0f12' : '#30343a'; rr(px - w / 2, py - h, w, h, Math.min(6, w * 0.12)); c.fill();
      if (/sedan|truck/.test(o.type)) {
        c.fillStyle = night ? '#ff3b30' : '#b3261e'; const lw = w * 0.18, lh = h * 0.12;
        c.fillRect(px - w / 2 + w * 0.06, py - h * 0.55, lw, lh); c.fillRect(px + w / 2 - w * 0.06 - lw, py - h * 0.55, lw, lh);
        if (night) { c.fillStyle = '#ff3b3033'; c.beginPath(); c.arc(px, py - h * 0.5, w * 0.8, 0, Math.PI * 2); c.fill(); }
      }
    });
    // the turn: chevrons on our lane up to the street, then bending right into it
    if (tz !== null && tz > 3 && tz < 130) {
      const pts = [];
      for (let z = Math.max(5, tz - 70); z < tz - 3; z += 6) pts.push([0, z, 0]);
      for (let a = 0; a <= 1.0001; a += 0.25) pts.push([3.5 * (1 - Math.cos(a * Math.PI / 2)) * 2, tz - 3 + 6 * Math.sin(a * Math.PI / 2), a * Math.PI / 2]);
      for (let xm = 8; xm < 30; xm += 5) pts.push([xm, tz + 3, Math.PI / 2]);
      const tt = performance.now() / 1000;
      pts.forEach(([xm, zm, ang], i) => {
        const s = cam.f / (zm + 2.5), [px, py] = cam.P(xm, zm);
        const pulse = 0.55 + 0.45 * Math.max(0, Math.sin(tt * 4 - i * 0.6));
        c.save(); c.translate(px, py); c.scale(1, 0.38); c.rotate(ang);
        const q = s * 1.4;
        c.beginPath(); c.moveTo(-0.9 * q, 0.35 * q); c.lineTo(0, -0.55 * q); c.lineTo(0.9 * q, 0.35 * q); c.lineTo(0.9 * q, 0.85 * q); c.lineTo(0, -0.05 * q); c.lineTo(-0.9 * q, 0.85 * q); c.closePath();
        c.fillStyle = `rgba(64,200,255,${0.9 * pulse})`; c.shadowColor = '#40c8ff'; c.shadowBlur = 10 * k; c.fill(); c.restore();
      });
      c.shadowBlur = 0;
    }
    // the camera: a vignette, a fine grain
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.62); vg.addColorStop(0, '#0000'); vg.addColorStop(1, '#000a');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    // the turn's box at the top (distance, street) and the camera's own mark
    if (g) {
      const bw = 230 * k, bh = 60 * k, bx = VX0() + 4 * k, by = VTOP();
      c.fillStyle = '#000000b0'; rr(bx, by, bw, bh, 12 * k); c.fill();
      turnArrow(bx + 8 * k, by + 8 * k, 44 * k, '#40c8ff', nav.dir);
      font(26, 700, NUM); c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(distText(nav.dist), bx + 62 * k, by + bh / 2 - 9 * k);
      font(15, 600); c.fillStyle = '#c8d4e0'; c.fillText(nav.next, bx + 62 * k, by + bh / 2 + 15 * k);
    }
    font(12, 600); c.fillStyle = '#ffffffaa'; c.textAlign = 'right'; c.textBaseline = 'bottom'; c.fillText('● 전방 카메라', VX1() - 6 * k, H - 10 * k);
  }

  /** kind: 'phone' | 'own' | 'front' | null (not drawn); the size: the slot's, in the cluster's pixels */
  function draw(kind, w, h, stockPanel = false) {
    const now = performance.now(), dt = Math.min(0.25, (now - (S.lastT || now)) / 1000); S.lastT = now;
    const { v, x, nav, world } = get();
    S.odo += (Number(v.speed) || 0) / 3.6 * dt;
    if (!kind) return;
    w = Math.max(64, Math.round(w)); h = Math.max(32, Math.round(h));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    W = w; H = h; k = h / 480;
    c.save(); c.textBaseline = 'alphabetic';
    // Stock-style cluster uses a subdued navigation palette even in daylight.
    // Keep the apps view, camera and shared external window unmodified.
    const mapValues = stockPanel && kind !== 'front' ? { ...(x || {}), night: true } : (x || {});
    try { (kind === 'phone' ? phone : kind === 'own' ? own : front)(v || {}, mapValues, nav || null, world || null); } finally { c.restore(); }
    // (1.30.2) the stock cluster: the map as dim as its black LCD (colours muted, darker), the camera's picture as it is
    if (stockPanel && kind !== 'front') {
      c.save();
      c.globalCompositeOperation = 'saturation'; c.fillStyle = '#808080'; c.globalAlpha = 0.55; c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = 'source-over'; c.fillStyle = '#020409'; c.globalAlpha = 0.5; c.fillRect(0, 0, W, H);
      c.restore();
    }
  }
  return { draw };
}
