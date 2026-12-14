/**
 * Optional Project display categories aligned with BioHarness-Projects `_display.py`.
 *
 * Strictly display-only grouping:
 * - Zero, one, or two levels (never a third level or cycle).
 * - Entry Cell is never classified.
 * - Only direct children of `entry_cell_id` may be assigned; their descendant subtree follows.
 * - Dissolving a category promotes child categories and direct assigned branches safely.
 * - Never modifies scientific parent edges, Intent, T3, workdir, or Core requests.
 */
import type { CellManifest } from './projects';

export interface DisplayCategory {
  category_id: string;
  name: string;
  parent_category_id: string | null;
}

export interface DisplayAssignment {
  cell_id: string;
  category_id: string;
}

export interface ProjectDisplayState {
  schema_version: 1;
  project_id: string;
  categories: DisplayCategory[];
  assignments: DisplayAssignment[];
}

const STORAGE_PREFIX = 'bioharness:project-display-v1:';

export function emptyProjectDisplay(projectId: string): ProjectDisplayState {
  return {
    schema_version: 1,
    project_id: projectId,
    categories: [],
    assignments: [],
  };
}

function normalizeCategoryName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('分类名称不能为空');
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error('分类名称不能包含控制字符');
  }
  return trimmed;
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cat-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function loadProjectDisplay(projectId: string): ProjectDisplayState {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
    if (!raw) return emptyProjectDisplay(projectId);
    const parsed = JSON.parse(raw) as Partial<ProjectDisplayState>;
    if (
      parsed.schema_version !== 1 ||
      parsed.project_id !== projectId ||
      !Array.isArray(parsed.categories) ||
      !Array.isArray(parsed.assignments)
    ) {
      return emptyProjectDisplay(projectId);
    }
    return {
      schema_version: 1,
      project_id: projectId,
      categories: parsed.categories,
      assignments: parsed.assignments,
    };
  } catch {
    return emptyProjectDisplay(projectId);
  }
}

export function saveProjectDisplay(state: ProjectDisplayState): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${state.project_id}`, JSON.stringify(state));
  } catch {
    // Ignore storage failures.
  }
}

export function createDisplayCategory(
  state: ProjectDisplayState,
  name: string,
  parentCategoryId: string | null = null,
): ProjectDisplayState {
  const cleanName = normalizeCategoryName(name);
  if (parentCategoryId !== null) {
    const parent = state.categories.find((c) => c.category_id === parentCategoryId);
    if (!parent) {
      throw new Error('父分类不存在');
    }
    if (parent.parent_category_id !== null) {
      throw new Error('展示分类最多支持两级');
    }
  }
  const next: DisplayCategory = {
    category_id: makeId(),
    name: cleanName,
    parent_category_id: parentCategoryId,
  };
  return {
    ...state,
    categories: [...state.categories, next],
  };
}

export function renameDisplayCategory(
  state: ProjectDisplayState,
  categoryId: string,
  name: string,
): ProjectDisplayState {
  const cleanName = normalizeCategoryName(name);
  return {
    ...state,
    categories: state.categories.map((c) =>
      c.category_id === categoryId ? { ...c, name: cleanName } : c,
    ),
  };
}

export function assignCellCategory(
  state: ProjectDisplayState,
  entryCellId: string,
  cells: CellManifest[],
  cellId: string,
  categoryId: string | null,
): ProjectDisplayState {
  const cell = cells.find((c) => c.cell_id === cellId);
  if (!cell || cell.cell_id === entryCellId || cell.parent_cell_id !== entryCellId) {
    throw new Error('仅入口分支的直接子分支可归入展示分类');
  }
  const rest = state.assignments.filter((a) => a.cell_id !== cellId);
  if (categoryId === null) {
    return { ...state, assignments: rest };
  }
  if (!state.categories.some((c) => c.category_id === categoryId)) {
    throw new Error('目标分类不存在');
  }
  return {
    ...state,
    assignments: [...rest, { cell_id: cellId, category_id: categoryId }],
  };
}

export function dissolveDisplayCategory(
  state: ProjectDisplayState,
  categoryId: string,
): ProjectDisplayState {
  const target = state.categories.find((c) => c.category_id === categoryId);
  if (!target) return state;

  const promoted = state.categories
    .filter((c) => c.parent_category_id === categoryId)
    .map((c) => ({ ...c, parent_category_id: target.parent_category_id }));

  const categories: DisplayCategory[] = [];
  for (const c of state.categories) {
    if (c.category_id === categoryId) {
      categories.push(...promoted);
    } else if (c.parent_category_id !== categoryId) {
      categories.push(c);
    }
  }

  const assignments: DisplayAssignment[] = [];
  for (const a of state.assignments) {
    if (a.category_id !== categoryId) {
      assignments.push(a);
    } else if (target.parent_category_id !== null) {
      assignments.push({ ...a, category_id: target.parent_category_id });
    }
  }

  return { ...state, categories, assignments };
}
