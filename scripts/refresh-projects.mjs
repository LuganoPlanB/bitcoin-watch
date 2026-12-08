import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refreshProjectSnapshot } from './lib/projects.mjs';

export async function refreshProjects(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 2 || args[0] !== '--snapshot' || !args[1])) throw new Error('Usage: npm run refresh:projects [-- --snapshot PATH]');
  const snapshot = await refreshProjectSnapshot({ snapshotPath: args[1] ?? 'data/projects.json' });
  console.log(`Saved public project observation: ${snapshot.state}; ${snapshot.items.length} retained item(s). Coverage is one filtered window; no progress total or deletion inference.`);
  return snapshot.state === 'ok' ? 0 : 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await refreshProjects(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
