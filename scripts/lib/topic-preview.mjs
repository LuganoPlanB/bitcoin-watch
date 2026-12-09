import { escapeHtml, page, publicEntries } from './page.mjs';
import { sourceActivity, sourceStatus, topicSourceRecords } from './source-presentation.mjs';
import { curatedForumSummary } from './forum-threads.mjs';

function sourceLabel(entry) {
  const host = new URL(entry.url).hostname.replace(/^www\./, '');
  if (entry.importer === 'discourse') return `Discussion · ${host}`;
  if (entry.importer === 'mail') return 'Mailing-list message · Bitcoin Development';
  if (host === 'x.com' || host === 'twitter.com') return `Post · ${host}`;
  return `Public source · ${host}`;
}

/** Shared dossier and contributor preview. Draft entries never enter public output. */
export function buildTopicPreviews(topics, site = { title: 'Bitcoin Watch' }, snapshot = null, forum = null) {
  return Object.fromEntries(topics.map((topic) => {
    const entries = publicEntries(topic);
    const records = topicSourceRecords(topic, snapshot);
    // Internal anchors use underscores, outside the editorial ID alphabet.
    const readingId = '_reading-list';
    const outlineId = '_dossier-outline';
    return [`topics/${topic.id}/index.html`, page({
      title: `${topic.title} · ${site.title}`, description: topic.introduction[0], base: '../../', siteTitle: site.title,
      body: `    <div class="topic-intro">
      <h1>${escapeHtml(topic.title)}</h1>
      <p class="meta">Curated by ${escapeHtml(topic.curator)} · ${entries.length} curated sources</p>
      ${snapshot?.provenance === 'synthetic' ? '<p class="observation-provenance">Synthetic fixture observations for local verification.</p>' : ''}
      ${topic.introduction.map((text) => `<p>${escapeHtml(text)}</p>`).join('\n      ')}
      <a class="primary-link" href="#${readingId}">Start with the sources</a>
    </div>
    <div class="dossier-layout">
      <nav class="outline" aria-labelledby="${outlineId}">
        <h2 id="${outlineId}">In this dossier</h2>
        <ol>${entries.map((entry) => `<li><a href="#${entry.id}">${escapeHtml(entry.title)}</a></li>`).join('')}</ol>
        <p><a href="#_source-activity">Source activity</a></p>
      </nav>
      <div class="dossier-content">
      <section id="${readingId}" class="reading-list" aria-label="Reading list" tabindex="-1">
        <h2>Reading list</h2>
        ${entries.length ? `<ol class="sources">
${entries.map((entry) => `          <li id="${entry.id}">
            <h3><a href="${escapeHtml(entry.url)}">${escapeHtml(entry.title)}</a></h3>
            <p class="meta">${escapeHtml(sourceLabel(entry))}
              <span class="source-attribution">${escapeHtml(entry.attribution ?? `Selected by ${topic.curator}`)}</span>
              <span class="source-date">${entry.date ? `Source date: <time datetime="${entry.date}">${entry.date}</time>` : 'Source date not recorded'}</span>
            </p>
            ${entry.notes.map((text) => `<p class="source-note">${escapeHtml(text)}</p>`).join('\n            ')}
            ${curatedForumSummary(entry, forum, '../../forum/')}
            ${sourceStatus(entry, records.find((record) => record.entryId === entry.id))}
          </li>`).join('\n')}
        </ol>` : '<p>No published sources yet.</p>'}
      </section>
      ${sourceActivity(topic, records)}
      </div>
    </div>`,
    })];
  }));
}
