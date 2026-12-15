// Engineering analysis: mass and balance, 3D frame stress (direct stiffness method), drivetrain and arm friction.
import * as THREE from 'three';
import { KINDS, partMass, beamInfo, SCREW, IN, circSection, gearPitchRadius, label, sizeText, polyArea } from './parts.js';
const sizeArea = p => polyArea(p.params.pts);
const V = THREE.Vector3;
const G0 = 9.81;

/* ---------- mass, balance, rules ---------- */
export function massProps(items) {
  let M = 0; const c = new V(), box = new THREE.Box3();
  for (const it of items) { const m = partMass(it.p); M += m; c.addScaledVector(it.box.getCenter(new V()), m); box.union(it.box); }
  if (M > 0) c.divideScalar(M);
  return { M, cog: c, box };
}
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// Tip-over angle for each edge of the support polygon (wheel contact points).
export function tipping(items, mp) {
  const ground = mp.box.min.y;
  let pts = items.filter(i => i.p.kind === 'wheel').map(i => { const o = new V().setFromMatrixPosition(i.m); return [o.x, o.z]; });
  if (pts.length < 3) pts = [[mp.box.min.x, mp.box.min.z], [mp.box.max.x, mp.box.min.z], [mp.box.max.x, mp.box.max.z], [mp.box.min.x, mp.box.max.z]];
  const H = hull(pts); if (H.length < 3) return null;
  const h = mp.cog.y - ground, out = [];
  let area = 0; for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const sgn = area > 0 ? 1 : -1;
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length], ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez);
    if (L < 1e-6) continue;
    const d = sgn * (ex * (mp.cog.z - a[1]) - ez * (mp.cog.x - a[0])) / L;   // inside positive
    const nx = sgn * ez / L, nz = -sgn * ex / L;                               // outward normal
    const dir = Math.abs(nz) > Math.abs(nx) ? (nz > 0 ? 'front' : 'back') : (nx > 0 ? 'right' : 'left');
    out.push({ dir, d, deg: Math.atan2(d, Math.max(h, 1e-6)) * 180 / Math.PI });
  }
  const by = {}; for (const e of out) if (!by[e.dir] || e.deg < by[e.dir].deg) by[e.dir] = e;
  return { h, edges: Object.values(by), min: Math.min(...out.map(e => e.deg)), polygon: H };
}
export function rules(items, mp) {
  const s = mp.box.getSize(new V());
  const motors = items.filter(i => i.p.kind === 'motor');
  const watts = motors.reduce((a, i) => a + (+i.p.params.watt || 11), 0);
  return { size: s, fits: s.x <= 18.001 && s.y <= 18.001 && s.z <= 18.001, watts, motors: motors.length };
}

/* ---------- connections (AABB contact between parts) ---------- */
export function contacts(items, tol = 0.06) {
  const out = [];
  const boxes = items.map(i => i.box.clone().expandByScalar(tol / 2));
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++)
    if (boxes[i].intersectsBox(boxes[j])) out.push([items[i], items[j]]);
  return out;
}
export function gearMeshes(items) {
  const g = items.filter(i => i.p.kind === 'gear').map(i => ({ it: i, o: new V().setFromMatrixPosition(i.m), ax: new V(1, 0, 0).transformDirection(i.m), r: gearPitchRadius(i.p.params.teeth), t: i.p.params.teeth }));
  const out = [];
  for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const a = g[i], b = g[j]; if (Math.abs(a.ax.dot(b.ax)) < 0.99) continue;
    const d = b.o.clone().sub(a.o), axial = Math.abs(d.dot(a.ax)), radial = Math.sqrt(Math.max(0, d.lengthSq() - axial * axial));
    if (axial < 0.3 && Math.abs(radial - (a.r + b.r)) < 0.08) out.push({ a: a.it.p, b: b.it.p, ta: a.t, tb: b.t });
  }
  return out;
}

/* ---------- 3D frame FEA ---------- */
function closestSeg(p1, q1, p2, q2) {
  const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s, t;
  if (a < 1e-12 && e < 1e-12) return [0, 0];
  if (a < 1e-12) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = d1.dot(r);
    if (e < 1e-12) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return [s, t];
}
function localK(E, G, s, L) {
  const k = Array.from({ length: 12 }, () => new Float64Array(12));
  const set = (i, j, v) => { k[i][j] = v; k[j][i] = v; };
  const a = E * s.A / L, t = G * s.J / L;
  set(0, 0, a); set(0, 6, -a); set(6, 6, a);
  set(3, 3, t); set(3, 9, -t); set(9, 9, t);
  const z1 = 12 * E * s.Iz / L ** 3, z2 = 6 * E * s.Iz / L ** 2, z3 = 4 * E * s.Iz / L, z4 = 2 * E * s.Iz / L;
  set(1, 1, z1); set(1, 5, z2); set(1, 7, -z1); set(1, 11, z2); set(5, 5, z3); set(5, 7, -z2); set(5, 11, z4); set(7, 7, z1); set(7, 11, -z2); set(11, 11, z3);
  const y1 = 12 * E * s.Iy / L ** 3, y2 = 6 * E * s.Iy / L ** 2, y3 = 4 * E * s.Iy / L, y4 = 2 * E * s.Iy / L;
  set(2, 2, y1); set(2, 4, -y2); set(2, 8, -y1); set(2, 10, -y2); set(4, 4, y3); set(4, 8, y2); set(4, 10, y4); set(8, 8, y1); set(8, 10, y2); set(10, 10, y3);
  return k;
}
function globalK(k, l) {
  const g = Array.from({ length: 12 }, () => new Float64Array(12));
  for (let A = 0; A < 4; A++) for (let B = 0; B < 4; B++)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let p = 0; p < 3; p++) { const lp = l[p * 3 + i]; if (!lp) continue; for (let q = 0; q < 3; q++) s += lp * k[A * 3 + p][B * 3 + q] * l[q * 3 + j]; }
      g[A * 3 + i][B * 3 + j] = s;
    }
  return g;
}
function endStress(f, o, s) {
  const N = Math.abs(f[o]), Vy = f[o + 1], Vz = f[o + 2], T = Math.abs(f[o + 3]), My = Math.abs(f[o + 4]), Mz = Math.abs(f[o + 5]);
  const sig = N / s.A + My * s.cz / s.Iy + Mz * s.cy / s.Iz;
  const tau = T * s.tmax / s.J + Math.hypot(Vy, Vz) / s.A;
  return Math.sqrt(sig * sig + 3 * tau * tau);
}

/**
 * items: [{p: part, m: world Matrix4, box: Box3}], loads: [{partId, local:[x,y,z], dir:[x,y,z], N}], gf: gravity multiplier
 * Structural parts become beam elements; touching parts are joined by #8-32 screw elements;
 * wheels touching the ground are supports; everything else is lumped mass.
 */
// opts.acc: the robot's acceleration in g (world vector); every part then carries m·(g − a).
// opts.wall: unit vector toward a wall the robot has hit; the frame's leading face is held by it.
export function solveFrame(items, loads, gf = 1, opts = {}) {
  const t0 = performance.now(), g = G0 * gf;
  const bf = new V(0, -g, 0).sub((opts.acc || new V()).clone().multiplyScalar(G0));
  const S = items.filter(i => KINDS[i.p.kind].struct), O = items.filter(i => !KINDS[i.p.kind].struct);
  if (!S.length) return { ok: false, msg: 'Add structural parts (channels, plates, shafts) to analyse the frame.' };
  const nodes = [];
  const mem = S.map(it => {
    const b = beamInfo(it.p), R = new THREE.Matrix3().setFromMatrix4(it.m);
    const A = new V(b.x0, b.sec.yc, b.sec.zc).applyMatrix4(it.m), B = new V(b.x1, b.sec.yc, b.sec.zc).applyMatrix4(it.m);
    return { it, b, A, B, len: A.distanceTo(B), ex: B.clone().sub(A).normalize(), ey: new V(0, 1, 0).applyMatrix3(R).normalize(), ez: new V(0, 0, 1).applyMatrix3(R).normalize(), pts: [], box: it.box.clone().expandByScalar(0.03) };
  });
  const addNode = (m, s) => {
    s = Math.min(1, Math.max(0, s));
    for (const q of m.pts) if (Math.abs(q.s - s) * m.len < 0.03) return q.n;
    const n = nodes.length; nodes.push({ p: m.A.clone().lerp(m.B, s), f: new V() }); m.pts.push({ s, n }); return n;
  };
  const proj = (m, P) => m.len > 1e-9 ? P.clone().sub(m.A).dot(m.ex) / m.len : 0;
  for (const m of mem) { addNode(m, 0); addNode(m, 1); }

  const links = [];
  for (let i = 0; i < mem.length; i++) for (let j = i + 1; j < mem.length; j++) {
    const a = mem[i], b = mem[j];
    if (!a.box.intersectsBox(b.box)) continue;
    if (Math.abs(a.ex.dot(b.ex)) > 0.98) {
      let s0 = proj(a, b.A), s1 = proj(a, b.B); if (s0 > s1) [s0, s1] = [s1, s0];
      s0 = Math.max(0, s0); s1 = Math.min(1, s1);
      if (s0 > s1) { const s = Math.min(1, Math.max(0, (s0 + s1) / 2)); s0 = s1 = s; }
      const ss = (s1 - s0) * a.len > 0.4 ? [s0, s1] : [(s0 + s1) / 2];
      for (const s of ss) { const P = a.A.clone().lerp(a.B, s); links.push([addNode(a, s), addNode(b, proj(b, P)), a, b]); }
    } else {
      const [sa, sb] = closestSeg(a.A, a.B, b.A, b.B);
      links.push([addNode(a, sa), addNode(b, sb), a, b]);
    }
  }
  const nearest = P => {
    let best = null, bd = Infinity, bs = 0;
    for (const m of mem) { const s = Math.min(1, Math.max(0, proj(m, P))), d = m.A.clone().lerp(m.B, s).distanceTo(P); if (d < bd) { bd = d; best = m; bs = s; } }
    return { m: best, s: bs, d: bd };
  };
  const lumps = [], wheels = [];
  for (const it of O) {
    const P = it.p.kind === 'wheel' ? new V().setFromMatrixPosition(it.m) : it.box.getCenter(new V());
    const nn = nearest(P), n = addNode(nn.m, nn.s);
    lumps.push([n, partMass(it.p), it.p.id]);
    if (it.p.kind === 'wheel') wheels.push({ n, bottom: P.y - it.p.params.d / 2, part: it.p.id });
  }
  const F = [];
  for (const L of loads) {
    const it = items.find(i => i.p.id === L.partId); if (!it) continue;
    const P = new V(...L.local).applyMatrix4(it.m);
    let m = mem.find(x => x.it === it), s;
    if (m) s = proj(m, P); else { const nn = nearest(P); m = nn.m; s = nn.s; }
    F.push([addNode(m, s), new V(...L.dir).normalize().multiplyScalar(+L.N || 0)]);
  }

  const els = [];
  for (const m of mem) {
    m.pts.sort((a, b) => a.s - b.s);
    const mass = partMass(m.it.p);
    for (let k = 0; k + 1 < m.pts.length; k++) {
      const a = m.pts[k], b = m.pts[k + 1]; if (a.n === b.n) continue;
      els.push({ n1: a.n, n2: b.n, sec: m.b.sec, E: m.b.mat.E, G: m.b.mat.G, fy: m.b.mat.yield, ey: m.ey, dir0: m.ex, part: m.it.p.id, type: 'beam' });
      const w = mass * (b.s - a.s) / 2; nodes[a.n].f.addScaledVector(bf, w); nodes[b.n].f.addScaledVector(bf, w);
    }
  }
  const ssec = circSection(SCREW.d);
  for (const [n1, n2, a, b] of links) if (n1 !== n2) els.push({ n1, n2, sec: ssec, E: SCREW.E, G: SCREW.G, fy: SCREW.yield, ey: a.ex, dir0: a.ez, type: 'joint', t: Math.min(a.b.t, b.b.t), parts: [a.it.p.id, b.it.p.id] });
  for (const [n, m] of lumps) nodes[n].f.addScaledVector(bf, m);
  for (const [n, f] of F) nodes[n].f.add(f);

  // supports: wheels touching the ground, else the lowest nodes
  let sup = [];
  if (wheels.length) { const lo = Math.min(...wheels.map(w => w.bottom)); sup = wheels.filter(w => w.bottom < lo + 0.5).map(w => w.n); }
  if (!sup.length) { const lo = Math.min(...nodes.map(n => n.p.y)); sup = nodes.map((n, i) => n.p.y < lo + 0.3 ? i : -1).filter(i => i >= 0); }
  sup = [...new Set(sup)];

  // keep only the parts connected to a support
  const par = nodes.map((_, i) => i), fd = i => par[i] === i ? i : (par[i] = fd(par[i]));
  for (const e of els) par[fd(e.n1)] = fd(e.n2);
  const live = new Set(sup.map(fd)), act = nodes.map((_, i) => live.has(fd(i)));
  const floating = new Set();
  for (const m of mem) if (!act[m.pts[0].n]) floating.add(m.it.p.id);
  for (const [n, , id] of lumps) if (!act[n]) floating.add(id);

  // reverse Cuthill-McKee ordering for a narrow band
  const adj = nodes.map(() => []);
  for (const e of els) if (act[e.n1]) { adj[e.n1].push(e.n2); adj[e.n2].push(e.n1); }
  const deg = i => adj[i].length, seen = new Uint8Array(nodes.length), order = [];
  for (const s of nodes.map((_, i) => i).filter(i => act[i]).sort((a, b) => deg(a) - deg(b))) {
    if (seen[s]) continue; const q = [s]; seen[s] = 1;
    for (let h = 0; h < q.length; h++) { const v = q[h]; order.push(v); for (const w of [...adj[v]].sort((a, b) => deg(a) - deg(b))) if (!seen[w]) { seen[w] = 1; q.push(w); } }
  }
  order.reverse();
  const idx = new Int32Array(nodes.length).fill(-1); order.forEach((v, i) => idx[v] = i);
  const N = order.length, n = 6 * N;
  if (!N) return { ok: false, msg: 'Nothing is connected to a wheel or the ground.' };
  let bw = 0; for (const e of els) if (act[e.n1]) bw = Math.max(bw, Math.abs(idx[e.n1] - idx[e.n2]));
  const b = 6 * bw + 5, W = b + 1, K = new Float64Array(n * W);
  const at = (i, j) => i * W + (j - i + b);
  const add = (i, j, v) => { if (j > i) [i, j] = [j, i]; K[at(i, j)] += v; };

  const ae = [];
  for (const e of els) {
    if (!act[e.n1]) continue;
    const d = nodes[e.n2].p.clone().sub(nodes[e.n1].p); let Lin = d.length();
    const ex = Lin > 1e-6 ? d.divideScalar(Lin) : e.dir0.clone();
    Lin = Math.max(Lin, 0.05);
    let ey = e.ey.clone().sub(ex.clone().multiplyScalar(e.ey.dot(ex)));
    if (ey.lengthSq() < 1e-6) { ey = Math.abs(ex.y) < 0.9 ? new V(0, 1, 0) : new V(1, 0, 0); ey.sub(ex.clone().multiplyScalar(ey.dot(ex))); }
    ey.normalize(); const ez = new V().crossVectors(ex, ey);
    e.lam = [ex.x, ex.y, ex.z, ey.x, ey.y, ey.z, ez.x, ez.y, ez.z]; e.L = Lin * IN; e.k = localK(e.E, e.G, e.sec, e.L);
    const kg = globalK(e.k, e.lam), map = [];
    for (const nn of [e.n1, e.n2]) for (let c = 0; c < 6; c++) map.push(6 * idx[nn] + c);
    for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) if (map[r] >= map[c]) add(map[r], map[c], kg[r][c]);
    ae.push(e);
  }
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) { add(6 * i + c, 6 * i + c, 1e-2); add(6 * i + 3 + c, 6 * i + 3 + c, 1e-1); }
  for (const s of sup) { if (idx[s] < 0) continue; const i = 6 * idx[s]; add(i + 1, i + 1, 5e6); add(i, i, 5e4); add(i + 2, i + 2, 5e4); }
  let wallPts = [];
  if (opts.wall) {
    const w = opts.wall, ax = Math.abs(w.x) > Math.abs(w.z) ? 0 : 2;
    const pr = i => nodes[i].p.dot(w), live = nodes.map((_, i) => i).filter(i => idx[i] >= 0);
    const top = Math.max(...live.map(pr));
    wallPts = live.filter(i => pr(i) > top - 0.75);
    for (const i of wallPts) add(6 * idx[i] + ax, 6 * idx[i] + ax, 5e6);
  }
  const x = new Float64Array(n);
  for (let i = 0; i < nodes.length; i++) { if (idx[i] < 0) continue; const f = nodes[i].f, o = 6 * idx[i]; x[o] = f.x; x[o + 1] = f.y; x[o + 2] = f.z; }

  // banded Cholesky, in place
  for (let j = 0; j < n; j++) {
    let s = K[at(j, j)];
    for (let k = Math.max(0, j - b); k < j; k++) { const v = K[at(j, k)]; s -= v * v; }
    if (!(s > 0)) return { ok: false, msg: 'The frame is unstable: some part can move freely. Check that every part touches another.' };
    const d = Math.sqrt(s); K[at(j, j)] = d;
    const iM = Math.min(n - 1, j + b);
    for (let i = j + 1; i <= iM; i++) {
      let t = K[at(i, j)];
      for (let k = Math.max(0, i - b); k < j; k++) t -= K[at(i, k)] * K[at(j, k)];
      K[at(i, j)] = t / d;
    }
  }
  for (let i = 0; i < n; i++) { let s = x[i]; for (let k = Math.max(0, i - b); k < i; k++) s -= K[at(i, k)] * x[k]; x[i] = s / K[at(i, i)]; }
  for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k <= Math.min(n - 1, i + b); k++) s -= K[at(k, i)] * x[k]; x[i] = s / K[at(i, i)]; }

  const disp = nodes.map((_, i) => idx[i] < 0 ? null : new V(x[6 * idx[i]], x[6 * idx[i] + 1], x[6 * idx[i] + 2]));
  let maxD = 0; for (const d of disp) if (d) maxD = Math.max(maxD, d.length());
  const members = new Map(), joints = [];
  for (const e of ae) {
    const ug = new Float64Array(12);
    for (let c = 0; c < 6; c++) { ug[c] = x[6 * idx[e.n1] + c]; ug[6 + c] = x[6 * idx[e.n2] + c]; }
    const ul = new Float64Array(12);
    for (let B = 0; B < 4; B++) for (let p = 0; p < 3; p++) { let s = 0; for (let i = 0; i < 3; i++) s += e.lam[p * 3 + i] * ug[B * 3 + i]; ul[B * 3 + p] = s; }
    const f = new Float64Array(12);
    for (let r = 0; r < 12; r++) { let s = 0; for (let c = 0; c < 12; c++) s += e.k[r][c] * ul[c]; f[r] = s; }
    const vm = Math.max(endStress(f, 0, e.sec), endStress(f, 6, e.sec));
    if (e.type === 'beam') {
      const u = vm / e.fy, cur = members.get(e.part);
      if (!cur || u > cur.util) members.set(e.part, { util: u, vm });
    } else {
      // Joint = two #8-32 screws 0.5" apart. Twist about the screw axis becomes screw shear,
      // prying moments and pull-apart force become screw tension.
      const s = 0.5 * IN, As = Math.PI * (SCREW.d * IN) ** 2 / 4;
      const Vj = Math.max(Math.hypot(f[1], f[2]), Math.hypot(f[7], f[8]));
      const Tj = Math.max(Math.abs(f[3]), Math.abs(f[9])), Mj = Math.max(Math.hypot(f[4], f[5]), Math.hypot(f[10], f[11]));
      const Fs = Vj / 2 + Tj / s, Ft = Math.abs(f[0]) / 2 + Mj / s;
      const vmS = Math.sqrt((Ft / (0.6 * As)) ** 2 + 3 * (Fs / As) ** 2);
      const bearing = Fs / (SCREW.d * IN * Math.max(e.t, 0.03) * IN);
      const util = Math.max(vmS / SCREW.yield, bearing / SCREW.bearing);
      joints.push({ p: nodes[e.n1].p.clone().lerp(nodes[e.n2].p, 0.5), util, force: Math.max(Fs, Ft), bearing, parts: e.parts });
    }
  }
  let worst = null; for (const [id, r] of members) if (!worst || r.util > worst.util) worst = { id, ...r };
  joints.sort((a, b) => b.util - a.util);
  return {
    ok: true, members, joints, worst, worstJoint: joints[0] || null, maxD, floating, disp,
    nodes: nodes.map(n => n.p), lines: ae.map(e => [e.n1, e.n2]), sup: sup.filter(s => idx[s] >= 0).map(s => nodes[s].p), wallPts: wallPts.map(i => nodes[i].p),
    loose: maxD > 0.05,
    stats: { nodes: N, elements: ae.length, joints: joints.length, dof: n, band: b, ms: Math.round(performance.now() - t0) },
  };
}

/* ---------- drivetrain and friction ---------- */
// V5 11W motor, published figures: stall torque 2.1 N·m with the 100 rpm cartridge, linear torque-speed model.
export const MOTOR_STALL = { 100: 2.1, 200: 1.05, 600: 0.35 };
export function drive(i) {
  const n = +i.n || 0, cart = +i.cart || 200, scale = (+i.watt || 11) / 11, ratio = (+i.gA || 1) / (+i.gB || 1);
  const r = (+i.d || 4) / 2 * IN, m = Math.max(0.1, +i.mass || 1), eta = ratio === 1 ? 1 : (+i.eta || 0.9);
  const Ts = MOTOR_STALL[cart] * scale, wheelRpm = cart * ratio, vFree = wheelRpm / 60 * Math.PI * 2 * r;  // m/s
  const Fm = v => Math.max(0, n * Ts * eta / ratio / r * (1 - v / vFree));
  const Ftr = (+i.mu || 0.7) * m * G0 * (+i.frac || 100) / 100, Fr = (+i.crr || 0.03) * m * G0;
  const push = Math.min(Fm(0), Ftr);
  let v = 0, xx = 0, t = 0; const marks = {}; const dt = 0.002;
  while (xx < 144 * IN && t < 15) {
    const F = Math.min(Fm(v), Ftr) - Fr; if (F <= 0 && v <= 0) break;
    v = Math.max(0, v + F / m * dt); xx += v * dt; t += dt;
    for (const d of [24, 72, 144]) if (!marks[d] && xx >= d * IN) marks[d] = t;
  }
  const vTop = vFree * Math.max(0, 1 - Fr * r * ratio / Math.max(1e-9, n * Ts * eta));
  return { Ts, wheelRpm, vFree, vTop, Fstall: Fm(0), Ftr, Fr, push, limit: Fm(0) > Ftr ? 'traction' : 'motors', marks, Fm, slipV: Fm(0) > Ftr ? vFree * (1 - Ftr / Fm(0)) : 0 };
}
export function armCheck(i) {
  const L = (+i.L || 10) * IN, mp = (+i.payload || 0) / 1000, ma = (+i.armMass || 0) / 1000;
  const n = +i.n || 0, cart = +i.cart || 100, ratio = (+i.gA || 1) / (+i.gB || 1), eta = ratio === 1 ? 1 : (+i.eta || 0.9);
  const Treq = G0 * (mp * L + ma * L / 2);
  const Ts = MOTOR_STALL[cart] * ((+i.watt || 11) / 11);
  const Tav = n * Ts * eta / ratio;
  const rs = (+i.shaft || 0.125) / 2 * IN, Tf = (+i.mub || 0.25) * (mp + ma) * G0 * rs;
  const util = Tav > 0 ? (Treq + Tf) / Tav : Infinity;
  const wOut = cart * ratio / 60 * 2 * Math.PI * Math.max(0, 1 - util);
  return { Treq, Tav, Tf, util, t90: wOut > 0 ? (Math.PI / 2) / wOut : Infinity, wFree: cart * ratio };
}

/* ---------- bill of materials and cut list ---------- */
export function bom(parts) {
  const g = new Map();
  for (const p of parts) {
    const k = label(p) + '|' + sizeText(p) + (p.params.mat ? '|' + p.params.mat : '');
    const e = g.get(k) || { label: label(p), size: sizeText(p), mat: p.params.mat, qty: 0, mass: 0, kind: p.kind };
    e.qty++; e.mass += partMass(p); g.set(k, e);
  }
  const order = ['channel', 'angle', 'bar', 'plastic', 'standoff', 'shaft', 'gear', 'bearing', 'wheel', 'motor', 'brain', 'battery', 'radio', 'cylinder', 'tank', 'screw', 'nut', 'spacer', 'collar', 'model'];
  return [...g.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label));
}
export function cutList(parts) {
  const groups = new Map();
  for (const p of parts) {
    let key, len, stock;
    if (['channel', 'angle', 'bar'].includes(p.kind)) { key = `${label(p)} (${p.params.mat === 'steel' ? 'steel' : 'aluminum'})`; len = p.params.holes; stock = p.params.across >= 5 && p.kind === 'bar' ? 25 : 35; }
    else if (p.kind === 'shaft') { key = label(p); len = p.params.len; stock = 12; }
    else if (p.kind === 'plastic') { key = `Polycarbonate ${p.params.t === 0.125 ? '1/8"' : p.params.t === 0.03125 ? '1/32"' : '1/16"'} (${p.params.color})`; const e = groups.get(key) || { key, unit: 'sq in', stock: 0, pieces: [], plastic: true }; e.pieces.push(Math.round(sizeArea(p) * 10) / 10); groups.set(key, e); continue; }
    else continue;
    const e = groups.get(key) || { key, unit: p.kind === 'shaft' ? 'in' : 'holes', stock, pieces: [] };
    e.pieces.push(len); groups.set(key, e);
  }
  for (const e of groups.values()) {
    if (e.plastic) { e.bins = [{ cuts: e.pieces, left: 0 }]; continue; }
    const bins = [];
    for (const L of [...e.pieces].sort((a, b) => b - a)) {
      const fit = bins.find(b => b.left >= L);
      if (fit) { fit.left -= L; fit.cuts.push(L); } else bins.push({ left: Math.max(0, e.stock - L), cuts: [L] });
    }
    e.bins = bins;
  }
  return [...groups.values()];
}
