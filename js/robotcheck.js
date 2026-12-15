// Robot check: guess what the robot is (front, drivetrain, intake, arm), let the builder confirm each guess,
// then check it against the Override rules and build stress load cases from the confirmed setup.
import * as THREE from 'three';
import { KINDS, beamInfo, IN, MAT } from './parts.js';
import { GAME } from './game.js';

const V = THREE.Vector3, G0 = 9.81;
export const AXES = { '+z': new V(0, 0, 1), '-z': new V(0, 0, -1), '+x': new V(1, 0, 0), '-x': new V(-1, 0, 0) };
const axisName = v => Math.abs(v.x) > Math.abs(v.z) ? (v.x > 0 ? '+x' : '-x') : (v.z > 0 ? '+z' : '-z');
const mode = a => { const c = {}; a.forEach(v => c[v] = (c[v] || 0) + 1); return Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0]; };
const pos = it => new V().setFromMatrixPosition(it.m);
const r1 = v => Math.round(v * 10) / 10;

/* ---------- what the model looks like ---------- */
export function guess(items, A) {
  const mp = A.massProps(items), ground = mp.box.min.y;
  const motors = items.filter(i => i.p.kind === 'motor');
  const byRole = r => motors.filter(m => m.p.params.role === r);
  const touch = new Map(items.map(i => [i.p.id, new Set()]));
  for (const [a, b] of A.contacts(items)) { touch.get(a.p.id).add(b.p.id); touch.get(b.p.id).add(a.p.id); }
  const byId = new Map(items.map(i => [i.p.id, i]));
  const touching = (it, kind) => [...touch.get(it.p.id)].map(id => byId.get(id)).filter(t => !kind || t.p.kind === kind);

  // arm: the gear driven by a lift motor, the shaft it turns, and the beams on that shaft that aren't upright towers
  let lift = null;
  const liftM = byRole('lift');
  if (liftM.length) {
    const gears = items.filter(i => i.p.kind === 'gear');
    const meshes = A.gearMeshes(items);
    const onMotor = g => touching(g, 'shaft').some(s => touching(s, 'motor').some(m => m.p.params.role === 'lift')) || touching(g, 'motor').some(m => m.p.params.role === 'lift');
    let armGear = null, ratio = 1;
    for (const m of meshes) {
      const ga = byId.get(m.a.id), gb = byId.get(m.b.id);
      if (onMotor(ga) && !onMotor(gb)) { armGear = gb; ratio = m.ta / m.tb; } else if (onMotor(gb) && !onMotor(ga)) { armGear = ga; ratio = m.tb / m.ta; }
      if (armGear) break;
    }
    if (!armGear && gears.length) armGear = gears.reduce((a, b) => b.p.params.teeth > a.p.params.teeth ? b : a);
    const pivotShaft = armGear ? touching(armGear, 'shaft').sort((a, b) => b.p.params.len - a.p.params.len)[0] : null;
    if (pivotShaft) {
      const axis = new V(1, 0, 0).transformDirection(pivotShaft.m), O = pos(pivotShaft);
      const off = P => { const d = P.clone().sub(O); return d.sub(axis.clone().multiplyScalar(d.dot(axis))); };
      const arms = [...new Set([...touching(pivotShaft), ...touching(armGear)])].filter(t => KINDS[t.p.kind].struct && t.p.kind !== 'shaft' && Math.abs(new V(1, 0, 0).transformDirection(t.m).y) < 0.7);
      const tips = [];
      for (const a of arms) {
        const b = beamInfo(a.p), ends = [b.x0, b.x1].map(x => ({ local: [x, b.sec.yc, b.sec.zc], P: new V(x, b.sec.yc, b.sec.zc).applyMatrix4(a.m) }));
        const far = ends.reduce((p, q) => off(q.P).length() > off(p.P).length() ? q : p);
        tips.push({ partId: a.p.id, local: far.local, P: far.P, L: off(far.P).length(), dir: off(far.P).normalize() });
      }
      if (tips.length) {
        const L = Math.max(...tips.map(t => t.L)), d = tips[0].dir;
        lift = { motors: liftM.length, cart: +mode(liftM.map(m => m.p.params.cart)), ratio, L, tips, pivot: O, axis, startDeg: Math.asin(Math.max(-1, Math.min(1, d.y))) * 180 / Math.PI, reachDir: new V(d.x, 0, d.z).normalize() };
      }
    }
  }
  const intakeM = byRole('intake');
  // front: where the arm reaches, else where the intake sits, else +z
  let front = '+z';
  if (lift && lift.reachDir.lengthSq() > 0.5) front = axisName(lift.reachDir);
  else if (intakeM.length) front = axisName(intakeM.map(pos).reduce((a, b) => a.add(b), new V()).divideScalar(intakeM.length).sub(mp.cog));

  const F = AXES[front], S = new V().crossVectors(new V(0, 1, 0), F);   // S points to the robot's left
  const wheels = items.filter(i => i.p.kind === 'wheel'), driveM = byRole('drive');
  let layout = 'tank';
  if (wheels.length) {
    const ax = wheels.map(w => Math.abs(new V(1, 0, 0).transformDirection(w.m).dot(S)));
    if (wheels.some(w => /Mecanum/i.test(w.p.name))) layout = 'mecanum';
    else if (ax.every(a => a > 0.9)) layout = 'tank';
    else if (ax.every(a => a > 0.6 && a < 0.8)) layout = 'x-drive';
    else if (ax.some(a => a < 0.2)) layout = 'h-drive';
  }
  const wp = wheels.map(pos), spread = (pts, d) => pts.length ? Math.max(...pts.map(p => p.dot(d))) - Math.min(...pts.map(p => p.dot(d))) : 0;
  const box = mp.box, corners = [];
  for (let c = 0; c < 8; c++) corners.push(new V(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y, c & 4 ? box.max.z : box.min.z));
  const intakeAt = intakeM.length ? intakeM.map(pos).reduce((a, b) => a.add(b), new V()).divideScalar(intakeM.length) : null;
  return {
    mp, ground, front, F, S, touch,
    size: { L: spread(corners, F), W: spread(corners, S), H: box.max.y - box.min.y },
    drive: { layout, wheels: wheels.length, d: +(mode(wheels.map(w => w.p.params.d)) || 4), type: mode(wheels.map(w => w.p.params.type)) || 'omni', motors: driveM.length, cart: +(mode(driveM.map(m => m.p.params.cart)) || 200), watt: +(mode(driveM.map(m => m.p.params.watt)) || 11), track: spread(wp, S), base: spread(wp, F) },
    intake: { has: intakeM.length > 0, motors: intakeM.length, cart: +(mode(intakeM.map(m => m.p.params.cart)) || 600), side: intakeAt ? (intakeAt.clone().sub(mp.cog).dot(F) >= 0 ? 'front' : 'back') : 'front', height: intakeAt ? intakeAt.y - ground : 3 },
    lift,
  };
}

/* ---------- the cards the builder confirms ---------- */
export function assumptions(g, drv) {
  const d = g.drive, L = g.lift, I = g.intake;
  const layoutName = { tank: 'tank drive', 'x-drive': 'X-drive', 'h-drive': 'H-drive', mecanum: 'mecanum drive' };
  const cards = [
    { id: 'front', title: 'Front of the robot', guess: `The front faces ${g.front} ${L ? '(the way the arm reaches)' : I.has ? '(where the intake is)' : '(the default)'}.`,
      fields: [{ k: 'front', label: 'Front faces', type: 'sel', value: g.front, options: [['+z', '+Z (blue arrow)'], ['-z', '−Z'], ['+x', '+X (red arrow)'], ['-x', '−X']] }] },
    { id: 'drive', title: 'Drivetrain', guess: `${d.wheels} × ${d.d}" ${d.type} wheels as a ${layoutName[d.layout]}, ${d.motors} motor${d.motors === 1 ? '' : 's'} at ${d.cart} rpm, ${r1(d.track)}" track width.`,
      fields: [
        { k: 'layout', label: 'Layout', type: 'sel', value: d.layout, options: Object.entries(layoutName) },
        { k: 'motors', label: 'Drive motors', type: 'num', value: d.motors, step: 1 },
        { k: 'cart', label: 'Cartridge', type: 'sel', value: d.cart, options: [[100, '100 rpm'], [200, '200 rpm'], [600, '600 rpm']] },
        { k: 'd', label: 'Wheel size (in)', type: 'num', value: d.d, step: 0.25 },
        { k: 'type', label: 'Wheel type', type: 'sel', value: d.type, options: [['omni', 'Omni'], ['traction', 'Traction']] },
        { k: 'gA', label: 'Gear ratio in', type: 'num', value: drv.gA || 1, step: 1 }, { k: 'gB', label: 'Gear ratio out', type: 'num', value: drv.gB || 1, step: 1 },
        { k: 'track', label: 'Track width (in)', type: 'num', value: r1(d.track || 12), step: 0.5 },
      ] },
    { id: 'intake', title: 'Intake', guess: I.has ? `An intake on the ${I.side}, ${I.motors} motor${I.motors === 1 ? '' : 's'} at ${I.cart} rpm, about ${r1(I.height)}" off the floor. It picks up one Pin at a time (<SG6>).` : 'No intake motor found (tag one as Intake in Properties). The robot pushes game objects instead.',
      fields: [
        { k: 'has', label: 'Has an intake', type: 'sel', value: I.has ? 1 : 0, options: [[1, 'Yes'], [0, 'No']] },
        { k: 'side', label: 'Intake side', type: 'sel', value: I.side, options: [['front', 'Front'], ['back', 'Back']] },
        { k: 'motors', label: 'Intake motors', type: 'num', value: I.motors || 1, step: 1 },
      ] },
    { id: 'lift', title: 'Arm or lift', guess: L ? `A geared arm ${r1(L.L)}" long, ${L.motors} motor${L.motors === 1 ? '' : 's'} at ${L.cart} rpm through ${fmtRatio(L.ratio)}. It lifts one Pin and one Cup at most.` : 'No arm found (tag lift motors as Lift / arm). Arm load cases are skipped.',
      fields: [
        { k: 'has', label: 'Has an arm', type: 'sel', value: L ? 1 : 0, options: [[1, 'Yes'], [0, 'No']] },
        { k: 'L', label: 'Arm length (in)', type: 'num', value: r1(L ? L.L : 10), step: 0.5 },
        { k: 'maxDeg', label: 'Swings up to (°)', type: 'num', value: 90, step: 5 },
        { k: 'motors', label: 'Lift motors', type: 'num', value: L ? L.motors : 0, step: 1 },
        { k: 'cart', label: 'Cartridge', type: 'sel', value: L ? L.cart : 100, options: [[100, '100 rpm'], [200, '200 rpm'], [600, '600 rpm']] },
        { k: 'ratio', label: 'Gear ratio (out ÷ in)', type: 'num', value: r1(L ? 1 / L.ratio : 1), step: 0.5 },
      ] },
    { id: 'objects', title: 'Game objects', guess: 'The manual gives sizes but not weights. Assumed: a Pin weighs 45 g and a Cup 70 g. Weigh one if you can.',
      fields: [{ k: 'pin', label: 'Pin (g)', type: 'num', value: 45, step: 5 }, { k: 'cup', label: 'Cup (g)', type: 'num', value: 70, step: 5 }] },
    { id: 'mass', title: 'Robot weight', guess: `The model weighs ${g.mp.M.toFixed(2)} kg. Real robots are usually 5–10% heavier from wires, screws and zip ties.`,
      fields: [{ k: 'kg', label: 'Weight (kg)', type: 'num', value: +(g.mp.M * 1.08).toFixed(2), step: 0.1 }] },
    { id: 'hits', title: 'Hits and shoves', guess: 'A wall hit at top speed stops the robot in 0.05 s. In the Endgame an opponent of 7 kg shoves from the side at full grip.',
      fields: [{ k: 'stop', label: 'Stop time (s)', type: 'num', value: 0.05, step: 0.01 }, { k: 'opp', label: 'Opponent (kg)', type: 'num', value: 7, step: 0.5 }] },
  ];
  return cards;
}
const fmtRatio = r => r === 1 ? 'direct drive' : `a ${r < 1 ? '1:' + r1(1 / r) : r1(r) + ':1'} reduction`;

// Merge guesses with what the builder changed.
export function config(g, cards, stored = {}) {
  const v = {};
  for (const c of cards) { v[c.id] = {}; for (const f of c.fields) { const s = stored[c.id]?.[f.k]; v[c.id][f.k] = s === undefined || s === '' ? f.value : s; } }
  const num = x => +x;
  return {
    front: v.front.front, F: AXES[v.front.front], S: new V().crossVectors(new V(0, 1, 0), AXES[v.front.front]),
    drive: { ...v.drive, motors: num(v.drive.motors), cart: num(v.drive.cart), d: num(v.drive.d), gA: num(v.drive.gA), gB: num(v.drive.gB), track: num(v.drive.track) },
    intake: { has: !!num(v.intake.has), side: v.intake.side, motors: num(v.intake.motors) },
    lift: num(v.lift.has) ? { L: num(v.lift.L), maxDeg: num(v.lift.maxDeg), motors: num(v.lift.motors), cart: num(v.lift.cart), ratio: num(v.lift.ratio) } : null,
    objects: { pin: num(v.objects.pin), cup: num(v.objects.cup) },
    mass: num(v.mass.kg), stop: num(v.hits.stop), opp: num(v.hits.opp),
  };
}

/* ---------- rules (Override Game Manual v0.1) ---------- */
export function ruleChecks(items, g, cfg, A) {
  const out = [], add = (rule, text, status, detail = '') => out.push({ rule, text, status, detail });
  const s = g.size, fits = s.L <= 18.001 && s.W <= 18.001 && s.H <= 18.001;
  add('<R3> <SG1a>', `Starting size ${r1(s.W)} × ${r1(s.L)} × ${r1(s.H)} in (limit 18 × 18 × 18)`, fits ? 'ok' : 'bad');
  const motors = items.filter(i => i.p.kind === 'motor'), watts = motors.reduce((a, i) => a + (+i.p.params.watt || 11), 0);
  add('<R10>', `${motors.length} motors, ${+watts.toFixed(1)} W (limit ${GAME.motorWatts} W)`, watts <= GAME.motorWatts ? 'ok' : 'bad');
  const dW = motors.filter(m => m.p.params.role === 'drive').reduce((a, i) => a + (+i.p.params.watt || 11), 0);
  add('<R11>', `Drive base motors ${+dW.toFixed(1)} W (limit ${GAME.driveWatts} W)`, dW <= GAME.driveWatts ? 'ok' : 'bad', 'Subsystem 1 is the drive base. Its motors can only power the drive base.');
  const brains = items.filter(i => i.p.kind === 'brain').length;
  add('<R6>', `${brains} V5 Brain${brains === 1 ? '' : 's'} (exactly 1)`, brains === 1 ? 'ok' : brains ? 'bad' : 'warn');
  const bats = items.filter(i => i.p.kind === 'battery').length;
  add('<R12>', `${bats} V5 Battery${bats === 1 ? '' : 'ies'} (exactly 1)`, bats === 1 ? 'ok' : bats ? 'bad' : 'warn');
  const tanks = items.filter(i => i.p.kind === 'tank').length;
  if (tanks) add('<R25>', `${tanks} air tank${tanks === 1 ? '' : 's'} (limit ${GAME.airTanks}, 100 psi)`, tanks <= GAME.airTanks ? 'ok' : 'bad');
  const plastic = items.filter(i => i.p.kind === 'plastic');
  if (plastic.length) {
    const tooThick = plastic.filter(p => p.p.params.t > GAME.plastic.maxT + 1e-6);
    const tooBig = plastic.filter(p => { const xs = p.p.params.pts.map(q => q[0]), ys = p.p.params.pts.map(q => q[1]); const a = Math.max(...xs) - Math.min(...xs), b = Math.max(...ys) - Math.min(...ys); return Math.max(a, b) > GAME.plastic.maxB + 1e-6 || Math.min(a, b) > GAME.plastic.maxA + 1e-6; });
    add('<R24>', `${plastic.length} plastic piece${plastic.length === 1 ? '' : 's'} (limit 12, each within 4" × 8" × 0.070")`, plastic.length <= 12 && !tooThick.length && !tooBig.length ? 'ok' : 'bad',
      [tooThick.length ? `${tooThick.length} too thick` : '', tooBig.length ? `${tooBig.length} bigger than 4" × 8"` : ''].filter(Boolean).join(', '));
  }
  // expansion while the arm swings: footprint 24 × 24 (<SG2>), height 50" (<SG3>), 18" in the Midfield during the Endgame (<SG12>)
  if (cfg.lift && g.lift) {
    const L = cfg.lift.L, P = g.lift.pivot, F = cfg.F, box = g.mp.box;
    const pf = P.dot(F), py = P.y - g.ground;
    const baseF = [box.min, box.max].map(c => c.dot(F)), fMin = Math.min(...baseF), fMax = Math.max(...baseF);
    let maxLen = 0, maxH = 0;
    for (let a = g.lift.startDeg; a <= cfg.lift.maxDeg + 1e-6; a += 2) {
      const tf = pf + L * Math.cos(a * Math.PI / 180), ty = py + L * Math.sin(a * Math.PI / 180) + 1;
      maxLen = Math.max(maxLen, Math.max(fMax, tf) - Math.min(fMin, tf)); maxH = Math.max(maxH, ty, box.max.y - g.ground);
    }
    add('<SG2>', `Longest footprint while the arm moves: ${r1(maxLen)}" (limit 24")`, maxLen <= 24 ? 'ok' : 'bad');
    add('<SG3>', `Tallest with the arm up: ${r1(maxH)}" (limit 50")`, maxH <= 50 ? 'ok' : 'bad');
    add('<SG12>', `Endgame in the Midfield: keep under 18" tall (arm up is ${r1(maxH)}")`, maxH <= 18 ? 'ok' : 'warn', 'Lower the arm before the last 10 seconds if you park in the Midfield.');
  }
  add('<SG6>', cfg.intake.has ? 'Intake must never hold more than 1 Pin and 1 Cup' : 'No intake: plowing several objects is allowed', 'ok', 'Checked in the auton simulator.');
  return out;
}

/* ---------- performance ---------- */
export function performance(items, g, cfg, A) {
  const d = A.drive({ n: cfg.drive.motors, cart: cfg.drive.cart, watt: g.drive.watt, d: cfg.drive.d, gA: cfg.drive.gA, gB: cfg.drive.gB, mass: cfg.mass, mu: cfg.drive.type === 'traction' ? 1.0 : 0.7 });
  const out = { drive: d };
  out.aLaunch = d.push / Math.max(0.1, cfg.mass) / G0;   // in g
  out.vTop = d.vTop;                                      // m/s
  out.aStop = d.vTop / Math.max(0.01, cfg.stop) / G0;
  const tp = A.tipping(items, g.mp);
  out.tip = tp;
  if (tp) {
    const back = tp.edges.find(e => e.dir === dirName(cfg.F, -1)), fwd = tp.edges.find(e => e.dir === dirName(cfg.F, 1));
    out.wheelie = back ? { margin: back.d / Math.max(tp.h, 0.1), a: out.aLaunch } : null;   // tips back if a > d/h
    out.nose = fwd ? { margin: fwd.d / Math.max(tp.h, 0.1) } : null;
  }
  if (cfg.lift) {
    const payload = cfg.objects.pin + cfg.objects.cup;
    out.arm = A.armCheck({ L: cfg.lift.L, payload, armMass: 0, n: cfg.lift.motors, cart: cfg.lift.cart, gA: 1, gB: cfg.lift.ratio });
  }
  out.cross = d.marks[144];
  return out;
}
const dirName = (F, s) => { const v = F.clone().multiplyScalar(s); return Math.abs(v.z) > Math.abs(v.x) ? (v.z > 0 ? 'front' : 'back') : (v.x > 0 ? 'right' : 'left'); };

/* ---------- stress load cases ---------- */
export function loadCases(items, g, cfg, perf) {
  const cases = [{ id: 'rest', name: 'Sitting still', why: 'Its own weight on the wheels.', gf: 1, loads: [] }];
  const a = perf.aLaunch;
  cases.push({ id: 'launch', name: 'Full-power start', why: `Accelerating at ${a.toFixed(2)} g (${(a * G0).toFixed(1)} m/s²), the most the ${perf.drive.limit === 'traction' ? 'wheel grip' : 'motors'} allow${a > 0 ? 's' : ''}.`, gf: 1, acc: cfg.F.clone().multiplyScalar(a), loads: [] });
  cases.push({ id: 'wall', name: 'Hitting a wall', why: `From ${(perf.vTop / 0.3048).toFixed(1)} ft/s to stopped in ${cfg.stop} s: ${perf.aStop.toFixed(1)} g. The front face takes the hit.`, gf: 1, acc: cfg.F.clone().multiplyScalar(-perf.aStop), wall: cfg.F.clone(), loads: [] });
  if (cfg.lift && g.lift) {
    const payloadN = (cfg.objects.pin + cfg.objects.cup) / 1000 * G0;
    const stall = { 100: 2.1, 200: 1.05, 600: 0.35 }[cfg.lift.cart] * cfg.lift.motors * cfg.lift.ratio * 0.9;
    const tipStall = stall / Math.max(0.05, cfg.lift.L * IN);
    const N = Math.max(payloadN * 2, tipStall), each = N / g.lift.tips.length;
    cases.push({ id: 'arm', name: 'Arm pushing down', why: `${tipStall > payloadN * 2 ? `Lift motors at stall pressing the arm into a hard stop: ${tipStall.toFixed(0)} N at the tip` : `A Pin and a Cup at the tip, doubled for jerks: ${(payloadN * 2).toFixed(1)} N`}.`, gf: 1,
      loads: g.lift.tips.map(t => ({ id: 'case-' + t.partId, partId: t.partId, local: t.local, dir: [0, -1, 0], N: +each.toFixed(1) })) });
  }
  // side shove: an opponent pushing with everything its wheels can give, on the side rail
  const side = cfg.S, structs = items.filter(i => KINDS[i.p.kind].struct && i.p.kind !== 'shaft');
  if (structs.length) {
    const far = structs.reduce((p, q) => q.box.getCenter(new V()).dot(side) > p.box.getCenter(new V()).dot(side) ? q : p);
    const c = far.box.getCenter(new V()), local = c.clone().applyMatrix4(far.m.clone().invert());
    const N = cfg.opp * G0 * 1.0;
    cases.push({ id: 'shove', name: 'Shoved from the side', why: `A ${cfg.opp} kg opponent pushing at full grip: ${N.toFixed(0)} N on the side rail (the Endgame gets rough, <SG12>).`, gf: 1, loads: [{ id: 'case-shove', partId: far.p.id, local: local.toArray(), dir: side.clone().negate().toArray(), N: +N.toFixed(0) }] });
  }
  cases.push({ id: 'bump', name: 'Bumps and drops', why: 'Three times its weight, like landing after driving over game objects.', gf: 3, loads: [] });
  return cases;
}
export { MAT };
