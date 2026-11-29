import { bhKeys, delegateReportAnchor, delegateReportMatchesAnchor, type InvocationItem } from '../bioharness';
import { formatOpKindLabel } from '../i18n';

const owner = { service: 'service-a', workspace: 'ws-a', request_id: 'sci-a', conversation_id: 'c-a' };
const anchor = { ...owner, run_id: 'run-a', operation_id: 'op-a', parent_operation_id: 'batch-a', sha256: 'a'.repeat(64) };
const item: InvocationItem = {
  cursor: 1, id: anchor.operation_id, run_id: anchor.run_id, parent_operation_id: anchor.parent_operation_id,
  kind: 'subagent', name: 'research_delegate', state: 'SUCCEEDED',
  started_at: '', ended_at: '', server: null, input: null,
  output: { report_artifact: anchor }, error: null, note: null, initiator: null, details: {},
};

it('anchors reports to every observed owner and operation field', () => {
  expect(delegateReportAnchor(item, owner)).toEqual(anchor);
  for (const key of Object.keys(anchor) as (keyof typeof anchor)[]) {
    const changed = { ...anchor, [key]: key === 'sha256' ? 'b'.repeat(64) : 'different' };
    expect(delegateReportMatchesAnchor(changed, anchor)).toBe(false);
    expect(bhKeys.delegateReport(changed)).not.toEqual(bhKeys.delegateReport(anchor));
  }
  expect(delegateReportAnchor(item, { ...owner, workspace: 'ws-b' })).toBeNull();
  expect(delegateReportAnchor({ ...item, parent_operation_id: 'other' }, owner)).toBeNull();
});

it('does not invent reports from failed, missing or omitted records', () => {
  expect(delegateReportAnchor({ ...item, state: 'FAILED' }, owner)).toBeNull();
  expect(delegateReportAnchor({ ...item, output: { report: { summary: 'legacy' } } }, owner)).toBeNull();
  expect(delegateReportAnchor({ ...item, output: { omitted: true } }, owner)).toBeNull();
  expect(delegateReportAnchor({ ...item, kind: 'tool' }, owner)).toBeNull();
  expect(delegateReportAnchor({ ...item, output: { report_artifact: { ...anchor, sha256: 'invalid' } } }, owner)).toBeNull();
});

it('keeps host reads separate from actual module calls in the inspector', () => {
  expect(formatOpKindLabel('host_read', false)).toBe('Host read');
  expect(formatOpKindLabel('delegation', false)).toBe('Delegation');
  expect(formatOpKindLabel('subagent', false)).toBe('Subagent');
  expect(formatOpKindLabel('tool', false)).toBe('Tool');
});
