# Bitcoin Watch

<!-- impeccable:product-schema 1 -->

## Platform

web

## Purpose and reader

Bitcoin Watch is a public research index for people following Bitcoin protocol development. Its first reader arrives to understand a topic. They should be able to find the curator’s suggested starting point, see what has changed, and open the primary sources behind a claim. The first featured dossier is **Post Quantum Security**.

## The first visit

Lead the homepage with the featured dossier, a short editorial introduction and an entry into its reading list. Within the dossier, keep the curator’s reading order stable as new replies arrive. A separate dated activity list answers the returning reader’s question. Provide direct navigation to the full BIP index and Bitcoin Core projects.

## Curation

A maintainer edits one Markdown file per topic and submits a pull request. The file owns the topic title, introduction, ordered sources and the editor’s note on why each source matters. A plain link with a note is a complete entry. A source may represent a repository, forum thread, mailing-list message, BIP or other public resource.

An importer can enrich an approved entry with source metadata. Give entries stable identifiers so a URL correction or reordered list preserves history. Keep editorial notes and ordering in Markdown, and keep machine observations in separate records. The PR preview should show the reader-facing change. A second dossier should require only a new Markdown file when its sources use existing importers.

## Initial research material

| Candidate | Editorial treatment |
| --- | --- |
| [Design for a Bitcoin cryptography upgrade](https://delvingbitcoin.org/t/design-for-a-bitcoin-cryptography-upgrade/3338) | Discussion of a proposed upgrade. The public Discourse topic supports title and activity updates. |
| [Commit-Reveal for PQ Migration](https://delvingbitcoin.org/t/commit-reveal-for-pq-migration/2419) | A separate migration proposal. Preserve the thread identity even when later replies link to related work. |
| [Commit-Delay-Reveal — Lightweight PQ](https://groups.google.com/g/bitcoindev/c/252W5Cz6B6o/m/cl8Ng_3SCAAJ) | Keep the submitted message permalink. A [public mailing-list archive](https://gnusha.org/pi/bitcoindev/d7e18968-01c8-4005-bcb4-4c770e9f7f55n@googlegroups.com/) provides a candidate thread and raw mail. Match message IDs before treating two links as the same message. |
| [Post Quantum Recovery Framework](https://delvingbitcoin.org/t/post-quantum-recovery-framework/3099) | Link to Tadge Dryja’s recovery proposal and follow the Delving Bitcoin discussion. |
| X article, ID `2128649777311064065` | Draft candidate. The supplied URL is an editor route. Publish the entry when the curator supplies a public permalink. |

## BIPs and Core projects

Read numbered Markdown and MediaWiki files from a single revision of [bitcoin/bips](https://github.com/bitcoin/bips). Give each BIP a stable page keyed by number. Show the status from its header and link changes to their commit or diff. Attribute interpretations to their authors. A publication date, metadata edit, implementation and network activation are distinct events.

Track publicly readable boards associated with [Bitcoin Core](https://github.com/bitcoin/bitcoin/projects). During discovery, the public page showed zero open boards and the API returned seven associations with no readable records. Verify a board and its items using the intended collector credentials before promising automatic board updates. Support a curator-supplied link and an explicit coverage note when access is limited.

## Publishing

Use a static site with scheduled collection and source-linked snapshots as the proposed first release. Readers see the last successful observation when an importer fails. A failed refresh must never appear as a source deletion or as newly verified data. The product’s first release succeeds when a researcher can follow the dossier to original evidence and a maintainer can add a source through an ordinary Markdown PR.
