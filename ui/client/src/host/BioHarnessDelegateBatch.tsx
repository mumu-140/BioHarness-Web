/**
 * Host-owned subagent activity: a one-line chip inside the adopted LibreChat message list and
 * the full, recorded batch detail in the right-side Activity panel (not upstream LibreChat code).
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ChevronRight, Users, X } from 'lucide-react';
import type { TMessage } from 'librechat-data-provider';
import { cn } from '~/utils';
import type { ConversationEvent } from './bioharness';
import { BIOHARNESS_ENDPOINT } from './bioharness';
import {
  type DelegateBatch,
  type DelegateBatchChild,
  observedDuration,
  projectDelegateBatches,
} from './delegateBatchEvents';
import { formatOpStateLabel, useBhText } from './i18n';

type BatchContextValue = {
  conversationId: string;
  batches: Map<string, DelegateBatch>;
  connected: boolean;
  lastRecordedAt?: string;
  inspect: (runId: string, operationId: string) => void;
  /** Opens the Activity panel on the given batch (by delegation operation id). */
  openActivity?: (operationId: string) => void;
  focusedOperationId?: string | null;
};
const BatchContext = createContext<BatchContextValue | null>(null);

export function useDelegateBatches(): BatchContextValue | null {
  return useContext(BatchContext);
}

export function DelegateBatchProvider({ conversationId, service, workspace, requestId,
  events, connected, inspect, openActivity, focusedOperationId = null, children }: {
  conversationId: string | null; service: string | null; workspace: string | null;
  requestId: string | null; events: ConversationEvent[]; connected: boolean;
  inspect: BatchContextValue['inspect']; openActivity?: (operationId: string) => void;
  focusedOperationId?: string | null; children: ReactNode;
}) {
  const batches = useMemo(() => conversationId && service && workspace
    ? projectDelegateBatches(events, conversationId, { service, workspace, requestId })
    : new Map<string, DelegateBatch>(), [conversationId, service, workspace, requestId, events]);
  const lastRecordedAt = events[events.length - 1]?.at;
  const value = useMemo(() => conversationId && service && workspace
    ? { conversationId, batches, connected, inspect, lastRecordedAt, openActivity, focusedOperationId }
    : null, [conversationId, service, workspace, batches, connected, inspect, lastRecordedAt,
    openActivity, focusedOperationId]);
  return <BatchContext.Provider value={value}>{children}</BatchContext.Provider>;
}

export function DelegateBatchMessage({ message, children }: { message: TMessage; children: ReactNode }) {
  const context = useContext(BatchContext);
  const batch = context && message.endpoint === BIOHARNESS_ENDPOINT &&
    message.conversationId === context?.conversationId && !message.isCreatedByUser
    ? context.batches.get(message.messageId) : undefined;
  if (!context || !batch) return <>{children}</>;
  return <DelegateBatchChip batch={batch} onOpen={context.openActivity} />;
}

/** Counts by terminal state; children without a terminal event stay "running". */
function tally(batch: DelegateBatch) {
  let ok = 0;
  let failed = 0;
  let running = 0;
  let other = 0;
  for (const child of batch.children) {
    if (child.state === 'SUCCEEDED') ok += 1;
    else if (child.state === 'FAILED' || child.state === 'REFUSED') failed += 1;
    else if (child.state === 'STARTED') running += 1;
    else other += 1;
  }
  return { ok, failed, running, other, total: batch.children.length };
}

function batchTokens(batch: DelegateBatch): number | null {
  const reported = batch.children.filter((child) => child.reportedTokens !== null);
  return reported.length ? reported.reduce((sum, child) => sum + (child.reportedTokens ?? 0), 0) : null;
}

function formatSeconds(value: number | null): string | null {
  return value === null ? null : `${value.toFixed(1)} s`;
}

function useBatchSummary(batch: DelegateBatch) {
  const { tr } = useBhText();
  const t = tally(batch);
  const parts: string[] = [];
  if (t.ok) parts.push(tr(`${t.ok} 成功`, `${t.ok} succeeded`));
  if (t.failed) parts.push(tr(`${t.failed} 失败`, `${t.failed} failed`));
  if (t.running) parts.push(tr(`${t.running} 运行中`, `${t.running} running`));
  if (t.other) parts.push(tr(`${t.other} 其他`, `${t.other} other`));
  return { t, parts };
}

function stateDot(state: string): string {
  if (state === 'SUCCEEDED') return 'bh-dot--ok';
  if (state === 'FAILED' || state === 'REFUSED') return 'bh-dot--error';
  if (state === 'STARTED') return 'bh-dot--live';
  if (state === 'UNKNOWN') return 'bh-dot--warn';
  return 'bh-dot--idle';
}

/** The one-line summary that stands in for a delegation batch inside the conversation. */
export function DelegateBatchChip({ batch, onOpen }: {
  batch: DelegateBatch; onOpen?: (operationId: string) => void;
}) {
  const { tr } = useBhText();
  const { t, parts } = useBatchSummary(batch);
  const finished = t.running === 0 && batch.state !== 'STARTED';
  const lead = finished
    ? tr(`${t.total} 个子 Agent 并行完成`, `${t.total} subagents finished`)
    : tr(`${t.total} 个子 Agent 并行运行中`, `${t.total} subagents running`);
  return (
    <button
      type="button"
      data-testid={`bh-chat-batch-${batch.operationId}`}
      onClick={() => onOpen?.(batch.operationId)}
      aria-haspopup="dialog"
      aria-controls="bh-activity-panel"
      className="bg-surface-primary text-text-primary hover:bg-surface-card-hover inline-flex w-fit max-w-full items-center self-start gap-2 rounded-full py-1.5 pe-3 ps-2.5 text-left text-[13px] shadow-[0_0_0_1px_rgba(0,0,0,0.07),0_1px_2px_rgba(0,0,0,0.04)] transition-colors"
    >
      <Users className="text-text-secondary h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate font-medium">{lead}</span>
      {parts.length > 0 && (
        <span className="text-text-secondary bh-tnum hidden truncate sm:inline">· {parts.join(' ')}</span>
      )}
      <span className="shrink-0 font-medium text-[color:var(--bh-accent)]">{tr('查看', 'View')}</span>
    </button>
  );
}

function ChildRow({ child, runId, inspect }: {
  child: DelegateBatchChild; runId: string; inspect: BatchContextValue['inspect'];
}) {
  const { zh, tr } = useBhText();
  const duration = observedDuration(child.startedAt, child.endedAt);
  return (
    <details className="group/child" data-testid={`bh-chat-child-${child.operationId}`}>
      <summary className="hover:bg-[color:var(--bh-hover)] flex min-h-[44px] cursor-pointer list-none items-center gap-2.5 px-4 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] [&::-webkit-details-marker]:hidden">
        <span className={cn('bh-dot', stateDot(child.state))} aria-hidden="true" />
        <span className="text-text-primary min-w-0 flex-1 truncate text-[13px] font-medium" title={child.task ?? undefined}>
          {child.task ?? tr('未记录任务说明', 'Task not recorded')}
        </span>
        <span className="sr-only">{formatOpStateLabel(child.state, zh)}</span>
        <span className="text-text-tertiary bh-tnum shrink-0 text-xs">
          {[formatSeconds(duration), child.reportedTokens === null ? null : `${child.reportedTokens} tok`]
            .filter(Boolean).join(' · ')}
        </span>
        <ChevronRight className="text-text-tertiary h-3.5 w-3.5 shrink-0 transition-transform group-open/child:rotate-90" aria-hidden="true" />
      </summary>
      <div className="space-y-2 px-4 pb-3 ps-[33px] text-[13px] leading-relaxed">
        <p className="text-text-secondary">
          {formatOpStateLabel(child.state, zh)}
          {child.model ? ` · ${child.model}` : ''}
          {child.reportedTokens === null ? '' : tr(` · 已报告 ${child.reportedTokens} tokens`, ` · ${child.reportedTokens} reported tokens`)}
        </p>
        {child.latest && (
          <p className="text-text-tertiary break-words text-xs">
            {tr('最近操作：', 'Latest: ')}
            {child.latest.split(' · ').map((part, i, all) => (i === all.length - 1 && all.length > 1
              ? formatOpStateLabel(part, zh) : part)).join(' · ')}
          </p>
        )}
        {child.candidateSummary && (
          <p className="text-text-primary break-words" title={tr('候选摘要，未经独立验证', 'Candidate summary, not independently verified')}>
            <span className="text-text-tertiary">{tr('候选摘要：', 'Candidate summary: ')}</span>
            {child.candidateSummary}
          </p>
        )}
        <button type="button" className="bh-pill bh-pill--outline h-[28px] text-xs"
          onClick={() => inspect(runId, child.operationId)}
          data-testid={`bh-chat-child-detail-${child.operationId}`}>
          {tr('执行详情', 'Execution details')}
        </button>
      </div>
    </details>
  );
}

/** One recorded delegation batch: a summary line over one panel of child rows. */
export function DelegateBatchCard({ batch, connected, lastRecordedAt, inspect, focused = false }: {
  batch: DelegateBatch; connected: boolean; lastRecordedAt?: string;
  inspect: BatchContextValue['inspect']; focused?: boolean;
}) {
  const { zh, tr } = useBhText();
  const { t, parts } = useBatchSummary(batch);
  const duration = observedDuration(batch.startedAt, batch.endedAt);
  const tokens = batchTokens(batch);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [focused]);
  const startedAt = batch.startedAt && Number.isFinite(Date.parse(batch.startedAt))
    ? new Date(batch.startedAt).toLocaleTimeString(zh ? 'zh-CN' : undefined, { hour: '2-digit', minute: '2-digit' })
    : null;
  const summary = [
    tr(`${t.total} 个子 Agent`, `${t.total} subagents`),
    ...(parts.length ? parts : [formatOpStateLabel(batch.state, zh)]),
    formatSeconds(duration),
  ].filter(Boolean).join(' · ');
  const heading = [
    startedAt ? tr(`${startedAt} 委派`, `Delegated ${startedAt}`) : tr('委派批次', 'Delegation batch'),
    formatSeconds(duration),
  ].filter(Boolean).join(' · ');
  return (
    <section ref={ref} className={cn('space-y-2', focused && 'scroll-mt-4')}
      data-testid={`bh-activity-batch-${batch.operationId}`} aria-label={summary}>
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h4 className="text-text-secondary bh-tnum text-[13px] font-semibold">{heading}</h4>
        <span className="text-text-tertiary bh-tnum shrink-0 text-xs">
          {tokens === null ? tr('用量未记录', 'Usage not recorded') : tr(`已报告 ${tokens} tokens`, `${tokens} reported tokens`)}
        </span>
      </div>
      {!connected && (
        <p className="text-text-tertiary px-1 text-xs" data-testid="bh-chat-batch-stale">
          {tr('连接中断；显示已记录状态', 'Disconnected; recorded status only')}
          {lastRecordedAt && Number.isFinite(Date.parse(lastRecordedAt)) ? ` · ${new Date(lastRecordedAt).toLocaleTimeString()}` : ''}
        </p>
      )}
      <div className={cn(
        'bg-surface-primary divide-y divide-[color:var(--bh-hairline)] overflow-hidden rounded-[18px] shadow-[var(--bh-sh-card)]',
        focused && 'ring-2 ring-[color:var(--bh-accent)]/25',
      )}>
        {batch.children.length === 0 ? (
          <p className="text-text-tertiary px-4 py-3 text-[13px]">{tr('尚未记录子 Agent。', 'No subagents recorded yet.')}</p>
        ) : batch.children.map((child) => (
          <ChildRow key={child.operationId} child={child} runId={batch.runId} inspect={inspect} />
        ))}
      </div>
      <div className="px-1">
        <button type="button" className="text-[13px] font-medium text-[color:var(--bh-accent-link)] hover:underline"
          onClick={() => inspect(batch.runId, batch.operationId)}
          data-testid={`bh-chat-batch-detail-${batch.operationId}`}>
          {tr('查看委派批次执行记录', 'View delegation batch')}
        </button>
      </div>
    </section>
  );
}

/** Right-side Activity panel: every recorded delegation batch of the conversation. */
export function BioHarnessActivityPanel({ onClose, variant = 'side' }: {
  onClose: () => void; variant?: 'side' | 'sheet';
}) {
  const { tr } = useBhText();
  const context = useContext(BatchContext);
  const batches = useMemo(() => [...(context?.batches.values() ?? [])].reverse(), [context?.batches]);
  const totals = useMemo(() => {
    let ok = 0; let failed = 0; let running = 0; let total = 0; let seconds = 0; let timed = false;
    for (const batch of batches) {
      const t = tally(batch);
      ok += t.ok; failed += t.failed; running += t.running; total += t.total;
      const d = observedDuration(batch.startedAt, batch.endedAt);
      if (d !== null) { seconds += d; timed = true; }
    }
    return { ok, failed, running, total, seconds: timed ? seconds : null };
  }, [batches]);
  const headline = totals.total === 0 ? null : [
    tr(`${totals.total} 个子 Agent`, `${totals.total} subagents`),
    totals.ok ? tr(`${totals.ok} 成功`, `${totals.ok} succeeded`) : null,
    totals.failed ? tr(`${totals.failed} 失败`, `${totals.failed} failed`) : null,
    totals.running ? tr(`${totals.running} 运行中`, `${totals.running} running`) : null,
    formatSeconds(totals.seconds),
  ].filter(Boolean).join(' · ');

  return (
    <aside
      id="bh-activity-panel"
      data-testid="bh-activity-panel"
      aria-label={tr('活动', 'Activity')}
      className={cn(
        'flex min-h-0 flex-col',
        variant === 'side'
          ? 'border-s-[color:var(--bh-hairline)] bg-surface-canvas h-full w-[340px] shrink-0 border-s'
          : 'bg-surface-canvas max-h-[78dvh] w-full rounded-t-[22px] shadow-[var(--bh-sh-overlay)]',
      )}
    >
      {variant === 'sheet' && (
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-[color:var(--bh-faint)]" />
        </div>
      )}
      <div className="flex items-start justify-between gap-2 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h3 className="text-text-primary text-[17px] font-semibold tracking-[-0.01em]">{tr('活动', 'Activity')}</h3>
          <p className="text-text-secondary bh-tnum mt-0.5 text-[13px]" data-testid="bh-activity-summary">
            {headline ?? tr('本对话暂无子 Agent 活动', 'No subagent activity in this conversation')}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label={tr('关闭活动面板', 'Close activity panel')}
          className="bh-pill text-text-secondary h-8 w-8 justify-center p-0" data-testid="bh-activity-close">
          <X size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-6">
        {context && batches.map((batch) => (
          <DelegateBatchCard key={batch.rowId} batch={batch} connected={context.connected}
            lastRecordedAt={context.lastRecordedAt} inspect={context.inspect}
            focused={context.focusedOperationId === batch.operationId} />
        ))}
        {batches.length > 0 && (
          <p className="text-text-tertiary px-1 text-xs leading-relaxed">
            {tr('子 Agent 输出是候选材料，结论以 Core 交付为准。',
              'Subagent output is candidate material; Core delivery is authoritative.')}
          </p>
        )}
      </div>
    </aside>
  );
}
