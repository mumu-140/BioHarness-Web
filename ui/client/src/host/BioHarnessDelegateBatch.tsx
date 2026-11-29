/** Host-owned activity rows inside the adopted LibreChat message list. */
import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Bot, ChevronDown } from 'lucide-react';
import { Button } from '@librechat/client';
import type { TMessage } from 'librechat-data-provider';
import type { ConversationEvent } from './bioharness';
import { BIOHARNESS_ENDPOINT } from './bioharness';
import { type DelegateBatch, observedDuration, projectDelegateBatches } from './delegateBatchEvents';
import { formatOpStateLabel, useBhText } from './i18n';

type BatchContextValue = {
  conversationId: string;
  batches: Map<string, DelegateBatch>;
  connected: boolean;
  lastRecordedAt?: string;
  inspect: (runId: string, operationId: string) => void;
};
const BatchContext = createContext<BatchContextValue | null>(null);

export function DelegateBatchProvider({ conversationId, service, workspace, requestId,
  events, connected, inspect, children }: {
  conversationId: string | null; service: string | null; workspace: string | null;
  requestId: string | null; events: ConversationEvent[]; connected: boolean;
  inspect: BatchContextValue['inspect']; children: ReactNode;
}) {
  const batches = useMemo(() => conversationId && service && workspace
    ? projectDelegateBatches(events, conversationId, { service, workspace, requestId })
    : new Map<string, DelegateBatch>(), [conversationId, service, workspace, requestId, events]);
  const value = conversationId && service && workspace
    ? { conversationId, batches, connected, inspect, lastRecordedAt: events[events.length - 1]?.at } : null;
  return <BatchContext.Provider value={value}>{children}</BatchContext.Provider>;
}

export function DelegateBatchMessage({ message, children }: { message: TMessage; children: ReactNode }) {
  const context = useContext(BatchContext);
  const batch = context && message.endpoint === BIOHARNESS_ENDPOINT &&
    message.conversationId === context?.conversationId && !message.isCreatedByUser
    ? context.batches.get(message.messageId) : undefined;
  if (!context || !batch) return <>{children}</>;
  return <DelegateBatchCard batch={batch} connected={context.connected} lastRecordedAt={context.lastRecordedAt} inspect={context.inspect} />;
}

export function DelegateBatchCard({ batch, connected, lastRecordedAt, inspect }: {
  batch: DelegateBatch; connected: boolean; lastRecordedAt?: string; inspect: BatchContextValue['inspect'];
}) {
  const { zh, tr } = useBhText();
  const counts = new Map<string, number>();
  for (const child of batch.children) counts.set(child.state, (counts.get(child.state) ?? 0) + 1);
  const summary = [...counts].map(([state, count]) => `${count} ${formatOpStateLabel(state, zh)}`).join(' · ');
  const duration = observedDuration(batch.startedAt, batch.endedAt);
  const reported = batch.children.filter((child) => child.reportedTokens !== null);
  const tokens = reported.reduce((sum, child) => sum + (child.reportedTokens ?? 0), 0);
  return (
    <details className="group border-border-light bg-surface-primary rounded-xl border px-3 py-2 text-xs"
      data-testid={`bh-chat-batch-${batch.operationId}`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 focus-visible:outline-offset-2">
        <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="font-medium">{tr(`${batch.children.length} 个已记录子 Agent`, `${batch.children.length} observed subagents`)}</span>
        <span className="text-text-secondary">{summary || formatOpStateLabel(batch.state, zh)}</span>
        <span className="text-text-tertiary ml-auto">
          {duration !== null ? `${duration.toFixed(1)} s · ` : ''}
          {reported.length ? tr(`已报告 ${tokens} tokens`, `${tokens} reported tokens`) : tr('用量未记录', 'Usage not recorded')}
        </span>
        {!connected && <span className="text-text-tertiary" data-testid="bh-chat-batch-stale">
          {tr('连接中断；显示已记录状态', 'Disconnected; recorded status only')}
          {lastRecordedAt && Number.isFinite(Date.parse(lastRecordedAt)) ? ` · ${new Date(lastRecordedAt).toLocaleTimeString()}` : ''}
        </span>}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-2 space-y-2">
        {batch.children.map((child) => (
          <div key={child.operationId} className="border-border-light space-y-1 border-t pt-2"
            data-testid={`bh-chat-child-${child.operationId}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-words">{child.task ?? tr('未记录任务说明', 'Task not recorded')}</span>
              <span className="text-text-secondary">{formatOpStateLabel(child.state, zh)}</span>
            </div>
            <p className="text-text-tertiary break-words">
              {[child.model, child.latest, observedDuration(child.startedAt, child.endedAt) === null ? null :
                `${observedDuration(child.startedAt, child.endedAt)!.toFixed(1)} s`,
                child.reportedTokens === null ? null : `${child.reportedTokens} reported tokens`].filter(Boolean).join(' · ')}
            </p>
            {child.candidateSummary && (
              <p className="text-text-secondary line-clamp-3 break-words">
                {tr('候选摘要（未独立验证）：', 'Candidate summary (unverified): ')}{child.candidateSummary}
              </p>
            )}
            <Button type="button" variant="outline" size="sm" className="text-xs"
              onClick={() => inspect(batch.runId, child.operationId)}
              data-testid={`bh-chat-child-detail-${child.operationId}`}>
              {tr('查看执行详情', 'View execution details')}
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="text-xs"
          onClick={() => inspect(batch.runId, batch.operationId)}
          data-testid={`bh-chat-batch-detail-${batch.operationId}`}>
          {tr('查看委派批次', 'View delegation batch')}
        </Button>
      </div>
    </details>
  );
}
