/**
 * Project/Cell canvas built on @xyflow/react + @dagrejs/dagre.
 * Draws only owner-published parent edges; reference edges stay explicitly unavailable until G42.
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type NodeMouseHandler,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangle, ArrowRight, FolderKanban, RefreshCw } from 'lucide-react';
import { Badge, Button, Spinner } from '~/components/ui/primitives';
import type { ProjectDisplayState } from '~/lib/categories';
import { layoutProjectGraph, type ProjectFlowNode } from '~/lib/projectLayout';
import {
  discoverProjects,
  ownerProjectPath,
  projectColor,
  projectHref,
  projectQueries,
  readProjectGraph,
  type ProjectDiscovery,
  type ProjectGraph,
} from '~/lib/projects';

function CellFlowNode({ data, selected }: NodeProps<ProjectFlowNode>) {
  return (
    <div
      data-testid="bh-cell-node"
      className={[
        'relative w-[252px] rounded-[8px] border bg-[var(--bh-bg-panel)] px-3.5 py-3 text-[var(--bh-text-primary)] transition-colors duration-150',
        selected
          ? 'border-[var(--bh-accent)] ring-2 ring-[var(--bh-accent-soft)]'
          : 'border-[var(--bh-border-strong)] hover:border-[var(--bh-accent)]',
      ].join(' ')}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="!h-2 !w-2 !bg-[var(--bh-text-muted)]"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-wider text-[var(--bh-text-muted)]">
          {data.isEntry ? '◎ 入口分支' : '研究分支'}
        </span>
        <div className="flex items-center gap-1">
          {data.categoryName && <Badge tone="muted">{data.categoryName}</Badge>}
          {data.requestCount > 0 && <Badge tone="accent">{data.requestCount} 任务</Badge>}
        </div>
      </div>
      <p className="mt-1.5 truncate text-[14px] font-semibold" title={data.title}>
        {data.title}
      </p>
      <p
        className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-[var(--bh-text-secondary)]"
        title={data.question}
      >
        {data.question || '未记录研究问题'}
      </p>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="!h-2 !w-2 !bg-[var(--bh-text-muted)]"
      />
    </div>
  );
}

const NODE_TYPES = { bhCell: memo(CellFlowNode) };

export function ProjectIndexView({
  onSelectProject,
  onOpenNewProject,
}: {
  onSelectProject?: (projectId: string) => void;
  onOpenNewProject?: () => void;
}) {
  const query = useQuery({ queryKey: projectQueries.discovery, queryFn: discoverProjects });
  const projects = query.data?.projects ?? [];

  return (
    <div
      data-testid="bh-project-index"
      className="flex h-full flex-col overflow-y-auto bg-[var(--bh-bg-panel)] px-7 py-8"
    >
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11.5px] font-semibold tracking-[0.14em] text-[var(--bh-text-muted)]">
              BIOHARNESS / PROJECTS
            </p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-[var(--bh-text-primary)]">
              科研项目
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--bh-text-secondary)]">
              直接从科研问题进入研究分支树与画布；所有项目元数据由 Projects 公开接口提供。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenNewProject && (
              <Button
                variant="primary"
                size="sm"
                data-testid="bh-new-project-btn"
                onClick={onOpenNewProject}
              >
                ＋ 新建项目
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              aria-label="刷新科研项目"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </Button>
          </div>
        </div>

        {query.isFetching && (
          <div role="status" className="flex items-center gap-2 text-[13px] text-[var(--bh-text-muted)]">
            <Spinner className="h-3.5 w-3.5" /> 正在读取 Projects…
          </div>
        )}

        {query.isError && (
          <div
            role="status"
            data-testid="bh-project-index-error"
            className="flex items-start gap-2 rounded-[8px] border border-[var(--bh-amber)]/35 bg-[var(--bh-amber-soft)] px-3.5 py-2.5 text-[13px] text-[var(--bh-amber)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Projects 暂不可读。{query.data ? '当前保留上次已确认的项目列表。' : '未获得已确认数据。'}
            </span>
          </div>
        )}

        {query.data && query.data.scanErrors.length > 0 && (
          <div
            role="status"
            data-testid="bh-scan-roots-warning"
            className="flex items-start gap-2 rounded-[8px] border border-[var(--bh-amber)]/35 bg-[var(--bh-amber-soft)] px-3.5 py-2.5 text-[13px] text-[var(--bh-amber)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>有 {query.data.scanErrors.length} 个扫描根目录读取异常，项目列表可能不完整。</span>
          </div>
        )}

        {!query.isLoading && query.data && projects.length === 0 && (
          <EmptyProjects data={query.data} />
        )}

        {projects.length > 0 && (
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3" data-testid="bh-project-cards">
            {projects.map((project) =>
              project.manifest ? (
                <Link
                  key={project.root}
                  to={projectHref(project.manifest.project_id)}
                  data-testid={`bh-project-card-${project.manifest.project_id}`}
                  onClick={() => onSelectProject?.(project.manifest!.project_id)}
                  className="group flex min-h-[136px] flex-col rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-4 transition-colors duration-150 hover:border-[var(--bh-accent)] hover:bg-[var(--bh-bg-hover)]"
                >
                  <div className="flex items-center gap-2 text-[12px] text-[var(--bh-text-muted)]">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: projectColor(project.manifest.project_id) }}
                    />
                    <span>科研项目</span>
                  </div>
                  <h2 className="mt-2.5 text-[15px] font-semibold text-[var(--bh-text-primary)]">
                    {project.manifest.name}
                  </h2>
                  <span className="mt-auto flex items-center gap-1.5 pt-4 text-[12.5px] text-[var(--bh-text-secondary)]">
                    进入研究画布与工作台 <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </Link>
              ) : (
                <div
                  key={project.root}
                  data-testid="bh-project-card-unavailable"
                  className="flex min-h-[136px] flex-col justify-between rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-4"
                >
                  <span className="text-[12px] text-[var(--bh-text-muted)]">科研项目</span>
                  <p className="text-[13px] text-[var(--bh-text-secondary)]">
                    有一个项目的 manifest 不可用（{project.unavailable}），未推测其身份。
                  </p>
                </div>
              ),
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--bh-text-muted)]">
          <span>
            只读投影 · 跨分支引用边待 Projects 发布公开读接口（G42） · 不在前端捏造示例项目
          </span>
          {query.data && (
            <span data-testid="bh-project-index-observed">
              已发现 {projects.length} 个项目 · 最后确认{' '}
              {new Date(query.data.observedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyProjects({ data }: { data: ProjectDiscovery }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center justify-center gap-2.5 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-6 py-10 text-center">
      <FolderKanban className="h-9 w-9 text-[var(--bh-text-muted)]" />
      <h2 className="text-[15.5px] font-semibold">尚未发现科研项目</h2>
      <p className="text-[13px] leading-relaxed text-[var(--bh-text-secondary)]">
        当前工作台仅展示扫描根目录下由 Projects 公开接口发现的真实项目，不在前端虚构示例数据。
      </p>
      {data.scanErrors.length > 0 && (
        <Badge tone="amber">扫描目录异常：{data.scanErrors.length} 项</Badge>
      )}
    </div>
  );
}

export default function ProjectCanvas({
  projectId,
  projectName,
  root,
  selectedCellId,
  display,
  onSelectCell,
}: {
  projectId: string;
  projectName: string;
  root: string;
  selectedCellId: string | null;
  display: ProjectDisplayState;
  onSelectCell: (cellId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [syncError, setSyncError] = useState(false);

  const graphQuery = useQuery({
    queryKey: projectQueries.graph(root),
    queryFn: () => readProjectGraph(root),
    enabled: Boolean(root),
  });

  useEffect(() => {
    if (!root || typeof EventSource === 'undefined') return;
    const stream = new EventSource(ownerProjectPath(root, 'stream'));
    const onInvalidate = () => {
      setSyncError(false);
      void queryClient.invalidateQueries({ queryKey: projectQueries.graph(root) });
      void queryClient.invalidateQueries({ queryKey: projectQueries.display(root) });
      void queryClient.invalidateQueries({ queryKey: projectQueries.discovery });
    };
    const onStale = () => setSyncError(true);
    stream.addEventListener('invalidate', onInvalidate);
    stream.addEventListener('source.stale', onStale);
    return () => {
      stream.removeEventListener('invalidate', onInvalidate);
      stream.removeEventListener('source.stale', onStale);
      stream.close();
    };
  }, [root, queryClient]);

  const categoryByCellId = useMemo(() => {
    const catNames = new Map(display.categories.map((c) => [c.category_id, c.name]));
    const map = new Map<string, string>();
    for (const a of display.assignments) {
      const name = catNames.get(a.category_id);
      if (name) map.set(a.cell_id, name);
    }
    return map;
  }, [display]);

  const layout = useMemo(
    () => (graphQuery.data ? layoutProjectGraph(graphQuery.data.data, categoryByCellId) : null),
    [graphQuery.data, categoryByCellId],
  );

  const nodes = useMemo(
    () =>
      (layout?.nodes ?? []).map((n) => ({
        ...n,
        selected: n.id === selectedCellId,
      })),
    [layout, selectedCellId],
  );

  const refEdgesUnavailable = (graphQuery.data?.data.unavailable ?? []).find(
    (item) => item.gap === 'G42' || item.part.includes('ref'),
  );

  const onNodeClick: NodeMouseHandler<ProjectFlowNode> = (_event, node) => {
    onSelectCell(node.id);
  };

  return (
    <section
      data-testid="bh-project-canvas"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bh-bg-panel)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bh-border)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: projectColor(projectId) }}
          />
          <span className="text-[14px] font-semibold">{projectName}</span>
          {graphQuery.data && (
            <Badge tone="muted">{graphQuery.data.data.nodes.length} 个研究分支</Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {syncError && <Badge tone="amber">实时同步中断</Badge>}
          <Button size="sm" variant="outline" onClick={() => void graphQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新画布
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-4 py-1.5 text-[12px] text-[var(--bh-text-secondary)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-[2px] w-4 bg-[var(--bh-text-muted)]" /> 真实归属父边
          </span>
          <span
            data-testid="bh-ref-edges-unavailable"
            className="inline-flex items-center gap-1.5 text-[var(--bh-amber)]"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {refEdgesUnavailable
              ? `跨分支引用边暂不可用（${refEdgesUnavailable.gap}）`
              : '跨分支引用边暂不可用（G42）'}
          </span>
        </div>
        {graphQuery.data && (
          <span className="text-[var(--bh-text-muted)]">
            最后确认 {new Date(graphQuery.data.observed_at).toLocaleTimeString()}
          </span>
        )}
      </div>

      <div className="bh-canvas-grid relative min-h-0 flex-1">
        {graphQuery.isLoading && (
          <div className="flex h-full items-center justify-center gap-2 text-[13px] text-[var(--bh-text-muted)]">
            <Spinner /> 正在加载项目研究树…
          </div>
        )}
        {graphQuery.isError && (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-md rounded-[8px] border border-[var(--bh-red-soft)] bg-[var(--bh-red-soft)] p-4 text-[13px] text-[var(--bh-red)]">
              无法读取项目图数据（Projects 只读接口暂不可用）。
            </div>
          </div>
        )}
        {layout && (
          <ReactFlow
            nodes={nodes}
            edges={layout.edges}
            nodeTypes={NODE_TYPES}
            onNodeClick={onNodeClick}
            fitView
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}
      </div>
    </section>
  );
}

export type { ProjectGraph };
