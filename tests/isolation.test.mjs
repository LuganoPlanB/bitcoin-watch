import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { copyBuildSource, outputFiles } from './helpers.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bips = JSON.parse(await readFile(join(repo, 'data/bips.json'), 'utf8'));

test('fixture build removes stale legacy output without credentials or outbound TCP', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bitcoin-isolation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await copyBuildSource(root);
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
  const files = await outputFiles(join(root, '_site'));
  assert.deepEqual(Object.keys(files), ['assets/bip-search.js', 'assets/fonts/inter-latin.woff2', 'assets/fonts/OFL.txt', 'assets/research.css', 'index.html', 'projects/index.html', 'forum/index.html', 'forum/categories/index.html', 'forum/tags/index.html', 'forum/people/index.html', 'forum/reactions/index.html', 'topics/post-quantum-security/index.html', 'bips/index.html', ...bips.proposals.map((proposal) => `bips/${proposal.number}/index.html`)].sort((a, b) => a.localeCompare(b, 'en')));
  const html = await readFile(join(root, '_site/index.html'), 'utf8');
  assert.doesNotMatch(Object.values(files).filter((value) => typeof value === 'string').join('\n'), /portwatch|supabase|fluxer|indexnow|google-site-verification/i);
  const scripts = Object.entries(files).filter(([path]) => path.endsWith('.html')).flatMap(([path, body]) => [...body.matchAll(/<script\b([^>]*)>/g)].map((match) => ({ path, attributes: match[1] })));
  assert.deepEqual(scripts, [{ path: 'bips/index.html', attributes: ' src="../assets/bip-search.js" defer' }]);
  assert.match(html, /Bitcoin Watch/);

  await writeFile(join(root, 'publish-files.json'), '["index.html", "google-old.html"]');
  const rejected = spawnSync(process.execPath, ['scripts/build-site.mjs'], { cwd: root, encoding: 'utf8', env: {} });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /explicit publish-files.json allowlist/);
  assert.deepEqual(await outputFiles(join(root, '_site')), files);
});

test('active workflow provides read-only same-fork previews without collection or deployment', async () => {
  const directory = join(repo, '.github/workflows');
  const workflows = (await readdir(directory)).filter((path) => /\.ya?ml$/.test(path));
  assert.deepEqual(workflows.sort(), ['bitcoin-watch-pages.yml', 'bitcoin-watch.yml']);
  const workflow = await readFile(join(directory, 'bitcoin-watch.yml'), 'utf8');
  const events = workflow.match(/^on:\n((?:[ \t].*\n|\n)*)/m)?.[1];
  assert.ok(events);
  assert.deepEqual([...events.matchAll(/^  (\w+):/gm)].map((match) => match[1]), ['workflow_dispatch', 'pull_request']);
  assert.match(workflow, /types: \[opened, synchronize, reopened, ready_for_review\]/);
  assert.match(workflow, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.match(workflow, /if: github.repository == 'LuganoPlanB\/bitcoin-watch'/);
  assert.match(workflow, /permissions:\n  contents: read\n/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /secrets\.|: write\b|deploy-pages|workflow_call|pull_request_target|schedule:|curl\b|wrangler\b|git push|npm install|https?:\/\//i);
  assert.match(workflow, /uses: actions\/upload-artifact@v4/);
  assert.match(workflow, /path: _site\/\n          if-no-files-found: error\n          retention-days: 7/);
  const runs = [...workflow.matchAll(/^        run: (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(runs, ['node --test tests/*.test.mjs', 'node scripts/build-site.mjs --fixture']);
  await assert.rejects(readdir(join(repo, 'functions')), { code: 'ENOENT' });
});
