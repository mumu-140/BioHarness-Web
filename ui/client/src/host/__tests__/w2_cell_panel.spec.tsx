/** W2 Cell inspector verifies only the owner's evidence and read-only actions. */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BioHarnessCellPanel from '../BioHarnessCellPanel';
import type { CellManifest } from '../projects';
import { readCellEntry, readRecord } from '../projects';

jest.mock('../projects', () => {
  const original = jest.requireActual('../projects');
  return { ...original, readCellEntry: jest.fn(), readRecord: jest.fn() };
});

const cell: CellManifest = {
  cell_id: 'C1', project_id: 'P1', schema_version: 1, name: 'Entry Cell',
  parent_cell_id: null, intent: {
    question: 'Is motif associated with binding?', purpose: 'Identify a testable candidate',
    scope: 'Synthetic peptides', expected_delivery: null,
  },
  workdir: null,
  request_ids: ['sci-123'],
  session_refs: [],
  capability_refs: ['literature'],
  record_refs: [{ cell_id: 'C1', record_id: 'R1', sha256: 'a'.repeat(64) }],
  last_handoff: { cell_id: 'C1', record_id: 'R1', sha256: 'a'.repeat(64) },
};

beforeEach(() => {
  (readCellEntry as jest.Mock).mockResolvedValue({
    data: {
      cell, project: { project_id: 'P1', name: 'Demo' },
      workdir: '/private', handoff_text: '# Handoff\nSynthetic only.',
      damaged_records: [{ code: 'HASH_MISMATCH', record_id: 'R2' }],
      warnings: ['Document source not validated'],
    },
    observed_at: '2026-12-10T00:00:00Z',
  });
  (readRecord as jest.Mock).mockResolvedValue({
    data: { ref: cell.record_refs[0], text: '# Handoff\nSynthetic only.' },
    observed_at: '2026-12-10T00:00:00Z',
  });
});

it('renders all owner facts, warnings and damaged records without activating Core now', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const close = jest.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <BioHarnessCellPanel root="/private/project" cell={cell} onClose={close} />
    </QueryClientProvider>,
  );
  expect(screen.getByTestId('bh-cell-intent')).toHaveTextContent('Is motif associated with binding?');
  expect(await screen.findByTestId('bh-cell-handoff')).toHaveTextContent('Synthetic only.');
  expect(screen.getByTestId('bh-cell-damaged')).toHaveTextContent('HASH_MISMATCH');
  expect(screen.getByTestId('bh-cell-warnings')).toHaveTextContent('Document source not validated');
  expect(screen.getByTestId('bh-cell-requests')).toHaveTextContent('G64');
  expect(screen.getByTestId('bh-cell-capabilities')).toHaveTextContent('未核验安装或可调用性');
  expect(screen.queryByText('/private')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-record-link-0'));
  expect(await screen.findByTestId('bh-record-reader')).toHaveTextContent('Synthetic only.');
  expect(readRecord).toHaveBeenCalledWith('/private/project', cell.record_refs[0]);
  fireEvent.click(screen.getByRole('button', { name: '收起 Cell 详情' }));
  expect(close).toHaveBeenCalledTimes(1);
});
