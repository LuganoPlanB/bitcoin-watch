import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildBitcoinSite } from '../scripts/lib/bitcoin-site.mjs';
import { createPreviewServer } from '../scripts/preview.mjs';
import { copyBuildSource, outputFiles } from './helpers.mjs';
import { parseTopicMarkdown } from '../scripts/lib/topics.mjs';
import { buildTopicPreviews } from '../scripts/lib/topic-preview.mjs';
import { collectForumSnapshot } from '../scripts/lib/forum.mjs';
import { forumPost, forumTransport } from './forum-fixtures.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(await readFile(join(repo, 'data/bitcoin-watch.json'), 'utf8'));
const topics = [parseTopicMarkdown(await readFile(join(repo, 'content/topics/post-quantum-security.md'), 'utf8'))];
const bips = JSON.parse(await readFile(join(repo, 'data/bips.json'), 'utf8'));

test('fixture builds in two fresh source trees with identical complete output', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputs = [];
  for (const name of ['first', 'second']) {
    const cwd = join(root, name);
    await copyBuildSource(cwd);
    const result = spawnSync(process.execPath, ['scripts/build-site.mjs'], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(result.status, 0, result.stderr);
    outputs.push(await outputFiles(join(cwd, '_site')));
  }
  assert.deepEqual(outputs[0], outputs[1]);
  assert.deepEqual(Object.keys(outputs[0]), ['assets/bip-search.js', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt', 'assets/research.css', 'index.html', 'projects/index.html', 'forum/index.html', 'forum/categories/index.html', 'forum/tags/index.html', 'forum/people/index.html', 'forum/reactions/index.html', 'topics/post-quantum-security/index.html', 'bips/index.html', ...bips.proposals.map((proposal) => `bips/${proposal.number}/index.html`)].sort((a, b) => a.localeCompare(b, 'en')));
  assert.match(outputs[0]['index.html'], /<title>Bitcoin Watch<\/title>/);
  assert.match(outputs[0]['index.html'], /Post Quantum Security/);
});

test('offline dossier build reuses the saved Forum activity for its matching curated Delving topic', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'bitcoin-forum-dossier-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await copyBuildSource(cwd);
  const post = (id, count, options) => forumPost(id, {
    topic_id: 3338, topic_slug: 'renamed-cryptography-topic', reactions: [{ id: '+1', count }], ...options,
  });
  const transport = forumTransport({ posts: [
    post(1, 20), post(2, 1), post(3, 5, { user_id: 52, username: 'secondmember' }), post(4, 0),
  ] });
  const snapshot = await collectForumSnapshot({ ...transport, checkedAt: '2026-12-09T12:00:00.000Z' });
  await writeFile(join(cwd, 'data/forum.json'), JSON.stringify(snapshot));

  const denyFetch = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch = () => { process.exit(53); };');
  function build(...args) {
    const result = spawnSync(process.execPath, ['--import', denyFetch, 'scripts/build-site.mjs', ...args], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return readFile(join(cwd, '_site/topics/post-quantum-security/index.html'), 'utf8');
  }
  const html = await build();
  const summary = html.match(/<div class="forum-thread-summary">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(summary, 'The curated source received a Forum summary');
  assert.match(summary, /3 replies · 2 participants observed in 7 days/);
  assert.match(summary, /Latest sampled post <a href="https:\/\/delvingbitcoin\.org\/t\/renamed-cryptography-topic\/3338\/4"/);
  assert.ok(summary.includes('Post #3 on Delving') && summary.indexOf('Post #3 on Delving') < summary.indexOf('Post #2 on Delving'));
  assert.doesNotMatch(summary, /Opening post on Delving/);
  assert.match(html, /href="\.\.\/\.\.\/forum\/topics\/3338\/">Open thread activity in Forum/);
  assert.equal((html.match(/No posts from this thread in the saved Forum sample/g) ?? []).length, 2);
  assert.doesNotMatch(html, /forum\/topics\/(2419|3099)\//);
  assert.match(html, /id="_source-activity"/);

  const fixture = await build('--fixture');
  assert.doesNotMatch(fixture, /forum-thread-summary|forum-thread-unsampled/);
});

test('editorial fixture is validated and escaped', () => {
  assert.throws(() => buildBitcoinSite({}), /requires title/);
  const files = buildBitcoinSite({ ...fixture, title: '<script>"&\'</script>' }, topics);
  assert.match(files['index.html'], /&lt;script&gt;&quot;&amp;&#39;&lt;\/script&gt;/);
  assert.doesNotMatch(files['index.html'], /<script>/);
});

test('homepage CTA and skip links use structural IDs outside editorial entry IDs', () => {
  const topic = { ...topics[0], entries: topics[0].entries.map((entry, index) => ({ ...entry, id: ['main', 'reading-list', 'dossier-outline', entry.id][index] ?? entry.id })) };
  const homepage = buildBitcoinSite(fixture, [topic])['index.html'];
  const dossier = buildTopicPreviews([topic])['topics/post-quantum-security/index.html'];
  assert.match(homepage, /href="\.\/topics\/post-quantum-security\/#_reading-list"/);
  assert.match(homepage, /<h1 id="featured-topic"><a[^>]+>Post Quantum Security/);
  assert.match(dossier, /id="_reading-list" class="reading-list"/);
  assert.match(dossier, /href="#_main"/);
  assert.equal((dossier.match(/id="_main"/g) ?? []).length, 1);
  assert.match(dossier, /<li id="main">/);
  assert.match(dossier, /<li id="reading-list">/);
  assert.match(dossier, /<li id="dossier-outline">/);
  assert.doesNotMatch(homepage + dossier, /blob\/feat\/bitcoin-watch/);
});

test('preview serves built index and keeps repository files outside its root', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), buildBitcoinSite(fixture, topics)['index.html']);
  const server = createPreviewServer(root);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(await response.text(), await readFile(join(root, 'index.html'), 'utf8'));
  assert.equal((await fetch(`${base}/%2e%2e%2fPRODUCT.md`)).status, 403);
  assert.equal((await fetch(`${base}/missing.html`)).status, 404);
});

test('preview serves stylesheet and font with their browser content types', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'research.css'), 'body { color: navy; }');
  await writeFile(join(root, 'bip-search.js'), '/* local search */');
  await writeFile(join(root, 'inter.woff2'), 'font fixture');
  await writeFile(join(root, 'OFL.txt'), 'license fixture');
  await writeFile(join(root, 'binary.bin'), 'binary fixture');
  const server = createPreviewServer(root);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.match((await fetch(`${base}/research.css`)).headers.get('content-type'), /text\/css/);
  assert.match((await fetch(`${base}/bip-search.js`)).headers.get('content-type'), /text\/javascript/);
  assert.equal((await fetch(`${base}/inter.woff2`)).headers.get('content-type'), 'font/woff2');
  assert.match((await fetch(`${base}/OFL.txt`)).headers.get('content-type'), /text\/plain/);
  assert.equal((await fetch(`${base}/binary.bin`)).headers.get('content-type'), 'application/octet-stream');
});
