// Projects and designs, stored in the browser. A project holds designs; a design is a robot or a
// part (a subsystem such as a drivetrain or lift) that can be inserted into other designs.
const IDX = 'vexsim:index:v1', D = 'vexsim:design:', T = 'vexsim:thumb:', OLD = 'vexsim:project:v1';
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const del = k => { try { localStorage.removeItem(k); } catch { } };
export const uid = () => Math.random().toString(36).slice(2, 10);
let mem = null;          // in-memory copy, so the app still works if storage is blocked
const memStore = {};

export function index() {
  if (mem) return mem;
  try { mem = JSON.parse(get(IDX)); } catch { mem = null; }
  if (!mem || !Array.isArray(mem.projects)) {
    mem = { projects: [{ id: uid(), name: 'My robots', created: Date.now() }], designs: [], last: null };
    const old = get(OLD);   // bring over the design from before projects existed
    if (old) { try { const o = JSON.parse(old); if (o?.parts?.length) { const d = addDesign(mem.projects[0].id, 'Robot', 'robot', o, true); mem.last = d.id; } } catch { } }
    saveIndex();
  }
  return mem;
}
export function saveIndex() { set(IDX, JSON.stringify(mem)); }
export const project = id => index().projects.find(p => p.id === id);
export const design = id => index().designs.find(d => d.id === id);
export const designsIn = pid => index().designs.filter(d => d.project === pid).sort((a, b) => b.updated - a.updated);

export function addProject(name) {
  const p = { id: uid(), name: uniq(name, index().projects.map(p => p.name)), created: Date.now() };
  mem.projects.push(p); saveIndex(); return p;
}
export function removeProject(id) {
  for (const d of designsIn(id)) removeDesign(d.id, false);
  mem.projects = mem.projects.filter(p => p.id !== id);
  if (!mem.projects.length) mem.projects.push({ id: uid(), name: 'My robots', created: Date.now() });
  saveIndex();
}
export function addDesign(pid, name, type, data, quiet) {
  const ix = mem || index();
  const d = { id: uid(), project: pid, name: uniq(name, ix.designs.filter(x => x.project === pid).map(x => x.name)), type, created: Date.now(), updated: Date.now(), count: data?.parts?.length || 0 };
  ix.designs.push(d); write(d.id, data || { app: 'vex-build-sim', version: 1, parts: [], loads: [] });
  if (!quiet) saveIndex(); return d;
}
export function removeDesign(id, save = true) { mem.designs = mem.designs.filter(d => d.id !== id); del(D + id); del(T + id); delete memStore[id]; if (save) saveIndex(); }
export function read(id) {
  if (memStore[id]) return JSON.parse(memStore[id]);
  try { return JSON.parse(get(D + id)); } catch { return null; }
}
function write(id, data) { const s = JSON.stringify(data); if (!set(D + id, s)) memStore[id] = s; else delete memStore[id]; }
// Save a design's content. `edited` bumps its timestamp, which tells robots using it that it changed.
export function save(id, data, edited = true) {
  const d = design(id); if (!d) return;
  write(id, data); d.count = data.parts.length; if (edited) d.updated = Date.now(); saveIndex();
}
export function rename(id, name) { const d = design(id) || project(id); if (d && name.trim()) { d.name = name.trim().slice(0, 60); saveIndex(); } }
export const thumb = id => get(T + id) || memStore['t' + id] || '';
export function setThumb(id, url) { if (!set(T + id, url)) memStore['t' + id] = url; }
export function duplicate(id) {
  const d = design(id); const c = addDesign(d.project, d.name + ' copy', d.type, read(id));
  const t = thumb(id); if (t) setThumb(c.id, t); return c;
}
function uniq(name, taken) { name = (name || 'Untitled').trim(); if (!taken.includes(name)) return name; let n = 2; while (taken.includes(`${name} ${n}`)) n++; return `${name} ${n}`; }
export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
