import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { buildBipPages, validateBipCatalog } from '../scripts/lib/bip-pages.mjs';
import { syntheticBipCatalog } from './bip-fixtures.mjs';
import { copyBuildSource, outputFiles, repo } from './helpers.mjs';

test('all synthetic format, rename, long-title and missing-field fixtures have stable static routes and searchable titles', async () => {
  const catalog = await syntheticBipCatalog();
  const pages = buildBipPages(catalog);
  assert.deepEqual(Object.keys(pages), ['bips/index.html', 'bips/42/index.html', 'bips/43/index.html']);
  for (const proposal of catalog.proposals) {
    assert.match(pages['bips/index.html'], new RegExp(`data-number="${proposal.number}"`));
    assert.ok(pages['bips/index.html'].includes(proposal.metadata.title.toLowerCase()));
    assert.ok(pages[`bips/${proposal.number}/index.html`].includes(proposal.metadata.title));
    assert.match(pages[`bips/${proposal.number}/index.html`], /Synthetic BIP fixtures for local verification/);
    assert.match(pages[`bips/${proposal.number}/index.html`], /href="\.\.\/\.\.\/bips\/"/);
  }
  assert.match(pages['bips/index.html'], /synthetic renamed proposal/);
  assert.match(pages['bips/42/index.html'], /href="https:\/\/github.com\/bitcoin\/bips\/blob\/d{40}\/bip-0042\/a%20b.json"/);
  assert.match(pages['bips/43/index.html'], /Not supplied in header/);
  assert.match(pages['bips/43/index.html'], /No change observed in this window; baseline only/);
  assert.match(pages['bips/42/index.html'], /Status changed from “Draft” to “Proposed”/);
  assert.match(pages['bips/42/index.html'], /Source path changed from bip-0042.mediawiki to bip-0042.md/);
  assert.match(pages['bips/index.html'], /first-parent snapshots cover 3 transitions/);
  assert.doesNotMatch(Object.values(pages).join('\n'), /No proposal body belongs in the catalog|This is a fixture, not a real proposal\./);
});

test('every pinned status, exact specification and revision/per-file diff link matches saved Git evidence', async () => {
  const catalog = JSON.parse(await readFile(join(repo, 'data/bips.json'), 'utf8'));
  const pages = buildBipPages(catalog);
  assert.equal(Object.keys(pages).length, catalog.proposals.length + 1);
  assert.doesNotMatch(pages['bips/index.html'], /Synthetic BIP fixtures/);
  for (const proposal of catalog.proposals) {
    const body = pages[`bips/${proposal.number}/index.html`];
    assert.ok(body.includes(`href="${proposal.sourceUrl}"`));
    assert.ok(body.includes(`class="bip-status">${proposal.metadata.status}</span>`));
    for (const event of proposal.history) {
      assert.ok(body.includes(`id="revision-${event.commit}"`));
      assert.ok(body.includes(`href="#revision-${event.commit}"`));
      if (event.compareUrl) assert.ok(body.includes(`href="${event.compareUrl}"`));
      for (const diff of event.diffs) assert.ok(body.includes(`href="${event.commitUrl}#diff-${createHash('sha256').update(diff.path).digest('hex')}"`));
    }
  }
});

test('malformed paths, identities, status values and source/diff URLs cannot create output or active links', async () => {
  const catalog = await syntheticBipCatalog();
  for (const mutate of [
    (value) => { value.proposals[0].number = '../escape'; },
    (value) => { value.proposals[0].sourceUrl = 'javascript:alert(1)'; },
    (value) => { value.proposals[0].metadata.status = 123; },
    (value) => { value.proposals[0].history[1].diffs[0].url = 'https://example.org/fake'; },
    (value) => { value.proposals[0].history[1].changes = null; },
    (value) => { value.revisions[1].parentCommit = 'f'.repeat(40); },
    (value) => { value.coverage.parsedProposals = 0; },
  ]) {
    const invalid = structuredClone(catalog); mutate(invalid);
    assert.throws(() => buildBipPages(invalid), /Invalid BIP catalog/);
  }
  const escaped = structuredClone(catalog);
  escaped.proposals[0].metadata.title = '<img src=x onerror=alert(1)>';
  escaped.proposals[0].metadata.status = 'Custom <status> & "quoted"';
  assert.match(buildBipPages(escaped)['bips/42/index.html'], /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(buildBipPages(escaped)['bips/index.html'], /Custom &lt;status&gt; &amp; &quot;quoted&quot;/);
  assert.equal(validateBipCatalog(catalog), catalog);
});

test('BIP contributor totals count a shared commit once and credit only measured proposal lines', async () => {
  const catalog = await syntheticBipCatalog();
  const proposal = catalog.proposals[0];
  const edit = proposal.history[1];
  const revision = catalog.revisions.find((row) => row.commit === edit.commit);
  Object.assign(revision, { author: 'A & B', authoredAt: revision.committedAt, merge: true });
  edit.lines = { added: 5, removed: 2 };
  const other = catalog.proposals[1];
  other.history.push({
    ...other.history[0], id: `bip-${other.number}:${edit.commit}`, kind: 'revision',
    commit: edit.commit, parentCommit: edit.parentCommit, committedAt: edit.committedAt,
    sourceUrl: `https://github.com/bitcoin/bips/blob/${edit.commit}/${other.path}`,
    commitUrl: edit.commitUrl, compareUrl: edit.compareUrl,
    changes: { status: null, metadata: [], header: false, body: true, path: false, adjuncts: [] },
    lines: { added: 3, removed: 0 },
  });
  const pages = buildBipPages(catalog);
  assert.match(pages['bips/index.html'], /BIP revision authors/);
  assert.match(pages['bips/index.html'], /A &amp; B<\/strong>[\s\S]*?1 observed commit[\s\S]*?\+8 \/ −2 lines/);
  assert.match(pages[`bips/${proposal.number}/index.html`], /Git merge author: A &amp; B · \+5 \/ −2 lines/);
  edit.lines = { added: -1, removed: 2 };
  assert.throws(() => buildBipPages(catalog), /Invalid BIP catalog/);
});

test('offline build validates BIP data/allowlist before replacement and preserves deterministic complete output', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'bip-pages-build-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await copyBuildSource(directory);
  const catalog = await syntheticBipCatalog();
  await writeFile(join(directory, 'data/bips.json'), `${JSON.stringify(catalog)}\n`);
  await writeFile(join(directory, 'deny-network.mjs'), `import net from 'node:net'; net.Socket.prototype.connect=()=>{throw new Error('Unexpected TCP')}; globalThis.fetch=()=>{throw new Error('Unexpected fetch')};`);
  const build = () => spawnSync(process.execPath, ['--import', './deny-network.mjs', 'scripts/build-site.mjs', '--fixture'], { cwd: directory, encoding: 'utf8', env: {} });
  const first = build(); assert.equal(first.status, 0, first.stderr);
  const output = await outputFiles(join(directory, '_site'));
  assert.match(output['bips/42/index.html'], /Synthetic BIP fixtures/);
  assert.equal(build().status, 0);
  assert.deepEqual(await outputFiles(join(directory, '_site')), output);
  await writeFile(join(directory, 'data/bips.json'), '{broken');
  assert.notEqual(build().status, 0);
  assert.deepEqual(await outputFiles(join(directory, '_site')), output);
  await writeFile(join(directory, 'data/bips.json'), JSON.stringify(catalog));
  const allowlist = JSON.parse(await readFile(join(directory, 'publish-files.json'), 'utf8'));
  await writeFile(join(directory, 'publish-files.json'), JSON.stringify(allowlist.map((path) => path === 'bips/{bip-number}/index.html' ? 'bips/*/index.html' : path)));
  const rejected = build(); assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /explicit publish-files.json allowlist/);
  assert.deepEqual(await outputFiles(join(directory, '_site')), output);
});
