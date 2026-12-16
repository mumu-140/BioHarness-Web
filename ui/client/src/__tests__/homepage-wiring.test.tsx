import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AppShell from '~/app/AppShell';
import CellPanel from '~/features/inspector/CellPanel';
import RightPanel from '~/features/inspector/RightPanel';
import { AuthProvider } from '~/lib/auth';
import { emptyProjectDisplay } from '~/lib/categories';
import type { CellManifest } from '~/lib/projects';
import { ThemeProvider } from '~/lib/theme';

function makeCell(
  cellId: string,
  name: string,
  parentCellId: string | null,
  requestIds: string[] = ['sci-001'],
): CellManifest {
  return {
    cell_id: cellId,
    project_id: 'proj-1',
    name,
    parent_cell_id: parentCellId,
    intent: { question: 'What drives motif evolution?', purpose: 'Verify', scope: 'Unit' },
    workdir: null,
    capability_refs: [],
    request_ids: requestIds,
    session_refs: [],
    record_refs: [{ cell_id: cellId, record_id: 'rec-1', sha256: 'abc123' }],
    last_handoff: { cell_id: cellId, record_id: 'rec-1', sha256: 'abc123' },
  };
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function renderAppShell(initialPath = '/p/proj-1') {
  return render(
    <ThemeProvider>
      <QueryClientProvider client={makeQueryClient()}>
        <AuthProvider>
          <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
              <Route path="/p" element={<AppShell initialMode="canvas" />} />
              <Route path="/p/:pid" element={<AppShell initialMode="canvas" />} />
              <Route path="/c/:conversationId" element={<AppShell initialMode="chat" />} />
              <Route path="/settings" element={<AppShell initialMode="settings" />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe('Homepage minimal BFF wiring', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test('loads Categories from Projects Owner API without writing localStorage and submits mutations to BFF', async () => {
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    let serverCategories = [
      { category_id: 'cat-owner-1', name: 'Owner Group A', parent_category_id: null },
    ];
    const mutationCalls: { url: string; method: string; body: unknown }[] = [];

    const entry = makeCell('c-entry', 'Entry', null, []);
    const child = makeCell('c-child', 'Child A', 'c-entry', []);

    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'researcher',
            workspaces: [],
            tools: { core: { command: 'bioharness-host', found: true } },
            runtime: { enabled: false, model: null, module_tool_servers: [] },
          }),
        };
      }
      if (url === '/api/projects') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [{ root: '/srv/study-1', store: 'sqlite' }], scan_errors: {} },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.discover' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              schema_version: 1,
              project_id: 'proj-1',
              name: 'Motif Project',
              entry_cell_id: 'c-entry',
              workspace_root: '/srv/study-1',
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.open().project' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/graph')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              nodes: [entry, child],
              edges: [{ src: 'c-entry', dst: 'c-child', kind: 'parent' }],
              entry_cell_id: 'c-entry',
              unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'bioharness-projects', reason: 'missing' }],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.list_cells' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/display') && method === 'GET') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              schema_version: 1,
              project_id: 'proj-1',
              categories: serverCategories,
              assignments: [],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.get_display' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/display/categories') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        mutationCalls.push({ url, method, body });
        const created = {
          category_id: 'cat-owner-2',
          name: body.name,
          parent_category_id: body.parent_category_id ?? null,
        };
        serverCategories = [...serverCategories, created];
        return {
          ok: true,
          status: 201,
          json: async () => ({
            data: created,
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.create_category' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/enter')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: { schema_version: 1, project_id: 'proj-1', name: 'Motif Project', entry_cell_id: 'c-entry', workspace_root: '/srv/study-1' },
              cell: entry,
              workdir: '/srv/study-1',
              handoff_text: null,
              damaged_records: [],
              warnings: [],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.enter' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url === '/api/runner/info') {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            detail: { origin: 'web', code: 'RUNNER_UNCONFIGURED', message: 'not configured' },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    renderAppShell('/p/proj-1');

    await waitFor(() => {
      expect(screen.getByTestId('bh-tree-category-cat-owner-1')).toHaveTextContent('Owner Group A');
    });

    // Owner mode must not write project-display localStorage key
    expect(
      setItemSpy.mock.calls.some(([key]) => String(key).startsWith('bioharness:project-display')),
    ).toBe(false);

    // Create a new category via UI modal -> POST /display/categories
    fireEvent.click(screen.getByLabelText('新建展示分类'));
    const input = await screen.findByPlaceholderText('输入分类名称…');
    fireEvent.change(input, { target: { value: 'Wet Lab Validation' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => {
      expect(screen.getByTestId('bh-tree-category-cat-owner-2')).toHaveTextContent('Wet Lab Validation');
    });
    expect(mutationCalls).toHaveLength(1);
    expect(mutationCalls[0].method).toBe('POST');
    expect(
      setItemSpy.mock.calls.some(([key]) => String(key).startsWith('bioharness:project-display')),
    ).toBe(false);

    setItemSpy.mockRestore();
  });

  test('falls back cleanly to localStorage when /display returns 404', async () => {
    const entry = makeCell('c-entry', 'Entry', null, []);
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'researcher',
            workspaces: [],
            runtime: { enabled: false, model: null, module_tool_servers: [] },
          }),
        };
      }
      if (url === '/api/projects') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [{ root: '/srv/study-1', store: 'sqlite' }], scan_errors: {} },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.discover' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              schema_version: 1,
              project_id: 'proj-1',
              name: 'Legacy Project',
              entry_cell_id: 'c-entry',
              workspace_root: '/srv/study-1',
            },
            source: { owner: 'bioharness-projects', interface: 'manifest' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/graph')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { nodes: [entry], edges: [], entry_cell_id: 'c-entry', unavailable: [] },
            source: { owner: 'bioharness-projects', interface: 'list_cells' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/display')) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url.endsWith('/enter')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: { schema_version: 1, project_id: 'proj-1', name: 'Legacy Project', entry_cell_id: 'c-entry', workspace_root: '/srv/study-1' },
              cell: entry,
              workdir: '/srv/study-1',
              handoff_text: null,
              damaged_records: [],
              warnings: [],
            },
            source: { owner: 'bioharness-projects', interface: 'enter' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url === '/api/runner/info') {
        return { ok: false, status: 503, json: async () => ({ detail: { code: 'RUNNER_UNCONFIGURED' } }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    renderAppShell('/p/proj-1');

    await waitFor(() => {
      expect(screen.getByTestId('bh-display-local-fallback')).toBeInTheDocument();
    });
  });

  test('CellPanel fetches first 5 Core requests, loads remaining on demand, isolates errors, and never fabricates review approval', async () => {
    const reqIds = ['sci-1', 'sci-2', 'sci-3', 'sci-4', 'sci-5', 'sci-6', 'sci-7'];
    const cell = makeCell('c-1', 'Stability', 'c-entry', reqIds);
    const requestedIds: string[] = [];

    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith('/enter')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: { schema_version: 1, project_id: 'proj-1', name: 'GRF', entry_cell_id: 'c-entry', workspace_root: '/srv/a' },
              cell,
              workdir: '/srv/a',
              handoff_text: 'Handoff ready.',
              damaged_records: [],
              warnings: [],
            },
            source: { owner: 'bioharness-projects', interface: 'enter' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.startsWith('/api/requests/')) {
        const rid = decodeURIComponent(url.split('/api/requests/')[1].split('?')[0]);
        requestedIds.push(rid);
        if (rid === 'sci-1') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              source: { owner: 'core', interface: 'bioharness-host now' },
              root: '/srv/a',
              request_id: rid,
              owner_cell_id: 'c-1',
              observed_at: '2026-12-15T00:00:00Z',
              ok: true,
              data: {
                phase: 'EXECUTING',
                action: 'submit step 2',
                deliverables: [],
                review_disclosure: null,
                private_hint: '/srv/private/secret.txt',
              },
              error: null,
              content_sha256: 'a'.repeat(64),
            }),
          };
        }
        if (rid === 'sci-2') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              source: { owner: 'core', interface: 'bioharness-host now' },
              root: '/srv/a',
              request_id: rid,
              owner_cell_id: 'c-1',
              observed_at: '2026-12-15T00:00:00Z',
              ok: false,
              data: null,
              error: { origin: 'core', owner: { code: 'REQUEST_NOT_FOUND', message: 'not found' } },
              content_sha256: 'b'.repeat(64),
            }),
          };
        }
        if (rid === 'sci-3') {
          return {
            ok: false,
            status: 503,
            json: async () => ({ detail: { message: 'core unavailable' } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            source: { owner: 'core', interface: 'bioharness-host now' },
            root: '/srv/a',
            request_id: rid,
            owner_cell_id: 'c-1',
            observed_at: '2026-12-15T00:00:00Z',
            ok: true,
            data: { phase: 'DELIVERED', disclosure: 'Execution not independently verified.' },
            error: null,
            content_sha256: 'c'.repeat(64),
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <CellPanel root="/srv/a" cell={cell} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('bh-request-item-sci-1')).toHaveTextContent('研究执行（EXECUTING）');
    });

    // Only first 5 requests fetched initially
    expect(requestedIds.sort()).toEqual(['sci-1', 'sci-2', 'sci-3', 'sci-4', 'sci-5']);
    // Honest disclosure when null — never fabricated as approved
    const item1 = screen.getByTestId('bh-request-item-sci-1');
    expect(item1).toHaveTextContent('未提供审阅披露');
    expect(item1.textContent).not.toContain('审阅通过');
    expect(item1.textContent).not.toContain('/srv/private/secret.txt');

    // Refusal and 503 are isolated per card while handoff/records stay intact
    expect(screen.getByTestId('bh-request-item-sci-2')).toHaveTextContent('REQUEST_NOT_FOUND');
    expect(screen.getByTestId('bh-request-item-sci-3')).toHaveTextContent('Core 暂不可用');
    expect(screen.getByTestId('bh-cell-handoff')).toHaveTextContent('Handoff ready.');

    // Load remaining 2 requests on demand
    fireEvent.click(screen.getByTestId('bh-load-remaining-requests'));
    await waitFor(() => {
      expect(requestedIds).toContain('sci-6');
      expect(requestedIds).toContain('sci-7');
    });
  });

  test('switches ChatWorkbench and OwnerHealthStrip cleanly between Receptor 200 and 503', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'researcher',
            workspaces: ['demo'],
            tools: { core: { command: 'bioharness-host', found: true } },
            runtime: { enabled: false, model: null, module_tool_servers: [] },
          }),
        };
      }
      if (url === '/api/projects') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [], scan_errors: {} },
            source: { owner: 'bioharness-projects', interface: 'discover' },
            observed_at: '2026-12-15T00:00:00Z',
          }),
        };
      }
      if (url.startsWith('/api/modules/status')) {
        return { ok: false, status: 503, json: async () => ({ detail: { code: 'HUB_UNCONFIGURED' } }) };
      }
      if (url === '/api/runner/info') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            source: { owner: 'bioharness-receptor', interface: 'GET /v1/info' },
            observed_at: '2026-12-15T00:00:00Z',
            data: {
              version: '0.1.0.dev10',
              routes: [{ name: 'primary-route', protocol: 'openai', model: 'gpt-6.2-astra' }],
              capabilities: { chat: true, research: true },
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    renderAppShell('/c/new');

    await waitFor(() => {
      expect(screen.getByTestId('bh-chat-runner-connected')).toHaveTextContent('primary-route');
      expect(screen.getByTestId('bh-owner-dot-receptor')).toHaveAttribute('data-state', 'connected');
      expect(screen.getByTestId('bh-owner-dot-hub')).toHaveAttribute('data-state', 'unconfigured');
      expect(screen.getByTestId('bh-owner-dot-projects')).toHaveAttribute('data-state', 'connected');
    });
  });

  test('RightPanel distinguishes Hub 503 unconfigured from 500 error without noisy alert on 503', async () => {
    let hubStatus = 503;
    const fetchMock = jest.fn(async (url: string) => {
      if (url.startsWith('/api/modules/catalog')) {
        return {
          ok: false,
          status: hubStatus,
          json: async () => ({
            detail: { code: hubStatus === 503 ? 'HUB_UNCONFIGURED' : 'INTERNAL_ERROR' },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    const { rerender } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <RightPanel
          workspaceName="demo"
          projectRoot={null}
          cells={[]}
          activeCell={null}
          selectedCategory={null}
          display={emptyProjectDisplay('proj-1')}
          onRenameCategory={jest.fn()}
          onAddSubcategory={jest.fn()}
          onDissolveCategory={jest.fn()}
          onUnassignCell={jest.fn()}
          onSelectCell={jest.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.mouseDown(screen.getByRole('tab', { name: '调用工具' }));
    fireEvent.click(screen.getByRole('tab', { name: '调用工具' }));

    await waitFor(() => {
      expect(screen.getByTestId('bh-hub-unconfigured')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('bh-hub-error')).not.toBeInTheDocument();

    hubStatus = 500;
    rerender(
      <QueryClientProvider client={makeQueryClient()}>
        <RightPanel
          workspaceName="demo-err"
          projectRoot={null}
          cells={[]}
          activeCell={null}
          selectedCategory={null}
          display={emptyProjectDisplay('proj-1')}
          onRenameCategory={jest.fn()}
          onAddSubcategory={jest.fn()}
          onDissolveCategory={jest.fn()}
          onUnassignCell={jest.fn()}
          onSelectCell={jest.fn()}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('bh-hub-error')).toBeInTheDocument();
    });
  });

  test('supports initProject, createChildCell, saveRecord (handoff), setCapabilityRefs, and LINK_PENDING reconcile', async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    const entry = makeCell('c-entry', 'Entry Cell', null, ['sci-pending-1']);
    const child = makeCell('c-child', 'Child Cell', 'c-entry', []);

    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (method !== 'GET') {
        calls.push({ url, method, body: parsedBody });
      }
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'yangs',
            workspaces: [],
            tools: { core: { command: 'bioharness-host', found: true } },
            runtime: { enabled: false, model: null, module_tool_servers: [] },
          }),
        };
      }
      if (url === '/api/projects' && method === 'GET') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [{ root: '/srv/study-1', store: 'sqlite' }], scan_errors: {} },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.discover' },
            observed_at: '2026-12-16T00:00:00Z',
          }),
        };
      }
      if (url === '/api/projects' && method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            data: {
              project: {
                schema_version: 1,
                project_id: 'proj-new',
                name: parsedBody?.name ?? 'New Study',
                entry_cell_id: 'c-new-entry',
                workspace_root: parsedBody?.root ?? '/srv/study-new',
              },
              entry_cell: makeCell('c-new-entry', 'New Entry', null, []),
              warnings: [],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.init' },
            observed_at: '2026-12-16T00:00:01Z',
          }),
        };
      }
      if (url.endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              schema_version: 1,
              project_id: 'proj-1',
              name: 'Motif Project',
              entry_cell_id: 'c-entry',
              workspace_root: '/srv/study-1',
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.open().project' },
            observed_at: '2026-12-16T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/graph')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              nodes: [entry, child],
              edges: [{ src: 'c-entry', dst: 'c-child', kind: 'parent' }],
              entry_cell_id: 'c-entry',
              unavailable: [],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.list_cells' },
            observed_at: '2026-12-16T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/display')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { schema_version: 1, project_id: 'proj-1', categories: [], assignments: [] },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.get_display' },
            observed_at: '2026-12-16T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/enter')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: {
                schema_version: 1,
                project_id: 'proj-1',
                name: 'Motif Project',
                entry_cell_id: 'c-entry',
                workspace_root: '/srv/study-1',
              },
              cell: entry,
              workdir: '/srv/study-1',
              handoff_text: null,
              damaged_records: [],
              warnings: [],
            },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.enter' },
            observed_at: '2026-12-16T00:00:00Z',
          }),
        };
      }
      if (url.startsWith('/api/requests/sci-pending-1')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({
            detail: { origin: 'bioharness-projects', code: 'REQUEST_NOT_IN_PROJECT', message: 'not linked yet' },
          }),
        };
      }
      if (url.includes('/operations/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { status: 'ABSENT', op_id: '11111111-1111-4111-8111-111111111111' },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.find_op' },
            observed_at: '2026-12-16T00:00:02Z',
          }),
        };
      }
      if (url.endsWith('/requests') && method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            data: { ...entry, request_ids: ['sci-pending-1'] },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.link_request' },
            observed_at: '2026-12-16T00:00:03Z',
          }),
        };
      }
      if (url.endsWith('/records') && method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            data: { cell_id: 'c-entry', record_id: 'rec-2', sha256: 'b'.repeat(64) },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.save_record' },
            observed_at: '2026-12-16T00:00:04Z',
          }),
        };
      }
      if (url.endsWith('/capabilities') && method === 'PUT') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { ...entry, capability_refs: parsedBody?.refs ?? [] },
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.set_capability_refs' },
            observed_at: '2026-12-16T00:00:05Z',
          }),
        };
      }
      if (url.endsWith('/cells') && method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            data: makeCell('c-created', parsedBody?.name ?? 'Sub Cell', 'c-entry', []),
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.create_cell' },
            observed_at: '2026-12-16T00:00:06Z',
          }),
        };
      }
      if (url === '/api/runner/info') {
        return {
          ok: false,
          status: 503,
          json: async () => ({ detail: { code: 'RUNNER_UNCONFIGURED' } }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    renderAppShell('/p/proj-1');

    // 1. Save handoff record in CellPanel
    const recTextarea = await screen.findByLabelText('记录内容');
    fireEvent.change(recTextarea, { target: { value: 'Handoff summary note' } });
    fireEvent.click(screen.getByTestId('bh-record-handoff-checkbox'));
    fireEvent.click(screen.getByTestId('bh-save-record-btn'));
    await waitFor(() => {
      expect(screen.getByText('已写入交接记录（Handoff）')).toBeInTheDocument();
    });
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/cells/c-entry/records') && (c.body as { handoff?: boolean })?.handoff === true)).toBe(true);

    // 2. Edit capability refs in CellPanel
    fireEvent.click(screen.getByTestId('bh-edit-capabilities-btn'));
    fireEvent.change(screen.getByLabelText('能力引用列表'), { target: { value: 'module:literature\nmodule:statistics' } });
    fireEvent.click(screen.getByTestId('bh-save-capabilities-btn'));
    await waitFor(() => {
      expect(screen.getByText('已更新能力引用（2 项）')).toBeInTheDocument();
    });
    expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/cells/c-entry/capabilities'))).toBe(true);

    // 3. Reconcile LINK_PENDING request with original op_id
    const pendingBox = await screen.findByTestId('bh-link-pending-box-sci-pending-1');
    const opInput = pendingBox.querySelector('input') as HTMLInputElement;
    fireEvent.change(opInput, { target: { value: '11111111-1111-4111-8111-111111111111' } });
    fireEvent.click(pendingBox.querySelector('button[type="submit"]') as HTMLButtonElement);
    await waitFor(() => {
      expect(screen.getByText(/已按原始 op_id 核对并补登记/)).toBeInTheDocument();
    });
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/cells/c-entry/requests'))).toBe(true);

    // 4. Create child cell via modal
    fireEvent.click(screen.getByTestId('bh-create-child-cell-btn'));
    fireEvent.change(screen.getByLabelText('子分支名称'), { target: { value: 'Motif Branch' } });
    fireEvent.change(screen.getByLabelText('子分支科学问题'), { target: { value: 'Q1?' } });
    fireEvent.change(screen.getByLabelText('子分支研究目的'), { target: { value: 'P1' } });
    fireEvent.change(screen.getByLabelText('子分支研究范围'), { target: { value: 'S1' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/cells'))).toBe(true);
    });

    // 5. Open ProjectIndexView and test initProject (force confirmation guard + submit)
    fireEvent.click(screen.getByTestId('bh-mode-canvas'));
    // Navigate to /p by clicking project index route via window or re-rendering /p
    renderAppShell('/p');
    const newProjBtns = await screen.findAllByTestId('bh-new-project-btn');
    fireEvent.click(newProjBtns[newProjBtns.length - 1]);
    fireEvent.change(screen.getByLabelText('项目绝对路径'), { target: { value: '/srv/study-new' } });
    fireEvent.click(screen.getByTestId('bh-init-force-checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(screen.getByText('勾选强制初始化/合并后，请先勾选二次确认')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('bh-init-confirm-force-checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url === '/api/projects' && (c.body as { confirm_force?: boolean })?.confirm_force === true)).toBe(true);
    });
  });
});
