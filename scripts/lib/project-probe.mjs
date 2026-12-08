// Discovery deliberately asks for visibility only. No project names, IDs or items
// are requested before an independently identified board is verified public.
export const PROJECT_ASSOCIATION_QUERY = 'query BitcoinWatchBoardVisibility { repository(owner: "bitcoin", name: "bitcoin") { projectsV2(first: 20) { totalCount nodes { public } pageInfo { hasNextPage } } } }';
export const PROJECTS_URL = 'https://github.com/bitcoin/bitcoin/projects';
export const ORGANIZATION_PROJECTS_URL = 'https://github.com/orgs/bitcoin/projects';
export const NAMED_PROJECT_QUERY = 'query BitcoinWatchNamedVisibility { organization(login:"bitcoin") { projectV2(number:8) { public } } }';
export const PROJECT_REST_URL = 'https://api.github.com/orgs/bitcoin/projectsV2/8';
export const PROJECT_ITEMS_URL = `${PROJECT_REST_URL}/items?per_page=1&q=repo%3Abitcoin%2Fbitcoin`;

export function inspectRestProject({ status, body }) {
  if ([401, 403, 404].includes(status)) return { state: 'restricted', status };
  if (status !== 200 || !body || typeof body !== 'object') return { state: 'failed', status };
  if (body.public !== true) return { state: 'restricted', status };
  if (body.number !== 8 || typeof body.title !== 'string') return { state: 'failed', status };
  return { state: 'public-readable', status, public: true, number: 8, title: body.title };
}

export function inspectRestItems({ status, body, projectPublic, repositoryPublic, hasNextPage }) {
  if (projectPublic !== true || repositoryPublic !== true || [401, 403, 404].includes(status)) return { state: 'restricted', status };
  if (status !== 200 || !Array.isArray(body) || typeof hasNextPage !== 'boolean') return { state: 'failed', status };
  const source = body[0];
  if (!source) return { state: hasNextPage ? 'partial' : 'empty-window', status, returned: 0, hasNextPage, linkedItem: null };
  const content = source.content;
  if (!Number.isSafeInteger(source.id) || !['Issue', 'PullRequest'].includes(source.content_type) || typeof content?.title !== 'string' || !/^https:\/\/github\.com\/bitcoin\/bitcoin\/(?:issues|pull)\/\d+$/.test(content.html_url)) return { state: 'unverified-item', status };
  return { state: 'public-readable', status, returned: 1, hasNextPage, linkedItem: { id: String(source.id), title: content.title, url: content.html_url, repository: 'bitcoin/bitcoin', repositoryPublic: true, labels: (Array.isArray(content.labels) ? content.labels : []).map((label) => label?.name).filter((label) => typeof label === 'string').slice(0,20), updatedAt: typeof source.updated_at === 'string' ? source.updated_at : null }, coverage: 'one filtered public item window; not full board progress or history' };
}

export function classifyProjectAssociation({ status, exitCode = 0, body }) {
  if ([401, 403, 404].includes(status)) return { state: 'restricted', status };
  if (exitCode !== 0 || status !== 200 || body?.errors?.length) return { state: 'failed', status };
  const connection = body?.data?.repository?.projectsV2;
  if (!connection || !Number.isSafeInteger(connection.totalCount) || connection.totalCount < 0 || !Array.isArray(connection.nodes) || typeof connection.pageInfo?.hasNextPage !== 'boolean') return { state: 'failed', status };
  const publicRecords = connection.nodes.filter((node) => node?.public === true).length;
  const unknownOrNonpublicRecords = connection.nodes.length - publicRecords;
  const complete = connection.pageInfo.hasNextPage === false;
  // Counts alone never become empty-board/item evidence.
  const state = publicRecords ? 'public-visible' : connection.totalCount === 0 && complete && unknownOrNonpublicRecords === 0 ? 'empty-association' : 'restricted';
  return { state, status, associationCount: connection.totalCount, returnedSlots: connection.nodes.length, publicRecords, unknownOrNonpublicRecords, hasNextPage: !complete, readableItems: null };
}

export function inspectNamedProjectHtml({ status, html }) {
  if ([401, 403, 404].includes(status)) return { state: 'restricted', status };
  if (status !== 200 || typeof html !== 'string') return { state: 'failed', status };
  const embedded = (id) => {
    const text = html.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`))?.[1];
    try { return JSON.parse(text); } catch { return null; }
  };
  const project = embedded('memex-data');
  // Inspect visibility before parsing items or retaining any project metadata.
  if (project?.public !== true) return { state: 'restricted', status };
  if (project.number !== 8 || typeof project.title !== 'string') return { state: 'failed', status };
  const data = embedded('memex-paginated-items-data');
  const groups = Array.isArray(data?.groupedItems) ? data.groupedItems : [];
  const nodes = groups.flatMap((group) => Array.isArray(group.nodes) ? group.nodes : []);
  const node = nodes.find((item) => item.memexProjectColumnValues?.some((column) => column.memexProjectColumnId === 'Repository' && column.value?.isPublic === true && column.value?.nameWithOwner === 'bitcoin/bitcoin') && /^https:\/\/github\.com\/bitcoin\/bitcoin\/(?:issues|pull)\/\d+$/.test(item.content?.url));
  const title = node?.memexProjectColumnValues.find((column) => column.memexProjectColumnId === 'Title')?.value?.title;
  return {
    state: 'public-html', status, public: true, number: 8, title: project.title,
    linkedItem: node && typeof title === 'string' ? { id: String(node.id), title, url: node.content.url, repository: 'bitcoin/bitcoin', repositoryPublic: true } : null,
    coverage: 'one public linked item at most; HTML initial window only, not a supported API or full board import',
  };
}

export function classifyProjectHtml({ status, html }) {
  if ([401, 403, 404].includes(status)) return { state: 'restricted', status };
  if (status !== 200 || typeof html !== 'string') return { state: 'failed', status };
  // These are links on the anonymous public association page, not proof of the
  // linked board's visibility. A board still requires its own public flag check.
  const candidates = [...new Set([...html.matchAll(/href=["'](\/(?:orgs|users)\/bitcoin\/projects\/\d+)(?:[?"'#/])/g)].map((match) => `https://github.com${match[1]}`))].sort();
  const openMatch = html.match(/([\d,]+)\s+Open\b/i) ?? html.match(/Open\s*<[^>]+>\s*([\d,]+)/i);
  return { state: candidates.length ? 'public-links' : 'no-public-links', status, namedBoardCandidates: candidates, displayedOpenCount: openMatch ? Number(openMatch[1].replaceAll(',', '')) : null, readableItems: null };
}
