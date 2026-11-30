import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { eventsToMessages, type ConversationEvent, type InvocationItem } from '../bioharness';
import { projectDelegateBatches } from '../delegateBatchEvents';
import {
  BioHarnessActivityPanel,
  DelegateBatchCard,
  DelegateBatchMessage,
  DelegateBatchProvider,
} from '../BioHarnessDelegateBatch';
import { operationKey, projectExecutionHierarchy } from '../executionHierarchy';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { resolvedLanguage: 'en', language: 'en' } }),
}));
const owner = { service: 'svc', workspace: 'pilot', requestId: 'req' };
const cid = 'conv-a';
const e = (seq: number, type: string, data: Record<string, unknown>, run_id = 'run-a'): ConversationEvent =>
  ({ seq, type, run_id, conversation_id: cid, data, at: new Date(1000 * seq).toISOString() });
const start = (seq: number, id: string, kind: string, extra: Record<string, unknown> = {}) =>
  e(seq, 'operation.started', { operation_id: id, kind, name: kind, ...extra });
const end = (seq: number, id: string, kind: string, state: string, extra: Record<string, unknown> = {}) =>
  e(seq, 'operation.finished', { operation_id: id, kind, name: kind, state, ...extra });
const events = [
  start(1, 'parent-model', 'model', { name: 'main-model' }),
  start(2, 'batch', 'delegation', { request_id: 'req', task_count: 8 }),
  start(3, 'good', 'subagent', { parent_operation_id: 'batch', request_id: 'req', input: { task: 'Check sources' }, model: 'child-model' }),
  start(4, 'bad', 'subagent', { parent_operation_id: 'batch', request_id: 'req', input: { task: 'Check method' }, model: 'child-model' }),
  start(5, 'child-model-1', 'model', { parent_operation_id: 'good', name: 'child-model' }),
  end(6, 'child-model-1', 'model', 'SUCCEEDED', { parent_operation_id: 'good', usage: { input_tokens: 11, output_tokens: 7 } }),
  end(7, 'child-model-2', 'model', 'FAILED', { parent_operation_id: 'bad', error: 'test child failure' }),
  end(8, 'good', 'subagent', 'SUCCEEDED', { parent_operation_id: 'batch', output: { report: { summary: 'Unverified candidate' },
    report_artifact: { service: 'svc', workspace: 'pilot', request_id: 'req', conversation_id: cid,
      run_id: 'run-a', operation_id: 'good', parent_operation_id: 'batch', validation: 'schema_validated', sha256: 'a'.repeat(64) } } }),
  end(9, 'bad', 'subagent', 'FAILED', { parent_operation_id: 'batch' }),
  end(10, 'batch', 'delegation', 'SUCCEEDED'),
];
it('projects actual child events, not planned counts, deduplicates recorded usage and preserves failures', () => {
  const batches = projectDelegateBatches([...events, events[5]], cid, owner);
  const batch = batches.get('bh-delegation-2')!;
  expect(batches.size).toBe(1);
  expect(batch.children.map((c) => [c.operationId, c.state, c.reportedTokens])).toEqual([
    ['good', 'SUCCEEDED', 18], ['bad', 'FAILED', null],
  ]);
  expect(batch.children[0].candidateSummary).toBe('Unverified candidate');
  expect(projectDelegateBatches(events, 'other', owner).size).toBe(0);
  expect(projectDelegateBatches(events, cid, { ...owner, requestId: 'other' }).size).toBe(0);
  expect(projectDelegateBatches(events, cid, { ...owner, workspace: 'other' }).get('bh-delegation-2')?.children[0].candidateSummary).toBeNull();
});

it('keeps child provider failures and model labels outside parent chat prose', () => {
  const messages = eventsToMessages(events, 'Parent draft', cid, 'fallback');
  expect(messages.filter((m) => m.messageId.startsWith('bh-delegation-'))).toHaveLength(1);
  expect(messages.some((m) => m.error)).toBe(false);
  expect(messages[messages.length - 1].model).toBe('main-model');
  expect(eventsToMessages([...events, end(11, 'parent-failure', 'model', 'FAILED')], '', cid, null)
    .some((m) => m.error)).toBe(true);
});

it('renders a one-line batch chip in the message body and the full batch in the Activity panel', () => {
  const inspect = jest.fn();
  const openActivity = jest.fn();
  const message = eventsToMessages(events, '', cid, null)[0];
  render(<DelegateBatchProvider conversationId={cid} service="svc" workspace="pilot" requestId="req"
    events={events} connected={false} inspect={inspect} openActivity={openActivity} focusedOperationId="batch">
    <DelegateBatchMessage message={message}><div>Fallback</div></DelegateBatchMessage>
    <BioHarnessActivityPanel onClose={jest.fn()} />
  </DelegateBatchProvider>);
  const chip = screen.getByTestId('bh-chat-batch-batch');
  expect(chip).toHaveTextContent('2 subagents finished');
  expect(chip).toHaveTextContent('1 succeeded');
  expect(chip).toHaveTextContent('1 failed');
  expect(screen.queryByText('Fallback')).not.toBeInTheDocument();
  // The chip carries no child rows; it opens the panel on this batch.
  expect(chip.querySelector('[data-testid^="bh-chat-child-"]')).toBeNull();
  fireEvent.click(chip);
  expect(openActivity).toHaveBeenCalledWith('batch');

  const panel = screen.getByTestId('bh-activity-panel');
  expect(screen.getByTestId('bh-activity-summary')).toHaveTextContent('2 subagents · 1 succeeded · 1 failed');
  expect(screen.getByTestId('bh-activity-batch-batch')).toHaveTextContent('18 reported tokens');
  const bad = screen.getByTestId('bh-chat-child-bad');
  expect(panel).toContainElement(bad);
  expect(bad).not.toHaveAttribute('open');
  bad.setAttribute('open', '');
  fireEvent.click(screen.getByTestId('bh-chat-child-detail-bad'));
  expect(inspect).toHaveBeenCalledWith('run-a', 'bad');
  fireEvent.click(screen.getByTestId('bh-chat-batch-detail-batch'));
  expect(inspect).toHaveBeenCalledWith('run-a', 'batch');
});

it('never infers cancelled or succeeded when a child lacks a terminal event', () => {
  const batch = projectDelegateBatches([events[1], events[2], events[9]], cid, owner).get('bh-delegation-2')!;
  expect(batch.children[0].state).toBe('STARTED');
  const { container } = render(<DelegateBatchCard batch={batch} connected={false} inspect={jest.fn()} />);
  expect(container).toHaveTextContent('recorded status only');
  expect(container).not.toHaveTextContent('Cancelled');
});

const row = (id: string, kind: string, cursor: number, partial: Partial<InvocationItem> = {}): InvocationItem =>
  ({ id, kind, cursor, run_id: 'run-a', name: kind, state: 'SUCCEEDED', started_at: '', ended_at: '',
    server: null, input: null, output: null, error: null, note: null, initiator: null, details: {}, ...partial });
const batchRow = row('batch', 'delegation', 1);
const childRow = row('child', 'subagent', 2, { parent_operation_id: 'batch', state: 'FAILED' });
const toolRow = row('tool', 'tool', 3, { parent_operation_id: 'child' });
const other = row('alien', 'tool', 4, { parent_operation_id: 'child', run_id: 'other' });

it('keeps ancestor context, filters by exact batch and collapses only the observed branch', () => {
  const rows = [toolRow, other, childRow, batchRow];
  const filtered = projectExecutionHierarchy(rows, (r) => r.state === 'FAILED', '', new Set(), true);
  expect(filtered.matched).toBe(1);
  expect(filtered.rows.map((r) => [r.item.id, r.depth, r.contextOnly])).toEqual([
    ['batch', 0, true], ['child', 1, false],
  ]);
  const exact = projectExecutionHierarchy(rows, () => true, operationKey(batchRow), new Set(), true);
  expect(exact.rows.map((r) => r.item.id)).toEqual(['batch', 'child', 'tool']);
  const collapsed = projectExecutionHierarchy(rows, () => true, '', new Set([operationKey(batchRow)]), false);
  expect(collapsed.rows.map((r) => r.item.id)).toEqual(['alien', 'batch']);
  expect(collapsed.rows[0].parentUnavailable).toBe(true);
});
it('does not invent relationships when parents are missing or cyclic', () => {
  const result = projectExecutionHierarchy([childRow], () => true, '', new Set(), false);
  expect(result.rows[0]).toMatchObject({ depth: 0, parentUnavailable: true });
  const cycle = projectExecutionHierarchy([row('a', 'tool', 1, { parent_operation_id: 'b' }),
    row('b', 'tool', 2, { parent_operation_id: 'a' })], () => true, '', new Set(), false);
  expect(cycle.rows.every((r) => r.depth === 0 && r.parentUnavailable)).toBe(true);
});
