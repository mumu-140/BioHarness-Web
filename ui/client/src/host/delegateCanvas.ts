/** Read-only visual projection of the existing, owner-checked Web ledger.
 * No agent state machine, scientific edges, or inferred task completion.
 */
import type { InvocationItem } from './bioharness';

export interface CanvasDelegate {
  item: InvocationItem;
  task: string | null;
  latest: InvocationItem | null;
  elapsedSeconds: number | null;
}

export interface DelegateCanvasProjection {
  requestLevel: CanvasDelegate[];
  byStep: Map<string, CanvasDelegate[]>;
  count: number;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function stepIdOf(item: InvocationItem, requestId: string, version: number | undefined,
                  stepIds: ReadonlySet<string>): string | null {
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0) return null;
  const link = record(item.details?.step_link);
  if (!link || link.source !== 'science_now' || link.request_id !== requestId ||
      link.plan_version !== version || typeof link.step_id !== 'string' ||
      !stepIds.has(link.step_id)) return null;
  return link.step_id;
}

export function projectDelegateCanvas(
  items: InvocationItem[], requestId: string | null, version: number | undefined,
  stepIds: ReadonlySet<string>,
): DelegateCanvasProjection {
  const result: DelegateCanvasProjection = { requestLevel: [], byStep: new Map(), count: 0 };
  if (!requestId) return result;
  const rows = new Map(items.map((item) => [item.id, item]));
  const latestByChild = new Map<string, InvocationItem>();
  for (const item of items) {
    if (!item.parent_operation_id || (item.kind !== 'model' && item.kind !== 'tool')) continue;
    const child = rows.get(item.parent_operation_id);
    if (child?.kind !== 'subagent' || child.run_id !== item.run_id) continue;
    const previous = latestByChild.get(child.id);
    if (!previous || item.cursor > previous.cursor) latestByChild.set(child.id, item);
  }
  // Active and unresolved work first, then most recently recorded children.
  const priority = (item: InvocationItem) => item.state === 'STARTED' ? 0 : item.state === 'UNKNOWN' ? 1 : 2;
  const children = [...rows.values()].filter((item) => {
    if (item.kind !== 'subagent' || !item.parent_operation_id ||
        (typeof item.details?.request_id === 'string' && item.details.request_id !== requestId)) return false;
    const parent = rows.get(item.parent_operation_id);
    return !parent || (parent.kind === 'delegation' && parent.run_id === item.run_id &&
      (typeof parent.details?.request_id !== 'string' || parent.details.request_id === requestId));
  }).sort((a, b) => priority(a) - priority(b) || b.cursor - a.cursor);
  for (const item of children) {
    const input = record(item.input);
    const start = Date.parse(item.started_at);
    const end = item.ended_at ? Date.parse(item.ended_at) : NaN;
    const child = {
      item,
      task: typeof input?.task === 'string' && input.task.trim() ? input.task : null,
      latest: latestByChild.get(item.id) ?? null,
      elapsedSeconds: Number.isFinite(start) && Number.isFinite(end) && end >= start
        ? (end - start) / 1000 : null,
    };
    const parent = rows.get(item.parent_operation_id!);
    // Both the observed batch and child must carry the same trusted, current link.
    // A missing page, stale plan, mismatch or unknown version stays at Request level.
    const linked = stepIdOf(item, requestId, version, stepIds);
    const step = parent?.kind === 'delegation' && parent.run_id === item.run_id &&
      linked !== null && stepIdOf(parent, requestId, version, stepIds) === linked ? linked : null;
    if (step === null) result.requestLevel.push(child);
    else result.byStep.set(step, [...(result.byStep.get(step) ?? []), child]);
    result.count++;
  }
  return result;
}
