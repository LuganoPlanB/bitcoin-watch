import * as fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, basename, join, resolve } from 'node:path';
import { inspectRestProject, inspectRestItems, PROJECT_REST_URL } from './project-probe.mjs';
import { publicAccount, validAccount } from './contributions.mjs';

export const PROJECT_URL = 'https://github.com/orgs/bitcoin/projects/8';
export const PROJECT_REPOSITORY_URL = 'https://api.github.com/repos/bitcoin/bitcoin';
export const PROJECT_WINDOW_URL = `${PROJECT_REST_URL}/items?per_page=20&q=repo%3Abitcoin%2Fbitcoin`;
const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const itemUrl = (value) => typeof value === 'string' && /^https:\/\/github\.com\/bitcoin\/bitcoin\/(?:issues|pull)\/[1-9]\d*$/.test(value);
const invalid = () => { throw new Error('Invalid public project snapshot; retain the file for inspection.'); };
const fingerprint = (item) => createHash('sha256').update(JSON.stringify([item.id, item.title, item.url, item.labels, item.updatedAt])).digest('hex');
const only = (value, names) => value && typeof value === 'object' && Object.keys(value).every((key) => names.includes(key));

export function validateProjectSnapshot(snapshot) {
  if (!only(snapshot, ['version','projectUrl','provenance','checkedAt','lastGoodAt','board','items','events','coverage','error','state']) || snapshot?.version !== 1 || snapshot.projectUrl !== PROJECT_URL || !['live','synthetic'].includes(snapshot.provenance) || !iso(snapshot.checkedAt)
    || !['ok','stale','unavailable'].includes(snapshot.state) || !Array.isArray(snapshot.items) || snapshot.items.length > 20 || !Array.isArray(snapshot.events) || snapshot.events.length > 200) invalid();
  if (snapshot.state === 'unavailable') {
    if (snapshot.lastGoodAt !== null || snapshot.board !== null || snapshot.items.length || snapshot.events.length || snapshot.coverage !== null) invalid();
  } else {
    if (!iso(snapshot.lastGoodAt) || snapshot.lastGoodAt > snapshot.checkedAt || !only(snapshot.board,['public','number','title']) || snapshot.board?.public !== true || snapshot.board.number !== 8 || typeof snapshot.board.title !== 'string'
      || !only(snapshot.coverage,['limit','returned','hasNextPage']) || snapshot.coverage?.limit !== 20 || snapshot.coverage.returned !== snapshot.items.length || typeof snapshot.coverage.hasNextPage !== 'boolean') invalid();
    if (snapshot.state === 'ok' && snapshot.lastGoodAt !== snapshot.checkedAt) invalid();
  }
  if (snapshot.state !== 'ok' && !['permission-or-unavailable','rate-limit','network','timeout','response-limit','invalid-data','http'].includes(snapshot.error)) invalid();
  if (snapshot.state === 'ok' && snapshot.error !== null) invalid();
  const ids = new Set();
  for (const item of snapshot.items) {
    if (!only(item,['id','title','url','repository','repositoryPublic','labels','updatedAt','author','openedAt']) || typeof item.id !== 'string' || !/^\d+$/.test(item.id) || ids.has(item.id) || !itemUrl(item.url) || item.repository !== 'bitcoin/bitcoin' || item.repositoryPublic !== true || typeof item.title !== 'string'
      || !Array.isArray(item.labels) || item.labels.length > 20 || !item.labels.every((label) => typeof label === 'string') || !iso(item.updatedAt)) invalid();
    if (item.author !== undefined && (!validAccount(item.author) || !item.author.id)) invalid();
    if (item.openedAt !== undefined && !iso(item.openedAt)) invalid();
    ids.add(item.id);
  }
  const eventIds = new Set();
  for (const event of snapshot.events) {
    if (!only(event,['id','kind','title','url','observedAt','upstreamUpdatedAt','changes','labels']) || !/^\d+:[a-f0-9]{64}$/.test(event.id) || eventIds.has(event.id) || !itemUrl(event.url) || typeof event.title !== 'string' || !iso(event.observedAt) || event.observedAt > snapshot.checkedAt
      || !iso(event.upstreamUpdatedAt) || !['first-observed','change-observed'].includes(event.kind) || !Array.isArray(event.changes) || !event.changes.every((name) => ['Title','Labels','Source link','Upstream item timestamp'].includes(name))) invalid();
    if (event.labels !== undefined && (!Array.isArray(event.labels) || event.labels.length > 20 || !event.labels.every((label) => typeof label === 'string'))) invalid();
    eventIds.add(event.id);
  }
  return snapshot;
}

export async function loadProjectSnapshot(path = 'data/projects.json', io = fs) {
  let text;
  try { text = await io.readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let snapshot;
  try { snapshot = JSON.parse(text); } catch { invalid(); }
  return validateProjectSnapshot(snapshot);
}

async function request(url, fetchImpl, { timeoutMs, maxBytes }) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(Object.assign(new Error('Project deadline'), { code: 'timeout' })); }, timeoutMs); });
  const operation = async () => {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'error', credentials: 'omit', signal: controller.signal, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' } });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new Error('Project request failed'), { code: response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') ? 'rate-limit' : [401,403,404].includes(response.status) ? 'permission-or-unavailable' : 'http' });
    }
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel().catch(() => {}); throw Object.assign(new Error('Project size limit'), { code: 'response-limit' }); }
    const reader = response.body?.getReader();
    if (!reader) throw Object.assign(new Error('Project body missing'), { code: 'invalid-data' });
    const chunks = []; let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) { controller.abort(); await reader.cancel().catch(() => {}); throw Object.assign(new Error('Project size limit'), { code: 'response-limit' }); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Project JSON invalid'), { code: 'invalid-data' }); }
    return { body, hasNextPage: /rel="next"/.test(response.headers.get('link') ?? '') };
  };
  try { return await Promise.race([operation(), deadline]); }
  finally { clearTimeout(timer); }
}

async function enrichAuthors(items, previous, fetchImpl, limits) {
  const known = new Map((previous?.items ?? []).filter((item) => item.author?.name).map(({ author }) => [author.id, author]));
  for (const { author } of items) if (author?.name) known.set(author.id, author);
  const authors = new Map(items.filter((item) => item.author).map(({ author }) => [author.id, author]));
  const lookup = [...authors.values()].filter((author) => !known.has(author.id)).slice(0, 4);
  await Promise.allSettled(lookup.map(async (author) => {
    const url = `https://api.github.com/users/${encodeURIComponent(author.handle)}`;
    const { body } = await request(url, fetchImpl, { ...limits, timeoutMs: Math.min(limits.timeoutMs, 2000) });
    const profile = publicAccount(body?.login, body?.name, body?.id);
    if (profile?.id === author.id && profile.name) known.set(author.id, profile);
  }));
  // Profiles are optional public display labels. Source-authored item counts survive lookup failure.
  for (const { author } of items) {
    if (author && !author.name && known.has(author.id)) author.name = known.get(author.id).name;
  }
}

/** Fixed public board and repository allowlist. No credentials or pagination. */
export async function collectProjectSnapshot({ previous = null, checkedAt = new Date().toISOString(), provenance = 'live', fetchImpl = fetch, limits = {} } = {}) {
  const bounded = { timeoutMs: 10000, maxBytes: 1048576, ...limits };
  if (!iso(checkedAt) || !['live','synthetic'].includes(provenance) || !Number.isSafeInteger(bounded.timeoutMs) || bounded.timeoutMs < 1 || bounded.timeoutMs > 10000 || !Number.isSafeInteger(bounded.maxBytes) || bounded.maxBytes < 1 || bounded.maxBytes > 1048576) throw new Error('Invalid project collection options');
  if (previous) { validateProjectSnapshot(previous); if (previous.provenance !== provenance || previous.checkedAt > checkedAt) throw new Error('Cannot reuse a different project provenance or a newer observation'); }
  const base = { version: 1, projectUrl: PROJECT_URL, provenance, checkedAt, lastGoodAt: null, board: null, items: [], events: [], coverage: null, error: null };
  try {
    const metadata = await request(PROJECT_REST_URL, fetchImpl, bounded);
    const project = inspectRestProject({ status: 200, body: metadata.body });
    if (project.public !== true) throw Object.assign(new Error('Public board unverified'), { code: 'permission-or-unavailable' });
    const repository = await request(PROJECT_REPOSITORY_URL, fetchImpl, bounded);
    if (repository.body?.private !== false || repository.body?.full_name !== 'bitcoin/bitcoin') throw Object.assign(new Error('Public repository unverified'), { code: 'permission-or-unavailable' });
    const response = await request(PROJECT_WINDOW_URL, fetchImpl, bounded);
    if (!Array.isArray(response.body) || response.body.length > 20) throw Object.assign(new Error('Project window invalid'), { code: 'invalid-data' });
    const items = response.body.map((raw) => {
      const proof = inspectRestItems({ status: 200, body: [raw], projectPublic: true, repositoryPublic: true, hasNextPage: response.hasNextPage });
      if (!proof.linkedItem || !Number.isFinite(Date.parse(proof.linkedItem.updatedAt))) throw Object.assign(new Error('Public Core item unverified'), { code: 'invalid-data' });
      const { user, created_at: opened } = raw.content;
      const author = publicAccount(user?.login, user?.name, user?.id);
      return { ...proof.linkedItem, labels: [...proof.linkedItem.labels].sort(), updatedAt: new Date(proof.linkedItem.updatedAt).toISOString(),
        ...(author?.id ? { author } : {}),
        ...(typeof opened === 'string' && Number.isFinite(Date.parse(opened)) ? { openedAt: new Date(opened).toISOString() } : {}) };
    });
    await enrichAuthors(items, previous, fetchImpl, bounded);
    const events = [...(previous?.events ?? [])];
    for (const item of items) {
      const historical = [...events].reverse().find((event) => event.id.startsWith(`${item.id}:`));
      const prior = previous?.items.find((value) => value.id === item.id) ?? (historical ? { ...historical, id: item.id, updatedAt: historical.upstreamUpdatedAt, labels: historical.labels ?? item.labels } : null);
      if (prior && fingerprint(prior) === fingerprint(item)) continue;
      const eventId = `${item.id}:${createHash('sha256').update(`${fingerprint(item)}:${checkedAt}`).digest('hex')}`;
      const changes = prior ? [['title','Title'],['labels','Labels'],['url','Source link'],['updatedAt','Upstream item timestamp']].filter(([key]) => JSON.stringify(prior[key]) !== JSON.stringify(item[key])).map(([,label]) => label) : [];
      events.push({ id: eventId, kind: prior ? 'change-observed' : 'first-observed', title: item.title, url: item.url, labels: item.labels, observedAt: checkedAt, upstreamUpdatedAt: item.updatedAt, changes });
    }
    return validateProjectSnapshot({ ...base, state: 'ok', lastGoodAt: checkedAt, board: { public: true, number: 8, title: project.title }, items, events: events.slice(-200), coverage: { limit: 20, returned: items.length, hasNextPage: response.hasNextPage } });
  } catch (error) {
    const code = ['permission-or-unavailable','rate-limit','timeout','response-limit','invalid-data','http'].includes(error.code) ? error.code : 'network';
    return validateProjectSnapshot({ ...(previous?.lastGoodAt ? previous : base), checkedAt, state: previous?.lastGoodAt ? 'stale' : 'unavailable', error: code });
  }
}

export async function refreshProjectSnapshot({ snapshotPath = 'data/projects.json', io = fs, ...options } = {}) {
  const path = resolve(snapshotPath);
  await io.mkdir(dirname(path), { recursive: true });
  const lockPath = `${path}.lock`;
  const lock = await io.open(lockPath, 'wx');
  const temporary = join(dirname(path), `${basename(path)}.tmp-${randomUUID()}`);
  let handle;
  try {
    const previous = await loadProjectSnapshot(path, io);
    const snapshot = await collectProjectSnapshot({ ...options, previous });
    handle = await io.open(temporary, 'wx', 0o644);
    await handle.writeFile(`${JSON.stringify(snapshot, null, 2)}\n`);
    await handle.sync(); await handle.close(); handle = null;
    await io.rename(temporary, path);
    return snapshot;
  } finally { await handle?.close(); await io.rm(temporary, { force: true }); await lock.close(); await io.rm(lockPath); }
}
