/**
 * Left Workspace Sidebar:
 * - Workspace header with search / Radix Popover filter / quick create / Tooltip hints
 * - Projects -> Fixed Entry -> Optional 0/1/2-level pure display Categories -> Cell subtree
 * - Unified hover quick actions + Radix DropdownMenu (...)
 * - W2.1 read-only Sessions list area: fetches `/api/workspaces/{workspace}/conversations`
 *   only when `runtimeEnabled === true` and `workspaceName` exists; keeps honest empty state
 *   (`bh-chat-runner-unavailable`) when runtime is disabled, never fabricating conversations.
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  ListFilter,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  Tooltip,
} from '~/components/ui/primitives';
import type { DisplayCategory, ProjectDisplayState } from '~/lib/categories';
import { cn } from '~/lib/cn';
import {
  projectColor,
  type CellManifest,
  type ProjectDiscovery,
  type ProjectGraph,
  type ProjectSummary,
} from '~/lib/projects';
import { fetchWorkspaceConversations, type OwnerHealthState } from '~/lib/resourcePanel';

type ProjectFilterMode = 'all' | 'active' | 'available';
type CellFilterMode = 'all' | 'with-requests' | 'unclassified';

export interface WorkspaceSidebarProps {
  discovery: ProjectDiscovery | undefined;
  activeProjectId: string | null;
  activeGraph: ProjectGraph | undefined;
  activeCellId: string | null;
  selectedCategoryId: string | null;
  display: ProjectDisplayState;
  displaySource?: 'owner' | 'local-fallback';
  workspaceName?: string | null;
  runtimeEnabled?: boolean;
  runnerState?: OwnerHealthState;
  activeConversationId?: string | null;
  onSelectProject: (project: ProjectSummary) => void;
  onSelectCell: (projectId: string, cellId: string) => void;
  onSelectCategory: (categoryId: string) => void;
  onSelectConversation?: (conversationId: string) => void;
  onCreateCategory: (parentCategoryId: string | null) => void;
  onRenameCategory: (category: DisplayCategory) => void;
  onDissolveCategory: (categoryId: string) => void;
  onAssignCellModal: (cell: CellManifest) => void;
  onOpenSettings: () => void;
}

export default function WorkspaceSidebar({
  discovery,
  activeProjectId,
  activeGraph,
  activeCellId,
  selectedCategoryId,
  display,
  displaySource = 'owner',
  workspaceName = null,
  runtimeEnabled = false,
  runnerState = 'unconfigured',
  activeConversationId = null,
  onSelectProject,
  onSelectCell,
  onSelectCategory,
  onSelectConversation,
  onCreateCategory,
  onRenameCategory,
  onDissolveCategory,
  onAssignCellModal,
  onOpenSettings,
}: WorkspaceSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<ProjectFilterMode>('all');
  const [cellFilter, setCellFilter] = useState<CellFilterMode>('all');
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({});
  const [expandedCells, setExpandedCells] = useState<Record<string, boolean>>({});

  const q = query.trim().toLowerCase();
  const projects = discovery?.projects ?? [];
  const hasStructuredFilter = projectFilter !== 'all' || cellFilter !== 'all';
  const hasAnyFilter = hasStructuredFilter || q.length > 0;

  const canReadConversations = runtimeEnabled === true && Boolean(workspaceName);
  const conversationsQuery = useQuery({
    queryKey: ['bh-workspace-conversations', workspaceName ?? ''],
    queryFn: () => fetchWorkspaceConversations(workspaceName!),
    enabled: canReadConversations,
  });

  const filteredConversations = useMemo(() => {
    const items = Array.isArray(conversationsQuery.data) ? conversationsQuery.data : [];
    return items
      .filter((convo) => {
        if (!q) return true;
        const title = (convo.first_message ?? convo.id).toLowerCase();
        const reqId = (convo.request_id ?? '').toLowerCase();
        return title.includes(q) || reqId.includes(q);
      })
      .sort((a, b) =>
        (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? ''),
      );
  }, [conversationsQuery.data, q]);

  const assignmentMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of display.assignments) {
      map.set(a.cell_id, a.category_id);
    }
    return map;
  }, [display.assignments]);

  function resetAllFilters() {
    setProjectFilter('all');
    setCellFilter('all');
    setQuery('');
  }

  function cellMatchesSelf(cell: CellManifest, entryId: string): boolean {
    const queryOk =
      !q ||
      cell.name.toLowerCase().includes(q) ||
      (cell.intent?.question ?? '').toLowerCase().includes(q);
    if (!queryOk) return false;
    if (cellFilter === 'with-requests') {
      return cell.request_ids.length > 0;
    }
    if (cellFilter === 'unclassified') {
      return !(cell.parent_cell_id === entryId && assignmentMap.has(cell.cell_id));
    }
    return true;
  }

  function cellSubtreeMatches(
    cell: CellManifest,
    allCells: CellManifest[],
    entryId: string,
    visited = new Set<string>(),
  ): boolean {
    if (visited.has(cell.cell_id)) return false;
    visited.add(cell.cell_id);
    if (cellMatchesSelf(cell, entryId)) return true;
    const children = allCells.filter((c) => c.parent_cell_id === cell.cell_id);
    return children.some((ch) => cellSubtreeMatches(ch, allCells, entryId, visited));
  }

  const visibleProjects = useMemo(() => {
    return projects.filter((project) => {
      if (projectFilter === 'available' && !project.manifest) return false;
      if (projectFilter === 'active' && activeProjectId) {
        if (project.manifest?.project_id !== activeProjectId) return false;
      }
      if (!q) return true;
      if (!project.manifest) return false;
      if (
        project.manifest.name.toLowerCase().includes(q) ||
        project.manifest.project_id.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (project.manifest.project_id === activeProjectId && activeGraph) {
        return (
          activeGraph.nodes.some(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              (c.intent?.question ?? '').toLowerCase().includes(q),
          ) || display.categories.some((cat) => cat.name.toLowerCase().includes(q))
        );
      }
      return false;
    });
  }, [projects, projectFilter, activeProjectId, q, activeGraph, display.categories]);

  function renderCellSubtree(
    projectId: string,
    cell: CellManifest,
    allCells: CellManifest[],
    entryId: string,
    depth: number,
  ): React.ReactNode {
    if (!cellSubtreeMatches(cell, allCells, entryId)) return null;

    const children = allCells.filter((c) => c.parent_cell_id === cell.cell_id);
    const isOpen = expandedCells[cell.cell_id] !== false;
    const isSelected = !selectedCategoryId && activeCellId === cell.cell_id;
    const isDirectChildOfEntry = cell.parent_cell_id === entryId;

    return (
      <div key={cell.cell_id}>
        <div
          className={cn(
            'group flex items-center gap-1.5 rounded-[6px] py-1.5 pr-1.5 text-[13.5px] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]',
            isSelected && 'bg-[var(--bh-bg-active)] font-semibold',
          )}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
        >
          {children.length > 0 ? (
            <Tooltip content={isOpen ? '折叠子分支' : '展开子分支'} side="right">
              <button
                type="button"
                aria-label={isOpen ? '折叠子分支' : '展开子分支'}
                onClick={() =>
                  setExpandedCells((prev) => ({ ...prev, [cell.cell_id]: !isOpen }))
                }
                className="grid h-4 w-4 shrink-0 place-items-center text-[var(--bh-text-muted)]"
              >
                {isOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            </Tooltip>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <button
            type="button"
            data-testid={`bh-tree-cell-${cell.cell_id}`}
            onClick={() => onSelectCell(projectId, cell.cell_id)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--bh-accent)]" />
            <span className="truncate">{cell.name}</span>
          </button>

          {cell.request_ids.length > 0 && (
            <span className="rounded bg-[var(--bh-bg-hover)] px-1.5 text-[11.5px] text-[var(--bh-text-muted)] group-hover:hidden">
              {cell.request_ids.length}
            </span>
          )}

          <div className="hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
            <DropdownMenu>
              <Tooltip content="分支操作" side="top">
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`更多操作 ${cell.name}`}>
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent>
                {isDirectChildOfEntry && (
                  <DropdownMenuItem onSelect={() => onAssignCellModal(cell)}>
                    归入 / 移出展示分类
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() => {
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(cell.cell_id).catch(() => undefined);
                    }
                  }}
                >
                  复制分支 ID
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {children.length > 0 &&
          isOpen &&
          children.map((ch) => renderCellSubtree(projectId, ch, allCells, entryId, depth + 1))}
      </div>
    );
  }

  function categoryHasVisibleContent(
    cat: DisplayCategory,
    allCells: CellManifest[],
    entryId: string,
  ): boolean {
    if (cellFilter === 'unclassified') return false;
    const subCats = display.categories.filter((c) => c.parent_category_id === cat.category_id);
    const members = allCells.filter(
      (c) => c.parent_cell_id === entryId && assignmentMap.get(c.cell_id) === cat.category_id,
    );
    const membersMatch = members.some((m) => cellSubtreeMatches(m, allCells, entryId));
    const subCatsMatch = subCats.some((sc) => categoryHasVisibleContent(sc, allCells, entryId));
    if (cellFilter === 'with-requests') {
      return membersMatch || subCatsMatch;
    }
    if (q) {
      return cat.name.toLowerCase().includes(q) || membersMatch || subCatsMatch;
    }
    return true;
  }

  function renderCategory(
    projectId: string,
    cat: DisplayCategory,
    allCells: CellManifest[],
    entryId: string,
    level: 1 | 2,
  ): React.ReactNode {
    if (!categoryHasVisibleContent(cat, allCells, entryId)) return null;

    const subCats = display.categories.filter((c) => c.parent_category_id === cat.category_id);
    const members = allCells.filter(
      (c) => c.parent_cell_id === entryId && assignmentMap.get(c.cell_id) === cat.category_id,
    );
    const isOpen = expandedCats[cat.category_id] !== false;
    const isSelected = selectedCategoryId === cat.category_id;

    return (
      <div key={cat.category_id}>
        <div
          className={cn(
            'group flex items-center gap-1.5 rounded-[6px] py-1.5 pr-1.5 text-[13.5px] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]',
            isSelected && 'bg-[var(--bh-bg-active)] font-semibold',
          )}
          style={{ paddingLeft: `${8 + level * 14}px` }}
        >
          <Tooltip content={isOpen ? '折叠分类' : '展开分类'} side="right">
            <button
              type="button"
              aria-label={isOpen ? '折叠分类' : '展开分类'}
              onClick={() =>
                setExpandedCats((prev) => ({ ...prev, [cat.category_id]: !isOpen }))
              }
              className="grid h-4 w-4 shrink-0 place-items-center text-[var(--bh-text-muted)]"
            >
              {isOpen ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          </Tooltip>

          <button
            type="button"
            data-testid={`bh-tree-category-${cat.category_id}`}
            onClick={() => onSelectCategory(cat.category_id)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--bh-text-secondary)]" />
            <span className="truncate">{cat.name}</span>
          </button>

          <span className="text-[11.5px] text-[var(--bh-text-muted)] group-hover:hidden">
            {members.length + subCats.length}
          </span>

          <div className="hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
            {level === 1 && (
              <Tooltip content="新建二级分类" side="top">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`在 ${cat.name} 下新建二级分类`}
                  onClick={() => onCreateCategory(cat.category_id)}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </Tooltip>
            )}
            <DropdownMenu>
              <Tooltip content="分类操作" side="top">
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`分类操作 ${cat.name}`}>
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => onRenameCategory(cat)}>
                  重命名分类
                </DropdownMenuItem>
                {level === 1 && (
                  <DropdownMenuItem onSelect={() => onCreateCategory(cat.category_id)}>
                    新建二级分类
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem danger onSelect={() => onDissolveCategory(cat.category_id)}>
                  解散分类（成员安全上浮）
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isOpen && (
          <div>
            {subCats.map((sc) => renderCategory(projectId, sc, allCells, entryId, 2))}
            {members.map((m) =>
              renderCellSubtree(projectId, m, allCells, entryId, level + 1),
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <aside
      data-testid="bh-project-tree"
      className="flex h-full flex-col overflow-hidden border-r border-[var(--bh-border)] bg-[var(--bh-bg-app)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--bh-border)] px-3 py-2">
        <span className="text-[13px] font-semibold text-[var(--bh-text-secondary)]">工作区</span>
        <div className="flex items-center gap-0.5">
          <Tooltip content="搜索项目与研究分支" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="搜索项目与研究分支"
              onClick={() => setSearchOpen((prev) => !prev)}
            >
              <Search className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>

          <Popover>
            <Tooltip content="筛选项目与分支" side="bottom">
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  data-testid="bh-sidebar-filter-trigger"
                  aria-label="筛选项目与分支"
                  className={cn(
                    'relative',
                    hasStructuredFilter && 'bg-[var(--bh-accent-soft)] text-[var(--bh-accent)]',
                  )}
                >
                  <ListFilter className="h-3.5 w-3.5" />
                  {hasStructuredFilter && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--bh-accent)]"
                    />
                  )}
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent align="end" className="w-64 p-3">
              <div data-testid="bh-sidebar-filter-popover" className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--bh-text-primary)]">
                    项目与分支筛选
                  </span>
                  {hasAnyFilter && (
                    <button
                      type="button"
                      data-testid="bh-sidebar-filter-reset"
                      onClick={resetAllFilters}
                      className="text-[11.5px] text-[var(--bh-accent)] hover:underline"
                    >
                      重置
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[var(--bh-text-muted)]">
                    项目范围
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['all', '全部'],
                        ['active', '当前'],
                        ['available', '仅可用'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        data-testid={`bh-filter-project-${value}`}
                        aria-pressed={projectFilter === value}
                        disabled={value === 'active' && !activeProjectId}
                        onClick={() => setProjectFilter(value)}
                        className={cn(
                          'rounded-[6px] border px-2 py-1 text-[12px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40',
                          projectFilter === value
                            ? 'border-[var(--bh-accent)] bg-[var(--bh-accent-soft)] font-medium text-[var(--bh-accent)]'
                            : 'border-[var(--bh-border)] text-[var(--bh-text-secondary)] hover:bg-[var(--bh-bg-hover)]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[var(--bh-text-muted)]">
                    研究分支
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['all', '全部'],
                        ['with-requests', '含任务'],
                        ['unclassified', '未归类'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        data-testid={`bh-filter-cell-${value}`}
                        aria-pressed={cellFilter === value}
                        onClick={() => setCellFilter(value)}
                        className={cn(
                          'rounded-[6px] border px-2 py-1 text-[12px] transition-colors duration-150',
                          cellFilter === value
                            ? 'border-[var(--bh-accent)] bg-[var(--bh-accent-soft)] font-medium text-[var(--bh-accent)]'
                            : 'border-[var(--bh-border)] text-[var(--bh-text-secondary)] hover:bg-[var(--bh-bg-hover)]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <Tooltip content="新建展示分类" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="新建展示分类"
              disabled={!activeProjectId}
              onClick={() => onCreateCategory(null)}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>

          <Tooltip content="打开设置中心" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="打开设置中心"
              onClick={onOpenSettings}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
        </div>
      </div>

      {searchOpen && (
        <div className="border-b border-[var(--bh-border)] px-3 py-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="过滤项目、研究分支或会话…"
            aria-label="过滤项目或研究分支"
          />
        </div>
      )}

      {hasStructuredFilter && (
        <div
          data-testid="bh-sidebar-active-filters"
          className="flex items-center justify-between gap-2 border-b border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-3 py-1.5 text-[11.5px] text-[var(--bh-text-secondary)]"
        >
          <span className="truncate">
            筛选：
            {projectFilter === 'active'
              ? '当前项目'
              : projectFilter === 'available'
                ? '仅可用项目'
                : '全部项目'}
            {' · '}
            {cellFilter === 'with-requests'
              ? '含任务分支'
              : cellFilter === 'unclassified'
                ? '未归类分支'
                : '全部分支'}
          </span>
          <Tooltip content="清除筛选条件" side="bottom">
            <button
              type="button"
              aria-label="清除筛选条件"
              onClick={resetAllFilters}
              className="grid h-4 w-4 shrink-0 place-items-center rounded text-[var(--bh-text-muted)] hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>
      )}

      <div className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3">
        <div>
          <div className="mb-1.5 flex items-center justify-between px-1.5 text-[12.5px] font-semibold text-[var(--bh-text-secondary)]">
            <span>科研项目</span>
            <span className="text-[11.5px] font-normal text-[var(--bh-text-muted)]">
              {visibleProjects.length}
            </span>
          </div>

          {projects.length === 0 ? (
            <p className="px-2 py-1 text-[12.5px] text-[var(--bh-text-muted)]">
              暂无已发现项目，请在设置中心核查扫描目录。
            </p>
          ) : visibleProjects.length === 0 ? (
            <div className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2.5 py-2 text-[12px] text-[var(--bh-text-muted)]">
              无匹配的项目或分支。
            </div>
          ) : (
            <div className="space-y-1">
              {visibleProjects.map((project) => {
                const manifest = project.manifest;
                if (!manifest) {
                  return (
                    <div
                      key={project.root}
                      data-testid="bh-tree-project-unavailable"
                      className="rounded-[6px] px-2 py-1.5 text-[12.5px] text-[var(--bh-text-muted)]"
                    >
                      不可用项目（{project.unavailable}）
                    </div>
                  );
                }
                const isCur = manifest.project_id === activeProjectId;
                const nodes = isCur && activeGraph ? activeGraph.nodes : [];
                const entry = nodes.find((c) => c.cell_id === manifest.entry_cell_id);
                const showEntry =
                  Boolean(entry) &&
                  (cellFilter !== 'with-requests' || (entry?.request_ids.length ?? 0) > 0) &&
                  (!q ||
                    entry!.name.toLowerCase().includes(q) ||
                    (entry!.intent?.question ?? '').toLowerCase().includes(q) ||
                    manifest.name.toLowerCase().includes(q));
                const topCategories =
                  isCur && cellFilter !== 'unclassified'
                    ? display.categories.filter((c) => c.parent_category_id === null)
                    : [];
                const unclassified = isCur
                  ? nodes.filter(
                      (c) =>
                        c.parent_cell_id === manifest.entry_cell_id &&
                        !assignmentMap.has(c.cell_id),
                    )
                  : [];

                return (
                  <div key={manifest.project_id} data-testid={`bh-tree-project-${manifest.project_id}`}>
                    <div
                      className={cn(
                        'group flex items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[13.5px] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]',
                        isCur && 'bg-[var(--bh-bg-active)]/60 font-medium',
                      )}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: projectColor(manifest.project_id) }}
                      />
                      <button
                        type="button"
                        onClick={() => onSelectProject(project)}
                        className="min-w-0 flex-1 truncate text-left"
                      >
                        {manifest.name}
                      </button>
                      {isCur && (
                        <DropdownMenu>
                          <Tooltip content="项目操作" side="top">
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                                aria-label={`项目操作 ${manifest.name}`}
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                          </Tooltip>
                          <DropdownMenuContent>
                            <DropdownMenuItem onSelect={() => onCreateCategory(null)}>
                              新建一级展示分类
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>

                    {isCur && activeGraph && (
                      <div className="mt-0.5 space-y-0.5">
                        {entry && showEntry && (
                          <button
                            type="button"
                            data-testid={`bh-tree-cell-${entry.cell_id}`}
                            onClick={() => onSelectCell(manifest.project_id, entry.cell_id)}
                            className={cn(
                              'flex w-full items-center gap-1.5 rounded-[6px] py-1.5 pl-6 pr-2 text-left text-[13px] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]',
                              !selectedCategoryId &&
                                activeCellId === entry.cell_id &&
                                'bg-[var(--bh-bg-active)] font-semibold',
                            )}
                          >
                            <span className="text-[var(--bh-text-muted)]">◎</span>
                            <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                            <span className="text-[11px] text-[var(--bh-text-muted)]">入口</span>
                          </button>
                        )}
                        {topCategories.map((cat) =>
                          renderCategory(
                            manifest.project_id,
                            cat,
                            nodes,
                            manifest.entry_cell_id,
                            1,
                          ),
                        )}
                        {unclassified.map((cell) =>
                          renderCellSubtree(
                            manifest.project_id,
                            cell,
                            nodes,
                            manifest.entry_cell_id,
                            1,
                          ),
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {activeProjectId && displaySource === 'local-fallback' && (
            <p
              data-testid="bh-display-local-fallback"
              className="mt-1.5 px-2 text-[11px] text-[var(--bh-text-muted)]"
            >
              当前展示分组暂存于本地浏览器（后端尚未启用 Projects Display 端点）。
            </p>
          )}
        </div>

        <div data-testid="bh-chat-history">
          <div className="mb-1.5 flex items-center justify-between px-1.5 text-[12.5px] font-semibold text-[var(--bh-text-secondary)]">
            <span>研究会话</span>
            <Badge tone={canReadConversations ? 'accent' : runnerState === 'connected' ? 'accent' : 'muted'}>
              {canReadConversations
                ? `只读 · ${filteredConversations.length}`
                : runnerState === 'connected'
                  ? 'Receptor 已在线'
                  : 'Receptor 未启动'}
            </Badge>
          </div>

          {!canReadConversations ? (
            <div
              data-testid="bh-chat-runner-unavailable"
              className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2.5 text-[12.5px] leading-relaxed text-[var(--bh-text-secondary)]"
            >
              {runnerState === 'connected'
                ? 'Receptor 已连接，会话历史只读通道将在后续版本开放；当前不在前端伪造对话记录。'
                : 'Receptor 尚未配置或未启动，暂无实时研究会话；当前不在前端伪造对话记录。'}
            </div>
          ) : conversationsQuery.isLoading ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2.5 py-2 text-[12px] text-[var(--bh-text-muted)]"
            >
              <Spinner className="h-3.5 w-3.5" /> 正在读取会话列表…
            </div>
          ) : conversationsQuery.isError ? (
            <p
              role="alert"
              className="rounded-[6px] border border-[var(--bh-amber)]/35 bg-[var(--bh-amber-soft)] p-2.5 text-[12px] text-[var(--bh-amber)]"
            >
              会话只读接口暂不可达，未缓存或伪造会话记录。
            </p>
          ) : filteredConversations.length === 0 ? (
            <p className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2.5 py-2 text-[12px] text-[var(--bh-text-muted)]">
              {q ? '无匹配会话。' : '当前工作区暂无已记录会话。'}
            </p>
          ) : (
            <div className="space-y-0.5">
              {filteredConversations.map((convo) => {
                const isActive = activeConversationId === convo.id;
                return (
                  <button
                    key={convo.id}
                    type="button"
                    data-testid={`bh-convo-item-${convo.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onSelectConversation?.(convo.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]',
                      isActive
                        ? 'bg-[var(--bh-bg-active)] font-semibold text-[var(--bh-text-primary)]'
                        : 'text-[var(--bh-text-secondary)]',
                    )}
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--bh-text-muted)]" />
                    <span className="min-w-0 flex-1 truncate">
                      {convo.first_message?.trim() || '未命名会话'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
