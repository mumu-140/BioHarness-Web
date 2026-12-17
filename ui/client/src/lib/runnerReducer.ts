/**
 * Pure, idempotent event & ledger reducer for BioHarness Receptor sessions.
 *
 * Design invariants (AGENTS.md & docs/architecture.md §8):
 * - Single reducer core for both `/api/runner/conversations/{id}/ledger` hydration
 *   and live `/api/runner/*\/events` SSE frames, deduplicated strictly by monotonic `seq`.
 * - Strict conversation-identity isolation: events for another conversation are dropped.
 * - Streaming `model.delta` draft is replaced on `assistant.message` (zero double text)
 *   and marked incomplete (never silently dropped) if a run ends abnormally without final text.
 * - `run.ended` NEVER marks a Core scientific Request delivered/closed; Core `now` remains
 *   the sole scientific authority (signaled via `coreRefreshVersion`).
 * - Raw events are retained without silent truncation (`tests/README.md`).
 */
import type {
  RunnerEvent,
  RunnerLedgerData,
  RunnerMode,
  RunnerOperationRecord,
  RunnerRunRecord,
  RunnerRunState,
  RunnerSourceRef,
  RunnerStatusData,
} from './runner';
import type { RunnerStreamFatalError, RunnerStreamStatus } from './runnerSse';

export interface RunnerChatMessage {
  id: string;
  seq: number;
  runId: string | null;
  role: 'user' | 'assistant';
  text: string;
  ts: string;
  operationId?: string | null;
}

export interface RunnerStreamingDraft {
  runId: string | null;
  text: string;
  incomplete: boolean;
}

export interface RunnerToolCallItem {
  callId: string;
  runId: string | null;
  tool: string;
  server: string;
  state: string;
  isError: boolean;
  args: Record<string, unknown> | null;
  meta: Record<string, unknown> | null;
  resultRef: RunnerSourceRef | null;
  seq: number;
  ts: string;
}

export interface RunnerHookResultItem {
  seq: number;
  runId: string | null;
  name: string;
  outcome: string | null;
  state: string | null;
  exitCode: number | null;
  failed: boolean;
  raw: Record<string, unknown>;
  ts: string;
}

export interface RunnerDelegationItem {
  operationId: string;
  parentOperationId: string | null;
  runId: string | null;
  name: string | null;
  state: string;
  resultRef: RunnerSourceRef | null;
  seq: number;
  ts: string;
  data: Record<string, unknown>;
}

export interface RunnerStopBlockedAlert {
  seq: number;
  runId: string | null;
  reason: string;
  ts: string;
}

export interface RunnerStopNoProgressAlert {
  seq: number;
  runId: string | null;
  phase: string | null;
  sinceSeq: number | null;
  evidence: Record<string, unknown>;
  ts: string;
}

export interface RunnerHookFailedAlert {
  seq: number;
  runId: string | null;
  name: string;
  exitCode: number | null;
  message: string | null;
  raw: Record<string, unknown>;
  ts: string;
}

export interface RunnerLinkPendingAlert {
  seq: number;
  runId: string | null;
  requestId: string | null;
  linkOpId: string | null;
  reconcileArgv: string[] | null;
  raw: Record<string, unknown>;
  ts: string;
}

export interface RunnerWaitingUserAlert {
  seq: number;
  runId: string | null;
  kind: string;
  question: string | null;
  raw: Record<string, unknown>;
  ts: string;
}

export interface RunnerErrorAlert {
  seq: number | null;
  runId: string | null;
  origin: string | null;
  code: string | null;
  message: string;
  ts: string;
}

export interface RunnerAlertsState {
  stopBlocked: RunnerStopBlockedAlert | null;
  stopNoProgress: RunnerStopNoProgressAlert | null;
  hookFailed: RunnerHookFailedAlert | null;
  linkPending: RunnerLinkPendingAlert | null;
  waitingUser: RunnerWaitingUserAlert | null;
  runnerError: RunnerErrorAlert | null;
}

export interface RunnerSessionState {
  conversationId: string | null;
  mode: RunnerMode | string | null;
  projectRoot: string | null;
  cellId: string | null;
  requestId: string | null;
  activeRunId: string | null;
  latestRunId: string | null;
  runState: 'IDLE' | RunnerRunState | string;
  runEndReason: string | null;
  runEndDetail: string | null;
  /** Distinguishes explicit user cancellation request from Receptor-confirmed INTERRUPTED. */
  cancelRequested: boolean;
  /** Latest link_op_id emitted by Receptor `link.intent` / `link.pending` for W3 reconciliation. */
  lastLinkOpId: string | null;
  /** Authoritative Receptor runs & operations snapshots (when hydrated from ledger). */
  runs: RunnerRunRecord[];
  operations: RunnerOperationRecord[];
  /** Organization mode decision reported by Receptor, if any. */
  organization: Record<string, unknown> | null;
  lastSeq: number;
  messages: RunnerChatMessage[];
  streamingDraft: RunnerStreamingDraft | null;
  toolCalls: RunnerToolCallItem[];
  hookResults: RunnerHookResultItem[];
  delegations: RunnerDelegationItem[];
  alerts: RunnerAlertsState;
  /**
   * Monotonic counter bumped when a Core tool call, hook result, or `run.ended` lands.
   * Consumers invalidate authoritative Core/Projects queries instead of deriving Core verdicts.
   */
  coreRefreshVersion: number;
  streamStatus: RunnerStreamStatus;
  streamError: RunnerStreamFatalError | null;
  hydrated: boolean;
  rawEvents: RunnerEvent[];
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function asInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

function asSourceRef(value: unknown): RunnerSourceRef | null {
  const obj = asObject(value);
  if (!obj || typeof obj.sha256 !== 'string' || typeof obj.operation_id !== 'string') {
    return null;
  }
  return obj as RunnerSourceRef;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.filter((item): item is string => typeof item === 'string');
  return items.length === value.length ? items : null;
}

const TERMINAL_RUN_STATES = new Set(['FINISHED', 'FAILED', 'INTERRUPTED', 'CANCELLED', 'COMPLETED', 'DELIVERED', 'NO_PROGRESS', 'HOOK_FAILED', 'ERROR']);

export function isTerminalRunState(state: string | null | undefined): boolean {
  return Boolean(state && TERMINAL_RUN_STATES.has(state));
}

export function createInitialRunnerState(seed?: {
  conversationId?: string | null;
  runId?: string | null;
  mode?: RunnerMode | string | null;
  projectRoot?: string | null;
  cellId?: string | null;
  requestId?: string | null;
}): RunnerSessionState {
  return {
    conversationId: seed?.conversationId ?? null,
    mode: seed?.mode ?? null,
    projectRoot: seed?.projectRoot ?? null,
    cellId: seed?.cellId ?? null,
    requestId: seed?.requestId ?? null,
    activeRunId: seed?.runId ?? null,
    latestRunId: seed?.runId ?? null,
    runState: seed?.runId ? 'RUNNING' : 'IDLE',
    runEndReason: null,
    runEndDetail: null,
    cancelRequested: false,
    lastLinkOpId: null,
    runs: [],
    operations: [],
    organization: null,
    lastSeq: 0,
    messages: [],
    streamingDraft: null,
    toolCalls: [],
    hookResults: [],
    delegations: [],
    alerts: {
      stopBlocked: null,
      stopNoProgress: null,
      hookFailed: null,
      linkPending: null,
      waitingUser: null,
      runnerError: null,
    },
    coreRefreshVersion: 0,
    streamStatus: 'idle',
    streamError: null,
    hydrated: false,
    rawEvents: [],
  };
}

function upsertToolCall(
  list: RunnerToolCallItem[],
  incoming: RunnerToolCallItem,
): RunnerToolCallItem[] {
  const idx = list.findIndex((item) => item.callId === incoming.callId);
  if (idx === -1) {
    return [...list, incoming];
  }
  const existing = list[idx];
  const merged: RunnerToolCallItem = {
    ...existing,
    ...incoming,
    args: incoming.args ?? existing.args,
    meta: incoming.meta ?? existing.meta,
    resultRef: incoming.resultRef ?? existing.resultRef,
  };
  const next = list.slice();
  next[idx] = merged;
  return next;
}

function upsertDelegation(
  list: RunnerDelegationItem[],
  incoming: RunnerDelegationItem,
): RunnerDelegationItem[] {
  const idx = list.findIndex((item) => item.operationId === incoming.operationId);
  if (idx === -1) {
    return [...list, incoming];
  }
  const existing = list[idx];
  const next = list.slice();
  next[idx] = {
    ...existing,
    ...incoming,
    parentOperationId: incoming.parentOperationId ?? existing.parentOperationId,
    name: incoming.name ?? existing.name,
    resultRef: incoming.resultRef ?? existing.resultRef,
    data: { ...existing.data, ...incoming.data },
  };
  return next;
}

export function applyRunnerEvent(
  state: RunnerSessionState,
  event: RunnerEvent,
): RunnerSessionState {
  if (!Number.isSafeInteger(event.seq) || event.seq <= state.lastSeq) {
    return state;
  }

  // Strict session-identity isolation (carried from verified 7fe33e5 host/events.ts).
  if (
    state.conversationId &&
    event.conversation_id &&
    event.conversation_id !== state.conversationId
  ) {
    return state;
  }

  const data = asObject(event.data) ?? {};
  const next: RunnerSessionState = {
    ...state,
    conversationId: state.conversationId ?? (asString(event.conversation_id) ?? null),
    lastSeq: event.seq,
    rawEvents: [...state.rawEvents, event],
  };

  if (asString(data.request_id)) {
    next.requestId = asString(data.request_id);
  }

  switch (event.type) {
    case 'run.started': {
      const runId = asString(data.run_id) ?? event.run_id ?? next.activeRunId;
      next.activeRunId = runId;
      next.latestRunId = runId ?? next.latestRunId;
      next.runState = 'RUNNING';
      next.runEndReason = null;
      next.runEndDetail = null;
      next.cancelRequested = false;
      next.streamingDraft = null;
      if (asString(data.cell_id)) {
        next.cellId = asString(data.cell_id);
      }
      // Clear previous turn's transient stop/waiting banners when a new run begins.
      next.alerts = {
        ...next.alerts,
        stopBlocked: null,
        stopNoProgress: null,
        waitingUser: null,
      };
      return next;
    }

    case 'user.message': {
      const text = typeof data.text === 'string' ? data.text : '';
      next.messages = [
        ...next.messages,
        {
          id: `user-${event.seq}`,
          seq: event.seq,
          runId: event.run_id,
          role: 'user',
          text,
          ts: event.ts,
        },
      ];
      next.alerts = {
        ...next.alerts,
        waitingUser: null,
      };
      return next;
    }

    case 'model.delta': {
      const chunk = typeof data.text === 'string' ? data.text : '';
      if (!chunk) return next;
      const sameRun =
        next.streamingDraft !== null && next.streamingDraft.runId === event.run_id;
      next.streamingDraft = {
        runId: event.run_id,
        text: sameRun ? next.streamingDraft!.text + chunk : chunk,
        incomplete: false,
      };
      return next;
    }

    case 'assistant.message':
    case 'assistant.text': {
      const text = typeof data.text === 'string' ? data.text : '';
      next.messages = [
        ...next.messages,
        {
          id: `assistant-${event.seq}`,
          seq: event.seq,
          runId: event.run_id,
          role: 'assistant',
          text,
          ts: event.ts,
          operationId: asString(data.operation_id),
        },
      ];
      // Finalized message replaces the live streaming draft cleanly (zero duplicate text).
      next.streamingDraft = null;
      return next;
    }

    case 'tool.call': {
      const callId = asString(data.call_id) ?? asString(data.operation_id) ?? `call-${event.seq}`;
      const tool = asString(data.tool) ?? asString(data.name) ?? 'unknown_tool';
      const server = asString(data.server) ?? 'unknown';
      next.toolCalls = upsertToolCall(next.toolCalls, {
        callId,
        runId: event.run_id,
        tool,
        server,
        state: 'STARTED',
        isError: false,
        args: asObject(data.args),
        meta: null,
        resultRef: null,
        seq: event.seq,
        ts: event.ts,
      });
      return next;
    }

    case 'tool.result': {
      const callId = asString(data.call_id) ?? asString(data.operation_id) ?? `call-${event.seq}`;
      const tool = asString(data.tool) ?? asString(data.name) ?? 'unknown_tool';
      const server = asString(data.server) ?? asString(data.kind) ?? 'unknown';
      const opState = asString(data.state) ?? (data.is_error === true ? 'FAILED' : 'SUCCEEDED');
      const isError =
        typeof data.is_error === 'boolean' ? data.is_error : opState !== 'SUCCEEDED';
      next.toolCalls = upsertToolCall(next.toolCalls, {
        callId,
        runId: event.run_id,
        tool,
        server,
        state: opState,
        isError,
        args: null,
        meta: asObject(data.meta),
        resultRef: asSourceRef(data.result_ref) ?? asSourceRef(data.source_ref),
        seq: event.seq,
        ts: event.ts,
      });
      if (server === 'core' || tool.startsWith('science_')) {
        next.coreRefreshVersion += 1;
      }
      return next;
    }

    case 'hook.result': {
      const name = asString(data.name) ?? asString(data.event) ?? 'hook';
      const outcome = asString(data.outcome);
      const opState = asString(data.state);
      const exitCode = asInt(data.exit_code);
      const errorText = asString(data.error) ?? asString(data.message);
      const failed =
        outcome === 'HOOK_FAILED' ||
        opState === 'FAILED' ||
        errorText === 'HOOK_FAILED' ||
        exitCode === 1;
      const item: RunnerHookResultItem = {
        seq: event.seq,
        runId: event.run_id,
        name,
        outcome,
        state: opState,
        exitCode,
        failed,
        raw: data,
        ts: event.ts,
      };
      next.hookResults = [...next.hookResults, item];
      if (failed) {
        next.alerts = {
          ...next.alerts,
          hookFailed: {
            seq: event.seq,
            runId: event.run_id,
            name,
            exitCode,
            message: errorText,
            raw: data,
            ts: event.ts,
          },
        };
      }
      next.coreRefreshVersion += 1;
      return next;
    }

    case 'stop.blocked': {
      const reason =
        asString(data.reason) ?? asString(data.message) ?? JSON.stringify(data);
      next.alerts = {
        ...next.alerts,
        stopBlocked: {
          seq: event.seq,
          runId: event.run_id,
          reason,
          ts: event.ts,
        },
      };
      return next;
    }

    case 'stop.no_progress':
    case 'research.no_progress': {
      next.alerts = {
        ...next.alerts,
        stopNoProgress: {
          seq: event.seq,
          runId: event.run_id,
          phase: asString(data.phase),
          sinceSeq: asInt(data.since_seq),
          evidence: data,
          ts: event.ts,
        },
      };
      next.coreRefreshVersion += 1;
      return next;
    }

    case 'link.intent': {
      const opId = asString(data.link_op_id);
      if (opId) {
        next.lastLinkOpId = opId;
      }
      return next;
    }

    case 'link.pending': {
      const opId = asString(data.link_op_id) ?? next.lastLinkOpId;
      if (opId) {
        next.lastLinkOpId = opId;
      }
      next.alerts = {
        ...next.alerts,
        linkPending: {
          seq: event.seq,
          runId: event.run_id,
          requestId: asString(data.request_id) ?? next.requestId,
          linkOpId: opId,
          reconcileArgv: asStringArray(data.reconcile_argv),
          raw: data,
          ts: event.ts,
        },
      };
      next.coreRefreshVersion += 1;
      return next;
    }

    case 'run.waiting_user': {
      next.alerts = {
        ...next.alerts,
        waitingUser: {
          seq: event.seq,
          runId: event.run_id,
          kind: asString(data.kind) ?? 'WAIT_FOR_USER',
          question: asString(data.question) ?? asString(data.message),
          raw: data,
          ts: event.ts,
        },
      };
      return next;
    }

    case 'delegate.status':
    case 'delegate.result': {
      const operationId = asString(data.operation_id) ?? `delegate-${event.seq}`;
      next.delegations = upsertDelegation(next.delegations, {
        operationId,
        parentOperationId: asString(data.parent_operation_id),
        runId: event.run_id,
        name: asString(data.name),
        state: asString(data.state) ?? 'UNKNOWN',
        resultRef: asSourceRef(data.source_ref) ?? asSourceRef(data.result_ref),
        seq: event.seq,
        ts: event.ts,
        data,
      });
      return next;
    }

    case 'organization.selection': {
      next.organization = data;
      return next;
    }

    case 'core.state': {
      next.coreRefreshVersion += 1;
      return next;
    }

    case 'run.cancel_requested': {
      next.cancelRequested = true;
      return next;
    }

    case 'run.ended':
    case 'run.finished': {
      const reason = asString(data.reason) ?? asString(data.state) ?? 'FINISHED';
      const detail = asString(data.detail);
      next.runState = reason;
      next.runEndReason = reason;
      next.runEndDetail = detail;
      next.cancelRequested = false;
      if (event.run_id && next.activeRunId === event.run_id) {
        next.activeRunId = null;
      }
      if (event.run_id) {
        next.latestRunId = event.run_id;
      }
      // Preserve any unfinalized draft on abnormal termination rather than losing partial output.
      if (next.streamingDraft) {
        if (reason === 'FINISHED') {
          next.streamingDraft = null;
        } else {
          next.streamingDraft = {
            ...next.streamingDraft,
            incomplete: true,
          };
        }
      }
      // Signal authoritative Core/Projects refresh; never infer Core Request closure from run.ended.
      next.coreRefreshVersion += 1;
      return next;
    }

    case 'error': {
      const message =
        asString(data.message) ??
        asString(data.error) ??
        asString(data.code) ??
        'Receptor reported an error';
      next.alerts = {
        ...next.alerts,
        runnerError: {
          seq: event.seq,
          runId: event.run_id,
          origin: asString(data.owner) ?? asString(data.origin),
          code: asString(data.code),
          message,
          ts: event.ts,
        },
      };
      return next;
    }

    default:
      // Unknown or future event types are safely retained in `rawEvents` without throwing.
      return next;
  }
}

export function hydrateRunnerFromLedger(
  state: RunnerSessionState,
  ledger: RunnerLedgerData,
): RunnerSessionState {
  const conv = ledger.conversation;
  const isDifferentConversation =
    state.conversationId !== null && conv.id !== state.conversationId;

  let next: RunnerSessionState = isDifferentConversation
    ? createInitialRunnerState({
        conversationId: conv.id,
        mode: conv.mode ?? null,
        projectRoot: conv.project_root ?? null,
        cellId: conv.cell_id ?? null,
        requestId: conv.request_id ?? null,
      })
    : {
        ...state,
        conversationId: conv.id,
        mode: conv.mode ?? state.mode,
        projectRoot: conv.project_root ?? state.projectRoot,
        cellId: conv.cell_id ?? state.cellId,
        requestId: conv.request_id ?? state.requestId,
      };

  const orderedEvents = [...ledger.events].sort((a, b) => a.seq - b.seq);
  for (const event of orderedEvents) {
    next = applyRunnerEvent(next, event);
  }

  const runs = ledger.runs ?? [];
  const latestRun = runs.length > 0 ? runs[runs.length - 1] : null;
  const activeRun = runs.find((run) => run.state === 'RUNNING') ?? null;

  next = {
    ...next,
    runs,
    operations: ledger.operations ?? [],
    hydrated: true,
    lastSeq: Math.max(next.lastSeq, ledger.next_seq ?? 0),
    activeRunId: activeRun ? activeRun.id : null,
    latestRunId: latestRun ? latestRun.id : next.latestRunId,
    runState: activeRun
      ? activeRun.state
      : latestRun
        ? latestRun.state
        : next.runState,
    cancelRequested: activeRun ? Boolean(activeRun.cancel_requested) : false,
  };

  return next;
}

export function applyRunStatusSnapshot(
  state: RunnerSessionState,
  status: RunnerStatusData,
): RunnerSessionState {
  if (
    state.conversationId &&
    status.conversation_id &&
    status.conversation_id !== state.conversationId
  ) {
    return state;
  }
  const run = status.run;
  const running = run.state === 'RUNNING';
  return {
    ...state,
    conversationId: state.conversationId ?? status.conversation_id,
    requestId: status.request_id ?? state.requestId,
    activeRunId: running ? run.id : state.activeRunId === run.id ? null : state.activeRunId,
    latestRunId: run.id,
    runState: run.state,
    runEndReason: running ? null : run.state,
    runEndDetail: run.reason ?? state.runEndDetail,
    cancelRequested: running ? Boolean(run.cancel_requested) : false,
    organization: status.organization ?? state.organization,
  };
}

export function markCancelRequested(
  state: RunnerSessionState,
  runId: string,
): RunnerSessionState {
  if (state.activeRunId !== runId && state.latestRunId !== runId) {
    return state;
  }
  if (isTerminalRunState(state.runState)) {
    return state;
  }
  return {
    ...state,
    cancelRequested: true,
  };
}

export function applyStreamStatus(
  state: RunnerSessionState,
  streamStatus: RunnerStreamStatus,
  streamError: RunnerStreamFatalError | null = null,
): RunnerSessionState {
  return {
    ...state,
    streamStatus,
    streamError:
      streamStatus === 'connected' || streamStatus === 'closed' ? null : streamError ?? state.streamError,
  };
}
