# Bitcoin Watch

A topic-first Bitcoin protocol research index. [PRODUCT.md](PRODUCT.md) describes the reader and curation model; [DESIGN.md](DESIGN.md) defines the reading surfaces.

## Local build and preview

Use Node.js 20 or newer. The build, preview and tests use Node's standard library; no dependency installation, credentials or network access are required.

```sh
npm run build:fixture
npm run preview
```

Open <http://127.0.0.1:8080/>. Set `PORT=8081` to choose another local port. Stop the preview with Ctrl+C. You can also open `_site/index.html` directly in a browser.

`npm run build` is offline too. It reads site metadata at `data/bitcoin-watch.json`, curated Markdown in `content/topics/`, an optional saved source snapshot at `data/source-observations.json`, public Projects observations at `data/projects.json`, and an optional Delving Bitcoin snapshot at `data/forum.json`. It emits the complete site into **`_site/`**, replacing any previous output after validation. Serve or publish only `_site/`, never the repository root. `npm run build:fixture` explicitly ignores collected source, Projects, and Forum snapshots for a deterministic editorial preview. With no saved snapshot, the dossier says that updates have not been checked and Projects offers the public source link. The featured topic is selected by its stable `featuredTopicId` in the site metadata; its title, question and curator come from Markdown.

Generated paths must match the explicit `publish-files.json` allowlist. The topic template, `topics/{topic-id}/index.html`, expands only to validated topic IDs from regular Markdown files in `content/topics/`. The BIP template, `bips/{bip-number}/index.html`, expands only to validated numeric catalog identities. Forum thread pages expand only to validated numeric Delving topic IDs in the saved observation. A second dossier needs only a new Markdown file; it cannot add scripts, inherited assets or arbitrary output paths. The current dossier is <http://127.0.0.1:8080/topics/post-quantum-security/>. The stylesheet, local BIP search script and self-hosted Inter font/license are explicit static entries; [brand provenance](docs/brand-provenance.md) records the font and token source.

```sh
npm test
```

The suite builds twice in fresh source trees and compares every output byte, rehearses Markdown-only contributions and local topic previews, verifies validation and escaping, and checks automation/output isolation with credentials removed and outbound TCP disabled for the build.

## Curate a dossier

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the Markdown contract and pull-request preview steps. Copy [docs/topic-example.md](docs/topic-example.md) into `content/topics/` to add a topic. Source order and notes live in that file; importer hints do not fetch data. Draft entries stay in the Markdown and are omitted entirely from generated pages.

[Approved source readers](docs/source-readers.md) describe the opt-in refresh command, request bounds, stable event identities and mail alias evidence. Run collection explicitly when you want to update the saved observations:

```sh
npm run refresh
npm run build
```

Refresh makes bounded anonymous public-source requests and atomically saves separate machine records. A failed source retains its last successful data and date; the build displays that source as stale while other sources remain usable. Refresh exits 1 for any failed source after saving partial results, so run the offline build separately even after that exit if you want to preview the failure status. It never publishes or edits Markdown. Collection schedules and deployment remain separate release work.

## Pinned BIP data

[The BIP importer](docs/bip-import.md) documents the included metadata-only `data/bips.json`, its exact bitcoin/bips commit and bounded first-parent history. `npm run import:bips -- --repository PATH --pin COMMIT --snapshots 33` reconstructs it from a local Git object database without fetching or executing upstream code. Both offline build modes render the pinned catalog at <http://127.0.0.1:8080/bips/> and stable numbered pages such as <http://127.0.0.1:8080/bips/3/>. The index searches by number, current title or historical title. All rows and links remain in static HTML without JavaScript. Detail pages distinguish upstream status, source-labelled dates and observed changes, with pinned specifications, comparisons and actual changed-file links.

## Public Core Projects

Open <http://127.0.0.1:8080/projects/> after an offline build. The view currently
tracks Process Separation #8 through the supported anonymous Projects REST API,
filtered to the public bitcoin/bitcoin repository. It shows item IDs, upstream
labels, source links, upstream item timestamps and observed field changes.
[Coverage and access evidence](docs/project-coverage.md) explains the distinct
anonymous and existing-credential results.

```sh
npm run refresh:projects
npm run build
```

Refresh is opt-in. It checks project and repository public flags before items,
reads one window of at most 20 items, and atomically saves allowlisted public
fields in `data/projects.json`. Missing items do not imply deletion; an empty
filtered window, partial coverage and failed access have distinct text. Failure
exits 1 after retaining the last successful observation and date, so run the
offline build separately to preview stale status. A lock excludes overlapping
refreshes. `--snapshot PATH` selects a separate saved file for refresh tooling;
the site build always reads its repository's `data/projects.json`. No schedule,
credential installation, API mutation or deployment is included.

## Delving Bitcoin forum

Open <http://127.0.0.1:8080/forum/> to browse active discussions, Delving’s
categories and tags, participant profiles, and the sampled posts with the most
thumbs-ups and hearts. Thread pages link to the original topic and individual
posts. Participant counts combine public display names and handles by Discourse
account ID. Discussion activity uses a seven-day view; week-over-week increases
are shown once the continuous sample spans both weeks. Add a Delving topic
permalink with `Importer: discourse` to any dossier to include the same thread
summary in its reading list. The summary uses the saved Forum snapshot and
adds no API requests. The existing per-thread reader still collects replies
and verified revisions for quiet threads outside that sample.

```sh
npm run refresh:forum
npm run build
```

A refresh reads at most three pages of public posts, one page of topic
metadata, and the category list when its seven-day cache expires. An
incremental refresh stops paging posts as soon as it reaches a previous
observation. It retains up to 30 days or 6,000 observed posts in `data/forum.json`
and marks partial coverage. Reaction totals are the last counts seen on each
post. The offline build serves these counts from the saved snapshot. It also
shows when a refresh could only keep prior activity.

## Browser verification

With a preinstalled Chrome/Chromium executable and an authorized evidence directory, run the optional native UI gate after building:

```sh
npm run build:fixture
UI_EVIDENCE_DIR=/absolute/path/to/evidence BROWSER_EXECUTABLE=/usr/bin/google-chrome npm run test:ui
```

This opens a fresh temporary profile with Chrome's sandbox enabled. It captures the homepage and dossier at 390/1440 CSS pixels, 100%/200% root text size (computed 16/32px), and light/dark system appearance. Viewport size and device pixel scale remain fixed when enlarging text. The evidence directory receives full-page PNGs, enlarged-phone focus captures and `matrix.json` with image hashes, observed layout, keyboard focus and link destinations. Profiles and the local test server are cleaned up afterward.

The gate serves only `_site/` by default; `UI_SITE_ROOT=/absolute/path/to/built-site` selects an isolated artifact. It checks keyboard activation of each approved source URL and the first imported activity link against offline destination fixtures at the browser request boundary; it does not fetch or verify upstream page content or availability. `UI_SOURCE_STATES=stale,ok,unverified` additionally asserts those dossier states and the visible synthetic-data label when verifying a synthetic snapshot. Ordinary `npm test` and the build remain browser-independent and offline.

Run the BIP matrix with the same browser/evidence variables and `npm run test:bips-ui`. It checks index/detail at 390/1440, 100%/200% text and both appearances under a simulated `/bitcoin-watch/` deployment prefix. It verifies number/title lookup, empty/reset, intact heading words, accessible status labels, keyboard entry, direct revision anchors and evidence-link activation. Index captures include the full unfiltered first viewport and a full-page numbered lookup; all unfiltered rows are checked for overflow. `matrix.json` records that capture state and the exact served-file/catalog hashes. External navigation uses offline destination fixtures and makes no upstream availability or scroll claim.

For labelled synthetic long-title, rename and missing-field cases, run `node tests/build-bip-ui-fixture.mjs /absolute/authorized/fixture-directory`, then set `UI_SITE_ROOT` to its `_site/` and `UI_BIP_CATALOG` to its `data/bips.json` when running the BIP matrix. This builds a separate local artifact; the checked-in catalog remains factual pinned upstream data.

After `npm run build`, run `npm run test:projects-ui` with the same browser and
evidence variables. It checks the real saved Projects route plus labelled
synthetic public/long-title, empty, unavailable and last-good states at 390/1440,
100%/200% text and both appearances. It verifies direct entry under
`/bitcoin-watch/`, source-labelled coverage, intact headings, visible keyboard
focus, and board/item link activation against offline destination fixtures.
The gate uses the existing native Chrome protocol helper with its sandbox
enabled, saves screenshot/served-file hashes and cleanup evidence, and makes no
claim about an external page's current availability.

## Automation boundary

The preview workflow verifies manual runs and same-fork pull requests scoped to `LuganoPlanB/bitcoin-watch`, with read-only repository permission. It runs the offline suite and saves a deterministic `_site/` fixture preview as an Actions artifact for seven days. The separate [Pages release workflow](docs/release.md) proposes six-hour anonymous collection, persistent public snapshots, offline verification and Pages publication on the fork's reviewed current default branch after approved legacy quarantine. No branch rename is required. No Actions, branch or Pages setting is changed by these files. [The isolation audit](legacy/README.md) records where inherited workflows, API functions and ownership files are preserved. Other inherited source is excluded from the build. No search pings or custom-domain configuration are included.
