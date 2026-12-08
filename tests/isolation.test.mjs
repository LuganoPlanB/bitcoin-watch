import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('fixture build removes stale legacy output without credentials or outbound TCP', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-isolation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of ['scripts/build-site.mjs', 'scripts/lib/bitcoin-site.mjs', 'data/bitcoin-watch.json', 'publish-files.json']) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await cp(join(repo, path), join(root, path));
  }
  await mkdir(join(root, '_site'));
  await writeFile(join(root, '_site/google-old.html'), 'old ownership');
  await writeFile(join(root, '_site/indexnow-key.txt'), 'old key');
  await writeFile(join(root, 'deny-network.mjs'), `
    import net from 'node:net';
    net.Socket.prototype.connect = function () { throw new Error('Build attempted outbound TCP'); };
    globalThis.fetch = () => { throw new Error('Build attempted fetch'); };
  `);
  const result = spawnSync(process.execPath, ['--import', './deny-network.mjs', 'scripts/build-site.mjs'], {
    cwd: root, encoding: 'utf8', env: {},
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readdir(join(root, '_site')), ['index.html']);
  const html = await readFile(join(root, '_site/index.html'), 'utf8');
  assert.doesNotMatch(html, /portwatch|supabase|fluxer|indexnow|google-site-verification|<script\b/i);
  assert.match(html, /Bitcoin Watch/);

  await writeFile(join(root, 'publish-files.json'), '["index.html", "google-old.html"]');
  const rejected = spawnSync(process.execPath, ['scripts/build-site.mjs'], { cwd: root, encoding: 'utf8', env: {} });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /explicit publish-files.json allowlist/);
  assert.deepEqual(await readdir(join(root, '_site')), ['index.html']);
});

test('active workflow is manual, fork-scoped and limited to local validation', async () => {
  const directory = join(repo, '.github/workflows');
  const workflows = (await readdir(directory)).filter((path) => /\.ya?ml$/.test(path));
  assert.deepEqual(workflows, ['bitcoin-watch.yml']);
  const workflow = await readFile(join(directory, workflows[0]), 'utf8');
  const events = workflow.match(/^on:\n((?:[ \t].*\n|\n)*)/m)?.[1];
  assert.ok(events);
  assert.deepEqual([...events.matchAll(/^  (\w+):/gm)].map((match) => match[1]), ['workflow_dispatch']);
  assert.match(workflow, /if: github.repository == 'LuganoPlanB\/bitcoin-watch'/);
  assert.match(workflow, /permissions:\n  contents: read\n/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /secrets\.|: write\b|deploy-pages|upload.*artifact|workflow_call|curl\b|wrangler\b|git push|npm install|https?:\/\//i);
  const runs = [...workflow.matchAll(/^        run: (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(runs, ['node --test tests/*.test.mjs', 'node scripts/build-site.mjs']);
  await assert.rejects(readdir(join(repo, 'functions')), { code: 'ENOENT' });
});
