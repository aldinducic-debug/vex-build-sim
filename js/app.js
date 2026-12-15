import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import * as P from './parts.js';
import * as A from './analysis.js';
import { starter } from './templates.js';
import * as M from './models.js';
import * as RC from './robotcheck.js';
import { initAuton } from './autonui.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const V = THREE.Vector3;
const KEY = 'vexsim:project:v1';
const uid = () => Math.random().toString(36).slice(2, 10);
const r4 = v => Math.round(v * 1e4) / 1e4;
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const lb = kg => kg * 2.20462;

/* ---------- state ---------- */
let parts = [], loads = [], settings = defaults(), deformOn = true, checkSel = null, ver = 0;
let sel = [], hover = null, tool = 'select';
let undoS = [], redoS = [];
let fea = null, buildStep = -1, wire = false;
function defaults() {
  return { g: 1, drive: { n: '', cart: '', watt: 11, d: '', gA: 1, gB: 1, mass: '', mu: '', crr: 0.03, frac: 100, eta: 0.9 },
    arm: { L: 12, payload: 300, armMass: 150, n: '', cart: '', watt: 11, gA: '', gB: '', mub: 0.25, shaft: 0.25, eta: 0.9 },
    check: { v: {}, ok: {} }, auton: { code: null, start: 'red-left' } };
}

/* ---------- renderer & scene ---------- */
const vp = $('#vp'), canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x2a2c30);
const persp = new THREE.PerspectiveCamera(38, 1, 0.1, 3000); persp.position.set(30, 24, 34);
const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -2000, 3000);
let cam = persp;
const orbit = new OrbitControls(cam, canvas);
orbit.target.set(0, 5, 0); orbit.enableDamping = true; orbit.dampingFactor = 0.12;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
scene.add(new THREE.HemisphereLight(0xe6edff, 0x3a3d44, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.4); sun.position.set(30, 60, 25); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 200 }); sun.shadow.bias = -0.0005;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbcd0ff, 0.7); fill.position.set(-30, 20, -20); scene.add(fill);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.28 }));
ground.receiveShadow = true; scene.add(ground);
const grid1 = new THREE.GridHelper(96, 96, 0x3c4047, 0x33363c); grid1.position.y = 0.002; scene.add(grid1);
const grid2 = new THREE.GridHelper(96, 8, 0x4d525a, 0x4d525a); grid2.position.y = 0.004; scene.add(grid2);
const group = new THREE.Group(); scene.add(group);
const overlay = new THREE.Group(); scene.add(overlay);
const feaG = new THREE.Group(); scene.add(feaG);
const meshes = new Map();

const tc = new TransformControls(cam, canvas); tc.setSize(0.9); scene.add(tc);
const pivot = new THREE.Object3D(); scene.add(pivot);
let drag = null;

function resize() {
  const w = vp.clientWidth, h = vp.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); persp.aspect = w / h; persp.updateProjectionMatrix(); fitOrtho();
}
function fitOrtho() {
  const w = vp.clientWidth || 1, h = vp.clientHeight || 1, d = cam.position.distanceTo(orbit.target);
  const half = Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)) * (cam === ortho ? d / ortho.zoom * ortho.zoom : d);
  ortho.left = -half * w / h; ortho.right = half * w / h; ortho.top = half; ortho.bottom = -half; ortho.updateProjectionMatrix();
}
const ro = new ResizeObserver(resize); ro.observe(vp);
function setCam(c) { cam = c; orbit.object = c; tc.camera = c; orbit.update(); }
function toggleOrtho() {
  if (cam === persp) { ortho.position.copy(persp.position); ortho.quaternion.copy(persp.quaternion); ortho.zoom = 1; fitOrtho(); setCam(ortho); }
  else { const d = persp.position.clone().copy(ortho.position).sub(orbit.target); const dist = d.length() / ortho.zoom; persp.position.copy(orbit.target).add(d.normalize().multiplyScalar(dist)); setCam(persp); }
  $('[data-view=ortho]').setAttribute('aria-pressed', cam === ortho);
}

/* ---------- meshes ---------- */
function sync() {
  const ids = new Set(parts.map(p => p.id));
  for (const [id, m] of meshes) if (!ids.has(id)) { group.remove(m); m.material.dispose(); meshes.delete(id); }
  const order = buildOrder();
  for (const p of parts) {
    let m = meshes.get(p.id); const key = P.meshKey(p);
    if (!m || m.userData.key !== key) { if (m) { group.remove(m); m.material.dispose(); } m = P.makeMesh(p); m.userData = { id: p.id, key }; group.add(m); meshes.set(p.id, m); }
    m.position.fromArray(p.pos); m.quaternion.fromArray(p.quat); m.material.wireframe = wire;
    m.visible = !p.hidden && (buildStep < 0 || order.indexOf(p.id) <= buildStep);
    m.updateMatrixWorld();
  }
  paint();
}
function paint() {
  const order = buildStep >= 0 ? buildOrder() : null;
  for (const [id, m] of meshes) {
    if (fea && fea.ok) continue;
    const s = sel.includes(id), cur = order && order[buildStep] === id;
    m.material.emissive.setHex(cur ? 0x2f8f4f : s ? 0x1d5fd6 : hover === id ? 0x2a2d33 : 0);
    m.material.emissiveIntensity = s || cur ? 0.6 : 1;
  }
}
const partById = id => parts.find(p => p.id === id);
function items() {
  return parts.filter(p => !p.hidden).map(p => { const m = meshes.get(p.id); m.updateMatrixWorld(); return { p, m: m.matrixWorld.clone(), box: new THREE.Box3().setFromObject(m) }; });
}

/* ---------- history ---------- */
const snapshot = () => JSON.stringify({ parts, loads });
function pushUndo() { undoS.push(snapshot()); if (undoS.length > 120) undoS.shift(); redoS.length = 0; }
function act(fn) { pushUndo(); fn(); changed(); }
function restore(s) { const o = JSON.parse(s); parts = o.parts; loads = o.loads || []; sel = sel.filter(id => partById(id)); changed(); }
function undo() { if (!undoS.length) return toast('Nothing to undo'); redoS.push(snapshot()); restore(undoS.pop()); }
function redo() { if (!redoS.length) return toast('Nothing to redo'); undoS.push(snapshot()); restore(redoS.pop()); }
let saveT;
function changed() {
  ver++; checkSel = null;
  clearFea(); sync(); gizmo(); renderOutliner(); renderProps(); renderMass(); renderStressPanel(); renderDrive(); renderArm();
  if (!$('#pane-build').hidden) renderBuild();
  if (!$('#pane-check').hidden) renderCheck();
  drawOverlays(); status();
  clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(project())); } catch { } }, 300);
}
const project = () => ({ app: 'vex-build-sim', version: 1, parts, loads, settings });
function loadProject(o, push = true) {
  if (!o || !Array.isArray(o.parts)) throw new Error('Not a VEX build sim design');
  for (const p of o.parts) if (!P.KINDS[p.kind]) throw new Error(`Unknown part kind: ${p.kind}`);
  if (push) pushUndo();
  parts = o.parts.map(p => ({ id: String(p.id || uid()), name: String(p.name || P.label(p)), kind: p.kind, params: { ...P.LIB.find(l => l.kind === p.kind)?.params, ...p.params }, pos: p.pos.map(Number), quat: p.quat.map(Number), mass: p.mass ?? null, hidden: !!p.hidden, ...(p.link ? { link: String(p.link) } : {}) }));
  settings = { ...defaults(), ...(o.settings || {}) };
  settings.drive = { ...defaults().drive, ...(o.settings?.drive || {}) }; settings.arm = { ...defaults().arm, ...(o.settings?.arm || {}) };
  settings.check = { v: {}, ok: {}, ...(o.settings?.check || {}) }; settings.auton = { ...defaults().auton, ...(o.settings?.auton || {}) };
  sync();
  loads = (o.loads || []).map(L => {
    const m = meshes.get(L.partId); if (!m) return null;
    const local = L.local || m.worldToLocal(new V(...L.world)).toArray().map(r4);
    return { id: L.id || uid(), partId: L.partId, local, dir: L.dir || [0, -1, 0], N: +L.N || 10 };
  }).filter(Boolean);
  sel = []; changed(); frame(true);
}

/* ---------- selection & gizmo ---------- */
function select(ids, add = false) {
  if (add) { for (const id of ids) { const i = sel.indexOf(id); if (i >= 0) sel.splice(i, 1); else sel.push(id); } }
  else sel = [...ids];
  paint(); gizmo(); renderOutliner(); renderProps(); status();
}
function gizmo() {
  const prim = sel.length ? meshes.get(sel[sel.length - 1]) : null;
  if (prim && (tool === 'move' || tool === 'rotate') && buildStep < 0) {
    pivot.position.copy(prim.position);
    pivot.quaternion.copy($('#space').value === 'local' ? prim.quaternion : new THREE.Quaternion());
    pivot.updateMatrixWorld(); tc.attach(pivot); tc.setMode(tool === 'move' ? 'translate' : 'rotate');
    tc.setSpace($('#space').value);
    const st = +$('#snapT').value, sr = +$('#snapR').value;
    tc.setTranslationSnap(st || null); tc.setRotationSnap(sr ? THREE.MathUtils.degToRad(sr) : null);
  } else tc.detach();
}
tc.addEventListener('dragging-changed', e => {
  orbit.enabled = !e.value;
  if (e.value) {
    pushUndo(); pivot.updateMatrixWorld();
    drag = { inv: pivot.matrixWorld.clone().invert(), start: sel.map(id => { const m = meshes.get(id); m.updateMatrix(); return [id, m.matrix.clone()]; }) };
  } else if (drag) {
    for (const id of sel) { const p = partById(id); p.pos = p.pos.map(r4); p.quat = p.quat.map(v => Math.round(v * 1e6) / 1e6); }
    drag = null; justDragged = true; changed();
  }
});
tc.addEventListener('objectChange', () => {
  if (!drag) return;
  pivot.updateMatrixWorld();
  const D = pivot.matrixWorld.clone().multiply(drag.inv), pos = new V(), q = new THREE.Quaternion(), s = new V();
  for (const [id, M0] of drag.start) {
    const M = D.clone().multiply(M0); M.decompose(pos, q, s);
    const m = meshes.get(id), p = partById(id); m.position.copy(pos); m.quaternion.copy(q); m.updateMatrixWorld();
    p.pos = pos.toArray(); p.quat = q.toArray();
  }
  drawOverlays(); renderXform();
});
function setTool(t) {
  cancelModes(); tool = t; mate = null; if (t !== 'measure') clearMeasure();
  $$('#tools button[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t));
  gizmo(); hint();
}
const HINTS = {
  select: 'Click a part to select it, Shift-click to add more. Left-drag orbits, right-drag pans, scroll zooms.',
  move: 'Drag the arrows to move along an axis, or the squares to move in a plane. Snaps to the 0.5" hole grid.',
  rotate: 'Drag a ring to rotate. Snaps to the angle set at bottom right.',
  mate: 'Joint: click a face on the part to move, then the face it should sit against. Holes line up automatically.',
  measure: 'Click two points to measure between them.',
  load: 'Click a structural part where a force acts. Edit its size and direction under Analyze, then Stress.',
  bolt: 'Bolt: hover over a hole and click to fit a screw and nut. Shift+B bolts every overlap automatically.',
  sketch: 'Sketch plastic: click a face (or the floor) to start drawing on it.',
};
let mate = null;
function hint(t) { $('#hint').textContent = t || (tool === 'mate' && mate ? 'Now click the face it should sit against.' : HINTS[tool]); }

/* ---------- picking ---------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, cam);
  const h = ray.intersectObjects([...meshes.values()].filter(m => m.visible), false)[0];
  if (!h) return null;
  return { id: h.object.userData.id, point: h.point.clone(), n: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize() : new V(0, 1, 0), mesh: h.object };
}
function groundPoint(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, cam);
  return ray.ray.intersectPlane(new THREE.Plane(new V(0, 1, 0), 0), new V());
}
let down = null, justDragged = false;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, b: e.button, axis: tc.axis }; justDragged = false; });
canvas.addEventListener('pointerup', e => {
  if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const ok = moved < 5 && down.b === 0 && !down.axis && !justDragged; down = null;
  if (ok) click(e, pick(e));
});
let hovReq = false;
canvas.addEventListener('pointermove', e => {
  if (!e.buttons) { if (place) placeMove(e); else if (tool === 'bolt') boltMove(e); else if (sketch) { sketch.cur = sketchUV(e); drawSketch(); } }
  if (hovReq || drag || e.buttons) return; hovReq = true;
  requestAnimationFrame(() => { hovReq = false; const h = pick(e); const id = h ? h.id : null; if (id !== hover) { hover = id; paint(); canvas.style.cursor = id ? 'pointer' : ''; } });
});
canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; paint(); } });
function click(e, h) {
  if (buildStep >= 0) return;
  if (place) return placeCommit(e.shiftKey);
  if (tool === 'bolt') return boltClick(h);
  if (tool === 'sketch') return sketchClick(h, e);
  if (tool === 'measure') return measureClick(h);
  if (tool === 'load') {
    if (!h) return;
    const p = partById(h.id);
    if (!P.KINDS[p.kind].struct) return toast('Forces go on structural parts: channels, plates, shafts or standoffs.');
    const local = h.mesh.worldToLocal(h.point.clone()).toArray().map(r4);
    act(() => loads.push({ id: uid(), partId: h.id, local, dir: [0, -1, 0], N: 20 }));
    openTab('right', 'anal'); openSub('stress'); toast(`Added a 20 N force on ${p.name}`);
    return;
  }
  if (tool === 'mate') {
    if (!h) { mate = null; return hint(); }
    if (!mate) { mate = h; if (!sel.includes(h.id)) select([h.id]); return hint(); }
    if (h.id === mate.id) return;
    doMate(mate, h); mate = null; return hint();
  }
  if (!h) { if (!e.shiftKey) select([]); return; }
  select([h.id], e.shiftKey || e.ctrlKey || e.metaKey);
}

/* ---------- joint (mate) ---------- */
function doMate(a, b) {
  const ids = sel.includes(a.id) ? [...sel] : [a.id], piv = a.point.clone(), nb = b.n.clone();
  const q1 = new THREE.Quaternion().setFromUnitVectors(a.n, nb.clone().negate());
  const ma = meshes.get(a.id), mb = meshes.get(b.id);
  const inPlane = qq => { for (const v of [new V(1, 0, 0), new V(0, 1, 0), new V(0, 0, 1)]) { const w = v.applyQuaternion(qq); if (Math.abs(w.dot(nb)) < 0.7) return w.sub(nb.clone().multiplyScalar(w.dot(nb))).normalize(); } return new V(1, 0, 0); };
  const wa = inPlane(q1.clone().multiply(ma.quaternion)), wb = inPlane(mb.quaternion);
  const ang = Math.atan2(new V().crossVectors(wa, wb).dot(nb), wa.dot(wb));
  const Q = new THREE.Quaternion().setFromAxisAngle(nb, ang - Math.round(ang / (Math.PI / 2)) * (Math.PI / 2)).multiply(q1);
  const t = b.point.clone().sub(piv);
  const oA = ma.position.clone().sub(piv).applyQuaternion(Q).add(piv).add(t);
  const qbi = mb.quaternion.clone().invert(), dl = oA.clone().sub(mb.position).applyQuaternion(qbi), nl = nb.clone().applyQuaternion(qbi);
  const k = [0, 1, 2].reduce((m, i) => Math.abs(nl.getComponent(i)) > Math.abs(nl.getComponent(m)) ? i : m, 0);
  const corr = new V(); for (let i = 0; i < 3; i++) if (i !== k) corr.setComponent(i, Math.round(dl.getComponent(i) / P.PITCH) * P.PITCH - dl.getComponent(i));
  corr.applyQuaternion(mb.quaternion);
  act(() => { for (const id of ids) { const p = partById(id), m = meshes.get(id); p.pos = m.position.clone().sub(piv).applyQuaternion(Q).add(piv).add(t).add(corr).toArray().map(r4); p.quat = Q.clone().multiply(m.quaternion).toArray(); } });
  toast(`Joined ${partById(a.id).name} to ${partById(b.id).name}`);
}

/* ---------- measure ---------- */
let mPts = [], mLine = null;
function clearMeasure() { mPts = []; if (mLine) { overlay.remove(mLine); mLine = null; } $('#mlabel').hidden = true; }
function measureClick(h) {
  if (!h) return;
  if (mPts.length >= 2) clearMeasure();
  mPts.push(h.point);
  if (mPts.length === 2) {
    const g = new THREE.BufferGeometry().setFromPoints(mPts);
    mLine = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xf0b429, depthTest: false })); mLine.renderOrder = 10; overlay.add(mLine);
    const d = mPts[0].distanceTo(mPts[1]), dv = mPts[1].clone().sub(mPts[0]);
    $('#mlabel').textContent = `${d.toFixed(3)}" (${(d * 25.4).toFixed(1)} mm) · Δx ${Math.abs(dv.x).toFixed(2)} Δy ${Math.abs(dv.y).toFixed(2)} Δz ${Math.abs(dv.z).toFixed(2)}`;
    $('#mlabel').hidden = false;
  }
}

/* ---------- ghost previews ---------- */
function ghostOf(p, color = 0x4c8dff) {
  const m = P.makeMesh(p);
  Object.assign(m.material, { transparent: true, opacity: 0.55, depthWrite: false });
  m.material.emissive.setHex(color); m.material.emissiveIntensity = 0.6;
  m.castShadow = false; m.raycast = () => { }; m.renderOrder = 5; return m;
}
function inPlaneAxis(q, n) {
  for (const v of [new V(1, 0, 0), new V(0, 1, 0), new V(0, 0, 1)]) { const w = v.applyQuaternion(q); if (Math.abs(w.dot(n)) < 0.7) return w.sub(n.clone().multiplyScalar(w.dot(n))).normalize(); }
  return new V(1, 0, 0);
}
// Snap a world point on a part's face to that part's hole lattice (or the world grid on the floor).
function latticeSnap(h, point) {
  const st = +$('#snapT').value;
  if (!h) { const s = st || 0.5; return new V(Math.round(point.x / s) * s, 0, Math.round(point.z / s) * s); }
  const p = partById(h.id), m = meshes.get(h.id), inv = m.matrixWorld.clone().invert();
  const lp = point.clone().applyMatrix4(inv), ln = h.n.clone().transformDirection(inv);
  const k = [0, 1, 2].reduce((a, i) => Math.abs(ln.getComponent(i)) > Math.abs(ln.getComponent(a)) ? i : a, 0);
  if (!st) return point.clone();
  const o = P.latticeOffset(p.kind), offs = [o.x, o.y, o.z];
  for (let i = 0; i < 3; i++) if (i !== k) lp.setComponent(i, Math.round((lp.getComponent(i) - offs[i]) / P.PITCH) * P.PITCH + offs[i]);
  return lp.applyMatrix4(m.matrixWorld);
}

/* ---------- place mode: part follows the cursor ---------- */
let place = null;
function startPlace(i) {
  cancelModes();
  const L = P.LIB[i];
  if (L.kind === 'plastic') { setTool('sketch'); return; }
  place = { p: { kind: L.kind, params: structuredClone(L.params) }, name: L.name, yaw: 0, tilt: 0, pose: null };
  place.ghost = ghostOf(place.p); place.ghost.visible = false; scene.add(place.ghost);
  hint(`Placing ${L.name}: click to drop it. R turns it, T stands it up, [ and ] change length, Shift-click places another, Esc stops.`);
}
function rebuildGhost() { if (!place) return; scene.remove(place.ghost); place.ghost.material.dispose(); place.ghost = ghostOf(place.p); scene.add(place.ghost); }
function placePose(h, e) {
  const n = h ? h.n.clone() : new V(0, 1, 0), point = h ? h.point.clone() : groundPoint(e);
  if (!point) return null;
  const base = new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), place.yaw * Math.PI / 2)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new V(1, 0, 0), place.tilt * Math.PI / 2))
    .multiply(new THREE.Quaternion(...P.defaultQuat(place.p.kind)));
  let Q = new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), n).multiply(base);
  if (h) {
    const wa = inPlaneAxis(Q, n), wb = inPlaneAxis(meshes.get(h.id).quaternion, n);
    const ang = Math.atan2(new V().crossVectors(wa, wb).dot(n), wa.dot(wb));
    Q = new THREE.Quaternion().setFromAxisAngle(n, ang - Math.round(ang / (Math.PI / 2)) * (Math.PI / 2)).multiply(Q);
  }
  const g = place.ghost; g.geometry.computeBoundingBox(); const bb = g.geometry.boundingBox; let lift = Infinity;
  for (let c = 0; c < 8; c++) lift = Math.min(lift, new V(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyQuaternion(Q).dot(n));
  lift = -lift;
  return { pos: latticeSnap(h, point).add(n.multiplyScalar(lift)), quat: Q };
}
function placeMove(e) {
  const pose = placePose(pick(e), e); place.pose = pose;
  if (!pose) { place.ghost.visible = false; return; }
  place.ghost.visible = true; place.ghost.position.copy(pose.pos); place.ghost.quaternion.copy(pose.quat);
}
function placeCommit(keep) {
  if (!place?.pose) return;
  const p = { id: uid(), kind: place.p.kind, params: structuredClone(place.p.params), pos: place.pose.pos.toArray().map(r4), quat: place.pose.quat.toArray(), name: uniqueName(place.name), mass: null };
  act(() => parts.push(p));
  if (!keep) { cancelModes(); select([p.id]); }
}
function placeLength(d) {
  const pr = place.p.params;
  if ('holes' in pr) pr.holes = Math.max(1, Math.min(70, pr.holes + d));
  else if ('len' in pr && place.p.kind !== 'screw' && place.p.kind !== 'spacer') pr.len = Math.max(0.5, Math.min(24, pr.len + d * 0.5));
  else return;
  rebuildGhost(); toast(`${P.label(place.p)}: ${P.sizeText(place.p)}`);
}

/* ---------- bolt tool ---------- */
let boltPrev = null;
const solidMeshes = () => [...meshes.values()].filter(m => m.visible && !P.isHardware(partById(m.userData.id)?.kind));
// How thick is the stack of parts under this hole? Follows the screw axis through touching layers.
function stackDepth(P0, n) {
  const d = n.clone().negate();
  ray.set(P0.clone().addScaledVector(n, 0.05), d); ray.far = 4;
  const hits = ray.intersectObjects(solidMeshes(), false); ray.far = Infinity;
  const seen = []; let depth = 0, end = 0, started = false;
  for (const h of hits) {
    const t = h.distance - 0.05;
    if (seen.some(s => s.o === h.object && Math.abs(s.t - t) < 1e-4)) continue; seen.push({ o: h.object, t });
    const entering = h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(d) < 0;
    if (entering) { if (started && depth === 0 && t - end > 0.07) break; depth++; started = true; }
    else if (started) { depth = Math.max(0, depth - 1); if (depth === 0) end = t; }
  }
  return Math.max(end, 0.04);
}
function boltAt(h) {
  if (!h) return null;
  const p = partById(h.id), m = meshes.get(h.id), inv = m.matrixWorld.clone().invert();
  const hole = P.holeAt(p, h.point.clone().applyMatrix4(inv), h.n.clone().transformDirection(inv));
  if (!hole) return null;
  const wp = new V(...hole.p).applyMatrix4(m.matrixWorld), wn = new V(...hole.n).transformDirection(m.matrixWorld).normalize();
  if (screwNear(wp, wn)) return { taken: true, wp, wn };
  const grip = stackDepth(wp, wn);
  return { wp, wn, grip, len: P.screwFor(grip) };
}
function screwNear(wp, wn) {
  return parts.some(q => {
    if (q.kind !== 'screw') return false;
    const o = new V(...q.pos), dir = new V(1, 0, 0).applyQuaternion(new THREE.Quaternion(...q.quat));
    if (Math.abs(dir.dot(wn)) < 0.98) return false;
    const r = wp.clone().sub(o), along = r.dot(dir); return Math.abs(along) < 3 && r.sub(dir.multiplyScalar(along)).length() < 0.1;
  });
}
function boltParts(b) {
  const quat = new THREE.Quaternion().setFromUnitVectors(new V(1, 0, 0), b.wn.clone().negate()).toArray();
  const s = { id: uid(), kind: 'screw', params: { len: b.len }, pos: b.wp.toArray().map(r4), quat, name: '', mass: null };
  const n = { id: uid(), kind: 'nut', params: {}, pos: b.wp.clone().addScaledVector(b.wn, -b.grip).toArray().map(r4), quat, name: '', mass: null, link: s.id };
  return [s, n];
}
function pushNamed(list) { for (const p of list) { p.name = uniqueName(p.kind === 'screw' ? 'Screw' : 'Nut'); parts.push(p); } }
function boltMove(e) {
  const b = boltAt(pick(e));
  if (boltPrev) { scene.remove(boltPrev); boltPrev.traverse(o => o.material?.dispose()); boltPrev = null; }
  if (!b) { hint('Bolt: hover over a hole in metal or plastic.'); return; }
  if (b.taken) { hint('That hole already has a screw.'); return; }
  boltPrev = new THREE.Group();
  for (const q of boltParts(b)) { const g = ghostOf(q, 0x3fb86b); g.position.fromArray(q.pos); g.quaternion.fromArray(q.quat); boltPrev.add(g); }
  scene.add(boltPrev);
  hint(`Click to fit a ${b.len}" screw through ${b.grip.toFixed(2)}" of material, with a nut. Shift+B bolts everything that overlaps.`);
}
function boltClick(h) {
  const b = boltAt(h);
  if (!b || b.taken) return toast(b?.taken ? 'That hole already has a screw' : 'Click on a hole');
  act(() => pushNamed(boltParts(b)));
  if (boltPrev) { scene.remove(boltPrev); boltPrev = null; }
}

/* ---------- auto-bolt: find overlapping metal and bolt shared holes ---------- */
function autoBolt() {
  const pool = parts.filter(p => !p.hidden && P.holePlates(p).length), only = sel.length ? new Set(sel) : null;
  const plates = [];
  for (const p of pool) { const mesh = meshes.get(p.id); mesh.updateMatrixWorld(); const box = new THREE.Box3().setFromObject(mesh).expandByScalar(0.03); for (const pl of P.holePlates(p)) plates.push({ p, m: mesh.matrixWorld.clone(), pl, box }); }
  const added = []; const done = [];
  const already = (wp, wn) => screwNear(wp, wn) || done.some(([q, n]) => Math.abs(n.dot(wn)) > 0.98 && q.clone().sub(wp).sub(n.clone().multiplyScalar(q.clone().sub(wp).dot(n))).length() < 0.1);
  const axV = a => new V(a === 'x' ? 1 : 0, a === 'y' ? 1 : 0, a === 'z' ? 1 : 0);
  for (let i = 0; i < plates.length; i++) for (let j = 0; j < plates.length; j++) {
    const A = plates[i], B = plates[j];
    if (i === j || A.p.id === B.p.id || (only && !only.has(A.p.id) && !only.has(B.p.id)) || !A.box.intersectsBox(B.box)) continue;
    const ax = A.pl.axis, nA = axV(ax).transformDirection(A.m), nB = axV(B.pl.axis).transformDirection(B.m);
    if (Math.abs(nA.dot(nB)) < 0.999) continue;
    // B's plate thickness range measured along A's normal, in A's local frame
    const toA = A.m.clone().invert().multiply(B.m), bb = B.pl.b;
    let lo = Infinity, hi = -Infinity;
    for (const x of bb.x) for (const y of bb.y) for (const z of bb.z) { const c = new V(x, y, z).applyMatrix4(toA)[ax]; lo = Math.min(lo, c); hi = Math.max(hi, c); }
    const [a0, a1] = A.pl.b[ax];
    let outer, sign;
    if (Math.abs(lo - a1) < 0.02) { outer = a0; sign = -1; } else if (Math.abs(hi - a0) < 0.02) { outer = a1; sign = 1; } else continue;
    if (i > j) continue; // bolt each touching pair once, from the lower-index plate's outside
    const toB = B.m.clone().invert().multiply(A.m), shared = [];
    for (const v of P.plateHoles(A.p, A.pl)) {
      const w = new V(v.x, v.y, v.z); w.setComponent('xyz'.indexOf(ax), (lo + hi) / 2);
      const vb = w.clone().applyMatrix4(toB);
      if (P.holeOk(B.p, B.pl, { x: vb.x, y: vb.y, z: vb.z })) shared.push(new V(v.x, v.y, v.z));
    }
    if (!shared.length) continue;
    let pick2 = [shared[0]];
    if (shared.length > 1) {
      let best = [0, 0, -1];
      for (let a = 0; a < shared.length; a++) for (let b = a + 1; b < shared.length; b++) { const d = shared[a].distanceTo(shared[b]); if (d > best[2]) best = [a, b, d]; }
      pick2 = [shared[best[0]], shared[best[1]]];
      if (best[2] > 6) { const mid = pick2[0].clone().lerp(pick2[1], 0.5); pick2.push(shared.reduce((m, s) => s.distanceTo(mid) < m.distanceTo(mid) ? s : m)); }
    }
    for (const v of pick2) {
      v.setComponent('xyz'.indexOf(ax), outer);
      const wp = v.clone().applyMatrix4(A.m), wn = axV(ax).multiplyScalar(sign).transformDirection(A.m).normalize();
      if (already(wp, wn)) continue;
      const grip = stackDepth(wp, wn);
      added.push(...boltParts({ wp, wn, grip, len: P.screwFor(grip) })); done.push([wp, wn]);
    }
  }
  if (!added.length) return toast('No overlapping holes to bolt. Lay parts flat on each other so their holes line up.');
  act(() => pushNamed(added));
  toast(`Added ${added.length / 2} screw${added.length > 2 ? 's' : ''} with nuts`);
}

/* ---------- sketch tool: draw a polycarbonate outline on a face ---------- */
let sketch = null;
function sketchStart(h, e) {
  const n = h ? h.n.clone() : new V(0, 1, 0);
  const point = h ? h.point : groundPoint(e); if (!point) return;
  const u = h ? inPlaneAxis(meshes.get(h.id).quaternion, n) : new V(1, 0, 0), v = new V().crossVectors(n, u);
  const o = latticeSnap(h, point.clone()).addScaledVector(n, 0.002);
  sketch = { o, u, v, n, pts: [[0, 0]], cur: null, g: new THREE.Group() };
  const grid = new THREE.GridHelper(24, 96, 0x4c8dff, 0x3a4a66); grid.material.transparent = true; grid.material.opacity = 0.35;
  grid.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, n, v.clone().negate())); grid.position.copy(o);
  sketch.g.add(grid); scene.add(sketch.g); drawSketch();
  hint('Sketch: click to add corners (snaps to 0.25"). Click the first corner or press Enter to finish. Backspace undoes a corner, Esc cancels.');
}
function sketchUV(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam);
  const hit = ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(sketch.n, sketch.o), new V()); if (!hit) return null;
  const d = hit.sub(sketch.o), s = 0.25;
  return [Math.round(d.dot(sketch.u) / s) * s, Math.round(d.dot(sketch.v) / s) * s];
}
function drawSketch() {
  const g = sketch.g; while (g.children.length > 1) { const c = g.children.pop(); c.geometry.dispose(); }
  const w = ([a, b]) => sketch.o.clone().addScaledVector(sketch.u, a).addScaledVector(sketch.v, b);
  const pts = sketch.pts.map(w); if (sketch.cur) pts.push(w(sketch.cur));
  if (pts.length > 1) { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xf0b429, depthTest: false })); l.renderOrder = 12; g.add(l); }
  for (const p of sketch.pts.map(w)) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: 0xf0b429, depthTest: false })); d.position.copy(p); d.renderOrder = 12; g.add(d); }
  if (sketch.cur && sketch.pts.length) { const [a, b] = sketch.cur, [a0, b0] = sketch.pts[sketch.pts.length - 1]; $('#mlabel').hidden = false; $('#mlabel').textContent = `${Math.hypot(a - a0, b - b0).toFixed(2)}"`; const m = w(sketch.cur).project(cam); $('#mlabel').style.left = ((m.x + 1) / 2 * vp.clientWidth) + 'px'; $('#mlabel').style.top = ((1 - m.y) / 2 * vp.clientHeight) + 'px'; }
}
function sketchClick(h, e) {
  if (!sketch) return sketchStart(h, e);
  const uv = sketchUV(e); if (!uv) return;
  const [a, b] = uv, f = sketch.pts[0], last = sketch.pts[sketch.pts.length - 1];
  if (sketch.pts.length >= 3 && Math.hypot(a - f[0], b - f[1]) < 0.2) return sketchFinish();
  if (Math.hypot(a - last[0], b - last[1]) < 0.01) return;
  sketch.pts.push(uv); drawSketch();
}
function sketchFinish() {
  if (!sketch || sketch.pts.length < 3) return toast('A plastic piece needs at least 3 corners');
  const pts = sketch.pts.slice(); if (P.polyArea(pts) < 0.05) return toast('That shape has no area');
  let a = 0; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  if (a < 0) pts.reverse();
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(sketch.u, sketch.v, sketch.n)).toArray();
  const p = { id: uid(), kind: 'plastic', params: { pts, t: 0.0625, color: 'clear' }, pos: sketch.o.toArray().map(r4), quat: q, name: uniqueName('Plastic'), mass: null };
  cancelModes(); act(() => parts.push(p)); select([p.id]); toast('Plastic piece added. Set its thickness and colour in Properties.');
}

/* ---------- quick add (Space) ---------- */
function openQuick() {
  cancelModes(); const box = $('#quick'); box.hidden = false; $('#qk').value = ''; quickList(); $('#qk').focus();
}
let qSel = 0;
function quickList() {
  const q = $('#qk').value.trim().toLowerCase();
  const res = P.LIB.map((l, i) => [l, i]).filter(([l]) => !q || q.split(/\s+/).every(w => (l.name + ' ' + l.cat).toLowerCase().includes(w))).slice(0, 8);
  qSel = Math.min(qSel, Math.max(0, res.length - 1));
  $('#qlist').innerHTML = res.map(([l, i], k) => `<button data-i="${i}" class="${k === qSel ? 'on' : ''}">${esc(l.name)}<small>${esc(l.cat)}</small></button>`).join('') || '<p class="hint">No parts match</p>';
}
$('#qk').addEventListener('input', () => { qSel = 0; quickList(); });
$('#qk').addEventListener('keydown', e => {
  const n = $$('#qlist button').length;
  if (e.key === 'ArrowDown') { qSel = (qSel + 1) % Math.max(1, n); quickList(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { qSel = (qSel - 1 + n) % Math.max(1, n); quickList(); e.preventDefault(); }
  else if (e.key === 'Enter') { const b = $$('#qlist button')[qSel]; if (b) { $('#quick').hidden = true; startPlace(+b.dataset.i); } e.preventDefault(); }
  else if (e.key === 'Escape') { $('#quick').hidden = true; e.stopPropagation(); }
});
$('#qlist').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { $('#quick').hidden = true; startPlace(+b.dataset.i); } });

function cancelModes() {
  if (place) { scene.remove(place.ghost); place.ghost.material.dispose(); place = null; }
  if (boltPrev) { scene.remove(boltPrev); boltPrev = null; }
  if (sketch) { scene.remove(sketch.g); sketch = null; $('#mlabel').hidden = true; }
  $('#quick').hidden = true; hint();
}
function changeLength(d) {
  const ps = sel.map(partById).filter(p => p && ('holes' in p.params || (p.kind === 'shaft' || p.kind === 'standoff')));
  if (!ps.length) return;
  act(() => ps.forEach(p => { if ('holes' in p.params) p.params.holes = Math.max(1, Math.min(70, p.params.holes + d)); else p.params.len = Math.max(0.5, Math.min(24, p.params.len + d * 0.5)); }));
  toast(ps.length === 1 ? `${ps[0].name}: ${P.sizeText(ps[0])}` : `Changed ${ps.length} parts`);
}

/* ---------- edit commands ---------- */
function uniqueName(base) { let n = 1; const names = new Set(parts.map(p => p.name)); while (names.has(`${base} ${n}`)) n++; return `${base} ${n}`; }
function addPart(i, at) {
  const L = P.LIB[i];
  const p = { id: uid(), kind: L.kind, params: structuredClone(L.params), pos: [0, 0, 0], quat: P.defaultQuat(L.kind), name: uniqueName(L.name), mass: null };
  const m = P.makeMesh(p); m.quaternion.fromArray(p.quat); m.updateMatrixWorld(); const bb = new THREE.Box3().setFromObject(m); m.material.dispose();
  const st = +$('#snapT').value || 0.5, sn = v => Math.round(v / st) * st;
  const x = at ? at.x : orbit.target.x, z = at ? at.z : orbit.target.z, y = at ? at.y : 0;
  p.pos = [sn(x), r4(y - bb.min.y), sn(z)];
  act(() => parts.push(p)); select([p.id]); setTool('move');
}
function duplicate() {
  if (!sel.length) return;
  const n = sel.map(id => ({ ...structuredClone(partById(id)), id: uid() }));
  n.forEach(p => { p.name = uniqueName(p.name.replace(/ \d+$/, '')); p.pos[0] = r4(p.pos[0] + 1); });
  act(() => parts.push(...n)); select(n.map(p => p.id)); setTool('move'); toast(`Duplicated ${n.length} part${n.length > 1 ? 's' : ''}`);
}
function del() {
  if (!sel.length) return; const ids = new Set(sel); parts.forEach(p => { if (p.link && ids.has(p.link)) ids.add(p.id); }); const k = ids.size;
  sel = []; act(() => { parts = parts.filter(p => !ids.has(p.id)); loads = loads.filter(l => !ids.has(l.partId)); });
  select([]); toast(`Deleted ${k} part${k > 1 ? 's' : ''}. Ctrl+Z brings ${k > 1 ? 'them' : 'it'} back.`);
}
function mirror() {
  if (!sel.length) return;
  const n = sel.map(id => P.mirrorPart(partById(id), uid()));
  act(() => parts.push(...n)); select(n.map(p => p.id)); toast('Mirrored across the centre line (x = 0)');
}
function dropToFloor() {
  if (!sel.length) return; const b = new THREE.Box3(); sel.forEach(id => b.expandByObject(meshes.get(id)));
  act(() => sel.forEach(id => { const p = partById(id); p.pos[1] = r4(p.pos[1] - b.min.y); }));
}
function arrayCopy(count, d) {
  if (!sel.length || count < 1) return; const n = [];
  for (let k = 1; k <= count; k++) for (const id of sel) { const p = { ...structuredClone(partById(id)), id: uid() }; p.name = uniqueName(p.name.replace(/ \d+$/, '')); p.pos = p.pos.map((v, i) => r4(v + d[i] * k)); n.push(p); }
  act(() => parts.push(...n)); toast(`Added ${n.length} copies`);
}
function setHidden(ids, v) { act(() => ids.forEach(id => { partById(id).hidden = v; })); }
function frame(all = false) {
  const b = new THREE.Box3();
  const ids = !all && sel.length ? sel : parts.filter(p => !p.hidden).map(p => p.id);
  ids.forEach(id => { const m = meshes.get(id); if (m) b.expandByObject(m); });
  if (b.isEmpty()) b.set(new V(-12, 0, -12), new V(12, 12, 12));
  const c = b.getCenter(new V()), r = Math.max(4, b.getSize(new V()).length() / 2);
  const dir = cam.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c); cam.position.copy(c).add(dir.multiplyScalar(r / Math.sin(THREE.MathUtils.degToRad(persp.fov / 2)) * 1.05));
  if (cam === ortho) { ortho.zoom = 1; fitOrtho(); }
  orbit.update();
}
function view(name) {
  const d = { top: [0, 1, 0.0001], front: [0, 0, 1], right: [1, 0, 0], iso: [1, 0.8, 1.15] }[name];
  const dist = cam.position.distanceTo(orbit.target);
  cam.position.copy(orbit.target).add(new V(...d).normalize().multiplyScalar(dist)); orbit.update();
}

/* ---------- overlays: CoG, start box, forces ---------- */
const cogM = (() => {
  const g = new THREE.Group();
  const s = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 16), new THREE.MeshBasicMaterial({ color: 0xf0b429, depthTest: false, transparent: true }));
  const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new V(), new V(0, -1, 0)]), new THREE.LineDashedMaterial({ color: 0xf0b429, dashSize: 0.4, gapSize: 0.3, depthTest: false }));
  s.renderOrder = ln.renderOrder = 9; g.add(s, ln); g.userData = { s, ln }; return g;
})();
overlay.add(cogM);
const boxM = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(18, 18, 18)), new THREE.LineBasicMaterial({ color: 0x3fb86b, transparent: true, opacity: 0.55 }));
overlay.add(boxM);
const arrows = new THREE.Group(); overlay.add(arrows);
let showCog = true, showBox = true;
function drawOverlays() {
  const its = items();
  if (its.length) {
    const mp = A.massProps(its);
    cogM.visible = showCog; cogM.position.copy(mp.cog);
    const h = mp.cog.y - mp.box.min.y; cogM.userData.ln.geometry.setFromPoints([new V(), new V(0, -h, 0)]); cogM.userData.ln.computeLineDistances();
    const c = mp.box.getCenter(new V()); boxM.position.set(c.x, mp.box.min.y + 9, c.z); boxM.visible = showBox;
    boxM.material.color.setHex(A.rules(its, mp).fits ? 0x3fb86b : 0xff5c5c);
  } else { cogM.visible = boxM.visible = false; }
  arrows.clear();
  if (tool === 'load' || (fea && fea.ok) || !$('#an-stress').hidden && !$('#pane-anal').hidden) for (const L of loads) {
    const m = meshes.get(L.partId); if (!m || !m.visible) continue;
    const P0 = new V(...L.local).applyMatrix4(m.matrixWorld), dir = new V(...L.dir).normalize(), len = Math.min(9, 2 + Math.sqrt(Math.abs(L.N)) * 0.7);
    const a = new THREE.ArrowHelper(dir, P0.clone().sub(dir.clone().multiplyScalar(len)), len, 0xff5c5c, 1, 0.6);
    a.traverse(o => { if (o.material) { o.material.depthTest = false; o.renderOrder = 11; } }); arrows.add(a);
  }
}

/* ---------- stress view ---------- */
function clearFea() {
  if (!fea) return; fea = null; feaG.clear();
  for (const m of meshes.values()) { m.material.vertexColors = true; m.material.color.setHex(0xffffff); m.material.transparent = false; m.material.opacity = 1; m.material.depthWrite = true; m.material.needsUpdate = true; }
  $('#legend').hidden = true; paint();
}
const heat = u => new THREE.Color().setHSL(0.62 * (1 - Math.min(1, u)), 0.85, u > 1 ? 0.45 : 0.52);
function runStress() {
  const t = $('#stressRun'); if (t) { t.disabled = true; t.textContent = 'Solving…'; }
  checkSel = null;
  setTimeout(() => {
    let r; try { r = A.solveFrame(items(), loads, +settings.g || 1); } catch (err) { r = { ok: false, msg: 'Analysis failed: ' + err.message }; }
    showFea(r); renderStressPanel();
  }, 30);
}
// paint a solved frame onto the model: heat colours, bent shape, joints, wheel supports
function showFea(r, extra = []) {
  clearFea();
  fea = r;
  if (r.ok) {
    for (const p of parts) {
      const m = meshes.get(p.id), res = r.members.get(p.id); if (!m) continue;
      m.material.emissive.setHex(0);
      if (res) { m.material.vertexColors = false; m.material.color.copy(heat(res.util)); }
      else { m.material.vertexColors = !r.floating.has(p.id); m.material.color.setHex(r.floating.has(p.id) ? 0x777777 : 0xffffff); m.material.transparent = true; m.material.opacity = 0.18; m.material.depthWrite = false; }
      m.material.needsUpdate = true;
    }
    const sc = r.maxD > 1e-9 ? 1 / (r.maxD / P.IN) : 0;
    if (deformOn && sc) {
      const pos = []; for (const [a, b] of r.lines) for (const n of [a, b]) { const d = r.disp[n]; pos.push(r.nodes[n].x + d.x / P.IN * sc, r.nodes[n].y + d.y / P.IN * sc, r.nodes[n].z + d.z / P.IN * sc); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.85 })); ls.renderOrder = 8; feaG.add(ls);
    }
    const jg = new THREE.SphereGeometry(0.16, 12, 8);
    for (const j of r.joints) { const s = new THREE.Mesh(jg, new THREE.MeshBasicMaterial({ color: heat(j.util), depthTest: false })); s.position.copy(j.p); s.renderOrder = 9; feaG.add(s); }
    const cg = new THREE.ConeGeometry(0.4, 0.8, 16);
    for (const s of r.sup) { const c = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ color: 0x3fb86b })); c.position.copy(s).add(new V(0, -0.5, 0)); feaG.add(c); }
    const wg = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    for (const w of r.wallPts || []) { const c = new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ color: 0xf0b429, depthTest: false })); c.position.copy(w); c.renderOrder = 9; feaG.add(c); }
    for (const L of extra) {
      const m = meshes.get(L.partId); if (!m) continue;
      const P0 = new V(...L.local).applyMatrix4(m.matrixWorld), dir = new V(...L.dir).normalize(), len = Math.min(9, 2 + Math.sqrt(Math.abs(L.N)) * 0.7);
      const a = new THREE.ArrowHelper(dir, P0.clone().sub(dir.clone().multiplyScalar(len)), len, 0xf0b429, 1, 0.6);
      a.traverse(o => { if (o.material) { o.material.depthTest = false; o.renderOrder = 11; } }); feaG.add(a);
    }
    $('#legend').hidden = false;
    $('#lg-note').textContent = (sc ? `White lines: bent shape, exaggerated ×${Math.round(sc)}. ` : '') + (r.wallPts?.length ? 'Yellow cubes: where the wall pushes back.' : '');
  }
  drawOverlays(); paint();
}

/* ---------- modes: build, check, auton ---------- */
let mode = 'build';
function setMode(m) {
  if (m === mode) return;
  mode = m;
  document.body.classList.remove('mode-build', 'mode-check', 'mode-auton'); document.body.classList.add('mode-' + m);
  $$('.modes button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === m));
  $$('#right .tabs button').forEach(b => b.hidden = !b.dataset.modes.split(' ').includes(m));
  $('#auton').hidden = m !== 'auton';
  cancelModes(); setTool('select');
  if (m === 'check') openTab('right', 'check');
  if (m === 'build') { const cur = $('#right .tabs button[aria-selected=true]'); if (!cur || cur.hidden) openTab('right', 'props'); if (checkSel) { checkSel = null; clearFea(); } }
  frontArrow.visible = m === 'check' && !!rcCache && !rcCache.empty;
  if (m === 'auton') auton.show(); else auton.hide();
  if (innerWidth <= 1000 && m !== 'check') $$('.panel').forEach(p => p.classList.remove('open'));
  requestAnimationFrame(resize);
}
$$('.modes button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
addEventListener('keydown', e => { if (e.altKey && !e.ctrlKey && !e.metaKey && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); setMode(['build', 'check', 'auton'][+e.key - 1]); } }, true);

/* ---------- robot check ---------- */
const frontArrow = new THREE.ArrowHelper(new V(0, 0, 1), new V(), 7, 0x3fb86b, 2.6, 1.8);
frontArrow.traverse(o => { if (o.material) { o.material.depthTest = false; o.renderOrder = 12; } }); frontArrow.visible = false; overlay.add(frontArrow);
let rcCache = null;
function rcState() {
  if (rcCache && rcCache.ver === ver && rcCache.cv === JSON.stringify(settings.check.v)) return rcCache;
  const its = items();
  if (!its.some(i => P.KINDS[i.p.kind].struct)) return rcCache = { ver, empty: true, cv: JSON.stringify(settings.check.v) };
  const g = RC.guess(its, A), cards = RC.assumptions(g, settings.drive), cfg = RC.config(g, cards, settings.check.v);
  const rules = RC.ruleChecks(its, g, cfg, A), perf = RC.performance(its, g, cfg, A), cases = RC.loadCases(its, g, cfg, perf);
  return rcCache = { ver, cv: JSON.stringify(settings.check.v), its, g, cards, cfg, rules, perf, cases, res: null };
}
function cardParts(id, S) {
  const its = S.its, role = r => its.filter(i => i.p.kind === 'motor' && i.p.params.role === r).map(i => i.p.id);
  if (id === 'drive') return [...its.filter(i => i.p.kind === 'wheel').map(i => i.p.id), ...role('drive')];
  if (id === 'intake') return role('intake');
  if (id === 'lift') return [...role('lift'), ...(S.g.lift ? S.g.lift.tips.map(t => t.partId) : [])];
  return [];
}
const sfOf = u => u > 0 ? 1 / u : Infinity, sfT = u => { const s = sfOf(u); return s > 99 ? '>99' : s.toFixed(1); };
const sfC = u => u < 0.5 ? 'ok' : u < 1 ? 'warn' : 'bad';
const icon = c => `<i class="${c}">${c === 'ok' ? '✓' : c === 'bad' ? '✕' : '!'}</i>`;
function renderCheck() {
  const S = rcState(), el = $('#check');
  if (S.empty) { frontArrow.visible = false; el.innerHTML = `<h2>Robot check</h2><p class="sec">Build a robot first (or load one), then come back. The check guesses how it works, you confirm, and it runs the rules and stress cases.</p><div class="btns"><button class="btn pri" data-cmd="starter">Load the starter robot</button></div>`; return; }
  const ok = settings.check.ok, n = S.cards.filter(c => ok[c.id]).length, all = n === S.cards.length, cv = settings.check.v;
  // front arrow on the model
  const mp = S.g.mp, c = mp.box.getCenter(new V()), F = S.cfg.F, half = Math.abs(new V().subVectors(mp.box.max, mp.box.min).dot(F)) / 2;
  frontArrow.position.set(c.x, mp.box.min.y + 0.3, c.z).addScaledVector(F, half + 1); frontArrow.setDirection(F); frontArrow.visible = mode === 'check';
  const field = (cid, f) => {
    const v = cv[cid]?.[f.k] ?? f.value;
    return `<label>${esc(f.label)}${f.type === 'sel' ? `<select data-cf="${cid}.${f.k}">${f.options.map(([o, t]) => `<option value="${o}"${String(o) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<input type="number" step="${f.step || 1}" value="${v}" data-cf="${cid}.${f.k}">`}</label>`;
  };
  const p = S.perf, d = p.drive, cfg = S.cfg;
  const perfRows = [];
  perfRows.push(['Top speed', `${(d.vTop / 0.3048).toFixed(1)} ft/s`, 'ok']);
  perfRows.push(['Across the field (12 ft)', d.marks[144] ? `${d.marks[144].toFixed(2)} s` : 'over 6 s', d.marks[144] && d.marks[144] < 4 ? 'ok' : 'warn']);
  perfRows.push(['Pushing force', `${d.push.toFixed(0)} N (${d.limit === 'traction' ? 'wheels slip first' : 'motors stall first'})`, 'ok']);
  perfRows.push(['Full-power start', `${p.aLaunch.toFixed(2)} g`, 'ok']);
  if (p.wheelie) perfRows.push(['Wheelie on a hard start', p.aLaunch > p.wheelie.margin ? `Tips back: needs ${p.wheelie.margin.toFixed(2)} g, gets ${p.aLaunch.toFixed(2)} g` : `Stays down (tips at ${p.wheelie.margin.toFixed(2)} g)`, p.aLaunch > p.wheelie.margin ? 'bad' : p.aLaunch > p.wheelie.margin * 0.8 ? 'warn' : 'ok']);
  if (p.nose) perfRows.push(['Tipping forward when braking', p.aLaunch > p.nose.margin ? `Tips forward: needs ${p.nose.margin.toFixed(2)} g, brakes at ${p.aLaunch.toFixed(2)} g` : `Stays down (tips at ${p.nose.margin.toFixed(2)} g)`, p.aLaunch > p.nose.margin ? 'bad' : p.aLaunch > p.nose.margin * 0.8 ? 'warn' : 'ok']);
  if (p.arm) perfRows.push(['Arm holding a Pin and a Cup', `${Math.round(p.arm.util * 100)}% of motor torque, 90° in ${isFinite(p.arm.t90) ? p.arm.t90.toFixed(2) + ' s' : '—'}`, p.arm.util < 0.5 ? 'ok' : p.arm.util < 0.85 ? 'warn' : 'bad']);
  const res = S.res, done = res && Object.keys(res).length === S.cases.length;
  let worst = null; if (done) for (const cs of S.cases) { const r = res[cs.id]; if (r?.ok && r.worst && (!worst || r.worst.util > worst.r.worst.util)) worst = { cs, r }; }
  const selCase = checkSel && res?.[checkSel] ? S.cases.find(x => x.id === checkSel) : null, sr = selCase && res[checkSel];
  const pn = id => esc(partById(id)?.name || 'part');
  el.innerHTML = `<h2>Robot check</h2>
    <p class="sec">Here is how the app thinks your robot works. Fix anything wrong and confirm each card. The rules, speed and stress cases below use what you confirm.</p>
    <div class="prog"><i style="width:${n / S.cards.length * 100}%"></i></div>
    <div class="rowi"><span>${n} of ${S.cards.length} confirmed</span><span>${all ? '<span class="ok">All confirmed</span>' : '<button class="link" id="rc-all">Confirm all</button>'}</span></div>
    ${S.cards.map(cd => `<div class="card${ok[cd.id] ? ' ok' : ''}" data-card="${cd.id}">
      <header title="Show these parts"><b>${esc(cd.title)}</b><small class="${ok[cd.id] ? 'ok' : 'warn'}">${ok[cd.id] ? '✓ Confirmed' : 'Check this'}</small></header>
      <p>${esc(cd.guess)}</p>
      <details${ok[cd.id] ? '' : ''}><summary>Change</summary><div class="fl">${cd.fields.map(f => field(cd.id, f)).join('')}</div></details>
      ${ok[cd.id] ? '' : `<div class="btns"><button class="btn pri" data-ok="${cd.id}">Looks right</button></div>`}
    </div>`).join('')}
    <h3>Rules <span class="muted">(Override manual)</span></h3>
    ${S.rules.map(r => `<div class="chk">${icon(r.status)}<div><b>${esc(r.rule)}</b> ${esc(r.text)}${r.detail ? `<br><span class="muted">${esc(r.detail)}</span>` : ''}</div></div>`).join('')}
    <h3>Driving</h3>
    ${perfRows.map(([a, b, cl]) => `<div class="rowi"><span>${a}</span><span class="${cl === 'ok' ? '' : cl}">${b}</span></div>`).join('')}
    <p class="note">Uses ${cfg.mass} kg, ${cfg.drive.motors} × ${cfg.drive.cart} rpm motors on ${cfg.drive.d}" ${cfg.drive.type} wheels. Change these in the cards above.</p>
    <h3>Stress cases</h3>
    <p class="note">${all ? 'Each case loads the frame the way a match does and solves it.' : 'Confirm the cards first: the cases depend on the front, the drive and the arm. You can still run them now.'}</p>
    <div class="btns"><button class="btn pri" id="rc-run">${done ? 'Run again' : `Run all ${S.cases.length} cases`}</button>${selCase ? '<button class="btn" id="rc-clear">Hide colours</button>' : ''}</div>
    ${done ? `<table class="tbl cases"><tr><th>Case</th><th class="n">Frame SF</th><th class="n">Screws SF</th><th class="n">Bend</th></tr>
      ${S.cases.map(cs => { const r = res[cs.id]; return r?.ok ? `<tr data-case="${cs.id}"${cs.id === checkSel ? ' class="on"' : ''}><td>${esc(cs.name)}</td><td class="n ${sfC(r.worst?.util || 0)}">${r.worst ? sfT(r.worst.util) : '—'}</td><td class="n ${sfC(r.worstJoint?.util || 0)}">${r.worstJoint ? sfT(r.worstJoint.util) : '—'}</td><td class="n">${(r.maxD * 1000).toFixed(1)} mm</td></tr>` : `<tr data-case="${cs.id}"><td>${esc(cs.name)}</td><td colspan="3" class="bad">${esc(r?.msg || 'failed')}</td></tr>`; }).join('')}</table>
      ${worst ? `<p class="note">${sfOf(worst.r.worst.util) < 1 ? `<b class="bad">${pn(worst.r.worst.id)} bends for good when ${esc(worst.cs.name.toLowerCase())}.</b> Brace it, box it with a second channel, or switch to steel.` : sfOf(worst.r.worst.util) < 2 ? `<b class="warn">${pn(worst.r.worst.id)} is the weak spot (${esc(worst.cs.name.toLowerCase())}, SF ${sfT(worst.r.worst.util)}).</b> It should survive, with little margin.` : `<b class="ok">The frame holds every case with a safety factor of ${sfT(worst.r.worst.util)} or more.</b>`}</p>` : ''}
      <p class="note">Click a case to colour the model. SF = yield strength ÷ stress; under 1 means a permanent bend.</p>` : ''}
    ${sr && sr.ok ? `<div class="step"><b>${esc(selCase.name)}</b><p class="note" style="margin:4px 0">${esc(selCase.why)}</p>
      ${sr.worst ? `<div class="rowi"><span>Weakest part</span><span><button class="link" data-sel="${esc(sr.worst.id)}">${pn(sr.worst.id)}</button> · ${(sr.worst.vm / 1e6).toFixed(0)} MPa</span></div>` : ''}
      ${sr.worstJoint ? `<div class="rowi"><span>Hardest-working joint</span><span>${pn(sr.worstJoint.parts[0])} to ${pn(sr.worstJoint.parts[1])}, ${sr.worstJoint.force.toFixed(0)} N</span></div>` : ''}
      ${sr.floating.size ? `<p class="note warn">${sr.floating.size} part${sr.floating.size > 1 ? 's' : ''} not connected to the wheels (grey) were left out.</p>` : ''}</div>` : ''}`;
}
function solveCases() {
  const S = rcState(); if (S.empty) return;
  const b = $('#rc-run'); if (b) { b.disabled = true; b.textContent = 'Solving…'; }
  const res = {}; let i = 0;
  const next = () => {
    if (rcCache !== S) return;
    if (i >= S.cases.length) { S.res = res; checkSel = Object.keys(res).reduce((a, k) => (res[k].ok && (!a || (res[k].worst?.util || 0) > (res[a].worst?.util || 0))) ? k : a, null); if (checkSel) showCase(checkSel); else renderCheck(); return; }
    const cs = S.cases[i++];
    try { res[cs.id] = A.solveFrame(S.its, cs.loads, cs.gf, { acc: cs.acc, wall: cs.wall }); } catch (err) { res[cs.id] = { ok: false, msg: err.message }; }
    if (b) b.textContent = `Solving ${i} of ${S.cases.length}…`;
    setTimeout(next, 0);
  };
  setTimeout(next, 20);
}
function showCase(id) {
  const S = rcState(); if (!S.res?.[id]) return;
  checkSel = id; const cs = S.cases.find(c => c.id === id);
  showFea(S.res[id], cs.loads); renderCheck();
}
$('#check').addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.cmd) { CMDS[t.dataset.cmd](); return; }
  if (t.closest('[data-ok]')) { settings.check.ok[t.closest('[data-ok]').dataset.ok] = true; save(); renderCheck(); return; }
  if (t.id === 'rc-all') { rcState().cards.forEach(c => settings.check.ok[c.id] = true); save(); renderCheck(); solveCases(); return; }
  if (t.id === 'rc-run') { solveCases(); return; }
  if (t.id === 'rc-clear') { checkSel = null; clearFea(); renderCheck(); return; }
  const row = t.closest('tr[data-case]'); if (row) { showCase(row.dataset.case); return; }
  const hd = t.closest('.card header'); if (hd) { const ids = cardParts(hd.parentElement.dataset.card, rcState()); if (ids.length) { select(ids); frame(); } return; }
});
$('#check').addEventListener('change', e => {
  const k = e.target.dataset.cf; if (!k) return;
  const [cid, f] = k.split('.'), v = e.target.value;
  settings.check.v[cid] = { ...(settings.check.v[cid] || {}), [f]: v === '' ? '' : isNaN(+v) ? v : +v };
  settings.check.ok[cid] = true; checkSel = null; clearFea(); save(); renderCheck();
  const d = [...$$('#check details')].find(x => x.closest(`[data-card="${cid}"]`)); if (d) d.open = true;
});
function autonBot() {
  const S = rcState();
  if (S.empty) return { W: 15, L: 17, v: 55, a: 120, w: 300, al: 900, intake: true, intakeBack: false, armRate: 150, armRatio: 1, fromCheck: false };
  const { g, cfg, perf } = S, v = Math.max(10, perf.vTop / 0.0254 * 0.85), a = Math.min(200, Math.max(40, 0.6 * perf.aLaunch * 9.81 / 0.0254));
  const track = Math.max(6, cfg.drive.track || g.size.W * 0.8);
  return { W: Math.max(6, g.size.W), L: Math.max(6, g.size.L), v, a, w: Math.min(720, 2 * v / track * 180 / Math.PI * 0.75), al: Math.min(2000, a / (track / 2) * 180 / Math.PI),
    intake: cfg.intake.has, intakeBack: cfg.intake.side === 'back', armRate: cfg.lift ? Math.max(30, cfg.lift.cart / cfg.lift.ratio * 6 * 0.6) : 150, armRatio: cfg.lift ? cfg.lift.ratio : 1, fromCheck: true };
}
const auton = initAuton({ getBot: autonBot, store: () => settings.auton, save, copyText });

/* ---------- panels ---------- */
function openTab(side, name) {
  const root = side === 'left' ? '#left' : '#right';
  $$(`${root} .tabs button`).forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$(`${root} .pane`).forEach(p => p.hidden = p.id !== 'pane-' + name);
  if (side === 'right') {
    if (name !== 'build' && buildStep >= 0) { buildStep = -1; sync(); }
    if (name === 'build') renderBuild();
    if (name === 'check') renderCheck();
    drawOverlays();
  }
  if (innerWidth <= 1000) $(root).classList.add('open');
}
function openSub(name) {
  $$('.sub button').forEach(b => b.setAttribute('aria-selected', b.dataset.sub === name));
  $$('.an').forEach(a => a.hidden = a.id !== 'an-' + name);
  drawOverlays();
}
$$('.tabs button').forEach(b => b.onclick = () => openTab(b.closest('#left') ? 'left' : 'right', b.dataset.tab));
$$('.sub button').forEach(b => b.onclick = () => openSub(b.dataset.sub));

// library
function renderLib() {
  const q = $('#libq').value.trim().toLowerCase();
  const cats = [...new Set(P.LIB.map(l => l.cat))];
  $('#lib').innerHTML = cats.map(c => {
    const its = P.LIB.map((l, i) => [l, i]).filter(([l]) => l.cat === c && (!q || (l.name + ' ' + c).toLowerCase().includes(q)));
    if (!its.length) return '';
    return `<h3>${c}</h3><div class="libgrid">${its.map(([l, i]) => `<button class="li" draggable="true" data-i="${i}" title="Add ${esc(l.name)}">${thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : '<span class="ph"></span>'}${esc(l.name)}</button>`).join('')}</div>`;
  }).join('') || '<p class="hint">No parts match.</p>';
}
$('#libq').oninput = renderLib;
$('#lib').addEventListener('click', e => { const b = e.target.closest('.li'); if (b) { startPlace(+b.dataset.i); if (innerWidth <= 1000) $('#left').classList.remove('open'); } });
$('#lib').addEventListener('dragstart', e => { const b = e.target.closest('.li'); if (b) e.dataTransfer.setData('text/plain', 'part:' + b.dataset.i); });
vp.addEventListener('dragover', e => e.preventDefault());
vp.addEventListener('drop', e => {
  e.preventDefault(); const d = e.dataTransfer.getData('text/plain'); if (!d.startsWith('part:')) return;
  const i = +d.slice(5); if (P.LIB[i].kind === 'plastic') return setTool('sketch');
  const h = pick(e); const at = h ? h.point : groundPoint(e); addPart(i, at);
});
const thumbs = {};
// One shared renderer works through a queue of library items, so batches added later just join the queue.
const thumbQ = []; let thumbR = null;
function makeThumbs(list = P.LIB.map((_, i) => i)) {
  thumbQ.push(...list); if (thumbR) return;
  const r = thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(144, 112);
  const s = new THREE.Scene(); s.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2)); const dl = new THREE.DirectionalLight(0xffffff, 2); dl.position.set(3, 5, 4); s.add(dl);
  const c = new THREE.PerspectiveCamera(30, 144 / 112, 0.01, 500);
  const step = () => {
    for (let k = 0; k < 6 && thumbQ.length; k++) {
      const i = thumbQ.shift(), L = P.LIB[i], m = P.makeMesh({ kind: L.kind, params: L.params });
      m.quaternion.fromArray(P.defaultQuat(L.kind)); s.add(m); m.updateMatrixWorld();
      const bb = new THREE.Box3().setFromObject(m), ctr = bb.getCenter(new V()), rad = bb.getSize(new V()).length() / 2;
      c.position.copy(ctr).add(new V(1, 0.9, 1.3).normalize().multiplyScalar(rad / Math.sin(THREE.MathUtils.degToRad(15)) * 0.9)); c.lookAt(ctr);
      r.render(s, c); thumbs[i] = r.domElement.toDataURL(); s.remove(m); m.material.dispose();
    }
    renderLib();
    if (thumbQ.length) setTimeout(step, 16); else { r.dispose(); r.forceContextLoss?.(); thumbR = null; }
  };
  step();
}

// outliner
function renderOutliner() {
  const cats = [...new Set(parts.map(p => P.KINDS[p.kind].cat))];
  $('#outl').innerHTML = parts.length ? cats.map(c => `<h3>${c}</h3>` + parts.filter(p => P.KINDS[p.kind].cat === c).map(p => `<div class="oi${sel.includes(p.id) ? ' on' : ''}" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${esc(P.sizeText(p).split(',')[0])}</small><button class="${p.hidden ? 'off' : ''}" data-eye aria-label="${p.hidden ? 'Show' : 'Hide'} ${esc(p.name)}" title="${p.hidden ? 'Show' : 'Hide'}">${p.hidden ? '○' : '●'}</button></div>`).join('')).join('') : '<p class="hint">No parts yet. Add some from the library.</p>';
}
$('#outl').addEventListener('click', e => {
  const row = e.target.closest('.oi'); if (!row) return; const id = row.dataset.id;
  if (e.target.closest('[data-eye]')) return setHidden([id], !partById(id).hidden);
  select([id], e.shiftKey || e.ctrlKey || e.metaKey);
});
$('#outl').addEventListener('dblclick', e => { const row = e.target.closest('.oi'); if (row) { select([row.dataset.id]); frame(); } });

// properties
function fieldHTML(p, [k, lab, type, ...o]) {
  const v = p.params[k];
  if (type === 'num') return `<div class="f"><label for="pf-${k}">${lab}</label><input id="pf-${k}" data-param="${k}" type="number" min="${o[0]}" max="${o[1]}" step="${o[2]}" value="${v}"></div>`;
  return `<div class="f"><label for="pf-${k}">${lab}</label><select id="pf-${k}" data-param="${k}">${o[0].map(([ov, ol]) => `<option value="${ov}"${String(ov) === String(v) ? ' selected' : ''}>${ol}</option>`).join('')}</select></div>`;
}
function renderProps() {
  const el = $('#props');
  if (!sel.length) {
    const its = items(), mp = its.length ? A.massProps(its) : null;
    el.innerHTML = `<h2>Design</h2><p class="sec">${parts.length} parts${mp ? ` · ${f1(mp.M)} kg (${f1(lb(mp.M))} lb)` : ''}</p>
      <h3>Shortcuts</h3>
      ${[['Space', 'Quick add a part by name'], ['C', 'Place a C-channel'], ['R / T', 'While placing: turn / stand up'], ['[ / ]', 'Shorter / longer (Shift: 5 holes)'], ['B', 'Bolt tool'], ['Shift+B', 'Auto-bolt overlaps'], ['P', 'Sketch plastic'], ['Q / W / E', 'Select, move, rotate'], ['J', 'Joint: face onto face'], ['M', 'Measure'], ['L', 'Add a force'], ['Ctrl+D', 'Duplicate'], ['Shift+M', 'Mirror across centre'], ['Delete / X', 'Delete'], ['H / Alt+H', 'Hide / show all'], ['F', 'Fit to view'], ['1 / 3 / 7 / 0', 'Front, right, top, iso'], ['5', 'Orthographic'], ['Ctrl+Z', 'Undo'], ['Shift+A', 'Search parts']].map(([k, d]) => `<div class="rowi"><span>${d}</span><span>${k}</span></div>`).join('')}
      <p class="note">Mouse: left-drag orbits, right-drag or middle-drag pans, scroll zooms. On touch, one finger orbits and two fingers pan and zoom.</p>`;
    return;
  }
  if (sel.length > 1) {
    const ps = sel.map(partById), m = ps.reduce((a, p) => a + P.partMass(p), 0);
    el.innerHTML = `<h2>${ps.length} parts selected</h2><p class="sec">${Math.round(m * 1000)} g together</p>
      <div class="btns"><button class="btn" data-a="dup">Duplicate</button><button class="btn" data-a="mirror">Mirror</button><button class="btn" data-a="floor">Drop to floor</button><button class="btn" data-a="hide">Hide</button><button class="btn danger" data-a="del">Delete</button></div>
      ${arrayHTML()}`;
    return;
  }
  const p = partById(sel[0]), K = P.KINDS[p.kind], e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...p.quat));
  const deg = r => Math.round(THREE.MathUtils.radToDeg(r) * 100) / 100;
  const auto = Math.round(K.mass(p.params) * 1000);
  el.innerHTML = `<h2>${esc(P.label(p))}</h2><p class="sec">${esc(P.sizeText(p))}</p>
    <div class="f"><label for="pf-name">Name</label><input id="pf-name" type="text" value="${esc(p.name)}"></div>
    ${K.fields.map(f => fieldHTML(p, f)).join('')}
    <h3>Placement (inches, degrees)</h3>
    <div class="f"><label>Position</label><div class="xyz">${[0, 1, 2].map(i => `<input type="number" step="0.5" data-pos="${i}" aria-label="${'XYZ'[i]} position" value="${r4(p.pos[i])}">`).join('')}</div></div>
    <div class="f"><label>Rotation</label><div class="xyz">${['x', 'y', 'z'].map(a => `<input type="number" step="15" data-rot="${a}" aria-label="${a.toUpperCase()} rotation" value="${deg(e[a])}">`).join('')}</div></div>
    <h3>Mass</h3>
    <div class="f"><label for="pf-mass">Mass (g)</label><input id="pf-mass" type="number" min="0" step="1" placeholder="${auto} (estimated)" value="${p.mass ?? ''}"></div>
    <p class="note">${K.struct ? 'Worked out from the section, length and material.' : 'Typical value. Weigh your part and type it in for accurate balance and drive numbers.'}</p>
    <div class="btns"><button class="btn" data-a="dup">Duplicate</button><button class="btn" data-a="mirror">Mirror</button><button class="btn" data-a="floor">Drop to floor</button><button class="btn" data-a="focus">Fit</button><button class="btn danger" data-a="del">Delete</button></div>
    ${arrayHTML()}`;
}
const arrayHTML = () => `<h3>Array</h3><div class="f"><label for="ar-n">Copies</label><input id="ar-n" type="number" min="1" max="50" value="1"></div>
  <div class="f"><label>Step (in)</label><div class="xyz"><input id="ar-x" type="number" step="0.5" value="0" aria-label="X step"><input id="ar-y" type="number" step="0.5" value="0" aria-label="Y step"><input id="ar-z" type="number" step="0.5" value="2" aria-label="Z step"></div></div>
  <div class="btns"><button class="btn" data-a="array">Make copies</button></div>`;
function renderXform() {
  if (sel.length !== 1) return; const p = partById(sel[0]); const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...p.quat));
  $$('[data-pos]').forEach(i => i.value = r4(p.pos[+i.dataset.pos]));
  $$('[data-rot]').forEach(i => i.value = Math.round(THREE.MathUtils.radToDeg(e[i.dataset.rot]) * 100) / 100);
}
$('#props').addEventListener('change', e => {
  const t = e.target; if (sel.length !== 1 && !t.id.startsWith('ar-')) return;
  const p = partById(sel[0]); if (!p) return;
  if (t.dataset.param) { const k = t.dataset.param, num = typeof P.LIB.find(l => l.kind === p.kind).params[k] === 'number'; let v = num ? +t.value : t.value; if (num && t.type === 'number') v = Math.min(+t.max, Math.max(+t.min, v || +t.min)); act(() => p.params[k] = v); }
  else if (t.id === 'pf-name') act(() => p.name = t.value.trim() || P.label(p));
  else if (t.id === 'pf-mass') act(() => p.mass = t.value === '' ? null : Math.max(0, +t.value));
  else if (t.dataset.pos) act(() => p.pos[+t.dataset.pos] = +t.value || 0);
  else if (t.dataset.rot) {
    const vals = Object.fromEntries($$('[data-rot]').map(i => [i.dataset.rot, THREE.MathUtils.degToRad(+i.value || 0)]));
    act(() => p.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(vals.x, vals.y, vals.z)).toArray());
  }
});
$('#props').addEventListener('click', e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  ({ dup: duplicate, mirror, floor: dropToFloor, del, focus: () => frame(), hide: () => { setHidden([...sel], true); select([]); },
     array: () => arrayCopy(Math.min(50, +$('#ar-n').value || 1), ['x', 'y', 'z'].map(k => +$('#ar-' + k).value || 0)) })[a]?.();
});

// analysis: balance
function renderMass() {
  const el = $('#an-mass'), its = items();
  if (!its.length) { el.innerHTML = '<p class="note">Add parts to see mass, balance and size checks.</p>'; return; }
  const mp = A.massProps(its), tp = A.tipping(its, mp), ru = A.rules(its, mp);
  const cls = d => d >= 30 ? 'ok' : d >= 15 ? 'warn' : 'bad';
  el.innerHTML = `<h3>Mass and balance</h3>
    <div class="figs"><div class="fig"><b>${f1(mp.M)} kg</b><span>${f1(lb(mp.M))} lb total</span></div><div class="fig"><b>${f1(tp ? tp.h : mp.cog.y)}"</b><span>centre of gravity height</span></div></div>
    <div class="rowi"><span>Centre of gravity (x, y, z)</span><span>${f1(mp.cog.x)}, ${f1(mp.cog.y)}, ${f1(mp.cog.z)} in</span></div>
    ${tp ? `<h3>Tipping</h3><p class="note">How far the robot can lean before it falls, with the yellow ball as its centre of gravity. Lower and wider is safer.</p>
      ${tp.edges.sort((a, b) => a.deg - b.deg).map(e => `<div class="rowi"><span>Tips ${e.dir === 'front' ? 'forward' : e.dir === 'back' ? 'backward' : 'to the ' + e.dir}</span><span class="${cls(e.deg)}">${e.d < 0 ? 'falls over at rest' : f1(e.deg) + '°'}</span></div>`).join('')}` : ''}
    <h3>Size and rules</h3>
    <div class="rowi"><span>Size (W × H × L)</span><span class="${ru.fits ? 'ok' : 'bad'}">${f1(ru.size.x)} × ${f1(ru.size.y)} × ${f1(ru.size.z)} in</span></div>
    <div class="rowi"><span>18" starting size</span><span class="${ru.fits ? 'ok' : 'bad'}">${ru.fits ? 'Fits' : 'Too big'}</span></div>
    <div class="rowi"><span>Motors</span><span class="${ru.watts <= 88 ? 'ok' : 'bad'}">${ru.motors} motors, ${+ru.watts.toFixed(1)} W of 88 W</span></div>
    <p class="note">The green box is 18" on each side. The size and motor limits change by season, so check them against your game manual.</p>
    <div class="btns"><button class="btn" id="tgl-cog">${showCog ? 'Hide' : 'Show'} centre of gravity</button><button class="btn" id="tgl-box">${showBox ? 'Hide' : 'Show'} 18" box</button></div>`;
  $('#tgl-cog').onclick = () => { showCog = !showCog; drawOverlays(); renderMass(); };
  $('#tgl-box').onclick = () => { showBox = !showBox; drawOverlays(); renderMass(); };
}

// analysis: stress
const DIRS = [['0,-1,0', 'Down'], ['0,1,0', 'Up'], ['0,0,1', 'Forward'], ['0,0,-1', 'Back'], ['1,0,0', 'Right'], ['-1,0,0', 'Left']];
function renderStressPanel() {
  const el = $('#an-stress'), r = fea;
  const pn = id => esc(partById(id)?.name || 'part');
  const sf = u => u > 0 ? (1 / u) : Infinity;
  const sfTxt = u => { const s = sf(u); return s > 99 ? '>99' : s.toFixed(1); };
  const sfCls = u => u < 0.5 ? 'ok' : u < 1 ? 'warn' : 'bad';
  el.innerHTML = `<h3>Load case</h3>
    <div class="f"><label for="st-g">Gravity</label><select id="st-g">${[[1, '1 g, standing still'], [2, '2 g, bumps and pushing'], [3, '3 g, drops and collisions'], [5, '5 g, hard crash']].map(([v, t]) => `<option value="${v}"${+settings.g === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <p class="note">Every part's weight is multiplied by this. Wheels touching the ground hold the robot up.</p>
    <h3>Forces (${loads.length})</h3>
    ${loads.map(L => `<div class="load" data-id="${esc(L.id)}"><span>${pn(L.partId)}</span><input type="number" step="1" value="${L.N}" aria-label="Force in newtons" data-lf="N"><select data-lf="dir" aria-label="Direction">${DIRS.map(([v, t]) => `<option value="${v}"${L.dir.join(',') === v ? ' selected' : ''}>${t}</option>`).join('')}</select><button data-lf="del" aria-label="Remove force">×</button></div>`).join('') || '<p class="note">No extra forces yet.</p>'}
    <p class="note">Forces are in newtons (10 N is about 1 kg hanging). Pick the Force tool (L) and click a part to add one.</p>
    <div class="f"><label for="deform">Show bending</label><input id="deform" type="checkbox" checked style="width:20px;height:20px;min-height:0"></div>
    <div class="btns"><button class="btn pri" id="stressRun">Run stress analysis</button>${r ? '<button class="btn" id="stressClear">Clear results</button>' : ''}</div>
    ${r && !r.ok ? `<p class="note bad">${esc(r.msg)}</p>` : ''}
    ${r && r.ok ? `<h3>Results</h3>
      <div class="figs">
        <div class="fig"><b class="${sfCls(r.worst?.util || 0)}">${r.worst ? sfTxt(r.worst.util) : '—'}</b><span>lowest safety factor (frame)</span></div>
        <div class="fig"><b class="${sfCls(r.worstJoint?.util || 0)}">${r.worstJoint ? sfTxt(r.worstJoint.util) : '—'}</b><span>lowest safety factor (screws and holes)</span></div>
        <div class="fig"><b>${(r.maxD * 1000).toFixed(2)} mm</b><span>largest deflection</span></div>
        <div class="fig"><b>${r.worst ? (r.worst.vm / 1e6).toFixed(0) + ' MPa' : '—'}</b><span>highest stress</span></div>
      </div>
      ${r.worst ? `<div class="rowi"><span>Weakest part</span><span><button class="link" data-sel="${esc(r.worst.id)}">${pn(r.worst.id)}</button></span></div>` : ''}
      ${r.worstJoint ? `<div class="rowi"><span>Hardest-working joint</span><span>${pn(r.worstJoint.parts[0])} to ${pn(r.worstJoint.parts[1])}, ${r.worstJoint.force.toFixed(0)} N</span></div>` : ''}
      ${r.loose ? '<p class="note warn">Deflection is large, so part of the robot may be held by a single shaft or loose joint. Add bracing or more contact between parts.</p>' : ''}
      ${r.floating.size ? `<p class="note warn">${r.floating.size} part${r.floating.size > 1 ? 's are' : ' is'} not touching anything that reaches the ground and ${r.floating.size > 1 ? 'were' : 'was'} left out (shown grey).</p>` : ''}
      <h3>Most stressed parts</h3>
      ${[...r.members].sort((a, b) => b[1].util - a[1].util).slice(0, 6).map(([id, m]) => `<div class="rowi"><span><button class="link" data-sel="${esc(id)}">${pn(id)}</button></span><span class="${sfCls(m.util)}">SF ${sfTxt(m.util)} · ${(m.vm / 1e6).toFixed(0)} MPa</span></div>`).join('')}
      <p class="note">Solved ${r.stats.elements} beam and screw elements, ${r.stats.dof} unknowns, in ${r.stats.ms} ms. Safety factor = yield strength ÷ stress, so below 1 means it bends for good. Screw joints use #8-32 screws; the hole wall in thin aluminium usually gives first. This is a beam model for comparing designs: confirm critical parts on the real robot.</p>` : ''}`;
  $('#st-g').onchange = e => { settings.g = +e.target.value; clearFea(); renderStressPanel(); save(); };
  $('#stressRun').onclick = runStress;
  $('#stressClear') && ($('#stressClear').onclick = () => { clearFea(); renderStressPanel(); });
  $('#deform').checked = deformOn; $('#deform').onchange = e => { deformOn = e.target.checked; if (fea) checkSel ? showCase(checkSel) : runStress(); };
}
$('#an-stress').addEventListener('change', e => {
  const row = e.target.closest('.load'); if (!row) return; const L = loads.find(l => l.id === row.dataset.id);
  if (e.target.dataset.lf === 'N') act(() => L.N = +e.target.value || 0);
  if (e.target.dataset.lf === 'dir') act(() => L.dir = e.target.value.split(',').map(Number));
});
$('#an-stress').addEventListener('click', e => {
  const s = e.target.closest('[data-sel]'); if (s) { select([s.dataset.sel]); return; }
  const d = e.target.closest('[data-lf=del]'); if (d) { const id = d.closest('.load').dataset.id; act(() => loads = loads.filter(l => l.id !== id)); }
});
function save() { try { localStorage.setItem(KEY, JSON.stringify(project())); } catch { } }

// analysis: drive and friction
function modelDrive() {
  const its = items(), dm = its.filter(i => i.p.kind === 'motor' && i.p.params.role === 'drive'), wh = its.filter(i => i.p.kind === 'wheel');
  const mode = a => { const c = {}; a.forEach(v => c[v] = (c[v] || 0) + 1); return Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0]; };
  const type = mode(wh.map(w => w.p.params.type)) || 'omni';
  return { n: dm.length, cart: +(mode(dm.map(m => m.p.params.cart)) || 200), watt: +(mode(dm.map(m => m.p.params.watt)) || 11), d: +(mode(wh.map(w => w.p.params.d)) || 4), type, mass: its.length ? A.massProps(its).M : 0, mu: type === 'traction' ? 1.0 : 0.7 };
}
const val = (v, d) => v === '' || v == null ? d : v;
function renderDrive() {
  const el = $('#an-drive'), md = modelDrive(), s = settings.drive;
  const inp = { n: val(s.n, md.n), cart: val(s.cart, md.cart), watt: val(s.watt, md.watt), d: val(s.d, md.d), gA: s.gA, gB: s.gB, mass: val(s.mass, md.mass), mu: val(s.mu, md.mu), crr: s.crr, frac: s.frac, eta: s.eta };
  const r = A.drive(inp);
  const ips = v => v / P.IN, fts = v => v / 0.3048;
  const meshes2 = A.gearMeshes(items());
  const fld = (k, l, step, ph, extra = '') => `<div class="f"><label for="dr-${k}">${l}</label><input id="dr-${k}" data-dr="${k}" type="number" step="${step}" value="${esc(s[k])}" placeholder="${esc(ph)}" ${extra}></div>`;
  el.innerHTML = `<h3>Drivetrain</h3><p class="note">Empty boxes use values from the model (grey). Tag motors as Drive in Properties.</p>
    ${fld('n', 'Drive motors', 1, md.n)}
    <div class="f"><label for="dr-cart">Cartridge</label><select id="dr-cart" data-dr="cart"><option value="">From model (${md.cart})</option>${[100, 200, 600].map(c => `<option${+s.cart === c ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
    ${fld('d', 'Wheel size (in)', 0.25, md.d)}
    <div class="f"><label>Gearing</label><div class="xyz" style="grid-template-columns:1fr auto 1fr;align-items:center"><input data-dr="gA" type="number" min="1" step="1" value="${s.gA}" aria-label="Motor-side teeth"><span>:</span><input data-dr="gB" type="number" min="1" step="1" value="${s.gB}" aria-label="Wheel-side teeth"></div></div>
    ${meshes2.length ? `<p class="note">Gears found meshing: ${meshes2.map(m => `${m.ta}T with ${m.tb}T`).join(', ')}.</p>` : ''}
    ${fld('mass', 'Robot mass (kg)', 0.1, md.mass.toFixed(2))}
    <h3>Friction</h3>
    ${fld('mu', 'Wheel grip (μ)', 0.05, md.mu)}
    ${fld('crr', 'Rolling drag', 0.005, 0.03)}
    ${fld('frac', 'Weight on driven wheels (%)', 5, 100)}
    <p class="note">Measure grip on a field tile: put the robot on a tile, lift one end slowly until it slides, and measure the angle θ. Grip μ = tan θ. The defaults are typical: about 0.7 for omni wheels and about 1.0 for traction wheels.</p>
    <h3>Results</h3>
    <div class="figs">
      <div class="fig"><b>${f1(fts(r.vTop))} ft/s</b><span>top speed (${f1(ips(r.vTop))} in/s)</span></div>
      <div class="fig"><b>${r.marks[144] ? r.marks[144].toFixed(2) + ' s' : '—'}</b><span>across the field, 12 ft</span></div>
      <div class="fig"><b>${r.push.toFixed(0)} N</b><span>pushing force</span></div>
      <div class="fig"><b class="${r.limit === 'traction' ? 'ok' : 'warn'}">${r.limit === 'traction' ? 'Wheels slip' : 'Motors stall'}</b><span>what gives first when shoved</span></div>
    </div>
    <div class="rowi"><span>Wheel speed, no load</span><span>${Math.round(r.wheelRpm)} rpm</span></div>
    <div class="rowi"><span>Motor push at stall</span><span>${r.Fstall.toFixed(0)} N</span></div>
    <div class="rowi"><span>Grip limit</span><span>${r.Ftr.toFixed(0)} N</span></div>
    <div class="rowi"><span>Rolling drag</span><span>${r.Fr.toFixed(1)} N</span></div>
    <div class="rowi"><span>Time to 2 ft / 6 ft</span><span>${r.marks[24] ? r.marks[24].toFixed(2) : '—'} s / ${r.marks[72] ? r.marks[72].toFixed(2) : '—'} s</span></div>
    <div class="chart">${driveChart(r)}</div>
    <p class="note">${r.limit === 'traction' ? 'The wheels slip before the motors stall, so in a pushing match you will spin out instead of overheating the motors. That is the safer way round.' : 'The motors stall before the wheels slip. A pushing match will overheat the motors: gear down, add motors, or use less grippy wheels.'} Motor model: published V5 stall torque (2.1 N·m with the red cartridge), straight-line torque curve${+inp.gA !== +inp.gB ? ', 90% gear efficiency' : ''}.</p>`;
}
function driveChart(r) {
  const W = 320, H = 170, pl = 34, pb = 26, vmax = r.vFree / 0.3048, fmax = Math.max(r.Fstall, r.Ftr) * 1.1 || 1;
  const x = v => pl + v / vmax * (W - pl - 8), y = f => H - pb - f / fmax * (H - pb - 10);
  const mline = `M${x(0)},${y(r.Fstall)} L${x(vmax)},${y(0)}`;
  const eff = []; for (let i = 0; i <= 40; i++) { const v = i / 40 * r.vFree; eff.push(`${i ? 'L' : 'M'}${x(v / 0.3048)},${y(Math.min(r.Fm(v), r.Ftr))}`); }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Drive force against speed">
    <line x1="${pl}" y1="${H - pb}" x2="${W - 6}" y2="${H - pb}" stroke="#555"/><line x1="${pl}" y1="8" x2="${pl}" y2="${H - pb}" stroke="#555"/>
    <path d="${mline}" stroke="#4c8dff" stroke-width="1.5" fill="none" stroke-dasharray="4 3"/>
    <line x1="${pl}" x2="${W - 8}" y1="${y(r.Ftr)}" y2="${y(r.Ftr)}" stroke="#ff5c5c" stroke-dasharray="5 4"/>
    <line x1="${pl}" x2="${W - 8}" y1="${y(r.Fr)}" y2="${y(r.Fr)}" stroke="#a1a7b0" stroke-dasharray="2 3"/>
    <path d="${eff.join('')}" stroke="#3fb86b" stroke-width="2.5" fill="none"/>
    <text x="${W - 10}" y="${y(r.Ftr) - 4}" fill="#ff5c5c" font-size="11" text-anchor="end">grip limit</text>
    <text x="${pl + 4}" y="${y(r.Fstall) + 12}" fill="#4c8dff" font-size="11">motors</text>
    <text x="${W - 10}" y="${y(r.Fr) - 4}" fill="#a1a7b0" font-size="11" text-anchor="end">rolling drag</text>
    <text x="${(W + pl) / 2}" y="${H - 6}" fill="#a1a7b0" font-size="11" text-anchor="middle">speed, 0 to ${f1(vmax)} ft/s</text>
    <text x="10" y="${(H - pb) / 2}" fill="#a1a7b0" font-size="11" transform="rotate(-90 10 ${(H - pb) / 2})" text-anchor="middle">force (N)</text>
    <text x="${pl + 4}" y="20" fill="#3fb86b" font-size="11">usable push</text></svg>`;
}
$('#an-drive').addEventListener('change', e => { const k = e.target.dataset.dr; if (!k) return; settings.drive[k] = e.target.value === '' ? '' : +e.target.value; save(); renderDrive(); });

// analysis: arm
function renderArm() {
  const el = $('#an-arm'), s = settings.arm, its = items();
  const lm = its.filter(i => i.p.kind === 'motor' && i.p.params.role === 'lift'), gm = A.gearMeshes(its);
  const mg = gm.length ? gm.reduce((a, b) => Math.abs(Math.log(b.tb / b.ta)) > Math.abs(Math.log(a.tb / a.ta)) ? b : a) : null;
  const mdl = { n: lm.length, cart: +(lm[0]?.p.params.cart || 100), gA: mg ? Math.min(mg.ta, mg.tb) : 1, gB: mg ? Math.max(mg.ta, mg.tb) : 1 };
  const inp = { ...s, n: val(s.n, mdl.n), cart: val(s.cart, mdl.cart), gA: val(s.gA, mdl.gA), gB: val(s.gB, mdl.gB) };
  const r = A.armCheck(inp);
  const fld = (k, l, step, ph) => `<div class="f"><label for="ar2-${k}">${l}</label><input id="ar2-${k}" data-arm="${k}" type="number" step="${step}" value="${esc(s[k])}" placeholder="${esc(ph ?? '')}"></div>`;
  const u = r.util, cls = u < 0.5 ? 'ok' : u < 0.8 ? 'warn' : 'bad';
  el.innerHTML = `<h3>Arm or lift</h3><p class="note">Checks whether the lift motors can hold the arm level with a load. Tag lift motors as Lift / arm in Properties.</p>
    ${fld('L', 'Arm length (in)', 0.5)}${fld('payload', 'Load at the tip (g)', 10)}${fld('armMass', 'Arm mass (g)', 10)}
    ${fld('n', 'Lift motors', 1, mdl.n)}
    <div class="f"><label for="ar2-cart">Cartridge</label><select id="ar2-cart" data-arm="cart"><option value="">From model (${mdl.cart})</option>${[100, 200, 600].map(c => `<option${+s.cart === c ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
    <div class="f"><label>Gearing</label><div class="xyz" style="grid-template-columns:1fr auto 1fr;align-items:center"><input data-arm="gA" type="number" min="1" step="1" value="${esc(s.gA)}" placeholder="${mdl.gA}" aria-label="Motor-side teeth"><span>:</span><input data-arm="gB" type="number" min="1" step="1" value="${esc(s.gB)}" placeholder="${mdl.gB}" aria-label="Arm-side teeth"></div></div>
    ${fld('mub', 'Pivot friction (μ)', 0.05)}${fld('shaft', 'Pivot shaft (in)', 0.125)}
    <h3>Results</h3>
    <div class="figs"><div class="fig"><b class="${cls}">${isFinite(u) ? Math.round(u * 100) + '%' : '—'}</b><span>of stall torque to hold level</span></div><div class="fig"><b>${isFinite(r.t90) ? r.t90.toFixed(2) + ' s' : 'Stalls'}</b><span>to swing 90° at that load</span></div></div>
    <div class="rowi"><span>Torque needed</span><span>${r.Treq.toFixed(2)} N·m</span></div>
    <div class="rowi"><span>Pivot friction</span><span>${r.Tf.toFixed(3)} N·m</span></div>
    <div class="rowi"><span>Torque available at stall</span><span>${r.Tav.toFixed(2)} N·m</span></div>
    <div class="rowi"><span>Arm speed, no load</span><span>${f1(r.wFree)} rpm</span></div>
    <p class="note">${u < 0.5 ? 'Comfortable: the motors can hold this all match without overheating.' : u < 0.8 ? 'Works, but holding it up for long will heat the motors. Gear down more or add a rubber band assist.' : 'Too heavy: the motors will stall or overheat. Gear down, add a motor, shorten the arm, or add rubber bands.'} Keep holding torque under about half of stall.</p>`;
}
$('#an-arm').addEventListener('change', e => { const k = e.target.dataset.arm; if (!k) return; settings.arm[k] = e.target.value === '' ? '' : +e.target.value; save(); renderArm(); });

// build tab
function buildOrder() {
  const rank = { model: 4.5, channel: 0, angle: 0, bar: 0, plastic: 0.5, spacer: 0.6, screw: 0.7, nut: 0.8, standoff: 1, bearing: 2, shaft: 3, collar: 3.5, motor: 4, gear: 5, wheel: 6, cylinder: 7, tank: 7, battery: 8, brain: 8, radio: 8 };
  return parts.filter(p => !p.hidden).slice().sort((a, b) => (rank[a.kind] - rank[b.kind]) || (a.pos[1] - b.pos[1]) || (a.pos[2] - b.pos[2])).map(p => p.id);
}
function renderBuild() {
  const el = $('#build'), B = A.bom(parts.filter(p => !p.hidden)), cuts = A.cutList(parts.filter(p => !p.hidden));
  const its = items(), st = its.filter(i => P.KINDS[i.p.kind].struct);
  const joints = A.contacts(st).filter(([a, b]) => !(a.p.kind === 'shaft' || b.p.kind === 'shaft')).length;
  const shafts = parts.filter(p => p.kind === 'shaft' && !p.hidden).length;
  const order = buildOrder(), cur = buildStep >= 0 ? partById(order[buildStep]) : null;
  const touching = cur ? A.contacts(its).filter(([a, b]) => a.p.id === cur.id || b.p.id === cur.id).map(([a, b]) => (a.p.id === cur.id ? b : a).p).filter(p => order.indexOf(p.id) < buildStep) : [];
  el.innerHTML = `<h2>Build it for real</h2><p class="sec">${parts.length} parts · ${B.reduce((a, b) => a + b.qty, 0)} pieces to collect</p>
    <h3>Step-by-step</h3>
    ${buildStep < 0 ? `<p class="note">Walk through the build one part at a time: frame first, then shafts, motors, gears, wheels and electronics.</p><div class="btns"><button class="btn pri" id="bs-start">Start build guide</button></div>` : `
      <div class="step"><b>Step ${buildStep + 1} of ${order.length}: ${esc(cur.name)}</b><div class="note">${esc(P.label(cur))}, ${esc(P.sizeText(cur))}</div>
      <div class="note">${touching.length ? 'Attach to: ' + touching.map(p => esc(p.name)).join(', ') : buildStep === 0 ? 'First piece: lay it flat on the table.' : 'Place it as shown. It joins up with parts added in later steps.'}</div></div>
      <input id="bs-range" type="range" min="0" max="${order.length - 1}" value="${buildStep}" aria-label="Build step">
      <div class="btns"><button class="btn" id="bs-prev">Back</button><button class="btn pri" id="bs-next">Next</button><button class="btn" id="bs-stop">Exit guide</button></div>`}
    <h3>Parts list</h3>
    <table class="tbl"><thead><tr><th>Part</th><th>Size</th><th class="n">Qty</th><th class="n">Mass</th></tr></thead><tbody>
    ${B.map(b => `<tr><td>${esc(b.label)}${b.mat === 'steel' ? ' (steel)' : ''}</td><td>${esc(b.size)}</td><td class="n">${b.qty}</td><td class="n">${Math.round(b.mass * 1000)} g</td></tr>`).join('')}
    </tbody></table>
    <p class="note">${parts.some(p => p.kind === 'screw') ? 'Screws and nuts are counted from the model.' : `No screws placed yet (B or Shift+B). Estimate from contacts: about ${joints * 2} screws and nuts.`} Plan on ${shafts * 2} shaft collars.</p>
    <div class="btns"><button class="btn" id="bom-copy">Copy parts list (CSV)</button></div>
    <h3>Cut list</h3>
    ${cuts.length ? cuts.map(c => `<div class="step"><b>${esc(c.key)}</b><div class="note">${c.bins.length} stock piece${c.bins.length > 1 ? 's' : ''} of ${c.stock} ${c.unit}</div>${c.bins.map((b, i) => `<div class="rowi"><span>Stock ${i + 1}</span><span>${b.cuts.join(' + ')} ${c.unit}${b.left ? `, ${b.left} spare` : ''}</span></div>`).join('')}</div>`).join('') : '<p class="note">No metal to cut.</p>'}
    <p class="note">Cut through the middle of a hole so both pieces keep clean ends.</p>`;
  $('#bs-start') && ($('#bs-start').onclick = () => { buildStep = 0; select([]); sync(); renderBuild(); });
  $('#bs-next') && ($('#bs-next').onclick = () => { buildStep = Math.min(order.length - 1, buildStep + 1); sync(); renderBuild(); });
  $('#bs-prev') && ($('#bs-prev').onclick = () => { buildStep = Math.max(0, buildStep - 1); sync(); renderBuild(); });
  $('#bs-stop') && ($('#bs-stop').onclick = () => { buildStep = -1; sync(); gizmo(); renderBuild(); });
  $('#bs-range') && ($('#bs-range').oninput = e => { buildStep = +e.target.value; sync(); renderBuild(); $('#bs-range').focus(); });
  $('#bom-copy').onclick = () => copyText(['Part,Size,Material,Qty,Mass (g)', ...B.map(b => [b.label, b.size, b.mat || '', b.qty, Math.round(b.mass * 1000)].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n'), 'Parts list copied');
}

/* ---------- status, toast, file ---------- */
function status() {
  const its = items(), mp = its.length ? A.massProps(its) : null;
  $('#status').innerHTML = `<span><b>${parts.length}</b> parts</span>${mp ? `<span><b>${f1(mp.M)}</b> kg</span>` : ''}<span>${sel.length ? `<b>${sel.length}</b> selected` : 'Nothing selected'}</span><span>Snap ${+$('#snapT').value ? $('#snapT').value + '"' : 'off'}</span><span>Units: inches</span>`;
}
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 2600); }
async function copyText(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { openModal('Copy this text', t, false); } }
function openModal(title, text, editable) {
  $('#m-title').textContent = title; $('#m-text').value = text; $('#m-text').readOnly = !editable; $('#m-ok').hidden = !editable; $('#modal').hidden = false; $('#m-text').focus(); if (!editable) $('#m-text').select();
}
$('#m-cancel').onclick = () => $('#modal').hidden = true;
$('#m-ok').onclick = () => { try { loadProject(JSON.parse($('#m-text').value)); $('#modal').hidden = true; toast('Design loaded'); } catch (e) { toast('Could not read that: ' + e.message); } };
$('#file').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { loadProject(JSON.parse(await f.text())); toast(`Opened ${f.name}`); } catch (err) { toast('Could not open: ' + err.message); } e.target.value = ''; };
function saveFile() {
  const blob = new Blob([JSON.stringify(project(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'vex-robot.json';
  try { a.click(); toast('Saved vex-robot.json'); } catch { copyText(JSON.stringify(project()), 'Design copied as JSON'); }
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const CMDS = {
  new: () => { pushUndo(); parts = []; loads = []; sel = []; changed(); toast('New design. Ctrl+Z brings the old one back.'); },
  starter: () => { loadProject(starter(uid)); toast('Starter robot loaded'); },
  open: () => $('#file').click(), save: saveFile,
  copy: () => copyText(JSON.stringify(project()), 'Design copied as JSON'),
  paste: () => openModal('Paste a design', '', true),
  undo, redo,
};
$$('[data-cmd]').forEach(b => b.onclick = () => CMDS[b.dataset.cmd]());
$$('#tools button').forEach(b => b.onclick = () => b.dataset.act === 'autobolt' ? autoBolt() : setTool(b.dataset.tool));
$$('#views button').forEach(b => b.onclick = () => {
  const v = b.dataset.view;
  if (v === 'ortho') toggleOrtho(); else if (v === 'wire') { wire = !wire; b.setAttribute('aria-pressed', wire); sync(); } else if (v === 'frame') frame(); else view(v);
});
['snapT', 'snapR', 'space'].forEach(id => $('#' + id).onchange = () => { gizmo(); status(); });
$('#tgl-left').onclick = () => { $('#left').classList.toggle('open'); $('#right').classList.remove('open'); };
$('#tgl-right').onclick = () => { $('#right').classList.toggle('open'); $('#left').classList.remove('open'); };

addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select') || !$('#modal').hidden) { if (e.key === 'Escape') $('#modal').hidden = true; return; }
  if (mode === 'auton') return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (place && !mod) {
    if (k === 'r') { place.yaw = (place.yaw + (e.shiftKey ? 3 : 1)) % 4; return; }
    if (k === 't') { place.tilt = (place.tilt + 1) % 4; return; }
    if (k === '[' || k === ']') { placeLength((k === ']' ? 1 : -1) * (e.shiftKey ? 5 : 1)); return; }
    if (k === 'escape') { cancelModes(); return; }
  }
  if (sketch) {
    if (k === 'enter') { sketchFinish(); return; }
    if (k === 'backspace') { e.preventDefault(); if (sketch.pts.length > 1) { sketch.pts.pop(); drawSketch(); } return; }
    if (k === 'escape') { cancelModes(); return; }
  }
  if (k === ' ') { e.preventDefault(); openQuick(); return; }
  if (!mod && (k === '[' || k === ']' || k === '{' || k === '}')) { changeLength((k === ']' || k === '}' ? 1 : -1) * (e.shiftKey ? 5 : 1)); return; }
  if (!mod && k === 'b') { if (e.shiftKey) autoBolt(); else setTool('bolt'); return; }
  if (!mod && k === 'p') { setTool('sketch'); return; }
  if (!mod && k === 'c') { startPlace(P.LIB.findIndex(l => l.kind === 'channel')); return; }
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && k === 'y') { e.preventDefault(); redo(); }
  else if (mod && k === 'd') { e.preventDefault(); duplicate(); }
  else if (mod && k === 'a') { e.preventDefault(); select(parts.filter(p => !p.hidden).map(p => p.id)); }
  else if (mod && k === 's') { e.preventDefault(); saveFile(); }
  else if (mod) return;
  else if (k === 'delete' || k === 'backspace' || k === 'x') del();
  else if (k === 'q') setTool('select');
  else if (k === 'w' || k === 'g') setTool('move');
  else if (k === 'e' || k === 'r') setTool('rotate');
  else if (k === 'j') setTool('mate');
  else if (k === 'm' && e.shiftKey) mirror();
  else if (k === 'm') setTool('measure');
  else if (k === 'l') setTool('load');
  else if (k === 'f') frame();
  else if (k === 'h' && e.altKey) { e.preventDefault(); const hid = parts.filter(p => p.hidden).map(p => p.id); if (hid.length) setHidden(hid, false); }
  else if (k === 'h' && sel.length) { setHidden([...sel], true); select([]); }
  else if (k === 'a' && e.shiftKey) { e.preventDefault(); openTab('left', 'lib'); $('#libq').focus(); }
  else if (k === 'z') { $('[data-view=wire]').click(); }
  else if (k === '1') view('front'); else if (k === '3') view('right'); else if (k === '7') view('top'); else if (k === '0') view('iso'); else if (k === '5') toggleOrtho();
  else if (k === 'escape') { if (tool !== 'select') setTool('select'); else select([]); clearMeasure(); cancelModes(); }
});

/* ---------- render loop ---------- */
const mlab = $('#mlabel');
renderer.setAnimationLoop(() => {
  if (mode === 'auton') return;
  orbit.update();
  if (cam === ortho) fitOrtho();
  if (mPts.length === 2) {
    const m = mPts[0].clone().lerp(mPts[1], 0.5).project(cam);
    mlab.style.left = ((m.x + 1) / 2 * vp.clientWidth) + 'px'; mlab.style.top = ((1 - m.y) / 2 * vp.clientHeight) + 'px';
  }
  renderer.render(scene, cam);
});

/* ---------- start ---------- */
resize();
let loaded = false;
try { const s = localStorage.getItem(KEY); if (s) { loadProject(JSON.parse(s), false); loaded = true; } } catch { }
if (!loaded) loadProject(starter(uid), false);
undoS = []; redoS = [];
setTool('select'); renderLib(); openSub('mass');
$('#loading').hidden = true;
setTimeout(makeThumbs, 50);
// Real VEX models: swap them in for built-in parts, and list every converted STEP part in the library.
(async () => {
  const man = await M.loadManifest(), names = Object.keys(man).sort();
  if (!names.length) return;
  Object.assign(P.MODELS, man);
  const first = P.LIB.length;
  for (const n of names) { const segs = n.split('/'); P.LIB.push({ cat: 'VEX parts: ' + segs[0], name: segs[segs.length - 1], kind: 'model', params: { file: n } }); }
  renderLib();
  const need = new Set(parts.map(p => P.realName(p.kind, p.params)).filter(Boolean));
  for (const L of P.LIB.slice(0, first)) { const n = P.realName(L.kind, L.params); if (n) need.add(n); }
  const get = async n => { const g = await M.loadModel(n); if (g) P.setReal(n, g, M.volume(g)); };
  await Promise.all([...need].map(get)); sync();
  const idx = n => first + names.indexOf(n);
  makeThumbs([...P.LIB.slice(0, first).map((L, i) => P.realName(L.kind, L.params) ? i : -1).filter(i => i >= 0), ...[...need].map(idx).filter(i => i >= first)]);
  const rest = names.filter(n => !need.has(n));
  for (let i = 0; i < rest.length; i += 8) { const b = rest.slice(i, i + 8); await Promise.all(b.map(get)); makeThumbs(b.map(idx)); }
  sync();
})();
window.__vexsim = { get parts() { return parts; }, get cam() { return cam; }, meshes, runStress, get fea() { return fea; }, select, A, items };
