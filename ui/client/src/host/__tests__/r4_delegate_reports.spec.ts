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

it('allows the exact read-only report route through the host gate and rejects neighboring writes', async () => {
  const response = { manifest: anchor, report: {
    summary: 'Fixture report', findings: [], evidence_refs: [], counterevidence: [],
    limitations: [], unresolved_questions: [],
  }};
  const native = jest.fn().mockResolvedValue({ ok: true, json: async () => response });
  const original = Object.getOwnPropertyDescriptor(window, 'fetch');
  Object.defineProperty(window, 'fetch', { configurable: true, writable: true, value: native });
  try {
    let api!: typeof import('../bioharness');
    let gate!: typeof import('../gate');
    jest.isolateModules(() => {
      api = require('../bioharness');
      gate = require('../gate');
    });
    await expect(api.fetchDelegateReport(anchor)).resolves.toEqual(response);
    const called = native.mock.calls[0][0] as URL;
    expect(called.pathname).toBe('/api/workspaces/ws-a/conversations/c-a/runs/run-a/subagents/op-a/report');
    expect(called.searchParams.get('request_id')).toBe(anchor.request_id);
    expect(called.searchParams.get('sha256')).toBe(anchor.sha256);
    await expect(gate.hostFetch(called.pathname, { method: 'POST' })).rejects.toThrow('host path is not approved');
    await expect(gate.hostFetch(called.pathname + '/write')).rejects.toThrow('host path is not approved');
    expect(native).toHaveBeenCalledTimes(1);
  } finally {
    if (original) Object.defineProperty(window, 'fetch', original);
    else Reflect.deleteProperty(window, 'fetch');
  }
});
