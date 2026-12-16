/**
 * Read-only Cell inspector backed by W1 Projects public enter/record endpoints,
 * plus pure-display Category inspector (zero scientific side effects).
 */
import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, FileText, Folder, Link2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { Badge, Button, Input, Spinner } from '~/components/ui/primitives';
import { HostHttpError } from '~/lib/http';
import type { DisplayCategory, ProjectDisplayState } from '~/lib/categories';
import type { CellManifest, RecordRef } from '~/lib/projects';
import {
  extractOwnerErrorMessage,
  linkProjectRequest,
  projectQueries,
  readCellEntry,
  readCoreRequestNow,
  readProjectOperation,
  readRecord,
  saveProjectRecord,
  setProjectCapabilityRefs,
} from '~/lib/projects';
import { sanitizeBrowserDisplayData } from '~/lib/resourcePanel';

function Fact({ title, value }: { title: string; value: string | null | undefined }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-[11.5px] font-semibold tracking-wide text-[var(--bh-text-muted)]">
        {title}
      </dt>
      <dd className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--bh-text-primary)]">
        {value?.trim() || <span className="text-[var(--bh-text-muted)]">未记录</span>}
      </dd>
    </div>
  );
}

function OwnerNotices({ title, values, kind }: { title: string; values: unknown[]; kind: string }) {
  if (!values.length) return null;
  return (
    <section
      role="alert"
      data-testid={kind}
      className="rounded-[8px] border border-[var(--bh-amber)]/35 bg-[var(--bh-amber-soft)] p-3 text-[var(--bh-amber)]"
    >
      <h4 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0" /> {title}（{values.length}）
      </h4>
      <ul className="space-y-1.5 text-[12px] leading-relaxed">
        {values.map((item, i) => (
          <li key={i} className="whitespace-pre-wrap break-words">
            {typeof item === 'string' ? item : JSON.stringify(item, null, 2)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecordReader({
  root,
  recordRef,
  onClose,
}: {
  root: string;
  recordRef: RecordRef;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: projectQueries.record(root, recordRef),
    queryFn: () => readRecord(root, recordRef),
  });

  return (
    <section
      className="rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-app)] p-3"
      data-testid="bh-record-reader"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold">记录内容（所有者原文）</h4>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭记录预览">
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      {query.isLoading && (
        <p role="status" className="text-[12px] text-[var(--bh-text-muted)]">
          正在读取记录…
        </p>
      )}
      {query.isError && (
        <p role="alert" className="text-[12px] text-[var(--bh-red)]">
          记录不可用，或与登记的 SHA-256 不匹配。绝不替代为其他内容。
        </p>
      )}
      {query.data && (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2.5 text-[12px] leading-relaxed">
          {query.data.data.text}
        </pre>
      )}
      <details className="mt-2.5 text-[11.5px]">
        <summary className="cursor-pointer text-[var(--bh-text-muted)]">记录身份与完整摘要</summary>
        <div className="mt-1.5 break-all font-mono text-[var(--bh-text-secondary)]">
          <div>{recordRef.record_id}</div>
          <div>SHA-256 {recordRef.sha256}</div>
        </div>
      </details>
    </section>
  );
}

export function CategoryInspector({
  category,
  display,
  cells,
  onRename,
  onAddSubcategory,
  onDissolve,
  onUnassign,
  onSelectCell,
}: {
  category: DisplayCategory;
  display: ProjectDisplayState;
  cells: CellManifest[];
  onRename: () => void;
  onAddSubcategory?: () => void;
  onDissolve: () => void;
  onUnassign: (cellId: string) => void;
  onSelectCell: (cellId: string) => void;
}) {
  const isTop = category.parent_category_id === null;
  const members = display.assignments
    .filter((a) => a.category_id === category.category_id)
    .map((a) => cells.find((c) => c.cell_id === a.cell_id))
    .filter((c): c is CellManifest => Boolean(c));
  const subCategories = display.categories.filter(
    (c) => c.parent_category_id === category.category_id,
  );

  return (
    <div data-testid="bh-category-inspector" className="space-y-3">
      <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--bh-text-secondary)]">
            展示分类（纯收纳）
          </span>
          <Badge tone="blue">{isTop ? '一级分类' : '二级分类'}</Badge>
        </div>
        <div className="flex items-center gap-2 text-[15px] font-semibold">
          <Folder className="h-4 w-4 text-[var(--bh-text-secondary)]" />
          <span>{category.name}</span>
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--bh-text-secondary)]">
          仅用于界面分组折叠，不承载科学问题、计划、证据或工作目录，也不改变研究树归属关系。
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={onRename}>
            重命名
          </Button>
          {isTop && onAddSubcategory && (
            <Button size="sm" onClick={onAddSubcategory}>
              ＋ 新建子分类
            </Button>
          )}
          <Button size="sm" variant="danger" onClick={onDissolve}>
            解散分类
          </Button>
        </div>
      </div>

      <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
        <div className="mb-2 text-[12.5px] font-semibold text-[var(--bh-text-secondary)]">
          收纳的入口直接子分支（{members.length}）
        </div>
        {members.length === 0 ? (
          <p className="text-[12.5px] text-[var(--bh-text-muted)]">
            暂无直接收纳分支{subCategories.length ? `（含 ${subCategories.length} 个子分类）` : ''}
          </p>
        ) : (
          <div className="space-y-1.5">
            {members.map((cell) => (
              <div
                key={cell.cell_id}
                className="flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 hover:bg-[var(--bh-bg-hover)]"
              >
                <button
                  type="button"
                  onClick={() => onSelectCell(cell.cell_id)}
                  className="min-w-0 flex-1 truncate text-left text-[13px]"
                >
                  {cell.name}
                </button>
                <Button size="sm" variant="ghost" onClick={() => onUnassign(cell.cell_id)}>
                  移出
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const INITIAL_REQUEST_FETCH_LIMIT = 5;

const CORE_PHASE_LABELS: Record<string, string> = {
  INTAKE: '问题受理（INTAKE）',
  PLANNING: '方案规划（PLANNING）',
  EXECUTING: '研究执行（EXECUTING）',
  DELIVERED: '已交付（DELIVERED）',
  OPEN: '进行中（OPEN）',
};

function readStringField(obj: Record<string, unknown> | null | undefined, ...keys: string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return null;
}

function CoreRequestItem({
  root,
  requestId,
  autoFetch,
  cellId,
  onReconciled,
}: {
  root: string;
  requestId: string;
  autoFetch: boolean;
  cellId?: string;
  onReconciled?: () => void;
}) {
  const [requested, setRequested] = useState(autoFetch);
  const [linkOpId, setLinkOpId] = useState('');
  const [reconcileNotice, setReconcileNotice] = useState<string | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  useEffect(() => {
    if (autoFetch) setRequested(true);
  }, [autoFetch]);

  const query = useQuery({
    queryKey: projectQueries.requestNow(root, requestId),
    queryFn: ({ signal }) => readCoreRequestNow(root, requestId, signal),
    enabled: requested,
  });

  const isUnlinkedOrNotInProject =
    query.error instanceof HostHttpError &&
    (query.error.status === 404 ||
      (query.error.data as { detail?: { code?: string } } | null)?.detail?.code ===
        'REQUEST_NOT_IN_PROJECT');

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    if (!cellId || reconciling) return;
    const trimmedOp = linkOpId.trim();
    if (!trimmedOp) {
      setReconcileError('请填写原始 link op_id（UUID）后再核对补登记');
      return;
    }
    setReconcileError(null);
    setReconcileNotice(null);
    setReconciling(true);
    try {
      const opInfo = await readProjectOperation(root, trimmedOp);
      const opStatus = opInfo.data?.status ?? 'UNKNOWN';
      await linkProjectRequest(root, cellId, requestId, trimmedOp);
      setReconcileNotice(`已按原始 op_id 核对并补登记（原操作状态：${opStatus}）`);
      await query.refetch();
      onReconciled?.();
    } catch (err) {
      setReconcileError(extractOwnerErrorMessage(err, '补登记对账失败'));
    } finally {
      setReconciling(false);
    }
  }

  if (!requested) {
    return (
      <div
        data-testid={`bh-request-item-${requestId}`}
        className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-2.5 py-2"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--bh-text-secondary)]">
          {requestId}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setRequested(true)}>
          查看状态
        </Button>
      </div>
    );
  }

  const answer = query.data;
  const payload = answer?.ok === true && answer.data && typeof answer.data === 'object'
    ? answer.data
    : null;
  const rawPhase = readStringField(payload, 'phase', 'status');
  const phaseLabel = rawPhase ? (CORE_PHASE_LABELS[rawPhase.toUpperCase()] ?? rawPhase) : null;
  const nextAction =
    readStringField(payload, 'action', 'next_action') ??
    readStringField(
      payload?.call && typeof payload.call === 'object'
        ? (payload.call as Record<string, unknown>)
        : null,
      'name',
      'tool',
    );
  const rawDeliverables = payload?.deliverables ?? payload?.delivered;
  const deliverablesList = Array.isArray(rawDeliverables)
    ? rawDeliverables
    : rawDeliverables && typeof rawDeliverables === 'object'
      ? [rawDeliverables]
      : [];
  const reviewDisclosure =
    readStringField(payload, 'review_disclosure', 'disclosure') ??
    (payload?.review_summary && typeof payload.review_summary === 'object'
      ? readStringField(payload.review_summary as Record<string, unknown>, 'disclosure', 'summary', 'verdict')
      : typeof payload?.review_summary === 'string'
        ? payload.review_summary.trim()
        : null);
  const openConcerns = Array.isArray(payload?.open_concerns) ? payload.open_concerns : [];
  const ownerRefusal =
    answer?.ok === false && answer.error
      ? (() => {
          const ownerObj = answer.error.owner as { code?: unknown; message?: unknown } | null;
          if (ownerObj && typeof ownerObj === 'object') {
            const code = typeof ownerObj.code === 'string' ? ownerObj.code : '';
            const msg = typeof ownerObj.message === 'string' ? ownerObj.message : '';
            return [code, msg].filter(Boolean).join('：') || 'Core 拒绝了该只读查询';
          }
          return 'Core 拒绝了该只读查询';
        })()
      : null;

  const safeTechnical = answer
    ? sanitizeBrowserDisplayData({
        request_id: requestId,
        ok: answer.ok,
        phase: rawPhase,
        observed_at: answer.observed_at,
        content_sha256: answer.content_sha256,
        data: payload,
        error: answer.error,
      })
    : null;

  return (
    <div
      data-testid={`bh-request-item-${requestId}`}
      className="space-y-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5 text-[12px]"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-all font-mono text-[11.5px] text-[var(--bh-text-secondary)]">
          {requestId}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {query.isFetching && <Spinner className="h-3 w-3 text-[var(--bh-text-muted)]" />}
          {phaseLabel && <Badge tone="muted">{phaseLabel}</Badge>}
          {answer?.ok === false && <Badge tone="amber">未就绪 / 拒答</Badge>}
          {query.isError && <Badge tone="amber">Core 暂不可用</Badge>}
        </div>
      </div>

      {query.isLoading && (
        <div role="status" className="text-[11.5px] text-[var(--bh-text-muted)]">
          正在读取 Core 公开状态…
        </div>
      )}

      {query.isError && (
        <div className="space-y-2 text-[11.5px] text-[var(--bh-amber)]">
          <div className="flex items-center justify-between gap-2">
            <span>
              {sanitizeBrowserDisplayData(
                extractOwnerErrorMessage(query.error, 'Core 状态暂不可达'),
              ) as string}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
              <RefreshCw className="h-3 w-3" /> 重试
            </Button>
          </div>
          {isUnlinkedOrNotInProject && cellId && (
            <form
              data-testid={`bh-link-pending-box-${requestId}`}
              onSubmit={(e) => void handleReconcile(e)}
              className="space-y-1.5 rounded-[6px] border border-[var(--bh-amber)]/35 bg-[var(--bh-bg-panel)] p-2 text-[var(--bh-text-primary)]"
            >
              <div className="font-semibold text-[var(--bh-amber)]">
                LINK_PENDING 核对与补登记
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--bh-text-secondary)]">
                不会重发 science_begin；输入原始 link op_id 后先查操作状态，再用同一 op_id 补登记到当前分支。
              </p>
              <Input
                value={linkOpId}
                onChange={(e) => setLinkOpId(e.target.value)}
                placeholder="输入原始 link op_id（UUID）…"
                aria-label={`补登记 op_id (${requestId})`}
              />
              {reconcileError && (
                <p role="alert" className="text-[11px] text-[var(--bh-red)]">
                  {reconcileError}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" size="sm" variant="primary" disabled={reconciling}>
                  {reconciling ? '核对补登记中…' : '核对并补登记'}
                </Button>
              </div>
            </form>
          )}
          {reconcileNotice && (
            <p role="status" className="text-[11px] text-[var(--bh-accent)]">
              {reconcileNotice}
            </p>
          )}
        </div>
      )}

      {ownerRefusal && (
        <p className="rounded bg-[var(--bh-amber-soft)] px-2 py-1 text-[11.5px] text-[var(--bh-amber)]">
          Core 尚未记录或已归档：{sanitizeBrowserDisplayData(ownerRefusal) as string}
        </p>
      )}

      {payload && (
        <div className="space-y-1.5 text-[12px] text-[var(--bh-text-primary)]">
          {nextAction && (
            <div>
              <span className="text-[var(--bh-text-muted)]">当前动作：</span>
              <span>{sanitizeBrowserDisplayData(nextAction) as string}</span>
            </div>
          )}
          <div>
            <span className="text-[var(--bh-text-muted)]">交付物：</span>
            <span>
              {deliverablesList.length > 0
                ? `${deliverablesList.length} 项（以 Core 原文记录为准）`
                : '暂无交付物'}
            </span>
          </div>
          <div>
            <span className="text-[var(--bh-text-muted)]">审阅披露：</span>
            {reviewDisclosure ? (
              <span className="text-[var(--bh-text-secondary)]">
                {sanitizeBrowserDisplayData(reviewDisclosure) as string}
              </span>
            ) : (
              <span className="text-[var(--bh-text-muted)]">未提供审阅披露</span>
            )}
          </div>
          {openConcerns.length > 0 && (
            <div className="text-[11.5px] text-[var(--bh-amber)]">
              未决审阅关切：{openConcerns.length} 项（建议性提示，非阻断门禁）
            </div>
          )}
        </div>
      )}

      {Boolean(safeTechnical) && (
        <details className="text-[11px] text-[var(--bh-text-muted)]">
          <summary className="cursor-pointer hover:text-[var(--bh-text-secondary)]">
            技术细节（Core 原文投影 · D-9 脱敏）
          </summary>
          <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2 font-mono text-[11px] text-[var(--bh-text-secondary)]">
            {JSON.stringify(safeTechnical, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

export default function CellPanel({
  root,
  cell,
  onClose,
  onCreateChildCell,
  onMutated,
}: {
  root: string;
  cell: CellManifest;
  onClose?: () => void;
  onCreateChildCell?: (parentCell: CellManifest) => void;
  onMutated?: () => void;
}) {
  const queryClient = useQueryClient();
  const [record, setRecord] = useState<RecordRef | null>(null);
  const [loadAllRequests, setLoadAllRequests] = useState(false);
  const [recordText, setRecordText] = useState('');
  const [isHandoff, setIsHandoff] = useState(false);
  const [savingRecord, setSavingRecord] = useState(false);
  const [recordFeedback, setRecordFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [editingCaps, setEditingCaps] = useState(false);
  const [capsDraft, setCapsDraft] = useState('');
  const [savingCaps, setSavingCaps] = useState(false);
  const [capsFeedback, setCapsFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const entry = useQuery({
    queryKey: projectQueries.enter(root, cell.cell_id),
    queryFn: () => readCellEntry(root, cell.cell_id),
  });

  useEffect(() => {
    setRecord(null);
    setLoadAllRequests(false);
    setRecordFeedback(null);
    setEditingCaps(false);
    setCapsFeedback(null);
    const initialRefs = (cell.capability_refs ?? []).map((r) =>
      typeof r === 'string' ? r : JSON.stringify(r),
    );
    setCapsDraft(initialRefs.join('\n'));
  }, [cell.cell_id, cell.capability_refs]);

  async function refreshCellQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: projectQueries.enter(root, cell.cell_id) }),
      queryClient.invalidateQueries({ queryKey: projectQueries.graph(root) }),
    ]);
    onMutated?.();
  }

  async function handleSaveRecord(e: React.FormEvent) {
    e.preventDefault();
    if (savingRecord) return;
    const bodyText = recordText.trim();
    if (!bodyText) {
      setRecordFeedback({ kind: 'err', text: '请先输入记录文本内容' });
      return;
    }
    setSavingRecord(true);
    setRecordFeedback(null);
    try {
      await saveProjectRecord(root, cell.cell_id, {
        text: recordText,
        handoff: isHandoff,
      });
      setRecordText('');
      setIsHandoff(false);
      setRecordFeedback({
        kind: 'ok',
        text: isHandoff ? '已写入交接记录（Handoff）' : '已写入 T3 记录',
      });
      await refreshCellQueries();
    } catch (err) {
      setRecordFeedback({
        kind: 'err',
        text: extractOwnerErrorMessage(err, '写入记录失败'),
      });
    } finally {
      setSavingRecord(false);
    }
  }

  async function handleSaveCapabilities(e: React.FormEvent) {
    e.preventDefault();
    if (savingCaps) return;
    const refs = capsDraft
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    setSavingCaps(true);
    setCapsFeedback(null);
    try {
      await setProjectCapabilityRefs(root, cell.cell_id, refs);
      setEditingCaps(false);
      setCapsFeedback({ kind: 'ok', text: `已更新能力引用（${refs.length} 项）` });
      await refreshCellQueries();
    } catch (err) {
      setCapsFeedback({
        kind: 'err',
        text: extractOwnerErrorMessage(err, '更新能力引用失败'),
      });
    } finally {
      setSavingCaps(false);
    }
  }

  const details = entry.data?.data;
  const requestIds = cell.request_ids ?? [];
  const remainingRequests = Math.max(0, requestIds.length - INITIAL_REQUEST_FETCH_LIMIT);

  return (
    <div data-testid="bh-cell-panel" className="space-y-3">
      <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-wider text-[var(--bh-text-muted)]">
              研究分支 · 工作台投影
            </div>
            <h2
              data-testid="bh-cell-panel-title"
              className="mt-0.5 break-words text-[15px] font-semibold text-[var(--bh-text-primary)]"
            >
              {cell.name}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onCreateChildCell && (
              <Button
                size="sm"
                variant="outline"
                data-testid="bh-create-child-cell-btn"
                onClick={() => onCreateChildCell(cell)}
              >
                ＋ 新建子分支
              </Button>
            )}
            {onClose && (
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="收起详情">
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        {entry.isFetching && (
          <p role="status" className="mt-2 text-[12px] text-[var(--bh-text-muted)]">
            正在同步 Projects…
          </p>
        )}
        {entry.isError && (
          <p
            role="alert"
            className="mt-2 rounded-[6px] border border-[var(--bh-amber)]/35 bg-[var(--bh-amber-soft)] p-2 text-[12px] text-[var(--bh-amber)]"
          >
            Projects 暂时不可读取。{entry.data ? '显示上次已确认的数据，可能过期。' : '详情不可用。'}
          </p>
        )}
        {entry.data && (
          <div className="mt-2 text-[11.5px] text-[var(--bh-text-muted)]">
            来自 Projects · 最后确认 {new Date(entry.data.observed_at).toLocaleTimeString()}
          </div>
        )}
      </div>

      <section
        className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-intent"
      >
        <h3 className="mb-2.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
          长期分支意图
        </h3>
        <dl className="space-y-3">
          <Fact title="科学问题" value={cell.intent?.question} />
          <Fact title="研究目的" value={cell.intent?.purpose} />
          <Fact title="研究范围" value={cell.intent?.scope} />
          <Fact title="预期交付" value={cell.intent?.expected_delivery} />
        </dl>
      </section>

      <section
        className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-handoff"
      >
        <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
          <BookOpen className="h-3.5 w-3.5" /> 最新交接（Handoff）
        </h3>
        {details?.handoff_text != null ? (
          <pre className="whitespace-pre-wrap break-words rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5 font-sans text-[12.5px] leading-relaxed text-[var(--bh-text-primary)]">
            {details.handoff_text}
          </pre>
        ) : (
          <p className="text-[12.5px] text-[var(--bh-text-muted)]">未记录交接文本。</p>
        )}
      </section>

      <section
        className="space-y-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-records"
      >
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
          <FileText className="h-3.5 w-3.5" /> 记录与证据引用（{cell.record_refs?.length ?? 0}）
        </h3>
        {!cell.record_refs?.length && (
          <p className="text-[12.5px] text-[var(--bh-text-muted)]">无记录引用。</p>
        )}
        {(cell.record_refs ?? []).map((ref, i) => (
          <button
            key={`${ref.cell_id}:${ref.record_id}:${ref.sha256}`}
            type="button"
            data-testid={`bh-record-link-${i}`}
            onClick={() => setRecord(ref)}
            className="flex w-full items-center gap-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] px-2.5 py-2 text-left text-[12.5px] text-[var(--bh-text-primary)] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)]"
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--bh-text-secondary)]" />
            <span className="min-w-0 flex-1 truncate">记录 {i + 1}</span>
            {cell.last_handoff?.record_id === ref.record_id && <Badge tone="accent">交接</Badge>}
          </button>
        ))}
        {record && <RecordReader root={root} recordRef={record} onClose={() => setRecord(null)} />}

        <form
          onSubmit={(e) => void handleSaveRecord(e)}
          className="space-y-2 border-t border-[var(--bh-border)] pt-2.5"
          data-testid="bh-save-record-form"
        >
          <label className="block text-[12px] font-medium text-[var(--bh-text-secondary)]">
            写入记录（T3 / Handoff）
          </label>
          <textarea
            rows={3}
            value={recordText}
            onChange={(e) => setRecordText(e.target.value)}
            placeholder="输入研究记录或交接摘要…"
            aria-label="记录内容"
            className="w-full rounded-[6px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-2 text-[12.5px] text-[var(--bh-text-primary)]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--bh-text-secondary)]">
              <input
                type="checkbox"
                checked={isHandoff}
                onChange={(e) => setIsHandoff(e.target.checked)}
                data-testid="bh-record-handoff-checkbox"
              />
              标记为交接记录（Handoff）
            </label>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={savingRecord}
              data-testid="bh-save-record-btn"
            >
              {savingRecord ? '保存中…' : isHandoff ? '保存为交接' : '保存记录'}
            </Button>
          </div>
          {recordFeedback && (
            <p
              role={recordFeedback.kind === 'err' ? 'alert' : 'status'}
              className={
                recordFeedback.kind === 'err'
                  ? 'text-[11.5px] text-[var(--bh-red)]'
                  : 'text-[11.5px] text-[var(--bh-accent)]'
              }
            >
              {recordFeedback.text}
            </p>
          )}
        </form>
      </section>

      <section
        className="space-y-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-requests"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[var(--bh-text-secondary)]">
            关联 Request（{requestIds.length}）
          </h3>
          {remainingRequests > 0 && !loadAllRequests && (
            <Button
              size="sm"
              variant="ghost"
              data-testid="bh-load-remaining-requests"
              onClick={() => setLoadAllRequests(true)}
            >
              加载其余 {remainingRequests} 条
            </Button>
          )}
        </div>
        {requestIds.length === 0 ? (
          <p className="text-[12.5px] text-[var(--bh-text-muted)]">
            该分支尚未登记 Core 科研任务。
          </p>
        ) : (
          <div className="space-y-2">
            {requestIds.map((id, idx) => (
              <CoreRequestItem
                key={id}
                root={root}
                requestId={id}
                cellId={cell.cell_id}
                autoFetch={loadAllRequests || idx < INITIAL_REQUEST_FETCH_LIMIT}
                onReconciled={() => void refreshCellQueries()}
              />
            ))}
          </div>
        )}
      </section>

      <section
        className="space-y-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-capabilities"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
            <Link2 className="h-3.5 w-3.5" /> 能力引用（{cell.capability_refs?.length ?? 0}）
          </h3>
          <Button
            size="sm"
            variant="ghost"
            data-testid="bh-edit-capabilities-btn"
            onClick={() => {
              const current = (cell.capability_refs ?? []).map((r) =>
                typeof r === 'string' ? r : JSON.stringify(r),
              );
              setCapsDraft(current.join('\n'));
              setCapsFeedback(null);
              setEditingCaps((prev) => !prev);
            }}
          >
            {editingCaps ? '取消编辑' : '编辑引用'}
          </Button>
        </div>
        {editingCaps ? (
          <form
            onSubmit={(e) => void handleSaveCapabilities(e)}
            className="space-y-2"
            data-testid="bh-capabilities-form"
          >
            <textarea
              rows={3}
              value={capsDraft}
              onChange={(e) => setCapsDraft(e.target.value)}
              placeholder="每行或逗号分隔一个能力引用，如 module:literature"
              aria-label="能力引用列表"
              className="w-full rounded-[6px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-2 font-mono text-[12px] text-[var(--bh-text-primary)]"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={savingCaps}
                data-testid="bh-save-capabilities-btn"
              >
                {savingCaps ? '保存中…' : '保存引用'}
              </Button>
            </div>
          </form>
        ) : cell.capability_refs?.length ? (
          <ul className="space-y-1.5">
            {cell.capability_refs.map((ref, i) => (
              <li
                key={i}
                className="rounded-[6px] bg-[var(--bh-bg-elevated)] p-2 text-[12px] text-[var(--bh-text-primary)]"
              >
                {typeof ref === 'string' ? ref : JSON.stringify(ref)}
                <div className="mt-0.5 text-[11px] text-[var(--bh-text-muted)]">
                  仅已声明 · 未核验安装或可调用性
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-[var(--bh-text-muted)]">未声明能力引用。</p>
        )}
        {capsFeedback && (
          <p
            role={capsFeedback.kind === 'err' ? 'alert' : 'status'}
            className={
              capsFeedback.kind === 'err'
                ? 'text-[11.5px] text-[var(--bh-red)]'
                : 'text-[11.5px] text-[var(--bh-accent)]'
            }
          >
            {capsFeedback.text}
          </p>
        )}
      </section>

      <OwnerNotices
        kind="bh-cell-damaged"
        title="损坏记录（owner 原始报告）"
        values={details?.damaged_records ?? []}
      />
      <OwnerNotices
        kind="bh-cell-warnings"
        title="警告（owner 原始报告）"
        values={details?.warnings ?? []}
      />

      <details className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3 text-[11.5px]">
        <summary className="flex cursor-pointer items-center gap-1.5 text-[var(--bh-text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5" /> 技术身份（按需展开）
        </summary>
        <div className="mt-2 space-y-1 break-all font-mono text-[var(--bh-text-secondary)]">
          <div>Cell: {cell.cell_id}</div>
          <div>Project: {cell.project_id}</div>
        </div>
      </details>
    </div>
  );
}
