/**
 * Homepage redesign: delivered conclusion card, localized synthesized rows, and the quiet
 * project row under the composer (not upstream LibreChat code).
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { eventsToMessages, ZH_MESSAGE_LABELS, type ConversationEvent, type NowData } from '../bioharness';
import { ConclusionCard, ConclusionMessage, ConclusionProvider } from '../BioHarnessConclusionCard';
import BioHarnessScopePicker from '../BioHarnessScopePicker';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { resolvedLanguage: 'zh-Hans', language: 'zh-Hans' } }),
}));

const delivered: NowData = {
  request_id: 'sci-1',
  phase: 'DELIVERED',
  delivery_kind: 'FINAL',
  answer: 'A **count table** maps genes to samples.',
  limitations: ['Synthetic fixture only.'],
  open_concerns: [{ about: 'S2', concern: 'Batch effect not checked.' }],
  disclosure: 'Review status: advisory only.',
  scope_context: { scope_id: 'proj-a' },
};

it('shows the delivered answer, limitations, concerns and disclosure with both actions', () => {
  const onBranch = jest.fn();
  const onOpenEvidence = jest.fn();
  render(<ConclusionCard nowData={delivered} runActive={false} onBranch={onBranch} onOpenEvidence={onOpenEvidence} />);
  expect(screen.getByTestId('bh-hitl-delivered')).toBeInTheDocument();
  expect(screen.getByText('结论')).toBeInTheDocument();
  expect(screen.getByText('已交付')).toBeInTheDocument();
  expect(screen.getByTestId('bh-conclusion-answer')).toHaveTextContent('A count table maps genes to samples.');
  expect(screen.getByTestId('bh-conclusion-limitations')).toHaveTextContent('Synthetic fixture only.');
  expect(screen.getByTestId('bh-conclusion-concerns')).toHaveTextContent('Batch effect not checked.');
  expect(screen.getByTestId('bh-conclusion-disclosure')).toHaveTextContent('Review status: advisory only.');
  fireEvent.click(screen.getByTestId('bh-branch-delivered-btn'));
  expect(onBranch).toHaveBeenCalledWith({ requestId: 'sci-1', scopeId: 'proj-a' });
  fireEvent.click(screen.getByTestId('bh-conclusion-evidence-btn'));
  expect(onOpenEvidence).toHaveBeenCalled();
});

it('replaces only the recorded delivery row, and only once Core reports delivery', () => {
  const events: ConversationEvent[] = [
    { seq: 1, run_id: 'r', type: 'user.message', data: { text: 'Q' } },
    { seq: 2, run_id: 'r', type: 'notice', data: { source: 'host', code: 'CORE_DELIVERY_CONFIRMED', text: 'Core confirmed delivery; no additional model request is needed.' } },
  ];
  const rows = eventsToMessages(events, '', 'c1', null, ZH_MESSAGE_LABELS);
  expect(rows[1].sender).toBe('工作台');
  expect(rows[1].text).toContain('Core 已确认交付');
  const value = {
    conversationId: 'c1', deliveryMessageId: 'e-2', nowData: delivered, runActive: false,
    onBranch: jest.fn(), onOpenEvidence: jest.fn(),
  };
  const { rerender } = render(
    <ConclusionProvider value={value}>
      <ConclusionMessage message={rows[0]}><span>user row</span></ConclusionMessage>
      <ConclusionMessage message={rows[1]}><span>notice row</span></ConclusionMessage>
    </ConclusionProvider>,
  );
  expect(screen.getByText('user row')).toBeInTheDocument();
  expect(screen.queryByText('notice row')).not.toBeInTheDocument();
  expect(screen.getByTestId('bh-conclusion-card')).toBeInTheDocument();
  rerender(
    <ConclusionProvider value={{ ...value, nowData: { request_id: 'sci-1', phase: 'WORKING' } }}>
      <ConclusionMessage message={rows[1]}><span>notice row</span></ConclusionMessage>
    </ConclusionProvider>,
  );
  expect(screen.getByText('notice row')).toBeInTheDocument();
  expect(screen.queryByTestId('bh-conclusion-card')).not.toBeInTheDocument();
});

it('keeps the recorded English rows by default', () => {
  const rows = eventsToMessages(
    [{ seq: 1, run_id: 'r', type: 'notice', data: { source: 'host', code: 'CORE_DELIVERY_CONFIRMED', text: 'Recorded.' } }],
    '', 'c1', null,
  );
  expect(rows[0].sender).toBe('Workspace');
  expect(rows[0].text).toBe('**Workspace:** Recorded.');
});

it('files a new question under an existing project from one quiet row', () => {
  const onScopeModeChange = jest.fn();
  const onSelectedScopeIdChange = jest.fn();
  render(
    <BioHarnessScopePicker
      scopes={[{ scope_id: 'PPGR', path: ['PPGR'] }]}
      scopeMode="none"
      onScopeModeChange={onScopeModeChange}
      selectedScopeId=""
      onSelectedScopeIdChange={onSelectedScopeIdChange}
      newScopeId=""
      onNewScopeIdChange={jest.fn()}
      scopeProblem={null}
    />,
  );
  expect(screen.getByTestId('bh-scope-selector')).toHaveTextContent('归入');
  expect(screen.queryByTestId('bh-new-scope-input')).not.toBeInTheDocument();
  fireEvent.change(screen.getByTestId('bh-scope-mode'), { target: { value: 'existing' } });
  expect(onScopeModeChange).toHaveBeenCalledWith('existing');
  expect(onSelectedScopeIdChange).toHaveBeenCalledWith('PPGR');
});
