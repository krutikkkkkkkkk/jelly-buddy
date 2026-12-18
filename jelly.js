(() => {
  'use strict';

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const statusEl = document.getElementById('status');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- the cast ----------
  const COLOURS = [
    '#ff3b30', '#ff8a1c', '#ffd60a', '#82e33a', '#2ec4ff', '#1f6bff', '#b31fe0',
    '#e7b5ff', '#ff1f9b', '#ffb4d2', '#f0ddb0', '#6cf0d6', '#17d15a', '#b7c2ff',
  ];
  const SHAPES = ['pebble', 'squircle', 'clover', 'flower', 'bean', 'round', 'cloud', 'kiss'];
  // the row you start with: shape, colour, accessory
  const LINEUP = [
    ['pebble', 5, 'none'],
    ['clover', 3, 'none'],
    ['squircle', 2, 'none'],
    ['flower', 8, 'none'],
    ['bean', 0, 'none'],
  ];
  const MAX_BUDDIES = 6;

  let material = 'jelly';
  let eyeStyle = 'dots';
  let bodies = [];
  let selected = null;
  let statusTimer = 0;
  let editing = false;
  let made = 0;

  function rng(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // each shape is a closed outline in polar form, nudged by a seed so no two are quite alike
  function blobSVG(kind, colour, seed) {
    const r = rng(seed);
    const ph = () => r() * Math.PI * 2;
    let f, sx = 1, sy = 1;
    switch (kind) {
      case 'pebble': { const a = ph(), b = ph(), c = ph(); f = (t) => 1 + 0.1 * Math.cos(2 * t + a) + 0.08 * Math.cos(3 * t + b) + 0.03 * Math.cos(4 * t + c); break; }
      case 'clover': f = (t) => 1 + 0.15 * Math.cos(4 * t + Math.PI); break;
      case 'flower': f = (t) => 1 + 0.11 * Math.cos(5 * t - Math.PI / 2); break;
      case 'bean': { const a = ph(); f = (t) => 1 + 0.07 * Math.cos(2 * t + a) + 0.13 * Math.cos(3 * t + a * 1.7); break; }
      case 'round': { const a = ph(); f = (t) => 1 + 0.035 * Math.cos(2 * t + a); break; }
      case 'cloud': f = (t) => 1 + 0.055 * Math.cos(6 * t - Math.PI / 2) + 0.05 * Math.cos(2 * t); sy = 0.9; break;
      case 'kiss': f = (t) => 1 + 0.12 * Math.cos(2 * t) - 0.1 * Math.max(0, Math.cos(t + Math.PI / 2)) ** 8; sy = 0.86; break;
      default: f = null;
    }
    const N = 260, pts = [];
    for (let i = 0; i < N; i++) {
      const t = (i / N) * Math.PI * 2;
      let x, y;
      if (kind === 'squircle') {
        const c = Math.cos(t), s = Math.sin(t), e = 2 / 4.6;
        x = Math.sign(c) * Math.abs(c) ** e; y = Math.sign(s) * Math.abs(s) ** e;
        x *= 0.92; y *= 0.88;
      } else {
        const rr = f(t);
        x = rr * Math.cos(t) * sx; y = rr * Math.sin(t) * sy;
      }
      pts.push([120 + x * 100, 120 + y * 100]);
    }
    const d = 'M' + pts.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240"><path fill="${colour}" d="${d}"/></svg>`;
  }

  // ---------- SVG to texture ----------
  const TEX_MAX = 520;   // longest side of the rasterised SVG, in texture pixels
  const PAD = 18;        // room around it for the baked shading

  function mk(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  // give the SVG a definite pixel size so every browser rasterises it the same way
  function normaliseSVG(text, size) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
      throw new Error("That doesn't look like a valid SVG.");
    }
    const num = (name) => {
      const raw = svg.getAttribute(name) || '';
      return raw.includes('%') ? NaN : parseFloat(raw);
    };
    let w = num('width'), h = num('height');
    const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const hasVB = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
    if (!(w > 0 && h > 0)) {
      if (hasVB) { w = vb[2]; h = vb[3]; } else { w = 512; h = 512; }
    }
    if (!hasVB) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const k = size / Math.max(w, h);
    const sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k));
    svg.setAttribute('width', sw);
    svg.setAttribute('height', sh);
    if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return { text: new XMLSerializer().serializeToString(svg), w: sw, h: sh };
  }

  async function makeTexture(svgText, size = TEX_MAX) {
    const norm = normaliseSVG(svgText, size);
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error("The browser couldn't draw that SVG."));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(norm.text);
    });
    const w = norm.w + PAD * 2, h = norm.h + PAD * 2;
    const base = mk(w, h);
    const b = base.getContext('2d', { willReadFrequently: true });
    b.drawImage(img, PAD, PAD, norm.w, norm.h);
    let data;
    try { data = b.getImageData(0, 0, w, h).data; }
    catch (e) { throw new Error("That SVG uses something the browser won't let a page read back."); }

    const alpha = new Uint8Array(w * h);
    let x0 = w, y0 = h, x1 = -1, y1 = -1, r = 0, g = 0, bl = 0, n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = data[i + 3];
        alpha[y * w + x] = a;
        if (a > 40) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          r += data[i]; g += data[i + 1]; bl += data[i + 2]; n++;
        }
      }
    }
    if (!n) throw new Error('Nothing visible in that SVG.');
    return { w, h, base, rgba: data, alpha, bx: x0, by: y0, bw: x1 - x0 + 1, bh: y1 - y0 + 1, avg: [r / n, g / n, bl / n], skins: {} };
  }

  function skinFor(t) {
    if (!t.skins[material]) {
      t.skins[material] = material === 'jelly' ? bakeJelly(t) : bakeSoft(t, material === 'felt');
    }
    return t.skins[material];
  }

  // fine grain for felt, made once and tiled
  let fibreTile = null;
  function fibres() {
    if (fibreTile) return fibreTile;
    const s = 256, c = mk(s, s), g = c.getContext('2d');
    const img = g.createImageData(s, s);
    for (let i = 0; i < s * s; i++) {
      const v = 128 + (Math.random() - 0.5) * 120;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    g.lineCap = 'round';
    g.lineWidth = 0.8;
    for (let k = 0; k < 1400; k++) {
      const x = Math.random() * s, y = Math.random() * s, a = Math.random() * Math.PI * 2, l = 2 + Math.random() * 6;
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    fibreTile = c;
    return c;
  }

  // Soft-touch and felt: treat the shape as a puffy cushion. A blurred copy of its outline is the height,
  // and each pixel is lit by which way that height faces. Felt adds a sheen at the edges and fibres.
  function bakeSoft(t, felt) {
    const { w, h, rgba } = t;
    const M = Math.max(t.bw, t.bh);
    const hc = mk(w, h), hg = hc.getContext('2d', { willReadFrequently: true });
    hg.filter = `blur(${(M * 0.075).toFixed(1)}px)`;
    hg.drawImage(t.base, 0, 0);
    hg.filter = `blur(${(M * 0.025).toFixed(1)}px)`;
    hg.globalAlpha = 0.6;
    hg.drawImage(t.base, 0, 0);
    const hd = hg.getImageData(0, 0, w, h).data;
    const H = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) H[i] = Math.sqrt(hd[i * 4 + 3] / 255);

    let maxG = 1e-6;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (rgba[i * 4 + 3] < 8) continue;
      const g = Math.hypot(H[i + 1] - H[i - 1], H[i + w] - H[i - w]);
      if (g > maxG) maxG = g;
    }
    const S = 3.1 / maxG;
    let lx = -0.42, ly = -0.62, lz = 0.66;
    const ll = Math.hypot(lx, ly, lz); lx /= ll; ly /= ll; lz /= ll;
    let hx = lx, hy = ly, hz = lz + 1;
    const hl = Math.hypot(hx, hy, hz); hx /= hl; hy /= hl; hz /= hl;
    const specK = felt ? 0 : 0.2;

    const out = new ImageData(w, h), o = out.data;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, p = i * 4, a = rgba[p + 3];
      if (!a) continue;
      let nx = -(H[i + 1] - H[i - 1]) * S, ny = -(H[i + w] - H[i - w]) * S, nz = 1;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const diff = nx * lx + ny * ly + nz * lz;
      const lit = 0.6 + 0.5 * diff;
      const sp = specK * Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), 16) * 255;
      // the colour gets richer as it turns away from the light, rather than just greyer
      const deep = Math.max(0, 0.75 - diff) * 0.35;
      for (let c = 0; c < 3; c++) {
        const base = rgba[p + c];
        const rich = base * (1 - deep) + (base * base / 255) * deep;
        o[p + c] = Math.min(255, rich * lit + sp);
      }
      o[p + 3] = a;
    }
    const lit = mk(w, h);
    lit.getContext('2d').putImageData(out, 0, 0);
    if (!felt) return lit;

    const k = M / 300;
    const body = mk(w, h), g = body.getContext('2d');
    g.drawImage(lit, 0, 0);
    // velvet catches light at its edges
    const outside = mk(w, h), og = outside.getContext('2d');
    og.fillStyle = '#fff'; og.fillRect(0, 0, w, h);
    og.globalCompositeOperation = 'destination-out'; og.drawImage(t.base, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.filter = `blur(${(9 * k).toFixed(1)}px)`; g.globalAlpha = 0.3; g.drawImage(outside, 0, 0);
    g.filter = `blur(${(2.5 * k).toFixed(1)}px)`; g.globalAlpha = 0.18; g.drawImage(outside, 0, 0);
    g.filter = 'none';
    g.globalCompositeOperation = 'overlay';
    g.globalAlpha = 0.5;
    const pat = g.createPattern(fibres(), 'repeat');
    pat.setTransform(new DOMMatrix().scale(k * 1.4));
    g.fillStyle = pat; g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(t.base, 0, 0);
    // a fuzzy outline: a softened copy underneath the sharp one
    const skin = mk(w, h), s = skin.getContext('2d');
    s.filter = `blur(${(2.6 * k).toFixed(1)}px)`; s.globalAlpha = 0.9; s.drawImage(body, 0, 0);
    s.filter = `blur(${(0.6 * k).toFixed(1)}px)`; s.globalAlpha = 1; s.drawImage(body, 0, 0);
    s.filter = 'none';
    return skin;
  }

  // Jelly: darker towards the skin, a sheen, and two sharp rim lights
  function bakeJelly(t) {
    const { w, h, base } = t;
    const k = Math.max(t.bw, t.bh) / 300;
    const deep = `rgb(${t.avg.map((c) => Math.round(c * 0.38)).join(',')})`;
    const skin = mk(w, h), g = skin.getContext('2d');
    g.drawImage(base, 0, 0);

    const outside = mk(w, h), o = outside.getContext('2d');
    o.fillStyle = deep; o.fillRect(0, 0, w, h);
    o.globalCompositeOperation = 'destination-out';
    o.drawImage(base, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.filter = `blur(${(11 * k).toFixed(1)}px)`;
    g.globalAlpha = 0.55;
    g.drawImage(outside, 0, 0);
    g.filter = `blur(${(3 * k).toFixed(1)}px)`;
    g.globalAlpha = 0.3;
    g.drawImage(outside, 0, 0);
    g.filter = 'none';

    g.globalAlpha = 1;
    const sheen = g.createLinearGradient(0, t.by, 0, t.by + t.bh);
    sheen.addColorStop(0, 'rgba(255,255,255,0.26)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.1)');
    g.fillStyle = sheen; g.fillRect(0, 0, w, h);
    const pool = g.createRadialGradient(t.bx + t.bw * 0.6, t.by + t.bh * 0.8, 0, t.bx + t.bw * 0.6, t.by + t.bh * 0.8, Math.max(t.bw, t.bh) * 0.45);
    pool.addColorStop(0, 'rgba(255,255,255,0.3)');
    pool.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = pool; g.fillRect(0, 0, w, h);

    const rim = (dx, dy, inset, blur, a) => {
      const c = mk(w, h), x = c.getContext('2d');
      x.drawImage(base, 0, 0);
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(base, dx * k, dy * k);
      x.globalCompositeOperation = 'source-in';
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
      g.filter = `blur(${(blur * k).toFixed(1)}px)`;
      g.globalAlpha = a;
      g.drawImage(c, inset * Math.sign(dx) * k, inset * Math.sign(dy) * k);
      g.filter = 'none';
    };
    rim(9, 9, 7, 1.4, 0.8);      // key light, top left
    rim(-6, -6, 6, 3, 0.28);     // bounce light, bottom right
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    return skin;
  }

  function alphaAt(t, u, v) {
    const x = Math.round(u), y = Math.round(v);
    if (x < 0 || y < 0 || x >= t.w || y >= t.h) return false;
    return t.alpha[y * t.w + x] > 40;
  }

  // monotone-chain convex hull; comes out with positive area, so (ey, -ex) points outwards
  function convexHull(xs, ys) {
    const idx = Array.from(xs, (_, i) => i).sort((i, j) => xs[i] - xs[j] || ys[i] - ys[j]);
    const cross = (o, a, b) => (xs[a] - xs[o]) * (ys[b] - ys[o]) - (ys[a] - ys[o]) * (xs[b] - xs[o]);
    const lower = [], upper = [];
    for (const p of idx) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (let k = idx.length - 1; k >= 0; k--) {
      const p = idx[k];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1)).map((p) => [xs[p], ys[p]]);
    // drop the corners that matter least until it is a manageable polygon; it stays convex
    while (hull.length > 28) {
      let worst = 0, least = Infinity;
      for (let k = 0; k < hull.length; k++) {
        const a = hull[(k + hull.length - 1) % hull.length], b = hull[k], c = hull[(k + 1) % hull.length];
        const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
        if (area < least) { least = area; worst = k; }
      }
      hull.splice(worst, 1);
    }
    const out = new Float32Array(hull.length * 2);
    hull.forEach((p, k) => { out[k * 2] = p[0]; out[k * 2 + 1] = p[1]; });
    return out;
  }

  // look for a wide, solid row in the upper part of the artwork and sit the eyes on it
  function eyeLayout(t, uc) {
    const { bx, by, bw, bh, w, alpha } = t;
    const M = Math.max(bw, bh);
    let best = null;
    for (let y = Math.round(by + bh * 0.18); y <= by + bh * 0.6; y += 2) {
      let run = 0, start = 0, top = 0, topStart = 0;
      for (let x = bx; x <= bx + bw; x++) {
        if (x < bx + bw && alpha[y * w + x] > 40) { if (!run) start = x; run++; }
        else { if (run > top) { top = run; topStart = start; } run = 0; }
      }
      const score = top - Math.abs(y - (by + bh * 0.42)) * 0.35;
      if (!best || score > best.score) best = { score, y, x: topStart + top / 2, run: top };
    }
    const mid = (best.x + uc) / 2;
    const sep = Math.max(M * 0.16, Math.min(best.run * 0.42, bw * 0.3));
    const eyeR = Math.max(M * 0.07, Math.min(sep * 0.44, M * 0.12));
    return { mid, eyeR, home: [[mid - sep / 2, best.y], [mid + sep / 2, best.y]] };
  }

  // ---------- physics ----------
  const GRID = 11;                   // interior points along the longest side
  const SUB = 6;                     // physics steps per 1/60 s
  const H = 1 / (60 * SUB);
  const HOLD = 0.6;                  // how firmly each point is put back in its place in the body, every step
  const K_MODE = 1000;               // the body as a whole springs back from a squash, stretch or lean: the wobble
  const S_MIN = 0.62, S_MAX = 1.7;   // it can only be squashed or stretched this far, however hard it lands
  const K_UP = 34, C_UP = 5;         // like a roly-poly toy, it slowly gets back on its feet
  const BLEND = 0.3;                 // how much a squash bulges sideways instead of just shrinking
  const DAMP = 0.5;                  // air drag, per second
  const C_WOBBLE = 2.2;              // how fast the wobble itself settles, per second
  const GRIP = 6;                    // friction against the floor and each other, per second

  let W = 0, Hh = 0, dpr = 1, R = 100, sc = 1, floorY = 0, LEFT = 0;
  const grab = { body: null, x: 0, y: 0 };

  class Body {
    constructor(tex, opts) {
      this.tex = tex;
      this.label = opts.label || 'buddy';
      this.accessory = 'none';
      this.placed = false;
      this.pose = { cx: 0, cy: 0, rc: 1, rs: 0, t00: 1, t01: 0, t10: 0, t11: 1, g00: 1, g01: 0, g10: 0, g11: 1, scale: 1 };
      this.eyes = [0, 1].map(() => ({ u: 0, v: 0, x: 0, y: 0, pvx: 0, pvy: 0, has: false, ox: 0, oy: 0, ovx: 0, ovy: 0, er: 1, pr: 1 }));
      this.lastSpin = 0; this.touching = 0; this.quiet = 0; this.restless = 4 + Math.random() * 6;
      this.avx = 0; this.avy = 0;
      this.blinkAt = 1 + Math.random() * 4; this.blink = 0;
      this.buildPoints();
      this.placeEyes();
      this.setAccessory(opts.accessory || 'none');
    }

    // interior points for mass, plus points traced around the outline for contact
    buildPoints() {
      const t = this.tex, { bx, by, bw, bh, w, alpha } = t;
      const cell = Math.max(bw, bh) / GRID;
      const us = [], vs = [], edge = [];
      const add = (u, v, e) => { us.push(u); vs.push(v); edge.push(e); };
      const cols = Math.max(1, Math.round(bw / cell)), rows = Math.max(1, Math.round(bh / cell));
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
        const u = bx + (c * bw) / cols, v = by + (r * bh) / rows;
        if (alphaAt(t, u, v)) add(u, v, 0);
      }
      const step = Math.max(2, cell / 3);
      for (let y = by; y < by + bh; y += step) {
        const row = Math.round(y) * w;
        let l = -1, r = -1;
        for (let x = bx; x < bx + bw; x++) if (alpha[row + x] > 40) { if (l < 0) l = x; r = x; }
        if (l >= 0) { add(l, Math.round(y), 1); add(r + 1, Math.round(y), 1); }
      }
      for (let x = bx; x < bx + bw; x += step) {
        const col = Math.round(x);
        let tp = -1, bt = -1;
        for (let y = by; y < by + bh; y++) if (alpha[y * w + col] > 40) { if (tp < 0) tp = y; bt = y; }
        if (tp >= 0) { add(col, tp, 1); add(col, bt + 1, 1); }
      }
      const n = us.length;
      this.n = n;
      this.nu = Float32Array.from(us); this.nv = Float32Array.from(vs); this.edge = Uint8Array.from(edge);
      this.px = new Float32Array(n); this.py = new Float32Array(n);
      this.vx = new Float32Array(n); this.vy = new Float32Array(n);
      this.qx = new Float32Array(n); this.qy = new Float32Array(n);
      this.gw = new Float32Array(n); this.gox = new Float32Array(n); this.goy = new Float32Array(n);
      let uc = 0, vc = 0;
      for (let i = 0; i < n; i++) { uc += us[i]; vc += vs[i]; }
      this.uc = uc / n; this.vc = vc / n;
    }

    // size the body for the current row, in screen units
    fit() {
      const t = this.tex, n = this.n;
      this.disp = (2.3 * R) / Math.max(t.bw, t.bh);
      let a = 0, b = 0, d = 0, br = 0;
      for (let i = 0; i < n; i++) {
        const x = (this.nu[i] - this.uc) * this.disp, y = (this.nv[i] - this.vc) * this.disp;
        this.qx[i] = x; this.qy[i] = y;
        a += x * x; b += x * y; d += y * y;
        br = Math.max(br, Math.hypot(x, y));
      }
      const det = a * d - b * b || 1;
      this.I00 = d / det; this.I01 = -b / det; this.I10 = -b / det; this.I11 = a / det;
      this.reach = br * S_MAX;
      const ex = [], ey = [];
      for (let i = 0; i < n; i++) if (this.edge[i]) { ex.push(this.qx[i]); ey.push(this.qy[i]); }
      this.hull = convexHull(ex, ey);
      this.wh = new Float32Array(this.hull.length);
    }

    placeAt(cx, cy) {
      for (let i = 0; i < this.n; i++) {
        this.px[i] = cx + this.qx[i]; this.py[i] = cy + this.qy[i];
        this.vx[i] = 0; this.vy[i] = 0;
      }
      for (const e of this.eyes) { e.has = false; e.ox = 0; e.oy = 0; e.ovx = 0; e.ovy = 0; }
      this.placed = true;
      this.solvePose();
      this.worldHull();
    }

    // new size, same place and lean
    refit() {
      const { cx, cy, rc, rs } = this.pose;
      this.fit();
      for (let i = 0; i < this.n; i++) {
        this.px[i] = cx + rc * this.qx[i] - rs * this.qy[i];
        this.py[i] = cy + rs * this.qx[i] + rc * this.qy[i];
        this.vx[i] = 0; this.vy[i] = 0;
      }
      for (const e of this.eyes) e.has = false;
      this.solvePose();
      this.worldHull();
    }

    topAt(u) {
      const t = this.tex, x = Math.round(u);
      for (let y = t.by; y < t.by + t.bh; y++) if (t.alpha[y * t.w + x] > 40) return y;
      return t.by;
    }

    placeEyes() {
      const { bx, by, bw, bh } = this.tex;
      const L = eyeLayout(this.tex, this.uc);
      const mid = L.mid;
      this.eyeR = L.eyeR;
      this.home = L.home;
      this.frogSpots = this.home.map(([u]) => {
        const fu = mid + (u - mid) * 1.25;
        return [fu, this.topAt(fu) + this.eyeR * 0.2];
      });
      this.beretAt = [bx + bw * 0.46, this.topAt(bx + bw * 0.46) + bh * 0.05];
    }

    setAccessory(a) {
      this.accessory = a;
      const spots = a === 'frog' ? this.frogSpots : this.home;
      this.eyes.forEach((e, k) => { e.u = spots[k][0]; e.v = spots[k][1]; e.has = false; e.ox = 0; e.oy = 0; e.ovx = 0; e.ovy = 0; });
    }

    // best-fit centre, rotation and stretch of the current points against the rest shape
    solvePose() {
      const n = this.n, px = this.px, py = this.py, qx = this.qx, qy = this.qy, P = this.pose;
      let cx = 0, cy = 0;
      for (let i = 0; i < n; i++) { cx += px[i]; cy += py[i]; }
      cx /= n; cy /= n;
      let dot = 0, cross = 0, a00 = 0, a01 = 0, a10 = 0, a11 = 0;
      for (let i = 0; i < n; i++) {
        const rx = px[i] - cx, ry = py[i] - cy;
        dot += qx[i] * rx + qy[i] * ry;
        cross += qx[i] * ry - qy[i] * rx;
        a00 += rx * qx[i]; a01 += rx * qy[i]; a10 += ry * qx[i]; a11 += ry * qy[i];
      }
      const ang = Math.atan2(cross, dot);
      const c = Math.cos(ang), s = Math.sin(ang);
      let l00 = a00 * this.I00 + a01 * this.I10, l01 = a00 * this.I01 + a01 * this.I11;
      let l10 = a10 * this.I00 + a11 * this.I10, l11 = a10 * this.I01 + a11 * this.I11;
      P.cx = cx; P.cy = cy; P.rc = c; P.rs = s;
      // split the stretch into its two principal amounts, limit them, and put it back together
      const e = (l00 + l11) / 2, f = (l00 - l11) / 2, gg = (l10 + l01) / 2, hh = (l10 - l01) / 2;
      const q = Math.hypot(e, hh), rr = Math.hypot(f, gg);
      const a1 = Math.atan2(gg, f), a2 = Math.atan2(hh, e);
      const s1 = Math.min(S_MAX, Math.max(S_MIN, q + rr)), s2 = Math.min(S_MAX, Math.max(S_MIN, q - rr));
      const th = (a2 - a1) / 2, ph = (a2 + a1) / 2;
      const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ph), sp = Math.sin(ph);
      if (q - rr > 0.05) {
        l00 = cp * s1 * ct - sp * s2 * st; l01 = -cp * s1 * st - sp * s2 * ct;
        l10 = sp * s1 * ct + cp * s2 * st; l11 = -sp * s1 * st + cp * s2 * ct;
        const det = s1 * s2;
        P.t00 = l00; P.t01 = l01; P.t10 = l10; P.t11 = l11;
        const k = 1 / Math.sqrt(det);
        P.g00 = l00 * k; P.g01 = l01 * k; P.g10 = l10 * k; P.g11 = l11 * k;
        P.scale = Math.sqrt(det);
      } else {
        P.t00 = P.g00 = c; P.t01 = P.g01 = -s; P.t10 = P.g10 = s; P.t11 = P.g11 = c;
        P.scale = 1;
      }
    }

    // gravity, the pull back into shape, the hand, the floor and the walls
    integrate() {
      this.solvePose();
      const n = this.n, px = this.px, py = this.py, vx = this.vx, vy = this.vy, qx = this.qx, qy = this.qy;
      const P = this.pose, g = 2200 * sc;
      const m00 = BLEND * P.g00 + (1 - BLEND) * P.rc, m01 = BLEND * P.g01 - (1 - BLEND) * P.rs;
      const m10 = BLEND * P.g10 + (1 - BLEND) * P.rs, m11 = BLEND * P.g11 + (1 - BLEND) * P.rc;
      const held = grab.body === this;
      const turn = held ? 0 : -K_UP * Math.atan2(P.rs, P.rc) - C_UP * this.lastSpin;
      const drag = Math.exp(-DAMP * H);
      let touching = 0;
      for (let i = 0; i < n; i++) {
        let fx = K_MODE * (P.cx + m00 * qx[i] + m01 * qy[i] - px[i]) - turn * (py[i] - P.cy);
        let fy = K_MODE * (P.cy + m10 * qx[i] + m11 * qy[i] - py[i]) + g + turn * (px[i] - P.cx);
        if (held) {
          const w = this.gw[i];
          fx += w * 900 * (grab.x + this.gox[i] - px[i]) - w * 18 * vx[i];
          fy += w * 900 * (grab.y + this.goy[i] - py[i]) - w * 18 * vy[i];
        }
        vx[i] = (vx[i] + fx * H) * drag;
        vy[i] = (vy[i] + fy * H) * drag;
        px[i] += vx[i] * H; py[i] += vy[i] * H;
        if (py[i] > floorY) { py[i] = floorY; if (vy[i] > 0) vy[i] *= -0.15; touching++; }
        if (py[i] < 0) { py[i] = 0; if (vy[i] < 0) vy[i] *= -0.4; }
        if (px[i] < LEFT) { px[i] = LEFT; if (vx[i] < 0) vx[i] *= -0.4; }
        if (px[i] > W) { px[i] = W; if (vx[i] > 0) vx[i] *= -0.4; }
      }
      this.touching = touching;
      this.onFloor = touching > 0;
    }

    worldHull() {
      const P = this.pose, h = this.hull, o = this.wh;
      for (let k = 0; k < h.length; k += 2) {
        o[k] = P.cx + P.t00 * h[k] + P.t01 * h[k + 1];
        o[k + 1] = P.cy + P.t10 * h[k] + P.t11 * h[k + 1];
      }
    }

    contains(x, y) {
      const h = this.wh, m = h.length / 2;
      for (let e = 0; e < m; e++) {
        const x0 = h[e * 2], y0 = h[e * 2 + 1], f = ((e + 1) % m) * 2;
        if ((x - x0) * (h[f + 1] - y0) - (y - y0) * (h[f] - x0) > 0) return false;
      }
      return m > 2;
    }

    // put every point back where the body's current stretch says it belongs. The floor and the neighbours
    // only ever touch a few points; this is what passes their push on to the whole body.
    project() {
      const n = this.n, px = this.px, py = this.py, vx = this.vx, vy = this.vy, qx = this.qx, qy = this.qy;
      this.solvePose();
      const P = this.pose;
      let mvx = 0, mvy = 0, spin = 0, inertia = 0;
      for (let i = 0; i < n; i++) {
        const dx = HOLD * (P.cx + P.t00 * qx[i] + P.t01 * qy[i] - px[i]);
        const dy = HOLD * (P.cy + P.t10 * qx[i] + P.t11 * qy[i] - py[i]);
        px[i] += dx; py[i] += dy;
        vx[i] += dx / H; vy[i] += dy / H;
        mvx += vx[i]; mvy += vy[i];
      }
      mvx /= n; mvy /= n;
      for (let i = 0; i < n; i++) {
        const rx = px[i] - P.cx, ry = py[i] - P.cy;
        spin += rx * (vy[i] - mvy) - ry * (vx[i] - mvx);
        inertia += rx * rx + ry * ry;
      }
      spin /= inertia || 1;
      this.lastSpin = spin; this.avx = mvx; this.avy = mvy;
      // settle the wobble (everything that is not plain travel or tumbling), and grip whatever it rests on
      const settle = 1 - Math.exp(-C_WOBBLE * H);
      const grip = this.touching ? Math.exp(-GRIP * H) : 1;
      for (let i = 0; i < n; i++) {
        const rx = px[i] - P.cx, ry = py[i] - P.cy;
        vx[i] += settle * (mvx - spin * ry - vx[i]);
        vy[i] += settle * (mvy + spin * rx - vy[i]);
        vx[i] *= grip;
      }
    }

    shift(dx, dy) {
      for (let i = 0; i < this.n; i++) { this.px[i] += dx; this.py[i] += dy; }
      for (let k = 0; k < this.wh.length; k += 2) { this.wh[k] += dx; this.wh[k + 1] += dy; }
      this.pose.cx += dx; this.pose.cy += dy;
    }

    kick(ix, iy) {
      for (let i = 0; i < this.n; i++) { this.vx[i] += ix; this.vy[i] += iy; }
      this.avx += ix; this.avy += iy;
    }

    impulse(ix, iy, ox, oy, reach) {
      for (let i = 0; i < this.n; i++) {
        let w = 1;
        if (reach) {
          const d = Math.hypot(this.px[i] - ox, this.py[i] - oy);
          w = Math.exp(-(d * d) / (2 * reach * reach));
        }
        this.vx[i] += ix * w; this.vy[i] += iy * w;
      }
      this.quiet = 0;
    }

    hop(dir) {
      for (let i = 0; i < this.n; i++) {
        const ry = (this.py[i] - this.pose.cy) / R;
        this.vy[i] += -(900 + 260 * ry) * sc;
        this.vx[i] += dir * 380 * sc;
      }
      this.quiet = 0;
    }

    toScreen(u, v) {
      const P = this.pose, d = this.disp;
      const lx = (u - this.uc) * d, ly = (v - this.vc) * d;
      return [P.cx + P.t00 * lx + P.t01 * ly, P.cy + P.t10 * lx + P.t11 * ly];
    }

    toTex(x, y) {
      const P = this.pose, dx = x - P.cx, dy = y - P.cy;
      const det = P.t00 * P.t11 - P.t01 * P.t10 || 1;
      return [
        (P.t11 * dx - P.t01 * dy) / det / this.disp + this.uc,
        (-P.t10 * dx + P.t00 * dy) / det / this.disp + this.vc,
      ];
    }

    // googly pupils are loose discs: they fall, lag behind and rattle around the rim
    stepEyes(dt) {
      const g = 2200 * sc;
      const er = this.eyeR * this.disp * this.pose.scale, pr = er * 0.52, lim = er - pr;
      for (const e of this.eyes) {
        const [x, y] = this.toScreen(e.u, e.v);
        let eax = 0, eay = 0;
        if (e.has) {
          const nvx = (x - e.x) / dt, nvy = (y - e.y) / dt;
          eax = (nvx - e.pvx) / dt; eay = (nvy - e.pvy) / dt;
          e.pvx = nvx; e.pvy = nvy;
        } else { e.pvx = 0; e.pvy = 0; e.has = true; }
        e.x = x; e.y = y;
        const mag = Math.hypot(eax, eay), cap = 14000 * sc;
        if (mag > cap) { eax *= cap / mag; eay *= cap / mag; }
        const steps = 4, h = dt / steps;
        for (let s = 0; s < steps; s++) {
          e.ovx += -eax * h; e.ovy += (g - eay) * h;
          const dmp = Math.exp(-3 * h);
          e.ovx *= dmp; e.ovy *= dmp;
          e.ox += e.ovx * h; e.oy += e.ovy * h;
          const d = Math.hypot(e.ox, e.oy);
          if (d > lim) {
            const nx = e.ox / d, ny = e.oy / d;
            e.ox = nx * lim; e.oy = ny * lim;
            const vn = e.ovx * nx + e.ovy * ny;
            if (vn > 0) { e.ovx -= 1.45 * vn * nx; e.ovy -= 1.45 * vn * ny; }
            e.ovx *= 0.985; e.ovy *= 0.985;
          }
        }
        e.er = er; e.pr = pr;
      }
      // dot eyes blink now and then
      this.blinkAt -= dt;
      if (this.blinkAt <= 0) { this.blink = 0.16; this.blinkAt = 2.5 + Math.random() * 4.5; }
      if (this.blink > 0) this.blink = Math.max(0, this.blink - dt);
    }

    extents() {
      let minX = 1e9, maxX = -1e9, maxY = -1e9;
      for (let i = 0; i < this.n; i++) {
        if (!this.edge[i]) continue;
        if (this.px[i] < minX) minX = this.px[i];
        if (this.px[i] > maxX) maxX = this.px[i];
        if (this.py[i] > maxY) maxY = this.py[i];
      }
      return [minX, maxX, maxY];
    }

    // floor shadow, tinted by the body: it fades and spreads as it lifts off
    drawShadow() {
      const [minX, maxX, maxY] = this.extents();
      const tint = this.tex.avg.map((c) => Math.round(c * 0.5)).join(',');
      const lift = Math.max(0, Math.min(1, (floorY - maxY) / (R * 3)));
      const sw = Math.max(16, (maxX - minX) * (0.56 + lift * 0.25));
      ctx.save();
      ctx.translate((minX + maxX) / 2, floorY + R * 0.04);
      ctx.scale(1, 0.14);
      const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, sw);
      sg.addColorStop(0, `rgba(${tint},${0.4 * (1 - lift * 0.75)})`);
      sg.addColorStop(0.6, `rgba(${tint},${0.14 * (1 - lift * 0.75)})`);
      sg.addColorStop(1, `rgba(${tint},0)`);
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(0, 0, sw, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    drawMarker() {
      const [minX, maxX] = this.extents();
      const w = Math.max(18, R * 0.5), h = Math.max(4, R * 0.06);
      ctx.fillStyle = '#1b1b1f';
      ctx.beginPath();
      ctx.roundRect((minX + maxX) / 2 - w / 2, floorY + Math.max(14, R * 0.3), w, h, h / 2);
      ctx.fill();
    }

    bodyTransform() {
      const P = this.pose, d = this.disp;
      const a = P.t00 * d, b = P.t10 * d, c = P.t01 * d, e = P.t11 * d;
      ctx.setTransform(dpr * a, dpr * b, dpr * c, dpr * e,
        dpr * (P.cx - a * this.uc - c * this.vc), dpr * (P.cy - b * this.uc - e * this.vc));
    }

    draw() {
      this.bodyTransform();
      ctx.drawImage(skinFor(this.tex), 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (this.accessory === 'frog') this.drawFrogBumps();
      if (eyeStyle !== 'off') this.drawEyes();
      if (this.accessory === 'glasses') this.drawGlasses(false);
      if (this.accessory === 'shades') this.drawGlasses(true);
      if (this.accessory === 'beret') this.drawBeret();
    }

    // frog bumps are cut from the body's own skin a little lower down, so they match whatever it is made of
    drawFrogBumps() {
      const er = this.eyeR * this.disp * this.pose.scale;
      for (const e of this.eyes) {
        const [bx, by] = this.toScreen(e.u, e.v + this.eyeR * 0.3);
        const rb = er * 1.3;
        ctx.save();
        ctx.beginPath(); ctx.arc(bx, by, rb, 0, Math.PI * 2); ctx.clip();
        this.bodyTransform();
        ctx.translate(0, -this.eyeR * 1.6);
        ctx.drawImage(skinFor(this.tex), 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const hl = ctx.createRadialGradient(bx - rb * 0.35, by - rb * 0.45, 0, bx, by, rb);
        hl.addColorStop(0, 'rgba(255,255,255,0.32)');
        hl.addColorStop(0.55, 'rgba(255,255,255,0)');
        hl.addColorStop(1, 'rgba(0,0,0,0.16)');
        ctx.fillStyle = hl;
        ctx.fillRect(bx - rb, by - rb, rb * 2, rb * 2);
        ctx.restore();
      }
    }

    drawEyes() {
      const ink = `rgba(${this.tex.avg.map((c) => Math.round(c * 0.3)).join(',')},0.35)`;
      const ang = Math.atan2(this.pose.rs, this.pose.rc);
      for (const e of this.eyes) {
        if (!e.has) continue;
        if (eyeStyle === 'googly') {
          ctx.fillStyle = ink;
          ctx.beginPath(); ctx.arc(e.x, e.y + e.er * 0.1, e.er * 1.05, 0, Math.PI * 2); ctx.fill();
          const eg = ctx.createRadialGradient(e.x - e.er * 0.3, e.y - e.er * 0.35, e.er * 0.1, e.x, e.y, e.er);
          eg.addColorStop(0, '#ffffff'); eg.addColorStop(0.8, '#fbfbfb'); eg.addColorStop(1, '#d9d9d9');
          ctx.fillStyle = eg;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.er, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#17120f';
          ctx.beginPath(); ctx.arc(e.x + e.ox, e.y + e.oy, e.pr, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.9)';
          ctx.beginPath(); ctx.arc(e.x + e.ox - e.pr * 0.35, e.y + e.oy - e.pr * 0.38, e.pr * 0.24, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.75)';
          ctx.lineCap = 'round';
          ctx.lineWidth = e.er * 0.09;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.er * 0.8, -2.6, -1.9); ctx.stroke();
        } else {
          // dot eyes: a tall dark oval that glances the way it is being thrown, and blinks
          const rx = e.er * 0.42, ry = e.er * 0.64 * (this.blink > 0 ? 0.12 : 1);
          const gx = e.x + e.ox * 0.22, gy = e.y + e.oy * 0.16;
          ctx.save();
          ctx.translate(gx, gy); ctx.rotate(ang);
          ctx.fillStyle = '#1e1512';
          ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
          if (this.blink <= 0) {
            ctx.fillStyle = '#fff';
            ctx.beginPath(); ctx.ellipse(rx * 0.3, -ry * 0.48, rx * 0.3, ry * 0.2, 0, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    drawGlasses(dark) {
      const [e0, e1] = this.eyes;
      if (!e0.has) return;
      const rr = e0.er * (eyeStyle === 'dots' ? 1.05 : 1.34);
      const ang = Math.atan2(e1.y - e0.y, e1.x - e0.x);
      const ux = Math.cos(ang), uy = Math.sin(ang), nx = uy, ny = -ux;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1b1b1f';
      ctx.lineWidth = rr * (dark ? 0.16 : 0.2);
      for (const e of [e0, e1]) {
        if (dark) {
          const lg = ctx.createRadialGradient(e.x - rr * 0.3, e.y - rr * 0.35, rr * 0.05, e.x, e.y, rr);
          lg.addColorStop(0, '#4b4b5a'); lg.addColorStop(0.6, '#1c1c24'); lg.addColorStop(1, '#0b0b10');
          ctx.fillStyle = lg;
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.14)';
        }
        ctx.beginPath(); ctx.arc(e.x, e.y, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.7)';
        ctx.lineWidth = rr * (dark ? 0.13 : 0.08);
        ctx.beginPath(); ctx.arc(e.x, e.y, rr * 0.7, ang - 2.5, ang - 1.85); ctx.stroke();
        ctx.strokeStyle = '#1b1b1f';
        ctx.lineWidth = rr * (dark ? 0.16 : 0.2);
      }
      // bridge, arching up between the lenses
      const ax = e0.x + ux * rr, ay = e0.y + uy * rr, bx = e1.x - ux * rr, by = e1.y - uy * rr;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2 + nx * rr * 0.45, (ay + by) / 2 + ny * rr * 0.45, bx, by);
      ctx.stroke();
      // the arms, heading back round the head
      ctx.beginPath();
      ctx.moveTo(e0.x - ux * rr, e0.y - uy * rr); ctx.lineTo(e0.x - ux * rr * 1.55 + nx * rr * 0.15, e0.y - uy * rr * 1.55 + ny * rr * 0.15);
      ctx.moveTo(e1.x + ux * rr, e1.y + uy * rr); ctx.lineTo(e1.x + ux * rr * 1.55 + nx * rr * 0.15, e1.y + uy * rr * 1.55 + ny * rr * 0.15);
      ctx.stroke();
      ctx.restore();
    }

    drawBeret() {
      const t = this.tex, P = this.pose;
      const [ax, ay] = this.toScreen(this.beretAt[0], this.beretAt[1]);
      const BW = t.bw * this.disp * P.scale;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(Math.atan2(P.rs, P.rc) - 0.2);
      ctx.fillStyle = '#1d1d26';
      ctx.beginPath(); ctx.ellipse(BW * 0.03, -BW * 0.215, BW * 0.035, BW * 0.055, 0.25, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-BW * 0.03, -BW * 0.09, BW * 0.44, BW * 0.16, 0, 0, Math.PI * 2);
      const g = ctx.createRadialGradient(-BW * 0.16, -BW * 0.17, BW * 0.02, -BW * 0.03, -BW * 0.09, BW * 0.47);
      g.addColorStop(0, '#5a5b70'); g.addColorStop(0.55, '#2a2b36'); g.addColorStop(1, '#121218');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.clip();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.45;
      const pat = ctx.createPattern(fibres(), 'repeat');
      ctx.fillStyle = pat;
      ctx.fillRect(-BW, -BW, BW * 2, BW * 2);
      ctx.restore();
    }
  }

  // Separating-axis test on the two outlines. Returns the shortest way to move B off A (as a unit direction
  // and a distance), or nothing if they don't overlap. Because it always takes the shortest way out of the
  // whole shape, a body shoved deep into another still comes back out the way it went in.
  function overlap(A, B) {
    let best = Infinity, bx = 0, by = 0;
    for (const hull of [A.wh, B.wh]) {
      const m = hull.length / 2;
      for (let e = 0; e < m; e++) {
        const f = ((e + 1) % m) * 2;
        const ex = hull[f] - hull[e * 2], ey = hull[f + 1] - hull[e * 2 + 1];
        const len = Math.hypot(ex, ey);
        if (len < 1e-6) continue;
        const nx = ey / len, ny = -ex / len;
        let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
        for (let k = 0; k < A.wh.length; k += 2) { const d = A.wh[k] * nx + A.wh[k + 1] * ny; if (d < amin) amin = d; if (d > amax) amax = d; }
        for (let k = 0; k < B.wh.length; k += 2) { const d = B.wh[k] * nx + B.wh[k + 1] * ny; if (d < bmin) bmin = d; if (d > bmax) bmax = d; }
        const fwd = amax - bmin, back = bmax - amin;
        if (fwd <= 0 || back <= 0) return null;
        if (fwd < best) { best = fwd; bx = nx; by = ny; }
        if (back < best) { best = back; bx = -nx; by = -ny; }
      }
    }
    return [bx, by, best];
  }

  function separate(A, B) {
    const hit = overlap(A, B);
    if (!hit) return;
    const [nx, ny, depth] = hit;
    // the one in your hand doesn't give way; otherwise the smaller body moves more
    const iA = grab.body === A ? 0 : 1 / A.n, iB = grab.body === B ? 0 : 1 / B.n, sum = iA + iB;
    if (!sum) return;
    A.shift(-nx * depth * iA / sum, -ny * depth * iA / sum);
    B.shift(nx * depth * iB / sum, ny * depth * iB / sum);
    const rvx = B.avx - A.avx, rvy = B.avy - A.avy;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      const j = (-1.15 * vn) / sum;
      A.kick(-nx * j * iA, -ny * j * iA);
      B.kick(nx * j * iB, ny * j * iB);
      // a little friction along the contact, so a stack doesn't slide apart like soap
      const tx = -ny, ty = nx, vt = rvx * tx + rvy * ty;
      const jt = (-0.12 * vt) / sum;
      A.kick(-tx * jt * iA, -ty * jt * iA);
      B.kick(tx * jt * iB, ty * jt * iB);
    }
    A.touching++; B.touching++;
  }

  function physicsStep() {
    for (const b of bodies) b.integrate();
    for (const b of bodies) { b.solvePose(); b.worldHull(); }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const A = bodies[i], B = bodies[j];
        if (Math.hypot(A.pose.cx - B.pose.cx, A.pose.cy - B.pose.cy) > A.reach + B.reach) continue;
        separate(A, B);
      }
    }
    for (const b of bodies) b.project();
  }

  // ---------- layout ----------
  function layout(fresh) {
    const c = Math.max(1, bodies.length), SW = W - LEFT, mid = LEFT + SW / 2;
    R = Math.max(26, Math.min(Hh * 0.15, SW / (c * 2.75 + 0.8), 150));
    sc = R / 120;
    const top = statusEl.getBoundingClientRect().top;
    floorY = Math.min(Hh * 0.78, top - 8 - R * 0.42);
    bodies.forEach((b, i) => {
      if (fresh || !b.placed) {
        b.fit();
        if (b.spawnAt && !fresh) {
          const [sx, sy] = b.spawnAt;
          b.placeAt(Math.min(W - R * 1.3, Math.max(LEFT + R * 1.3, sx)), Math.min(sy, floorY - R * 1.3));
        } else {
          b.placeAt(mid + (i - (c - 1) / 2) * R * 2.75, floorY - R * (2.2 + i * 0.7));
        }
      } else {
        b.refit();
      }
    });
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; Hh = canvas.clientHeight;
    LEFT = sideOpen() && wide.matches ? lib.offsetWidth : 0;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(Hh * dpr);
    if (bodies.length) layout(false);
  }

  // ---------- drawing ----------
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, Hh);
    ctx.imageSmoothingQuality = 'high';
    for (const b of bodies) b.drawShadow();
    if (editing && selected) selected.drawMarker();
    for (const b of bodies) b.draw();
  }

  // ---------- selection and the wardrobe ----------
  const accButtons = [...document.querySelectorAll('[data-acc]')];

  // nothing is selected until a buddy is tapped; the accessory tray only shows for a selected buddy
  function select(b) {
    selected = b;
    document.body.classList.toggle('has-pick', !!b);
    if (b) { clearTimeout(statusTimer); statusEl.classList.remove('show'); }
    for (const btn of accButtons) btn.setAttribute('aria-pressed', String(!!b && b.accessory === btn.dataset.acc));
  }

  function bringToFront(b) {
    bodies = bodies.filter((x) => x !== b);
    bodies.push(b);
  }

  for (const btn of accButtons) {
    btn.addEventListener('click', () => {
      if (!selected) return;
      selected.setAccessory(btn.dataset.acc);
      selected.impulse(0, -200 * sc, 0, 0, 0);
      select(selected);
    });
  }

  // ---------- interaction ----------
  function eyeAt(x, y) {
    if (!editing || eyeStyle === 'off') return null;
    for (let k = bodies.length - 1; k >= 0; k--) {
      const b = bodies[k];
      for (let j = 0; j < 2; j++) {
        const e = b.eyes[j];
        if (e.has && Math.hypot(e.x - x, e.y - y) < e.er * 1.1) return [b, j];
      }
    }
    return null;
  }

  function bodyAt(x, y) {
    for (let k = bodies.length - 1; k >= 0; k--) if (bodies[k].contains(x, y)) return bodies[k];
    return null;
  }

  const ptr = { id: null, x0: 0, y0: 0, t0: 0, moved: 0, body: null, eye: -1 };

  function pos(ev) {
    const r = canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const [x, y] = pos(ev);
    ptr.id = ev.pointerId; ptr.x0 = x; ptr.y0 = y; ptr.t0 = performance.now(); ptr.moved = 0;
    ptr.eye = -1; ptr.body = null;
    const eh = eyeAt(x, y);
    const b = eh ? eh[0] : bodyAt(x, y);
    if (b) { if (editing) select(b); bringToFront(b); ptr.body = b; }
    if (eh) {
      ptr.eye = eh[1];
    } else if (b) {
      const reach = R * 0.6;
      for (let i = 0; i < b.n; i++) {
        const d = Math.hypot(b.px[i] - x, b.py[i] - y);
        // hold the spot it was grabbed by firmly, and the rest lightly so it comes along
        b.gw[i] = Math.max(0.1, Math.exp(-(d * d) / (2 * reach * reach)));
        b.gox[i] = b.px[i] - x; b.goy[i] = b.py[i] - y;
      }
      grab.body = b; grab.x = x; grab.y = y;
    }
    if (b) canvas.classList.add('grabbing');
    try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== ptr.id) return;
    const [x, y] = pos(ev);
    ptr.moved = Math.max(ptr.moved, Math.hypot(x - ptr.x0, y - ptr.y0));
    if (grab.body) {
      grab.x = x; grab.y = y; grab.body.quiet = 0;
      lib.classList.toggle('putaway', overLibrary(ev.clientX, ev.clientY) && bodies.length > 1);
    }
    if (ptr.eye >= 0 && ptr.body) {
      const [u, v] = ptr.body.toTex(x, y);
      if (alphaAt(ptr.body.tex, u, v)) { ptr.body.eyes[ptr.eye].u = u; ptr.body.eyes[ptr.eye].v = v; }
    }
  });

  function release(ev) {
    if (ev.pointerId !== ptr.id) return;
    const [x, y] = pos(ev);
    const tap = ptr.moved < 8 && performance.now() - ptr.t0 < 300;
    const dropped = grab.body && overLibrary(ev.clientX, ev.clientY) ? grab.body : null;
    lib.classList.remove('putaway');
    grab.body = null;
    if (dropped && putAway(dropped)) { say('Put away.'); ptr.id = null; canvas.classList.remove('grabbing'); return; }
    canvas.classList.remove('grabbing');
    ptr.id = null;
    if (!tap || ptr.eye >= 0) return;
    const b = ptr.body;
    if (b) {
      // a poke; in edit mode just a little wiggle to show it was picked
      const dx = b.pose.cx - x, dy = b.pose.cy - y, d = Math.hypot(dx, dy) || 1, k = editing ? 0.35 : 1;
      b.impulse((dx / d) * 900 * sc * k, (dy / d) * 900 * sc * k, x, y, R * 0.7);
    } else if (editing) {
      select(null);
    }
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // ---------- adding, removing and loading artwork ----------
  function say(msg, bad) {
    clearTimeout(statusTimer);
    if (msg) statusEl.textContent = msg;
    statusEl.classList.toggle('bad', !!bad);
    statusEl.classList.toggle('show', !!msg);
    if (msg) statusTimer = setTimeout(() => statusEl.classList.remove('show'), 4500);
  }

  async function newBlob(shape, colourIndex, accessory, seed) {
    const tex = await makeTexture(blobSVG(shape, COLOURS[colourIndex % COLOURS.length], seed ?? 7 + made * 31));
    made++;
    const b = new Body(tex, { accessory, label: 'buddy' });
    b.colour = colourIndex;
    return b;
  }

  // put a new body in the row: alongside the others while there's room, in place of the selected one after that
  function addBody(b) {
    if (bodies.length >= MAX_BUDDIES && selected) {
      const old = selected;
      const at = bodies.indexOf(selected);
      const { cx, cy } = selected.pose;
      bodies[at] = b;
      b.fit();
      b.placeAt(cx, Math.min(cy, floorY - R * 1.6));
      if (old === selected) select(null);
    } else {
      bodies.push(b);
      layout(false);
    }
  }

  function putAway(b) {
    if (bodies.length <= 1) { say('One buddy has to stay.'); return false; }
    bodies = bodies.filter((x) => x !== b);
    if (selected === b) select(null);
    layout(false);
    return true;
  }
  document.getElementById('remove').addEventListener('click', () => { if (selected) putAway(selected); });

  async function loadUser(text, name) {
    try {
      if (text.length > 3e6) throw new Error('That SVG is over 3 MB. Try a simpler export.');
      const start = text.indexOf('<svg');
      if (start < 0) throw new Error("That doesn't look like an SVG.");
      const full = bodies.length >= MAX_BUDDIES;
      if (full && !selected) throw new Error('Six is a full row. Tap one to replace, or drag one back to the library.');
      const svg = text.slice(start);
      const tex = await makeTexture(svg);
      const b = new Body(tex, { label: name || 'your SVG' });
      addBody(b);
      remember(svg, name);
      const who = name || 'Your SVG';
      say(full ? `${who} took the selected buddy's place.` : `${who} joined the row. Drag an eye to move it.`);
    } catch (e) {
      say(e.message || "Couldn't read that SVG.", true);
    }
  }

  const fileInput = document.getElementById('file');
  document.getElementById('upload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (f) await loadUser(await f.text(), f.name);
    fileInput.value = '';
  });

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); document.body.classList.add('dropping'); });
  window.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) document.body.classList.remove('dropping'); });
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    document.body.classList.remove('dropping');
    const f = ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (f) { await loadUser(await f.text(), f.name); return; }
    const text = ev.dataTransfer.getData('text/plain');
    if (text) await loadUser(text);
  });
  window.addEventListener('paste', async (ev) => {
    const text = (ev.clipboardData || window.clipboardData).getData('text');
    if (text && text.includes('<svg')) { ev.preventDefault(); await loadUser(text); }
  });

  // ---------- look ----------
  function segmented(attr, apply) {
    const btns = [...document.querySelectorAll(`[${attr}]`)];
    for (const btn of btns) {
      btn.addEventListener('click', () => {
        for (const o of btns) o.setAttribute('aria-pressed', String(o === btn));
        apply(btn.getAttribute(attr));
      });
    }
  }
  segmented('data-mat', (m) => { material = m; for (const b of bodies) b.impulse(0, -160 * sc, 0, 0, 0); drawLibrary(); });
  segmented('data-eyes', (s) => { eyeStyle = s; drawLibrary(); });

  // ---------- edit mode ----------
  const editBtn = document.getElementById('edit');
  const hintEl = document.querySelector('.hint');
  const HINTS = {
    play: 'Drag, fling and poke. Press Edit to dress them up.',
    edit: 'Tap a buddy to dress it or remove it. Drag its eyes to move them.',
  };
  function setEditing(on) {
    editing = on;
    document.body.classList.toggle('editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    editBtn.querySelector('span').textContent = on ? 'Done' : 'Edit';
    hintEl.textContent = on ? HINTS.edit : HINTS.play;
    if (!on) select(null);
    else if (!selected) say('Tap a buddy to dress it.');
  }
  editBtn.addEventListener('click', () => setEditing(!editing));
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && editing) setEditing(false); });

  function boopAll() {
    bodies.forEach((b, i) => setTimeout(() => b.hop((Math.random() - 0.5) * 0.7), i * 90));
  }
  document.getElementById('boop').addEventListener('click', boopAll);
  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && ev.target === document.body) { ev.preventDefault(); boopAll(); }
  });

  // ---------- the library ----------
  const lib = document.getElementById('library');
  const shapeGrid = document.getElementById('lib-shapes');
  const mineGrid = document.getElementById('lib-mine');
  const swatchRow = document.getElementById('lib-colours');
  const wide = window.matchMedia('(min-width: 701px)');
  const LIB_SEED = { pebble: 11, squircle: 3, clover: 5, flower: 9, bean: 21, round: 4, cloud: 6, kiss: 8 };
  const uploads = [];
  const thumbTex = new Map();
  let libColour = 5;

  function sideOpen() {
    return wide.matches ? !document.body.classList.contains('lib-collapsed') : document.body.classList.contains('lib-open');
  }
  function overLibrary(cx, cy) {
    if (!sideOpen()) return false;
    const r = lib.getBoundingClientRect();
    return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  }

  function itemSVG(item) {
    return item.kind === 'svg' ? item.svg : blobSVG(item.shape, COLOURS[libColour], LIB_SEED[item.shape]);
  }

  async function thumbFor(item) {
    const key = item.kind === 'svg' ? 'svg:' + item.id : `${item.shape}:${libColour}`;
    if (!thumbTex.has(key)) thumbTex.set(key, makeTexture(itemSVG(item), 150));
    return thumbTex.get(key);
  }

  // a still picture of the buddy, in the current material and eyes
  async function paintThumb(cv, item, size) {
    let t;
    try { t = await thumbFor(item); } catch (e) { return; }
    const k = window.devicePixelRatio || 1;
    cv.width = Math.round(size * k); cv.height = Math.round(size * k);
    const g = cv.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, size, size);
    const fit = (size * 0.8) / Math.max(t.bw, t.bh);
    const ox = size / 2 - (t.bx + t.bw / 2) * fit, oy = size / 2 - (t.by + t.bh / 2) * fit;
    g.drawImage(skinFor(t), ox, oy, t.w * fit, t.h * fit);
    if (eyeStyle === 'off') return;
    const L = eyeLayout(t, t.bx + t.bw / 2);
    for (const [u, v] of L.home) {
      const x = ox + u * fit, y = oy + v * fit, er = L.eyeR * fit;
      if (eyeStyle === 'googly') {
        g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, er, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#17120f'; g.beginPath(); g.arc(x, y + er * 0.45, er * 0.52, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = '#1e1512'; g.beginPath(); g.ellipse(x, y, er * 0.42, er * 0.64, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x + er * 0.13, y - er * 0.3, er * 0.13, er * 0.13, 0, 0, Math.PI * 2); g.fill();
      }
    }
  }

  function tile(item, label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.setAttribute('aria-label', `Add ${label}`);
    b.title = `Drag onto the floor, or tap to add ${label}`;
    const cv = document.createElement('canvas');
    b.appendChild(cv);
    b._item = item;
    b._canvas = cv;
    wireTile(b);
    return b;
  }

  function buildLibrary() {
    COLOURS.forEach((c, i) => {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'swatch';
      sw.style.setProperty('--c', c);
      sw.setAttribute('aria-label', `Colour ${i + 1}`);
      sw.setAttribute('aria-pressed', String(i === libColour));
      sw.addEventListener('click', () => {
        libColour = i;
        for (const o of swatchRow.children) o.setAttribute('aria-pressed', String(o === sw));
        drawLibrary();
      });
      swatchRow.appendChild(sw);
    });
    for (const shape of SHAPES) shapeGrid.appendChild(tile({ kind: 'shape', shape }, `a ${shape} buddy`));
  }

  function drawLibrary() {
    for (const b of [...shapeGrid.children, ...mineGrid.querySelectorAll('.tile')]) paintThumb(b._canvas, b._item, 84);
  }

  function remember(svg, name) {
    if (uploads.some((u) => u.svg === svg)) return;
    const item = { kind: 'svg', svg, id: uploads.length, name: name || 'Your SVG' };
    uploads.push(item);
    mineGrid.querySelector('.empty')?.remove();
    const b = tile(item, item.name);
    mineGrid.appendChild(b);
    paintThumb(b._canvas, item, 84);
  }

  async function spawn(item, at) {
    if (bodies.length >= MAX_BUDDIES) { say('Six is a full row. Drag one back to the library first.'); return; }
    let b;
    if (item.kind === 'svg') {
      b = new Body(await makeTexture(item.svg), { label: item.name });
    } else {
      b = await newBlob(item.shape, libColour, 'none', LIB_SEED[item.shape]);
    }
    if (at) b.spawnAt = at;
    bodies.push(b);
    layout(false);
    if (!wide.matches) document.body.classList.remove('lib-open');
  }

  // drag a tile out onto the floor; a tap adds it to the row instead
  const ghost = document.getElementById('ghost');
  function wireTile(b) {
    let start = null, dragging = false;
    b.addEventListener('pointerdown', (ev) => {
      start = [ev.clientX, ev.clientY]; dragging = false;
      try { b.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    b.addEventListener('pointermove', (ev) => {
      if (!start) return;
      if (!dragging && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) > 6) {
        dragging = true;
        const size = Math.max(60, R * 2.3);
        ghost.style.width = ghost.style.height = size + 'px';
        paintThumb(ghost, b._item, size);
        ghost.classList.add('on');
      }
      if (dragging) {
        ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px) translate(-50%, -50%)`;
        if (!wide.matches && !overLibrary(ev.clientX, ev.clientY)) document.body.classList.remove('lib-open');
      }
    });
    const end = (ev) => {
      if (!start) return;
      ghost.classList.remove('on');
      if (dragging) {
        b._dragged = true;
        if (ev.type === 'pointerup' && !overLibrary(ev.clientX, ev.clientY)) {
          const r = canvas.getBoundingClientRect();
          spawn(b._item, [ev.clientX - r.left, ev.clientY - r.top]);
        }
      }
      start = null; dragging = false;
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('click', () => {
      if (b._dragged) { b._dragged = false; return; }
      spawn(b._item);
    });
  }

  // on wide screens the library is a sidebar that folds away; on phones it slides over the page
  function setCollapsed(on) {
    document.body.classList.toggle('lib-collapsed', on);
    try { localStorage.setItem('jelly-lib-collapsed', on ? '1' : '0'); } catch (e) {}
    resize();
  }
  try { if (localStorage.getItem('jelly-lib-collapsed') === '1') document.body.classList.add('lib-collapsed'); } catch (e) {}
  document.getElementById('lib-toggle').addEventListener('click', () => {
    if (wide.matches) setCollapsed(false);
    else { document.body.classList.add('lib-open'); resize(); }
  });
  document.getElementById('lib-close').addEventListener('click', () => {
    if (wide.matches) setCollapsed(true);
    else { document.body.classList.remove('lib-open'); resize(); }
  });
  wide.addEventListener('change', resize);
  buildLibrary();
  drawLibrary();

  // ---------- loop ----------
  let last = 0, acc = 0;

  function advance(dt) {
    if (!bodies.length) return;
    acc += dt;
    let frames = 0;
    while (acc >= 1 / 60 && frames < 4) {
      for (let s = 0; s < SUB; s++) physicsStep();
      for (const b of bodies) { b.solvePose(); b.stepEyes(1 / 60); }
      acc -= 1 / 60; frames++;
    }
    if (frames === 4) acc = 0;
    // once they have settled, buddies hop back into an even row, keeping the order they ended up in
    const c = bodies.length, spacing = Math.min(R * 2.75, (W - LEFT - R * 2.6) / Math.max(1, c - 1));
    const ranked = [...bodies].sort((a, b) => a.pose.cx - b.pose.cx);
    ranked.forEach((b, rank) => {
      // judged by how the body as a whole moves; its points always fizz a little against the floor
      const still = Math.hypot(b.avx, b.avy) < R * 0.25 && Math.abs(b.lastSpin) < 0.25 && b.touching > 0;
      b.quiet = still && grab.body !== b ? b.quiet + dt : 0;
      const dx = LEFT + (W - LEFT) / 2 + (rank - (c - 1) / 2) * spacing - b.pose.cx;
      if (!b.onFloor && b.quiet > 0.35) {
        // sitting on someone: climb down towards its place
        b.hop((Math.sign(dx) || 1) * 0.85);
      } else if (b.quiet > 0.6 + rank * 0.1 && Math.abs(dx) > R * 0.35) {
        b.hop(Math.sign(dx) * Math.min(1, Math.max(0.4, Math.abs(dx) / (R * 1.6))));
      } else if (!reduceMotion && b.quiet > b.restless) {
        b.hop((Math.random() - 0.5) * 0.6);
        b.restless = 5 + Math.random() * 7;
      }
    });
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    advance(dt);
    draw();
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  Promise.all(LINEUP.map(([shape, ci, accessory]) => newBlob(shape, ci, accessory).then((b) => { b.colour = ci; return b; })))
    .then((list) => {
      bodies = list;
      layout(true);
      setEditing(false);
      requestAnimationFrame(frame);
    });

  // small handle for poking at the row from the console
  window.jelly = {
    boop: boopAll,
    worstOverlap: () => {
      let worst = 0;
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        bodies[i].worldHull(); bodies[j].worldHull();
        const h = overlap(bodies[i], bodies[j]);
        if (h) worst = Math.max(worst, h[2] / R);
      }
      return +worst.toFixed(3);
    },
    load: loadUser,
    spawn: (shape, x, y) => spawn({ kind: 'shape', shape }, x == null ? null : [x, y]),
    info: () => ({
      count: bodies.length, material, eyeStyle, editing, side: LEFT,
      selected: bodies.indexOf(selected),
      bodies: bodies.map((b) => ({ acc: b.accessory, x: Math.round(b.pose.cx), y: Math.round(b.pose.cy), n: b.n })),
    }),
  };
})();
