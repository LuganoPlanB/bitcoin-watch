import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildBitcoinSite } from '../scripts/lib/bitcoin-site.mjs';
import { createPreviewServer } from '../scripts/preview.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(await readFile(join(repo, 'data/bitcoin-watch.json'), 'utf8'));

test('fixture builds in two fresh source trees with identical complete output', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputs = [];
  for (const name of ['first', 'second']) {
    const cwd = join(root, name);
    for (const path of ['scripts/build-site.mjs', 'scripts/lib/bitcoin-site.mjs', 'data/bitcoin-watch.json', 'publish-files.json']) {
      await mkdir(dirname(join(cwd, path)), { recursive: true });
      await cp(join(repo, path), join(cwd, path));
    }
    const result = spawnSync(process.execPath, ['scripts/build-site.mjs'], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await readdir(join(cwd, '_site')), ['index.html']);
    outputs.push(await readFile(join(cwd, '_site/index.html'), 'utf8'));
  }
  assert.equal(outputs[0], outputs[1]);
  assert.match(outputs[0], /<title>Bitcoin Watch<\/title>/);
  assert.match(outputs[0], /Post Quantum Security/);
});

test('editorial fixture is validated and escaped', () => {
  assert.throws(() => buildBitcoinSite({}), /requires title/);
  const files = buildBitcoinSite({ ...fixture, title: '<script>"&\'</script>' });
  assert.match(files['index.html'], /&lt;script&gt;&quot;&amp;&#39;&lt;\/script&gt;/);
  assert.doesNotMatch(files['index.html'], /<script>/);
});

test('preview serves built index and keeps repository files outside its root', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), buildBitcoinSite(fixture)['index.html']);
  const server = createPreviewServer(root);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(await response.text(), await readFile(join(root, 'index.html'), 'utf8'));
  assert.equal((await fetch(`${base}/%2e%2e%2fPRODUCT.md`)).status, 403);
  assert.equal((await fetch(`${base}/missing.html`)).status, 404);
});
