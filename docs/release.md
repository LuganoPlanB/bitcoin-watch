# Releasing Bitcoin Watch

The local release candidate includes `bitcoin-watch-pages.yml`. It has not yet established a hosted workflow run or live Pages publication. Local verification and actual deployment are separate gates; record both when activating it.

## Release boundary and activation

The workflow accepts manual dispatch and `17 */6 * * *`: every six hours at 00:17, 06:17, 12:17 and 18:17 UTC. This interval bounds public API traffic while keeping source-linked research observations reasonably current. The minute is away from the hour boundary. It is an intended interval, not a freshness SLA; GitHub can delay or drop scheduled jobs, and inactivity can disable schedules. See [GitHub schedule behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

Every release chain begins with a guard requiring:

- Repository `LuganoPlanB/bitcoin-watch`.
- A full branch ref beginning with `refs/heads/`.
- For `schedule`, GitHub's documented guarantee that scheduled runs use only the default branch. The guard does not read a repository webhook payload for this event.
- For `workflow_dispatch`, the full workflow ref must equal `refs/heads/` plus the default branch from that event's repository payload.

PRs use the separate read-only preview workflow. Upstream repositories and PR events cannot enter this release chain. Before collection, the offline isolation/release tests verify the active workflow quarantine. Release runs share one non-cancelling concurrency group; snapshot file locks also reject overlap.

Before enabling anything, an authorized fork administrator must verify that the reviewed current default branch contains only the Bitcoin Watch active workflows. The current remote `main` contains inherited scheduled write workflows; do not enable Actions against that state. The safe default can remain `main` after approved quarantine, or be another approved branch such as `feat/bitcoin-watch`; a rename or default-branch change is not required by this workflow. Installing the reviewed quarantine/release code on the default branch, selecting allowed Actions and enabling the release workflow require separate authority. The workflow must exist on the default branch for manual/scheduled operation. Fork schedules may be disabled initially; see [GitHub workflow enablement](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows).

Pages must already be configured with publishing source **GitHub Actions**, and the `github-pages` environment must allow this exact branch. This requires an authorized administrator or maintainer; the workflow deliberately performs no Pages auto-enablement, custom-domain change or DNS change. See [Pages source setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). The repository token must be allowed to persist the two snapshot files on the safe branch. If branch rules reject it, retain the previous deployment and request a scoped repository policy decision; do not install a broader token.

## Persistent observations and permissions

The read-only collection job checks out the full authorized workflow branch ref, verifies the quarantine and invokes `node scripts/collect-release.mjs`. Each normal refresh CLI runs exactly once with an empty child environment, a 60-second process deadline and its existing bounded public request limits. No credential, cookie or raw API response is retained. A JSON report records each attempt's UTC start/end, exit, check dates, states and counts. Upstream failures retain last-good data and dates while recording a new failed attempt. Mail identity that is unverified stays so.

Only `data/source-observations.json` and `data/projects.json` cross the public persistence boundary. Both must validate as live observations with allowlisted fields and fresh attempt timestamps. A timeout, invalid file or failure to save the current attempt stops the chain. Source/project failure exit 1 can continue with a valid explicitly stale/unavailable observation, so readers retain access to last-good data; `collection-report.json` exposes this degraded result.

A separate job alone receives `contents: write`. It validates the downloaded snapshots again and checks the quoted full workflow ref is a valid Git branch ref. It reads that exact remote ref, checks it still equals the collected base, stages exactly those two paths and performs a non-force push to that same ref. A branch advance fails rather than overwriting newer work. The next run restores its history from the committed snapshots, independent of artifact retention or runner lifetime. Snapshot commits are a documented write to the safe default branch; the workflow never edits editorial Markdown or the BIP pin.

The build job has read-only access and checks out that exact persisted revision. It runs the full offline suite, the normal offline build and `verify-site.mjs`. The crawl checks all HTML links/fragments under root and `/bitcoin-watch/`, rejects symbolic/hard links and records every output hash in `release-manifest.json`. Only `_site/` enters the official Pages artifact. The report/manifest artifacts expire after seven days; committed snapshots do not. Save needed run evidence before expiration.

Only the final dependent deployment job receives `pages: write` and `id-token: write`, with the `github-pages` environment. It uses the official Pages artifact/deployment actions and reports their `page_url`; see [GitHub's Pages workflow contract](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). The workflow summary and manifest identify the persisted build revision. The triggering workflow SHA can predate the machine snapshot commit: use the manifest revision when identifying built bytes and retain the triggering SHA too. Publication uses the explicit deployment job, rather than expecting a bot snapshot commit to start another workflow or Pages build. See [GITHUB_TOKEN event behavior](https://docs.github.com/en/actions/concepts/security/github_token).

## Manual retry and verification

After activation, run **Bitcoin Watch Pages release** manually on the verified current default Bitcoin Watch branch. For example, if it remains `main` after approved quarantine:

```sh
gh workflow run bitcoin-watch-pages.yml --repo LuganoPlanB/bitcoin-watch --ref main
```

Use a fresh dispatch for collection/persistence retries: it starts from the latest committed observations and makes one new bounded attempt per collector. Do not delete snapshots, reset last-good times, remove another run's lock or force-push. If a persistence step failed after an ambiguous push response, inspect the safe branch and artifact identity before dispatching again. Repeating an old collected base after successful persistence is intentionally rejected. A fresh dispatch converges without duplicate source/project events. If deployment alone failed, retry its failed job from the same run to reuse the verified artifact; if expired, make a fresh full dispatch.

Record the run URL, attempt/job IDs, triggering SHA, persisted manifest revision, artifact ID/hashes, collection attempt exits/timestamps and deployment output. Open the actual returned Pages URL and follow its real redirect chain. Verify the homepage, `topics/post-quantum-security/`, `bips/`, `bips/3/` and `projects/` under that base, including source links and displayed check/last-good times. The Projects page is the coverage surface. Verify a repeated collection retains unique event IDs and last-good data after a controlled failure/retry. Do not guess the final host from the repository name or configure a custom domain.

Current preflight found no hosted PR run, an Actions settings API 403 and no configured repository Pages site. Public candidate routes redirected to the organization host and ended 404; those are preflight results, not a configured release URL. Repository push permission alone does not establish Actions or Pages authority. There is no local-only bypass for that external setup. A prebuilt `_site/` plus manifest can be handed to an authorized operator, but branch publication still needs Pages configuration and live verification.
