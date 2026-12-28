// Calcule la version du service worker à partir du contenu de l'app.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
process.chdir(new URL('..', import.meta.url).pathname);
const sw = readFileSync('sw.js', 'utf8'), line = /const VERSION = '[^']*';/;
const list = readdirSync('js').sort();
const missing = list.filter((f) => !sw.includes(`'${f.slice(0, -3)}'`));
if (missing.length) { console.error('Absent de sw.js : ' + missing); process.exit(1); }
const h = createHash('sha256').update(sw.replace(line, ''));
for (const f of ['index.html', 'style.css', 'manifest.webmanifest', ...list.map((x) => 'js/' + x), ...readdirSync('icons').sort().map((x) => 'icons/' + x)]) h.update(f).update(readFileSync(f));
const next = sw.replace(line, `const VERSION = '${h.digest('hex').slice(0, 12)}';`);
if (process.argv.includes('--check')) { if (next !== sw) { console.error('sw.js périmé : lance « npm run release »'); process.exit(1); } console.log('version à jour'); }
else { writeFileSync('sw.js', next); console.log(next.match(line)[0]); }
