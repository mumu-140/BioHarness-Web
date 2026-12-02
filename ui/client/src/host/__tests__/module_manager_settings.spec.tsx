import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BioHarnessModulesSettings } from '../BioHarnessCapabilitiesSettings';
import * as api from '../bioharness';
import * as ws from '../workspace';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'zh-Hans', language: 'zh-Hans' },
    t: (key: string) => key,
  }),
}));

const catalog: api.ManagedModuleCatalogResponse = {
  status: 'verified',
  workspace_id: 'test-ws',
  workspace: {
    generation: 9, rollback_available: true,
    pending_recovery: false, config_drift: false,
    binding_drift: false, user_changes_pending: false,
  },
  hub_generation: 9,
  hub_current: true,
  cli_plan_status: 'unavailable',
  configuration: { mode: 'host-operator', schema_available: false, editable: false },
  modules: [
    {
      module: 'statistics', installation_id: 'statistics-r2', instance_id: 'statistics',
      version: '0.2.0', revision: 'a'.repeat(40), installation_status: 'observed',
      installed: true, retired: false, enabled: true, contributions: ['cli', 'resources'],
      transport: 'local', mcp_tools: [], mcp_observed_tools: [], mcp_status: 'not_declared',
      cli: { status: 'unavailable', actions: [] }, actually_used: null, use_count: null,
    },
    {
      module: 'knowledge', installation_id: 'knowledge-r2', instance_id: 'knowledge',
      version: '0.2.1', revision: 'b'.repeat(40), installation_status: 'observed',
      installed: true, retired: false, enabled: true, contributions: ['mcp', 'resources'],
      transport: 'local', mcp_tools: ['knowledge_search'], mcp_observed_tools: ['knowledge_search'],
      mcp_status: 'available', cli: { status: 'not_declared', actions: [] },
      actually_used: false, use_count: 0,
    },
  ],
};

function setup() {
  const openCapabilitiesView = jest.fn();
  jest.spyOn(ws, 'useBioHarnessWorkspace').mockReturnValue({
    service: 'test-service', workspace: 'test-ws', openCapabilitiesView,
  } as unknown as ReturnType<typeof ws.useBioHarnessWorkspace>);
  jest.spyOn(api, 'fetchManagedModuleCatalog').mockResolvedValue(catalog);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <BioHarnessModulesSettings />
    </QueryClientProvider>,
  );
  return { openCapabilitiesView };
}

describe('Manager-backed modules settings', () => {
  beforeEach(() => jest.spyOn(api, 'fetchLocalManagerDirectory').mockResolvedValue({ enabled: false, targets: [] }));
  afterEach(() => jest.restoreAllMocks());

  it('renders actual installations and separates CLI failure from installation', async () => {
    setup();
    expect(await screen.findByTestId('bh-managed-module-statistics')).toBeInTheDocument();
    expect(screen.getByText(/已登记发行/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('CLI');
    expect(screen.getByTestId('bh-module-manager-detail')).toHaveTextContent('CLI · unavailable');
    expect(screen.getByTestId('bh-module-manager-detail')).toHaveTextContent('可信宿主 operator');
    fireEvent.click(screen.getByTestId('bh-managed-module-knowledge'));
    expect(screen.getByTestId('bh-module-manager-detail')).toHaveTextContent('knowledge_search');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'statistics' } });
    expect(screen.queryByTestId('bh-managed-module-knowledge')).not.toBeInTheDocument();
  });

  it('opens existing module workbench rather than inventing a configuration mutation', async () => {
    const { openCapabilitiesView } = setup();
    await screen.findByTestId('bh-managed-module-statistics');
    fireEvent.click(screen.getByRole('button', { name: '专业模块工作台' }));
    expect(openCapabilitiesView).toHaveBeenCalledWith({ tab: 'modules' });
  });

  it('reports Manager failures as unavailable rather than as an empty store', async () => {
    jest.spyOn(ws, 'useBioHarnessWorkspace').mockReturnValue({
      service: 'test-service', workspace: 'test-ws', openCapabilitiesView: jest.fn(),
    } as unknown as ReturnType<typeof ws.useBioHarnessWorkspace>);
    jest.spyOn(api, 'fetchManagedModuleCatalog').mockRejectedValue(new Error('Manager 503'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><BioHarnessModulesSettings /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Manager 状态无法核实'));
    expect(screen.queryByTestId('bh-managed-module-statistics')).not.toBeInTheDocument();
  });

  it('explains a workspace without a configured Manager instead of reporting a host failure', async () => {
    jest.spyOn(ws, 'useBioHarnessWorkspace').mockReturnValue({
      service: 'test-service', workspace: 'test-ws', openCapabilitiesView: jest.fn(),
    } as unknown as ReturnType<typeof ws.useBioHarnessWorkspace>);
    const fetch = jest.spyOn(api, 'fetchManagedModuleCatalog').mockRejectedValue(
      new api.BioHarnessApiError(503, 'MANAGER_UNCONFIGURED', 'This workspace has no configured Module Manager'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><BioHarnessModulesSettings /></QueryClientProvider>);
    expect(await screen.findByTestId('bh-module-manager-unconfigured')).toHaveTextContent('BIOHARNESS_WEB_MODULE_HUBS');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it('lets the Settings catalog read through the host gate, read-only', async () => {
  const response = { status: 'verified', modules: [] };
  const native = jest.fn().mockResolvedValue({ ok: true, json: async () => response });
  const original = Object.getOwnPropertyDescriptor(window, 'fetch');
  Object.defineProperty(window, 'fetch', { configurable: true, writable: true, value: native });
  try {
    let real!: typeof import('../bioharness');
    let gate!: typeof import('../gate');
    jest.isolateModules(() => {
      real = require('../bioharness');
      gate = require('../gate');
    });
    await expect(real.fetchManagedModuleCatalog('ws-a')).resolves.toEqual(response);
    const called = native.mock.calls[0][0] as URL;
    expect(called.pathname).toBe('/api/workspaces/ws-a/modules/manager');
    await expect(gate.hostFetch(called.pathname, { method: 'POST' })).rejects.toThrow('host path is not approved');
    await expect(gate.hostFetch(called.pathname, { method: 'PUT' })).rejects.toThrow('host path is not approved');
    expect(native).toHaveBeenCalledTimes(1);
  } finally {
    if (original) Object.defineProperty(window, 'fetch', original);
    else Reflect.deleteProperty(window, 'fetch');
  }
});
