import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AppShell from '~/app/AppShell';
import LoginPage from '~/features/auth/LoginPage';
import ProjectCanvas, { ProjectIndexView } from '~/features/canvas/ProjectCanvas';
import CellPanel from '~/features/inspector/CellPanel';
import SettingsCenter from '~/features/settings/SettingsCenter';
import WorkspaceSidebar from '~/features/workspace/WorkspaceSidebar';
import { AuthProvider } from '~/lib/auth';
import {
  assignCellCategory,
  createDisplayCategory,
  dissolveDisplayCategory,
  emptyProjectDisplay,
} from '~/lib/categories';
import { layoutProjectGraph } from '~/lib/projectLayout';
import type { CellManifest, ProjectDiscovery, ProjectGraph } from '~/lib/projects';
import { projectUiPreferencesSafe, sanitizeBrowserDisplayData } from '~/lib/resourcePanel';
import { ThemeProvider, useTheme } from '~/lib/theme';

function makeCell(
  cellId: string,
  name: string,
  parentCellId: string | null,
  question = 'Test question',
): CellManifest {
  return {
    cell_id: cellId,
    project_id: 'proj-1',
    name,
    parent_cell_id: parentCellId,
    intent: { question, purpose: 'Verify', scope: 'Unit' },
    workdir: null,
    capability_refs: [],
    request_ids: ['sci-001'],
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

describe('Slice 1: Pure-display Categories contract', () => {
  const entry = makeCell('c-entry', 'Entry', null);
  const child = makeCell('c-child', 'Child A', 'c-entry');
  const grandchild = makeCell('c-grand', 'Grandchild', 'c-child');
  const cells = [entry, child, grandchild];

  test('enforces max 2 levels, direct-child-only assignment, and safe dissolution', () => {
    let state = emptyProjectDisplay('proj-1');
    state = createDisplayCategory(state, 'Level 1');
    const l1 = state.categories[0].category_id;

    state = createDisplayCategory(state, 'Level 2', l1);
    const l2 = state.categories[1].category_id;

    expect(() => createDisplayCategory(state, 'Level 3', l2)).toThrow('最多支持两级');
    expect(() => assignCellCategory(state, 'c-entry', cells, 'c-entry', l1)).toThrow('直接子分支');
    expect(() => assignCellCategory(state, 'c-entry', cells, 'c-grand', l1)).toThrow('直接子分支');

    state = assignCellCategory(state, 'c-entry', cells, 'c-child', l2);
    expect(state.assignments).toEqual([{ cell_id: 'c-child', category_id: l2 }]);

    // Dissolving L2 promotes its assigned cell up to L1; scientific cells remain untouched
    const afterL2 = dissolveDisplayCategory(state, l2);
    expect(afterL2.categories).toHaveLength(1);
    expect(afterL2.assignments).toEqual([{ cell_id: 'c-child', category_id: l1 }]);

    // Dissolving L1 leaves assigned cell unclassified (entry direct child)
    const afterL1 = dissolveDisplayCategory(afterL2, l1);
    expect(afterL1.categories).toHaveLength(0);
    expect(afterL1.assignments).toHaveLength(0);
    expect(child.parent_cell_id).toBe('c-entry');
  });
});

describe('Slice 1: StyleKit Dual Theme Provider', () => {
  function ThemeProbe() {
    const { theme, toggleTheme } = useTheme();
    return (
      <button type="button" onClick={toggleTheme} data-testid="probe-toggle">
        {theme}
      </button>
    );
  }

  test('defaults to Notion light and toggles Linear dark class on documentElement', () => {
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    const btn = screen.getByTestId('probe-toggle');
    expect(btn).toHaveTextContent('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    fireEvent.click(btn);
    expect(btn).toHaveTextContent('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('Slice 1: Project Layout & W1 Read Views', () => {
  test('layoutProjectGraph draws only parent edges and never fabricates ref edges', () => {
    const graph: ProjectGraph = {
      entry_cell_id: 'c-entry',
      nodes: [makeCell('c-entry', 'Root Study', null), makeCell('c-child', 'Stability', 'c-entry')],
      edges: [
        { src: 'c-entry', dst: 'c-child', kind: 'parent', source_field: 'parent_cell_id' },
        { src: 'c-child', dst: 'c-entry', kind: 'ref' },
      ],
      unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'Projects', reason: 'not published' }],
    };
    const result = layoutProjectGraph(graph);
    expect(result.nodes).toHaveLength(2);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0].id).toBe('parent:c-entry:c-child');
  });

  test('ProjectIndexView renders W1 discovered projects with stable testids', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/projects') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [{ root: '/srv/study-a', store: '/srv/study-a/.bh' }], scan_errors: {} },
            source: { owner: 'projects', interface: 'discover' },
            observed_at: '2026-12-14T00:00:00Z',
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
              project_id: 'proj-alpha',
              name: 'GRF S69 Study',
              entry_cell_id: 'c-entry',
              workspace_root: '/srv/study-a',
            },
            source: { owner: 'projects', interface: 'manifest' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter>
          <ProjectIndexView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-project-index')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('bh-project-card-proj-alpha')).toHaveTextContent('GRF S69 Study');
    });
  });

  test('CellPanel displays intent, handoff, damaged_records, and warnings verbatim', async () => {
    const cell = makeCell('c-1', 'Stability', 'c-entry', 'Does S69D stabilize GRF?');
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          project: { schema_version: 1, project_id: 'proj-1', name: 'GRF', entry_cell_id: 'c-entry', workspace_root: '/srv/a' },
          cell,
          workdir: '/srv/a',
          handoff_text: 'Baseline ddG completed.',
          damaged_records: ['record-corrupt-1'],
          warnings: ['warning-stale-ref'],
        },
        source: { owner: 'projects', interface: 'enter' },
        observed_at: '2026-12-14T00:00:00Z',
      }),
    }));
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <CellPanel root="/srv/a" cell={cell} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-cell-panel')).toBeInTheDocument();
    expect(screen.getByTestId('bh-cell-intent')).toHaveTextContent('Does S69D stabilize GRF?');
    await waitFor(() => {
      expect(screen.getByTestId('bh-cell-handoff')).toHaveTextContent('Baseline ddG completed.');
      expect(screen.getByTestId('bh-cell-damaged')).toHaveTextContent('record-corrupt-1');
      expect(screen.getByTestId('bh-cell-warnings')).toHaveTextContent('warning-stale-ref');
    });
  });
});

describe('Slice 1: Login & Full-Width Settings Center', () => {
  test('LoginPage surfaces 401 credential refusal clearly', async () => {
    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/meta') {
        return { ok: false, status: 401, json: async () => ({}) };
      }
      if (url === '/api/session' && init?.method === 'POST') {
        return {
          ok: false,
          status: 401,
          json: async () => ({ detail: { message: 'Invalid username or password' } }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('bh-login-form')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'researcher' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByTestId('bh-login-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('bh-login-error')).toHaveTextContent('Invalid username or password');
    });
  });

  test('SettingsCenter renders 8 tabs with D-9 read-only banner', () => {
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <SettingsCenter workspaceName={null} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('bh-settings-center')).toBeInTheDocument();
    expect(screen.getByTestId('bh-operator-gate-banner')).toHaveTextContent('D-9 脱敏');
    fireEvent.click(screen.getByTestId('bh-settings-tab-skills'));
    expect(screen.getByText('Skills 技能配置')).toBeInTheDocument();
  });
});

describe('Slice 1: AppShell Four-Mode Switching', () => {
  test('switches cleanly across canvas, chat, split, and full-width settings modes', async () => {
    const entry = makeCell('c-entry', 'Root Study', null, 'Root research question');
    const child = makeCell('c-child', 'Stability', 'c-entry', 'Does S69D stabilize?');
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'researcher',
            workspaces: ['demo-ws'],
            runtime: { enabled: false, model: null, module_tool_servers: [] },
          }),
        };
      }
      if (url === '/api/projects') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { projects: [{ root: '/srv/study-a', store: '/srv/study-a/.bh' }], scan_errors: {} },
            source: { owner: 'projects', interface: 'discover' },
            observed_at: '2026-12-14T00:00:00Z',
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
              project_id: 'proj-alpha',
              name: 'GRF S69 Study',
              entry_cell_id: 'c-entry',
              workspace_root: '/srv/study-a',
            },
            source: { owner: 'projects', interface: 'manifest' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      if (url.endsWith('/graph')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              entry_cell_id: 'c-entry',
              nodes: [entry, child],
              edges: [{ src: 'c-entry', dst: 'c-child', kind: 'parent', source_field: 'parent_cell_id' }],
              unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'Projects', reason: 'not published' }],
            },
            source: { owner: 'projects', interface: 'graph' },
            observed_at: '2026-12-14T00:00:00Z',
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
                project_id: 'proj-alpha',
                name: 'GRF S69 Study',
                entry_cell_id: 'c-entry',
                workspace_root: '/srv/study-a',
              },
              cell: entry,
              workdir: '/srv/study-a',
              handoff_text: 'Initial handoff',
              damaged_records: [],
              warnings: [],
            },
            source: { owner: 'projects', interface: 'enter' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      if (url.startsWith('/api/modules/catalog')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { pages: [] },
            source: { owner: 'modules-hub', interface: 'POST /mcp tools/list' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      if (url === '/api/ui-preferences') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            schema_version: 1,
            scan_roots: ['/srv/study-a'],
            invalid_scan_roots: [],
            source: { owner: 'web', kind: 'ui-preferences', configured: true, present: true },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <ThemeProvider>
        <AuthProvider>
          <QueryClientProvider client={makeQueryClient()}>
            <MemoryRouter initialEntries={['/p/proj-alpha']}>
              <Routes>
                <Route path="/p" element={<AppShell initialMode="canvas" />} />
                <Route path="/p/:pid" element={<AppShell initialMode="canvas" />} />
                <Route path="/c" element={<AppShell initialMode="chat" />} />
                <Route path="/c/:conversationId" element={<AppShell initialMode="chat" />} />
                <Route path="/settings" element={<AppShell initialMode="settings" />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </AuthProvider>
      </ThemeProvider>,
    );

    expect(screen.getByTestId('bh-app-shell')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('bh-project-canvas')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-mode-canvas')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('bh-chat-runner-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('bh-chat-workbench')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-mode-chat'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-chat-workbench')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-mode-chat')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('bh-project-canvas')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-project-tree')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-mode-split'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-project-canvas')).toBeInTheDocument();
      expect(screen.getByTestId('bh-chat-workbench')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-mode-split')).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('bh-mode-settings'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-settings-center')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-mode-settings')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('bh-project-tree')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-mode-canvas'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-project-canvas')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('bh-settings-center')).not.toBeInTheDocument();
  });
});

describe('Slice 1: WorkspaceSidebar Popover Filters & W2.1 Read-Only Conversations', () => {
  const entryCell: CellManifest = { ...makeCell('c-entry', 'Root Entry', null), request_ids: [] };
  const reqCell: CellManifest = { ...makeCell('c-req', 'Active Req Branch', 'c-entry'), request_ids: ['sci-001'] };
  const plainCell: CellManifest = { ...makeCell('c-plain', 'Unclassified Branch', 'c-entry'), request_ids: [] };
  const activeGraph: ProjectGraph = {
    entry_cell_id: 'c-entry',
    nodes: [entryCell, reqCell, plainCell],
    edges: [
      { src: 'c-entry', dst: 'c-req', kind: 'parent', source_field: 'parent_cell_id' },
      { src: 'c-entry', dst: 'c-plain', kind: 'parent', source_field: 'parent_cell_id' },
    ],
    unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'Projects', reason: 'not published' }],
  };
  const discovery: ProjectDiscovery = {
    observedAt: '2026-12-14T00:00:00Z',
    scanErrors: [],
    projects: [
      {
        root: '/srv/study-a',
        manifest: {
          schema_version: 1,
          project_id: 'proj-alpha',
          name: 'Alpha Study',
          entry_cell_id: 'c-entry',
          workspace_root: '/srv/study-a',
        },
      },
      {
        root: '/srv/study-b',
        manifest: {
          schema_version: 1,
          project_id: 'proj-beta',
          name: 'Beta Study',
          entry_cell_id: 'b-entry',
          workspace_root: '/srv/study-b',
        },
      },
      {
        root: '/srv/study-broken',
        unavailable: 'HTTP 503',
      },
    ],
  };

  function makeDisplayWithCategory() {
    let st = emptyProjectDisplay('proj-alpha');
    st = createDisplayCategory(st, 'Wetlab Group');
    const catId = st.categories[0].category_id;
    st = assignCellCategory(st, 'c-entry', activeGraph.nodes, 'c-req', catId);
    return { state: st, catId };
  }

  const noopCallbacks = {
    onSelectProject: jest.fn(),
    onSelectCell: jest.fn(),
    onSelectCategory: jest.fn(),
    onCreateCategory: jest.fn(),
    onRenameCategory: jest.fn(),
    onDissolveCategory: jest.fn(),
    onAssignCellModal: jest.fn(),
    onOpenSettings: jest.fn(),
  };

  test('filters projects and branches through Radix Popover and resets cleanly', async () => {
    const { state, catId } = makeDisplayWithCategory();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <WorkspaceSidebar
          discovery={discovery}
          activeProjectId="proj-alpha"
          activeGraph={activeGraph}
          activeCellId="c-entry"
          selectedCategoryId={null}
          display={state}
          workspaceName="demo-ws"
          runtimeEnabled={false}
          {...noopCallbacks}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-tree-project-proj-alpha')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-project-proj-beta')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-project-unavailable')).toBeInTheDocument();
    expect(screen.getByTestId(`bh-tree-category-${catId}`)).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-cell-c-req')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-cell-c-plain')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-sidebar-filter-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-sidebar-filter-popover')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('bh-filter-project-available'));
    expect(screen.queryByTestId('bh-tree-project-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-project-proj-beta')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-filter-project-active'));
    expect(screen.queryByTestId('bh-tree-project-proj-beta')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-project-proj-alpha')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-filter-cell-with-requests'));
    expect(screen.getByTestId('bh-tree-cell-c-req')).toBeInTheDocument();
    expect(screen.queryByTestId('bh-tree-cell-c-plain')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-filter-cell-unclassified'));
    expect(screen.queryByTestId(`bh-tree-category-${catId}`)).not.toBeInTheDocument();
    expect(screen.queryByTestId('bh-tree-cell-c-req')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-cell-c-plain')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('bh-sidebar-filter-reset'));
    expect(screen.getByTestId('bh-tree-project-proj-beta')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-project-unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-cell-c-req')).toBeInTheDocument();
    expect(screen.getByTestId('bh-tree-cell-c-plain')).toBeInTheDocument();
  });

  test('keeps honest bh-chat-runner-unavailable and never fetches when runtime is disabled', () => {
    const fetchMock = jest.fn();
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <WorkspaceSidebar
          discovery={discovery}
          activeProjectId="proj-alpha"
          activeGraph={activeGraph}
          activeCellId="c-entry"
          selectedCategoryId={null}
          display={emptyProjectDisplay('proj-alpha')}
          workspaceName="demo-ws"
          runtimeEnabled={false}
          {...noopCallbacks}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-chat-runner-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId(/^bh-convo-item-/)).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('reads /api/workspaces/{workspace}/conversations and renders bh-convo-item-* only when runtime is enabled', async () => {
    const onSelectConversation = jest.fn();
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/workspaces/demo-ws/conversations') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'conv-1',
              workspace: 'demo-ws',
              request_id: 'sci-101',
              created_at: '2026-12-14T01:00:00Z',
              updated_at: '2026-12-14T02:00:00Z',
              first_message: 'Inspect PlantGrowth ANOVA',
            },
            {
              id: 'conv-2',
              workspace: 'demo-ws',
              request_id: null,
              created_at: '2026-12-14T03:00:00Z',
              updated_at: '2026-12-14T03:00:00Z',
              first_message: null,
            },
          ],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <WorkspaceSidebar
          discovery={discovery}
          activeProjectId="proj-alpha"
          activeGraph={activeGraph}
          activeCellId="c-entry"
          selectedCategoryId={null}
          display={emptyProjectDisplay('proj-alpha')}
          workspaceName="demo-ws"
          runtimeEnabled
          activeConversationId="conv-1"
          onSelectConversation={onSelectConversation}
          {...noopCallbacks}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('bh-chat-runner-unavailable')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('bh-convo-item-conv-1')).toHaveTextContent('Inspect PlantGrowth ANOVA');
      expect(screen.getByTestId('bh-convo-item-conv-2')).toHaveTextContent('未命名会话');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspaces/demo-ws/conversations',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByTestId('bh-convo-item-conv-1')).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByTestId('bh-convo-item-conv-2'));
    expect(onSelectConversation).toHaveBeenCalledWith('conv-2');
  });

  test('keeps bh-chat-runner-unavailable when runtime is enabled but workspace is missing, and exposes Tooltip on icon buttons', async () => {
    const fetchMock = jest.fn();
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <WorkspaceSidebar
          discovery={discovery}
          activeProjectId="proj-alpha"
          activeGraph={activeGraph}
          activeCellId="c-entry"
          selectedCategoryId={null}
          display={emptyProjectDisplay('proj-alpha')}
          workspaceName={null}
          runtimeEnabled
          {...noopCallbacks}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-chat-runner-unavailable')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    const searchBtn = screen.getByLabelText('搜索项目与研究分支');
    fireEvent.focus(searchBtn);
    await waitFor(() => {
      expect(screen.getByRole('tooltip')).toHaveTextContent('搜索项目与研究分支');
    });
  });
});

describe('Slice 1: ProjectCanvas Rendering & G42 Honesty', () => {
  const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  const origDOMMatrix = (globalThis as Record<string, unknown>).DOMMatrixReadOnly;

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 960 });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 640 });
    if (typeof (globalThis as Record<string, unknown>).DOMMatrixReadOnly === 'undefined') {
      (globalThis as Record<string, unknown>).DOMMatrixReadOnly = class DOMMatrixReadOnly {
        m22 = 1;
        m41 = 0;
        m42 = 0;
        constructor(init?: string | number[]) {
          if (Array.isArray(init) && init.length >= 6) {
            this.m22 = init[3];
            this.m41 = init[4];
            this.m42 = init[5];
          }
        }
      };
    }
  });

  afterAll(() => {
    if (origOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth);
    }
    if (origOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
    }
    if (origDOMMatrix === undefined) {
      delete (globalThis as Record<string, unknown>).DOMMatrixReadOnly;
    } else {
      (globalThis as Record<string, unknown>).DOMMatrixReadOnly = origDOMMatrix;
    }
  });

  test('renders bh-project-canvas, bh-cell-node items, and bh-ref-edges-unavailable (G42)', async () => {
    const onSelectCell = jest.fn();
    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith('/graph')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              entry_cell_id: 'c-entry',
              nodes: [
                makeCell('c-entry', 'Root Study', null, 'Baseline research objective'),
                makeCell('c-child', 'Stability', 'c-entry', 'Does S69D stabilize GRF?'),
              ],
              edges: [
                { src: 'c-entry', dst: 'c-child', kind: 'parent', source_field: 'parent_cell_id' },
              ],
              unavailable: [
                { part: 'ref_edges', gap: 'G42', owner: 'Projects', reason: 'not published' },
              ],
            },
            source: { owner: 'projects', interface: 'graph' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ProjectCanvas
          projectId="proj-alpha"
          projectName="GRF S69 Study"
          root="/srv/study-a"
          selectedCellId="c-entry"
          display={emptyProjectDisplay('proj-alpha')}
          onSelectCell={onSelectCell}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('bh-project-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('bh-ref-edges-unavailable')).toHaveTextContent('G42');

    await waitFor(() => {
      const nodes = screen.getAllByTestId('bh-cell-node');
      expect(nodes).toHaveLength(2);
      expect(nodes[0]).toHaveTextContent('Root Study');
      expect(nodes[1]).toHaveTextContent('Stability');
    });

    fireEvent.click(screen.getAllByTestId('bh-cell-node')[1]);
    expect(onSelectCell).toHaveBeenCalledWith('c-child');
  });
});

describe('Slice 1: D-9 Browser Host-Path Sanitization', () => {
  test('projectUiPreferencesSafe and sanitizeBrowserDisplayData redact host paths across formats', () => {
    const projected = projectUiPreferencesSafe({
      schema_version: 1,
      scan_roots: ['/srv/study-a', '/var/lib/bioharness/study-b'],
      invalid_scan_roots: [{ value: '/opt/missing-root', reason: 'does not exist at /opt/missing-root' }],
      source: { owner: 'web', kind: 'ui-preferences', configured: true, present: true },
    });
    const projectedJson = JSON.stringify(projected);
    expect(projected.valid_scan_root_count).toBe(2);
    expect(projected.invalid_scan_root_count).toBe(1);
    expect(projected.host_paths_redacted).toBe(true);
    expect(projectedJson).not.toContain('/srv/study-a');
    expect(projectedJson).not.toContain('/var/lib/bioharness');
    expect(projectedJson).not.toContain('/opt/missing-root');

    const sanitized = sanitizeBrowserDisplayData({
      source: { owner: 'modules-hub', interface: 'GET /management/v1/core-config' },
      data: {
        generation: 3,
        present: true,
        release_root: '/opt/bioharness/releases/r1',
        entrypoint: '/opt/bioharness/bin/bh-mod',
        argv: ['python3', '/srv/bioharness/run.py'],
        uri: 'file:///srv/bioharness/file.tsv',
        win: 'C:\\srv\\bioharness\\core.toml',
        note: 'loaded from /etc/bioharness/core.toml (read/write)',
      },
    });
    const sanitizedJson = JSON.stringify(sanitized);
    expect(sanitizedJson).toContain('GET /management/v1/core-config');
    expect(sanitizedJson).toContain('read/write');
    expect(sanitizedJson).toContain('[已按 D-9 脱敏的宿主机路径]');
    expect(sanitizedJson).not.toContain('/opt/bioharness');
    expect(sanitizedJson).not.toContain('/srv/bioharness');
    expect(sanitizedJson).not.toContain('/etc/bioharness');
    expect(sanitizedJson).not.toContain('C:\\\\srv');
  });

  test('SettingsCenter applies D-9 sanitization to ui-preferences, Hub status, and core-config views', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/ui-preferences') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            schema_version: 1,
            scan_roots: ['/srv/private-study-root'],
            invalid_scan_roots: [{ value: '/opt/invalid-root', reason: 'not a directory' }],
            source: { owner: 'web', kind: 'ui-preferences', configured: true, present: true },
          }),
        };
      }
      if (url.startsWith('/api/modules/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              state: 'healthy',
              release_root: '/opt/bioharness/releases/v1',
              detail: 'watching /srv/bioharness/modules',
            },
            source: { owner: 'modules-hub', interface: 'GET /management/v1/status' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      if (url.startsWith('/api/modules/core-config')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              schema_version: 1,
              present: true,
              sha256: 'abc123def',
              path: '/var/lib/bioharness/core.toml',
            },
            source: { owner: 'modules-hub', interface: 'GET /management/v1/core-config' },
            observed_at: '2026-12-14T00:00:00Z',
            content_sha256: 'fullhash999',
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <SettingsCenter workspaceName="demo-ws" />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId('bh-settings-tab-projects'));
    await waitFor(() => {
      const prefsBox = screen.getByTestId('bh-settings-ui-preferences');
      expect(prefsBox).toHaveTextContent('"valid_scan_root_count": 1');
      expect(prefsBox).toHaveTextContent('"host_paths_redacted": true');
      expect(prefsBox).not.toHaveTextContent('/srv/private-study-root');
      expect(prefsBox).not.toHaveTextContent('/opt/invalid-root');
    });

    fireEvent.click(screen.getByTestId('bh-settings-tab-modules'));
    await waitFor(() => {
      const statusBox = screen.getByTestId('bh-settings-hub-status');
      expect(statusBox).toHaveTextContent('"state": "healthy"');
      expect(statusBox).toHaveTextContent('[已按 D-9 脱敏的宿主机路径]');
      expect(statusBox).not.toHaveTextContent('/opt/bioharness/releases/v1');
      expect(statusBox).not.toHaveTextContent('/srv/bioharness/modules');
    });

    fireEvent.click(screen.getByTestId('bh-settings-tab-core'));
    await waitFor(() => {
      const coreBox = screen.getByTestId('bh-settings-core-config');
      expect(coreBox).toHaveTextContent('GET /management/v1/core-config');
      expect(coreBox).toHaveTextContent('fullhash999');
      expect(coreBox).toHaveTextContent('[已按 D-9 脱敏的宿主机路径]');
      expect(coreBox).not.toHaveTextContent('/var/lib/bioharness/core.toml');
    });
  });

  test('AppShell switches to Radix Sheet drawers on compact mobile viewports', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('max-width: 1023px'),
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    const fetchMock = jest.fn(async (url: string) => {
      if (url === '/api/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: 'bioharness-web',
            account_username: 'researcher',
            workspaces: ['demo-ws'],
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
            source: { owner: 'projects', interface: 'discover' },
            observed_at: '2026-12-14T00:00:00Z',
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;

    try {
      const { default: AppShell } = await import('~/app/AppShell');
      render(
        <ThemeProvider>
          <QueryClientProvider client={makeQueryClient()}>
            <AuthProvider>
              <MemoryRouter initialEntries={['/p']}>
                <Routes>
                  <Route path="/p" element={<AppShell initialMode="canvas" />} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </QueryClientProvider>
        </ThemeProvider>,
      );

      expect(screen.getByTestId('bh-mobile-nav-trigger')).toBeInTheDocument();
      expect(screen.getByTestId('bh-mobile-inspector-trigger')).toBeInTheDocument();
      expect(screen.queryByTestId('bh-project-tree')).not.toBeInTheDocument();
      expect(screen.queryByTestId('bh-right-panel')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('bh-mobile-nav-trigger'));
      await waitFor(() => {
        expect(screen.getByTestId('bh-mobile-nav-sheet')).toBeInTheDocument();
        expect(screen.getByTestId('bh-project-tree')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bh-mobile-inspector-trigger'));
      await waitFor(() => {
        expect(screen.getByTestId('bh-mobile-inspector-sheet')).toBeInTheDocument();
        expect(screen.getByTestId('bh-right-panel')).toBeInTheDocument();
      });
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
