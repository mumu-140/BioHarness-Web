/**
 * Scrollable scientific conversation thread & execution trace renderer (Slice W6-C).
 *
 * Reuses pinned `@tanstack/react-virtual`, `SafeMarkdown`, and Radix `Collapsible`.
 * - User text renders verbatim (`whitespace-pre-wrap`), never rewritten.
 * - Assistant text & live streaming draft render via restricted `SafeMarkdown`.
 * - Execution trace defaults to collapsed in plain scientific language and auto-expands
 *   on `isError`, `FAILED`, or `UNKNOWN` states (`AGENTS.md`).
 * - Retained source previews use explicit pagination (`fetchRunnerSourcePage`) with
 *   server SHA-256 and `X-BH-Complete` disclosure (zero silent truncation per `tests/README.md`).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  User,
  Wrench,
} from 'lucide-react';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Spinner,
} from '~/components/ui/primitives';
import SafeMarkdown from '~/components/ui/SafeMarkdown';
import { cn } from '~/lib/cn';
import {
  extractRunnerError,
  fetchRunnerSourcePage,
  type RunnerSourceRef,
} from '~/lib/runner';
import type {
  RunnerChatMessage,
  RunnerDelegationItem,
  RunnerSessionState,
  RunnerStreamingDraft,
  RunnerToolCallItem,
} from '~/lib/runnerReducer';

interface SourcePreviewState {
  loading: boolean;
  error: string | null;
  text: string;
  mediaType: string;
  sha256: string | null;
  loadedBytes: number;
  nextOffset: number | null;
  complete: boolean;
}

const DEFAULT_SOURCE_PAGE_SIZE = 32768;

type ThreadRow =
  | { kind: 'message'; key: string; message: RunnerChatMessage }
  | { kind: 'draft'; key: string; draft: RunnerStreamingDraft };

function SourceRefViewer({
  conversationId,
  sourceRef,
  testIdPrefix,
}: {
  conversationId: string;
  sourceRef: RunnerSourceRef;
  testIdPrefix: string;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<SourcePreviewState | null>(null);

  const loadPage = async (offset: number, append: boolean) => {
    setPreview((prev) => ({
      loading: true,
      error: null,
      text: append && prev ? prev.text : '',
      mediaType: prev?.mediaType ?? sourceRef.media_type ?? 'text/plain',
      sha256: prev?.sha256 ?? sourceRef.sha256 ?? null,
      loadedBytes: append && prev ? prev.loadedBytes : 0,
      nextOffset: prev?.nextOffset ?? null,
      complete: false,
    }));
    try {
      const page = await fetchRunnerSourcePage({
        conversationId,
        ref: sourceRef,
        offset,
        pageSize: DEFAULT_SOURCE_PAGE_SIZE,
      });
      setPreview((prev) => ({
        loading: false,
        error: null,
        text: append && prev ? prev.text + page.text : page.text,
        mediaType: page.mediaType,
        sha256: page.sha256 ?? sourceRef.sha256 ?? null,
        loadedBytes: (append && prev ? prev.loadedBytes : 0) + page.bytes.byteLength,
        nextOffset: page.nextOffset,
        complete: page.complete,
      }));
    } catch (err) {
      const detail = extractRunnerError(err, '读取原始来源失败');
      setPreview((prev) => ({
        loading: false,
        error: detail.message,
        text: prev?.text ?? '',
        mediaType: prev?.mediaType ?? 'text/plain',
        sha256: prev?.sha256 ?? sourceRef.sha256 ?? null,
        loadedBytes: prev?.loadedBytes ?? 0,
        nextOffset: prev?.nextOffset ?? null,
        complete: false,
      }));
    }
  };

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !preview) {
      void loadPage(0, false);
    }
  };

  return (
    <div className="mt-1.5">
      <Button
        size="sm"
        variant="outline"
        data-testid={`${testIdPrefix}-source-btn`}
        onClick={handleToggle}
      >
        <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
        {open ? '收起原始来源' : '查看原始来源'}
      </Button>
      {open && preview && (
        <div
          data-testid={`${testIdPrefix}-source-panel`}
          className="mt-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--bh-text-secondary)]">
            <span className="font-mono break-all">
              SHA-256: {preview.sha256 ?? '未提供'}
            </span>
            <div className="flex items-center gap-1.5">
              <Badge tone={preview.complete ? 'accent' : 'amber'}>
                {preview.loading
                  ? '读取中…'
                  : preview.complete
                    ? `完整（${preview.loadedBytes} 字节）`
                    : `分页预览（已读取 ${preview.loadedBytes} 字节）`}
              </Badge>
              <span className="text-[11px] text-[var(--bh-text-muted)]">
                {preview.mediaType}
              </span>
            </div>
          </div>

          {preview.error && (
            <p className="mt-2 text-[12px] text-[var(--bh-red)]" role="alert">
              {preview.error}
            </p>
          )}

          {preview.text && (
            <pre
              data-testid={`${testIdPrefix}-source-text`}
              className="mt-2 max-h-[280px] overflow-auto rounded-[4px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--bh-text-primary)]"
            >
              {preview.text}
            </pre>
          )}

          {!preview.complete && !preview.loading && preview.nextOffset !== null && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-[var(--bh-text-secondary)]">
                当前为显式分页读取，后续字节尚未加载。
              </span>
              <Button
                size="sm"
                variant="outline"
                data-testid={`${testIdPrefix}-source-next`}
                onClick={() => void loadPage(preview.nextOffset!, true)}
              >
                继续加载下一页
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ExecutionTracePanel({
  conversationId,
  toolCalls,
  delegations,
  rawEventCount,
}: {
  conversationId: string | null;
  toolCalls: RunnerToolCallItem[];
  delegations: RunnerDelegationItem[];
  rawEventCount: number;
}) {
  const hasAbnormal = useMemo(
    () =>
      toolCalls.some(
        (t) => t.isError || t.state === 'FAILED' || t.state === 'UNKNOWN' || t.state === 'REFUSED',
      ) ||
      delegations.some(
        (d) => d.state === 'FAILED' || d.state === 'UNKNOWN' || d.state === 'REFUSED',
      ),
    [toolCalls, delegations],
  );

  const [open, setOpen] = useState<boolean>(hasAbnormal);
  const [userToggled, setUserToggled] = useState(false);

  // Auto-expand when a partial / failed / UNKNOWN item arrives unless user manually collapsed.
  useEffect(() => {
    if (hasAbnormal && !userToggled) {
      setOpen(true);
    }
  }, [hasAbnormal, userToggled]);

  if (toolCalls.length === 0 && delegations.length === 0) {
    return null;
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setUserToggled(true);
        setOpen(next);
      }}
      data-testid="bh-chat-execution-trace"
      className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)]"
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-testid="bh-chat-execution-trace-toggle"
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[var(--bh-text-primary)] transition-colors hover:bg-[var(--bh-bg-hover)]"
        >
          <span className="flex items-center gap-2">
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--bh-text-muted)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[var(--bh-text-muted)]" />
            )}
            <Wrench className="h-3.5 w-3.5 text-[var(--bh-accent)]" aria-hidden="true" />
            <span>
              执行追踪（{toolCalls.length} 次工具调用
              {delegations.length > 0 ? ` · ${delegations.length} 项子任务委派` : ''}）
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            {hasAbnormal && <Badge tone="red">含异常 / 未知状态</Badge>}
            <Badge tone="muted">{rawEventCount} 条原始事件</Badge>
          </span>
        </button>
      </CollapsibleTrigger>

      <CollapsibleContent
        data-testid="bh-chat-execution-trace-content"
        className="space-y-2.5 border-t border-[var(--bh-border)] px-3.5 py-3"
      >
        {toolCalls.map((call) => {
          const tone =
            call.isError || call.state === 'FAILED' || call.state === 'REFUSED'
              ? 'red'
              : call.state === 'UNKNOWN'
                ? 'amber'
                : call.state === 'STARTED'
                  ? 'blue'
                  : 'accent';
          return (
            <div
              key={call.callId}
              data-testid={`bh-tool-call-${call.callId}`}
              className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2.5 text-[12.5px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium text-[var(--bh-text-primary)]">
                  <span className="font-mono text-[12px]">{call.tool}</span>
                  <Badge tone="muted">{call.server}</Badge>
                </div>
                <Badge tone={tone}>{call.state}</Badge>
              </div>
              {call.args && Object.keys(call.args).length > 0 && (
                <details className="mt-1.5 text-[11.5px] text-[var(--bh-text-secondary)]">
                  <summary className="cursor-pointer select-none hover:text-[var(--bh-text-primary)]">
                    调用参数（技术详情）
                  </summary>
                  <pre className="mt-1 overflow-x-auto rounded-[4px] bg-[var(--bh-bg-app)] p-2 font-mono text-[11px]">
                    {JSON.stringify(call.args, null, 2)}
                  </pre>
                </details>
              )}
              {conversationId && call.resultRef && (
                <SourceRefViewer
                  conversationId={conversationId}
                  sourceRef={call.resultRef}
                  testIdPrefix={`bh-tool-${call.callId}`}
                />
              )}
            </div>
          );
        })}

        {delegations.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--bh-text-secondary)]">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              <span>子任务委派记录</span>
            </div>
            {delegations.map((item) => (
              <div
                key={item.operationId}
                data-testid={`bh-delegation-${item.operationId}`}
                className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2.5 text-[12px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[12px] text-[var(--bh-text-primary)]">
                    {item.name || item.operationId}
                  </span>
                  <Badge
                    tone={
                      item.state === 'SUCCEEDED'
                        ? 'accent'
                        : item.state === 'FAILED' || item.state === 'REFUSED'
                          ? 'red'
                          : 'amber'
                    }
                  >
                    {item.state}
                  </Badge>
                </div>
                {conversationId && item.resultRef && (
                  <SourceRefViewer
                    conversationId={conversationId}
                    sourceRef={item.resultRef}
                    testIdPrefix={`bh-delegate-${item.operationId}`}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface ChatMessageListProps {
  state: RunnerSessionState;
}

export default function ChatMessageList({ state }: ChatMessageListProps) {
  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const isRunning = Boolean(state.activeRunId) || state.runState === 'RUNNING';

  const rows = useMemo<ThreadRow[]>(() => {
    const list: ThreadRow[] = state.messages.map((message) => ({
      kind: 'message',
      key: message.id,
      message,
    }));
    if (state.streamingDraft) {
      list.push({
        kind: 'draft',
        key: `draft-${state.streamingDraft.runId ?? 'live'}`,
        draft: state.streamingDraft,
      });
    }
    return list;
  }, [state.messages, state.streamingDraft]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 120,
    overscan: 6,
    initialRect: { width: 820, height: 600 },
  });

  // Gently follow new messages or streaming output when container is scrollable.
  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el || rows.length === 0) return;
    if (typeof el.scrollHeight === 'number' && el.scrollHeight > el.clientHeight) {
      el.scrollTop = el.scrollHeight;
    }
  }, [rows.length, state.streamingDraft?.text]);

  const virtualItems = virtualizer.getVirtualItems();

  const renderRowCard = (row: ThreadRow) =>
    row.kind === 'message' ? (
      <article
        data-testid={`bh-chat-msg-${row.message.role}-${row.message.seq}`}
        className={cn(
          'rounded-[8px] border px-4 py-3',
          row.message.role === 'user'
            ? 'border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)]'
            : 'border-[var(--bh-border)] bg-[var(--bh-bg-panel)]',
        )}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] text-[var(--bh-text-secondary)]">
          <span className="flex items-center gap-1.5 font-medium text-[var(--bh-text-primary)]">
            {row.message.role === 'user' ? (
              <>
                <User className="h-3.5 w-3.5 text-[var(--bh-blue)]" aria-hidden="true" />
                <span>研究者</span>
              </>
            ) : (
              <>
                <Bot className="h-3.5 w-3.5 text-[var(--bh-accent)]" aria-hidden="true" />
                <span>Receptor 回复</span>
              </>
            )}
          </span>
          <span className="font-mono text-[11px] text-[var(--bh-text-muted)]">
            #{row.message.seq}
          </span>
        </div>
        {row.message.role === 'user' ? (
          <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[var(--bh-text-primary)]">
            {row.message.text}
          </div>
        ) : (
          <SafeMarkdown content={row.message.text} />
        )}
      </article>
    ) : (
      <article
        data-testid={row.draft.incomplete ? 'bh-chat-incomplete-draft' : 'bh-chat-streaming-draft'}
        className={cn(
          'rounded-[8px] border px-4 py-3',
          row.draft.incomplete
            ? 'border-[var(--bh-amber)] bg-[var(--bh-amber-soft)]'
            : 'border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)]',
        )}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px]">
          <span className="flex items-center gap-1.5 font-medium text-[var(--bh-text-primary)]">
            {row.draft.incomplete ? (
              <>
                <AlertTriangle
                  className="h-3.5 w-3.5 text-[var(--bh-amber)]"
                  aria-hidden="true"
                />
                <span>未完成片段</span>
              </>
            ) : (
              <>
                <Spinner className="h-3.5 w-3.5 text-[var(--bh-accent)]" />
                <span>正在流式输出…</span>
              </>
            )}
          </span>
          {row.draft.incomplete && (
            <Badge tone="amber">运行已提前结束，内容未定稿</Badge>
          )}
        </div>
        <SafeMarkdown content={row.draft.text} />
      </article>
    );

  return (
    <div
      ref={scrollParentRef}
      data-testid="bh-chat-message-list"
      className="min-h-0 flex-1 overflow-y-auto px-5 py-5"
    >
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4">
        {virtualItems.length > 0 ? (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualItems.map((virtualItem) => {
              const row = rows[virtualItem.index];
              if (!row) return null;
              return (
                <div
                  key={row.key}
                  data-index={virtualItem.index}
                  ref={(node) => {
                    if (node && node.getBoundingClientRect().height > 0) {
                      virtualizer.measureElement(node);
                    }
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualItem.start}px)`,
                  }}
                  className="pb-3.5"
                >
                  {renderRowCard(row)}
                </div>
              );
            })}
          </div>
        ) : rows.length > 0 ? (
          <div className="flex flex-col gap-3.5">
            {rows.map((row) => (
              <div key={row.key}>{renderRowCard(row)}</div>
            ))}
          </div>
        ) : null}

        <ExecutionTracePanel
          conversationId={state.conversationId}
          toolCalls={state.toolCalls}
          delegations={state.delegations}
          rawEventCount={state.rawEvents.length}
        />

        {isRunning && !state.streamingDraft && (
          <div
            data-testid="bh-chat-running-indicator"
            className="flex items-center gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-3.5 py-2.5 text-[12.5px] text-[var(--bh-text-secondary)]"
          >
            <Spinner className="h-3.5 w-3.5 text-[var(--bh-accent)]" />
            <span>
              {state.cancelRequested
                ? '已发送中断请求，等待 Receptor 确认并结算进行中操作…'
                : 'Receptor 正在执行本轮任务，等待事件流返回…'}
            </span>
          </div>
        )}

        {!isRunning && state.runEndReason && (
          <div
            data-testid="bh-chat-run-ended-note"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-3.5 py-2 text-[12px] text-[var(--bh-text-secondary)]"
          >
            <span>
              本轮技术执行状态：<strong className="text-[var(--bh-text-primary)]">{state.runEndReason}</strong>
              {state.runEndDetail ? `（${state.runEndDetail}）` : ''}
            </span>
            {state.mode === 'research' && (
              <span className="text-[11.5px] text-[var(--bh-text-muted)]">
                科学交付状态以 Core 权威记录为准
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
