/* W2: the existing LibreChat sidebar now seats the Projects/Cells tree. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RecoilRoot } from 'recoil';
import ConversationsSection from '../ConversationsSection';

jest.mock('~/hooks/AuthContext', () => ({
  useAuthContext: () => ({ isAuthenticated: true, user: { id: 'service:test' }, token: 'marker' }),
}));

jest.mock('~/components/Nav/AccountSettings', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/hooks/Nav/useDrawerViewport', () => ({
  __esModule: true,
  default: () => false,
}));

jest.mock('~/hooks/Nav/useSidebarToggle', () => ({
  __esModule: true,
  default: () => ({ setSidebarOpen: jest.fn() }),
}));

jest.mock('~/host/projects', () => {
  const actual = jest.requireActual('~/host/projects');
  return {
    ...actual,
    discoverProjects: jest.fn().mockResolvedValue({
      projects: [{
        root: '/synthetic-project',
        manifest: { project_id: 'P-1', name: 'Motif project', entry_cell_id: 'C1' },
      }],
      scanErrors: [],
      observedAt: '2026-12-10T00:00:00Z',
    }),
    readProjectGraph: jest.fn().mockResolvedValue({
      data: {
        entry_cell_id: 'C1',
        nodes: [
          { cell_id: 'C1', name: 'entry', parent_cell_id: null, intent: { question: 'Question one' } },
          { cell_id: 'C2', name: 'confound', parent_cell_id: 'C1', intent: { question: 'Question two' } },
        ],
        edges: [{ src: 'C1', dst: 'C2', kind: 'parent' }],
        unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'projects' }],
      },
      source: { owner: 'bioharness-projects', interface: 'ProjectStore.list_cells' },
      observed_at: '2026-12-10T00:00:00Z',
    }),
  };
});

describe('ConversationsSection (W2 Project/Cell navigation)', () => {
  it('renders the Project with nested Cells and reports G42 without Governance scope links', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RecoilRoot>
          <MemoryRouter initialEntries={['/p/P-1']}>
              <ConversationsSection />
          </MemoryRouter>
        </RecoilRoot>
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId('bh-project-tree')).toBeInTheDocument();
    expect(await screen.findByTestId('bh-tree-project-P-1')).toHaveTextContent('Motif project');
    expect(await screen.findByTestId('bh-tree-cell-C1')).toHaveTextContent('entry');
    expect(await screen.findByTestId('bh-tree-cell-C2')).toHaveTextContent('confound');
    expect(screen.getByTestId('bh-tree-ref-unavailable')).toHaveTextContent('G42');
    expect(screen.queryByTestId('bh-open-requests-section')).not.toBeInTheDocument();
  });
});
