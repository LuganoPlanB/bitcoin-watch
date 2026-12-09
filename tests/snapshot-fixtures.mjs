import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseTopicMarkdown } from '../scripts/lib/topics.mjs';
import { collectSourceSnapshot } from '../scripts/lib/source-snapshot.mjs';

export const times = ['2026-12-08T12:00:00.000Z', '2026-12-09T12:00:00.000Z', '2026-12-10T12:00:00.000Z'];
export const seedMarkdown = await readFile(new URL('../content/topics/post-quantum-security.md', import.meta.url), 'utf8');
export const topic = parseTopicMarkdown(seedMarkdown);
export const config = JSON.parse(await readFile(new URL('../data/source-readers.json', import.meta.url), 'utf8'));
const fixture = (name) => readFile(new URL(`./fixtures/sources/${name}`, import.meta.url), 'utf8');

export async function syntheticFetch({ failures = {}, edited = false } = {}) {
  const first = await fixture(edited ? 'delving-edited.json' : 'delving-topic.json');
  const second = JSON.parse(await fixture('delving-topic.json'));
  second.id = 2419;
  second.post_stream.posts.forEach((post) => { post.topic_id = 2419; post.id += 100; });
  second.post_stream.stream = second.post_stream.posts.map((post) => post.id);
  const recovery = { id: 3099, title: 'Post Quantum Recovery Framework', post_stream: { posts: [], stream: [] } };
  const candidate = config.topics[topic.id]['commit-delay-reveal'].aliases[0];
  const bodies = {
    'https://delvingbitcoin.org/t/3338.json': first,
    'https://delvingbitcoin.org/t/2419.json': JSON.stringify(second),
    'https://delvingbitcoin.org/t/3099.json': JSON.stringify(recovery),
    'https://api.github.com/repos/fireblocks-labs/pqb/commits?per_page=30&page=1': await fixture('github-commits.json'),
    'https://api.github.com/repos/espressosystems/pqsb/commits?per_page=30&page=1': await fixture('github-commits.json'),
    [`${candidate}raw`]: (await fixture('mail.eml')).replace('proposal@example.org', 'd7e18968-01c8-4005-bcb4-4c770e9f7f55n@googlegroups.com'),
  };
  const calls = [];
  const state = { pending: 0 };
  return {
    bodies, calls, state,
    fetchImpl: async (url, options) => {
      calls.push(url);
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.credentials, 'omit');
      assert.ok(Object.hasOwn(bodies, url), `Unexpected fixture request: ${url}`);
      if (failures[url] === 'timeout') return new Promise((resolve, reject) => {
        state.pending++;
        options.signal.addEventListener('abort', () => { state.pending--; reject(new Error('Fixture abort')); }, { once: true });
      });
      if (failures[url] === 'rate-limit') return new Response('rate limited', { status: 429 });
      if (failures[url] === 'permission') return new Response('restricted', { status: 403 });
      return new Response(bodies[url]);
    },
  };
}

export async function syntheticSnapshotCase() {
  const initialFetch = await syntheticFetch();
  const first = await collectSourceSnapshot([topic], { config, checkedAt: times[0], provenance: 'synthetic', fetchImpl: initialFetch.fetchImpl });
  const partialFetch = await syntheticFetch({ failures: { 'https://delvingbitcoin.org/t/3338.json': 'rate-limit' } });
  const partial = await collectSourceSnapshot([topic], { config, previous: first, checkedAt: times[1], provenance: 'synthetic', fetchImpl: partialFetch.fetchImpl });
  return { first, partial };
}
