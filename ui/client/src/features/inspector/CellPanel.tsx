/**
 * Read-only Cell inspector backed by W1 Projects public enter/record endpoints,
 * plus pure-display Category inspector (zero scientific side effects).
 */
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, FileText, Folder, Link2, ShieldCheck, X } from 'lucide-react';
import { Badge, Button } from '~/components/ui/primitives';
import type { DisplayCategory, ProjectDisplayState } from '~/lib/categories';
import type { CellManifest, RecordRef } from '~/lib/projects';
import { projectQueries, readCellEntry, readRecord } from '~/lib/projects';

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

export default function CellPanel({
  root,
  cell,
  onClose,
}: {
  root: string;
  cell: CellManifest;
  onClose?: () => void;
}) {
  const [record, setRecord] = useState<RecordRef | null>(null);
  const entry = useQuery({
    queryKey: projectQueries.enter(root, cell.cell_id),
    queryFn: () => readCellEntry(root, cell.cell_id),
  });

  useEffect(() => {
    setRecord(null);
  }, [cell.cell_id]);

  const details = entry.data?.data;

  return (
    <div data-testid="bh-cell-panel" className="space-y-3">
      <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-wider text-[var(--bh-text-muted)]">
              研究分支 · 只读投影
            </div>
            <h2
              data-testid="bh-cell-panel-title"
              className="mt-0.5 break-words text-[15px] font-semibold text-[var(--bh-text-primary)]"
            >
              {cell.name}
            </h2>
          </div>
          {onClose && (
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="收起详情">
              <X className="h-4 w-4" />
            </Button>
          )}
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
      </section>

      <section
        className="space-y-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-requests"
      >
        <h3 className="text-[13px] font-semibold text-[var(--bh-text-secondary)]">
          关联 Request（{cell.request_ids?.length ?? 0}）
        </h3>
        {(cell.request_ids ?? []).map((id) => (
          <div
            key={id}
            className="break-all rounded-[6px] bg-[var(--bh-bg-elevated)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--bh-text-secondary)]"
          >
            {id}
          </div>
        ))}
        <p className="text-[12px] leading-relaxed text-[var(--bh-text-muted)]">
          当前仅展示 Projects 已登记的关联 Request，不在 G64 修复前盲目触发无状态 Core 读取。
        </p>
      </section>

      <section
        className="space-y-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5"
        data-testid="bh-cell-capabilities"
      >
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
          <Link2 className="h-3.5 w-3.5" /> 能力引用（{cell.capability_refs?.length ?? 0}）
        </h3>
        {cell.capability_refs?.length ? (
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
