import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const stableId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const fail = (file, line, message) => { throw new Error(`${file}:${line}: ${message}`); };

function fields(lines, allowed, file, startLine) {
  const result = {};
  for (const [index, line] of lines.entries()) {
    const match = /^([A-Za-z]+): (.+)$/.exec(line);
    if (!match || !allowed.includes(match[1])) fail(file, startLine + index, `Expected ${allowed.join(', ')} metadata.`);
    if (Object.hasOwn(result, match[1])) fail(file, startLine + index, `Duplicate ${match[1]} field.`);
    result[match[1]] = match[2].trim();
  }
  return result;
}

function paragraphs(lines) {
  return lines.join('\n').trim().split(/\n\s*\n/).filter(Boolean).map((text) => text.replace(/\s*\n\s*/g, ' '));
}

/** A deliberately small Markdown contract; editorial order is document order. */
export function parseTopicMarkdown(markdown, file = 'topic.md') {
  const lines = markdown.replace(/\r\n/g, '\n').trimEnd().split('\n');
  const title = /^# (.+)$/.exec(lines[0])?.[1].trim();
  if (!title) fail(file, 1, 'Expected one topic title: # Title.');
  const headerEnd = lines.indexOf('', 1);
  if (headerEnd < 0) fail(file, 2, 'Separate topic metadata and introduction with a blank line.');
  const metadata = fields(lines.slice(1, headerEnd), ['ID', 'Curator'], file, 2);
  if (!metadata.ID || metadata.ID.length > 80 || !stableId.test(metadata.ID)) fail(file, 2, 'Topic ID must be a lowercase hyphenated identifier (maximum 80 characters).');
  if (!metadata.Curator) fail(file, 2, 'Curator is required.');
  const sections = lines.flatMap((line, index) => line.startsWith('## ') ? [index] : []);
  const introduction = paragraphs(lines.slice(headerEnd + 1, sections[0] ?? lines.length));
  if (!introduction.length) fail(file, headerEnd + 2, 'A topic introduction is required.');
  if (!sections.length) fail(file, lines.length, 'At least one source is required: ## stable-entry-id.');
  const ids = new Set();
  const entries = sections.map((start, index) => {
    const id = lines[start].slice(3).trim();
    if (id.length > 80 || !stableId.test(id)) fail(file, start + 1, 'Entry ID must be a lowercase hyphenated identifier (maximum 80 characters).');
    if (ids.has(id)) fail(file, start + 1, `Duplicate entry ID "${id}".`);
    ids.add(id);
    const block = lines.slice(start + 1, sections[index + 1] ?? lines.length);
    while (block[0] === '') block.shift();
    const link = /^\[([^\]]+)\]\((\S+)\)$/.exec(block[0] ?? '');
    if (!link) fail(file, start + 2, 'Expected a source link: [Descriptive title](https://public-url).');
    const separator = block.indexOf('', 1);
    if (separator < 0) fail(file, start + 2, `Source "${id}" needs a blank line followed by an editorial note.`);
    const entry = fields(block.slice(1, separator), ['Attribution', 'Importer', 'Date', 'Status'], file, start + 3);
    const status = entry.Status ?? 'published';
    if (!['published', 'draft'].includes(status)) fail(file, start + 1, `Source "${id}" Status must be published or draft.`);
    let url;
    let decodedPath;
    try {
      url = new URL(link[2]);
      decodedPath = decodeURIComponent(url.pathname);
    } catch { fail(file, start + 2, `Source "${id}" needs a valid public HTTP(S) URL with valid path escapes.`); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail(file, start + 2, `Source "${id}" needs a public HTTP(S) URL without credentials.`);
    const editorRoute = /^(?:www\.)?(?:x\.com|twitter\.com)$/i.test(url.hostname)
      && /^\/(?:i\/articles|compose)(?:\/|$)/i.test(decodedPath);
    if (status === 'published' && editorRoute) fail(file, start + 2, `Source "${id}" uses an editor URL; keep Status: draft until a public permalink is supplied.`);
    if (entry.Importer && !stableId.test(entry.Importer)) fail(file, start + 1, `Source "${id}" Importer must be a lowercase hyphenated type.`);
    if (entry.Date && (!/^\d{4}-\d{2}-\d{2}$/.test(entry.Date) || !Number.isFinite(Date.parse(entry.Date)) || new Date(entry.Date).toISOString().slice(0, 10) !== entry.Date)) fail(file, start + 1, `Source "${id}" Date must be a real YYYY-MM-DD date.`);
    const notes = paragraphs(block.slice(separator + 1));
    if (!notes.length) fail(file, start + 2, `Source "${id}" needs an editorial note.`);
    return { id, title: link[1], url: link[2], attribution: entry.Attribution ?? null, importer: entry.Importer ?? null, date: entry.Date ?? null, status, notes };
  });
  return { id: metadata.ID, title, curator: metadata.Curator, introduction, entries };
}

export async function loadTopics(directory = 'content/topics') {
  const files = (await readdir(directory, { withFileTypes: true })).filter((file) => file.name.endsWith('.md')).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  if (!files.length) fail(directory, 1, 'At least one Markdown topic is required.');
  const topics = [];
  const ids = new Set();
  for (const file of files) {
    const path = join(directory, file.name);
    if (!file.isFile()) fail(path, 1, 'Topic sources must be regular Markdown files, not links or directories.');
    const topic = parseTopicMarkdown(await readFile(path, 'utf8'), path);
    if (ids.has(topic.id)) fail(path, 2, `Duplicate topic ID "${topic.id}".`);
    ids.add(topic.id);
    topics.push(topic);
  }
  return topics;
}
