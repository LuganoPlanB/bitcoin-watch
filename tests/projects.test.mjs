import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { collectProjectSnapshot, loadProjectSnapshot, refreshProjectSnapshot, validateProjectSnapshot } from '../scripts/lib/projects.mjs';
import { buildProjectPages } from '../scripts/lib/project-pages.mjs';
import { projectTransport, projectFixtures, projectCheckedAt, projectLater, rawItem } from './project-fixtures.mjs';

test('public REST refresh retains only allowlisted item fields and repeats without duplicate observations', async () => {
  const transport = projectTransport();
  const first = await collectProjectSnapshot({ ...transport, checkedAt: projectCheckedAt });
  assert.equal(first.state, 'ok'); assert.equal(transport.calls.length, 3);
  assert.equal(first.coverage.hasNextPage, true); assert.equal(first.coverage.returned, 1);
  assert.equal(first.items[0].id, '84700447');
  assert.deepEqual(first.items[0].labels, ['IPC','Needs rebase']);
  assert.equal(JSON.stringify(first).includes('never persist'), false);
  assert.equal(transport.calls[0].options.headers['X-GitHub-Api-Version'], '2026-03-10');
  const repeat = await collectProjectSnapshot({ ...projectTransport(), previous: first, checkedAt: projectLater });
  assert.deepEqual(repeat.events, first.events); assert.equal(repeat.lastGoodAt, projectLater);
  const changed = await collectProjectSnapshot({ ...projectTransport({ items: [{ ...rawItem, content: { ...rawItem.content, labels: [{ name: 'IPC' }] } }] }), previous: repeat, checkedAt: '2026-12-10T17:10:00.000Z' });
  assert.equal(changed.events.length, 2);
  assert.equal(changed.events[1].kind, 'change-observed');
  assert.deepEqual(changed.events[1].changes, ['Labels']);
  assert.equal(changed.events[1].upstreamUpdatedAt, first.items[0].updatedAt);
  assert.equal(changed.events[1].observedAt, '2026-12-10T17:10:00.000Z');
  const reverted = await collectProjectSnapshot({ ...projectTransport(), previous: changed, checkedAt: '2026-12-11T17:10:00.000Z' });
  assert.equal(reverted.events.length, 3, 'A label reverting to an earlier value is still a new observed change');
  assert.deepEqual(reverted.events[2].changes, ['Labels']);
  const omitted = await collectProjectSnapshot({ ...projectTransport({ items: [], nextPage: false }), previous: reverted, checkedAt: '2026-12-12T17:10:00.000Z' });
  const reappeared = await collectProjectSnapshot({ ...projectTransport(), previous: omitted, checkedAt: '2026-12-13T17:10:00.000Z' });
  assert.equal(reappeared.events.length, 3, 'A window omission/reappearance is not a new creation or change');
});

test('public flags gate downstream requests; malformed/private/draft data never enters snapshots', async () => {
  for (const metadata of [{ public: false, number: 8, title: 'private' }, { number: 8 }, { public: true, number: 9, title: 'wrong' }]) {
    const transport = projectTransport({ metadata });
    const value = await collectProjectSnapshot({ ...transport, checkedAt: projectCheckedAt });
    assert.equal(value.state, 'unavailable'); assert.equal(transport.calls.length, 1); assert.equal(value.board, null);
  }
  const transport = projectTransport({ repository: { private: true, full_name: 'bitcoin/bitcoin' } });
  assert.equal((await collectProjectSnapshot({ ...transport, checkedAt: projectCheckedAt })).state, 'unavailable');
  assert.equal(transport.calls.length, 2);
  for (const item of [{ ...rawItem, content_type: 'DraftIssue' }, { ...rawItem, content: { ...rawItem.content, html_url: 'https://github.com/another/private/issues/1' } }, { ...rawItem, updated_at: 'unknown' }]) {
    const value = await collectProjectSnapshot({ ...projectTransport({ items: [item] }), checkedAt: projectCheckedAt });
    assert.equal(value.state, 'unavailable'); assert.deepEqual(value.items, []);
  }
});

test('Project contributors combine public names and handles by account ID, with item counts and opening dates', async () => {
  const item = (id, type, login, accountId) => ({
    ...rawItem, id, content_type: type,
    content: { ...rawItem.content, html_url: `https://github.com/bitcoin/bitcoin/${type === 'Issue' ? 'issues' : 'pull'}/${id}`,
      user: { id: accountId, login }, created_at: '2026-11-18T12:00:00Z' },
  });
  const items = [item(101,'PullRequest','old-handle',42), item(102,'Issue','actual-handle',42), item(103,'Issue','other-handle',43)];
  const profiles = {
    'actual-handle': { id: 42, login: 'actual-handle', name: 'Public Name', email: 'never persist' },
    'other-handle': { id: 99, login: 'other-handle', name: 'Wrong account' },
  };
  const observed = await collectProjectSnapshot({ ...projectTransport({ items, profiles }), checkedAt: projectCheckedAt });
  assert.equal(observed.items[0].author.name, 'Public Name');
  assert.equal(observed.items[2].author.name, null);
  const page = buildProjectPages(observed)['projects/index.html'];
  assert.match(page, /Public Name \(@actual-handle\)/);
  assert.match(page, /2 items · 1 PR · 1 issue · Last opened/);
  assert.match(page, /1 item · 0 PRs · 1 issue/);
  assert.doesNotMatch(JSON.stringify(observed), /never persist|Wrong account/);
  const second = await collectProjectSnapshot({ ...projectTransport({ items }), previous: observed, checkedAt: projectLater });
  assert.equal(second.items[1].author.name, 'Public Name');
  assert.deepEqual(second.events, observed.events);
});

test('empty, partial, unavailable, stale and recovery remain distinct without deletion inference', async () => {
  const { current, empty, unavailable, stale } = await projectFixtures();
  assert.equal(empty.state, 'ok'); assert.equal(empty.coverage.hasNextPage, false); assert.deepEqual(empty.items, []);
  assert.equal(unavailable.state, 'unavailable'); assert.equal(unavailable.lastGoodAt, null);
  assert.equal(stale.state, 'stale'); assert.equal(stale.lastGoodAt, current.lastGoodAt);
  assert.deepEqual(stale.items, current.items); assert.deepEqual(stale.events, current.events);
  assert.equal(stale.checkedAt, projectLater);
  const recovered = await collectProjectSnapshot({ ...projectTransport(), previous: stale, checkedAt: '2026-12-10T17:10:00.000Z', provenance: 'synthetic' });
  assert.equal(recovered.state, 'ok'); assert.deepEqual(recovered.events, current.events);
  const partial = await collectProjectSnapshot({ ...projectTransport({ items: [], nextPage: true }), checkedAt: projectCheckedAt });
  const pages = (value) => buildProjectPages(value)['projects/index.html'];
  assert.match(pages(current), /Partial coverage/);
  assert.match(pages(empty), /Verified empty window/); assert.doesNotMatch(pages(partial), /Verified empty window/);
  assert.match(pages(unavailable), /Observation unavailable/);
  assert.match(pages(stale), /showing last successful observation/);
  assert.match(pages(stale), new RegExp(current.lastGoodAt.replaceAll('.', '\\.')));
  assert.match(pages(null), /Not yet observed/);
  assert.match(pages(current), /Synthetic project fixtures/);
  assert.match(pages(current), /Upstream labels/); assert.match(pages(current), /84700447/);
  assert.match(pages(current), /First observed in this collection/);
  assert.doesNotMatch(pages(current), /[0-9]+%|completed|created on/i);
});

test('atomic refresh keeps last-good bytes on write failure and excludes overlapping writers', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'projects-snapshot-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotPath = join(directory, 'projects.json');
  const first = await refreshProjectSnapshot({ ...projectTransport(), snapshotPath, checkedAt: projectCheckedAt });
  const before = await readFile(snapshotPath, 'utf8');
  const real = await import('node:fs/promises');
  await assert.rejects(refreshProjectSnapshot({ ...projectTransport(), snapshotPath, checkedAt: projectLater, io: { ...real, rename: async () => { throw new Error('rename failed'); } } }), /rename failed/);
  assert.equal(await readFile(snapshotPath, 'utf8'), before);
  assert.deepEqual(await readdir(directory), ['projects.json']);
  await writeFile(`${snapshotPath}.lock`, 'owned by another refresh');
  await assert.rejects(refreshProjectSnapshot({ snapshotPath }), { code: 'EEXIST' });
  assert.equal(await readFile(snapshotPath, 'utf8'), before);
  await rm(`${snapshotPath}.lock`);
  const stale = await refreshProjectSnapshot({ ...projectTransport({ status: 403 }), snapshotPath, checkedAt: projectLater });
  assert.equal(stale.state, 'stale'); assert.deepEqual(stale.items, first.items);
  assert.deepEqual(await loadProjectSnapshot(snapshotPath), stale);
  await writeFile(snapshotPath, '{invalid');
  await assert.rejects(refreshProjectSnapshot({ snapshotPath }), /Invalid public project snapshot/);
  assert.equal(await readFile(snapshotPath, 'utf8'), '{invalid');
});

test('bounded reader classifies HTTP, byte and deadline failures without retaining response payloads', async () => {
  for (const [status, error] of [[429,'rate-limit'],[403,'permission-or-unavailable'],[404,'permission-or-unavailable'],[500,'http']]) {
    const value = await collectProjectSnapshot({ ...projectTransport({ status }), checkedAt: projectCheckedAt });
    assert.equal(value.error, error); assert.deepEqual(value.items, []);
  }
  const oversized = await collectProjectSnapshot({ fetchImpl: async () => new Response('123456'), checkedAt: projectCheckedAt, limits: { maxBytes: 5 } });
  assert.equal(oversized.error, 'response-limit');
  let released = false;
  const timeout = await collectProjectSnapshot({ checkedAt: projectCheckedAt, limits: { timeoutMs: 20 }, fetchImpl: (_url, options) => new Promise((_resolve,reject) => options.signal.addEventListener('abort', () => { released = true; reject(new Error('aborted')); }, { once: true })) });
  assert.equal(timeout.error, 'timeout'); assert.equal(released, true);
});

test('offline project validation rejects changed identity/URLs and escapes editorial source text', async () => {
  const { current } = await projectFixtures();
  for (const mutate of [(value) => { value.projectUrl = 'https://github.com/orgs/elsewhere/projects/8'; }, (value) => { value.board.public = false; }, (value) => { value.items[0].url = 'javascript:alert(1)'; }, (value) => { value.items[0].repositoryPublic = false; }, (value) => { value.items[0].rawBody = 'private'; }]) {
    const value = structuredClone(current); mutate(value); assert.throws(() => validateProjectSnapshot(value), /Invalid public project snapshot/);
  }
  const value = structuredClone(current); value.items[0].title = '<script>alert(1)</script>';
  assert.match(buildProjectPages(value)['projects/index.html'], /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  await assert.rejects(collectProjectSnapshot({ previous: current, provenance: 'live', checkedAt: projectLater }), /different project provenance/);
});
