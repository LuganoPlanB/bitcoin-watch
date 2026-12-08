import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyProjectAssociation, classifyProjectHtml, inspectNamedProjectHtml, inspectRestProject, inspectRestItems, PROJECT_ASSOCIATION_QUERY } from '../scripts/lib/project-probe.mjs';

const response = (totalCount, nodes, hasNextPage = false) => ({ status: 200, body: { data: { repository: { projectsV2: { totalCount, nodes, pageInfo: { hasNextPage } } } } } });

test('supported REST proof retains only public Core item fields after both visibility checks', () => {
  const project = { status: 200, body: { public: true, number: 8, title: 'Process Separation', creator: 'excluded' } };
  assert.equal(inspectRestProject(project).state, 'public-readable');
  assert.deepEqual(inspectRestProject({ ...project, body: { ...project.body, public: false } }), { state: 'restricted', status: 200 });
  const input = { status: 200, projectPublic: true, repositoryPublic: true, hasNextPage: true, body: [{ id: 100, content_type: 'Issue', updated_at: '2026-12-08T12:00:00Z', creator: 'excluded', content: { title: 'Core issue', html_url: 'https://github.com/bitcoin/bitcoin/issues/28722', body: 'excluded', labels: [{ name: 'Tracking Issue' }] } }] };
  const result = inspectRestItems(input);
  assert.equal(result.state, 'public-readable');
  assert.deepEqual(result.linkedItem.labels, ['Tracking Issue']);
  assert.equal(result.hasNextPage, true);
  assert.equal(JSON.stringify(result).includes('excluded'), false);
  assert.equal(inspectRestItems({ ...input, repositoryPublic: false }).state, 'restricted');
  assert.equal(inspectRestItems({ ...input, projectPublic: false }).state, 'restricted');
  assert.equal(inspectRestItems({ ...input, status: 503 }).state, 'failed');
  assert.equal(inspectRestItems({ ...input, body: [], hasNextPage: false }).state, 'empty-window');
  assert.equal(inspectRestItems({ ...input, body: [{ ...input.body[0], content_type: 'DraftIssue' }] }).state, 'unverified-item');
});

test('association fixture distinguishes zero associations from hidden records and partial discovery', () => {
  assert.equal(classifyProjectAssociation(response(0, [])).state, 'empty-association');
  const hidden = classifyProjectAssociation(response(7, Array(7).fill(null)));
  assert.equal(hidden.state, 'restricted');
  assert.equal(hidden.associationCount, 7);
  assert.equal(hidden.readableItems, null);
  assert.equal(classifyProjectAssociation(response(0, [], true)).state, 'restricted');
});

test('public visibility is not item coverage and private metadata never leaves classification', () => {
  const value = classifyProjectAssociation(response(2, [{ public: false, title: 'secret', id: 'secret' }, { public: true, title: 'public' }]));
  assert.equal(value.state, 'public-visible');
  assert.equal(value.publicRecords, 1);
  assert.equal(value.unknownOrNonpublicRecords, 1);
  assert.equal(value.readableItems, null);
  assert.equal(JSON.stringify(value).includes('secret'), false);
  assert.match(PROJECT_ASSOCIATION_QUERY, /nodes \{ public \}/);
  assert.doesNotMatch(PROJECT_ASSOCIATION_QUERY, /mutation|title|items|\bid\b/);
});

const namedHtml = (project, repositoryPublic = true) => `<script type="application/json" id="memex-data">${JSON.stringify(project)}</script><script type="application/json" id="memex-paginated-items-data">${JSON.stringify({ groupedItems: [{ nodes: [{ id: 123, content: { url: 'https://github.com/bitcoin/bitcoin/issues/28722' }, memexProjectColumnValues: [{ memexProjectColumnId: 'Repository', value: { isPublic: repositoryPublic, nameWithOwner: 'bitcoin/bitcoin' } }, { memexProjectColumnId: 'Title', value: { title: 'Public tracking issue' } }] }] }] })}</script>`;

test('named HTML requires project and linked repository public flags before retaining proof', () => {
  for (const publicFlag of [false, null, undefined]) {
    const result = inspectNamedProjectHtml({ status: 200, html: namedHtml({ public: publicFlag, number: 8, title: 'secret' }) });
    assert.deepEqual(result, { state: 'restricted', status: 200 });
  }
  const proof = inspectNamedProjectHtml({ status: 200, html: namedHtml({ public: true, number: 8, title: 'Process Separation' }) });
  assert.equal(proof.linkedItem.url, 'https://github.com/bitcoin/bitcoin/issues/28722');
  assert.equal(proof.linkedItem.id, '123');
  assert.equal(inspectNamedProjectHtml({ status: 200, html: namedHtml({ public: true, number: 8, title: 'Process Separation' }, false) }).linkedItem, null);
  assert.equal(inspectNamedProjectHtml({ status: 503, html: '' }).state, 'failed');
  assert.equal(inspectNamedProjectHtml({ status: 200, html: '<html>changed markup</html>' }).state, 'restricted');
});

test('restricted, failed and malformed API responses never become an empty board', () => {
  for (const status of [401, 403, 404]) assert.equal(classifyProjectAssociation({ status }).state, 'restricted');
  for (const input of [{ status: 500 }, { status: null }, { status: 200, body: {} }, { ...response(0, []), exitCode: 1 }, { status: 200, body: { errors: [{ type: 'FORBIDDEN' }] } }]) assert.equal(classifyProjectAssociation(input).state, 'failed');
});

test('anonymous HTML links are candidates only; no links or failed pages prove no empty board', () => {
  const value = classifyProjectHtml({ status: 200, html: '<a href="/orgs/bitcoin/projects/10">Public candidate</a><span>0 Open</span>' });
  assert.deepEqual(value.namedBoardCandidates, ['https://github.com/orgs/bitcoin/projects/10']);
  assert.equal(value.displayedOpenCount, 0);
  assert.equal(value.readableItems, null);
  assert.equal(classifyProjectHtml({ status: 200, html: '0 Open' }).state, 'no-public-links');
  assert.equal(classifyProjectHtml({ status: 503, html: '0 Open' }).state, 'failed');
});
