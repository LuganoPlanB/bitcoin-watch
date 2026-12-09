/** Anonymous, bounded readers. Importing this module never starts collection. */
import { publicAccount } from './contributions.mjs';
import { collectDiscourseEdits } from './discourse-revisions.mjs';

export const SOURCE_LIMITS = Object.freeze({ timeoutMs: 10_000, maxBytes: 1_048_576, discoursePosts: 20, githubCommits: 30, mailAliases: 3 });

export class SourceReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SourceReadError';
    this.code = code;
  }
}

const invalid = (message) => { throw new SourceReadError('invalid-data', message); };
const positiveInt = (value) => Number.isSafeInteger(value) && value > 0;
const timestamp = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) invalid('Missing or invalid upstream timestamp.');
  return new Date(value).toISOString();
};

function httpsUrl(value) {
  let url;
  try { url = new URL(value); } catch { invalid('Expected an HTTPS source URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) invalid('Expected an HTTPS source URL without credentials, port, query or fragment.');
  return url;
}

/** Deadline covers headers AND the response body. Redirects and credentials are disabled. */
async function request(url, { fetchImpl, limits }, accept = 'application/json', headers = {}) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SourceReadError('timeout', 'Source request exceeded its deadline.'));
    }, limits.timeoutMs);
  });
  const operation = async () => {
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', signal: controller.signal,
      headers: { Accept: accept, 'User-Agent': 'Bitcoin-Watch-public-source-reader', ...headers },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const code = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
        ? 'rate-limit' : [401, 403, 404].includes(response.status) ? 'permission-or-unavailable' : 'http';
      throw new SourceReadError(code, `Source returned HTTP ${response.status}.`);
    }
    if (Number(response.headers.get('content-length')) > limits.maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new SourceReadError('response-limit', 'Source response exceeds the byte limit.');
    }
    const reader = response.body?.getReader();
    if (!reader) invalid('Missing source response body.');
    const chunks = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limits.maxBytes) {
          controller.abort();
          await reader.cancel().catch(() => {});
          throw new SourceReadError('response-limit', 'Source response exceeds the byte limit.');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return { text: Buffer.concat(chunks).toString('utf8'), headers: response.headers };
  };
  try {
    return await Promise.race([operation(), deadline]);
  } catch (error) {
    if (error instanceof SourceReadError) throw error;
    throw new SourceReadError('network', 'Source request failed.');
  } finally { clearTimeout(timer); }
}

async function json(url, context, headers) {
  const response = await request(url, context, 'application/json', headers);
  let value;
  try { value = JSON.parse(response.text); } catch { invalid('Source did not return valid JSON.'); }
  return { value, headers: response.headers };
}

async function discourse(entry, context) {
  const url = httpsUrl(entry.url);
  const match = /^\/t\/(?:[^/]+\/)?([1-9]\d*)\/?$/.exec(url.pathname);
  const topicId = Number(match?.[1]);
  if (url.hostname !== 'delvingbitcoin.org' || !positiveInt(topicId)) invalid('Discourse reader accepts only a Delving topic permalink.');
  const endpoint = `${url.origin}/t/${topicId}.json`;
  const { value } = await json(endpoint, context);
  if (value?.id !== topicId || typeof value.title !== 'string' || !Array.isArray(value.post_stream?.posts) || !Array.isArray(value.post_stream?.stream)) invalid('Malformed or mismatched Delving topic.');

  const stream = value.post_stream.stream;
  const streamIds = new Set(stream);
  if (!stream.every(positiveInt) || streamIds.size !== stream.length) invalid('Malformed or duplicate Delving stream identity.');
  const recentIds = stream.slice(-context.limits.discoursePosts);
  const postsById = new Map();
  for (const post of value.post_stream.posts) {
    if (!streamIds.has(post?.id) || postsById.has(post.id)) invalid('Malformed or duplicate Delving post identity.');
    postsById.set(post.id, post);
  }

  // Topic JSON ordinarily includes the opening page. Get the missing recent IDs in one bounded request.
  const missingIds = recentIds.filter((id) => !postsById.has(id));
  if (missingIds.length) {
    const postEndpoint = new URL(`/t/${topicId}/posts.json`, url.origin);
    for (const id of missingIds) postEndpoint.searchParams.append('post_ids[]', String(id));
    const { value: batch } = await json(postEndpoint.href, context);
    const requestedIds = new Set(missingIds);
    const posts = batch?.post_stream?.posts;
    if (!Array.isArray(posts) || posts.length !== requestedIds.size) invalid('Delving recent post response does not match the requested window.');
    for (const post of posts) {
      if (!requestedIds.delete(post?.id)) invalid('Delving returned an unexpected or duplicate recent post ID.');
      postsById.set(post.id, post);
    }
  }

  const postNumbers = new Set();
  const events = [];
  const observedPosts = [];
  const recent = new Set(recentIds);
  const opener = value.post_stream.posts.find((post) => post.post_number === 1);
  const openingOutsideWindow = opener?.can_view_edit_history === true && !recent.has(opener.id);
  const observedIds = openingOutsideWindow ? [...recentIds, opener.id] : recentIds;
  for (const id of observedIds) {
    const post = postsById.get(id);
    const inWindow = recent.has(id);
    if (post.topic_id !== topicId || !positiveInt(post.post_number) || !positiveInt(post.version) || postNumbers.has(post.post_number)) {
      if (!inWindow) continue;
      invalid('Malformed or duplicate Delving post identity.');
    }
    postNumbers.add(post.post_number);
    let created, updated;
    try {
      created = timestamp(post.created_at);
      updated = timestamp(post.updated_at);
      if (updated < created) invalid('Delving post update precedes creation.');
    } catch (error) {
      if (!inWindow) continue;
      throw error;
    }
    const upstreamId = `discourse:delvingbitcoin.org:post:${post.id}`;
    const primaryUrl = `${url.origin}/t/${topicId}/${post.post_number}`;
    if (inWindow) {
      const actor = publicAccount(post.username, post.name);
      events.push({ id: `${upstreamId}:created`, upstreamId, kind: 'post-created', eventTime: created, primaryUrl, summary: `Post ${post.post_number} published`, ...(actor ? { actor } : {}) });
    }
    observedPosts.push({ post, upstreamId, primaryUrl, created, updated });
  }
  const revisionContext = { ...context, limits: { ...context.limits, timeoutMs: Math.min(context.limits.timeoutMs, 2000) } };
  const { edits, requested } = await collectDiscourseEdits(observedPosts, url.origin, async (path) => (await json(path, revisionContext)).value);
  for (const { post, upstreamId, primaryUrl, updated } of observedPosts) {
    if (post.version < 2) continue;
    const verified = edits.get(post.id) ?? new Map();
    if (recent.has(post.id) && !verified.has(post.version)) verified.set(post.version, {});
    for (const [version, edit] of verified) {
      events.push({ id: `${upstreamId}:revision:${version}`, upstreamId, kind: 'post-edited', eventTime: edit.revisionAt ?? updated, primaryUrl,
        summary: `Post ${post.post_number} edited (revision ${version})`, ...edit });
    }
  }
  return {
    state: 'ok', upstreamId: `discourse:delvingbitcoin.org:topic:${topicId}`, title: value.title, events,
    coverage: { kind: 'topic-window', endpoint, requests: missingIds.length ? 2 : 1, limit: context.limits.discoursePosts,
      returned: recentIds.length, totalKnown: stream.length, complete: recentIds.length === stream.length, deletionsObserved: false,
      ...(requested ? { revisionRequests: requested } : {}) },
  };
}

/** Read only message headers; a Message-ID quoted in the body proves nothing. */
export function parseMailHeaders(raw) {
  const header = raw.replace(/\r\n/g, '\n').split('\n\n', 1)[0].replace(/\n[ \t]+/g, ' ');
  const values = new Map();
  for (const line of header.split('\n')) {
    const match = /^([\w-]+):[ \t]*(.*)$/.exec(line);
    if (!match) continue;
    const name = match[1].toLowerCase();
    values.set(name, [...(values.get(name) ?? []), match[2].trim()]);
  }
  const ids = values.get('message-id') ?? [];
  const match = ids.length === 1 && /^<([^<>\s@]+@[^<>\s@]+)>$/.exec(ids[0]);
  const dates = values.get('date') ?? [];
  const date = dates.length === 1 && Number.isFinite(Date.parse(dates[0])) ? new Date(dates[0]).toISOString() : null;
  return { messageId: match ? match[1] : null, eventTime: date };
}

function archiveSource(value) {
  const url = httpsUrl(value);
  const match = /^\/pi\/(?:bitcoindev|bitcoin-dev)\/([^/]+)\/$/.exec(url.pathname);
  if (url.hostname !== 'gnusha.org' || !match) return null;
  let messageId;
  try { messageId = decodeURIComponent(match[1]); } catch { invalid('Invalid mail permalink escape.'); }
  if (!/^[^<>\s@]+@[^<>\s@]+$/.test(messageId)) invalid('Invalid mail permalink Message-ID.');
  return { url: value, rawUrl: `${url.href}raw`, messageId };
}

async function mailEvidence(archive, context) {
  const { text } = await request(archive.rawUrl, context, 'text/plain');
  const message = parseMailHeaders(text);
  // A raw endpoint serving a different message is not evidence for this permalink.
  return { ...message, messageId: message.messageId === archive.messageId ? message.messageId : null };
}

async function mail(entry, config, context) {
  const primary = archiveSource(entry.url);
  if (!Array.isArray(config.aliases ?? []) || (config.aliases?.length ?? 0) > context.limits.mailAliases) invalid('Too many mail aliases or invalid mail configuration.');
  const candidates = (config.aliases ?? []).map((value) => {
    const archive = archiveSource(value);
    if (!archive || value === entry.url) invalid('A mail alias must be a distinct supported public archive permalink.');
    return archive;
  });
  if (new Set(candidates.map((candidate) => candidate.rawUrl)).size !== candidates.length) invalid('Duplicate mail alias configuration.');
  const message = primary ? await mailEvidence(primary, context) : { messageId: null, eventTime: null };
  const aliases = [];
  for (const candidate of candidates) {
    const evidence = await mailEvidence(candidate, context);
    aliases.push({ url: candidate.url, messageId: evidence.messageId, state: !message.messageId || !evidence.messageId ? 'unverified' : message.messageId === evidence.messageId ? 'verified' : 'distinct' });
  }
  const upstreamId = message.messageId ? `mail:${message.messageId}` : null;
  return {
    state: upstreamId && message.eventTime ? 'ok' : 'unverified', upstreamId, aliases,
    events: upstreamId && message.eventTime ? [{ id: `${upstreamId}:published`, upstreamId, kind: 'mail-published', eventTime: message.eventTime, primaryUrl: entry.url, summary: 'Mail message published' }] : [],
    coverage: { kind: 'single-message', requests: (primary ? 1 : 0) + candidates.length, complete: Boolean(upstreamId && message.eventTime),
      reason: !primary ? 'Primary permalink has no supported raw Message-ID evidence; archive aliases remain unverified.' : !upstreamId ? 'Primary raw headers do not prove the permalink Message-ID.' : !message.eventTime ? 'Primary mail date is missing or invalid.' : null },
  };
}

async function github(entry, config, context) {
  if (typeof config.repository !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/.test(config.repository) || /\/(?:\.|\.\.)$|\.git$/i.test(config.repository)) invalid('GitHub reader requires an explicit owner/repo configuration.');
  const repository = config.repository.toLowerCase();
  const url = httpsUrl(entry.url);
  if (url.hostname !== 'github.com' || url.pathname.replace(/\/$/, '').toLowerCase() !== `/${repository}`) invalid('Configured repository must match the curated repository URL.');
  const endpoint = `https://api.github.com/repos/${repository}/commits?per_page=${context.limits.githubCommits}&page=1`;
  const { value, headers } = await json(endpoint, context, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' });
  if (!Array.isArray(value)) invalid('Malformed GitHub commit list.');
  const ids = new Set();
  const events = value.slice(0, context.limits.githubCommits).map((commit) => {
    if (typeof commit?.sha !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(commit.sha) || ids.has(commit.sha)) invalid('Invalid or duplicate GitHub commit identity.');
    ids.add(commit.sha);
    const upstreamId = `github:${repository}:commit:${commit.sha}`;
    return { id: upstreamId, upstreamId, kind: 'repository-commit', eventTime: timestamp(commit.commit?.committer?.date),
      primaryUrl: `https://github.com/${repository}/commit/${commit.sha}`, summary: `Repository commit ${commit.sha.slice(0, 12)}` };
  });
  return {
    state: 'ok', upstreamId: `github:${repository}`, events,
    coverage: { kind: 'default-branch-commits-first-page', endpoint, requests: 1, limit: context.limits.githubCommits,
      returned: events.length, hasNextPage: /rel="next"/.test(headers.get('link') ?? ''), complete: false, deletionsObserved: false },
  };
}

/** One approved Markdown entry in, machine observations out. No filesystem writes. */
export async function readSource(entry, { config = {}, checkedAt = new Date().toISOString(), fetchImpl = globalThis.fetch, limits = {} } = {}) {
  const context = { fetchImpl, limits: { ...SOURCE_LIMITS, ...limits } };
  for (const [name, value] of Object.entries(context.limits)) {
    if (!Object.hasOwn(SOURCE_LIMITS, name) || !positiveInt(value) || value > SOURCE_LIMITS[name]) invalid(`Invalid source limit: ${name}.`);
  }
  const checkedTime = timestamp(checkedAt);
  let observation;
  if (entry.status !== 'published') return null;
  if (!entry.importer) observation = { state: 'link', upstreamId: null, events: [], coverage: { kind: 'curated-link', requests: 0, complete: false } };
  else if (entry.importer === 'discourse') observation = await discourse(entry, context);
  else if (entry.importer === 'mail') observation = await mail(entry, config, context);
  else if (entry.importer === 'github') observation = await github(entry, config, context);
  else observation = { state: 'link', upstreamId: null, events: [], coverage: { kind: 'unsupported-importer', requests: 0, complete: false } };
  return { entryId: entry.id, importer: entry.importer, primaryUrl: entry.url, checkedAt: checkedTime, ...observation };
}

/** Merge only the same proven upstream identity. Missing window items are never deletions. */
export function mergeSourceEvents(previous, current) {
  const retained = previous?.upstreamId && previous.upstreamId === current.upstreamId ? previous.events : [];
  const events = new Map((retained ?? []).map((event) => [event.id, event]));
  // Rechecking an existing revision cannot turn collection time into event time.
  for (const event of current.events) {
    const prior = events.get(event.id);
    if (!prior) events.set(event.id, event);
    else if (event.actor) {
      events.set(event.id, {
        ...prior, actor: prior.actor ?? event.actor,
        ...(event.revisionAt && !prior.revisionAt ? { revisionAt: event.revisionAt } : {}),
        ...(event.lines && !prior.lines ? { lines: event.lines } : {}),
      });
    }
  }
  return { ...current, events: [...events.values()].sort((a, b) => a.eventTime.localeCompare(b.eventTime) || a.id.localeCompare(b.id)) };
}
