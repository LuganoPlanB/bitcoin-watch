import { page, escapeHtml as esc } from './page.mjs';
import { PROJECT_URL, validateProjectSnapshot } from './projects.mjs';
import { accountLabel, contributionDate, countLabel } from './contributions.mjs';

const when = (value) => `<time datetime="${esc(value)}">${esc(value.replace('T',' ').replace('.000Z',' UTC'))}</time>`;
// Let C++ scope names wrap at their separator while retaining source text and
// intact identifiers, including at enlarged phone text sizes.
const sourceTitle = (value) => esc(value).replaceAll('::', '::<wbr>');

function projectContributors(items) {
  const people = new Map();
  for (const item of items) {
    if (!item.author) continue;
    const person = people.get(item.author.id) ?? { author: item.author, issues: 0, pulls: 0, latest: '' };
    if (item.url.includes('/pull/')) person.pulls++;
    else person.issues++;
    if (item.openedAt && item.openedAt >= person.latest) {
      person.author = { ...item.author, name: item.author.name ?? person.author.name };
      person.latest = item.openedAt;
    }
    people.set(item.author.id, person);
  }
  const rows = [...people.values()].sort((a, b) => b.issues + b.pulls - a.issues - a.pulls
    || a.author.handle.localeCompare(b.author.handle, 'en'));
  const attributed = rows.reduce((total, person) => total + person.issues + person.pulls, 0);
  return `<section class="project-contributors" aria-labelledby="project-contributors-heading">
    <h2 id="project-contributors-heading">Contributors in this window</h2>
    ${rows.length ? `<p class="meta">Counts reflect issues and pull requests opened by each account in the saved window. GitHub does not identify who changed the board item in this feed.${attributed < items.length ? ` Author unavailable for ${items.length - attributed} items.` : ''}</p>
    <ul class="contributor-list">${rows.map((person) => `<li><strong>${accountLabel(person.author, 'https://github.com/')}</strong>
      <span class="meta">${countLabel(person.issues + person.pulls, 'item')} · ${countLabel(person.pulls, 'PR')} · ${countLabel(person.issues, 'issue')}${person.latest ? ` · Last opened ${contributionDate(person.latest)}` : ''}</span></li>`).join('')}</ul>`
    : '<p class="meta">Author attribution is unavailable in this saved observation.</p>'}
  </section>`;
}

export function buildProjectPages(snapshot, siteTitle = 'Bitcoin Watch') {
  if (snapshot) validateProjectSnapshot(snapshot);
  const lastGood = snapshot?.lastGoodAt;
  const coverage = snapshot?.coverage;
  const failure = { 'permission-or-unavailable': 'Public access was unavailable.', 'rate-limit': 'GitHub limited the requests.', network: 'The source could not be reached.', timeout: 'The source did not respond in time.', 'response-limit': 'The source response exceeded the reading limit.', 'invalid-data': 'The source response could not be verified.', http: 'The source returned an error.' }[snapshot?.error];
  const state = !snapshot ? 'Not yet observed' : snapshot.state === 'unavailable' ? 'Observation unavailable' : snapshot.state === 'stale' ? 'Refresh failed · showing last successful observation' : coverage.hasNextPage ? 'Partial coverage' : snapshot.items.length ? 'Observed window' : 'Verified empty window';
  return { 'projects/index.html': page({ title: `Bitcoin Core projects · ${siteTitle}`, siteTitle, description: 'Public Bitcoin Core project items with source links and explicit observation coverage.', base: '../', body: `    <section class="project-intro" aria-labelledby="project-heading">
      <h1 id="project-heading">Bitcoin Core projects</h1>
      <p class="lede">Follow public work through its original board and linked Bitcoin Core issues and pull requests.</p>
      <h2><a class="project-board-link" href="${PROJECT_URL}">${esc(snapshot?.board?.title ?? 'Process Separation')}</a></h2>
      <p>Public board from the Bitcoin organization. Items below are limited to the public <a href="https://github.com/bitcoin/bitcoin">bitcoin/bitcoin repository</a>.</p>
      ${snapshot?.provenance === 'synthetic' ? '<p class="observation-provenance">Synthetic project fixtures for local verification.</p>' : ''}
      <div class="project-coverage">
        <p class="project-state"><strong>${state}</strong></p>
        ${lastGood ? `<p>Last successful observation: ${when(lastGood)}.<br>Latest check: ${when(snapshot.checkedAt)}.</p>` : '<p>No successful item observation is available. Open the public board to read the source.</p>'}
        ${snapshot && snapshot.state !== 'ok' ? `<p>${failure} ${lastGood ? 'Previously verified items and their dates are retained.' : 'Access failure is not an empty project.'} Use the board link for the current source.</p>` : ''}
        <p>One window of up to 20 items, filtered to bitcoin/bitcoin. ${coverage?.hasNextPage ? 'More pages exist; this is a partial view.' : coverage ? 'No further page was reported for this filtered window.' : 'Item coverage has not been established.'} This is not a progress measure. Missing items do not establish removal.</p>
      </div>
    </section>
    ${snapshot?.items.length ? projectContributors(snapshot.items) : ''}
    <section class="project-items" aria-labelledby="project-items-heading">
      <h2 id="project-items-heading">Observed items</h2>
      ${snapshot?.items.length ? `<ul class="project-item-list">${snapshot.items.map((item) => `<li id="item-${item.id}">
        <h3><a href="${esc(item.url)}">${sourceTitle(item.title)}</a></h3>
        <p class="meta">Project item <code>${esc(item.id)}</code> · bitcoin/bitcoin</p>
        ${item.author ? `<p class="meta contribution-credit">Opened by ${accountLabel(item.author, 'https://github.com/')}${item.openedAt ? ` · ${contributionDate(item.openedAt)}` : ''}</p>` : ''}
        <p><span class="project-field">Upstream labels:</span> ${item.labels.length ? item.labels.map(esc).join(' · ') : 'None returned'}</p>
        <p class="meta">Upstream item updated: ${when(item.updatedAt)}<br>Last observed: ${when(lastGood)}</p>
      </li>`).join('')}</ul>` : `<p>${snapshot?.state === 'ok' ? coverage.hasNextPage ? 'No items returned in this partial window. Further pages exist.' : 'No public bitcoin/bitcoin items were returned in the verified filtered window. This does not measure work elsewhere on the board.' : 'Items are unavailable in this observation. The public board remains the source.'}</p>`}
    </section>
    <section class="project-changes" aria-labelledby="project-changes-heading">
      <h2 id="project-changes-heading">Observation history</h2>
      <p class="meta">Up to 200 retained observations. First seen is a collection baseline, not an item creation date. Changes describe fields observed between successful checks, not all upstream activity.</p>
      ${snapshot?.events.length ? `<ol class="activity-events">${[...snapshot.events].reverse().map((event) => `<li><a href="${esc(event.url)}">${esc(event.title)}</a><br>${event.kind === 'first-observed' ? 'First observed in this collection' : `Change observed: ${event.changes.map(esc).join(', ')}`}<br>Observed: ${when(event.observedAt)}<br><span class="meta">Upstream item updated: ${when(event.upstreamUpdatedAt)}</span></li>`).join('')}</ol>` : '<p>No successful item observations have been recorded.</p>'}
    </section>` }) };
}
