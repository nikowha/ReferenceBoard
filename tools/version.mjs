// Écrit dans sw.js l'empreinte de chaque fichier de l'app et la version qui en découle.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
process.chdir(new URL('..', import.meta.url).pathname);
const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 12);
const sw = readFileSync('sw.js', 'utf8'), V = /const VERSION = '[^']*';/, F = /const FILES = \{[^}]*\};/;
const names = ['./', 'style.css', 'manifest.webmanifest', ...readdirSync('icons').sort().map((x) => 'icons/' + x), ...readdirSync('js').sort().map((x) => 'js/' + x)];
const files = `const FILES = {\n${names.map((n) => `  '${n}': '${sha(readFileSync(n === './' ? 'index.html' : n))}',`).join('\n')}\n};`;
const next = sw.replace(F, files).replace(V, `const VERSION = '${sha(sw.replace(V, '').replace(F, files))}';`);
if (process.argv.includes('--check')) { if (next !== sw) { console.error('sw.js périmé : lance « npm run release »'); process.exit(1); } console.log('version à jour'); }
else { writeFileSync('sw.js', next); console.log(next.match(V)[0]); }
