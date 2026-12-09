import { collectProjectSnapshot, PROJECT_REPOSITORY_URL, PROJECT_WINDOW_URL } from '../scripts/lib/projects.mjs';
import { PROJECT_REST_URL } from '../scripts/lib/project-probe.mjs';

export const projectCheckedAt = '2026-12-08T17:10:00.000Z';
export const projectLater = '2026-12-09T17:10:00.000Z';
export const overlongProjectToken = 'BitcoinCore'.repeat(12);
export const rawProject = { public: true, number: 8, title: 'Process Separation', creator: { secret: 'never persist' } };
export const rawItem = { id: 84700447, content_type: 'PullRequest', updated_at: '2026-11-23T10:56:08Z', creator: { secret: 'never persist' }, content: { title: `A deliberately long public Bitcoin Core proposal title for CRPCTable::dumpArgMap, BanMapFromJson and process separation across validation boundaries ${overlongProjectToken}`, html_url: 'https://github.com/bitcoin/bitcoin/pull/30437', labels: [{ name: 'IPC' },{ name: 'Needs rebase' }], body: 'never persist' } };

export function projectTransport({ metadata = rawProject, repository = { private: false, full_name: 'bitcoin/bitcoin' }, items = [rawItem], status = 200, nextPage = true, profiles = {} } = {}) {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (options.method !== 'GET' || options.credentials !== 'omit' || options.redirect !== 'error' || options.headers.Authorization || options.headers.Cookie) throw new Error('Public reader contract violated');
    if (url.startsWith('https://api.github.com/users/')) {
      const handle = url.slice('https://api.github.com/users/'.length);
      return Response.json(profiles[handle] ?? {}, { status: Object.hasOwn(profiles, handle) ? 200 : 404 });
    }
    if (![PROJECT_REST_URL,PROJECT_REPOSITORY_URL,PROJECT_WINDOW_URL].includes(url)) throw new Error('Outside public project allowlist');
    const body = url === PROJECT_REST_URL ? metadata : url === PROJECT_REPOSITORY_URL ? repository : items;
    return new Response(JSON.stringify(body), { status, headers: url === PROJECT_WINDOW_URL && nextPage ? { Link: '<https://api.github.com/next>; rel="next"' } : {} });
  } };
}

export async function projectFixtures() {
  const current = await collectProjectSnapshot({ ...projectTransport(), checkedAt: projectCheckedAt, provenance: 'synthetic' });
  const empty = await collectProjectSnapshot({ ...projectTransport({ items: [], nextPage: false }), checkedAt: projectCheckedAt, provenance: 'synthetic' });
  const unavailable = await collectProjectSnapshot({ ...projectTransport({ status: 403 }), checkedAt: projectCheckedAt, provenance: 'synthetic' });
  const stale = await collectProjectSnapshot({ ...projectTransport({ status: 503 }), previous: current, checkedAt: projectLater, provenance: 'synthetic' });
  return { current, empty, unavailable, stale };
}
