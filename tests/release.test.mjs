import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { collectRelease, validateReleaseSnapshots } from '../scripts/collect-release.mjs';
import { refreshSourceSnapshot } from '../scripts/lib/source-snapshot.mjs';
import { refreshProjectSnapshot } from '../scripts/lib/projects.mjs';
import { syntheticFetch, topic, config } from './snapshot-fixtures.mjs';
import { projectTransport } from './project-fixtures.mjs';
import { refreshForumSnapshot } from '../scripts/lib/forum.mjs';
import { forumTransport } from './forum-fixtures.mjs';
import { copyBuildSource, repo } from './helpers.mjs';
import { verifySite } from '../scripts/verify-site.mjs';

const workflow = await readFile(join(repo, '.github/workflows/bitcoin-watch-pages.yml'), 'utf8');

test('release workflow isolates fork schedule, persistence, offline artifact and Pages authority', () => {
  assert.match(workflow, /cron: '17 \*\/6 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch: \{\}/);
  assert.doesNotMatch(workflow, /pull_request|workflow_run|repository_dispatch|push:|secrets\.|enablement:|cname|custom.domain|git push.*--force/i);
  assert.match(workflow, /permissions: \{\}/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /github.repository == 'LuganoPlanB\/bitcoin-watch' && startsWith\(github.ref, 'refs\/heads\/'\)/);
  const collect = workflow.split('  collect:')[1].split('  persist:')[0];
  const persist = workflow.split('  persist:')[1].split('  build:')[0];
  const build = workflow.split('  build:')[1].split('  deploy:')[0];
  const deploy = workflow.split('  deploy:')[1];
  assert.match(collect, /contents: read/); assert.doesNotMatch(collect, /: write/);
  assert.match(collect, /persist-credentials: false/);
  assert.match(collect, /ref: \$\{\{ github.ref \}\}/);
  assert.match(collect, /env -i PATH="\$PATH" node scripts\/collect-release.mjs/);
  assert.match(collect, /env -i PATH="\$PATH" node --test tests\/isolation.test.mjs tests\/release.test.mjs/);
  assert.ok(collect.indexOf('node --test') < collect.indexOf('node scripts/collect-release.mjs'), 'Quarantine is verified before anonymous collection');
  assert.match(persist, /needs: collect/); assert.match(persist, /contents: write/);
  assert.match(persist, /git add -f -- data\/source-observations.json data\/projects.json data\/forum.json/);
  assert.match(persist, /RELEASE_REF: \$\{\{ github.ref \}\}/);
  assert.match(persist, /git check-ref-format "\$RELEASE_REF"/);
  assert.match(persist, /git ls-remote origin "\$RELEASE_REF"/);
  assert.match(persist, /git push origin "HEAD:\$RELEASE_REF"/);
  assert.doesNotMatch(persist, /refresh-|collect-release.mjs\n/);
  assert.match(build, /needs: persist/); assert.match(build, /contents: read/); assert.doesNotMatch(build, /: write/);
  assert.match(build, /ref: \$\{\{ needs.persist.outputs.revision \}\}/);
  assert.match(build, /node --test tests\/\*.test.mjs/);
  assert.match(build, /node scripts\/build-site.mjs\n/);
  assert.match(build, /node scripts\/verify-site.mjs/);
  assert.match(build, /uses: actions\/upload-pages-artifact@v4\n        with:\n          path: _site\//);
  assert.match(deploy, /needs: build/); assert.match(deploy, /pages: write\n      id-token: write/);
  assert.doesNotMatch(deploy, /contents: write|checkout|run:/);
  assert.match(deploy, /name: github-pages/); assert.match(deploy, /url: \$\{\{ steps.deployment.outputs.page_url \}\}/);
});

test('release guard accepts scheduled default refs without webhook payload and manual default refs only', () => {
  // Evaluate this workflow's small expression subset against event fixtures;
  // this is a local contract check, not an assertion of hosted runner execution.
  const expression = workflow.match(/^    if: (.+)$/m)[1];
  const allowed = github => runInNewContext(expression, {
    github, startsWith: (value, prefix) => value.startsWith(prefix),
    format: (template, value) => template.replace('{0}', value),
  }, { timeout: 100 });
  for (const branch of ['main', 'feat/bitcoin-watch']) {
    const ref = `refs/heads/${branch}`;
    const base = { repository: 'LuganoPlanB/bitcoin-watch', ref };
    assert.equal(allowed({ ...base, event_name: 'schedule', event: {} }), true, 'Schedule carries no repository webhook payload; GitHub limits it to the default branch');
    assert.equal(allowed({ ...base, event_name: 'workflow_dispatch', event: { repository: { default_branch: branch } } }), true);
    assert.equal(allowed({ ...base, event_name: 'workflow_dispatch', event: { repository: { default_branch: 'other' } } }), false);
    assert.equal(allowed({ ...base, event_name: 'pull_request', event: {} }), false);
    assert.equal(allowed({ ...base, repository: '4lwayz/portwatch-vi', event_name: 'schedule', event: {} }), false);
    assert.equal(allowed({ ...base, ref: 'refs/tags/release', event_name: 'schedule', event: {} }), false);
  }
});

test('artifact crawl rejects prefix escapes, missing fragments and linked files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'release-crawl-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<h1 id="main">Home</h1><a href="#main">Start</a>');
  assert.equal((await verifySite(root)).fragments, 2);
  await writeFile(join(root, 'index.html'), '<h1 id="main">Home</h1><a href="/#main">Escapes repository prefix</a>');
  await assert.rejects(verifySite(root), /escapes deployment prefix/);
  await writeFile(join(root, 'index.html'), '<a href="#absent">Missing</a>');
  await assert.rejects(verifySite(root), /missing fragment/);
  await writeFile(join(root, 'index.html'), '<a href="absent/">Missing</a>');
  await assert.rejects(verifySite(root), /missing target/);
  await writeFile(join(root, 'index.html'), '<h1>Home</h1>');
  await symlink('index.html', join(root, 'linked.html'));
  await assert.rejects(verifySite(root), /regular unlinked files/);
  await rm(join(root, 'linked.html'));
  await link(join(root, 'index.html'), join(root, 'hard.html'));
  await assert.rejects(verifySite(root), /regular unlinked files/);
});

test('release retry preserves last-good files through failed sources and deduplicates recovery', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'release-collect-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, 'data'));
  let tick = 0, failure = false;
  const now = () => new Date(Date.UTC(2026, 11, 12, 0, 0, tick++)).toISOString();
  const runs = [];
  const run = async (executable, args, options) => {
    runs.push({ executable, args, options });
    assert.deepEqual(options.env, {}, 'No parent credential/environment reaches any collector');
    assert.equal(options.timeout, 60000); assert.equal(options.maxBuffer, 16384);
    if (args[0].includes('sources')) {
      const transport = await syntheticFetch({ failures: failure ? { 'https://delvingbitcoin.org/t/3338.json': 'rate-limit' } : {} });
      await refreshSourceSnapshot({ topics: [topic], config, snapshotPath: join(cwd, 'data/source-observations.json'), provenance: 'live', checkedAt: now(), fetchImpl: transport.fetchImpl });
    } else if (args[0].includes('projects')) {
      await refreshProjectSnapshot({ ...projectTransport({ status: failure ? 503 : 200 }), snapshotPath: join(cwd, 'data/projects.json'), checkedAt: now() });
    } else {
      await refreshForumSnapshot({ ...forumTransport({ status: failure ? 429 : 200 }), path: join(cwd, 'data/forum.json'), checkedAt: now() });
    }
    return { status: failure ? 1 : 0 };
  };
  const first = await collectRelease({ cwd, run, now });
  const good = await validateReleaseSnapshots(cwd);
  failure = true;
  const failed = await collectRelease({ cwd, run, now });
  const stale = await validateReleaseSnapshots(cwd);
  assert.equal(first.degraded, false); assert.equal(failed.degraded, true);
  assert.deepEqual(failed.attempts.map(attempt => attempt.exit), [1, 1, 1]);
  assert.equal(stale.forum.error, 'rate-limit');
  assert.equal(stale.forum.lastGoodAt, good.forum.lastGoodAt);
  assert.deepEqual(stale.forum.posts, good.forum.posts);
  assert.equal(stale.projects.state, 'stale'); assert.equal(stale.projects.lastGoodAt, good.projects.lastGoodAt);
  assert.deepEqual(stale.projects.events, good.projects.events);
  assert.deepEqual(stale.sources.records[0].events, good.sources.records[0].events);
  assert.equal(stale.sources.records[0].lastGoodAt, good.sources.records[0].lastGoodAt);
  failure = false;
  const retry = await collectRelease({ cwd, run, now });
  const recovered = await validateReleaseSnapshots(cwd);
  assert.equal(retry.degraded, false); assert.equal(retry.sources.newEvents, 0);
  assert.deepEqual(recovered.projects.events, good.projects.events);
  assert.equal(runs.length, 9, 'Exactly one attempt per collector per dispatch; no retry loop');
  assert.equal(JSON.stringify(recovered).includes('never persist'), false);
  await assert.rejects(collectRelease({ cwd, now, run: () => ({ status: 0 }) }), /did not save this attempt/);
  await assert.rejects(collectRelease({ cwd, now, run: () => ({ status: null, signal: 'SIGTERM' }) }), /bounded attempt/);
  const extended = recovered.sources; extended.rawResponse = 'not publishable';
  await writeFile(join(cwd, 'data/source-observations.json'), JSON.stringify(extended));
  await assert.rejects(validateReleaseSnapshots(cwd), /allowlisted fields/);
});

for (const branch of ['main', 'feat/bitcoin-watch']) test(`persistence on ${branch} commits only snapshots, repeats and rejects stale base/invalid refs`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'release git '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'checkout'), remote = join(root, 'remote.git');
  await copyBuildSource(cwd);
  await cp(join(repo, 'scripts/collect-release.mjs'), join(cwd, 'scripts/collect-release.mjs'));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr); return result.stdout.trim();
  };
  git('init', '--bare', remote); git('init', '-b', branch);
  git('config', 'user.name', 'Release fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('add', '.'); git('commit', '-m', 'fixture baseline'); git('remote', 'add', 'origin', remote);
  git('push', '-u', 'origin', branch);
  const base = git('rev-parse', 'HEAD');
  const collected = join(cwd, 'collected/data'); await mkdir(collected, { recursive: true });
  const source = await syntheticFetch();
  await refreshSourceSnapshot({ topics: [topic], config, snapshotPath: join(collected, 'source-observations.json'), provenance: 'live', checkedAt: '2026-12-12T00:00:00.000Z', fetchImpl: source.fetchImpl });
  await refreshProjectSnapshot({ ...projectTransport(), snapshotPath: join(collected, 'projects.json'), checkedAt: '2026-12-12T00:00:00.000Z' });
  await refreshForumSnapshot({ ...forumTransport(), path: join(collected, 'forum.json'), checkedAt: '2026-12-12T00:00:00.000Z' });
  await writeFile(join(cwd, 'unrelated.txt'), 'must remain uncommitted');
  const block = workflow.match(/        run: \|\n([\s\S]*?)\n  build:/)[1].split('\n').map(line => line.slice(10)).join('\n');
  const execute = (revision, ref = `refs/heads/${branch}`) => spawnSync('bash', ['-c', block], { cwd, encoding: 'utf8', env: { ...process.env, BASE_REVISION: revision, RELEASE_REF: ref, RUNNER_TEMP: root, GITHUB_OUTPUT: join(root, 'outputs') } });
  assert.notEqual(execute(base, 'refs/tags/release').status, 0);
  assert.notEqual(execute(base, 'refs/heads/invalid*ref').status, 0);
  const first = execute(base); assert.equal(first.status, 0, first.stderr);
  const saved = git('rev-parse', 'HEAD'); assert.notEqual(saved, base);
  assert.deepEqual(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n'), ['data/forum.json', 'data/projects.json', 'data/source-observations.json']);
  assert.equal(git('ls-remote', 'origin', `refs/heads/${branch}`).split(/\s/)[0], saved);
  assert.equal(execute(saved).status, 0); assert.equal(git('rev-parse', 'HEAD'), saved);
  assert.notEqual(execute(base).status, 0, 'Re-running an old collected base cannot overwrite newer persisted data');
  assert.equal(git('rev-parse', 'HEAD'), saved);
  assert.match(git('status', '--short'), /\?\? unrelated.txt/);
});
