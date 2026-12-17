/**
 * Thin W6 BioHarness Receptor HTTP client (/api/runner/*).
 * Reuses same-origin `hostFetch`, `OwnerAnswer<T>`, and W1/W3 error/idempotency helpers.
 * Web never runs a model loop, never adds artificial quotas/timeouts, and never hides owner errors.
 */
import { HostHttpError, hostFetch } from './http';
import {
  extractOwnerErrorMessage,
  makeClientOpId,
  ownerGet,
  type OwnerAnswer,
} from './projects';
export {
  fetchRunnerInfo,
  type RunnerInfoAnswer,
  type RunnerInfoData,
  type RunnerRouteSummary,
} from './resourcePanel';

export type RunnerMode = 'chat' | 'research';

export type RunnerThinking =
  | boolean
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type RunnerOrganizationMode = 'off' | 'manual' | 'auto';

export type RunnerRunState =
  | 'RUNNING'
  | 'FINISHED'
  | 'FAILED'
  | 'INTERRUPTED'
  | 'CANCELLED';

export type RunnerOperationState =
  | 'STARTED'
  | 'SUCCEEDED'
  | 'REFUSED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'CANCELLED';

export interface StartChatRunInput {
  mode: 'chat';
  user_message: string;
  route: string;
  thinking?: RunnerThinking;
  save_t3?: boolean;
  idempotency_key?: string;
}

export interface StartResearchRunInput {
  mode: 'research';
  user_message: string;
  route: string;
  project_root: string;
  cell_id: string;
  request_id?: string | null;
  organization_mode?: RunnerOrganizationMode | null;
  thinking?: RunnerThinking;
  save_t3?: boolean;
  idempotency_key?: string;
}

export type StartRunInput = StartChatRunInput | StartResearchRunInput;

export interface ContinueRunInput {
  user_message: string;
  conversation_id?: string | null;
  organization_mode?: RunnerOrganizationMode | null;
  idempotency_key?: string;
}

export interface StartRunData {
  run_id: string;
  conversation_id: string;
  state?: string;
  duplicate?: boolean;
  run_state?: RunnerRunState | string;
  request_id?: string | null;
  [key: string]: unknown;
}

export interface StartRunResponse {
  status: number;
  duplicate: boolean;
  idempotencyKey: string;
  answer: OwnerAnswer<StartRunData>;
}

export interface RunnerRunRecord {
  id: string;
  conversation_id: string;
  state: RunnerRunState | string;
  cancel_requested: boolean | number;
  started_at: string;
  ended_at: string | null;
  reason: string | null;
  [key: string]: unknown;
}

export interface RunnerStatusData {
  run: RunnerRunRecord;
  conversation_id: string;
  request_id: string | null;
  organization?: Record<string, unknown> | null;
  organization_native_capability?: Record<string, unknown> | null;
}

export interface InterruptRunData {
  run_id: string;
  cancel_requested: boolean;
  state: string;
}

export interface RunnerSourceRef {
  operation_id: string;
  run_id?: string;
  scope?: string;
  sha256: string;
  media_type?: string;
  capture?: string;
  [key: string]: unknown;
}

export interface RunnerOperationRecord {
  id: string;
  run_id: string;
  kind: string;
  name: string;
  state: RunnerOperationState | string;
  started_at: string;
  ended_at: string | null;
  parent_operation_id?: string | null;
  [key: string]: unknown;
}

export interface RunnerEvent {
  seq: number;
  ts: string;
  type: string;
  conversation_id: string;
  run_id: string | null;
  data: Record<string, unknown>;
}

export interface RunnerConversationRecord {
  id: string;
  workspace?: string;
  project_root?: string | null;
  cell_id?: string | null;
  mode?: RunnerMode | string;
  request_id: string | null;
  created_at?: string;
  [key: string]: unknown;
}

export interface RunnerLedgerData {
  conversation: RunnerConversationRecord;
  runs: RunnerRunRecord[];
  operations: RunnerOperationRecord[];
  events: RunnerEvent[];
  next_seq: number;
}

export interface RunnerSourcePage {
  bytes: Uint8Array;
  text: string;
  mediaType: string;
  sha256: string | null;
  offset: number;
  nextOffset: number | null;
  complete: boolean;
}

export interface RunnerErrorDetail {
  status: number | null;
  origin: string | null;
  code: string | null;
  message: string;
  owner: unknown;
}

export const runnerQueries = {
  info: ['bh-runner-info'] as const,
  runStatus: (runId: string) => ['bh-runner', 'run', runId] as const,
  ledger: (conversationId: string, afterSeq = 0) =>
    ['bh-runner', 'ledger', conversationId, afterSeq] as const,
  source: (conversationId: string, sha256: string, offset = 0) =>
    ['bh-runner', 'source', conversationId, sha256, offset] as const,
};

let fallbackIdemCounter = 0;

export function makeRunnerIdempotencyKey(): string {
  const uuid = makeClientOpId();
  if (uuid) return uuid;
  fallbackIdemCounter += 1;
  return `bh-idem-${Date.now()}-${fallbackIdemCounter}`;
}

export function extractRunnerError(err: unknown, fallback: string): RunnerErrorDetail {
  if (err instanceof HostHttpError) {
    const payload = err.data as {
      detail?: {
        origin?: unknown;
        code?: unknown;
        message?: unknown;
        owner?: unknown;
      };
    } | null;
    const detail = payload?.detail;
    const owner = detail?.owner ?? null;
    const ownerObj =
      owner && typeof owner === 'object' ? (owner as Record<string, unknown>) : null;
    const ownerText =
      typeof ownerObj?.error === 'string' && ownerObj.error.trim()
        ? ownerObj.error
        : typeof ownerObj?.message === 'string' && ownerObj.message.trim()
          ? ownerObj.message
          : null;
    return {
      status: err.status,
      origin: typeof detail?.origin === 'string' ? detail.origin : null,
      code: typeof detail?.code === 'string' ? detail.code : null,
      message: ownerText ?? extractOwnerErrorMessage(err, fallback),
      owner,
    };
  }
  return {
    status: null,
    origin: null,
    code: null,
    message: extractOwnerErrorMessage(err, fallback),
    owner: null,
  };
}

function assertNonEmpty(value: string, field: string): void {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} must be non-empty`);
  }
}

export async function startRunnerRun(
  input: StartRunInput,
  signal?: AbortSignal,
): Promise<StartRunResponse> {
  assertNonEmpty(input.user_message, 'user_message');
  assertNonEmpty(input.route, 'route');

  const idempotencyKey = input.idempotency_key?.trim() || makeRunnerIdempotencyKey();
  const body: Record<string, unknown> = {
    mode: input.mode,
    user_message: input.user_message,
    route: input.route,
    ...(input.thinking !== undefined ? { thinking: input.thinking } : {}),
    ...(input.save_t3 !== undefined ? { save_t3: input.save_t3 } : {}),
  };

  if (input.mode === 'research') {
    assertNonEmpty(input.project_root, 'project_root');
    assertNonEmpty(input.cell_id, 'cell_id');
    body.project_root = input.project_root;
    body.cell_id = input.cell_id;
    if (input.request_id) {
      body.request_id = input.request_id;
    }
    if (input.organization_mode) {
      body.organization_mode = input.organization_mode;
    }
  }

  const response = await hostFetch('/api/runner/runs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }

  const answer = (await response.json()) as OwnerAnswer<StartRunData>;
  return {
    status: response.status,
    duplicate: response.status === 200 || Boolean(answer.data?.duplicate),
    idempotencyKey,
    answer,
  };
}

export async function continueRunnerRun(
  runId: string,
  input: ContinueRunInput,
  signal?: AbortSignal,
): Promise<StartRunResponse> {
  assertNonEmpty(runId, 'runId');
  assertNonEmpty(input.user_message, 'user_message');

  const idempotencyKey = input.idempotency_key?.trim() || makeRunnerIdempotencyKey();
  const body: Record<string, unknown> = {
    user_message: input.user_message,
    ...(input.conversation_id ? { conversation_id: input.conversation_id } : {}),
    ...(input.organization_mode ? { organization_mode: input.organization_mode } : {}),
  };

  const response = await hostFetch(`/api/runner/runs/${encodeURIComponent(runId)}/continue`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }

  const answer = (await response.json()) as OwnerAnswer<StartRunData>;
  return {
    status: response.status,
    duplicate: response.status === 200 || Boolean(answer.data?.duplicate),
    idempotencyKey,
    answer,
  };
}

export const getRunnerRunStatus = (
  runId: string,
  signal?: AbortSignal,
): Promise<OwnerAnswer<RunnerStatusData>> => {
  assertNonEmpty(runId, 'runId');
  return ownerGet<RunnerStatusData>(`/api/runner/runs/${encodeURIComponent(runId)}`, signal);
};

/**
 * Explicit user-initiated cancellation request.
 * Never called on SSE disconnect, route change, or component unmount.
 */
export async function interruptRunnerRun(
  runId: string,
  signal?: AbortSignal,
): Promise<OwnerAnswer<InterruptRunData>> {
  assertNonEmpty(runId, 'runId');
  const response = await hostFetch(`/api/runner/runs/${encodeURIComponent(runId)}/interrupt`, {
    method: 'POST',
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }
  return (await response.json()) as OwnerAnswer<InterruptRunData>;
}

export const fetchRunnerLedger = (
  conversationId: string,
  afterSeq = 0,
  signal?: AbortSignal,
): Promise<OwnerAnswer<RunnerLedgerData>> => {
  assertNonEmpty(conversationId, 'conversationId');
  const params = new URLSearchParams();
  if (afterSeq > 0) {
    params.set('after_seq', String(afterSeq));
  }
  const qs = params.toString();
  return ownerGet<RunnerLedgerData>(
    `/api/runner/conversations/${encodeURIComponent(conversationId)}/ledger${qs ? `?${qs}` : ''}`,
    signal,
  );
};

/**
 * Explicit paginated source read from Receptor ledger (`/api/runner/sources`).
 * Preserves server-reported SHA-256, `nextOffset`, and `complete` flags without silent truncation.
 */
export async function fetchRunnerSourcePage(
  params: {
    conversationId: string;
    ref: RunnerSourceRef;
    offset?: number;
    pageSize?: number;
  },
  signal?: AbortSignal,
): Promise<RunnerSourcePage> {
  assertNonEmpty(params.conversationId, 'conversationId');
  const offset = params.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('offset must be a nonnegative integer');
  }
  const query = new URLSearchParams({
    conversation_id: params.conversationId,
    ref: JSON.stringify(params.ref),
    offset: String(offset),
  });
  if (params.pageSize !== undefined) {
    if (!Number.isSafeInteger(params.pageSize) || params.pageSize <= 0) {
      throw new Error('pageSize must be a positive integer');
    }
    query.set('page_size', String(params.pageSize));
  }

  const response = await hostFetch(`/api/runner/sources?${query.toString()}`, {
    method: 'GET',
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const text = new TextDecoder('utf-8').decode(bytes);
  const rawNext = response.headers.get('X-BH-Next-Offset');
  const parsedNext = rawNext !== null && /^\d+$/.test(rawNext.trim()) ? Number(rawNext.trim()) : null;
  const rawComplete = response.headers.get('X-BH-Complete');

  return {
    bytes,
    text,
    mediaType: response.headers.get('Content-Type') ?? 'application/octet-stream',
    sha256: response.headers.get('X-BH-Source-SHA256'),
    offset,
    nextOffset: parsedNext,
    complete: rawComplete?.trim().toLowerCase() === 'true',
  };
}
