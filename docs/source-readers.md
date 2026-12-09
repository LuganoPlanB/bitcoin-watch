# Approved source readers

Source collection is separate from the offline build. Importing the reader modules does not fetch anything, write files, edit Markdown or start background work. `readTopicSources(topics, options)` in `scripts/lib/topic-sources.mjs` accepts topics from `loadTopics()` and returns separate observations keyed by topic and entry ID. `collectSourceSnapshot()` adds independent per-source outcomes, and `refreshSourceSnapshot()` persists them through a locked atomic replacement.

Only published entries with a supported `Importer` hint can fetch. Plain URLs, X posts, unknown hints and drafts make no requests. The curated URL stays the primary URL, even when an upstream response has a different title or verified aliases. Metadata never replaces a curator's title, notes or reading order.

## Bounds and event identity

Every request is an anonymous GET, with credentials omitted, no authorization header and no redirects. A ten-second deadline covers headers and body. Each decoded response body is capped at 1 MiB. Requests are sequential; there are no retries or background requests. Tests inject fetch and checked time; collection does not inspect environment credentials. Options may lower these bounds but cannot raise them.

| Importer | Requests and supported scope | Stable event identity and event date |
| --- | --- | --- |
| `discourse` | One `https://delvingbitcoin.org/t/{topic-id}.json` request, plus at most one `/t/{topic-id}/posts.json` request for missing IDs from the latest 20 posts in its visible stream. Both responses must match the curated topic. | Post ID plus creation, or post ID plus upstream revision number for an edit. Uses `created_at` and `updated_at` respectively. |
| `mail` | One raw message for a supported primary archive URL, plus at most three explicitly configured candidate aliases. | Exact header Message-ID, retaining case. Publication time is the message's Date header. |
| `github` | One first-page GET to `/repos/{owner}/{repo}/commits?per_page=30&page=1`; repository must be explicitly configured and match the curated repository URL. | Configured owner/repo plus commit SHA. Uses the commit's committer timestamp. |

`checkedAt` records when collection was attempted; it is never an event date. Replaying a known event ID preserves its first observed upstream event time. An edit's next revision gets a separate event; a check by itself creates no activity. Events missing from a later window remain retained. No reader infers source deletion, consensus, BIP status, activation, total repository activity or board progress.

Delving coverage records the observed recent posts, known stream size and whether that visible stream fits the window. Every selected post must resolve with a matching ID, topic and valid timestamps before advancing the last successful check. Older saved events remain available after they fall outside the window. The GitHub window describes the current default branch's first page of commits; it does not claim complete repository history, pull requests, issues, all branches or Projects coverage. Even an empty page is only the observed commit window.

Delving revision attribution uses the public revision endpoint, independently of the original post author. Each check inspects at most 12 visible revision candidates per discussion, starting with the latest revision of the opening and recent posts. The dossier lists saved attributed edits and the most recent verified edit time. Counts come from Markdown body lines marked in the published diff. Missing or hidden diffs leave line counts unavailable. Previously verified attribution and the current post observation survive a failed revision lookup. The snapshot stores public attribution, timestamps and counts.

## Mail evidence and configuration

The supported public-inbox URLs are `https://gnusha.org/pi/bitcoindev/{message-id}/` and `https://gnusha.org/pi/bitcoin-dev/{message-id}/`. The reader appends `raw` and requires its single Message-ID header to match the URL's decoded ID. Folded headers are supported. Body text, subject, date, archive search results and Google Groups permalink tokens cannot prove identity. Missing, duplicate or mismatched IDs leave the record unverified and produce no message event.

`data/source-readers.json` holds machine-reader configuration separately from Markdown:

```json
{
  "topics": {
    "example-topic": {
      "repository-entry": { "repository": "bitcoin/bitcoin" },
      "mail-entry": {
        "aliases": ["https://gnusha.org/pi/bitcoin-dev/proposal@example.org/"]
      }
    }
  }
}
```

An alias is verified only when both the primary and candidate raw headers prove the same exact Message-ID. A different proven ID is distinct and contributes no event to the primary. A missing ID on either side stays unverified. Editorial entries remain separate even if an alias is verified.

The approved Post Quantum Security Google Groups permalink currently has no supported raw Message-ID evidence. Its gnusha candidate remains explicitly unverified; its metadata is not substituted for the primary and creates no event for it. The original Google Groups URL stays usable. The candidate ID in an archive URL alone does not establish a relationship to the Google Groups message.

Run the deterministic reader gate with `node --test tests/source-readers.test.mjs`. The fixtures are synthetic representations of upstream payloads, with no live access or credentials. Public API references: [Discourse topic endpoint](https://docs.discourse.org/), [GitHub list commits](https://docs.github.com/en/rest/commits/commits#list-commits), [RFC 5322 message identification fields](https://www.rfc-editor.org/rfc/rfc5322#section-3.6.4). Live availability checks are separate observations.

## Explicit refresh, saved observations and retry

From the repository root, run `npm run refresh`. This is the only default command that contacts source services. It saves `data/source-observations.json`, separately from Markdown. The generated snapshot, lock and temporary files are ignored by Git. Run `npm run build` afterward to render the saved observations offline, then `npm run preview`. A missing snapshot produces an editorial dossier with a not-checked state and an empty activity list. No fixture observations ship as live data.

For a separate snapshot, use matching paths in both commands:

```sh
npm run refresh -- --snapshot /absolute/path/observations.json
npm run build -- --snapshot /absolute/path/observations.json
```

The collector processes each approved source independently. On timeout, rate limit, access restriction, malformed payload or other collection failure, it retains that source's last-good observations and `lastGoodAt`, updates the attempted `checkedAt`, and records a typed failure. A source that has never succeeded has an unavailable state and no last-good date. Other sources still update. Missing Message-ID proof remains unverified; loss of previously proven mail evidence makes the retained data stale. Missing mail dates are labeled separately from missing identity.

Refresh exits 1 if any source fails **after saving partial results**. Run the offline build separately to preview those statuses; do not chain it with `&&` if you want failure states to appear. Retry with the same refresh command. Successful recovery clears the failure and updates last-good time while retaining event dates. Unverified mail and plain-link records do not become false successful observations.

The dossier shows per-source last-success and latest-attempt times, stale status and coverage limits. Its separate activity list uses upstream event dates and original evidence links. `newEventIds` contains only newly observed stable IDs for the latest successful check; repeated checks create no new events. The activity list keeps history and shows at most the latest 100 observed events. A missing item in a bounded window is never a deletion. When the curator removes or drafts an entry, it is excluded from the next public snapshot and all public rendering.

A same-directory temporary file is fully written and synced before rename. A failed replacement leaves the old snapshot intact. A lock covers loading, collection and replacement; an overlapping refresh fails immediately instead of overwriting newer history. A process killed mid-refresh may leave a `.lock` or `.tmp-*` file. Inspect whether a refresh still runs before removing an abandoned lock, then retry. There is no automatic lock expiry. Invalid saved JSON is rejected rather than overwritten, and a rejected build leaves the previous `_site/` preview available. These guarantees cover process/file replacement behavior, not hardware power-loss recovery.

`npm run build:fixture` always ignores saved snapshots, including malformed ones. Programmatic tests persist synthetic observations with `provenance: "synthetic"`; a build consuming them displays an explicit synthetic-data label. A synthetic snapshot cannot be reused as live history. The tests exercise success, partial failure, recovery, immutable event dates, atomic replacement and an interleaved competing refresh with all held operations released.
