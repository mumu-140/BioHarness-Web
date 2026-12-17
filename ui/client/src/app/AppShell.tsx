/**
 * Main BioHarness Research Workspace Application Shell (D-10).
 * Four top-level modes: Chat Workbench / Split Link / Project Canvas / Full-Width Settings.
 * Resizable 3-pane layout powered by react-resizable-panels 4.7.4.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { Moon, PanelLeft, PanelRight, Settings, Sun } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  Input,
  Sheet,
  SheetContent,
  Tooltip,
} from '~/components/ui/primitives';
import { useAuth } from '~/lib/auth';
import {
  assignCellCategory,
  createDisplayCategory,
  dissolveDisplayCategory,
  emptyProjectDisplay,
  loadProjectDisplay,
  renameDisplayCategory,
  saveProjectDisplay,
  type DisplayCategory,
  type ProjectDisplayState,
} from '~/lib/categories';
import { cn } from '~/lib/cn';
import { HostHttpError } from '~/lib/http';
import {
  assignProjectCellCategory,
  createProjectCategory,
  createProjectCell,
  discoverProjects,
  dissolveProjectCategory,
  extractOwnerErrorMessage,
  initProject,
  projectHref,
  projectQueries,
  readProjectDisplay,
  readProjectGraph,
  renameProjectCategory,
  resolveProject,
  type CellManifest,
  type ProjectSummary,
} from '~/lib/projects';
import {
  classifyOwnerError,
  fetchHubStatus,
  fetchRunnerInfo,
  type OwnerHealthState,
} from '~/lib/resourcePanel';
import { useTheme } from '~/lib/theme';
import ProjectCanvas, { ProjectIndexView } from '~/features/canvas/ProjectCanvas';
import ChatWorkbench from '~/features/chat/ChatWorkbench';
import RightPanel from '~/features/inspector/RightPanel';
import SettingsCenter from '~/features/settings/SettingsCenter';
import OwnerHealthStrip, { type OwnerHealthItem } from '~/features/workspace/OwnerHealthStrip';
import WorkspaceSidebar from '~/features/workspace/WorkspaceSidebar';

export type WorkspaceMode = 'chat' | 'split' | 'canvas' | 'settings';

type ModalState =
  | { kind: 'create-cat'; parentCategoryId: string | null }
  | { kind: 'rename-cat'; category: DisplayCategory }
  | { kind: 'assign-cell'; cell: CellManifest }
  | { kind: 'create-child-cell'; parentCell: CellManifest }
  | { kind: 'init-project' }
  | null;

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 1023px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(max-width: 1023px)');
    const onChange = (event: MediaQueryListEvent) => setCompact(event.matches);
    setCompact(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return compact;
}

export default function AppShell({ initialMode }: { initialMode?: WorkspaceMode }) {
  const { pid, conversationId } = useParams<{ pid?: string; conversationId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { user, meta } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const isCompact = useIsCompactViewport();
  const [mobileDrawer, setMobileDrawer] = useState<'left' | 'right' | null>(null);

  useEffect(() => {
    if (!isCompact) {
      setMobileDrawer(null);
    }
  }, [isCompact]);

  const [mode, setMode] = useState<WorkspaceMode>(() => {
    if (initialMode) return initialMode;
    if (location.pathname.startsWith('/settings')) return 'settings';
    if (location.pathname.startsWith('/c')) return 'chat';
    return 'canvas';
  });

  useEffect(() => {
    if (location.pathname.startsWith('/settings')) {
      setMode('settings');
    } else if (location.pathname.startsWith('/c')) {
      setMode((prev) => (prev === 'split' ? 'split' : 'chat'));
    } else if (location.pathname.startsWith('/p')) {
      setMode((prev) => (prev === 'split' ? 'split' : 'canvas'));
    }
  }, [location.pathname]);

  const discoveryQuery = useQuery({
    queryKey: projectQueries.discovery,
    queryFn: discoverProjects,
  });

  const activeProject = useMemo(() => {
    if (!discoveryQuery.data) return null;
    if (pid) {
      try {
        return resolveProject(discoveryQuery.data, pid);
      } catch {
        return null;
      }
    }
    return discoveryQuery.data.projects.find((p) => p.manifest) ?? null;
  }, [discoveryQuery.data, pid]);

  const activeProjectId = activeProject?.manifest?.project_id ?? null;
  const activeRoot = activeProject?.root ?? null;

  const graphQuery = useQuery({
    queryKey: activeRoot ? projectQueries.graph(activeRoot) : ['bh-projects', 'graph', 'none'],
    queryFn: () => readProjectGraph(activeRoot!),
    enabled: Boolean(activeRoot),
  });

  const displayQuery = useQuery({
    queryKey: activeRoot ? projectQueries.display(activeRoot) : ['bh-projects', 'display', 'none'],
    queryFn: ({ signal }) => readProjectDisplay(activeRoot!, signal),
    enabled: Boolean(activeRoot),
  });

  const workspaceName = meta?.workspaces?.[0] ?? null;
  const runtimeEnabled = meta?.runtime?.enabled === true;

  const runnerQuery = useQuery({
    queryKey: ['bh-runner-info'],
    queryFn: ({ signal }) => fetchRunnerInfo(signal),
  });

  const hubStatusQuery = useQuery({
    queryKey: ['bh-hub-status', workspaceName],
    queryFn: () => fetchHubStatus(workspaceName!),
    enabled: Boolean(workspaceName),
  });

  const activeGraph = graphQuery.data?.data;
  const activeCellId =
    searchParams.get('cell') || activeGraph?.entry_cell_id || activeProject?.manifest?.entry_cell_id || null;
  const activeCell =
    activeGraph?.nodes.find((c) => c.cell_id === activeCellId) ?? null;

  const displaySource: 'owner' | 'local-fallback' =
    displayQuery.isError &&
    displayQuery.error instanceof HostHttpError &&
    (displayQuery.error.status === 404 || displayQuery.error.status === 501)
      ? 'local-fallback'
      : 'owner';

  const [localDisplay, setLocalDisplay] = useState<ProjectDisplayState>(() =>
    activeProjectId ? loadProjectDisplay(activeProjectId) : emptyProjectDisplay(''),
  );
  const [optimisticDisplay, setOptimisticDisplay] = useState<ProjectDisplayState | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [modalText, setModalText] = useState('');
  const [modalCategoryChoice, setModalCategoryChoice] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [cellName, setCellName] = useState('');
  const [cellQuestion, setCellQuestion] = useState('');
  const [cellPurpose, setCellPurpose] = useState('');
  const [cellScope, setCellScope] = useState('');
  const [cellDelivery, setCellDelivery] = useState('');
  const [initRoot, setInitRoot] = useState('');
  const [initName, setInitName] = useState('');
  const [initQuestion, setInitQuestion] = useState('');
  const [initPurpose, setInitPurpose] = useState('');
  const [initScope, setInitScope] = useState('');
  const [initDelivery, setInitDelivery] = useState('');
  const [initForce, setInitForce] = useState(false);
  const [initConfirmForce, setInitConfirmForce] = useState(false);

  useEffect(() => {
    if (activeProjectId) {
      setLocalDisplay(loadProjectDisplay(activeProjectId));
    } else {
      setLocalDisplay(emptyProjectDisplay(''));
    }
    setOptimisticDisplay(null);
    setSelectedCategoryId(null);
  }, [activeProjectId]);

  useEffect(() => {
    if (displayQuery.data?.data) {
      setOptimisticDisplay(null);
    }
  }, [displayQuery.data]);

  const display: ProjectDisplayState =
    displaySource === 'local-fallback'
      ? localDisplay
      : optimisticDisplay ??
        displayQuery.data?.data ??
        emptyProjectDisplay(activeProjectId ?? '');

  const selectedCategory =
    display.categories.find((c) => c.category_id === selectedCategoryId) ?? null;

  function commitLocalDisplay(next: ProjectDisplayState) {
    setLocalDisplay(next);
    if (next.project_id) {
      saveProjectDisplay(next);
    }
  }

  function handleSelectProject(project: ProjectSummary) {
    if (!project.manifest) return;
    setSelectedCategoryId(null);
    setMobileDrawer(null);
    if (mode === 'settings') setMode('canvas');
    navigate(projectHref(project.manifest.project_id));
  }

  function handleSelectCell(projectId: string, cellId: string) {
    setSelectedCategoryId(null);
    setMobileDrawer(null);
    if (mode === 'settings') setMode('canvas');
    if (pid === projectId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('cell', cellId);
        return next;
      });
    } else {
      navigate(projectHref(projectId, cellId));
    }
  }

  const rawConversationId = conversationId ?? searchParams.get('convo') ?? null;
  const activeConversationId =
    rawConversationId && rawConversationId !== 'new' ? rawConversationId : null;

  function switchMode(next: WorkspaceMode) {
    setMode(next);
    setMobileDrawer(null);
    if (next === 'settings') {
      navigate('/settings');
    } else if (next === 'chat') {
      navigate(activeConversationId ? `/c/${encodeURIComponent(activeConversationId)}` : '/c/new');
    } else if (activeProjectId) {
      const baseHref = projectHref(activeProjectId, activeCellId ?? undefined);
      if (next === 'split' && activeConversationId) {
        const sep = baseHref.includes('?') ? '&' : '?';
        navigate(`${baseHref}${sep}convo=${encodeURIComponent(activeConversationId)}`);
      } else {
        navigate(baseHref);
      }
    } else {
      navigate('/p');
    }
  }

  function handleSelectConversation(id: string) {
    setMode((prev) => (prev === 'split' ? 'split' : 'chat'));
    setMobileDrawer(null);
    if (mode === 'split' && location.pathname.startsWith('/p')) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('convo', id);
        return next;
      });
    } else {
      navigate(`/c/${encodeURIComponent(id)}`);
    }
  }

  function handleConversationChange(nextCid: string) {
    if (mode === 'split' || location.pathname.startsWith('/p')) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('convo', nextCid);
        return next;
      });
    } else {
      navigate(`/c/${encodeURIComponent(nextCid)}`);
    }
  }

  function handleNewConversation() {
    if (mode === 'split' || location.pathname.startsWith('/p')) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('convo');
        return next;
      });
    } else {
      navigate('/c/new');
    }
  }

  function openCreateCategory(parentCategoryId: string | null) {
    setModalText('');
    setModalError(null);
    setModal({ kind: 'create-cat', parentCategoryId });
  }

  function openRenameCategory(category: DisplayCategory) {
    setModalText(category.name);
    setModalError(null);
    setModal({ kind: 'rename-cat', category });
  }

  function openAssignCell(cell: CellManifest) {
    const existing = display.assignments.find((a) => a.cell_id === cell.cell_id);
    setModalCategoryChoice(existing?.category_id ?? '');
    setModalError(null);
    setModal({ kind: 'assign-cell', cell });
  }

  function openCreateChildCell(parentCell: CellManifest) {
    setCellName('');
    setCellQuestion('');
    setCellPurpose('');
    setCellScope('');
    setCellDelivery('');
    setModalError(null);
    setModal({ kind: 'create-child-cell', parentCell });
  }

  function openInitProject() {
    setInitRoot('');
    setInitName('');
    setInitQuestion('');
    setInitPurpose('');
    setInitScope('');
    setInitDelivery('');
    setInitForce(false);
    setInitConfirmForce(false);
    setModalError(null);
    setModal({ kind: 'init-project' });
  }

  async function handleDissolveCategory(cid: string) {
    if (displaySource === 'local-fallback' || !activeRoot) {
      commitLocalDisplay(dissolveDisplayCategory(display, cid));
      if (selectedCategoryId === cid) setSelectedCategoryId(null);
      return;
    }
    const prev = display;
    setOptimisticDisplay(dissolveDisplayCategory(prev, cid));
    try {
      await dissolveProjectCategory(activeRoot, cid);
      if (selectedCategoryId === cid) setSelectedCategoryId(null);
      await queryClient.invalidateQueries({ queryKey: projectQueries.display(activeRoot) });
    } catch {
      setOptimisticDisplay(null);
    }
  }

  async function handleUnassignCell(cellId: string) {
    if (!activeGraph) return;
    if (displaySource === 'local-fallback' || !activeRoot) {
      commitLocalDisplay(
        assignCellCategory(
          display,
          activeGraph.entry_cell_id,
          activeGraph.nodes,
          cellId,
          null,
        ),
      );
      return;
    }
    const prev = display;
    try {
      setOptimisticDisplay(
        assignCellCategory(prev, activeGraph.entry_cell_id, activeGraph.nodes, cellId, null),
      );
    } catch {
      // Let owner validate if local projection differs.
    }
    try {
      await assignProjectCellCategory(activeRoot, cellId, null);
      await queryClient.invalidateQueries({ queryKey: projectQueries.display(activeRoot) });
    } catch {
      setOptimisticDisplay(null);
    }
  }

  async function handleModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modal || modalSubmitting) return;
    setModalError(null);

    if (modal.kind === 'init-project') {
      const cleanRoot = initRoot.trim();
      if (!cleanRoot) {
        setModalError('请填写目标项目绝对路径');
        return;
      }
      if (initForce && !initConfirmForce) {
        setModalError('勾选强制初始化/合并后，请先勾选二次确认');
        return;
      }
      setModalSubmitting(true);
      try {
        const res = await initProject({
          root: cleanRoot,
          name: initName.trim() || null,
          question: initQuestion.trim() || null,
          purpose: initPurpose.trim() || null,
          scope: initScope.trim() || null,
          expected_delivery: initDelivery.trim() || null,
          force: initForce,
          confirm_force: initConfirmForce,
        });
        await queryClient.invalidateQueries({ queryKey: projectQueries.discovery });
        const createdProjectId = res.data?.project?.project_id;
        setModal(null);
        if (createdProjectId) {
          navigate(projectHref(createdProjectId));
        }
      } catch (err) {
        setModalError(extractOwnerErrorMessage(err, '初始化项目失败'));
      } finally {
        setModalSubmitting(false);
      }
      return;
    }

    if (modal.kind === 'create-child-cell') {
      if (!activeRoot || !activeProjectId) return;
      const cleanName = cellName.trim();
      const cleanQuestion = cellQuestion.trim();
      const cleanPurpose = cellPurpose.trim();
      const cleanScope = cellScope.trim();
      if (!cleanName || !cleanQuestion || !cleanPurpose || !cleanScope) {
        setModalError('请填写子分支名称、科学问题、研究目的与研究范围');
        return;
      }
      setModalSubmitting(true);
      try {
        const res = await createProjectCell(activeRoot, {
          parent_cell_id: modal.parentCell.cell_id,
          name: cleanName,
          question: cleanQuestion,
          purpose: cleanPurpose,
          scope: cleanScope,
          expected_delivery: cellDelivery.trim() || null,
        });
        await queryClient.invalidateQueries({ queryKey: projectQueries.graph(activeRoot) });
        const createdCellId = res.data?.cell_id;
        setModal(null);
        if (createdCellId) {
          handleSelectCell(activeProjectId, createdCellId);
        }
      } catch (err) {
        setModalError(extractOwnerErrorMessage(err, '创建子分支失败'));
      } finally {
        setModalSubmitting(false);
      }
      return;
    }

    if (!activeProjectId) return;

    if (displaySource === 'local-fallback' || !activeRoot) {
      try {
        if (modal.kind === 'create-cat') {
          commitLocalDisplay(createDisplayCategory(display, modalText, modal.parentCategoryId));
        } else if (modal.kind === 'rename-cat') {
          commitLocalDisplay(
            renameDisplayCategory(display, modal.category.category_id, modalText),
          );
        } else if (modal.kind === 'assign-cell' && activeGraph) {
          commitLocalDisplay(
            assignCellCategory(
              display,
              activeGraph.entry_cell_id,
              activeGraph.nodes,
              modal.cell.cell_id,
              modalCategoryChoice || null,
            ),
          );
        }
        setModal(null);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : '操作失败');
      }
      return;
    }

    setModalSubmitting(true);
    try {
      if (modal.kind === 'create-cat') {
        const clean = modalText.trim();
        if (!clean) {
          setModalError('分类名称不能为空');
          return;
        }
        await createProjectCategory(activeRoot, clean, modal.parentCategoryId);
        await queryClient.invalidateQueries({ queryKey: projectQueries.display(activeRoot) });
      } else if (modal.kind === 'rename-cat') {
        const clean = modalText.trim();
        if (!clean) {
          setModalError('分类名称不能为空');
          return;
        }
        setOptimisticDisplay(renameDisplayCategory(display, modal.category.category_id, clean));
        await renameProjectCategory(activeRoot, modal.category.category_id, clean);
        await queryClient.invalidateQueries({ queryKey: projectQueries.display(activeRoot) });
      } else if (modal.kind === 'assign-cell' && activeGraph) {
        const targetCategoryId = modalCategoryChoice || null;
        try {
          setOptimisticDisplay(
            assignCellCategory(
              display,
              activeGraph.entry_cell_id,
              activeGraph.nodes,
              modal.cell.cell_id,
              targetCategoryId,
            ),
          );
        } catch {
          // Owner remains authoritative for assignment validation.
        }
        await assignProjectCellCategory(activeRoot, modal.cell.cell_id, targetCategoryId);
        await queryClient.invalidateQueries({ queryKey: projectQueries.display(activeRoot) });
      }
      setModal(null);
    } catch (err) {
      setOptimisticDisplay(null);
      setModalError(extractOwnerErrorMessage(err, '操作失败'));
    } finally {
      setModalSubmitting(false);
    }
  }

  const projectsHealthState: OwnerHealthState = discoveryQuery.isLoading
    ? 'loading'
    : discoveryQuery.isError
      ? 'degraded'
      : 'connected';

  const coreHealthState: OwnerHealthState =
    meta?.tools?.core?.found === true
      ? 'connected'
      : meta?.tools?.core?.found === false
        ? 'unconfigured'
        : meta
          ? 'connected'
          : 'loading';

  const hubHealthState: OwnerHealthState = !workspaceName
    ? 'unconfigured'
    : hubStatusQuery.isLoading
      ? 'loading'
      : hubStatusQuery.isSuccess
        ? 'connected'
        : classifyOwnerError(hubStatusQuery.error);

  const runnerHealthState: OwnerHealthState = runnerQuery.isLoading
    ? 'loading'
    : runnerQuery.isSuccess
      ? 'connected'
      : classifyOwnerError(runnerQuery.error);

  const ownerHealthItems: OwnerHealthItem[] = [
    {
      id: 'projects',
      label: 'Projects',
      state: projectsHealthState,
      detail:
        projectsHealthState === 'connected'
          ? `已发现 ${discoveryQuery.data?.projects.length ?? 0} 个项目（${displaySource === 'owner' ? '分类已接通 Owner' : '分类本地回退'}）`
          : projectsHealthState === 'loading'
            ? '正在扫描科研项目…'
            : 'Projects 只读接口暂不可达',
    },
    {
      id: 'core',
      label: 'Core',
      state: coreHealthState,
      detail:
        coreHealthState === 'connected'
          ? 'bioharness-host 公开只读接口就绪'
          : '未在服务端 PATH 检测到 bioharness-host',
    },
    {
      id: 'hub',
      label: 'Modules Hub',
      state: hubHealthState,
      detail:
        hubHealthState === 'connected'
          ? 'Hub 管理与工具目录只读投影已连通'
          : hubHealthState === 'loading'
            ? '正在探测 Hub 状态…'
            : hubHealthState === 'unconfigured'
              ? '未配置或尚未开放生产 Hub 接口'
              : 'Modules Hub 暂不可达',
    },
    {
      id: 'receptor',
      label: 'Receptor',
      state: runnerHealthState,
      detail:
        runnerHealthState === 'connected'
          ? `已在线 · ${runnerQuery.data?.data.routes?.length ?? 0} 条路由`
          : runnerHealthState === 'loading'
            ? '正在探测 Receptor…'
            : runnerHealthState === 'unconfigured'
              ? '尚未配置或未启动（不影响只读浏览）'
              : 'Receptor 探活失败',
    },
  ];

  function handleRefreshOwners() {
    void discoveryQuery.refetch();
    void runnerQuery.refetch();
    if (workspaceName) void hubStatusQuery.refetch();
    if (activeRoot) {
      void graphQuery.refetch();
      void displayQuery.refetch();
    }
  }

  const sidebarNode = (
    <WorkspaceSidebar
      discovery={discoveryQuery.data}
      activeProjectId={activeProjectId}
      activeGraph={activeGraph}
      activeCellId={activeCellId}
      selectedCategoryId={selectedCategoryId}
      display={display}
      displaySource={displaySource}
      workspaceName={workspaceName}
      runtimeEnabled={runtimeEnabled}
      runnerState={runnerHealthState}
      activeConversationId={activeConversationId}
      onSelectProject={handleSelectProject}
      onSelectCell={handleSelectCell}
      onSelectCategory={(cid) => {
        setSelectedCategoryId(cid);
        if (isCompact) setMobileDrawer('right');
      }}
      onSelectConversation={handleSelectConversation}
      onCreateCategory={openCreateCategory}
      onRenameCategory={openRenameCategory}
      onDissolveCategory={(cid) => {
        void handleDissolveCategory(cid);
      }}
      onAssignCellModal={openAssignCell}
      onOpenSettings={() => switchMode('settings')}
    />
  );

  const rightPanelNode = (
    <RightPanel
      workspaceName={workspaceName}
      projectRoot={activeRoot}
      cells={activeGraph?.nodes ?? []}
      activeCell={activeCell}
      selectedCategory={selectedCategory}
      display={display}
      onRenameCategory={openRenameCategory}
      onAddSubcategory={(parentId) => openCreateCategory(parentId)}
      onDissolveCategory={(cid) => {
        void handleDissolveCategory(cid);
      }}
      onUnassignCell={(cellId) => {
        void handleUnassignCell(cellId);
      }}
      onSelectCell={(cid) => {
        if (activeProjectId) handleSelectCell(activeProjectId, cid);
      }}
      onCreateChildCell={openCreateChildCell}
      onMutated={() => {
        if (activeRoot) {
          void queryClient.invalidateQueries({ queryKey: projectQueries.graph(activeRoot) });
        }
      }}
    />
  );

  const canvasOrIndexNode =
    pid && activeProject?.manifest && activeRoot ? (
      <ProjectCanvas
        projectId={activeProject.manifest.project_id}
        projectName={activeProject.manifest.name}
        root={activeRoot}
        selectedCellId={activeCellId}
        display={display}
        onSelectCell={(cid) => handleSelectCell(activeProject.manifest!.project_id, cid)}
      />
    ) : (
      <ProjectIndexView
        onSelectProject={(id) => navigate(projectHref(id))}
        onOpenNewProject={openInitProject}
      />
    );

  const splitCanvasOrIndexNode =
    activeProject?.manifest && activeRoot ? (
      <ProjectCanvas
        projectId={activeProject.manifest.project_id}
        projectName={activeProject.manifest.name}
        root={activeRoot}
        selectedCellId={activeCellId}
        display={display}
        onSelectCell={(cid) => handleSelectCell(activeProject.manifest!.project_id, cid)}
      />
    ) : (
      <ProjectIndexView
        onSelectProject={(id) => navigate(projectHref(id))}
        onOpenNewProject={openInitProject}
      />
    );

  const chatNode = (
    <ChatWorkbench
      projectRoot={activeRoot}
      projectName={activeProject?.manifest?.name ?? null}
      cell={activeCell}
      conversationId={activeConversationId}
      runnerState={runnerHealthState}
      runnerInfo={runnerQuery.data?.data ?? null}
      onConversationChange={handleConversationChange}
      onNewConversation={handleNewConversation}
      onRefreshRunner={() => void runnerQuery.refetch()}
      onOpenSettings={() => switchMode('settings')}
      onSwitchCanvas={() => switchMode('canvas')}
    />
  );

  const mainStageNode =
    mode === 'chat' ? (
      chatNode
    ) : mode === 'split' ? (
      <Group orientation={isCompact ? 'vertical' : 'horizontal'} className="h-full w-full">
        <Panel defaultSize="52%" minSize="30%">
          {splitCanvasOrIndexNode}
        </Panel>
        <Separator
          className={cn(
            'bg-[var(--bh-border)] transition-colors hover:bg-[var(--bh-accent)]',
            isCompact ? 'h-[1px] w-full' : 'w-[1px]',
          )}
        />
        <Panel defaultSize="48%" minSize="30%">
          {chatNode}
        </Panel>
      </Group>
    ) : (
      canvasOrIndexNode
    );

  return (
    <div data-testid="bh-app-shell" className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bh-bg-app)]">
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-1.5 border-b border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2 sm:gap-3 sm:px-4">
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          {isCompact && mode !== 'settings' && (
            <Tooltip content="打开工作区导航抽屉" side="bottom">
              <Button
                variant="ghost"
                size="icon"
                data-testid="bh-mobile-nav-trigger"
                aria-label="打开工作区导航"
                onClick={() => setMobileDrawer((prev) => (prev === 'left' ? null : 'left'))}
              >
                <PanelLeft className="h-4 w-4" />
              </Button>
            </Tooltip>
          )}
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] bg-[var(--bh-accent)] text-[13px] font-bold text-white">
            B
          </span>
          <span className="hidden text-[14.5px] font-semibold tracking-tight text-[var(--bh-text-primary)] md:inline">
            BioHarness 科研工作台
          </span>
        </div>

        <div
          role="tablist"
          aria-label="主工作区视图切换"
          className="inline-flex min-w-0 items-center gap-0.5 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-0.5"
        >
          {(
            [
              ['chat', '对话工作台', '对话', '单栏科研对话工作台'],
              ['split', '分屏联动', '分屏', '研究画布与对话双栏联动'],
              ['canvas', '研究画布', '画布', '全幅项目研究分支画布'],
              ['settings', '设置中心', '设置', '全幅系统与模块设置中心'],
            ] as const
          ).map(([id, fullLabel, shortLabel, tip]) => (
            <Tooltip key={id} content={tip} side="bottom">
              <button
                type="button"
                role="tab"
                aria-selected={mode === id}
                data-testid={`bh-mode-${id}`}
                onClick={() => switchMode(id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 py-1 text-[12px] font-medium transition-colors duration-150 sm:px-3 sm:text-[13px]',
                  mode === id
                    ? 'border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] text-[var(--bh-text-primary)]'
                    : 'text-[var(--bh-text-secondary)] hover:text-[var(--bh-text-primary)]',
                )}
              >
                {id === 'settings' && <Settings className="hidden h-3.5 w-3.5 sm:inline" />}
                <span className="md:hidden">{shortLabel}</span>
                <span className="hidden md:inline">{fullLabel}</span>
              </button>
            </Tooltip>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <OwnerHealthStrip
            items={ownerHealthItems}
            onRefresh={handleRefreshOwners}
            refreshing={
              discoveryQuery.isFetching ||
              runnerQuery.isFetching ||
              hubStatusQuery.isFetching
            }
          />
          {user && (
            <Badge tone="muted" className="hidden lg:inline-flex">
              {user.username}
            </Badge>
          )}
          {isCompact && mode !== 'settings' && (
            <Tooltip content="打开右侧研究实况与工具面板" side="bottom">
              <Button
                variant="ghost"
                size="icon"
                data-testid="bh-mobile-inspector-trigger"
                aria-label="打开研究详情面板"
                onClick={() => setMobileDrawer((prev) => (prev === 'right' ? null : 'right'))}
              >
                <PanelRight className="h-4 w-4" />
              </Button>
            </Tooltip>
          )}
          <Tooltip
            content={isDark ? '切换为浅色主题（Notion Light）' : '切换为深色主题（Linear Dark）'}
            side="bottom"
          >
            <Button
              variant="outline"
              size="sm"
              className="px-2 sm:px-2.5"
              onClick={toggleTheme}
              data-testid="bh-theme-toggle"
              aria-label="切换深浅色主题"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isDark ? '浅色模式' : '深色模式'}</span>
            </Button>
          </Tooltip>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === 'settings' ? (
          <SettingsCenter workspaceName={workspaceName} />
        ) : isCompact ? (
          <div className="h-full w-full overflow-hidden">{mainStageNode}</div>
        ) : (
          <Group orientation="horizontal" className="h-full w-full">
            <Panel defaultSize="20%" minSize="15%" maxSize="30%">
              {sidebarNode}
            </Panel>

            <Separator className="w-[1px] bg-[var(--bh-border)] transition-colors hover:bg-[var(--bh-accent)]" />

            <Panel defaultSize="56%" minSize="35%">
              {mainStageNode}
            </Panel>

            <Separator className="w-[1px] bg-[var(--bh-border)] transition-colors hover:bg-[var(--bh-accent)]" />

            <Panel defaultSize="24%" minSize="18%" maxSize="36%">
              {rightPanelNode}
            </Panel>
          </Group>
        )}
      </div>

      {isCompact && mode !== 'settings' && (
        <>
          <Sheet
            open={mobileDrawer === 'left'}
            onOpenChange={(open) => !open && setMobileDrawer(null)}
          >
            <SheetContent
              side="left"
              title="工作区"
              subtitle="科研项目、分支树与会话"
              widthClassName="w-[300px]"
              bodyClassName="p-0 overflow-hidden"
              testId="bh-mobile-nav-sheet"
            >
              {sidebarNode}
            </SheetContent>
          </Sheet>

          <Sheet
            open={mobileDrawer === 'right'}
            onOpenChange={(open) => !open && setMobileDrawer(null)}
          >
            <SheetContent
              side="right"
              title="研究详情"
              subtitle="实况、项目文件、工具与设备"
              widthClassName="w-[340px]"
              bodyClassName="p-0 overflow-hidden"
              testId="bh-mobile-inspector-sheet"
            >
              {rightPanelNode}
            </SheetContent>
          </Sheet>
        </>
      )}

      <Dialog open={Boolean(modal)} onOpenChange={(open) => !open && setModal(null)}>
        {modal && (
          <DialogContent
            title={
              modal.kind === 'init-project'
                ? '初始化科研项目（ProjectStore.init）'
                : modal.kind === 'create-child-cell'
                  ? `从「${modal.parentCell.name}」新建研究分支`
                  : modal.kind === 'create-cat'
                    ? modal.parentCategoryId
                      ? '新建二级展示分类'
                      : '新建一级展示分类'
                    : modal.kind === 'rename-cat'
                      ? '重命名展示分类'
                      : `为「${modal.cell.name}」选择展示分类`
            }
            description={
              modal.kind === 'init-project'
                ? '在已授权的扫描根目录下创建新科研项目；如勾选强制初始化，需显式二次确认。'
                : modal.kind === 'create-child-cell'
                  ? '创建当前分支的子研究分支（Cell），由 Projects 公开接口持久化树结构与研究意图。'
                  : '展示分类仅用于界面分组收纳，不影响科研树父子归属或任何 Core/T3 状态。'
            }
          >
            <form onSubmit={handleModalSubmit} className="space-y-3">
              {modal.kind === 'init-project' ? (
                <div className="space-y-2.5" data-testid="bh-init-project-form">
                  <Input
                    value={initRoot}
                    onChange={(e) => setInitRoot(e.target.value)}
                    placeholder="项目绝对路径（须位于扫描根内，如 /srv/research/proj-a）"
                    aria-label="项目绝对路径"
                    autoFocus
                  />
                  <Input
                    value={initName}
                    onChange={(e) => setInitName(e.target.value)}
                    placeholder="项目名称"
                    aria-label="项目名称"
                  />
                  <Input
                    value={initQuestion}
                    onChange={(e) => setInitQuestion(e.target.value)}
                    placeholder="科学问题（question）"
                    aria-label="科学问题"
                  />
                  <Input
                    value={initPurpose}
                    onChange={(e) => setInitPurpose(e.target.value)}
                    placeholder="研究目的（purpose）"
                    aria-label="研究目的"
                  />
                  <Input
                    value={initScope}
                    onChange={(e) => setInitScope(e.target.value)}
                    placeholder="研究范围（scope）"
                    aria-label="研究范围"
                  />
                  <Input
                    value={initDelivery}
                    onChange={(e) => setInitDelivery(e.target.value)}
                    placeholder="预期交付（可选）"
                    aria-label="预期交付"
                  />
                  <div className="space-y-1.5 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-2.5 text-[12px]">
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--bh-text-secondary)]">
                      <input
                        type="checkbox"
                        checked={initForce}
                        onChange={(e) => {
                          setInitForce(e.target.checked);
                          if (!e.target.checked) setInitConfirmForce(false);
                        }}
                        data-testid="bh-init-force-checkbox"
                      />
                      <span>强制初始化 / 合并单内嵌项目（force）</span>
                    </label>
                    {initForce && (
                      <label className="flex cursor-pointer items-center gap-2 pl-5 text-[var(--bh-amber)]">
                        <input
                          type="checkbox"
                          checked={initConfirmForce}
                          onChange={(e) => setInitConfirmForce(e.target.checked)}
                          data-testid="bh-init-confirm-force-checkbox"
                        />
                        <span>我已确认执行 force 操作（二次确认）</span>
                      </label>
                    )}
                  </div>
                </div>
              ) : modal.kind === 'create-child-cell' ? (
                <div className="space-y-2.5" data-testid="bh-create-child-cell-form">
                  <Input
                    value={cellName}
                    onChange={(e) => setCellName(e.target.value)}
                    placeholder="子分支名称"
                    aria-label="子分支名称"
                    autoFocus
                  />
                  <Input
                    value={cellQuestion}
                    onChange={(e) => setCellQuestion(e.target.value)}
                    placeholder="科学问题（question）"
                    aria-label="子分支科学问题"
                  />
                  <Input
                    value={cellPurpose}
                    onChange={(e) => setCellPurpose(e.target.value)}
                    placeholder="研究目的（purpose）"
                    aria-label="子分支研究目的"
                  />
                  <Input
                    value={cellScope}
                    onChange={(e) => setCellScope(e.target.value)}
                    placeholder="研究范围（scope）"
                    aria-label="子分支研究范围"
                  />
                  <Input
                    value={cellDelivery}
                    onChange={(e) => setCellDelivery(e.target.value)}
                    placeholder="预期交付（可选）"
                    aria-label="子分支预期交付"
                  />
                </div>
              ) : modal.kind === 'assign-cell' ? (
                <select
                  aria-label="目标展示分类"
                  value={modalCategoryChoice}
                  onChange={(e) => setModalCategoryChoice(e.target.value)}
                  className="w-full rounded-[6px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] px-2.5 py-2 text-[13.5px] text-[var(--bh-text-primary)]"
                >
                  <option value="">未分类（直接显示在入口下）</option>
                  {display.categories.map((c) => (
                    <option key={c.category_id} value={c.category_id}>
                      {c.parent_category_id ? `↳ ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  value={modalText}
                  onChange={(e) => setModalText(e.target.value)}
                  placeholder="输入分类名称…"
                  autoFocus
                />
              )}

              {modalError && (
                <p role="alert" className="text-[12.5px] text-[var(--bh-red)]">
                  {modalError}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={modalSubmitting} onClick={() => setModal(null)}>
                  取消
                </Button>
                <Button type="submit" variant="primary" disabled={modalSubmitting}>
                  {modalSubmitting ? '提交中…' : '确认'}
                </Button>
              </div>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
