import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { publicName } from './contributions.mjs';

export const BIP_REPOSITORY = 'https://github.com/bitcoin/bips';
export const BIP_IMPORT_LIMITS = Object.freeze({ snapshots: 64, documents: 1024, documentBytes: 2 * 1024 * 1024 });
const numberedPath = /^bip-(\d{4,})\.(md|mediawiki)$/;
const fields = { Title: 'title', Status: 'status', Type: 'type', Layer: 'layer', Assigned: 'assigned', Created: 'created' };
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const commitId = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const sourceUrl = (commit, path) => `${BIP_REPOSITORY}/blob/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`;
const diffUrl = (before, after, path) => `${BIP_REPOSITORY}/compare/${before}...${after}#diff-${sha256(path)}`;
const regular = (file) => file.mode === '100644' || file.mode === '100755';

/** Read metadata only from the opening fenced/preformatted header, never from the body. */
export function parseBipDocument(path, content) {
  const filename = numberedPath.exec(path);
  if (!filename) throw new Error(`Not a numbered root proposal: ${path}`);
  if (typeof content !== 'string' || Buffer.byteLength(content) > BIP_IMPORT_LIMITS.documentBytes) throw new Error(`${path}: proposal exceeds the text limit`);
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const markdown = filename[2] === 'md';
  // BIPs 32/62 have a short change list/notice before the first metadata block.
  const start = lines.findIndex((line, index) => index < 64 && (markdown ? /^```(?:text)?\s*$/.test(line.trim()) : /^<pre>$/i.test(line.trim())));
  if (start < 0) throw new Error(`${path}: opening metadata header is missing from the first 64 lines`);
  const end = lines.findIndex((line, index) => index > start && (markdown ? /^```\s*$/.test(line.trim()) : /^<\/pre>$/i.test(line.trim())));
  if (end < 0) throw new Error(`${path}: metadata header is not closed`);
  const header = {};
  let key = null;
  for (const line of lines.slice(start + 1, end)) {
    const match = /^\s*([A-Za-z][A-Za-z-]*):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (match) {
      key = match[1];
      if (Object.hasOwn(header, key)) throw new Error(`${path}: duplicate ${key} header`);
      header[key] = match[2] ?? '';
    } else if (line.trim() && key && /^\s+/.test(line)) header[key] += ` ${line.trim()}`;
    else if (line.trim()) throw new Error(`${path}: invalid metadata line`);
  }
  if (!/^[1-9]\d*$/.test(header.BIP ?? '') || !Number.isSafeInteger(Number(header.BIP))) throw new Error(`${path}: a single numeric BIP header is required`);
  const number = Number(header.BIP);
  if (number !== Number(filename[1])) throw new Error(`${path}: filename and BIP header disagree`);
  const metadata = Object.fromEntries(Object.entries(fields).map(([field, name]) => [name, header[field]?.trim() || null]));
  const body = [...lines.slice(0, start), ...lines.slice(end + 1)].join('\n');
  const references = new Set();
  for (const match of body.matchAll(/\]\(([^\s)]+)(?:\s+[^)]*)?\)|\[\[(?:File:|Image:)?([^\]|]+)(?:\|[^\]]*)?\]\]|(?:src|href)=["']([^"']+)["']/gi)) {
    const reference = match[1] ?? match[2] ?? match[3];
    references.add(reference.replace(/^<|>$/g, ''));
  }
  return { number, metadata, format: filename[2], documentSha256: sha256(content), bodySha256: sha256(body), headerSha256: sha256(lines.slice(start + 1, end).join('\n')), references: [...references].sort() };
}

function adjunctsFor(document, tree, commit) {
  const result = new Map();
  for (const reference of document.references) {
    if (/^[a-z][a-z\d+.-]*:|^\/|\\/i.test(reference)) continue;
    let path;
    try { path = posix.normalize(decodeURIComponent(reference.split(/[?#]/)[0])); }
    catch { continue; }
    const owner = /^bip-(\d{4,})\//.exec(path);
    const file = tree.get(path);
    if (!owner || Number(owner[1]) !== document.number || !file || !regular(file) || /[\u0000-\u001f\u007f]/.test(path)) continue;
    result.set(path, { path, blob: file.blob, sourceUrl: sourceUrl(commit, path), association: { kind: 'proposal-relative-link', documentPath: document.path, reference } });
  }
  return [...result.values()].sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

function changesBetween(previous, next) {
  const before = previous.metadata.status;
  const after = next.metadata.status;
  const oldAdjuncts = new Map(previous.adjuncts.map((file) => [file.path, file.blob]));
  const newAdjuncts = new Map(next.adjuncts.map((file) => [file.path, file.blob]));
  return {
    status: before === after ? null : { kind: before === null ? 'appeared' : after === null ? 'missing' : 'changed', before, after },
    metadata: Object.keys(previous.metadata).filter((key) => key !== 'status' && previous.metadata[key] !== next.metadata[key]),
    header: previous.headerSha256 !== next.headerSha256,
    body: previous.bodySha256 !== next.bodySha256,
    path: previous.path !== next.path,
    adjuncts: [...new Set([...oldAdjuncts.keys(), ...newAdjuncts.keys()])].filter((path) => oldAdjuncts.get(path) !== newAdjuncts.get(path)).sort(),
  };
}

function documentLineCounts(stats, before, after) {
  if (!stats) return null;
  const paths = new Set([before?.path, after?.path]);
  const documentStats = stats.filter(({ path }) => paths.has(path));
  if (!documentStats.length || documentStats.some((stat) => !stat.lines)) return null;
  return documentStats.reduce((total, { lines }) => ({
    added: total.added + lines.added, removed: total.removed + lines.removed,
  }), { added: 0, removed: 0 });
}

function parseGitNumstat(output) {
  const fields = output.split('\0');
  fields.pop();
  const rows = [];
  for (let index = 0; index < fields.length; index++) {
    const row = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[index]);
    if (!row) throw new Error('Invalid Git line counts');
    let [, added, removed, path] = row;
    if (!path) {
      // -z emits separate old/new names for renames. Only count the destination once.
      path = fields[index + 2];
      index += 2;
      if (!path) throw new Error('Missing Git rename destination');
    }
    if (numberedPath.test(path)) rows.push({ path, lines: added === '-' || removed === '-' ? null : { added: Number(added), removed: Number(removed) } });
  }
  return rows;
}

/** Snapshots are complete Git trees, oldest first; the first is observation, not creation. */
export function buildBipCatalog(snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length || snapshots.length > BIP_IMPORT_LIMITS.snapshots) throw new Error('Provide 1–64 complete first-parent snapshots');
  const records = new Map();
  let previous = new Map();
  let previousTree = new Map();
  let current;
  let parsedDocuments = 0;
  for (const [index, snapshot] of snapshots.entries()) {
    if (!commitId(snapshot.commit) || !Number.isFinite(Date.parse(snapshot.committedAt))) throw new Error('Invalid snapshot identity or commit time');
    if (index && snapshot.parentCommit !== snapshots[index - 1].commit) throw new Error('Snapshots must be consecutive first-parent commits');
    if (new Set(snapshots.slice(0, index).map((item) => item.commit)).has(snapshot.commit)) throw new Error('Duplicate snapshot commit');
    const tree = new Map(snapshot.files.map((file) => [file.path, file]));
    if (tree.size !== snapshot.files.length) throw new Error('Duplicate tree path');
    const numbered = snapshot.files.filter((file) => numberedPath.test(file.path));
    if (numbered.length > BIP_IMPORT_LIMITS.documents) throw new Error('Too many numbered proposals');
    current = new Map();
    for (const file of numbered) {
      if (!regular(file) || !commitId(file.blob)) throw new Error(`${file.path}: proposal must be a regular Git blob`);
      const document = { ...parseBipDocument(file.path, file.content), path: file.path, blob: file.blob };
      if (current.has(document.number)) throw new Error(`Duplicate BIP number ${document.number} at ${snapshot.commit}`);
      document.adjuncts = adjunctsFor(document, tree, snapshot.commit);
      current.set(document.number, document);
      parsedDocuments++;
    }
    for (const number of [...new Set([...previous.keys(), ...current.keys()])].sort((a, b) => a - b)) {
      const before = previous.get(number);
      const after = current.get(number);
      const record = records.get(number) ?? { id: `bip-${number}`, number, history: [] };
      const changes = before && after ? changesBetween(before, after) : null;
      const changed = !before || !after || before.blob !== after.blob || changes.path || changes.adjuncts.length;
      if (changed) {
        const path = after?.path ?? before.path;
        const documentChanged = !before || !after || before.blob !== after.blob || before.path !== after.path;
        const relatedPaths = new Set([...(before?.adjuncts ?? []), ...(after?.adjuncts ?? [])].map((file) => file.path));
        const changedAdjuncts = [...relatedPaths].filter((path) => previousTree.get(path)?.blob !== tree.get(path)?.blob || previousTree.get(path)?.mode !== tree.get(path)?.mode).sort();
        const diffPaths = [...(documentChanged ? [path] : []), ...changedAdjuncts];
        const lines = index && documentChanged ? documentLineCounts(snapshot.stats, before, after) : null;
        record.history.push({
          id: `bip-${number}:${snapshot.commit}`, kind: index === 0 ? 'baseline' : !after ? 'absent' : !before ? records.has(number) ? 'reappeared' : 'first-seen' : 'revision',
          commit: snapshot.commit, parentCommit: index ? snapshot.parentCommit : null, committedAt: snapshot.committedAt,
          path, previousPath: before?.path ?? null, blob: after?.blob ?? null,
          metadata: after?.metadata ?? null, sourceUrl: after ? sourceUrl(snapshot.commit, path) : null,
          previousSourceUrl: before && index ? sourceUrl(snapshot.parentCommit, before.path) : null,
          commitUrl: `${BIP_REPOSITORY}/commit/${snapshot.commit}`,
          compareUrl: index ? `${BIP_REPOSITORY}/compare/${snapshot.parentCommit}...${snapshot.commit}` : null,
          diffUrl: index && diffPaths.length ? diffUrl(snapshot.parentCommit, snapshot.commit, diffPaths[0]) : null,
          diffs: index ? diffPaths.map((path) => ({ path, url: diffUrl(snapshot.parentCommit, snapshot.commit, path) })) : [],
          adjuncts: after?.adjuncts ?? [],
          changes, ...(lines ? { lines } : {}),
        });
        if (index) record.lastObservedChange = { commit: snapshot.commit, committedAt: snapshot.committedAt };
      }
      record.present = Boolean(after);
      record.lastObservedChange ??= null;
      if (after) {
        Object.assign(record, { path: after.path, blob: after.blob, format: after.format, metadata: after.metadata, documentSha256: after.documentSha256, adjuncts: after.adjuncts, sourceUrl: sourceUrl(snapshot.commit, after.path), sourceCommit: snapshot.commit });
      }
      records.set(number, record);
    }
    previous = current;
    previousTree = tree;
  }
  const pin = snapshots.at(-1);
  const present = [...current.values()];
  const adjunctCandidates = pin.files.filter((file) => regular(file) && /^bip-\d{4,}\//.test(file.path));
  const associated = new Set(present.flatMap((document) => document.adjuncts.map((file) => file.path)));
  return {
    schemaVersion: 1,
    source: { repository: 'bitcoin/bips', repositoryUrl: BIP_REPOSITORY, pin: pin.commit, pinCommittedAt: pin.committedAt },
    coverage: {
      rawTreeFiles: pin.files.length, regularTreeFiles: pin.files.filter(regular).length,
      numberedDocuments: pin.files.filter((file) => numberedPath.test(file.path)).length, parsedProposals: present.length,
      formats: { mediawiki: present.filter((document) => document.format === 'mediawiki').length, md: present.filter((document) => document.format === 'md').length },
      missingMetadata: Object.fromEntries(Object.values(fields).map((key) => [key, present.filter((document) => document.metadata[key] === null).length])),
      adjuncts: { numberedDirectoryFiles: adjunctCandidates.length, linkedFiles: associated.size, unassociatedFiles: adjunctCandidates.length - associated.size },
      history: { kind: 'bounded-first-parent-snapshots', baselineCommit: snapshots[0].commit, pin: pin.commit, snapshotCount: snapshots.length, transitionCount: snapshots.length - 1, parsedDocuments, complete: false, note: 'The baseline is an observation, not creation or last modification. Only changes between these consecutive first-parent snapshots are covered; side-branch commits and earlier history are not separately indexed.' },
    },
    revisions: snapshots.map(({ commit, parentCommit, committedAt, author, authoredAt, merge }, index) => ({
      commit, parentCommit: index ? parentCommit : null, committedAt,
      ...(index && author ? { author, authoredAt, merge } : {}),
    })),
    proposals: [...records.values()].sort((a, b) => a.number - b.number),
  };
}

/** Local Git reads only: no checkout, hooks, external diff, fetch, or upstream execution. */
export function importBipRepository({ repositoryPath, pin, snapshotCount = 33 }) {
  if (!commitId(pin)) throw new Error('An exact 40-character lowercase commit pin is required');
  if (!Number.isInteger(snapshotCount) || snapshotCount < 1 || snapshotCount > BIP_IMPORT_LIMITS.snapshots) throw new Error('Snapshot count must be between 1 and 64');
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-c', 'protocol.allow=never', '-C', repositoryPath, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' } });
  if (!/^https:\/\/github\.com\/bitcoin\/bips(?:\.git)?$/.test(git('remote', 'get-url', 'origin').trim())) throw new Error('Only the bitcoin/bips upstream repository is allowed');
  if (git('cat-file', '-t', pin).trim() !== 'commit') throw new Error('Pin must identify a Git commit');
  const commits = git('rev-list', '--first-parent', `--max-count=${snapshotCount}`, '--reverse', pin, '--').trim().split('\n');
  if (commits.length !== snapshotCount) throw new Error(`Requested ${snapshotCount} snapshots, found ${commits.length}; fetch sufficient history explicitly`);
  const contents = new Map();
  const snapshots = commits.map((commit, index) => {
    const [committedAt, parents, authoredAt, shownAuthor] = git('show', '-s', '--format=%cI%x00%P%x00%aI%x00%an', commit, '--').trimEnd().split('\0');
    const parentList = parents ? parents.split(' ') : [];
    const parentCommit = parentList[0] ?? null;
    const author = publicName(shownAuthor);
    const stats = index ? parseGitNumstat(git('diff', '--numstat', '-z', '--find-renames=50%', '--no-ext-diff', '--no-textconv', parentCommit, commit, '--')) : null;
    const files = git('ls-tree', '-r', '-z', commit).split('\0').filter(Boolean).map((entry) => {
      const match = /^(\d+) (blob) ([a-f0-9]{40})\t([\s\S]+)$/.exec(entry);
      if (!match) throw new Error(`Unsupported Git tree entry at ${commit}`);
      const [, mode, , blob, path] = match;
      const file = { mode, blob, path };
      if (numberedPath.test(path)) {
        if (!contents.has(blob)) contents.set(blob, git('cat-file', 'blob', blob));
        file.content = contents.get(blob);
      }
      return file;
    });
    return { commit, parentCommit, committedAt, author, authoredAt, merge: parentList.length > 1, stats, files };
  });
  return buildBipCatalog(snapshots);
}
