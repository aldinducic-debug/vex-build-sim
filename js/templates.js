// Starter robot: 4-wheel direct drive base with a geared lift arm. Built from the left half and mirrored.
import * as THREE from 'three';
import { mirrorPart } from './parts.js';

const q = (x, z) => {
  const X = new THREE.Vector3(...x).normalize(), Z = new THREE.Vector3(...z).normalize(), Y = new THREE.Vector3().crossVectors(Z, X);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)).toArray();
};
const I = [0, 0, 0, 1];

export function starter(uid) {
  const P = [];
  const add = (name, kind, params, pos, quat = I, mirror = false) => { const p = { id: uid(), name, kind, params, pos, quat }; P.push(p); if (mirror) P.push(mirrorPart(p, uid())); return p; };
  const ch = (holes) => ({ across: 2, holes, mat: 'alu' });

  add('Drive rail L', 'channel', ch(30), [-7, 2, -7.25], q([0, 0, 1], [1, 0, 0]), true);
  [['Back', -6.75], ['Middle back', -1.25], ['Middle front', 3.75], ['Front', 7.25]].forEach(([n, z]) =>
    add(`${n} cross member`, 'channel', ch(28), [-6.75, 2.25, z], q([1, 0, 0], [0, 1, 0])));
  for (const [n, z, zdir] of [['back', -5.25, 1], ['front', 5.25, -1]]) {
    add(`Drive shaft ${n} L`, 'shaft', { size: 0.125, len: 4 }, [-8.75, 2, z], I, true);
    add(`Wheel ${n} L`, 'wheel', { d: 4, type: 'omni' }, [-7.85, 2, z], I, true);
    add(`Drive motor ${n} L`, 'motor', { watt: 11, cart: 200, role: 'drive' }, [-6.45, 2, z], q([1, 0, 0], [0, 0, zdir]), true);
  }
  add('Tower L', 'channel', ch(20), [-6.5, 2.5, -3.25], q([0, 1, 0], [1, 0, 0]), true);
  add('Arm pivot shaft', 'shaft', { size: 0.25, len: 14.5 }, [-7.25, 12, -3.25]);
  add('Arm L', 'channel', ch(24), [-5.95, 12, -3.25], q([0, 0, 1], [1, 0, 0]), true);
  add('Arm tip cross bar', 'channel', ch(24), [-5.75, 12.25, 8.25], q([1, 0, 0], [0, 1, 0]));
  add('Arm gear L', 'gear', { teeth: 84 }, [-6.85, 12, -3.25], I, true);
  add('Lift pinion L', 'gear', { teeth: 12 }, [-6.85, 10, -3.25], I, true);
  add('Lift shaft L', 'shaft', { size: 0.125, len: 2 }, [-7.1, 10, -3.25], I, true);
  add('Lift motor L', 'motor', { watt: 11, cart: 200, role: 'lift' }, [-6.0, 10, -3.25], q([1, 0, 0], [0, -1, 0]), true);
  add('Brain', 'brain', {}, [0, 2.75, -0.5]);
  add('Battery', 'battery', {}, [0, 2.75, 4.0]);
  add('Radio', 'radio', {}, [4.5, 2.75, -7.0]);

  const arm = n => P.find(p => p.name === n).id;
  const loads = [
    { partId: arm('Arm L'), world: [-5.7, 11.75, 8.0], dir: [0, -1, 0], N: 15 },
    { partId: arm('Arm R'), world: [5.7, 11.75, 8.0], dir: [0, -1, 0], N: 15 },
  ];
  return { name: 'Starter drive base with arm', parts: P, loads };
}

// Four-bar lift example: a tower on a base plate, two links on pivots, a coupler, a motor on the bottom pivot.
// Links touch the tower at one hole each, so Auto-bolt turns those overlaps into pivots.
export function fourBar(uid) {
  const P = [], t = 0.04;
  const add = (name, kind, params, pos, quat = I) => { const p = { id: uid(), name, kind, params, pos, quat }; P.push(p); return p; };
  const bar = (holes, across = 1) => ({ across, holes, mat: 'alu' });
  add('Base plate', 'bar', bar(16, 10), [-3, 0.75 - t, 4], q([1, 0, 0], [0, 1, 0]));
  add('Tower', 'bar', bar(18), [0, 1, 0], q([0, 1, 0], [1, 0, 0]));
  add('Brain', 'brain', {}, [-2, 0.75, 1.5]);
  add('Lift motor', 'motor', { watt: 11, cart: 100, role: 'lift' }, [-1.1, 3, 0]);
  add('Lift shaft', 'shaft', { size: 0.125, len: 2 }, [-1, 3, 0]);
  add('Bottom link', 'bar', bar(13), [t, 3, 0], q([0, 0, 1], [1, 0, 0]));
  add('Top link', 'bar', bar(13), [t, 7, 0], q([0, 0, 1], [1, 0, 0]));
  add('Coupler', 'bar', bar(11), [2 * t, 2, 6], q([0, 1, 0], [1, 0, 0]));
  return { name: 'Four-bar lift', parts: P, loads: [], autobolt: true };
}
