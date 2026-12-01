/**
 * The project directory picker's fetchers through the real host gate (hostFetch is not
 * mocked): every backend route the picker calls must be approved, or the browser refuses it
 * with "host path is not approved" before any request leaves the page.
 */
type Bioharness = typeof import('../bioharness');

const calls: Array<{ url: string; method: string }> = [];

function loadWithFetch(): Bioharness {
  const fake = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: (init?.method ?? 'GET').toUpperCase() });
    return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response;
  });
  // gate.ts binds the native fetch when it is first loaded; install the fake beforehand.
  (window as unknown as { fetch: unknown }).fetch = fake;
  (globalThis as unknown as { fetch: unknown }).fetch = fake;
  let mod: Bioharness | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    mod = require('../bioharness') as Bioharness;
  });
  return mod as Bioharness;
}

describe('project directory picker through the real host gate', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('approves GET roots and candidates, POST import and create', async () => {
    const bh = loadWithFetch();
    await expect(bh.fetchProjectRoots()).resolves.toEqual({ ok: true });
    await expect(bh.fetchProjectCandidates('approved')).resolves.toEqual({ ok: true });
    await expect(bh.connectProjectDirectory('import', 'approved', 'PPGR')).resolves.toEqual({ ok: true });
    await expect(bh.connectProjectDirectory('create', 'approved', 'New')).resolves.toEqual({ ok: true });
    const seen = calls.map((c) => `${c.method} ${new URL(c.url).pathname}`);
    expect(seen).toEqual([
      'GET /api/workspace-directories/roots',
      'GET /api/workspace-directories/candidates',
      'POST /api/workspace-directories/import',
      'POST /api/workspace-directories/create',
    ]);
  });

  it('still refuses methods and siblings the backend does not provide', async () => {
    const { hostFetch } = (() => {
      loadWithFetch();
      let gate: typeof import('../gate') | undefined;
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        gate = require('../gate') as typeof import('../gate');
      });
      return gate as typeof import('../gate');
    })();
    await expect(hostFetch('/api/workspace-directories/roots', { method: 'POST' })).rejects.toThrow(
      'host path is not approved',
    );
    await expect(hostFetch('/api/workspace-directories/import')).rejects.toThrow(
      'host path is not approved',
    );
    await expect(hostFetch('/api/workspace-directories/delete', { method: 'POST' })).rejects.toThrow(
      'host path is not approved',
    );
    expect(calls).toEqual([]);
  });
});
