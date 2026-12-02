import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BioHarnessLocalManagerSettings } from '../BioHarnessLocalManagerSettings';
import * as api from '../bioharness';
import * as ws from '../workspace';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'zh-Hans', language: 'zh-Hans' },
    t: (key: string) => key,
  }),
}));

const rev = 'a'.repeat(40);
const directory: api.LocalManagerDirectory = { enabled: true, targets: [
  { id: 'shared', scope: 'public', writable: true, consumers: [{ id: 'codex', role: 'consumer' }] },
  { id: 'mine', scope: 'personal', writable: false, consumers: [] },
] };
const snapshot = (id: string, enabled = true): api.LocalManagerSnapshot => ({
  status: 'verified', id, scope: id === 'shared' ? 'public' : 'personal', writable: id === 'shared',
  installations: [{ id: id + '-r1', module: 'literature', version: '0.1.0', revision: rev,
    installation_status: 'observed', installed: true, retired: false, managed_locally: true,
    configuration: [{ name: 'API_KEY_FILE', kind: 'secret_ref', required: true }] }],
  module_conflicts: {},
  consumers: id === 'shared' ? [{ id: 'codex', role: 'consumer', status: 'verified',
    generation: enabled ? 3 : 4, state: { pending_recovery: false, binding_drift: false,
      config_drift: false, user_changes_pending: false },
    bindings: [{ installation_id: 'shared-r1', module: 'literature', instance_id: 'lit', transport: 'local',
      enabled, tools: ['literature_search'], contributions: ['mcp'], configuration_read: true }] }] : [],
});

function setup() {
  jest.spyOn(ws, 'useBioHarnessWorkspace').mockReturnValue({
    service: 'fixture-service', workspace: 'fixture-project', openCapabilitiesView: jest.fn(),
  } as unknown as ReturnType<typeof ws.useBioHarnessWorkspace>);
  jest.spyOn(api, 'fetchLocalManagerDirectory').mockImplementation(async token => {
    if (token !== 'operator-test-secret') {
      throw new api.BioHarnessApiError(403, 'LOCAL_OPERATOR_REQUIRED', 'operator required');
    }
    return directory;
  });
  let enabled = true;
  jest.spyOn(api, 'fetchLocalManager').mockImplementation(async id => snapshot(id, enabled));
  const mutate = jest.spyOn(api, 'performLocalManagerAction').mockImplementation(async () => {
    enabled = false;
    return { status: 'manager-completed', refresh_required: true, operation: 'disable' };
  });
  const configuration = jest.spyOn(api, 'fetchLocalModuleConfig').mockResolvedValue({
    module: 'literature', installation_id: 'shared-r1', instance_id: 'lit',
    configuration_target: 'local-mcp', state: 'stored',
    fields: [{ name: 'API_KEY_FILE', kind: 'secret_ref', required: true, configured: true, redacted: true }],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><BioHarnessLocalManagerSettings /></QueryClientProvider>);
  return { mutate, configuration, client };
}

async function unlock() {
  const input = await screen.findByLabelText('operator 凭据');
  fireEvent.change(input, { target: { value: 'operator-test-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '解锁' }));
}

describe('Owner-local Manager settings T6', () => {
  afterEach(() => jest.restoreAllMocks());

  it('separates public, personal and consumer identities and does not grant personal write access', async () => {
    setup();
    await unlock();
    expect(await screen.findByTestId('bh-local-release-shared-r1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '个人模块' }));
    expect(await screen.findByTestId('bh-local-release-mine-r1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '逻辑卸载' })).toBeDisabled();
    expect(screen.queryByTestId('bh-local-release-shared-r1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '消费端' }));
    expect(await screen.findByRole('combobox', { name: '选择消费端' })).toHaveValue('codex');
    expect(screen.getByText(/绑定不等于工具已在线/)).toBeInTheDocument();
  });


  it('does not cache operator credential in query keys and lock hides private inventory', async () => {
    const { client } = setup();
    await unlock();
    await screen.findByTestId('bh-local-release-shared-r1');
    const keys = JSON.stringify(client.getQueryCache().getAll().map(q => q.queryKey));
    expect(keys).not.toContain('operator-test-secret');
    fireEvent.click(screen.getByRole('button', { name: '锁定管理端' }));
    expect(await screen.findByLabelText('operator 凭据')).toBeInTheDocument();
    expect(screen.queryByTestId('bh-local-release-shared-r1')).not.toBeInTheDocument();
    const leftover = JSON.stringify(client.getQueryCache().getAll().map(q => q.queryKey));
    expect(leftover).not.toContain('local-manager-config');
    // A fresh unauthenticated directory probe may have its own query key,
    // but no private inventory payload may survive the lock transition.
    const privateQueries = client.getQueryCache().getAll().filter(q =>
      Array.isArray(q.queryKey) && String(q.queryKey[2]).startsWith('local-manager'));
    expect(privateQueries.every(q => q.state.data === undefined)).toBe(true);
    expect(client.getMutationCache().getAll().filter(m =>
      JSON.stringify(m.options.mutationKey).includes('local-manager-action'))).toHaveLength(0);
  });

  it('requires operator confirmation and sends the exact current consumer generation and release identity', async () => {
    const { mutate, configuration } = setup();
    await unlock();
    await screen.findByTestId('bh-local-release-shared-r1');
    fireEvent.click(screen.getByRole('button', { name: '消费端' }));
    await screen.findByRole('button', { name: '停用' });
    fireEvent.click(screen.getByRole('button', { name: '查看配置' }));
    expect(await screen.findByText(/已存储配置/)).toBeInTheDocument();
    expect(configuration).toHaveBeenCalledWith('shared', 'codex', 'shared-r1', 'lit', 'operator-test-secret');
    fireEvent.click(screen.getByRole('button', { name: '停用' }));
    expect(screen.getByRole('button', { name: '执行' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /我已核对相关消费端/ }));
    fireEvent.click(screen.getByRole('button', { name: '执行' }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith('shared', {
      operation: 'disable', consumer: 'codex', installation: 'shared-r1',
      revision: rev, instance: 'lit', generation: 3, confirmed: true,
    }, 'operator-test-secret'));
    expect(await screen.findByRole('button', { name: '启用' })).toBeInTheDocument();
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
