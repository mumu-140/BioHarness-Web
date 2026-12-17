/**
 * Streaming SSE subscriber for BioHarness Receptor via the W6-A BFF proxy.
 *
 * Reuses `eventsource-parser@3.1.1` (MIT) for WHATWG-compliant SSE frame decoding
 * and `hostFetch` for same-origin credentialed streaming with `Last-Event-ID` resume.
 * Closing or aborting a subscription only closes the browser reader — it never cancels
 * or interrupts the remote Receptor run.
 */
import {
  createParser,
  type EventSourceMessage,
  type EventSourceParser,
  type ParseError,
} from 'eventsource-parser';
import { HostHttpError, hostFetch } from './http';
import { extractRunnerError, type RunnerErrorDetail, type RunnerEvent } from './runner';

export type RunnerStreamTarget =
  | { kind: 'run'; runId: string; conversationId?: string | null }
  | { kind: 'conversation'; conversationId: string };

export type RunnerStreamStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed'
  | 'error';

export interface RunnerStreamFatalError {
  origin: string;
  code: string;
  message: string;
  status: number | null;
  retryable: boolean;
}

export interface RunnerSseDecoderCallbacks {
  onEvent: (event: RunnerEvent, eventId: number | null) => void;
  onStreamError?: (error: RunnerStreamFatalError) => void;
  onMalformed?: (detail: { raw: string; reason: string }) => void;
  onComment?: (comment: string) => void;
}

export interface RunnerSseDecoder {
  feedBytes(chunk: Uint8Array): void;
  feedText(chunk: string): void;
  finish(): void;
  reset(): void;
  getLastEventId(): number;
}

const DEFAULT_RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 5000] as const;

function parseNonNegativeInt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function buildRunnerEventsUrl(target: RunnerStreamTarget, afterSeq = 0): string {
  const base =
    target.kind === 'run'
      ? `/api/runner/runs/${encodeURIComponent(target.runId)}/events`
      : `/api/runner/conversations/${encodeURIComponent(target.conversationId)}/events`;
  if (Number.isSafeInteger(afterSeq) && afterSeq > 0) {
    return `${base}?after_seq=${afterSeq}`;
  }
  return base;
}

/**
 * Wraps `eventsource-parser` (`createParser`) + streaming UTF-8 `TextDecoder`
 * with zero artificial buffer cap (`maxBufferSize: undefined` per tests/README.md).
 */
export function createRunnerSseDecoder(
  callbacks: RunnerSseDecoderCallbacks,
  initialLastEventId = 0,
): RunnerSseDecoder {
  let lastEventId =
    Number.isSafeInteger(initialLastEventId) && initialLastEventId >= 0 ? initialLastEventId : 0;
  let textDecoder = new TextDecoder('utf-8');

  const handleMessage = (message: EventSourceMessage): void => {
    const idNum = parseNonNegativeInt(message.id);
    if (idNum !== null && idNum > lastEventId) {
      lastEventId = idNum;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      callbacks.onMalformed?.({ raw: message.data, reason: 'invalid_json' });
      return;
    }

    const obj = asObject(parsed);
    if (!obj) {
      callbacks.onMalformed?.({ raw: message.data, reason: 'non_object_payload' });
      return;
    }

    // BFF synthetic security/transport error frame (e.g. RUNNER_CREDENTIAL_REFLECTED):
    // emitted without a Receptor seq and must halt automatic retry.
    if (
      message.event === 'error' &&
      obj.seq === undefined &&
      typeof obj.code === 'string' &&
      obj.code.trim().length > 0
    ) {
      const origin = typeof obj.origin === 'string' ? obj.origin : 'web';
      const code = obj.code;
      const msg =
        typeof obj.message === 'string' && obj.message.trim()
          ? obj.message
          : `Runner event stream closed (${code})`;
      callbacks.onStreamError?.({
        origin,
        code,
        message: msg,
        status: null,
        retryable: false,
      });
      return;
    }

    const seq = parseNonNegativeInt(obj.seq) ?? idNum;
    const type =
      (typeof obj.type === 'string' && obj.type.trim()) ||
      (typeof message.event === 'string' && message.event.trim()) ||
      '';
    if (seq === null || !type) {
      callbacks.onMalformed?.({ raw: message.data, reason: 'missing_seq_or_type' });
      return;
    }

    if (seq > lastEventId) {
      lastEventId = seq;
    }

    const dataObj = asObject(obj.data) ?? {};
    const normalized: RunnerEvent = {
      seq,
      ts: typeof obj.ts === 'string' ? obj.ts : typeof obj.at === 'string' ? obj.at : '',
      type,
      conversation_id: typeof obj.conversation_id === 'string' ? obj.conversation_id : '',
      run_id: typeof obj.run_id === 'string' ? obj.run_id : null,
      data: dataObj,
    };
    callbacks.onEvent(normalized, idNum ?? seq);
  };

  const parser: EventSourceParser = createParser({
    onEvent: handleMessage,
    onComment: callbacks.onComment,
    onError: (err: ParseError) => {
      callbacks.onMalformed?.({
        raw: err.line ?? '',
        reason: err.type,
      });
    },
  });

  return {
    feedBytes(chunk: Uint8Array) {
      const decoded = textDecoder.decode(chunk, { stream: true });
      if (decoded) {
        parser.feed(decoded);
      }
    },
    feedText(chunk: string) {
      if (chunk) {
        parser.feed(chunk);
      }
    },
    finish() {
      const tail = textDecoder.decode();
      if (tail) {
        parser.feed(tail);
      }
      parser.reset({ consume: true });
      textDecoder = new TextDecoder('utf-8');
    },
    reset() {
      parser.reset();
      textDecoder = new TextDecoder('utf-8');
    },
    getLastEventId() {
      return lastEventId;
    },
  };
}

export interface SubscribeRunnerEventsOptions {
  target: RunnerStreamTarget;
  afterSeq?: number;
  onEvent: (event: RunnerEvent) => void;
  onStatusChange?: (status: RunnerStreamStatus, detail?: RunnerStreamFatalError | null) => void;
  onMalformed?: (detail: { raw: string; reason: string }) => void;
  /**
   * Optional override called when an HTTP stream ends cleanly (EOF).
   * Return `false` to finish without reconnecting (for example once a run-scoped stream
   * has delivered `run.ended`).
   */
  shouldReconnectAfterEof?: (context: {
    lastEventId: number;
    sawTerminalRunEnded: boolean;
  }) => boolean;
  /** Injectable fetch boundary for testing; defaults to same-origin `hostFetch`. */
  fetchImpl?: typeof hostFetch;
  /** Injectable timer scheduler for deterministic reconnect tests. */
  scheduleTimer?: (fn: () => void, delayMs: number) => () => void;
  reconnectDelaysMs?: readonly number[];
}

export interface RunnerStreamSubscription {
  close(): void;
  getLastEventId(): number;
}

function defaultScheduleTimer(fn: () => void, delayMs: number): () => void {
  const handle = window.setTimeout(fn, delayMs);
  return () => window.clearTimeout(handle);
}

function classifyHttpStreamError(error: RunnerErrorDetail): RunnerStreamFatalError {
  const nonRetryableStatus =
    error.status === 401 ||
    error.status === 403 ||
    error.status === 404 ||
    error.status === 422 ||
    error.status === 503;
  const nonRetryableCode =
    error.code === 'RUNNER_UNCONFIGURED' ||
    error.code === 'RUNNER_CREDENTIAL_REFLECTED' ||
    error.code === 'INVALID_IDENTIFIER' ||
    error.code === 'INVALID_LAST_EVENT_ID';
  return {
    origin: error.origin ?? 'web',
    code: error.code ?? (error.status ? `HTTP_${error.status}` : 'STREAM_NETWORK_ERROR'),
    message: error.message,
    status: error.status,
    retryable: !(nonRetryableStatus || nonRetryableCode),
  };
}

/**
 * Opens a resilient same-origin fetch SSE subscription against `/api/runner/*\/events`.
 * Sends `Last-Event-ID` on reconnects; closing the returned handle never calls `/interrupt`.
 */
export function subscribeRunnerEvents(
  options: SubscribeRunnerEventsOptions,
): RunnerStreamSubscription {
  const fetchFn = options.fetchImpl ?? hostFetch;
  const schedule = options.scheduleTimer ?? defaultScheduleTimer;
  const delays = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;

  let closed = false;
  let attempt = 0;
  let activeController: AbortController | null = null;
  let cancelTimer: (() => void) | null = null;
  let lastEventId =
    typeof options.afterSeq === 'number' && Number.isSafeInteger(options.afterSeq) && options.afterSeq > 0
      ? options.afterSeq
      : 0;
  let sawTerminalRunEnded = false;
  let fatalError: RunnerStreamFatalError | null = null;

  const setStatus = (status: RunnerStreamStatus, detail?: RunnerStreamFatalError | null) => {
    if (!closed || status === 'closed') {
      options.onStatusChange?.(status, detail ?? null);
    }
  };

  const scheduleReconnect = (detail?: RunnerStreamFatalError | null) => {
    if (closed) return;
    const delayMs = delays[Math.min(attempt, delays.length - 1)] ?? 1000;
    attempt += 1;
    setStatus('reconnecting', detail ?? null);
    cancelTimer = schedule(() => {
      cancelTimer = null;
      if (!closed) {
        void connect();
      }
    }, delayMs);
  };

  const connect = async (): Promise<void> => {
    if (closed) return;
    fatalError = null;
    const controller = new AbortController();
    activeController = controller;
    setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

    const url = buildRunnerEventsUrl(options.target, lastEventId);
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (lastEventId > 0) {
      headers['Last-Event-ID'] = String(lastEventId);
    }

    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (closed || controller.signal.aborted) {
        return;
      }

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const detail = extractRunnerError(
          new HostHttpError(response.status, payload),
          `事件流连接失败（HTTP ${response.status}）`,
        );
        const classified = classifyHttpStreamError(detail);
        if (!classified.retryable) {
          fatalError = classified;
          setStatus('error', classified);
          return;
        }
        scheduleReconnect(classified);
        return;
      }

      attempt = 0;
      setStatus('connected');

      const decoder = createRunnerSseDecoder(
        {
          onEvent: (event, eventId) => {
            if (closed) return;
            if (eventId !== null && eventId > lastEventId) {
              lastEventId = eventId;
            }
            if (event.seq > lastEventId) {
              lastEventId = event.seq;
            }
            if (
              event.type === 'run.ended' &&
              options.target.kind === 'run' &&
              (!event.run_id || event.run_id === options.target.runId)
            ) {
              sawTerminalRunEnded = true;
            }
            options.onEvent(event);
          },
          onStreamError: (err) => {
            if (closed) return;
            fatalError = err;
            setStatus('error', err);
            controller.abort();
          },
          onMalformed: options.onMalformed,
        },
        lastEventId,
      );

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        try {
          while (!closed) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              decoder.feedBytes(value);
            }
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const text = await response.text();
        if (!closed && text) {
          decoder.feedText(text);
        }
      }

      if (closed || fatalError) {
        return;
      }

      decoder.finish();
      lastEventId = Math.max(lastEventId, decoder.getLastEventId());

      const shouldReconnect = options.shouldReconnectAfterEof
        ? options.shouldReconnectAfterEof({ lastEventId, sawTerminalRunEnded })
        : options.target.kind === 'run'
          ? !sawTerminalRunEnded
          : true;

      if (shouldReconnect) {
        scheduleReconnect();
      } else {
        closed = true;
        setStatus('closed');
      }
    } catch (err) {
      if (closed || controller.signal.aborted || fatalError) {
        return;
      }
      const detail = extractRunnerError(err, '事件流连接中断');
      const classified = classifyHttpStreamError(detail);
      if (!classified.retryable) {
        fatalError = classified;
        setStatus('error', classified);
        return;
      }
      scheduleReconnect(classified);
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  };

  void connect();

  return {
    close() {
      if (closed) return;
      closed = true;
      if (cancelTimer) {
        cancelTimer();
        cancelTimer = null;
      }
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
      setStatus('closed');
    },
    getLastEventId() {
      return lastEventId;
    },
  };
}
