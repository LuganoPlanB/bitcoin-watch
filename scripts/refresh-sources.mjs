import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopics } from './lib/topics.mjs';
import { refreshSourceSnapshot } from './lib/source-snapshot.mjs';

export async function refreshSources(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 2 || args[0] !== '--snapshot' || !args[1])) throw new Error('Usage: npm run refresh [-- --snapshot PATH]');
  const topics = await loadTopics();
  const config = JSON.parse(await readFile('data/source-readers.json', 'utf8'));
  const snapshot = await refreshSourceSnapshot({ topics, config, snapshotPath: args[1] ?? 'data/source-observations.json' });
  const failures = snapshot.records.filter((record) => ['stale', 'unavailable'].includes(record.state)).length;
  const unverified = snapshot.records.filter((record) => record.state === 'unverified').length;
  const newEvents = snapshot.records.reduce((count, record) => count + record.newEventIds.length, 0);
  console.log(`Saved source observations: ${newEvents} newly observed event(s), ${failures} failed source(s), ${unverified} unverified source(s).`);
  console.log(args.length ? `Snapshot: ${args[1]}. Build this file offline with npm run build -- --snapshot PATH (replace PATH with that path).` : 'Build the saved observations offline with npm run build.');
  console.log('A failed source retains its last successful data.');
  return failures ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await refreshSources(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
