/**
 * W2 Project/Cell canvas inside LibreChat's existing Root layout.
 * All facts are owner-backed; graph parent edges are published by Projects.
 * Ref edges are explicitly unavailable until G42's public read exists.
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ReactFlow, Background, BackgroundVariant, Controls, Handle, Position,
  type NodeProps, type NodeMouseHandler,
} from '@xyflow/react';
import { AlertTriangle, ArrowLeft, ArrowRight, FolderKanban, GitBranch, PanelLeftOpen, RefreshCw } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import useSidebarToggle from '~/hooks/Nav/useSidebarToggle';
import BioHarnessCellPanel from './BioHarnessCellPanel';
import { layoutProjectGraph, type ProjectFlowNode } from './projectLayout';
import {
  discoverProjects, ownerProjectPath, projectHref, projectQueries,
  readProjectGraph, resolveProject, type ProjectDiscovery, type ProjectGraph,
} from './projects';

function CellFlowNode({ data, selected }: NodeProps<ProjectFlowNode>) {
  return (
    <div
      data-testid="bh-cell-node"
      className={[
        'bg-surface-primary text-text-primary relative w-[258px] rounded-xl border px-4 py-3 shadow-sm',
        selected ? 'border-blue-500 shadow-md ring-2 ring-blue-500/15' : 'border-border-medium',
      ].join(' ')}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="!bg-text-tertiary !h-2 !w-2" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-text-tertiary text-[10px] font-semibold tracking-widest">
          {data.isEntry ? 'ENTRY CELL' : 'CELL'}
        </span>
        {data.requestCount > 0 && (
          <span className="text-text-tertiary rounded-full bg-black/5 px-2 py-0.5 text-[10px]">
            {data.requestCount} Request
          </span>
        )}
      </div>
      <p className="mt-2 truncate text-sm font-semibold" title={data.title}>{data.title}</p>
      <p className="text-text-secondary mt-1 line-clamp-2 text-[11px] leading-relaxed" title={data.question}>
        {data.question || '未记录研究问题'}
      </p>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!bg-text-tertiary !h-2 !w-2" />
    </div>
  );
}

const NODE_TYPES = { bhCell: memo(CellFlowNode) };

function Notice({ children, kind }: { children: React.ReactNode; kind?: string }) {
  return (
    <div role="status" data-testid={kind} className="border-border-medium text-text-secondary flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {children}
    </div>
  );
}

function EmptyProjects({ data }: { data: ProjectDiscovery }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 text-center">
      <FolderKanban className="text-text-tertiary h-10 w-10" />
      <h2 className="text-text-primary text-lg font-semibold">尚未发现 Project</h2>
      <p className="text-text-secondary text-sm leading-relaxed">
        这是只读工作台。请由 Web 的扫描目录配置和 Projects 的公开接口提供 Project，不在前端创建示例数据。
      </p>
      {data.scanErrors.length > 0 && <Notice kind="bh-scan-roots-warning">有 {data.scanErrors.length} 个扫描目录不可用。</Notice>}
    </div>
  );
}

export function BioHarnessProjectIndex() {
  const query = useQuery({ queryKey: projectQueries.discovery, queryFn: discoverProjects });
  const projects = query.data?.projects ?? [];
  const { setSidebarOpen } = useSidebarToggle();

  return (
    <main className="bg-surface-canvas text-text-primary flex h-full min-h-0 flex-col overflow-y-auto" data-testid="bh-project-index">
      <div className="mx-auto w-full max-w-6xl space-y-7 px-6 py-10 md:px-10">
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="打开 Project/Cell 导航"
          className="text-text-secondary inline-flex items-center gap-2 text-sm md:hidden"
        >
          <PanelLeftOpen className="h-4 w-4" /> Project / Cell 目录
        </button>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-text-tertiary text-xs font-semibold tracking-[0.16em]">BIOHARNESS / PROJECTS</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">科研项目</h1>
            <p className="text-text-secondary mt-2 text-sm">从科研问题进入 Project 和 Cell。所有内容由 Projects 公开接口提供。</p>
          </div>
          <button type="button" onClick={() => void query.refetch()} aria-label="刷新科研项目" className="border-border-light text-text-secondary hover:text-text-primary flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <RefreshCw className="h-4 w-4 shrink-0" /> <span className="hidden sm:inline">刷新</span>
          </button>
        </div>
        {query.isFetching && <p role="status" className="text-text-tertiary text-sm">正在读取 Projects…</p>}
        {query.isError && <Notice kind="bh-project-index-error">Projects 暂不可读。{query.data ? '显示上次确认的项目。' : '未获得已确认数据。'}</Notice>}
        {!query.isLoading && query.data && projects.length === 0 && <EmptyProjects data={query.data} />}
        {query.data?.scanErrors.length ? <Notice kind="bh-scan-roots-warning">有 {query.data.scanErrors.length} 个扫描根目录读取异常，项目列表可能不完整。</Notice> : null}
        {projects.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="bh-project-cards">
            {projects.map((project) => project.manifest ? (
              <a
                data-testid={`bh-project-card-${project.manifest.project_id}`}
                key={project.root}
                href={projectHref(project.manifest.project_id)}
                className="border-border-light bg-surface-primary hover:border-border-heavy group flex min-h-40 flex-col rounded-xl border p-5 transition-colors"
              >
                <div className="text-text-tertiary flex items-center gap-2 text-xs">
                  <FolderKanban className="h-4 w-4" /> PROJECT
                </div>
                <h2 className="mt-4 text-base font-semibold">{project.manifest.name}</h2>
                <span className="text-text-secondary mt-auto flex items-center gap-2 pt-5 text-xs">
                  查看 Cell 关系 <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </span>
              </a>
            ) : (
              <div key={project.root} data-testid="bh-project-card-unavailable" className="border-border-light bg-surface-primary flex min-h-40 flex-col justify-between rounded-xl border p-5">
                <span className="text-text-tertiary text-xs">PROJECT</span>
                <p className="text-text-secondary text-sm">有一个 Project 的 manifest 不可用（{project.unavailable}）。未推测其身份。</p>
              </div>
            ))}
          </div>
        )}
        <p className="text-text-tertiary text-xs">只读模式 · G42 引用边不可用 · G64 Core 无状态读取待修复</p>
      </div>
    </main>
  );
}

export default function BioHarnessProjectCanvasRoute() {
  const { pid = '' } = useParams<{ pid: string }>();
  const navigate = useNavigate();
  const { setSidebarOpen } = useSidebarToggle();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [syncError, setSyncError] = useState(false);

  const discovery = useQuery({ queryKey: projectQueries.discovery, queryFn: discoverProjects });
  const project = discovery.data ? resolveProject(discovery.data, pid) : null;
  const root = project?.root ?? '';

  const graph = useQuery({
    queryKey: projectQueries.graph(root),
    queryFn: () => readProjectGraph(root),
    enabled: Boolean(root),
  });

  // Receive owner change hashes only. The authoritative details are always
  // re-fetched through the public owner reads; SSE is never a second store.
  useEffect(() => {
    if (!root || typeof EventSource === 'undefined') return;
    const stream = new EventSource(ownerProjectPath(root, 'stream'));
    const onInvalidate = () => {
      void queryClient.invalidateQueries({ queryKey: projectQueries.graph(root) });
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

  const view = useMemo(() => graph.data ? layoutProjectGraph(graph.data.data) : null, [graph.data]);
  const inspectedId = params.get('panel') === 'closed'
    ? null
    : params.get('cell') || graph.data?.data.entry_cell_id || null;
  const inspected = graph.data?.data.nodes.find((cell) => cell.cell_id === inspectedId) ?? null;

  const selectCell = (cellId: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('cell', cellId);
      next.delete('panel');
      return next;
    });
  };

  const closePanel = () => setParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set('panel', 'closed');
    next.delete('cell');
    return next;
  });

  const nodes = useMemo(() => (view?.nodes ?? []).map((node) => ({
    ...node, selected: node.id === inspectedId,
  })), [view, inspectedId]);
  const onNodeClick: NodeMouseHandler<ProjectFlowNode> = (_event, node) => selectCell(node.id);

  if (!discovery.data && (discovery.isLoading || discovery.isError)) {
    return (
      <main className="bg-surface-canvas text-text-secondary flex h-full items-center justify-center p-6 text-sm" role="status">
        {discovery.isError ? 'Projects 暂不可用。请检查已认证的 Web 会话及公开接口。' : '正在读取科研项目…'}
      </main>
    );
  }
  if (!project?.manifest) {
    return (
      <main className="bg-surface-canvas flex h-full flex-col items-center justify-center gap-4 p-6" role="alert">
        <p>这个 Project 不在当前扫描目录，或无法通过 owner manifest 确认身份。</p>
        <button type="button" onClick={() => navigate('/p')} className="text-sm underline">返回项目列表</button>
      </main>
    );
  }

  const gaps: ProjectGraph['unavailable'] = graph.data?.data.unavailable ?? [];
  const g42 = gaps.find((gap) => gap.part === 'ref_edges' && gap.gap === 'G42');

  return (
    <main className="bg-surface-canvas text-text-primary flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-testid="bh-project-view">
      <header className="border-border-light bg-surface-primary shrink-0 border-b px-5 py-4 md:px-7">
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="打开 Project/Cell 导航"
          className="text-text-secondary mb-3 inline-flex items-center gap-2 text-xs md:hidden"
        >
          <PanelLeftOpen className="h-4 w-4" /> Project / Cell 目录
        </button>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <button type="button" onClick={() => navigate('/p')} className="text-text-tertiary hover:text-text-primary mb-2 inline-flex items-center gap-1.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" /> 全部 Project
            </button>
            <h1 className="truncate text-xl font-semibold md:text-2xl" data-testid="bh-project-title">{project.manifest.name}</h1>
            <p className="text-text-secondary mt-1 text-xs">Project / Cell · 组织关系（只读）</p>
          </div>
          <button
            type="button"
            onClick={() => { setSyncError(false); void graph.refetch(); void discovery.refetch(); }}
            aria-label="刷新 Project 画布"
            className="border-border-light text-text-secondary hover:text-text-primary inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-xs"
          >
            <RefreshCw className="h-4 w-4" /> 刷新
          </button>
        </div>
        {g42 && (
          <div data-testid="bh-ref-edges-unavailable" className="text-text-secondary mt-3 flex items-center gap-2 text-xs">
            <GitBranch className="h-3.5 w-3.5" />
            <span>实线：Parent · <strong>引用边不可用（G42）</strong> / reference edges unavailable (G42)</span>
          </div>
        )}
        {graph.data?.data && (
          <p className="text-text-tertiary mt-1 text-[11px]">
            {graph.data.data.nodes.length} Cells · {graph.data.data.edges.filter((e) => e.kind === 'parent').length} Parent edges · 来源 Projects
          </p>
        )}
      </header>

      {(graph.isError || discovery.isError || syncError) && (
        <div className="shrink-0 px-5 pt-3">
          <Notice kind="bh-project-stale">
            {graph.data ? '部分来源暂不可用，仍显示最后一次确认的画布。' : 'Project 关系暂不可用。'}
            {graph.data?.observed_at && ` 最后确认：${new Date(graph.data.observed_at).toLocaleString()}`}
          </Notice>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative min-h-[340px] min-w-0 flex-1" data-testid="bh-project-canvas">
          {graph.isLoading && <p role="status" className="text-text-secondary absolute inset-0 flex items-center justify-center text-sm">正在读取 Cell 关系…</p>}
          {!graph.data && graph.isError && <p role="alert" className="text-text-secondary absolute inset-0 flex items-center justify-center text-sm">Cell 关系暂不可用。</p>}
          {view && (
            <ReactFlow
              nodes={nodes}
              edges={view.edges}
              nodeTypes={NODE_TYPES}
              onNodeClick={onNodeClick}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.25}
              maxZoom={1.8}
              attributionPosition="bottom-left"
              className="bh-project-flow"
            >
              <Controls showInteractive={false} />
              <Background variant={BackgroundVariant.Dots} gap={24} size={0.9} />
            </ReactFlow>
          )}
        </div>
        {inspected && <BioHarnessCellPanel key={inspected.cell_id} root={root} cell={inspected} onClose={closePanel} />}
      </div>
    </main>
  );
}
