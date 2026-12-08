import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import { copyBuildSource, repo } from './helpers.mjs';
import { syntheticBipCatalog } from './bip-fixtures.mjs';

if (process.argv.length !== 3) throw new Error('Usage: node tests/build-bip-ui-fixture.mjs /absolute/authorized/fixture-directory');
const root = resolve(process.argv[2]);
if (root === repo || repo.startsWith(`${root}${sep}`)) throw new Error('Choose a separate fixture directory, not the repository or its ancestor.');
await mkdir(root, { recursive: true });
await copyBuildSource(root);
await writeFile(join(root, 'data/bips.json'), `${JSON.stringify(await syntheticBipCatalog(), null, 2)}\n`);
execFileSync(process.execPath, [join(root, 'scripts/build-site.mjs'), '--fixture'], { cwd: root, stdio: 'inherit' });
console.log(`Synthetic BIP preview: ${join(root, '_site')}`);
