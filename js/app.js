import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OBB } from 'three/addons/math/OBB.js';
import * as P from './parts.js';
import * as S from './snap.js';
import * as AS from './assembly.js';
import * as A from './analysis.js';
import { starter, fourBar, slideLift, claw, cascadeLift } from './templates.js';
import * as M from './models.js';
import * as RC from './robotcheck.js';
import * as MO from './motion.js';
import { initAuton } from './autonui.js';
import { initDrive } from './driveui.js';
import * as PR from './projects.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const V = THREE.Vector3;
const uid = () => Math.random().toString(36).slice(2, 10);
const r4 = v => Math.round(v * 1e4) / 1e4;
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const lb = kg => kg * 2.20462;

/* ---------- state ---------- */
let parts = [], loads = [], groups = [], curD = null, opening = false, returnTo = null, settings = defaults(), deformOn = true, checkSel = null, ver = 0;
let sel = [], hover = null, tool = 'select';
let undoS = [], redoS = [];
let fea = null, buildStep = -1, wire = false, driveUI = null;
function defaults() {
  return { g: 1, drive: { n: '', cart: '', watt: 11, d: '', gA: 1, gB: 1, mass: '', mu: '', crr: 0.03, frac: 100, eta: 0.9 },
    arm: { L: 12, payload: 300, armMass: 150, n: '', cart: '', watt: 11, gA: '', gB: '', mub: 0.25, shaft: 0.25, eta: 0.9 },
    check: { v: {}, ok: {} }, auton: { code: null, start: 'red-left' } };
}

/* ---------- renderer & scene ---------- */
const vp = $('#vp'), canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
// soft studio reflections so aluminium, steel and plastic read as real materials
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(renderer), 0.04).texture;
const persp = new THREE.PerspectiveCamera(38, 1, 0.1, 3000); persp.position.set(30, 24, 34);
const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -2000, 3000);
let cam = persp;
const orbit = new OrbitControls(cam, canvas);
orbit.target.set(0, 5, 0); orbit.enableDamping = true; orbit.dampingFactor = 0.12;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
orbit.zoomToCursor = true; orbit.minDistance = 2; orbit.maxDistance = 220;
scene.add(new THREE.HemisphereLight(0xe6edff, 0x3a3d44, 0.9));
const sun = new THREE.DirectionalLight(0xfff6ea, 2.2); sun.position.set(30, 60, 25); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 200 }); sun.shadow.bias = -0.0005;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbcd0ff, 0.7); fill.position.set(-30, 20, -20); scene.add(fill);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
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
    if (!!p.nest !== m.material.polygonOffset) { m.material.polygonOffset = !!p.nest; m.material.polygonOffsetFactor = -1; m.material.polygonOffsetUnits = -2; m.material.needsUpdate = true; }   // nested walls share a plane: draw this one in front
    if (p.kind === 'string') { m.position.set(0, 0, 0); m.quaternion.identity(); }
    m.visible = !(isHeld(p) && !hold.r) && !p.hidden && (buildStep < 0 || order.indexOf(p.id) <= buildStep);
    m.updateMatrixWorld();
  }
  for (const p of parts) if (p.kind === 'string') stringMesh(p);
  $('#empty').hidden = parts.length > 0;
  paint();
}
/* ---------- strings: rope and rubber bands run between points on parts ---------- */
const anchorWorld = (a, matOf = id => meshes.get(id)?.matrixWorld) => { const M = matOf(a.partId); return M ? new V(...a.local).applyMatrix4(M) : null; };
function stringPts(p, matOf) { return p.params.anchors.map(a => anchorWorld(a, matOf)).filter(Boolean); }
function stringMesh(p, matOf) {
  const m = meshes.get(p.id); if (!m) return;
  const pts = stringPts(p, matOf), T = P.STRINGS[p.params.type] || P.STRINGS.rope;
  if (pts.length < 2) { m.visible = false; return; }
  const path = new THREE.CurvePath(); for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
  const g = new THREE.TubeGeometry(path, Math.max(8, (pts.length - 1) * 6), T.r * Math.min(2, 0.7 + 0.3 * (p.params.count || 1)), 8, false);
  const c = new THREE.Color(T.color), col = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (m.geometry.userData.str) m.geometry.dispose(); g.userData.str = true; m.geometry = g;
  m.material.metalness = 0; m.material.roughness = 0.9;
}
const strLen = (p, matOf) => { const pts = stringPts(p, matOf); let L = 0; for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]); return L; };
let stringing = null;
function stringAnchor(h) {
  if (!h) return null;
  const p = partById(h.id); if (p.kind === 'string') return null;
  if (p.kind === 'sprocket' || p.kind === 'pulley') return { partId: h.id, local: [0, 0, 0] };   // chain and winch rope run from the centre
  const m = meshes.get(h.id), inv = m.matrixWorld.clone().invert();
  const hole = P.holeAt(p, h.point.clone().applyMatrix4(inv), h.n.clone().transformDirection(inv));
  const local = hole ? new V(...hole.p) : h.point.clone().applyMatrix4(inv);
  return { partId: h.id, local: local.toArray().map(r4) };
}
function stringDraw(cur) {
  if (stringing.g) { overlay.remove(stringing.g); stringing.g.geometry.dispose(); }
  const pts = stringing.pts.map(a => anchorWorld(a)); if (cur) pts.push(cur);
  if (!pts.length) return;
  const g = new THREE.BufferGeometry().setFromPoints(pts.length > 1 ? pts : [pts[0], pts[0]]);
  stringing.g = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xf0b429, depthTest: false })); stringing.g.renderOrder = 12; overlay.add(stringing.g);
  for (const q of pts.slice(0, stringing.pts.length)) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xf0b429, depthTest: false })); d.position.copy(q); d.renderOrder = 12; stringing.g.add(d); }
  const L = pts.reduce((a, q, i) => i ? a + q.distanceTo(pts[i - 1]) : 0, 0);
  hint(stringing.pts.length ? `String: ${stringing.pts.length} point${stringing.pts.length > 1 ? 's' : ''}, ${L.toFixed(1)}" long. Click more points, then Enter (or click the last point again) to finish. Backspace undoes a point.` : HINTS.string);
}
function stringClick(h) {
  if (!stringing) stringing = { pts: [] };
  const a = stringAnchor(h);
  if (!a) return toast('Click on a part to fix the string there');
  const last = stringing.pts[stringing.pts.length - 1];
  if (last && anchorWorld(last).distanceTo(anchorWorld(a)) < 0.15) return stringFinish();
  stringing.pts.push(a); stringDraw();
}
function stringFinish() {
  if (!stringing || stringing.pts.length < 2) { toast('A string needs at least 2 points'); return; }
  const chain = stringing.pts.every(a => partById(a.partId)?.kind === 'sprocket');
  const p = { id: uid(), kind: 'string', params: { type: chain ? 'chain' : 'rope', count: 1, anchors: stringing.pts }, pos: [0, 0, 0], quat: [0, 0, 0, 1], name: uniqueName(chain ? 'Chain' : 'String'), mass: null };
  stringCancel();
  $('#empty').hidden = parts.length > 0; act(() => parts.push(p)); setTool('select'); select([p.id]); openTab('right', 'props');
  toast('String added. Make it a rubber band in Properties.');
}
function stringCancel() { if (stringing?.g) { overlay.remove(stringing.g); } stringing = null; }
function paint() {
  const order = buildStep >= 0 ? buildOrder() : null;
  for (const [id, m] of meshes) {
    if (fea && fea.ok) continue;
    const s = sel.includes(id), cur = order && order[buildStep] === id;
    m.material.emissive.setHex(cur ? 0x2f8f4f : s ? 0x1d5fd6 : hover === id ? 0x2a2d33 : 0);
    m.material.emissiveIntensity = s || cur ? 0.6 : 1;
  }
  if (hold) look(true);
}
const partById = id => parts.find(p => p.id === id);
function items() {
  return parts.filter(p => !p.hidden && p.kind !== 'string').map(p => { const m = meshes.get(p.id); m.updateMatrixWorld(); if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); return { p, m: m.matrixWorld.clone(), box: new THREE.Box3().setFromObject(m), lb: m.geometry.boundingBox }; });
}

/* ---------- history ---------- */
const snapshot = () => JSON.stringify({ parts: kept(), loads, groups });
function pushUndo() { undoS.push(snapshot()); if (undoS.length > 120) undoS.shift(); redoS.length = 0; }
function act(fn) { pushUndo(); fn(); changed(); }
function restore(s) { const o = JSON.parse(s); parts = o.parts; loads = o.loads || []; groups = o.groups || []; sel = sel.filter(id => partById(id)); changed(); }
function undo() { if (!undoS.length) return toast('Nothing to undo'); redoS.push(snapshot()); restore(undoS.pop()); }
function redo() { if (!redoS.length) return toast('Nothing to redo'); undoS.push(snapshot()); restore(redoS.pop()); }
let saveT;
function changed() {
  ver++; checkSel = null; groups = groups.filter(G => parts.some(p => p.g === G.id)); if (mo?.posed || moPlay) { if (moPlay) { cancelAnimationFrame(moPlay.raf); moPlay = null; } mo.posed = false; } moTrace.clear();
  clearFea(); sync(); gizmo(); renderOutliner(); if (driveUI?.on) queueMicrotask(() => driveUI.refresh()); renderProps(); renderMass(); renderStressPanel(); renderDrive(); renderArm();
  if (!$('#pane-build').hidden) renderBuild();
  if (!$('#pane-check').hidden) renderCheck();
  if (!$('#pane-motion').hidden) renderMotion();
  drawOverlays(); status();
  if (!opening && curD) { dirty = true; clearTimeout(saveT); saveT = setTimeout(flushSave, 400); clearTimeout(thumbT); thumbT = setTimeout(snapThumb, 2500); }
}
let dirty = false, thumbT;
function flushSave() { clearTimeout(saveT); if (curD && dirty) { PR.save(curD, project()); dirty = false; } }
const project = () => ({ app: 'vex-build-sim', version: 1, parts: kept(), loads, groups, settings });
function loadProject(o, push = true) {
  if (!o || !Array.isArray(o.parts)) throw new Error('Not a VEX build sim design');
  for (const p of o.parts) if (!P.KINDS[p.kind]) throw new Error(`Unknown part kind: ${p.kind}`);
  if (push) pushUndo();
  parts = o.parts.map(p => ({ id: String(p.id || uid()), name: String(p.name || P.label(p)), kind: p.kind, params: { ...P.LIB.find(l => l.kind === p.kind)?.params, ...p.params }, pos: p.pos.map(Number), quat: p.quat.map(Number), mass: p.mass ?? null, hidden: !!p.hidden, ...(p.link ? { link: String(p.link) } : {}), ...(p.nest ? { nest: 1 } : {}), ...(p.g ? { g: String(p.g), sid: String(p.sid || '') } : {}), ...(p.color && P.COLORS[p.color] ? { color: p.color } : {}) }));
  groups = (o.groups || []).filter(G => G && G.id).map(G => ({ id: String(G.id), name: String(G.name || 'Component'), src: String(G.src || ''), ver: +G.ver || 0 }));
  { const gs = new Set(groups.map(G => G.id)); for (const p of parts) if (p.g && !gs.has(p.g)) { delete p.g; delete p.sid; } }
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

/* ---------- size handles: drag the end of a bar, channel or shaft to change its length in holes ---------- */
const hdlG = new THREE.Group(); hdlG.renderOrder = 20; scene.add(hdlG);
const hdlGeo = new THREE.ConeGeometry(0.2, 0.45, 18).rotateZ(-Math.PI / 2);   // points along +x
const hdlMat = new THREE.MeshBasicMaterial({ color: 0xffb020, depthTest: false, transparent: true, opacity: 0.95 });
let sizing = null;
const sizable = p => p && p.kind !== 'string' && !P.KINDS[p.kind].fixed && (P.KINDS[p.kind].holes || p.kind === 'shaft' || p.kind === 'standoff');
function sizeText(p) { return P.KINDS[p.kind].holes ? `${p.params.holes} holes · ${f1(p.params.holes * 0.5)}"` : `${p.params.len}" long`; }
function updateHandles() {
  hdlG.clear();
  const p = sel.length === 1 ? partById(sel[0]) : null, show = sizable(p) && !p.hidden && buildStep < 0 && mode === 'build' && !hold && (tool === 'select' || tool === 'move') && !(fea && fea.ok);
  $('#szlabel').hidden = !show; if (!show) return;
  const m = meshes.get(p.id); if (!m) return; m.updateMatrixWorld();
  const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox(); const bb = g.boundingBox, cy = (bb.min.y + bb.max.y) / 2, cz = (bb.min.z + bb.max.z) / 2;
  const [x0, x1] = P.KINDS[p.kind].extent(p.params);
  for (const [end, x, dir] of [[0, x0 - 0.3, -1], [1, x1 + 0.3, 1]]) {
    const h = new THREE.Mesh(hdlGeo, hdlMat); h.renderOrder = 20;
    h.position.set(x, cy, cz).applyMatrix4(m.matrixWorld);
    h.quaternion.copy(m.quaternion); if (dir < 0) h.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI));
    h.userData = { end }; hdlG.add(h);
  }
  $('#szlabel').textContent = sizeText(p);
}
function rayToAxis(e, O, D) {   // where the mouse ray passes closest to the line O + tD: returns t
  const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam);
  const w = O.clone().sub(ray.ray.origin), b = D.dot(ray.ray.direction), d = D.dot(w), ee = ray.ray.direction.dot(w), den = 1 - b * b;
  return Math.abs(den) < 1e-6 ? null : (b * ee - d) / den;
}
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !hdlG.children.length || mode === 'drive') return;
  const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam);
  const h = ray.intersectObjects(hdlG.children, false)[0]; if (!h) return;
  e.stopImmediatePropagation(); e.preventDefault();
  const p = partById(sel[0]), m = meshes.get(p.id), D = new V(1, 0, 0).applyQuaternion(m.quaternion).normalize();
  pushUndo(); orbit.enabled = false; canvas.setPointerCapture(e.pointerId);
  sizing = { p, end: h.object.userData.end, O: m.position.clone(), D, holes: p.params.holes, len: p.params.len, pos: [...p.pos] };
}, { capture: true });
canvas.addEventListener('pointermove', e => {
  if (!sizing) return;
  const { p, end, O, D } = sizing, t = rayToAxis(e, O, D); if (t == null) return;
  const step = P.KINDS[p.kind].holes ? 0.5 : p.kind === 'standoff' ? 0.25 : 0.5;
  if (P.KINDS[p.kind].holes) {
    const x1 = sizing.holes * 0.5 - 0.25, n = Math.max(1, Math.min(70, end ? Math.round((t + 0.25) / 0.5) : Math.round((x1 - t) / 0.5)));
    p.params.holes = n; p.pos = end ? sizing.pos : O.clone().addScaledVector(D, (sizing.holes - n) * 0.5).toArray().map(r4);
  } else {
    const max = p.kind === 'shaft' ? 24 : 6, n = Math.max(step, Math.min(max, Math.round((end ? t : sizing.len - t) / step) * step));
    p.params.len = n; p.pos = end ? sizing.pos : O.clone().addScaledVector(D, sizing.len - n).toArray().map(r4);
  }
  sync(); updateHandles(); renderXform?.();
}, { capture: true });
const endSize = e => { if (!sizing) return; const p = sizing.p, was = sizing.holes ?? sizing.len, now = p.params.holes ?? p.params.len; sizing = null; orbit.enabled = true; justDragged = true; if (was === now) undoS.pop(); else { changed(); toast(`${p.name}: ${sizeText(p)}`); } };
canvas.addEventListener('pointerup', endSize, { capture: true }); canvas.addEventListener('pointercancel', endSize);

/* ---------- selection & gizmo ---------- */
function select(ids, add = false) {
  if (add) { for (const id of ids) { const i = sel.indexOf(id); if (i >= 0) sel.splice(i, 1); else sel.push(id); } }
  else sel = [...ids];
  paint(); gizmo(); renderOutliner(); renderProps(); status(); dock();
}
function gizmo() {
  updateHandles();
  const prim = sel.length && partById(sel[sel.length - 1])?.kind !== 'string' ? meshes.get(sel[sel.length - 1]) : null;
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
    const hw = hardwareOf(sel.filter(id => partById(id)?.kind !== 'string'));
    const ids = [...new Set([...sel.filter(id => partById(id)?.kind !== 'string'), ...hw.carry])];
    drag = { inv: pivot.matrixWorld.clone().invert(), ids, touched: hw.touched, start: ids.map(id => { const m = meshes.get(id); m.updateMatrix(); return [id, m.matrix.clone()]; }) };
  } else if (drag) {
    for (const id of drag.ids) { const p = partById(id); p.pos = p.pos.map(r4); p.quat = p.quat.map(v => Math.round(v * 1e6) / 1e6); }
    const moved = drag.ids, touched = drag.touched; drag = null; justDragged = true;
    const loose = unbolted(touched); if (loose.size) parts = parts.filter(p => !loose.has(p.id) && !loose.has(p.link));
    changed(); afterDrop(moved, loose.size ? `Unbolted ${loose.size} screw${loose.size > 1 ? 's' : ''}. ` : '');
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
  for (const p of parts) if (p.kind === 'string') stringMesh(p);
  drawOverlays(); renderXform();
});
/* ---------- the part in your hand ---------- */
// Everything moved by hand goes through here: a new part from the library, a part dragged off the model, a copy, an
// inserted design, or a part picked up with Connect. js/snap.js decides where it lands; this moves it and shows it.
let hold = null, press = null, box = null, dragItem = null, lastMove = null, holdQ = 0, altHeld = false;
const lastEnd = new Map(), lastQ = new Map();   // how you last turned each kind of part: the next one comes out the same way
const isHeld = p => !!hold?.fresh && hold.ids.has(p.id);
const kept = () => hold?.fresh ? parts.filter(p => !hold.ids.has(p.id)) : parts;
const movable = id => { const p = partById(id); return !!p && !['string', 'screw', 'nut'].includes(p.kind); };
const linksNow = () => AS.links(items());

// o: { prim, ids, grip, fresh, sticky, again, name, whole, newGroups, base, note }
function beginHold(o) {
  const ids = new Set(o.ids), ps = [o.prim, ...o.ids.filter(i => i !== o.prim)].map(partById);
  hold = { ...o, ids, undo: o.undo || snapshot(), H: S.hold(ps, new THREE.Quaternion(...ps[0].quat), o.grip || null), W: S.world(parts, ids), start: ps.map(p => [p, [...p.pos], [...p.quat]]), touched: o.fresh ? [] : hardwareOf([...ids]).touched, key: '' };
  if (!o.fresh) S.ignoreNow(hold.H, hold.W);
  if (o.auto) { hold.H.auto = true; hold.H.end = lastEnd.get(ps[0].kind) || 0; }
  tc.detach(); updateHandles(); $('#empty').hidden = true; look(true); dock();
  const e = o.e || (o.fresh || o.sticky ? lastMove : null); if (e) { hold.lastE = e; stepHold(); }
}
// Held parts are see-through, so the holes under them stay in view.
function look(on) {
  if (!hold) return;
  for (const id of hold.ids) {
    const m = meshes.get(id); if (!m) continue; const t = m.material, bad = on && hold.r?.blocked;
    if (t.transparent !== on) { t.transparent = on; t.needsUpdate = true; }
    t.opacity = on ? 0.72 : 1; m.renderOrder = on ? 5 : 0;
    t.emissive.setHex(on ? bad ? 0xe5484d : 0x2f6fe0 : 0); t.emissiveIntensity = on ? bad ? 0.7 : 0.45 : 1;
    if (hold.fresh) m.visible = on ? !!hold.r : true;
  }
}
const setRay = e => { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam); return r; };
// What is under the cursor, as a target for snap.js: a part with its face and nearest hole, a shaft, or the floor.
function targetAt(e) {
  const r = setRay(e), ex = hold.ids, mx = e.clientX - r.left, my = e.clientY - r.top;
  let h = pickEx(e, ex);
  const T = (id, x) => { const m = meshes.get(id); m.updateMatrixWorld(); return { p: partById(id), M: m.matrixWorld.clone(), ...x }; };
  if (altHeld) return h ? T(h.id, { n: h.n, point: h.point }) : floorAt(e);
  const near = nearShaft(mx, my, r, h, ex); if (near) return T(near.id, near);
  if (!h) { const s = nearHole(mx, my, r, ex); if (s) return T(s.id, s); return floorAt(e); }
  const p = partById(h.id), lp = h.lp || meshes.get(h.id).worldToLocal(h.point.clone()); let F = h.F;
  if (!F && !S.AXIAL.has(p.kind)) {   // polycarbonate and edges: find the holed face the cursor is on
    const ln = h.n.clone().transformDirection(meshes.get(h.id).matrixWorld.clone().invert());
    F = S.faces(p).find(f => f.holes.length && f.n.dot(ln) > 0.99 && Math.abs(lp[f.pl.axis] - f.f) < 0.03);
  }
  return T(h.id, { n: h.n, point: h.point, F, v: F && S.nearestHole(F, lp) });
}
function floorAt(e) { const g = groundPoint(e); return g && Math.hypot(g.x, g.z) < 72 && cam.position.distanceTo(g) < 160 ? { floor: true, point: g } : null; }
const toScreen = (w, r) => { const s = w.clone().project(cam); return { x: (s.x + 1) / 2 * r.width, y: (1 - s.y) / 2 * r.height, z: s.z }; };
// Wheels, gears and collars want a shaft: one close to the cursor wins over what is behind it.
function nearShaft(mx, my, r, h, ex) {
  const k = hold.H.prim.kind; if (!S.AXIAL.has(k) || k === 'shaft' || k === 'standoff') return null;
  let best = null, bd = 16; const v = h?.F && S.nearestHole(h.F, h.lp), hw = v && v.distanceTo(h.lp) < 0.4 && v.clone().applyMatrix4(meshes.get(h.id).matrixWorld);
  for (const p of parts) {
    if (p.kind !== 'shaft' || p.hidden || ex.has(p.id)) continue; const m = meshes.get(p.id); m.updateMatrixWorld();
    if (hw) { const q = hw.clone().applyMatrix4(m.matrixWorld.clone().invert()); if (Math.hypot(q.y, q.z) < 0.07) return null; }   // pointing at the hole this shaft goes through: sit flush there
    const at = t => new V(t, 0, 0).applyMatrix4(m.matrixWorld), a = toScreen(at(0), r), b = toScreen(at(+p.params.len), r), dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, ((mx - a.x) * dx + (my - a.y) * dy) / L)) : 0, d = Math.hypot(a.x + u * dx - mx, a.y + u * dy - my), w = at(u * p.params.len);
    if (d < bd && (!h || cam.position.distanceTo(w) < h.dist + 0.4)) { bd = d; best = { id: p.id, point: w, n: new V(1, 0, 0).transformDirection(m.matrixWorld) }; }
  }
  return best;
}
// With nothing under the cursor, a hole within half an inch pulls the part in.
function nearHole(mx, my, r, ex) {
  let best = null, bd = Infinity; const cp = cam.position, w = new V(), right = new V(1, 0, 0).applyQuaternion(cam.quaternion);
  for (const p of parts) {
    if (p.hidden || ex.has(p.id) || p.kind === 'plastic') continue;
    const fh = S.faces(p), m = meshes.get(p.id); if (!fh.length || !m?.visible) continue; m.updateMatrixWorld();
    const c0 = new V().setFromMatrixPosition(m.matrixWorld), a = toScreen(c0, r), b = toScreen(c0.clone().add(right), r), reach = Math.min(48, Math.max(14, Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (const F of fh) {
      const n = F.n.clone().transformDirection(m.matrixWorld);
      for (const v of F.holes) {
        w.copy(v).applyMatrix4(m.matrixWorld); if (n.dot(w.clone().sub(cp)) >= 0) break;   // faces away
        const s = toScreen(w, r), d = Math.hypot(s.x - mx, s.y - my);
        if (d < Math.min(bd, reach) && s.z < 1) { bd = d; best = { id: p.id, point: w.clone(), n, F, v }; }
      }
    }
  }
  return best;
}
// A bolted-on part keeps sliding along what it is attached to while you drag it. It lets go when you pull it clear, or
// point straight at a hole on something else.
function slideAt(e) {
  const A = hold.slide; if (!A) return null;
  const v = setRay(e), h = pickEx(e, hold.ids);
  if (A.T.F && h?.F && !A.on.has(h.id) && h.dist < ray.ray.origin.distanceTo(A.O) + 6) return null;
  if (!A.T.F) {   // off a shaft once the cursor is well to the side of it
    const a = toScreen(A.O, v), b = toScreen(A.O.clone().add(new V(1, 0, 0).transformDirection(A.T.M)), v), dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, mx = e.clientX - v.left - a.x, my = e.clientY - v.top - a.y;
    if ((L < 4 ? Math.hypot(mx, my) : Math.abs(mx * dy - my * dx) / L) > 48) return null;
  }
  setRay(e); return S.slide(hold.H, A, hold.W, ray.ray);
}
function moveHold(e) { hold.lastE = e; if (!holdQ) holdQ = requestAnimationFrame(() => { holdQ = 0; if (hold) stepHold(); }); }
function stepHold() {
  const e = hold.lastE; if (!e) return;
  const exact = altHeld || !$('#autoS').checked, sl = !exact && slideAt(e), T = sl ? sl.T : targetAt(e), r = sl || S.solve(hold.H, T, hold.W, { exact, all: !!hold.whole });
  hold.r = r; hold.exact = exact;
  if (!r) { look(true); clearPreview(); return; }
  setPose(hold.H, r); look(true);
  const key = r.how + exact + !!r.blocked + [...r.pos.toArray(), ...r.quat.toArray()].map(v => v.toFixed(3));
  if (key !== hold.key) {
    hold.key = key; clearPreview();
    hold.bolts = $('#autoB').checked && !exact && !r.blocked && r.how !== 'floor' ? findBolts(hold.ids) : { added: [], screws: 0, pivots: 0 };
    for (const q of hold.bolts.added) if (q.kind === 'screw') { const g = ghostOf(q, 0x3fb86b); g.position.fromArray(q.pos); g.quaternion.fromArray(q.quat); prevG.add(g); }
    if (r.hole && T.F) showHoles(T, T.F, r.hole, !!r.blocked);
  }
  if (!hold.fresh) { for (const q of parts) if (q.kind === 'string') stringMesh(q); drawOverlays(); renderXform(); }
  chip(e, r);
}
// Put the held parts at pose r.
function setPose(H, r) {
  const M = new THREE.Matrix4().compose(r.pos, r.quat, new V(1, 1, 1)), p = new V(), q = new THREE.Quaternion(), s = new V();
  for (const g of H.group) { M.clone().multiply(g.rel).decompose(p, q, s); g.p.pos = p.toArray().map(r4); g.p.quat = q.toArray().map(v => Math.round(v * 1e6) / 1e6); }
  syncParts(H.group.map(g => g.p));
}
// The label by the cursor: what it lands on, and what holds it there.
function chip(e, r) {
  const el = $('#snapchip'), on = esc(r.on?.name || ''), b = hold.bolts, n = r.hole && S.holeName(r.on, r.hole);
  const bolt = b?.screws ? `${b.screws} screw${b.screws > 1 ? 's' : ''}` : b?.pivots ? 'turns on one screw' : '';
  let t = '';
  if (r.blocked) t = `Runs into ${esc(r.blocked.name)}<small>Turn it (R), tip it (T) or pick another hole</small>`;
  else if (hold.exact) t = 'Free placement: no snap, no screws';
  else if (r.how === 'nest') t = `Inside ${on}${n ? ', ' + n : ''}`;
  else if (r.how === 'slide') t = `Rides on ${on}`;
  else if (r.how !== 'floor') t = `On ${on}${n ? ', ' + n : ''}`;
  if (!r.blocked && bolt) t += ` · ${bolt}`;
  if (!r.blocked && r.note) t += `<small>${r.note === 'turned' ? 'Turned to fit' : r.note[0].toUpperCase() + r.note.slice(1)}</small>`;
  if (!r.blocked && b?.pivots && !b.screws && P.KINDS[hold.H.prim.kind].holes) t += '<small>Only one hole lines up. Tip it (T) to use more</small>';
  if (hold.note) t += `<small>${hold.note}</small>`;
  if (!t) { el.hidden = true; return; }
  const v = vp.getBoundingClientRect();
  el.innerHTML = t; el.className = 'snapchip' + (r.blocked ? ' bad' : ''); el.hidden = false;
  el.style.left = Math.min(v.width - 270, e.clientX - v.left + 20) + 'px'; el.style.top = Math.min(v.height - 110, e.clientY - v.top + 20) + 'px';
}
function endHold() { look(false); hold = null; cancelAnimationFrame(holdQ); holdQ = 0; clearPreview(); }
// Let go. again: keep another one in hand.
function dropHold(again) {
  if (holdQ) { cancelAnimationFrame(holdQ); holdQ = 0; stepHold(); }
  const h = hold, r = h.r; if (!r) return h.fresh || h.sticky ? undefined : cancelHold();
  if (r.blocked && !altHeld) {
    if (h.fresh || h.sticky) return toast(`It would run into ${r.blocked.name}. Turn it (R), tip it (T) or pick another hole.`);
    const n = r.blocked.name; cancelHold(); return toast(`Put back: there it would run into ${n}.`);
  }
  if (!h.fresh && h.start.every(([p, a]) => new V(...a).distanceTo(new V(...p.pos)) < 1e-3) && Math.abs(new THREE.Quaternion(...h.start[0][2]).dot(r.quat)) > 0.99999) return cancelHold();
  if (!h.whole) { lastQ.set(h.H.prim.kind, r.quat.toArray()); if (h.auto) lastEnd.set(h.H.prim.kind, h.H.end); }
  const first = h.fresh && kept().length === 0; endHold(); undoS.push(h.undo); if (undoS.length > 120) undoS.shift(); redoS.length = 0;
  if (h.newGroups) groups.push(...h.newGroups);
  settle(h.H, r, h.touched, h.exact);
  if (again && h.again) return h.again();
  if (!h.fresh || !again) { setTool('select'); select(h.base || [...h.ids]); }
  if (first) glide();
}
// After parts land: old screws that joined them to the rest come out, new ones go in where holes line up.
function settle(H, r, touched, exact) {
  const ids = new Set(H.group.map(g => g.p.id)), bolt = $('#autoB').checked && !exact, own = H.prim;
  if (r.how === 'nest') own.nest = 1; else delete own.nest;
  sync();
  const loose = bolt ? new Set(touched) : unbolted(touched); if (loose.size) { parts = parts.filter(p => !loose.has(p.id) && !loose.has(p.link)); sync(); }
  const b = bolt ? findBolts(ids) : { added: [], screws: 0, pivots: 0 };
  pushNamed(b.added); changed();
  if (b.added.length) toast(boltMsg(b)); else if (loose.size) toast(`Taken off: ${loose.size} screw${loose.size > 1 ? 's' : ''} removed`);
}
function cancelHold() {
  const h = hold; if (!h) return; press = null; orbit.enabled = true;
  for (const [p, a, b] of h.start) { p.pos = a; p.quat = b; }
  endHold();
  if (h.fresh) { parts = parts.filter(p => !h.ids.has(p.id)); sync(); } else { sync(); for (const q of parts) if (q.kind === 'string') stringMesh(q); drawOverlays(); renderXform(); }
  gizmo(); paint(); dock();
}

/* ---- picking things up ---- */
// The parts that move when you drag part id: it (or its component, or the selection), what hangs off it, and their screws.
function dragSet(id, alone) {
  const p = partById(id); let base = sel.includes(id) ? sel.filter(movable) : p.g ? groupIds(p.g).filter(movable) : [id]; if (!base.includes(id)) base = [id];
  const all = [...new Set([...base, ...AS.carried(linksNow(), base, parts.map(q => q.id), alone)])];
  return { base, ids: [...new Set([...all, ...hardwareOf(all).carry])], extra: all.length - base.length };
}
function pickUp(h, o = {}) {
  const d = dragSet(h.id, o.alone), m = meshes.get(h.id); m.updateMatrixWorld();
  const n = d.extra, note = n ? `Bringing ${n} attached part${n > 1 ? 's' : ''}. Hold Ctrl as you start to take just this one` : '';
  const L = linksNow(), held = new Set(d.ids);
  beginHold({ prim: h.id, ids: d.ids, base: d.base, grip: m.worldToLocal(h.point.clone()), note, ...o, e: null });
  if (!o.sticky) { hold.slide = S.slideFrom(hold.H, hold.W, h.point); if (hold.slide) hold.slide.on = new Set(d.ids.flatMap(id => [...(L.get(id) || [])]).filter(id => !held.has(id))); }
  if (o.e) { hold.lastE = o.e; stepHold(); }
}
// Take new parts in hand. They join the model when you drop them.
function takeNew(ps, o = {}) { const undo = o.undo || snapshot(); parts.push(...ps); sync(); beginHold({ prim: ps[0].id, ids: ps.map(p => p.id), fresh: true, ...o, undo }); }
function startPlace(i, params) {
  const L = P.LIB[i];
  if (L.kind === 'plastic') return setTool('sketch');
  if (L.kind === 'screw' || L.kind === 'nut') { setTool('bolt'); return toast('Click a hole to put a screw and nut through it.'); }
  setTool('select'); if (sel.length) select([]);
  const p = { id: uid(), kind: L.kind, params: structuredClone(params || L.params), pos: [0, 0, 0], quat: lastQ.get(L.kind) || P.defaultQuat(L.kind), name: uniqueName(L.name.replace(/ \d+×[\d×]*$/, '')), mass: null };
  takeNew([p], { auto: true, name: L.name, again: () => startPlace(i, p.params) });
}
function holdLength(d) {
  const p = hold.H.prim, pr = p.params;
  if ('holes' in pr && !P.KINDS[p.kind].fixed) pr.holes = Math.max(1, Math.min(70, pr.holes + d));
  else if (p.kind === 'shaft' || p.kind === 'standoff') pr.len = Math.max(0.5, Math.min(24, pr.len + d * 0.5));
  else return;
  sync(); hold.key = ''; look(true); stepHold(); dock();
}
function holdKey(k, back) {
  if (k === 'r') S.turn(hold.H, hold.r, back); else if (k === 't') back ? S.stand(hold.H, hold.r) : S.tip(hold.H, hold.r);
  else if (k === 'tab') { hold.H.end = (hold.H.end + 1) % 3; }
  hold.slide = null; hold.key = ''; stepHold(); dock();
}

canvas.addEventListener('pointerdown', e => {
  press = null; if (mode !== 'build' || e.button !== 0 || hold || buildStep >= 0 || !['select', 'move', 'rotate'].includes(tool) || tc.axis) return;
  const h = pick(e);
  if (!h) { if (e.shiftKey && tool === 'select') { orbit.enabled = false; box = { x: e.clientX, y: e.clientY, pid: e.pointerId }; } return; }
  if (!movable(h.id)) return;
  orbit.enabled = false; press = { x: e.clientX, y: e.clientY, h, pid: e.pointerId, alone: e.ctrlKey || e.metaKey };
}, { capture: true });
canvas.addEventListener('pointermove', e => {
  lastMove = e;
  if (box) return drawBox(e);
  if (press && !hold) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
    canvas.setPointerCapture(press.pid); pickUp(press.h, { alone: press.alone, e });
  }
  if (hold && (press || !e.buttons)) moveHold(e);
}, { capture: true });
const release = e => {
  if (box) { orbit.enabled = true; const b = box; box = null; $('#marquee').hidden = true; if (Math.hypot(e.clientX - b.x, e.clientY - b.y) > 5) { boxSelect(b, e); justDragged = true; } return; }
  if (!press) return; press = null; orbit.enabled = true;
  if (hold && !hold.fresh && !hold.sticky) { hold.lastE = e; justDragged = true; stepHold(); dropHold(); }
};
canvas.addEventListener('pointerup', release, { capture: true });
canvas.addEventListener('pointercancel', () => { if (press && hold) cancelHold(); press = null; box = null; $('#marquee').hidden = true; orbit.enabled = true; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
// Shift-drag on empty space selects what the box covers.
function drawBox(e) {
  const v = vp.getBoundingClientRect(), s = $('#marquee').style; $('#marquee').hidden = false;
  s.left = Math.min(box.x, e.clientX) - v.left + 'px'; s.top = Math.min(box.y, e.clientY) - v.top + 'px'; s.width = Math.abs(e.clientX - box.x) + 'px'; s.height = Math.abs(e.clientY - box.y) + 'px';
}
function boxSelect(b, e) {
  const r = canvas.getBoundingClientRect(), [x0, x1] = [b.x, e.clientX].sort((p, q) => p - q), [y0, y1] = [b.y, e.clientY].sort((p, q) => p - q);
  select(parts.filter(p => !p.hidden && p.kind !== 'string' && meshes.get(p.id)?.visible).filter(p => { const s = toScreen(new THREE.Box3().setFromObject(meshes.get(p.id)).getCenter(new V()), r); return s.z < 1 && s.x + r.left > x0 && s.x + r.left < x1 && s.y + r.top > y0 && s.y + r.top < y1; }).map(p => p.id));
}
// Double-click: everything joined to this part, screws and all.
canvas.addEventListener('dblclick', e => {
  if (mode !== 'build' || tool !== 'select' || hold) return; const h = pick(e); if (h) selectJoined([h.id]);
});
function selectJoined(ids) { const c = [...AS.connected(linksNow(), ids.filter(movable))]; if (c.length) select([...new Set([...c, ...hardwareOf(c).carry])]); }

/* ---- turning and nudging what is selected, without letting go of what it is bolted to ---- */
const mainSel = () => { const l = sel.filter(movable); return l.length ? l[l.length - 1] : null; };
function selHand() {
  const id = mainSel(); if (!id) return null;
  const d = dragSet(id), ids = new Set(d.ids), ps = [id, ...d.ids.filter(i => i !== id)].map(partById), W = S.world(parts, ids), H = S.hold(ps, new THREE.Quaternion(...ps[0].quat)); S.ignoreNow(H, W);
  return { H, W, base: d.base, touched: hardwareOf(d.ids).touched, prim: ps[0] };
}
function place2(s, r) {
  if (r.blocked) return toast(`It would run into ${r.blocked.name}.`);
  pushUndo(); setPose(s.H, r); settle(s.H, r, s.touched, false); select(s.base);
}
function spinSel(k, back) {
  const s = selHand(); if (!s) return; const at = S.attachment(s.prim, s.W), q = s.H.Q.clone();
  if (at) {
    s.H.grip = at.grip; const now = { quat: q, n: at.T.n, how: 'hole' };
    if (S.AXIAL.has(s.prim.kind) && k === 'r') s.H.Q = new THREE.Quaternion().setFromAxisAngle(at.T.n, (back ? -1 : 1) * Math.PI / 2).multiply(q), s.H.turned = true;
    else if (k === 'r') S.turn(s.H, now, back); else S.tip(s.H, now);
    if (S.AXIAL.has(s.prim.kind) && k === 't' && new V(1, 0, 0).applyQuaternion(q).dot(at.T.n) < 0) s.H.far = false;   // already on the far side: bring it back
    return place2(s, S.solve(s.H, at.T, s.W));
  }
  const bb = new THREE.Box3().setFromObject(meshes.get(s.prim.id)), c = bb.getCenter(new V()), now = { quat: q, n: new V(0, 1, 0), how: 'floor' };
  k === 'r' ? S.turn(s.H, now, back) : back ? S.stand(s.H, now) : S.tip(s.H, now);
  const r = S.solve(s.H, { floor: true, point: new V(c.x, 0, c.z) }, { others: [], ignore: new Set(), low: 0 }); r.pos.y += bb.min.y;
  r.blocked = S.blockedBy(s.H, new THREE.Matrix4().compose(r.pos, r.quat, new V(1, 1, 1)), s.W); place2(s, r);
}
// Arrow keys: one hole at a time, in the direction you see it. Shift+up/down lifts and lowers.
function nudge(key, up, fine) {
  const s = selHand(); if (!s) return; const M = S.matOf(s.prim), rt = new V(1, 0, 0).applyQuaternion(cam.quaternion);
  let ax = ['x', 'y', 'z'].map((k, i) => new V().setFromMatrixColumn(M, i).normalize()).filter(a => Math.abs(a.y) < 0.2).sort((a, b) => Math.abs(b.dot(rt)) - Math.abs(a.dot(rt)))[0] || new V(1, 0, 0);
  if (ax.dot(rt) < 0) ax.negate();
  const d = up ? new V(0, key === 'arrowup' ? 1 : -1, 0) : key === 'arrowright' ? ax : key === 'arrowleft' ? ax.negate() : new V(0, 1, 0).cross(ax).multiplyScalar(key === 'arrowup' ? 1 : -1);
  const at = S.attachment(s.prim, s.W), onShaft = at && at.T.p.kind === 'shaft' || S.SPIN.has(s.prim.kind);
  const pos = new V(...s.prim.pos).addScaledVector(d, fine || onShaft ? 0.125 : 0.5), quat = s.H.Q;
  place2(s, { pos, quat, how: s.prim.nest ? 'nest' : 'move', blocked: S.blockedBy(s.H, new THREE.Matrix4().compose(pos, quat, new V(1, 1, 1)), s.W, !!s.prim.nest) });
}
function unboltSel() {
  const t = new Set(hardwareOf(sel.filter(movable)).touched); if (!t.size) return toast('Nothing is bolted to it');
  act(() => { parts = parts.filter(p => !t.has(p.id) && !t.has(p.link)); }); toast(`${t.size} screw${t.size > 1 ? 's' : ''} removed`);
}

/* ---- the bar at the bottom: what you can do right now ---- */
const kb = k => `<kbd>${k}</kbd>`, cb = (a, t, k, c = '') => `<button data-c="${a}" class="${c}">${t}${k ? kb(k) : ''}</button>`;
function dock() {
  const el = $('#ctx'); let h = ''; const move = !hold && (tool === 'move' || tool === 'rotate');
  $('#mvopts').hidden = !move; const P1 = hold ? hold.H.prim : sel.length === 1 ? partById(sel[0]) : null;
  const len = P1 && sizable(P1) ? `<span class="len">${cb('shorter', '−', '', 'sq')}<b>${P.KINDS[P1.kind].holes ? `${P1.params.holes} hole${P1.params.holes > 1 ? 's' : ''}` : `${P1.params.len}"`}</b>${cb('longer', '+', '', 'sq')}</span>` : '';
  if (mode !== 'build') { el.hidden = true; return; }
  if (hold) h = `<b class="nm">${esc(hold.name || P1.name)}</b>${len}${cb('turn', 'Turn', 'R')}${cb('tip', S.AXIAL.has(P1.kind) ? 'Other side' : 'Tip', 'T')}${P.KINDS[P1.kind].holes ? cb('grip', ['Hold by the end', 'Other end', 'Hold by the middle'][hold.H.end], 'Tab') : ''}${cb('cancel', hold.fresh ? 'Cancel' : 'Put back', 'Esc')}`;
  else if (tool === 'bolt' || tool === 'pivot') h = `<span class="seg"><button data-c="bolt" aria-pressed="${tool === 'bolt'}">Screw and nut${kb('B')}</button><button data-c="pivot" aria-pressed="${tool === 'pivot'}">Pivot${kb('V')}</button></span>`;
  else if (sel.length && (tool === 'select' || move)) {
    const s = sel.map(partById).filter(Boolean), hw = s.every(p => P.isHardware(p.kind) || p.kind === 'string');
    h = `<b class="nm">${s.length > 1 ? `${s.length} parts` : esc(s[0]?.name || '')}</b>${len}${hw ? '' : cb('turn', 'Turn', 'R') + cb('tip', S.AXIAL.has(partById(mainSel())?.kind) ? 'Other side' : 'Tip', 'T') + cb('dup', 'Copy', 'Ctrl+D') + (hardwareOf(s.map(p => p.id)).touched.length ? cb('unbolt', 'Unbolt', '') : '')}${cb('del', 'Delete', 'Del', 'danger')}`;
  }
  el.innerHTML = h; el.hidden = !h; if ((hold && !hold.sticky) || tool === 'select') hint();
}
$('#ctx').addEventListener('click', e => {
  const a = e.target.closest('[data-c]')?.dataset.c; if (!a) return;
  if (hold) return ({ shorter: () => holdLength(-1), longer: () => holdLength(1), turn: () => holdKey('r'), tip: () => holdKey('t'), grip: () => holdKey('tab'), cancel: cancelModes })[a]?.();
  ({ shorter: () => changeLength(-1), longer: () => changeLength(1), turn: () => spinSel('r'), tip: () => spinSel('t'), dup: duplicate, unbolt: unboltSel, del, bolt: () => setTool('bolt'), pivot: () => setTool('pivot') })[a]?.();
});
function setTool(t) {
  cancelModes(); tool = t; if (t === 'sketch' || t === 'string') $('#empty').hidden = true; if (t !== 'measure') clearMeasure();
  $$('#tools button[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t || (t === 'pivot' && b.dataset.tool === 'bolt') || (t === 'rotate' && b.dataset.tool === 'move')));
  gizmo(); hint(); dock();
}
const HINTS = {
  select: 'Drag a part to move it. Drag empty space or right-drag to look around.',
  move: 'Drag an arrow to move along it. E switches to rings that turn the part.',
  rotate: 'Drag a ring to turn the part. W switches back to arrows.',
  mate: 'Click the hole you want to hold the part by, then click the hole it goes to.',
  measure: 'Click two points to measure between them.',
  load: 'Click a part where a force acts. Set its size and direction under Analyze, Stress.',
  bolt: 'Click a hole to put a screw and nut through it.',
  pivot: 'Click a hole to put a pivot through it. The parts it joins turn about it.',
  sketch: 'Click a face or the floor to start drawing polycarbonate on it.',
  string: 'Click points on parts to run rope or a rubber band between them.',
};
// One key places each common part.
const QUICK = { c: 'C-channel 1×2×1', a: 'Angle 2×2', d: 'Standoff', n: 'Nylon spacer', k: 'Shaft collar', x: 'High-strength shaft 1/4"', o: 'Omni wheel 3.25"', y: 'Gear 36T', u: 'V5 Smart Motor 11W',
  'Shift+s': 'Linear slide rail', 'Shift+t': 'Slide truck', 'Shift+g': 'Rack gear', 'Shift+p': 'Pneumatic cylinder', 'Shift+f': 'Flat bar 2×', 'Shift+c': 'C-channel 1×5×1', 'Shift+w': 'Pulley (string spool)' };
const keyOf = name => { const k = Object.keys(QUICK).find(x => QUICK[x] === name); return k ? k.replace('Shift+', 'Shift+').replace(/(^|\+)([a-z])$/, (m, a, b) => a + b.toUpperCase()) : ''; };
const KEYS = [['Move parts', [['Drag', 'Move a part. What you attached to it comes too'], ['Ctrl + drag', 'Move only that part'], ['R', 'Turn it a quarter'], ['T', 'Tip it onto its next side, or the other side of the plate'], ['Shift+T', 'Stand it on end'], ['Tab', 'In your hand: hold it by the end'], ['Arrows', 'Move the selection one hole'], ['Shift + up / down', 'Raise or lower one hole'], ['[ / ]', 'Shorter or longer by a hole (Shift: 5)'], ['Alt', 'Free placement: no snap, no screws'], ['Shift + click', 'Place it and keep another in hand'], ['Esc', 'Put it back']]],
  ['Build', [['Space', 'Find any part by name'], ['Ctrl+D', 'Copy: the copy is in your hand'], ['J', 'Connect: pick a hole, then the hole it goes to'], ['B / V', 'Bolt / pivot bolt (a hinge)'], ['Shift+B', 'Snap the selection flush and bolt it'], ['S', 'String or rubber band'], ['P', 'Sketch polycarbonate'], ['I', 'Insert a part design from this project']]],
  ['Parts', Object.entries(QUICK).map(([k, n]) => [keyOf(n), n])],
  ['Edit', [['Double-click', 'Select everything joined to a part'], ['Shift + drag', 'On empty space: box select'], ['W / E', 'Exact move: arrows / rings'], ['M', 'Measure'], ['L', 'Add a force'], ['Shift+M', 'Mirror across centre'], ['Delete', 'Delete'], ['H / Alt+H', 'Hide / show all'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+S', 'Save to a file']]],
  ['View', [['Right-drag', 'Look around'], ['Middle-drag', 'Pan'], ['Scroll', 'Zoom to the cursor'], ['F', 'Fit'], ['1 / 3 / 7 / 0', 'Front, right, top, iso'], ['5', 'Orthographic'], ['Z', 'Wireframe'], ['\\\\', 'Hide or show both side panels'], ['Alt+1 / 2 / 3 / 4', 'Build, Check, Drive, Auton'], ['?', 'This list']]]];
function openKeys() {
  $('#keys .kgrid').innerHTML = KEYS.map(([h, rows]) => `<section><h3>${h}</h3>${rows.map(([k, d]) => `<div class="rowi"><span>${esc(d)}</span><kbd>${esc(k)}</kbd></div>`).join('')}</section>`).join('');
  $('#keys').hidden = false;
}
$('#keys').addEventListener('click', e => { if (e.target === $('#keys') || e.target.closest('[data-close]')) $('#keys').hidden = true; });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#keys').hidden) { $('#keys').hidden = true; e.stopImmediatePropagation(); } }, true);
function hint(t) { const e = $('#hint'); e.textContent = t || HINTS[tool]; e.hidden = !t && tool === 'select' && (!!hold || sel.length > 0); }

/* ---------- picking ---------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, cam);
  const h = ray.intersectObjects([...meshes.values()].filter(m => m.visible), false)[0];
  return solidPick(h ? { id: h.object.userData.id, point: h.point.clone(), n: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize() : new V(0, 1, 0), mesh: h.object, dist: h.distance } : null, new Set());
}
/* ---------- holes: plates count as solid under the cursor ---------- */
// The meshes have real hole cut-outs, so a ray aimed at a hole would fall through to whatever is behind it. Each holed
// plate face is also tested as a solid rectangle, which gives a clean normal and the list of holes on that face.
function facePick(ex) {
  let best = null;
  for (const p of parts) {
    if (p.hidden || ex?.has(p.id) || p.kind === 'plastic') continue;   // polycarbonate isn't a rectangle: its mesh is solid anyway
    const fh = S.faces(p); if (!fh.length) continue;
    const m = meshes.get(p.id); if (!m?.visible) continue; m.updateMatrixWorld();
    const lr = ray.ray.clone().applyMatrix4(m.matrixWorld.clone().invert());
    for (const F of fh) {
      const a = F.pl.axis, d = lr.direction[a]; if (Math.abs(d) < 1e-9 || d * F.n[a] > 0) continue;
      const t = (F.f - lr.origin[a]) / d; if (t <= 0 || (best && t >= best.dist)) continue;
      const lp = lr.origin.clone().addScaledVector(lr.direction, t);
      if (['x', 'y', 'z'].some(k => k !== a && (lp[k] < F.pl.b[k][0] - 1e-3 || lp[k] > F.pl.b[k][1] + 1e-3))) continue;
      best = { id: p.id, point: lp.clone().applyMatrix4(m.matrixWorld), n: F.n.clone().transformDirection(m.matrixWorld), mesh: m, dist: t, F, lp };
    }
  }
  return best;
}
// the nearer of the mesh hit and the solid-plate hit (on the same part, the plate wins: its normal is exact)
function solidPick(h, ex) {
  const f = facePick(ex);
  if (!f) return h;
  if (!h || f.dist <= h.dist + 0.03 || (h.id === f.id && f.dist - h.dist < 0.3)) return f;
  return h;
}
function pickEx(e, ex) {
  setRay(e);
  const h = ray.intersectObjects([...meshes.values()].filter(m => m.visible && !ex.has(m.userData.id) && partById(m.userData.id)?.kind !== 'string'), false)[0];
  return solidPick(h ? { id: h.object.userData.id, point: h.point.clone(), n: h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize(), mesh: h.object, dist: h.distance } : null, ex);
}
// rings on the holes near the target, the target one bright
const holeG = new THREE.Group(); holeG.renderOrder = 25; scene.add(holeG);
const ringGeo = new THREE.RingGeometry(0.1, 0.15, 24), ringGeo2 = new THREE.RingGeometry(0.17, 0.26, 32);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide });
const ringMat2 = new THREE.MeshBasicMaterial({ color: 0x3fd17a, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }), ringMat3 = ringMat2.clone(); ringMat3.color.setHex(0xe5484d);
function showHoles(T, F, target, bad) {
  holeG.clear(); const nw = F.n.clone().transformDirection(T.M), q = new THREE.Quaternion().setFromUnitVectors(new V(0, 0, 1), nw);
  for (const v of F.holes) {
    const d = v.distanceTo(target); if (d > 2.6) continue; const on = d < 1e-3;
    const ring = new THREE.Mesh(on ? ringGeo2 : ringGeo, on ? bad ? ringMat3 : ringMat2 : ringMat); ring.renderOrder = 25;
    ring.position.copy(v).applyMatrix4(T.M).addScaledVector(nw, 0.015); ring.quaternion.copy(q); holeG.add(ring);
  }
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
  if (!down || mode === 'drive') return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const ok = moved < 5 && down.b === 0 && !down.axis && !justDragged; down = null;
  if (ok) click(e, pick(e));
});
let hovReq = false;
canvas.addEventListener('pointermove', e => {
  if (hold) return;
  if (!e.buttons) { if (tool === 'bolt' || tool === 'pivot') boltMove(e); else if (sketch) { sketch.cur = sketchUV(e); drawSketch(); } else if (stringing?.pts.length) { const h = pick(e), a = h && stringAnchor(h); stringDraw(a ? anchorWorld(a) : null); } }
  if (hovReq || drag || e.buttons) return; hovReq = true;
  requestAnimationFrame(() => { hovReq = false; const h = pick(e); const id = h ? h.id : null; if (id !== hover) { hover = id; paint(); canvas.style.cursor = !id ? '' : ['select', 'move', 'rotate'].includes(tool) && mode === 'build' ? 'grab' : 'pointer'; } });
});
canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; paint(); } });
function click(e, h) {
  if (buildStep >= 0) return;
  if (hold) { hold.lastE = e; stepHold(); return dropHold(e.shiftKey); }
  if (tool === 'bolt' || tool === 'pivot') return boltClick(h);
  if (tool === 'sketch') return sketchClick(h, e);
  if (tool === 'string') return stringClick(h);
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
    if (!h || !movable(h.id)) return toast('Click a hole on the part you want to move');
    if (!sel.includes(h.id)) select([h.id]); pickUp(h, { sticky: true, e }); return hint('Now click the hole it goes to. Esc puts it back.');
  }
  if (!h) { if (!e.shiftKey) select([]); return; }
  const add = e.shiftKey || e.ctrlKey || e.metaKey, hp = partById(h.id);
  if (hp?.g && !e.altKey) {
    const ids = groupIds(hp.g), whole = sel.length === ids.length && ids.every(id => sel.includes(id));
    if (!add) return whole ? select([h.id]) : select(ids);   // first click picks the component, the next click picks the part
    const all = ids.every(id => sel.includes(id));
    sel = all ? sel.filter(id => !ids.includes(id)) : [...new Set([...sel, ...ids])]; return select(sel);
  }
  select([h.id], add);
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
  if (h.F && st) { const v = S.nearestHole(h.F, lp); if (v) { const o = v.clone(); o[h.F.pl.axis] = lp[h.F.pl.axis]; return o.applyMatrix4(m.matrixWorld); } }
  const k = [0, 1, 2].reduce((a, i) => Math.abs(ln.getComponent(i)) > Math.abs(ln.getComponent(a)) ? i : a, 0);
  if (!st) return point.clone();
  const o = P.latticeOffset(p.kind), offs = [o.x, o.y, o.z];
  for (let i = 0; i < 3; i++) if (i !== k) lp.setComponent(i, Math.round((lp.getComponent(i) - offs[i]) / P.PITCH) * P.PITCH + offs[i]);
  return lp.applyMatrix4(m.matrixWorld);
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
  const s = { id: uid(), kind: 'screw', params: { len: b.len, ...(tool === 'pivot' ? { pivot: 1 } : {}) }, pos: b.wp.toArray().map(r4), quat, name: '', mass: null };
  const n = { id: uid(), kind: 'nut', params: {}, pos: b.wp.clone().addScaledVector(b.wn, -b.grip).toArray().map(r4), quat, name: '', mass: null, link: s.id };
  return [s, n];
}
function pushNamed(list) { for (const p of list) { p.name = uniqueName(p.kind === 'screw' ? (p.params.pivot ? 'Pivot' : 'Screw') : 'Nut'); parts.push(p); } }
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

/* ---------- snap to fit: seat moved parts flush on the parts they overlap, holes lined up ---------- */
// Metal is modelled as its thin plates (floor, walls, lips). A part dropped into another, or just short of it, is
// moved the least distance that leaves a plate lying flat on a plate of the other part, with the hole grids lined up
// and nothing passing through anything. Then auto-bolt can screw the overlap.
function platesOf(p, shrink = 0, inPlane = shrink) {   // shrink: off the thickness; inPlane: off the length and width
  const m = meshes.get(p.id); if (!m) return [];
  m.updateMatrixWorld();
  const R = new THREE.Matrix3().setFromMatrix4(m.matrixWorld), o = P.latticeOffset(p.kind);
  return P.holePlates(p).map((pl, i) => {
    const c = new V((pl.b.x[0] + pl.b.x[1]) / 2, (pl.b.y[0] + pl.b.y[1]) / 2, (pl.b.z[0] + pl.b.z[1]) / 2);
    const h = new V((pl.b.x[1] - pl.b.x[0]) / 2, (pl.b.y[1] - pl.b.y[0]) / 2, (pl.b.z[1] - pl.b.z[0]) / 2);
    for (const a of ['x', 'y', 'z']) h[a] = Math.max(1e-4, h[a] - (a === pl.axis ? shrink : inPlane));
    const n = new V(pl.axis === 'x' ? 1 : 0, pl.axis === 'y' ? 1 : 0, pl.axis === 'z' ? 1 : 0).transformDirection(m.matrixWorld);
    const hole = new V(o.x, o.y, o.z); hole[pl.axis] = c[pl.axis];
    return { p, pl, m, n, ob: new OBB(c.clone().applyMatrix4(m.matrixWorld), h, R.clone()), hole: hole.applyMatrix4(m.matrixWorld), key: p.id + ':' + i };
  });
}
// Every flush spot for the moved parts as they are turned now, best (shortest move) first.
// Each is { T, d, nest, on }: the move, its length, whether it nests inside a channel, and the part it sits against.
function seatCands(ids) {
  const set = new Set(ids), moved = parts.filter(p => set.has(p.id) && !P.isHardware(p.kind) && P.holePlates(p).length);
  const none = { overlapping: false, list: [] };
  if (!moved.length) return none;
  const others = parts.filter(p => !set.has(p.id) && !p.hidden && p.kind !== 'string' && !P.isHardware(p.kind) && P.holePlates(p).length && meshes.get(p.id)?.visible);
  const mine = moved.flatMap(p => platesOf(p, 0.012, 0.05)), theirs = others.flatMap(p => platesOf(p, 0.012, 0.05));
  const mineF = moved.flatMap(p => platesOf(p)), near = theirs.filter(b => mine.some(a => a.ob.center.distanceTo(b.ob.center) < a.ob.halfSize.length() + b.ob.halfSize.length() + 1.8));
  if (!near.length) return none;
  // nested: walls of one channel lying in the plane of the other's walls (a channel nested in a channel) are allowed when lenient
  const hits = (T, nest, cnt) => { for (const a of mine) { const oa = a.ob.clone(); oa.center.add(T); for (const b of near) {
    if (nest && Math.abs(a.n.dot(b.n)) > 0.995 && Math.abs(oa.center.clone().sub(b.ob.center).dot(b.n)) < 0.012) { if (cnt && oa.intersectsOBB(b.ob)) cnt.n++; continue; }
    if (oa.intersectsOBB(b.ob)) return true; } } return false; };
  const overlapping = hits(new V());
  const span = (ob, n) => { const e = ob.rotation.elements, r = Math.abs(n.x * e[0] + n.y * e[1] + n.z * e[2]) * ob.halfSize.x + Math.abs(n.x * e[3] + n.y * e[4] + n.z * e[5]) * ob.halfSize.y + Math.abs(n.x * e[6] + n.y * e[7] + n.z * e[8]) * ob.halfSize.z, c = ob.center.dot(n); return [c - r, c + r]; };
  const thFull = new Map(others.flatMap(p => platesOf(p)).map(x => [x.key, x]));
  const list = [];
  for (const a of mineF) for (const b of near) {
    const n = b.n; if (Math.abs(a.n.dot(n)) < 0.995) continue;
    const bf = thFull.get(b.key); if (!bf) continue;
    // only plates that already overlap face-on (or nearly)
    const [a0, a1] = span(a.ob, n), [b0, b1] = span(bf.ob, n), e = bf.ob.rotation.elements;
    if ([0, 1, 2].filter(i => 'xyz'[i] !== bf.pl.axis).some(i => { const u = new V(e[i * 3], e[i * 3 + 1], e[i * 3 + 2]), sa = span(a.ob, u), sb = span(bf.ob, u); return Math.max(sa[0], sb[0]) > Math.min(sa[1], sb[1]) - 0.2; })) continue;
    for (const sN of [b1 - a0, b0 - a1]) {
      if (!overlapping && Math.abs(sN) > 0.06) continue;
      const T = n.clone().multiplyScalar(sN);
      // line the holes up: put a hole of the moving plate on the other part's grid
      const inv = bf.m.matrixWorld.clone().invert(), lp = a.hole.clone().add(T).applyMatrix4(inv), o = P.latticeOffset(bf.p.kind), fix = new V();
      for (const ax of ['x', 'y', 'z']) if (ax !== bf.pl.axis) fix[ax] = Math.round((lp[ax] - o[ax]) / P.PITCH) * P.PITCH + o[ax] - lp[ax];
      const fl = fix.length(); if (fl > 1e-6) T.add(fix.transformDirection(bf.m.matrixWorld).multiplyScalar(fl));
      const d = T.length(); if (d > (overlapping ? 1.6 : 0.4) || list.some(c => c.T.distanceTo(T) < 0.03)) continue;
      if (!hits(T)) list.push({ T, d, score: d, on: bf.p });
      else if (overlapping) {   // nesting: the more walls lie in line with the other channel's walls, the better
        const cnt = { n: 0 };
        if (!hits(T, true, cnt)) list.push({ T, d, score: d + 0.03 - 0.08 * Math.min(2, cnt.n), nest: true, on: bf.p });
      }
    }
  }
  // the proper nest: a channel inside an identical channel, walls in line, its floor resting on the other's floor
  if (overlapping) for (const pa of moved) for (const pb of others) {
    if (pa.kind !== 'channel' || pb.kind !== 'channel' || +pa.params.across !== +pb.params.across) continue;
    const ma = meshes.get(pa.id).matrixWorld, mb = meshes.get(pb.id).matrixWorld, ax = (m, i) => new V().setFromMatrixColumn(m, i).normalize();
    if (ax(ma, 2).dot(ax(mb, 2)) < 0.999 || Math.abs(ax(ma, 0).dot(ax(mb, 0))) < 0.999) continue;
    const inv = mb.clone().invert(), toB = inv.clone().multiply(ma), ga = meshes.get(pa.id).geometry, gb = meshes.get(pb.id).geometry;
    ga.computeBoundingBox(); gb.computeBoundingBox();
    const A = ga.boundingBox.clone().applyMatrix4(toB), B = gb.boundingBox, o = new V().applyMatrix4(toB), t = P.MAT[pb.params.mat]?.t || 0.04;
    if (A.max.x < B.min.x || A.min.x > B.max.x) continue;   // must overlap along the length
    const dl = new V(Math.round(o.x / P.PITCH) * P.PITCH - o.x, (B.min.y + B.max.y - A.min.y - A.max.y) / 2, B.min.z + t - A.min.z);
    const T = dl.applyMatrix3(new THREE.Matrix3().setFromMatrix4(mb)), d = T.length();
    if (d > 1.6 || list.some(c => c.T.distanceTo(T) < 0.03)) continue;
    if (!hits(T, true)) list.push({ T, d, score: d - 0.2, nest: true, on: pb });
  }
  list.sort((x, y) => x.score - y.score);
  return { overlapping, list };
}
// Move only these parts' meshes (cheaper than a full sync while dragging).
function syncParts(list) {
  for (const p of list) { const m = meshes.get(p.id); if (!m) { sync(); return; } m.position.fromArray(p.pos); m.quaternion.fromArray(p.quat); m.updateMatrixWorld(); }
}
// Ways to drop the moved parts here: flush spots as they are turned, then turned over. Best first.
function seatOptions(ids) {
  const set = new Set(ids), moved = parts.filter(p => set.has(p.id) && !P.isHardware(p.kind) && P.holePlates(p).length);
  if (!moved.length) return { overlapping: false, opts: [] };
  const group = parts.filter(p => set.has(p.id));
  const r = seatCands(ids), opts = [...r.list];
  if (r.overlapping) {
    const prim = moved[moved.length - 1], q0 = new THREE.Quaternion(...prim.quat), c = new THREE.Box3().setFromObject(meshes.get(prim.id)).getCenter(new V());
    const save = group.map(p => [p, [...p.pos], [...p.quat]]);
    for (const ax of [new V(1, 0, 0), new V(0, 1, 0)]) {
      const R = new THREE.Quaternion().setFromAxisAngle(ax.applyQuaternion(q0).normalize(), Math.PI);
      for (const p of group) { p.pos = new V(...p.pos).sub(c).applyQuaternion(R).add(c).toArray(); p.quat = R.clone().multiply(new THREE.Quaternion(...p.quat)).toArray(); }
      syncParts(group);
      for (const o of seatCands(ids).list) opts.push({ ...o, R, c, flip: true, score: o.score + 0.5 });
      for (const [p, a, b] of save) { p.pos = [...a]; p.quat = [...b]; }
      syncParts(group);
    }
  }
  opts.sort((x, y) => x.score - y.score);
  return { overlapping: r.overlapping, opts };
}
// Put the group back at base and apply one option to it.
function applyOpt(base, o) {
  for (const [p, a, b] of base) { p.pos = [...a]; p.quat = [...b]; }
  if (o && !o.asis) for (const [p] of base) {
    let v = new V(...p.pos), q = new THREE.Quaternion(...p.quat);
    if (o.R) { v = v.sub(o.c).applyQuaternion(o.R).add(o.c); q = o.R.clone().multiply(q); }
    p.pos = v.add(o.T).toArray().map(r4); p.quat = q.toArray().map(x => Math.round(x * 1e6) / 1e6);
  }
  syncParts(base.map(x => x[0]));
}
let seatFlip = false, seatNest = false;
function seatSel(ids) {
  seatFlip = seatNest = false;
  const set = new Set(ids), moved = parts.filter(p => set.has(p.id) && !P.isHardware(p.kind) && P.holePlates(p).length);
  if (!moved.length) return 0;
  const all = new Set([...ids, ...hardwareOf(moved.map(p => p.id)).carry]), base = parts.filter(p => all.has(p.id)).map(p => [p, [...p.pos], [...p.quat]]);
  const r = seatOptions([...all]), o = r.opts[0];
  if (!o) return r.overlapping ? -1 : 0;
  for (const p of moved) { if (o.nest) p.nest = 1; else delete p.nest; }
  if (o.d < 1e-3) return 0;
  applyOpt(base, o); sync(); seatFlip = !!o.flip; seatNest = !!o.nest; return o.d;
}

/* ---------- drop preview: green screws show what gets bolted ---------- */
const prevG = new THREE.Group(); scene.add(prevG);
function clearPreview() { for (const c of [...prevG.children]) { prevG.remove(c); c.traverse(o => o.material?.dispose()); } holeG.clear(); $('#snapchip').hidden = true; }
/* ---------- auto-bolt: find overlapping metal and bolt shared holes ---------- */
function autoBolt() {
  const sp = sel.length ? Math.max(0, seatSel(sel)) : 0;
  const r = findBolts(sel.length ? new Set(sel) : null);
  if (sp && !r.added.length) { changed(); return toast('Snapped flush, but no holes line up to bolt.'); }
  if (!r.added.length) return toast('No overlapping holes to bolt. Lay parts flat on each other so their holes line up.');
  act(() => pushNamed(r.added));
  toast(boltMsg(r));
}
const boltMsg = r => [r.screws ? `${r.screws} screw${r.screws > 1 ? 's' : ''}` : '', r.pivots ? `${r.pivots} pivot${r.pivots > 1 ? 's' : ''} (one shared hole)` : ''].filter(Boolean).join(' and ') + ' added';
// Bolt parts right after they are dropped, joined or moved, if Auto-bolt is on. Same undo step as the move.
const rePreview = () => { if (hold?.lastE) { hold.key = ''; stepHold(); } };
addEventListener('keydown', e => { if (e.key === 'Alt' && !altHeld) { altHeld = true; e.preventDefault(); rePreview(); } }, true);
addEventListener('keyup', e => { if (e.key === 'Alt') { altHeld = false; rePreview(); } }, true);
addEventListener('blur', () => { altHeld = false; });
function afterDrop(ids, pre = '', o = {}) {
  if (altHeld) { toast(pre + 'Placed exactly here (Alt held): not snapped or bolted.'); return; }
  const sn = $('#autoS').checked && !o.noSeat ? seatSel(ids) : 0;
  if (sn > 0) { changed(); pre += seatFlip ? 'Turned over and snapped flush. ' : seatNest ? 'Nested inside. ' : 'Snapped flush. '; } else if (sn < 0) pre += 'These parts pass through each other and can\'t sit flush this way round: turn one over (T while placing, or the rotate tool). ';
  if (!$('#autoB').checked) { if (pre) toast(pre.trim()); return; }
  const r = findBolts(new Set(ids));
  if (!r.added.length) { if (pre) toast(pre.trim()); return; }
  pushNamed(r.added); changed(); toast(pre + boltMsg(r) + '. Ctrl+Z undoes.');
}
// Screws that sit wholly inside the moving parts go with them; screws joining them to the rest may come loose.
function hardwareOf(ids) {
  const set = new Set(ids), its = items(), solids = its.filter(i => !P.isHardware(i.p.kind) && i.p.kind !== 'spacer'), carry = [], touched = [];
  for (const it of its) {
    if (it.p.kind !== 'screw' || set.has(it.p.id)) continue;
    const ps = MO.pierced(it, solids).map(s => s.p.id);
    if (ps.length && ps.every(id => set.has(id))) { carry.push(it.p.id); parts.filter(n => n.link === it.p.id).forEach(n => carry.push(n.id)); }
    else if (ps.some(id => set.has(id))) touched.push(it.p.id);
  }
  return { carry, touched };
}
function unbolted(ids) {
  const out = new Set(); if (!ids.length) return out;
  const its = items(), solids = its.filter(i => !P.isHardware(i.p.kind) && i.p.kind !== 'spacer');
  for (const id of ids) { const it = its.find(i => i.p.id === id); if (it && MO.pierced(it, solids).length < 2) out.add(id); }
  return out;
}
function findBolts(only) {
  const pool = parts.filter(p => !p.hidden && P.holePlates(p).length);
  const plates = [];
  for (const p of pool) { const mesh = meshes.get(p.id); mesh.updateMatrixWorld(); const box = new THREE.Box3().setFromObject(mesh).expandByScalar(0.03); for (const pl of P.holePlates(p)) plates.push({ p, m: mesh.matrixWorld.clone(), pl, box }); }
  const added = []; const done = []; let pivots = 0;
  const shafts = parts.filter(q => q.kind === 'shaft' && !q.hidden).map(q => ({ o: new V(...q.pos), d: new V(1, 0, 0).applyQuaternion(new THREE.Quaternion(...q.quat)), len: +q.params.len }));
  const shaftIn = (wp, wn) => shafts.some(s => { if (Math.abs(s.d.dot(wn)) < 0.98) return false; const r = wp.clone().sub(s.o), t = r.dot(s.d); return t > -0.3 && t < s.len + 0.3 && r.sub(s.d.clone().multiplyScalar(t)).length() < 0.15; });
  const already = (wp, wn) => screwNear(wp, wn) || shaftIn(wp, wn) || done.some(([q, n]) => Math.abs(n.dot(wn)) > 0.98 && q.clone().sub(wp).sub(n.clone().multiplyScalar(q.clone().sub(wp).dot(n))).length() < 0.1);
  const axV = a => new V(a === 'x' ? 1 : 0, a === 'y' ? 1 : 0, a === 'z' ? 1 : 0);
  for (let i = 0; i < plates.length; i++) for (let j = 0; j < plates.length; j++) {
    const A = plates[i], B = plates[j];
    if (i === j || A.p.id === B.p.id || (A.p.g && A.p.g === B.p.g) || (only && !only.has(A.p.id) && !only.has(B.p.id)) || !A.box.intersectsBox(B.box)) continue;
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
    const pivot = shared.length === 1 && A.p.kind !== 'plastic' && B.p.kind !== 'plastic';
    if (shared.length > 1) {
      let best = [0, 0, -1];
      for (let a = 0; a < shared.length; a++) for (let b = a + 1; b < shared.length; b++) { const d = shared[a].distanceTo(shared[b]); if (d > best[2]) best = [a, b, d]; }
      pick2 = [shared[best[0]], shared[best[1]]];
      if (best[2] > 6) { const mid = pick2[0].clone().lerp(pick2[1], 0.5); pick2.push(shared.reduce((m, s) => s.distanceTo(mid) < m.distanceTo(mid) ? s : m)); }
    }
    for (const v of pick2) {
      v.setComponent('xyz'.indexOf(ax), outer);
      let wp = v.clone().applyMatrix4(A.m), wn = axV(ax).multiplyScalar(sign).transformDirection(A.m).normalize();
      if (wn.y < -0.3) { wp = wp.addScaledVector(wn, -stackDepth(wp, wn)); wn.negate(); }   // screw heads on top, nuts underneath
      if (already(wp, wn)) continue;
      const grip = stackDepth(wp, wn), bp = boltParts({ wp, wn, grip, len: P.screwFor(grip) });
      if (pivot) { bp[0].params.pivot = 1; pivots++; }
      added.push(...bp); done.push([wp, wn]);
    }
  }
  return { added, pivots, screws: added.length / 2 - pivots };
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
  if (hold) cancelHold();
  if (boltPrev) { scene.remove(boltPrev); boltPrev = null; }
  if (sketch) { scene.remove(sketch.g); sketch = null; $('#mlabel').hidden = true; }
  stringCancel();
  $('#quick').hidden = true; hint();
}
function changeLength(d) {
  const ps = sel.map(partById).filter(p => p && !P.KINDS[p.kind].fixed && ('holes' in p.params || (p.kind === 'shaft' || p.kind === 'standoff')));
  if (!ps.length) return;
  act(() => ps.forEach(p => { if ('holes' in p.params) p.params.holes = Math.max(1, Math.min(70, p.params.holes + d)); else p.params.len = Math.max(0.5, Math.min(24, p.params.len + d * 0.5)); }));
  toast(ps.length === 1 ? `${ps[0].name}: ${P.sizeText(ps[0])}` : `Changed ${ps.length} parts`);
}

/* ---------- edit commands ---------- */
function uniqueName(base) { let n = 1; const names = new Set(parts.map(p => p.name)); while (names.has(`${base} ${n}`)) n++; return `${base} ${n}`; }
// Copy: the copies come out in your hand, ready to put down.
function duplicate() {
  const src = sel.filter(movable); if (!src.length) return;
  const ids = [...new Set([...src, ...hardwareOf(src).carry])], map = new Map(ids.map(id => [id, uid()])), gmap = new Map(), ng = [], names = parts.length;
  const n = ids.map(id => { const p = { ...structuredClone(partById(id)), id: map.get(id) }; if (p.link) p.link = map.get(p.link) || p.link; return p; });
  for (const p of n) {
    if (p.g) { if (!gmap.has(p.g)) { const G = groupOf(p.g), c = { ...G, id: uid(), name: groupName(G.name.replace(/ \d+$/, '')) }; gmap.set(p.g, c.id); ng.push(c); } p.g = gmap.get(p.g); }
    else { p.name = uniqueName(p.name.replace(/ \d+$/, '')); }
    parts.push(p);   // so the next name comes out different
  }
  parts.length = names;
  const main = map.get(mainSel()); n.sort((a, b) => (b.id === main) - (a.id === main));
  const at = S.attachment(partById(mainSel()), S.world(parts, new Set(ids)));   // held by the hole the original is bolted at
  takeNew(n, { grip: at?.grip || null, name: n.length > 1 ? `Copy of ${src.length} parts` : n[0].name, base: src.map(id => map.get(id)), newGroups: ng, again: () => { select(src); duplicate(); } });
}
function del() {
  if (!sel.length) return; const ids = new Set(sel); parts.forEach(p => { if (p.link && ids.has(p.link)) ids.add(p.id); }); const k = ids.size;
  sel = []; act(() => {
    parts = parts.filter(p => !ids.has(p.id)); loads = loads.filter(l => !ids.has(l.partId));
    for (const s of parts.filter(p => p.kind === 'string')) s.params.anchors = s.params.anchors.filter(a => !ids.has(a.partId));
    parts = parts.filter(p => p.kind !== 'string' || p.params.anchors.length >= 2);
  });
  select([]); toast(`Deleted ${k} part${k > 1 ? 's' : ''}. Ctrl+Z brings ${k > 1 ? 'them' : 'it'} back.`);
}
function mirror() {
  if (!sel.length) return;
  const n = sel.filter(id => partById(id).kind !== 'string').map(id => P.mirrorPart(partById(id), uid()));
  n.forEach(p => { delete p.g; delete p.sid; });
  pushUndo(); parts.push(...n); sync(); const b = $('#autoB').checked ? findBolts(new Set(n.map(p => p.id))) : { added: [] }; pushNamed(b.added); changed(); select(n.map(p => p.id));
  toast(`Mirrored across the centre line${b.added.length ? ', ' + boltMsg(b) : ''}`);
}
function dropToFloor() {
  if (!sel.length) return; const b = new THREE.Box3(); sel.forEach(id => b.expandByObject(meshes.get(id)));
  act(() => sel.forEach(id => { const p = partById(id); p.pos[1] = r4(p.pos[1] - b.min.y); }));
}
function arrayCopy(count, d) {
  if (!sel.length || count < 1) return; const n = [];
  for (let k = 1; k <= count; k++) for (const id of sel) { const p = { ...structuredClone(partById(id)), id: uid() }; delete p.g; delete p.sid; p.name = uniqueName(p.name.replace(/ \d+$/, '')); p.pos = p.pos.map((v, i) => r4(v + d[i] * k)); n.push(p); }
  act(() => parts.push(...n)); toast(`Added ${n.length} copies`);
}
function setHidden(ids, v) { act(() => ids.forEach(id => { partById(id).hidden = v; })); }
function frame(all = false, slow = false) {
  const b = new THREE.Box3();
  const ids = !all && sel.length ? sel : parts.filter(p => !p.hidden).map(p => p.id);
  ids.forEach(id => { const m = meshes.get(id); if (m) b.expandByObject(m); });
  if (b.isEmpty()) b.set(new V(-6, 0, -5), new V(6, 2, 5));
  const c = b.getCenter(new V()), r = Math.max(4, b.getSize(new V()).length() / 2);
  const dir = cam.position.clone().sub(orbit.target).normalize();
  const to = c.clone().add(dir.multiplyScalar(r / Math.sin(THREE.MathUtils.degToRad(persp.fov / 2)) * 1.05)), end = () => { if (cam === ortho) { ortho.zoom = 1; fitOrtho(); } orbit.update(); };
  if (!slow || matchMedia('(prefers-reduced-motion: reduce)').matches) { orbit.target.copy(c); cam.position.copy(to); return end(); }
  const p0 = cam.position.clone(), t0 = orbit.target.clone(), s0 = performance.now(), me = frame.run = {};
  const step = () => { if (frame.run !== me || press || orbiting) return; const u = Math.min(1, (performance.now() - s0) / 350), k = u * u * (3 - 2 * u); cam.position.lerpVectors(p0, to, k); orbit.target.lerpVectors(t0, c, k); end(); if (u < 1) requestAnimationFrame(step); };
  step();
}
let orbiting = false; orbit.addEventListener('start', () => { orbiting = true; }); orbit.addEventListener('end', () => { orbiting = false; });
const glide = () => frame(true, true);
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
    const analyzing = !$('#pane-anal').hidden || mode === 'check';   // the balance ball and 18" box only while analysing, to keep building uncluttered
    cogM.visible = showCog && analyzing; cogM.position.copy(mp.cog);
    const h = mp.cog.y - mp.box.min.y; cogM.userData.ln.geometry.setFromPoints([new V(), new V(0, -h, 0)]); cogM.userData.ln.computeLineDistances();
    const c = mp.box.getCenter(new V()); boxM.position.set(c.x, mp.box.min.y + 9, c.z); boxM.visible = showBox && analyzing;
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
  document.body.classList.remove('mode-build', 'mode-check', 'mode-drive', 'mode-auton'); document.body.classList.add('mode-' + m);
  queueMicrotask(drawOverlays);
  $$('.modes button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === m));
  $$('#right .tabs button').forEach(b => b.hidden = !b.dataset.modes.split(' ').includes(m));
  $('#auton').hidden = m !== 'auton';
  cancelModes(); setTool('select'); motionRest();
  if (m === 'check') openTab('right', 'check');
  if (m === 'build') { const cur = $('#right .tabs button[aria-selected=true]'); if (!cur || cur.hidden) openTab('right', 'props'); if (checkSel) { checkSel = null; clearFea(); } }
  frontArrow.visible = m === 'check' && !!rcCache && !rcCache.empty;
  if (m !== 'drive') driveUI?.hide();
  if (m === 'auton') auton.show(); else auton.hide();
  if (m === 'drive') { openTab('right', 'drive'); driveUI.show(); }
  if (innerWidth <= 1000 && m !== 'check') $$('.panel').forEach(p => p.classList.remove('open'));
  requestAnimationFrame(resize);
}
$$('.modes button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
addEventListener('keydown', e => { if (e.altKey && !e.ctrlKey && !e.metaKey && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); setMode(['build', 'check', 'drive', 'auton'][+e.key - 1]); } }, true);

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
driveUI = initDrive({ scene, orbit, meshes, sun, getCam: () => cam, motionState: () => { motionRest(); return motionState(); }, moStrings: () => moStrings(),
  front: () => { const S = rcState(); return S.empty ? new V(0, 0, 1) : (S.cfg?.F || S.g.F || new V(0, 0, 1)); },
  restrings: matOf => { for (const p of parts) if (p.kind === 'string' && !p.hidden) stringMesh(p, matOf); },
  setBuildScenery: v => { grid1.visible = grid2.visible = v; overlay.visible = v; if (!v) { tc.detach(); clearPreview?.(); } },
  settings: () => settings.drive2 || (settings.drive2 = {}), save, sync: () => { sync(); gizmo(); } });

/* ---------- motion: turn a motor, see everything that follows ---------- */
let mo = null, moPlay = null;
const moTrace = new THREE.Group(); overlay.add(moTrace);
const moRod = new THREE.Group(); scene.add(moRod);
const rodGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 12), rodMat = new THREE.MeshStandardMaterial({ color: 0xe5e7ea, metalness: 0.8, roughness: 0.25 });
function motionState() {
  if (mo && mo.ver === ver) return mo;
  motionRest();
  const strs = parts.filter(p => p.kind === 'string' && !p.hidden), its = items(), mech = MO.build(its, A, { chains: strs.filter(p => p.params.type === 'chain').map(p => p.params.anchors.map(a => a.partId)), ropes: strs.filter(p => p.params.type === 'rope').map(p => ({ id: p.id, anchors: p.params.anchors })) });
  const drivers = [...mech.drivers.filter((d, i, a) => a.findIndex(x => x.motor === d.motor) === i), ...mech.pistons];
  const order = { lift: 0, piston: 1, other: 2, intake: 3, drive: 4 };
  drivers.sort((a, b) => (order[a.type === 'piston' ? 'piston' : a.motor.p.params.role] ?? 5) - (order[b.type === 'piston' ? 'piston' : b.motor.p.params.role] ?? 5));
  mo = { ver, its, mech, drivers, driver: null, res: null, an: null, idx: 0 };
  const pick = drivers.find(d => d.motor.p.id === settings.motor) || drivers[0];
  if (pick) runMotion(pick);
  return mo;
}
function moStrings() {
  const rest = new Map(mo.its.map(i => [i.p.id, i.m]));
  return parts.filter(p => p.kind === 'string' && !p.hidden).map(p => ({ p, pts: P0 => p.params.anchors.map(a => {
    const M = rest.get(a.partId); if (!M) return null;
    const b = mo.mech.partBody.get(a.partId) ?? mo.mech.rider.get(a.partId), ps = b == null ? null : P0(b);
    const w = new V(...a.local).applyMatrix4(M); return ps ? w.applyQuaternion(ps.q).add(ps.t) : w;
  }).filter(Boolean) }));
}
function runMotion(d) {
  mo.driver = d; settings.motor = d.motor.p.id;
  const strings = moStrings();
  mo.res = MO.sweep(mo.mech, d, { strings });
  mo.an = mo.res.ok && mo.res.frames.length > 1 ? MO.analyze(mo.mech, d, mo.res, { strings, motorsLike: dr => mo.its.filter(i => i.p.kind === 'motor' && i.p.params.role === dr.motor.p.params.role && mo.mech.drivers.some(x => x.motor === i && x.B !== x.A)) }) : null;
  mo.idx = mo.res.frames.findIndex(f => f.θ === 0);
  // path of the point that travels furthest
  moTrace.clear();
  if (mo.an?.curve.length > 1 && mo.an.curve[0].tip) {
    const g = new THREE.BufferGeometry().setFromPoints(mo.an.curve.map(c => c.tip));
    const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xf0b429, dashSize: 0.5, gapSize: 0.3, depthTest: false })); l.computeLineDistances(); l.renderOrder = 10; moTrace.add(l);
  }
}
function motionPose(i) {
  if (!mo?.res?.frames.length) return;
  mo.idx = Math.max(0, Math.min(mo.res.frames.length - 1, i));
  const f = mo.res.frames[mo.idx], M = new THREE.Matrix4(), mats = new Map();
  for (const it of mo.its) {
    const b = mo.mech.partBody.get(it.p.id) ?? mo.mech.rider.get(it.p.id), ps = b == null ? null : f.poses.get(b), m = meshes.get(it.p.id);
    if (!m) continue;
    const W = ps ? M.compose(ps.t, ps.q, new V(1, 1, 1)).clone().multiply(it.m) : it.m;
    W.decompose(m.position, m.quaternion, new V()); m.updateMatrixWorld(); mats.set(it.p.id, m.matrixWorld);
  }
  for (const p of parts) if (p.kind === 'string') stringMesh(p, id => mats.get(id) || meshes.get(id)?.matrixWorld);
  // a driven cylinder: barrel pointing at the rod end, rod drawn out to it
  const pd = mo.driver?.type === 'piston' ? mo.driver : null; moRod.clear();
  if (pd) {
    const at = (b, p) => { const ps = f.poses.get(b); return ps ? p.clone().applyQuaternion(ps.q).add(ps.t) : p.clone(); };
    const a = at(pd.A, pd.pa), e = at(pd.B, pd.pb), dir = e.clone().sub(a).normalize(), m = meshes.get(pd.cyl.p.id);
    if (m) {
      if (!m.userData.geo0) m.userData.geo0 = m.geometry;
      m.geometry = P.geometry('cylinder', { ...pd.cyl.p.params, state: 'in' });
      const q0 = new THREE.Quaternion(...pd.cyl.p.quat); m.position.copy(a); m.quaternion.setFromUnitVectors(pd.axis, dir).multiply(q0); m.updateMatrixWorld();
      const s0 = a.clone().addScaledVector(dir, 1.2 + +pd.cyl.p.params.stroke), L = s0.distanceTo(e);
      const rod = new THREE.Mesh(rodGeo, rodMat); rod.position.copy(s0).lerp(e, 0.5); rod.quaternion.setFromUnitVectors(new V(0, 1, 0), dir); rod.scale.set(1, Math.max(0.01, L), 1); moRod.add(rod);
    }
  }
  mo.posed = mo.idx !== mo.res.frames.findIndex(x => x.θ === 0);
  const pist = mo.driver?.type === 'piston';
  const el = $('#mo-ang'); if (el) { el.textContent = pist ? `${f.θ >= 0 ? '+' : ''}${f.θ.toFixed(2)}" of stroke` : `${Math.round(f.θ * 180 / Math.PI)}° (${(f.θ / (2 * Math.PI)).toFixed(2)} turns)`; $('#mo-t').value = mo.idx; }
  const c = mo.an?.curve[mo.idx]; const tv = $('#mo-tq'); if (tv && c) tv.textContent = `${pist ? Math.round(Math.abs(c.tg) / 0.0254) + ' N, ' : ''}${Math.round(Math.abs(c.tg) / mo.an.cap * 100)}%${mo.an.bands ? `, ${Math.round(Math.abs(c.tg + c.tb) / mo.an.cap * 100)}% with bands` : ''}`;
  const cur = $('#mo-cur'); if (cur && mo.an) cur.setAttribute('x1', cur.dataset.x0 * 1 + mo.idx / Math.max(1, mo.res.frames.length - 1) * cur.dataset.w), cur.setAttribute('x2', cur.getAttribute('x1'));
}
function motionRest() {
  if (moPlay) { cancelAnimationFrame(moPlay.raf); moPlay = null; }
  moTrace.clear(); moRod.clear();
  for (const m of meshes.values()) if (m.userData.geo0) { m.geometry = m.userData.geo0; delete m.userData.geo0; }
  if (mo?.posed) { mo.posed = false; sync(); }
}
function motionPlay() {
  if (moPlay) { cancelAnimationFrame(moPlay.raf); moPlay = null; renderMotionBtn(); return; }
  if (!mo?.res?.frames.length) return;
  moPlay = { dir: mo.idx >= mo.res.frames.length - 1 ? -1 : 1, last: performance.now(), acc: 0 };
  const n = mo.res.frames.length, per = Math.max(8, n / 3);   // about three seconds end to end
  const step = now => {
    if (!moPlay) return;
    moPlay.acc += (now - moPlay.last) / 1000 * per; moPlay.last = now;
    let i = mo.idx; while (moPlay.acc >= 1) { moPlay.acc--; i += moPlay.dir; if (i >= n - 1 || i <= 0) { moPlay.dir *= -1; i = Math.max(0, Math.min(n - 1, i)); } }
    motionPose(i); moPlay.raf = requestAnimationFrame(step);
  };
  moPlay.raf = requestAnimationFrame(step); renderMotionBtn();
}
const renderMotionBtn = () => { const b = $('#mo-play'); if (b) b.textContent = moPlay ? 'Pause' : 'Play'; };
const STOPS = { stroke: 'the cylinder reaches the end of its stroke', floor: 'hits the floor', lock: 'the linkage locks: it can’t go further without bending', rope: 'the string goes tight', turns: 'no stop found within 10 motor turns', spin: 'turns all the way round: no hard stop' };
function stopText(st) {
  if (!st) return '';
  if (st.what === 'part') return `${esc(partById(st.a)?.name || 'a part')} hits ${esc(partById(st.b)?.name || 'a part')}`;
  if (st.what === 'floor') return `${esc(partById(st.a)?.name || 'a part')} hits the floor`;
  if (st.what === 'stroke') return st.ext ? 'the cylinder is all the way out' : 'the cylinder is all the way in';
  if (st.what === 'end') { const q = partById(st.id); return q?.kind === 'rack' ? `the pinion runs off the end of ${esc(q.name)}` : `${esc(q?.name || 'the slide')} reaches the end of its rail`; }
  if (st.what === 'rope') return `${esc(partById(st.id)?.name || 'a string')} goes tight`;
  return STOPS[st.what] || st.what;
}
function renderMotion() {
  const el = $('#motion'); if (!el) return;
  if (!parts.length) { el.innerHTML = '<h2>Motion</h2><p class="sec">Build something first.</p>'; return; }
  const S = motionState(), d = S.driver;
  const guide = `<h3>How to make things move</h3>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">1</b><span style="text-align:left">Put a shaft through a motor. Gears and wheels on that shaft turn with it.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">2</b><span style="text-align:left">Run the shaft through the frame: it spins there like in a bearing.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">3</b><span style="text-align:left">For a linkage, overlap two bars at <b>one</b> hole: Auto-bolt makes it a pivot. Two or more shared holes bolt solid.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">4</b><span style="text-align:left">Rubber bands (String tool, S) are counted in the torque.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">5</b><span style="text-align:left">To slide: bolt a <b>slide rail</b> to the frame and a <b>slide truck</b> on it, then bolt the moving stage to the truck. A <b>rack gear</b> on the stage, meshed with a gear on a motor shaft, drives it.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">6</b><span style="text-align:left">Cascade: put a <b>pulley</b> (Shift+W) on a motor shaft and run a rope (S) from it, over the top of the frame, to the bottom of stage 1. A second rope from the frame, over the top of stage 1, to the bottom of stage 2 makes stage 2 rise twice as fast.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">7</b><span style="text-align:left">Claws and wings: mount a <b>pneumatic cylinder</b> with its barrel end on the frame and its rod end on the part that pivots. Pick it in the list above.</span></div>
    <div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:22px">8</b><span style="text-align:left">A bar on a shaft spins on it unless the app can tell otherwise. Set <b>On a shaft</b> in Properties to choose.</span></div>`;
  if (!S.drivers.length) { el.innerHTML = `<h2>Motion</h2><p class="sec">No motor has a shaft in it and no cylinder links two parts yet, so nothing can move.</p>${guide}`; return; }
  const pist = d.type === 'piston';
  const opts = S.drivers.map(x => `<option value="${esc(x.motor.p.id)}"${x === d ? ' selected' : ''}>${esc(x.motor.p.name)} (${x.type === 'piston' ? `piston, ${x.motor.p.params.stroke}" stroke` : `${esc(x.motor.p.params.role)}, ${x.motor.p.params.cart} rpm`})</option>`).join('');
  let body = '';
  if (!S.res.ok && pist) {
    body = `<div class="chk"><i class="bad">✕</i><div><b>${esc(d.motor.p.name)} can’t move anything: both its ends are on the frame.</b></div></div><p class="note">Put the rod end on the part that should move, and give that part a pivot (one shared hole, or a shaft).</p>`;
  } else if (!S.res.ok) {
    const chain = MO.whyJoined(S.mech, d.motor.p.id, d.shaft.p.id);
    body = `<div class="chk"><i class="bad">✕</i><div><b>${esc(d.shaft.p.name)} can’t turn: it is locked to the frame.</b>${chain.length ? `<br><span class="muted">${chain.map(c => esc(`${partById(c.a)?.name} → ${partById(c.b)?.name}: ${c.reason}`)).join('<br>')}</span>` : ''}</div></div>
      <p class="note">Move the parts apart, or set the screw that locks them to Pivot in Properties.</p>`;
  } else if (!S.an) {
    body = '<p class="note">This motor’s shaft turns, but nothing is attached to it.</p>';
  } else {
    const a = S.an, n = S.res.frames.length, turns = a.span / (2 * Math.PI), pk = a.peakG / a.cap, pkb = a.peakB / a.cap;
    const cls = x => x < 0.5 ? 'ok' : x < 0.85 ? 'warn' : 'bad';
    const floorY = Math.min(...S.its.map(i => i.box.min.y)), wheels = pist ? [] : S.its.filter(i => i.p.kind === 'wheel' && S.res.moving?.has(S.mech.partBody.get(i.p.id)) && i.box.min.y - floorY < 0.15);
    const card = wheels.length ? `<div class="mcard"><b>Drive wheel</b><p>${esc(d.motor.p.name)} turns ${esc(wheels.map(w => w.p.name).join(', '))}, on the floor: it drives the robot. Here the wheel just spins in the air. Drive the robot on a field to test it.</p><button class="btn pri" id="mo-drive">Test drive</button></div>`
      : `<div class="mcard"><b>${esc(a.kind.name)}</b><p>${esc(a.kind.text)}</p></div>`;
    body = `${card}
      <div class="mplay"><button class="btn pri" id="mo-play">Play</button><input type="range" id="mo-t" min="0" max="${n - 1}" step="1" value="${S.idx}" aria-label="${pist ? 'Piston' : 'Motor'} position"><button class="btn" id="mo-home" title="Back to the built position">Reset</button></div>
      <div class="rowi"><span>${pist ? 'Piston' : 'Motor angle'}</span><span id="mo-ang">0°</span></div>
      <div class="rowi"><span>${pist ? 'Force to hold here' : 'Holding torque here'}</span><span id="mo-tq">—</span></div>
      <div class="figs">
        <div class="fig"><b>${a.rise.toFixed(1)}"</b><span>${esc(a.topPart?.p.name || 'tip')} rises${a.reach > a.rise + 0.5 ? `, moves ${a.reach.toFixed(1)}" sideways` : ''}</span></div>
        ${pist ? `<div class="fig"><b>${Math.abs(a.span).toFixed(2)}"</b><span>of the ${d.motor.p.params.stroke}" stroke used</span></div>`
          : `<div class="fig"><b>${Math.abs(turns).toFixed(2)}</b><span>motor turns, end to end</span></div>
        <div class="fig"><b>${a.tFull.toFixed(2)} s</b><span>end to end at ${d.motor.p.params.cart} rpm (loaded)</span></div>`}
        <div class="fig"><b class="${cls(pk)}">${Math.round(pk * 100)}%</b><span>${pist ? 'of the cylinder’s push (about 50 N at 100 psi)' : 'peak holding torque'}${a.bands ? `, <b class="${cls(pkb)}">${Math.round(pkb * 100)}%</b> with bands` : ''}</span></div>
      </div>
      <div class="mstop"><b>One way</b><span>${stopText(S.res.stops.plus)}</span></div>
      <div class="mstop"><b>Other way</b><span>${stopText(S.res.stops.minus)}</span></div>
      <h3>${pist ? 'Force to hold it' : 'Torque to hold it'}</h3>
      <div class="chart" id="mo-chart"></div>
      <div class="lg2"><span><i style="background:#4c8dff"></i>gravity</span>${a.bands ? '<span><i style="background:#3fb86b"></i>with rubber bands</span>' : ''}<span><i style="background:#ff5c5c"></i>${pist ? 'cylinder push' : `${a.motors.length} motor${a.motors.length > 1 ? 's' : ''} at stall`}</span></div>
      ${a.bands && pkb > pk * 1.3 && pkb > 0.15 ? '<p class="note warn">The rubber bands pull harder than gravity: the motors now work to hold the lift down. Use fewer or weaker bands, or anchor them closer to the pivot.</p>' : ''}
      <p class="note">${pist ? ((a.bands ? pkb : pk) > 0.85 ? 'The cylinder can barely move this. Mount it further from the pivot, use two cylinders, or add rubber bands.' : 'The cylinder moves this easily.') + ' Pneumatics are all or nothing: it snaps to either end.' : (a.bands ? pkb : pk) > 0.85 ? 'The motors can barely hold this. Gear it down more, add a motor, or add rubber bands (String tool) pulling the lift up.' : (a.bands ? pkb : pk) > 0.5 ? 'Holds, but the motors will run hot when holding for long. Rubber bands help.' : 'The motors hold this easily.'}${pist ? '' : ''} Uses the model’s masses and the ${d.motor.p.params.cart} rpm cartridge stall torque, without a game object.</p>`;
  }
  el.innerHTML = `<h2>Motion</h2><p class="sec">Pick a motor or a cylinder. The app drives it and works out everything that moves with it, until something hits.</p>
    <div class="f"><label for="mo-m">Drive</label><select id="mo-m">${opts}</select></div>${body}
    <details><summary class="link" style="cursor:pointer;margin-top:12px">How the app reads your mechanism</summary>${guide}
    <p class="note">${S.mech.bodies.size} rigid groups, ${S.mech.hinges.length} hinges, ${S.mech.sliders.length} slides, ${S.mech.gears.length + S.mech.racks.length} gear meshes, ${S.mech.pistons.length} cylinders found.</p></details>`;
  if (S.an) drawMoChart(); motionPose(S.idx);
}
function drawMoChart() {
  const box = $('#mo-chart'), a = mo.an; if (!box) return;
  const W = Math.max(260, box.clientWidth || 300), H = 150, pl = 34, pr = 8, pt = 8, pb = 22;
  const pist = mo.driver?.type === 'piston', xs = a.curve.map(c => pist ? c.θ : c.θ * 180 / Math.PI), x0 = Math.min(...xs), x1 = Math.max(...xs) > x0 ? Math.max(...xs) : x0 + 1;
  const ys = a.curve.flatMap(c => [Math.abs(c.tg), Math.abs(c.tg + c.tb)]).concat(a.cap * 1.05), ym = Math.max(...ys);
  const X = v => pl + (v - x0) / (x1 - x0 || 1) * (W - pl - pr), Y = v => pt + (1 - v / ym) * (H - pt - pb);
  const line = (f, col) => `<polyline fill="none" stroke="${col}" stroke-width="2" points="${a.curve.map((c, i) => `${X(xs[i]).toFixed(1)},${Y(f(c)).toFixed(1)}`).join(' ')}"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Holding torque against motor angle">
    <line x1="${pl}" x2="${W - pr}" y1="${Y(a.cap)}" y2="${Y(a.cap)}" stroke="#ff5c5c" stroke-dasharray="4 3"/>
    ${line(c => Math.abs(c.tg), '#4c8dff')}${a.bands ? line(c => Math.abs(c.tg + c.tb), '#3fb86b') : ''}
    <line id="mo-cur" data-x0="${pl}" data-w="${W - pl - pr}" x1="${pl}" x2="${pl}" y1="${pt}" y2="${H - pb}" stroke="#fff" stroke-opacity=".6"/>
    <text x="${pl - 4}" y="${Y(a.cap) + 4}" text-anchor="end">${pist ? Math.round(a.cap / 0.0254) : a.cap.toFixed(1)}</text><text x="${pl - 4}" y="${H - pb}" text-anchor="end">0</text>
    <text x="${pl}" y="${H - 6}">${pist ? x0.toFixed(1) + '"' : Math.round(x0) + '°'}</text><text x="${W - pr}" y="${H - 6}" text-anchor="end">${pist ? x1.toFixed(1) + '" stroke' : Math.round(x1) + '° motor'}</text></svg>`;
}
$('#motion').addEventListener('input', e => { if (e.target.id === 'mo-t') { if (moPlay) motionPlay(); motionPose(+e.target.value); } });
$('#motion').addEventListener('change', e => { if (e.target.id === 'mo-m') { const d = mo.drivers.find(x => x.motor.p.id === e.target.value); if (d) { motionRest(); runMotion(d); save(); renderMotion(); } } });
$('#motion').addEventListener('click', e => {
  if (e.target.id === 'mo-play') motionPlay();
  if (e.target.id === 'mo-home') { if (moPlay) motionPlay(); motionPose(mo.res.frames.findIndex(f => f.θ === 0)); }
});

/* ---------- panels ---------- */
function openTab(side, name) {
  const root = side === 'left' ? '#left' : '#right';
  $$(`${root} .tabs button`).forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$(`${root} .pane`).forEach(p => p.hidden = p.id !== 'pane-' + name);
  if (side === 'right') {
    queueMicrotask(drawOverlays);
    if (name !== 'build' && buildStep >= 0) { buildStep = -1; sync(); }
    if (name === 'build') renderBuild();
    if (name === 'check') renderCheck();
    if (name === 'motion') renderMotion(); else motionRest();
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
  const CAT = ['Structure', 'Motion', 'Wheels', 'Motors', 'Electronics', 'Pneumatics', 'Plastic', 'Hardware'];
  const cats = [...new Set(P.LIB.map(l => l.cat))].sort((a, b) => (CAT.indexOf(a) + 1 || 99) - (CAT.indexOf(b) + 1 || 99));
  $('#lib').innerHTML = cats.map(c => {
    const its = P.LIB.map((l, i) => [l, i]).filter(([l]) => l.cat === c && (!q || (l.name + ' ' + c).toLowerCase().includes(q)));
    if (!its.length) return '';
    const open = q || (libOpen.has(c) ? true : !libClosed.has(c) && !c.startsWith('VEX parts'));
    return `<details data-cat="${esc(c)}"${open ? ' open' : ''}><summary>${esc(c.replace('VEX parts: ', 'VEX models: '))}<small>${its.length}</small></summary><div class="libgrid">${its.map(([l, i]) => `<button class="li" draggable="true" data-i="${i}" title="Add ${esc(l.name)}${keyOf(l.name) ? ` (${keyOf(l.name)})` : ''}">${thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : '<span class="ph"></span>'}${esc(l.name)}</button>`).join('')}</div></details>`;
  }).join('') || '<p class="hint">No parts match.</p>';
  if (curD) {
    const pid = PR.design(curD)?.project, ds = pid ? PR.designsIn(pid).filter(d => d.id !== curD && (!q || d.name.toLowerCase().includes(q))) : [];
    const open = q || !libClosed.has('__proj');
    $('#lib').insertAdjacentHTML('afterbegin', `<details data-cat="__proj" class="projsec"${open ? ' open' : ''}><summary>From this project<small>${ds.length}</small></summary>${ds.length ? `<div class="libgrid">${ds.map(d => { const t = PR.thumb(d.id); return `<button class="li comp" draggable="true" data-d="${esc(d.id)}" title="Insert ${esc(d.name)}">${t ? `<img src="${t}" alt="">` : '<span class="ph"></span>'}${esc(d.name)}<em>${d.type === 'part' ? 'Part' : 'Robot'} · ${d.count}</em></button>`; }).join('')}</div>` : `<p class="hint">Parts you build in this project show up here, ready to drop into a robot. <button class="linkb" data-cmd2="newPart">New part design</button></p>`}</details>`);
  }
}
const libOpen = new Set(), libClosed = new Set();
$('#lib').addEventListener('toggle', e => { const c = e.target.dataset?.cat; if (!c || $('#libq').value) return; if (e.target.open) { libOpen.add(c); libClosed.delete(c); } else { libClosed.add(c); libOpen.delete(c); } }, true);
$('#libq').oninput = renderLib;
$('#lib').addEventListener('click', e => { if (e.target.closest('[data-cmd2]')) return CMDS[e.target.closest('[data-cmd2]').dataset.cmd2](); const b = e.target.closest('.li'); if (b?.dataset.d) { startInsert(b.dataset.d); if (innerWidth <= 1000) $('#left').classList.remove('open'); return; } if (b) { startPlace(+b.dataset.i); if (innerWidth <= 1000) $('#left').classList.remove('open'); } });
// Drag out of the library: the part is in your hand as soon as it is over the workspace.
$('#lib').addEventListener('dragstart', e => { const b = e.target.closest('.li'); if (!b) return; dragItem = b.dataset.d ? { d: b.dataset.d } : { i: +b.dataset.i }; e.dataTransfer.setData('text/plain', b.textContent.trim()); e.dataTransfer.setDragImage(new Image(), 0, 0); });
$('#lib').addEventListener('dragend', () => { if (dragItem && hold) cancelHold(); dragItem = null; });
addEventListener('pointermove', e => { if (dragItem && !e.buttons) dragItem = null; }, true);   // the drag ended somewhere it could not be seen
vp.addEventListener('dragover', e => {
  if (!dragItem) return; e.preventDefault();
  if (!hold) { lastMove = null; dragItem.d ? startInsert(dragItem.d) : startPlace(dragItem.i); if (!hold) { dragItem = null; return; } }
  moveHold(e);
});
vp.addEventListener('drop', e => { if (!dragItem) return; e.preventDefault(); dragItem = null; if (hold) { hold.lastE = e; stepHold(); dropHold(); } });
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
const outExp = new Set();
function renderOutliner() {
  const loose = parts.filter(p => !p.g), cats = [...new Set(loose.map(p => P.KINDS[p.kind].cat))];
  const row = (p, cls = '') => `<div class="oi${cls}${sel.includes(p.id) ? ' on' : ''}" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${esc(P.sizeText(p).split(',')[0])}</small><button class="${p.hidden ? 'off' : ''}" data-eye aria-label="${p.hidden ? 'Show' : 'Hide'} ${esc(p.name)}" title="${p.hidden ? 'Show' : 'Hide'}">${p.hidden ? '○' : '●'}</button></div>`;
  const comps = groups.length ? '<h3>Components</h3>' + groups.map(G => {
    const ps = parts.filter(p => p.g === G.id), on = ps.every(p => sel.includes(p.id)), hid = ps.every(p => p.hidden), open = outExp.has(G.id);
    return `<div class="oi grp${on ? ' on' : ''}" data-g="${esc(G.id)}"><button class="exp" data-exp aria-expanded="${open}" aria-label="Show parts">${open ? '▾' : '▸'}</button><span>${esc(G.name)}</span><small>${ps.length} parts</small><button class="${hid ? 'off' : ''}" data-eye aria-label="${hid ? 'Show' : 'Hide'} ${esc(G.name)}">${hid ? '○' : '●'}</button></div>` + (open ? ps.map(p => row(p, ' sub')).join('') : '');
  }).join('') : '';
  $('#outl').innerHTML = parts.length ? comps + cats.map(c => `<h3>${c}</h3>` + loose.filter(p => P.KINDS[p.kind].cat === c).map(p => `<div class="oi${sel.includes(p.id) ? ' on' : ''}" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${esc(P.sizeText(p).split(',')[0])}</small><button class="${p.hidden ? 'off' : ''}" data-eye aria-label="${p.hidden ? 'Show' : 'Hide'} ${esc(p.name)}" title="${p.hidden ? 'Show' : 'Hide'}">${p.hidden ? '○' : '●'}</button></div>`).join('')).join('') : '<p class="hint">No parts yet. Add some from the library.</p>';
}
$('#outl').addEventListener('click', e => {
  const row = e.target.closest('.oi'); if (!row) return; const id = row.dataset.id;
  if (row.dataset.g) {
    const gid = row.dataset.g, ids = groupIds(gid);
    if (e.target.closest('[data-exp]')) { outExp.has(gid) ? outExp.delete(gid) : outExp.add(gid); return renderOutliner(); }
    if (e.target.closest('[data-eye]')) return setHidden(ids, !ids.every(i => partById(i).hidden));
    return select(ids);
  }
  if (e.target.closest('[data-eye]')) return setHidden([id], !partById(id).hidden);
  select([id], e.shiftKey || e.ctrlKey || e.metaKey);
});
$('#outl').addEventListener('dblclick', e => { const row = e.target.closest('.oi'); if (row) { select(row.dataset.g ? groupIds(row.dataset.g) : [row.dataset.id]); frame(); } });

// properties
function fieldHTML(p, [k, lab, type, ...o]) {
  const v = p.params[k];
  if (type === 'num') return `<div class="f"><label for="pf-${k}">${lab}</label><input id="pf-${k}" data-param="${k}" type="number" min="${o[0]}" max="${o[1]}" step="${o[2]}" value="${v}"></div>`;
  return `<div class="f"><label for="pf-${k}">${lab}</label><select id="pf-${k}" data-param="${k}">${o[0].map(([ov, ol]) => `<option value="${ov}"${String(ov) === String(v) ? ' selected' : ''}>${ol}</option>`).join('')}</select></div>`;
}
function colorHTML(ps) {
  const cur = new Set(ps.map(p => p.color || '')), one = cur.size === 1 ? [...cur][0] : null;
  return `<div class="f"><label>Colour</label><div class="swatches" role="group" aria-label="Colour">
    <button data-color="" class="sw auto${one === '' ? ' on' : ''}" title="Real colours" aria-label="Real colours">Auto</button>
    ${Object.entries(P.COLORS).map(([k, [n, h]]) => `<button data-color="${k}" class="sw${one === k ? ' on' : ''}" style="--c:#${h.toString(16).padStart(6, '0')}" title="${n}" aria-label="${n}"></button>`).join('')}</div></div>`;
}
function renderProps() {
  const el = $('#props');
  const G = selGroup(); if (G) return renderComp(el, G);
  if (!sel.length) {
    const its = items(), mp = its.length ? A.massProps(its) : null;
    el.innerHTML = `<h2>Design</h2><p class="sec">${parts.length} parts${mp ? ` · ${f1(mp.M)} kg (${f1(lb(mp.M))} lb)` : ''}</p>
      <h3>Shortcuts</h3>
      ${[['Space', 'Find any part by name'], ['C / A / X', 'C-channel, angle, shaft'], ['D / N / K', 'Standoff, spacer, collar'], ['Y / O / U', 'Gear, omni wheel, motor'], ['R / T', 'Turn, tip'], ['Arrows', 'Move one hole'], ['[ / ]', 'Shorter, longer by a hole'], ['B', 'Bolt'], ['Ctrl+D', 'Copy']].map(([k, d]) => `<div class="rowi"><span>${d}</span><kbd>${k}</kbd></div>`).join('')}
      <button class="btn" data-a="keys" style="margin-top:8px">All shortcuts (?)</button>
      <p class="note">Drag a part to move it, with whatever is attached to it. Drag empty space or right-drag to look around, middle-drag to pan, scroll to zoom.</p>`;
    return;
  }
  if (sel.length > 1) {
    const ps = sel.map(partById), m = ps.reduce((a, p) => a + P.partMass(p), 0);
    el.innerHTML = `<h2>${ps.length} parts selected</h2><p class="sec">${Math.round(m * 1000)} g together</p>${colorHTML(ps)}
      <div class="btns"><button class="btn" data-a="dup">Duplicate</button><button class="btn" data-a="mirror">Mirror</button><button class="btn" data-a="floor">Drop to floor</button><button class="btn" data-a="hide">Hide</button><button class="btn danger" data-a="del">Delete</button></div>
      ${arrayHTML()}`;
    return;
  }
  const p = partById(sel[0]), K = P.KINDS[p.kind], e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...p.quat));
  const deg = r => Math.round(THREE.MathUtils.radToDeg(r) * 100) / 100;
  const auto = Math.round(K.mass(p.params) * 1000);
  if (p.kind === 'string') {
    const T = P.STRINGS[p.params.type] || P.STRINGS.rope, L = strLen(p), n = p.params.count || 1;
    const st = T.k ? Math.max(0, 2 * L - T.rest) : 0, F = T.k ? T.k * n * st : 0;
    el.innerHTML = `<h2>${esc(T.name)}</h2><p class="sec">${p.params.anchors.length} points, ${L.toFixed(2)}" along its path</p>
      <div class="f"><label for="pf-name">Name</label><input id="pf-name" type="text" value="${esc(p.name)}"></div>
      ${K.fields.map(f => fieldHTML(p, f)).join('')}
      ${T.k ? `<div class="figs"><div class="fig"><b>${st > 0 ? '+' + st.toFixed(1) + '"' : 'slack'}</b><span>stretch (loop of ${T.rest}")</span></div><div class="fig"><b>${F.toFixed(1)} N</b><span>pull (${(F / 4.448).toFixed(1)} lb)</span></div></div>
        <p class="note">A rubber band looped between the end points stretches to twice the path length. Pull is approximate: weigh a band's stretch to check. Open Motion to see how much it helps a lift.</p>`
        : T.chain ? '<p class="note">Chain links the sprockets it touches: click a sprocket, then the next one. They turn the same way, in tooth ratio, in Motion. Use it for intakes, conveyors and chain-bar lifts.</p>'
        : '<p class="note">Rope does not stretch. In Motion, travel stops when the rope goes tight. Use it to limit how far a mechanism moves, or as a winch line.</p>'}
      <div class="btns"><button class="btn" data-a="focus">Fit</button><button class="btn danger" data-a="del">Delete</button></div>`;
    return;
  }
  el.innerHTML = `<h2>${esc(P.label(p))}</h2><p class="sec">${esc(P.sizeText(p))}</p>
    ${p.kind === 'screw' ? `<p class="note">${+p.params.pivot ? 'Pivot: the parts this screw passes through can turn about it (a shoulder screw with a nylock nut). Motion uses it as a hinge.' : 'Locked: the parts it passes through are bolted together. Set Joint to Pivot to let them turn.'}</p>` : ''}
    <div class="f"><label for="pf-name">Name</label><input id="pf-name" type="text" value="${esc(p.name)}"></div>
    ${K.fields.map(f => fieldHTML(p, f)).join('')}
    ${colorHTML([p])}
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
  const t = e.target;
  if (t.id === 'cp-name') { const G = selGroup(); if (G) act(() => G.name = t.value.trim() || G.name); return; }
  if (t.id === 'cp-src') { const G = selGroup(); if (G && PR.design(G.src)) { PR.rename(G.src, t.value); renderProps(); renderLib(); } return; } if (sel.length !== 1 && !t.id.startsWith('ar-')) return;
  const p = partById(sel[0]); if (!p) return;
  if (t.dataset.param) { const k = t.dataset.param, num = typeof (P.LIB.find(l => l.kind === p.kind)?.params || {})[k] === 'number' || ['count', 'pivot'].includes(k); let v = num ? +t.value : t.value; if (num && t.type === 'number') v = Math.min(+t.max, Math.max(+t.min, v || +t.min)); act(() => p.params[k] = v); }
  else if (t.id === 'pf-name') act(() => p.name = t.value.trim() || P.label(p));
  else if (t.id === 'pf-mass') act(() => p.mass = t.value === '' ? null : Math.max(0, +t.value));
  else if (t.dataset.pos) act(() => p.pos[+t.dataset.pos] = +t.value || 0);
  else if (t.dataset.rot) {
    const vals = Object.fromEntries($$('[data-rot]').map(i => [i.dataset.rot, THREE.MathUtils.degToRad(+i.value || 0)]));
    act(() => p.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(vals.x, vals.y, vals.z)).toArray());
  }
});
$('#props').addEventListener('click', e => {
  const cb = e.target.closest('[data-color]');
  if (cb) { const c = cb.dataset.color, ps = sel.map(partById).filter(p => p && p.kind !== 'string'); act(() => ps.forEach(p => { if (c) p.color = c; else delete p.color; })); return; }
  const ca = e.target.closest('[data-ca]')?.dataset.ca;
  if (ca) { const G = selGroup(); if (!G) return; ({ edit: () => editSource(G), update: () => updateGroups([G]), unlink: () => unlinkGroup(G), sel: () => {} })[ca]?.(); return; }
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  ({ keys: openKeys, dup: duplicate, mirror, floor: dropToFloor, del, focus: () => frame(), hide: () => { setHidden([...sel], true); select([]); },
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
    <p class="note">Forces are in newtons (10 N is about 1 kg hanging). </p>
    <button class="btn" id="st-add">Add a force (L)</button>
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
  if (e.target.id === 'st-add') { setMode('build'); return setTool('load'); }
  const s = e.target.closest('[data-sel]'); if (s) { select([s.dataset.sel]); return; }
  const d = e.target.closest('[data-lf=del]'); if (d) { const id = d.closest('.load').dataset.id; act(() => loads = loads.filter(l => l.id !== id)); }
});
function save() { if (curD && !opening) PR.save(curD, project(), false); }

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
  const rank = { string: 9, model: 4.5, channel: 0, angle: 0, bar: 0, plastic: 0.5, spacer: 0.6, screw: 0.7, nut: 0.8, standoff: 1, bearing: 2, shaft: 3, collar: 3.5, motor: 4, gear: 5, wheel: 6, cylinder: 7, tank: 7, battery: 8, brain: 8, radio: 8 };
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
  $('#status').innerHTML = `<span><b>${parts.length}</b> parts</span>${mp ? `<span><b>${f1(mp.M)}</b> kg</span>` : ''}<span>${sel.length ? `<b>${sel.length}</b> selected` : 'Nothing selected'}</span><span>Units: inches</span>`;
}
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 2600); }
async function copyText(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { openModal('Copy this text', t, false); } }
function openModal(title, text, editable) {
  $('#m-title').textContent = title; $('#m-text').value = text; $('#m-text').readOnly = !editable; $('#m-ok').hidden = !editable; $('#modal').hidden = false; $('#m-text').focus(); if (!editable) $('#m-text').select();
}
$('#m-cancel').onclick = () => $('#modal').hidden = true;
$('#m-ok').onclick = () => { try { const o = checkDesign(JSON.parse($('#m-text').value)); newDesign(o.type || 'robot', o.name || 'Pasted design', o); $('#modal').hidden = true; toast('Design added to this project'); } catch (e) { toast('Could not read that: ' + e.message); } };
$('#file').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const o = checkDesign(JSON.parse(await f.text())); newDesign(o.type || 'robot', o.name || f.name.replace(/\.json$/i, ''), o); toast(`Opened ${f.name} as a new design`); } catch (err) { toast('Could not open: ' + err.message); } e.target.value = ''; };
function checkDesign(o) { if (!o || !Array.isArray(o.parts)) throw new Error('Not a VEX build sim design'); for (const p of o.parts) if (!P.KINDS[p.kind]) throw new Error(`Unknown part kind: ${p.kind}`); return o; }
function saveFile() {
  const d = PR.design(curD), fn = (d?.name || 'vex-robot').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.json';
  const blob = new Blob([JSON.stringify({ ...project(), name: d?.name, type: d?.type }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn;
  try { a.click(); toast('Saved ' + fn); } catch { copyText(JSON.stringify(project()), 'Design copied as JSON'); }
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const CMDS = {
  new: () => newDesign('robot'), newPart: () => newDesign('part'), makePart, home: showHome,
  insert: () => { if (!curD) return; openTab('left', 'lib'); if (innerWidth <= 1000) $('#left').classList.add('open'); libClosed.delete('__proj'); $('#libq').value = ''; renderLib(); $('#lib .projsec')?.scrollIntoView({ block: 'start' }); },
  starter: () => { newDesign('robot', 'Starter robot', starter(uid)); toast('Starter robot loaded'); },
  fourbar: () => { newDesign('part', 'Four-bar lift', fourBar(uid)); const r = findBolts(null); if (r.added.length) { pushNamed(r.added); changed(); } openTab('right', 'motion'); toast(`Four-bar lift: ${boltMsg(r)}. Press Play in Motion.`); },
  slide: () => { newDesign('part', 'Slide lift', slideLift(uid)); const r = findBolts(null); if (r.added.length) { pushNamed(r.added); changed(); } openTab('right', 'motion'); toast(`Slide lift: ${boltMsg(r)}. Press Play in Motion.`); },
  cascade: () => { newDesign('part', 'Cascade lift', cascadeLift(uid)); const r = findBolts(null); if (r.added.length) { pushNamed(r.added); changed(); } openTab('right', 'motion'); toast(`Cascade lift: ${boltMsg(r)}. Press Play in Motion.`); },
  claw: () => { newDesign('part', 'Pneumatic claw', claw(uid)); const r = findBolts(null); if (r.added.length) { pushNamed(r.added); changed(); } openTab('right', 'motion'); toast(`Pneumatic claw: ${boltMsg(r)}. Press Play in Motion.`); },
  open: () => $('#file').click(), save: saveFile,
  copy: () => copyText(JSON.stringify(project()), 'Design copied as JSON'),
  paste: () => openModal('Paste a design', '', true),
  undo, redo,
};
$$('[data-cmd]').forEach(b => b.onclick = () => CMDS[b.dataset.cmd]());
$$('#tools button').forEach(b => b.onclick = () => b.dataset.act === 'autobolt' ? autoBolt() : b.dataset.act === 'motion' ? openTab('right', 'motion') : setTool(b.dataset.tool));
// File menu
const fileMenu = $('#fileMenu'), fileBtn = $('#fileBtn');
const closeFile = () => { fileMenu.hidden = true; fileBtn.setAttribute('aria-expanded', false); };
fileBtn.onclick = e => { e.stopPropagation(); fileMenu.hidden = !fileMenu.hidden; fileBtn.setAttribute('aria-expanded', !fileMenu.hidden); };
fileMenu.addEventListener('click', closeFile); addEventListener('click', e => { if (!e.target.closest('.dd')) closeFile(); });
addEventListener('keydown', e => { if (e.key === 'Escape') closeFile(); });
try { $('#autoB').checked = localStorage.getItem('vexsim:autobolt') !== '0'; $('#autoS').checked = localStorage.getItem('vexsim:autosnap') !== '0'; } catch { }
$('#autoS').onchange = e => { try { localStorage.setItem('vexsim:autosnap', e.target.checked ? '1' : '0'); } catch { } toast(e.target.checked ? 'Parts jump to holes and shafts' : 'Free placement: parts touch, but don’t snap to holes'); };
$('#autoB').onchange = e => { try { localStorage.setItem('vexsim:autobolt', e.target.checked ? '1' : '0'); } catch { } toast(e.target.checked ? 'Auto-bolt on: overlapping holes bolt together, one shared hole makes a pivot' : 'Auto-bolt off'); };
$$('#views button').forEach(b => b.onclick = () => {
  const v = b.dataset.view;
  if (v === 'ortho') toggleOrtho(); else if (v === 'wire') { wire = !wire; b.setAttribute('aria-pressed', wire); sync(); } else if (v === 'frame') frame(); else view(v);
});
['snapT', 'snapR', 'space'].forEach(id => $('#' + id).onchange = () => { gizmo(); status(); });
$('#tgl-left').onclick = () => { $('#left').classList.toggle('open'); $('#right').classList.remove('open'); };
$('#tgl-right').onclick = () => { $('#right').classList.toggle('open'); $('#left').classList.remove('open'); };

/* ---------- side panels: hide, resize, fold sections ---------- */
const UI = (() => { try { return JSON.parse(localStorage.getItem('vexsim:ui') || '{}'); } catch { return {}; } })();
const saveUI = () => { try { localStorage.setItem('vexsim:ui', JSON.stringify(UI)); } catch { } };
function panels() {
  document.body.classList.toggle('hide-left', !!UI.hideL); document.body.classList.toggle('hide-right', !!UI.hideR);
  if (UI.lw) $('#app').style.setProperty('--lw', UI.lw + 'px'); if (UI.rw) $('#app').style.setProperty('--rw', UI.rw + 'px');
  if (UI.hideL) $('#app').style.removeProperty('--lw'); if (UI.hideR) $('#app').style.removeProperty('--rw');
}
function togglePanel(side) {
  if (side === 'both') { const any = !UI.hideL || !UI.hideR; UI.hideL = UI.hideR = any; } else UI[side] = !UI[side];
  saveUI(); panels();
}
$('#pt-left').onclick = () => togglePanel('hideL');
$('#pt-right').onclick = () => togglePanel('hideR');
for (const [id, key, sign] of [['#split-l', 'lw', 1], ['#split-r', 'rw', -1]]) {
  const el = $(id);
  el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('on');
    const x0 = e.clientX, w0 = (key === 'lw' ? $('#left') : $('#right')).getBoundingClientRect().width;
    const mv = ev => { UI[key] = Math.round(Math.max(200, Math.min(620, w0 + sign * (ev.clientX - x0)))); panels(); };
    const up = () => { el.classList.remove('on'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); saveUI(); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
  el.addEventListener('dblclick', () => { delete UI[key]; $('#app').style.removeProperty('--' + key); saveUI(); });
}
// Section headings in the right panel fold away; what's folded is remembered.
UI.folded = UI.folded || ['Mass', 'Array', 'Shortcuts', 'How the app reads your mechanism'];
const foldKey = h => h.textContent.replace(/\(.*?\)|\d+/g, '').trim();
function foldify() {
  for (const h of $('#right').querySelectorAll('h3')) {
    if (!h.classList.contains('fold')) { h.classList.add('fold'); h.tabIndex = 0; h.setAttribute('role', 'button'); }
    const shut = UI.folded.includes(foldKey(h));
    h.setAttribute('aria-expanded', !shut);
    for (let n = h.nextElementSibling; n && n.tagName !== 'H3'; n = n.nextElementSibling) n.classList.toggle('folded', shut);
  }
}
const foldClick = h => { const k = foldKey(h), i = UI.folded.indexOf(k); if (i >= 0) UI.folded.splice(i, 1); else UI.folded.push(k); saveUI(); foldify(); };
$('#right').addEventListener('click', e => { const h = e.target.closest('h3.fold'); if (h) foldClick(h); });
$('#right').addEventListener('click', e => { if (e.target.id === 'mo-drive') setMode('drive'); });
$('#right').addEventListener('keydown', e => { const h = e.target.closest?.('h3.fold'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); foldClick(h); } });
let foldQ = false;
new MutationObserver(() => { if (foldQ) return; foldQ = true; queueMicrotask(() => { foldQ = false; foldify(); }); }).observe($('#right'), { childList: true, subtree: true });
panels(); foldify();

addEventListener('keydown', e => {
  if (!$('#home').hidden) { if (e.key === 'Escape' && curD) hideHome(); return; }
  if (e.target.matches('input,textarea,select') || !$('#modal').hidden) { if (e.key === 'Escape') $('#modal').hidden = true; return; }
  if (mode === 'auton') return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (k === '\\' && !mod) { togglePanel('both'); return; }
  if (hold) {
    if (k === 'escape' || (mod && k === 'z')) { e.preventDefault(); const t = tool; cancelModes(); if (t === 'mate') setTool('select'); return; }
    if (!mod && ['r', 't', 'tab'].includes(k)) { e.preventDefault(); return holdKey(k, e.shiftKey); }
    if (!mod && ['[', ']', '{', '}'].includes(k)) return holdLength((k === ']' || k === '}' ? 1 : -1) * (e.shiftKey ? 5 : 1));
    if (press || mod || k.startsWith('arrow')) return;
  }
  if (stringing) {
    if (k === 'enter') { stringFinish(); return; }
    if (k === 'backspace') { e.preventDefault(); stringing.pts.pop(); stringDraw(); return; }
    if (k === 'escape') { cancelModes(); setTool('select'); return; }
  }
  if (sketch) {
    if (k === 'enter') { sketchFinish(); return; }
    if (k === 'backspace') { e.preventDefault(); if (sketch.pts.length > 1) { sketch.pts.pop(); drawSketch(); } return; }
    if (k === 'escape') { cancelModes(); return; }
  }
  if (k === ' ') { e.preventDefault(); openQuick(); return; }
  if (!mod && k === 'i') { CMDS.insert(); return; }
  if (!mod && (k === '[' || k === ']' || k === '{' || k === '}')) { changeLength((k === ']' || k === '}' ? 1 : -1) * (e.shiftKey ? 5 : 1)); return; }
  if (!mod && k === 'b') { if (e.shiftKey) autoBolt(); else setTool('bolt'); return; }
  if (!mod && k === 'v') { setTool('pivot'); return; }
  if (!mod && sel.length && mode === 'build' && tool === 'select') {
    if (k === 'r') return spinSel('r', e.shiftKey);
    if (k === 't' && !e.altKey && mainSel()) return spinSel('t', e.shiftKey);
    if (k.startsWith('arrow')) { e.preventDefault(); return nudge(k, e.shiftKey && (k === 'arrowup' || k === 'arrowdown'), e.altKey); }
  }
  if (!mod && !e.altKey) { const name = QUICK[(e.shiftKey ? 'Shift+' : '') + k]; if (name) { const i = P.LIB.findIndex(l => l.name === name); if (i >= 0) { startPlace(i); } return; } }
  if (!mod && e.key === '?') { openKeys(); return; }
  if (!mod && k === 'p') { setTool('sketch'); return; }
  if (!mod && k === 's') { setTool('string'); return; }
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && k === 'y') { e.preventDefault(); redo(); }
  else if (mod && k === 'd') { e.preventDefault(); duplicate(); }
  else if (mod && k === 'a') { e.preventDefault(); select(parts.filter(p => !p.hidden).map(p => p.id)); }
  else if (mod && k === 's') { e.preventDefault(); saveFile(); }
  else if (mod) return;
  else if (k === 'delete' || k === 'backspace') del();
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

/* ---------- projects, designs and components ---------- */
// A design is a robot or a part (a subsystem). Inserting a design copies its parts in as a
// component: they move as one, and update when the part design changes.
const groupIds = gid => parts.filter(p => p.g === gid).map(p => p.id);
const groupOf = gid => groups.find(G => G.id === gid);
function groupName(base) { let n = 1; const names = new Set(groups.map(G => G.name)); while (names.has(`${base} ${n}`)) n++; return `${base} ${n}`; }
function selGroup() {
  if (!sel.length) return null; const g = partById(sel[0])?.g; if (!g) return null;
  const ids = groupIds(g); return ids.length === sel.length && sel.every(id => partById(id)?.g === g) ? groupOf(g) || null : null;
}
const isStale = G => { const d = PR.design(G.src); return !!d && d.updated > G.ver; };
function renderComp(el, G) {
  const ps = parts.filter(p => p.g === G.id), d = PR.design(G.src), m = ps.reduce((a, p) => a + P.partMass(p), 0), stale = isStale(G);
  el.innerHTML = `<h2>${esc(G.name)}</h2><p class="sec">Component · ${ps.length} parts · ${Math.round(m * 1000)} g</p>
    <div class="f"><label for="cp-name">Name here</label><input id="cp-name" type="text" value="${esc(G.name)}"></div>
    ${d ? `<div class="f"><label for="cp-src">Part design</label><input id="cp-src" type="text" value="${esc(d.name)}"></div>
      <p class="note ${stale ? 'warn' : ''}">${stale ? `${esc(d.name)} changed after you added it. Update brings the changes in (edits made to it inside this design are replaced).` : `Linked to the part design ${esc(d.name)}. Edit it there and every design that uses it can update.`}</p>
      <div class="btns">${stale ? '<button class="btn pri" data-ca="update">Update</button>' : ''}<button class="btn${stale ? '' : ' pri'}" data-ca="edit">Edit ${esc(d.name)}</button></div>`
    : '<p class="note">The part design it came from was deleted. These parts stay here.</p>'}
    ${colorHTML(ps)}
    <div class="btns"><button class="btn" data-a="dup">Duplicate</button><button class="btn" data-a="floor">Drop to floor</button><button class="btn" data-a="hide">Hide</button><button class="btn" data-ca="unlink">Unlink</button><button class="btn danger" data-a="del">Delete</button></div>
    <p class="hint">Drag it to move it as one piece. Click one of its parts again to pick just that part. Unlink turns it into plain parts.</p>`;
}
function startInsert(did) {
  const d = PR.design(did), data = PR.read(did);
  if (!d) return;
  if (did === curD) return toast('A design cannot go inside itself.');
  const src = (data?.parts || []).filter(p => P.KINDS[p.kind] && p.kind !== 'string');
  if (!src.length) return toast(`${d.name} is empty. Open it and add parts first.`);
  setTool('select'); if (sel.length) select([]);
  const gid = uid(), box = new THREE.Box3(), add = instantiate(data, new THREE.Matrix4(), gid).filter(p => p.kind !== 'string' || p.params.anchors?.length);
  const meshBox = p => new THREE.Box3().copy(S.bboxOf(p)).applyMatrix4(S.matOf(p)), str = p => p.kind === 'string';
  for (const p of add) if (!str(p)) box.union(meshBox(p));
  // hold it by a plate on its underside, the one with the most holes
  const flat = p => { if (str(p)) return -1; const M = S.matOf(p); return Math.max(-1, ...S.faces(p).filter(F => F.n.clone().transformDirection(M).y < -0.99 && Math.abs((F.holes[0] || new V()).clone().applyMatrix4(M).y - box.min.y) < 0.05).map(F => F.holes.length)); };
  add.sort((a, b) => str(a) - str(b) || flat(b) - flat(a) || P.isHardware(a.kind) - P.isHardware(b.kind));
  takeNew(add, { name: d.name, whole: true, newGroups: [{ id: gid, name: groupName(d.name), src: did, ver: d.updated }], again: () => startInsert(did) });
}
const mat = p => new THREE.Matrix4().compose(new V(...p.pos), new THREE.Quaternion(...p.quat), new V(1, 1, 1));
// Copy a design's parts in, moved by G, as component gid.
function instantiate(data, G, gid) {
  const map = new Map(data.parts.map(p => [String(p.id), uid()])), pos = new V(), q = new THREE.Quaternion(), sc = new V();
  return data.parts.filter(p => P.KINDS[p.kind]).map(p => {
    const n = { ...structuredClone(p), id: map.get(String(p.id)), g: gid, sid: String(p.id), params: { ...P.LIB.find(l => l.kind === p.kind)?.params, ...p.params } };
    if (p.kind !== 'string') { G.clone().multiply(mat(p)).decompose(pos, q, sc); n.pos = pos.toArray().map(r4); n.quat = q.toArray().map(v => Math.round(v * 1e6) / 1e6); }
    if (n.link) n.link = map.get(String(n.link)) || n.link;
    if (n.kind === 'string') n.params.anchors = n.params.anchors.map(a => ({ ...a, partId: map.get(String(a.partId)) ?? a.partId }));
    return n;
  });
}
function updateGroups(list) {
  list = list.filter(G => PR.design(G.src)); if (!list.length) return;
  pushUndo(); const fresh = [];
  for (const G of list) {
    const data = PR.read(G.src), d = PR.design(G.src); if (!data) continue;
    const mine = parts.filter(p => p.g === G.id), byS = new Map(data.parts.map(p => [String(p.id), p]));
    const a = mine.find(p => p.kind !== 'string' && byS.has(p.sid));
    const M = a ? mat(a).multiply(mat(byS.get(a.sid)).invert()) : new THREE.Matrix4();
    const add = instantiate(data, M, G.id), old = new Set(mine.map(p => p.id)), bySid = new Map(add.map(p => [p.sid, p.id]));
    const remap = id => old.has(id) ? bySid.get(partById(id)?.sid) : id;
    for (const s2 of parts.filter(p => p.kind === 'string' && !old.has(p.id))) s2.params.anchors = s2.params.anchors.map(x => ({ ...x, partId: remap(x.partId) })).filter(x => x.partId);
    loads = loads.map(L => ({ ...L, partId: remap(L.partId) })).filter(L => L.partId);
    parts = parts.filter(p => !old.has(p.id)); parts.push(...add); G.ver = d.updated; fresh.push(...add.map(p => p.id));
  }
  sel = sel.filter(id => partById(id)); changed(); $('#upbar').hidden = true;
  afterDrop(fresh, `Updated ${list.length === 1 ? list[0].name : list.length + ' components'}. `);
}
function unlinkGroup(G) {
  act(() => { for (const p of parts) if (p.g === G.id) { delete p.g; delete p.sid; } groups = groups.filter(x => x !== G); });
  toast(`${G.name} is now plain parts`);
}
function editSource(G) { const from = curD; flushSave(); openDesign(G.src); returnTo = from; renderCrumb(); toast(`Editing ${PR.design(G.src).name}. Changes reach the robot when you go back and update.`); }
function makePart() {
  if (!curD) return;
  const ids = [...new Set([...sel, ...hardwareOf(sel).carry])].filter(id => partById(id) && partById(id).kind !== 'string');
  if (!ids.length) return toast('Select the parts first (Shift-click to pick several), then make a part from them.');
  const ps = ids.map(partById), d = PR.addDesign(PR.design(curD).project, 'Part', 'part', { app: 'vex-build-sim', version: 1, parts: ps.map(p => { const c = structuredClone(p); delete c.g; delete c.sid; return c; }), loads: [], groups: [] });
  const gid = uid();
  act(() => { ps.forEach(p => { p.g = gid; p.sid = p.id; }); groups.push({ id: gid, name: groupName(d.name), src: d.id, ver: d.updated }); });
  select(ids); renderLib(); toast(`Made the part design “${d.name}” from ${ids.length} parts. Name it in Properties.`);
  openTab('right', 'props'); setTimeout(() => { const i = $('#cp-src'); i?.focus(); i?.select(); }, 50);
}

function openDesign(id, keepReturn) {
  const d = PR.design(id); if (!d) return;
  if (curD && curD !== id) { flushSave(); snapThumb(); }
  const data = PR.read(id) || { parts: [] };
  cancelModes(); if (typeof motionRest === 'function' && mo) motionRest();
  curD = id; opening = true;
  try { loadProject(data, false); } catch (e) { toast('Could not open it: ' + e.message); loadProject({ parts: [] }, false); }
  opening = false; dirty = false; undoS = []; redoS = [];
  if (!keepReturn) returnTo = null;
  PR.index().last = id; PR.saveIndex();
  typeModes(d); renderCrumb(); renderLib(); hideHome(); staleBar();
  document.title = `${d.name} – VEX build sim`;
}
function typeModes(d) {
  if (d.type === 'part' && mode !== 'build') setMode('build');
  $$('.modes button').forEach(b => b.hidden = d.type === 'part' && b.dataset.mode !== 'build');
}
function newDesign(type, name, data) {
  const pid = (!$('#home').hidden && homeProj && PR.project(homeProj)) ? homeProj : PR.design(curD)?.project || PR.index().projects[0].id;
  const d = PR.addDesign(pid, name || (type === 'part' ? 'Part' : 'Robot'), type, data ? { ...data, name: undefined, type: undefined } : null);
  openDesign(d.id);
  if (!name) {
    const i = $('#cr-name'); setTimeout(() => { i.focus(); i.select(); }, 30);
    toast(type === 'part' ? 'New part design: type a name, then build it. Robots in this project can insert it.' : 'New robot: add parts from the library, or drop in parts you built in this project.');
  }
  return d;
}
function renderCrumb() {
  const d = PR.design(curD); $('#crumb').hidden = !d; if (!d) return;
  $('#cr-proj').textContent = PR.project(d.project)?.name || 'Project';
  $('#cr-name').value = d.name;
  const t = $('#cr-type'); t.textContent = d.type === 'part' ? 'Part' : 'Robot'; t.className = 'badge ' + d.type;
  const r = returnTo && PR.design(returnTo); $('#cr-back').hidden = !r; if (r) $('#cr-back').textContent = `← Back to ${r.name}`;
}
$('#cr-name').onchange = e => { PR.rename(curD, e.target.value); renderCrumb(); document.title = `${PR.design(curD).name} – VEX build sim`; };
$('#cr-name').onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); };
$('#cr-proj').onclick = () => showHome();
$('#cr-back').onclick = () => { const r = returnTo; openDesign(r); };
$('#cr-type').onclick = () => { const d = PR.design(curD); d.type = d.type === 'part' ? 'robot' : 'part'; PR.saveIndex(); typeModes(d); renderCrumb(); toast(d.type === 'part' ? 'This is now a part design: build mode only' : 'This is now a robot: Check and Auton are on'); };
function staleBar() {
  const st = groups.filter(isStale), el = $('#upbar'); el.hidden = !st.length; if (!st.length) return;
  el.innerHTML = `<span>${st.length === 1 ? `<b>${esc(PR.design(st[0].src).name)}</b> changed since you added it.` : `${st.length} components changed since you added them.`}</span><button class="btn pri sm" data-up>Update${st.length > 1 ? ' all' : ''}</button><button class="btn sm" data-later>Later</button>`;
}
$('#upbar').onclick = e => { if (e.target.closest('[data-up]')) updateGroups(groups.filter(isStale)); else if (e.target.closest('[data-later]')) $('#upbar').hidden = true; };

// A small picture of the design for the home screen and the library.
function snapThumb() {
  if (!curD || canvas.width < 20) return;
  const vis = parts.filter(p => !p.hidden && p.kind !== 'string' && !isHeld(p)); if (!vis.length) { PR.setThumb(curD, ''); return; }
  const box = new THREE.Box3(); for (const p of vis) { const m = meshes.get(p.id); if (m) box.expandByObject(m); }
  const W = 320, H = 200, sw = canvas.width, sh = canvas.height; let cw = sw, ch = sw * H / W; if (ch > sh) { ch = sh; cw = sh * W / H; }
  const c = new THREE.PerspectiveCamera(30, sw / sh, 0.1, 3000), ctr = box.getCenter(new V()), rad = Math.max(1, box.getSize(new V()).length() / 2);
  c.position.copy(ctr).add(new V(1, 0.75, 1.25).normalize().multiplyScalar(rad / Math.sin(THREE.MathUtils.degToRad(15)) * sh / ch * 0.95)); c.lookAt(ctr);
  const hide = [grid1, grid2, overlay, feaG, tc, pivot, prevG, boltPrev].filter(o => o?.visible); hide.forEach(o => o.visible = false);   // restored below
  renderer.render(scene, c);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  const gr = g.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H / 2, W * 0.7); gr.addColorStop(0, '#3a3e46'); gr.addColorStop(1, '#202226'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.drawImage(canvas, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, W, H);
  hide.forEach(o => o.visible = true);
  try { PR.setThumb(curD, cv.toDataURL('image/jpeg', 0.8)); } catch { }
}
addEventListener('visibilitychange', () => { if (document.hidden) { flushSave(); snapThumb(); } });
addEventListener('pagehide', () => flushSave());

/* home screen */
let homeProj = null;
const armed = new Set();   // delete buttons waiting for a second click
function showHome() {
  if (curD) { flushSave(); snapThumb(); }
  cancelModes(); armed.clear();
  homeProj = homeProj && PR.project(homeProj) ? homeProj : PR.design(curD)?.project || PR.index().projects[0].id;
  renderHome(); $('#home').hidden = false;
}
function hideHome() { $('#home').hidden = true; }
function renderHome() {
  const ix = PR.index(), pr = PR.project(homeProj), ds = PR.designsIn(homeProj), cd = PR.design(curD);
  $('#h-projs').innerHTML = ix.projects.map(p => `<button class="hp${p.id === homeProj ? ' on' : ''}" data-p="${esc(p.id)}"><span>${esc(p.name)}</span><small>${PR.designsIn(p.id).length}</small></button>`).join('');
  $('#h-pname').value = pr.name;
  $('#h-pdel').textContent = armed.has('p' + pr.id) ? 'Click again to delete the project and its designs' : 'Delete project';
  $('#h-back').hidden = !cd; if (cd) $('#h-back').innerHTML = `Continue <b>${esc(cd.name)}</b> <span aria-hidden="true">→</span>`;
  const used = new Map();   // part design id -> names of designs that use it
  for (const d of ds) for (const G of (PR.read(d.id)?.groups || [])) { if (!used.has(G.src)) used.set(G.src, new Set()); used.get(G.src).add(d.name); }
  $('#h-designs').innerHTML = ds.length ? ds.map(d => {
    const t = PR.thumb(d.id), u = used.get(d.id);
    return `<div class="hcard${d.id === curD ? ' cur' : ''}" data-d="${esc(d.id)}">
      <button class="hthumb" data-open aria-label="Open ${esc(d.name)}">${t ? `<img src="${t}" alt="">` : '<span class="ph"></span>'}<span class="badge ${d.type}">${d.type === 'part' ? 'Part' : 'Robot'}</span></button>
      <input class="hname" value="${esc(d.name)}" aria-label="Name of ${esc(d.name)}" data-rn>
      <small>${d.count} parts · edited ${PR.ago(d.updated)}${u ? ` · used in ${esc([...u].join(', '))}` : ''}</small>
      <div class="hacts"><button class="btn sm pri" data-open>Open</button><button class="btn sm" data-dup>Duplicate</button><button class="btn sm danger" data-del>${armed.has(d.id) ? 'Sure?' : 'Delete'}</button></div></div>`;
  }).join('') : '<p class="hint">No designs here yet. Start a part or a robot above, or open an example below.</p>';
}
$('#home').addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#h-back')) return hideHome();
  const pb = t.closest('[data-p]'); if (pb) { homeProj = pb.dataset.p; armed.clear(); return renderHome(); }
  if (t.closest('#h-newproj')) { homeProj = PR.addProject('New project').id; renderHome(); const i = $('#h-pname'); i.focus(); i.select(); return; }
  if (t.closest('#h-pdel')) {
    const k = 'p' + homeProj; if (!armed.has(k)) { armed.clear(); armed.add(k); return renderHome(); }
    if (PR.design(curD)?.project === homeProj) closeDesign();
    PR.removeProject(homeProj); homeProj = PR.index().projects[0].id; armed.clear(); return renderHome();
  }
  const nb = t.closest('[data-new]'); if (nb) { const n = nb.dataset.new; return n === 'file' ? $('#file').click() : CMDS[n] && n !== 'new' ? CMDS[n]() : newDesign(n); }
  const card = t.closest('.hcard'); if (!card) return; const id = card.dataset.d;
  if (t.closest('[data-open]')) return openDesign(id);
  if (t.closest('[data-dup]')) { flushSave(); PR.duplicate(id); return renderHome(); }
  if (t.closest('[data-del]')) {
    if (!armed.has(id)) { armed.clear(); armed.add(id); return renderHome(); }
    if (id === curD) closeDesign();
    PR.removeDesign(id); armed.clear(); return renderHome();
  }
});
$('#home').addEventListener('dblclick', e => { const c = e.target.closest('.hcard'); if (c && !e.target.closest('input,button:not(.hthumb)')) openDesign(c.dataset.d); });
$('#home').addEventListener('change', e => {
  if (e.target.id === 'h-pname') { PR.rename(homeProj, e.target.value); renderHome(); renderCrumb(); }
  else if (e.target.dataset.rn !== undefined) { const id = e.target.closest('.hcard').dataset.d; PR.rename(id, e.target.value); if (id === curD) renderCrumb(); }
});
$('#home').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
function closeDesign() { curD = null; returnTo = null; opening = true; loadProject({ parts: [] }, false); opening = false; renderCrumb(); document.title = 'VEX build sim'; }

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
  if (hdlG.children.length === 2) {
    const a = hdlG.children[1].position.clone().project(cam), lab = $('#szlabel');
    lab.style.left = ((a.x + 1) / 2 * vp.clientWidth + 14) + 'px'; lab.style.top = ((1 - a.y) / 2 * vp.clientHeight - 14) + 'px';
  }
  renderer.render(scene, cam);
});

/* ---------- start ---------- */
resize();
{ const last = PR.index().last; if (last && PR.design(last)) openDesign(last, true); else { opening = true; loadProject({ parts: [] }, false); opening = false; } }
undoS = []; redoS = [];
showHome();
setTool('select'); renderLib(); openSub('mass');
$$('#right .tabs button').forEach(b => b.hidden = !b.dataset.modes.split(' ').includes(mode));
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
window.__vexsim = { fourbar: () => CMDS.fourbar(), CMDS, orbit, holeG, get drive() { return driveUI; }, setMode: m => setMode(m), get parts() { return parts; }, get cam() { return cam; }, meshes, runStress, get fea() { return fea; }, select, A, items, MO, get groups() { return groups; }, get sel() { return sel; }, PR, hdlG, get hold() { return hold; }, S, AS, linksNow, targetAt: e => targetAt(e), changed: () => changed(), afterDrop: (ids) => afterDrop(ids), seatSel: ids => seatSel(ids) };
