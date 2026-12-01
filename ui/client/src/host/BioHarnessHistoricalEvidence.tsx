/** Explicit owner-backed historical bytes, separate from current live-file preview. */
import React, { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Spinner } from '@librechat/client';
import type { EvidenceAnchor, HistoricalContentStatus } from './bioharness';
import { bhKeys, evidenceAnchorKey, fetchEvidenceHistory } from './bioharness';

const EvidenceCodeViewer = lazy(() => import('./BioHarnessEvidenceCodeViewer'));

const STATUS_DETAIL: Record<Exclude<HistoricalContentStatus, 'AVAILABLE'>, string> = {
  NOT_SNAPSHOTTED: 'The Core record did not preserve historical text for this reference.',
  UNAVAILABLE: 'The recorded snapshot is not accessible; current files cannot replace it.',
  MISMATCH: 'The stored snapshot no longer matches the recorded SHA-256.',
  UNSUPPORTED_FORMAT: 'This recorded snapshot is not supported as UTF-8 text.',
  TOO_LARGE: 'The recorded content is outside the existing Core snapshot text contract.',
};

export default function BioHarnessHistoricalEvidence({
  service, workspace, anchor, name,
}: {
  service: string;
  workspace: string;
  anchor: EvidenceAnchor;
  name: string;
}) {
  const key = evidenceAnchorKey(anchor);
  const [requested, setRequested] = useState<string | null>(null);
  const query = useQuery({
    queryKey: bhKeys.evidenceHistory(service, workspace, anchor),
    queryFn: () => fetchEvidenceHistory(workspace, anchor),
    enabled: requested === key,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const result = requested === key ? query.data : undefined;
  const available = result?.ok && result.content_status === 'AVAILABLE' &&
    typeof result.content === 'string';
  return (
    <section className="border-border-light bg-surface-primary space-y-2 rounded-xl border p-3 text-xs"
      data-testid="bh-evidence-history-panel" aria-label="Recorded historical text">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-text-primary font-semibold">Recorded historical text</h2>
          <p className="text-text-secondary">Core-saved evidence version, not the current source file.</p>
        </div>
        <Button type="button" size="sm" variant="outline"
          data-testid="bh-read-recorded-history"
          disabled={query.isFetching && requested === key}
          onClick={() => setRequested(key)}>
          Read saved UTF-8 text
        </Button>
      </div>
      {requested !== key ? (
        <p className="text-text-tertiary">Historical contents are requested only when selected.</p>
      ) : query.isLoading ? (
        <p role="status" className="text-text-secondary flex items-center gap-2">
          <Spinner className="h-3 w-3" /> Verifying the recorded SHA-256 snapshot…
        </p>
      ) : query.isError || (result && !result.ok) ? (
        <p role="alert" data-testid="bh-history-error">
          {(query.error as Error | null)?.message ||
            result?.error?.message || 'Governance could not read this recorded version.'}
        </p>
      ) : available ? (
        <div className="space-y-2">
          <p data-testid="bh-history-verified" className="text-text-secondary">
            Snapshot integrity: MATCH. Full saved UTF-8 text; content identity is not
            independent verification of the source or scientific conclusion.
          </p>
          <Suspense fallback={<pre className="max-h-[520px] overflow-auto whitespace-pre-wrap">{result.content}</pre>}>
            <EvidenceCodeViewer filename={name} content={result.content!} format="text" />
          </Suspense>
        </div>
      ) : result?.content_status ? (
        <p role="status" data-testid="bh-history-unavailable">
          {result.content_status}: {STATUS_DETAIL[result.content_status as Exclude<HistoricalContentStatus, 'AVAILABLE'>] ??
            'Historical text is not available.'} The current file is never substituted.
        </p>
      ) : (
        <p role="status">No verified historical content response is available.</p>
      )}
    </section>
  );
}
