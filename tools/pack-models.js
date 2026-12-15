// Packs models/**/*.glb into a few JSON files of base64 text, for hosts that only serve text files.
// Run: node tools/pack-models.js   (writes models/packs/*.json)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'models'), out = path.join(root, 'packs');
const man = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
const LIMIT = 2.5e6, packs = []; let cur = null;
for (const name of Object.keys(man).sort()) {
  const b = fs.readFileSync(path.join(root, name + '.glb')).toString('base64');
  if (!cur || cur.size + b.length > LIMIT) { cur = { file: `pack-${packs.length}.json`, size: 0, items: {} }; packs.push(cur); }
  cur.items[name] = b; cur.size += b.length;
}
const index = {};
for (const p of packs) { fs.writeFileSync(path.join(out, p.file), JSON.stringify(p.items)); for (const n in p.items) index[n] = p.file; }
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index));
console.log(packs.map(p => `${p.file} ${(p.size / 1e6).toFixed(1)} MB ${Object.keys(p.items).length}`).join('\n'));
