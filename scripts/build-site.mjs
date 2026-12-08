// Explicit offline entry point. The publish directory is always _site/.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildBitcoinSite } from './lib/bitcoin-site.mjs';
import { loadTopics } from './lib/topics.mjs';
import { buildTopicPreviews } from './lib/topic-preview.mjs';
import { loadSourceSnapshot } from './lib/source-snapshot.mjs';
import { buildBipPages } from './lib/bip-pages.mjs';
import { loadProjectSnapshot } from './lib/projects.mjs';
import { buildProjectPages } from './lib/project-pages.mjs';

const args = process.argv.slice(2);
if (args.length && !(args.length === 1 && args[0] === '--fixture') && !(args.length === 2 && args[0] === '--snapshot' && args[1])) throw new Error('Usage: node scripts/build-site.mjs [--fixture | --snapshot PATH] (writes _site/)');
const fixture = JSON.parse(await readFile('data/bitcoin-watch.json', 'utf8'));
const topics = await loadTopics();
const snapshot = args[0] === '--fixture' ? null : await loadSourceSnapshot(args[1]);
const bips = JSON.parse(await readFile('data/bips.json', 'utf8'));
const projects = args[0] === '--fixture' ? null : await loadProjectSnapshot();
const files = { ...buildBitcoinSite(fixture, topics), ...buildTopicPreviews(topics, fixture, snapshot), ...buildBipPages(bips, fixture.title), ...buildProjectPages(projects, fixture.title) };
for (const path of ['assets/research.css', 'assets/bip-search.js', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt']) {
  files[path] = await readFile(path);
}
const publishFiles = JSON.parse(await readFile('publish-files.json', 'utf8'));
const topicTemplate = 'topics/{topic-id}/index.html';
const bipTemplate = 'bips/{bip-number}/index.html';
const allowedFiles = Array.isArray(publishFiles) ? publishFiles.flatMap((path) => path === topicTemplate
  ? topics.map((topic) => `topics/${topic.id}/index.html`) : path === bipTemplate ? bips.proposals.map((proposal) => `bips/${proposal.number}/index.html`) : [path]) : [];
if (!Array.isArray(publishFiles) || !publishFiles.every((path) => typeof path === 'string'
    && (path === topicTemplate || path === bipTemplate || (/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(path) && !path.split('/').includes('..'))))
    || new Set(publishFiles).size !== publishFiles.length
    || JSON.stringify(Object.keys(files).sort()) !== JSON.stringify(allowedFiles.sort())) {
  throw new Error('Generated files must match the explicit publish-files.json allowlist.');
}
await rm('_site', { recursive: true, force: true });
await mkdir('_site', { recursive: true });
for (const [path, content] of Object.entries(files)) {
  await mkdir(dirname(join('_site', path)), { recursive: true });
  await writeFile(join('_site', path), content);
}
console.log(`Built Bitcoin Watch: ${Object.keys(files).length} file(s) in _site/ (offline).`);
