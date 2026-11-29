import type { InvocationItem } from './bioharness';

export interface ExecutionRow {
  item: InvocationItem;
  depth: number;
  contextOnly: boolean;
  hasChildren: boolean;
  parentUnavailable: boolean;
}
export const operationKey = (item: Pick<InvocationItem, 'run_id' | 'id'>) =>
  JSON.stringify([item.run_id, item.id]);

/** Same-run observed links only. Missing pages and cycles never create synthetic roots. */
export function projectExecutionHierarchy(
  loaded: InvocationItem[], matches: (item: InvocationItem) => boolean,
  batchKey: string, collapsed: ReadonlySet<string>, filtering: boolean,
): { rows: ExecutionRow[]; matched: number } {
  const items = new Map(loaded.map((item) => [operationKey(item), item]));
  const parent = new Map<string, string>();
  for (const [id, item] of items) {
    const p = item.parent_operation_id ? JSON.stringify([item.run_id, item.parent_operation_id]) : null;
    if (p && p !== id && items.has(p)) parent.set(id, p);
  }
  // Reject all links of a cyclic chain, rather than choosing an invented hierarchy.
  for (const id of items.keys()) {
    const path = new Set<string>();
    let cursor: string | undefined = id;
    while (cursor) {
      if (path.has(cursor)) { for (const k of path) parent.delete(k); break; }
      path.add(cursor);
      cursor = parent.get(cursor);
    }
  }
  const matching = new Set<string>();
  const visible = new Set<string>();
  for (const [id, item] of items) {
    let inBatch = !batchKey;
    let cursor: string | undefined = id;
    while (cursor && !inBatch) {
      if (cursor === batchKey && items.get(cursor)?.kind === 'delegation') inBatch = true;
      cursor = parent.get(cursor);
    }
    if (!inBatch || !matches(item)) continue;
    matching.add(id);
    cursor = id;
    while (cursor) {
      visible.add(cursor);
      cursor = parent.get(cursor);
    }
  }
  const childKeys = new Map<string, string[]>();
  const roots: string[] = [];
  for (const id of visible) {
    const p = parent.get(id);
    if (!p || !visible.has(p)) roots.push(id);
    else childKeys.set(p, [...(childKeys.get(p) ?? []), id]);
  }
  const order = (a: string, b: string) => items.get(b)!.cursor - items.get(a)!.cursor;
  const rows: ExecutionRow[] = [];
  const visit = (id: string, depth: number) => {
    const item = items.get(id)!;
    const children = (childKeys.get(id) ?? []).sort(order);
    rows.push({ item, depth, contextOnly: !matching.has(id), hasChildren: children.length > 0,
      parentUnavailable: !!item.parent_operation_id && !parent.has(id) });
    if (!filtering && collapsed.has(id)) return;
    children.forEach((child) => visit(child, depth + 1));
  };
  roots.sort(order).forEach((id) => visit(id, 0));
  return { rows, matched: matching.size };
}
