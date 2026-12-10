/** Read-only owner discovery and local UI-only device labels.
 *
 * Hub catalogue/status are read through W1 BFF. Never dispatch a module tool.
 * Device information here is manually declared presentation metadata, never a
 * network connection, monitoring claim, privileged resource registry or secret.
 */
import { ownerGet } from './projects';

export type ResourceTab = 'devices' | 'tools' | 'knowledge';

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
    return value.filter((row): row is DeviceLabel =>
      typeof row === 'object' && row != null &&
      typeof row.id === 'string' && typeof row.name === 'string' &&
      ['compute', 'storage', 'management', 'other'].includes(row.role) &&
      ['cpu', 'gpu', 'memory', 'note'].every((field) =>
        typeof (row as Record<string, unknown>)[field] === 'string'),
    ).slice(0, 100);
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
      const fields = schema && typeof schema === 'object' && schema.properties &&
        typeof schema.properties === 'object' ? Object.keys(schema.properties) : [];
      return {
        name: String(item.name),
        description: typeof item.description === 'string' ? item.description : '',
        fields,
      };
    });
}

export type HubCatalog = {
  data: { pages: unknown[] };
  observed_at: string;
};

export const fetchHubCatalogue = (workspace: string): Promise<HubCatalog> =>
  ownerGet<HubCatalog['data']>(`/api/modules/catalog?workspace=${encodeURIComponent(workspace)}`);

export const knowledgeTool = (name: string) =>
  /^(knowledge_|memory_)/.test(name);
