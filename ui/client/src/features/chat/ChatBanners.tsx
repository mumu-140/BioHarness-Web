/**
 * Domain alert banners for BioHarness-Web ChatWorkbench (Slice W6-D).
 *
 * Reuses the quiet Notice visual pattern and clipboard/stage-to-composer ergonomics
 * from `7fe33e5:ui/client/src/host/BioHarnessChatBanners.tsx` on StyleKit `--bh-*` tokens,
 * aligned with `docs/architecture.md §8.4`, roadmap §6, and `SPEC-shared-ui.md`:
 * - Strictly stateless presentation (no direct fetch/transport calls).
 * - HOOK_FAILED surfaces verbatim owner output with raw details auto-expanded and ZERO retry/replay buttons.
 * - LINK_PENDING reconciles using the exact original `link_op_id` without re-sending `science_begin`.
 * - R5-H stop.no_progress & INTERRUPTED declare Core Request remains OPEN and guide explicit user input
 *   (no empty-message blind replay).
 * - Mainline amendment confirmation (`确认主线 <id>`) only copies or stages into composer; never auto-submits.
 */
import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Info,
  Link2,
  MessageSquare,
  X,
} from 'lucide-react';
import { Badge, Button, Input, Spinner } from '~/components/ui/primitives';
import { cn } from '~/lib/cn';
import type { RunnerSessionState } from '~/lib/runnerReducer';

export interface CoreHitlAmendment {
  id: string;
  reason: string;
}

export interface CoreHitlState {
  phase: string | null;
  action: string | null;
  mainlineAmendmentPending: CoreHitlAmendment | null;
  waitingForUserQuestion: string | null;
}

export interface ChatBannersProps {
  state: RunnerSessionState;
  coreHitl?: CoreHitlState | null;
  canReconcileLinkPending?: boolean;
  reconcilingLinkPending?: boolean;
  reconcileError?: string | null;
  reconcileSuccess?: string | null;
  dismissedRunnerErrorSeq?: number | null;
  onReconcileLinkPending?: (requestId: string, opId: string) => void;
  onStageDraft?: (text: string) => void;
  onFocusComposer?: () => void;
  onDismissRunnerError?: (seq: number | null) => void;
}

type NoticeTone = 'neutral' | 'info' | 'warn' | 'error';

function Notice({
  tone = 'neutral',
  testId,
  role,
  className,
  children,
}: {
  tone?: NoticeTone;
  testId?: string;
  role?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      role={role}
      className={cn(
        'rounded-[6px] border border-[var(--bh-border)] border-l-[3px] bg-[var(--bh-bg-panel)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--bh-text-primary)]',
        tone === 'neutral' && 'border-l-[var(--bh-border-strong)]',
        tone === 'info' && 'border-l-[var(--bh-blue)] bg-[var(--bh-blue-soft)]/35',
        tone === 'warn' && 'border-l-[var(--bh-amber)] bg-[var(--bh-amber-soft)]/45',
        tone === 'error' && 'border-l-[var(--bh-red)] bg-[var(--bh-red-soft)]/50',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Extracts Core HITL fields safely from a raw Core `now` payload without guessing verdicts. */
export function extractCoreHitlState(
  payload: Record<string, unknown> | null | undefined,
): CoreHitlState | null {
  if (!payload || typeof payload !== 'object') return null;

  const phase = typeof payload.phase === 'string' && payload.phase.trim() ? payload.phase.trim() : null;
  const action = typeof payload.action === 'string' && payload.action.trim() ? payload.action.trim() : null;

  let amendment: CoreHitlAmendment | null = null;
  const rawAmend = payload.mainline_amendment_pending;
  if (rawAmend && typeof rawAmend === 'object' && !Array.isArray(rawAmend)) {
    const obj = rawAmend as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : null;
    const reason =
      typeof obj.reason === 'string' && obj.reason.trim()
        ? obj.reason.trim()
        : 'Core 请求你确认主线修订';
    if (id) {
      amendment = { id, reason };
    }
  }

  let waitingQuestion: string | null = null;
  const rawWaiting = payload.waiting_for_user;
  if (rawWaiting && typeof rawWaiting === 'object' && !Array.isArray(rawWaiting)) {
    const obj = rawWaiting as Record<string, unknown>;
    if (typeof obj.question === 'string' && obj.question.trim()) {
      waitingQuestion = obj.question.trim();
    } else if (typeof obj.prompt === 'string' && obj.prompt.trim()) {
      waitingQuestion = obj.prompt.trim();
    }
  } else if (typeof rawWaiting === 'string' && rawWaiting.trim()) {
    waitingQuestion = rawWaiting.trim();
  }

  if (!phase && !action && !amendment && !waitingQuestion) {
    return null;
  }

  return {
    phase,
    action,
    mainlineAmendmentPending: amendment,
    waitingForUserQuestion: waitingQuestion,
  };
}

const ChatBanners = memo(function ChatBanners({
  state,
  coreHitl = null,
  canReconcileLinkPending = false,
  reconcilingLinkPending = false,
  reconcileError = null,
  reconcileSuccess = null,
  dismissedRunnerErrorSeq = null,
  onReconcileLinkPending,
  onStageDraft,
  onFocusComposer,
  onDismissRunnerError,
}: ChatBannersProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [manualOpId, setManualOpId] = useState('');

  const { alerts } = state;
  const isRunning = Boolean(state.activeRunId) || state.runState === 'RUNNING';
  const isDelivered = coreHitl?.phase?.toUpperCase() === 'DELIVERED';

  const hookFailed = alerts.hookFailed;
  const linkPending = alerts.linkPending;
  const stopNoProgress = alerts.stopNoProgress;
  const stopBlocked = isRunning ? alerts.stopBlocked : null;
  const showInterrupted =
    !isRunning && !isDelivered && state.runEndReason === 'INTERRUPTED';

  const amendment = coreHitl?.mainlineAmendmentPending ?? null;
  const waitingQuestion =
    alerts.waitingUser?.question ?? coreHitl?.waitingForUserQuestion ?? null;
  const showWaiting = Boolean(
    alerts.waitingUser ||
      coreHitl?.action === 'WAIT_FOR_USER' ||
      coreHitl?.waitingForUserQuestion,
  );
  const showRevising = coreHitl?.action === 'REVISE_PLAN';
  const showHitl = Boolean(amendment || showWaiting || showRevising);

  const runnerError =
    alerts.runnerError &&
    (dismissedRunnerErrorSeq === null || alerts.runnerError.seq !== dismissedRunnerErrorSeq)
      ? alerts.runnerError
      : null;

  useEffect(() => {
    if (linkPending?.linkOpId) {
      setManualOpId(linkPending.linkOpId);
    }
  }, [linkPending?.linkOpId]);

  const copyConfirmationPhrase = useCallback(async (amendmentId: string) => {
    const phrase = `确认主线 ${amendmentId}`;
    try {
      await navigator.clipboard.writeText(phrase);
      setCopiedId(amendmentId);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts; user can still stage into composer.
    }
  }, []);

  const hasAnything = Boolean(
    hookFailed ||
      linkPending ||
      reconcileSuccess ||
      stopNoProgress ||
      stopBlocked ||
      showInterrupted ||
      showHitl ||
      runnerError,
  );

  if (!hasAnything) {
    return null;
  }

  const effectiveLinkRequestId = linkPending?.requestId ?? state.requestId ?? null;
  const effectiveLinkOpId = (linkPending?.linkOpId ?? manualOpId).trim();

  return (
    <div data-testid="bh-chat-banners" className="space-y-2">
      {/* 1. HOOK_FAILED (exit 1): highest priority, verbatim output, ZERO retry/replay */}
      {hookFailed && (
        <Notice tone="error" role="alert" testId="bh-hook-failed-banner">
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-red)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--bh-text-primary)]">
                  Core 钩子执行失败（HOOK_FAILED）
                </span>
                <Badge tone="red" className="font-mono text-[11px]">
                  {hookFailed.name}
                  {hookFailed.exitCode !== null ? ` · exit ${hookFailed.exitCode}` : ''}
                </Badge>
              </div>
              {hookFailed.message && (
                <p className="break-words font-mono text-[12px] text-[var(--bh-text-primary)]">
                  {hookFailed.message}
                </p>
              )}
              <p className="text-[12px] text-[var(--bh-text-secondary)]">
                本轮运行已停止；该状态既不代表科学交付，也不可假设无副作用。系统不会自动重放，请先按上述原文核查并修复状态后再决定下一步。
              </p>
              <details open className="text-[11.5px] text-[var(--bh-text-secondary)]">
                <summary className="cursor-pointer select-none font-medium hover:text-[var(--bh-text-primary)]">
                  钩子原始返回（技术详情）
                </summary>
                <pre className="mt-1 overflow-x-auto rounded-[4px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-2 font-mono text-[11px] text-[var(--bh-text-primary)]">
                  {JSON.stringify(hookFailed.raw, null, 2)}
                </pre>
              </details>
            </div>
          </div>
        </Notice>
      )}

      {/* 2. LINK_PENDING: reconcile with exact same link_op_id, never re-send science_begin */}
      {linkPending && (
        <Notice tone="warn" role="alert" testId="bh-link-pending-banner">
          <div className="flex items-start gap-2">
            <Link2
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-amber)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--bh-text-primary)]">
                    科研请求待补登记（LINK_PENDING）
                  </span>
                  {effectiveLinkRequestId && (
                    <Badge tone="amber" className="font-mono text-[11px]">
                      {effectiveLinkRequestId}
                    </Badge>
                  )}
                </div>
                {onReconcileLinkPending && canReconcileLinkPending && effectiveLinkRequestId && (
                  <Button
                    size="sm"
                    variant="primary"
                    data-testid="bh-link-pending-reconcile-btn"
                    disabled={reconcilingLinkPending || !effectiveLinkOpId}
                    onClick={() =>
                      onReconcileLinkPending(effectiveLinkRequestId, effectiveLinkOpId)
                    }
                  >
                    {reconcilingLinkPending ? (
                      <>
                        <Spinner className="h-3.5 w-3.5" />
                        核对补登记中…
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        按原 op_id 核对并补登记
                      </>
                    )}
                  </Button>
                )}
              </div>

              <p className="text-[12px] text-[var(--bh-text-secondary)]">
                Receptor 已建立 Core 请求，但 Projects 尚未确认关联。补登记会先查询原操作状态，再复用完全相同的{' '}
                <code className="font-mono">op_id</code> 补挂到当前分支，<strong>不会重发 science_begin</strong>。
              </p>

              {linkPending.linkOpId ? (
                <div className="text-[11.5px] text-[var(--bh-text-secondary)]">
                  原始 <code className="font-mono">link_op_id</code>：
                  <code className="ml-1 rounded bg-[var(--bh-bg-app)] px-1.5 py-0.5 font-mono text-[var(--bh-text-primary)]">
                    {linkPending.linkOpId}
                  </code>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={manualOpId}
                    onChange={(e) => setManualOpId(e.target.value)}
                    placeholder="输入原始 link op_id（UUID）…"
                    aria-label="原始 link op_id"
                    data-testid="bh-link-pending-opid-input"
                    className="h-7 max-w-[320px] font-mono text-[12px]"
                  />
                </div>
              )}

              {linkPending.reconcileArgv && linkPending.reconcileArgv.length > 0 && (
                <details className="text-[11.5px] text-[var(--bh-text-secondary)]">
                  <summary className="cursor-pointer select-none hover:text-[var(--bh-text-primary)]">
                    命令行对账参数（技术详情）
                  </summary>
                  <pre className="mt-1 overflow-x-auto rounded-[4px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-2 font-mono text-[11px] text-[var(--bh-text-primary)]">
                    {linkPending.reconcileArgv.join(' ')}
                  </pre>
                </details>
              )}

              {reconcileError && (
                <p
                  role="alert"
                  data-testid="bh-link-pending-error"
                  className="break-words text-[12px] text-[var(--bh-red)]"
                >
                  {reconcileError}
                </p>
              )}
            </div>
          </div>
        </Notice>
      )}

      {reconcileSuccess && !linkPending && (
        <Notice tone="info" testId="bh-link-pending-reconciled">
          <div className="flex items-center gap-2 text-[12px] text-[var(--bh-text-primary)]">
            <Check className="h-4 w-4 shrink-0 text-[var(--bh-accent)]" aria-hidden="true" />
            <span>{reconcileSuccess}</span>
          </div>
        </Notice>
      )}

      {/* 3. R5-H stop.no_progress: fact-based termination, Core Request stays OPEN */}
      {stopNoProgress && (
        <Notice tone="warn" role="alert" testId="bh-stop-no-progress-banner">
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-amber)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--bh-text-primary)]">
                    运行因无实质进展已停止（NO_PROGRESS）
                  </span>
                  {stopNoProgress.phase && (
                    <Badge tone="amber" className="font-mono text-[11px]">
                      {stopNoProgress.phase}
                    </Badge>
                  )}
                  {stopNoProgress.sinceSeq !== null && (
                    <Badge tone="muted" className="font-mono text-[11px]">
                      since #{stopNoProgress.sinceSeq}
                    </Badge>
                  )}
                </div>
                {onFocusComposer && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="bh-stop-no-progress-focus-btn"
                    onClick={onFocusComposer}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    在输入框给出指示
                  </Button>
                )}
              </div>
              <p className="text-[12px] text-[var(--bh-text-secondary)]">
                自上次 Core 停止钩子阻断后未观察到新的有效 Core 写入或工具推进，Receptor 已结束本轮执行；
                <strong>Core 科研请求仍保持 OPEN（未交付）</strong>。请在下方输入框发送明确指令以继续，系统不会空消息重放。
              </p>
              {Object.keys(stopNoProgress.evidence).length > 0 && (
                <details className="text-[11.5px] text-[var(--bh-text-secondary)]">
                  <summary className="cursor-pointer select-none hover:text-[var(--bh-text-primary)]">
                    无进展判定证据（技术详情）
                  </summary>
                  <pre className="mt-1 overflow-x-auto rounded-[4px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-2 font-mono text-[11px] text-[var(--bh-text-primary)]">
                    {JSON.stringify(stopNoProgress.evidence, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          </div>
        </Notice>
      )}

      {/* 4. R5-H stop.blocked: live notice while run is still active */}
      {stopBlocked && (
        <Notice tone="info" testId="bh-stop-blocked-banner">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-blue)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[var(--bh-text-primary)]">
                Core 停止钩子要求继续执行（must_not_stop）
              </div>
              <p className="mt-0.5 break-words text-[12px] text-[var(--bh-text-secondary)]">
                {stopBlocked.reason}
              </p>
            </div>
          </div>
        </Notice>
      )}

      {/* 5. INTERRUPTED: explicit user cancellation settled, Core Request stays OPEN */}
      {showInterrupted && (
        <Notice tone="warn" testId="bh-run-interrupted-banner">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[var(--bh-text-primary)]">
                本轮运行已中断（INTERRUPTED）
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--bh-text-secondary)]">
                进行中的未决操作已按 <code className="font-mono">UNKNOWN</code> 结算，
                <strong>Core 科研状态完整保留且请求仍为 OPEN（未交付）</strong>。如需继续，请在下方输入框发送明确指示。
              </p>
            </div>
            {onFocusComposer && (
              <Button
                size="sm"
                variant="outline"
                data-testid="bh-interrupted-focus-btn"
                onClick={onFocusComposer}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                输入后续指示
              </Button>
            )}
          </div>
        </Notice>
      )}

      {/* 6. HITL group: mainline amendment, WAIT_FOR_USER, REVISE_PLAN */}
      {showHitl && (
        <div className="space-y-2" data-testid="bh-hitl-banner" aria-label="需要研究者处理">
          {amendment && (
            <Notice tone="warn" testId="bh-hitl-amendment">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--bh-text-primary)]">
                  <span>主线修订待你确认</span>
                  <Badge tone="amber" className="font-mono text-[11px]">
                    {amendment.id}
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="bh-copy-amendment-btn"
                    onClick={() => void copyConfirmationPhrase(amendment.id)}
                  >
                    {copiedId === amendment.id ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        复制确认语
                      </>
                    )}
                  </Button>
                  {onStageDraft && (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="bh-stage-amendment-btn"
                      onClick={() => onStageDraft(`确认主线 ${amendment.id}`)}
                    >
                      填入输入框
                    </Button>
                  )}
                </div>
              </div>
              <p className="mt-1.5 text-[12.5px] text-[var(--bh-text-primary)]">
                <span className="text-[var(--bh-text-secondary)]">原因：</span>
                {amendment.reason}
              </p>
              <p className="mt-1 text-[11.5px] text-[var(--bh-text-secondary)]">
                只有你亲自发送「确认主线 {amendment.id}」经 Core prompt 钩子才会生效，工作台绝不自动确认。
              </p>
            </Notice>
          )}

          {showWaiting && (
            <Notice tone="info" testId="bh-hitl-waiting">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[var(--bh-text-primary)]">
                    Core 正在等待你的回复
                  </div>
                  {waitingQuestion && (
                    <p className="mt-1 break-words text-[12.5px] text-[var(--bh-text-primary)]">
                      {waitingQuestion}
                    </p>
                  )}
                </div>
                {onFocusComposer && (
                  <Button size="sm" variant="outline" onClick={onFocusComposer}>
                    回复
                  </Button>
                )}
              </div>
            </Notice>
          )}

          {showRevising && (
            <Notice tone="neutral" testId="bh-hitl-revising">
              <div className="font-semibold text-[var(--bh-text-primary)]">
                Core 请求修订研究计划（REVISE_PLAN）
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--bh-text-secondary)]">
                请在下方输入框给出修订指导，由 Receptor 与 Core 重新对齐步骤。
              </p>
            </Notice>
          )}
        </div>
      )}

      {/* 7. Receptor runtime error event */}
      {runnerError && (
        <Notice tone="error" role="alert" testId="bh-error-banner">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bh-red)]"
                aria-hidden="true"
              />
              <div className="min-w-0 break-words">
                <span className="font-semibold text-[var(--bh-text-primary)]">
                  {runnerError.origin ? `[${runnerError.origin}] ` : ''}
                  {runnerError.code ? `${runnerError.code}: ` : ''}
                </span>
                <span>{runnerError.message}</span>
              </div>
            </div>
            {onDismissRunnerError && (
              <Button
                size="icon"
                variant="ghost"
                aria-label="关闭运行错误提示"
                onClick={() => onDismissRunnerError(runnerError.seq)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </Notice>
      )}
    </div>
  );
});

export default ChatBanners;
