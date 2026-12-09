import { createHash } from 'node:crypto';
import { escapeHtml as esc, page } from './page.mjs';
import { lineLabel, publicName, revisionContributors, validLineCounts } from './contributions.mjs';

const upstream = 'https://github.com/bitcoin/bips';
const sha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const source = (commit, path) => `${upstream}/blob/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`;
const metadataKeys = ['title', 'status', 'type', 'layer', 'assigned', 'created'];
const nullableText = (value) => value === null || typeof value === 'string' && value.length > 0 && value.length <= 2048;
const validTime = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const documentPath = (path, number) => typeof path === 'string' && /^bip-\d{4,}\.(md|mediawiki)$/.test(path) && Number(path.match(/\d+/)[0]) === number;
const adjunctPath = (path, number) => typeof path === 'string' && /^bip-\d{4,}\/[^\u0000-\u001f\u007f\\]+$/.test(path) && !path.split('/').includes('..') && Number(path.match(/\d+/)[0]) === number;
const metadata = (value) => value && metadataKeys.every((key) => Object.hasOwn(value, key) && nullableText(value[key]));
const fail = () => { throw new Error('Invalid BIP catalog: require pinned bitcoin/bips metadata, numbered identities and exact source/revision URLs.'); };

/** Validate saved evidence before it can create output paths or browser links. */
export function validateBipCatalog(catalog) {
  if (catalog?.schemaVersion !== 1 || catalog.source?.repository !== 'bitcoin/bips' || catalog.source.repositoryUrl !== upstream || !sha(catalog.source.pin) || !validTime(catalog.source.pinCommittedAt)) fail();
  if (catalog.source.provenance !== undefined && catalog.source.provenance !== 'synthetic') fail();
  if (!Array.isArray(catalog.revisions) || !catalog.revisions.length || catalog.revisions.length > 64 || !Array.isArray(catalog.proposals)) fail();
  const revisions = new Map();
  for (const [index, revision] of catalog.revisions.entries()) {
    if (!sha(revision.commit) || revisions.has(revision.commit) || !validTime(revision.committedAt) || revision.parentCommit !== (index ? catalog.revisions[index - 1].commit : null)) fail();
    if (revision.author !== undefined && (!index || !publicName(revision.author) || revision.author !== publicName(revision.author)
      || !validTime(revision.authoredAt) || typeof revision.merge !== 'boolean')) fail();
    revisions.set(revision.commit, { ...revision, index });
  }
  const history = catalog.coverage?.history;
  if (catalog.revisions.at(-1).commit !== catalog.source.pin || !history || history.baselineCommit !== catalog.revisions[0].commit || history.pin !== catalog.source.pin || history.snapshotCount !== revisions.size || history.transitionCount !== revisions.size - 1 || history.complete !== false) fail();
  const numbers = new Set();
  const validateAdjuncts = (files, number, commit, path) => {
    if (!Array.isArray(files)) fail();
    const seen = new Set();
    for (const file of files) {
      if (!adjunctPath(file.path, number) || seen.has(file.path) || !sha(file.blob) || file.sourceUrl !== source(commit, file.path) || file.association?.kind !== 'proposal-relative-link' || file.association.documentPath !== path || typeof file.association.reference !== 'string') fail();
      seen.add(file.path);
    }
  };
  for (const proposal of catalog.proposals) {
    const number = proposal.number;
    if (!Number.isSafeInteger(number) || number < 1 || numbers.has(number) || proposal.id !== `bip-${number}` || !documentPath(proposal.path, number) || !metadata(proposal.metadata) || typeof proposal.present !== 'boolean' || !revisions.has(proposal.sourceCommit) || proposal.sourceUrl !== source(proposal.sourceCommit, proposal.path) || !sha(proposal.blob) || !Array.isArray(proposal.history) || !proposal.history.length) fail();
    if (proposal.present && proposal.sourceCommit !== catalog.source.pin) fail();
    numbers.add(number);
    validateAdjuncts(proposal.adjuncts, number, proposal.sourceCommit, proposal.path);
    let previousIndex = -1;
    for (const event of proposal.history) {
      const revision = revisions.get(event.commit);
      if (!revision || revision.index <= previousIndex || event.id !== `bip-${number}:${event.commit}` || !['baseline', 'first-seen', 'revision', 'absent', 'reappeared'].includes(event.kind) || event.parentCommit !== revision.parentCommit || event.committedAt !== revision.committedAt || !documentPath(event.path, number) || event.commitUrl !== `${upstream}/commit/${event.commit}`) fail();
      if ((event.kind === 'baseline') !== (revision.index === 0) || !Array.isArray(event.diffs)) fail();
      if (event.lines !== undefined && (event.kind === 'baseline' || !validLineCounts(event.lines))) fail();
      if (event.kind === 'absent' ? event.sourceUrl !== null || event.metadata !== null : !metadata(event.metadata) || event.sourceUrl !== source(event.commit, event.path) || !sha(event.blob)) fail();
      if (event.previousPath !== null && !documentPath(event.previousPath, number)) fail();
      if (event.previousSourceUrl !== null && event.previousSourceUrl !== source(event.parentCommit, event.previousPath)) fail();
      const compare = event.kind === 'baseline' ? null : `${upstream}/compare/${event.parentCommit}...${event.commit}`;
      if (event.compareUrl !== compare || event.diffUrl !== (event.diffs[0]?.url ?? null)) fail();
      for (const diff of event.diffs) if (!(documentPath(diff.path, number) || adjunctPath(diff.path, number)) || diff.url !== `${compare}#diff-${hash(diff.path)}`) fail();
      validateAdjuncts(event.adjuncts, number, event.commit, event.path);
      const change = event.changes;
      if ((event.kind === 'revision') !== (change !== null)) fail();
      if (change !== null && (!change || !Array.isArray(change.metadata) || !change.metadata.every((key) => metadataKeys.includes(key) && key !== 'status') || !['header', 'body', 'path'].every((key) => typeof change[key] === 'boolean') || !Array.isArray(change.adjuncts) || !change.adjuncts.every((path) => adjunctPath(path, number)) || change.status !== null && (!['changed', 'appeared', 'missing'].includes(change.status.kind) || !nullableText(change.status.before) || !nullableText(change.status.after)))) fail();
      previousIndex = revision.index;
    }
    if (proposal.lastObservedChange !== null && (!proposal.lastObservedChange || !proposal.history.some((event) => event.kind !== 'baseline' && event.commit === proposal.lastObservedChange.commit && event.committedAt === proposal.lastObservedChange.committedAt))) fail();
  }
  if (catalog.coverage.parsedProposals !== catalog.proposals.filter((proposal) => proposal.present).length) fail();
  return catalog;
}

const short = (commit) => commit.slice(0, 12);
const day = (value) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const when = (value) => `${day(value)}, ${new Date(value).toISOString().slice(11, 16)} UTC`;
const time = (value, detailed = false) => `<time datetime="${esc(value)}">${esc(detailed ? when(value) : day(value))}</time>`;
const status = (value) => value === null ? '<span class="bip-missing">Not supplied in header</span>' : `<span class="bip-status">${esc(value)}</span>`;
const title = (proposal) => proposal.metadata.title ?? `BIP ${proposal.number} (title not supplied)`;
const synthetic = (catalog) => catalog.source.provenance === 'synthetic' ? '<p class="observation-provenance">Synthetic BIP fixtures for local verification. These revision links are test destinations.</p>' : '';

function coverage(catalog) {
  return `<details class="bip-coverage"><summary>Snapshot and history coverage</summary>
      <p>Source: <a href="${upstream}/commit/${catalog.source.pin}">bitcoin/bips at <code>${short(catalog.source.pin)}</code></a>, committed ${time(catalog.source.pinCommittedAt, true)}.</p>
      <p>${catalog.coverage.parsedProposals} proposals at the pin. ${catalog.coverage.history.snapshotCount} first-parent snapshots cover ${catalog.coverage.history.transitionCount} transitions, from ${time(catalog.revisions[0].committedAt)} to ${time(catalog.source.pinCommittedAt)}. Earlier history and individual side-branch commits are outside this window.</p>
      <p>A baseline is an observation, not creation or last modification. Upstream status, a metadata edit, implementation and network activation are distinct facts.</p>
    </details>`;
}

function bipContributors(events, revisions) {
  return revisionContributors(events.filter((event) => event.kind !== 'baseline').map((event) => ({
    author: revisions.get(event.commit)?.author ? { name: revisions.get(event.commit).author } : null,
    at: event.committedAt, revision: event.commit, lines: event.lines,
  })), {
    heading: 'BIP revision authors', unit: 'observed commit',
    coverage: 'Git author names on the pinned first-parent history. Dates use commit time. Lines are additions and deletions in numbered BIP documents. A merge credits its recorded commit author for the net change.',
  });
}

function indexPage(catalog, siteTitle, revisions) {
  return page({ title: `BIP index · ${siteTitle}`, description: 'Find a Bitcoin Improvement Proposal by number or title and follow its pinned source history.', base: '../', siteTitle, body: `    <section class="bip-index" aria-labelledby="bip-index-title">
      <h1 id="bip-index-title">BIP index</h1>
      <p class="lede">Look up a proposal and follow its source history.</p>
      ${synthetic(catalog)}
      <form class="bip-search" hidden role="search">
        <label for="bip-query">Find by BIP number or title</label>
        <div class="bip-search-controls"><input id="bip-query" type="search" name="q" placeholder="e.g. 32 or Taproot" autocomplete="off" aria-describedby="bip-results"><button type="reset">Clear search</button></div>
      </form>
      <p id="bip-results" class="meta" role="status" aria-live="polite">${catalog.proposals.length} proposals</p>
      <noscript><p>All proposals are listed below. Use your browser’s Find command to search this page.</p></noscript>
      <p class="meta">Upstream header status is shown verbatim. Change dates cover ${catalog.coverage.history.transitionCount} observed transitions; earlier history is outside this index.</p>
      ${coverage(catalog)}
      ${bipContributors(catalog.proposals.flatMap((proposal) => proposal.history), revisions)}
      <div class="bip-column-heads" aria-hidden="true"><span>BIP</span><span>Proposal</span><span>Upstream status</span><span>Last observed change</span></div>
      <ul class="bip-list">${catalog.proposals.map((proposal) => `<li class="bip-row" data-number="${proposal.number}" data-search="${esc([title(proposal), ...proposal.history.map((event) => event.metadata?.title ?? '')].join(' ').normalize('NFKC').toLowerCase())}">
        <span class="bip-number">BIP ${proposal.number}</span>
        <div class="bip-row-title"><a href="./${proposal.number}/">${esc(title(proposal))}</a>${proposal.present ? '' : '<p class="meta">Not present at this pin</p>'}</div>
        <div class="bip-row-status"><span class="bip-field-label">Upstream status</span>${status(proposal.metadata.status)}</div>
        <div class="bip-row-date"><span class="bip-field-label">Last observed change</span>${proposal.lastObservedChange ? time(proposal.lastObservedChange.committedAt) : '<span class="bip-missing">Baseline only</span>'}</div>
      </li>`).join('')}</ul>
      <p class="bip-empty" hidden>No matching BIPs. Try a number or a shorter part of the title, or clear the search.</p>
    </section>
    <script src="../assets/bip-search.js" defer></script>` });
}

function changeSummary(event) {
  if (event.kind === 'baseline') return 'Present at the start of this window. Earlier changes are not indexed.';
  if (event.kind === 'first-seen') return 'First seen within this window. This does not establish a creation date.';
  if (event.kind === 'absent') return 'The numbered document is absent from this snapshot.';
  if (event.kind === 'reappeared') return 'The numbered document is present again. No status transition is inferred across the gap.';
  const change = event.changes;
  const parts = [];
  if (change.status) parts.push(change.status.kind === 'missing' ? `Status header missing; previously “${change.status.before}”.` : change.status.kind === 'appeared' ? `Status header now supplied: “${change.status.after}”; previous status unknown.` : `Status changed from “${change.status.before}” to “${change.status.after}”.`);
  if (change.metadata.length) parts.push(`Other metadata changed: ${change.metadata.join(', ')}.`);
  if (change.header && !change.status && !change.metadata.length) parts.push('Header edited; selected metadata is unchanged.');
  if (change.body) parts.push('Document body edited.');
  if (change.path) parts.push(`Source path changed from ${event.previousPath} to ${event.path}.`);
  if (change.adjuncts.length) parts.push('Associated files or their links changed.');
  return parts.join(' ') || 'Source bytes changed; selected metadata is unchanged.';
}

function detailPage(catalog, proposal, siteTitle, revisions) {
  const number = proposal.number;
  return page({ title: `BIP ${number}: ${title(proposal)} · ${siteTitle}`, description: `Upstream header status and bounded source revision history for BIP ${number}.`, base: '../../', siteTitle, body: `    <nav class="bip-breadcrumb" aria-label="Breadcrumb"><a href="../">BIP index</a> <span aria-hidden="true">/</span> <span>BIP ${number}</span></nav>
    <article class="bip-detail">
      <h1><span class="bip-identifier">BIP ${number}</span> ${esc(title(proposal))}</h1>
      ${synthetic(catalog)}
      ${proposal.present ? '' : '<p class="observation-provenance">This document is not present at the pinned snapshot. The metadata below was last seen at the linked source commit.</p>'}
      <dl class="bip-metadata"><div><dt>Upstream status</dt><dd>${status(proposal.metadata.status)}</dd></div><div><dt>Last observed change</dt><dd>${proposal.lastObservedChange ? time(proposal.lastObservedChange.committedAt, true) : 'No change observed in this window; baseline only.'}</dd></div>${['type', 'layer', 'assigned', 'created'].map((key) => `<div><dt>${key[0].toUpperCase() + key.slice(1)}${['assigned', 'created'].includes(key) ? ' (header)' : ''}</dt><dd>${proposal.metadata[key] === null ? 'Not supplied in header' : esc(proposal.metadata[key])}</dd></div>`).join('')}</dl>
      <p class="bip-source-action"><a href="${esc(proposal.sourceUrl)}">Read BIP ${number} specification at <code>${short(proposal.sourceCommit)}</code></a></p>
      <p><a href="#history">Revision history for BIP ${number}</a></p>
      ${coverage(catalog)}
      <section id="history" class="bip-history" aria-labelledby="bip-history-title" tabindex="-1"><h2 id="bip-history-title">Revision history</h2>
        <p>Newest observation first. Each link preserves its exact source revision; no proposal body is republished here.</p>
        ${bipContributors(proposal.history, revisions)}
        <ol>${[...proposal.history].reverse().map((event) => `<li id="revision-${event.commit}" tabindex="-1">
          <h3><a href="#revision-${event.commit}">${event.kind === 'baseline' ? 'Baseline observation' : event.kind === 'first-seen' ? 'First observed' : event.kind === 'absent' ? 'Document absent' : event.kind === 'reappeared' ? 'Document returned' : 'Source revision'}: ${time(event.committedAt, true)}</a></h3>
          <p>${esc(changeSummary(event))}</p>
          ${event.kind !== 'baseline' && revisions.get(event.commit)?.author ? `<p class="meta">Git ${revisions.get(event.commit).merge ? 'merge ' : ''}author: ${esc(revisions.get(event.commit).author)}${event.lines ? ` · ${lineLabel(event.lines)}` : ''}</p>` : ''}
          ${event.metadata ? `<p class="meta">Title at this revision: ${esc(event.metadata.title ?? 'Not supplied in header')}<br>Upstream status at this revision: ${status(event.metadata.status)}</p>` : ''}
          <ul class="bip-evidence"><li><a href="${event.commitUrl}">Commit <code>${short(event.commit)}</code></a></li>${event.sourceUrl ? `<li><a href="${event.sourceUrl}">Read BIP ${number} at this revision</a></li>` : ''}${event.previousSourceUrl ? `<li><a href="${event.previousSourceUrl}">Read BIP ${number} before this revision</a></li>` : ''}${event.compareUrl ? `<li><a href="${event.compareUrl}">Compare revisions <code>${short(event.parentCommit)}</code> to <code>${short(event.commit)}</code></a></li>` : ''}${event.diffs.map((diff) => `<li><a class="bip-file-diff" href="${event.commitUrl}#diff-${hash(diff.path)}">View change to <code>${esc(diff.path)}</code></a></li>`).join('')}</ul>
        </li>`).join('')}</ol>
      </section>
      ${proposal.adjuncts.length ? `<section class="bip-adjuncts" aria-labelledby="bip-adjunct-title"><h2 id="bip-adjunct-title">Linked supporting files</h2><p>Directly linked by this proposal in its numbered source directory.</p><ul>${proposal.adjuncts.map((file) => `<li><a href="${esc(file.sourceUrl)}"><code>${esc(file.path)}</code></a></li>`).join('')}</ul></section>` : ''}
    </article>` });
}

export function buildBipPages(catalog, siteTitle = 'Bitcoin Watch') {
  validateBipCatalog(catalog);
  const revisions = new Map(catalog.revisions.map((revision) => [revision.commit, revision]));
  const files = { 'bips/index.html': indexPage(catalog, siteTitle, revisions) };
  for (const proposal of catalog.proposals) files[`bips/${proposal.number}/index.html`] = detailPage(catalog, proposal, siteTitle, revisions);
  return files;
}
