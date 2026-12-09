import { escapeHtml } from './page.mjs';
import { accountLabel, lineLabel, revisionContributors } from './contributions.mjs';

const forumProfiles = 'https://delvingbitcoin.org/u/';

const time = (value) => `<time datetime="${escapeHtml(value)}">${escapeHtml(value.slice(0, 16).replace('T', ' '))} UTC</time>`;
const failures = {
  timeout: 'The latest refresh timed out.', 'rate-limit': 'The source rate-limited the latest refresh.',
  'permission-or-unavailable': 'The source was restricted or unavailable during the latest refresh.',
  network: 'The latest refresh could not reach the source.', http: 'The source returned an error during the latest refresh.',
  'response-limit': 'The latest response exceeded the collection limit.', 'invalid-data': 'The latest response could not be verified.',
  unverified: 'The latest response did not prove the source identity.', collection: 'The latest refresh could not collect this source.',
  'unverified-date': 'The latest response did not provide a valid source date.',
};

/** Attach observations only to a currently published entry with the same curated URL and importer. */
export function topicSourceRecords(topic, snapshot) {
  return (snapshot?.records ?? []).filter((record) => record.topicId === topic.id && topic.entries.some((entry) =>
    entry.status === 'published' && entry.id === record.entryId && entry.url === record.primaryUrl && entry.importer === record.importer));
}

export function sourceStatus(entry, record) {
  if (!['discourse', 'mail', 'github'].includes(entry.importer)) return '';
  let text;
  const state = record?.state ?? 'not-checked';
  if (!record) text = 'Source updates have not been checked.';
  else if (['stale', 'unavailable'].includes(state)) {
    text = `<strong>${state === 'stale' ? 'Stale source observations.' : 'Source refresh unavailable.'}</strong> ${failures[record.error?.code] ?? failures.collection}
      ${record.lastGoodAt ? `Last successful check: ${time(record.lastGoodAt)}. Saved activity remains available.` : 'No successful source observation is recorded.'}
      Latest attempt: ${time(record.checkedAt)}.`;
  } else if (state === 'unverified') text = `${record.upstreamId ? 'Message date unverified. No dated activity was imported.' : 'Message identity unverified. Archive candidates have not been merged with this permalink.'} Last attempted: ${time(record.checkedAt)}.`;
  else if (state === 'ok') text = `Last successful check: ${time(record.lastGoodAt)}.`;
  else return '';
  if (['ok', 'stale'].includes(state)) {
    if (record.coverage.kind === 'topic-window' && !record.coverage.complete) text += ` Partial discussion window: ${record.coverage.returned} of ${record.coverage.totalKnown} known posts returned.`;
    if (record.coverage.kind === 'default-branch-commits-first-page') text += ' First page of default-branch commits; other repository activity is not covered.';
  }
  const status = `<p class="source-status meta" data-source-state="${state}">${text}</p>`;
  if (entry.importer !== 'github' || !record?.events.length) return status;
  const commits = record.events.filter(event => event.kind === 'repository-commit')
    .sort((a, b) => b.eventTime.localeCompare(a.eventTime) || a.id.localeCompare(b.id)).slice(0, 5);
  if (!commits.length) return status;
  return `${status}<details class="contributions">
    <summary>Recent repository commits</summary>
    <ul class="contributor-list">${commits.map(commit => `<li><a href="${escapeHtml(commit.primaryUrl)}">${escapeHtml(commit.summary)}</a>
      <span class="meta">${time(commit.eventTime)}</span></li>`).join('')}</ul>
  </details>`;
}

export function sourceActivity(topic, records) {
  const events = new Map();
  for (const record of records) {
    const entry = topic.entries.find((source) => source.id === record.entryId);
    for (const event of record.events) if (!events.has(event.id)) events.set(event.id, { ...event, sourceTitle: entry.title });
  }
  const editTime = (event) => event.revisionAt ?? event.eventTime;
  const all = [...events.values()].sort((a, b) => editTime(b).localeCompare(editTime(a)) || a.id.localeCompare(b.id));
  const edits = all.filter((event) => event.kind === 'post-edited');
  const unknown = edits.filter((event) => !event.actor).length;
  const contributors = revisionContributors(edits.map((event) => ({
    author: event.actor, at: editTime(event), revision: event.id, lines: event.lines,
  })), {
    heading: 'Delving Bitcoin revision authors', unit: 'observed edit', profileBase: forumProfiles,
    coverage: `Public revisions observed for opening and recent posts. Line counts measure Markdown body lines marked in each available diff.${unknown ? ` ${unknown} saved edits have no verified editor.` : ''}`,
  });
  return `<section id="_source-activity" class="source-activity" aria-labelledby="_source-activity-title">
    <h2 id="_source-activity-title">Source activity</h2>
    <p class="meta">Dates below come from the original sources. Check times are shown separately in the reading list.</p>
    ${contributors || (edits.length ? '<p class="meta">Editor attribution is unavailable for saved revisions.</p>' : '')}
    ${all.length ? `${all.length > 100 ? '<p class="meta">Showing the latest 100 observed events.</p>' : ''}<ol class="activity-events">
      ${all.slice(0, 100).map((event) => `<li>${time(editTime(event))}<a href="${escapeHtml(event.primaryUrl)}">${escapeHtml(event.summary)} — ${escapeHtml(event.sourceTitle)}</a>
        ${event.actor || event.kind === 'post-edited' ? `<span class="meta contribution-credit">${event.actor ? accountLabel(event.actor, forumProfiles) : 'Editor unavailable'}${event.lines ? ` · ${lineLabel(event.lines)}` : ''}</span>` : ''}</li>`).join('\n      ')}
    </ol>` : '<p>No imported activity yet. Open the sources above for the original discussion.</p>'}
  </section>`;
}
