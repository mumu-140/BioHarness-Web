/**
 * Read-only owner discovery (W1 BFF) and manually declared UI-only device labels.
 * Device entries are local presentation labels, never live telemetry or credentials.
 */
import { HostHttpError, hostGetJson } from './http';
import { ownerGet, type OwnerAnswer } from './projects';

export type DeviceLabel = {
  id: string;
  name: string;
  role: 'compute' | 'storage' | 'management' | 'other';
  cpu: string;
  gpu: string;
  memory: string;
  note: string;
};

const REGISTRY_KEY = 'bioharness:ui-device-labels:v1';

export function readLocalDeviceLabels(): DeviceLabel[] {
  try {
    const raw = window.localStorage.getItem(REGISTRY_KEY);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (row): row is DeviceLabel =>
          typeof row === 'object' &&
          row != null &&
          typeof row.id === 'string' &&
          typeof row.name === 'string' &&
          ['compute', 'storage', 'management', 'other'].includes(row.role) &&
          ['cpu', 'gpu', 'memory', 'note'].every(
            (field) => typeof (row as Record<string, unknown>)[field] === 'string',
          ),
      )
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function saveLocalDeviceLabels(labels: DeviceLabel[]): boolean {
  try {
    window.localStorage.setItem(REGISTRY_KEY, JSON.stringify(labels));
    return true;
  } catch {
    return false;
  }
}

export type ToolSummary = {
  name: string;
  description: string;
  fields: string[];
};

export function toolSummaries(pages: unknown): ToolSummary[] {
  if (!Array.isArray(pages)) return [];
  const entries = pages.flatMap((page) => {
    if (!page || typeof page !== 'object') return [];
    const list = (page as { tools?: unknown }).tools;
    return Array.isArray(list) ? list : [];
  });
  return entries
    .filter((tool) => tool && typeof tool === 'object' && typeof tool.name === 'string')
    .map((tool) => {
      const item = tool as Record<string, unknown>;
      const schema = (item.inputSchema ?? item.input_schema) as Record<string, unknown> | undefined;
      const fields =
        schema &&
        typeof schema === 'object' &&
        schema.properties &&
        typeof schema.properties === 'object'
          ? Object.keys(schema.properties)
          : [];
      return {
        name: String(item.name),
        description: typeof item.description === 'string' ? item.description : '',
        fields,
      };
    });
}

export type HubCatalog = OwnerAnswer<{ pages: unknown[] }>;

export const fetchHubCatalogue = (workspace: string): Promise<HubCatalog> =>
  ownerGet<{ pages: unknown[] }>(`/api/modules/catalog?workspace=${encodeURIComponent(workspace)}`);

export const fetchHubStatus = (workspace: string): Promise<OwnerAnswer<Record<string, unknown>>> =>
  ownerGet<Record<string, unknown>>(`/api/modules/status?workspace=${encodeURIComponent(workspace)}`);

export const fetchHubCoreConfig = (
  workspace: string,
): Promise<OwnerAnswer<Record<string, unknown>>> =>
  ownerGet<Record<string, unknown>>(
    `/api/modules/core-config?workspace=${encodeURIComponent(workspace)}`,
  );

export interface UiPreferencesPublic {
  schema_version?: number;
  scan_roots?: string[];
  invalid_scan_roots?: { value?: unknown; reason?: string }[];
  source?: {
    owner?: string;
    kind?: string;
    configured?: boolean;
    present?: boolean;
  };
  configured?: boolean;
  [key: string]: unknown;
}

export const fetchUiPreferences = (): Promise<UiPreferencesPublic> =>
  hostGetJson<UiPreferencesPublic>('/api/ui-preferences');

export interface RunnerRouteSummary {
  name?: string;
  protocol?: string;
  model?: string;
}

export interface RunnerInfoData {
  version?: string;
  service?: string;
  transport?: string;
  routes?: RunnerRouteSummary[];
  tools?: {
    core?: string[];
    hub?: string;
    direct?: string;
  };
  capabilities?: Record<string, boolean>;
  organization?: Record<string, unknown>;
}

export type RunnerInfoAnswer = OwnerAnswer<RunnerInfoData>;

export const fetchRunnerInfo = (signal?: AbortSignal): Promise<RunnerInfoAnswer> =>
  ownerGet<RunnerInfoData>('/api/runner/info', signal);

export type OwnerHealthState = 'connected' | 'unconfigured' | 'degraded' | 'loading';

export function classifyOwnerError(err: unknown): 'unconfigured' | 'degraded' {
  if (err instanceof HostHttpError) {
    if (err.status === 503 || err.status === 404 || err.status === 501) {
      return 'unconfigured';
    }
    const payload = err.data as { detail?: { code?: string } } | null;
    const code = payload?.detail?.code ?? '';
    if (
      code === 'RUNNER_UNCONFIGURED' ||
      code === 'HUB_UNCONFIGURED' ||
      code === 'MANAGER_UNCONFIGURED'
    ) {
      return 'unconfigured';
    }
  }
  return 'degraded';
}

export interface WorkspaceConversationSummary {
  id: string;
  workspace: string;
  request_id: string | null;
  created_at: string;
  updated_at?: string | null;
  first_message?: string | null;
}

export const fetchWorkspaceConversations = (
  workspace: string,
): Promise<WorkspaceConversationSummary[]> =>
  hostGetJson<WorkspaceConversationSummary[]>(
    `/api/workspaces/${encodeURIComponent(workspace)}/conversations`,
  );

const REDACTED_HOST_PATH = '[已按 D-9 脱敏的宿主机路径]';
const ABSOLUTE_HOST_PATH_RE = /^(?:\/[^\s]+|file:\/\/[^\s]+|[A-Za-z]:[\\/][^\s]+)/;
const EMBEDDED_HOST_PATH_RE =
  /(^|[\s"'=(:])(?:\/(?!\/)[A-Za-z0-9_.~][^\s"'<>]*|[A-Za-z]:[\\/][^\s"'<>]+)|\bfile:\/+[^\s"'<>]+/g;
const HTTP_INTERFACE_RE = /^(?:GET|POST|PUT|PATCH|DELETE)\s+\//;
const D9_PRIVATE_KEYS = new Set(['release_root', 'argv', 'entrypoint', 'config_path']);

function sanitizeStringForBrowser(value: string, keyName?: string): string {
  const trimmed = value.trim();
  if (keyName === 'interface' && HTTP_INTERFACE_RE.test(trimmed)) {
    return value;
  }
  if (ABSOLUTE_HOST_PATH_RE.test(trimmed)) {
    return REDACTED_HOST_PATH;
  }
  return value.replace(EMBEDDED_HOST_PATH_RE, (_match, prefix: string | undefined) =>
    `${prefix ?? ''}${REDACTED_HOST_PATH}`,
  );
}

/**
 * Defense-in-depth D-9 browser projection guard:
 * never display raw absolute host paths in ordinary browser sessions.
 */
export function sanitizeBrowserDisplayData(value: unknown, keyName?: string): unknown {
  if (typeof value === 'string') {
    return sanitizeStringForBrowser(value, keyName);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeBrowserDisplayData(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (D9_PRIVATE_KEYS.has(k)) {
        out[k] = REDACTED_HOST_PATH;
        continue;
      }
      if (k === 'scan_roots' && Array.isArray(v)) {
        out.scan_root_count = v.length;
        continue;
      }
      if (k === 'invalid_scan_roots' && Array.isArray(v)) {
        out.invalid_scan_root_count = v.length;
        out.invalid_scan_root_reasons = v.map((entry) =>
          entry && typeof entry === 'object' && typeof (entry as { reason?: unknown }).reason === 'string'
            ? sanitizeStringForBrowser((entry as { reason: string }).reason)
            : 'invalid',
        );
        continue;
      }
      out[k] = sanitizeBrowserDisplayData(v, k);
    }
    return out;
  }
  return value;
}

export interface SafeUiPreferencesProjection {
  schema_version: number | null;
  configured: boolean;
  present: boolean;
  valid_scan_root_count: number;
  invalid_scan_root_count: number;
  invalid_reasons: string[];
  host_paths_redacted: true;
}

export function projectUiPreferencesSafe(
  prefs: UiPreferencesPublic | undefined,
): SafeUiPreferencesProjection {
  const validCount = Array.isArray(prefs?.scan_roots) ? prefs.scan_roots.length : 0;
  const invalidList = Array.isArray(prefs?.invalid_scan_roots) ? prefs.invalid_scan_roots : [];
  const invalidReasons = invalidList.map((item) =>
    item && typeof item === 'object' && typeof item.reason === 'string'
      ? sanitizeStringForBrowser(item.reason)
      : '配置无效',
  );
  return {
    schema_version: typeof prefs?.schema_version === 'number' ? prefs.schema_version : null,
    configured: Boolean(prefs?.source?.configured ?? prefs?.configured ?? false),
    present: Boolean(prefs?.source?.present ?? false),
    valid_scan_root_count: validCount,
    invalid_scan_root_count: invalidList.length,
    invalid_reasons: invalidReasons,
    host_paths_redacted: true,
  };
}
