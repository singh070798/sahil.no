/*
  Ribbon cursor
  A glossy black 3D ribbon that is the mouse cursor: it streams out behind fast movement,
  reels back in when you stop, and flutters in a gentle breeze at rest.

  Use:
    <link rel="stylesheet" href="ribbon-cursor.css">
    <script type="module" src="ribbon-cursor.js"></script>

  Optional: set your own values before the script loads, for example
    <script>window.RibbonCursorConfig = { rest: 120, wind: 12 };</script>

  In the top header band (.stage) the normal cursor is used, so the ribbon doesn't compete with
  the logo: it reels into the pointer when you move up there, and spools out again below it.
  The same happens over the buttons (.cta).
  It also retracts into the pointer when the mouse leaves the window.

  It only runs on devices with a mouse, and not for people who have "reduce motion" turned on.
  It loads three.js (about 600 KB) from the jsDelivr CDN the first time it runs.
*/

const CONFIG = Object.assign({
  len: 14,       // trail length (1–20): how far the ribbon spools out on fast moves
  fric: 9,       // springiness (0–20): higher = loopier swoops
  thick: 16,     // ribbon width in px
  depth: 20,     // ribbon thickness, % of width
  wind: 15,      // breeze (0–20): drift while moving, and how lively the resting flutter is
  turb: 15,      // turbulence (0–20): swirl while moving
  curl: 15,      // twist (0–20): how much turning the pointer rolls the ribbon
  zd: 15,        // depth (0–20): how far it swings toward and away from the viewer
  tip: 0,        // front taper (0–100)
  tail: 0,       // tail taper (0–100)
  rtime: 12,     // reel-in time, tenths of a second
  trel: 25,      // twist release time, tenths of a second
  rest: 150,     // resting length in px (the ribbon never retracts shorter than this)
  ends: 'straight',   // 'straight' or 'rounded'
  ease: 'out',        // reel-in easing: 'out', 'inout', 'back' or 'elastic'
  zIndex: 10,         // stacking order of the ribbon (see ribbon-cursor.css)
  normalCursorIn: '.stage, .cta',  // where the normal cursor is used instead (the top header band, and the buttons, so their text stays readable); '' = nowhere
  exitTime: 6,        // tenths of a second for the ribbon to retract when it switches off
  threeUrl: 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js'
}, window.RibbonCursorConfig || {});
const S = CONFIG;

const desktop = matchMedia('(hover: hover) and (pointer: fine)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (desktop && !calm) start().catch(err => {
  // if anything fails (no WebGL, CDN blocked), fall back to the normal cursor
  document.documentElement.classList.remove('ribbon-on');
  console.warn('Ribbon cursor disabled:', err);
});

async function start(){
  const THREE = await import(CONFIG.threeUrl);

  // ---------- canvas & renderer ----------
  const cv = document.createElement('canvas');
  cv.className = 'ribbon-cursor';
  cv.setAttribute('aria-hidden', 'true');
  cv.style.zIndex = String(CONFIG.zIndex);
  document.body.appendChild(cv);

  const renderer = new THREE.WebGLRenderer({canvas: cv, antialias: true, alpha: true});
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.documentElement.classList.add('ribbon-on');   // hides the system cursor (see CSS)

  const scene = new THREE.Scene();
  const FOV = 32;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
  let W = 0, H = 0;
  function resize(){
    W = innerWidth; H = innerHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    // the z = 0 plane lines up exactly with screen pixels, so the ribbon's tip sits on the pointer
    const D = (H / 2) / Math.tan(FOV * Math.PI / 360);
    camera.aspect = W / H;
    camera.position.set(W / 2, -H / 2, D);
    camera.lookAt(W / 2, -H / 2, 0);
    camera.near = D * 0.05; camera.far = D * 4;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize); resize();

  // studio reflections: a dark room with soft light strips, so the black surface gets crisp highlights
  function studio(){
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16),
      new THREE.MeshBasicMaterial({color: new THREE.Color(0.012, 0.016, 0.018), side: THREE.BackSide})));
    const box = (w, h, x, y, z, r, g, b) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({color: new THREE.Color(r, g, b), side: THREE.DoubleSide}));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
    };
    box(9, 0.9, -2, 6, 6, 3.9, 5.3, 5.4);    // long strip up-left: soft silver with a hint of teal
    box(0.7, 9, 6, 1, 6, 2.6, 3.5, 3.6);     // tall strip on the right
    box(14, 2.2, 0, 9, -1, 1.5, 2.0, 2.05);  // broad top light
    box(16, 7, 0, -8, 4, 0.05, 0.10, 0.105); // dim floor with a whisper of teal
    box(3, 3, -7, -2, 5, 0.6, 0.66, 0.67);   // small fill on the left
    return env;
  }
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(studio(), 0.02).texture;
  const key = new THREE.DirectionalLight(0xcfe9ea, 0.8); key.position.set(-0.4, 0.8, 1); scene.add(key);
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x2b3133, metalness: 1.0, roughness: 0.14,
    clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.0, side: THREE.DoubleSide
  });

  // ---------- pointer ----------
  const N = 56, R = N * 4, M = 18;
  const mouse = {x: W / 2, y: H / 2};
  let started = false, inside = true, offZone = false;
  // is this element inside an area where the normal cursor is used (the header band)?
  const inOffZone = el => !!(CONFIG.normalCursorIn && el && el.closest && el.closest(CONFIG.normalCursorIn));
  function setOffZone(v){
    offZone = v;
    document.documentElement.classList.toggle('ribbon-off', v);   // CSS shows the normal cursor right away
  }
  addEventListener('pointermove', e => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    mouse.x = e.clientX; mouse.y = e.clientY;
    started = true; inside = true;
    setOffZone(inOffZone(e.target));
  }, {passive: true});
  // scrolling moves the page under a still pointer, so check again what it's over
  addEventListener('scroll', () => {
    if (started && inside) setOffZone(inOffZone(document.elementFromPoint(mouse.x, mouse.y)));
  }, {passive: true});
  document.addEventListener('mouseout', e => { if (!e.relatedTarget) inside = false; });   // left the window

  // One Euro filter: smooths hand jitter at low speed, almost no lag at high speed
  class OneEuro {
    constructor(minCutoff = 1.4, beta = 0.012, dCutoff = 1.2){ Object.assign(this, {minCutoff, beta, dCutoff}); this.x = null; this.dx = 0; }
    static a(cutoff, dt){ const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
    filter(v, dt){
      if (this.x === null) { this.x = v; return v; }
      const d = (v - this.x) / dt;
      this.dx += OneEuro.a(this.dCutoff, dt) * (d - this.dx);
      this.x += OneEuro.a(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (v - this.x);
      return this.x;
    }
  }
  const fx = new OneEuro(), fy = new OneEuro();
  let lastTime = null;

  // ---------- physics state ----------
  const nodes = Array.from({length: N}, () => ({x: mouse.x, y: mouse.y, z: 0, vx: 0, vy: 0, th: 0}));
  let L = 0, activity = 0, heading = null, roll = 0, turn = 0, restAmt = 0;
  let last = {x: mouse.x, y: mouse.y};
  let reelT0 = null, reelL0 = 0, stillMs = 0, lastMoveT = 0, freeMode = false;
  const headDir = {x: 1, y: 0, z: 0};
  // show / hide: 'hidden' -> (spools out) 'active' -> (retracts into the pointer) 'exiting' -> 'hidden'
  let state = 'hidden', growT0 = 0, exitT0 = 0, exitL0 = 0;
  let restNow = 0;   // the resting length right now: grows from 0 to S.rest when the ribbon appears

  function resetTo(x, y){
    fx.x = x; fy.x = y; fx.dx = fy.dx = 0;
    last = {x, y}; activity = 0; roll = 0; heading = null; turn = 0; reelT0 = null; freeMode = false;
    nodes.forEach((n, i) => { n.x = x - i * 0.01; n.y = y; n.z = 0; n.vx = n.vy = 0; n.th = 0; });
  }

  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const smooth = v => { v = clamp01(v); return v*v*(3 - 2*v); };
  function psi(x, y, t){
    return Math.sin(x*0.0042 + t*0.55) * Math.cos(y*0.0051 - t*0.42)
         + 0.55*Math.sin((x + y)*0.0083 + t*0.9) + 0.30*Math.cos(x*0.0131 - y*0.0109 - t*0.75);
  }
  function flow(x, y, t){
    const e = 1.5;
    return {x: (psi(x, y+e, t) - psi(x, y-e, t)) / (2*e) * 160, y: -(psi(x+e, y, t) - psi(x-e, y, t)) / (2*e) * 160};
  }
  const depthField = (x, y, t) => Math.sin(x*0.0061 - t*0.9 + Math.cos(y*0.0047 + t*0.6)*1.7) + 0.5*Math.sin(y*0.009 + t*1.3);
  const EASES = {
    inout: p => p < 0.5 ? 4*p*p*p : 1 - Math.pow(-2*p + 2, 3) / 2,
    out:   p => 1 - Math.pow(1 - p, 3),
    back:  p => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3*Math.pow(p - 1, 3) + c1*Math.pow(p - 1, 2); },
    elastic: p => p === 0 || p === 1 ? p : 1 - Math.pow(2, -9*p) * Math.cos(p * 9.5)
  };

  // resting shape: streams out sideways in a gentle breeze, with waves travelling down it like a flag
  function idleAngle(k, t){
    const gust = 0.35 + S.wind * 0.05;
    const dir = -0.32 + Math.sin(t * 0.21) * 0.28 + Math.sin(t * 0.077 + 1.3) * 0.18;
    const flutter = Math.sin(k * 6.2 - t * 2.1) * gust * (0.25 + k * 0.9)
                  + Math.sin(k * 11 - t * 3.4 + 0.8) * gust * 0.18 * k;
    return dir + flutter + 0.35 * (1 - k) * Math.sin(t * 0.5);
  }

  // reel in: re-space all points along the current path so it is `len` long (slides into the pointer)
  function reelAlong(len, t){
    const cl = [0];
    for (let i = 1; i < N; i++) cl.push(cl[i-1] + Math.hypot(nodes[i].x - nodes[i-1].x, nodes[i].y - nodes[i-1].y, nodes[i].z - nodes[i-1].z));
    const total = cl[N-1];
    const src = nodes.map(n => ({x: n.x, y: n.y, z: n.z, th: n.th}));
    let j = 0;
    for (let i = 1; i < N; i++) {
      const target = i * len / (N - 1), n = nodes[i];
      if (target >= total) {
        const lst = src[N-1], idle = idleAngle(1, t), extra = target - total;
        n.x = lst.x + Math.cos(idle) * extra; n.y = lst.y + Math.sin(idle) * extra; n.z = lst.z; n.th = lst.th;
        continue;
      }
      while (j < N - 2 && cl[j+1] < target) j++;
      const f = (target - cl[j]) / (cl[j+1] - cl[j] || 1), a = src[j], b = src[j+1];
      n.x = a.x + (b.x - a.x) * f; n.y = a.y + (b.y - a.y) * f; n.z = a.z + (b.z - a.z) * f; n.th = a.th + (b.th - a.th) * f;
    }
  }

  function step(tx, ty, time){
    const t = time * 0.001;
    // when the ribbon appears, its resting length grows from nothing, so it spools out of the pointer
    restNow = S.rest * EASES.out(clamp01((t - growT0) / 0.7));
    const dx = tx - last.x, dy = ty - last.y, mv = Math.hypot(dx, dy);
    last.x = tx; last.y = ty;
    activity = activity * 0.94 + mv * 0.06;
    if (mv > 0.4) lastMoveT = time;
    stillMs = time - lastMoveT;
    // only a deliberate movement leaves the resting shape; small nudges carry it along
    if (activity > 2.2) freeMode = true; else if (stillMs > 150) freeMode = false;
    const reeling = restNow > 0 && !freeMode;
    if (!reeling) reelT0 = null; else if (reelT0 === null) { reelT0 = t; reelL0 = Math.max(L, restNow); }
    const live = Math.min(1, activity / 6) * Math.min(1, L / 220);

    // turning the pointer rolls the ribbon over
    if (mv > 2) {
      const ang = Math.atan2(dy, dx);
      if (heading !== null) {
        let d = ang - heading; d = Math.atan2(Math.sin(d), Math.cos(d));
        turn += (d - turn) * 0.25;
        roll += turn * (S.curl / 8) * 1.3 * Math.min(1, mv / 12);
      }
      heading = ang;
    } else { heading = null; turn *= 0.8; }
    if (stillMs > 150) roll += (Math.round(roll / Math.PI) * Math.PI - roll) * 0.05;   // settle flat at rest
    else roll *= 0.995;

    const n0 = nodes[0]; n0.x = tx; n0.y = ty; n0.z = 0; n0.th = roll;
    const h = nodes[1];
    const k = 0.10 + (20 - S.fric) * 0.012, fr = 0.55 + S.fric * 0.018;
    if (!reeling) { h.vx = h.vx * fr + (tx - h.x) * k; h.vy = h.vy * fr + (ty - h.y) * k; h.x += h.vx; h.y += h.vy; }
    else h.vx = h.vy = 0;
    h.z += (0 - h.z) * 0.5; h.th += (roll - h.th) * 0.5;

    const ease = 0.62 - S.len * 0.026;
    const wind = S.wind * 0.06 * live, turb = S.turb * 0.03 * live, zPush = S.zd * 0.35 * live, zMax = H * 0.55;
    for (let i = 2; i < N && !reeling; i++) {
      const a = nodes[i-1], n = nodes[i], reach = i / (N - 1);
      n.x += (a.x - n.x) * ease; n.y += (a.y - n.y) * ease; n.z += (a.z - n.z) * ease; n.th += (a.th - n.th) * ease;
      const f = flow(n.x, n.y, t);
      n.x += (f.x * turb + wind) * reach;
      n.y += (f.y * turb - wind * 0.35) * reach;
      n.z += depthField(n.x, n.y, t) * zPush * reach;
      if (n.z > zMax * 0.6) n.z = zMax * 0.6;
      if (n.z < -zMax) n.z = -zMax;
    }
    restAmt = 0;
    if (restNow > 0 && reeling) {
      const prog = clamp01((t - reelT0) / (S.rtime / 10));
      const len = Math.max(4, reelL0 + (restNow - reelL0) * EASES[S.ease](prog));
      reelAlong(len, t);
      const rel = Math.min(1, (1 / 60) / Math.max(0.05, S.trel / 10));   // twists unwind slowly
      for (let i = 1; i < N; i++) nodes[i].th += (roll - nodes[i].th) * rel;
      const shape = prog * prog;
      restAmt = shape;
      const seg = len / (N - 1), settle = 0.18 * shape;
      if (settle > 0.001) for (let i = 1; i < N; i++) {
        const a = nodes[i-1], n = nodes[i], kk = i / (N - 1), idle = idleAngle(kk, t);
        n.x += (a.x + Math.cos(idle) * seg - n.x) * settle;
        n.y += (a.y + Math.sin(idle) * seg - n.y) * settle;
        n.z += (Math.sin(kk * 4.5 - t * 1.6) * restNow * 0.16 * kk - n.z) * 0.06 * shape;
      }
    } else if (restNow > 0) {
      const minSeg = restNow / (N - 1);
      for (let i = 1; i < N; i++) {
        const a = nodes[i-1], n = nodes[i];
        let ddx = n.x - a.x, ddy = n.y - a.y;
        const d = Math.hypot(ddx, ddy);
        if (d >= minSeg) continue;
        const idle = idleAngle(i / (N - 1), t), ix = Math.cos(idle), iy = Math.sin(idle);
        if (d > 0.01) { ddx /= d; ddy /= d; } else { ddx = ix; ddy = iy; }
        const pull = 0.1 * (1 - d / minSeg);
        ddx += (ix - ddx) * pull; ddy += (iy - ddy) * pull;
        const l = Math.hypot(ddx, ddy) || 1;
        n.x = a.x + ddx / l * minSeg; n.y = a.y + ddy / l * minSeg;
      }
    }
    L = 0;
    for (let i = 1; i < N; i++) L += Math.hypot(nodes[i].x - nodes[i-1].x, nodes[i].y - nodes[i-1].y, nodes[i].z - nodes[i-1].z);
  }

  // exit: slide every point back along the ribbon into the pointer until nothing is left
  function stepExit(tx, ty, time){
    const t = time * 0.001;
    const prog = clamp01((t - exitT0) / Math.max(0.05, CONFIG.exitTime / 10));
    nodes[0].x = tx; nodes[0].y = ty; nodes[0].z = 0;
    last.x = tx; last.y = ty;
    reelAlong(Math.max(0, exitL0 * (1 - EASES.inout(prog))), t);
    L = 0;
    for (let i = 1; i < N; i++) L += Math.hypot(nodes[i].x - nodes[i-1].x, nodes[i].y - nodes[i-1].y, nodes[i].z - nodes[i-1].z);
    return prog >= 1;
  }

  // ---------- mesh: twisted strip with a flattened, rounded cross-section and flat end caps ----------
  const pos = new Float32Array(R * M * 3), nor = new Float32Array(R * M * 3), idx = [];
  for (let i = 0; i < R-1; i++) for (let j = 0; j < M; j++) {
    const a = i*M + j, b = i*M + (j+1)%M, c = (i+1)*M + j, d = (i+1)*M + (j+1)%M;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material); mesh.frustumCulled = false; scene.add(mesh);

  const capPos = new Float32Array(2 * (M + 1) * 3), capNor = new Float32Array(2 * (M + 1) * 3), capIdx = [];
  for (let e = 0; e < 2; e++) { const o = e * (M + 1); for (let j = 0; j < M; j++) capIdx.push(o, o + 1 + j, o + 1 + (j + 1) % M); }
  const capGeo = new THREE.BufferGeometry();
  capGeo.setAttribute('position', new THREE.BufferAttribute(capPos, 3).setUsage(THREE.DynamicDrawUsage));
  capGeo.setAttribute('normal', new THREE.BufferAttribute(capNor, 3).setUsage(THREE.DynamicDrawUsage));
  capGeo.setIndex(capIdx);
  const caps = new THREE.Mesh(capGeo, material); caps.frustumCulled = false; scene.add(caps);
  function writeCap(e, ring, cx, cy, cz, nx, ny, nz){
    const o = e * (M + 1) * 3;
    capPos[o] = cx; capPos[o+1] = cy; capPos[o+2] = cz;
    for (let j = 0; j <= M; j++) { capNor[o + j*3] = nx; capNor[o + j*3 + 1] = ny; capNor[o + j*3 + 2] = nz; }
    for (let j = 0; j < M; j++) {
      const src = (ring * M + j) * 3, dst = o + (j + 1) * 3;
      capPos[dst] = pos[src]; capPos[dst+1] = pos[src+1]; capPos[dst+2] = pos[src+2];
    }
  }
  const cosT = [], sinT = [];
  for (let j = 0; j < M; j++) { const a = j / M * Math.PI * 2; cosT.push(Math.cos(a)); sinT.push(Math.sin(a)); }
  function chaikin(p){
    const out = [p[0]];
    for (let i = 0; i < p.length-1; i++) {
      const a = p[i], b = p[i+1];
      out.push({x:a.x*0.75+b.x*0.25, y:a.y*0.75+b.y*0.25, z:a.z*0.75+b.z*0.25, th:a.th*0.75+b.th*0.25});
      out.push({x:a.x*0.25+b.x*0.75, y:a.y*0.25+b.y*0.75, z:a.z*0.25+b.z*0.75, th:a.th*0.25+b.th*0.75});
    }
    out.push(p[p.length-1]);
    return out;
  }

  function build(time){
    const t = time * 0.001;
    const p = chaikin(chaikin(nodes));
    const s = new Float32Array(R);
    for (let i = 1; i < R; i++) s[i] = s[i-1] + Math.hypot(p[i].x-p[i-1].x, p[i].y-p[i-1].y, p[i].z-p[i-1].z);
    const total = s[R-1] || 1;
    const Wd = S.thick * Math.min(1, 0.3 + L/320 + (S.rest > 0 ? 0.35 : 0)) * smooth(L / 40);
    const thickRatio = S.depth / 100, wob = S.curl * 0.03, rounded = S.ends === 'rounded';
    let pT = [1, 0, 0];

    // stiff, steady front: the first ~22px run straight from the pointer, and its direction is smoothed
    const FRONT = 22;
    let ai = 1; while (ai < R - 1 && s[ai] < FRONT) ai++;
    if (ai > 1) {
      const A = p[0], B = p[ai], sa = s[ai] || 1;
      for (let i = 1; i < ai; i++) {
        const f = s[i] / sa, w = f * f;
        const lx = A.x + (B.x - A.x) * f, ly = A.y + (B.y - A.y) * f, lz = A.z + (B.z - A.z) * f;
        p[i] = {x: lx + (p[i].x - lx) * w, y: ly + (p[i].y - ly) * w, z: lz + (p[i].z - lz) * w, th: p[i].th};
      }
    }
    {
      const hx = p[ai].x - p[0].x, hy = -(p[ai].y - p[0].y), hz = p[ai].z - p[0].z, hl = Math.hypot(hx, hy, hz);
      if (hl > 1) {
        headDir.x += (hx/hl - headDir.x) * 0.35; headDir.y += (hy/hl - headDir.y) * 0.35; headDir.z += (hz/hl - headDir.z) * 0.35;
        const q = Math.hypot(headDir.x, headDir.y, headDir.z) || 1; headDir.x /= q; headDir.y /= q; headDir.z /= q;
      }
    }

    for (let i = 0; i < R; i++) {
      const r = p[Math.max(0, i-3)], o = p[Math.min(R-1, i+3)];
      let Tx = o.x - r.x, Ty = -(o.y - r.y), Tz = o.z - r.z;
      const d = Math.hypot(Tx, Ty, Tz);
      if (d > 0.5) { Tx /= d; Ty /= d; Tz /= d; pT = [Tx, Ty, Tz]; } else { [Tx, Ty, Tz] = pT; }
      if (s[i] < FRONT) {
        const w = s[i] / FRONT;
        Tx = headDir.x + (Tx - headDir.x) * w; Ty = headDir.y + (Ty - headDir.y) * w; Tz = headDir.z + (Tz - headDir.z) * w;
        const q = Math.hypot(Tx, Ty, Tz) || 1; Tx /= q; Ty /= q; Tz /= q;
        pT = [Tx, Ty, Tz];
      }
      let Nx = -Ty, Ny = Tx; const nl = Math.hypot(Nx, Ny) || 1; Nx /= nl; Ny /= nl;
      const Bx = -Tz*Ny, By = Tz*Nx, Bz = Tx*Ny - Ty*Nx;
      const frontFade = smooth((s[i] - FRONT) / 60);
      const th = p[i].th + (Math.sin(s[i]*0.008 - t*1.1) * wob + restAmt * Math.sin(s[i]*0.035 - t*2.1) * 0.55) * frontFade;
      const c = Math.cos(th), sn = Math.sin(th);
      const ux = Nx*c + Bx*sn, uy = Ny*c + By*sn, uz = Bz*sn;
      const vx = -Nx*sn + Bx*c, vy = -Ny*sn + By*c, vz = Bz*c;
      const k = s[i] / total;
      const body = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25 * 0.8 * (S.tail / 100);
      const cap = rounded ? Math.sqrt(clamp01((total - s[i]) / Math.max(3, Wd * 0.35))) : 1;
      const round = rounded ? Math.sqrt(clamp01(s[i] / Math.max(2.5, Wd * 0.35))) : 1;
      const prof = (round + (smooth(s[i] / 40) - round) * (S.tip / 100)) * body * cap;
      const a = Math.max(0.01, Wd * 0.5 * prof), b = Math.max(0.01, Wd * 0.5 * thickRatio * prof);
      const cx = p[i].x, cy = -p[i].y, cz = p[i].z - s[i] * 0.02;
      for (let j = 0; j < M; j++) {
        const k3 = (i*M + j) * 3, cc = cosT[j], ss = sinT[j];
        pos[k3] = cx + ux*a*cc + vx*b*ss; pos[k3+1] = cy + uy*a*cc + vy*b*ss; pos[k3+2] = cz + uz*a*cc + vz*b*ss;
        const nx = ux*cc/a + vx*ss/b, ny = uy*cc/a + vy*ss/b, nz = uz*cc/a + vz*ss/b, q = Math.hypot(nx, ny, nz) || 1;
        nor[k3] = nx/q; nor[k3+1] = ny/q; nor[k3+2] = nz/q;
      }
      if (i === 0) writeCap(0, 0, cx, cy, cz, -Tx, -Ty, -Tz);
      if (i === R - 1) writeCap(1, R - 1, cx, cy, cz, Tx, Ty, Tz);
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
    capGeo.attributes.position.needsUpdate = true; capGeo.attributes.normal.needsUpdate = true;
    mesh.visible = L > 1.5;
    caps.visible = mesh.visible && S.ends === 'straight';
  }

  // ---------- loop ----------
  function frame(time){
    requestAnimationFrame(frame);
    const t = time * 0.001;
    const want = started && inside && !offZone;
    if (want && state === 'hidden') { resetTo(mouse.x, mouse.y); growT0 = t; state = 'active'; }
    else if (want && state === 'exiting') { growT0 = t; reelT0 = null; state = 'active'; }      // came back mid-exit: grow again from here
    else if (!want && state === 'active') { exitT0 = t; exitL0 = L; state = 'exiting'; }
    if (state === 'hidden') {
      if (mesh.visible) { mesh.visible = caps.visible = false; renderer.render(scene, camera); }
      lastTime = null;
      return;
    }
    const dt = lastTime === null ? 1/60 : Math.min(0.1, Math.max(0.001, (time - lastTime) / 1000));
    lastTime = time;
    const px = fx.filter(mouse.x, dt), py = fy.filter(mouse.y, dt);
    if (state === 'exiting') { if (stepExit(px, py, time)) state = 'hidden'; }
    else step(px, py, time);
    build(time);
    if (state === 'hidden') mesh.visible = caps.visible = false;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}
