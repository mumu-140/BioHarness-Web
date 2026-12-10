/** W2 Project/Cell navigation inside the adopted LibreChat UnifiedSidebar. */
import React, { memo, Suspense, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Tree from '@rc-component/tree';
import type { DataNode, Key } from '@rc-component/tree/lib/interface';
import { ChevronDown, ChevronRight, FolderKanban, RefreshCw } from 'lucide-react';
import { Skeleton } from '@librechat/client';
import { lazyWithRecovery } from '~/lib/assets/lazy';
import useDrawerViewport from '~/hooks/Nav/useDrawerViewport';
import useSidebarToggle from '~/hooks/Nav/useSidebarToggle';
import {
  discoverProjects, projectHref, projectQueries, readProjectGraph, resolveProject,
  type CellManifest, type ProjectDiscovery, type ProjectGraph,
} from './projects';

const AccountSettings = lazyWithRecovery(() => import('~/components/Nav/AccountSettings'));

type ProjectTreeNode = DataNode & {
  key: string;
  projectId?: string;
  cellId?: string;
  children?: ProjectTreeNode[];
};

export function projectIdFromPath(pathname: string): string | null {
  const match = /^\/p\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

/**
 * Display only owner-published parent relationships. The public graph has no
 * reference-edge read (G42); record_refs must never be used as Cell links.
 */
export function buildProjectTree(
  discovery: ProjectDiscovery,
  activeId: string | null,
  graph: ProjectGraph | null,
  options?: { compact?: boolean },
): ProjectTreeNode[] {
  return discovery.projects.map((summary, index) => {
    const project = summary.manifest;
    if (!project) {
      return {
        key: `unavailable:${index}`,
        title: <span className="text-text-tertiary text-xs">Project 无法读取（{summary.unavailable}）</span>,
        isLeaf: true,
        selectable: false,
      };
    }
    const id = project.project_id;
    const children: ProjectTreeNode[] = [];

    if (id === activeId && graph && options?.compact) {
      children.push(...graph.nodes.map((cell) => ({
        key: `cell:${id}:${cell.cell_id}`,
        projectId: id,
        cellId: cell.cell_id,
        isLeaf: true,
        title: (
          <span
            data-testid={`bh-tree-cell-${cell.cell_id}`}
            title={cell.intent?.question}
            className="text-text-secondary block max-w-full truncate text-[13px]"
          >
            {cell.name}
          </span>
        ),
      })));
    } else if (id === activeId && graph) {
      const byParent = new Map<string | null, CellManifest[]>();
      for (const cell of graph.nodes) {
        // Tree nesting follows the public CellManifest.parent_cell_id only.
        const siblings = byParent.get(cell.parent_cell_id) ?? [];
        siblings.push(cell);
        byParent.set(cell.parent_cell_id, siblings);
      }
      const seen = new Set<string>();
      const descend = (parent: string | null): ProjectTreeNode[] =>
        (byParent.get(parent) ?? []).filter((cell) => !seen.has(cell.cell_id)).map((cell) => {
          seen.add(cell.cell_id);
          return {
            key: `cell:${id}:${cell.cell_id}`,
            projectId: id,
            cellId: cell.cell_id,
            title: (
              <span data-testid={`bh-tree-cell-${cell.cell_id}`} className="text-text-secondary block max-w-full truncate text-[13px]" title={cell.intent?.question}>
                {cell.name}
              </span>
            ),
            children: descend(cell.cell_id),
          };
        });
      children.push(...descend(null));
      // An isolated Cell with an unresolvable parent must remain visible,
      // without inventing an edge or relabeling its parent.
      for (const cell of graph.nodes) {
        if (!seen.has(cell.cell_id)) {
          seen.add(cell.cell_id);
          children.push({
            key: `cell:${id}:${cell.cell_id}`,
            projectId: id,
            cellId: cell.cell_id,
            isLeaf: true,
            title: (
              <span data-testid={`bh-tree-cell-${cell.cell_id}`} className="text-text-tertiary text-[13px]">
                {cell.name} · 上级未确认
              </span>
            ),
          });
        }
      }
    }
    return {
      key: `project:${id}`,
      projectId: id,
      title: (
        <span data-testid={`bh-tree-project-${id}`} className="text-text-primary inline-block max-w-full truncate text-[13px] font-medium" title={project.name}>
          {project.name}
        </span>
      ),
      children,
      isLeaf: options?.compact ? false : id !== activeId && children.length === 0,
    };
  });
}

const BioHarnessProjectSidebar = memo(function BioHarnessProjectSidebar({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const smallScreen = useDrawerViewport();
  const { setSidebarOpen } = useSidebarToggle();
  const discovery = useQuery({ queryKey: projectQueries.discovery, queryFn: discoverProjects });
  const activeId = projectIdFromPath(location.pathname);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const openProjectId = expandedProjectId ?? activeId;
  const active = openProjectId && discovery.data ? resolveProject(discovery.data, openProjectId) : null;

  const graph = useQuery({
    queryKey: projectQueries.graph(active?.root ?? ''),
    queryFn: () => readProjectGraph(active!.root),
    enabled: Boolean(active?.root),
  });

  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);
  useEffect(() => {
    if (!openProjectId) { setExpandedKeys([]); return; }
    const cells = graph.data?.data.nodes ?? [];
    setExpandedKeys([
      `project:${openProjectId}`,
      ...(!embedded ? cells.filter((c) => (graph.data?.data.nodes ?? []).some((n) => n.parent_cell_id === c.cell_id))
        .map((c) => `cell:${openProjectId}:${c.cell_id}`) : []),
    ]);
  }, [openProjectId, graph.data, embedded]);

  const tree = useMemo(() =>
    discovery.data ? buildProjectTree(discovery.data, openProjectId, graph.data?.data ?? null, { compact: embedded }) : [],
    [discovery.data, openProjectId, graph.data, embedded],
  );

  const navigateTo = (href: string) => {
    navigate(href);
    if (smallScreen) setSidebarOpen(false);
  };

  const selectedId = new URLSearchParams(location.search).get('cell');
  const selectedKeys = selectedId && activeId ? [`cell:${activeId}:${selectedId}`] : activeId ? [`project:${activeId}`] : [];

  return (
    <div className={embedded ? "min-h-0" : "flex h-full min-h-0 flex-col"} data-testid="bh-project-sidebar">
      {!embedded && <div className="border-border-light flex shrink-0 items-center justify-between border-b px-4 py-4">
        <button type="button" className="text-text-primary flex items-center gap-2 text-sm font-semibold" onClick={() => navigateTo('/p')}>
          <FolderKanban className="h-4 w-4" /> BioHarness
        </button>
        <button
          type="button"
          data-testid="bh-refresh-project-tree"
          onClick={() => { void discovery.refetch(); void graph.refetch(); }}
          aria-label="刷新 Project/Cell 树"
          title="刷新"
          className="text-text-secondary hover:text-text-primary rounded-md p-1.5 hover:bg-black/5"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>}
      <div className={embedded ? "px-1 py-1" : "min-h-0 flex-1 overflow-y-auto px-2 py-4"}>
        {!embedded && <div className="text-text-tertiary px-2 pb-2 text-[11px] font-semibold tracking-widest">PROJECT / CELL</div>}
        {discovery.isLoading && <div role="status" className="space-y-2 px-2"><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-2/3" /></div>}
        {discovery.isError && (
          <p role="alert" className="text-text-secondary px-2 text-xs">
            Projects 暂时不可读取。{discovery.data ? '保留最后确认列表。' : '无法展示项目树。'}
          </p>
        )}
        {!discovery.isLoading && discovery.data && discovery.data.projects.length === 0 && (
          <p className="text-text-tertiary px-2 py-2 text-xs">当前扫描目录没有 Project。</p>
        )}
        {discovery.data && (
          <div className="bh-rc-tree text-sm" data-testid="bh-project-tree">
            <Tree<ProjectTreeNode>
              treeData={tree}
              draggable={false}
              selectable
              expandedKeys={expandedKeys}
              selectedKeys={selectedKeys}
              onExpand={(keys, info) => {
                setExpandedKeys(keys);
                if (embedded && String(info.node.key).startsWith('project:')) {
                  setExpandedProjectId(info.expanded ? String(info.node.key).slice('project:'.length) : null);
                }
              }}
              onSelect={(_keys, info) => {
                const target = info.node as unknown as ProjectTreeNode;
                if (!target.projectId) return;
                navigateTo(projectHref(target.projectId, target.cellId));
              }}
              showIcon={false}
              switcherIcon={({ expanded, isLeaf }) =>
                isLeaf ? <span className="inline-block w-3" /> :
                expanded ? <ChevronDown className="text-text-tertiary h-3 w-3" /> :
                <ChevronRight className="text-text-tertiary h-3 w-3" />
              }
            />
          </div>
        )}
        {graph.isError && (
          <p role="alert" className="text-text-tertiary px-2 py-2 text-xs">Cell 树同步失败。{graph.data ? '显示最后确认版本。' : '请稍后刷新。'}</p>
        )}
        {!embedded && <p data-testid="bh-tree-ref-unavailable" className="text-text-tertiary px-2 pt-4 text-[11px] leading-relaxed">
          Parent 边已支持；引用关系不可用（G42），未推断关联。
        </p>}
        {!embedded && <p className="text-text-tertiary px-2 pt-2 text-[11px]">当前仅展示 Projects，科学执行由独立 Runner 负责。</p>}
      </div>
      {!embedded && <footer className="border-border-light flex shrink-0 items-center justify-between border-t px-3 py-2">
        <span className="text-text-tertiary text-[11px]">只读 · Projects</span>
        <Suspense fallback={<Skeleton className="h-8 w-8 rounded-full" />}>
          <AccountSettings collapsed />
        </Suspense>
      </footer>}
    </div>
  );
});

export default BioHarnessProjectSidebar;
