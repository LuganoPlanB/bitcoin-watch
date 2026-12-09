import { contributionDate, countLabel } from './contributions.mjs';
import { DAY } from './forum.mjs';
import { DELVING_URL } from './delving.mjs';
import { forumActivity, forumThreadStats, postUrl, profile, rankedForumPosts, reactionCount } from './forum-threads.mjs';
import { escapeHtml as esc, page } from './page.mjs';

const sections = [
  ['', 'Discussions'], ['categories/', 'Categories'], ['tags/', 'Tags'],
  ['people/', 'People'], ['reactions/', 'Reactions'],
];
const topicUrl = topic => `${DELVING_URL}/t/${topic.slug}/${topic.id}`;
const categoryUrl = category => `${DELVING_URL}/c/${category.slug}/${category.id}`;
const tagUrl = tag => `${DELVING_URL}/tag/${tag.slug}/${tag.id}`;

function navigation(root, current) {
  return `<nav class="forum-nav" aria-label="Forum views">${sections.map(([path, label]) =>
    `<a href="${root}${path}"${path === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}

function coverage(snapshot) {
  if (!snapshot?.coverageSince) return '<p class="meta">Forum activity is unavailable until a public feed check succeeds.</p>';
  const since = contributionDate(snapshot.coverageSince);
  const partial = Date.parse(snapshot.lastGoodAt) - Date.parse(snapshot.coverageSince) < 7 * DAY;
  return `${partial ? `<p class="meta">Partial coverage. The latest continuous sample begins ${since}.</p>` : ''}
  <details class="forum-coverage"><summary>Coverage and refresh details</summary>
    <p>Counts use public posts observed in the last 30 days. The latest continuous sample begins ${since}.</p>
    <p>Last successful post check ${contributionDate(snapshot.lastGoodAt)}. Most recent attempt ${contributionDate(snapshot.checkedAt)}.</p>
    <p>Tags come from Delving’s latest topic feed. Positive reactions are thumbs-ups and hearts when last observed on each post.</p>
  </details>${snapshot.error ? '<p class="meta">The latest refresh was incomplete. Previously collected activity is shown below.</p>' : ''}`;
}

function taxonomy(topic, root) {
  const links = [];
  if (topic.category) links.push(`<a href="${root}categories/#category-${topic.category.id}">${esc(topic.category.name)}</a>`);
  for (const tag of topic.tags) links.push(`<a href="${root}tags/#tag-${tag.id}">${esc(tag.name)}</a>`);
  return links.length ? `<div class="forum-taxonomy">${links.join('')}</div>` : '';
}

function threadLink(topic, root) {
  return `<a href="${root}topics/${topic.id}/">${esc(topic.title)}</a>`;
}

function threadRows(topics, root) {
  if (!topics.length) return '<p class="meta">No discussions in the observed window.</p>';
  return `<ul class="forum-rows">${topics.map(topic => `<li class="forum-discussion">
    <div><h3>${threadLink(topic, root)}</h3>${taxonomy(topic, root)}</div>
    <div class="forum-discussion-meta">
      ${forumThreadStats(topic)}
    </div>
  </li>`).join('')}</ul>`;
}

function groupList(groups, type, url) {
  if (!groups.length) return '<p class="meta">No groups in the current snapshot.</p>';
  return `<div class="forum-groups">${groups.map(({ entry, topics }) => `<section class="forum-group" id="${type}-${entry.id}">
    <h2>${esc(entry.name)}</h2>
    <p class="meta">${countLabel(topics.length, 'observed thread')} · <a href="${url(entry)}">Open on Delving Bitcoin</a></p>
    ${topics.length ? threadRows(topics.slice(0, 5), '../') : ''}
    ${topics.length > 5 ? `<details><summary>${countLabel(topics.length - 5, 'more observed thread')}</summary>${threadRows(topics.slice(5), '../')}</details>` : ''}
  </section>`).join('')}</div>`;
}

export function buildForumPages(snapshot, siteTitle = 'Bitcoin Watch', activity = forumActivity(snapshot)) {
  const { discussions, topics, contributors, posts, completePriorWeek } = activity;
  const files = {};
  const add = (path, title, lead, content, depth, current, extra = '') => {
    const base = '../'.repeat(depth);
    const root = '../'.repeat(depth - 1) || './';
    files[`forum/${path}index.html`] = page({ title: `${title} · ${siteTitle}`, siteTitle, description: lead,
      base, body: `    <section class="forum-page">
      ${navigation(root, current)}
      <header class="forum-intro">
        <h1>${esc(title)}</h1>
        <p class="lede">${esc(lead)}</p>
        ${extra || `<p><a href="${DELVING_URL}/">Open Delving Bitcoin</a></p>`}
        ${coverage(snapshot)}
      </header>
      ${content}
    </section>` });
  };
  const categories = (snapshot?.categories ?? []).map(entry => ({ entry, topics: discussions.filter(topic => topic.category?.id === entry.id) }));
  const tagsById = new Map();
  for (const topic of discussions) {
    for (const tag of topic.tags) {
      if (!tagsById.has(tag.id)) tagsById.set(tag.id, { entry: tag, topics: [] });
      tagsById.get(tag.id).topics.push(topic);
    }
  }
  const tags = [...tagsById.values()].sort((a, b) => b.topics.length - a.topics.length || a.entry.name.localeCompare(b.entry.name));
  const newThreads = posts.filter(post => post.number === 1).slice(0, 8);
  const rising = completePriorWeek ? discussions.filter(topic => topic.weeklyReplies > topic.priorReplies)
    .sort((a, b) => (b.weeklyReplies - b.priorReplies) - (a.weeklyReplies - a.priorReplies)).slice(0, 5) : [];
  add('', 'Delving Bitcoin forum', 'See where technical discussions are active and who’s taking part.',
    `<div class="forum-overview">
      <section><h2>Discussions</h2><p class="meta">Threads ordered by observed participants over the past 7 days.</p>${threadRows(discussions, './')}</section>
      <aside class="forum-sidebar" aria-label="Discussion highlights">
        <section><h2>New threads</h2>${newThreads.length ? `<ul class="forum-rows">${newThreads.map(post =>
          `<li>${threadLink(topics.get(post.topicId), './')}<div class="meta">${profile(post)} · ${contributionDate(post.createdAt)}</div></li>`).join('')}</ul>` :
          '<p class="meta">No opening posts in the current sample.</p>'}</section>
        ${rising.length ? `<section><h2>Gaining attention</h2><p class="meta">Threads with more replies than the prior 7 days.</p>
        <ul class="forum-rows">${rising.map(topic => `<li>${threadLink(topic, './')}<div class="meta">${topic.weeklyReplies} replies, up from ${topic.priorReplies}</div></li>`).join('')}</ul></section>` : ''}
      </aside>
    </div>`, 1, '');
  add('categories/', 'Forum categories', 'Browse Delving’s own categories and the observed discussions in each.',
    groupList(categories, 'category', categoryUrl), 2, 'categories/');
  add('tags/', 'Forum tags', 'Explore the tags Delving members use across discussions.',
    groupList(tags, 'tag', tagUrl), 2, 'tags/');
  add('people/', 'Forum people', 'See who is posting and which conversations they join.',
    contributors.length ? `<ul class="forum-rows">${contributors.map(person => `<li id="person-${person.author.id}" class="forum-discussion">
      <div><h2 class="forum-person">${profile(person.latest)}</h2>
      <p class="meta">${[...person.topics].slice(0, 3).map(id => threadLink(topics.get(id), '../')).join(' · ')}</p></div>
      <div class="forum-discussion-meta"><span>${person.weekly} in 7 days · ${countLabel(person.count, 'observed post')} in 30 days</span>
      <span><a href="${postUrl(person.latest)}">Latest post</a> · ${contributionDate(person.latest.createdAt)}</span></div>
    </li>`).join('')}</ul>` : '<p class="meta">No participants in the current snapshot.</p>', 2, 'people/');
  add('reactions/', 'Positive reactions', 'The sampled posts with the most thumbs-ups and hearts. Counts reflect the last time each post was seen.',
    rankedForumPosts(posts, 30, id => threadLink(topics.get(id), '../')), 2, 'reactions/');
  for (const topic of discussions) {
    const opener = topic.posts.find(post => post.number === 1);
    add(`topics/${topic.id}/`, topic.title, `${countLabel(topic.posts.length, 'observed post')} · ${countLabel(topic.participants.size, 'participant')}`,
      `<div class="forum-overview">
        <section><h2>Most positive reactions</h2>${rankedForumPosts(topic.posts, 10)}</section>
        <section><h2>Recent observed posts</h2><ul class="forum-rows">${topic.posts.slice(0, 30).map(post =>
          `<li><a href="${postUrl(post)}">${post.number === 1 ? 'Opening post' : `Post #${post.number}`}</a> · ${profile(post)}
          <div class="meta">${contributionDate(post.createdAt)}${post.positive > 0 ? ` · ${reactionCount(post)}` : ''}</div></li>`).join('')}</ul></section>
      </div>`, 3, null,
      `<p><a href="${topicUrl(topic)}">Read the thread on Delving Bitcoin</a>${opener ? ` · Opened by ${profile(opener)}` : ''}</p>${taxonomy(topic, '../../')}`);
  }
  return files;
}
