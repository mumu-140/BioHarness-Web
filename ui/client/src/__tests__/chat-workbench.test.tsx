import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SafeMarkdown, { sanitizeMarkdownUrl } from '~/components/ui/SafeMarkdown';
import ChatWorkbench from '~/features/chat/ChatWorkbench';
import type { CellManifest } from '~/lib/projects';
import type { RunnerInfoData } from '~/lib/resourcePanel';
import type { RunnerEvent } from '~/lib/runner';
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

function binaryResponse(text: string, headers: Record<string, string>, status = 200): Response {
  const bytes = new TextEncoder().encode(text);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => text,
    json: async () => JSON.parse(text),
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
    ts: `2026-12-17T02:00:0${seq}Z`,
    type,
    conversation_id: 'conv-1',
    run_id: 'run-1',
    data,
    ...overrides,
  };
}

const SAMPLE_RUNNER_INFO: RunnerInfoData = {
  version: '0.1.0.dev12',
  service: 'headless',
  transport: 'loopback-http-sse',
  routes: [
    { name: 'primary-route', protocol: 'openai', model: 'synthetic-model-a' },
    { name: 'secondary-route', protocol: 'anthropic', model: 'synthetic-model-b' },
  ],
  capabilities: { chat: true, research: true, events_sse: true, ledger: true },
};

const SAMPLE_CELL: CellManifest = {
  cell_id: 'cell-entry-1',
  project_id: 'proj-1',
  name: 'GRF Motif Entry',
  parent_cell_id: null,
  intent: {
    question: 'Compare callable denominators across synthetic gene families',
    purpose: 'Verify motif enrichment',
    scope: 'Synthetic fixture',
  },
  workdir: null,
  capability_refs: [],
  request_ids: [],
  session_refs: [],
  record_refs: [],
  last_handoff: null,
};

describe('W6-C SafeMarkdown security & scientific rendering', () => {
  it('renders GFM tables and KaTeX math while neutralizing unsafe links and raw script tags', () => {
    expect(sanitizeMarkdownUrl('https://example.org/paper')).toBe('https://example.org/paper');
    expect(sanitizeMarkdownUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeMarkdownUrl('file:///etc/passwd')).toBe('');
    expect(sanitizeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeMarkdownUrl('#section-1')).toBe('#section-1');

    const md = [
      '| Family | Callable |',
      '| --- | --- |',
      '| GRF | 2/3 |',
      '',
      'Inline math: $p < 0.05$',
      '',
      '[Safe Link](https://example.org/doc) [Bad Link](javascript:alert(1))',
      '',
      '<script>window.__xss = true;</script>',
    ].join('\n');

    const { container } = render(<SafeMarkdown content={md} />);
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByText('GRF')).toBeInTheDocument();
    expect(container.querySelector('.katex')).toBeInTheDocument();
    expect(container.querySelector('script')).not.toBeInTheDocument();

    const safeAnchor = screen.getByRole('link', { name: 'Safe Link' });
    expect(safeAnchor).toHaveAttribute('href', 'https://example.org/doc');
    expect(safeAnchor).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Bad Link' })).not.toBeInTheDocument();
    expect(screen.getByText('Bad Link')).toBeInTheDocument();
  });
});

describe('W6-C ChatWorkbench interactive wiring', () => {
  const originalFetch = window.fetch;

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('starts a chat run, streams deltas into finalized markdown without duplication, and sends turn 2 via continue', async () => {
    const requests: Array<{ method: string; url: string; body: unknown; idem: string | null }> = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, url, body, idem: headers['Idempotency-Key'] ?? null });

      if (method === 'POST' && url === '/api/runner/runs') {
        return jsonResponse(
          {
            source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/start' },
            observed_at: '2026-12-17T02:00:00Z',
            data: { run_id: 'run-1', conversation_id: 'conv-1', state: 'accepted' },
          },
          202,
        );
      }
      if (method === 'POST' && url === '/api/runner/runs/run-1/continue') {
        return jsonResponse(
          {
            source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/continue' },
            observed_at: '2026-12-17T02:00:10Z',
            data: { run_id: 'run-2', conversation_id: 'conv-1', state: 'accepted' },
          },
          202,
        );
      }
      if (url.includes('/conversations/conv-1/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T02:00:01Z',
          data: {
            conversation: { id: 'conv-1', mode: 'chat', request_id: null },
            runs: [
              {
                id: requests.some((r) => r.url.endsWith('/continue')) ? 'run-2' : 'run-1',
                conversation_id: 'conv-1',
                state: 'RUNNING',
                cancel_requested: 0,
                started_at: '2026-12-17T02:00:00Z',
                ended_at: null,
                reason: null,
              },
            ],
            operations: [],
            events: [
              makeEvent(1, 'run.started', { run_id: 'run-1' }),
              makeEvent(2, 'user.message', { text: 'Summarize GRF motif' }),
            ],
            next_seq: 2,
          },
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as unknown as typeof window.fetch;

    const subs: Array<{ options: SubscribeRunnerEventsOptions; closed: boolean }> = [];
    const subscribeImpl = (options: SubscribeRunnerEventsOptions): RunnerStreamSubscription => {
      const entry = { options, closed: false };
      subs.push(entry);
      options.onStatusChange?.('connected', null);
      return {
        close: () => {
          entry.closed = true;
        },
        getLastEventId: () => options.afterSeq ?? 0,
      };
    };

    const onConversationChange = jest.fn();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ChatWorkbench
          projectRoot={null}
          projectName={null}
          cell={null}
          conversationId="new"
          runnerState="connected"
          runnerInfo={SAMPLE_RUNNER_INFO}
          onConversationChange={onConversationChange}
          onOpenSettings={jest.fn()}
          onSwitchCanvas={jest.fn()}
          subscribeImpl={subscribeImpl}
        />
      </QueryClientProvider>,
    );

    // `/c/new` must NOT fetch `/conversations/new/ledger` and preserves empty-state testid.
    expect(screen.getByTestId('bh-chat-runner-connected')).toHaveTextContent('primary-route');
    expect(screen.getByTestId('bh-composer-attach')).toBeDisabled();
    expect(requests).toHaveLength(0);

    const textarea = screen.getByTestId('bh-composer-textarea');
    fireEvent.change(textarea, { target: { value: 'Summarize GRF motif' } });
    fireEvent.click(screen.getByTestId('bh-composer-send'));

    await waitFor(() => {
      expect(subs).toHaveLength(1);
    });
    expect(onConversationChange).toHaveBeenCalledWith('conv-1');
    expect(requests[0].method).toBe('POST');
    expect(requests[0].url).toBe('/api/runner/runs');
    expect(requests[0].idem).toBeTruthy();
    expect(requests[0].body).toEqual({
      mode: 'chat',
      user_message: 'Summarize GRF motif',
      route: 'primary-route',
    });

    // Stream deltas -> visible live draft -> finalized assistant.message replaces draft with zero duplicate text
    act(() => {
      subs[0].options.onEvent(makeEvent(3, 'model.delta', { text: 'Motif **S69** ' }));
      subs[0].options.onEvent(makeEvent(4, 'model.delta', { text: 'is conserved.' }));
    });
    expect(screen.getByTestId('bh-chat-streaming-draft')).toHaveTextContent('Motif S69 is conserved.');

    act(() => {
      subs[0].options.onEvent(
        makeEvent(5, 'assistant.message', { text: 'Motif **S69** is conserved.' }),
      );
      subs[0].options.onEvent(
        makeEvent(6, 'run.ended', { reason: 'FINISHED', request_open: null }),
      );
    });
    expect(screen.queryByTestId('bh-chat-streaming-draft')).not.toBeInTheDocument();
    expect(screen.getByTestId('bh-chat-msg-assistant-5')).toHaveTextContent('Motif S69 is conserved.');
    expect(screen.getByTestId('bh-chat-run-ended-note')).toHaveTextContent('FINISHED');

    // Turn 2 must call `/api/runner/runs/run-1/continue`
    fireEvent.change(screen.getByTestId('bh-composer-textarea'), {
      target: { value: 'Check negative controls too' },
    });
    fireEvent.click(screen.getByTestId('bh-composer-send'));

    await waitFor(() => {
      expect(requests.some((r) => r.url === '/api/runner/runs/run-1/continue')).toBe(true);
    });
    const contReq = requests.find((r) => r.url === '/api/runner/runs/run-1/continue')!;
    expect(contReq.body).toEqual({
      user_message: 'Check negative controls too',
      conversation_id: 'conv-1',
    });
  });

  it('sends research scope explicitly, supports explicit interrupt without calling interrupt on new-chat/unmount, and exposes W6-D bannerSlot', async () => {
    const requests: Array<{ method: string; url: string; body: unknown }> = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, url, body });

      if (method === 'POST' && url === '/api/runner/runs') {
        return jsonResponse(
          {
            source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/start' },
            observed_at: '2026-12-17T02:00:00Z',
            data: { run_id: 'run-res-1', conversation_id: 'conv-res-1', state: 'accepted' },
          },
          202,
        );
      }
      if (url.includes('/conversations/conv-res-1/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T02:00:01Z',
          data: {
            conversation: {
              id: 'conv-res-1',
              mode: 'research',
              project_root: '/srv/private/research/demo',
              cell_id: 'cell-entry-1',
              request_id: 'sci-res-1',
            },
            runs: [
              {
                id: 'run-res-1',
                conversation_id: 'conv-res-1',
                state: 'RUNNING',
                cancel_requested: 0,
                started_at: '2026-12-17T02:00:00Z',
                ended_at: null,
                reason: null,
              },
            ],
            operations: [],
            events: [
              makeEvent(
                1,
                'run.started',
                { run_id: 'run-res-1' },
                { conversation_id: 'conv-res-1', run_id: 'run-res-1' },
              ),
            ],
            next_seq: 1,
          },
        });
      }
      if (method === 'POST' && url === '/api/runner/runs/run-res-1/interrupt') {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/{run_id}/interrupt' },
          observed_at: '2026-12-17T02:00:05Z',
          data: { run_id: 'run-res-1', cancel_requested: true, state: 'cancellation_requested' },
        });
      }
      if (url.startsWith('/api/requests/sci-res-1')) {
        return jsonResponse({
          source: { owner: 'bioharness-core', interface: 'bioharness-host now' },
          root: '/srv/private/research/demo',
          request_id: 'sci-res-1',
          owner_cell_id: 'cell-entry-1',
          observed_at: '2026-12-17T02:00:01Z',
          ok: true,
          data: { phase: 'NEEDS_PLAN', action: 'SUBMIT_PLAN' },
          error: null,
          content_sha256: 'd'.repeat(64),
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as unknown as typeof window.fetch;

    const subs: Array<{ options: SubscribeRunnerEventsOptions; closed: boolean }> = [];
    const subscribeImpl = (options: SubscribeRunnerEventsOptions): RunnerStreamSubscription => {
      const entry = { options, closed: false };
      subs.push(entry);
      options.onStatusChange?.('connected', null);
      return {
        close: () => {
          entry.closed = true;
        },
        getLastEventId: () => options.afterSeq ?? 0,
      };
    };

    const onNewConversation = jest.fn();
    const { unmount } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <ChatWorkbench
          projectRoot="/srv/private/research/demo"
          projectName="Demo Plant Project"
          cell={SAMPLE_CELL}
          runnerState="connected"
          runnerInfo={SAMPLE_RUNNER_INFO}
          onNewConversation={onNewConversation}
          onOpenSettings={jest.fn()}
          onSwitchCanvas={jest.fn()}
          subscribeImpl={subscribeImpl}
          bannerSlot={(s) =>
            s.alerts.stopNoProgress ? (
              <div data-testid="bh-w6d-slot-probe">no-progress:{s.alerts.stopNoProgress.phase}</div>
            ) : null
          }
        />
      </QueryClientProvider>,
    );

    // Defaults to research mode when Project + Cell are bound.
    fireEvent.change(screen.getByTestId('bh-composer-textarea'), {
      target: { value: 'Compute callable ratio' },
    });
    fireEvent.click(screen.getByTestId('bh-composer-send'));

    await waitFor(() => {
      expect(subs).toHaveLength(1);
    });
    expect(requests[0].body).toEqual({
      mode: 'research',
      user_message: 'Compute callable ratio',
      route: 'primary-route',
      save_t3: true,
      project_root: '/srv/private/research/demo',
      cell_id: 'cell-entry-1',
    });

    // Emit partial delta + stop.no_progress (exercises W6-D bannerSlot)
    act(() => {
      subs[0].options.onEvent(
        makeEvent(
          2,
          'model.delta',
          { text: 'Partial draft before stop...' },
          { conversation_id: 'conv-res-1', run_id: 'run-res-1' },
        ),
      );
      subs[0].options.onEvent(
        makeEvent(
          3,
          'stop.no_progress',
          { phase: 'NEEDS_PLAN', since_seq: 1 },
          { conversation_id: 'conv-res-1', run_id: 'run-res-1' },
        ),
      );
    });
    expect(screen.getByTestId('bh-w6d-slot-probe')).toHaveTextContent('no-progress:NEEDS_PLAN');

    // Explicit stop triggers `/interrupt` and renders `bh-cancel-requested` until Receptor confirms INTERRUPTED
    fireEvent.click(screen.getByTestId('bh-composer-stop'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-cancel-requested')).toBeInTheDocument();
    });
    expect(requests.filter((r) => r.url.endsWith('/interrupt'))).toHaveLength(1);

    act(() => {
      subs[0].options.onEvent(
        makeEvent(
          4,
          'run.ended',
          { reason: 'INTERRUPTED', request_open: null, request_authority: 'Core' },
          { conversation_id: 'conv-res-1', run_id: 'run-res-1' },
        ),
      );
    });
    expect(screen.getByTestId('bh-chat-incomplete-draft')).toHaveTextContent(
      'Partial draft before stop...',
    );

    // Clicking "新建对话" resets to landing card and closes SSE without calling `/interrupt` again
    fireEvent.click(screen.getByTestId('bh-chat-new-btn'));
    expect(onNewConversation).toHaveBeenCalledTimes(1);
    expect(subs[0].closed).toBe(true);
    expect(screen.getByTestId('bh-chat-runner-connected')).toBeInTheDocument();

    unmount();
    expect(requests.filter((r) => r.url.endsWith('/interrupt'))).toHaveLength(1);
  });

  it('auto-expands failed execution trace and loads explicit paginated source bytes via /api/runner/sources', async () => {
    const sha = 'c'.repeat(64);
    window.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/conversations/conv-src/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T02:00:00Z',
          data: {
            conversation: { id: 'conv-src', mode: 'research', request_id: 'sci-src' },
            runs: [
              {
                id: 'run-src',
                conversation_id: 'conv-src',
                state: 'FINISHED',
                cancel_requested: 0,
                started_at: '2026-12-17T02:00:00Z',
                ended_at: '2026-12-17T02:00:05Z',
                reason: null,
              },
            ],
            operations: [],
            events: [
              makeEvent(
                1,
                'tool.result',
                {
                  call_id: 'op-fail',
                  tool: 'science_submit',
                  server: 'core',
                  state: 'FAILED',
                  is_error: true,
                  result_ref: { operation_id: 'op-fail', sha256: sha, media_type: 'application/json' },
                },
                { conversation_id: 'conv-src', run_id: 'run-src' },
              ),
            ],
            next_seq: 1,
          },
        });
      }
      if (url.startsWith('/api/runner/sources?') && url.includes('offset=0')) {
        return binaryResponse('Chunk-A|', {
          'Content-Type': 'application/json',
          'X-BH-Source-SHA256': sha,
          'X-BH-Next-Offset': '8',
          'X-BH-Complete': 'false',
        });
      }
      if (url.startsWith('/api/runner/sources?') && url.includes('offset=8')) {
        return binaryResponse('Chunk-B', {
          'Content-Type': 'application/json',
          'X-BH-Source-SHA256': sha,
          'X-BH-Next-Offset': '15',
          'X-BH-Complete': 'true',
        });
      }
      if (url.startsWith('/api/requests/sci-src')) {
        return jsonResponse({
          source: { owner: 'bioharness-core', interface: 'bioharness-host now' },
          root: '/srv/private/research/demo',
          request_id: 'sci-src',
          owner_cell_id: 'cell-entry-1',
          observed_at: '2026-12-17T02:00:01Z',
          ok: true,
          data: { phase: 'EXECUTING', action: 'SUBMIT_STEP' },
          error: null,
          content_sha256: 'e'.repeat(64),
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof window.fetch;

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ChatWorkbench
          projectRoot="/srv/private/research/demo"
          projectName="Demo"
          cell={SAMPLE_CELL}
          conversationId="conv-src"
          runnerState="connected"
          runnerInfo={SAMPLE_RUNNER_INFO}
          onOpenSettings={jest.fn()}
          onSwitchCanvas={jest.fn()}
        />
      </QueryClientProvider>,
    );

    // Failed tool call must auto-expand execution trace panel.
    await waitFor(() => {
      expect(screen.getByTestId('bh-tool-call-op-fail')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('bh-tool-op-fail-source-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-tool-op-fail-source-text')).toHaveTextContent('Chunk-A|');
    });
    expect(screen.getByTestId('bh-tool-op-fail-source-panel')).toHaveTextContent(sha);
    expect(screen.getByTestId('bh-tool-op-fail-source-panel')).toHaveTextContent('分页预览');

    fireEvent.click(screen.getByTestId('bh-tool-op-fail-source-next'));
    await waitFor(() => {
      expect(screen.getByTestId('bh-tool-op-fail-source-text')).toHaveTextContent('Chunk-A|Chunk-B');
    });
    expect(screen.getByTestId('bh-tool-op-fail-source-panel')).toHaveTextContent('完整');
    expect(screen.queryByTestId('bh-tool-op-fail-source-next')).not.toBeInTheDocument();
  });
});
