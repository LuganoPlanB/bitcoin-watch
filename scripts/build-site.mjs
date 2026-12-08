// Explicit offline entry point. The publish directory is always _site/.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildBitcoinSite } from './lib/bitcoin-site.mjs';

if (process.argv.length > 2) throw new Error('Usage: node scripts/build-site.mjs (writes _site/)');
const fixture = JSON.parse(await readFile('data/bitcoin-watch.json', 'utf8'));
const files = buildBitcoinSite(fixture);
const publishFiles = JSON.parse(await readFile('publish-files.json', 'utf8'));
if (!Array.isArray(publishFiles) || !publishFiles.every((path) => typeof path === 'string'
    && /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(path) && !path.split('/').includes('..'))
    || new Set(publishFiles).size !== publishFiles.length
    || JSON.stringify(Object.keys(files).sort()) !== JSON.stringify([...publishFiles].sort())) {
  throw new Error('Generated files must match the explicit publish-files.json allowlist.');
}
await rm('_site', { recursive: true, force: true });
await mkdir('_site', { recursive: true });
for (const [path, content] of Object.entries(files)) {
  await writeFile(join('_site', path), content);
}
console.log(`Built Bitcoin Watch: ${Object.keys(files).length} file(s) in _site/ (offline).`);
