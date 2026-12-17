import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { projectQueries } from '~/lib/projects';
import {
  runnerQueries,
  type RunnerEvent,
  type RunnerLedgerData,
} from '~/lib/runner';
import {
  applyRunnerEvent,
  applyRunStatusSnapshot,
  createInitialRunnerState,
  hydrateRunnerFromLedger,
  markCancelRequested,
} from '~/lib/runnerReducer';
import type {
  RunnerStreamSubscription,
  SubscribeRunnerEventsOptions,
} from '~/lib/runnerSse';
import {
  useRunnerSession,
  type UseRunnerSessionResult,
} from '~/lib/useRunnerSession';

function makeEvent(
  seq: number,
  type: string,
  data: Record<string, unknown>,
  overrides?: Partial<RunnerEvent>,
): RunnerEvent {
  return {
    seq,
    ts: `2026-12-17T00:00:0${seq}Z`,
    type,
    conversation_id: 'conv-1',
    run_id: 'run-1',
    data,
    ...overrides,
  };
}

describe('W6-B runnerReducer (pure idempotent state machine)', () => {
  it('hydrates from ledger and deduplicates overlapping SSE events by monotonic seq', () => {
    const ledger: RunnerLedgerData = {
      conversation: {
        id: 'conv-1',
        mode: 'research',
        project_root: '/srv/private/research/demo',
        cell_id: 'cell-1',
        request_id: 'sci-100',
      },
      runs: [
        {
          id: 'run-1',
          conversation_id: 'conv-1',
          state: 'RUNNING',
          cancel_requested: 0,
          started_at: '2026-12-17T00:00:00Z',
          ended_at: null,
          reason: null,
        },
      ],
      operations: [],
      events: [
        makeEvent(1, 'run.started', { run_id: 'run-1' }),
        makeEvent(2, 'user.message', { text: 'Compare callable denominators' }),
        makeEvent(3, 'model.delta', { text: 'Part-1 ' }),
      ],
      next_seq: 3,
    };

    let state = hydrateRunnerFromLedger(createInitialRunnerState(), ledger);
    expect(state.hydrated).toBe(true);
    expect(state.lastSeq).toBe(3);
    expect(state.messages).toHaveLength(1);
    expect(state.streamingDraft).toEqual({
      runId: 'run-1',
      text: 'Part-1 ',
      incomplete: false,
    });

    // Replaying seq <= 3 must be completely idempotent (no duplicate user message or draft).
    state = applyRunnerEvent(state, makeEvent(2, 'user.message', { text: 'Compare callable denominators' }));
    state = applyRunnerEvent(state, makeEvent(3, 'model.delta', { text: 'Part-1 ' }));
    expect(state.messages).toHaveLength(1);
    expect(state.streamingDraft?.text).toBe('Part-1 ');
    expect(state.rawEvents).toHaveLength(3);

    // Cross-conversation event must be strictly dropped even with higher seq.
    state = applyRunnerEvent(
      state,
      makeEvent(4, 'assistant.message', { text: 'Forged cross-session' }, { conversation_id: 'conv-OTHER' }),
    );
    expect(state.lastSeq).toBe(3);
    expect(state.messages).toHaveLength(1);

    // Live delta + finalized assistant.message replaces draft with zero duplicate text.
    state = applyRunnerEvent(state, makeEvent(4, 'model.delta', { text: 'Part-2.' }));
    expect(state.streamingDraft?.text).toBe('Part-1 Part-2.');

    state = applyRunnerEvent(
      state,
      makeEvent(5, 'assistant.message', { text: 'Part-1 Part-2.', operation_id: 'op-m1' }),
    );
    expect(state.streamingDraft).toBeNull();
    expect(state.messages).toHaveLength(2);
    expect(state.messages[1].text).toBe('Part-1 Part-2.');
    expect(state.messages[1].operationId).toBe('op-m1');
  });

  it('distinguishes cancelRequested from confirmed INTERRUPTED and keeps partial draft as incomplete', () => {
    let state = createInitialRunnerState({ conversationId: 'conv-1', runId: 'run-1' });
    state = applyRunnerEvent(state, makeEvent(1, 'run.started', { run_id: 'run-1' }));
    state = applyRunnerEvent(state, makeEvent(2, 'model.delta', { text: 'Starting analysis...' }));

    state = markCancelRequested(state, 'run-1');
    expect(state.runState).toBe('RUNNING');
    expect(state.cancelRequested).toBe(true);

    state = applyRunnerEvent(
      state,
      makeEvent(3, 'run.ended', {
        reason: 'INTERRUPTED',
        detail: 'headless task interrupted',
        request_open: null,
        request_authority: 'Core',
      }),
    );

    expect(state.runState).toBe('INTERRUPTED');
    expect(state.cancelRequested).toBe(false);
    expect(state.activeRunId).toBeNull();
    expect(state.latestRunId).toBe('run-1');
    expect(state.streamingDraft).toEqual({
      runId: 'run-1',
      text: 'Starting analysis...',
      incomplete: true,
    });
    expect(state.coreRefreshVersion).toBe(1);
  });

  it('records tool results, R5-H stop alerts, HOOK_FAILED, link.pending, delegations, and unknown events verbatim', () => {
    const sha = 'b'.repeat(64);
    let state = createInitialRunnerState({ conversationId: 'conv-1', runId: 'run-1' });

    state = applyRunnerEvent(
      state,
      makeEvent(1, 'tool.call', {
        call_id: 'op-1',
        tool: 'science_deliver',
        server: 'core',
        args: { answer: 'GRF 2/3' },
      }),
    );
    state = applyRunnerEvent(
      state,
      makeEvent(2, 'tool.result', {
        call_id: 'op-1',
        tool: 'science_deliver',
        server: 'core',
        is_error: false,
        state: 'SUCCEEDED',
        result_ref: { operation_id: 'op-1', sha256: sha, media_type: 'application/json' },
      }),
    );
    expect(state.toolCalls).toHaveLength(1);
    expect(state.toolCalls[0].resultRef?.sha256).toBe(sha);
    expect(state.toolCalls[0].args).toEqual({ answer: 'GRF 2/3' });
    expect(state.coreRefreshVersion).toBe(1);

    state = applyRunnerEvent(
      state,
      makeEvent(3, 'stop.blocked', { reason: 'must_not_stop is true while NEEDS_PLAN' }),
    );
    expect(state.alerts.stopBlocked?.reason).toBe('must_not_stop is true while NEEDS_PLAN');

    state = applyRunnerEvent(
      state,
      makeEvent(4, 'stop.no_progress', { phase: 'NEEDS_PLAN', since_seq: 1 }),
    );
    expect(state.alerts.stopNoProgress?.phase).toBe('NEEDS_PLAN');
    expect(state.alerts.stopNoProgress?.sinceSeq).toBe(1);

    state = applyRunnerEvent(
      state,
      makeEvent(5, 'hook.result', { name: 'stop', outcome: 'HOOK_FAILED', exit_code: 1 }),
    );
    expect(state.hookResults[0].failed).toBe(true);
    expect(state.alerts.hookFailed?.exitCode).toBe(1);

    state = applyRunnerEvent(state, makeEvent(6, 'link.intent', { link_op_id: 'op-uuid-5' }));
    state = applyRunnerEvent(
      state,
      makeEvent(7, 'link.pending', {
        request_id: 'sci-999',
        reconcile_argv: ['bh-project', 'link', '--op-id', 'op-uuid-5'],
      }),
    );
    expect(state.alerts.linkPending?.requestId).toBe('sci-999');
    expect(state.alerts.linkPending?.linkOpId).toBe('op-uuid-5');
    expect(state.alerts.linkPending?.reconcileArgv).toEqual([
      'bh-project',
      'link',
      '--op-id',
      'op-uuid-5',
    ]);

    state = applyRunnerEvent(
      state,
      makeEvent(8, 'delegate.status', {
        operation_id: 'op-child-1',
        parent_operation_id: 'op-batch-1',
        state: 'STARTED',
      }),
    );
    state = applyRunnerEvent(
      state,
      makeEvent(9, 'delegate.result', {
        operation_id: 'op-child-1',
        state: 'SUCCEEDED',
        source_ref: { operation_id: 'op-child-1', sha256: sha },
      }),
    );
    expect(state.delegations).toHaveLength(1);
    expect(state.delegations[0].state).toBe('SUCCEEDED');
    expect(state.delegations[0].parentOperationId).toBe('op-batch-1');

    // Unknown future event type stays safely in rawEvents without throwing.
    state = applyRunnerEvent(state, makeEvent(10, 'future.metric.v2', { note: 'preserved' }));
    expect(state.rawEvents).toHaveLength(10);

    // Status snapshot updates requestId/organization cleanly.
    state = applyRunStatusSnapshot(state, {
      run: {
        id: 'run-1',
        conversation_id: 'conv-1',
        state: 'FAILED',
        cancel_requested: 0,
        started_at: '2026-12-17T00:00:00Z',
        ended_at: '2026-12-17T00:00:10Z',
        reason: 'no progress',
      },
      conversation_id: 'conv-1',
      request_id: 'sci-999',
      organization: { mode: 'manual' },
    });
    expect(state.runState).toBe('FAILED');
    expect(state.organization).toEqual({ mode: 'manual' });
  });
});

describe('W6-B useRunnerSession React hook', () => {
  const originalFetch = window.fetch;

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('hydrates ledger, resumes SSE from afterSeq, isolates switches, invalidates Core queries, and never calls interrupt on unmount', async () => {
    const fetchCalls: string[] = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/conversations/conv-A/ledger')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: async () => ({
            source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
            observed_at: '2026-12-17T00:00:00Z',
            data: {
              conversation: {
                id: 'conv-A',
                mode: 'research',
                project_root: '/srv/private/research/demo',
                cell_id: 'cell-A',
                request_id: 'sci-A',
              },
              runs: [
                {
                  id: 'run-A',
                  conversation_id: 'conv-A',
                  state: 'RUNNING',
                  cancel_requested: 0,
                  started_at: '2026-12-17T00:00:00Z',
                  ended_at: null,
                  reason: null,
                },
              ],
              operations: [],
              events: [
                makeEvent(1, 'run.started', { run_id: 'run-A' }, { conversation_id: 'conv-A', run_id: 'run-A' }),
                makeEvent(2, 'user.message', { text: 'Question A' }, { conversation_id: 'conv-A', run_id: 'run-A' }),
              ],
              next_seq: 2,
            },
          }),
        } as unknown as Response;
      }
      if (url.includes('/conversations/conv-B/ledger')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: async () => ({
            source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
            observed_at: '2026-12-17T00:00:05Z',
            data: {
              conversation: { id: 'conv-B', mode: 'chat', request_id: null },
              runs: [],
              operations: [],
              events: [],
              next_seq: 0,
            },
          }),
        } as unknown as Response;
      }
      if (url.endsWith('/interrupt')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: async () => ({
            source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/{run_id}/interrupt' },
            observed_at: '2026-12-17T00:00:04Z',
            data: { run_id: 'run-A', cancel_requested: true, state: 'cancellation_requested' },
          }),
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof window.fetch;

    const subscriptions: Array<{
      options: SubscribeRunnerEventsOptions;
      closed: boolean;
    }> = [];
    const subscribeImpl = (options: SubscribeRunnerEventsOptions): RunnerStreamSubscription => {
      const entry = { options, closed: false };
      subscriptions.push(entry);
      options.onStatusChange?.('connected', null);
      return {
        close: () => {
          entry.closed = true;
        },
        getLastEventId: () => options.afterSeq ?? 0,
      };
    };

    const queryClient = new QueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const seenStates: Array<{ cid: string | null; msgCount: number }> = [];
    let latestHook: UseRunnerSessionResult | null = null;

    function Harness({ cid }: { cid: string }) {
      const hook = useRunnerSession({
        conversationId: cid,
        projectRoot: '/srv/private/research/demo',
        cellId: 'cell-A',
        subscribeImpl,
      });
      latestHook = hook;
      seenStates.push({ cid, msgCount: hook.state.messages.length });
      return null;
    }

    const { rerender, unmount } = render(
      <QueryClientProvider client={queryClient}>
        <Harness cid="conv-A" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(subscriptions).toHaveLength(1);
    });
    expect(subscriptions[0].options.target).toEqual({
      kind: 'run',
      runId: 'run-A',
      conversationId: 'conv-A',
    });
    expect(subscriptions[0].options.afterSeq).toBe(2);
    expect(latestHook!.state.messages).toHaveLength(1);

    // Emit Core tool result on live SSE -> must trigger Core + Projects query invalidations.
    act(() => {
      subscriptions[0].options.onEvent(
        makeEvent(
          3,
          'tool.result',
          { call_id: 'op-plan', tool: 'science_plan', server: 'core', state: 'SUCCEEDED', is_error: false },
          { conversation_id: 'conv-A', run_id: 'run-A' },
        ),
      );
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: projectQueries.requestNow('/srv/private/research/demo', 'sci-A'),
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: projectQueries.graph('/srv/private/research/demo'),
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: runnerQueries.ledger('conv-A'),
      });
    });

    // Explicit user interrupt sets cancelRequested=true while runState stays RUNNING until Receptor confirms.
    await act(async () => {
      await latestHook!.interruptRun();
    });
    expect(latestHook!.state.cancelRequested).toBe(true);
    expect(latestHook!.state.runState).toBe('RUNNING');
    const interruptCallsBeforeSwitch = fetchCalls.filter((c) => c.includes('/interrupt')).length;
    expect(interruptCallsBeforeSwitch).toBe(1);

    // Switching to conv-B must synchronously render 0 messages on frame 0 and close sub A WITHOUT calling interrupt!
    seenStates.length = 0;
    rerender(
      <QueryClientProvider client={queryClient}>
        <Harness cid="conv-B" />
      </QueryClientProvider>,
    );
    expect(seenStates[0]).toEqual({ cid: 'conv-B', msgCount: 0 });
    expect(subscriptions[0].closed).toBe(true);

    // Late event arriving on old subscription must NOT bleed into conv-B.
    act(() => {
      subscriptions[0].options.onEvent(
        makeEvent(
          4,
          'assistant.message',
          { text: 'Late message from A' },
          { conversation_id: 'conv-A', run_id: 'run-A' },
        ),
      );
    });
    expect(latestHook!.state.messages).toHaveLength(0);

    await waitFor(() => {
      expect(subscriptions).toHaveLength(2);
    });

    // Unmount closes sub B and NEVER calls /interrupt.
    unmount();
    expect(subscriptions[1].closed).toBe(true);
    expect(fetchCalls.filter((c) => c.includes('/interrupt')).length).toBe(interruptCallsBeforeSwitch);
  });
});
