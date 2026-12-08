# Bitcoin Watch design

Bitcoin Watch uses the [Plan B design system](https://plan-b.foundation/branding/). The homepage and dossier are reading surfaces. The BIP index is a lookup tool. Both should work as linkable static pages, including when a reader arrives directly at a BIP or discussion.

## Frame and typography

Use the shared Plan B typography and semantic color tokens. Inter sets headings, navigation and body. Use the system monospace stack for BIP identifiers, commit hashes and exact data values. The light theme uses the warm canvas `#fffefa`, deep ink `#030b20`, navy `#082952` and blue structure. Use the brand’s dark equivalents for dark appearance. Reserve gold for a small featured-topic accent. Check foreground contrast in both appearances, especially links and secondary dates.

## Homepage and dossier

Open with the featured topic title, the research question and a direct link into the reading list. Inside the dossier, place the curator’s introduction above a single ordered column of sources. Give each source a descriptive title, attribution, source type, date when known, and a short note explaining its relevance. A reader should be able to distinguish a proposal, a forum reply and an editorial note by their text.

Keep the reading measure around 65–75 characters. Use headings, spacing and fine rules to group material. Let the activity list show the event date and its source. Give collection time its own label when it is relevant. On phones, keep the same reading order and wrap long titles. On wider screens, a section outline may sit beside the article.

## Index and project views

Set the BIP number, title and verbatim upstream status on each index row. Use a separate date column for the last observed change. Narrow screens can stack the status and date under the title. A detail page links to the specification and revision diff. Use source labels for board fields and show when the collector last saw the item. Missing access, an empty board and a failed refresh need distinct text.

## Acceptance

Verify direct links, heading order, visible keyboard focus and the curator’s reading order at phone and desktop widths and enlarged text. Keep link labels meaningful out of context. Test long proposal titles, undated entries and stale sources in both appearances. A plain link without imported metadata must read as an intentional source entry.
