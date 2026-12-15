/**
 * Public W1 Projects BFF read adapters.
 * Presentation-only: never opens Projects' store or infers reference edges (G42).
 */
import { HostHttpError, hostFetch } from './http';
import type { DisplayCategory, ProjectDisplayState } from './categories';

export type OwnerAnswer<T> = {
  data: T;
  source: { owner: string; interface: string };
  observed_at: string;
  content_sha256?: string;
  projection?: { kind: string };
};

export interface ProjectManifest {
  schema_version: number;
  project_id: string;
  name: string;
  entry_cell_id: string;
  workspace_root: string;
}

export interface CellIntent {
  question: string;
  purpose: string;
  scope: string;
  expected_delivery?: string | null;
}

export interface RecordRef {
  cell_id: string;
  record_id: string;
  sha256: string;
}

export interface CellManifest {
  schema_version?: number;
  cell_id: string;
  project_id: string;
  name: string;
  parent_cell_id: string | null;
  intent: CellIntent;
  workdir: string | null;
  capability_refs: unknown[];
  request_ids: string[];
  session_refs: unknown[];
  record_refs: RecordRef[];
  last_handoff: RecordRef | null;
}

export interface ProjectGraph {
  nodes: CellManifest[];
  edges: { src: string; dst: string; kind: string; source_field?: string }[];
  entry_cell_id: string;
  unavailable: { part: string; gap: string; owner: string; reason: string }[];
}

export interface CellEntry {
  project: ProjectManifest;
  cell: CellManifest;
  workdir: string;
  handoff_text: string | null;
  damaged_records: unknown[];
  warnings: unknown[];
}

export interface ProjectSummary {
  root: string;
  manifest?: ProjectManifest;
  unavailable?: string;
}

export interface ProjectDiscovery {
  projects: ProjectSummary[];
  scanErrors: string[];
  observedAt: string;
}

export const projectQueries = {
  discovery: ['bh-projects', 'discovery'] as const,
  graph: (root: string) => ['bh-projects', 'graph', root] as const,
  display: (root: string) => ['bh-projects', 'display', root] as const,
  enter: (root: string, cellId: string) => ['bh-projects', 'enter', root, cellId] as const,
  record: (root: string, ref: RecordRef) =>
    ['bh-projects', 'record', root, ref.cell_id, ref.record_id, ref.sha256] as const,
  requestNow: (root: string, requestId: string) =>
    ['bh-core', 'now', root, requestId] as const,
};

export interface CoreRequestNowAnswer {
  source: { owner: string; interface: string };
  root: string;
  request_id: string;
  owner_cell_id: string;
  observed_at: string;
  ok: boolean;
  data: Record<string, unknown> | null;
  error: { origin: string; owner: unknown } | null;
  content_sha256: string;
}

export async function ownerGet<T>(url: string, signal?: AbortSignal): Promise<OwnerAnswer<T>> {
  const response = await hostFetch(url, { method: 'GET', signal });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }
  return (await response.json()) as OwnerAnswer<T>;
}

export async function ownerMutate<T>(
  url: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<OwnerAnswer<T>> {
  const response = await hostFetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }
  return (await response.json()) as OwnerAnswer<T>;
}

export function extractOwnerErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof HostHttpError) {
    const payload = err.data as {
      detail?: { message?: string; owner?: { message?: string } };
    } | null;
    const ownerMsg = payload?.detail?.owner?.message;
    if (typeof ownerMsg === 'string' && ownerMsg.trim()) return ownerMsg;
    const detailMsg = payload?.detail?.message;
    if (typeof detailMsg === 'string' && detailMsg.trim()) return detailMsg;
    return `${fallback}（HTTP ${err.status}）`;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function makeClientOpId(): string | undefined {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return undefined;
}

export const ownerProjectPath = (root: string, suffix: string): string =>
  `/api/projects/${encodeURIComponent(root)}/${suffix}`;

export async function discoverProjects(): Promise<ProjectDiscovery> {
  const reply = await ownerGet<{
    projects: { root: string; store: string }[];
    scan_errors: Record<string, unknown>;
  }>('/api/projects');
  const projects = await Promise.all(
    reply.data.projects.map(async (p): Promise<ProjectSummary> => {
      try {
        const result = await ownerGet<ProjectManifest>(ownerProjectPath(p.root, 'manifest'));
        return { root: p.root, manifest: result.data };
      } catch (error) {
        return {
          root: p.root,
          unavailable: error instanceof HostHttpError ? `HTTP ${error.status}` : 'UNAVAILABLE',
        };
      }
    }),
  );
  return {
    projects,
    scanErrors: Object.keys(reply.data.scan_errors ?? {}),
    observedAt: reply.observed_at,
  };
}

export function resolveProject(
  discovery: ProjectDiscovery,
  projectId: string,
): ProjectSummary | null {
  const matches = discovery.projects.filter((p) => p.manifest?.project_id === projectId);
  if (matches.length > 1) {
    throw new Error('AMBIGUOUS_PROJECT_ID');
  }
  return matches[0] ?? null;
}

export const readProjectGraph = (root: string): Promise<OwnerAnswer<ProjectGraph>> =>
  ownerGet(ownerProjectPath(root, 'graph'));

export const readProjectDisplay = (
  root: string,
  signal?: AbortSignal,
): Promise<OwnerAnswer<ProjectDisplayState>> =>
  ownerGet(ownerProjectPath(root, 'display'), signal);

export const createProjectCategory = (
  root: string,
  name: string,
  parentCategoryId: string | null = null,
  opId = makeClientOpId(),
): Promise<OwnerAnswer<DisplayCategory>> =>
  ownerMutate(ownerProjectPath(root, 'display/categories'), 'POST', {
    name,
    parent_category_id: parentCategoryId,
    ...(opId ? { op_id: opId } : {}),
  });

export const renameProjectCategory = (
  root: string,
  categoryId: string,
  name: string,
  opId = makeClientOpId(),
): Promise<OwnerAnswer<DisplayCategory>> =>
  ownerMutate(
    ownerProjectPath(root, `display/categories/${encodeURIComponent(categoryId)}`),
    'PATCH',
    {
      name,
      ...(opId ? { op_id: opId } : {}),
    },
  );

export const dissolveProjectCategory = (
  root: string,
  categoryId: string,
  opId = makeClientOpId(),
): Promise<OwnerAnswer<{ category_id: string; dissolved: boolean }>> =>
  ownerMutate(
    `${ownerProjectPath(root, `display/categories/${encodeURIComponent(categoryId)}`)}${opId ? `?op_id=${encodeURIComponent(opId)}` : ''}`,
    'DELETE',
  );

export const assignProjectCellCategory = (
  root: string,
  cellId: string,
  categoryId: string | null,
  opId = makeClientOpId(),
): Promise<OwnerAnswer<{ cell_id: string; category_id: string | null }>> =>
  ownerMutate(
    ownerProjectPath(root, `display/cells/${encodeURIComponent(cellId)}/category`),
    'PUT',
    {
      category_id: categoryId,
      ...(opId ? { op_id: opId } : {}),
    },
  );

export const readCoreRequestNow = async (
  root: string,
  requestId: string,
  signal?: AbortSignal,
): Promise<CoreRequestNowAnswer> => {
  const url = `/api/requests/${encodeURIComponent(requestId)}?root=${encodeURIComponent(root)}`;
  const response = await hostFetch(url, { method: 'GET', signal });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new HostHttpError(response.status, payload);
  }
  return (await response.json()) as CoreRequestNowAnswer;
};

export const readCellEntry = (root: string, cellId: string): Promise<OwnerAnswer<CellEntry>> =>
  ownerGet(ownerProjectPath(root, `cells/${encodeURIComponent(cellId)}/enter`));

export const readRecord = (
  root: string,
  ref: RecordRef,
): Promise<OwnerAnswer<{ ref: RecordRef; text: string }>> =>
  ownerGet(
    `${ownerProjectPath(root, `records/${encodeURIComponent(ref.cell_id)}/${encodeURIComponent(ref.record_id)}`)}?sha256=${encodeURIComponent(ref.sha256)}`,
  );

export const projectHref = (projectId: string, cellId?: string): string =>
  `/p/${encodeURIComponent(projectId)}${cellId ? `?cell=${encodeURIComponent(cellId)}` : ''}`;

export const cellChildren = (nodes: CellManifest[], parent: string | null): CellManifest[] =>
  nodes.filter((cell) => cell.parent_cell_id === parent);

const PROJECT_PALETTE = ['#0f7b6c', '#2383e2', '#b45309', '#6940a5', '#0e7490', '#c2410c'];

export function projectColor(projectId: string): string {
  let hash = 0;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = (hash * 31 + projectId.charCodeAt(i)) >>> 0;
  }
  return PROJECT_PALETTE[hash % PROJECT_PALETTE.length];
}
