# Bitcoin Watch

A topic-first Bitcoin protocol research index. [PRODUCT.md](PRODUCT.md) describes the reader and curation model; [DESIGN.md](DESIGN.md) defines the reading surfaces.

## Local build and preview

Use Node.js 20 or newer. The build, preview and tests use Node's standard library; no dependency installation, credentials or network access are required.

```sh
npm run build:fixture
npm run preview
```

Open <http://127.0.0.1:8080/>. Set `PORT=8081` to choose another local port. Stop the preview with Ctrl+C. You can also open `_site/index.html` directly in a browser.

`npm run build` is offline too. It reads site metadata at `data/bitcoin-watch.json`, curated Markdown in `content/topics/` and an optional saved source snapshot at `data/source-observations.json`. It emits the complete site into **`_site/`**, replacing any previous output after validation. Serve or publish only `_site/`, never the repository root. `npm run build:fixture` explicitly ignores collected snapshots for a deterministic editorial preview. With no saved snapshot, the dossier says that updates have not been checked. The featured topic is selected by its stable `featuredTopicId` in the site metadata; its title, question and curator come from Markdown.

Generated paths must match the explicit `publish-files.json` allowlist. Its sole topic template, `topics/{topic-id}/index.html`, expands only to validated topic IDs from regular Markdown files in `content/topics/`. It is not a filesystem wildcard. A second dossier needs only a new Markdown file; it cannot add scripts, inherited assets or arbitrary output paths. The current dossier is <http://127.0.0.1:8080/topics/post-quantum-security/>. The stylesheet and self-hosted Inter font/license are explicit static entries; [brand provenance](docs/brand-provenance.md) records their pinned source.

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

## Browser verification

With a preinstalled Chrome/Chromium executable and an authorized evidence directory, run the optional native UI gate after building:

```sh
npm run build:fixture
UI_EVIDENCE_DIR=/absolute/path/to/evidence BROWSER_EXECUTABLE=/usr/bin/google-chrome npm run test:ui
```

This opens a fresh temporary profile with Chrome's sandbox enabled. It captures the homepage and dossier at 390/1440 CSS pixels, 100%/200% root text size (computed 16/32px), and light/dark system appearance. Viewport size and device pixel scale remain fixed when enlarging text. The evidence directory receives full-page PNGs, enlarged-phone focus captures and `matrix.json` with image hashes, observed layout, keyboard focus and link destinations. Profiles and the local test server are cleaned up afterward.

The gate serves only `_site/` by default; `UI_SITE_ROOT=/absolute/path/to/built-site` selects an isolated artifact. It checks keyboard activation of each approved source URL and the first imported activity link against offline destination fixtures at the browser request boundary; it does not fetch or verify upstream page content or availability. `UI_SOURCE_STATES=stale,ok,unverified` additionally asserts those dossier states and the visible synthetic-data label when verifying a synthetic snapshot. Ordinary `npm test` and the build remain browser-independent and offline.

## Automation boundary

The only active workflow definition is manual fixture verification scoped to `LuganoPlanB/bitcoin-watch`, with read-only repository permission and no deployment. No Actions setting is enabled by this change. [The isolation audit](legacy/README.md) records where inherited workflows, API functions and ownership files are preserved. Other inherited source is excluded from the build. Scheduled collection, publishing destinations and search pings are deferred to a separate release decision.
