// Part library: geometry, section properties, masses and parameters for VEX-style parts.
// Units: inches in the scene, SI (m, kg, N, Pa) in the engineering maths.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PITCH = 0.5;          // hole spacing, in
export const IN = 0.0254;          // metres per inch

// Typical material values. VEX aluminium is close to 5052-H32; steel parts are mild steel.
export const MAT = {
  alu:   { name: 'Aluminum', E: 70.3e9, G: 25.9e9, yield: 193e6, rho: 2680, t: 0.040, color: 0xaab1ba },
  steel: { name: 'Steel',    E: 200e9,  G: 79.3e9, yield: 250e6, rho: 7850, t: 0.046, color: 0x737a84 },
};
// #8-32 screw (0.164 in). Bearing limit is for the hole wall in aluminium (about 1.5x yield).
export const SCREW = { d: 0.164, E: 200e9, G: 79.3e9, yield: 420e6, bearing: 290e6 };

const fmtIn = v => `${+v.toFixed(2)}"`;

/* ---------- geometry helpers ---------- */
let holeTex;
function holeTexture() {
  if (holeTex) return holeTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
  const s = 64 * 0.182 / PITCH; g.fillStyle = '#000'; g.fillRect(32 - s / 2, 32 - s / 2, s, s);
  holeTex = new THREE.CanvasTexture(c);
  holeTex.wrapS = holeTex.wrapT = THREE.RepeatWrapping; holeTex.anisotropy = 4;
  return holeTex;
}
const COL = new THREE.Color();
function prep(g, hex) {
  if (g.index) g = g.toNonIndexed();
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(0.02), 2));
  COL.setHex(hex);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = COL.r; col[i * 3 + 1] = COL.g; col[i * 3 + 2] = COL.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
  return g;
}
const merge = a => { const g = mergeGeometries(a, false); g.computeBoundingBox(); g.computeBoundingSphere(); return g; };
// Box with hole UVs on the faces whose normal is the thin axis. Holes sit at multiples of 0.5 in x and y, and 0.25 from z=0.
function box(x0, x1, y0, y1, z0, z1, thin = null) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  const O = { x: -0.25, y: -0.25, z: 0 };
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)) > 0.5 ? 'x' : Math.abs(n.getY(i)) > 0.5 ? 'y' : 'z';
    if (thin && ax === thin) {
      const v = { x: p.getX(i), y: p.getY(i), z: p.getZ(i) };
      const [a, b] = ax === 'x' ? ['y', 'z'] : ax === 'y' ? ['x', 'z'] : ['x', 'y'];
      uv.setXY(i, (v[a] - O[a]) / PITCH, (v[b] - O[b]) / PITCH);
    } else uv.setXY(i, 0.02, 0.02);
  }
  return g;
}
function cylX(r, len, x0, seg = 24, y = 0, z = 0) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(-Math.PI / 2); g.translate(x0 + len / 2, y, z); return g;
}

/* ---------- section properties (beams run along local x) ---------- */
export function section(rects) {
  const R = rects.map(([y0, y1, z0, z1]) => ({ b: (y1 - y0) * IN, h: (z1 - z0) * IN, yc: (y0 + y1) / 2 * IN, zc: (z0 + z1) / 2 * IN }));
  let A = 0, Sy = 0, Sz = 0;
  for (const r of R) { const a = r.b * r.h; A += a; Sy += a * r.yc; Sz += a * r.zc; }
  const yc = Sy / A, zc = Sz / A;
  let Iy = 0, Iz = 0, J = 0, cy = 0, cz = 0, tmax = 0;
  for (const r of R) {
    const a = r.b * r.h;
    Iz += r.h * r.b ** 3 / 12 + a * (r.yc - yc) ** 2;
    Iy += r.b * r.h ** 3 / 12 + a * (r.zc - zc) ** 2;
    const L = Math.max(r.b, r.h), T = Math.min(r.b, r.h);
    J += L / T < 1.5 ? 0.1406 * L * T ** 3 : L * T ** 3 / 3 * (1 - 0.63 * T / L);
    tmax = Math.max(tmax, T);
    cy = Math.max(cy, Math.abs(r.yc - r.b / 2 - yc), Math.abs(r.yc + r.b / 2 - yc));
    cz = Math.max(cz, Math.abs(r.zc - r.h / 2 - zc), Math.abs(r.zc + r.h / 2 - zc));
  }
  return { A, Iy, Iz, J, cy, cz, tmax, yc: yc / IN, zc: zc / IN };
}
export function circSection(dIn) {
  const r = dIn / 2 * IN;
  return { A: Math.PI * r * r, Iy: Math.PI * r ** 4 / 4, Iz: Math.PI * r ** 4 / 4, J: Math.PI * r ** 4 / 2, cy: r, cz: r, tmax: r, yc: 0, zc: 0 };
}

/* ---------- part kinds ---------- */
const matSel = ['mat', 'Material', 'sel', [['alu', 'Aluminum'], ['steel', 'Steel']]];
const holesNum = ['holes', 'Length (holes)', 'num', 1, 70, 1];
const lenHoles = p => p.holes * PITCH;
const beamRects = {
  channel: p => { const t = MAT[p.mat].t, y0 = -0.25, y1 = y0 + p.across * PITCH; return [[y0, y1, 0, t, 'z'], [y0, y0 + t, 0, 0.5, 'y'], [y1 - t, y1, 0, 0.5, 'y']]; },
  angle:   p => { const t = MAT[p.mat].t; return [[-0.25, 0.75, 0, t, 'z'], [-0.25, -0.25 + t, 0, 1.0, 'y']]; },
  bar:     p => { const t = MAT[p.mat].t; return [[-0.25, -0.25 + p.across * PITCH, 0, t, 'z']]; },
  shaft:   p => [[-p.size / 2, p.size / 2, -p.size / 2, p.size / 2, null]],
  standoff:() => [[-0.125, 0.125, -0.125, 0.125, null]],
  // linear slide rail: a steel channel with one row of holes in its floor; the truck rides on it
  rail:    () => [[-0.41, 0.41, 0, 0.06, 'z'], [-0.41, -0.35, 0.06, 0.346, null], [0.35, 0.41, 0.06, 0.346, null], [-0.41, -0.22, 0.3, 0.346, null], [0.22, 0.41, 0.3, 0.346, null]],
  // slide truck: clips round the rail, holes on top to bolt the moving stage to
  truck:   () => [[-0.5, 0.5, 0.5, 0.56, 'z'], [-0.5, -0.42, 0.12, 0.5, null], [0.42, 0.5, 0.12, 0.5, null]],
  rack:    () => [[-0.25, 0.25, 0, 0.45, 'z']],
};
export const RACK_PITCH_Z = 0.528;
export const cylEnd = p => 1.2 + +p.stroke + (p.state === 'in' ? 0.3 : +p.stroke);   // rod tip, local x   // rack pitch line height (teeth on top, 24 DP)
function beamGeo(kind, p) {
  const [x0, x1] = beamExtent(kind, p);
  if (kind === 'standoff') { const g = new THREE.CylinderGeometry(0.144, 0.144, p.len, 6); g.rotateZ(-Math.PI / 2); g.translate(p.len / 2, 0, 0); return merge([prep(g, 0xb9bfc7)]); }
  const col = kind === 'shaft' ? 0x9aa0a8 : kind === 'rail' ? 0x8d949d : kind === 'truck' ? 0xc8322a : kind === 'rack' ? 0x2f7a4a : MAT[p.mat].color;
  const out = beamRects[kind](p).map(([y0, y1, z0, z1, thin]) => prep(box(x0, x1, y0, y1, z0, z1, thin), col));
  if (kind === 'rack') for (let x = x0 + 0.06; x < x1 - 0.04; x += Math.PI / 24) out.push(prep(box(x, x + 0.06, -0.25, 0.25, 0.45, 0.57), col));
  return merge(out);
}
function beamExtent(kind, p) { return kind === 'shaft' || kind === 'standoff' ? [0, p.len] : [-0.25, lenHoles(p) - 0.25]; }
function beamMat(kind, p) { return kind === 'shaft' ? MAT.steel : kind === 'standoff' ? MAT.alu : MAT[p.mat]; }

// VEX high-strength chain: 0.375" pitch
export const sprocketR = t => 0.375 / (2 * Math.sin(Math.PI / t));
function sprocketGeo(p) {
  const T = p.teeth, R = sprocketR(T), ra = R + 0.09, rf = R - 0.1, s = new THREE.Shape();
  for (let i = 0; i < T; i++) {
    const a = i / T * Math.PI * 2, d = Math.PI * 2 / T;
    [[rf, a], [ra, a + d * 0.3], [ra, a + d * 0.5], [rf, a + d * 0.8]].forEach(([r, t], k) => (i === 0 && k === 0 ? s.moveTo : s.lineTo).call(s, r * Math.cos(t), r * Math.sin(t)));
  }
  s.closePath();
  const h = new THREE.Path(), q = 0.07; h.moveTo(-q, -q); h.lineTo(q, -q); h.lineTo(q, q); h.lineTo(-q, q); h.closePath(); s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -0.1); g.rotateY(Math.PI / 2);
  return merge([prep(g, 0x2f7a4a), prep(cylX(0.3, 0.32, -0.16, 18), 0x26282c)]);
}
// rope pulley and winch drum: the rope winds on the core (radius PULLEY[type].r)
export const PULLEY = { pulley: { name: 'Pulley 1.125"', r: 0.42, R: 0.563, w: 0.375 }, drum: { name: 'Winch drum', r: 0.5, R: 0.695, w: 1.556 } };
function pulleyGeo(p) {
  const T = PULLEY[p.type] || PULLEY.pulley, f = Math.min(0.1, T.w * 0.2);
  return merge([prep(cylX(T.R, f, -T.w / 2, 28), 0x2b2d31), prep(cylX(T.r, T.w - 2 * f, -T.w / 2 + f, 28), 0x3a3d42), prep(cylX(T.R, f, T.w / 2 - f, 28), 0x2b2d31)]);
}
function wheelGeo(p) {
  const r = p.d / 2, w = p.d >= 4 ? 1.15 : 1.0, out = [];
  if (p.type === 'flex') {
    out.push(prep(cylX(r, 0.95, -0.475, 40), 0x2fa37a));
    out.push(prep(cylX(0.32, 1.0, -0.5, 16), 0x26282c));
  } else if (p.type === 'omni') {
    out.push(prep(cylX(r - 0.3, w * 0.7, -w * 0.35, 36), 0x34373d));
    out.push(prep(cylX(0.45, w + 0.06, -(w + 0.06) / 2, 16), 0x8d949d));
    const N = Math.max(10, Math.round(2 * Math.PI * r / 0.62));
    for (let row = 0; row < 2; row++) for (let i = 0; i < N; i++) {
      const a = (i + row * 0.5) / N * Math.PI * 2, rr = r - 0.17;
      const g = new THREE.CylinderGeometry(0.17, 0.17, 0.5, 10);
      g.rotateX(a + Math.PI / 2); g.translate((row ? 1 : -1) * w * 0.24, rr * Math.cos(a), rr * Math.sin(a));
      out.push(prep(g, 0x1f2023));
    }
  } else {
    out.push(prep(cylX(r, w, -w / 2, 48), 0x1c1d20));
    out.push(prep(cylX(r - 0.32, w + 0.04, -(w + 0.04) / 2, 36), 0x3a3e45));
    out.push(prep(cylX(0.45, w + 0.1, -(w + 0.1) / 2, 16), 0x8d949d));
  }
  return merge(out);
}
const pitchR = t => t / 24 / 2;   // VEX-style gears: 24 diametral pitch (84T = 3.5")
function gearGeo(p) {
  const T = p.teeth, R = pitchR(T), ra = R + 1 / 24, rf = R - 1.25 / 24, s = new THREE.Shape();
  for (let i = 0; i < T; i++) {
    const a = i / T * Math.PI * 2, d = Math.PI * 2 / T;
    const pts = [[rf, a], [ra, a + d * 0.25], [ra, a + d * 0.45], [rf, a + d * 0.7]];
    pts.forEach(([r, t], k) => (i === 0 && k === 0 ? s.moveTo : s.lineTo).call(s, r * Math.cos(t), r * Math.sin(t)));
  }
  s.closePath();
  const h = new THREE.Path(), q = 0.07; h.moveTo(-q, -q); h.lineTo(q, -q); h.lineTo(q, q); h.lineTo(-q, q); h.closePath(); s.holes.push(h);
  if (T >= 48) for (let k = 0; k < 4; k++) { const c = new THREE.Path(), a = k * Math.PI / 2 + Math.PI / 4, rr = (rf + 0.2) / 2; c.absarc(rr * Math.cos(a), rr * Math.sin(a), Math.min(0.28, rf * 0.22), 0, Math.PI * 2, true); s.holes.push(c); }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.25, bevelEnabled: false, curveSegments: 10 });
  g.translate(0, 0, -0.125); g.rotateY(Math.PI / 2);
  return merge([prep(g, 0x5b6068)]);
}
const CART = { 100: 0xd4202f, 200: 0x2fa34a, 600: 0x1d64d8 };
function motorGeo(p) {
  const s = p.watt === 5.5 ? 0.72 : 1;
  return merge([
    prep(box(0, 1.1 * s, -0.95 * s, 0.95 * s, -0.65 * s, 1.6 * s), 0x26282c),
    prep(cylX(0.42 * s, 0.1, 1.1 * s, 28), CART[p.cart] || 0x2fa34a),
    prep(cylX(0.24, 0.08, -0.08, 20), 0x6b7079),
    prep(box(0.2 * s, 0.9 * s, -0.4 * s, 0.4 * s, 1.6 * s, 1.75 * s), 0x3a3d42),
  ]);
}
const simpleBox = (dims, col, extra = []) => () => merge([prep(box(...dims), col), ...extra.map(([d, c]) => prep(box(...d), c))]);

const sel = (k, l, o) => [k, l, 'sel', o];
// Does a part on a shaft spin on it or turn with it? (VEX: bearing flat vs. shaft insert or lock bar)
const onShaft = sel('onShaft', 'On a shaft', [['auto', 'Auto'], ['free', 'Spins on it (bearing)'], ['lock', 'Turns with it (insert)']]);
// String run between points on parts. Rubber bands: rest loop length and stiffness per strand (approximate).
export const STRINGS = {
  rope: { name: 'Rope / string', color: 0xe9e3d2, r: 0.05 },
  band32: { name: 'Rubber band #32', color: 0xb8865a, r: 0.07, rest: 6, k: 0.5 },
  band64: { name: 'Rubber band #64', color: 0xb8865a, r: 0.09, rest: 7, k: 1.0 },
  band117: { name: 'Rubber band #117B', color: 0xb8865a, r: 0.07, rest: 14, k: 0.45 },
  chain:   { name: 'Chain (high strength)', color: 0x2b2d31, r: 0.09, chain: true },
};
export const SCREW_LENS = [0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const PLASTIC = { clear: 0xc9dce8, black: 0x222326, white: 0xeeeeea, red: 0xc8323a, blue: 0x2f62c8 };
export function polyArea(pts) { let a = 0; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; }
export const KINDS = {
  channel: { struct: true, holes: true, cat: 'Structure', label: p => `C-channel 1×${p.across}×1×${p.holes}`, size: p => `${p.holes} holes long, ${fmtIn(lenHoles(p))}`,
    fields: [holesNum, sel('across', 'Profile', [[2, '1×2×1'], [3, '1×3×1'], [5, '1×5×1']]), matSel, onShaft], geo: p => beamGeo('channel', p), sym: p => ({ axis: 0, c: lenHoles(p) / 2 - 0.25 }) },
  angle:   { struct: true, holes: true, cat: 'Structure', label: p => `Angle 2×2×${p.holes}`, size: p => `${p.holes} holes long, ${fmtIn(lenHoles(p))}`,
    fields: [holesNum, matSel, onShaft], geo: p => beamGeo('angle', p), sym: p => ({ axis: 0, c: lenHoles(p) / 2 - 0.25 }) },
  bar:     { struct: true, holes: true, cat: 'Structure', label: p => p.across >= 5 ? `Plate ${p.across}×${p.holes}` : `Flat bar ${p.across}×${p.holes}`, size: p => `${p.holes} holes long, ${p.across} wide, ${fmtIn(lenHoles(p))}`,
    fields: [holesNum, ['across', 'Width (holes)', 'num', 1, 30, 1], matSel, onShaft], geo: p => beamGeo('bar', p), sym: p => ({ axis: 0, c: lenHoles(p) / 2 - 0.25 }) },
  standoff:{ struct: true, cat: 'Structure', label: () => 'Standoff', size: p => fmtIn(p.len),
    fields: [['len', 'Length (in)', 'num', 0.25, 6, 0.25]], geo: p => beamGeo('standoff', p), sym: p => ({ axis: 0, c: p.len / 2 }) },
  shaft:   { struct: true, cat: 'Motion', label: p => p.size >= 0.25 ? 'High-strength shaft 1/4"' : 'Square shaft 1/8"', size: p => fmtIn(p.len),
    fields: [['len', 'Length (in)', 'num', 0.5, 24, 0.5], sel('size', 'Size', [[0.125, '1/8"'], [0.25, '1/4" high strength']])], geo: p => beamGeo('shaft', p), sym: p => ({ axis: 0, c: p.len / 2 }) },
  gear:    { cat: 'Motion', label: p => `Gear ${p.teeth}T`, size: p => `${fmtIn(pitchR(p.teeth) * 2)} pitch dia.`,
    fields: [sel('teeth', 'Teeth', [12, 36, 48, 60, 72, 84].map(t => [t, `${t}T`]))], geo: gearGeo, sym: () => ({ axis: 0, c: 0 }),
    mass: p => Math.PI * (pitchR(p.teeth) * IN) ** 2 * 0.25 * IN * 1150 * 0.6 + 0.002 },
  bearing: { cat: 'Motion', label: () => 'Bearing flat', size: () => '3 holes',
    fields: [], geo: simpleBox([-0.25, 1.25, -0.25, 0.25, 0, 0.125], 0x1b1c1f), sym: () => ({ axis: 0, c: 0.5 }), mass: () => 0.002 },
  wheel:   { cat: 'Wheels', label: p => `${p.type === 'omni' ? 'Omni' : p.type === 'flex' ? 'Flex' : 'Traction'} wheel ${p.d}"`, size: p => `${p.d}" dia.${p.type === 'flex' ? ', squishy: grabs game objects' : ''}`,
    fields: [sel('d', 'Diameter', [[2, '2"'], [2.75, '2.75"'], [3, '3"'], [3.25, '3.25"'], [4, '4"']]), sel('type', 'Type', [['omni', 'Omni'], ['traction', 'Traction'], ['flex', 'Flex (intake)']])],
    geo: wheelGeo, sym: () => ({ axis: 0, c: 0 }), mass: p => p.type === 'flex' ? 0.012 * p.d : ({ 2.75: 0.07, 3.25: 0.1, 4: 0.17 }[p.d] || 0.1) * (p.type === 'omni' ? 1 : 0.8) },
  pulley:  { cat: 'Motion', label: p => (PULLEY[p.type] || PULLEY.pulley).name, size: p => `rope winds on a ${fmtIn((PULLEY[p.type] || PULLEY.pulley).r * 2)} core: put it on a motor shaft to pull a string`,
    fields: [sel('type', 'Type', [['pulley', 'Pulley 1.125"'], ['drum', 'Winch drum']])], geo: pulleyGeo, sym: () => ({ axis: 0, c: 0 }), mass: p => p.type === 'drum' ? 0.02 : 0.008 },
  sprocket:{ cat: 'Motion', label: p => `Sprocket ${p.teeth}T`, size: p => `${fmtIn(sprocketR(p.teeth) * 2)} pitch dia., high-strength chain`,
    fields: [sel('teeth', 'Teeth', [6, 12, 18, 24, 30].map(t => [t, `${t}T`]))], geo: sprocketGeo, sym: () => ({ axis: 0, c: 0 }),
    mass: p => Math.PI * (sprocketR(p.teeth) * IN) ** 2 * 0.2 * IN * 1150 * 0.6 + 0.003 },
  motor:   { cat: 'Motors', label: p => p.watt === 5.5 ? 'Smart Motor 5.5W' : 'V5 Smart Motor 11W', size: p => `${p.cart} rpm, ${p.role}`,
    fields: [sel('cart', 'Cartridge', [[100, '100 rpm (red)'], [200, '200 rpm (green)'], [600, '600 rpm (blue)']]), sel('role', 'Job', [['drive', 'Drive'], ['lift', 'Lift / arm'], ['intake', 'Intake'], ['other', 'Other']]), sel('watt', 'Motor', [[11, '11W'], [5.5, '5.5W']])],
    geo: motorGeo, sym: () => ({ axis: 1, c: 0 }), mass: p => p.watt === 5.5 ? 0.08 : 0.155 },
  brain:   { cat: 'Electronics', label: () => 'V5 Brain', size: () => '', fields: [], sym: () => ({ axis: 0, c: 0 }), mass: () => 0.29,
    geo: simpleBox([-2.8, 2.8, 0, 1.2, -2.1, 2.1], 0x2a2c30, [[[-2.2, 2.2, 1.2, 1.22, -1.6, 1.6], 0x0f2b3e], [[-2.81, 2.81, 0.2, 0.5, -2.11, 2.11], 0xc41e2a]]) },
  battery: { cat: 'Electronics', label: () => 'V5 Battery', size: () => '', fields: [], sym: () => ({ axis: 0, c: 0 }), mass: () => 0.42,
    geo: simpleBox([-2.7, 2.7, 0, 1.8, -1.2, 1.2], 0x303236, [[[-2.71, 2.71, 0.6, 1.0, -1.21, 1.21], 0xc41e2a]]) },
  radio:   { cat: 'Electronics', label: () => 'V5 Radio', size: () => '', fields: [], sym: () => ({ axis: 0, c: 0 }), mass: () => 0.05,
    geo: simpleBox([-1.2, 1.2, 0, 0.6, -0.8, 0.8], 0x2a2c30, [[[-0.3, 0.3, 0.6, 0.62, -0.5, 0.5], 0x3fb86b]]) },
  cylinder:{ cat: 'Pneumatics', label: () => 'Pneumatic cylinder', size: p => `${p.stroke}" stroke, drawn ${p.state === 'in' ? 'retracted' : 'extended'}`,
    fields: [sel('stroke', 'Stroke', [0.5, 1, 2, 3, 4].map(s => [s, `${s}"`])), sel('state', 'Drawn', [['out', 'Extended (rod out)'], ['in', 'Retracted (rod in)']])],
    geo: p => merge([prep(cylX(0.3, 1.2 + p.stroke, 0, 24), 0xc9ced6), prep(cylX(0.09, p.state === 'in' ? 0.3 : p.stroke, 1.2 + p.stroke, 12), 0xe5e7ea), prep(cylX(0.16, 0.2, cylEnd(p) - 0.2, 12), 0x8d949d)]), sym: () => ({ axis: 1, c: 0 }), mass: p => 0.05 + 0.01 * p.stroke },
  tank:    { cat: 'Pneumatics', label: () => 'Air tank', size: () => '', fields: [], sym: () => ({ axis: 0, c: 0 }), mass: () => 0.09,
    geo: () => merge([prep(cylX(0.75, 4.5, -2.25, 28), 0xb8bec6), prep(cylX(0.2, 0.4, 2.25, 12), 0x6b7079)]) },
  screw:   { cat: 'Hardware', label: p => p.pivot ? 'Shoulder screw (pivot)' : 'Screw #8-32', size: p => fmtIn(p.len) + (p.pivot ? ', spins' : ''), fields: [sel('len', 'Length', SCREW_LENS.map(l => [l, fmtIn(l)])), sel('pivot', 'Joint', [[0, 'Locked: parts are bolted'], [1, 'Pivot: parts spin here']])],
    geo: p => merge([prep(cylX(0.14, 0.08, -0.08, 16), 0x2b2d31), prep(cylX(0.08, p.len, 0, 10), 0x55585e)]), sym: () => ({ axis: 1, c: 0 }), mass: p => 0.0012 + 0.0012 * p.len },
  nut:     { cat: 'Hardware', label: () => 'Keps nut #8-32', size: () => '', fields: [],
    geo: () => { const g = new THREE.CylinderGeometry(0.2, 0.2, 0.12, 6); g.rotateZ(-Math.PI / 2); g.translate(0.06, 0, 0); return merge([prep(g, 0x9aa0a8)]); }, sym: () => ({ axis: 1, c: 0 }), mass: () => 0.0013 },
  spacer:  { cat: 'Hardware', label: () => 'Nylon spacer', size: p => fmtIn(p.len), fields: [sel('len', 'Thickness', [[0.125, '1/8"'], [0.25, '1/4"'], [0.375, '3/8"'], [0.5, '1/2"']])],
    geo: p => merge([prep(cylX(0.19, p.len, 0, 20), 0xe9e4d8)]), sym: p => ({ axis: 0, c: p.len / 2 }), mass: p => 0.004 * p.len },
  collar:  { cat: 'Hardware', label: () => 'Shaft collar', size: () => '', fields: [],
    geo: () => merge([prep(cylX(0.3, 0.2, 0, 24), 0x8d949d), prep(box(0.05, 0.15, 0.25, 0.36, -0.05, 0.05), 0x2b2d31)]), sym: () => ({ axis: 1, c: 0 }), mass: () => 0.006 },
  rail:    { holes: true, cat: 'Motion', label: p => `Linear slide rail ×${p.holes}`, size: p => `${p.holes} holes long, ${fmtIn(lenHoles(p))}`, fields: [holesNum],
    geo: p => beamGeo('rail', p), sym: p => ({ axis: 0, c: lenHoles(p) / 2 - 0.25 }), mass: p => lenHoles(p) * 0.009 },
  truck:   { holes: true, soft: true, fixed: true, cat: 'Motion', label: () => 'Slide truck', size: () => '2" long, rides on a slide rail', fields: [],
    geo: p => beamGeo('truck', p), sym: () => ({ axis: 0, c: 0.75 }), mass: () => 0.012 },
  rack:    { holes: true, soft: true, cat: 'Motion', label: p => `Rack gear ×${p.holes}`, size: p => `${p.holes} holes long (chain racks end to end), meshes with any gear`, fields: [holesNum],
    geo: p => beamGeo('rack', p), sym: p => ({ axis: 0, c: lenHoles(p) / 2 - 0.25 }), mass: () => 0.015 },
  string:  { cat: 'Motion', label: p => STRINGS[p.type]?.name || 'String', size: p => `${p.anchors.length} points`,
    fields: [sel('type', 'Type', Object.entries(STRINGS).map(([k, v]) => [k, v.name])), ['count', 'Strands', 'num', 1, 12, 1]],
    geo: () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3)); return g; },
    sym: () => ({ axis: 0, c: 0 }), mass: p => 0.0005 * (p.count || 1) },
  plastic: { cat: 'Plastic', label: () => 'Polycarbonate sheet', size: p => `${fmtIn(p.t)} thick, ${polyArea(p.pts).toFixed(1)} sq in`,
    fields: [sel('t', 'Thickness', [[0.03125, '1/32" (0.031")'], [0.0625, '1/16" (0.062")'], [0.07, '0.070" (rule max)']]), sel('color', 'Colour', Object.keys(PLASTIC).map(k => [k, k[0].toUpperCase() + k.slice(1)]))],
    geo: p => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(p.pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: p.t, bevelEnabled: false }); return merge([prep(g, PLASTIC[p.color] || PLASTIC.clear)]); },
    sym: () => ({ axis: 0, c: 0 }), mass: p => polyArea(p.pts) * p.t * IN ** 3 * 1200 },
};
for (const k of ['rail', 'truck', 'rack']) { KINDS[k].rects = p => beamRects[k](p); KINDS[k].extent = p => beamExtent(k, p); }
for (const k of ['channel', 'angle', 'bar', 'standoff', 'shaft']) {
  KINDS[k].rects = p => beamRects[k](p);
  KINDS[k].extent = p => beamExtent(k, p);
  KINDS[k].material = p => beamMat(k, p);
  KINDS[k].mass = p => {
    const s = section(beamRects[k](p)), [x0, x1] = beamExtent(k, p);
    return s.A * (x1 - x0) * IN * beamMat(k, p).rho * (k === 'standoff' ? 0.75 : KINDS[k].holes ? 0.82 : 1);
  };
}

export const LIB = [
  ['Hardware', 'Screw #8-32', 'screw', { len: 0.5 }],
  ['Hardware', 'Keps nut', 'nut', {}],
  ['Hardware', 'Nylon spacer', 'spacer', { len: 0.25 }],
  ['Hardware', 'Shaft collar', 'collar', {}],
  ['Structure', 'C-channel 1×2×1', 'channel', { across: 2, holes: 25, mat: 'alu' }],
  ['Structure', 'C-channel 1×3×1', 'channel', { across: 3, holes: 25, mat: 'alu' }],
  ['Structure', 'C-channel 1×5×1', 'channel', { across: 5, holes: 25, mat: 'alu' }],
  ['Structure', 'Angle 2×2', 'angle', { holes: 25, mat: 'alu' }],
  ['Structure', 'Flat bar 1×', 'bar', { across: 1, holes: 25, mat: 'alu' }],
  ['Structure', 'Flat bar 2×', 'bar', { across: 2, holes: 25, mat: 'alu' }],
  ['Structure', 'Plate 5×', 'bar', { across: 5, holes: 15, mat: 'alu' }],
  ['Structure', 'Plate 15×', 'bar', { across: 15, holes: 15, mat: 'alu' }],
  ['Structure', 'Standoff', 'standoff', { len: 1 }],
  ['Motion', 'Square shaft 1/8"', 'shaft', { size: 0.125, len: 4 }],
  ['Motion', 'High-strength shaft 1/4"', 'shaft', { size: 0.25, len: 4 }],
  ...[12, 36, 48, 60, 72, 84].map(t => ['Motion', `Gear ${t}T`, 'gear', { teeth: t }]),
  ['Motion', 'Bearing flat', 'bearing', {}],
  ...[12, 18, 24, 30].map(t => ['Motion', `Sprocket ${t}T`, 'sprocket', { teeth: t }]),
  ['Motion', 'Pulley (string spool)', 'pulley', { type: 'pulley' }],
  ['Motion', 'Winch drum', 'pulley', { type: 'drum' }],
  ['Motion', 'Linear slide rail', 'rail', { holes: 24 }],
  ['Motion', 'Slide truck', 'truck', { holes: 4 }],
  ['Motion', 'Rack gear', 'rack', { holes: 5 }],
  ['Wheels', 'Omni wheel 4"', 'wheel', { d: 4, type: 'omni' }],
  ['Wheels', 'Omni wheel 3.25"', 'wheel', { d: 3.25, type: 'omni' }],
  ['Wheels', 'Omni wheel 2.75"', 'wheel', { d: 2.75, type: 'omni' }],
  ['Wheels', 'Traction wheel 4"', 'wheel', { d: 4, type: 'traction' }],
  ['Wheels', 'Traction wheel 3.25"', 'wheel', { d: 3.25, type: 'traction' }],
  ['Wheels', 'Flex wheel 2"', 'wheel', { d: 2, type: 'flex' }],
  ['Wheels', 'Flex wheel 3"', 'wheel', { d: 3, type: 'flex' }],
  ['Motors', 'V5 Smart Motor 11W', 'motor', { watt: 11, cart: 200, role: 'drive' }],
  ['Motors', 'Smart Motor 5.5W', 'motor', { watt: 5.5, cart: 200, role: 'other' }],
  ['Electronics', 'V5 Brain', 'brain', {}],
  ['Electronics', 'V5 Battery', 'battery', {}],
  ['Electronics', 'V5 Radio', 'radio', {}],
  ['Plastic', 'Polycarbonate (sketch)', 'plastic', { pts: [[-0.25, -0.25], [2.75, -0.25], [2.75, 1.75], [-0.25, 1.75]], t: 0.0625, color: 'clear' }],
  ['Pneumatics', 'Pneumatic cylinder', 'cylinder', { stroke: 2, state: 'out' }],
  ['Pneumatics', 'Air tank', 'tank', {}],
].map(([cat, name, kind, params]) => ({ cat, name, kind, params }));

/* ---------- instances ---------- */
const geoCache = new Map();
export function geometry(kind, params) {
  const name = realName(kind, params), real = name && REAL.get(name);
  const key = (real ? 'R:' : '') + kind + JSON.stringify(params);
  if (!geoCache.has(key)) geoCache.set(key, real ? (kind === 'model' ? real : tint(aligned(real, procGeo(kind, params), kind), kind, params)) : KINDS[kind].geo(params));
  return geoCache.get(key);
}
const procGeo = (kind, params) => { const k = kind + JSON.stringify(params); if (!geoCache.has(k)) geoCache.set(k, KINDS[kind].geo(params)); return geoCache.get(k); };
// Key that changes when a part's real model arrives, so the app rebuilds its mesh.
export const meshKey = p => (REAL.has(realName(p.kind, p.params)) ? 'R:' : '') + p.kind + JSON.stringify(p.params) + (p.color || '');
// Paint colours a builder can give any part (anodised metal, coloured plastic, team colours).
export const COLORS = { red: ['Red', 0xc8323a], blue: ['Blue', 0x2f62c8], black: ['Black', 0x1e1f22], silver: ['Silver', 0xc4c9d0], gold: ['Gold', 0xc9a03a],
  green: ['Green', 0x2f9a4c], purple: ['Purple', 0x7a4cc2], orange: ['Orange', 0xe0752d], yellow: ['Yellow', 0xe8c62e], white: ['White', 0xeeeeea] };
// The converted CAD models mostly come in plain grey: give the ones that matter their real colours.
const DARK = 0x26282c;
function tint(g, kind, p) {
  const C = g.attributes.color, P = g.attributes.position, c = new THREE.Color();
  if (kind === 'motor') {
    const s = p.watt === 5.5 ? 0.8 : 1, cart = new THREE.Color(CART[p.cart] || 0x2fa34a), dark = new THREE.Color(DARK);
    for (let i = 0; i < P.count; i++) { const out = P.getX(i) > 1.02 * s && Math.hypot(P.getY(i), P.getZ(i)) < 0.5 * s; (out ? cart : dark).toArray(C.array, i * 3); }
  } else if (kind === 'battery' || kind === 'radio' || kind === 'wheel') {
    const to = kind === 'wheel' ? 0x6f757e : DARK;
    for (let i = 0; i < P.count; i++) { c.fromArray(C.array, i * 3); if (c.r > 0.3 && Math.abs(c.r - c.b) < 0.08) c.setHex(to).toArray(C.array, i * 3); }
  }
  C.needsUpdate = true; return g;
}

/* ---------- real models (STEP → GLB, see models.js) ---------- */
const REAL = new Map(), VOL = new Map();
export const MODELS = {}; // manifest: name → { bb, kb, ... }
export function setReal(name, geo, vol) { REAL.set(name, geo); VOL.set(name, vol); }
export const hasModel = name => !!MODELS[name];
// Which converted model stands in for a built-in part, if any.
export function realName(kind, p) {
  const pick = n => (MODELS[n] ? n : null);
  switch (kind) {
    case 'model': return p.file;
    case 'gear': return pick(`Motion/Gears/HS ${p.teeth}T Gear`);
    case 'wheel': return p.type === 'flex' ? null : pick(`Motion/Wheels/${p.d} ${p.type === 'omni' ? 'Omni' : 'Traction'} Wheel`);
    case 'sprocket': return pick(`Motion/Sprockets/HS ${p.teeth}T Sprocket`);
    case 'pulley': return pick(p.type === 'drum' ? 'Motion/Advanced/Winch Drum' : 'Motion/Advanced/Pulley');
    case 'motor': return p.watt === 11 ? pick('Electronics/V5 Motor Simple') : null;
    case 'brain': return pick('Electronics/V5 Brain Simple');
    case 'battery': return pick('Electronics/V5 Battery Simple');
    case 'radio': return pick('Electronics/V5 Radio Simple');
    case 'nut': return pick('Screws, Nuts, Standoffs/Nut Keps');
    case 'screw': return p.pivot ? null : pick(`Screws, Nuts, Standoffs/Threaded/Screw Star 8-32 x ${(+p.len).toFixed(3)}`) || pick(`Screws, Nuts, Standoffs/Threaded/Screw 8-32 x ${(+p.len).toFixed(3)} `);
    case 'collar': return pick('Shafts, Bearings, Hardware/Collars/LS Shaft Collar, Set Screw');
    case 'bearing': return pick('Shafts, Bearings, Hardware/Bearings/Bearing Flat HS');
    default: return null;
  }
}
// Turn and move a real model so its box matches the built-in part's box (same axes, same centre).
const ROTS = (() => {
  const out = [], perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const pm of perms) for (let sg = 0; sg < 8; sg++) {
    const m = new THREE.Matrix4(), e = Array(16).fill(0); e[15] = 1;
    pm.forEach((src, row) => { e[src * 4 + row] = sg >> row & 1 ? -1 : 1; });
    m.fromArray(e); if (m.determinant() > 0) out.push(m);
  }
  return out;
})();
const ORIENT = { motor: null }; // per-kind fixed turn when the box alone is ambiguous
function aligned(real, proc, kind) {
  proc.computeBoundingBox(); real.computeBoundingBox();
  const ps = proc.boundingBox.getSize(new THREE.Vector3()), pc = proc.boundingBox.getCenter(new THREE.Vector3());
  let best = null, err = Infinity;
  for (const R of ROTS) {
    const b = real.boundingBox.clone().applyMatrix4(R), s = b.getSize(new THREE.Vector3());
    const e = Math.abs(s.x - ps.x) + Math.abs(s.y - ps.y) + Math.abs(s.z - ps.z);
    if (e < err - 1e-6) { err = e; best = R; }
  }
  const g = real.clone().applyMatrix4(best); g.computeBoundingBox();
  g.translate(...pc.clone().sub(g.boundingBox.getCenter(new THREE.Vector3())).toArray());
  if (kind === 'screw') {
    // the box can't tell head from tip: put the head (the wide end) at -x like the built-in screw
    const P = g.attributes.position; let sx = 0, n = 0;
    for (let i = 0; i < P.count; i++) if (Math.hypot(P.getY(i) - pc.y, P.getZ(i) - pc.z) > 0.11) { sx += P.getX(i); n++; }
    if (n && sx / n > pc.x) { g.translate(-pc.x, -pc.y, -pc.z); g.rotateY(Math.PI); g.translate(pc.x, pc.y, pc.z); }
  }
  return g;
}
const DENSITY = name => /Electronics/.test(name) ? 1400 : /Steel|Screw|Nut(?! Hex Nylon)|Shaft(?! Collar)|Washer \(Steel|Collar|Bearing Flat HS/.test(name) && !/Nylon|Plastic|Teflon|Rubber/.test(name) ? 7850 : /Alu|Aluminum|Structure/.test(name) && !/License/.test(name) ? 2700 : 1150;
KINDS.model = {
  cat: 'Real parts', label: p => p.file.split('/').pop(), size: p => p.file.split('/').slice(0, -1).join(' / '), fields: [],
  geo: p => { const bb = MODELS[p.file]?.bb || [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]]; return merge([prep(box(bb[0][0], bb[1][0], bb[0][1], bb[1][1], bb[0][2], bb[1][2]), 0x6b7079)]); },
  sym: () => ({ axis: 0, c: 0 }),
  mass: p => { const v = VOL.get(p.file); if (v != null) return v * IN ** 3 * DENSITY(p.file); const bb = MODELS[p.file]?.bb; return bb ? (bb[1][0] - bb[0][0]) * (bb[1][1] - bb[0][1]) * (bb[1][2] - bb[0][2]) * 0.25 * IN ** 3 * DENSITY(p.file) : 0.01; },
};
export function makeMesh(part) {
  const K = KINDS[part.kind];
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, metalness: (K.holes || K.struct) && !K.soft ? 0.55 : 0.1, roughness: K.struct ? 0.38 : 0.6, envMapIntensity: K.struct ? 0.7 : 0.45,
    side: K.holes ? THREE.DoubleSide : THREE.FrontSide,
    alphaMap: K.holes ? holeTexture() : null, alphaTest: K.holes ? 0.5 : 0,
  });
  if (part.color && COLORS[part.color]) { mat.vertexColors = false; mat.color.setHex(COLORS[part.color][1]); }
  const m = new THREE.Mesh(geometry(part.kind, part.params), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}
export function partMass(part) {
  if (part.mass != null && part.mass !== '') return part.mass / 1000;
  return KINDS[part.kind].mass(part.params);
}
export function beamInfo(part) {
  const K = KINDS[part.kind], p = part.params, mat = K.material(p), sec = section(K.rects(p));
  const [x0, x1] = K.extent(p);
  return { x0, x1, sec, mat, t: Math.min(...K.rects(p).map(([y0, y1, z0, z1]) => Math.min(y1 - y0, z1 - z0))) };
}
export const label = p => KINDS[p.kind].label(p.params);
export const sizeText = p => KINDS[p.kind].size(p.params);

// Beams lie flat (flanges up) when added; everything else keeps its own frame.
export function defaultQuat(kind) {
  return ['channel', 'angle', 'bar', 'rail', 'truck', 'rack', 'bearing'].includes(kind)
    ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2).toArray()
    : [0, 0, 0, 1];
}
// Mirror a part across the world plane x = 0, keeping it a proper (unreflected) part.
export function mirrorPart(part, id) {
  const sym = KINDS[part.kind].sym(part.params);
  const R = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...part.quat));
  const M = new THREE.Matrix4().makeScale(-1, 1, 1);
  const D = new THREE.Matrix4().makeScale(sym.axis === 0 ? -1 : 1, sym.axis === 1 ? -1 : 1, sym.axis === 2 ? -1 : 1);
  const MR = new THREE.Matrix4().multiplyMatrices(M, R);
  const R2 = MR.clone().multiply(D);
  const c = new THREE.Vector3(sym.axis === 0 ? 2 * sym.c : 0, sym.axis === 1 ? 2 * sym.c : 0, sym.axis === 2 ? 2 * sym.c : 0).applyMatrix4(MR);
  const pos = new THREE.Vector3(-part.pos[0], part.pos[1], part.pos[2]).add(c);
  const name = /\bL$/.test(part.name) ? part.name.replace(/L$/, 'R') : /\bR$/.test(part.name) ? part.name.replace(/R$/, 'L') : part.name + ' (mirror)';
  const out = structuredClone(part);
  if (part.kind === 'plastic') out.params.pts = part.params.pts.map(([x, y]) => [-x, y]).reverse();
  return { ...out, id, name, pos: pos.toArray().map(v => Math.round(v * 1e4) / 1e4), quat: new THREE.Quaternion().setFromRotationMatrix(R2).toArray() };
}
export const gearPitchRadius = pitchR;

/* ---------- hole lattice (for bolting) ---------- */
// Hole centres sit at multiples of 0.5 in local x and y, and at 0.25 + 0.5k in z. Plastic can be drilled anywhere on its own 0.5 grid.
const OFF = { x: 0, y: 0, z: 0.25 }, NOOFF = { x: 0, y: 0, z: 0 };
const AX = ['x', 'y', 'z'];
export const isHardware = k => ['screw', 'nut', 'collar'].includes(k);
export function holePlates(part) {
  const K = KINDS[part.kind], p = part.params;
  if (K.holes) { const [x0, x1] = K.extent(p); return K.rects(p).filter(r => r[4]).map(([y0, y1, z0, z1, thin]) => ({ axis: thin, b: { x: [x0, x1], y: [y0, y1], z: [z0, z1] } })); }
  if (part.kind === 'bearing') return [{ axis: 'z', b: { x: [-0.25, 1.25], y: [-0.25, 0.25], z: [0, 0.125] } }];
  if (part.kind === 'plastic') { const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]); return [{ axis: 'z', b: { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)], z: [0, p.t] }, poly: p.pts }]; }
  return [];
}
function inPoly(poly, x, y, margin) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / L2)) : 0;
    if (Math.hypot(x - (xi + t * dx), y - (yi + t * dy)) < margin) return false;
  }
  return inside;
}
// Is local point v (on plate pl of part) a hole centre?
export function holeOk(part, pl, v, tol = 0.03) {
  const o = part.kind === 'plastic' ? NOOFF : OFF;
  for (const a of AX) {
    if (a === pl.axis) continue;
    if (Math.abs(Math.round((v[a] - o[a]) / PITCH) * PITCH + o[a] - v[a]) > tol) return false;
    if (v[a] < pl.b[a][0] + 0.15 || v[a] > pl.b[a][1] - 0.15) return false;
  }
  return !pl.poly || inPoly(pl.poly, v.x, v.y, 0.15);
}
// Nearest hole on the face that local point lp (with local normal ln) lies on.
export function holeAt(part, lp, ln) {
  const ax = Math.abs(ln.x) > 0.7 ? 'x' : Math.abs(ln.y) > 0.7 ? 'y' : Math.abs(ln.z) > 0.7 ? 'z' : null;
  if (!ax) return null;
  const o = part.kind === 'plastic' ? NOOFF : OFF;
  for (const pl of holePlates(part)) {
    if (pl.axis !== ax) continue;
    const v = { x: lp.x, y: lp.y, z: lp.z };
    const face = Math.abs(v[ax] - pl.b[ax][1]) < 0.02 ? pl.b[ax][1] : Math.abs(v[ax] - pl.b[ax][0]) < 0.02 ? pl.b[ax][0] : null;
    if (face === null) continue;
    for (const a of AX) if (a !== ax) v[a] = Math.round((v[a] - o[a]) / PITCH) * PITCH + o[a];
    v[ax] = face;
    if (!holeOk(part, pl, v)) continue;
    const n = { x: 0, y: 0, z: 0 }; n[ax] = face === pl.b[ax][1] ? 1 : -1;
    return { p: [v.x, v.y, v.z], n: [n.x, n.y, n.z], pl };
  }
  return null;
}
// All hole centres of a plate, in local coordinates (on the plate's mid-plane).
export function plateHoles(part, pl) {
  const o = part.kind === 'plastic' ? NOOFF : OFF, [a, b] = AX.filter(x => x !== pl.axis), out = [];
  const rng = k => [Math.ceil((pl.b[k][0] + 0.15 - o[k]) / PITCH), Math.floor((pl.b[k][1] - 0.15 - o[k]) / PITCH)];
  const [a0, a1] = rng(a), [b0, b1] = rng(b);
  for (let i = a0; i <= a1; i++) for (let j = b0; j <= b1; j++) {
    const v = { [a]: i * PITCH + o[a], [b]: j * PITCH + o[b], [pl.axis]: (pl.b[pl.axis][0] + pl.b[pl.axis][1]) / 2 };
    if (!pl.poly || inPoly(pl.poly, v.x, v.y, 0.15)) out.push(v);
  }
  return out;
}
export const screwFor = grip => SCREW_LENS.find(l => l >= grip + 0.11) || SCREW_LENS[SCREW_LENS.length - 1];
export const latticeOffset = kind => kind === 'plastic' ? NOOFF : OFF;
