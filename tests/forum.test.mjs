import assert from 'node:assert/strict';
import test from 'node:test';
import { collectForumSnapshot, validateForumSnapshot } from '../scripts/lib/forum.mjs';
import { buildForumPages } from '../scripts/lib/forum-pages.mjs';
import { forumPost, forumTransport } from './forum-fixtures.mjs';

const checkedAt = '2026-12-09T12:00:00.000Z';
const nextCheck = '2026-12-09T18:00:00.000Z';

test('Delving uses three bounded cursor pages and stops at overlap on the next refresh', async () => {
  const posts = Array.from({ length: 205 }, (_, i) => forumPost(i + 1));
  const transport = forumTransport({ posts });
  const first = await collectForumSnapshot({ ...transport, checkedAt });
  assert.deepEqual(transport.calls, ['/posts.json', '/posts.json?before=156', '/posts.json?before=106',
    '/latest.json?per_page=50', '/categories.json']);
  assert.equal(first.posts.length, 150);
  assert.equal(first.coverageSince, forumPost(56).created_at);
  assert.equal(first.lastPostId, 205);

  const update = forumTransport({ posts: [...posts, forumPost(206)] });
  const second = await collectForumSnapshot({ ...update, previous: first, checkedAt: nextCheck });
  assert.deepEqual(update.calls, ['/posts.json', '/latest.json?per_page=50']);
  assert.equal(second.posts.length, 151);
  assert.equal(second.coverageSince, first.coverageSince);
  assert.equal(second.categoriesAt, first.categoriesAt);
});

test('a capped catch-up exposes the new continuous sample and keeps earlier observed posts', async () => {
  const first = await collectForumSnapshot({ ...forumTransport(), checkedAt });
  const posts = Array.from({ length: 155 }, (_, i) => forumPost(i + 5));
  const next = await collectForumSnapshot({ ...forumTransport({ posts }), previous: first, checkedAt: nextCheck });
  assert.equal(next.posts.length, 151);
  assert.equal(next.coverageSince, forumPost(10).created_at);
});

test('post and taxonomy failures retain last-good data, stop further requests and show partial coverage', async () => {
  const first = await collectForumSnapshot({ ...forumTransport(), checkedAt });
  const failed = forumTransport({ status: 429 });
  const stale = await collectForumSnapshot({ ...failed, previous: first, checkedAt: nextCheck });
  assert.deepEqual(failed.calls, ['/posts.json']);
  assert.equal(stale.error, 'rate-limit');
  assert.equal(stale.lastGoodAt, checkedAt);
  assert.deepEqual(stale.posts, first.posts);
  assert.match(buildForumPages(stale)['forum/index.html'], /latest refresh was incomplete/i);

  const partial = forumTransport({ posts: [forumPost(2), forumPost(1)], metadataStatus: 429 });
  const saved = await collectForumSnapshot({ ...partial, previous: first, checkedAt: nextCheck });
  assert.deepEqual(partial.calls, ['/posts.json', '/latest.json?per_page=50']);
  assert.equal(saved.error, 'rate-limit');
  assert.equal(saved.lastGoodAt, nextCheck);
  assert.equal(saved.posts.length, 2);
  assert.deepEqual(saved.categories, first.categories);
});

test('Forum uses source taxonomy, counts positive reactions, merges account aliases by ID and links to source posts', async () => {
  const transport = forumTransport({ posts: [
    forumPost(1, { username: 'oldnick', reactions: [{ id: '+1', count: 1 }, { id: 'rocket', count: 45 }] }),
    forumPost(2, { username: 'newnick', name: 'Satoshi Nakamoto', reactions: [{ id: '+1', count: 2 }, { id: 'heart', count: 3 }] }),
    forumPost(3, { username: 'newnick', name: 'Satoshi Nakamoto', reactions: [{ id: 'confused', count: 10 }] }),
    forumPost(4, { post_type: 2 }),
    forumPost(5, { hidden: true }),
    forumPost(6, { topic_title: '<script>danger</script>', topic_id: 25, topic_slug: 'another-thread', user_id: 65 }),
  ] });
  const snapshot = await collectForumSnapshot({ ...transport, checkedAt });
  assert.deepEqual(snapshot.posts.map(post => post.positive), [0, 0, 5, 1]);
  assert.doesNotMatch(JSON.stringify(snapshot), /never persist|actions_summary|confused/);
  const pages = buildForumPages(snapshot);
  const topic = pages['forum/topics/24/index.html'];
  const ranked = topic.slice(topic.indexOf('Most positive reactions'), topic.indexOf('Recent observed posts'));
  assert.ok(ranked.indexOf('/24/2') < ranked.indexOf('/24/1'));
  assert.match(ranked, /https:\/\/delvingbitcoin\.org\/t\/protocol-research\/24\/2/);
  assert.doesNotMatch(ranked, /\/24\/3/);
  assert.match(topic, /href="https:\/\/delvingbitcoin\.org\/t\/protocol-research\/24"/);
  assert.match(pages['forum/categories/index.html'], /delvingbitcoin\.org\/c\/protocol-design\/7/);
  assert.match(pages['forum/tags/index.html'], /delvingbitcoin\.org\/tag\/softfork\/3/);
  const people = pages['forum/people/index.html'];
  assert.equal((people.match(/id="person-51"/g) ?? []).length, 1);
  assert.match(people, /delvingbitcoin\.org\/u\/newnick\">Satoshi Nakamoto \(@newnick\)/);
  assert.match(people, /3 in 7 days · 3 observed posts/);
  assert.match(pages['forum/index.html'], /&lt;script&gt;danger&lt;\/script&gt;/);
  assert.throws(() => validateForumSnapshot({ ...snapshot, posts: [{ ...snapshot.posts[0], raw: 'private' }] }), /Invalid Delving/);
});

test('week-over-week activity only appears when both weeks are covered', async () => {
  const posts = [
    forumPost(3, { created_at: '2026-12-08T01:00:00.000Z' }),
    forumPost(2, { created_at: '2026-12-06T01:00:00.000Z' }),
    forumPost(1, { created_at: '2026-12-01T01:00:00.000Z' }),
  ];
  const complete = await collectForumSnapshot({ ...forumTransport({ posts }), checkedAt });
  assert.match(buildForumPages(complete)['forum/index.html'], /2 replies, up from 0/);
  const partial = { ...complete, coverageSince: '2026-12-01T01:00:00.000Z' };
  const page = buildForumPages(partial)['forum/index.html'];
  assert.doesNotMatch(page, /Gaining attention/);
});
