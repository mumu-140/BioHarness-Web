/**
 * BioHarness workspace selector, @rc-component/tree Governance research hierarchy,
 * conversations list, and open requests seated inside LibreChat's adopted UnifiedSidebar
 * (not upstream LibreChat code).
 */
import React, { memo, Suspense, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Tree from '@rc-component/tree';
import type { DataNode, Key } from '@rc-component/tree/lib/interface';
import { ChevronDown, ChevronRight, Database, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Sidebar as SidebarGlyph, Skeleton, Spinner } from '@librechat/client';
import { CLOSE_SIDEBAR_ID } from '~/components/Chat/Menus/OpenSidebar';
import useDrawerViewport from '~/hooks/Nav/useDrawerViewport';
import useSidebarToggle from '~/hooks/Nav/useSidebarToggle';
import { lazyWithRecovery } from '~/lib/assets/lazy';
import { useAuthContext } from '~/hooks/AuthContext';
import { cn } from '~/utils';
import type {
  OpenRequestsData,
  Snapshot,
  TreeData,
  TreeScopeNode,
  WorkspaceConversation,
} from './bioharness';
import {
  bhKeys,
  extractOpenRequests,
  extractTreeProjects,
  extractTreeScopes,
  fetchConversations,
  fetchView,
} from './bioharness';
import { useBioHarnessWorkspace } from './workspace';
import BioHarnessSelect from './BioHarnessSelect';
import BioHarnessProjectDirectoryPicker from './BioHarnessProjectDirectoryPicker';
import { formatCompactTime, formatPhaseLabel, formatRunStateLabel, useBhText } from './i18n';

const AccountSettings = lazyWithRecovery(() => import('~/components/Nav/AccountSettings'));

/** Run states that earn a dot beside a conversation; everything else stays quiet. */
const RUN_DOT: Record<string, string> = {
  RUNNING: 'bh-dot--live',
  FAILED: 'bh-dot--error',
  INTERRUPTED: 'bh-dot--warn',
};

export interface ResearchTreeEntry extends DataNode {
  key: string;
  nodeKind: 'scope' | 'request';
  scopeId?: string;
  requestId?: string;
  children?: ResearchTreeEntry[];
}

/** Projects Governance `views/tree` arbitrary-depth scope hierarchy into @rc-component/tree DataNodes. */
export function buildResearchTreeNodes(
  scopes: TreeScopeNode[],
  opts?: {
    zh?: boolean;
    onCreateSubproject?: (parentScopeId: string) => void;
    onAskInScope?: (scopeId: string) => void;
  },
): {
  nodes: ResearchTreeEntry[];
  allScopeKeys: string[];
} {
  if (scopes.length === 0) {
    return { nodes: [], allScopeKeys: [] };
  }
  const byId = new Map<string, ResearchTreeEntry>();
  const allScopeKeys: string[] = [];

  for (const scope of scopes) {
    const key = `scope:${scope.scope_id}`;
    allScopeKeys.push(key);
    const reqChildren: ResearchTreeEntry[] = (scope.requests ?? []).map((req) => ({
      key: `req:${req.request_id}`,
      nodeKind: 'request',
      scopeId: scope.scope_id,
      requestId: req.request_id,
      isLeaf: true,
      title: (
        <span
          className="text-text-secondary inline-flex min-w-0 items-center gap-1.5 text-[13px]"
          data-testid={`bh-tree-req-${req.request_id}`}
          title={req.request_status ? `${req.request_id} · ${req.request_status}` : req.request_id}
        >
          <span className="truncate font-mono text-xs">{req.request_id}</span>
        </span>
      ),
    }));
    const label = scope.title || scope.name || scope.scope_id;
    byId.set(scope.scope_id, {
      key,
      nodeKind: 'scope',
      scopeId: scope.scope_id,
      title: (
        <span
          className="group/scope inline-flex w-full min-w-0 items-center justify-between gap-1 text-[14px]"
          data-testid={`bh-tree-scope-${scope.scope_id}`}
          title={scope.objective || scope.scope_id}
        >
          <span className="inline-flex min-w-0 items-center gap-1">
            <span className="text-text-primary truncate">{label}</span>
            {typeof scope.request_count === 'number' && (
              <span className="text-text-tertiary bh-tnum shrink-0 text-xs">{scope.request_count}</span>
            )}
          </span>
          {(opts?.onCreateSubproject || opts?.onAskInScope) && (
            <span className="inline-flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/scope:opacity-100">
              {opts?.onCreateSubproject && (
                <button
                  type="button"
                  data-testid={`bh-new-subproject-btn-${scope.scope_id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    opts.onCreateSubproject?.(scope.scope_id);
                  }}
                  className="text-text-secondary hover:text-text-primary rounded-full px-1.5 py-0.5 text-xs hover:bg-black/5"
                  title={opts.zh ? `在 ${scope.scope_id} 下新建子项目` : `New sub-project under ${scope.scope_id}`}
                >
                  {opts.zh ? '子项目' : 'Sub'}
                </button>
              )}
              {opts?.onAskInScope && (
                <button
                  type="button"
                  data-testid={`bh-ask-in-scope-btn-${scope.scope_id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    opts.onAskInScope?.(scope.scope_id);
                  }}
                  className="text-text-secondary hover:text-text-primary rounded-full px-1.5 py-0.5 text-xs hover:bg-black/5"
                  title={opts.zh ? `在 ${scope.scope_id} 中发起新问题` : `Ask in ${scope.scope_id}`}
                >
                  {opts.zh ? '提问' : 'Ask'}
                </button>
              )}
            </span>
          )}
        </span>
      ),
      children: reqChildren,
    });
  }

  const roots: ResearchTreeEntry[] = [];
  for (const scope of scopes) {
    const entry = byId.get(scope.scope_id)!;
    const parentId = scope.parent_scope_id ?? (
      Array.isArray(scope.path) && scope.path.length > 1
        ? scope.path[scope.path.length - 2]
        : null
    );
    if (parentId && parentId !== scope.scope_id && byId.has(parentId)) {
      const parent = byId.get(parentId)!;
      parent.children = [...(parent.children ?? []), entry];
    } else {
      roots.push(entry);
    }
  }

  return { nodes: roots, allScopeKeys };
}

function SectionHeading({
  title,
  onRefresh,
  refreshLabel,
  action,
}: {
  title: string;
  onRefresh?: () => void;
  refreshLabel: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="group/heading flex h-8 items-center justify-between gap-1 px-2.5">
      <h3 className="bh-side-heading">{title}</h3>
      <span className="flex items-center gap-0.5">
        {onRefresh && (
          <button
            type="button"
            aria-label={refreshLabel}
            title={refreshLabel}
            onClick={onRefresh}
            className="text-text-tertiary hover:text-text-primary flex h-6 w-6 items-center justify-center rounded-full opacity-0 transition-opacity hover:bg-black/5 focus-visible:opacity-100 group-hover/heading:opacity-100"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
        {action}
      </span>
    </div>
  );
}

function QuietLine({ children, testId, role }: { children: React.ReactNode; testId?: string; role?: string }) {
  return (
    <p className="text-text-tertiary px-2.5 py-1 text-[13px] leading-snug" data-testid={testId} role={role}>
      {children}
    </p>
  );
}

const BioHarnessSidebarSection = memo(function BioHarnessSidebarSection() {
  const { zh, tr } = useBhText();
  const { conversationId: routeConversationId } = useParams();
  const isSmallScreen = useDrawerViewport();
  const { setSidebarOpen } = useSidebarToggle();
  const {
    meta,
    metaLoading,
    metaError,
    service,
    workspaces,
    workspace,
    selectedRequestId,
    selectedScopeId,
    linkedConversationId,
    selectWorkspace,
    selectScope,
    openConversation,
    openNewResearch,
    openWorkflowView,
    openCapabilitiesView,
    openModelSettings,
  } = useBioHarnessWorkspace();

  const runtimeEnabled = meta?.runtime?.enabled === true;
  const chatRoute = meta?.ordinary_chat?.route;
  const ordinaryChat = Boolean(chatRoute && workspace === chatRoute);
  const historyOnly = Boolean(workspace && meta?.workspace_details?.[workspace]?.history_only);
  const activeConversationId = routeConversationId ?? linkedConversationId;
  const queryClient = useQueryClient();
  const [selectAfterImport, setSelectAfterImport] = useState<string | null>(null);
  useEffect(() => {
    if (selectAfterImport && workspaces.includes(selectAfterImport)) {
      selectWorkspace(selectAfterImport);
      setSelectAfterImport(null);
    }
  }, [selectAfterImport, workspaces, selectWorkspace]);

  // The account menu needs the app's auth provider; isolated renders (tests) go without it.
  let hasAuth = false;
  try {
    hasAuth = Boolean(useAuthContext()?.isAuthenticated);
  } catch {
    hasAuth = false;
  }

  const conversationsQuery = useQuery<WorkspaceConversation[]>({
    queryKey: bhKeys.conversations(service ?? 'svc', workspace ?? ''),
    queryFn: () => fetchConversations(workspace!),
    enabled: Boolean(service && workspace && runtimeEnabled),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  const openRequestsQuery = useQuery<Snapshot<OpenRequestsData>>({
    queryKey: bhKeys.view(service ?? 'svc', workspace ?? '', 'open'),
    queryFn: () => fetchView<OpenRequestsData>(workspace!, 'open'),
    enabled: Boolean(service && workspace && !ordinaryChat),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  useEffect(() => {
    setSelectedProjectId(null);
  }, [workspace]);

  const treeQuery = useQuery<Snapshot<TreeData>>({
    queryKey: bhKeys.view(
      service ?? 'svc',
      workspace ?? '',
      'tree',
      selectedProjectId ? { project_id: selectedProjectId } : {},
    ),
    queryFn: () =>
      fetchView<TreeData>(
        workspace!,
        'tree',
        selectedProjectId ? { project_id: selectedProjectId } : {},
      ),
    enabled: Boolean(service && workspace && !ordinaryChat),
    staleTime: 20_000,
    refetchOnWindowFocus: false,
  });

  const conversations = conversationsQuery.data ?? [];
  const openRequests = extractOpenRequests(openRequestsQuery.data);
  const openListIncomplete = Boolean(openRequestsQuery.data?.data?.may_be_incomplete);
  const openListSourceMessage = openRequestsQuery.data?.data?.source_message ?? null;
  const treeProjects = useMemo(() => extractTreeProjects(treeQuery.data), [treeQuery.data]);
  const treeScopes = useMemo(() => extractTreeScopes(treeQuery.data), [treeQuery.data]);
  const closeDrawerIfMobile = () => {
    if (isSmallScreen) {
      setSidebarOpen(false);
    }
  };

  const { nodes: treeNodes, allScopeKeys } = useMemo(
    () =>
      buildResearchTreeNodes(treeScopes, {
        zh,
        onCreateSubproject: (parentId) => {
          openNewResearch({ scopeDraft: { mode: 'new', parentId } });
          closeDrawerIfMobile();
        },
        onAskInScope: (scopeId) => {
          openNewResearch({ scopeDraft: { mode: 'existing', scopeId }, scopeId });
          closeDrawerIfMobile();
        },
      }),
    [treeScopes, zh, openNewResearch, isSmallScreen, setSidebarOpen],
  );
  const treeGoalChanges = treeQuery.data?.ok ? (treeQuery.data.data?.goal_version_changes ?? []) : [];
  const treeRelatedLinks = treeQuery.data?.ok ? (treeQuery.data.data?.related_requests ?? []) : [];

  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);
  useEffect(() => {
    setExpandedKeys(allScopeKeys);
  }, [workspace, allScopeKeys.join('|')]);

  const selectedTreeKeys = useMemo<Key[]>(() => {
    if (selectedRequestId) {
      return [`req:${selectedRequestId}`];
    }
    if (selectedScopeId) {
      return [`scope:${selectedScopeId}`];
    }
    return [];
  }, [selectedRequestId, selectedScopeId]);

  const handleSelectRequest = (reqId: string, scopeId?: string | null) => {
    if (!runtimeEnabled) {
      openWorkflowView({ requestId: reqId, conversationId: null });
      closeDrawerIfMobile();
      return;
    }
    const existing = conversations.find((c) => c.request_id === reqId);
    if (existing) {
      openConversation(existing.id, { requestId: reqId, scopeId });
    } else {
      openNewResearch({ requestId: reqId, scopeId });
    }
    closeDrawerIfMobile();
  };

  const startNewProject = () => {
    openNewResearch({ scopeDraft: { mode: 'new' } });
    closeDrawerIfMobile();
  };

  return (
    <div className="flex h-full min-h-0 flex-col text-sm" data-testid="bh-sidebar">
      {/* Product mark and the one collapse control (the rail is hidden while the panel is open). */}
      {!isSmallScreen && (
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 px-4">
          <span className="text-text-primary text-[15px] font-semibold tracking-[-0.01em]">BioHarness</span>
          <button
            type="button"
            id={CLOSE_SIDEBAR_ID}
            data-testid="close-sidebar-button"
            aria-label={tr('收起侧栏', 'Close sidebar')}
            title={tr('收起侧栏', 'Close sidebar')}
            aria-expanded={true}
            aria-controls="chat-history-nav"
            onClick={() => setSidebarOpen(false)}
            className="text-text-secondary hover:text-text-primary flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/5"
          >
            <SidebarGlyph aria-hidden="true" className="h-[18px] w-[18px] rtl:-scale-x-100" />
          </button>
        </div>
      )}

      {/* Workspace: one low-key row that opens the native picker. */}
      <div className={cn('shrink-0 px-2', isSmallScreen && 'pt-3')}>
        {metaLoading ? (
          <div className="text-text-tertiary flex h-8 items-center gap-2 px-2.5 text-[13px]">
            <Spinner className="h-3.5 w-3.5" />
            <span>{tr('正在读取工作区…', 'Loading workspaces…')}</span>
          </div>
        ) : metaError ? (
          <QuietLine role="alert">{tr('无法读取服务信息。', 'Failed to load service metadata.')}</QuietLine>
        ) : (
          <label
            className="flex h-8 items-center gap-2 px-2.5"
            title={tr(`数据来源：Core 工作区 ${workspace ?? ''}`, `Core workspace: ${workspace ?? ''}`)}
          >
            <span className="text-text-tertiary shrink-0 text-[13px]">{tr('工作区', 'Workspace')}</span>
            <BioHarnessSelect quiet
              aria-label={tr('数据来源环境', 'Workspace')}
              data-testid="bh-workspace-select"
              value={workspace ?? ''}
              onChange={(e) => {
                selectWorkspace(e.target.value);
                closeDrawerIfMobile();
              }}
              className="h-7 min-w-0 text-[13px] text-[color:var(--bh-text)]"
            >
              {chatRoute && <option value={chatRoute}>{tr('普通聊天', 'Chat')}</option>}
              {workspaces.map((ws) => (
                <option key={ws} value={ws}>
                  {meta?.workspace_details?.[ws]?.history_only ? tr('历史：', 'History: ') : tr('研究：', 'Research: ')}{meta?.workspace_details?.[ws]?.display_name ?? ws}{meta?.workspace_details?.[ws]?.location_status === 'unavailable' ? tr('（目录不可用）', ' (directory unavailable)') : ''}
                </option>
              ))}
            </BioHarnessSelect>
            <span className="sr-only" data-testid="bh-active-model-label">
              {runtimeEnabled
                ? meta?.runtime?.model || tr('已配置默认模型', 'Model configured')
                : tr('只读模式（模型运行时未启用）', 'Runtime disabled (read-only)')}
            </span>
          </label>
        )}
      </div>

      {meta?.project_directory_import?.enabled && (
        <BioHarnessProjectDirectoryPicker
          service={service}
          onConnected={(id) => {
            setSelectAfterImport(id);
            void queryClient.invalidateQueries({ queryKey: bhKeys.meta() });
          }}
        />
      )}

      <div className="shrink-0 px-3 pb-2 pt-2">
        <button
          type="button"
          data-testid="bh-new-research-btn"
          className="bg-surface-primary text-text-primary hover:bg-surface-card-hover flex h-9 w-full items-center gap-2 rounded-full px-3.5 text-[14px] font-medium shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)] transition-colors"
          onClick={() => {
            openNewResearch();
            closeDrawerIfMobile();
          }}
        >
          <Plus className="h-4 w-4 shrink-0 text-[color:var(--bh-accent)]" aria-hidden="true" />
          <span className="truncate">{ordinaryChat ? tr('新对话', 'New chat') : tr('新研究', 'New research')}</span>
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-4 pt-2">
        {/* Governance research tree (@rc-component/tree 1.5.3) */}
        {!ordinaryChat && <section aria-label={tr('研究项目', 'Research projects')} data-testid="bh-research-tree-section">
          <SectionHeading
            title={tr('研究项目', 'Projects')}
            refreshLabel={tr('刷新研究项目', 'Refresh research tree')}
            onRefresh={() => void treeQuery.refetch()}
            action={
              runtimeEnabled && !historyOnly ? (
                <button
                  type="button"
                  data-testid="bh-new-project-btn"
                  onClick={startNewProject}
                  aria-label={tr('新建研究项目', 'New research project')}
                  title={tr('以第一个真实科学问题建立研究项目', 'Create a project with your first real scientific question')}
                  className="text-text-secondary hover:text-text-primary flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-black/5"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null
            }
          />
          {treeQuery.isLoading ? (
            <div className="space-y-1.5 px-2.5 py-1">
              <Skeleton className="h-4 w-3/4 rounded-full" />
              <Skeleton className="h-4 w-1/2 rounded-full" />
            </div>
          ) : treeQuery.isError ? (
            <QuietLine role="alert">{tr('研究项目暂时无法读取。', 'Research tree unavailable.')}</QuietLine>
          ) : treeNodes.length === 0 && treeProjects.length > 0 ? (
            <div data-testid="bh-project-list">
              <ul>
                {treeProjects.map((proj) => (
                  <li key={proj.scope_id}>
                    <button
                      type="button"
                      data-testid={`bh-project-item-${proj.scope_id}`}
                      onClick={() => {
                        setSelectedProjectId(proj.scope_id);
                        selectScope(proj.scope_id);
                      }}
                      className="bh-side-row justify-between"
                      title={proj.objective || proj.scope_id}
                    >
                      <span className="truncate">{proj.title || proj.name || proj.scope_id}</span>
                      {typeof proj.request_count === 'number' && (
                        <span className="text-text-tertiary bh-tnum shrink-0 text-xs">{proj.request_count}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : treeNodes.length === 0 ? (
            <p
              data-testid="bh-empty-projects-card"
              className="text-text-tertiary px-2.5 py-1 text-[13px] leading-snug"
            >
              {tr('还没有研究项目。', 'No research projects yet.')}
              {runtimeEnabled && !historyOnly && (
                <button
                  type="button"
                  data-testid="bh-empty-new-project-btn"
                  onClick={startNewProject}
                  className="text-text-secondary hover:text-text-primary ms-1 underline-offset-2 hover:underline"
                >
                  {tr('新建一个', 'Create one')}
                </button>
              )}
            </p>
          ) : (
            <div className="bh-rc-tree text-[14px]" data-testid="bh-research-tree">
              {selectedProjectId && (
                <div className="flex h-8 items-center justify-between gap-1 px-2.5 text-[13px]">
                  <span className="text-text-secondary truncate" title={selectedProjectId}>
                    {selectedProjectId}
                  </span>
                  <button
                    type="button"
                    data-testid="bh-projects-back-btn"
                    onClick={() => setSelectedProjectId(null)}
                    className="text-text-secondary hover:text-text-primary shrink-0 text-[13px]"
                  >
                    {tr('全部项目', 'All projects')}
                  </button>
                </div>
              )}
              <Tree<ResearchTreeEntry>
                treeData={treeNodes}
                draggable={false}
                selectable={true}
                expandedKeys={expandedKeys}
                selectedKeys={selectedTreeKeys}
                onExpand={(keys) => setExpandedKeys(keys)}
                onSelect={(_keys, info) => {
                  const node = info.node as unknown as ResearchTreeEntry;
                  if (node.nodeKind === 'request' && node.requestId) {
                    handleSelectRequest(node.requestId, node.scopeId ?? null);
                  } else if (node.nodeKind === 'scope' && node.scopeId) {
                    selectScope(node.scopeId);
                  }
                }}
                switcherIcon={({ expanded, isLeaf }) => {
                  if (isLeaf) {
                    return <span className="inline-block w-3" />;
                  }
                  return expanded ? (
                    <ChevronDown className="text-text-tertiary inline h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="text-text-tertiary inline h-3 w-3" aria-hidden="true" />
                  );
                }}
                showIcon={false}
              />
              {(treeGoalChanges.length > 0 || treeRelatedLinks.length > 0) && (
                <p
                  data-testid="bh-tree-context-note"
                  className="text-text-tertiary px-2.5 pt-1 text-xs leading-snug"
                  title={tr('仅作参考背景，不是门槛', 'Advisory context, not a gate')}
                >
                  {[
                    treeGoalChanges.length > 0
                      ? tr(`${treeGoalChanges.length} 处上级目标版本变化`, `${treeGoalChanges.length} ancestor goal-version diff(s)`)
                      : null,
                    treeRelatedLinks.length > 0
                      ? tr(`${treeRelatedLinks.length} 条相关请求`, `${treeRelatedLinks.length} related link(s)`)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(tr('，', ', '))}
                </p>
              )}
            </div>
          )}
        </section>}

        {!runtimeEnabled && (
          <QuietLine testId="bh-runtime-unavailable">
            {tr('只读模式：模型运行时未启用。', 'Read-only: the native model runtime is disabled.')}
          </QuietLine>
        )}
        {runtimeEnabled && (
          <section aria-label={tr('最近对话', 'Recent conversations')} data-testid="bh-conversations-section">
            <SectionHeading
              title={tr('最近对话', 'Recent')}
              refreshLabel={tr('刷新最近对话', 'Refresh conversations')}
              onRefresh={() => void conversationsQuery.refetch()}
            />
            {conversationsQuery.isLoading ? (
              <div className="space-y-1.5 px-2.5 py-1">
                <Skeleton className="h-4 w-4/5 rounded-full" />
                <Skeleton className="h-4 w-3/5 rounded-full" />
              </div>
            ) : conversations.length === 0 ? (
              <QuietLine>{tr('还没有对话。', 'No conversations yet.')}</QuietLine>
            ) : (
              <ul data-testid="bh-conversations-list">
                {conversations.map((convo) => {
                  const active = activeConversationId === convo.id;
                  const dot = convo.last_run_state ? RUN_DOT[convo.last_run_state] : undefined;
                  const matchingOpen = convo.request_id
                    ? openRequests.find((r) => r.request_id === convo.request_id)
                    : undefined;
                  const readableTitle =
                    convo.first_message ||
                    matchingOpen?.question ||
                    convo.request_id ||
                    convo.id.slice(0, 10);
                  const updatedLabel = formatCompactTime(convo.updated_at || convo.created_at, zh);
                  const runLabel = formatRunStateLabel(convo.last_run_state, zh);
                  return (
                    <li key={convo.id}>
                      <button
                        type="button"
                        data-testid={`bh-convo-item-${convo.id}`}
                        aria-current={active ? 'true' : undefined}
                        title={[
                          readableTitle,
                          matchingOpen?.scope_id ? tr(`项目：${matchingOpen.scope_id}`, `Project: ${matchingOpen.scope_id}`) : null,
                          convo.request_id || convo.id,
                          convo.last_model,
                          runLabel || null,
                        ].filter(Boolean).join('\n')}
                        onClick={() => {
                          openConversation(convo.id, {
                            requestId: convo.request_id,
                            scopeId: matchingOpen?.scope_id ?? undefined,
                          });
                          closeDrawerIfMobile();
                        }}
                        className="bh-side-row"
                      >
                        <span className="min-w-0 flex-1 truncate">{readableTitle}</span>
                        {dot && (
                          <span className={cn('bh-dot', dot)} aria-label={runLabel} role="img" />
                        )}
                        {updatedLabel && (
                          <span className="text-text-tertiary bh-tnum shrink-0 text-xs font-normal">
                            {updatedLabel}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <section aria-label={tr('进行中', 'In progress')} data-testid="bh-open-requests-section">
          <SectionHeading
            title={tr('进行中', 'In progress')}
            refreshLabel={tr('刷新进行中的请求', 'Refresh open requests')}
            onRefresh={() => void openRequestsQuery.refetch()}
          />
          {openRequestsQuery.isLoading ? (
            <div className="px-2.5 py-1">
              <Skeleton className="h-4 w-2/3 rounded-full" />
            </div>
          ) : openRequestsQuery.isError ? (
            <QuietLine role="alert">{tr('进行中的请求暂时无法读取。', 'Open requests unavailable.')}</QuietLine>
          ) : openRequests.length === 0 ? (
            <QuietLine testId="bh-open-requests-list">{tr('没有进行中的请求。', 'Nothing in progress.')}</QuietLine>
          ) : (
            <ul data-testid="bh-open-requests-list">
              {openRequests.map((req) => {
                const selected = selectedRequestId === req.request_id;
                const boundConvo = conversations.find((c) => c.request_id === req.request_id);
                return (
                  <li key={req.request_id}>
                    <button
                      type="button"
                      data-testid={`bh-open-req-${req.request_id}`}
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => handleSelectRequest(req.request_id, req.scope_id ?? null)}
                      title={[
                        req.request_id,
                        req.scope_id ? tr(`项目：${req.scope_id}`, `Project: ${req.scope_id}`) : tr('独立问题', 'Unscoped'),
                        boundConvo ? null : tr('尚未建立对话', 'No conversation yet'),
                      ].filter(Boolean).join('\n')}
                      className="bh-side-row"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {req.question || req.original_task_text || req.request_id}
                      </span>
                      {!req.scope_id && (
                        <span data-testid={`bh-open-req-unscoped-${req.request_id}`} className="sr-only">
                          {tr('独立', 'unscoped')}
                        </span>
                      )}
                      {req.phase && (
                        <span className="text-text-tertiary shrink-0 text-xs font-normal">
                          {formatPhaseLabel(req.phase, zh)}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {openListIncomplete && (
            <p
              data-testid="bh-open-list-incomplete"
              className="text-text-tertiary px-2.5 pt-1 text-xs leading-snug"
              title={openListSourceMessage ? `Core: ${openListSourceMessage}` : undefined}
            >
              {tr('列表可能不完整。', 'This list may be incomplete.')}
            </p>
          )}
        </section>
      </div>

      {/* Secondary entries live together at the foot of the sidebar. */}
      <div className="border-t-[color:var(--bh-hairline)] flex shrink-0 items-center gap-1 border-t px-2 py-2">
        <div className="min-w-0 flex-1" data-testid="bh-sidebar-capabilities-btn">
          <button
            type="button"
            data-testid="bh-tab-capabilities"
            onClick={() => {
              openCapabilitiesView();
              closeDrawerIfMobile();
            }}
            title={tr('记忆、能力与项目文档', 'Memory, capabilities and project documents')}
            className="bh-side-row text-text-secondary"
          >
            <Database className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{tr('记忆与能力', 'Memory & Capabilities')}</span>
          </button>
        </div>
        <button
          type="button"
          data-testid="bh-sidebar-models-btn"
          onClick={() => {
            closeDrawerIfMobile();
            openModelSettings();
          }}
          aria-label={tr('模型设置', 'Model settings')}
          title={tr('模型设置', 'Model settings')}
          className="text-text-secondary hover:text-text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-black/5"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
        {!isSmallScreen && hasAuth && (
          <Suspense fallback={<Skeleton className="h-9 w-9 rounded-full" />}>
            <AccountSettings collapsed />
          </Suspense>
        )}
      </div>
    </div>
  );
});

export default BioHarnessSidebarSection;
