/** Tab-local UI preference only. Uses React Flow's native viewport contract. */
import type { Viewport } from '@xyflow/react';
import type { PlanStep } from './bioharness';

export function canvasViewportKey(service: string | null, workspace: string | null,
  requestId: string | null, conversationId: string | null, version: number | undefined,
  steps: PlanStep[]): string | null {
  if (!service || !workspace || !requestId) return null;
  return JSON.stringify([service, workspace, requestId, conversationId, version ?? null,
    steps.map((step) => [step.id, step.depends_on ?? []])]);
}

// A bounded in-memory cache survives route remounts, not browser reload.
const viewports = new Map<string, Viewport>();
const MAX_VIEWPORTS = 32;

export function readCanvasViewport(key: string | null): Viewport | undefined {
  const value = key ? viewports.get(key) : undefined;
  return value ? { ...value } : undefined;
}

export function rememberCanvasViewport(key: string | null, value: Viewport): void {
  if (!key || !Number.isFinite(value.x) || !Number.isFinite(value.y) ||
      !Number.isFinite(value.zoom) || value.zoom <= 0) return;
  viewports.delete(key);
  viewports.set(key, { x: value.x, y: value.y, zoom: value.zoom });
  if (viewports.size > MAX_VIEWPORTS) viewports.delete(viewports.keys().next().value!);
}
