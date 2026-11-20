import { readFileSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../web/dist/', import.meta.url);

const isDir = (p) => statSync(p).isDirectory();
const walk = (dir) => {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
};

const files = walk(dist.pathname).filter(p => !isDir(p));
const urlRe = /\bhttps?:\/\/[^\s"'<>]+/g;

const bad = [];
for (const f of files) {
  // Only runtime-reference surfaces (external fetches would come from these).
  if (!/\.(html|css|svg)$/.test(f)) continue;
  const s = readFileSync(f, 'utf8');
  const hits = s.match(urlRe) ?? [];
  for (const u of hits) {
    // allow SVG namespaces / schema refs
    if (/w3\.org\//i.test(u)) continue;
    bad.push({ file: f.replace(dist.pathname, 'web/dist/'), url: u });
  }
}

if (bad.length) {
  console.error('Found external URLs in web/dist (disallowed):');
  for (const x of bad) console.error(`- ${x.file}: ${x.url}`);
  process.exit(1);
}

console.log('OK: no external http(s):// URLs found in web/dist (excluding w3.org namespaces).');

