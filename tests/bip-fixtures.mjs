import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildBipCatalog } from '../scripts/lib/bips.mjs';

export async function syntheticBipCatalog() {
  const read = (name) => readFile(new URL(`./fixtures/bips/${name}`, import.meta.url), 'utf8');
  const original = await read('42-original.mediawiki');
  const bodyEdit = await read('42-body-edit.mediawiki');
  const renamed = await read('42-renamed.md');
  const missing = await read('43-missing.md');
  const longTitle = original.match(/Title: (.*)/)[1];
  const file = (path, content) => ({ path, content, mode: '100644', blob: createHash('sha1').update(content).digest('hex') });
  const documents = [original, bodyEdit, renamed, renamed.replace('Synthetic renamed proposal', longTitle) + '\n[Encoded resource](bip-0042/a%20b.json)\n'];
  const commits = ['a', 'b', 'c', 'd'].map((value) => value.repeat(40));
  const catalog = buildBipCatalog(documents.map((content, index) => ({ commit: commits[index], parentCommit: commits[index - 1] ?? null, committedAt: `2026-01-0${index + 1}T12:00:00Z`, files: [file(`bip-0042.${index < 2 ? 'mediawiki' : 'md'}`, content), file('bip-0043.md', missing), file('bip-0042/diagram.svg', 'Synthetic diagram'), file('bip-0042/vectors.json', 'Synthetic vectors'), file('bip-0042/a b.json', 'Synthetic encoded resource')] })));
  catalog.source.provenance = 'synthetic';
  return catalog;
}
