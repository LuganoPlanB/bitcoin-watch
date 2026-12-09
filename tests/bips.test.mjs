import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BIP_REPOSITORY, buildBipCatalog, importBipRepository, parseBipDocument } from '../scripts/lib/bips.mjs';
import { repo } from './helpers.mjs';

const fixture = (name) => readFile(new URL(`./fixtures/bips/${name}`, import.meta.url), 'utf8');
const digest = (content) => createHash('sha1').update(content).digest('hex');
const commit = (number) => String(number).repeat(40);
const file = (path, content, mode = '100644') => ({ path, content, mode, blob: digest(content) });
const snapshot = (number, files) => ({ commit: commit(number), parentCommit: number > 1 ? commit(number - 1) : null, committedAt: `2026-01-0${number}T12:00:00Z`, files });

async function fixtureSnapshots() {
  const original = await fixture('42-original.mediawiki');
  const bodyEdit = await fixture('42-body-edit.mediawiki');
  const renamed = await fixture('42-renamed.md');
  const missing = await fixture('43-missing.md');
  const resources = [file('bip-0042/diagram.svg', 'original diagram'), file('bip-0042/vectors.json', 'synthetic vectors'), file('bip-0042/unlinked.txt', 'unlinked'), file('bip-0043/unrelated.svg', 'another proposal'), file('bip-0042/link.svg', 'diagram.svg', '120000')];
  return [
    snapshot(1, [file('bip-0042.mediawiki', original), file('bip-0043.md', missing), ...resources]),
    snapshot(2, [file('bip-0042.mediawiki', bodyEdit), file('bip-0043.md', missing), ...resources.map((item) => item.path.endsWith('diagram.svg') ? file(item.path, 'edited diagram') : item)]),
    snapshot(3, [file('bip-0042.md', renamed), file('bip-0043.md', missing.replace('  Title:', '  Status: Deployed\n  Title:')), ...resources]),
    snapshot(4, [file('bip-0042.md', renamed.replace('  Status: Proposed\n', '')), ...resources]),
  ];
}

test('opening MediaWiki and Markdown headers give stable number and nullable factual metadata', async () => {
  const mediawiki = parseBipDocument('bip-0042.mediawiki', await fixture('42-original.mediawiki'));
  const markdown = parseBipDocument('bip-0042.md', await fixture('42-renamed.md'));
  assert.equal(mediawiki.number, markdown.number);
  assert.equal(mediawiki.metadata.status, 'Draft');
  assert.equal(markdown.metadata.status, 'Proposed');
  assert.equal(mediawiki.metadata.created, '2020-01-02');
  assert.equal(markdown.metadata.assigned, null);
  const missing = parseBipDocument('bip-0043.md', await fixture('43-missing.md'));
  assert.equal(missing.metadata.status, null);
  assert.equal(missing.metadata.type, null);
  assert.equal(parseBipDocument('bip-0043.md', '\uFEFF' + (await fixture('43-missing.md')).replaceAll('\n', '\r\n')).metadata.title, missing.metadata.title);
  assert.equal(parseBipDocument('bip-0043.md', (await fixture('43-missing.md')).replace('  Title: Synthetic metadata gap\n', '')).metadata.title, null);
  const prefaced = parseBipDocument('bip-0042.mediawiki', 'RECENT CHANGES:\n* a historical note\n\n' + (await fixture('42-original.mediawiki')));
  assert.equal(prefaced.metadata.status, mediawiki.metadata.status);
  assert.notEqual(prefaced.bodySha256, mediawiki.bodySha256);
  const discussion = parseBipDocument('bip-0042.md', (await fixture('42-renamed.md')).replace('  Authors: Fixture Author', '  Authors: Fixture Author\n  Discussion: https://example.org/one\n              https://example.org/two\n              https://example.org/three'));
  assert.equal(discussion.metadata.status, 'Proposed', 'URL continuation lines are not duplicate https headers');
});

test('fixture history distinguishes baseline, body edits, status transitions, rename and missing fields', async () => {
  const catalog = buildBipCatalog(await fixtureSnapshots());
  const proposal = catalog.proposals.find((item) => item.number === 42);
  assert.equal(proposal.id, 'bip-42');
  assert.equal(proposal.path, 'bip-0042.md');
  assert.equal(proposal.metadata.status, null);
  assert.deepEqual(proposal.history.map((item) => item.kind), ['baseline', 'revision', 'revision', 'revision']);
  assert.equal(proposal.history[0].diffUrl, null);
  assert.equal(proposal.history[0].changes, null);
  const body = proposal.history[1].changes;
  assert.equal(body.body, true);
  assert.equal(body.status, null);
  assert.equal(body.header, false);
  assert.deepEqual(body.metadata, []);
  assert.deepEqual(body.adjuncts, ['bip-0042/diagram.svg']);
  assert.deepEqual(proposal.history[2].changes.status, { kind: 'changed', before: 'Draft', after: 'Proposed' });
  assert.equal(proposal.history[2].changes.path, true);
  assert.deepEqual(proposal.history[2].changes.metadata, ['title']);
  assert.equal(proposal.history[2].previousPath, 'bip-0042.mediawiki');
  assert.equal(proposal.history[2].previousSourceUrl, `${BIP_REPOSITORY}/blob/${commit(2)}/bip-0042.mediawiki`);
  assert.deepEqual(proposal.history[3].changes.status, { kind: 'missing', before: 'Proposed', after: null });
  const other = catalog.proposals.find((item) => item.number === 43);
  assert.deepEqual(other.history.map((item) => item.kind), ['baseline', 'revision', 'absent']);
  assert.deepEqual(other.history[1].changes.status, { kind: 'appeared', before: null, after: 'Deployed' });
  assert.equal(other.history[2].changes, null, 'absence is not loss of a status header');
  assert.equal(other.present, false);
  assert.equal(catalog.coverage.numberedDocuments, 1);
  assert.equal(catalog.coverage.parsedProposals, 1);
  assert.equal(catalog.coverage.history.parsedDocuments, 7);
  assert.equal(catalog.coverage.history.complete, false);
  assert.equal(catalog.coverage.history.baselineCommit, commit(1));
  assert.equal(catalog.coverage.history.transitionCount, 3);
  assert.equal(catalog.coverage.missingMetadata.status, 1);
  assert.equal(JSON.stringify(catalog).includes('This is a fixture, not a real proposal.'), false);
  assert.equal(JSON.stringify(catalog).includes('activation'), false);
});

test('source and revision URLs pin exact commits and paths, with no invented baseline diff', async () => {
  const catalog = buildBipCatalog(await fixtureSnapshots());
  for (const proposal of catalog.proposals) {
    assert.equal(proposal.sourceUrl, `${BIP_REPOSITORY}/blob/${proposal.sourceCommit}/${proposal.path}`);
    for (const revision of proposal.history) {
      assert.equal(revision.commitUrl, `${BIP_REPOSITORY}/commit/${revision.commit}`);
      assert.equal(revision.sourceUrl, revision.kind === 'absent' ? null : `${BIP_REPOSITORY}/blob/${revision.commit}/${revision.path}`);
      assert.equal(revision.diffUrl, revision.kind === 'baseline' ? null : `${BIP_REPOSITORY}/compare/${revision.parentCommit}...${revision.commit}#diff-${createHash('sha256').update(revision.path).digest('hex')}`);
      assert.equal(revision.compareUrl, revision.kind === 'baseline' ? null : `${BIP_REPOSITORY}/compare/${revision.parentCommit}...${revision.commit}`);
    }
  }
});

test('a metadata-only status edit leaves the body unchanged and replay preserves every observation', async () => {
  const content = await fixture('42-original.mediawiki');
  const snapshots = [snapshot(1, [file('bip-0042.mediawiki', content)]), snapshot(2, [file('bip-0042.mediawiki', content.replace('  Status: Draft', '  Status: Deployed'))])];
  const catalog = buildBipCatalog(snapshots);
  const revision = catalog.proposals[0].history[1];
  assert.deepEqual(revision.changes.status, { kind: 'changed', before: 'Draft', after: 'Deployed' });
  assert.equal(revision.changes.body, false);
  assert.equal(revision.changes.header, true);
  assert.deepEqual(revision.changes.metadata, []);
  assert.deepEqual(buildBipCatalog(snapshots), catalog);
  assert.equal(catalog.proposals[0].metadata.status, 'Deployed');
  assert.equal(Object.hasOwn(catalog.proposals[0], 'activation'), false);
});

test('adjunct association needs a proposal link, matching numbered directory and regular pinned blob', async () => {
  const catalog = buildBipCatalog((await fixtureSnapshots()).slice(0, 1));
  const proposal = catalog.proposals[0];
  assert.deepEqual(proposal.adjuncts.map((item) => item.path), ['bip-0042/diagram.svg', 'bip-0042/vectors.json']);
  for (const adjunct of proposal.adjuncts) {
    assert.equal(adjunct.association.kind, 'proposal-relative-link');
    assert.equal(adjunct.association.documentPath, proposal.path);
    assert.equal(adjunct.sourceUrl, `${BIP_REPOSITORY}/blob/${commit(1)}/${adjunct.path}`);
  }
  assert.deepEqual(catalog.coverage.adjuncts, { numberedDirectoryFiles: 4, linkedFiles: 2, unassociatedFiles: 2 });
  const changed = await fixtureSnapshots();
  changed[1].files = changed[0].files.map((item) => item.path.endsWith('unlinked.txt') ? file(item.path, 'unlinked edit') : item);
  assert.equal(buildBipCatalog(changed.slice(0, 2)).proposals[0].history.length, 1, 'unassociated edits do not become BIP events');
  const adjunctOnly = await fixtureSnapshots();
  adjunctOnly[1].files = adjunctOnly[0].files.map((item) => item.path.endsWith('diagram.svg') ? file(item.path, 'new diagram') : item);
  const revision = buildBipCatalog(adjunctOnly.slice(0, 2)).proposals[0].history[1];
  assert.equal(revision.changes.body, false);
  assert.equal(revision.changes.header, false);
  assert.equal(revision.changes.status, null);
  assert.deepEqual(revision.diffs.map((item) => item.path), ['bip-0042/diagram.svg']);
  assert.equal(revision.diffUrl, `${BIP_REPOSITORY}/compare/${commit(1)}...${commit(2)}#diff-${createHash('sha256').update('bip-0042/diagram.svg').digest('hex')}`);
  assert.equal(revision.adjuncts[0].sourceUrl, `${BIP_REPOSITORY}/blob/${commit(2)}/bip-0042/diagram.svg`);
  const unlinkOnly = await fixtureSnapshots();
  unlinkOnly[1].files = unlinkOnly[0].files.map((item) => item.path === 'bip-0042.mediawiki' ? file(item.path, item.content.replace('[[File:bip-0042/diagram.svg|diagram]]', '')) : item);
  assert.deepEqual(buildBipCatalog(unlinkOnly.slice(0, 2)).proposals[0].history[1].diffs.map((item) => item.path), ['bip-0042.mediawiki'], 'unlinking an unchanged adjunct only has a document diff');
});

test('malformed, ambiguous or mismatched identities stop import instead of guessing', async () => {
  const original = await fixture('42-original.mediawiki');
  for (const content of [original.replace('BIP: 42', 'BIP: 43'), original.replace('  BIP: 42\n', ''), original.replace('BIP: 42', 'BIP: 42\n  BIP: 42'), original.replace('</pre>', ''), original.replace('<pre>', 'No opening header'), '\n'.repeat(64) + original]) {
    assert.throws(() => parseBipDocument('bip-0042.mediawiki', content), /BIP|header/);
  }
  const pair = await fixtureSnapshots();
  pair[0].files.push(file('bip-0042.md', await fixture('42-renamed.md')));
  assert.throws(() => buildBipCatalog(pair), /Duplicate BIP number/);
  assert.throws(() => buildBipCatalog([snapshot(1, []), snapshot(3, [])]), /consecutive/);
  const unsafe = snapshot(1, [file('bip-0042.mediawiki', original, '120000')]);
  assert.throws(() => buildBipCatalog([unsafe]), /regular Git blob/);
});

test('reappearance is a new observation without a status transition across a gap', async () => {
  const snapshots = await fixtureSnapshots();
  snapshots.push(snapshot(5, snapshots[0].files));
  const reappeared = buildBipCatalog(snapshots).proposals.find((item) => item.number === 43).history.at(-1);
  assert.equal(reappeared.kind, 'reappeared');
  assert.equal(reappeared.changes, null);
});

test('a local Git-object import and CLI replay are deterministic, offline and fail without replacing saved data', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'bip-import-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const upstream = join(directory, 'upstream');
  await mkdir(upstream);
  const git = (...args) => execFileSync('git', ['-C', upstream, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.org', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.org', GIT_AUTHOR_DATE: '2026-01-01T12:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T12:00:00Z' } }).trim();
  git('init', '--quiet');
  git('remote', 'add', 'origin', `${BIP_REPOSITORY}.git`);
  await writeFile(join(upstream, 'bip-0042.mediawiki'), await fixture('42-original.mediawiki'));
  git('add', '.'); git('commit', '--quiet', '-m', 'fixture baseline');
  const baseline = git('rev-parse', 'HEAD');
  await writeFile(join(upstream, 'bip-0042.mediawiki'), await fixture('42-body-edit.mediawiki'));
  git('add', '.'); git('commit', '--quiet', '-m', 'fixture body edit');
  await rename(join(upstream, 'bip-0042.mediawiki'), join(upstream, 'bip-0042.md'));
  await writeFile(join(upstream, 'bip-0042.md'), await fixture('42-renamed.md'));
  git('add', '.'); git('commit', '--quiet', '-m', 'fixture format rename');
  const pin = git('rev-parse', 'HEAD');
  const expected = importBipRepository({ repositoryPath: upstream, pin, snapshotCount: 3 });
  assert.deepEqual(importBipRepository({ repositoryPath: upstream, pin, snapshotCount: 3 }), expected);
  assert.equal(expected.coverage.history.baselineCommit, baseline);
  assert.deepEqual(expected.proposals[0].history[1].lines, { added: 1, removed: 1 });
  assert.equal(expected.revisions[1].author, 'Fixture');
  assert.equal(expected.revisions[1].merge, false);
  assert.equal(expected.revisions[0].author, undefined);
  assert.doesNotMatch(JSON.stringify(expected), /fixture@example.org/);
  assert.equal(expected.proposals[0].history[2].changes.path, true);
  assert.equal(expected.coverage.history.snapshotCount, 3);
  await writeFile(join(upstream, 'bip-0042.md'), 'uncommitted corruption');
  assert.deepEqual(importBipRepository({ repositoryPath: upstream, pin, snapshotCount: 3 }), expected, 'worktree files are not input');
  await writeFile(join(directory, 'deny-network.mjs'), `import net from 'node:net'; net.Socket.prototype.connect=()=>{throw new Error('Unexpected TCP')}; globalThis.fetch=()=>{throw new Error('Unexpected fetch')};`);
  const output = join(directory, 'catalog.json');
  const cli = (extra = []) => spawnSync(process.execPath, ['--import', join(directory, 'deny-network.mjs'), 'scripts/import-bips.mjs', '--repository', upstream, '--pin', pin, '--snapshots', '3', '--output', output, ...extra], { cwd: repo, encoding: 'utf8' });
  const first = cli();
  assert.equal(first.status, 0, first.stderr);
  const bytes = await readFile(output, 'utf8');
  assert.deepEqual(JSON.parse(bytes), expected);
  assert.equal(cli().status, 0);
  assert.equal(await readFile(output, 'utf8'), bytes);
  assert.notEqual(cli(['--unknown', 'value']).status, 0);
  assert.equal(await readFile(output, 'utf8'), bytes);
  assert.throws(() => importBipRepository({ repositoryPath: upstream, pin, snapshotCount: 4 }), /sufficient history/);
  assert.throws(() => importBipRepository({ repositoryPath: upstream, pin: 'HEAD', snapshotCount: 3 }), /exact/);
  git('remote', 'set-url', 'origin', 'https://github.com/other/bips.git');
  const rejected = cli();
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Only the bitcoin\/bips/);
  assert.equal(await readFile(output, 'utf8'), bytes);
  git('remote', 'set-url', 'origin', `${BIP_REPOSITORY}.git`);
  git('config', 'remote.origin.promisor', 'true');
  git('config', 'extensions.partialClone', 'origin');
  const blob = git('rev-parse', `${pin}:bip-0042.md`);
  await rm(join(upstream, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  const missingObject = cli();
  assert.notEqual(missingObject.status, 0, 'a missing promisor blob must fail locally');
  assert.match(missingObject.stderr, /fatal|Command failed/);
  assert.doesNotMatch(missingObject.stderr, /fetch-pack|upload-pack|unable to access/);
  assert.equal(await readFile(output, 'utf8'), bytes);
});
