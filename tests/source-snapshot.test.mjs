import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectSourceSnapshot, loadSourceSnapshot, refreshSourceSnapshot, validateSourceSnapshot, writeSourceSnapshot } from '../scripts/lib/source-snapshot.mjs';
import { buildTopicPreviews } from '../scripts/lib/topic-preview.mjs';
import { copyBuildSource, outputFiles, repo } from './helpers.mjs';
import { config, seedMarkdown, syntheticFetch, syntheticSnapshotCase, times, topic } from './snapshot-fixtures.mjs';

const upgrade = (snapshot) => snapshot.records.find((record) => record.entryId === 'cryptography-upgrade');
const reveal = (snapshot) => snapshot.records.find((record) => record.entryId === 'commit-reveal');
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
async function bounded(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Fixture gate not reached')), 2000); })]); }
  finally { clearTimeout(timer); }
}
async function scratch(t) {
  const path = await fs.mkdtemp(join(tmpdir(), 'bitcoin-snapshot-'));
  t.after(() => fs.rm(path, { recursive: true, force: true }));
  return path;
}

test('successful source snapshots separate upstream events, newly observed IDs and last-good checks', async () => {
  const { first } = await syntheticSnapshotCase();
  assert.equal(first.provenance, 'synthetic');
  assert.equal(first.records.length, 10);
  assert.equal(upgrade(first).lastGoodAt, times[0]);
  assert.equal(upgrade(first).events[0].eventTime, '2026-12-07T10:00:00.000Z');
  assert.equal(upgrade(first).newEventIds.length, 2);
  const replay = await collectSourceSnapshot([topic], { config, previous: first, checkedAt: times[1], provenance: 'synthetic', ...(await syntheticFetch()) });
  assert.deepEqual(upgrade(replay).events, upgrade(first).events);
  assert.deepEqual(upgrade(replay).newEventIds, []);
  assert.equal(upgrade(replay).lastGoodAt, times[1]);
  assert.equal(replay.records[2].state, 'unverified');
  assert.equal(replay.records[2].lastGoodAt, null);
  assert.equal(replay.records[3].state, 'ok');
});

test('a watched repository stays visible when newer forum posts fill Source activity', async () => {
  const { first } = await syntheticSnapshotCase();
  const forum = upgrade(first);
  const github = first.records.find(record => record.entryId === 'fireblocks-pqb-repository');
  const crowded = {
    ...first,
    records: first.records.map(record => record === forum ? {
      ...forum, events: Array.from({ length: 100 }, (_, index) => ({
        ...forum.events[0], id: `forum-event-${index}`, eventTime: times[2],
      })),
    } : record),
  };
  const page = buildTopicPreviews([topic], { title: 'Bitcoin Watch' }, crowded)[`topics/${topic.id}/index.html`];
  const [readingList, sourceActivity] = page.split('<section id="_source-activity"');
  assert.match(readingList, /Recent repository commits/);
  const href = `href="${github.events[0].primaryUrl}"`;
  assert.ok(readingList.includes(href));
  assert.ok(!sourceActivity.includes(href));
});

test('a reply beyond the Delving opening page reaches the dossier and a failed follow-up retains history', async () => {
  const [entry] = topic.entries;
  assert.equal(entry.id, 'cryptography-upgrade');
  const topics = [{ ...topic, entries: [entry] }];
  const posts = Array.from({ length: 21 }, (_, index) => ({
    id: 9001 + index, topic_id: 3338, post_number: index + 1, version: 1,
    created_at: '2026-12-07T10:00:00Z', updated_at: '2026-12-07T10:00:00Z',
  }));
  const calls = [];
  const fetchDiscussion = (length, status = 200) => async (url) => {
    calls.push(url);
    if (url === 'https://delvingbitcoin.org/t/3338.json') {
      return Response.json({ id: 3338, title: 'Featured discussion', post_stream: {
        stream: posts.slice(0, length).map((post) => post.id), posts: posts.slice(0, 20),
      } });
    }
    assert.equal(url, 'https://delvingbitcoin.org/t/3338/posts.json?post_ids%5B%5D=9021');
    return Response.json({ post_stream: { posts: [posts[20]] } }, { status });
  };
  const options = { provenance: 'synthetic' };
  const baseline = await collectSourceSnapshot(topics, { ...options, checkedAt: times[0], fetchImpl: fetchDiscussion(20) });
  assert.equal(calls.length, 1);
  const next = await collectSourceSnapshot(topics, { ...options, checkedAt: times[1], previous: baseline, fetchImpl: fetchDiscussion(21) });
  assert.equal(calls.length, 3);
  assert.deepEqual(upgrade(next).events.slice(0, 20), upgrade(baseline).events);
  assert.deepEqual(upgrade(next).newEventIds, ['discourse:delvingbitcoin.org:post:9021:created']);
  assert.equal(upgrade(next).lastGoodAt, times[1]);
  const html = buildTopicPreviews(topics, { title: 'Bitcoin Watch' }, next)[`topics/${topic.id}/index.html`];
  assert.match(html, /Partial discussion window: 20 of 21 known posts returned/);
  assert.match(html, /https:\/\/delvingbitcoin.org\/t\/3338\/21/);

  const replay = await collectSourceSnapshot(topics, { ...options, checkedAt: times[2], previous: next, fetchImpl: fetchDiscussion(21) });
  assert.deepEqual(upgrade(replay).events, upgrade(next).events);
  assert.deepEqual(upgrade(replay).newEventIds, []);
  const checkedAt = '2026-12-11T12:00:00.000Z';
  const failure = await collectSourceSnapshot(topics, { ...options, checkedAt, previous: replay, fetchImpl: fetchDiscussion(21, 429) });
  assert.deepEqual(upgrade(failure), { ...upgrade(replay), checkedAt, state: 'stale', error: { code: 'rate-limit' } });
});

test('timeout, rate-limit and permission failures retain last-good events while other sources recover', async (t) => {
  const { first } = await syntheticSnapshotCase();
  for (const [failure, code] of [['timeout', 'timeout'], ['rate-limit', 'rate-limit'], ['permission', 'permission-or-unavailable']]) {
    await t.test(failure, async () => {
      const failedFetch = await syntheticFetch({ failures: { 'https://delvingbitcoin.org/t/3338.json': failure } });
      const partial = await collectSourceSnapshot([topic], { config, previous: first, checkedAt: times[1], provenance: 'synthetic', limits: { timeoutMs: 20 }, ...failedFetch });
      assert.equal(upgrade(partial).state, 'stale');
      assert.equal(upgrade(partial).lastGoodAt, times[0]);
      assert.equal(upgrade(partial).checkedAt, times[1]);
      assert.equal(upgrade(partial).error.code, code);
      assert.deepEqual(upgrade(partial).events, upgrade(first).events);
      assert.deepEqual(upgrade(partial).newEventIds, []);
      assert.equal(reveal(partial).state, 'ok');
      assert.equal(reveal(partial).lastGoodAt, times[1]);
      assert.equal(failedFetch.state.pending, 0, 'Aborted request must settle');
      const recovery = await collectSourceSnapshot([topic], { config, previous: partial, checkedAt: times[2], provenance: 'synthetic', ...(await syntheticFetch({ edited: true })) });
      assert.equal(upgrade(recovery).state, 'ok');
      assert.equal(upgrade(recovery).lastGoodAt, times[2]);
      assert.equal(upgrade(recovery).error, null);
      assert.equal(upgrade(recovery).events.length, 3);
      assert.deepEqual(upgrade(recovery).events.slice(0, 2), upgrade(first).events);
      assert.deepEqual(upgrade(recovery).newEventIds, ['discourse:delvingbitcoin.org:post:9001:revision:2']);
    });
  }
});

test('a first failed check has no last-good date and cannot become an empty successful source', async () => {
  const result = await collectSourceSnapshot([topic], { config, checkedAt: times[0], provenance: 'synthetic', ...(await syntheticFetch({ failures: { 'https://delvingbitcoin.org/t/3338.json': 'permission' } })) });
  assert.equal(upgrade(result).state, 'unavailable');
  assert.equal(upgrade(result).lastGoodAt, null);
  assert.deepEqual(upgrade(result).events, []);
  assert.equal(reveal(result).state, 'ok');
});

test('URL/importer corrections and draft removal never attach unrelated last-good observations', async () => {
  const { first } = await syntheticSnapshotCase();
  const changed = structuredClone(topic);
  changed.entries[0].url = 'https://delvingbitcoin.org/t/corrected/3338';
  changed.entries[1].status = 'draft';
  const result = await collectSourceSnapshot([changed], { config, previous: first, checkedAt: times[1], provenance: 'synthetic', ...(await syntheticFetch({ failures: { 'https://delvingbitcoin.org/t/3338.json': 'permission' } })) });
  assert.equal(upgrade(result).state, 'unavailable');
  assert.equal(upgrade(result).lastGoodAt, null);
  assert.equal(result.records.some((record) => record.entryId === 'commit-reveal'), false);
  assert.equal(seedMarkdown, await fs.readFile(join(repo, 'content/topics/post-quantum-security.md'), 'utf8'));
  const correctedSuccess = await collectSourceSnapshot([changed], { config, previous: first, checkedAt: times[1], provenance: 'synthetic', ...(await syntheticFetch()) });
  assert.deepEqual(upgrade(correctedSuccess).events, upgrade(first).events);
  assert.deepEqual(upgrade(correctedSuccess).newEventIds, []);
});

test('loss of primary Message-ID proof keeps a proven mail observation stale', async () => {
  const mailTopic = { ...topic, entries: [{ ...topic.entries[2], url: 'https://gnusha.org/pi/bitcoindev/proposal@example.org/' }] };
  const body = await fs.readFile(new URL('./fixtures/sources/mail.eml', import.meta.url), 'utf8');
  const first = await collectSourceSnapshot([mailTopic], { checkedAt: times[0], provenance: 'synthetic', fetchImpl: async () => new Response(body) });
  assert.equal(first.records[0].state, 'ok');
  const second = await collectSourceSnapshot([mailTopic], { previous: first, checkedAt: times[1], provenance: 'synthetic', fetchImpl: async () => new Response(body.replace('Message-ID:', 'X-Message-ID:')) });
  assert.equal(second.records[0].state, 'stale');
  assert.equal(second.records[0].error.code, 'unverified');
  assert.deepEqual(second.records[0].events, first.records[0].events);
  assert.equal(second.records[0].lastGoodAt, times[0]);
  const undated = await collectSourceSnapshot([mailTopic], { checkedAt: times[1], provenance: 'synthetic', fetchImpl: async () => new Response(body.replace('Date:', 'X-Date:')) });
  const html = buildTopicPreviews([mailTopic], { title: 'Bitcoin Watch' }, undated)[`topics/${topic.id}/index.html`];
  assert.match(html, /Message date unverified/);
  assert.doesNotMatch(html, /Message identity unverified/);
  const staleDate = await collectSourceSnapshot([mailTopic], { previous: first, checkedAt: times[1], provenance: 'synthetic', fetchImpl: async () => new Response(body.replace('Date:', 'X-Date:')) });
  assert.equal(staleDate.records[0].error.code, 'unverified-date');
});

test('atomic replacement exposes a complete old snapshot until rename and locks overlapping refreshes', async (t) => {
  const root = await scratch(t);
  const path = join(root, 'observations.json');
  const { first } = await syntheticSnapshotCase();
  await writeSourceSnapshot(path, first);
  const original = await fs.readFile(path, 'utf8');
  const reachedRename = deferred();
  const release = deferred();
  let held = false;
  const io = { ...fs, rename: async (...args) => { held = true; reachedRename.resolve(); await release.promise; held = false; return fs.rename(...args); } };
  const firstRun = refreshSourceSnapshot({ topics: [topic], config, snapshotPath: path, checkedAt: times[1], provenance: 'synthetic', io, ...(await syntheticFetch({ edited: true })) });
  try {
    await bounded(reachedRename.promise);
    assert.equal(held, true);
    assert.equal(await fs.readFile(path, 'utf8'), original);
    assert.deepEqual(await loadSourceSnapshot(path), first);
    await assert.rejects(refreshSourceSnapshot({ topics: [topic], snapshotPath: path }), { code: 'refresh-in-progress' });
    release.resolve();
    const result = await bounded(firstRun);
    assert.equal(upgrade(result).events.length, 3);
    assert.deepEqual(await loadSourceSnapshot(path), result);
  } finally {
    release.resolve();
    const outcomes = await Promise.allSettled([firstRun]);
    assert.equal(outcomes[0].status, 'fulfilled');
    assert.equal(held, false);
  }
  assert.deepEqual(await fs.readdir(root), ['observations.json']);
});

test('failed atomic rename preserves prior bytes, removes temporary files and lock, and permits retry', async (t) => {
  const root = await scratch(t);
  const path = join(root, 'observations.json');
  const { first } = await syntheticSnapshotCase();
  await writeSourceSnapshot(path, first);
  const original = await fs.readFile(path, 'utf8');
  const io = { ...fs, rename: async () => { throw new Error('Injected disk rename failure'); } };
  await assert.rejects(refreshSourceSnapshot({ topics: [topic], config, snapshotPath: path, checkedAt: times[1], provenance: 'synthetic', io, ...(await syntheticFetch()) }), /disk rename failure/);
  assert.equal(await fs.readFile(path, 'utf8'), original);
  assert.deepEqual(await fs.readdir(root), ['observations.json']);
  await refreshSourceSnapshot({ topics: [topic], config, snapshotPath: path, checkedAt: times[1], provenance: 'synthetic', ...(await syntheticFetch({ edited: true })) });
  assert.equal(upgrade(await loadSourceSnapshot(path)).lastGoodAt, times[1]);
});

test('malformed snapshot identities, dates, URLs and coverage are rejected without overwriting evidence', async (t) => {
  const { first } = await syntheticSnapshotCase();
  for (const field of ['topicId', 'entryId']) for (const value of [undefined, null, 123]) {
    const invalid = structuredClone(first);
    invalid.records[0][field] = value;
    assert.throws(() => validateSourceSnapshot(invalid), /Invalid source snapshot/);
  }
  for (const [field, value] of [['primaryUrl', { toString: () => 'https://example.org/' }], ['primaryUrl', 'javascript:alert(1)'], ['lastGoodAt', 'unknown'], ['coverage', { kind: 'topic-window', complete: false }]]) {
    const invalid = structuredClone(first);
    invalid.records[0][field] = value;
    assert.throws(() => validateSourceSnapshot(invalid), /Invalid source snapshot/);
  }
  const invalidEvent = structuredClone(first);
  invalidEvent.records[0].events[0].primaryUrl = 'javascript:alert(1)';
  assert.throws(() => validateSourceSnapshot(invalidEvent), /Invalid source snapshot/);
  const root = await scratch(t);
  const path = join(root, 'broken.json');
  await fs.writeFile(path, '{broken');
  await assert.rejects(refreshSourceSnapshot({ topics: [topic], snapshotPath: path }), /Invalid source snapshot/);
  assert.equal(await fs.readFile(path, 'utf8'), '{broken');
  assert.deepEqual(await fs.readdir(root), ['broken.json']);
  await assert.rejects(collectSourceSnapshot([topic], { previous: first, provenance: 'live', checkedAt: times[1] }), /cannot be reused as live/);
  await assert.rejects(collectSourceSnapshot([topic], { previous: first, provenance: 'synthetic', checkedAt: '2026-12-01T12:00:00.000Z' }), /newer snapshot/);
});

test('dossier publishes factual saved activity and distinct source states while retaining original hrefs/order', async () => {
  const { partial } = await syntheticSnapshotCase();
  const html = buildTopicPreviews([topic], { title: 'Bitcoin Watch' }, partial)[`topics/${topic.id}/index.html`];
  assert.match(html, /Synthetic fixture observations for local verification\./);
  assert.match(html, /Stale source observations/);
  assert.match(html, /rate-limited/);
  assert.match(html, /Last successful check: <time datetime="2026-12-08T12:00:00.000Z"/);
  assert.match(html, /Latest attempt: <time datetime="2026-12-09T12:00:00.000Z"/);
  assert.match(html, /Message identity unverified/);
  assert.deepEqual([...html.matchAll(/<li id="([^"]+)"/g)].map((match) => match[1]), topic.entries.filter((entry) => entry.status === 'published').map((entry) => entry.id));
  assert.deepEqual([...html.matchAll(/<h3><a href="([^"]+)"/g)].map((match) => match[1]), topic.entries.filter((entry) => entry.status === 'published').map((entry) => entry.url));
  const activity = html.slice(html.indexOf('<section id="_source-activity"'));
  assert.match(activity, /2026-12-07T10:00:00.000Z/);
  assert.doesNotMatch(activity, /2026-12-09T12:00:00.000Z|2128649777311064065|gnusha/);
  assert.match(activity, /https:\/\/delvingbitcoin.org\/t\/3338\/1/);
  const escaped = structuredClone(partial);
  escaped.records[0].events[0].summary = '<script>alert(1)</script>';
  assert.match(buildTopicPreviews([topic], { title: 'Bitcoin Watch' }, escaped)[`topics/${topic.id}/index.html`], /&lt;script&gt;/);
  const without = buildTopicPreviews([topic])[`topics/${topic.id}/index.html`];
  assert.match(without, /No imported activity yet/);
  assert.match(without, /Source updates have not been checked/);
});

test('offline build replays saved snapshots deterministically; fixture build ignores even a malformed local snapshot', async (t) => {
  const root = await scratch(t);
  await copyBuildSource(root);
  const { partial } = await syntheticSnapshotCase();
  const path = join(root, 'data/source-observations.json');
  await writeSourceSnapshot(path, partial);
  await fs.writeFile(join(root, 'deny-network.mjs'), `import net from 'node:net'; net.Socket.prototype.connect=()=>{throw new Error('Unexpected TCP')}; globalThis.fetch=()=>{throw new Error('Unexpected fetch')};`);
  const build = (args = []) => spawnSync(process.execPath, ['--import', './deny-network.mjs', 'scripts/build-site.mjs', ...args], { cwd: root, encoding: 'utf8', env: {} });
  assert.equal(build().status, 0);
  const original = await outputFiles(join(root, '_site'));
  assert.match(original[`topics/${topic.id}/index.html`], /Stale source observations/);
  assert.equal(build().status, 0);
  assert.deepEqual(await outputFiles(join(root, '_site')), original);
  await fs.writeFile(path, '{malformed');
  const rejected = build();
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Invalid source snapshot/);
  assert.deepEqual(await outputFiles(join(root, '_site')), original);
  const fixture = build(['--fixture']);
  assert.equal(fixture.status, 0, fixture.stderr);
  const outputs = await outputFiles(join(root, '_site'));
  assert.doesNotMatch(outputs[`topics/${topic.id}/index.html`], /Synthetic fixture observations|Stale source observations/);
  assert.match(outputs[`topics/${topic.id}/index.html`], /No imported activity yet/);
  assert.deepEqual(Object.keys(outputs), Object.keys(original));
  const custom = join(root, 'custom-observations.json');
  await writeSourceSnapshot(custom, partial);
  assert.equal(build(['--snapshot', custom]).status, 0);
  assert.deepEqual(await outputFiles(join(root, '_site')), original);
});

test('explicit refresh CLI persists partial outcomes and returns failure without fetching plain/draft links', async (t) => {
  const root = await scratch(t);
  await copyBuildSource(root);
  await fs.copyFile(join(repo, 'scripts/refresh-sources.mjs'), join(root, 'scripts/refresh-sources.mjs'));
  await fs.writeFile(join(root, 'data/source-readers.json'), JSON.stringify(config));
  const fixture = await syntheticFetch();
  await fs.writeFile(join(root, 'fixture-fetch.mjs'), `import net from 'node:net'; net.Socket.prototype.connect=()=>{throw new Error('Unexpected TCP')}; const bodies=${JSON.stringify(fixture.bodies)}; globalThis.fetch=async(url)=>{if(!Object.hasOwn(bodies,url))throw new Error('Unexpected fixture request'); return url.endsWith('/3338.json')?new Response('limited',{status:429}):new Response(bodies[url]);};`);
  const path = join(root, 'custom.json');
  const result = spawnSync(process.execPath, ['--import', './fixture-fetch.mjs', 'scripts/refresh-sources.mjs', '--snapshot', path], { cwd: root, encoding: 'utf8', env: {} });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /1 failed source/);
  assert.match(result.stdout, /build -- --snapshot PATH/);
  const saved = await loadSourceSnapshot(path);
  assert.equal(upgrade(saved).state, 'unavailable');
  assert.equal(reveal(saved).state, 'ok');
  assert.equal(saved.records.length, 10);
  assert.equal(await fs.readFile(join(root, 'content/topics/post-quantum-security.md'), 'utf8'), seedMarkdown);
  await assert.rejects(fs.stat(`${path}.lock`), { code: 'ENOENT' });
});
