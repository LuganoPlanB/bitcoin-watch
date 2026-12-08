# Curating Bitcoin Watch

Edit one Markdown file per dossier in `content/topics/`. A plain public link and an editorial note are a complete source entry. You do not need an importer, API credentials, JavaScript changes or an edit to the publish manifest.

## Topic format

Copy [docs/topic-example.md](docs/topic-example.md) into `content/topics/your-topic.md`. Replace its title, topic ID, curator, introduction and sources. The supported Markdown subset uses a title, entry headings, standalone links and plain prose paragraphs:

```md
# A research question
ID: a-research-question
Curator: Your name or editorial team

Explain the question and suggest a starting point.

## primary-source
[A descriptive source title](https://example.org/public-source)

Explain why the reader should open this source.
```

Keep topic metadata immediately below the title and leave a blank line before the introduction. Each entry starts with `## stable-entry-id`, followed by its link, optional metadata, a blank line and its note. Notes and introductions may contain several paragraphs. Prose is rendered as text: HTML and inline Markdown formatting are not interpreted. Use the standalone source link for the entry's clickable title.

Topic and entry IDs use lowercase letters, digits and single hyphens, with a maximum length of 80 characters. IDs must be unique within their scope: topic IDs across files, entry IDs within a topic. Keep them unchanged when correcting a URL, title or note, and when moving an entry. A filename can change without changing the route. These identifiers also provide the future history keys; generated observations must remain separate from this editorial file.

The topic ID `a-research-question` produces `/topics/a-research-question/`. Entry `primary-source` is directly linkable at `/topics/a-research-question/#primary-source`. Use a relative deployment prefix if the site is hosted below a repository path. The file's section order is the reading order. To reorder sources, move their complete sections without renaming the IDs.

## Optional source metadata

Put any metadata between the source link and the blank line before the note:

```md
## discussion
[An author-named discussion](https://example.org/discussion)
Attribution: The source author or discussion participants
Importer: discourse
Date: 2026-12-08
Status: published

Explain how this source relates to the research question.
```

All four fields are optional. `Attribution` names the source's author or participants; the dossier always credits its curator. `Date` is a known source date in `YYYY-MM-DD` form, not the date a curator added the link. Omit unknown dates. `Importer` is an optional lowercase hyphenated type hint, such as `discourse`, `mail` or `github`; the offline build does not collect metadata. An ordinary link works without it.

`Status` defaults to `published`. Use `Status: draft` for an unapproved candidate. The complete draft entry, including its link, title and note, is excluded from all public preview output. This is editorial publication control; a Markdown file in a public repository is itself public, so keep private notes elsewhere. X article editor and compose routes cannot be published; retain the candidate as draft until a curator supplies a public permalink. A draft can be included while the remaining sources are reviewed.

Use only HTTP(S) source URLs without embedded credentials. Missing titles, notes, duplicate IDs, invalid IDs or dates, and a published editor route fail the build with the Markdown filename and line. Correct the named file and rebuild. Validation runs before replacing `_site/`, so a rejected edit leaves the previous preview available; that older output does not represent the rejected edit.

## Preview and review a Markdown pull request

1. Make the editorial change on a local branch. Add a plain link and note, move complete source sections, or add a new dossier by copying the example. For a second topic, choose a unique topic ID and save the file inside `content/topics/`.
2. From the repository root run `npm test` and `npm run build:fixture`. These commands require Node.js 20+ and no dependency install, credentials or network access.
3. Run `npm run preview` and open `http://127.0.0.1:8080/topics/YOUR-TOPIC-ID/`. Follow the changed source links, confirm notes and reading order, and check entry anchors. `PORT=8081 npm run preview` uses another port. Stop with Ctrl+C.
4. In the PR description, name the changed dossier, its preview path and entry IDs, explain the editorial reason, and record the commands and results. A reviewer checks out the same proposed revision and repeats the local build and preview before merge. Review the rendered change alongside the Markdown diff.

Same-fork pull requests run the read-only fixture workflow. On the PR's Actions run, download `bitcoin-watch-preview-COMMIT`, extract it into a separate directory and serve that directory with a local static server. The artifact contains only `_site/` contents, expires after seven days and deliberately excludes collected observations. Match the run's head revision and PR before reviewing it. The steps above also provide a local preview; previews are not automatically deployed. Opening a PR and deployment use the repository's separate release process. Generated `_site/` output is ignored and should not be committed.

To rehearse the contributor cases in an isolated temporary source tree without changing your dossier, run:

```sh
node --test tests/curation.test.mjs
```

This checks adding a plain link, swapping the first two source sections while preserving IDs, adding a second topic from the example, serving both stable topic routes, rejecting duplicate IDs and a published editor URL with file-specific errors, and retaining the last successful preview after invalid edits.
