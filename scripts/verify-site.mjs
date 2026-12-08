import { createHash } from 'node:crypto';
import { readdir, readFile, lstat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Crawl every local HTML link under root and repository-prefix hosting; do not fetch external URLs. */
export async function verifySite(root = '_site') {
  const files = {};
  async function walk(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name), relative = prefix + entry.name;
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) throw new Error(`Publish artifact must contain regular unlinked files: ${relative}`);
      if (stat.isDirectory()) await walk(path, relative + '/');
      else files[relative] = await readFile(path);
    }
  }
  await walk(root);
  const pages = Object.entries(files).filter(([path]) => path.endsWith('.html'));
  if (!pages.length || !files['index.html']) throw new Error('Publish artifact has no homepage.');
  let localLinks = 0, fragments = 0;
  for (const prefix of ['/', '/bitcoin-watch/']) for (const [path, content] of pages) {
    for (const match of content.toString().matchAll(/(?:href|src)="([^"]+)"/g)) {
      const url = new URL(match[1].replaceAll('&amp;', '&'), `https://preview.invalid${prefix}${path}`);
      if (url.origin !== 'https://preview.invalid') continue;
      if (!url.pathname.startsWith(prefix)) throw new Error(`${path}: local link escapes deployment prefix.`);
      let target = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!target || target.endsWith('/')) target += 'index.html';
      if (!files[target]) throw new Error(`${path}: missing target ${target}`);
      localLinks++;
      if (url.hash) {
        const id = decodeURIComponent(url.hash.slice(1));
        if (!files[target].toString().includes(`id="${id}"`)) throw new Error(`${path}: missing fragment ${id} in ${target}`);
        fragments++;
      }
    }
  }
  return { observedAt: new Date().toISOString(), revision: process.env.RELEASE_REVISION ?? null, htmlPages: pages.length, localLinks, fragments,
    prefixes: ['/', '/bitcoin-watch/'], files: Object.fromEntries(Object.entries(files).sort().map(([path, bytes]) => [path, createHash('sha256').update(bytes).digest('hex')])) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node scripts/verify-site.mjs (reads _site/, writes release-manifest.json)');
    const report = await verifySite();
    await writeFile('release-manifest.json', JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ ...report, files: Object.keys(report.files).length }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
