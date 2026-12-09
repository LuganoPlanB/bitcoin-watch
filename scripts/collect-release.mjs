import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSourceSnapshot } from './lib/source-snapshot.mjs';
import { loadProjectSnapshot } from './lib/projects.mjs';
import { loadForumSnapshot } from './lib/forum.mjs';

export const observationPaths = ['data/source-observations.json', 'data/projects.json', 'data/forum.json'];

/** Refuse missing, synthetic or extended records at the public persistence boundary. */
export async function validateReleaseSnapshots(cwd = process.cwd()) {
  const sources = await loadSourceSnapshot(join(cwd, observationPaths[0]));
  const projects = await loadProjectSnapshot(join(cwd, observationPaths[1]));
  const forum = await loadForumSnapshot(join(cwd, observationPaths[2]));
  const only = (object, keys) => Object.keys(object).every(key => keys.includes(key));
  if (!sources || !projects || !forum || sources.provenance !== 'live' || projects.provenance !== 'live'
    || !only(sources, ['version', 'provenance', 'checkedAt', 'records'])
    || !sources.records.every(record => only(record, ['topicId', 'entryId', 'importer', 'primaryUrl', 'checkedAt', 'upstreamId', 'events', 'newEventIds', 'lastGoodAt', 'error', 'coverage', 'state', 'title', 'aliases'])
      && record.events.every(event => only(event, ['id', 'upstreamId', 'kind', 'eventTime', 'primaryUrl', 'summary', 'actor', 'revisionAt', 'lines']))
      && (record.error === null || only(record.error, ['code']))
      && only(record.coverage, ['kind', 'endpoint', 'requests', 'limit', 'returned', 'totalKnown', 'complete', 'reason', 'deletionsObserved', 'hasNextPage', 'revisionRequests'])
      && (record.aliases ?? []).every(alias => only(alias, ['url', 'messageId', 'state'])))) {
    throw new Error('Release requires validated live public snapshots with allowlisted fields.');
  }
  return { sources, projects, forum };
}

/** One bounded attempt per collector; credentials and raw response output never propagate. */
export async function collectRelease({ cwd = process.cwd(), run = spawnSync, now = () => new Date().toISOString() } = {}) {
  const attempts = [];
  for (const script of ['scripts/refresh-sources.mjs', 'scripts/refresh-projects.mjs', 'scripts/refresh-forum.mjs']) {
    const startedAt = now();
    const result = await run(process.execPath, [script], { cwd, env: {}, encoding: 'utf8', timeout: 60000, maxBuffer: 16384 });
    const completedAt = now();
    if (result.error || result.signal || ![0, 1].includes(result.status)) throw new Error(`Collector ${script} did not complete a bounded attempt.`);
    attempts.push({ script, startedAt, completedAt, exit: result.status });
  }
  const { sources, projects, forum } = await validateReleaseSnapshots(cwd);
  for (const [index, snapshot] of [sources, projects, forum].entries()) {
    const attempt = attempts[index];
    if (snapshot.checkedAt < attempt.startedAt || snapshot.checkedAt > attempt.completedAt) throw new Error(`Collector ${attempt.script} did not save this attempt; retain last-good files and investigate before retrying.`);
  }
  const degraded = sources.records.filter(record => ['stale', 'unavailable'].includes(record.state)).length > 0 || projects.state !== 'ok' || forum.error !== null;
  const report = { version: 1, attempts, degraded,
    sources: { checkedAt: sources.checkedAt, states: Object.fromEntries(sources.records.map(record => [`${record.topicId}/${record.entryId}`, record.state])), newEvents: sources.records.reduce((count, record) => count + record.newEventIds.length, 0) },
    projects: { checkedAt: projects.checkedAt, lastGoodAt: projects.lastGoodAt, state: projects.state, items: projects.items.length, events: projects.events.length },
    forum: { checkedAt: forum.checkedAt, lastGoodAt: forum.lastGoodAt, error: forum.error, posts: forum.posts.length } };
  await writeFile(join(cwd, 'collection-report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--validate') {
      await validateReleaseSnapshots();
      console.log('Validated three live public snapshot files.');
    } else {
      if (args.length) throw new Error('Usage: node scripts/collect-release.mjs [--validate]');
      console.log(JSON.stringify(await collectRelease()));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
