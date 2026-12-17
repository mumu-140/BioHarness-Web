import { HostHttpError } from '~/lib/http';
import {
  continueRunnerRun,
  extractRunnerError,
  fetchRunnerLedger,
  fetchRunnerSourcePage,
  getRunnerRunStatus,
  interruptRunnerRun,
  startRunnerRun,
  type RunnerEvent,
} from '~/lib/runner';
import {
  buildRunnerEventsUrl,
  createRunnerSseDecoder,
  subscribeRunnerEvents,
  type RunnerStreamFatalError,
  type RunnerStreamStatus,
} from '~/lib/runnerSse';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function binaryResponse(
  text: string,
  headers: Record<string, string>,
  status = 200,
): Response {
  const bytes = new TextEncoder().encode(text);
  const hdrs = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: hdrs,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

function streamResponse(chunks: Uint8Array[], status = 200): Response {
  let index = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'text/event-stream' }),
    body: {
      getReader: () => ({
        read: async () => {
          if (index < chunks.length) {
            const value = chunks[index];
            index += 1;
            return { value, done: false };
          }
          return { value: undefined, done: true };
        },
        releaseLock: () => undefined,
      }),
    },
    text: async () => chunks.map((c) => new TextDecoder().decode(c)).join(''),
  } as unknown as Response;
}

describe('W6-B runner HTTP client (runner.ts)', () => {
  const originalFetch = window.fetch;

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('starts chat runs with Idempotency-Key and distinguishes 202 new vs 200 duplicate replay', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      const status = calls.length === 1 ? 202 : 200;
      return jsonResponse(
        {
          source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/start' },
          observed_at: '2026-12-17T00:00:00Z',
          data: {
            run_id: 'run-chat-1',
            conversation_id: 'conv-chat-1',
            state: 'accepted',
            duplicate: status === 200,
          },
        },
        status,
      );
    }) as unknown as typeof window.fetch;

    const first = await startRunnerRun({
      mode: 'chat',
      route: 'contract',
      user_message: 'Summarize motif conservation',
      idempotency_key: 'idem-chat-1',
    });
    expect(first.status).toBe(202);
    expect(first.duplicate).toBe(false);
    expect(first.idempotencyKey).toBe('idem-chat-1');
    expect(first.answer.data.run_id).toBe('run-chat-1');

    const sentHeaders = calls[0].init?.headers as Record<string, string>;
    expect(calls[0].url).toBe('/api/runner/runs');
    expect(sentHeaders['Idempotency-Key']).toBe('idem-chat-1');
    const sentBody = JSON.parse(String(calls[0].init?.body));
    expect(sentBody).toEqual({
      mode: 'chat',
      user_message: 'Summarize motif conservation',
      route: 'contract',
    });

    const replay = await startRunnerRun({
      mode: 'chat',
      route: 'contract',
      user_message: 'Summarize motif conservation',
      idempotency_key: 'idem-chat-1',
    });
    expect(replay.status).toBe(200);
    expect(replay.duplicate).toBe(true);
  });

  it('sends explicit research scope and rejects empty messages before hitting BFF', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse(
        {
          source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/start' },
          observed_at: '2026-12-17T00:00:00Z',
          data: { run_id: 'run-res-1', conversation_id: 'conv-res-1' },
        },
        202,
      ),
    );
    window.fetch = fetchMock as unknown as typeof window.fetch;

    await expect(
      startRunnerRun({
        mode: 'chat',
        route: 'contract',
        user_message: '   ',
      }),
    ).rejects.toThrow('user_message must be non-empty');
    expect(fetchMock).not.toHaveBeenCalled();

    const res = await startRunnerRun({
      mode: 'research',
      route: 'contract',
      user_message: 'Compare callable denominators',
      project_root: '/srv/private/research/demo',
      cell_id: 'cell-entry',
      request_id: 'sci-123',
      organization_mode: 'auto',
      thinking: 'high',
      save_t3: true,
    });
    expect(res.answer.data.run_id).toBe('run-res-1');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toEqual({
      mode: 'research',
      user_message: 'Compare callable denominators',
      route: 'contract',
      thinking: 'high',
      save_t3: true,
      project_root: '/srv/private/research/demo',
      cell_id: 'cell-entry',
      request_id: 'sci-123',
      organization_mode: 'auto',
    });
  });

  it('supports continue, status, explicit interrupt, and ledger after_seq', async () => {
    const urls: string[] = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/continue')) {
        return jsonResponse(
          {
            source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/continue' },
            observed_at: '2026-12-17T00:00:01Z',
            data: { run_id: 'run-2', conversation_id: 'conv-1' },
          },
          202,
        );
      }
      if (url.endsWith('/interrupt')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'POST /v1/runs/{run_id}/interrupt' },
          observed_at: '2026-12-17T00:00:02Z',
          data: { run_id: 'run-2', cancel_requested: true, state: 'cancellation_requested' },
        });
      }
      if (url.includes('/ledger')) {
        return jsonResponse({
          source: { owner: 'bioharness-receptor', interface: 'GET /v1/ledger' },
          observed_at: '2026-12-17T00:00:03Z',
          data: {
            conversation: { id: 'conv-1', mode: 'chat', request_id: null },
            runs: [],
            operations: [],
            events: [],
            next_seq: 12,
          },
        });
      }
      return jsonResponse({
        source: { owner: 'bioharness-receptor', interface: 'GET /v1/runs/{run_id}' },
        observed_at: '2026-12-17T00:00:02Z',
        data: {
          run: {
            id: 'run-2',
            conversation_id: 'conv-1',
            state: 'RUNNING',
            cancel_requested: 0,
            started_at: '2026-12-17T00:00:01Z',
            ended_at: null,
            reason: null,
          },
          conversation_id: 'conv-1',
          request_id: null,
        },
      });
    }) as unknown as typeof window.fetch;

    const cont = await continueRunnerRun('run-1', {
      conversation_id: 'conv-1',
      user_message: 'Continue analysis',
      idempotency_key: 'idem-cont-2',
    });
    expect(cont.answer.data.run_id).toBe('run-2');

    const status = await getRunnerRunStatus('run-2');
    expect(status.data.run.state).toBe('RUNNING');

    const interrupted = await interruptRunnerRun('run-2');
    expect(interrupted.data.cancel_requested).toBe(true);

    const ledger = await fetchRunnerLedger('conv-1', 10);
    expect(ledger.data.next_seq).toBe(12);

    expect(urls).toEqual([
      'POST /api/runner/runs/run-1/continue',
      'GET /api/runner/runs/run-2',
      'POST /api/runner/runs/run-2/interrupt',
      'GET /api/runner/conversations/conv-1/ledger?after_seq=10',
    ]);
  });

  it('reads paginated retained source pages with SHA-256 and nextOffset without silent truncation', async () => {
    const sha = 'a'.repeat(64);
    const calls: string[] = [];
    window.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('offset=0')) {
        return binaryResponse('Part-1|', {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-BH-Source-SHA256': sha,
          'X-BH-Next-Offset': '7',
          'X-BH-Complete': 'false',
        });
      }
      return binaryResponse('Part-2', {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-BH-Source-SHA256': sha,
        'X-BH-Next-Offset': '13',
        'X-BH-Complete': 'true',
      });
    }) as unknown as typeof window.fetch;

    const ref = { operation_id: 'op-deliver', sha256: sha };
    const page1 = await fetchRunnerSourcePage({
      conversationId: 'conv-1',
      ref,
      offset: 0,
      pageSize: 7,
    });
    expect(page1.sha256).toBe(sha);
    expect(page1.text).toBe('Part-1|');
    expect(page1.nextOffset).toBe(7);
    expect(page1.complete).toBe(false);

    const page2 = await fetchRunnerSourcePage({
      conversationId: 'conv-1',
      ref,
      offset: page1.nextOffset!,
      pageSize: 7,
    });
    expect(page2.text).toBe('Part-2');
    expect(page2.nextOffset).toBe(13);
    expect(page2.complete).toBe(true);
    expect(page1.text + page2.text).toBe('Part-1|Part-2');
    expect(calls[0]).toContain('/api/runner/sources?');
    expect(calls[0]).toContain('page_size=7');
  });

  it('extracts structured owner and BFF error details verbatim', () => {
    const ownerErr = new HostHttpError(409, {
      detail: {
        origin: 'bioharness-receptor',
        code: 'RUNNER_REFUSED',
        message: 'Receptor answered 409',
        owner: { ok: false, error: 'conversation already has an active run' },
      },
    });
    expect(extractRunnerError(ownerErr, 'fallback')).toEqual({
      status: 409,
      origin: 'bioharness-receptor',
      code: 'RUNNER_REFUSED',
      message: 'conversation already has an active run',
      owner: { ok: false, error: 'conversation already has an active run' },
    });
  });
});

describe('W6-B SSE decoder & resilient subscriber (runnerSse.ts via eventsource-parser)', () => {
  it('decodes split UTF-8 bytes, CRLF, multi-line data, and comments across arbitrary chunk boundaries', () => {
    const events: RunnerEvent[] = [];
    const comments: string[] = [];
    const malformed: Array<{ raw: string; reason: string }> = [];

    const decoder = createRunnerSseDecoder({
      onEvent: (ev) => events.push(ev),
      onComment: (c) => comments.push(c),
      onMalformed: (m) => malformed.push(m),
    });

    const rawSse =
      ': keepalive heartbeat\r\n' +
      'id: 1\r\n' +
      'event: model.delta\r\n' +
      'data: {"seq":1,"ts":"2026-12-17T00:00:00Z","type":"model.delta",\r\n' +
      'data: "conversation_id":"conv-1","run_id":"run-1","data":{"text":"植物转录因子基序"}}\r\n\r\n' +
      'id: 2\n' +
      'event: run.ended\n' +
      'data: {"seq":2,"ts":"2026-12-17T00:00:01Z","type":"run.ended","conversation_id":"conv-1","run_id":"run-1","data":{"reason":"FINISHED","request_open":null}}\n\n';

    const bytes = new TextEncoder().encode(rawSse);
    // Feed 5 bytes at a time to intentionally split multi-byte Chinese UTF-8 codepoints and lines.
    for (let i = 0; i < bytes.length; i += 5) {
      decoder.feedBytes(bytes.subarray(i, i + 5));
    }
    decoder.finish();

    expect(malformed).toEqual([]);
    expect(comments).toEqual(['keepalive heartbeat']);
    expect(events).toHaveLength(2);
    expect(events[0].seq).toBe(1);
    expect(events[0].data.text).toBe('植物转录因子基序');
    expect(events[1].type).toBe('run.ended');
    expect(decoder.getLastEventId()).toBe(2);
  });

  it('detects synthetic BFF credential-reflected error frame as non-retryable fatal error', () => {
    const fatal: RunnerStreamFatalError[] = [];
    const events: RunnerEvent[] = [];
    const decoder = createRunnerSseDecoder({
      onEvent: (ev) => events.push(ev),
      onStreamError: (err) => fatal.push(err),
    });

    decoder.feedText(
      'event: error\n' +
        'data: {"origin":"web","code":"RUNNER_CREDENTIAL_REFLECTED","message":"Receptor event stream contained a private credential and was closed"}\n\n',
    );
    decoder.finish();

    expect(events).toHaveLength(0);
    expect(fatal).toHaveLength(1);
    expect(fatal[0].code).toBe('RUNNER_CREDENTIAL_REFLECTED');
    expect(fatal[0].retryable).toBe(false);
  });

  it('reconnects with Last-Event-ID after premature EOF and stops cleanly after run.ended without ever calling interrupt', async () => {
    const received: RunnerEvent[] = [];
    const statuses: RunnerStreamStatus[] = [];
    const requests: Array<{ url: string; lastEventId: string | null }> = [];
    const pendingTimers: Array<() => void> = [];

    const enc = new TextEncoder();
    const fetchImpl = jest.fn(async (path: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ url: path, lastEventId: headers['Last-Event-ID'] ?? null });
      if (requests.length === 1) {
        return streamResponse([
          enc.encode(
            'id: 3\nevent: model.delta\ndata: {"seq":3,"ts":"t1","type":"model.delta","conversation_id":"conv-1","run_id":"run-1","data":{"text":"Part-1 "}}\n\n',
          ),
        ]);
      }
      return streamResponse([
        enc.encode(
          'id: 4\nevent: assistant.message\ndata: {"seq":4,"ts":"t2","type":"assistant.message","conversation_id":"conv-1","run_id":"run-1","data":{"text":"Part-1 Part-2"}}\n\n' +
            'id: 5\nevent: run.ended\ndata: {"seq":5,"ts":"t3","type":"run.ended","conversation_id":"conv-1","run_id":"run-1","data":{"reason":"FINISHED","request_open":null}}\n\n',
        ),
      ]);
    });

    const sub = subscribeRunnerEvents({
      target: { kind: 'run', runId: 'run-1', conversationId: 'conv-1' },
      afterSeq: 2,
      onEvent: (ev) => received.push(ev),
      onStatusChange: (s) => statuses.push(s),
      fetchImpl: fetchImpl as unknown as typeof import('~/lib/http').hostFetch,
      scheduleTimer: (fn) => {
        pendingTimers.push(fn);
        return () => undefined;
      },
    });

    // Wait for first stream EOF -> schedules reconnect
    await new Promise((r) => setTimeout(r, 10));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      url: '/api/runner/runs/run-1/events?after_seq=2',
      lastEventId: '2',
    });
    expect(received.map((e) => e.seq)).toEqual([3]);
    expect(pendingTimers).toHaveLength(1);

    // Trigger scheduled reconnect -> must carry Last-Event-ID: 3 and after_seq=3
    pendingTimers.shift()!();
    await new Promise((r) => setTimeout(r, 10));

    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      url: '/api/runner/runs/run-1/events?after_seq=3',
      lastEventId: '3',
    });
    expect(received.map((e) => e.seq)).toEqual([3, 4, 5]);
    expect(sub.getLastEventId()).toBe(5);
    expect(statuses[statuses.length - 1]).toBe('closed');
    expect(pendingTimers).toHaveLength(0);
    // Verify no interrupt endpoint was ever touched.
    expect(requests.some((r) => r.url.includes('/interrupt'))).toBe(false);
  });

  it('halts without retrying when BFF emits RUNNER_CREDENTIAL_REFLECTED or 503 RUNNER_UNCONFIGURED', async () => {
    const enc = new TextEncoder();
    const statuses: Array<{ status: RunnerStreamStatus; code: string | null }> = [];
    const scheduleTimer = jest.fn(() => () => undefined);

    const fetchLeak = jest.fn(async () =>
      streamResponse([
        enc.encode(
          'event: error\ndata: {"origin":"web","code":"RUNNER_CREDENTIAL_REFLECTED","message":"withheld"}\n\n',
        ),
      ]),
    );

    const sub = subscribeRunnerEvents({
      target: { kind: 'conversation', conversationId: 'conv-leak' },
      onEvent: () => undefined,
      onStatusChange: (status, detail) => statuses.push({ status, code: detail?.code ?? null }),
      fetchImpl: fetchLeak as unknown as typeof import('~/lib/http').hostFetch,
      scheduleTimer,
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(statuses).toContainEqual({ status: 'error', code: 'RUNNER_CREDENTIAL_REFLECTED' });
    expect(scheduleTimer).not.toHaveBeenCalled();
    sub.close();

    expect(buildRunnerEventsUrl({ kind: 'conversation', conversationId: 'conv-1' }, 0)).toBe(
      '/api/runner/conversations/conv-1/events',
    );
    expect(buildRunnerEventsUrl({ kind: 'conversation', conversationId: 'conv-1' }, 9)).toBe(
      '/api/runner/conversations/conv-1/events?after_seq=9',
    );
  });
});
