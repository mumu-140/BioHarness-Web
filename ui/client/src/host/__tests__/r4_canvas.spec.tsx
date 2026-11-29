import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { InvocationItem } from '../bioharness';
import { projectDelegateCanvas } from '../delegateCanvas';
import { DelegateIconStrip, RequestDelegateStrip } from '../BioHarnessDelegateIcons';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { resolvedLanguage: 'en', language: 'en' },
  }),
}));

const req = 'sci-fixture';
const link = { request_id: req, step_id: 'survey', plan_version: 3, source: 'science_now' };
const steps = new Set(['survey']);

function row(id: string, kind: string, cursor: number, overrides: Partial<InvocationItem> = {}): InvocationItem {
  return {
    id, kind, cursor, run_id: 'run-a', parent_operation_id: null, name: kind, state: 'SUCCEEDED',
    started_at: '2026-11-29T01:00:00Z', ended_at: '2026-11-29T01:00:05Z', server: null,
    input: null, output: null, error: null, note: null, initiator: 'host', details: {}, ...overrides,
  };
}
const parent = row('batch', 'delegation', 1, { details: { request_id: req, step_link: link } });
const child = row('child', 'subagent', 2, {
  parent_operation_id: 'batch', input: { task: 'Check method' },
  details: { request_id: req, step_link: link, model: 'fixture-model' },
});
const model = row('model', 'model', 3, { parent_operation_id: 'child', name: 'fixture-model' });
const tool = row('tool', 'tool', 4, { parent_operation_id: 'child', name: 'literature', state: 'FAILED' });
const alien = row('alien', 'tool', 9, { parent_operation_id: 'child', run_id: 'run-other' });

it('uses only observed child/parent and latest same-run model/tool activities', () => {
  const result = projectDelegateCanvas([parent, child, model, tool, alien], req, 3, steps);
  expect(result.count).toBe(1);
  expect(result.requestLevel).toEqual([]);
  expect(result.byStep.get('survey')).toEqual([{
    item: child, task: 'Check method', latest: tool, elapsedSeconds: 5,
  }]);
  expect(projectDelegateCanvas([parent, model, tool], req, 3, steps).count).toBe(0);
  expect(projectDelegateCanvas([parent, child], null, 3, steps).count).toBe(0);
});

it('keeps missing, stale, mismatched and model-invented step links at Request level', () => {
  for (const version of [undefined, 0, 2, 4]) {
    const projected = projectDelegateCanvas([parent, child], req, version, steps);
    expect(projected.requestLevel.map((entry) => entry.item.id)).toEqual(['child']);
    expect(projected.byStep.size).toBe(0);
  }
  for (const observed of [
    [child],
    [parent, { ...child, details: { step_link: { ...link, source: 'model' } } }],
    [{ ...parent, details: { step_link: { ...link, step_id: 'other' } } }, child],
    [parent, { ...child, details: { step_link: { ...link, request_id: 'other' } } }],
  ]) {
    const projected = projectDelegateCanvas(observed, req, 3, steps);
    expect(projected.requestLevel).toHaveLength(1);
    expect(projected.byStep.size).toBe(0);
  }
  expect(projectDelegateCanvas([parent, { ...child, details: { request_id: 'other' } }], req, 3, steps).count).toBe(0);
  expect(projectDelegateCanvas([{ ...parent, run_id: 'run-other' }, child], req, 3, steps).count).toBe(0);
});

it('shows compact icon progress and opens exactly the selected run and operation', async () => {
  const inspect = jest.fn();
  const agents = projectDelegateCanvas([parent, child, model, tool], req, undefined, steps).requestLevel;
  render(<DelegateIconStrip onInspect={inspect} stale>{agents}</DelegateIconStrip>);
  expect(screen.queryByText('Check method')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-delegate-icon-child'));
  expect(await screen.findByText('Check method')).toBeInTheDocument();
  expect(screen.getByText(/Latest observed:.*literature/)).toBeInTheDocument();
  expect(screen.getByText('Recorded duration: 5.0 s')).toBeInTheDocument();
  expect(screen.getByText('Last recorded')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-delegate-detail-child'));
  expect(inspect).toHaveBeenCalledWith('run-a', 'child');
});

it('prioritizes active children, bounds the icon strip and exposes remaining loaded children', async () => {
  const others = [1, 2, 3, 4].map((n) => row('child-' + n, 'subagent', n + 2, {
    parent_operation_id: 'batch', state: n === 1 ? 'STARTED' : n === 2 ? 'UNKNOWN' : 'FAILED',
    input: { task: 'Task ' + n }, ended_at: n === 1 ? null : child.ended_at,
  }));
  const agents = projectDelegateCanvas([parent, child, ...others], req, undefined, steps).requestLevel;
  expect(agents[0].item.id).toBe('child-1');
  expect(agents[1].item.id).toBe('child-2');
  const inspect = jest.fn();
  const older = jest.fn();
  render(<RequestDelegateStrip agents={agents} count={agents.length} stale={false}
    hasOlder loadingOlder={false} unavailable={false} onLoadOlder={older} onInspect={inspect} />);
  expect(screen.getAllByTestId(/^bh-delegate-icon-(?!strip$)/)).toHaveLength(3);
  expect(screen.getByTestId('bh-delegate-overflow')).toHaveTextContent('+2');
  fireEvent.click(screen.getByTestId('bh-delegate-overflow'));
  expect(await screen.findByTestId('bh-delegate-brief-child')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-delegate-detail-child'));
  expect(inspect).toHaveBeenCalledWith('run-a', 'child');
  fireEvent.click(screen.getByRole('button', { name: 'Load older records' }));
  expect(older).toHaveBeenCalledTimes(1);
});

it('does not display fake agents when no delegation was observed', () => {
  const { container } = render(<RequestDelegateStrip agents={[]} count={0} stale={false}
    hasOlder={false} loadingOlder={false} unavailable={false} onLoadOlder={jest.fn()} onInspect={jest.fn()} />);
  expect(container).toBeEmptyDOMElement();
});

it('keeps the active child popover mounted when live status changes reorder icons', async () => {
  const observed = [1, 2, 3, 4].map((n) => row('child-' + n, 'subagent', n + 2, {
    parent_operation_id: 'batch', input: { task: 'Task ' + n }, state: 'SUCCEEDED',
  }));
  const agents = projectDelegateCanvas([parent, ...observed], req, undefined, steps).requestLevel;
  const onInspect = jest.fn();
  const view = render(<DelegateIconStrip onInspect={onInspect}>{agents}</DelegateIconStrip>);
  fireEvent.click(screen.getByTestId('bh-delegate-icon-child-4'));
  expect(await screen.findByText('Task 4')).toBeInTheDocument();
  const reordered = projectDelegateCanvas([parent, ...observed.map((item) =>
    item.id === 'child-4' ? item : { ...item, state: 'STARTED' })], req, undefined, steps).requestLevel;
  view.rerender(<DelegateIconStrip onInspect={onInspect}>{reordered}</DelegateIconStrip>);
  expect(screen.getByText('Task 4')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('bh-delegate-detail-child-4'));
  expect(onInspect).toHaveBeenCalledWith('run-a', 'child-4');
});
