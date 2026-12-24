// Snap: one set of rules for how a part in your hand meets the part under the cursor.
// Used for placing, dragging, connecting and turning, so they all behave the same way.
//   1. You hold a part by one of its holes. That hole goes to the hole under the cursor.
//   2. The part keeps the way it is turned, and only turns as much as it must to sit flat.
//   3. Parts touch, and never pass through each other.
// No scene, camera or DOM in here: it works on parts, positions and one target, and returns a pose.
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import * as P from './parts.js';

const V = THREE.Vector3, Q4 = THREE.Quaternion, M4 = THREE.Matrix4, HALF = Math.PI / 2, ONE = new V(1, 1, 1);
export const AXIAL = new Set(['gear', 'sprocket', 'wheel', 'pulley', 'motor', 'shaft', 'standoff', 'spacer', 'collar']);   // local x is the shaft line
export const SPIN = new Set(['gear', 'sprocket', 'wheel', 'pulley', 'spacer', 'collar']);                                  // slide along a shaft
const SKIP = new Set(['string', 'screw', 'nut']);
export const matOf = p => new M4().compose(new V(...p.pos), new Q4(...p.quat), ONE);
const rot = (n, a) => new Q4().setFromAxisAngle(n, a);
const axis = (k, s = 1) => { const v = new V(); v[k] = s; return v; };

/* ---------- faces with holes ---------- */
const cache = new Map();
export function faces(p) {
  const key = p.kind + JSON.stringify(p.params);
  if (cache.has(key)) return cache.get(key);
  const out = [];
  for (const pl of P.holePlates(p)) {
    const hs = P.plateHoles(p, pl);
    for (const s of [0, 1]) {
      const f = pl.b[pl.axis][s];
      out.push({ pl, n: axis(pl.axis, s ? 1 : -1), f, t: pl.b[pl.axis][1] - pl.b[pl.axis][0], holes: hs.map(h => { const v = new V(h.x, h.y, h.z); v[pl.axis] = f; return v; }) });
    }
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, out); return out;
}
export const nearestHole = (F, lp) => { let b = null, bd = Infinity; for (const v of F.holes) { const d = v.distanceToSquared(lp); if (d < bd) { bd = d; b = v; } } return b; };
// "hole 7 of 25", counted from the nearer end of the part
export function holeName(p, v) {
  if (!P.KINDS[p.kind].holes || p.kind === 'plastic') return '';
  const n = p.params.holes, i = Math.round(v.x / P.PITCH) + 1; return i >= 1 && i <= n ? `hole ${Math.min(i, n + 1 - i)} of ${n}` : '';
}

/* ---------- solid shapes, for "do these run into each other" ---------- */
export function bboxOf(p) { const g = P.geometry(p.kind, p.params); if (!g.boundingBox) g.computeBoundingBox(); return g.boundingBox; }
function shapes(p) {
  const K = P.KINDS[p.kind], pr = p.params;
  if (AXIAL.has(p.kind) && p.kind !== 'motor') {
    const b = bboxOf(p), r = p.kind === 'shaft' ? pr.size * 0.6 : p.kind === 'standoff' ? 0.144 : p.kind === 'wheel' ? pr.d / 2 : Math.max(b.max.y, b.max.z);
    return [{ cyl: { x0: p.kind === 'shaft' || p.kind === 'standoff' ? 0 : b.min.x, x1: p.kind === 'shaft' || p.kind === 'standoff' ? +pr.len : b.max.x, r, pr: p.kind === 'gear' ? P.gearPitchRadius(pr.teeth) : r } }];
  }
  if (p.kind === 'motor') { const s = pr.watt === 5.5 ? 0.72 : 1; return [{ b: { x: [0, 1.1 * s], y: [-0.95 * s, 0.95 * s], z: [-0.65 * s, 1.6 * s] } }]; }
  const pls = P.holePlates(p), out = pls.map(pl => ({ b: pl.b, pl }));
  if (K.rects && ['rail', 'truck'].includes(p.kind)) { const [x0, x1] = K.extent(pr); for (const [y0, y1, z0, z1, thin] of K.rects(pr)) if (!thin) out.push({ b: { x: [x0, x1], y: [y0, y1], z: [z0, z1] } }); }
  if (out.length) return out;
  const b = bboxOf(p); return [{ b: { x: [b.min.x, b.max.x], y: [b.min.y, b.max.y], z: [b.min.z, b.max.z] } }];
}
function obb(b, M, R, g) {   // g: how much to grow (+) or shrink (-) per axis
  const c = new V((b.x[0] + b.x[1]) / 2, (b.y[0] + b.y[1]) / 2, (b.z[0] + b.z[1]) / 2).applyMatrix4(M);
  const h = new V((b.x[1] - b.x[0]) / 2 + g.x, (b.y[1] - b.y[0]) / 2 + g.y, (b.z[1] - b.z[0]) / 2 + g.z).max(new V(0.004, 0.004, 0.004));
  return new OBB(c, h, R);
}
// A part's solid shapes in the world. grow < 0 shrinks them, so parts that just touch don't count as hitting.
export function solids(p, M, grow = -1) {
  const R = new THREE.Matrix3().setFromMatrix4(M);
  return shapes(p).map(s => {
    if (s.cyl) {
      const { x0, x1, r } = s.cyl, d = grow < 0 ? -0.02 : grow, L = (x1 - x0) / 2, cx = (x0 + x1) / 2;
      const c = new V(cx, 0, 0).applyMatrix4(M), a = new V(1, 0, 0).transformDirection(M);
      const obs = [0.39, 0.785, 1.18].map(t => obb({ x: [x0, x1], y: [-r * Math.cos(t), r * Math.cos(t)], z: [-r * Math.sin(t), r * Math.sin(t)] }, M, R, { x: d, y: d, z: d }));
      return { p, c, r: Math.hypot(L, r) + Math.max(0, d), cyl: { a, L: L + d, r, pr: s.cyl.pr }, obs };
    }
    const g = grow < 0 ? { x: -0.02, y: -0.02, z: -0.02 } : { x: grow, y: grow, z: grow };
    if (grow < 0 && s.pl) for (const k of ['x', 'y', 'z']) g[k] = k === s.pl.axis ? -0.012 : -0.05;
    const ob = obb(s.b, M, R, g);
    return { p, c: ob.center, r: ob.halfSize.length(), obs: [ob], pl: s.pl, n: s.pl && axis(s.pl.axis).transformDirection(M), M };
  });
}
const lateral = (s, q) => { const r = q.c.clone().sub(s.c); return r.addScaledVector(s.cyl.a, -r.dot(s.cyl.a)).length(); };
// A shaft goes through holes, gears and motors without hitting them.
function passes(sh, o) {
  if (o.p.kind === 'motor') { const m = new V().setFromMatrixPosition(o.M), r = m.sub(sh.c); return Math.abs(new V(1, 0, 0).transformDirection(o.M).dot(sh.cyl.a)) > 0.995 && r.addScaledVector(sh.cyl.a, -r.dot(sh.cyl.a)).length() < 0.07; }
  if (!o.pl || Math.abs(o.n.dot(sh.cyl.a)) < 0.995) return false;
  const t = o.c.clone().sub(sh.c).dot(sh.cyl.a), q = sh.c.clone().addScaledVector(sh.cyl.a, t).applyMatrix4(o.M.clone().invert());
  return P.holeOk(o.p, o.pl, { x: q.x, y: q.y, z: q.z }, 0.1);
}
const pair = (a, b, x, y) => (a.p.kind === x && b.p.kind === y) || (a.p.kind === y && b.p.kind === x);
function hit(a, b, nest) {
  if (a.c.distanceTo(b.c) > a.r + b.r) return false;
  if (pair(a, b, 'rail', 'truck') || pair(a, b, 'rack', 'gear')) return false;   // a truck wraps its rail, a pinion bites its rack
  if (a.cyl && b.cyl) {
    if (Math.abs(a.cyl.a.dot(b.cyl.a)) > 0.995) {
      if (Math.abs(b.c.clone().sub(a.c).dot(a.cyl.a)) > a.cyl.L + b.cyl.L) return false;
      const d = lateral(a, b), shaft = a.p.kind === 'shaft' || b.p.kind === 'shaft';
      if (shaft && d < 0.07 && a.p.kind !== b.p.kind) return false;
      const gears = a.p.kind === 'gear' && b.p.kind === 'gear';
      return d < (gears ? a.cyl.pr + b.cyl.pr - 0.05 : a.cyl.r + b.cyl.r - 0.03);
    }
  } else if (a.p.kind === 'shaft' ? passes(a, b) : b.p.kind === 'shaft' && passes(b, a)) return false;
  if (nest && a.pl && b.pl && Math.abs(a.n.dot(b.n)) > 0.995 && Math.abs(a.c.clone().sub(b.c).dot(b.n)) < 0.012) return false;   // nested channels: walls in line
  return a.obs.some(x => b.obs.some(y => x.intersectsOBB(y)));
}
export const touches = (A, B) => A.some(a => B.some(b => a.c.distanceTo(b.c) <= a.r + b.r && a.obs.some(x => b.obs.some(y => x.intersectsOBB(y)))));

/* ---------- the world around the held parts ---------- */
export function world(parts, held) {
  const others = parts.filter(p => !held.has(p.id) && !p.hidden && !SKIP.has(p.kind)).map(p => ({ p, M: matOf(p), s: solids(p, matOf(p)) }));
  const C = others.length ? others.reduce((c, o) => c.add(bboxOf(o.p).getCenter(new V()).applyMatrix4(o.M)), new V()).divideScalar(others.length) : null;   // the middle of the model
  return { others, C, ignore: new Set(), low: Math.min(0, ...others.map(o => bboxOf(o.p).clone().applyMatrix4(o.M).min.y)) };
}
// Parts it already overlaps where it is now don't count when it moves.
export function ignoreNow(H, W) { const M = matOf(H.prim); for (let i = 0; i < 40; i++) { const b = blockedBy(H, M, W); if (!b) return; W.ignore.add(b.id); } }
// The first part the held group would run into at pose M (null when it is clear).
export function blockedBy(H, M, W, nest = false) {
  for (const g of H.group) {
    if (SKIP.has(g.p.kind)) continue;
    const S = solids(g.p, M.clone().multiply(g.rel));
    for (const o of W.others) if (!W.ignore.has(o.p.id) && S.some(a => o.s.some(b => hit(a, b, nest)))) return o.p;
  }
  return null;
}

/* ---------- the hand ---------- */
// ps: the parts held, ps[0] the one you hold. grip: where you hold it (its own coordinates); null holds it by the middle.
export function hold(ps, quat, grip = null) {
  const inv = matOf(ps[0]).invert();
  return { prim: ps[0], group: ps.map(p => ({ p, rel: inv.clone().multiply(matOf(p)) })), Q: quat.clone(), grip, end: 0, turned: false, far: false, stand: false, auto: false };
}
const poseM = r => new M4().compose(r.pos, r.quat, ONE);
// Turn it a quarter about the surface it sits on, or its own axis.
export function turn(H, r, back) {
  const n = r?.n || new V(0, 1, 0), k = back ? -1 : 1;
  H.Q = rot(n, k * HALF).multiply(r?.quat || H.Q); H.turned = true;
}
// Roll it to its next side. Parts on a shaft line go to the far side of the plate instead.
export function tip(H, r) {
  H.turned = true; H.auto = false;
  if (AXIAL.has(H.prim.kind) && r && r.how !== 'floor' && r.how !== 'surface') { H.far = !H.far; return; }
  const q = r?.quat || H.Q;
  if (AXIAL.has(H.prim.kind)) { H.Q = rot(new V(0, 0, 1).applyQuaternion(q), HALF).multiply(q); return; }
  // back, one side, the other side, open side, back again
  const down = (r?.n || new V(0, 1, 0)).clone().negate(), dot = d => d.clone().applyQuaternion(q).dot(down);
  const own = holeDirs(H.prim), list = own.length ? own : DIRS.slice(0, 4), cur = DIRS.reduce((a, b) => dot(b) > dot(a) + 1e-3 ? b : a), next = list[(list.indexOf(cur) + 1) % list.length];
  H.stand = false;
  if (cur.dot(next) < -0.9) H.Q = q.clone().multiply(rot(new V(1, 0, 0), Math.PI));
  else H.Q = q.clone().multiply(new Q4().setFromUnitVectors(next, cur));
}
// Stand it on its end, or lay it back down.
export function stand(H, r) {
  H.turned = true; H.auto = false; H.stand = !H.stand;
  const q = r?.quat || H.Q, n = r?.n || new V(0, 1, 0), x = new V(1, 0, 0).applyQuaternion(q), a = H.stand ? new V().crossVectors(n, x) : new V(0, 1, 0).applyQuaternion(q);
  if (a.length() > 0.1) H.Q = rot(a.normalize(), H.stand ? -HALF : HALF).multiply(q);
}

/* ---------- turning a part to sit on a surface ---------- */
const DIRS = [[0, 0, -1], [0, -1, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [1, 0, 0]].map(a => new V(...a));
const holeDirs = p => DIRS.filter(d => faces(p).some(F => F.holes.length && F.n.dot(d) > 0.9));
function inPlane(M, n) { for (const k of ['x', 'y', 'z']) { const w = axis(k).transformDirection(M); if (Math.abs(w.dot(n)) < 0.7) return w.addScaledVector(n, -w.dot(n)).normalize(); } return new V(1, 0, 0); }
// The smallest turn that puts one of the sides `dirs` flat on a surface with normal n, square to its edges.
function orient(Q, n, u, dirs) {
  const inv = n.clone().negate(); let d = dirs[0], bs = -Infinity;
  dirs.forEach((x, i) => { const s = x.clone().applyQuaternion(Q).dot(inv) - i * 1e-3; if (s > bs) { bs = s; d = x; } });
  if (bs < 0.3) d = dirs[0];
  return { d, Q: square(new Q4().setFromUnitVectors(d.clone().applyQuaternion(Q).normalize(), inv).multiply(Q), n, u, Math.abs(d.x) < 0.9 ? 'x' : 'y') };
}
function square(Q, n, u, k) {
  const w = axis(k).applyQuaternion(Q); w.addScaledVector(n, -w.dot(n)).normalize();
  const a = Math.atan2(new V().crossVectors(w, u).dot(n), w.dot(u));
  return rot(n, a - Math.round(a / HALF) * HALF).multiply(Q);
}
// How far the group sticks out below its origin along -n.
function lift(H, Q, n, all) {
  let m = Infinity; const c = new V(), M = new M4().makeRotationFromQuaternion(Q);
  for (const g of all ? H.group : H.group.slice(0, 1)) {
    if (g.p.kind === 'string') continue; const b = bboxOf(g.p), G = M.clone().multiply(g.rel);
    for (let i = 0; i < 8; i++) m = Math.min(m, c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(G).dot(n));
  }
  return -m;
}
// Held by an end (H.end 1), a part reaches back over the model from the hole it is on; H.end 2 reaches away from it.
function endAt(H, W, Q, at) { if (!H.end) return 0; const t = !W?.C || W.C.clone().sub(at).dot(new V(1, 0, 0).applyQuaternion(Q)) >= 0 ? 1 : 2; return H.end === 1 ? t : 3 - t; }
// The holes on the held part's side d, starting with the one it is held by.
function grips(H, d) {
  const Fs = faces(H.prim).filter(F => F.n.dot(d) > 0.9 && F.holes.length).sort((a, b) => b.f * Math.sign(b.n[b.pl.axis]) - a.f * Math.sign(a.n[a.pl.axis]));
  const F = Fs[0]; if (!F) return null;
  const xs = F.holes.map(h => h.x), lo = Math.min(...xs), hi = Math.max(...xs), c = new V(); for (const h of F.holes) c.add(h); c.divideScalar(F.holes.length);
  const g = H.end ? new V(H.end === 1 ? lo : hi, H.grip?.y ?? c.y, H.grip?.z ?? c.z) : H.grip ? H.grip.clone() : c; g[F.pl.axis] = F.f;
  const a = nearestHole(F, g);
  return { F, a, rows: F.holes.filter(h => Math.abs(h.x - a.x) < 1e-3).sort((p, q) => p.distanceTo(a) - q.distanceTo(a)) };
}

/* ---------- where does it go ---------- */
// T: { p, M, n, point, F, v } the part, face and hole under the cursor, or { floor: true, point }.
// Returns { pos, quat, n, how, on, hole, blocked, note }.
export function solve(H, T, W, o = {}) {
  if (!T) return null;
  const k = H.prim.kind;
  if (T.floor) return onSurface(H, T, W, o);
  if (!o.exact) {
    if ((k === 'truck' && T.p.kind === 'rail') || (k === 'rail' && T.p.kind === 'truck')) return onRail(H, T, W);
    if (AXIAL.has(T.p.kind)) { const r = AXIAL.has(k) ? onAxis(H, T, W) : holeDirs(H.prim).length ? plateOnAxis(H, T, W) : null; if (r) return r; }
    if (T.F && T.v) { if (AXIAL.has(k)) return axialInHole(H, T, W); if (holeDirs(H.prim).length && !H.stand) return holeToHole(H, T, W); }
  }
  return onSurface(H, T, W, o);
}

// New parts (H.auto) also try their other sides when only one hole would line up, or it would not fit.
function holeToHole(H, T, W) {
  const r = onHole(H, T, W), k = r && !r.blocked ? shared(H, r, T) : 0; if (!H.auto || k > 1) return r;
  const dirs = holeDirs(H.prim), { d } = orient(H.Q, T.n, inPlane(T.M, T.n), dirs);
  for (const e of dirs) {
    if (e === d) continue;
    const q = H.Q.clone().multiply(e.dot(d) < -0.9 ? rot(new V(1, 0, 0), Math.PI) : new Q4().setFromUnitVectors(e, d)), s = onHole({ ...H, Q: q }, T, W);
    if (s && !s.blocked && shared(H, s, T) > Math.max(k, 1)) return s;
  }
  return r;
}
// How many holes of the held part line up with holes on the target face.
function shared(H, r, T) {
  const M = poseM(r), I = T.M.clone().invert(), A = r.F; if (!A) return 0;
  return A.holes.filter(h => { const p = h.clone().applyMatrix4(M).applyMatrix4(I), v = nearestHole(T.F, p); if (!v) return false; v[T.F.pl.axis] = p[T.F.pl.axis]; return v.distanceTo(p) < 0.06; }).length;
}
function onHole(H, T, W) {
  const n = T.n, u = inPlane(T.M, n), wv = T.v.clone().applyMatrix4(T.M), base = { n, how: 'hole', on: T.p, hole: T.v };
  // a channel can sit inside another: back onto its floor, or over the top of it
  const chan = H.prim.kind === 'channel' && T.p.kind === 'channel';
  // Ways to try, best first: as you hold it, then held by an end, then turned a quarter. One that pokes through the floor
  // is only used when nothing else fits.
  let clear = null, first = null;
  for (const yaw of H.turned ? [0] : [0, 1, 3]) {
    const { d, Q } = orient(rot(n, yaw * HALF).multiply(H.Q), n, u, holeDirs(H.prim));
    const nestOK = chan && ((T.F.pl.axis === 'z' && T.F.n.z > 0 && d.z < 0) || (T.F.pl.axis === 'z' && T.F.n.z < 0 && d.z > 0));
    for (const end of H.end || H.grip || H.group.length > 1 ? [endAt(H, W, Q, wv)] : [0, endAt({ end: 1 }, W, Q, wv), endAt({ end: 2 }, W, Q, wv)]) {
      const g = grips({ ...H, end }, d);
      for (const a of g.rows) {
        const pos = wv.clone().sub(a.clone().applyQuaternion(Q)), r = { ...base, pos, quat: Q, held: a, F: g.F, note: yaw ? 'turned' : '' }, M = poseM(r), by = blockedBy(H, M, W);
        const ok = !by ? r : nestOK && !blockedBy(H, M, W, true) ? { ...r, how: 'nest' } : null;
        if (ok && low(H, M) > Math.min(W.low, 0) - 0.02) return ok;
        clear = clear || ok; first = first || { ...r, blocked: by };
      }
    }
    if (clear) return clear;
  }
  return first;
}
// The lowest point of the held parts at pose M.
function low(H, M) { let y = Infinity; for (const g of H.group) if (!SKIP.has(g.p.kind)) y = Math.min(y, bboxOf(g.p).clone().applyMatrix4(M.clone().multiply(g.rel)).min.y); return y; }

function axialInHole(H, T, W) {
  const k = H.prim.kind, n = H.far ? T.n.clone().negate() : T.n.clone(), u = inPlane(T.M, n), b = bboxOf(H.prim);
  const wv = T.v.clone().applyMatrix4(T.M); if (H.far) wv.addScaledVector(n, T.F.t);
  const L = k === 'motor' ? 0 : k === 'shaft' ? -0.5 : k === 'standoff' ? 0 : -b.min.x, base = { n, how: 'hole', on: T.p, hole: T.v };
  const q0 = new Q4().setFromUnitVectors(new V(1, 0, 0).applyQuaternion(H.Q).normalize(), n).multiply(H.Q);
  let first = null;
  for (const yaw of k === 'motor' && !H.turned ? [0, 1, 2, 3] : [0]) {
    const Q = square(rot(n, yaw * HALF).multiply(q0), n, u, 'y');
    for (const s of SPIN.has(k) ? [...Array(17).keys()].map(i => i / 8) : k === 'shaft' ? [0, 0.44] : [0]) {   // gears move out along the shaft line until they are clear
      const r = { ...base, pos: wv.clone().addScaledVector(n, L + s), quat: Q }, by = blockedBy(H, poseM(r), W);
      if (!by) return { ...r, note: s && k !== 'shaft' ? `${s}" out to clear` : '' };
      first = first || { ...r, blocked: by };
    }
  }
  return first;
}

// Onto a shaft, or in line with a gear, wheel or motor.
function onAxis(H, T, W) {
  const k = H.prim.kind, tk = T.p.kind, A = new V(1, 0, 0).transformDirection(T.M), O = new V().setFromMatrixPosition(T.M), len = +T.p.params.len || 0;
  let t = Math.round(T.point.clone().sub(O).dot(A) * 8) / 8, sg = new V(1, 0, 0).applyQuaternion(H.Q).dot(A) < -0.1 ? -1 : 1, step = 1;
  if (H.far) sg = -sg;
  if (k === 'motor' && tk === 'shaft') { const e = t > len / 2; sg = (e ? 1 : -1) * (H.far ? -1 : 1); t = e ? len - 0.3 : 0.3; }
  else if (k === 'shaft' && tk === 'motor') { t = 0.3; sg = -1; }
  else if (k === 'shaft' && tk !== 'shaft') { t = -sg * Math.round(+H.prim.params.len * 4) / 8; }
  else if (k === 'standoff' && tk === 'standoff') { const e = t > len / 2; t = e ? len : 0; sg = e ? 1 : -1; step = 0; }
  else if (k === 'shaft' && tk === 'shaft') { const e = t > len / 2; t = e ? len : 0; sg = e ? 1 : -1; }
  const a = A.clone().multiplyScalar(sg), u = inPlane(T.M, a), q0 = new Q4().setFromUnitVectors(new V(1, 0, 0).applyQuaternion(H.Q).normalize(), a).multiply(H.Q), Q = square(q0, a, u, 'y');
  const base = { n: a, how: 'axis', on: T.p, quat: Q }; let first = null;
  for (let i = 0; i <= (step ? 48 : 0); i++) {   // the nearest clear spot along the shaft
    const s = (i % 2 ? (i + 1) / 2 : -i / 2) / 8, r = { ...base, pos: O.clone().addScaledVector(A, t + s) }, by = blockedBy(H, poseM(r), W);
    if (!by) return { ...r, note: s && Math.abs(s) > 0.2 ? 'moved along to clear' : '' };
    first = first || { ...r, blocked: by };
  }
  return first;
}
// A channel, bar or plate on the end of a standoff, on a shaft, or flat against a gear.
function plateOnAxis(H, T, W) {
  const A = new V(1, 0, 0).transformDirection(T.M), O = new V().setFromMatrixPosition(T.M), tk = T.p.kind, b = bboxOf(T.p), len = +T.p.params.len || 0, t = T.point.clone().sub(O).dot(A);
  let sg, at;
  if (tk === 'shaft') { at = Math.round(t * 8) / 8; sg = Math.sign(holeDirs(H.prim).reduce((m, d) => { const s = d.clone().applyQuaternion(H.Q).dot(A); return Math.abs(s) > Math.abs(m) ? s : m; }, 0)) * -1 || 1; }
  else if (tk === 'standoff') { sg = t > len / 2 ? 1 : -1; at = sg > 0 ? len : 0; }
  else if (tk === 'motor') { sg = -1; at = 0; }
  else { sg = t >= (b.min.x + b.max.x) / 2 ? 1 : -1; at = sg > 0 ? b.max.x : b.min.x; }
  const n = A.clone().multiplyScalar(sg), { d, Q } = orient(H.Q, n, inPlane(T.M, n), holeDirs(H.prim)), g = grips({ ...H, end: endAt(H, W, Q, T.point) }, d);
  const base = { n, how: 'axis', on: T.p, quat: Q, held: g.a }; let first = null;
  for (const a of g.rows) for (let i = 0; i <= (tk === 'shaft' ? 32 : 0); i++) {
    const s = (i % 2 ? (i + 1) / 2 : -i / 2) / 8, r = { ...base, pos: O.clone().addScaledVector(A, at + s).sub(a.clone().applyQuaternion(Q)) }, by = blockedBy(H, poseM(r), W);
    if (!by) return r;
    first = first || { ...r, blocked: by };
  }
  return first;
}
// A slide truck rides on its rail.
function onRail(H, T, W) {
  const x = Math.round(T.point.clone().applyMatrix4(T.M.clone().invert()).x / P.PITCH) * P.PITCH, r = (H.prim.kind === 'truck' ? T.p : H.prim), tr = r === T.p ? H.prim : T.p;
  const [x0, x1] = P.KINDS.rail.extent(r.params), w = (+tr.params.holes - 1) * P.PITCH, mid = Math.round(w / 2 / P.PITCH) * P.PITCH;
  const off = r === T.p ? Math.max(x0 + 0.25, Math.min(x1 - 0.25 - w, x - mid)) : -(H.grip ? Math.round(H.grip.x / P.PITCH) * P.PITCH : Math.round((x1 - x0) / 2 / P.PITCH) * P.PITCH);
  const out = { pos: new V(off, 0, 0).applyMatrix4(T.M), quat: new Q4().setFromRotationMatrix(T.M), n: new V(0, 0, 1).transformDirection(T.M), how: 'slide', on: T.p };
  return { ...out, blocked: blockedBy(H, poseM(out), W) };
}
// The floor, or a surface with no holes to use: touch it and keep to the grid.
function onSurface(H, T, W, o) {
  const n = T.floor ? new V(0, 1, 0) : T.n, u = T.floor ? new V(1, 0, 0) : inPlane(T.M, n), all = !!o.all || !!T.floor;
  const { d, Q } = orient(H.Q, n, u, T.floor || H.stand || !holeDirs(H.prim).length ? DIRS : holeDirs(H.prim));
  const g = !H.stand && grips({ ...H, end: endAt(H, W, Q, T.point) }, d), b = bboxOf(H.prim), ref = g ? g.a : H.grip ? H.grip.clone() : AXIAL.has(H.prim.kind) ? new V() : b.getCenter(new V());
  const pos = T.point.clone().sub(ref.clone().applyQuaternion(Q));
  if (!o.exact) {
    if (T.floor) { pos.x = Math.round(pos.x * 2) / 2; pos.z = Math.round(pos.z * 2) / 2; }
    else {   // keep to the target's grid, a quarter inch when there are no holes to match
      const inv = T.M.clone().invert(), q = (g ? g.a.clone() : ref.clone()).applyQuaternion(Q).add(pos).applyMatrix4(inv), of = P.latticeOffset(T.p.kind), s = T.F && g ? P.PITCH : P.PITCH / 2, fix = new V(), ln = n.clone().transformDirection(inv);
      for (const k of ['x', 'y', 'z']) if (Math.abs(ln[k]) < 0.7) fix[k] = Math.round((q[k] - of[k]) / s) * s + of[k] - q[k];
      const L = fix.length(); if (L > 1e-9) pos.add(fix.transformDirection(T.M).multiplyScalar(L));
    }
  }
  pos.addScaledVector(n, lift(H, Q, n, all) - pos.clone().sub(T.point).dot(n));
  const r = { pos, quat: Q, n, how: T.floor ? 'floor' : 'surface', on: T.p || null, held: g ? g.a : null };
  const up = Math.min(W.low, 0) - low(H, poseM(r)); if (Math.abs(n.y) < 0.5 && up > 0.001 && up < 40) pos.y += up / (1 - n.y * n.y), pos.addScaledVector(n, -n.y * up / (1 - n.y * n.y));   // against a wall, but not through the floor
  return { ...r, blocked: o.exact ? null : blockedBy(H, poseM(r), W) };
}

/* ---------- what is this part attached to ---------- */
// The face, hole and part that p sits on now, as a target for solve(), plus the hole it is held by.
export function attachment(p, W) {
  const M = matOf(p), inv = M.clone().invert(), x = new V(1, 0, 0).transformDirection(M), o0 = new V().setFromMatrixPosition(M); let best = null;
  for (const { p: q, M: N } of W.others) {
    const Ni = N.clone().invert();
    for (const G of faces(q)) {
      const n = G.n.clone().transformDirection(N);
      if (AXIAL.has(p.kind)) {
        if (Math.abs(n.dot(x)) < 0.995) continue; const lp = o0.clone().applyMatrix4(Ni), v = nearestHole(G, lp); if (!v) continue;
        const w = v.clone().applyMatrix4(N), r = o0.clone().sub(w), al = r.dot(n); if (r.addScaledVector(n, -al).length() > 0.06 || Math.abs(al) > 0.8) continue;
        const s = 100 - Math.abs(al) + (n.dot(x) > 0 ? 0.01 : 0); if (!best || s > best.s) best = { s, T: { p: q, M: N, n, F: G, v, point: w }, grip: null };
        continue;
      }
      for (const F of faces(p)) {
        const m = F.n.clone().transformDirection(M); if (m.dot(n) > -0.995 || !F.holes.length || !G.holes.length) continue;
        if (Math.abs(F.holes[0].clone().applyMatrix4(M).sub(G.holes[0].clone().applyMatrix4(N)).dot(n)) > 0.03) continue;
        const sh = F.holes.map(h => [h, nearestHole(G, h.clone().applyMatrix4(M).applyMatrix4(Ni))]).filter(([h, v]) => h.clone().applyMatrix4(M).distanceTo(v.clone().applyMatrix4(N)) < 0.06);
        if (!sh.length || (best && sh.length <= best.s)) continue;
        const [h, v] = sh[sh.length >> 1]; best = { s: sh.length, T: { p: q, M: N, n, F: G, v, point: v.clone().applyMatrix4(N) }, grip: h.clone() };
      }
    }
  }
  if (best) return best;
  if (!AXIAL.has(p.kind)) return null;
  for (const { p: q, M: N } of W.others) if (q.kind === 'shaft') {
    const c = o0.clone().applyMatrix4(N.clone().invert()); if (Math.hypot(c.y, c.z) < 0.06 && c.x > -0.6 && c.x < +q.params.len + 0.6) return { T: { p: q, M: N, n: x, point: o0 }, grip: null };
  }
  return null;
}

/* ---------- sliding an attached part ---------- */
// A part that is bolted on stays on while you drag it: it slides hole by hole across the face it sits on, or along its
// shaft, until you pull it clear. point: where it was grabbed, in the world.
export function slideFrom(H, W, point) {
  for (const g of H.group) {
    const at = SKIP.has(g.p.kind) ? null : attachment(g.p, W);
    if (at) return { g, T: at.T, O: point.clone(), pos: new V(...H.prim.pos), quat: new Q4(...H.prim.quat), nest: !!H.prim.nest, last: null };
  }
  return null;
}
const along = (ray, O, a) => { const w = O.clone().sub(ray.origin), b = a.dot(ray.direction), k = 1 - b * b; return k < 1e-4 ? 0 : (b * ray.direction.dot(w) - a.dot(w)) / k; };   // how far along O + t·a the ray passes closest
export function slide(H, A, W, ray) {
  const { T, O, g } = A, d = new V();
  if (!T.F) {   // along a shaft, an eighth of an inch at a time
    const a = new V(1, 0, 0).transformDirection(T.M), s = Math.round(along(ray, O, a) * 8) / 8, x0 = new V(...g.p.pos).applyMatrix4(T.M.clone().invert()).x, len = +T.p.params.len;
    d.copy(a).multiplyScalar(Math.max(Math.min(0, -x0 - 0.3), Math.min(Math.max(0, len + 0.3 - x0), s)));
  } else {
    const ax = ['x', 'y', 'z'].filter(k => k !== T.F.pl.axis).map(k => axis(k).transformDirection(T.M)), f = ray.direction.dot(T.n), t = O.clone().sub(ray.origin).dot(T.n) / f;
    const X = Math.abs(f) > 0.15 && t > 0 && t < 400 ? ray.origin.clone().addScaledVector(ray.direction, t).sub(O) : null;
    const side = ax.map(a => Math.abs(a.dot(ray.direction))), one = side[0] < side[1] ? 0 : 1;   // seen edge-on: only the direction you can see
    ax.forEach((a, i) => { const v = X ? X.dot(a) : i === one ? along(ray, O, a) : 0; d.addScaledVector(a, Math.round(v / P.PITCH) * P.PITCH); });
  }
  const r = { pos: A.pos.clone().add(d), quat: A.quat, n: T.n, how: A.nest ? 'nest' : T.F ? 'hole' : 'axis' }, M = poseM(r), G = M.clone().multiply(g.rel), p = new V(), q = new Q4(), s = new V();
  G.decompose(p, q, s); const at = attachment({ ...g.p, pos: p.toArray(), quat: q.toArray() }, W);
  if (!at || !!at.T.F !== !!T.F) return null;   // pulled clear of everything
  if (blockedBy(H, M, W, A.nest)) return A.last || { ...r, pos: A.pos, on: T.p, hole: T.v, T };   // it stops at whatever it bumps into
  return A.last = { ...r, on: at.T.p, hole: at.T.v, T: at.T };
}
