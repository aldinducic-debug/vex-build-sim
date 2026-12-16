// Drive mode: the robot you built on a 12 ft field, driven with the keyboard or a gamepad. The drivetrain, its gearing
// and its grip come from the model (drivesim.js); arms, lifts, claws and intakes move along the paths the Motion tab
// finds, at the speed their motors manage under load.
import * as THREE from 'three';
import * as DS from './drivesim.js';
import * as MO from './motion.js';
import { IN } from './parts.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ft = v => (v / 0.3048).toFixed(1);
const KEYS = [['r', 'f'], ['t', 'g'], ['y', 'h'], ['u', 'j']];
const PADS = [[5, 7], [4, 6], [3, 0], [2, 1]];   // R1/R2, L1/L2, Y/A, X/B
const DT = 0.001;

export function initDrive(ctx) {
  const { scene, orbit, meshes, sun } = ctx;
  let on = false, sim = null, rigR = null, acts = [], its = null, mech = null, keys = new Set(), last = 0, raf = 0, camMode = 'follow', layT = 0, layDirty = false, meas = null, err = null;
  const posesNow = new Map();

  /* ---------- the field ---------- */
  const field = new THREE.Group(); field.visible = false; scene.add(field);
  {
    const W = DS.FIELD;
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { g.fillStyle = (i + j) % 2 ? '#3b3e44' : '#404349'; g.fillRect(i * 512 / 6, j * 512 / 6, 512 / 6, 512 / 6); }
    g.strokeStyle = '#3e4249'; g.lineWidth = 2; for (let i = 0; i <= 6; i++) { g.beginPath(); g.moveTo(i * 512 / 6, 0); g.lineTo(i * 512 / 6, 512); g.stroke(); g.beginPath(); g.moveTo(0, i * 512 / 6); g.lineTo(512, i * 512 / 6); g.stroke(); }
    g.strokeStyle = '#e8e8e8'; g.lineWidth = 4; g.beginPath(); g.moveTo(256, 0); g.lineTo(256, 512); g.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, 2 * W).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
    floor.position.y = -0.01; floor.receiveShadow = true; field.add(floor);
    const rail = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.7, roughness: 0.35 }), poly = new THREE.MeshStandardMaterial({ color: 0xcfe3ff, transparent: true, opacity: 0.18, roughness: 0.1, depthWrite: false });
    for (const [x, z, ry] of [[0, -W, 0], [0, W, 0], [-W, 0, Math.PI / 2], [W, 0, Math.PI / 2]]) {
      const wall = new THREE.Group(); wall.position.set(x, 0, z); wall.rotation.y = ry;
      const p = new THREE.Mesh(new THREE.BoxGeometry(2 * W + 2, 11, 0.2), poly); p.position.y = 5.5; wall.add(p);
      for (const y of [0.6, 11.2]) { const r = new THREE.Mesh(new THREE.BoxGeometry(2 * W + 2, 1.2, 1.2), rail); r.position.set(0, y, 0); r.castShadow = true; wall.add(r); }
      field.add(wall);
    }
  }
  const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x4c8dff, transparent: true, opacity: 0.7 }));
  trail.frustumCulled = false; field.add(trail); const trailPts = [];

  /* ---------- set up from the model ---------- */
  function prepare() {
    err = null; acts = []; meas = null;
    const st = ctx.motionState(); its = st.its; mech = st.mech;
    if (!its.length) { err = 'Nothing to drive yet: build a robot first.'; return; }
    const F = ctx.front();
    rigR = DS.rig(its, mech, F);
    const lay = DS.layout(its);
    if (!lay) { err = 'The robot has no mass.'; return; }
    // mechanisms: every motor or cylinder that doesn't drive a wheel, grouped when they move the same thing
    const driveIt = new Set(rigR.drive.map(m => m.it));
    const cand = st.drivers.filter(d => !driveIt.has(d.motor));
    const strings = ctx.moStrings ? ctx.moStrings(mech, its) : [];
    for (const d of cand) {
      if (acts.some(a => a.drivers.includes(d))) continue;
      let res; try { res = MO.sweep(mech, d, { strings }); } catch { res = null; }
      if (!res?.ok || res.frames.length < 2) continue;
      const same = cand.filter(o => o !== d && o.type === d.type && (o.type === 'piston' ? o.B === d.B || res.moving.has(o.B) : res.moving.has(o.B)));
      let an = null; try { an = MO.analyze(mech, d, res, { strings, motorsLike: dr => its.filter(i => i.p.kind === 'motor' && i.p.params.role === dr.motor.p.params.role && mech.drivers.some(x => x.motor === i && x.B !== x.A)) }); } catch { }
      const spin = res.stops?.plus?.what === 'spin';
      const cart = d.type === 'piston' ? 0 : +d.motor.p.params.cart || 200;
      const i0 = res.frames.findIndex(f => f.θ === 0);
      acts.push({ drivers: [d, ...same], res, an, spin, piston: d.type === 'piston', θ: 0, lo: res.frames[0].θ, hi: res.frames[res.frames.length - 1].θ, i0, wf: cart / 60 * 2 * Math.PI, parent: d.A,
        name: d.type === 'piston' ? d.cyl.p.name : (same.length ? `${d.motor.p.name} + ${same.length}` : d.motor.p.name), kind: spin ? 'spins' : d.type === 'piston' ? 'cylinder' : (an?.kind?.name || 'arm').toLowerCase(), stall: false });
      if (acts.length >= KEYS.length) break;
    }
    // parents first, so a claw on an arm rides the arm
    acts.sort((a, b) => (a.parent === mech.ground ? 0 : 1) - (b.parent === mech.ground ? 0 : 1));
    sim = new DS.Sim(rigR, lay, { coast: ctx.settings().brake !== 'brake' });
    const st0 = ctx.settings().start || 'centre';
    const S = startPose(st0, lay); sim.reset(S[0], S[1], S[2]);
    try { meas = DS.measure(rigR, lay); } catch (e) { meas = null; console.warn(e); }
  }
  function startPose(k, lay) {
    const half = Math.max(...lay.box.getSize(new V()).toArray().filter((_, i) => i !== 1)) / 2;
    if (k === 'wall') return [0, DS.FIELD - half - 2, 0];
    if (k === 'corner') return [-DS.FIELD + half + 4, DS.FIELD - half - 4, 0];
    return [0, 0, 0];
  }

  /* ---------- mechanisms ---------- */
  function framePose(a) {
    const F = a.res.frames; let θ = a.θ;
    if (a.spin) { const span = a.hi - a.lo; θ = ((θ - a.lo) % span + span) % span + a.lo; }
    let i = 0; while (i < F.length - 2 && F[i + 1].θ < θ) i++;
    const f0 = F[i], f1 = F[Math.min(F.length - 1, i + 1)], s = f1.θ === f0.θ ? 0 : Math.max(0, Math.min(1, (θ - f0.θ) / (f1.θ - f0.θ)));
    const out = new Map();
    for (const [b, p0] of f0.poses) { const p1 = f1.poses.get(b) || p0; out.set(b, { t: p0.t.clone().lerp(p1.t, s), q: p0.q.clone().slerp(p1.q, s) }); }
    const k = Math.round(i + s); a.load = a.an?.curve?.[Math.min(a.an.curve.length - 1, k)] ? Math.abs(a.an.curve[k].tg) / Math.max(1e-9, a.an.cap) : 0;
    return out;
  }
  function updatePoses() {
    posesNow.clear();
    for (const a of acts) {
      const local = framePose(a), par = posesNow.get(a.parent);
      for (const b of a.res.moving) {
        const p = local.get(b); if (!p) continue;
        if (par) posesNow.set(b, { q: par.q.clone().multiply(p.q), t: p.t.clone().applyQuaternion(par.q).add(par.t) });
        else posesNow.set(b, p);
      }
    }
  }
  const bodyOf = id => mech.partBody.get(id) ?? mech.rider.get(id);
  function posedItems() {
    const M = new THREE.Matrix4();
    return its.map(it => { const ps = posesNow.get(bodyOf(it.p.id)); if (!ps) return it; const m = M.compose(ps.t, ps.q, new V(1, 1, 1)).clone().multiply(it.m); return { ...it, m, box: it.box.clone().applyMatrix4(M.compose(ps.t, ps.q, new V(1, 1, 1))) }; });
  }
  function moveActs(dt, pad) {
    let moved = false;
    acts.forEach((a, i) => {
      const [up, dn] = KEYS[i]; let u = (keys.has(up) ? 1 : 0) - (keys.has(dn) ? 1 : 0);
      if (pad) u += (pad.buttons[PADS[i][0]]?.pressed ? 1 : 0) - (pad.buttons[PADS[i][1]]?.pressed ? 1 : 0);
      u = Math.max(-1, Math.min(1, u)); a.u = u;
      if (a.piston) { if (u) a.target = u > 0 ? a.hi : a.lo; if (a.target == null) return; const d = a.target - a.θ; if (Math.abs(d) < 1e-4) return; a.θ += Math.sign(d) * Math.min(Math.abs(d), 25 * dt); moved = true; return; }
      if (!u) return;
      const load = a.load || 0; a.stall = !a.spin && load >= 1;
      const v = a.wf * (a.spin ? 1 : Math.max(0, 1 - load)); if (!v) return;
      let θ = a.θ + u * v * dt; if (!a.spin) θ = Math.max(a.lo, Math.min(a.hi, θ));
      if (θ !== a.θ) { a.θ = θ; moved = true; }
    });
    if (moved) { updatePoses(); if (!acts.every(a => a.spin)) layDirty = true; }
  }

  /* ---------- draw the robot where the sim has it ---------- */
  const Mw = new THREE.Matrix4(), Mt = new THREE.Matrix4(), tmpS = new V();
  function place() {
    sim.matrix(Mw); const mats = new Map();
    for (const it of its) {
      const m = meshes.get(it.p.id); if (!m) continue;
      const ps = posesNow.get(bodyOf(it.p.id));
      const W = ps ? Mw.clone().multiply(Mt.compose(ps.t, ps.q, new V(1, 1, 1))).multiply(it.m) : Mw.clone().multiply(it.m);
      W.decompose(m.position, m.quaternion, tmpS); m.updateMatrixWorld(); mats.set(it.p.id, m.matrixWorld);
    }
    ctx.restrings(id => mats.get(id) || meshes.get(id)?.matrixWorld);
  }

  /* ---------- input ---------- */
  const DRIVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', ' ', ...KEYS.flat()]);
  addEventListener('keydown', e => {
    if (!on || e.target.matches?.('input,textarea,select') || !$('#home').hidden) return;
    const k = e.key.toLowerCase();
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (k === 'c') { camMode = { follow: 'chase', chase: 'top', top: 'follow' }[camMode]; aim(true); hud(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (k === 'backspace' || k === 'home') { reset(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (DRIVE_KEYS.has(k)) { keys.add(k); e.preventDefault(); e.stopImmediatePropagation(); }
    else if (/^[a-z]$/.test(k) || k === ' ' || k === 'tab' || k === 'delete') { e.preventDefault(); e.stopImmediatePropagation(); }   // no build tools while driving
  }, true);
  addEventListener('keyup', e => { keys.delete(e.key.toLowerCase()); if (e.key === 'Shift') keys.delete('shift'); }, true);
  addEventListener('blur', () => keys.clear());
  function sticks() {
    const k = keys, ax = (p, n) => (k.has(p) ? 1 : 0) - (k.has(n) ? 1 : 0);
    let f = Math.max(-1, Math.min(1, ax('w', 's') + ax('arrowup', 'arrowdown'))), t = Math.max(-1, Math.min(1, ax('d', 'a') + ax('arrowright', 'arrowleft'))), s = ax('e', 'q');
    const slow = k.has('shift') ? 0.35 : 1; let pad = null;
    for (const g of navigator.getGamepads?.() || []) if (g?.connected) { pad = g; break; }
    if (pad) { const dz = v => Math.abs(v) < 0.08 ? 0 : v; f += -dz(pad.axes[1] || 0); t += dz(pad.axes[2] || 0); s += dz(pad.axes[0] || 0); }
    const cl = v => Math.max(-1, Math.min(1, v)) * slow;
    return { f: cl(f), t: cl(t) * 0.85, s: cl(s), pad };
  }

  /* ---------- camera ---------- */
  let lastPos = null;
  function aim(jump) {
    const cam = ctx.getCam(), p = sim.x.clone().divideScalar(IN);
    if (camMode === 'top') { orbit.enabled = false; cam.position.set(0, 230, 0.01); cam.lookAt(0, 0, 0); orbit.target.set(0, 0, 0); return; }
    if (camMode === 'chase') {
      orbit.enabled = false; const h = sim.heading(), back = new V(-Math.sin(h), 0, Math.cos(h));
      const want = p.clone().addScaledVector(back, 46).add(new V(0, 26, 0));
      if (jump) cam.position.copy(want); else cam.position.lerp(want, 0.08);
      cam.lookAt(p.x, p.y + 4, p.z); orbit.target.set(p.x, p.y + 4, p.z); return;
    }
    orbit.enabled = true;
    if (jump || !lastPos) { orbit.target.copy(p); if (jump) cam.position.copy(p).add(new V(38, 34, 52)); }
    else { const d = p.clone().sub(lastPos); orbit.target.add(d); cam.position.add(d); }
    lastPos = p;
  }

  /* ---------- loop ---------- */
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!sim) return;
    const real = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    const st = sticks(); moveActs(real, st.pad);
    if (layDirty && now - layT > 60) { layDirty = false; layT = now; const lay = DS.layout(posedItems()); if (lay) sim.setLayout(lay); }
    const cmd = sim.commands(st.f, st.s, st.t);
    const n = Math.round(real / DT);
    for (let i = 0; i < n; i++) sim.step(DT, cmd);
    place(); aim(false);
    const p = sim.x.clone().divideScalar(IN);
    sun.position.set(p.x + 30, 60, p.z + 25); sun.target.position.copy(p); sun.target.updateMatrixWorld();
    const lp = trailPts[trailPts.length - 1];
    if (!lp || lp.distanceTo(p) > 1.5) { trailPts.push(new V(p.x, 0.05, p.z)); if (trailPts.length > 600) trailPts.shift(); trail.geometry.setFromPoints(trailPts); }
    if (now - (frame.t || 0) > 120) { frame.t = now; live(); }
  }

  /* ---------- panel ---------- */
  function reset() {
    if (!sim) return;
    acts.forEach(a => { a.θ = 0; a.target = null; }); updatePoses(); layDirty = true;
    const S = startPose(ctx.settings().start || 'centre', sim.lay); sim.reset(S[0], S[1], S[2]);
    trailPts.length = 0; trail.geometry.setFromPoints([]); aim(true);
  }
  const TYPE = { tank: 'Tank drive', 'h-drive': 'H-drive (tank plus a sideways wheel)', holonomic: 'Holonomic drive (X or asterisk)', odd: 'One-sided drive', none: 'No drive' };
  function render() {
    const el = $('#drive'); if (!el) return;
    if (err) { el.innerHTML = `<p class="note">${esc(err)}</p>`; return; }
    const R = rigR, S = ctx.settings();
    const mrows = R.drive.map(m => {
      const wr = Math.abs(m.ratio) * m.cart, r = Math.abs(m.ratio);
      return `<div class="rowi" data-hl="${m.id}"><span>${esc(m.name)}<small> · ${m.side === 'strafe' ? 'sideways' : m.side === 'middle' ? 'centre' : `robot’s ${m.side}`}</small></span><span>${r === 1 ? 'direct' : r > 1 ? `geared up ${r.toFixed(2)}:1` : `geared down 1:${(1 / r).toFixed(2)}`} · ${Math.round(wr)} rpm</span></div>`;
    }).join('');
    const wrows = R.onFloor.map(w => `<div class="rowi" data-hl="${w.id}"><span>${esc(w.name)}</span><span>${w.fixed ? '<b class="bad">bolted solid</b>' : w.drive.length ? `driven by ${w.drive.length} motor${w.drive.length > 1 ? 's' : ''}` : 'free (idler)'}</span></div>`).join('');
    const ctl = acts.map((a, i) => `<div class="rowi"><span><kbd>${KEYS[i][0].toUpperCase()}</kbd> <kbd>${KEYS[i][1].toUpperCase()}</kbd> ${esc(a.name)}</span><span>${esc(a.kind)}</span></div>`).join('');
    el.innerHTML = `
      <h3>Controls</h3>
      <div class="rowi"><span><kbd>W</kbd> <kbd>S</kbd> forward, back · <kbd>A</kbd> <kbd>D</kbd> turn</span><span>or arrows</span></div>
      ${R.type === 'holonomic' || R.type === 'h-drive' ? '<div class="rowi"><span><kbd>Q</kbd> <kbd>E</kbd> strafe</span><span></span></div>' : ''}
      ${ctl}
      <div class="rowi"><span><kbd>Shift</kbd> slow · <kbd>C</kbd> camera · <kbd>Backspace</kbd> reset</span><span></span></div>
      <p class="note">A gamepad works too: left stick drives, right stick turns, R1/R2 and L1/L2 run the first two mechanisms.</p>
      <div class="f"><label for="dv-start">Start</label><select id="dv-start">${[['centre', 'Field centre'], ['wall', 'Against the near wall'], ['corner', 'Near corner']].map(([v, l]) => `<option value="${v}"${(S.start || 'centre') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="f"><label for="dv-brake">When you let go</label><select id="dv-brake"><option value="coast"${S.brake !== 'brake' ? ' selected' : ''}>Coast</option><option value="brake"${S.brake === 'brake' ? ' selected' : ''}>Brake</option></select></div>
      <h3>Live</h3>
      <div class="figs" id="dv-figs"></div>
      <div id="dv-live"></div>
      <h3>Drivetrain</h3>
      <p class="note">${TYPE[R.type] || R.type}. Read from your model: the wheels that touch the floor, and the motor, gears and chain that turn each one.${R.drive.length ? ' Motors that spin the wrong way are reversed for you, as you would in code.' : ''}</p>
      ${R.warn.map(w => `<div class="chk"><i class="bad">!</i><div>${esc(w.t)}</div></div>`).join('')}
      ${mrows || '<p class="note">No motor turns a wheel that touches the floor, so the robot can’t drive. Put a motor on a wheel’s shaft, or gear it to one.</p>'}
      ${wrows}
      ${meas ? `<h3>Measured on the field</h3>
      <div class="figs">
        <div class="fig"><b>${ft(meas.top)} ft/s</b><span>top speed</span></div>
        <div class="fig"><b>${meas.t95 ? meas.t95.toFixed(2) + ' s' : '—'}</b><span>to reach it</span></div>
        <div class="fig"><b>${Math.round(meas.push)} N</b><span>push against a wall</span></div>
        <div class="fig"><b>${Math.round(meas.turn)}°/s</b><span>turning on the spot</span></div>
      </div>
      <p class="note">${meas.slips ? 'Pushing a wall, the wheels slip before the motors stall: more grip (traction wheels) would push harder.' : 'Pushing a wall, the motors stall before the wheels slip: gear down or add motors to push harder.'} From the same physics you drive with.</p>` : ''}`;
    $('#dv-start').onchange = e => { S.start = e.target.value; ctx.save(); reset(); };
    $('#dv-brake').onchange = e => { S.brake = e.target.value; ctx.save(); sim.coast = S.brake !== 'brake'; };
    live();
  }
  function live() {
    const figs = $('#dv-figs'), lv = $('#dv-live'); if (!figs || !sim) return;
    const s = sim.status();
    figs.innerHTML = `<div class="fig"><b>${ft(Math.abs(s.fwd))} ft/s</b><span>speed</span></div><div class="fig"><b>${ft(s.top)} ft/s</b><span>fastest so far</span></div>`;
    const bar = v => `<i class="bar"><i style="width:${Math.min(100, v * 100).toFixed(0)}%;background:${v > 0.9 ? 'var(--bad)' : v > 0.6 ? 'var(--warn)' : 'var(--ok)'}"></i></i>`;
    lv.innerHTML = s.motors.map(x => `<div class="rowi"><span>${esc(x.m.name)}</span><span>${Math.round(x.rpm)} rpm ${bar(x.load)}</span></div>`).join('') +
      acts.filter(a => !a.spin && !a.piston).map(a => `<div class="rowi"><span>${esc(a.name)}</span><span>${a.stall ? '<b class="bad">too heavy to lift</b>' : `holding ${Math.round((a.load || 0) * 100)}%`} ${bar(a.load || 0)}</span></div>`).join('');
    hud(s);
  }
  function hud(s = sim?.status()) {
    const h = $('#drivehud'); if (!h || !s) return;
    const warn = s.fallen ? 'The robot fell over. Backspace resets it.' : s.lifted.length && s.lifted.length < sim.wh.length ? `Tipping: ${s.lifted.length} wheel${s.lifted.length > 1 ? 's' : ''} off the floor` : s.slipping.length ? 'Wheels slipping' : s.wall ? 'Against the wall' : '';
    h.innerHTML = `<b>${ft(Math.abs(s.fwd))}</b><span>ft/s</span>${warn ? `<em class="${s.fallen || s.lifted.length ? 'bad' : ''}">${esc(warn)}</em>` : ''}<small>Camera: ${camMode} (C)</small>`;
  }

  return {
    show() {
      on = true; prepare(); render();
      field.visible = true; ctx.setBuildScenery(false);
      if (sim) { updatePoses(); place(); aim(true); }
      last = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
      $('#drivehud').hidden = !sim;
    },
    hide() {
      if (!on) return; on = false; cancelAnimationFrame(raf); raf = 0; keys.clear();
      field.visible = false; ctx.setBuildScenery(true); orbit.enabled = true; lastPos = null;
      sun.position.set(30, 60, 25); sun.target.position.set(0, 0, 0); sun.target.updateMatrixWorld();
      trailPts.length = 0; trail.geometry.setFromPoints([]);
      $('#drivehud').hidden = true; sim = null; ctx.sync();
    },
    refresh() { if (on) this.show(); },
    get on() { return on; },
    get sim() { return sim; }, get rig() { return rigR; }, get acts() { return acts; }, get meas() { return meas; }, keys,
  };
}
