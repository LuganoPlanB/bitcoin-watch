import * as filesystem from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { mergeSourceEvents, readSource, SourceReadError } from './source-readers.mjs';
import { validAccount, validLineCounts } from './contributions.mjs';

const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const states = ['ok', 'stale', 'unavailable', 'unverified', 'link'];
const iso = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const url = (value) => {
  if (typeof value !== 'string') return false;
  try { const parsed = new URL(value); return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password; }
  catch { return false; }
};
const invalid = () => { throw new Error('Invalid source snapshot; retain the file for inspection before retrying.'); };

/** Validate saved public observations before a refresh or an offline build consumes them. */
export function validateSourceSnapshot(snapshot) {
  if (snapshot?.version !== 1 || !['live', 'synthetic'].includes(snapshot.provenance) || !iso(snapshot.checkedAt) || !Array.isArray(snapshot.records)) invalid();
  const keys = new Set();
  for (const record of snapshot.records) {
    if (!record || typeof record.topicId !== 'string' || typeof record.entryId !== 'string' || !id.test(record.topicId) || !id.test(record.entryId) || !url(record.primaryUrl) || !states.includes(record.state)
      || !iso(record.checkedAt) || !(record.lastGoodAt === null || iso(record.lastGoodAt))
      || !(record.upstreamId === null || typeof record.upstreamId === 'string') || !Array.isArray(record.events) || !Array.isArray(record.newEventIds)
      || !(record.importer === null || typeof record.importer === 'string') || !record.coverage || typeof record.coverage.kind !== 'string'
      || !(record.error === null || typeof record.error?.code === 'string')) invalid();
    if (['ok', 'stale'].includes(record.state) && (!record.lastGoodAt || !record.upstreamId)) invalid();
    if (['link', 'unavailable', 'unverified'].includes(record.state) && (record.lastGoodAt || record.events.length)) invalid();
    const key = `${record.topicId}/${record.entryId}`;
    if (keys.has(key)) invalid();
    keys.add(key);
    const events = new Set();
    for (const event of record.events) {
      if (!event || !['id', 'upstreamId', 'kind', 'summary'].every((name) => typeof event[name] === 'string') || !iso(event.eventTime) || !url(event.primaryUrl) || events.has(event.id)) invalid();
      if (event.actor !== undefined && !validAccount(event.actor)) invalid();
      if (event.revisionAt !== undefined && (event.kind !== 'post-edited' || !iso(event.revisionAt))) invalid();
      if (event.lines !== undefined && (event.kind !== 'post-edited' || !validLineCounts(event.lines))) invalid();
      events.add(event.id);
    }
    if (record.newEventIds.some((eventId) => !events.has(eventId))) invalid();
    for (const name of ['returned', 'totalKnown', 'limit', 'revisionRequests']) {
      if (record.coverage[name] !== undefined && (!Number.isSafeInteger(record.coverage[name]) || record.coverage[name] < 0)) invalid();
    }
    if (record.coverage.kind === 'topic-window' && (!Number.isSafeInteger(record.coverage.returned)
      || !Number.isSafeInteger(record.coverage.totalKnown) || typeof record.coverage.complete !== 'boolean')) invalid();
  }
  return snapshot;
}

export async function loadSourceSnapshot(path = 'data/source-observations.json', io = filesystem) {
  let text;
  try { text = await io.readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let snapshot;
  try { snapshot = JSON.parse(text); } catch { invalid(); }
  return validateSourceSnapshot(snapshot);
}

/** Readers see either the complete old file or the complete new file, never a partial write. */
export async function writeSourceSnapshot(path, snapshot, io = filesystem) {
  validateSourceSnapshot(snapshot);
  const temporary = join(dirname(path), `${basename(path)}.tmp-${randomUUID()}`);
  let handle;
  try {
    handle = await io.open(temporary, 'wx', 0o644);
    await handle.writeFile(`${JSON.stringify(snapshot, null, 2)}\n`);
    await handle.sync();
    await handle.close();
    handle = null;
    await io.rename(temporary, path);
  } finally {
    await handle?.close();
    await io.rm(temporary, { force: true });
  }
}

/** Compute independent source outcomes. Failed/unproven checks cannot refresh last-good data. */
export async function collectSourceSnapshot(topics, { previous = null, config = {}, checkedAt = new Date().toISOString(), provenance = 'live', fetchImpl, limits } = {}) {
  if (!iso(checkedAt)) throw new Error('Collection checkedAt must be an ISO UTC timestamp.');
  if (!['live', 'synthetic'].includes(provenance)) throw new Error('Unknown source observation provenance.');
  if (previous) {
    validateSourceSnapshot(previous);
    if (previous.provenance !== provenance) throw new Error('Synthetic observations cannot be reused as live source history. Use a separate snapshot.');
    if (checkedAt < previous.checkedAt) throw new Error('A refresh cannot replace a newer snapshot with an older check time.');
  }
  const records = [];
  for (const topic of topics) for (const entry of topic.entries.filter((source) => source.status === 'published')) {
    const prior = previous?.records.find((record) => record.topicId === topic.id && record.entryId === entry.id);
    const reusable = prior?.lastGoodAt && prior.primaryUrl === entry.url && prior.importer === entry.importer ? prior : null;
    const base = { topicId: topic.id, entryId: entry.id, importer: entry.importer, primaryUrl: entry.url, checkedAt,
      upstreamId: null, events: [], newEventIds: [], lastGoodAt: null, error: null, coverage: { kind: 'not-observed', complete: false } };
    try {
      const current = await readSource(entry, { config: config.topics?.[topic.id]?.[entry.id] ?? {}, checkedAt, fetchImpl, limits });
      if (current.state === 'ok') {
        const merged = mergeSourceEvents(prior, current);
        const priorIds = prior?.upstreamId === current.upstreamId ? new Set(prior.events.map((event) => event.id)) : new Set();
        records.push({ ...base, ...merged, lastGoodAt: checkedAt, newEventIds: merged.events.filter((event) => !priorIds.has(event.id)).map((event) => event.id) });
      } else if (current.state === 'unverified' && reusable) {
        records.push({ ...reusable, checkedAt, state: 'stale', newEventIds: [], error: { code: current.upstreamId ? 'unverified-date' : 'unverified' } });
      } else records.push({ ...base, ...current });
    } catch (error) {
      records.push({ ...base, ...(reusable ?? {}), checkedAt, newEventIds: [], state: reusable ? 'stale' : 'unavailable',
        error: { code: error instanceof SourceReadError ? error.code : 'collection' } });
    }
  }
  return validateSourceSnapshot({ version: 1, provenance, checkedAt, records });
}

/** Lock the full read/collect/replace transaction so overlapping runs cannot lose newer history. */
export async function refreshSourceSnapshot({ topics, config = {}, snapshotPath = 'data/source-observations.json', io = filesystem, ...options }) {
  const path = resolve(snapshotPath);
  await io.mkdir(dirname(path), { recursive: true });
  const lockPath = `${path}.lock`;
  let lock;
  try { lock = await io.open(lockPath, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new SourceReadError('refresh-in-progress', 'A source refresh lock exists. Wait for the active refresh; inspect an abandoned lock before removing it.');
    throw error;
  }
  try {
    const previous = await loadSourceSnapshot(path, io);
    const snapshot = await collectSourceSnapshot(topics, { ...options, config, previous });
    await writeSourceSnapshot(path, snapshot, io);
    return snapshot;
  } finally {
    await lock.close();
    await io.rm(lockPath);
  }
}
