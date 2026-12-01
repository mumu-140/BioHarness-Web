import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BioHarnessProjectDirectoryPicker from '../BioHarnessProjectDirectoryPicker';
import { connectProjectDirectory, fetchProjectCandidates, fetchProjectRoots } from '../bioharness';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key,
    i18n: { resolvedLanguage: 'en', language: 'en' } }),
}));
jest.mock('../bioharness', () => ({
  ...jest.requireActual('../bioharness'),
  fetchProjectRoots: jest.fn(),
  fetchProjectCandidates: jest.fn(),
  connectProjectDirectory: jest.fn(),
}));

const roots = fetchProjectRoots as jest.MockedFunction<typeof fetchProjectRoots>;
const candidates = fetchProjectCandidates as jest.MockedFunction<typeof fetchProjectCandidates>;
const connect = connectProjectDirectory as jest.MockedFunction<typeof connectProjectDirectory>;

function mount(onConnected = jest.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return { onConnected, ...render(
    <QueryClientProvider client={client}>
      <BioHarnessProjectDirectoryPicker service="web" onConnected={onConnected} />
    </QueryClientProvider>,
  ) };
}

beforeEach(() => {
  jest.clearAllMocks();
  roots.mockResolvedValue({ roots: [{ id: 'approved', status: 'available' }] });
  candidates.mockResolvedValue({
    root_id: 'approved',
    candidates: [{ name: 'PPGR', connected: false }, { name: 'Existing', connected: true }],
    truncated: false, partial: false,
  });
  connect.mockResolvedValue({
    workspace_id: 'loc-synthetic', display_name: 'PPGR', already_connected: false,
    created: false, missing_documents: ['AGENTS.md'],
  });
});

it('keeps the approved directory list hidden until the user opens it', async () => {
  mount();
  expect(roots).not.toHaveBeenCalled();
  expect(screen.queryByTestId('bh-import-existing-directory')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-project-directory-toggle'));
  expect(await screen.findByTestId('bh-import-existing-directory')).toBeEnabled();
  expect(roots).toHaveBeenCalledTimes(1);
  expect(candidates).toHaveBeenCalledWith('approved');
  expect(screen.queryByText(/\/approved\//)).not.toBeInTheDocument();
});

it('imports an explicitly selected existing folder and exposes only the server identity', async () => {
  const callback = jest.fn();
  mount(callback);
  fireEvent.click(screen.getByTestId('bh-project-directory-toggle'));
  const button = await screen.findByTestId('bh-import-existing-directory');
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(connect).toHaveBeenCalledWith('import', 'approved', 'PPGR'));
  const success = await screen.findByTestId('bh-directory-connected');
  expect(success).toHaveTextContent('AGENTS.md');
  expect(callback).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('bh-open-imported-workspace'));
  expect(callback).toHaveBeenCalledWith('loc-synthetic');
});

it('uses a separate explicit action for the minimal new folder and surfaces errors', async () => {
  connect.mockRejectedValueOnce(new Error('Directory already exists'));
  mount();
  fireEvent.click(screen.getByTestId('bh-project-directory-toggle'));
  const name = await screen.findByTestId('bh-new-directory-name');
  fireEvent.change(name, { target: { value: 'New research folder' } });
  fireEvent.click(screen.getByTestId('bh-create-project-directory'));
  await waitFor(() => expect(connect).toHaveBeenCalledWith('create', 'approved', 'New research folder'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Directory already exists');
});
