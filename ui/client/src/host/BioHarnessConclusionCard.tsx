/**
 * Delivered research conclusion: Core's recorded answer, limitations and review disclosure
 * from `views/now`, rendered with LibreChat's adopted Markdown (not upstream LibreChat code).
 */
import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { FileText, GitBranch } from 'lucide-react';
import type { TMessage } from 'librechat-data-provider';
import MarkdownLite from '~/components/Chat/Messages/Content/MarkdownLite';
import type { NowData } from './bioharness';
import { BIOHARNESS_ENDPOINT } from './bioharness';
import type { BranchSourceRef } from './workspace';
import { useBhText } from './i18n';

export interface ConclusionContextValue {
  conversationId: string;
  /** The message row that stands for Core's delivery confirmation, if one was recorded. */
  deliveryMessageId: string | null;
  nowData: NowData | null;
  runActive: boolean;
  onBranch: (source: BranchSourceRef) => void;
  onOpenEvidence: () => void;
}

const ConclusionContext = createContext<ConclusionContextValue | null>(null);

export function ConclusionProvider({ value, children }: {
  value: ConclusionContextValue | null; children: ReactNode;
}) {
  return <ConclusionContext.Provider value={value}>{children}</ConclusionContext.Provider>;
}

export function isDeliveredNow(nowData: NowData | null | undefined): boolean {
  return Boolean(nowData && (nowData.phase === 'DELIVERED' || nowData.delivery_kind));
}

/** Replaces the delivery-confirmation row in the message list with the conclusion card. */
export function ConclusionMessage({ message, children }: { message: TMessage; children: ReactNode }) {
  const context = useContext(ConclusionContext);
  if (
    !context ||
    !context.deliveryMessageId ||
    message.endpoint !== BIOHARNESS_ENDPOINT ||
    message.conversationId !== context.conversationId ||
    message.messageId !== context.deliveryMessageId ||
    !isDeliveredNow(context.nowData)
  ) {
    return <>{children}</>;
  }
  return (
    <ConclusionCard
      nowData={context.nowData!}
      runActive={context.runActive}
      onBranch={context.onBranch}
      onOpenEvidence={context.onOpenEvidence}
    />
  );
}

function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h4 className="text-text-secondary text-[13px] font-semibold">{title}</h4>
      {children}
    </section>
  );
}

export function ConclusionCard({ nowData, runActive, onBranch, onOpenEvidence }: {
  nowData: NowData;
  runActive: boolean;
  onBranch: (source: BranchSourceRef) => void;
  onOpenEvidence: () => void;
}) {
  const { tr } = useBhText();
  const answer = typeof nowData.answer === 'string' ? nowData.answer.trim() : '';
  const limitations = useMemo(
    () => (Array.isArray(nowData.limitations) ? nowData.limitations.filter((x) => typeof x === 'string' && x.trim()) : []),
    [nowData.limitations],
  );
  const concerns = Array.isArray(nowData.open_concerns) ? nowData.open_concerns : [];
  const unresolved = Array.isArray(nowData.unresolved_steps) ? nowData.unresolved_steps : [];
  const disclosure = typeof nowData.disclosure === 'string' ? nowData.disclosure.trim() : '';
  const requestScope =
    typeof nowData.scope_context?.scope_id === 'string' ? nowData.scope_context.scope_id : null;
  const kind = nowData.delivery_kind ?? null;
  const kindLabel = kind === 'PARTIAL' || nowData.phase === 'PARTIAL_DELIVERED'
    ? tr('部分交付', 'Partially delivered')
    : tr('已交付', 'Delivered');

  return (
    <div data-testid="bh-hitl-delivered" className="w-full py-2">
      <article
        data-testid="bh-conclusion-card"
        aria-labelledby="bh-conclusion-title"
        className="bg-surface-primary space-y-6 rounded-[22px] px-6 py-6 shadow-[var(--bh-sh-panel)] sm:px-7"
      >
        <header className="flex items-center justify-between gap-3">
          <h3 id="bh-conclusion-title" className="text-text-primary text-[20px] font-bold tracking-[-0.02em]">
            {tr('结论', 'Conclusion')}
          </h3>
          <span className="text-text-secondary inline-flex items-center gap-1.5 text-[13px] font-medium"
            title={kind ? `${nowData.request_id} · ${kind}` : nowData.request_id}>
            <span className="bh-dot bh-dot--ok" aria-hidden="true" />
            {kindLabel}
          </span>
        </header>

        {answer ? (
          <div className="bh-conclusion-body markdown prose dark:prose-invert light max-w-none break-words"
            data-testid="bh-conclusion-answer">
            <MarkdownLite content={answer} codeExecution={false} />
          </div>
        ) : (
          <p className="text-text-secondary text-[15px]" data-testid="bh-conclusion-answer">
            {tr('Core 已确认交付，但未记录文字结论。请在“证据”中查看已提交的材料。',
              'Core confirmed delivery without a written answer. See Evidence for the submitted material.')}
          </p>
        )}

        {limitations.length > 0 && (
          <Section title={tr('局限', 'Limitations')} testId="bh-conclusion-limitations">
            <ul className="text-text-primary list-disc space-y-1.5 ps-5 text-[15px] leading-[1.7] marker:text-[color:var(--bh-faint)]">
              {limitations.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </Section>
        )}

        {concerns.length > 0 && (
          <Section title={tr('尚未解决的关注点', 'Open concerns')} testId="bh-conclusion-concerns">
            <ul className="text-text-primary list-disc space-y-1.5 ps-5 text-[15px] leading-[1.7] marker:text-[color:var(--bh-faint)]">
              {concerns.map((item, index) => (
                <li key={index}>
                  {item.about ? <span className="text-text-secondary">{item.about}：</span> : null}
                  {item.concern}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {unresolved.length > 0 && (
          <Section title={tr('未完成的步骤', 'Unresolved steps')} testId="bh-conclusion-unresolved">
            <ul className="text-text-primary space-y-1.5 text-[15px] leading-[1.7]">
              {unresolved.map((step) => (
                <li key={step.id} className="flex gap-2">
                  <span className="text-text-tertiary shrink-0 font-mono text-[13px] leading-[1.9]">{step.id}</span>
                  <span>{step.summary || step.status}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="bh-branch-delivered-btn"
            disabled={runActive}
            onClick={() => onBranch({ requestId: nowData.request_id, scopeId: requestScope })}
            className="bh-pill bh-pill--accent h-9 px-4"
          >
            <GitBranch className="h-4 w-4" aria-hidden="true" />
            <span>{tr('基于此继续研究', 'Continue research from this')}</span>
          </button>
          <button
            type="button"
            data-testid="bh-conclusion-evidence-btn"
            onClick={onOpenEvidence}
            className="bh-pill bh-pill--outline h-9 px-4"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>{tr('查看证据', 'View evidence')}</span>
          </button>
        </div>

        {disclosure && (
          <p className="border-t-[color:var(--bh-hairline)] text-text-tertiary border-t pt-4 text-[13px] leading-[1.7]"
            data-testid="bh-conclusion-disclosure">
            {disclosure}
          </p>
        )}
      </article>
    </div>
  );
}
