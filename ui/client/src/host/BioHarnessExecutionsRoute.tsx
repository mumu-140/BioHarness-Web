/**
 * Independent request/conversation execution records and module discovery view, following
 * dsh-context pulseEvents/pulseSelection filtering & calm inspection presentation
 * (not upstream LibreChat code).
 *
 * Queries `GET .../invocations` (cursor-paginated) and `GET .../modules` directly, completely
 * independent of whether the Conversation component is mounted.
 */
import React, { memo, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Activity, ArrowLeft, ChevronDown, ChevronRight, Cpu, RefreshCw, Search } from 'lucide-react';
import { Button, Spinner } from '@librechat/client';
import type {
  InvocationItem,
  DelegateReportResponse,
  ModulesResponse,
  WorkspaceConversation,
} from './bioharness';
import { bhKeys, delegateReportAnchor, fetchConversations, fetchDelegateReport, fetchModules } from './bioharness';
import { useBioHarnessWorkspace } from './workspace';
import { formatOpKindLabel, formatOpStateLabel, useBhText } from './i18n';
import { assertObservationOwner, loadedInvocations, resolveBoundConversation, useObservedInvocations } from './scientificViews';
import { useBioHarnessConversationEvents } from './events';
import BioHarnessRequestHeader from './BioHarnessRequestHeader';
import { operationKey, projectExecutionHierarchy } from './executionHierarchy';
import { ObservedDomainOutputBanner } from './BioHarnessDomainRenderers';

const KIND_OPTIONS = ['all', 'core', 'hook', 'model', 'tool', 'delegation', 'subagent', 'host_read'] as const;
const STATE_OPTIONS = ['all', 'STARTED', 'SUCCEEDED', 'REFUSED', 'FAILED', 'UNKNOWN', 'CANCELLED'] as const;

const STATE_BADGE: Record<string, string> = {
  SUCCEEDED: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  STARTED: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  REFUSED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  UNKNOWN: 'bg-amber-500/20 text-amber-800 dark:text-amber-200',
  CANCELLED: 'bg-surface-hover text-text-secondary',
  FAILED: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

function recordedDelegateRole(item: InvocationItem): { origin: string; label: string; version?: number } | null {
  if (item.kind !== 'subagent') return null;
  const value = item.details?.role;
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if ((candidate.origin !== 'preset' && candidate.origin !== 'dynamic') ||
      typeof candidate.label !== 'string') return null;
  return {
    origin: candidate.origin,
    label: candidate.label,
    version: typeof candidate.version === 'number' ? candidate.version : undefined,
  };
}

function isOmittedPayload(value: unknown): value is { omitted: true; characters: number; head: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).omitted === true &&
    typeof (value as Record<string, unknown>).characters === 'number'
  );
}

/** Per AGENTS.md: collapse raw IDs/JSON by default, auto-expanding on failure, UNKNOWN, or partial/omitted payloads. */
export function shouldAutoExpandExecutionDetails(item: InvocationItem): boolean {
  return (
    item.state === 'FAILED' ||
    item.state === 'UNKNOWN' ||
    item.state === 'REFUSED' ||
    Boolean(item.error) ||
    isOmittedPayload(item.input) ||
    isOmittedPayload(item.output)
  );
}

function PayloadBlock({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) {
    return (
      <div className="text-xs">
        <div className="text-text-tertiary font-semibold uppercase">{label}</div>
        <p className="text-text-tertiary mt-0.5 italic">Not recorded / empty</p>
      </div>
    );
  }
  if (isOmittedPayload(value)) {
    return (
      <div className="text-xs" data-testid={`bh-omitted-${label.toLowerCase()}`}>
        <div className="text-text-tertiary font-semibold uppercase">{label}</div>
        <div className="mt-1 rounded-lg border border-amber-400/60 bg-amber-50/70 p-2 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="font-medium">
            Omitted by host ({value.characters.toLocaleString()} characters total — remainder unknown)
          </p>
          {value.head && (
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px]">
              {value.head}
            </pre>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="text-xs">
      <div className="text-text-tertiary font-semibold uppercase">{label}</div>
      <pre className="bg-surface-secondary mt-1 max-h-72 overflow-auto rounded-lg p-2.5 font-mono text-[11px] whitespace-pre-wrap">
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

const BioHarnessExecutionsRoute = memo(function BioHarnessExecutionsRoute() {
  const { zh, tr } = useBhText();
  const [searchParams, setSearchParams] = useSearchParams();
  const { meta, service, workspace, selectedRequestId, linkedConversationId, openCapabilitiesView } =
    useBioHarnessWorkspace();
  const runtimeEnabled = meta?.runtime?.enabled === true;

  const conversationsQuery = useQuery<WorkspaceConversation[]>({
    queryKey: bhKeys.conversations(service ?? 'svc', workspace ?? ''),
    queryFn: () => fetchConversations(workspace!),
    enabled: Boolean(service && workspace && runtimeEnabled),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  const conversation = resolveBoundConversation(conversationsQuery.data, workspace,
    selectedRequestId, linkedConversationId);
  const resolvedConversationId = conversation?.id ?? null;
  const identity = JSON.stringify([service, workspace, selectedRequestId, resolvedConversationId]);
  const bindingProblem = Boolean(linkedConversationId && !conversation && !conversationsQuery.isLoading);
  const pagesQuery = useObservedInvocations(service, workspace, conversation, runtimeEnabled);
  const firstPageQuery = { ...pagesQuery, data: pagesQuery.data?.pages[0] };
  const pages = pagesQuery.data?.pages ?? [];
  const nextCursor = pagesQuery.hasNextPage ? (pages[pages.length - 1]?.next_before ?? null) : null;
  const loadingMore = pagesQuery.isFetchingNextPage;
  const loadMoreError = pagesQuery.isError && pages.length > 0 ? (pagesQuery.error as Error)?.message : null;
  const modulesQuery = useQuery<ModulesResponse>({
    queryKey: [...bhKeys.modules(service ?? 'svc', workspace ?? '', resolvedConversationId ?? ''),
      conversation?.request_id],
    queryFn: async () => assertObservationOwner(await fetchModules(workspace!, conversation!.id),
      service!, workspace!, conversation!),
    enabled: Boolean(service && workspace && conversation && runtimeEnabled),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
  // Existing conversation events refresh observations even when chat is not mounted.
  const executionLog = useBioHarnessConversationEvents(service, runtimeEnabled ? workspace : null,
    runtimeEnabled ? resolvedConversationId : null);

  const [kindFilter, setKindFilter] = useState<string>('all');
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [batchSelection, setBatchSelection] = useState<{ identity: string; key: string } | null>(null);
  const batchFilter = batchSelection?.identity === identity ? batchSelection.key : '';
  const [collapseState, setCollapseState] = useState<{ identity: string; keys: Set<string> } | null>(null);
  const collapsed = collapseState?.identity === identity ? collapseState.keys : new Set<string>();
  const [selection, setSelection] = useState<{ identity: string; id: string } | null>(null);
  const linkedOperation = searchParams.get('op');
  const linkedRun = searchParams.get('run');
  const hasLinkedOperation = linkedOperation !== null || linkedRun !== null;
  const selectedId = hasLinkedOperation ? linkedOperation && linkedRun ? linkedOperation : null
    : selection?.identity === identity ? selection.id : null;
  const setSelectedId = (id: string | null) => {
    setSelection(id ? { identity, id } : null);
    if (hasLinkedOperation) {
      const next = new URLSearchParams(searchParams);
      next.delete('op');
      next.delete('run');
      setSearchParams(next, { replace: true });
    }
  };

  const allLoadedItems = useMemo(() => loadedInvocations(pagesQuery.data?.pages), [pagesQuery.data]);

  const filtering = kindFilter !== 'all' || stateFilter !== 'all' || !!search.trim() || !!batchFilter;
  const hierarchy = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return projectExecutionHierarchy(allLoadedItems, (item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (stateFilter !== 'all' && item.state !== stateFilter) return false;
      const task = typeof item.input === 'object' && item.input !== null &&
        typeof (item.input as Record<string, unknown>).task === 'string'
        ? (item.input as Record<string, unknown>).task : '';
      const hay = `${item.name} ${item.kind} ${item.state} ${item.server ?? ''} ${item.run_id} ${task}`.toLowerCase();
      return !needle || hay.includes(needle);
    }, batchFilter, collapsed, filtering);
  }, [allLoadedItems, kindFilter, stateFilter, search, batchFilter, collapsed, filtering]);
  const batches = allLoadedItems.filter((item) => item.kind === 'delegation');
  const toggleBranch = (key: string) => {
    const keys = new Set(collapsed);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    setCollapseState({ identity, keys });
  };

  const selectedItem = useMemo(
    () => (selectedId ? allLoadedItems.find((item) => item.id === selectedId &&
      (!hasLinkedOperation || item.run_id === linkedRun)) ?? null : null),
    [selectedId, allLoadedItems, hasLinkedOperation, linkedRun],
  );

  const reportAnchor = delegateReportAnchor(selectedItem, {
    service: service ?? '', workspace: workspace ?? '', request_id: conversation?.request_id ?? '',
    conversation_id: resolvedConversationId ?? '',
  });
  const reportQuery = useQuery<DelegateReportResponse>({
    queryKey: reportAnchor ? bhKeys.delegateReport(reportAnchor) : ['bh', identity, 'no-delegate-report'],
    queryFn: () => fetchDelegateReport(reportAnchor!),
    enabled: Boolean(reportAnchor && runtimeEnabled),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    retry: false,
  });
  const related = selectedItem ? allLoadedItems.filter((item) =>
    item.run_id === selectedItem.run_id && item.id !== selectedItem.id &&
    (item.id === selectedItem.parent_operation_id || item.parent_operation_id === selectedItem.id)) : [];

  const handleLoadOlder = async () => {
    if (pagesQuery.hasNextPage && !pagesQuery.isFetching) {
      await pagesQuery.fetchNextPage();
    }
  };

  return (
    <main
      className="bg-surface-canvas flex h-full min-h-0 w-full flex-col overflow-hidden"
      role="main"
      data-testid="bh-executions-route"
    >
      <BioHarnessRequestHeader
        activeTab="executions"
        requestId={conversation?.request_id ?? selectedRequestId}
        conversationId={resolvedConversationId}
        sseConnected={executionLog.connected}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {bindingProblem && <p role="alert" className="p-3 text-xs">
          The requested conversation is not verified for this workspace/request. Select the correct
          conversation from the sidebar. Existing research runs are not interrupted.
        </p>}
        <div className="mx-auto w-full max-w-5xl space-y-4">
          {!runtimeEnabled ? (
            <div className="border-border-light bg-surface-primary/60 rounded-xl border p-6 text-center text-sm">
              Native runtime is disabled; no host execution ledger is active.
            </div>
          ) : !resolvedConversationId ? (
            <div
              data-testid="bh-executions-empty"
              className="border-border-light bg-surface-primary/60 rounded-xl border p-6 text-center text-sm"
            >
              Select a conversation from the sidebar to inspect its observed execution records.
            </div>
          ) : selectedItem ? (
            /* Single invocation detail subpage (replaces list for focused inspection) */
            <section data-testid="bh-execution-detail" className="space-y-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="bh-back-to-executions-btn"
                onClick={() => setSelectedId(null)}
                className="gap-1.5 text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to execution records</span>
              </Button>

              <div className="border-border-light bg-surface-primary space-y-4 rounded-xl border p-4">
                <div className="border-border-light flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-text-primary font-mono text-base font-semibold">
                        {selectedItem.name}
                      </h1>
                      <span className="bg-surface-hover text-text-secondary rounded px-2 py-0.5 text-xs">
                        {formatOpKindLabel(selectedItem.kind, zh)}
                      </span>
                      {recordedDelegateRole(selectedItem) && (
                        <span className="text-text-secondary text-xs" data-testid="bh-exec-selected-role">
                          {recordedDelegateRole(selectedItem)?.origin === 'preset'
                            ? tr('常用角色', 'Preset') : tr('临时专项', 'Dynamic')}
                          {' · '}{recordedDelegateRole(selectedItem)?.label}
                          {recordedDelegateRole(selectedItem)?.version !== undefined &&
                            (' v' + recordedDelegateRole(selectedItem)?.version)}
                        </span>
                      )}
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          STATE_BADGE[selectedItem.state] ?? 'bg-surface-hover text-text-secondary'
                        }`}
                      >
                        {formatOpStateLabel(selectedItem.state, zh)}
                      </span>
                    </div>
                  </div>
                  <div className="text-text-tertiary text-right font-mono text-[11px]">
                    <div>Started: {selectedItem.started_at}</div>
                    <div>Ended: {selectedItem.ended_at ?? 'In progress / unrecorded'}</div>
                  </div>
                </div>

                {selectedItem.note && (
                  <p className="text-text-secondary text-xs">{selectedItem.note}</p>
                )}

                <ObservedDomainOutputBanner
                  output={selectedItem.output}
                  name={selectedItem.name}
                  server={selectedItem.server}
                />

                {(selectedItem.kind === 'delegation' || selectedItem.kind === 'subagent' ||
                  selectedItem.parent_operation_id) && (
                  <section className="border-border-light space-y-2 rounded-lg border p-3 text-xs">
                    <h2 className="font-medium">{tr('关联执行记录', 'Related execution records')}</h2>
                    <p className="text-text-secondary">
                      {tr('执行归属，不代表科研依赖。仅显示已加载记录。', 'Execution ownership, not scientific dependencies. Loaded records only.')}
                    </p>
                    {related.map((item) => (
                      <Button key={item.id} type="button" variant="outline" size="sm"
                        className="mr-1 max-w-full gap-1 text-xs"
                        onClick={() => setSelectedId(item.id)}>
                        <span className="truncate">
                          {formatOpKindLabel(item.kind, zh)} · {formatOpStateLabel(item.state, zh)}
                        </span>
                      </Button>
                    ))}
                    {related.length === 0 && (
                      <p className="text-text-tertiary">{tr('关联记录尚未加载或未记录。', 'Related records not loaded or not recorded.')}</p>
                    )}
                  </section>
                )}
                {selectedItem.kind === 'subagent' && (
                  <section data-testid="bh-delegate-report" className="border-border-light space-y-2 rounded-lg border p-3 text-xs">
                    <h2 className="font-medium">{tr('候选报告', 'Candidate report')}</h2>
                    <p className="text-text-secondary">
                      {tr('子任务候选，尚未经独立科研验证；来源引用仍需复核。', 'Delegate candidate, not independently scientifically verified. Source references require review.')}
                    </p>
                    {!reportAnchor ? (
                      <p className="text-text-tertiary">{tr('无可核验的完整报告。', 'No complete report with a verifiable identity.')}</p>
                    ) : reportQuery.isFetching ? (
                      <Spinner />
                    ) : reportQuery.isError || !reportQuery.data ? (
                      <p role="alert">{tr('报告当前不可读取；不替换为其他版本。', 'Recorded report unavailable; no replacement version used.')}</p>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap break-words">{reportQuery.data.report.summary}</p>
                        {([
                          ['findings', tr('发现', 'Findings')],
                          ['evidence_refs', tr('待核实来源', 'Unverified references')],
                          ['counterevidence', tr('反证', 'Counterevidence')],
                          ['limitations', tr('局限', 'Limitations')],
                          ['unresolved_questions', tr('未解决问题', 'Unresolved questions')],
                        ] as const).map(([key, label]) => (
                          <div key={key} className="space-y-1">
                            <h3 className="font-medium">{label}</h3>
                            {reportQuery.data.report[key].length === 0 ? (
                              <p className="text-text-tertiary">{tr('报告未列出条目。', 'No entries in the report.')}</p>
                            ) : (
                              <ul className="list-disc space-y-1 pl-4">
                                {reportQuery.data.report[key].map((entry, i) => (
                                  <li key={i} className="whitespace-pre-wrap break-words">{entry}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))}
                      </>
                    )}
                  </section>
                )}

                <details
                  key={selectedItem.id}
                  data-testid="bh-exec-tech-details"
                  open={shouldAutoExpandExecutionDetails(selectedItem)}
                  className="border-border-light bg-surface-secondary/30 rounded-lg border p-3"
                >
                  <summary className="text-text-secondary cursor-pointer select-none text-xs font-medium">
                    Technical details (raw operation IDs &amp; redacted JSON payloads)
                  </summary>
                  <div className="mt-3 space-y-3">
                    <p className="text-text-tertiary font-mono text-[11px]">
                      op={selectedItem.id} · run={selectedItem.run_id}
                      {selectedItem.server ? ` · server=${selectedItem.server}` : ''}
                      {selectedItem.initiator ? ` · initiator=${selectedItem.initiator}` : ''}
                    </p>
                    <PayloadBlock label="Input" value={selectedItem.input} />
                    <PayloadBlock label="Output" value={selectedItem.output} />
                    {selectedItem.error && <PayloadBlock label="Error" value={selectedItem.error} />}
                    {selectedItem.details && Object.keys(selectedItem.details).length > 0 && (
                      <PayloadBlock label="Details" value={selectedItem.details} />
                    )}
                  </div>
                </details>
              </div>
            </section>
          ) : (
            <>
              {hasLinkedOperation && (
                <div role="status" className="border-border-light rounded-lg border p-2 text-xs">
                  {tr('所选执行尚未加载或不属于本会话；不会替换为其他执行记录。', 'Selected execution is not loaded or not bound to this conversation; no substitute is shown.')}
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedId(null)}>
                    {tr('返回列表', 'Clear selection')}
                  </Button>
                </div>
              )}
              {/* Header + Refresh */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-text-primary flex items-center gap-1.5 text-base font-semibold">
                    <Activity className="h-4 w-4" aria-hidden="true" />
                    <span>Observed execution records</span>
                  </h1>
                  <p className="text-text-tertiary text-xs">
                    {firstPageQuery.data?.note ??
                      'Technical host observations only; not scientific validation. Missing/omitted payloads remain unknown.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="bh-executions-refresh-btn"
                  onClick={() => {
                    void firstPageQuery.refetch();
                    void modulesQuery.refetch();
                  }}
                  className="gap-1.5 text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh</span>
                </Button>
              </div>

              {/* Filter controls (dsh-context pulseEvents style pills + search) */}
              <div className="border-border-light bg-surface-primary/60 flex flex-wrap items-center gap-2 rounded-xl border p-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by kind">
                  {KIND_OPTIONS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      data-testid={`bh-exec-kind-${k}`}
                      onClick={() => setKindFilter(k)}
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                        kindFilter === k
                          ? 'bg-surface-hover text-text-primary'
                          : 'text-text-tertiary hover:text-text-primary'
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter by state"
                  data-testid="bh-exec-state-select"
                  value={stateFilter}
                  onChange={(e) => setStateFilter(e.target.value)}
                  className="border-border-medium bg-surface-primary text-text-primary rounded-md border px-2 py-1 text-xs"
                >
                  {STATE_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {tr(`状态：${formatOpStateLabel(st, true)}`, `State: ${st}`)}
                    </option>
                  ))}
                </select>

                {batches.length > 0 && (
                  <select aria-label={tr('按委派批次筛选', 'Filter by delegation batch')}
                    data-testid="bh-exec-batch-select" value={batchFilter}
                    onChange={(e) => setBatchSelection({ identity, key: e.target.value })}
                    className="border-border-medium bg-surface-primary text-text-primary max-w-full rounded-md border px-2 py-1 text-xs">
                    <option value="">{tr('全部批次', 'All batches')}</option>
                    {batches.map((item) => (
                      <option key={operationKey(item)} value={operationKey(item)}>
                        {formatOpStateLabel(item.state, zh)} · {item.started_at}
                      </option>
                    ))}
                  </select>
                )}
                <div className="relative min-w-[160px] flex-1">
                  <Search
                    className="text-text-tertiary pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter loaded records…"
                    aria-label="Filter loaded execution records"
                    data-testid="bh-exec-search"
                    className="border-border-medium bg-surface-primary text-text-primary w-full rounded-md border py-1 pl-7 pr-2 text-xs"
                  />
                </div>

                <span className="text-text-tertiary text-[11px]" data-testid="bh-exec-page-disclosure">
                  Showing {hierarchy.matched} of {allLoadedItems.length} loaded
                  {firstPageQuery.isError ? ' (refresh unavailable)' : nextCursor !== null ? ' (more older records available)' : firstPageQuery.data ? ' (all loaded)' : ' (not yet confirmed)'}
                </span>
              </div>

              {(firstPageQuery.isError || !executionLog.connected) && allLoadedItems.length > 0 && (
                <p role="status" className="text-xs" data-testid="bh-exec-stale">
                  {tr('执行记录当前未实时确认；显示上次确认记录。', 'Execution observations not currently live; showing last confirmed records.')}
                  {pagesQuery.dataUpdatedAt ? ` · ${new Date(pagesQuery.dataUpdatedAt).toLocaleTimeString()}` : ''}
                </p>
              )}
              {firstPageQuery.isLoading ? (
                <div className="text-text-secondary flex items-center gap-2 py-6 text-sm">
                  <Spinner className="h-4 w-4" />
                  <span>Loading execution records…</span>
                </div>
              ) : firstPageQuery.isError && allLoadedItems.length === 0 ? (
                <div role="alert" className="border-status-error-border bg-status-error-subtle rounded-xl border p-3 text-xs">
                  {(firstPageQuery.error as Error)?.message || 'Failed to load execution records.'}
                </div>
              ) : hierarchy.rows.length === 0 ? (
                <div className="border-border-light bg-surface-primary/50 text-text-secondary rounded-xl border p-6 text-center text-xs">
                  No execution records match the current filter.
                </div>
              ) : (
                <ul className="space-y-1.5" data-testid="bh-executions-list">
                  {hierarchy.rows.map(({ item, depth, contextOnly, hasChildren, parentUnavailable }) => (
                    <li key={operationKey(item)} className="flex min-w-0 items-start gap-1"
                      style={{ paddingInlineStart: Math.min(depth, 4) * 14 }}
                      data-depth={depth} data-context-only={contextOnly ? 'true' : undefined}>
                      {hasChildren && !filtering && (
                        <button type="button" className="hover:bg-surface-hover mt-1 rounded p-1"
                          data-testid={`bh-exec-toggle-${item.id}`}
                          aria-expanded={!collapsed.has(operationKey(item))}
                          aria-label={collapsed.has(operationKey(item)) ? tr('展开子记录', 'Expand children') : tr('折叠子记录', 'Collapse children')}
                          onClick={() => toggleBranch(operationKey(item))}>
                          {collapsed.has(operationKey(item)) ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`bh-exec-row-${item.id}`}
                        onClick={() => setSelectedId(item.id)}
                        className="border-border-light bg-surface-primary hover:bg-surface-hover/50 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="bg-surface-hover text-text-secondary shrink-0 rounded px-1.5 py-0.5 text-[10px]">
                            {formatOpKindLabel(item.kind, zh)}
                          </span>
                          <span className="text-text-primary truncate font-mono font-medium">
                            {item.name}
                          </span>
                          {recordedDelegateRole(item) && (
                            <span className="text-text-secondary truncate text-[11px]" data-testid="bh-exec-row-role">
                              {recordedDelegateRole(item)?.origin === 'preset'
                                ? tr('常用', 'Preset') : tr('动态', 'Dynamic')}
                              {' · '}{recordedDelegateRole(item)?.label}
                            </span>
                          )}
                          {contextOnly && <span className="text-text-tertiary">{tr('上级记录', 'Parent context')}</span>}
                          {parentUnavailable && <span className="text-text-tertiary">{tr('上级未加载', 'Parent unavailable')}</span>}
                          {item.server && (
                            <span className="text-text-tertiary truncate text-[11px]">
                              @{item.server}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              STATE_BADGE[item.state] ?? 'bg-surface-hover text-text-secondary'
                            }`}
                          >
                            {formatOpStateLabel(item.state, zh)}
                          </span>
                          <span className="text-text-tertiary font-mono text-[10px]">
                            {item.started_at}
                          </span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {loadMoreError && (
                <div role="alert" className="text-text-destructive text-xs">
                  {loadMoreError}
                </div>
              )}

              {nextCursor !== null && (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="bh-exec-load-older-btn"
                    disabled={pagesQuery.isFetching}
                    onClick={() => void handleLoadOlder()}
                    className="text-xs"
                  >
                    {loadingMore ? 'Loading older records…' : 'Load older records'}
                  </Button>
                </div>
              )}

              {/* Configured module discovery summary */}
              {modulesQuery.isError && <p role="alert" className="text-xs">
                Module observations unavailable; this does not establish that modules were unused.
              </p>}
              {modulesQuery.data && (
                <section
                  data-testid="bh-modules-section"
                  className="border-border-light bg-surface-primary/50 space-y-2 rounded-xl border p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Configured module tool servers ({modulesQuery.data.servers.length})</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="bh-exec-open-domain-modules-btn"
                      onClick={() => openCapabilitiesView({ tab: 'modules' })}
                      className="h-7 px-2 text-[11px]"
                    >
                      {tr('打开专业科研模块中心', 'Open Scientific Modules')}
                    </Button>
                  </div>
                  <p className="text-text-tertiary text-[11px]">{modulesQuery.data.note}</p>
                  {modulesQuery.data.servers.length === 0 ? (
                    <p className="text-text-tertiary">No external module tool servers configured.</p>
                  ) : (
                    <ul className="space-y-1">
                      {modulesQuery.data.servers.map((srv) => (
                        <li
                          key={srv.server}
                          className="border-border-light bg-surface-primary flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                        >
                          <span className="font-mono font-medium">{srv.server}</span>
                          <span className="text-text-secondary">
                            {srv.state}
                            {srv.offered_tools ? ` · ${srv.offered_tools.length} tools` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
});

export default BioHarnessExecutionsRoute;
