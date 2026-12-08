import { writeFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { importBipRepository } from './lib/bips.mjs';

export async function importBips(args = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    if (!['--repository', '--pin', '--snapshots', '--output'].includes(flag) || !args[index + 1] || Object.hasOwn(options, flag)) throw new Error('Usage: npm run import:bips -- --repository PATH --pin COMMIT [--snapshots 33] [--output data/bips.json]');
    options[flag] = args[index + 1];
  }
  if (!options['--repository'] || !options['--pin']) throw new Error('An explicit local bitcoin/bips repository and commit pin are required');
  const catalog = importBipRepository({ repositoryPath: resolve(options['--repository']), pin: options['--pin'], snapshotCount: options['--snapshots'] === undefined ? 33 : Number(options['--snapshots']) });
  const output = resolve(options['--output'] ?? 'data/bips.json');
  const temporary = `${output}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' });
    await rename(temporary, output);
  } finally { await rm(temporary, { force: true }); }
  console.log(`Saved ${catalog.coverage.parsedProposals} BIPs at ${catalog.source.pin}; ${catalog.coverage.history.snapshotCount} first-parent snapshots. Baseline and earlier history are not creation/activation evidence.`);
  return catalog;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await importBips(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
