import { accountLabel, contributionDate, countLabel } from './contributions.mjs';
import { delvingTopicId, DELVING_URL } from './delving.mjs';
import { DAY } from './forum.mjs';

export const postUrl = post => `${DELVING_URL}/t/${post.slug}/${post.topicId}/${post.number}`;
export const profile = post => post.author ? accountLabel(post.author, `${DELVING_URL}/u/`) : 'Account unavailable';
const replies = count => `${count} ${count === 1 ? 'reply' : 'replies'}`;
export const reactionCount = post => countLabel(post.positive, 'positive reaction');

export function forumActivity(snapshot) {
  const cutoff = new Date((Date.parse(snapshot?.lastGoodAt) || 0) - 7 * DAY).toISOString();
  const priorCutoff = new Date(Date.parse(cutoff) - 7 * DAY).toISOString();
  const topics = new Map(), people = new Map();
  const tags = new Map(snapshot?.topics.map(topic => [topic.id, topic.tags]));
  const categories = new Map(snapshot?.categories.map(category => [category.id, category]));
  const posts = [...(snapshot?.posts ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  for (const post of posts) {
    if (!topics.has(post.topicId)) topics.set(post.topicId, { id: post.topicId, title: post.title, slug: post.slug,
      category: categories.get(post.categoryId), tags: tags.get(post.topicId) ?? [], posts: [], participants: new Set(),
      weeklyPeople: new Set(), weeklyReplies: 0, priorReplies: 0 });
    const topic = topics.get(post.topicId);
    topic.posts.push(post);
    const recent = post.createdAt >= cutoff;
    if (post.number > 1) {
      if (recent) topic.weeklyReplies++;
      else if (post.createdAt >= priorCutoff) topic.priorReplies++;
    }
    if (!post.author) continue;
    topic.participants.add(post.author.id);
    if (recent) topic.weeklyPeople.add(post.author.id);
    if (!people.has(post.author.id)) people.set(post.author.id, { author: post.author, latest: post, count: 0, weekly: 0, topics: new Set() });
    const person = people.get(post.author.id);
    person.count++;
    if (recent) person.weekly++;
    person.topics.add(post.topicId);
  }
  const discussions = [...topics.values()].sort((a, b) => b.weeklyPeople.size - a.weeklyPeople.size
    || b.weeklyReplies - a.weeklyReplies || b.posts[0].createdAt.localeCompare(a.posts[0].createdAt));
  const contributors = [...people.values()].sort((a, b) => b.weekly - a.weekly || b.count - a.count
    || b.latest.createdAt.localeCompare(a.latest.createdAt));
  const completePriorWeek = Boolean(snapshot?.coverageSince && snapshot.coverageSince <= priorCutoff);
  return { discussions, topics, contributors, posts, completePriorWeek,
    lastGoodAt: snapshot?.lastGoodAt, partialRecent: snapshot?.coverageSince > cutoff, error: snapshot?.error };
}

export function rankedForumPosts(posts, limit, linkThread) {
  const ranked = posts.filter(post => post.positive > 0)
    .sort((a, b) => b.positive - a.positive || b.createdAt.localeCompare(a.createdAt) || b.id - a.id).slice(0, limit);
  if (!ranked.length) return '<p class="meta">No thumbs-ups or hearts recorded on the sampled posts.</p>';
  return `<ol class="forum-posts">${ranked.map(post => `<li>
    <a class="forum-post-link" href="${postUrl(post)}">${post.number === 1 ? 'Opening post' : `Post #${post.number}`} on Delving</a>
    <strong>${reactionCount(post)}</strong>
    <div>${profile(post)} · ${contributionDate(post.createdAt)}</div>
    ${linkThread ? `<div class="meta">${linkThread(post.topicId)}</div>` : ''}
  </li>`).join('')}</ol>`;
}

export function forumThreadStats(topic) {
  const latest = topic.posts[0];
  return `<span>${replies(topic.weeklyReplies)} · ${countLabel(topic.weeklyPeople.size, 'participant')} observed in 7 days</span>
    <span>Latest sampled post <a href="${postUrl(latest)}">${contributionDate(latest.createdAt)}</a></span>`;
}

export function curatedForumSummary(entry, activity, forumRoot) {
  if (entry.importer !== 'discourse' || !activity?.lastGoodAt) return '';
  const id = delvingTopicId(new URL(entry.url));
  if (!id) return '';
  const topic = activity.topics.get(id);
  if (!topic) return '<p class="meta forum-thread-unsampled">No posts from this thread in the saved Forum sample. See <a href="#_source-activity">source activity</a> for direct monitoring.</p>';
  const highlyRated = topic.posts.filter(post => post.number > 1 && post.positive > 0);
  return `<div class="forum-thread-summary">
    <p><strong>Delving Bitcoin activity</strong></p>
    <div class="forum-discussion-meta">${forumThreadStats(topic)}</div>
    <p class="meta">Forum snapshot ${contributionDate(activity.lastGoodAt)}.${activity.partialRecent ? ' Partial seven-day coverage.' : ''}${activity.error ? ' The latest Forum refresh was incomplete.' : ''}</p>
    ${highlyRated.length ? `<details><summary>Top replies by thumbs-ups and hearts</summary>${rankedForumPosts(highlyRated, 3)}</details>` : ''}
    <p><a href="${forumRoot}topics/${id}/">Open thread activity in Forum</a></p>
  </div>`;
}
