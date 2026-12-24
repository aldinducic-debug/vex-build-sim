// Assembly: which parts hold on to which. Worked out from the model each time it is needed (screws, shafts, slides and
// touching faces), so there is nothing to keep in step when a design is edited or loaded.
import * as MO from './motion.js';
import { solids, touches, matOf } from './snap.js';

const GEARS = new Set(['gear', 'sprocket', 'wheel', 'pulley']);

// id → Set of ids it is joined to. items: [{ p, m, lb }] as the motion solver takes them.
export function links(items) {
  const its = items.filter(i => i.p.kind !== 'string' && i.p.kind !== 'screw' && i.p.kind !== 'nut'), L = new Map(its.map(i => [i.p.id, new Set()]));
  const join = (a, b) => { L.get(a).add(b); L.get(b).add(a); };
  const solid = its.filter(i => i.p.kind !== 'spacer');
  for (const s of items) if (s.p.kind === 'screw') { const ps = MO.pierced(s, solid).map(i => i.p.id); for (let i = 1; i < ps.length; i++) join(ps[0], ps[i]); }
  const S = its.map(i => solids(i.p, matOf(i.p), 0.008));
  for (let i = 0; i < its.length; i++) for (let j = i + 1; j < its.length; j++) {
    const a = its[i].p, b = its[j].p;
    if (GEARS.has(a.kind) && GEARS.has(b.kind)) continue;   // meshing gears push on each other, they aren't joined
    if (!L.get(a.id).has(b.id) && touches(S[i], S[j])) join(a.id, b.id);
  }
  return L;
}
// Everything joined to these parts, directly or through others.
export function connected(L, ids) {
  const out = new Set(ids), q = [...ids];
  while (q.length) for (const n of L.get(q.pop()) || []) if (!out.has(n)) { out.add(n); q.push(n); }
  return out;
}
// What comes along when you drag these parts. Later parts were attached to earlier ones, so whatever hangs off the dragged
// parts comes too, and whatever they were attached to stays. alone: only what would be left holding on to nothing else.
export function carried(L, ids, order, alone = false) {
  const S = new Set(ids), at = new Map(order.map((id, i) => [id, i])), first = Math.min(...ids.map(id => at.get(id) ?? 0)), comps = [], seen = new Set(S);
  for (const s of S) for (const n of L.get(s) || []) {
    if (seen.has(n)) continue;
    const c = [n], q = [n]; seen.add(n);
    while (q.length) for (const m of L.get(q.pop()) || []) if (!seen.has(m)) { seen.add(m); c.push(m); q.push(m); }
    comps.push(c);
  }
  if (!comps.length) return [];
  const big = comps.reduce((a, b) => b.length > a.length ? b : a);
  return comps.filter(c => alone ? c !== big : Math.min(...c.map(id => at.get(id) ?? 0)) > first).flat();
}
