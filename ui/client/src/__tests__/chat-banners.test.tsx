import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ChatBanners, { extractCoreHitlState } from '~/features/chat/ChatBanners';
import ChatWorkbench from '~/features/chat/ChatWorkbench';
import type { CellManifest } from '~/lib/projects';
import type { RunnerInfoData } from '~/lib/resourcePanel';
import type { RunnerEvent } from '~/lib/runner';
import { applyRunnerEvent, createInitialRunnerState } from '~/lib/runnerReducer';
import type {
  RunnerStreamSubscription,
  SubscribeRunnerEventsOptions,
} from '~/lib/runnerSse';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function makeEvent(
  seq: number,
  type: string,
  data: Record<string, unknown>,
  overrides?: Partial<RunnerEvent>,
): RunnerEvent {
  return {
    seq,
    ts: `2026-12-17T04:00:0${seq}Z`,
    type,
    conversation_id: 'conv-w6d',
    run_id: 'run-w6d',
    data,
    ...overrides,
  };
}

const SAMPLE_RUNNER_INFO: RunnerInfoData = {
  version: '0.1.0.dev12',
  service: 'headless',
  transport: 'loopback-http-sse',
  routes: [{ name: 'primary-route', protocol: 'openai', model: 'synthetic-model-a' }],
  capabilities: { chat: true, research: true, events_sse: true, ledger: true },
};

const SAMPLE_CELL: CellManifest = {
  cell_id: 'cell-w6d-1',
  project_id: 'proj-w6d',
  name: 'W6-D Banner Cell',
  parent_cell_id: null,
  intent: {
    question: 'Verify R5-H, HOOK_FAILED, LINK_PENDING, and HITL banners',
    purpose: 'Banner acceptance',
    scope: 'Synthetic fixture',
  },
  workdir: null,
  capability_refs: [],
  request_ids: [],
  session_refs: [],
  record_refs: [],
  last_handoff: null,
};

describe('W6-D ChatBanners unit rendering & invariants', () => {
  it('renders HOOK_FAILED verbatim with auto-expanded raw details and zero retry/replay buttons', () => {
    let state = createInitialRunnerState({ conversationId: 'conv-w6d', runId: 'run-w6d' });
    state = applyRunnerEvent(
      state,
      makeEvent(1, 'hook.result', {
        name: 'stop',
        outcome: 'HOOK_FAILED',
        exit_code: 1,
        message: 'REQUEST_UNREADABLE: preserve state file before retrying',
      }),
    );

    render(<ChatBanners state={state} />);

    const banner = screen.getByTestId('bh-hook-failed-banner');
    expect(banner).toHaveTextContent('HOOK_FAILED');
    expect(banner).toHaveTextContent('exit 1');
    expect(banner).toHaveTextContent('REQUEST_UNREADABLE: preserve state file before retrying');
    expect(banner.querySelector('details')).toHaveAttribute('open');
    // Must never render a retry/resume button inside HOOK_FAILED banner.
    expect(banner.querySelectorAll('button')).toHaveLength(0);
  });

  it('renders R5-H stop.blocked while running, stop.no_progress, INTERRUPTED, and runnerError with dismiss', () => {
    let state = createInitialRunnerState({ conversationId: 'conv-w6d', runId: 'run-w6d' });
    state = applyRunnerEvent(state, makeEvent(1, 'run.started', { run_id: 'run-w6d' }));
    state = applyRunnerEvent(
      state,
      makeEvent(2, 'stop.blocked', { reason: 'must_not_stop is true while NEEDS_PLAN' }),
    );
    state = applyRunnerEvent(
      state,
      makeEvent(3, 'stop.no_progress', { phase: 'NEEDS_PLAN', since_seq: 1, blocks: 2 }),
    );
    state = applyRunnerEvent(
      state,
      makeEvent(4, 'error', { owner: 'bioharness-receptor', code: 'RUN_FAILURE', message: 'owner timeout' }),
    );

    const onFocusComposer = jest.fn();
    const onDismiss = jest.fn();

    const { rerender } = render(
      <ChatBanners
        state={state}
        onFocusComposer={onFocusComposer}
        onDismissRunnerError={onDismiss}
      />,
    );

    expect(screen.getByTestId('bh-stop-blocked-banner')).toHaveTextContent(
      'must_not_stop is true while NEEDS_PLAN',
    );
    expect(screen.getByTestId('bh-stop-no-progress-banner')).toHaveTextContent('NEEDS_PLAN');
    expect(screen.getByTestId('bh-stop-no-progress-banner')).toHaveTextContent('since #1');
    expect(screen.getByTestId('bh-error-banner')).toHaveTextContent('RUN_FAILURE: owner timeout');

    fireEvent.click(screen.getByTestId('bh-stop-no-progress-focus-btn'));
    expect(onFocusComposer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '关闭运行错误提示' }));
    expect(onDismiss).toHaveBeenCalledWith(4);

    // After INTERRUPTED run.ended: stop.blocked disappears, bh-run-interrupted-banner appears (no blind resume).
    const ended = applyRunnerEvent(
      state,
      makeEvent(5, 'run.ended', { reason: 'INTERRUPTED', request_open: null, request_authority: 'Core' }),
    );
    rerender(
      <ChatBanners
        state={ended}
        dismissedRunnerErrorSeq={4}
        onFocusComposer={onFocusComposer}
      />,
    );
    expect(screen.queryByTestId('bh-stop-blocked-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bh-error-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-run-interrupted-banner')).toHaveTextContent('INTERRUPTED');
    expect(screen.queryByTestId('bh-resume-task-btn')).not.toBeInTheDocument();
  });

  it('extracts Core HITL state cleanly', () => {
    expect(
      extractCoreHitlState({
        phase: 'EXECUTING',
        action: 'WAIT_FOR_USER',
        mainline_amendment_pending: { id: 'A1', reason: 'Switch to callable denominator' },
        waiting_for_user: { question: 'Confirm species subset?' },
      }),
    ).toEqual({
      phase: 'EXECUTING',
      action: 'WAIT_FOR_USER',
      mainlineAmendmentPending: { id: 'A1', reason: 'Switch to callable denominator' },
      waitingForUserQuestion: 'Confirm species subset?',
    });
  });
});

describe('W6-D ChatWorkbench end-to-end banner wiring', () => {
  const originalFetch = window.fetch;

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('enforces G64 gate during LINK_PENDING, reconciles with exact same op_id without re-sending science_begin, and surfaces 409 RequestOwned verbatim', async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    let linkAttempt = 0;

    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, url, body });

      if (url.includes('/conversations/conv-link/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T04:00:00Z',
          data: {
            conversation: {
              id: 'conv-link',
              mode: 'research',
              project_root: '/srv/private/research/demo',
              cell_id: 'cell-w6d-1',
              request_id: 'sci-pending-1',
            },
            runs: [
              {
                id: 'run-link',
                conversation_id: 'conv-link',
                state: 'FAILED',
                cancel_requested: 0,
                started_at: '2026-12-17T04:00:00Z',
                ended_at: '2026-12-17T04:00:02Z',
                reason: 'link pending',
              },
            ],
            operations: [],
            events: [
              makeEvent(
                1,
                'link.intent',
                { link_op_id: 'op-uuid-same-1234' },
                { conversation_id: 'conv-link', run_id: 'run-link' },
              ),
              makeEvent(
                2,
                'link.pending',
                {
                  request_id: 'sci-pending-1',
                  reconcile_argv: ['bh-project', 'request', 'link', 'cell-w6d-1', 'sci-pending-1'],
                },
                { conversation_id: 'conv-link', run_id: 'run-link' },
              ),
            ],
            next_seq: 2,
          },
        });
      }
      if (url.includes('/operations/op-uuid-same-1234')) {
        return jsonResponse({
          source: { owner: 'bioharness-projects', interface: 'ProjectStore.find_op' },
          observed_at: '2026-12-17T04:00:03Z',
          data: { status: 'NOT_FOUND', op_id: 'op-uuid-same-1234' },
        });
      }
      if (method === 'POST' && url.includes('/cells/cell-w6d-1/requests')) {
        linkAttempt += 1;
        if (linkAttempt === 1) {
          return jsonResponse(
            {
              detail: {
                origin: 'bioharness-projects',
                code: 'RequestOwned',
                message: 'Request sci-pending-1 already owned by another cell',
              },
            },
            409,
          );
        }
        return jsonResponse(
          {
            source: { owner: 'bioharness-projects', interface: 'ProjectStore.link_request' },
            observed_at: '2026-12-17T04:00:04Z',
            data: { ...SAMPLE_CELL, request_ids: ['sci-pending-1'] },
          },
          201,
        );
      }
      if (url.startsWith('/api/requests/sci-pending-1')) {
        return jsonResponse({
          source: { owner: 'bioharness-core', interface: 'bioharness-host now' },
          root: '/srv/private/research/demo',
          request_id: 'sci-pending-1',
          owner_cell_id: 'cell-w6d-1',
          observed_at: '2026-12-17T04:00:05Z',
          ok: true,
          data: { phase: 'NEEDS_PLAN', action: 'SUBMIT_PLAN' },
          error: null,
          content_sha256: 'f'.repeat(64),
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as unknown as typeof window.fetch;

    const subscribeImpl = (options: SubscribeRunnerEventsOptions): RunnerStreamSubscription => {
      options.onStatusChange?.('connected', null);
      return { close: () => undefined, getLastEventId: () => options.afterSeq ?? 0 };
    };

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ChatWorkbench
          projectRoot="/srv/private/research/demo"
          projectName="Demo Project"
          cell={SAMPLE_CELL}
          conversationId="conv-link"
          runnerState="connected"
          runnerInfo={SAMPLE_RUNNER_INFO}
          onOpenSettings={jest.fn()}
          onSwitchCanvas={jest.fn()}
          subscribeImpl={subscribeImpl}
        />
      </QueryClientProvider>,
    );

    // Wait for LINK_PENDING banner; verify G64 gate prevented calling `/api/requests/sci-pending-1`.
    await waitFor(() => {
      expect(screen.getByTestId('bh-link-pending-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-link-pending-banner')).toHaveTextContent('op-uuid-same-1234');
    expect(calls.some((c) => c.url.startsWith('/api/requests/'))).toBe(false);

    // Attempt 1 -> 409 RequestOwned surfaced verbatim.
    fireEvent.click(screen.getByTestId('bh-link-pending-reconcile-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-link-pending-error')).toHaveTextContent(
        'Request sci-pending-1 already owned by another cell',
      );
    });

    // Attempt 2 -> succeeds using the exact same op_id, never calling POST /api/runner/runs.
    fireEvent.click(screen.getByTestId('bh-link-pending-reconcile-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-link-pending-reconciled')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('bh-link-pending-banner')).not.toBeInTheDocument();

    const opChecks = calls.filter((c) => c.url.includes('/operations/op-uuid-same-1234'));
    const linkPosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/cells/cell-w6d-1/requests'));
    expect(opChecks).toHaveLength(2);
    expect(linkPosts).toHaveLength(2);
    expect(linkPosts[1].body).toEqual({
      request_id: 'sci-pending-1',
      op_id: 'op-uuid-same-1234',
    });
    // Zero re-send of science_begin / /api/runner/runs.
    expect(calls.some((c) => c.url === '/api/runner/runs')).toBe(false);
    // Once reconciled, Core `now` query is unlocked.
    await waitFor(() => {
      expect(calls.some((c) => c.url.startsWith('/api/requests/sci-pending-1'))).toBe(true);
    });
  });

  it('renders Core HITL amendment/waiting/revising banners and stages confirmation phrase without auto-submitting', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });

      if (url.includes('/conversations/conv-hitl/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T04:00:00Z',
          data: {
            conversation: {
              id: 'conv-hitl',
              mode: 'research',
              project_root: '/srv/private/research/demo',
              cell_id: 'cell-w6d-1',
              request_id: 'sci-hitl-1',
            },
            runs: [
              {
                id: 'run-hitl',
                conversation_id: 'conv-hitl',
                state: 'FINISHED',
                cancel_requested: 0,
                started_at: '2026-12-17T04:00:00Z',
                ended_at: '2026-12-17T04:00:02Z',
                reason: null,
              },
            ],
            operations: [],
            events: [
              makeEvent(
                1,
                'user.message',
                { text: 'Check motif conservation' },
                { conversation_id: 'conv-hitl', run_id: 'run-hitl' },
              ),
            ],
            next_seq: 1,
          },
        });
      }
      if (url.startsWith('/api/requests/sci-hitl-1')) {
        return jsonResponse({
          source: { owner: 'bioharness-core', interface: 'bioharness-host now' },
          root: '/srv/private/research/demo',
          request_id: 'sci-hitl-1',
          owner_cell_id: 'cell-w6d-1',
          observed_at: '2026-12-17T04:00:03Z',
          ok: true,
          data: {
            phase: 'EXECUTING',
            action: 'REVISE_PLAN',
            mainline_amendment_pending: {
              id: 'A1',
              reason: 'Expand denominator to all angiosperm GRF genes',
            },
            waiting_for_user: {
              question: 'Should we exclude truncated sequences < 80 aa?',
            },
          },
          error: null,
          content_sha256: 'a'.repeat(64),
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as unknown as typeof window.fetch;

    const subs: SubscribeRunnerEventsOptions[] = [];
    const subscribeImpl = (options: SubscribeRunnerEventsOptions): RunnerStreamSubscription => {
      subs.push(options);
      options.onStatusChange?.('connected', null);
      return { close: () => undefined, getLastEventId: () => options.afterSeq ?? 0 };
    };

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ChatWorkbench
          projectRoot="/srv/private/research/demo"
          projectName="Demo Project"
          cell={SAMPLE_CELL}
          conversationId="conv-hitl"
          runnerState="connected"
          runnerInfo={SAMPLE_RUNNER_INFO}
          onOpenSettings={jest.fn()}
          onSwitchCanvas={jest.fn()}
          subscribeImpl={subscribeImpl}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('bh-hitl-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bh-hitl-amendment')).toHaveTextContent('A1');
    expect(screen.getByTestId('bh-hitl-amendment')).toHaveTextContent(
      'Expand denominator to all angiosperm GRF genes',
    );
    expect(screen.getByTestId('bh-hitl-waiting')).toHaveTextContent(
      'Should we exclude truncated sequences < 80 aa?',
    );
    expect(screen.getByTestId('bh-hitl-revising')).toBeInTheDocument();

    // Clicking "填入输入框" populates the composer and focuses it, but NEVER auto-submits `/continue`.
    const textarea = screen.getByTestId('bh-composer-textarea') as HTMLTextAreaElement;
    fireEvent.click(screen.getByTestId('bh-stage-amendment-btn'));
    expect(textarea.value).toBe('确认主线 A1');
    expect(document.activeElement).toBe(textarea);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    // Live HOOK_FAILED event over SSE surfaces immediately in the same workbench.
    act(() => {
      subs[0]?.onEvent(
        makeEvent(
          2,
          'hook.result',
          { name: 'prompt', outcome: 'HOOK_FAILED', exit_code: 1, message: 'CORRUPT_STATE' },
          { conversation_id: 'conv-hitl', run_id: 'run-hitl' },
        ),
      );
    });
    expect(screen.getByTestId('bh-hook-failed-banner')).toHaveTextContent('CORRUPT_STATE');
  });
});
