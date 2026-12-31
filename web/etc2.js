/* ETC2 RGBA8 (GL_COMPRESSED_RGBA8_ETC2_EAC) 와 ETC2 RGB8 을 RGBA 바이트로 푼다. WebGL 1 에는 ETC2 가 없는 PC 가 대부분이라 직접 푼다.
   d: Uint8Array (4x4 블록마다 16바이트, rgb 는 8바이트), w · h: 4 의 배수 -> Uint8Array(w * h * 4) */
const ETC_T = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
const ETC_D = [3, 6, 11, 16, 23, 32, 41, 64];
const EAC_T = [[-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
  [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10], [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
  [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8]];
export function decodeEtc2(d, w, h, alpha) {
  const out = new Uint8Array(w * h * 4), c8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const x4 = (v) => v * 17, x5 = (v) => (v << 3) | (v >> 2), x6 = (v) => (v << 2) | (v >> 4), x7 = (v) => (v << 1) | (v >> 6);
  let p = 0;
  for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4) {
    const at = (x, y) => ((by + y) * w + bx + x) * 4;
    if (alpha) {
      const base = d[p], mul = d[p + 1] >> 4, T = EAC_T[d[p + 1] & 15];
      const hi = (d[p + 2] << 16) | (d[p + 3] << 8) | d[p + 4], lo = (d[p + 5] << 16) | (d[p + 6] << 8) | d[p + 7];   // (24비트씩)
      for (let i = 0; i < 16; i++) { const v = i < 8 ? hi >> (21 - 3 * i) : lo >> (21 - 3 * (i - 8)); out[at(i >> 2, i & 3) + 3] = c8(base + T[v & 7] * mul); }
      p += 8;
    } else for (let i = 0; i < 16; i++) out[at(i & 3, i >> 2) + 3] = 255;
    const b0 = d[p], b1 = d[p + 1], b2 = d[p + 2], b3 = d[p + 3], ms = (d[p + 4] << 8) | d[p + 5], ls = (d[p + 6] << 8) | d[p + 7];
    p += 8;
    const idx = (i) => (((ms >> i) & 1) << 1) | ((ls >> i) & 1);         // (화소는 세로로 먼저: i = x * 4 + y)
    const put = (x, y, r, g, b) => { const o = at(x, y); out[o] = c8(r); out[o + 1] = c8(g); out[o + 2] = c8(b); };
    const paint = (P) => { for (let i = 0; i < 16; i++) { const q = P[idx(i)]; put(i >> 2, i & 3, q[0], q[1], q[2]); } };
    const add = (q, v) => [q[0] + v, q[1] + v, q[2] + v];
    let A, B;
    if (b3 & 2) {
      const s3 = (v) => ((v & 7) ^ 4) - 4, r = b0 >> 3, g = b1 >> 3, b = b2 >> 3, r2 = r + s3(b0), g2 = g + s3(b1), bl2 = b + s3(b2);
      if (r2 < 0 || r2 > 31) {                                             // T
        const P = [x4(((b0 >> 1) & 12) | (b0 & 3)), x4(b1 >> 4), x4(b1 & 15)], Q = [x4(b2 >> 4), x4(b2 & 15), x4(b3 >> 4)], k = ETC_D[((b3 >> 1) & 6) | (b3 & 1)];
        paint([P, add(Q, k), Q, add(Q, -k)]); continue;
      }
      if (g2 < 0 || g2 > 31) {                                             // H
        const P = [x4((b0 >> 3) & 15), x4(((b0 & 7) << 1) | ((b1 >> 4) & 1)), x4((b1 & 8) | ((b1 & 3) << 1) | (b2 >> 7))];
        const Q = [x4((b2 >> 3) & 15), x4(((b2 & 7) << 1) | (b3 >> 7)), x4((b3 >> 3) & 15)], n = (q) => (q[0] << 16) | (q[1] << 8) | q[2];
        const k = ETC_D[(b3 & 4) | ((b3 & 1) << 1) | (n(P) >= n(Q) ? 1 : 0)];
        paint([add(P, k), add(P, -k), add(Q, k), add(Q, -k)]); continue;
      }
      if (bl2 < 0 || bl2 > 31) {                                           // planar
        const O = [x6((b0 >> 1) & 63), x7(((b0 & 1) << 6) | ((b1 >> 1) & 63)), x6(((b1 & 1) << 5) | (b2 & 24) | ((b2 & 3) << 1) | (b3 >> 7))];
        const m1 = d[p - 4], m2 = d[p - 3], m3 = d[p - 2], m4 = d[p - 1];
        const H = [x6(((b3 >> 1) & 62) | (b3 & 1)), x7(m1 >> 1), x6(((m1 & 1) << 5) | (m2 >> 3))], V = [x6(((m2 & 7) << 3) | (m3 >> 5)), x7(((m3 & 31) << 2) | (m4 >> 6)), x6(m4 & 63)];
        const f = (x, y, i) => (x * (H[i] - O[i]) + y * (V[i] - O[i]) + 4 * O[i] + 2) >> 2;
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) put(x, y, f(x, y, 0), f(x, y, 1), f(x, y, 2));
        continue;
      }
      A = [x5(r), x5(g), x5(b)]; B = [x5(r2), x5(g2), x5(bl2)];
    } else { A = [x4(b0 >> 4), x4(b1 >> 4), x4(b2 >> 4)]; B = [x4(b0 & 15), x4(b1 & 15), x4(b2 & 15)]; }
    const TA = ETC_T[b3 >> 5], TB = ETC_T[(b3 >> 2) & 7], flip = b3 & 1;
    for (let i = 0; i < 16; i++) {
      const x = i >> 2, y = i & 3, second = flip ? y > 1 : x > 1, q = second ? B : A, T = second ? TB : TA, k = idx(i), v = k === 0 ? T[0] : k === 1 ? T[1] : k === 2 ? -T[0] : -T[1];
      put(x, y, q[0] + v, q[1] + v, q[2] + v);
    }
  }
  return out;
}
