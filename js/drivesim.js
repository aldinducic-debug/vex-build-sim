// Test drive physics. The robot you built stands on field tiles and its own drive motors push it, through the
// shafts, gears and chains you placed, onto the wheels you placed.
// - rig(): reads the drivetrain out of the model: which wheels touch the floor, which motor turns which wheel and at
//   what ratio, which way each motor pushes the robot, and what is wrong (a wheel bolted solid, the frame dragging).
// - Sim: one rigid body for the robot (mechanisms only move its mass around), springy wheel contacts with Coulomb grip
//   (omni wheels roll sideways on their rollers, traction wheels don't), DC motor torque curves, field walls, tipping.
// Units inside the sim: metres, kilograms, seconds, newtons. The model is in inches.
import * as THREE from 'three';
import { IN, partMass } from './parts.js';
import { MOTOR_STALL } from './analysis.js';

const V = THREE.Vector3, UP = new V(0, 1, 0), G = 9.81;
const axisX = m => new V(1, 0, 0).transformDirection(m);
// grip on foam field tiles: mu along the rolling direction, side: across it (omni rollers spin freely sideways)
export const GRIP = { omni: { mu: 0.7, side: 0.04 }, traction: { mu: 1.0, side: 1.0 }, flex: { mu: 1.0, side: 0.9 } };
export const FIELD = 70.25;     // inches from the field centre to the inside of the perimeter
export const TILE = 24;
const CRR = 0.03;               // rolling drag, fraction of the wheel's load
const SIG = 0.03;               // slip speed (m/s) at which grip is fully used: smooths Coulomb friction
const ROTOR = 5e-6;             // V5 motor rotor inertia, kg·m², before its cartridge (3600 rpm free)

/* ---------- read the drivetrain from the model ---------- */
// items: [{p, m, box}] at rest (inches). mech: motion.build(). F: the robot's front (build frame, horizontal).
export function rig(items, mech, F) {
  F = F.clone().setY(0).normalize(); const L = new V().crossVectors(UP, F);   // L: the robot's left
  const warn = [];
  const solid = items.filter(i => !['screw', 'nut', 'collar', 'string'].includes(i.p.kind));
  const floorY = Math.min(...solid.map(i => i.box.min.y));
  // bodies tied to the frame (through shafts, pivots, motors, gears or slides)
  const tied = new Set([mech.ground]), adj = new Map(), link = (a, b) => { for (const [x, y] of [[a, b], [b, a]]) { if (!adj.has(x)) adj.set(x, []); adj.get(x).push(y); } };
  mech.hinges.forEach(h => link(h.A, h.B)); mech.drivers.forEach(d => link(d.A, d.B)); mech.gears.forEach(g => link(g.A, g.B)); (mech.sliders || []).forEach(s => link(s.A, s.B)); (mech.pistons || []).forEach(s => link(s.A, s.B));
  for (const q = [mech.ground]; q.length;) for (const y of adj.get(q.shift()) || []) if (!tied.has(y)) { tied.add(y); q.push(y); }

  const wheels = items.filter(i => i.p.kind === 'wheel').map(it => {
    const c = new V().setFromMatrixPosition(it.m), a = axisX(it.m), r = +it.p.params.d / 2, flat = Math.abs(a.y) > 0.7;
    const low = flat ? it.box.min.y : c.y - r * Math.sqrt(Math.max(0, 1 - a.y * a.y));
    return { it, id: it.p.id, name: it.p.name, c, a, r, type: it.p.params.type || 'omni', body: mech.partBody.get(it.p.id), low, flat, mass: partMass(it.p), drive: [], fixed: false };
  });
  const floorW = wheels.filter(w => !w.flat && w.low - floorY < 0.15);
  for (const w of floorW) {
    if (w.body === mech.ground) { w.fixed = true; warn.push({ id: w.id, t: `${w.name} is bolted solid to the frame, so it can't turn: it drags. Mount it on a shaft that runs through bearings.` }); }
    else if (!tied.has(w.body)) warn.push({ id: w.id, t: `${w.name} isn't held by the robot: its shaft doesn't pass through the frame.` });
  }
  const onFloor = floorW.filter(w => w.fixed || tied.has(w.body));
  for (const w of wheels) if (!w.flat && !floorW.includes(w) && w.low - floorY < 2 && tied.has(w.body) && w.r >= 1)
    warn.push({ id: w.id, t: `${w.name} sits ${(w.low - floorY).toFixed(2)}" above the floor, so it never touches it. Use the same size as the other wheels, or move its shaft down.` });
  const low = solid.filter(i => i.p.kind !== 'wheel' && i.box.min.y - floorY < 0.05);
  if (!onFloor.length) warn.push({ t: wheels.length ? 'No wheel touches the floor: the robot sits on its frame.' : 'The robot has no wheels.' });
  else if (low.length) warn.push({ id: low[0].p.id, t: `${low[0].p.name} hangs as low as the wheels, so it scrapes the floor.` });

  // motors: what each one turns, found by walking its gear and chain train
  const drv = mech.drivers.filter((d, i, a) => a.findIndex(x => x.motor === d.motor) === i);
  const motors = drv.map(d => {
    const p = d.motor.p.params, cart = +p.cart || 200, Ts = MOTOR_STALL[cart] * ((+p.watt || 11) / 11), wf = cart / 60 * 2 * Math.PI;
    const map = new Map(), m = { d, it: d.motor, id: d.motor.p.id, name: d.motor.p.name, role: p.role || '', cart, Ts, wf, map, jam: null, gears: 0, wheels: [], train: -1, onFrame: d.A === mech.ground };
    if (d.B === d.A || d.B === mech.ground) { m.jam = 'its shaft is held solid by the frame'; return m; }
    map.set(d.B, d.axis.clone());
    for (const q = [d.B]; q.length;) {
      const b = q.shift(), w = map.get(b);
      for (const g of mech.gears) {
        if (g.A !== b && g.B !== b) continue;
        const o = g.A === b ? g.B : g.A, f = (g.chain ? 1 : -1) * (g.A === b ? g.ta / g.tb : g.tb / g.ta), wo = w.clone().multiplyScalar(f);
        if (o === mech.ground || o === d.A) { m.jam = `a ${g.chain ? 'sprocket' : 'gear'} in its train is fixed to the frame`; continue; }
        if (map.has(o)) { if (map.get(o).distanceTo(wo) > 1e-3 * Math.max(1, wo.length())) m.jam = 'its gears lock against each other'; continue; }
        map.set(o, wo); m.gears++; q.push(o);
      }
    }
    return m;
  });
  for (const m of motors) {
    if (m.jam) continue;
    for (const w of onFloor) { if (w.fixed || !m.map.has(w.body)) continue; const k = m.map.get(w.body).dot(w.a); if (Math.abs(k) > 1e-6) { w.drive.push({ m, k }); m.wheels.push({ w, k }); } }
  }
  const drive = motors.filter(m => m.wheels.length && !m.jam);
  for (const m of motors) {
    if (m.jam && (m.role === 'drive' || [...m.map.keys()].some(b => onFloor.some(w => w.body === b)))) warn.push({ id: m.id, t: `${m.name} can't turn: ${m.jam}.` });
    else if (m.role === 'drive' && !m.wheels.length) warn.push({ id: m.id, t: `${m.name} is tagged Drive but turns no wheel that touches the floor.` });
  }
  // trains: motors geared together turn as one
  const trains = [];
  for (const m of drive) {
    if (m.train >= 0) continue;
    const t = { motors: [], wheels: [], id: trains.length };
    for (const n of drive) if (n.train < 0 && (n === m || m.map.has(n.d.B))) {
      const rho = n === m ? 1 : m.map.get(n.d.B).dot(n.d.axis);
      if (Math.abs(rho) < 1e-6) continue;
      n.train = t.id; t.motors.push({ m: n, rho });
    }
    for (const w of onFloor) if (!w.fixed && m.map.has(w.body)) { const k = m.map.get(w.body).dot(w.a); if (Math.abs(k) > 1e-6) t.wheels.push({ w, k }); }
    trains.push(t);
  }
  // which way each motor pushes the robot (build frame, floor plane), per rad/s of motor speed
  const cx = onFloor.length ? onFloor.reduce((s, w) => s.add(w.c), new V()).divideScalar(onFloor.length) : new V();
  for (const m of drive) {
    m.dir = new V(); m.at = new V(); let wsum = 0;
    for (const { w, k } of m.wheels) { m.dir.add(new V().crossVectors(w.a, UP).multiplyScalar(k * w.r)); m.at.add(w.c); wsum++; }
    m.at.divideScalar(wsum); m.dir.y = 0; m.speed = m.dir.length(); m.e = m.speed > 1e-9 ? m.dir.clone().divideScalar(m.speed) : new V();
    const fw = m.e.dot(F), lf = m.e.dot(L);
    m.side = Math.abs(fw) >= Math.abs(lf) ? (m.at.clone().sub(cx).dot(L) > 0.3 ? 'left' : m.at.clone().sub(cx).dot(L) < -0.3 ? 'right' : 'middle') : 'strafe';
    m.ratio = m.wheels[0].k;   // wheel turns per motor turn
    m.gearing = m.gears ? 'geared' : 'direct';
  }
  const fwd = drive.filter(m => m.side !== 'strafe'), str = drive.filter(m => m.side === 'strafe');
  const diag = drive.some(m => Math.abs(m.e.dot(F)) > 0.3 && Math.abs(m.e.dot(L)) > 0.3);
  const type = !drive.length ? 'none' : diag ? 'holonomic' : str.length && fwd.length ? 'h-drive' : fwd.some(m => m.side === 'left') && fwd.some(m => m.side === 'right') ? 'tank' : 'odd';
  if (type === 'odd') warn.push({ t: 'The drive motors all sit on one side or push the same way, so the robot can drive but not steer.' });
  return { F, L, floorY, wheels, onFloor, motors, drive, trains, type, warn, center: cx };
}

/* ---------- mass layout of the robot (build frame, metres) ---------- */
export function layout(items) {
  let M = 0; const c = new V(), I = new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0), all = new THREE.Box3(), body = new THREE.Box3();
  const pts = [];
  for (const it of items) {
    if (it.p.kind === 'string') continue;
    const m = partMass(it.p); if (!(m > 0)) continue;
    const ctr = it.box.getCenter(new V()).multiplyScalar(IN), sz = it.box.getSize(new V()).multiplyScalar(IN);
    M += m; c.addScaledVector(ctr, m); pts.push([m, ctr, sz]);
    all.union(it.box); if (it.p.kind !== 'wheel') body.union(it.box);
  }
  if (M <= 0) return null;
  c.divideScalar(M);
  const e = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const [m, p, s] of pts) {
    const r = p.clone().sub(c), r2 = r.lengthSq();
    const own = [m * (s.y * s.y + s.z * s.z) / 12, m * (s.x * s.x + s.z * s.z) / 12, m * (s.x * s.x + s.y * s.y) / 12];
    const rr = [r.x, r.y, r.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) e[i * 3 + j] += m * ((i === j ? r2 : 0) - rr[i] * rr[j]) + (i === j ? own[i] : 0);
  }
  I.set(...e);
  const corners = b => { const o = []; if (b.isEmpty()) return o; for (let k = 0; k < 8; k++) o.push(new V(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).multiplyScalar(IN)); return o; };
  return { M, cog: c, I, Iinv: I.clone().invert(), hull: corners(all), base: corners(body), box: all };
}

/* ---------- the simulation ---------- */
export class Sim {
  constructor(R, lay, opts = {}) {
    this.R = R; this.coast = opts.coast !== false;
    this.trains = R.trains.map(t => {
      const J = t.motors.reduce((s, { m, rho }) => s + rho * rho * ROTOR * (3600 / m.cart) ** 2, 0) + t.wheels.reduce((s, { w, k }) => s + k * k * 0.5 * w.mass * (w.r * IN) ** 2, 0);
      return { ...t, J: Math.max(J, 1e-5), W: 0 };
    });
    this.wh = R.onFloor.map(w => {
      const tr = this.trains.find(t => t.wheels.some(x => x.w === w)), k = tr ? tr.wheels.find(x => x.w === w).k : 0;
      return { w, c: w.c.clone().multiplyScalar(IN), a: w.a.clone(), r: w.r * IN, g: GRIP[w.type] || GRIP.omni, tr, k, N: 0, slip: 0, lifted: false };
    });
    this.setLayout(lay, true);
    this.reset();
  }
  // mechanisms moved: same body frame, new mass layout. Keep the build origin where it is.
  setLayout(lay, first) {
    if (!lay) return;
    if (!first && this.lay) { const d = lay.cog.clone().sub(this.lay.cog).applyQuaternion(this.q); this.x.add(d); }
    this.lay = lay; this.m = lay.M; this.Ib = lay.I; this.Ibinv = lay.Iinv;
    const W = this.m * G, n = Math.max(1, this.wh.length);
    this.kw = W / (n * 0.0015); this.cw = 2 * 0.7 * Math.sqrt(this.kw * this.m / n);
    this.kc = W / 0.002; this.cc = 2 * 0.6 * Math.sqrt(this.kc * this.m);
  }
  // place the robot on the floor at (x, z) inches with its front facing heading h (radians, 0 = toward −z, clockwise from above)
  reset(x = 0, z = 0, h = 0) {
    const F = this.R.F;
    this.q = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(Math.sin(h), -Math.cos(h)) - Math.atan2(F.x, F.z));
    const c = this.lay.cog, y0 = this.R.floorY * IN;
    this.x = new V(x * IN, c.y - y0 + 0.0008, z * IN);
    this.v = new V(); this.w = new V(); this.t = 0; this.dist = 0; this.top = 0;
    this.trains.forEach(t => { t.W = 0; t.motors.forEach(x => { x.T = 0; x.w = 0; }); });
    this.wh.forEach(s => { s.N = 0; s.slip = 0; s.lifted = false; });
    this.hits = 0; this.fallen = false;
  }
  // world position (m) of a build-frame point (m)
  toWorld(p, out = new V()) { return out.copy(p).sub(this.lay.cog).applyQuaternion(this.q).add(this.x); }
  pointVel(pw, out = new V()) { return out.crossVectors(this.w, pw.clone().sub(this.x)).add(this.v); }
  // the robot's pose as a matrix in inches, mapping build-frame points to the field
  matrix(out = new THREE.Matrix4()) {
    const c = this.lay.cog.clone().divideScalar(IN), t = this.x.clone().divideScalar(IN);
    return out.compose(t, this.q, new V(1, 1, 1)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  }
  heading() { const f = this.R.F.clone().applyQuaternion(this.q); return Math.atan2(f.x, -f.z); }
  // motor commands from stick input: f forward, s strafe right, t turn right; each −1..1
  commands(f, s, t) {
    const R = this.R, F = R.F, Rt = R.L.clone().negate(), out = new Map();
    const lever = m => new V().crossVectors(new V(0, -1, 0), m.at.clone().sub(R.center)).dot(m.e);   // turning right
    const lmax = Math.max(1e-6, ...R.drive.map(m => Math.abs(lever(m))));
    let big = 1;
    for (const m of R.drive) { const u = m.e.dot(F) * f + m.e.dot(Rt) * s + lever(m) / lmax * t; out.set(m, u); big = Math.max(big, Math.abs(u)); }
    for (const [m, u] of out) out.set(m, u / big);
    return out;
  }
  step(dt, cmd) {
    const q = this.q, x = this.x, Fsum = new V(0, -this.m * G, 0), Tsum = new V(), tmp = new V(), vp = new V();
    const force = (pw, f) => { Fsum.add(f); Tsum.add(tmp.subVectors(pw, x).cross(f)); };
    // wheels: contact point, load, speeds along and across
    for (const s of this.wh) {
      const cw = this.toWorld(s.c), aw = s.a.clone().applyQuaternion(q), dn = new V(0, -1, 0).addScaledVector(aw, aw.y);
      s.on = false;
      if (dn.lengthSq() < 0.04) { s.N = 0; s.lifted = true; continue; }
      dn.normalize(); const pc = cw.addScaledVector(dn, s.r), pen = -pc.y;
      if (pen <= 0) { s.N = 0; s.lifted = true; continue; }
      this.pointVel(pc, vp);
      s.N = Math.max(0, this.kw * pen - this.cw * vp.y); s.lifted = false; s.on = true;
      s.e = new V().crossVectors(aw, UP); const el = s.e.length(); if (el < 1e-6) { s.on = false; continue; } s.e.divideScalar(el);
      s.lat = new V().crossVectors(UP, s.e); s.vl = vp.dot(s.e); s.vs = vp.dot(s.lat); s.pc = pc;
    }
    // drive trains: motor torque against the grip of their wheels, integrated implicitly (wheels are light, grip is stiff)
    for (const t of this.trains) {
      let Gv = 0, dG = -0.002;   // a little bearing friction
      for (const mm of t.motors) {
        const m = mm.m, u = cmd?.get(m) || 0, w = mm.rho * t.W, eta = m.gears ? 0.9 : 1;
        let T, dT = 0;
        if (Math.abs(u) < 0.02 && this.coast) T = 0;
        else { const raw = u - w / m.wf; T = m.Ts * Math.max(-1, Math.min(1, raw)); if (Math.abs(raw) < 1) dT = -m.Ts / m.wf * mm.rho; }
        mm.T = T; mm.w = w; mm.u = u;
        Gv += mm.rho * T * eta; dG += mm.rho * dT * eta;
      }
      Gv -= 0.002 * t.W;
      for (const { w, k } of t.wheels) {
        const s = this.wh.find(z => z.w === w); if (!s?.on) continue;
        const rk = k * s.r, sig = s.vl - rk * t.W, th = Math.tanh(sig / SIG), mu = s.g.mu * s.N;
        Gv += rk * mu * th; dG -= rk * rk * mu * (1 - th * th) / SIG;
      }
      t.W += dt * Gv / (t.J - dt * dG);
    }
    // wheel forces on the robot
    for (const s of this.wh) {
      if (!s.on) continue;
      let fl;
      if (s.w.fixed) fl = -s.g.mu * s.N * Math.tanh(s.vl / SIG);
      else if (s.tr) { const sig = s.vl - s.k * s.r * s.tr.W; fl = -s.g.mu * s.N * Math.tanh(sig / SIG); s.slip = sig; }
      else { fl = 0; s.slip = 0; }
      fl -= CRR * s.N * Math.tanh(s.vl / 0.05);
      const fs = -s.g.side * s.N * Math.tanh(s.vs / SIG);
      force(s.pc, new V(0, s.N, 0).addScaledVector(s.e, fl).addScaledVector(s.lat, fs));
    }
    // frame corners on the floor, hull corners against the walls
    const lim = FIELD * IN; this.hits = 0; this.wallN = 0;
    for (const p of this.lay.base) {
      const pw = this.toWorld(p); if (pw.y >= 0) continue;
      this.pointVel(pw, vp); const N = Math.max(0, -this.kc * pw.y - this.cc * vp.y); if (!N) continue;
      const vh = new V(vp.x, 0, vp.z), sp = vh.length(), f = new V(0, N, 0);
      if (sp > 1e-6) f.addScaledVector(vh, -0.45 * N * Math.tanh(sp / SIG) / sp);
      force(pw, f); this.scrape = true;
    }
    for (const p of this.lay.hull) {
      const pw = this.toWorld(p);
      for (const [ax, sg] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
        const pen = pw[ax] * sg - lim; if (pen <= 0) continue;
        this.pointVel(pw, vp); const n = new V(); n[ax] = -sg;
        const N = Math.max(0, this.kc * 2 * pen - this.cc * vp.dot(n)); if (!N) continue;
        const vt = vp.clone().addScaledVector(n, -vp.dot(n)), sp = vt.length(), f = n.clone().multiplyScalar(N);
        if (sp > 1e-6) f.addScaledVector(vt, -0.3 * N * Math.tanh(sp / SIG) / sp);
        force(pw, f); this.hits++; this.wallN += N;
      }
    }
    // integrate (semi-implicit Euler)
    this.v.addScaledVector(Fsum, dt / this.m);
    const Rm = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q)), Rt = Rm.clone().transpose();
    const Iw = Rm.clone().multiply(this.Ib).multiply(Rt), Iwinv = Rm.clone().multiply(this.Ibinv).multiply(Rt);
    const Lw = this.w.clone().applyMatrix3(Iw), gyro = new V().crossVectors(this.w, Lw);
    this.w.add(Tsum.sub(gyro).applyMatrix3(Iwinv).multiplyScalar(dt)).multiplyScalar(1 - 0.2 * dt);
    this.x.addScaledVector(this.v, dt);
    const dq = new THREE.Quaternion(this.w.x * dt / 2, this.w.y * dt / 2, this.w.z * dt / 2, 0).multiply(q);
    q.set(q.x + dq.x, q.y + dq.y, q.z + dq.z, q.w + dq.w).normalize();
    this.t += dt; const sp = Math.hypot(this.v.x, this.v.z); this.dist += sp * dt; this.top = Math.max(this.top, sp);
    this.fallen = UP.clone().applyQuaternion(q).y < 0.35;
  }
  // readouts for the panel
  status() {
    const sp = Math.hypot(this.v.x, this.v.z), f = this.R.F.clone().applyQuaternion(this.q);
    const motors = this.trains.flatMap(t => t.motors.map(mm => ({ m: mm.m, load: Math.abs(mm.T || 0) / mm.m.Ts, rpm: Math.abs(mm.w || 0) * 60 / (2 * Math.PI), u: mm.u || 0 })));
    const driven = this.wh.filter(s => s.tr);
    return {
      speed: sp, fwd: this.v.x * f.x + this.v.z * f.z, yaw: -this.w.y, top: this.top, dist: this.dist, t: this.t,
      motors, slipping: driven.filter(s => s.on && Math.abs(s.slip) > 0.12).map(s => s.w), lifted: this.wh.filter(s => s.lifted).map(s => s.w),
      wall: this.hits > 0, fallen: this.fallen, tilt: Math.acos(Math.min(1, UP.clone().applyQuaternion(this.q).y)) * 180 / Math.PI,
    };
  }
}

// Quick numbers from short headless runs: top speed, time to reach it, pushing force against a wall, turn rate.
export function measure(R, lay) {
  if (!R.drive.length || !lay) return null;
  const dt = 0.001, s = new Sim(R, lay), run = (c, n, each) => { for (let i = 0; i < n; i++) { s.step(dt, c); if (each && each()) break; } };
  const half = Math.max(...lay.hull.map(p => p.clone().sub(lay.cog).length())) / IN;
  // straight run down the whole field: top speed, and how long it takes to get there
  let c = s.commands(1, 0, 0), top = 0, trace = [];
  s.reset(0, FIELD - half - 1, 0); run(c, 4000, () => { const v = Math.abs(s.status().fwd); top = Math.max(top, v); trace.push([s.t, v]); return s.hits > 0; });
  const t95 = (trace.find(([, v]) => v >= 0.95 * top) || [null])[0];
  // push: drive into the far wall from close by and read how hard the wall pushes back
  s.reset(0, -(FIELD - half - 1), 0); run(c, 2500);
  const push = s.wallN, slips = s.status().slipping.length > 0;
  s.reset(); c = s.commands(0, 0, 1); run(c, 2000);
  return { top, t95, push, slips, turn: Math.abs(s.w.y) * 180 / Math.PI };
}
