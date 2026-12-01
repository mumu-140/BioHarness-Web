import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EvidenceAnchor } from '../bioharness';
import { fetchEvidenceHistory } from '../bioharness';
import BioHarnessHistoricalEvidence from '../BioHarnessHistoricalEvidence';

jest.mock('../bioharness', () => ({
  ...jest.requireActual('../bioharness'),
  fetchEvidenceHistory: jest.fn(),
}));
jest.mock('../BioHarnessEvidenceCodeViewer', () => ({
  __esModule: true,
  default: ({ content }: { content: string }) => (
    <pre data-testid="historical-code">{content}</pre>
  ),
}));

const read = fetchEvidenceHistory as jest.MockedFunction<typeof fetchEvidenceHistory>;
const anchor: EvidenceAnchor = {
  request_id: 'sci-fixture', submission_index: 2, evidence_id: 'e1', sha256: 'a'.repeat(64),
};

function mount(evidenceAnchor: EvidenceAnchor = anchor) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <BioHarnessHistoricalEvidence service="web-one" workspace="loc-synthetic"
        anchor={evidenceAnchor} name="sample.md" />
    </QueryClientProvider>,
  );
}

beforeEach(() => { jest.clearAllMocks(); });

it('reads only after explicit action and shows exact text separate from live preview', async () => {
  read.mockResolvedValue({
    ok: true, selector: {}, recorded_reference: 'MATCH',
    snapshot_integrity: 'MATCH', content_status: 'AVAILABLE',
    content: 'original history\nnot current text',
  });
  mount();
  expect(read).not.toHaveBeenCalled();
  expect(screen.getByText(/not the current source file/)).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-read-recorded-history'));
  await waitFor(() => expect(read).toHaveBeenCalledWith('loc-synthetic', anchor));
  expect(await screen.findByTestId('bh-history-verified')).toHaveTextContent('not');
  expect(await screen.findByTestId('historical-code')).toHaveTextContent('original history');
  expect(screen.getByTestId('historical-code')).not.toHaveTextContent('current file replaced');
});

it('does not guess current text for a missing historical Core snapshot', async () => {
  read.mockResolvedValue({
    ok: true, selector: {}, content_status: 'NOT_SNAPSHOTTED', content: null,
  });
  mount();
  fireEvent.click(screen.getByTestId('bh-read-recorded-history'));
  const notice = await screen.findByTestId('bh-history-unavailable');
  expect(notice).toHaveTextContent('NOT_SNAPSHOTTED');
  expect(notice).toHaveTextContent('never substituted');
  expect(screen.queryByTestId('historical-code')).not.toBeInTheDocument();
});

it('reports owner failures without substituting a live file', async () => {
  read.mockResolvedValue({
    ok: false, selector: {}, error: {
      origin: 'project-governance', code: null, message: 'Exact history unavailable',
    },
  });
  mount();
  fireEvent.click(screen.getByTestId('bh-read-recorded-history'));
  expect(await screen.findByTestId('bh-history-error')).toHaveTextContent('Exact history unavailable');
});

it('does not re-use the previous requested anchor after a different selection', async () => {
  read.mockResolvedValue({
    ok: true, selector: {}, recorded_reference: 'MATCH',
    snapshot_integrity: 'MATCH', content_status: 'AVAILABLE',
    content: 'old record text',
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const one = (value: EvidenceAnchor) => (
    <QueryClientProvider client={client}>
      <BioHarnessHistoricalEvidence service="web-one" workspace="loc-synthetic"
        anchor={value} name="sample.md" />
    </QueryClientProvider>
  );
  const { rerender } = render(one(anchor));
  fireEvent.click(screen.getByTestId('bh-read-recorded-history'));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  rerender(one({ ...anchor, evidence_id: 'e2' }));
  expect(screen.getByText(/requested only when selected/)).toBeInTheDocument();
  expect(read).toHaveBeenCalledTimes(1);
});
