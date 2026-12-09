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
import { loadForumSnapshot } from './lib/forum.mjs';
import { buildForumPages } from './lib/forum-pages.mjs';
import { forumActivity } from './lib/forum-threads.mjs';

const args = process.argv.slice(2);
if (args.length && !(args.length === 1 && args[0] === '--fixture') && !(args.length === 2 && args[0] === '--snapshot' && args[1])) throw new Error('Usage: node scripts/build-site.mjs [--fixture | --snapshot PATH] (writes _site/)');
const fixture = JSON.parse(await readFile('data/bitcoin-watch.json', 'utf8'));
const topics = await loadTopics();
const snapshot = args[0] === '--fixture' ? null : await loadSourceSnapshot(args[1]);
const bips = JSON.parse(await readFile('data/bips.json', 'utf8'));
const projects = args[0] === '--fixture' ? null : await loadProjectSnapshot();
const forum = args[0] === '--fixture' ? null : await loadForumSnapshot();
const forumView = forumActivity(forum);
const files = {
  ...buildBitcoinSite(fixture, topics),
  ...buildTopicPreviews(topics, fixture, snapshot, forumView),
  ...buildBipPages(bips, fixture.title),
  ...buildProjectPages(projects, fixture.title),
  ...buildForumPages(forum, fixture.title, forumView),
};
for (const path of ['assets/research.css', 'assets/bip-search.js', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt']) {
  files[path] = await readFile(path);
}
const publishFiles = JSON.parse(await readFile('publish-files.json', 'utf8'));
const templates = new Map([
  ['topics/{topic-id}/index.html', topics.map(topic => `topics/${topic.id}/index.html`)],
  ['bips/{bip-number}/index.html', bips.proposals.map(proposal => `bips/${proposal.number}/index.html`)],
  ['forum/topics/{forum-topic-id}/index.html', [...new Set(forum?.posts.map(post => post.topicId))].map(id => `forum/topics/${id}/index.html`)],
]);
const allowedFiles = Array.isArray(publishFiles) ? publishFiles.flatMap(path => templates.get(path) ?? [path]) : [];
if (!Array.isArray(publishFiles) || !publishFiles.every(path => typeof path === 'string'
    && (templates.has(path) || (/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(path) && !path.split('/').includes('..'))))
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
