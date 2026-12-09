import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { publicAccount, validAccount } from './contributions.mjs';
import { readSourceJson, SOURCE_LIMITS, SourceReadError } from './source-readers.mjs';

import { DELVING_URL } from './delving.mjs';
export const DAY = 86_400_000;
const maxPosts = 6000;
const maxPages = 3;
const pageSize = 50;
const retentionDays = 30;
const snapshotFile = 'data/forum.json';
const errors = ['invalid-data', 'network', 'timeout', 'rate-limit', 'response-limit', 'permission-or-unavailable', 'http'];
const positiveEmoji = new Set(['+1', 'heart']);
const natural = value => Number.isSafeInteger(value) && value >= 0;
const id = value => natural(value) && value > 0;
const title = value => typeof value === 'string' && value.trim() && value.length <= 512;
const slug = value => typeof value === 'string' && /^[a-z\d][a-z\d_-]{0,199}$/i.test(value);
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const invalid = () => { throw new SourceReadError('invalid-data', 'Invalid Delving Bitcoin forum data.'); };

function fields(row, names) {
  return row && typeof row === 'object' && Object.keys(row).length === names.length
    && names.every(name => Object.hasOwn(row, name));
}
function catalogEntry(row) {
  return fields(row, ['id', 'slug', 'name']) && id(row.id) && slug(row.slug) && title(row.name);
}
function boundedRows(rows, limit, valid) {
  return Array.isArray(rows) && rows.length <= limit && rows.every(valid)
    && new Set(rows.map(row => row.id)).size === rows.length;
}

export function validateForumSnapshot(snapshot) {
  if (!fields(snapshot, ['version', 'provenance', 'checkedAt', 'lastGoodAt', 'coverageSince', 'categoriesAt',
    'lastPostId', 'error', 'posts', 'topics', 'categories'])
    || snapshot.version !== 1 || snapshot.provenance !== 'live' || !iso(snapshot.checkedAt)
    || ![snapshot.lastGoodAt, snapshot.coverageSince, snapshot.categoriesAt].every(value => value === null || iso(value) && value <= snapshot.checkedAt)
    || !natural(snapshot.lastPostId) || !(snapshot.error === null || errors.includes(snapshot.error))
    || !boundedRows(snapshot.categories, 100, catalogEntry)
    || !boundedRows(snapshot.posts, maxPosts, post => fields(post, ['id', 'topicId', 'categoryId', 'slug', 'title', 'number', 'author', 'createdAt', 'positive'])
      && [post.id, post.topicId, post.categoryId, post.number].every(id) && post.id <= snapshot.lastPostId
      && slug(post.slug) && title(post.title) && iso(post.createdAt) && post.createdAt <= snapshot.lastGoodAt
      && (post.author === null || validAccount(post.author) && id(post.author.id))
      && (post.positive === null || natural(post.positive)))
    || !boundedRows(snapshot.topics, maxPosts, topic => fields(topic, ['id', 'tags']) && id(topic.id) && boundedRows(topic.tags, 20, catalogEntry))) invalid();
  return snapshot;
}

export async function loadForumSnapshot(path = snapshotFile) {
  let text;
  try { text = await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let snapshot;
  try { snapshot = JSON.parse(text); } catch { invalid(); }
  return validateForumSnapshot(snapshot);
}

function postObservation(row) {
  if (row.hidden || row.deleted_at || row.user_deleted || row.post_type !== 1) return null;
  const author = id(row.user_id) ? publicAccount(row.username, row.name, row.user_id) : null;
  // The aggregate like action can include other emoji on Delving. Count the two explicit endorsements.
  const positive = Array.isArray(row.reactions) ? row.reactions.reduce((sum, reaction) =>
    sum + (positiveEmoji.has(reaction?.id) && natural(reaction.count) ? reaction.count : 0), 0) : null;
  return { id: row.id, topicId: row.topic_id, categoryId: row.category_id, slug: row.topic_slug,
    title: row.topic_title, number: row.post_number, author, createdAt: time(row.created_at), positive };
}

function readCatalog(row) {
  const entry = { id: row?.id, slug: row?.slug, name: row?.name };
  if (!catalogEntry(entry)) invalid();
  return entry;
}

async function observePosts(read, previous, checkedAt) {
  const postsById = new Map(previous.posts.map(post => [post.id, post]));
  const cutoff = new Date(Date.parse(checkedAt) - retentionDays * DAY).toISOString();
  let before, oldest, newest = previous.lastPostId, joined = false, exhausted = false;
  for (let page = 0; page < maxPages; page++) {
    const value = await read(before === undefined ? '/posts.json' : `/posts.json?before=${before}`);
    const rows = value?.latest_posts;
    if (!boundedRows(rows, pageSize, row => id(row?.id) && time(row.created_at) <= checkedAt
      && time(row.created_at) !== null && (before === undefined || row.id < before))) invalid();
    if (!rows.length) { exhausted = true; break; }
    before = Math.min(...rows.map(row => row.id));
    newest = Math.max(newest, ...rows.map(row => row.id));
    for (const row of rows) {
      const createdAt = time(row.created_at);
      if (!oldest || createdAt < oldest) oldest = createdAt;
      if (row.id === previous.lastPostId || previous.lastGoodAt && postsById.has(row.id)) joined = true;
      const post = postObservation(row);
      if (post) postsById.set(post.id, post);
      else postsById.delete(row.id);
    }
    if (joined || oldest <= cutoff) break;
  }
  const inWindow = [...postsById.values()].filter(post => post.createdAt >= cutoff)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const posts = inWindow.slice(0, maxPosts);
  const fetchedSince = exhausted ? cutoff : oldest ?? checkedAt;
  const coverageSince = [joined ? previous.coverageSince ?? fetchedSince : fetchedSince, cutoff,
    inWindow.length > maxPosts ? posts.at(-1).createdAt : cutoff].sort().at(-1);
  return { posts, lastGoodAt: checkedAt, lastPostId: newest, coverageSince };
}

export async function collectForumSnapshot({ previous, checkedAt = new Date().toISOString(), fetchImpl = globalThis.fetch } = {}) {
  const baseline = previous ?? { version: 1, provenance: 'live', checkedAt, lastGoodAt: null, coverageSince: null,
    categoriesAt: null, lastPostId: 0, error: null, posts: [], topics: [], categories: [] };
  validateForumSnapshot(baseline);
  if (!iso(checkedAt) || checkedAt < baseline.checkedAt) invalid();
  const read = async path => (await readSourceJson(DELVING_URL + path, { fetchImpl, limits: SOURCE_LIMITS })).value;
  let snapshot = { ...baseline, checkedAt, error: null };
  try {
    snapshot = validateForumSnapshot({ ...snapshot, ...await observePosts(read, baseline, checkedAt) });
    const retained = new Set(snapshot.posts.map(post => post.topicId));
    const topics = new Map(snapshot.topics.filter(topic => retained.has(topic.id)).map(topic => [topic.id, topic]));
    const value = await read('/latest.json?per_page=50');
    const rows = value?.topic_list?.topics;
    if (!boundedRows(rows, 50, row => id(row?.id) && Array.isArray(row.tags))) invalid();
    for (const row of rows) {
      if (retained.has(row.id)) topics.set(row.id, { id: row.id, tags: row.tags.slice(0, 20).map(readCatalog) });
    }
    snapshot = validateForumSnapshot({ ...snapshot, topics: [...topics.values()] });
    if (!snapshot.categoriesAt || Date.parse(checkedAt) - Date.parse(snapshot.categoriesAt) >= 7 * DAY) {
      const value = await read('/categories.json');
      if (!Array.isArray(value?.category_list?.categories)) invalid();
      snapshot = validateForumSnapshot({ ...snapshot, categoriesAt: checkedAt, categories: value.category_list.categories.map(readCatalog) });
    }
  } catch (error) {
    if (!(error instanceof SourceReadError)) throw error;
    snapshot.error = error.code;
  }
  return validateForumSnapshot(snapshot);
}

export async function refreshForumSnapshot({ path = snapshotFile, ...options } = {}) {
  const lockPath = path + '.lock';
  const lock = await open(lockPath, 'wx');
  const temporary = path + '.tmp-' + randomUUID();
  try {
    const previous = await loadForumSnapshot(path);
    const snapshot = await collectForumSnapshot({ ...options, previous });
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, path);
    return snapshot;
  } finally {
    await lock.close();
    await rm(temporary, { force: true });
    await rm(lockPath, { force: true });
  }
}
