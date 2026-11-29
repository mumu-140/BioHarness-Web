/** Bounded read-only projection of recorded Web delegation events. */
import type { ConversationEvent } from './bioharness';

export function eventObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function string(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}
const key = (run: string, operation: string) => JSON.stringify([run, operation]);

export function delegationRowId(event: ConversationEvent): string | null {
  return event.type === 'operation.started' && event.data.kind === 'delegation' &&
    !!event.run_id && !!string(event.data.operation_id) &&
    typeof event.seq === 'number' && Number.isSafeInteger(event.seq)
    ? `bh-delegation-${event.seq}` : null;
}

/** Parent chat errors and model labels must never be derived from child calls. */
export function childModelKeys(events: ConversationEvent[]): Set<string> {
  const result = new Set<string>();
  for (const event of events) {
    const operation = string(event.data.operation_id);
    if (event.run_id && operation && event.data.kind === 'model' &&
        string(event.data.parent_operation_id)) {
      result.add(key(event.run_id, operation));
    }
  }
  return result;
}

export function isChildModelEvent(event: ConversationEvent, known: ReadonlySet<string>): boolean {
  const operation = string(event.data.operation_id);
  return !!(event.run_id && operation && known.has(key(event.run_id, operation)));
}

export interface DelegateBatchChild {
  operationId: string;
  task: string | null;
  state: string;
  model: string | null;
  startedAt: string | null;
  endedAt: string | null;
  reportedTokens: number | null;
  latest: string | null;
  candidateSummary: string | null;
}
export interface DelegateBatch {
  rowId: string;
  runId: string;
  operationId: string;
  state: string;
  startedAt: string | null;
  endedAt: string | null;
  children: DelegateBatchChild[];
}

export function observedDuration(start: string | null, end: string | null): number | null {
  const a = start ? Date.parse(start) : NaN;
  const b = end ? Date.parse(end) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 1000 : null;
}

function reportTokens(value: unknown): number | null {
  const usage = eventObject(value);
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 &&
    typeof output === 'number' && Number.isSafeInteger(output) && output >= 0
    ? input + output : null;
}

export function projectDelegateBatches(events: ConversationEvent[], conversationId: string,
  owner: { service: string; workspace: string; requestId: string | null }): Map<string, DelegateBatch> {
  const batches = new Map<string, DelegateBatch>();
  const byOperation = new Map<string, DelegateBatch>();
  const children = new Map<string, DelegateBatchChild>();
  const charged = new Set<string>();
  const seen = new Set<number>();
  const ordered = events.filter((event) => typeof event.seq === 'number' &&
    Number.isSafeInteger(event.seq) && (!event.conversation_id || event.conversation_id === conversationId))
    .slice().sort((a, b) => a.seq! - b.seq!);
  for (const event of ordered) {
    if (seen.has(event.seq!)) continue;
    seen.add(event.seq!);
    const run = event.run_id;
    const operation = string(event.data.operation_id);
    if (!run || !operation) continue;
    const id = key(run, operation);
    const parent = string(event.data.parent_operation_id);
    const parentKey = parent ? key(run, parent) : '';
    const started = event.type === 'operation.started';
    const finished = event.type === 'operation.finished';
    if (!started && !finished) continue;
    const state = started ? 'STARTED' : string(event.data.state) ?? 'UNKNOWN';
    if (event.data.kind === 'delegation') {
      const rowId = delegationRowId(event);
      if (rowId && !byOperation.has(id) &&
          (!owner.requestId || !event.data.request_id || event.data.request_id === owner.requestId)) {
        const batch: DelegateBatch = {
          rowId, runId: run, operationId: operation, state, startedAt: event.at ?? null,
          endedAt: null, children: [],
        };
        batches.set(rowId, batch);
        byOperation.set(id, batch);
      } else if (finished) {
        const batch = byOperation.get(id);
        if (batch) { batch.state = state; batch.endedAt = event.at ?? null; }
      }
      continue;
    }
    if (event.data.kind === 'subagent') {
      const batch = byOperation.get(parentKey);
      if (!batch || (owner.requestId && event.data.request_id && event.data.request_id !== owner.requestId)) continue;
      let child = children.get(id);
      if (started && !child) {
        child = { operationId: operation, task: string(eventObject(event.data.input)?.task),
          state, model: string(event.data.model), startedAt: event.at ?? null, endedAt: null,
          reportedTokens: null, latest: null, candidateSummary: null };
        children.set(id, child);
        batch.children.push(child);
      } else if (finished && child && batch.children.includes(child)) {
        child.state = state;
        child.endedAt = event.at ?? null;
        const output = eventObject(event.data.output);
        const manifest = eventObject(output?.report_artifact);
        const report = eventObject(output?.report);
        // The stored output is a candidate, never a validated scientific conclusion.
        if (state === 'SUCCEEDED' && manifest?.validation === 'schema_validated' &&
            manifest.service === owner.service && manifest.workspace === owner.workspace &&
            manifest.request_id === owner.requestId && manifest.conversation_id === conversationId &&
            manifest.run_id === run && manifest.operation_id === operation &&
            manifest.parent_operation_id === parent &&
            typeof manifest.sha256 === 'string' && /^[0-9a-f]{64}$/.test(manifest.sha256)) {
          child.candidateSummary = string(report?.summary);
        }
      }
      continue;
    }
    if (event.data.kind !== 'model' && event.data.kind !== 'tool') continue;
    const child = children.get(parentKey);
    if (!child) continue;
    const name = string(event.data.reported_model) ?? string(event.data.name) ?? String(event.data.kind);
    child.latest = `${name} · ${state}`;
    if (event.data.kind === 'model' && finished && !charged.has(id)) {
      charged.add(id);
      const tokens = reportTokens(event.data.usage);
      if (tokens !== null) child.reportedTokens = (child.reportedTokens ?? 0) + tokens;
    }
  }
  return batches;
}
