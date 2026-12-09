import { publicAccount } from './contributions.mjs';

const revisionLimit = 12;

function markedLines(text, mark, wholeCell) {
  let active = wholeCell;
  let touched = wholeCell && text === '';
  let count = 0;
  for (const token of text.match(new RegExp(`</?${mark}>|[^<]+`, 'g')) ?? []) {
    if (token === `<${mark}>` || token === `</${mark}>`) {
      active = wholeCell || token === `<${mark}>`;
      continue;
    }
    const lines = token.split('\n');
    for (const [index, line] of lines.entries()) {
      touched ||= active && (line.length > 0 || index < lines.length - 1);
      if (index < lines.length - 1) {
        count += Number(touched);
        touched = false;
      }
    }
  }
  return count + Number(touched);
}

// Count Markdown lines marked in Discourse's diff, without storing or rendering its HTML.
export function discourseLineCounts(markdownDiff) {
  if (typeof markdownDiff !== 'string') return null;
  const table = /^<table class="markdown">([\s\S]*)<\/table>$/.exec(markdownDiff);
  if (!table) return null;
  const row = /<tr><td class="--previous( diff-del)?">((?:[^<]|<\/?del>)*)<\/td><td class="--current( diff-ins)?">((?:[^<]|<\/?ins>)*)<\/td><\/tr>/g;
  const lines = { added: 0, removed: 0 };
  let consumed = 0;
  for (const match of table[1].matchAll(row)) {
    if (match.index !== consumed) return null;
    consumed += match[0].length;
    lines.removed += markedLines(match[2], 'del', Boolean(match[1]));
    lines.added += markedLines(match[4], 'ins', Boolean(match[3]));
  }
  return consumed === table[1].length ? lines : null;
}

/** Optional enrichment never makes an otherwise valid discussion observation stale. */
export async function collectDiscourseEdits(posts, origin, readRevision) {
  const visible = posts.filter(({ post }) => post.version > 1 && post.can_view_edit_history === true)
    .sort((a, b) => Number(b.post.post_number === 1) - Number(a.post.post_number === 1)
      || b.updated.localeCompare(a.updated));
  const candidates = [];
  for (let offset = 0; visible.length && offset < revisionLimit && candidates.length < revisionLimit; offset++) {
    for (const info of visible) {
      const version = info.post.version - offset;
      if (version < 2) continue;
      candidates.push({ ...info, version });
      if (candidates.length === revisionLimit) break;
    }
  }
  const edits = new Map();
  for (let index = 0; index < candidates.length; index += 4) {
    const batch = await Promise.allSettled(candidates.slice(index, index + 4).map(async (info) => {
      const { post, version, created } = info;
      const revision = await readRevision(`${origin}/posts/${post.id}/revisions/${version}.json`);
      if (revision?.post_id !== post.id || revision.current_revision !== version || revision.unlisted === true
        || revision.previous_hidden !== false || revision.current_hidden !== false) return null;
      const actor = publicAccount(revision.display_username ?? revision.username, revision.acting_user_name);
      const date = Date.parse(revision.created_at);
      if (!actor || typeof revision.created_at !== 'string' || !Number.isFinite(date) || date < Date.parse(created)) return null;
      const at = new Date(date).toISOString();
      const lines = discourseLineCounts(revision.body_changes?.side_by_side_markdown);
      return { post: post.id, version, actor, revisionAt: at, ...(lines ? { lines } : {}) };
    }));
    for (const result of batch) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      const { post, version, ...edit } = result.value;
      if (!edits.has(post)) edits.set(post, new Map());
      edits.get(post).set(version, edit);
    }
  }
  return { edits, requested: candidates.length };
}
