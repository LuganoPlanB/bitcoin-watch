# Bitcoin Core Projects: access evidence

Run the bounded, read-only discovery probe from the repository root:

```sh
node scripts/probe-projects.mjs
node --test tests/project-probe.test.mjs
```

The probe makes anonymous requests without cookies or authorization and uses
the existing `gh` credential only for read queries. It never authenticates anew,
changes permissions, installs a credential, or reads token/scope contents. It
prints only allowlisted observations, never raw payloads or credential stderr.
Each request has a 15-second deadline and a 2 MiB response limit. The repository
association query requests at most 20 visibility flags; item discovery requests
one filtered item and records whether another page exists. It follows no item
pagination. No request runs as part of the ordinary offline build.

## Observed coverage

On 2026-12-08, the anonymous official organization index linked five boards,
including [Process Separation, project 8](https://github.com/orgs/bitcoin/projects/8).
The probe checks this known number only while the organization page links it;
it does not enumerate project IDs. The board's anonymous HTML exposes an
explicit `public: true` flag. The supported anonymous REST metadata endpoint
also returns `public: true`, number 8 and title “Process Separation”.

The anonymous REST item window returned public item `84700447`,
[ipc: add bitcoin-mine test program](https://github.com/bitcoin/bitcoin/pull/30437),
with labels “Needs rebase” and “IPC”, and item `updated_at`
`2026-11-23T10:56:08Z`. The linked repository is verified separately through
`GET /repos/bitcoin/bitcoin` with `private: false`. This provides a concrete
Bitcoin Core connection, rather than assuming organization ownership implies
Core coverage. There is a next page: one returned item is neither a complete
board nor a progress total. Collection time is distinct from the item change time.

The source capture in `project-observation.json` retains exact per-request UTC
times, paths, query strings, statuses, public flags and the sanitized item proof.
HTML is discovery evidence, not an importer contract; its initial item format
is not relied on for supported API coverage.

## Separate transport and credential results

- Anonymous repository Projects HTML returned 200 with no named board links
  recognized by this probe. A separate supervisor route returned 400. Neither
  result establishes an empty board or the absence of public Core projects.
- The anonymous organization index and named board HTML returned 200. Its
  unfiltered URL redirects to `?query=is%3Aopen`; the probe requests that public
  filtered URL directly and does not follow redirects.
- Anonymous GraphQL returned 403. The existing `gh` credential's repository
  GraphQL query returned HTTP 200, association count 7, seven null records and
  no next page. Null records establish no public/private flags or readable
  project data. The named public-only GraphQL query returned `projectV2: null`.
- Anonymous Projects REST metadata and items returned 200. Existing `gh`
  credential REST requests returned 404 for both the named project and its
  item window. A 404 here is an access/transport limitation, never an empty
  project. No credential type or granted scope has been inferred from it.

The available credential is an existing configured `gh` credential. Its exact
token type, granted permissions and identity as an intended deployed collector
are unestablished. The supported reader proved here is the anonymous public
REST reader. No deployed collector has been observed. GitHub documents
[`read:project` for GraphQL read queries](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects).
Its documented REST [project metadata](https://docs.github.com/en/rest/projects/projects#get-project-for-organization)
and [item list](https://docs.github.com/en/rest/projects/items#list-items-for-an-organization-owned-project)
endpoints allow anonymous requests for public resources; fine-grained credentials
otherwise need organization Projects read permission. The probe uses API version
`2026-03-10`. No scope or permission change is needed for the observed anonymous
capability.

## Supported view and refresh

The offline site renders `/projects/` from `data/projects.json`. Run
`npm run refresh:projects` explicitly to refresh that snapshot with three
anonymous requests: public project metadata, the public bitcoin/bitcoin
repository flag, then `/orgs/bitcoin/projectsV2/8/items?per_page=20&q=repo%3Abitcoin%2Fbitcoin`.
Each request has a 10-second header/body deadline and 1 MiB maximum response.
No pagination is followed. The saved first live window on 2026-12-08 contains
20 public items and reports a next page; it is partial coverage.

Saved item fields include stable IDs, titles, public Core links, up to 20
labels, item timestamps and observed field changes. The reader rejects a
window containing non-Core, draft, malformed or unverified items.
The view also retains the public GitHub account that opened each linked item and
its opening time when supplied. It groups accounts by GitHub ID and can show a
public profile name and handle together after an identity-matched profile read.
Profile enrichment uses at most four additional anonymous requests per refresh.
Counts cover only the saved window. The board feed does not attribute individual
board edits or the changed lines of a PR to its opener. The reader persists no
bodies, email fields, credentials or raw response payloads.
The snapshot records collection time separately from the upstream item timestamp.
An initial observation is a baseline, not a creation date; later changes describe
observed titles, labels, links or upstream timestamps. A reversion is a new
observed change, while repeat imports and window reappearances do not duplicate
unchanged events. Up to 200 history entries are retained.

Successful empty filtered windows remain distinct from partial windows and
failed access. Missing items never prove deletion or completion. Refresh locks
exclude overlapping writers, and an atomic replacement makes a full saved file
visible at once. Failed reads retain the last successful items, history and date
with stale status. With no last-good observation, the page states unavailable
coverage and retains the verified public source link. Malformed saved snapshots
are rejected before collection or build output is replaced.

`npm run build:fixture` omits collected observations and presents the intentional
public-link fallback. Automatic scheduling, deployment, full-board totals and
complete upstream history remain outside this coverage.
