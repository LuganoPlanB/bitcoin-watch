// Explicit offline entry point. The publish directory is always _site/.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildBitcoinSite } from './lib/bitcoin-site.mjs';
import { loadTopics } from './lib/topics.mjs';
import { buildTopicPreviews } from './lib/topic-preview.mjs';

if (process.argv.length > 2) throw new Error('Usage: node scripts/build-site.mjs (writes _site/)');
const fixture = JSON.parse(await readFile('data/bitcoin-watch.json', 'utf8'));
const topics = await loadTopics();
const files = { ...buildBitcoinSite(fixture, topics), ...buildTopicPreviews(topics, fixture) };
for (const path of ['assets/research.css', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt']) {
  files[path] = await readFile(path);
}
const publishFiles = JSON.parse(await readFile('publish-files.json', 'utf8'));
const topicTemplate = 'topics/{topic-id}/index.html';
const allowedFiles = Array.isArray(publishFiles) ? publishFiles.flatMap((path) => path === topicTemplate
  ? topics.map((topic) => `topics/${topic.id}/index.html`) : [path]) : [];
if (!Array.isArray(publishFiles) || !publishFiles.every((path) => typeof path === 'string'
    && (path === topicTemplate || (/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(path) && !path.split('/').includes('..'))))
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
