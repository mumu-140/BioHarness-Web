/** Read-only Cell inspector backed by Projects' public Cell enter/record reads. */
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, FileText, Link2, ShieldCheck, X } from 'lucide-react';
import type { CellManifest, RecordRef } from './projects';
import { projectQueries, readCellEntry, readRecord } from './projects';

function Fact({ title, value }: { title: string; value: string | null | undefined }) {
  return (
    <div className="space-y-1">
      <dt className="text-text-tertiary text-[11px] font-semibold uppercase tracking-wider">{title}</dt>
      <dd className="text-text-primary whitespace-pre-wrap text-[13px] leading-relaxed">
        {value?.trim() || <span className="text-text-tertiary">未记录</span>}
      </dd>
    </div>
  );
}

function OwnerNotices({ title, values, kind }: { title: string; values: unknown[]; kind: string }) {
  if (!values.length) return null;
  return (
    <section role="alert" data-testid={kind} className="rounded-xl border border-amber-300/60 bg-amber-50/70 p-3 text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/30 dark:text-amber-100">
      <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="h-4 w-4" /> {title}（{values.length}）
      </h4>
      <ul className="space-y-2 text-xs leading-relaxed">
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
  root, recordRef, onClose,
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
    <section className="border-border-light bg-surface-canvas rounded-xl border p-3" data-testid="bh-record-reader">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">记录内容（所有者原文）</h4>
        <button type="button" onClick={onClose} aria-label="关闭记录预览" className="text-text-secondary hover:text-text-primary rounded-md p-1">
          <X className="h-4 w-4" />
        </button>
      </div>
      {query.isLoading && <p role="status" className="text-text-tertiary text-xs">正在读取记录…</p>}
      {query.isError && <p role="alert" className="text-amber-600 text-xs">记录不可用，或与登记的 SHA-256 不匹配。不可替代为其他内容。</p>}
      {query.data && (
        <pre className="bg-surface-secondary max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg p-3 font-mono text-xs leading-relaxed">
          {query.data.data.text}
        </pre>
      )}
      <details className="mt-3 text-[11px]">
        <summary className="text-text-tertiary cursor-pointer">记录身份与完整摘要</summary>
        <div className="text-text-secondary mt-2 break-all font-mono">
          {recordRef.record_id}
          <div>SHA-256 {recordRef.sha256}</div>
        </div>
      </details>
    </section>
  );
}

export default function BioHarnessCellPanel({
  root, cell, onClose,
}: {
  root: string;
  cell: CellManifest;
  onClose: () => void;
}) {
  const [record, setRecord] = useState<RecordRef | null>(null);
  const entry = useQuery({
    queryKey: projectQueries.enter(root, cell.cell_id),
    queryFn: () => readCellEntry(root, cell.cell_id),
  });

  useEffect(() => { setRecord(null); }, [cell.cell_id]);

  const details = entry.data?.data;
  return (
    <aside
      data-testid="bh-cell-panel"
      aria-label="Cell 详情"
      className="border-border-light bg-surface-primary absolute inset-0 z-20 flex h-full w-full flex-col overflow-hidden border-t lg:static lg:z-auto lg:h-auto lg:w-[370px] lg:shrink-0 lg:border-s lg:border-t-0"
    >
      <header className="border-border-light flex shrink-0 items-start justify-between gap-2 border-b p-5">
        <div className="min-w-0">
          <span className="text-text-tertiary text-[11px] font-semibold tracking-widest">CELL · 只读</span>
          <h2 className="text-text-primary mt-1 break-words text-lg font-semibold" data-testid="bh-cell-panel-title">
            {cell.name}
          </h2>
        </div>
        <button onClick={onClose} type="button" aria-label="收起 Cell 详情" className="text-text-secondary hover:text-text-primary rounded-lg p-2 hover:bg-black/5">
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 space-y-5 overflow-y-auto p-5">
        {entry.isFetching && <p role="status" className="text-text-tertiary text-xs">正在同步 Projects…</p>}
        {entry.isError && (
          <p role="alert" className="rounded-lg border border-amber-300/50 p-3 text-xs text-amber-700 dark:text-amber-300">
            Projects 暂时不可读取。{entry.data ? '显示上次已确认的数据，可能过期。' : '详情不可用。'}
          </p>
        )}
        {entry.data && (
          <div className="text-text-tertiary text-[11px]">
            来自 Projects · 最后确认 {new Date(entry.data.observed_at).toLocaleString()}
          </div>
        )}
        <section className="space-y-3" data-testid="bh-cell-intent">
          <h3 className="text-text-primary text-sm font-semibold">研究意图</h3>
          <dl className="space-y-4">
            <Fact title="科学问题" value={cell.intent?.question} />
            <Fact title="研究目的" value={cell.intent?.purpose} />
            <Fact title="研究范围" value={cell.intent?.scope} />
            <Fact title="预期交付" value={cell.intent?.expected_delivery} />
          </dl>
        </section>
        <section className="border-border-light space-y-2 border-t pt-4" data-testid="bh-cell-handoff">
          <h3 className="text-text-primary flex items-center gap-2 text-sm font-semibold">
            <BookOpen className="h-4 w-4 text-text-secondary" /> 交接 / Handoff
          </h3>
          {details?.handoff_text != null ? (
            <pre className="bg-surface-secondary text-text-primary whitespace-pre-wrap break-words rounded-lg p-3 font-sans text-xs leading-relaxed">
              {details.handoff_text}
            </pre>
          ) : (
            <p className="text-text-tertiary text-xs">未记录交接文本。</p>
          )}
        </section>
        <section className="border-border-light space-y-2 border-t pt-4" data-testid="bh-cell-records">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="text-text-secondary h-4 w-4" /> 记录（{cell.record_refs?.length ?? 0}）
          </h3>
          {!cell.record_refs?.length && <p className="text-text-tertiary text-xs">无记录引用。</p>}
          {(cell.record_refs ?? []).map((ref, i) => (
            <button
              key={`${ref.cell_id}:${ref.record_id}:${ref.sha256}`}
              type="button"
              data-testid={`bh-record-link-${i}`}
              className="border-border-light text-text-secondary hover:text-text-primary flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors hover:bg-black/5"
              onClick={() => setRecord(ref)}
              title="通过 Projects 的记录公开接口读取带 SHA-256 的记录"
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">记录 {i + 1}</span>
              {cell.last_handoff?.record_id === ref.record_id && (
                <span className="text-text-tertiary shrink-0 text-[11px]">交接</span>
              )}
            </button>
          ))}
          {record && <RecordReader root={root} recordRef={record} onClose={() => setRecord(null)} />}
        </section>
        <section className="border-border-light space-y-2 border-t pt-4" data-testid="bh-cell-requests">
          <h3 className="text-sm font-semibold">关联 Request（{cell.request_ids?.length ?? 0}）</h3>
          {(cell.request_ids ?? []).map((id) => (
            <div key={id} className="text-text-secondary break-all rounded-lg bg-black/5 p-2 font-mono text-xs">
              {id}
            </div>
          ))}
          <p className="text-text-tertiary text-xs leading-relaxed">
            Core 的无状态读取可能创建目录（G64）。当前仅显示 Projects 已登记的关联，不主动读取 Core 或推断执行进度。
          </p>
        </section>
        <section className="border-border-light space-y-2 border-t pt-4" data-testid="bh-cell-capabilities">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Link2 className="text-text-secondary h-4 w-4" /> 能力引用（{cell.capability_refs?.length ?? 0}）
          </h3>
          {cell.capability_refs?.length ? (
            <ul className="space-y-2">
              {cell.capability_refs.map((ref, i) => (
                <li key={i} className="bg-surface-secondary rounded-lg p-2 text-xs">
                  {typeof ref === 'string' ? ref : JSON.stringify(ref)}
                  <div className="text-text-tertiary mt-1 text-[11px]">仅已声明 · 未核验安装或可调用性</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-text-tertiary text-xs">未声明能力引用。</p>
          )}
        </section>
        <OwnerNotices kind="bh-cell-damaged" title="损坏记录（owner 原始报告）" values={details?.damaged_records ?? []} />
        <OwnerNotices kind="bh-cell-warnings" title="警告（owner 原始报告）" values={details?.warnings ?? []} />
        <details className="border-border-light border-t pt-3 text-[11px]">
          <summary className="text-text-tertiary flex cursor-pointer items-center gap-2">
            <ShieldCheck className="h-3 w-3" /> 技术身份（按需展开）
          </summary>
          <p className="text-text-tertiary mt-2 break-all font-mono">{cell.cell_id}</p>
          <p className="text-text-tertiary mt-1 break-all font-mono">Project {cell.project_id}</p>
        </details>
      </div>
    </aside>
  );
}
