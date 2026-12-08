import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PROJECT_ASSOCIATION_QUERY, NAMED_PROJECT_QUERY, PROJECTS_URL, ORGANIZATION_PROJECTS_URL, PROJECT_REST_URL, PROJECT_ITEMS_URL, classifyProjectAssociation, classifyProjectHtml, inspectNamedProjectHtml, inspectRestProject, inspectRestItems } from './lib/project-probe.mjs';

const run = promisify(execFile);
const maxBytes = 2_097_152;
const timeoutMs = 15_000;

async function anonymous(url, options = {}) {
  try {
    const response = await fetch(url, { ...options, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json', ...options.headers } });
    let bytes = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error('response-limit');
      chunks.push(chunk);
    }
    return { status: response.status, text: Buffer.concat(chunks).toString('utf8'), hasNextPage: /rel="next"/.test(response.headers.get('link') ?? '') };
  } catch { return { status: null, text: null }; }
}

const observations = [];
const htmlAt = new Date().toISOString();
const html = await anonymous(PROJECTS_URL, { headers: { Accept: 'text/html' } });
observations.push({ channel: 'anonymous-html', observedAt: htmlAt, url: PROJECTS_URL, ...classifyProjectHtml({ status: html.status, html: html.text }) });
const organizationAt = new Date().toISOString();
const organization = await anonymous(`${ORGANIZATION_PROJECTS_URL}?query=is%3Aopen`, { headers: { Accept: 'text/html' } });
const discovery = classifyProjectHtml({ status: organization.status, html: organization.text });
observations.push({ channel: 'anonymous-organization-html', observedAt: organizationAt, url: ORGANIZATION_PROJECTS_URL, ...discovery });
const namedUrl = `${ORGANIZATION_PROJECTS_URL}/8`;
// #8 is tested only if it remains linked from the official anonymous index.
if (discovery.namedBoardCandidates?.includes(namedUrl)) {
  const observedAt = new Date().toISOString();
  const named = await anonymous(namedUrl, { headers: { Accept: 'text/html' } });
  observations.push({ channel: 'anonymous-named-html', observedAt, url: namedUrl, ...inspectNamedProjectHtml({ status: named.status, html: named.text }) });
  const queryAt = new Date().toISOString();
  let visibility;
  try {
    const { stdout } = await run('gh', ['api', 'graphql', '-f', `query=${NAMED_PROJECT_QUERY}`], { timeout: timeoutMs, maxBuffer: maxBytes });
    const response = JSON.parse(stdout);
    visibility = { state: response.errors?.length ? 'failed' : response.data?.organization?.projectV2?.public === true ? 'public-visible' : 'restricted', status: 200, public: response.data?.organization?.projectV2?.public ?? null, exitCode: 0 };
  } catch (error) { visibility = { state: 'failed', status: null, exitCode: Number.isInteger(error.code) ? error.code : null }; }
  observations.push({ channel: 'existing-gh-named-visibility', observedAt: queryAt, query: NAMED_PROJECT_QUERY, ...visibility });
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' };
  const restAt = new Date().toISOString();
  const rest = await anonymous(PROJECT_REST_URL, { headers });
  const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
  const publicProject = inspectRestProject({ status: rest.status, body: parse(rest.text) });
  observations.push({ channel: 'anonymous-rest-project', method: 'GET', observedAt: restAt, url: PROJECT_REST_URL, apiVersion: '2026-03-10', ...publicProject });
  if (publicProject.public === true) {
    const repository = await anonymous('https://api.github.com/repos/bitcoin/bitcoin', { headers });
    const repo = parse(repository.text);
    const repositoryPublic = repository.status === 200 && repo?.private === false && repo?.full_name === 'bitcoin/bitcoin';
    const itemsAt = new Date().toISOString();
    const items = repositoryPublic ? await anonymous(PROJECT_ITEMS_URL, { headers }) : { status: null, text: null };
    observations.push({ channel: 'anonymous-rest-items', method: 'GET', observedAt: itemsAt, url: PROJECT_ITEMS_URL, apiVersion: '2026-03-10', repositoryCheck: { url: 'https://api.github.com/repos/bitcoin/bitcoin', status: repository.status, public: repositoryPublic }, ...inspectRestItems({ status: items.status, body: parse(items.text), projectPublic: publicProject.public, repositoryPublic, hasNextPage: items.hasNextPage }) });
  }
  const ghRestAt = new Date().toISOString();
  let ghRest;
  try {
    const { stdout } = await run('gh', ['api', '--method', 'GET', '/orgs/bitcoin/projectsV2/8', '-H', 'X-GitHub-Api-Version: 2026-03-10'], { timeout: timeoutMs, maxBuffer: maxBytes });
    ghRest = { exitCode: 0, ...inspectRestProject({ status: 200, body: parse(stdout) }) };
  } catch (error) {
    const response = parse(error.stdout);
    const status = /^\d{3}$/.test(response?.status) ? Number(response.status) : null;
    ghRest = { exitCode: Number.isInteger(error.code) ? error.code : null, ...inspectRestProject({ status, body: null }) };
  }
  observations.push({ channel: 'existing-gh-rest-project', method: 'GET', observedAt: ghRestAt, url: PROJECT_REST_URL, apiVersion: '2026-03-10', ...ghRest });
  if (publicProject.public === true) {
    const observedAt = new Date().toISOString();
    let result;
    try {
      await run('gh', ['api', '--method', 'GET', '/orgs/bitcoin/projectsV2/8/items?per_page=1&q=repo%3Abitcoin%2Fbitcoin', '-H', 'X-GitHub-Api-Version: 2026-03-10'], { timeout: timeoutMs, maxBuffer: maxBytes });
      result = { status: 200, exitCode: 0, state: 'response-received', itemFieldsRetained: false };
    } catch (error) {
      const response = parse(error.stdout);
      const status = /^\d{3}$/.test(response?.status) ? Number(response.status) : null;
      result = { status, exitCode: Number.isInteger(error.code) ? error.code : null, state: [401,403,404].includes(status) ? 'restricted' : 'failed' };
    }
    observations.push({ channel: 'existing-gh-rest-items', method: 'GET', observedAt, url: PROJECT_ITEMS_URL, apiVersion: '2026-03-10', ...result });
  }
}
const apiAt = new Date().toISOString();
const api = await anonymous('https://api.github.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: PROJECT_ASSOCIATION_QUERY }) });
let body;
try { body = JSON.parse(api.text); } catch { body = null; }
observations.push({ channel: 'anonymous-api', observedAt: apiAt, query: PROJECT_ASSOCIATION_QUERY, ...classifyProjectAssociation({ status: api.status, body }) });
const credentialAt = new Date().toISOString();
let result;
try {
  // gh supplies its already configured credential. Never read or print auth
  // configuration, tokens, scope headers, stderr, or raw response payloads.
  const { stdout } = await run('gh', ['api', 'graphql', '-f', `query=${PROJECT_ASSOCIATION_QUERY}`], { timeout: timeoutMs, maxBuffer: maxBytes });
  result = classifyProjectAssociation({ status: 200, body: JSON.parse(stdout) });
} catch (error) {
  // A nonzero gh exit cannot prove HTTP status without safe structured evidence.
  result = { state: 'failed', status: null, exitCode: Number.isInteger(error.code) ? error.code : null };
}
observations.push({ channel: 'existing-gh-credential', credentialClass: 'existing configured gh credential; token type and granted permissions uninspected', intendedCollectorCredential: 'not established', observedAt: credentialAt, query: PROJECT_ASSOCIATION_QUERY, ...result });
console.log(JSON.stringify({ schemaVersion: 1, repository: 'bitcoin/bitcoin', limits: { first: 20, perPage: 1, timeoutMs, maxBytes }, observations, itemCoverage: 'see channel-specific public proof; one filtered REST window only', importer: 'supported anonymous REST candidate; production integration deferred to L5.2' }, null, 2));
