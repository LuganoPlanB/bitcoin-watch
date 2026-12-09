import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseTopicMarkdown } from '../scripts/lib/topics.mjs';
import { buildTopicPreviews } from '../scripts/lib/topic-preview.mjs';
import { createPreviewServer } from '../scripts/preview.mjs';
import { copyBuildSource, outputFiles, repo } from './helpers.mjs';

const example = await readFile(join(repo, 'docs/topic-example.md'), 'utf8');
const seed = await readFile(join(repo, 'content/topics/post-quantum-security.md'), 'utf8');
const bips = JSON.parse(await readFile(join(repo, 'data/bips.json'), 'utf8'));
const build = (cwd) => spawnSync(process.execPath, ['scripts/build-site.mjs'], { cwd, encoding: 'utf8', env: {} });

test('plain links are complete entries; metadata and reading order belong to Markdown', () => {
  const topic = parseTopicMarkdown(example);
  assert.equal(topic.entries[0].id, 'primary-source');
  assert.equal(topic.entries[0].importer, null);
  assert.equal(topic.entries[0].attribution, null);
  assert.equal(topic.entries[1].importer, 'discourse');
  assert.equal(topic.entries[0].status, 'published');
  assert.match(topic.entries[0].notes[0], /plain link and note/);
});

test('duplicate entry IDs and published editor URLs identify the source file', () => {
  assert.throws(() => parseTopicMarkdown(example.replace('## related-discussion', '## primary-source'), 'content/topics/duplicate.md'), /content\/topics\/duplicate\.md:\d+: Duplicate entry ID "primary-source"/);
  assert.throws(() => parseTopicMarkdown(seed.replace('Status: draft', 'Status: published'), 'content/topics/post-quantum-security.md'), /content\/topics\/post-quantum-security\.md:\d+: Source "x-article-candidate" uses an editor URL/);
});

test('route IDs, unsafe URLs and invalid metadata cannot enter the public model', () => {
  for (const markdown of [
    example.replace('ID: example-research', 'ID: ../escape'),
    example.replace('## primary-source', '## ../escape'),
    example.replace('https://github.com/bitcoin/bips', 'javascript:alert(1)'),
    example.replace('Importer: discourse', 'Date: 2026-02-30'),
    example.replace('Importer: discourse', 'Status: hidden'),
  ]) assert.throws(() => parseTopicMarkdown(markdown, 'invalid.md'), /invalid\.md:\d+:/);
});

test('malformed X and Twitter URL escapes keep file-specific errors; encoded editor routes are still rejected', () => {
  for (const host of ['x.com', 'twitter.com']) {
    const markdown = example.replace('https://github.com/bitcoin/bips', `https://${host}/i/articles/%ZZ`);
    assert.throws(() => parseTopicMarkdown(markdown, 'content/topics/malformed.md'), /content\/topics\/malformed\.md:\d+: Source "primary-source" needs a valid public HTTP\(S\) URL with valid path escapes/);
  }
  assert.throws(() => parseTopicMarkdown(example.replace('https://github.com/bitcoin/bips', 'https://x.com/i/%61rticles/123'), 'encoded.md'), /encoded\.md:\d+: Source "primary-source" uses an editor URL/);
});

test('public preview escapes curator prose and excludes the entire draft entry', () => {
  const topic = parseTopicMarkdown(seed);
  topic.curator = '<script>alert("editor")</script>';
  topic.entries[0].notes = ['<img src=x onerror=alert(1)>'];
  const html = buildTopicPreviews([topic])['topics/post-quantum-security/index.html'];
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.equal((html.match(/<li id=/g) ?? []).length, 10);
  assert.doesNotMatch(html, /<script|<img|2128649777311064065|x-article-candidate|i\/articles/);
  assert.match(html, /https:\/\/groups\.google\.com\/g\/bitcoindev\/c\/252W5Cz6B6o\/m\/cl8Ng_3SCAAJ/);
});

test('Markdown-only PR rehearsal adds a plain link, reorders sources, builds a second topic and previews stable routes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-curation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await copyBuildSource(root);
  const topicPath = join(root, 'content/topics/post-quantum-security.md');
  const first = seed.indexOf('## cryptography-upgrade');
  const second = seed.indexOf('## commit-reveal');
  const third = seed.indexOf('## commit-delay-reveal');
  const changed = seed.slice(0, first) + seed.slice(second, third) + seed.slice(first, second) + seed.slice(third)
    + '\n## additional-plain-link\n[Bitcoin BIPs](https://github.com/bitcoin/bips)\n\nA plain link added in a Markdown-only contribution.\n';
  await writeFile(topicPath, changed);
  await writeFile(join(root, 'content/topics/example-research.md'), example);
  const result = build(root);
  assert.equal(result.status, 0, result.stderr);
  const files = await outputFiles(join(root, '_site'));
  assert.deepEqual(Object.keys(files), ['assets/bip-search.js', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt', 'assets/research.css', 'index.html', 'projects/index.html', 'forum/index.html', 'forum/categories/index.html', 'forum/tags/index.html', 'forum/people/index.html', 'forum/reactions/index.html', 'topics/example-research/index.html', 'topics/post-quantum-security/index.html', 'bips/index.html', ...bips.proposals.map((proposal) => `bips/${proposal.number}/index.html`)].sort((a, b) => a.localeCompare(b, 'en')));
  const html = files['topics/post-quantum-security/index.html'];
  assert.deepEqual([...html.matchAll(/<li id="([^"]+)"/g)].map((match) => match[1]), ['commit-reveal', 'cryptography-upgrade', 'commit-delay-reveal', 'tadge-dryja-post', 'fireblocks-pqb-announcement', 'fireblocks-pqb-repository', 'espresso-pqsb', 'espresso-pqsb-repository', 'espresso-pqsb-explorer', 'pqc-rocks', 'additional-plain-link']);
  assert.match(html, /A plain link added in a Markdown-only contribution/);
  assert.match(files['topics/example-research/index.html'], /Your name or editorial team/);

  const server = createPreviewServer(join(root, '_site'));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  for (const path of ['topics/post-quantum-security/', 'topics/example-research/']) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), files[`${path}index.html`]);
  }
  // Invalid PR content fails before replacing a usable preview.
  await writeFile(topicPath, changed.replace('## additional-plain-link', '## commit-reveal'));
  const duplicate = build(root);
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /content\/topics\/post-quantum-security\.md:\d+: Duplicate entry ID "commit-reveal"/);
  assert.deepEqual(await outputFiles(join(root, '_site')), files);
  await writeFile(topicPath, changed.replace('Status: draft', 'Status: published'));
  const editor = build(root);
  assert.notEqual(editor.status, 0);
  assert.match(editor.stderr, /content\/topics\/post-quantum-security\.md:\d+: Source "x-article-candidate" uses an editor URL/);
  assert.deepEqual(await outputFiles(join(root, '_site')), files);
});

test('duplicate topic IDs and unlisted output are rejected before replacing the preview', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-topic-ids-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await copyBuildSource(root);
  assert.equal(build(root).status, 0);
  const files = await outputFiles(join(root, '_site'));
  await writeFile(join(root, 'content/topics/second.md'), example.replace('ID: example-research', 'ID: post-quantum-security'));
  const duplicate = build(root);
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /content\/topics\/second\.md:2: Duplicate topic ID "post-quantum-security"/);
  await rm(join(root, 'content/topics/second.md'));
  await writeFile(join(root, 'publish-files.json'), '["index.html", "topics/*/index.html"]');
  const wildcard = build(root);
  assert.notEqual(wildcard.status, 0);
  assert.match(wildcard.stderr, /explicit publish-files.json allowlist/);
  assert.deepEqual(await outputFiles(join(root, '_site')), files);
});
