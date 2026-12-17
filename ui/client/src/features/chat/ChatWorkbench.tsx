import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import { Badge, Button, Spinner } from '~/components/ui/primitives';
import {
  extractOwnerErrorMessage,
  projectQueries,
  readCoreRequestNow,
  reconcilePendingRequestLink,
  type CellManifest,
} from '~/lib/projects';
import type { OwnerHealthState, RunnerInfoData } from '~/lib/resourcePanel';
import type { ContinueRunInput, StartRunInput } from '~/lib/runner';
import type { RunnerSessionState } from '~/lib/runnerReducer';
import { useRunnerSession, type UseRunnerSessionOptions } from '~/lib/useRunnerSession';
import ChatBanners, { extractCoreHitlState } from './ChatBanners';
import ChatComposer from './ChatComposer';
import ChatMessageList from './ChatMessageList';

export interface ChatWorkbenchProps {
  projectRoot?: string | null;
  projectName: string | null;
  cell: CellManifest | null;
  conversationId?: string | null;
  runnerState?: OwnerHealthState;
  runnerInfo?: RunnerInfoData | null;
  onConversationChange?: (conversationId: string) => void;
  onNewConversation?: () => void;
  onRefreshRunner?: () => void;
  onOpenSettings: () => void;
  onSwitchCanvas: () => void;
  /** Extension slot reserved for Slice W6-D domain banners (R5-H / HOOK_FAILED / LINK_PENDING). */
  bannerSlot?: React.ReactNode | ((state: RunnerSessionState) => React.ReactNode);
  /** Optional injectable SSE subscriber for deterministic component testing. */
  subscribeImpl?: UseRunnerSessionOptions['subscribeImpl'];
}

export default function ChatWorkbench({
  projectRoot = null,
  projectName,
  cell,
  conversationId = null,
  runnerState = 'unconfigured',
  runnerInfo = null,
  onConversationChange,
  onNewConversation,
  onRefreshRunner,
  onOpenSettings,
  onSwitchCanvas,
  bannerSlot,
  subscribeImpl,
}: ChatWorkbenchProps) {
  const queryClient = useQueryClient();

  // Normalize `/c/new` route sentinel so we never fetch `/conversations/new/ledger`.
  const normalizedConversationId =
    conversationId && conversationId !== 'new' ? conversationId : null;

  const session = useRunnerSession({
    conversationId: normalizedConversationId,
    projectRoot,
    cellId: cell?.cell_id ?? null,
    enabled: runnerState === 'connected',
    subscribeImpl,
  });

  const [stagedDraft, setStagedDraft] = useState<{ nonce: number; text: string } | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const [dismissedRunnerErrorSeq, setDismissedRunnerErrorSeq] = useState<number | null>(null);
  const [reconciledLinkSeq, setReconciledLinkSeq] = useState<number | null>(null);
  const [reconcilingLink, setReconcilingLink] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reconcileSuccess, setReconcileSuccess] = useState<string | null>(null);

  // Reset per-conversation local banner UI states on conversation switch.
  useEffect(() => {
    setDismissedRunnerErrorSeq(null);
    setReconciledLinkSeq(null);
    setReconcileError(null);
    setReconcileSuccess(null);
  }, [session.state.conversationId]);

  const resolvedRoot = session.state.projectRoot ?? projectRoot;
  const resolvedCellId = session.state.cellId ?? cell?.cell_id ?? null;
  const resolvedRequestId = session.state.requestId;

  const isLinkPendingReconciled = Boolean(
    session.state.alerts.linkPending &&
      reconciledLinkSeq === session.state.alerts.linkPending.seq,
  );

  const effectiveBannerState = useMemo<RunnerSessionState>(() => {
    if (!isLinkPendingReconciled) {
      return session.state;
    }
    return {
      ...session.state,
      alerts: {
        ...session.state.alerts,
        linkPending: null,
      },
    };
  }, [isLinkPendingReconciled, session.state]);

  // G64-safe Core `now` query for HITL banners:
  // only query when an explicit requestId exists AND LINK_PENDING is not active.
  const coreNowQuery = useQuery({
    queryKey:
      resolvedRoot && resolvedRequestId
        ? projectQueries.requestNow(resolvedRoot, resolvedRequestId)
        : ['bh-core', 'now', 'none', 'none'],
    queryFn: ({ signal }) => readCoreRequestNow(resolvedRoot!, resolvedRequestId!, signal),
    enabled: Boolean(
      runnerState === 'connected' &&
        resolvedRoot &&
        resolvedRequestId &&
        !effectiveBannerState.alerts.linkPending,
    ),
  });

  const coreHitl = useMemo(
    () =>
      coreNowQuery.data?.ok === true
        ? extractCoreHitlState(coreNowQuery.data.data)
        : null,
    [coreNowQuery.data],
  );

  const routes = runnerInfo?.routes ?? [];
  const enabledCaps = Object.entries(runnerInfo?.capabilities ?? {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);

  const hasSessionContent = Boolean(
    session.state.conversationId ||
      session.state.messages.length > 0 ||
      session.state.streamingDraft ||
      session.state.activeRunId,
  );

  const handleStartRun = useCallback(
    async (input: StartRunInput) => {
      const response = await session.startRun(input);
      const createdCid = response.answer.data.conversation_id;
      if (createdCid && onConversationChange) {
        onConversationChange(createdCid);
      }
      return response;
    },
    [onConversationChange, session],
  );

  const handleContinueRun = useCallback(
    async (input: ContinueRunInput) => {
      const response = await session.continueRun(input);
      const nextCid = response.answer.data.conversation_id;
      if (nextCid && onConversationChange && nextCid !== normalizedConversationId) {
        onConversationChange(nextCid);
      }
      return response;
    },
    [normalizedConversationId, onConversationChange, session],
  );

  const handleNewConversation = useCallback(() => {
    // Switching away closes only the browser SSE reader; never interrupts a remote Receptor run.
    session.resetSession();
    setReconciledLinkSeq(null);
    setReconcileError(null);
    setReconcileSuccess(null);
    setDismissedRunnerErrorSeq(null);
    onNewConversation?.();
  }, [onNewConversation, session]);

  const handleStageDraft = useCallback((text: string) => {
    setStagedDraft((prev) => ({ nonce: (prev?.nonce ?? 0) + 1, text }));
  }, []);

  const handleFocusComposer = useCallback(() => {
    setFocusNonce((n) => n + 1);
  }, []);

  const handleReconcileLinkPending = useCallback(
    async (requestId: string, opId: string) => {
      if (!resolvedRoot || !resolvedCellId || reconcilingLink) return;
      setReconcileError(null);
      setReconcileSuccess(null);
      setReconcilingLink(true);
      try {
        const { opStatus } = await reconcilePendingRequestLink(
          resolvedRoot,
          resolvedCellId,
          requestId,
          opId,
        );
        setReconciledLinkSeq(session.state.alerts.linkPending?.seq ?? null);
        setReconcileSuccess(`已按原始 op_id 核对并补登记（原操作状态：${opStatus}）`);
        void queryClient.invalidateQueries({ queryKey: projectQueries.graph(resolvedRoot) });
        void queryClient.invalidateQueries({
          queryKey: projectQueries.enter(resolvedRoot, resolvedCellId),
        });
        void queryClient.invalidateQueries({
          queryKey: projectQueries.requestOwner(resolvedRoot, requestId),
        });
        void queryClient.invalidateQueries({
          queryKey: projectQueries.requestNow(resolvedRoot, requestId),
        });
      } catch (err) {
        setReconcileError(extractOwnerErrorMessage(err, 'LINK_PENDING 补登记对账失败'));
      } finally {
        setReconcilingLink(false);
      }
    },
    [
      queryClient,
      reconcilingLink,
      resolvedCellId,
      resolvedRoot,
      session.state.alerts.linkPending?.seq,
    ],
  );

  const renderedBannerSlot =
    typeof bannerSlot === 'function' ? bannerSlot(session.state) : bannerSlot ?? null;

  const streamBadge =
    session.state.streamStatus === 'connected' ? (
      <Badge tone="accent" className="text-[11px]">
        <span data-testid="bh-chat-stream-status">实时流已连接</span>
      </Badge>
    ) : session.state.streamStatus === 'reconnecting' ||
      session.state.streamStatus === 'connecting' ? (
      <Badge tone="blue" className="text-[11px]">
        <span data-testid="bh-chat-stream-status">流连接中…</span>
      </Badge>
    ) : session.state.streamStatus === 'error' ? (
      <Badge tone="red" className="text-[11px]">
        <span data-testid="bh-chat-stream-status">事件流异常</span>
      </Badge>
    ) : null;

  return (
    <section
      data-testid="bh-chat-workbench"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bh-bg-panel)]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-[var(--bh-border)] px-5 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold text-[var(--bh-text-primary)]">
              {cell ? cell.name : '科研对话工作台'}
            </h2>
            {runnerState === 'connected' ? (
              <Badge tone="accent">Receptor 已连接</Badge>
            ) : runnerState === 'loading' ? (
              <Badge tone="blue">正在探测 Receptor</Badge>
            ) : runnerState === 'degraded' ? (
              <Badge tone="amber">Receptor 暂不可达</Badge>
            ) : (
              <Badge tone="muted">Receptor 未配置 / 未启动</Badge>
            )}
            {hasSessionContent && streamBadge}
            {session.state.requestId && (
              <Badge tone="blue" className="font-mono text-[11px]">
                {session.state.requestId}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-[12.5px] text-[var(--bh-text-secondary)]">
            {projectName
              ? `${projectName}${cell?.intent?.question ? ` · ${cell.intent.question}` : ''}`
              : '未绑定具体科研项目（可在左侧选择项目或进入研究画布）'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {hasSessionContent && (
            <Button
              size="sm"
              variant="outline"
              data-testid="bh-chat-new-btn"
              onClick={handleNewConversation}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建对话
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onSwitchCanvas}>
            查看研究画布
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            配置中心
          </Button>
        </div>
      </header>

      {/* Slice W6-D domain banners + optional extension bannerSlot + inline action/stream errors */}
      <div className="mx-auto w-full max-w-[820px] space-y-2 px-5 pt-3 empty:hidden">
        <ChatBanners
          state={effectiveBannerState}
          coreHitl={coreHitl}
          canReconcileLinkPending={Boolean(resolvedRoot && resolvedCellId)}
          reconcilingLinkPending={reconcilingLink}
          reconcileError={reconcileError}
          reconcileSuccess={reconcileSuccess}
          dismissedRunnerErrorSeq={dismissedRunnerErrorSeq}
          onReconcileLinkPending={(rid, opId) => void handleReconcileLinkPending(rid, opId)}
          onStageDraft={handleStageDraft}
          onFocusComposer={handleFocusComposer}
          onDismissRunnerError={setDismissedRunnerErrorSeq}
        />
        {renderedBannerSlot}
        {session.actionError && (
          <div
            role="alert"
            data-testid="bh-chat-action-error"
            className="flex items-start justify-between gap-2 rounded-[6px] border border-[var(--bh-red)] bg-[var(--bh-red-soft)] px-3 py-2 text-[12.5px] text-[var(--bh-text-primary)]"
          >
            <span className="flex items-start gap-2 min-w-0">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-red)]" />
              <span className="break-words">{session.actionError.message}</span>
            </span>
            <Button
              size="icon"
              variant="ghost"
              aria-label="关闭错误提示"
              onClick={session.clearActionError}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        {session.state.streamError && (
          <div
            role="alert"
            data-testid="bh-chat-stream-error"
            className="flex items-start justify-between gap-2 rounded-[6px] border border-[var(--bh-red)] bg-[var(--bh-red-soft)] px-3 py-2 text-[12.5px] text-[var(--bh-text-primary)]"
          >
            <span className="flex items-start gap-2 min-w-0">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-red)]" />
              <span className="break-words">
                {session.state.streamError.code
                  ? `[${session.state.streamError.code}] `
                  : ''}
                {session.state.streamError.message}
              </span>
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void session.refreshLedger()}
            >
              重新同步账本
            </Button>
          </div>
        )}
      </div>

      {hasSessionContent ? (
        <ChatMessageList state={session.state} />
      ) : (
        <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col justify-center gap-4 overflow-y-auto px-6 py-8">
          <div className="rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--bh-text-primary)]">
                {runnerState === 'loading' ? (
                  <Spinner className="h-4 w-4 text-[var(--bh-accent)]" />
                ) : (
                  <Sparkles className="h-4 w-4 text-[var(--bh-accent)]" />
                )}
                <span>
                  {runnerState === 'connected'
                    ? `已连接 BioHarness Receptor${runnerInfo?.version ? ` v${runnerInfo.version}` : ''}`
                    : runnerState === 'degraded'
                      ? '对话执行器（Receptor）探活异常'
                      : '对话执行器（Receptor）尚未配置或未启动'}
                </span>
              </div>
              {onRefreshRunner && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onRefreshRunner}
                  data-testid="bh-chat-runner-refresh"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> 重新检测
                </Button>
              )}
            </div>

            {runnerState === 'connected' ? (
              <div data-testid="bh-chat-runner-connected" className="mt-3 space-y-3">
                <p className="text-[13px] leading-relaxed text-[var(--bh-text-secondary)]">
                  Receptor 已在线（Web 仅作可视化与薄 BFF 代理，模型循环与账本归 Receptor 所有）。可在下方选择模型路由与对话模式直接发起对话或科研任务。
                </p>
                <div className="space-y-1.5">
                  <div className="text-[12px] font-semibold text-[var(--bh-text-secondary)]">
                    可用模型路由（{routes.length}）
                  </div>
                  {routes.length === 0 ? (
                    <p className="text-[12px] text-[var(--bh-text-muted)]">
                      Receptor 当前未声明可用 chat 路由。
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {routes.map((route, idx) => (
                        <Badge key={`${route.name ?? idx}`} tone="blue">
                          {route.name || '未命名路由'}
                          {route.model ? ` · ${route.model}` : ''}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                {enabledCaps.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {enabledCaps.map((cap) => (
                      <Badge key={cap} tone="muted">
                        {cap}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div data-testid="bh-chat-workbench-runner-unavailable">
                <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--bh-text-secondary)]">
                  {runnerState === 'degraded'
                    ? '无法访问已配置的本地 Receptor 端点，请检查服务运行状态后重新检测。Web 不在本地伪造对话或运行模型循环。'
                    : 'Web 仅作可视化与极薄 BFF，模型循环、工具调度与会话账本归独立 Receptor 所有。待部署侧配置并启动 Receptor 后，此处将自动识别可用路由并承接科研对话流。'}
                </p>
              </div>
            )}

            {cell && (
              <div className="mt-3 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3 text-[13px]">
                <div className="font-semibold text-[var(--bh-text-primary)]">
                  当前选中分支：{cell.name}
                </div>
                <div className="mt-1 text-[var(--bh-text-secondary)]">
                  {cell.intent?.question ||
                    '尚未记录科学问题；可在右侧「研究实况」查看完整交接与记录。'}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ChatComposer
        runnerState={runnerState}
        routes={routes}
        projectRoot={projectRoot}
        projectName={projectName}
        cellId={cell?.cell_id ?? null}
        cellName={cell?.name ?? null}
        activeConversationId={session.state.conversationId}
        conversationMode={session.state.mode}
        activeRunId={session.state.activeRunId}
        hasPreviousRun={Boolean(session.state.latestRunId)}
        cancelRequested={session.state.cancelRequested}
        isSubmitting={session.isSubmitting}
        stagedDraft={stagedDraft}
        focusNonce={focusNonce}
        onStartRun={handleStartRun}
        onContinueRun={handleContinueRun}
        onInterruptRun={session.interruptRun}
      />
    </section>
  );
}
