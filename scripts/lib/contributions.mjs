import { escapeHtml as esc } from './page.mjs';

export const publicName = (value) => typeof value === 'string' && value.trim() && value.length <= 160
  && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null;

export function publicAccount(handle, name, id) {
  if (typeof handle !== 'string' || !/^\w[\w.-]{0,79}(?:\[bot\])?$/.test(handle)) return null;
  return { handle, name: publicName(name), ...(Number.isSafeInteger(id) && id > 0 ? { id } : {}) };
}

export function validAccount(account) {
  return account && Object.keys(account).every((key) => ['handle', 'name', 'id'].includes(key))
    && Boolean(publicAccount(account.handle, account.name, account.id))
    && (account.name === null || account.name === publicName(account.name))
    && (account.id === undefined || Number.isSafeInteger(account.id) && account.id > 0);
}

export function validLineCounts(lines) {
  return lines && Object.keys(lines).length === 2
    && [lines.added, lines.removed].every((count) => Number.isSafeInteger(count) && count >= 0);
}

export function accountLabel(account, profileBase) {
  const handle = '@' + account.handle;
  const label = account.name && account.name.toLowerCase() !== account.handle.toLowerCase()
    ? `${account.name} (${handle})` : handle;
  return `<a href="${profileBase}${encodeURIComponent(account.handle)}">${esc(label)}</a>`;
}

export function lineLabel(lines) {
  return `+${lines.added} / −${lines.removed} lines`;
}

export const countLabel = (count, label) => `${count} ${label}${count === 1 ? '' : 's'}`;

export function contributionDate(value) {
  const iso = new Date(value).toISOString();
  return `<time datetime="${iso}">${iso.slice(0, 16).replace('T', ' ')} UTC</time>`;
}

/** Counts distinct revisions; line totals retain the coverage of the available diffs. */
export function revisionContributors(changes, { heading, coverage, unit, profileBase }) {
  const people = new Map();
  for (const change of changes) {
    if (!change.author) continue;
    const key = change.author.handle?.toLowerCase() ?? change.author.name;
    const person = people.get(key) ?? { author: change.author, revisions: new Set(), lastEdit: '', added: 0, removed: 0, measured: new Set() };
    if (!person.lastEdit || Date.parse(change.at) >= Date.parse(person.lastEdit)) {
      person.author = { ...change.author, name: change.author.name ?? person.author.name };
      person.lastEdit = change.at;
    }
    person.revisions.add(change.revision);
    if (change.lines) {
      person.added += change.lines.added;
      person.removed += change.lines.removed;
      person.measured.add(change.revision);
    }
    people.set(key, person);
  }
  const rows = [...people.values()].sort((a, b) => b.revisions.size - a.revisions.size
    || Date.parse(b.lastEdit) - Date.parse(a.lastEdit) || (a.author.name ?? a.author.handle).localeCompare(b.author.name ?? b.author.handle, 'en'));
  if (!rows.length) return '';
  return `<details class="contributions"><summary>${heading} (${rows.length})</summary>
    <p class="meta">${coverage}</p>
    <ul class="contributor-list">${rows.map((person) => `<li><strong>${profileBase ? accountLabel(person.author, profileBase) : esc(person.author.name)}</strong>
      <span class="meta">${countLabel(person.revisions.size, unit)} · Latest ${contributionDate(person.lastEdit)}${person.measured.size ? ` · ${lineLabel(person)}${person.measured.size < person.revisions.size ? ` (${person.measured.size} measured)` : ''}` : ' · Line counts unavailable'}</span></li>`).join('')}</ul>
  </details>`;
}
