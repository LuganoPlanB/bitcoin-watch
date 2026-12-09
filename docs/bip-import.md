# Pinned BIP catalog

`data/bips.json` contains source metadata and bounded revision observations from **bitcoin/bips only**. It contains no proposal bodies. Importing is an explicit local operation; it does not fetch, run upstream code, edit dossiers, publish, or enable a schedule. The site build and preview remain offline.

The included catalog pins [`0eb2775bd8fffe05fabc61a6a263db0f9f503a1a`](https://github.com/bitcoin/bips/commit/0eb2775bd8fffe05fabc61a6a263db0f9f503a1a), committed on 2026-12-07 at 20:22:33 UTC. Its historical window is **33 consecutive first-parent snapshots**, from baseline [`a50f8f8cb9c62969971f3bc72f7c831a7df2bb4a`](https://github.com/bitcoin/bips/commit/a50f8f8cb9c62969971f3bc72f7c831a7df2bb4a) (2026-11-05 at 22:46:36 UTC) through that pin. The baseline establishes what was present; its timestamp is neither a proposal's creation date nor its last edit date. There are 32 observed transitions. Earlier history and commits on merged side branches are not separately indexed. A merge's net first-parent change is covered.

At the pin, the raw recursive Git tree contains 654 entries, of which 653 are regular blobs. There are **220 numbered root documents, all successfully parsed**: 200 MediaWiki and 20 Markdown. All 220 supply Title, Status, Type and Assigned; 22 lack Layer. No Created value is present, and Assigned is preserved separately. Across the window, 7,214 document observations were parsed (252 distinct document/path versions), producing 217 baseline observations, 34 revisions and three first-seen records. These counts describe the selected snapshots, not the complete history of BIPs.

## Reproduce the import

Use Node.js 20+ and Git. Place an anonymous public clone in an authorized scratch directory. A checkout is unnecessary. The importer reads Git objects directly and verifies the origin URL; uncommitted worktree files are ignored.

```sh
git clone --no-checkout --depth=33 https://github.com/bitcoin/bips.git /absolute/scratch/bips
npm run import:bips -- --repository /absolute/scratch/bips --pin 0eb2775bd8fffe05fabc61a6a263db0f9f503a1a --snapshots 33
```

The clone command follows upstream master when run. If it has advanced, explicitly fetch enough history to include the pin and all 33 consecutive first-parent snapshots. The importer itself never fetches. It disables lazy fetching for partial/promisor clones and forbids Git transport protocols during reads, so a missing local object fails without network access. It also fails if the requested history is unavailable, rather than silently claiming a shorter window. `--output PATH` selects another output file. Snapshot counts from 1 through 64 are accepted; the included catalog uses 33.

The entire catalog is reconstructed from those snapshots and written by atomic replacement only after validation. A failed parse or unavailable commit preserves the previous file. No wall-clock time, absolute local path, access token or upstream body enters the output. Repeating the same command against the same objects produces identical bytes.

## Identity, metadata and changes

- Numbered root files must match `bip-NNNN.md` or `bip-NNNN.mediawiki`. The numeric BIP header is the stable identity (`bip-42`), and must agree with the filename. A title edit or `.mediawiki` to `.md` rename preserves the identity. Both old and new exact paths are retained for a rename. Simultaneous duplicate numbers, mismatched/missing numbers, symlink documents or malformed headers fail the import. Files moved outside this numbered root convention are not silently associated; their absence and any independently recognized return remain separate observations.
- Markdown uses the first fenced header (plain or `text`); MediaWiki uses the first `<pre>` block. A short preface is allowed before that block, within the first 64 lines, as used by BIPs 32 and 62. The importer never searches body text for missing fields. Continuation lines are supported, including discussion URLs.
- Title, Status, Type, Layer, Assigned and Created are separate nullable header values. Status retains upstream spelling and capitalization. Empty/missing fields become `null`, with coverage counts; they are never filled from a preceding revision. Dates are source labels, not activation claims.
- Each history record identifies the exact commit, commit time, document blob/path, metadata, source URL and associated adjuncts. `baseline`, `first-seen`, `revision`, `absent` and `reappeared` describe observations within the window. An absence is evidence about the complete pinned tree, not loss of a metadata field. A return across an absence does not infer a status transition.
- Observed transitions retain the public Git author name and author timestamp. Line totals come from Git's rename-aware first-parent diff for the numbered proposal itself. The index counts each commit once per author even when it touches several proposals. A merge's net diff is credited to its recorded Git author. Baselines, binary diffs and undocumented line counts carry no invented statistics.
- A revision separates `changes.status` (`changed`, `appeared`, or `missing`) from other selected metadata, header bytes, body bytes, path and adjunct changes. Body comparisons include a preface and normalize line endings; the blob/document hash still identifies exact source bytes. Header changes outside the selected metadata remain visible as header edits. None of these observations infers implementation, consensus or network activation.
- `sourceUrl` and `previousSourceUrl` pin the exact document paths and commits. `compareUrl` names the parent-to-commit comparison. `diffs` gives anchors for affected document/adjunct paths, and `diffUrl` points to the first actual changed path. An adjunct-only edit therefore links to that adjunct's diff. Baselines have no invented diff. These are source evidence URLs, not an assertion that remote pages were fetched or remain available.
- `present` distinguishes a proposal at the pin from a document last seen earlier. For an absent record, source metadata remains explicitly tied to its last `sourceCommit`. `lastObservedChange` is `null` when the window contains only a baseline; it does not substitute the pin time for an unknown last edit.

## Adjunct evidence and limits

An adjunct must be a regular blob in the same numbered `bip-NNNN/` directory **and** be directly linked by the proposal through an inline Markdown link/image, a MediaWiki link/image, or an HTML `href`/`src`. The association records the document path and original relative reference. External URLs, cross-proposal files, missing targets and symlinks are excluded. No adjunct code is executed or copied into site output.

At the pin there are 422 regular files in numbered directories: 116 are directly evidenced and associated; 306 remain unassociated. Directory placement alone is not proof. Reference-style Markdown links, recursively linked adjuncts, unlinked resources and naming-only guesses are outside this first importer. A removed link changes the association without inventing a diff for an otherwise unchanged resource. Revision history also covers directly associated resource-only edits.

## Read the saved catalog

The offline build renders `/bips/` and `/bips/NUMBER/`, such as `/bips/3/`. Numbered routes survive filename/title changes. A history observation is directly linkable as `/bips/3/#revision-FULL_COMMIT_SHA`. Source links use the exact saved revision, and each actual changed file has a commit-page diff link alongside the exact parent-to-revision comparison. A published fragment reference is not proof of upstream scroll behavior; offline browser fixtures test the requested destination separately from any real read-only upstream probe.

The index contains every proposal as static HTML. Its local search script filters number, current title and historical titles without making requests. Without JavaScript, the list and links remain usable with the browser's Find command. The displayed upstream status is verbatim; source-labelled Assigned/Created fields, the snapshot commit time and the last observed change have separate labels. A baseline-only entry has an unknown earlier edit history, rather than a fabricated change date.

## Verification

`node --test tests/bips.test.mjs` replays synthetic pairs for both formats, metadata-only status transitions, ordinary body edits, missing fields, format/path renames, absence/return, exact evidence links, adjunct-only diffs, malformed identities and deterministic local-Git/CLI replay. The CLI integration test denies Node network access, tests a missing promisor object and verifies that a failed import leaves saved bytes intact. Synthetic fixtures are separate from the real pinned catalog.
