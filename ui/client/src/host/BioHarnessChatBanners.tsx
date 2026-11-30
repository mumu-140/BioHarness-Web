/**
 * BioHarness Core domain notices and reconciliation controls rendered above the chat thread
 * (not upstream LibreChat code). Every notice shares one quiet style: white surface, hairline,
 * and a 3px status rule on the leading edge.
 */
import React, { memo, useCallback, useState } from 'react';
import { Check, Copy, Link2, RefreshCw } from 'lucide-react';
import { cn } from '~/utils';
import type { ConversationStateResponse, NowData } from './bioharness';
import type { BranchSourceRef } from './workspace';
import { useBhText } from './i18n';

export interface BioHarnessChatBannersProps {
  problem: string | null;
  onDismissProblem: () => void;
  stateError: string | null;
  needsExplicitRequestStart: boolean;
  selectedRequestId: string | null;
  runtimeEnabled: boolean;
  isActing: boolean;
  onStartRequestConversation: () => void;
  stateData: ConversationStateResponse | undefined;
  beginReconcile: string | null;
  onAttachRequest: (requestId: string) => void;
  nowData: NowData | null;
  activeRunId: string | null;
  lastFinishedState?: string | null;
  onContinueTask?: (overrideStrategy?: 'standard' | 'concise' | 'thorough') => void;
  onInsertIntoDraft: (snippet: string) => void;
  isNew: boolean;
  branchSource: BranchSourceRef | null;
  onClearBranchSource: () => void;
}

function Notice({
  tone = 'neutral',
  testId,
  role,
  className,
  children,
}: {
  tone?: 'neutral' | 'info' | 'warn' | 'error';
  testId?: string;
  role?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      role={role}
      className={cn('bh-notice', tone !== 'neutral' && `bh-notice--${tone}`, className)}
    >
      {children}
    </div>
  );
}

const BioHarnessChatBanners = memo(function BioHarnessChatBanners({
  problem,
  onDismissProblem,
  stateError,
  needsExplicitRequestStart,
  selectedRequestId,
  runtimeEnabled,
  isActing,
  onStartRequestConversation,
  stateData,
  beginReconcile,
  onAttachRequest,
  nowData,
  activeRunId,
  lastFinishedState = null,
  onContinueTask,
  onInsertIntoDraft,
  isNew,
  branchSource,
  onClearBranchSource,
}: BioHarnessChatBannersProps) {
  const { tr } = useBhText();
  const [manualAttachId, setManualAttachId] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyConfirmationPhrase = useCallback(async (amendmentId: string) => {
    const phrase = `确认主线 ${amendmentId}`;
    try {
      await navigator.clipboard.writeText(phrase);
      setCopiedId(amendmentId);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      /* fallback: user can still use onInsertIntoDraft */
    }
  }, []);

  const amendment = nowData?.mainline_amendment_pending ?? null;
  const waitingForUser =
    nowData?.action === 'WAIT_FOR_USER' || Boolean(nowData?.waiting_for_user);
  const revisingPlan = nowData?.action === 'REVISE_PLAN';
  const isDelivered = nowData?.phase === 'DELIVERED';
  const isUnknownBegin = beginReconcile !== null;
  const showInterrupted =
    !activeRunId &&
    !isDelivered &&
    runtimeEnabled &&
    !isNew &&
    !isUnknownBegin &&
    Boolean(lastFinishedState) &&
    lastFinishedState !== 'FINISHED' &&
    Boolean(onContinueTask);
  const showBranch = isNew && !selectedRequestId && Boolean(branchSource);

  const anything =
    problem ||
    stateError ||
    (needsExplicitRequestStart && selectedRequestId) ||
    (isUnknownBegin && stateData) ||
    showInterrupted ||
    amendment ||
    waitingForUser ||
    revisingPlan ||
    showBranch;
  if (!anything) {
    return null;
  }

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-2 px-4 pt-3">
      {problem && (
        <Notice tone="error" role="alert" testId="bh-error-banner">
          <span className="min-w-0 flex-1 break-words">{problem}</span>
          <button
            type="button"
            onClick={onDismissProblem}
            className="bh-pill bh-pill--quiet h-7 text-[13px]"
          >
            {tr('关闭', 'Dismiss')}
          </button>
        </Notice>
      )}

      {stateError && (
        <Notice tone="error" role="alert" testId="bh-convo-state-error">
          <span className="break-words">{stateError}</span>
        </Notice>
      )}

      {needsExplicitRequestStart && selectedRequestId && (
        <Notice tone="info" testId="bh-start-request-card">
          <div className="min-w-0 flex-1">
            <p className="text-text-primary font-medium">
              {tr('这个科研请求还没有对话', 'This open request has no conversation yet')}
            </p>
            <p className="bh-notice__meta mt-0.5" title={selectedRequestId}>
              {tr(
                '先为它开始一段对话，之后的消息都会绑定到该请求。',
                'Start a conversation bound to this request before sending messages.',
              )}
            </p>
          </div>
          <button
            type="button"
            data-testid="bh-start-request-convo-btn"
            disabled={!runtimeEnabled || isActing}
            onClick={onStartRequestConversation}
            className="bh-pill bh-pill--accent"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{tr('开始对话', 'Start conversation')}</span>
          </button>
        </Notice>
      )}

      {isUnknownBegin && stateData && (
        <Notice tone="warn" role="alert" testId="bh-reconcile-card" className="block">
          <p className="text-text-primary font-medium">
            {beginReconcile === 'OUTCOME_UNKNOWN'
              ? tr('无法确认 Core 是否已建立请求，未自动重试', 'science_begin outcome is UNKNOWN — not replayed automatically')
              : tr('Core 返回了一个已有的进行中请求，需要你明确绑定', 'Core returned an existing open request — explicit binding required')}
          </p>
          <p className="bh-notice__meta mt-0.5">
            {tr(
              '请在下方选择匹配的请求进行绑定，不要重复提交原问题。',
              'Attach the matching request explicitly below instead of re-submitting the original question.',
            )}
          </p>

          {stateData.begin_candidates.length > 0 && (
            <ul
              className="divide-y divide-[color:var(--bh-hairline)] mt-3 overflow-hidden rounded-xl shadow-[0_0_0_1px_var(--bh-hairline)]"
              data-testid="bh-reconcile-candidates"
            >
              {stateData.begin_candidates.map((cand) => (
                <li key={cand.request_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-text-primary truncate text-[14px]">
                      {cand.question || cand.original_task_text || cand.request_id}
                    </div>
                    <div className="text-text-tertiary font-mono text-xs">
                      {cand.request_id} · {cand.question_match}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`bh-attach-candidate-${cand.request_id}`}
                    disabled={isActing}
                    onClick={() => onAttachRequest(cand.request_id)}
                    className="bh-pill bh-pill--outline"
                  >
                    {tr('绑定此请求', 'Attach request')}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {stateData.open_listing?.may_be_incomplete && (
            <p className="bh-notice__meta mt-2">
              {tr(
                `Core 只列出了 ${stateData.open_listing.listed} 个进行中请求，目标请求可能不在其中。`,
                `Core listed ${stateData.open_listing.listed} open requests; the target request may not appear above.`,
              )}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={manualAttachId}
              onChange={(e) => setManualAttachId(e.target.value)}
              placeholder={tr('或输入准确的 request_id…', 'Or enter exact request_id…')}
              aria-label={tr('要绑定的请求 ID', 'Manual request ID to attach')}
              data-testid="bh-attach-manual-input"
              className="bh-field min-w-[200px] flex-1 font-mono"
            />
            <button
              type="button"
              data-testid="bh-attach-manual-btn"
              disabled={isActing || !manualAttachId.trim()}
              onClick={() => {
                onAttachRequest(manualAttachId);
                setManualAttachId('');
              }}
              className="bh-pill bh-pill--outline"
            >
              {tr('绑定', 'Attach ID')}
            </button>
          </div>
        </Notice>
      )}

      {showInterrupted && onContinueTask && (
        <Notice tone="warn" testId="bh-run-interrupted-banner">
          <div className="min-w-0 flex-1">
            <p className="text-text-primary font-medium">
              {tr('上次运行没有完成', 'The previous run did not finish')}
            </p>
            <p className="bh-notice__meta mt-0.5" title={lastFinishedState ?? undefined}>
              {tr(
                'Core 的科研状态已完整保留，可以从当前状态继续。',
                'Core state is preserved; you can resume from its current state.',
              )}
            </p>
          </div>
          <button
            type="button"
            data-testid="bh-resume-task-btn"
            disabled={isActing}
            onClick={() => onContinueTask()}
            className="bh-pill bh-pill--accent"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{tr('继续运行', 'Resume task')}</span>
          </button>
        </Notice>
      )}

      {(amendment || waitingForUser || revisingPlan) && (
        <div className="space-y-2" data-testid="bh-hitl-banner" aria-label={tr('需要你处理', 'HITL notices')}>
          {amendment && (
            <Notice tone="warn" testId="bh-hitl-amendment" className="block">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-text-primary font-medium">
                  {tr('主线修订待你确认', 'Mainline amendment pending confirmation')}
                  <span className="text-text-tertiary ms-1.5 font-mono text-xs font-normal">{amendment.id}</span>
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="bh-copy-amendment-btn"
                    onClick={() => void copyConfirmationPhrase(amendment.id)}
                    className="bh-pill bh-pill--outline h-7 text-[13px]"
                  >
                    {copiedId === amendment.id ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        {tr('已复制', 'Copied')}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        {tr('复制确认语', `Copy 确认主线 ${amendment.id}`)}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="bh-stage-amendment-btn"
                    onClick={() => onInsertIntoDraft(`确认主线 ${amendment.id}`)}
                    className="bh-pill bh-pill--outline h-7 text-[13px]"
                  >
                    {tr('填入输入框', 'Stage in composer')}
                  </button>
                </div>
              </div>
              <p className="mt-1.5 text-[14px]">
                <span className="text-text-secondary">{tr('原因：', 'Reason: ')}</span>
                {amendment.reason}
              </p>
              <p className="bh-notice__meta mt-1">
                {tr(
                  `只有你亲自发送“确认主线 ${amendment.id}”才会确认这项修订，工作台不会自动确认。`,
                  `Only your deliberate submission of 确认主线 ${amendment.id} confirms this amendment. The workbench never auto-confirms.`,
                )}
              </p>
            </Notice>
          )}

          {waitingForUser && (
            <Notice tone="info" testId="bh-hitl-waiting" className="block">
              <p className="text-text-primary font-medium">{tr('Core 在等你回复', 'Core is waiting for your input')}</p>
              {nowData?.waiting_for_user?.question && (
                <p className="mt-1 text-[14px]">{nowData.waiting_for_user.question}</p>
              )}
            </Notice>
          )}

          {revisingPlan && (
            <Notice testId="bh-hitl-revising" className="block">
              <p className="text-text-primary font-medium">{tr('Core 请求修订计划', 'Core requests plan revision')}</p>
              <p className="bh-notice__meta mt-0.5">
                {tr(
                  '在下方给出指导，或点击顶栏的“继续运行”重新对齐步骤。',
                  'Send guidance below or click “Continue” in the header to realign steps.',
                )}
              </p>
            </Notice>
          )}
        </div>
      )}

      {showBranch && branchSource && (
        <Notice testId="bh-branch-banner">
          <span className="text-text-secondary min-w-0 flex-1" title={branchSource.requestId}>
            {tr('将基于已交付的研究继续提问。', 'Starting a follow-up from a delivered request.')}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onInsertIntoDraft(`参考历史请求 ${branchSource.requestId}：`)}
              className="bh-pill bh-pill--outline h-7 text-[13px]"
            >
              {tr('插入引用', 'Insert reference into draft')}
            </button>
            <button
              type="button"
              onClick={onClearBranchSource}
              className="bh-pill bh-pill--quiet h-7 text-[13px]"
            >
              {tr('取消', 'Clear')}
            </button>
          </div>
        </Notice>
      )}
    </div>
  );
});

export default BioHarnessChatBanners;
