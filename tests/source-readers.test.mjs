import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mergeSourceEvents, parseMailHeaders, readSource, SOURCE_LIMITS } from '../scripts/lib/source-readers.mjs';
import { readTopicSources } from '../scripts/lib/topic-sources.mjs';
import { parseTopicMarkdown } from '../scripts/lib/topics.mjs';

const fixture = (name) => readFile(new URL(`./fixtures/sources/${name}`, import.meta.url), 'utf8');
const checkedAt = '2026-12-08T12:00:00.000Z';
const later = '2026-12-09T12:00:00.000Z';
const entry = (importer, url, id = 'source') => ({ id, importer, url, status: 'published', title: 'Curated title', notes: ['Authored note'] });
const discussion = entry('discourse', 'https://delvingbitcoin.org/t/design-for-a-bitcoin-cryptography-upgrade/3338');
const primaryMail = entry('mail', 'https://gnusha.org/pi/bitcoindev/proposal@example.org/');
const sameAlias = 'https://gnusha.org/pi/bitcoin-dev/proposal@example.org/';
const distinctAlias = 'https://gnusha.org/pi/bitcoindev/different@example.org/';

function transport(routes) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.headers.Cookie, undefined);
      assert.ok(Object.hasOwn(routes, url), `Unexpected fetch: ${url}`);
      const body = routes[url];
      return typeof body === 'function' ? body(options) : new Response(body);
    },
  };
}

test('Delving fixture replay adds one stable edit event and keeps upstream creation times', async () => {
  const original = transport({ 'https://delvingbitcoin.org/t/3338.json': await fixture('delving-topic.json') });
  const first = await readSource(discussion, { ...original, checkedAt });
  assert.equal(first.upstreamId, 'discourse:delvingbitcoin.org:topic:3338');
  assert.equal(first.primaryUrl, discussion.url);
  assert.deepEqual(first.events.map((event) => [event.id, event.eventTime]), [
    ['discourse:delvingbitcoin.org:post:9001:created', '2026-12-07T10:00:00.000Z'],
    ['discourse:delvingbitcoin.org:post:9002:created', '2026-12-07T11:00:00.000Z'],
  ]);
  const editedTransport = transport({ 'https://delvingbitcoin.org/t/3338.json': await fixture('delving-edited.json') });
  const edited = mergeSourceEvents(first, await readSource(discussion, { ...editedTransport, checkedAt: later }));
  const replay = mergeSourceEvents(edited, await readSource(discussion, { ...editedTransport, checkedAt: later }));
  assert.deepEqual(replay, edited);
  assert.equal(edited.events.length, 3);
  assert.equal(edited.checkedAt, later);
  assert.deepEqual(edited.events[2], {
    id: 'discourse:delvingbitcoin.org:post:9001:revision:2', upstreamId: 'discourse:delvingbitcoin.org:post:9001',
    kind: 'post-edited', eventTime: '2026-12-08T09:30:00.000Z', primaryUrl: 'https://delvingbitcoin.org/t/3338/1', summary: 'Post 1 edited (revision 2)',
  });
  assert.equal(first.coverage.complete, true);
  assert.equal(edited.coverage.deletionsObserved, false);
  assert.equal(edited.coverage.totalKnown, 1);
  assert.equal(edited.coverage.returned, 1);
  assert.equal(original.calls.length, 1);
  const drift = structuredClone(edited);
  drift.events[2].eventTime = '2026-12-09T10:00:00.000Z';
  assert.deepEqual(mergeSourceEvents(edited, drift).events, edited.events, 'A stable revision keeps its first upstream event time');
});

test('Delving requests at most twenty recent post IDs even when the opening page does not overlap', async () => {
  const value = JSON.parse(await fixture('delving-topic.json'));
  const posts = Array.from({ length: 45 }, (_, index) => ({ ...value.post_stream.posts[0], id: 9001 + index, post_number: index + 1 }));
  value.post_stream.posts = posts.slice(0, 20);
  value.post_stream.stream = posts.map((post) => post.id);
  const recent = posts.slice(-20);
  const query = recent.map((post) => `post_ids%5B%5D=${post.id}`).join('&');
  const fake = transport({
    'https://delvingbitcoin.org/t/3338.json': JSON.stringify(value),
    [`https://delvingbitcoin.org/t/3338/posts.json?${query}`]: JSON.stringify({ post_stream: { posts: [...recent].reverse() } }),
  });
  const result = await readSource(discussion, { ...fake, checkedAt });
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(result.events.map((event) => event.upstreamId), recent.map((post) => `discourse:delvingbitcoin.org:post:${post.id}`));
  assert.deepEqual(result.coverage, { kind: 'topic-window', endpoint: 'https://delvingbitcoin.org/t/3338.json', requests: 2, limit: 20, returned: 20, totalKnown: 45, complete: false, deletionsObserved: false });
  const changedSource = await readSource(discussion, { ...fake, checkedAt });
  changedSource.upstreamId = 'discourse:delvingbitcoin.org:topic:2419';
  changedSource.events = [];
  assert.deepEqual(mergeSourceEvents(result, changedSource).events, []);
});

test('Delving rejects incomplete, wrong-topic, duplicate or unrequested recent posts and invalid dates', async () => {
  const value = JSON.parse(await fixture('delving-topic.json'));
  value.post_stream.stream.push(9003, 9004);
  const base = value.post_stream.posts[0];
  const third = { ...base, id: 9003, post_number: 3 };
  const fourth = { ...base, id: 9004, post_number: 4 };
  for (const posts of [[third], [third, third], [third, { ...fourth, id: 9005 }],
    [third, { ...fourth, topic_id: 2419 }], [third, { ...fourth, updated_at: 'unknown' }]]) {
    const fake = transport({
      'https://delvingbitcoin.org/t/3338.json': JSON.stringify(value),
      'https://delvingbitcoin.org/t/3338/posts.json?post_ids%5B%5D=9003&post_ids%5B%5D=9004': JSON.stringify({ post_stream: { posts } }),
    });
    await assert.rejects(readSource(discussion, { ...fake, checkedAt }), { code: 'invalid-data' });
    assert.equal(fake.calls.length, 2);
  }
});

test('Delving attributes edits to revision editors independently of the post author and counts visible diffs', async () => {
  const topic = JSON.parse(await fixture('delving-edited.json'));
  Object.assign(topic.post_stream.posts[0], { version: 3, username: 'original', name: 'Original Author', can_view_edit_history: true });
  const post = topic.post_stream.posts[0];
  const diff = '<table class="markdown"><tr><td class="--previous">One <del>old</del> line\ncommon</td><td class="--current">One <ins>new</ins> line\ncommon</td></tr><tr><td class="--previous"></td><td class="--current diff-ins">first\nsecond</td></tr></table>';
  const revision = { post_id: post.id, current_revision: 3, created_at: '2026-12-08T08:30:00Z',
    display_username: 'editor', acting_user_name: 'Actual Editor', previous_hidden: false, current_hidden: false,
    body_changes: { side_by_side_markdown: diff } };
  const url = `https://delvingbitcoin.org/posts/${post.id}/revisions/`;
  const make = (rev) => transport({
    'https://delvingbitcoin.org/t/3338.json': JSON.stringify(topic),
    [`${url}3.json`]: JSON.stringify(rev),
    [`${url}2.json`]: JSON.stringify({ ...revision, current_revision: 2, current_hidden: true }),
  });
  const observed = await readSource(discussion, { ...make(revision), checkedAt });
  assert.equal(observed.events.find(({ kind }) => kind === 'post-created').actor.handle, 'original');
  const edits = observed.events.filter(({ kind }) => kind === 'post-edited');
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].actor, { handle: 'editor', name: 'Actual Editor' });
  assert.deepEqual(edits[0].lines, { added: 3, removed: 1 });
  assert.equal(edits[0].revisionAt, '2026-12-08T08:30:00.000Z');
  assert.doesNotMatch(JSON.stringify(observed), /One old line|<table|side_by_side/);
  const denied = await readSource(discussion, { ...make({ ...revision, previous_hidden: true }), checkedAt });
  assert.equal(denied.state, 'ok');
  const unattributed = denied.events.find(({ kind }) => kind === 'post-edited');
  assert.equal(unattributed.actor, undefined);
  const enriched = mergeSourceEvents(denied, observed).events.find(({ kind }) => kind === 'post-edited');
  assert.equal(enriched.eventTime, unattributed.eventTime);
  assert.equal(enriched.revisionAt, '2026-12-08T08:30:00.000Z');
  assert.deepEqual(mergeSourceEvents(observed, denied).events, observed.events);
});

test('mail aliases merge only after raw headers prove the same exact Message-ID', async () => {
  const fake = transport({
    [`${primaryMail.url}raw`]: await fixture('mail.eml'),
    [`${sameAlias}raw`]: await fixture('mail-alias.eml'),
    [`${distinctAlias}raw`]: await fixture('mail-distinct.eml'),
  });
  const result = await readSource(primaryMail, { ...fake, checkedAt, config: { aliases: [sameAlias, distinctAlias] } });
  assert.deepEqual(result.aliases, [
    { url: sameAlias, messageId: 'proposal@example.org', state: 'verified' },
    { url: distinctAlias, messageId: 'different@example.org', state: 'distinct' },
  ]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].primaryUrl, primaryMail.url);
  assert.equal(result.upstreamId, 'mail:proposal@example.org');
  assert.equal(result.events[0].eventTime, '2026-12-07T10:00:00.000Z');
  const replay = mergeSourceEvents(result, await readSource(primaryMail, { ...fake, checkedAt: later, config: { aliases: [sameAlias] } }));
  assert.deepEqual(replay.events, result.events);
  assert.equal(replay.checkedAt, later);
});

test('subject/date, quoted body IDs, duplicate headers and missing IDs cannot verify mail aliases', async () => {
  const raw = await fixture('mail-alias.eml');
  for (const body of [
    raw.replace(/Message-Id:\n <[^>]+>\n/, ''),
    raw.replace('Message-Id:', 'Message-ID: <proposal@example.org>\nMessage-Id:'),
    raw.replace('Message-Id:\n <proposal@example.org>', 'X-Message-ID: <proposal@example.org>') + '\nMessage-ID: <proposal@example.org>\n',
    raw.replace('<proposal@example.org>', '<Proposal@example.org>'),
  ]) {
    const fake = transport({ [`${primaryMail.url}raw`]: await fixture('mail.eml'), [`${sameAlias}raw`]: body });
    const result = await readSource(primaryMail, { ...fake, checkedAt, config: { aliases: [sameAlias] } });
    assert.equal(result.aliases[0].state, 'unverified');
    assert.equal(result.aliases[0].messageId, null);
    assert.equal(result.events.length, 1);
  }
  assert.equal(parseMailHeaders('Message-ID: <a@example.org>\n\nMessage-ID: <body@example.org>').messageId, 'a@example.org');
});

test('approved Google Groups primary remains independent of the real gnusha alias candidate', async () => {
  const config = JSON.parse(await readFile(new URL('../data/source-readers.json', import.meta.url), 'utf8'));
  const candidate = config.topics['post-quantum-security']['commit-delay-reveal'].aliases[0];
  const raw = (await fixture('mail.eml')).replace('proposal@example.org', 'd7e18968-01c8-4005-bcb4-4c770e9f7f55n@googlegroups.com');
  const fake = transport({ [`${candidate}raw`]: raw });
  const primary = entry('mail', 'https://groups.google.com/g/bitcoindev/c/252W5Cz6B6o/m/cl8Ng_3SCAAJ');
  const result = await readSource(primary, { ...fake, checkedAt, config: { aliases: [candidate] } });
  assert.equal(result.primaryUrl, primary.url);
  assert.equal(result.upstreamId, null);
  assert.equal(result.state, 'unverified');
  assert.equal(result.aliases[0].state, 'unverified');
  assert.equal(result.aliases[0].messageId, 'd7e18968-01c8-4005-bcb4-4c770e9f7f55n@googlegroups.com');
  assert.deepEqual(result.events, []);
  assert.equal(result.coverage.complete, false);
  assert.deepEqual(fake.calls.map((call) => call.url), [`${candidate}raw`]);
});

test('mail with missing primary identity, invalid date or mismatched raw identity emits no event', async () => {
  for (const raw of [
    (await fixture('mail.eml')).replace('Message-ID:', 'X-Message-ID:'),
    (await fixture('mail.eml')).replace('Mon, 7 Dec 2026 10:00:00 +0000', 'unknown'),
    await fixture('mail-distinct.eml'),
  ]) {
    const fake = transport({ [`${primaryMail.url}raw`]: raw });
    const result = await readSource(primaryMail, { ...fake, checkedAt });
    assert.equal(result.state, 'unverified');
    assert.deepEqual(result.events, []);
  }
});

test('GitHub reads only an explicitly configured repository and one first page of default-branch commits', async () => {
  const endpoint = 'https://api.github.com/repos/bitcoin/bitcoin/commits?per_page=30&page=1';
  const fake = transport({ [endpoint]: () => new Response('[ ]') });
  const repository = entry('github', 'https://github.com/bitcoin/bitcoin');
  await assert.rejects(readSource(repository, { ...fake, checkedAt }), /explicit owner\/repo/);
  await assert.rejects(readSource(repository, { ...fake, checkedAt, config: { repository: 'bitcoin/bips' } }), /match the curated/);
  assert.equal(fake.calls.length, 0);
  const commits = await fixture('github-commits.json');
  const updates = transport({ [endpoint]: () => new Response(commits, { headers: { Link: '<https://api.github.com/repos/bitcoin/bitcoin/commits?page=2>; rel="next"' } }) });
  const result = await readSource(repository, { ...updates, checkedAt, config: { repository: 'Bitcoin/Bitcoin' } });
  assert.equal(updates.calls.length, 1);
  assert.equal(updates.calls[0].options.headers['X-GitHub-Api-Version'], '2026-03-10');
  assert.equal(result.upstreamId, 'github:bitcoin/bitcoin');
  assert.equal(result.coverage.hasNextPage, true);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.deletionsObserved, false);
  assert.equal(result.events[0].eventTime, '2026-12-07T12:00:00.000Z');
  assert.equal(result.events[0].kind, 'repository-commit');
  assert.equal(result.events[0].primaryUrl, 'https://github.com/bitcoin/bitcoin/commit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.deepEqual(mergeSourceEvents(result, await readSource(repository, { ...updates, checkedAt: later, config: { repository: 'bitcoin/bitcoin' } })).events, result.events);
  const updated = transport({ [endpoint]: await fixture('github-updated.json') });
  const next = mergeSourceEvents(result, await readSource(repository, { ...updated, checkedAt: later, config: { repository: 'bitcoin/bitcoin' } }));
  assert.equal(next.events.length, 2);
  assert.equal(next.events[0].eventTime, result.events[0].eventTime);
  assert.equal(next.events[1].eventTime, '2026-12-08T10:00:00.000Z');
  assert.deepEqual(mergeSourceEvents(next, await readSource(repository, { ...updated, checkedAt: later, config: { repository: 'bitcoin/bitcoin' } })).events, next.events);
});

test('plain URLs, X posts, unknown importer hints and draft sources never fetch', async () => {
  const fake = transport({});
  for (const source of [entry(null, 'https://example.org/a'), entry(null, 'https://x.com/tdryja/status/2128487425580105850'), entry('other', 'https://example.org/b')]) {
    const result = await readSource(source, { ...fake, checkedAt });
    assert.equal(result.state, 'link');
    assert.equal(result.coverage.requests, 0);
    assert.deepEqual(result.events, []);
    assert.equal(result.primaryUrl, source.url);
  }
  assert.equal(await readSource({ ...discussion, status: 'draft' }, { ...fake, checkedAt }), null);
  assert.equal(fake.calls.length, 0);
});

test('collection and replay preserve Markdown bytes, stable IDs, notes and curator order', async () => {
  const path = new URL('../content/topics/post-quantum-security.md', import.meta.url);
  const markdown = await readFile(path, 'utf8');
  const topic = parseTopicMarkdown(markdown);
  const before = structuredClone(topic);
  const config = JSON.parse(await readFile(new URL('../data/source-readers.json', import.meta.url), 'utf8'));
  const candidate = config.topics[topic.id]['commit-delay-reveal'].aliases[0];
  const secondTopic = JSON.parse(await fixture('delving-topic.json'));
  secondTopic.id = 2419;
  secondTopic.post_stream.posts.forEach((post) => { post.topic_id = 2419; post.id += 100; });
  secondTopic.post_stream.stream = secondTopic.post_stream.posts.map((post) => post.id);
  const fake = transport({
    'https://delvingbitcoin.org/t/3338.json': await fixture('delving-topic.json'),
    'https://delvingbitcoin.org/t/2419.json': JSON.stringify(secondTopic),
    'https://delvingbitcoin.org/t/3099.json': JSON.stringify({ id: 3099, title: 'Post Quantum Recovery Framework', post_stream: { posts: [], stream: [] } }),
    'https://api.github.com/repos/fireblocks-labs/pqb/commits?per_page=30&page=1': await fixture('github-commits.json'),
    'https://api.github.com/repos/espressosystems/pqsb/commits?per_page=30&page=1': await fixture('github-commits.json'),
    [`${candidate}raw`]: (await fixture('mail.eml')).replace('proposal@example.org', 'd7e18968-01c8-4005-bcb4-4c770e9f7f55n@googlegroups.com'),
  });
  const first = await readTopicSources([topic], { ...fake, config, checkedAt });
  const replay = await readTopicSources([topic], { ...fake, config, checkedAt: later, previous: first });
  assert.deepEqual(replay.map((source) => source.events), first.map((source) => source.events));
  assert.deepEqual(topic, before);
  assert.equal(await readFile(path, 'utf8'), markdown);
  assert.deepEqual(replay.map((source) => source.entryId), ['cryptography-upgrade', 'commit-reveal', 'commit-delay-reveal', 'tadge-dryja-post', 'fireblocks-pqb-announcement', 'fireblocks-pqb-repository', 'espresso-pqsb', 'espresso-pqsb-repository', 'espresso-pqsb-explorer', 'pqc-rocks']);
  assert.ok(replay.every((source) => !Object.hasOwn(source, 'notes')));
  topic.entries.reverse();
  topic.entries.find((source) => source.id === 'cryptography-upgrade').notes = ['New editorial note'];
  const reordered = await readTopicSources([topic], { ...fake, config, checkedAt: later, previous: first });
  assert.deepEqual(reordered.map((source) => source.entryId), ['pqc-rocks', 'espresso-pqsb-explorer', 'espresso-pqsb-repository', 'espresso-pqsb', 'fireblocks-pqb-repository', 'fireblocks-pqb-announcement', 'tadge-dryja-post', 'commit-delay-reveal', 'commit-reveal', 'cryptography-upgrade']);
  assert.deepEqual(reordered.find((source) => source.entryId === 'cryptography-upgrade').events, first[0].events);
  assert.deepEqual(topic.entries.find((source) => source.id === 'cryptography-upgrade').notes, ['New editorial note']);
});

test('invalid upstream identities and JSON cannot become successful observations', async () => {
  const value = JSON.parse(await fixture('delving-topic.json'));
  for (const body of ['not json', JSON.stringify({ ...value, id: 2419 }), JSON.stringify({ ...value, post_stream: { stream: [9001], posts: [{ ...value.post_stream.posts[0], version: null }] } })]) {
    const fake = transport({ 'https://delvingbitcoin.org/t/3338.json': body });
    await assert.rejects(readSource(discussion, { ...fake, checkedAt }), { code: 'invalid-data' });
  }
  const badMail = entry('mail', 'https://gnusha.org/pi/bitcoindev/proposal@example.org/');
  await assert.rejects(readSource(badMail, { checkedAt, config: { aliases: Array(4).fill(sameAlias) } }), /Too many mail aliases/);
  await assert.rejects(readSource({ ...discussion, url: 'https://elsewhere.org/t/3338' }, { checkedAt }), /only a Delving topic/);
  await assert.rejects(readSource(discussion, { checkedAt, limits: { timeoutMs: 10_001 } }), /Invalid source limit/);
  await assert.rejects(readSource(discussion, { checkedAt, limits: { unknown: 1 } }), /Invalid source limit/);
  await assert.rejects(readSource(discussion, { checkedAt: '2026-12-08 12:00:00' }), /invalid upstream timestamp/);
});

test('response byte cap covers streamed bodies and cancels oversized responses', async () => {
  let cancelled = false;
  let signal;
  const fetchImpl = async (_url, options) => {
    signal = options.signal;
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('123456')); controller.enqueue(new TextEncoder().encode('789012')); },
      cancel() { cancelled = true; },
    }));
  };
  await assert.rejects(readSource(discussion, { fetchImpl, checkedAt, limits: { maxBytes: 10 } }), { code: 'response-limit' });
  assert.equal(cancelled, true);
  assert.equal(signal.aborted, true);
  assert.equal(SOURCE_LIMITS.maxBytes, 1_048_576);
});

test('abort teardown rejection cannot mask an oversized response as a network failure', async () => {
  let aborted = false;
  const fetchImpl = async (_url, options) => new Response(new ReadableStream({
    start(controller) {
      options.signal.addEventListener('abort', () => { aborted = true; controller.error(new Error('Already aborted')); }, { once: true });
      controller.enqueue(new TextEncoder().encode('12345678901'));
    },
  }));
  await assert.rejects(readSource(discussion, { fetchImpl, checkedAt, limits: { maxBytes: 10 } }), { code: 'response-limit' });
  assert.equal(aborted, true);
});

test('deadline aborts a pending request and a pending body without leaving held work', async () => {
  for (const phase of ['headers', 'body']) {
    let settled = false;
    const fetchImpl = (_url, options) => {
      if (phase === 'headers') return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => { settled = true; reject(new Error('Aborted')); }, { once: true });
      });
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) { options.signal.addEventListener('abort', () => { settled = true; controller.error(new Error('Aborted')); }, { once: true }); },
      })));
    };
    await assert.rejects(readSource(discussion, { fetchImpl, checkedAt, limits: { timeoutMs: 20 } }), { code: 'timeout' });
    assert.equal(settled, true, `${phase} operation must settle after abort`);
  }
});

test('HTTP failures remain typed errors rather than empty successful source data', async () => {
  for (const [status, code, headers] of [
    [429, 'rate-limit', {}], [403, 'rate-limit', { 'x-ratelimit-remaining': '0' }],
    [403, 'permission-or-unavailable', {}], [404, 'permission-or-unavailable', {}], [503, 'http', {}],
  ]) {
    const fake = transport({ 'https://delvingbitcoin.org/t/3338.json': () => new Response('unavailable', { status, headers }) });
    await assert.rejects(readSource(discussion, { ...fake, checkedAt }), { code });
  }
});
