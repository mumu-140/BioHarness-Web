/**
 * Calm, read-only 4-owner connection health indicator (Projects / Core / Hub / Receptor).
 * Pure visual projection over already-fetched homepage queries (zero extra background polling).
 */
import React from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from '~/components/ui/primitives';
import { cn } from '~/lib/cn';
import type { OwnerHealthState } from '~/lib/resourcePanel';

export interface OwnerHealthItem {
  id: 'projects' | 'core' | 'hub' | 'receptor';
  label: string;
  state: OwnerHealthState;
  detail: string;
}

const DOT_CLASS: Record<OwnerHealthState, string> = {
  connected: 'bg-[var(--bh-accent)]',
  unconfigured: 'bg-[var(--bh-text-muted)]/60',
  degraded: 'bg-[var(--bh-amber)]',
  loading: 'bg-[var(--bh-blue)] animate-pulse',
};

const STATE_LABEL: Record<OwnerHealthState, string> = {
  connected: '已连接',
  unconfigured: '未配置 / 未开放',
  degraded: '暂不可达',
  loading: '检测中',
};

const STATE_TONE: Record<OwnerHealthState, 'accent' | 'muted' | 'amber' | 'blue'> = {
  connected: 'accent',
  unconfigured: 'muted',
  degraded: 'amber',
  loading: 'blue',
};

export default function OwnerHealthStrip({
  items,
  onRefresh,
  refreshing = false,
}: {
  items: OwnerHealthItem[];
  onRefresh: () => void;
  refreshing?: boolean;
}) {
  const connectedCount = items.filter((item) => item.state === 'connected').length;

  return (
    <Popover>
      <Tooltip content="查看各 Owner 底座实时接入状态（不暴露宿主机路径）" side="bottom">
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="bh-owner-health-strip"
            aria-label="查看 Owner 服务连通状态"
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-2 text-[12px] text-[var(--bh-text-secondary)] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)]"
          >
            <span className="flex items-center gap-1" aria-hidden="true">
              {items.map((item) => (
                <span
                  key={item.id}
                  data-testid={`bh-owner-dot-${item.id}`}
                  data-state={item.state}
                  className={cn('h-2 w-2 rounded-full', DOT_CLASS[item.state])}
                />
              ))}
            </span>
            <span className="hidden lg:inline">
              底座 {connectedCount}/{items.length}
            </span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-80 p-3">
        <div data-testid="bh-owner-health-popover" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-[var(--bh-text-primary)]">
                Owner 底座接入状态
              </div>
              <p className="text-[11.5px] text-[var(--bh-text-muted)]">
                未开放的模块或服务按只读降级显示，不影响已接通视图。
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={onRefresh}
              disabled={refreshing}
              data-testid="bh-owner-health-refresh"
            >
              <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
              重检
            </Button>
          </div>
          <div className="space-y-1.5">
            {items.map((item) => (
              <div
                key={item.id}
                data-testid={`bh-owner-status-${item.id}`}
                className="flex items-start justify-between gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--bh-text-primary)]">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT_CLASS[item.state])} />
                    <span>{item.label}</span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--bh-text-muted)]">
                    {item.detail}
                  </p>
                </div>
                <Badge tone={STATE_TONE[item.state]} className="shrink-0">
                  {STATE_LABEL[item.state]}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
