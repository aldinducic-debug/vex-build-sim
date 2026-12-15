// Motion: work out how a built mechanism moves when a motor turns.
// Parts joined by screws, or touching away from a pivot, become one rigid body. Shafts and pivot screws
// become hinges. Meshing gears couple bodies. The motor turns its shaft; a small constraint solver
// moves every body that follows, step by step, until something hits, the linkage locks, or a string goes tight.
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { KINDS, holePlates, holeOk, partMass, STRINGS, gearPitchRadius, RACK_PITCH_Z, cylEnd, PULLEY, sprocketR } from './parts.js';

const V = THREE.Vector3, Q = THREE.Quaternion, G0 = 9.81, IN = 0.0254;
const HW = new Set(['screw', 'nut', 'spacer', 'collar', 'string']);
const SPIN = new Set(['gear', 'wheel', 'sprocket', 'pulley']);                       // lock onto a square shaft
const STALL = { 100: 2.1, 200: 1.05, 600: 0.35 };              // N·m at the motor output
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const axisX = m => new V(1, 0, 0).transformDirection(m).normalize();

function obbOf(it, grow = 0) {
  // (OBB.applyMatrix4 doesn't rotate an off-origin centre, so build it directly)
  let lb = it.lb;
  if (it.p.kind === 'motor') { lb = lb.clone(); lb.max.x = Math.min(lb.max.x, (+it.p.params.watt === 5.5 ? 0.72 : 1) * 1.1); }   // the body, not the output collar
  const c = lb.getCenter(new V()).applyMatrix4(it.m), h = lb.getSize(new V()).multiplyScalar(0.5).addScalar(grow);
  return new OBB(c, h.max(new V(0.001, 0.001, 0.001)), new THREE.Matrix3().setFromMatrix4(it.m));
}
// Which solid parts does a screw pass through?
export function pierced(sc, solids) {
  const o = new V().setFromMatrixPosition(sc.m), d = axisX(sc.m), len = +sc.p.params.len || 0.5, out = [];
  for (const it of solids) {
    const inv = it.m.clone().invert(), ol = o.clone().applyMatrix4(inv), dl = d.clone().transformDirection(inv);
    const plates = holePlates(it.p);
    let hit = false;
    if (plates.length) {
      for (const pl of plates) {
        const a = pl.axis; if (Math.abs(dl[a]) < 0.9) continue;
        const mid = (pl.b[a][0] + pl.b[a][1]) / 2, t = (mid - ol[a]) / dl[a];
        if (t < -0.06 || t > len + 0.06) continue;
        const p = ol.clone().addScaledVector(dl, t);
        if (holeOk(it.p, pl, { x: p.x, y: p.y, z: p.z }, 0.08)) { hit = true; break; }
      }
    } else {
      const box = it.lb.clone().expandByScalar(0.02);
      for (let t = 0.02; t <= len; t += 0.1) if (box.containsPoint(ol.clone().addScaledVector(dl, t))) { hit = true; break; }
    }
    if (hit) out.push(it);
  }
  return out;
}

/* ---------- build the mechanism from the model ---------- */
export function build(items, A, extra = {}) {
  const solids = items.filter(i => !HW.has(i.p.kind) && i.p.kind !== 'cylinder');
  const k = new Map(solids.map((s, i) => [s.p.id, i]));
  const par = solids.map((_, i) => i), why = [];
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const union = (a, b, reason) => { const ra = find(k.get(a.p.id)), rb = find(k.get(b.p.id)); if (ra !== rb) { par[ra] = rb; why.push({ a: a.p.id, b: b.p.id, reason }); } };
  const obb = new Map(solids.map(s => [s.p.id, obbOf(s, 0.015)]));
  const hinges = [], axes = [], drivers = [];

  for (const sc of items.filter(i => i.p.kind === 'screw')) {
    const ps = pierced(sc, solids); if (ps.length < 2) continue;
    const o = new V().setFromMatrixPosition(sc.m), d = axisX(sc.m);
    if (+sc.p.params.pivot) { axes.push({ o, d, len: +sc.p.params.len }); for (let i = 1; i < ps.length; i++) hinges.push({ a: ps[0], b: ps[i], p: o.clone().addScaledVector(d, 0.1), axis: d.clone(), src: sc.p.id }); }
    else for (let i = 1; i < ps.length; i++) union(ps[0], ps[i], `screwed together (${sc.p.name})`);
  }
  const shafts = solids.filter(s => s.p.kind === 'shaft');
  for (const sh of shafts) {
    const o = new V().setFromMatrixPosition(sh.m), d = axisX(sh.m), len = +sh.p.params.len, so = obb.get(sh.p.id);
    axes.push({ o, d, len, shaft: sh.p.id });
    for (const t of solids) {
      if (t === sh || !so.intersectsOBB(obb.get(t.p.id))) continue;
      const c = new V().setFromMatrixPosition(t.m), along = Math.max(0, Math.min(len, c.clone().sub(o).dot(d)));
      if (SPIN.has(t.p.kind) || t.p.params.onShaft === 'lock') union(sh, t, SPIN.has(t.p.kind) ? `${t.p.name} is locked on ${sh.p.name}` : `${t.p.name} is set to turn with ${sh.p.name}`);
      else if (t.p.kind === 'motor') drivers.push({ motor: t, shaft: sh, axis: d.clone(), p: o.clone().addScaledVector(d, along) });
      else if (t.p.kind !== 'shaft') hinges.push({ a: sh, b: t, p: o.clone().addScaledVector(d, along), axis: d.clone(), src: sh.p.id });
    }
  }
  // does a hinge axis run through where these two parts overlap?
  const onAxis = (a, b) => {
    const A1 = obb.get(a.p.id), B1 = obb.get(b.p.id);
    for (const ax of axes) {
      const ia = segIn(A1, ax.o, ax.d, -0.6, ax.len + 0.6), ib = ia && segIn(B1, ax.o, ax.d, -0.6, ax.len + 0.6);
      if (ib && Math.max(ia[0], ib[0]) <= Math.min(ia[1], ib[1]) + 0.05) return true;
    }
    return false;
  };
  // sliding joints: a slide truck riding on a rail
  const sliders = [], skip = new Set(), pk = (a, b) => [a.p.id, b.p.id].sort().join('|');
  for (const tr of solids.filter(s => s.p.kind === 'truck')) for (const rl of solids.filter(s => s.p.kind === 'rail')) {
    const u = axisX(rl.m); if (Math.abs(axisX(tr.m).dot(u)) < 0.98 || !obb.get(tr.p.id).intersectsOBB(obb.get(rl.p.id))) continue;
    const c = obb.get(tr.p.id).center.clone(), o = new V().setFromMatrixPosition(rl.m), along = c.clone().sub(o).dot(u);
    if (c.clone().sub(o).addScaledVector(u, -along).length() > 0.8) continue;
    const [x0, x1] = KINDS.rail.extent(rl.p.params);
    sliders.push({ a: rl, b: tr, p: c, axis: u.clone(), lo: x0 + 1 - along, hi: x1 - 1 - along }); skip.add(pk(tr, rl));
  }
  // rack and pinion: a gear whose pitch circle touches a rack's pitch line
  const racks = [];
  for (const rk of solids.filter(s => s.p.kind === 'rack')) for (const g of solids.filter(s => s.p.kind === 'gear')) {
    const u = axisX(rk.m), ga = axisX(g.m), w = new V(0, 1, 0).transformDirection(rk.m);
    if (Math.abs(u.dot(ga)) > 0.05 || Math.abs(w.dot(ga)) < 0.95) continue;
    const pl = new V(1, 0, RACK_PITCH_Z).applyMatrix4(rk.m), gc = new V().setFromMatrixPosition(g.m), rel = gc.clone().sub(pl), along = rel.dot(u), ax = rel.dot(ga);
    const [x0, x1] = KINDS.rack.extent(rk.p.params), r = gearPitchRadius(g.p.params.teeth);
    if (along < x0 - 1.2 || along > x1 - 1 + 0.2 || Math.abs(ax) > 0.4) continue;
    const radial = rel.clone().addScaledVector(u, -along).addScaledVector(ga, -ax);
    if (Math.abs(radial.length() - r) > 0.12) continue;
    const n = radial.clone().negate().normalize();   // gear centre → rack
    const xa = 1 + along;   // where the pinion sits along the rack (rack's own x)
    racks.push({ g, rk, u: u.clone(), ax: ga.clone(), k: r * new V().crossVectors(ga, n).dot(u), pr: pl.clone().addScaledVector(u, along), lo: xa - x1 + 0.1, hi: xa - x0 - 0.1 }); skip.add(pk(g, rk));
  }
  const meshPairs = A.gearMeshes(items).map(m => [m.a.id, m.b.id].sort().join('|'));
  const late = [];
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) {
    const a = solids[i], b = solids[j];
    if (a.p.kind === 'shaft' || b.p.kind === 'shaft') continue;
    if (meshPairs.includes([a.p.id, b.p.id].sort().join('|')) || skip.has(pk(a, b))) continue;
    if (!obb.get(a.p.id).intersectsOBB(obb.get(b.p.id))) continue;
    const sa = SPIN.has(a.p.kind), sb = SPIN.has(b.p.kind), ma = a.p.kind === 'motor', mb = b.p.kind === 'motor';
    if (sa || sb) { if (!(sa && sb) && !ma && !mb) late.push([a, b]); continue; }   // gears and wheels join only through their shaft
    if (!ma && !mb && onAxis(a, b)) continue;                                        // two parts on one hinge pin
    union(a, b, 'touching');
  }
  // the frame: the body with the Brain, else the heaviest
  const bodyOf = it => find(k.get(it.p.id));
  const heaviest = () => { const w = new Map(); for (const s of solids) w.set(bodyOf(s), (w.get(bodyOf(s)) || 0) + partMass(s.p) + (s.p.kind === 'brain' ? 100 : 0)); return [...w].sort((x, y) => y[1] - x[1])[0]?.[0]; };
  let ground = heaviest();
  // a gear touching an arm on the same axle is usually screwed to it; a gear touching the frame spins against it
  for (const [a, b] of late) if (bodyOf(a) !== ground && bodyOf(b) !== ground) union(a, b, `${SPIN.has(a.p.kind) ? a.p.name : b.p.name} is fixed to ${SPIN.has(a.p.kind) ? b.p.name : a.p.name}`);
  ground = heaviest();
  // a motor drives whatever its shaft passes through, except the frame (which holds the shaft in bearings)
  for (const d of drivers) for (const h of hinges) {
    const other = h.a === d.shaft ? h.b : h.b === d.shaft ? h.a : null;
    if (other && other.p.params.onShaft !== 'free' && bodyOf(other) !== ground && bodyOf(other) !== bodyOf(d.motor)) union(other, d.shaft, `${other.p.name} is on the motor shaft ${d.shaft.p.name}`);
  }
  // a part held only by one shaft would just flop around: on a square shaft it's locked on (insert or screwed to a gear)
  for (let pass = 0; pass < 3; pass++) {
    const by = new Map();
    for (const h of hinges) { const A = bodyOf(h.a), B = bodyOf(h.b); if (A === B) continue; for (const [x, y, sh] of [[A, B, h.a], [B, A, h.b]]) { if (!by.has(x)) by.set(x, []); by.get(x).push({ other: y, src: h.src, shaft: sh.p.kind === 'shaft' ? sh : (h.b.p.kind === 'shaft' ? h.b : h.a.p.kind === 'shaft' ? h.a : null) }); } }
    for (const [b, hs] of by) {
      if (b === ground || new Set(hs.map(h => h.src)).size !== 1) continue;
      const sh = solids.find(s => s.p.id === hs[0].src);
      if (!sh || sh.p.kind !== 'shaft' || bodyOf(sh) === b || bodyOf(sh) === ground) continue;
      const part = solids.find(s => bodyOf(s) === b);
      if (solids.some(s => bodyOf(s) === b && s.p.params.onShaft === 'free')) continue;
      if (part) union(part, sh, `${part.p.name} is held only by ${sh.p.name}, so it turns with it`);
    }
  }
  ground = heaviest();

  const bodies = new Map();
  for (const s of solids) { const b = bodyOf(s); if (!bodies.has(b)) bodies.set(b, { id: b, parts: [], ground: b === ground }); bodies.get(b).parts.push(s); }
  // hardware rides on whichever body it passes through first
  const rider = new Map();
  for (const it of items) if (HW.has(it.p.kind) && it.p.kind !== 'string') {
    const o = new V().setFromMatrixPosition(it.m); let best = null, bd = Infinity;
    for (const s of solids) { const d = obb.get(s.p.id).clampPoint(o, new V()).distanceTo(o); if (d < bd) { bd = d; best = s; } }
    if (best && bd < 0.6) rider.set(it.p.id, bodyOf(best));
  }
  const J = hinges.map(h => ({ ...h, A: bodyOf(h.a), B: bodyOf(h.b) })).filter(h => h.A !== h.B);
  const gears = A.gearMeshes(items).map(m => {
    const ga = solids.find(s => s.p.id === m.a.id), gb = solids.find(s => s.p.id === m.b.id);
    return { A: bodyOf(ga), B: bodyOf(gb), ta: m.ta, tb: m.tb, axA: axisX(ga.m), axB: axisX(gb.m), pa: new V().setFromMatrixPosition(ga.m), pb: new V().setFromMatrixPosition(gb.m) };
  }).filter(g => g.A !== g.B);
  // chain: sprockets it runs round turn the same way, in tooth ratio
  for (const ids of extra.chains || []) {
    const sp = ids.map(id => solids.find(s => s.p.id === id)).filter(s => s && s.p.kind === 'sprocket').filter((s, i, a) => a.indexOf(s) === i);
    for (let i = 1; i < sp.length; i++) {
      const a = sp[0], b = sp[i]; if (bodyOf(a) === bodyOf(b)) continue;
      gears.push({ A: bodyOf(a), B: bodyOf(b), ta: +a.p.params.teeth, tb: +b.p.params.teeth, axA: axisX(a.m), axB: axisX(b.m), pa: new V().setFromMatrixPosition(a.m), pb: new V().setFromMatrixPosition(b.m), chain: true });
    }
  }
  const D = drivers.map(d => ({ ...d, type: 'motor', A: bodyOf(d.motor), B: bodyOf(d.shaft) }));
  const S = sliders.map(x => ({ ...x, A: bodyOf(x.a), B: bodyOf(x.b) })).filter(x => x.A !== x.B);
  const R = racks.map(x => ({ ...x, A: bodyOf(x.g), B: bodyOf(x.rk) })).filter(x => x.A !== x.B);
  // pneumatic cylinders push between the part at the barrel end and the part at the rod end
  const pistons = [];
  for (const cy of items.filter(i => i.p.kind === 'cylinder')) {
    const pa = new V().applyMatrix4(cy.m), pb = new V(cylEnd(cy.p.params), 0, 0).applyMatrix4(cy.m);
    const near = (pt, not) => { let best = null, bd = 0.45; for (const s of solids) { if (not != null && bodyOf(s) === not) continue; const d = obb.get(s.p.id).clampPoint(pt, new V()).distanceTo(pt); if (d < bd) { bd = d; best = s; } } return best; };
    const a = near(pa), b = a && near(pb, bodyOf(a));
    if (a) rider.set(cy.p.id, bodyOf(a));
    if (!a || !b) continue;
    const st = +cy.p.params.stroke;
    pistons.push({ type: 'piston', motor: cy, cyl: cy, A: bodyOf(a), B: bodyOf(b), pa, pb, L0: pa.distanceTo(pb), lo: cy.p.params.state === 'in' ? 0 : -st, hi: cy.p.params.state === 'in' ? st : 0, axis: pb.clone().sub(pa).normalize() });
  }
  // ropes that pull: a rope with an end on a pulley (a winch or string spool), or one tied to a slide stage (cascade rigging).
  // They stay taut, so their length is fixed: a spool winding in r·φ shortens the free length by the same amount.
  const stageBodies = new Set(S.map(x => x.B)), byId = new Map(items.map(i => [i.p.id, i]));
  const spoolR = p => p.kind === 'pulley' ? (PULLEY[p.params.type] || PULLEY.pulley).r : p.kind === 'sprocket' ? sprocketR(+p.params.teeth) : p.kind === 'gear' ? gearPitchRadius(p.params.teeth) : null;
  const ropes = [];
  for (const r of extra.ropes || []) {
    const pts = r.anchors.map(a => { const it = byId.get(a.partId); if (!it) return null; const b = k.has(a.partId) ? bodyOf(it) : rider.get(a.partId); return b == null ? null : { b, w: new V(...a.local).applyMatrix4(it.m), it }; }).filter(Boolean);
    if (pts.length < 2) continue;
    const end = [pts[0], pts[pts.length - 1]].find(e => spoolR(e.it.p) != null && e.b !== ground);
    if (!end && !pts.some(e => stageBodies.has(e.b))) continue;
    ropes.push({ id: r.id, pts, spool: end ? { b: end.b, r: spoolR(end.it.p), axis: axisX(end.it.m), name: end.it.p.name } : null });
  }
  return { bodies, ground, hinges: J, gears, drivers: D, pistons, sliders: S, racks: R, ropes, rider, bodyOf, why, solids, partBody: new Map(solids.map(s => [s.p.id, bodyOf(s)])) };
}

// The chain of connections that ties two parts' bodies together (to explain why something is stuck).
export function whyJoined(mech, pa, pb) {
  const adj = new Map(); for (const w of mech.why) { for (const [x, y] of [[w.a, w.b], [w.b, w.a]]) { if (!adj.has(x)) adj.set(x, []); adj.get(x).push([y, w.reason]); } }
  const prev = new Map([[pa, null]]), q = [pa];
  while (q.length) { const x = q.shift(); if (x === pb) break; for (const [y, r] of adj.get(x) || []) if (!prev.has(y)) { prev.set(y, [x, r]); q.push(y); } }
  if (!prev.has(pb)) return [];
  const out = []; let x = pb; while (prev.get(x)) { const [y, r] = prev.get(x); out.unshift({ a: y, b: x, reason: r }); x = y; }
  return out;
}

/* ---------- solve ---------- */
function solveLin(M, b) {
  const n = b.length, a = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-14) continue;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / a[c][c]; if (f) for (let j = c; j <= n; j++) a[r][j] -= f * a[c][j]; }
  }
  return a.map((r, i) => Math.abs(r[i]) < 1e-14 ? 0 : r[n] / r[i]);
}
const perp = a => { const u = Math.abs(a.x) < 0.9 ? new V(1, 0, 0) : new V(0, 1, 0); return u.sub(a.clone().multiplyScalar(u.dot(a))).normalize(); };
function relAngle(qa, qb, axis, u0) {
  const rel = qa.clone().invert().multiply(qb), u = u0.clone().applyQuaternion(rel);
  return Math.atan2(new V().crossVectors(u0, u).dot(axis), u0.dot(u));
}

// Sweep the mechanism with one motor. Returns frames (body poses) from one end of travel to the other.
export function sweep(mech, driver, opts = {}) {
  const { hinges, gears, ground } = mech, piston = driver.type === 'piston', sliders = mech.sliders || [], racks = mech.racks || [];
  // bodies that can move: reachable from the driven body without passing through the frame
  const adj = new Map(); const link = (x, y) => { if (!adj.has(x)) adj.set(x, new Set()); adj.get(x).add(y); };
  for (const h of hinges) { link(h.A, h.B); link(h.B, h.A); }
  for (const g of [...gears, ...sliders, ...racks]) { link(g.A, g.B); link(g.B, g.A); }
  for (const r of mech.ropes || []) for (const a of r.pts) for (const b of r.pts) if (a.b !== b.b) link(a.b, b.b);
  if (piston) { link(driver.A, driver.B); link(driver.B, driver.A); }
  const moving = new Set(), q = piston ? [driver.A, driver.B] : [driver.B];
  if (piston ? driver.A === ground && driver.B === ground : driver.B === ground) return { ok: false, reason: 'locked', frames: [] };
  while (q.length) { const x = q.shift(); if (moving.has(x) || x === ground) continue; moving.add(x); for (const y of adj.get(x) || []) q.push(y); }
  const ids = [...moving], N = ids.length * 6, at = new Map(ids.map((b, i) => [b, i]));
  const pose = new Map(ids.map(b => [b, { q: new Q(), t: new V() }]));
  const P = b => pose.get(b) || { q: new Q(), t: new V() };   // ground and fixed bodies stay put
  const xf = (b, p) => p.clone().applyQuaternion(P(b).q).add(P(b).t);
  const used = hinges.filter(h => moving.has(h.A) || moving.has(h.B));
  const carrier = body => { const h = used.find(h => (h.A === body || h.B === body)); return h ? (h.A === body ? h.B : h.A) : ground; };
  const G = gears.filter(g => moving.has(g.A) || moving.has(g.B)).map(g => ({ ...g, cA: carrier(g.A), cB: carrier(g.B), uA: perp(g.axA), uB: perp(g.axB), s: (g.chain ? -1 : 1) * (Math.sign(g.axA.dot(g.axB)) || 1), phA: 0, phB: 0, rawA: 0, rawB: 0 }));
  const du = perp(driver.axis);
  const usedS = sliders.filter(x => moving.has(x.A) || moving.has(x.B));
  const RK = racks.filter(x => moving.has(x.A) || moving.has(x.B)).map(x => ({ ...x, cA: carrier(x.A), uA: perp(x.ax), ph: 0, raw: 0 }));
  const RP = (mech.ropes || []).filter(r => r.pts.some(e => moving.has(e.b))).map(r => ({ ...r, L0: r.pts.reduce((L, e, i) => i ? L + e.w.distanceTo(r.pts[i - 1].w) : 0, 0), sp: r.spool && { ...r.spool, c: carrier(r.spool.b), u: perp(r.spool.axis), ph: 0, raw: 0 } }));
  const ropePh = (s, commit) => { const r = relAngle(P(s.c).q, P(s.b).q, s.axis, s.u), ph = s.ph + wrap(r - s.raw); if (commit) { s.ph = ph; s.raw = r; } return ph; };
  const ropeL = r => { let L = 0; for (let i = 1; i < r.pts.length; i++) L += xf(r.pts[i].b, r.pts[i].w).distanceTo(xf(r.pts[i - 1].b, r.pts[i - 1].w)); return L; };
  const unxf = (b, p) => p.clone().sub(P(b).t).applyQuaternion(P(b).q.clone().invert());
  const rackPh = (x, commit) => { const r = relAngle(P(x.cA).q, P(x.A).q, x.ax, x.uA), ph = x.ph + wrap(r - x.raw); if (commit) { x.ph = ph; x.raw = r; } return ph; };
  const slid = x => xf(x.B, x.p).sub(xf(x.A, x.p)).dot(x.axis.clone().applyQuaternion(P(x.A).q));
  let target = 0;
  const gearPh = (g, commit) => {
    const rA = relAngle(P(g.cA).q, P(g.A).q, g.axA, g.uA), rB = relAngle(P(g.cB).q, P(g.B).q, g.axB, g.uB);
    const pA = g.phA + wrap(rA - g.rawA), pB = g.phB + wrap(rB - g.rawB);
    if (commit) { g.phA = pA; g.phB = pB; g.rawA = rA; g.rawB = rB; }
    return [pA, pB];
  };
  const W = 4; // weight of angle residuals (≈ inches of lever)
  const resid = () => {
    const r = [];
    for (const h of used) {
      const pa = xf(h.A, h.p), pb = xf(h.B, h.p); r.push(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
      const aa = h.axis.clone().applyQuaternion(P(h.A).q), ab = h.axis.clone().applyQuaternion(P(h.B).q), c = aa.cross(ab); r.push(c.x * W, c.y * W, c.z * W);
    }
    for (const g of G) { const [a, b] = gearPh(g, false); r.push((g.ta * a + g.s * g.tb * b) / Math.max(g.ta, g.tb) * W); }
    for (const x of usedS) {
      const ax = x.axis.clone().applyQuaternion(P(x.A).q), c = xf(x.B, x.p).sub(xf(x.A, x.p)).cross(ax); r.push(c.x, c.y, c.z);
      const rel = P(x.A).q.clone().invert().multiply(P(x.B).q), sg = rel.w < 0 ? -2 * W : 2 * W; r.push(rel.x * sg, rel.y * sg, rel.z * sg);
    }
    for (const x of RK) r.push((unxf(x.cA, xf(x.B, x.pr)).sub(x.pr).dot(x.u) - x.k * rackPh(x, false)));
    for (const x of RP) r.push(ropeL(x) - x.L0 + (x.sp ? x.sp.r * ropePh(x.sp, false) : 0));
    if (piston) r.push(xf(driver.B, driver.pb).distanceTo(xf(driver.A, driver.pa)) - driver.L0 - target);
    else r.push(wrap(relAngle(P(driver.A).q, P(driver.B).q, driver.axis, du) - target) * W);
    return r;
  };
  const apply = (dx, sgn = 1) => {
    for (const b of ids) {
      const i = at.get(b) * 6, w = new V(dx[i], dx[i + 1], dx[i + 2]).multiplyScalar(sgn), ang = w.length(), ps = pose.get(b);
      if (ang > 1e-12) ps.q.premultiply(new Q().setFromAxisAngle(w.divideScalar(ang), ang)).normalize();
      ps.t.add(new V(dx[i + 3], dx[i + 4], dx[i + 5]).multiplyScalar(sgn));
    }
  };
  const snapshot = () => new Map(ids.map(b => [b, { q: pose.get(b).q.clone(), t: pose.get(b).t.clone() }]));
  const restore = s => { for (const [b, v] of s) { pose.get(b).q.copy(v.q); pose.get(b).t.copy(v.t); } };
  const newton = () => {
    for (let it = 0; it < 14; it++) {
      const r0 = resid(), e0 = Math.hypot(...r0);
      if (e0 < 2e-5) return true;
      const m = r0.length, Jm = Array.from({ length: m }, () => new Float64Array(N)), h = 1e-6, dx = new Float64Array(N);
      for (let c = 0; c < N; c++) { dx.fill(0); dx[c] = h; apply(dx); const r1 = resid(); apply(dx, -1); for (let i = 0; i < m; i++) Jm[i][c] = (r1[i] - r0[i]) / h; }
      const JT = Array.from({ length: N }, (_, a) => Array.from({ length: N }, (_, b) => { let s = 0; for (let i = 0; i < m; i++) s += Jm[i][a] * Jm[i][b]; return s + (a === b ? 1e-7 : 0); }));
      const g = Array.from({ length: N }, (_, a) => { let s = 0; for (let i = 0; i < m; i++) s -= Jm[i][a] * r0[i]; return s; });
      const step = solveLin(JT, g); apply(step);
      if (Math.hypot(...resid()) > e0 * 1.5 && it > 4) return false;
    }
    return Math.hypot(...resid()) < 1e-3;
  };
  // collisions: parts of moving bodies against parts of other bodies, ignoring pairs that already touch at rest
  const parts = mech.solids, partOBB = new Map(parts.map(s => [s.p.id, obbOf(s, -0.04)]));
  const movingParts = parts.filter(s => moving.has(mech.partBody.get(s.p.id)) && !SPIN.has(s.p.kind));   // round parts turning on their axle can't hit anything new
  const startTouch = new Set();
  for (const a of movingParts) for (const b of parts) if (a !== b && partOBB.get(a.p.id).intersectsOBB(partOBB.get(b.p.id))) startTouch.add(a.p.id + '|' + b.p.id);
  const groundY = Math.min(...parts.map(s => new THREE.Box3().setFromPoints(obbCorners(partOBB.get(s.p.id))).min.y));
  const hitCheck = () => {
    const cur = new Map();
    const ob = s => { if (!cur.has(s.p.id)) { const b = mech.partBody.get(s.p.id), o = partOBB.get(s.p.id).clone(); if (pose.has(b)) { o.center.applyQuaternion(P(b).q).add(P(b).t); o.rotation.premultiply(new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(P(b).q))); } cur.set(s.p.id, o); } return cur.get(s.p.id); };
    for (const a of movingParts) {
      const oa = ob(a), ra = oa.halfSize.length();
      const minY = new THREE.Box3().setFromPoints(obbCorners(oa)).min.y;
      if (minY < groundY - 0.15) return { what: 'floor', a: a.p.id };
      for (const b of parts) {
        if (a === b || SPIN.has(b.p.kind) || startTouch.has(a.p.id + '|' + b.p.id)) continue;
        const ba = mech.partBody.get(a.p.id), bb = mech.partBody.get(b.p.id); if (ba === bb) continue;
        if ([...used, ...usedS].some(h => (h.A === ba && h.B === bb) || (h.A === bb && h.B === ba))) continue;
        const o2 = ob(b); if (oa.center.distanceTo(o2.center) > ra + o2.halfSize.length()) continue;
        if (oa.intersectsOBB(o2)) return { what: 'part', a: a.p.id, b: b.p.id };
      }
    }
    return null;
  };
  const pulling = new Set(RP.map(r => r.id)), ropes = (opts.strings || []).filter(s => s.p.params.type === 'rope' && !pulling.has(s.p.id));
  const ropeLen = (s, pp) => pathLen(s, pp);
  const rope0 = ropes.map(s => ropeLen(s, P));
  const watch = [...movingParts.map(s => new V().setFromMatrixPosition(s.m))];
  const run = dir => {
    const out = []; restore(start); target = 0; G.forEach(g => { g.phA = g.phB = g.rawA = g.rawB = 0; }); RK.forEach(x => { x.ph = x.raw = 0; }); RP.forEach(x => { if (x.sp) x.sp.ph = x.sp.raw = 0; });
    const MIN = piston ? 0.004 : 0.1 * Math.PI / 180, MAX = piston ? 0.4 : 25 * Math.PI / 180, HMIN = piston ? 0.01 : 0.25 * Math.PI / 180;
    let dθ = (piston ? 0.05 : 2 * Math.PI / 180) * dir, stop = null, total = 0;
    while (Math.abs(total) < (opts.maxTurns || 10) * 2 * Math.PI && out.length < 600) {
      const snap = snapshot(), gs = G.map(g => [g.phA, g.phB, g.rawA, g.rawB]), rs = RK.map(x => [x.ph, x.raw]), ps = RP.map(x => x.sp && [x.sp.ph, x.sp.raw]);
      const back = () => { restore(snap); G.forEach((g, i) => [g.phA, g.phB, g.rawA, g.rawB] = gs[i]); RK.forEach((x, i) => [x.ph, x.raw] = rs[i]); RP.forEach((x, i) => { if (x.sp) [x.sp.ph, x.sp.raw] = ps[i]; }); target = piston ? target - step : wrap(target - step); };
      const prevPts = watch.map((w, i) => xf(mech.partBody.get(movingParts[i].p.id), w));
      let step = dθ;
      if (piston) { const nt = Math.max(driver.lo, Math.min(driver.hi, target + dθ)); if (Math.abs(nt - target) < 1e-6) { stop = { what: 'stroke', ext: dir > 0 }; break; } step = nt - target; }
      target = piston ? target + step : wrap(target + step);
      if (!newton()) {
        back();
        if (Math.abs(dθ) > MIN) { dθ /= 2; continue; }
        stop = { what: 'lock' }; break;
      }
      G.forEach(g => gearPh(g, true)); RK.forEach(x => rackPh(x, true)); RP.forEach(x => x.sp && ropePh(x.sp, true));
      const hit = hitCheck(), end = usedS.find(x => { const d = slid(x); return d < x.lo - 1e-3 || d > x.hi + 1e-3; }) || RK.find(x => { const d = unxf(x.cA, xf(x.B, x.pr)).sub(x.pr).dot(x.u); return d < x.lo - 1e-3 || d > x.hi + 1e-3; });
      const tight = ropes.findIndex((s, i) => ropeLen(s, P) > rope0[i] + 0.05);
      if (hit || end || tight >= 0) { back(); if (Math.abs(dθ) > HMIN) { dθ /= 2; continue; } stop = hit || (end ? { what: 'end', id: (end.rk || end.b).p.id } : { what: 'rope', id: ropes[tight].p.id }); break; }
      total += step;
      const moved = Math.max(...watch.map((w, i) => xf(mech.partBody.get(movingParts[i].p.id), w).distanceTo(prevPts[i])));
      out.push({ θ: total, poses: snapshot() });
      // keep each step to about 0.2" of travel at the fastest point
      if (moved > 1e-6) dθ = Math.sign(dθ) * Math.min(MAX, Math.max(MIN * 2, Math.abs(dθ) * Math.min(2, 0.2 / moved)));
      // something spinning freely (roller, flywheel): one turn of the slowest moving body is enough
      if (!piston && Math.abs(total) > 1.9 * Math.PI && ids.length === 1) { stop = { what: 'spin' }; break; }
      if (!piston && Math.abs(total) > 1.9 * Math.PI && ids.length > 1 && ids.every(b => pose.get(b).t.length() < 0.02 && Math.abs(pose.get(b).q.w) > 0.9999)) { stop = { what: 'spin' }; break; }
    }
    if (!stop) stop = { what: 'turns' };
    return { out, stop };
  };
  const start = snapshot();
  const up = run(1), down = run(-1);
  restore(start);
  const frames = [...down.out.reverse(), { θ: 0, poses: start }, ...up.out];
  return { ok: true, frames, moving, stops: { plus: up.stop, minus: down.stop }, used, G, usedS, RK, RP, piston };
}
// Where does the line o + d·t (t0..t1) run inside an oriented box? Slab test in the box's frame.
function segIn(ob, o, d, t0, t1) {
  const e = ob.rotation.elements, rel = o.clone().sub(ob.center), h = [ob.halfSize.x, ob.halfSize.y, ob.halfSize.z];
  for (let i = 0; i < 3; i++) {
    const ax = new V(e[i * 3], e[i * 3 + 1], e[i * 3 + 2]), p = rel.dot(ax), q = d.dot(ax);
    if (Math.abs(q) < 1e-9) { if (Math.abs(p) > h[i]) return null; continue; }
    let a = (-h[i] - p) / q, b = (h[i] - p) / q; if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return null;
  }
  return [t0, t1];
}
function obbCorners(o) {
  const out = [], r = new THREE.Matrix4().setFromMatrix3(o.rotation);
  for (let c = 0; c < 8; c++) out.push(new V(c & 1 ? o.halfSize.x : -o.halfSize.x, c & 2 ? o.halfSize.y : -o.halfSize.y, c & 4 ? o.halfSize.z : -o.halfSize.z).applyMatrix4(r).add(o.center));
  return out;
}
// String path length (inches) with each anchor moved by its part's body pose.
export function pathLen(s, P, partBody) {
  const pts = s.pts(P); let L = 0; for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]); return L;
}

/* ---------- what the motion means ---------- */
export function analyze(mech, driver, res, ctx) {
  const { frames } = res, cogs = [];
  const moveParts = mech.solids.filter(s => res.moving.has(mech.partBody.get(s.p.id)));
  const xf0 = (poses, b, p) => { const ps = poses.get(b); return ps ? p.clone().applyQuaternion(ps.q).add(ps.t) : p.clone(); };
  let topPart = null, best = -1;
  for (const s of moveParts) {
    if (KINDS[s.p.kind].struct !== true && s.p.kind !== 'plastic' || s.p.kind === 'shaft') continue;
    const c = s.box.getCenter(new V()), b = mech.partBody.get(s.p.id);
    const d = Math.max(...frames.map(f => xf0(f.poses, b, c).distanceTo(c)));
    if (d > best + 1e-6 || (Math.abs(d - best) < 0.05 && s.box.max.y > topPart.box.max.y)) { best = d; topPart = s; }
  }
  const topY = topPart ? topPart.box.max.y : 0;
  const tipLocal = topPart ? topPart.box.getCenter(new V()) : null;
  const xf = (poses, b, p) => { const ps = poses.get(b); return ps ? p.clone().applyQuaternion(ps.q).add(ps.t) : p.clone(); };
  const bands = (ctx.strings || []).filter(s => STRINGS[s.p.params.type]?.k);
  const curve = [];
  for (const f of frames) {
    let pe = 0;
    for (const s of moveParts) { const c = s.box.getCenter(new V()); pe += partMass(s.p) * G0 * xf(f.poses, mech.partBody.get(s.p.id), c).y * IN; }
    let eb = 0;
    for (const s of bands) {
      const T = STRINGS[s.p.params.type], L = s.pts(b => f.poses.get(b) || { q: new Q(), t: new V() }).reduce((a, p, i, arr) => i ? a + p.distanceTo(arr[i - 1]) : 0, 0);
      const st = Math.max(0, 2 * L - T.rest); eb += 0.5 * T.k * (s.p.params.count || 1) * st * st * IN;   // N/in × in² → N·in → J
    }
    curve.push({ θ: f.θ, pe, eb, tip: tipLocal ? xf(f.poses, mech.partBody.get(topPart.p.id), tipLocal) : null });
  }
  for (let i = 0; i < curve.length; i++) {
    const a = curve[Math.max(0, i - 1)], b = curve[Math.min(curve.length - 1, i + 1)], dθ = b.θ - a.θ || 1;
    curve[i].tg = (b.pe - a.pe) / dθ; curve[i].tb = (b.eb - a.eb) / dθ;
  }
  // a VEX cylinder pushes about 50 N at 100 psi; curve values for a piston are J per inch of stroke
  const motors = res.piston ? [] : ctx.motorsLike(driver), cap = res.piston ? PISTON_N * IN : motors.reduce((s, m) => s + (STALL[m.p.params.cart] || 1.05), 0);
  const peakG = Math.max(0, ...curve.map(c => Math.abs(c.tg))), peakB = Math.max(0, ...curve.map(c => Math.abs(c.tg + c.tb)));
  const tipYs = curve.filter(c => c.tip).map(c => c.tip.y), rise = tipYs.length ? Math.max(...tipYs) - Math.min(...tipYs) : 0;
  const tipXZ = curve.filter(c => c.tip).map(c => new V(c.tip.x, 0, c.tip.z)), reach = tipXZ.length ? Math.max(...tipXZ.map(p => p.distanceTo(tipXZ[0]))) : 0;
  const span = frames.length ? frames[frames.length - 1].θ - frames[0].θ : 0;
  // how far does the top body tilt? (a parallel lift keeps it level)
  const tilts = topPart ? frames.map(f => { const ps = f.poses.get(mech.partBody.get(topPart.p.id)); return ps ? 2 * Math.acos(Math.min(1, Math.abs(ps.q.w))) * 180 / Math.PI : 0; }) : [0];
  const tilt = Math.max(...tilts);
  const kind = classify(mech, res, tilt);
  const rpm = +driver.motor.p.params.cart || 200, tFull = res.piston ? 0.25 : Math.abs(span) / (2 * Math.PI) / (rpm * 0.75 / 60);
  return { curve, cap, peakG, peakB, rise, reach, span, tilt, kind, topPart, tFull, motors, bands: bands.length, top: topY };
}
function classify(mech, res, tilt) {
  const base = classifyLinks(mech, res, tilt);
  if (res.usedS?.length) {
    const stages = new Set(res.usedS.map(x => x.B)).size, rk = res.RK?.length;
    const how = rk ? ', driven by a rack and pinion' : res.RP?.some(r => r.sp) ? `, pulled up by a string wound on ${res.RP.find(r => r.sp).sp.name}` : '';
    const casc = res.RP?.filter(r => !r.sp).length;
    return stages > 1 ? { name: casc ? 'Cascade lift' : 'Multi-stage slide', text: `${stages} stages ride on slide rails${casc ? ', strung so each stage pulls up the next' : ''}, so the top rises in a straight line${how}.` }
      : { name: 'Linear slide', text: `The stage rides on a slide rail and moves in a straight line${how || (res.piston ? ', pushed by a pneumatic cylinder' : '')}.` };
  }
  if (res.piston) return base.name === 'Single-pivot arm' ? { name: 'Pneumatic pivot', text: 'A cylinder swings a part about its pivot: how claws, wings, scrapers and goal clamps work.' }
    : { ...base, name: 'Pneumatic ' + base.name.toLowerCase(), text: base.text + ' A cylinder drives it.' };
  return base;
}
function classifyLinks(mech, res, tilt) {
  const links = [...res.moving].filter(b => mech.bodies.get(b).parts.some(s => KINDS[s.p.kind].struct && s.p.kind !== 'shaft' || s.p.kind === 'plastic'));
  const shaftOnly = new Set([...res.moving].filter(b => !links.includes(b)));
  // collapse axle-only bodies into the bodies they join
  const edges = []; const viaShaft = new Map();
  for (const h of res.used) {
    if (shaftOnly.has(h.A) || shaftOnly.has(h.B)) { const s = shaftOnly.has(h.A) ? h.A : h.B, o = s === h.A ? h.B : h.A; if (!viaShaft.has(s)) viaShaft.set(s, []); viaShaft.get(s).push(o); }
    else edges.push([h.A, h.B]);
  }
  for (const [, os] of viaShaft) for (let i = 1; i < os.length; i++) edges.push([os[0], os[i]]);
  const nodes = new Set([mech.ground, ...links]), E = [...new Map(edges.filter(([a, b]) => nodes.has(a) && nodes.has(b) && a !== b).map(([a, b]) => [[a, b].sort().join('|'), [a, b]])).values()];
  const loops = Math.max(0, E.length - nodes.size + 1);
  const n = links.length, geared = res.G.length > 0;
  if (!n) return { name: 'Spinning shaft', text: 'Only a shaft and what is locked to it turn: a roller, intake or flywheel.' };
  if (loops === 0) return n === 1 ? { name: 'Single-pivot arm', text: 'One arm swings about one pivot. The end tilts as it rises.' } : { name: 'Multi-joint arm', text: `${n} links in a chain${geared ? ' driven through gears' : ''}. Each joint needs its own drive or a stop to be controlled.` };
  if (loops === 1) return tilt < 3 ? { name: 'Parallel four-bar', text: 'A four-bar linkage with equal opposite sides: the top stays level as it lifts.' } : { name: 'Four-bar linkage', text: `A four-bar linkage. The top tilts by up to ${tilt.toFixed(0)}° over the travel; make opposite bars the same length to keep it level.` };
  if (loops === 2) return { name: n >= 5 ? 'Double reverse four-bar (DR4B)' : 'Six-bar linkage', text: n >= 5 ? 'Two four-bars stacked: the top rises straight up and stays level, the classic DR4B.' : 'Two linked loops: a six-bar. Check that every link has a clear path.' };
  return { name: 'Multi-stage linkage', text: `${loops} closed loops. Stages move together through the shared links.` };
}
const PISTON_N = 50;
export { STALL, PISTON_N };
