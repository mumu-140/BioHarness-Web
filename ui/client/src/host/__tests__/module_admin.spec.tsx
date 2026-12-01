import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BioHarnessModuleAdmin } from '../BioHarnessModuleAdmin';
import * as api from '../bioharness';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'en', language: 'en' },
    t: (key: string) => key,
  }),
}));

const view: api.ModuleAdminView = {
  workspace_id: 'test-ws',
  manager_workspace_id: 'ws-fixture',
  generation: 4,
  duplicate_active_modules: {},
  jobs: [],
  modules: [
    {
      module: 'literature', available_versions: ['0.1.0', '0.2.2'], latest_version: '0.2.2',
      installed: null, binding: null, upgrade_to: null, configuration: [], mcp_tools_latest: [],
    },
    {
      module: 'workspace-hub', available_versions: ['0.2.2', '0.2.3'], latest_version: '0.2.3',
      installed: { installation_id: 'workspace-hub-sbx-0.2.2-aa4ec18', version: '0.2.2',
        revision: 'a'.repeat(40), installation_status: 'observed' },
      binding: { instance_id: 'workspace-hub', enabled: false, tools: [] },
      upgrade_to: '0.2.3',
      configuration: [
        { name: 'BIOHARNESS_NEXUS_MCP_URL', kind: 'string', required: true, set: true,
          value: 'http://127.0.0.1:9/mcp' },
        { name: 'BIOHARNESS_NEXUS_MCP_KEY_FILE', kind: 'secret_ref', required: true, set: false },
      ],
      mcp_tools_latest: ['workspace_identify'],
    },
  ],
};

const job = (state: api.ModuleAdminJob['state']): api.ModuleAdminJob => ({
  id: 'job-1', workspace_id: 'test-ws', action: 'configure', module: null, state,
  created_at: 1, finished_at: state === 'succeeded' ? 2 : null,
  steps: [{ step: 'configure', state }], result: null, error: null,
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BioHarnessModuleAdmin service="svc" workspace="test-ws" />
    </QueryClientProvider>,
  );
}

describe('Local module administration panel', () => {
  afterEach(() => jest.restoreAllMocks());

  it('offers install, upgrade, toggle, configure and uninstall from the admin view', async () => {
    jest.spyOn(api, 'fetchModuleAdmin').mockResolvedValue(view);
    const install = jest.spyOn(api.moduleAdminActions, 'install').mockResolvedValue(job('queued'));
    jest.spyOn(api, 'fetchModuleAdminJob').mockResolvedValue(job('succeeded'));
    renderPanel();
    expect(await screen.findByTestId('bh-module-admin-panel')).toBeInTheDocument();
    expect(screen.getByTestId('bh-module-admin-upgrade-workspace-hub')).toHaveTextContent('Upgrade to v0.2.3');
    expect(screen.getByTestId('bh-module-admin-toggle-workspace-hub')).toHaveTextContent('Enable');
    expect(screen.getByTestId('bh-module-admin-uninstall-workspace-hub')).toBeInTheDocument();
    expect(screen.queryByTestId('bh-module-admin-upgrade-literature')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bh-module-admin-install-literature'));
    expect(install).toHaveBeenCalledWith('test-ws', 'literature', '0.2.2');
    await waitFor(() => expect(screen.getByTestId('bh-module-admin-job'))
      .toHaveAttribute('data-state', 'succeeded'));
  });

  it('locks every action while a new job is being started, and shows that job, not the last one', async () => {
    jest.spyOn(api, 'fetchModuleAdmin').mockResolvedValue(view);
    let resolveStart: (value: api.ModuleAdminJob) => void = () => undefined;
    jest.spyOn(api.moduleAdminActions, 'install').mockImplementation(
      () => new Promise((resolve) => { resolveStart = resolve; }));
    jest.spyOn(api, 'fetchModuleAdminJob').mockResolvedValue({ ...job('succeeded'), id: 'job-2' });
    renderPanel();
    fireEvent.click(await screen.findByTestId('bh-module-admin-install-literature'));
    expect(screen.getByTestId('bh-module-admin-upgrade-workspace-hub')).toBeDisabled();
    expect(screen.getByTestId('bh-module-admin-job')).toHaveAttribute('data-job-id', '');
    resolveStart({ ...job('queued'), id: 'job-2' });
    await waitFor(() => expect(screen.getByTestId('bh-module-admin-job'))
      .toHaveAttribute('data-job-id', 'job-2'));
    await waitFor(() => expect(screen.getByTestId('bh-module-admin-upgrade-workspace-hub')).toBeEnabled());
  });

  it('keeps secrets write-only: password input, separate from values, cleared after submit', async () => {
    jest.spyOn(api, 'fetchModuleAdmin').mockResolvedValue(view);
    jest.spyOn(api, 'fetchModuleAdminJob').mockResolvedValue(job('running'));
    const configure = jest.spyOn(api.moduleAdminActions, 'configure').mockResolvedValue(job('queued'));
    renderPanel();
    fireEvent.click(await screen.findByTestId('bh-module-admin-configure-workspace-hub'));
    const secret = screen.getByTestId('bh-module-admin-config-field-BIOHARNESS_NEXUS_MCP_KEY_FILE');
    expect(secret).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('bh-module-admin-config-field-BIOHARNESS_NEXUS_MCP_URL'))
      .toHaveValue('http://127.0.0.1:9/mcp');
    fireEvent.change(screen.getByTestId('bh-module-admin-config-field-BIOHARNESS_NEXUS_MCP_URL'),
      { target: { value: 'http://127.0.0.1:10/mcp' } });
    fireEvent.change(secret, { target: { value: 'sk-test-secret' } });
    fireEvent.click(screen.getByTestId('bh-module-admin-config-save-workspace-hub'));
    await waitFor(() => expect(configure).toHaveBeenCalledWith(
      'test-ws', 'workspace-hub-sbx-0.2.2-aa4ec18', 'workspace-hub',
      { BIOHARNESS_NEXUS_MCP_URL: 'http://127.0.0.1:10/mcp' },
      { BIOHARNESS_NEXUS_MCP_KEY_FILE: 'sk-test-secret' }, []));
    expect(screen.queryByDisplayValue('sk-test-secret')).not.toBeInTheDocument();
  });

  it('renders nothing when administration is not enabled for the workspace', async () => {
    const fetch = jest.spyOn(api, 'fetchModuleAdmin').mockRejectedValue(
      new api.BioHarnessApiError(404, 'MODULE_ADMIN_DISABLED', 'disabled'));
    const { container } = renderPanel();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

it('lets the admin routes, and only those, through the real host gate', async () => {
  const native = jest.fn().mockResolvedValue({
    ok: true, status: 202, json: async () => ({ id: 'job-1', state: 'queued' }),
  });
  const original = Object.getOwnPropertyDescriptor(window, 'fetch');
  Object.defineProperty(window, 'fetch', { configurable: true, writable: true, value: native });
  try {
    let real!: typeof import('../bioharness');
    let gate!: typeof import('../gate');
    jest.isolateModules(() => {
      real = require('../bioharness');
      gate = require('../gate');
    });
    await real.fetchModuleAdmin('ws-a');
    await real.fetchModuleAdminJob('ws-a', 'job-1');
    await real.moduleAdminActions.install('ws-a', 'workspace-hub', '0.2.3');
    await real.moduleAdminActions.upgrade('ws-a', 'workspace-hub', '0.2.3');
    await real.moduleAdminActions.uninstall('ws-a', 'id-1');
    await real.moduleAdminActions.setEnabled('ws-a', 'id-1', 'inst', false);
    await real.moduleAdminActions.configure('ws-a', 'id-1', 'inst', {}, { K_KEY_FILE: 's' }, []);
    const paths = native.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${(url as URL).pathname}`);
    expect(paths).toEqual([
      'GET /api/workspaces/ws-a/modules/admin',
      'GET /api/workspaces/ws-a/modules/admin/jobs/job-1',
      'POST /api/workspaces/ws-a/modules/admin/install',
      'POST /api/workspaces/ws-a/modules/admin/upgrade',
      'POST /api/workspaces/ws-a/modules/admin/uninstall',
      'POST /api/workspaces/ws-a/modules/admin/enabled',
      'POST /api/workspaces/ws-a/modules/admin/configure',
    ]);
    for (const [method, path] of [
      ['POST', '/api/workspaces/ws-a/modules/admin/delete'],
      ['PUT', '/api/workspaces/ws-a/modules/admin/configure'],
      ['POST', '/api/workspaces/ws-a/modules/admin'],
      ['POST', '/api/workspaces/ws-a/modules/manager'],
      ['GET', '/api/workspaces/ws-a/modules/admin/jobs/a/b'],
    ]) {
      await expect(gate.hostFetch(path, { method })).rejects.toThrow('host path is not approved');
    }
    expect(native).toHaveBeenCalledTimes(7);
  } finally {
    if (original) Object.defineProperty(window, 'fetch', original);
    else Reflect.deleteProperty(window, 'fetch');
  }
});
