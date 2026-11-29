/** Compact canvas presentation using the already-adopted LibreChat Popover and icons.
 * The content is a bounded projection of observed operations, not model reasoning.
 */
import React, { useRef, useState } from 'react';
import { Bot, Check, CircleHelp, Clock3, Minus, X } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverPortal, PopoverTrigger } from '@librechat/client';
import type { CanvasDelegate } from './delegateCanvas';
import { formatOpKindLabel, formatOpStateLabel, useBhText } from './i18n';

export type InspectDelegate = (runId: string, operationId: string) => void;

function AgentGlyph({ state }: { state: string }) {
  const status = state === 'SUCCEEDED' ? { Icon: Check, tone: 'bg-teal-600 text-white' }
    : state === 'FAILED' || state === 'REFUSED' ? { Icon: X, tone: 'bg-red-600 text-white' }
    : state === 'STARTED' ? { Icon: Clock3, tone: 'bg-blue-600 text-white' }
    : state === 'CANCELLED' ? { Icon: Minus, tone: 'bg-surface-hover text-text-secondary' }
    : { Icon: CircleHelp, tone: 'bg-amber-500 text-white' };
  const { Icon, tone } = status;
  return (
    <span className="relative inline-flex h-5 w-5 items-center justify-center" aria-hidden="true">
      <Bot className="h-4 w-4" />
      <span className={`absolute -bottom-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full ${tone}`}>
        <Icon className="h-2.5 w-2.5" />
      </span>
    </span>
  );
}

function DelegateBrief({ child, onInspect, stale }: {
  child: CanvasDelegate; onInspect: InspectDelegate; stale?: boolean;
}) {
  const { zh, tr } = useBhText();
  const { item, task, latest, elapsedSeconds } = child;
  const model = typeof item.details?.model === 'string' ? item.details.model : null;
  const output = typeof item.output === 'object' && item.output !== null
    ? item.output as Record<string, unknown> : null;
  const reason = typeof output?.reason === 'string' ? output.reason : null;
  return (
    <div className="min-w-0 space-y-2 text-xs" data-testid={`bh-delegate-brief-${item.id}`}>
      <div className="flex min-w-0 items-center gap-2">
        <AgentGlyph state={item.state} />
        <span className="font-medium">{formatOpStateLabel(item.state, zh)}</span>
        {stale && <span className="text-text-tertiary">{tr('上次记录', 'Last recorded')}</span>}
      </div>
      <p className="text-text-primary line-clamp-4 break-words" title={task ?? undefined}>
        {task ?? tr('未记录任务说明', 'Task not recorded')}
      </p>
      <p className="text-text-secondary break-words">
        {tr('最近记录：', 'Latest observed: ')}
        {latest ? `${formatOpKindLabel(latest.kind, zh)} · ${latest.name} · ${formatOpStateLabel(latest.state, zh)}`
          : tr('暂无已加载的模型或工具活动', 'No loaded model or tool activity')}
      </p>
      {model && <p className="text-text-tertiary break-all">{tr('模型：', 'Model: ')}{model}</p>}
      {elapsedSeconds !== null ? (
        <p className="text-text-tertiary">{tr('记录耗时：', 'Recorded duration: ')}{elapsedSeconds.toFixed(1)} s</p>
      ) : Number.isFinite(Date.parse(item.started_at)) ? (
        <p className="text-text-tertiary">{tr('开始时间：', 'Started: ')}{new Date(item.started_at).toLocaleString()}</p>
      ) : null}
      {reason && <p className="text-text-secondary line-clamp-2 break-words">{reason}</p>}
      <Button type="button" variant="outline" size="sm" className="w-full text-xs"
        data-testid={`bh-delegate-detail-${item.id}`}
        onClick={() => onInspect(item.run_id, item.id)}>
        {tr('查看执行详情', 'View execution details')}
      </Button>
    </div>
  );
}

const triggerClass = 'border-border-light bg-surface-primary hover:bg-surface-hover focus-visible:ring-ring inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-lg border px-1 text-text-secondary focus-visible:ring-2';

export function DelegateIconStrip({ children: agents, onInspect, stale }: {
  children: CanvasDelegate[]; onInspect: InspectDelegate; stale?: boolean;
}) {
  const { zh, tr } = useBhText();
  // One open panel per strip. If a previous Radix portal is closing while
  // another icon opens, its deferred focus restoration must not dismiss the new one.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openRef = useRef<string | null>(null);
  const changeOpen = (key: string, open: boolean) => {
    if (open) {
      openRef.current = key;
      setOpenKey(key);
    } else if (openRef.current === key) {
      openRef.current = null;
      setOpenKey(null);
    }
  };
  const preserveNewFocus = (key: string, event: Event) => {
    if (openRef.current !== null && openRef.current !== key) event.preventDefault();
  };
  if (agents.length === 0) return null;
  const visible = agents.slice(0, 3);
  // Keep an open child's icon mounted if observed progress reorders the strip.
  const selected = agents.find((agent) => agent.item.id === openKey);
  if (selected && !visible.some((agent) => agent.item.id === selected.item.id)) visible[2] = selected;
  const visibleIds = new Set(visible.map((agent) => agent.item.id));
  const more = agents.filter((agent) => !visibleIds.has(agent.item.id));
  return (
    <div className="nodrag nopan nowheel flex items-center gap-1" data-testid="bh-delegate-icon-strip"
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {visible.map((child) => (
        <Popover key={child.item.id} open={openKey === child.item.id}
          onOpenChange={(open) => changeOpen(child.item.id, open)}>
          <PopoverTrigger type="button" className={triggerClass}
            aria-label={`${tr('子 Agent', 'Subagent')} · ${formatOpStateLabel(child.item.state, zh)} · ${child.task?.slice(0, 80) ?? tr('未记录任务', 'Unrecorded task')}`}
            data-testid={`bh-delegate-icon-${child.item.id}`}>
            <AgentGlyph state={child.item.state} />
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent sideOffset={6}
              className="w-64 max-w-[calc(100vw-1.5rem)] p-3 data-[state=open]:animate-none data-[state=closed]:animate-none"
              onCloseAutoFocus={(event) => preserveNewFocus(child.item.id, event)}
              onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <DelegateBrief child={child} onInspect={onInspect} stale={stale} />
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      ))}
      {more.length > 0 && (
        <Popover open={openKey === 'overflow'} onOpenChange={(open) => changeOpen('overflow', open)}>
          <PopoverTrigger type="button" className={`${triggerClass} text-xs`}
            aria-label={tr(`另外 ${more.length} 个子 Agent`, `${more.length} more subagents`)}
            data-testid="bh-delegate-overflow">+{more.length}</PopoverTrigger>
          <PopoverPortal>
            <PopoverContent sideOffset={6}
              className="max-h-[min(60vh,320px)] w-72 max-w-[calc(100vw-1.5rem)] space-y-3 overflow-y-auto p-3 data-[state=open]:animate-none data-[state=closed]:animate-none"
              onCloseAutoFocus={(event) => preserveNewFocus('overflow', event)}
              onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              {more.map((child) => (
                <div key={child.item.id} className="border-border-light border-b pb-2 last:border-0 last:pb-0">
                  <DelegateBrief child={child} onInspect={onInspect} stale={stale} />
                </div>
              ))}
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      )}
    </div>
  );
}

export function RequestDelegateStrip({ agents, count, stale, lastConfirmedAt, hasOlder, loadingOlder, unavailable,
  onLoadOlder, onInspect }: {
  agents: CanvasDelegate[]; count: number; stale: boolean; lastConfirmedAt?: number; hasOlder: boolean;
  loadingOlder: boolean; unavailable: boolean; onLoadOlder: () => void; onInspect: InspectDelegate;
}) {
  const { tr } = useBhText();
  if (!count && !hasOlder && !unavailable) return null;
  return (
    <div className="nodrag nopan border-border-light bg-surface-primary max-w-full space-y-1 rounded-lg border p-2 text-xs shadow-sm"
      data-testid="bh-delegate-request-strip">
      {agents.length > 0 && (
        <>
          <div className="text-text-tertiary text-[10px]">
            {tr('Request 级 · 步骤归属未确认', 'Request level · step not confirmed')}
          </div>
          <DelegateIconStrip onInspect={onInspect} stale={stale}>{agents}</DelegateIconStrip>
        </>
      )}
      {count > 0 && <p className="text-text-tertiary text-[10px]">{tr(`已加载 ${count} 个子任务`, `${count} loaded subagents`)}</p>}
      {stale && count > 0 && <p className="text-text-tertiary text-[10px]" data-testid="bh-delegate-stale">
        {tr('上次确认记录', 'Last confirmed records')}
        {lastConfirmedAt ? ` · ${new Date(lastConfirmedAt).toLocaleTimeString()}` : ''}
      </p>}
      {unavailable && <p className="text-text-secondary text-[10px]" role="status">{tr('执行记录当前不可用', 'Execution observations unavailable')}</p>}
      {hasOlder && <Button type="button" variant="outline" size="sm" className="h-6 text-[10px]"
        disabled={loadingOlder} onClick={onLoadOlder}>{tr('加载较早记录', 'Load older records')}</Button>}
    </div>
  );
}
