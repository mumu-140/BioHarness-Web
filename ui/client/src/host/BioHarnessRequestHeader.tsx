/**
 * Shared single-row glass header across BioHarness routes: the research title, the primary
 * view segmented control, and a quiet status cluster (not upstream LibreChat code).
 */
import React, { memo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CornerUpLeft, PanelRight, Play, SlidersHorizontal } from 'lucide-react';
import { useMediaQuery } from '@librechat/client';
import OpenSidebar from '~/components/Chat/Menus/OpenSidebar';
import { cn } from '~/utils';
import type { NowData, Snapshot, WorkspaceConversation } from './bioharness';
import { bhKeys, fetchConversations, fetchView } from './bioharness';
import { useBioHarnessWorkspace } from './workspace';
import { useBhText } from './i18n';

export type BioHarnessPrimaryTab = 'conversation' | 'workflow' | 'evidence' | 'executions' | 'capabilities';

export interface BioHarnessRequestHeaderProps {
  activeTab: BioHarnessPrimaryTab;
  requestId: string | null;
  conversationId: string | null;
  activeRunId?: string | null;
  cancelRequested?: boolean;
  sseConnected?: boolean;
  showContinueFromCore?: boolean;
  continueDisabled?: boolean;
  onContinueFromCore?: () => void;
  /** Right-side activity panel (conversation route only). */
  activityOpen?: boolean;
  onToggleActivity?: () => void;
}

type HeaderStatus = 'running' | 'cancelling' | 'delivered' | 'live' | 'connecting' | null;

const BioHarnessRequestHeader = memo(function BioHarnessRequestHeader({
  activeTab,
  requestId,
  conversationId,
  activeRunId = null,
  cancelRequested = false,
  sseConnected,
  showContinueFromCore = false,
  continueDisabled = false,
  onContinueFromCore,
  activityOpen = false,
  onToggleActivity,
}: BioHarnessRequestHeaderProps) {
  const isSmallScreen = useMediaQuery('(max-width: 767px)');
  const { tr } = useBhText();
  const {
    meta,
    service,
    workspace,
    selectedScopeId,
    openConversation,
    openNewResearch,
    openWorkflowView,
    openEvidenceView,
    openExecutionsView,
    openModelSettings,
  } = useBioHarnessWorkspace();

  const runtimeEnabled = meta?.runtime?.enabled === true;
  const activeModel = meta?.runtime?.model ?? null;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Shared conversations cache: the readable title and a quiet return hint to another active run.
  const conversationsQuery = useQuery<WorkspaceConversation[]>({
    queryKey: bhKeys.conversations(service ?? 'svc', workspace ?? ''),
    queryFn: () => fetchConversations(workspace!),
    enabled: Boolean(service && workspace && runtimeEnabled),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  // Same cache entry the chat route reads, so the title never costs a second request.
  const nowQuery = useQuery<Snapshot<NowData>>({
    queryKey: bhKeys.view(service ?? 'svc', workspace ?? '', 'now', {
      request_id: requestId ?? undefined,
    }),
    queryFn: () => fetchView<NowData>(workspace!, 'now', { request_id: requestId! }),
    enabled: Boolean(service && workspace && requestId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
  const nowData = nowQuery.data?.ok ? nowQuery.data.data : null;

  const conversations = conversationsQuery.data ?? [];
  const currentConvo = conversationId ? conversations.find((c) => c.id === conversationId) : undefined;
  const otherRunningConvo = conversations.find(
    (c) => c.last_run_state === 'RUNNING' && c.id !== conversationId,
  );

  const tabLabels: Record<BioHarnessPrimaryTab, string> = {
    conversation: tr('对话', 'Conversation'),
    workflow: tr('研究流程', 'Research workflow'),
    evidence: tr('证据', 'Evidence'),
    executions: tr('执行记录', 'Execution records'),
    capabilities: tr('记忆与能力', 'Memory & Capabilities'),
  };

  const question =
    nowData?.question ||
    nowData?.original_task_text ||
    currentConvo?.first_message ||
    null;
  const title =
    question ||
    (activeTab === 'capabilities'
      ? tabLabels.capabilities
      : requestId
        ? requestId
        : tr('新研究', 'New research'));
  const detailTip = [
    workspace ? tr(`工作区：${workspace}`, `Workspace: ${workspace}`) : null,
    requestId ? tr(`请求：${requestId}`, `Request: ${requestId}`) : null,
    conversationId ? tr(`会话：${conversationId}`, `Conversation: ${conversationId}`) : null,
  ]
    .filter(Boolean)
    .join('\n');

  const isDelivered = nowData?.phase === 'DELIVERED';
  const status: HeaderStatus = activeRunId
    ? cancelRequested
      ? 'cancelling'
      : 'running'
    : isDelivered
      ? 'delivered'
      : conversationId && typeof sseConnected === 'boolean'
        ? sseConnected
          ? 'live'
          : 'connecting'
        : null;
  const statusLabel: Record<Exclude<HeaderStatus, null>, string> = {
    running: tr('运行中', 'Running'),
    cancelling: tr('正在取消', 'Cancelling'),
    delivered: tr('已交付', 'Delivered'),
    live: tr('已连接', 'Connected'),
    connecting: tr('连接中', 'Connecting'),
  };
  const statusDot: Record<Exclude<HeaderStatus, null>, string> = {
    running: 'bh-dot--live',
    cancelling: 'bh-dot--warn',
    delivered: 'bh-dot--ok',
    live: 'bh-dot--idle',
    connecting: 'bh-dot--idle',
  };
  const statusTip =
    status === 'running' || status === 'cancelling'
      ? tr(
          '关闭页面不会中断后台运行；如需停止，请点击输入框中的停止按钮并等待终态确认。',
          'Closing this page does not cancel a running task; use Stop and wait for the terminal event.',
        )
      : status === 'live'
        ? tr('实时事件流已连接', 'Live event stream connected')
        : status === 'connecting'
          ? tr('正在连接实时事件流…', 'Connecting to the live event stream…')
          : undefined;

  const goConversation = () => {
    if (conversationId) {
      openConversation(conversationId, { requestId, scopeId: selectedScopeId });
    } else {
      openNewResearch({ requestId, scopeId: selectedScopeId });
    }
  };

  const tabs: Array<{ id: Exclude<BioHarnessPrimaryTab, 'capabilities'>; go: () => void }> = [
    { id: 'conversation', go: goConversation },
    { id: 'workflow', go: () => openWorkflowView({ requestId, conversationId }) },
    { id: 'evidence', go: () => openEvidenceView({ requestId, conversationId }) },
    { id: 'executions', go: () => openExecutionsView({ requestId, conversationId }) },
  ];
  const focusIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab),
  );

  const handleTabKeyDown = (index: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (index + 1) % tabs.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (index - 1 + tabs.length) % tabs.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = tabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      tabRefs.current[nextIdx]?.focus();
      tabs[nextIdx].go();
    }
  };

  const segmented = (
    <nav
      aria-label={tr('研究视图', 'Workspace views')}
      data-testid="bh-primary-tabs"
      className={cn(
        'flex min-w-0 items-center',
        isSmallScreen && 'hide-scrollbar -mx-3 overflow-x-auto px-3',
      )}
    >
      <div className="bh-seg shrink-0" role="tablist" aria-label={tr('主要研究视图', 'Primary research views')}>
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            tabIndex={index === focusIndex ? 0 : -1}
            data-testid={`bh-tab-${tab.id}`}
            onClick={tab.go}
            onKeyDown={(e) => handleTabKeyDown(index, e)}
            className="bh-seg-btn"
          >
            {tabLabels[tab.id]}
          </button>
        ))}
      </div>
    </nav>
  );

  const statusPill = status ? (
    <span
      className="text-text-secondary inline-flex h-[30px] shrink-0 items-center gap-1.5 px-1 text-[13px] font-medium"
      data-testid={conversationId && typeof sseConnected === 'boolean' ? 'bh-sse-status' : 'bh-header-status'}
      title={statusTip}
      role="status"
    >
      <span className={cn('bh-dot', statusDot[status])} aria-hidden="true" />
      <span
        className={cn(status === 'running' || status === 'delivered' ? 'text-text-primary' : undefined)}
        data-testid={activeRunId ? 'bh-header-active-run' : undefined}
      >
        {statusLabel[status]}
      </span>
    </span>
  ) : null;

  const rightCluster = (
    <div className="flex min-w-0 shrink-0 items-center justify-end gap-1.5">
      {otherRunningConvo && !isSmallScreen && (
        <button
          type="button"
          data-testid="bh-return-active-run-btn"
          onClick={() =>
            openConversation(otherRunningConvo.id, {
              requestId: otherRunningConvo.request_id,
            })
          }
          className="bh-pill bh-pill--quiet max-w-[180px]"
          title={otherRunningConvo.first_message || otherRunningConvo.request_id || otherRunningConvo.id}
        >
          <CornerUpLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{tr('返回运行中的研究', 'Back to running research')}</span>
          <span className="sr-only">{otherRunningConvo.request_id || otherRunningConvo.id.slice(0, 10)}</span>
        </button>
      )}
      {showContinueFromCore && onContinueFromCore && (
        <button
          type="button"
          data-testid="bh-continue-core-btn"
          disabled={continueDisabled}
          onClick={onContinueFromCore}
          className="bh-pill bh-pill--outline"
          title={tr('从 Core 当前状态继续运行', 'Continue from Core current state')}
        >
          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{tr('继续运行', 'Continue')}</span>
        </button>
      )}
      {statusPill}
      {onToggleActivity && (
        <button
          type="button"
          data-testid="bh-activity-toggle"
          aria-pressed={activityOpen}
          aria-controls="bh-activity-panel"
          onClick={onToggleActivity}
          className={cn('bh-pill', activityOpen ? undefined : 'bh-pill--quiet')}
          title={tr('子 Agent 与运行活动', 'Subagents and run activity')}
        >
          <PanelRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!isSmallScreen && <span>{tr('活动', 'Activity')}</span>}
        </button>
      )}
      <button
        type="button"
        data-testid="bh-header-models-btn"
        onClick={openModelSettings}
        title={tr(
          '服务端模型配置（管理员设置）；日常模型可在输入框中切换',
          'Server-side provider settings; everyday model switching is in the composer',
        )}
        className="bh-pill bh-pill--quiet max-w-[160px]"
      >
        {isSmallScreen ? (
          <>
            <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="sr-only">{tr('模型', 'Models')}</span>
          </>
        ) : (
          <span className="truncate text-xs">{activeModel || tr('模型设置', 'Models')}</span>
        )}
      </button>
    </div>
  );

  const titleBlock = (
    <div className="flex min-w-0 items-center gap-1.5">
      {isSmallScreen && <OpenSidebar testId="header-open-sidebar-button" />}
      <h2
        className="text-text-primary min-w-0 truncate text-[15px] font-semibold tracking-[-0.01em]"
        title={detailTip ? `${question ?? title}\n${detailTip}` : (question ?? title)}
        data-testid="bh-header-title"
      >
        {title}
      </h2>
      {/* Identity is kept for tooltips, assistive tech and the browser regressions, not as chrome. */}
      <span className="sr-only">
        <span data-testid="bh-header-workspace">{workspace ?? '—'}</span>
        <span data-testid="bh-header-request">{requestId ? requestId : tr('新研究', 'Unbound')}</span>
        {conversationId && <span data-testid="bh-header-convo">{conversationId.slice(0, 12)}</span>}
      </span>
    </div>
  );

  if (isSmallScreen) {
    return (
      <header
        className="bh-glass-nav sticky top-0 z-20 flex flex-col gap-2 px-3 pb-2 pt-2"
        data-testid="bh-chat-header"
      >
        <div className="flex min-h-[36px] items-center justify-between gap-2">
          {titleBlock}
          {rightCluster}
        </div>
        {segmented}
      </header>
    );
  }

  return (
    <header
      className="bh-glass-nav sticky top-0 z-20 grid h-[54px] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-5"
      data-testid="bh-chat-header"
    >
      {titleBlock}
      {segmented}
      {rightCluster}
    </header>
  );
});

export default BioHarnessRequestHeader;
