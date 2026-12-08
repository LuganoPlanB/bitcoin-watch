import { cp, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function copyBuildSource(destination) {
  for (const path of ['scripts/build-site.mjs', 'scripts/lib', 'content/topics', 'assets/research.css', 'assets/bip-search.js', 'assets/fonts', 'data/bitcoin-watch.json', 'data/bips.json', 'data/projects.json', 'publish-files.json']) {
    await mkdir(dirname(join(destination, path)), { recursive: true });
    await cp(join(repo, path), join(destination, path), { recursive: true });
  }
}

export async function outputFiles(directory, prefix = '') {
  const files = {};
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(directory, entry.name);
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory()) Object.assign(files, await outputFiles(path, `${relative}/`));
    else files[relative] = await readFile(path, entry.name.endsWith('.woff2') ? null : 'utf8');
  }
  return files;
}
