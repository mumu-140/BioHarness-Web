/**
 * React hook orchestrating ledger hydration + live SSE subscription for a Receptor session.
 *
 * Reuses proven patterns from `7fe33e5:ui/client/src/host/events.ts`:
 * - Synchronous session-key isolation (zero cross-conversation bleed on switch).
 * - Unmount / conversation switch closes ONLY the browser SSE reader — NEVER calls `/interrupt`.
 * - Core/Projects authority stays with owners: Core tool results, hooks, and `run.ended`
 *   trigger React Query invalidation (`projectQueries`), never local verdict synthesis.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { projectQueries } from './projects';
import {
  continueRunnerRun,
  extractRunnerError,
  fetchRunnerLedger,
  getRunnerRunStatus,
  interruptRunnerRun,
  runnerQueries,
  startRunnerRun,
  type ContinueRunInput,
  type RunnerErrorDetail,
  type RunnerEvent,
  type StartRunInput,
  type StartRunResponse,
} from './runner';
import {
  applyRunnerEvent,
  applyRunStatusSnapshot,
  applyStreamStatus,
  createInitialRunnerState,
  hydrateRunnerFromLedger,
  isTerminalRunState,
  markCancelRequested,
  type RunnerSessionState,
} from './runnerReducer';
import {
  subscribeRunnerEvents,
  type RunnerStreamSubscription,
  type RunnerStreamTarget,
  type SubscribeRunnerEventsOptions,
} from './runnerSse';

export interface UseRunnerSessionOptions {
  conversationId: string | null;
  runId?: string | null;
  projectRoot?: string | null;
  cellId?: string | null;
  enabled?: boolean;
  /** Optional injectable SSE subscriber for deterministic hook tests. */
  subscribeImpl?: (options: SubscribeRunnerEventsOptions) => RunnerStreamSubscription;
}

export interface UseRunnerSessionResult {
  state: RunnerSessionState;
  actionError: RunnerErrorDetail | null;
  isSubmitting: boolean;
  clearActionError: () => void;
  resetSession: () => void;
  startRun: (input: StartRunInput) => Promise<StartRunResponse>;
  continueRun: (input: ContinueRunInput) => Promise<StartRunResponse>;
  interruptRun: () => Promise<void>;
  refreshLedger: () => Promise<void>;
  refreshStatus: (runId?: string) => Promise<void>;
}

interface ScopedSession {
  scopeKey: string | null;
  state: RunnerSessionState;
}

function makeScopeKey(conversationId: string | null, runId: string | null): string | null {
  if (!conversationId && !runId) return null;
  return JSON.stringify([conversationId ?? '', runId ?? '']);
}

export function useRunnerSession({
  conversationId,
  runId = null,
  projectRoot = null,
  cellId = null,
  enabled = true,
  subscribeImpl = subscribeRunnerEvents,
}: UseRunnerSessionOptions): UseRunnerSessionResult {
  const queryClient = useQueryClient();
  const [internalTarget, setInternalTarget] = useState<{
    conversationId: string | null;
    runId: string | null;
  }>({ conversationId: null, runId: null });

  const effectiveConversationId = conversationId ?? internalTarget.conversationId;
  const effectiveRunId = runId ?? internalTarget.runId;
  const scopeKey = makeScopeKey(effectiveConversationId, effectiveRunId);

  const [scoped, setScoped] = useState<ScopedSession>(() => ({
    scopeKey,
    state: createInitialRunnerState({
      conversationId: effectiveConversationId,
      runId: effectiveRunId,
      projectRoot,
      cellId,
    }),
  }));
  const [actionError, setActionError] = useState<RunnerErrorDetail | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const lastInvalidatedCoreVersionRef = useRef<{ scopeKey: string | null; version: number }>({
    scopeKey: null,
    version: 0,
  });

  const prevExternalConversationIdRef = useRef<string | null>(conversationId);

  // Reset internal run tracking when caller switches conversations or navigates to a fresh new chat.
  useEffect(() => {
    const prev = prevExternalConversationIdRef.current;
    prevExternalConversationIdRef.current = conversationId;
    if (
      (conversationId &&
        internalTarget.conversationId &&
        conversationId !== internalTarget.conversationId) ||
      (prev !== null && conversationId === null)
    ) {
      setInternalTarget({ conversationId: null, runId: null });
    }
  }, [conversationId, internalTarget.conversationId]);

  // Synchronously isolate state on scope switch so previous conversation never leaks for 1 frame.
  const effectiveState: RunnerSessionState =
    scoped.scopeKey === scopeKey
      ? scoped.state
      : createInitialRunnerState({
          conversationId: effectiveConversationId,
          runId: effectiveRunId,
          projectRoot,
          cellId,
        });

  const updateScopedState = useCallback(
    (targetKey: string | null, updater: (prev: RunnerSessionState) => RunnerSessionState) => {
      setScoped((prev) => {
        if (prev.scopeKey !== targetKey) {
          return prev;
        }
        return { scopeKey: targetKey, state: updater(prev.state) };
      });
    },
    [],
  );

  useEffect(() => {
    if (!enabled || !scopeKey || (!effectiveConversationId && !effectiveRunId)) {
      setScoped({
        scopeKey,
        state: createInitialRunnerState({
          conversationId: effectiveConversationId,
          runId: effectiveRunId,
          projectRoot,
          cellId,
        }),
      });
      return;
    }

    let cancelled = false;
    let subscription: RunnerStreamSubscription | null = null;
    const readAbort = new AbortController();

    const seedState = createInitialRunnerState({
      conversationId: effectiveConversationId,
      runId: effectiveRunId,
      projectRoot,
      cellId,
    });
    setScoped({ scopeKey, state: seedState });

    const openStream = (target: RunnerStreamTarget, afterSeq: number) => {
      if (cancelled) return;
      subscription?.close();
      subscription = subscribeImpl({
        target,
        afterSeq,
        onEvent: (event: RunnerEvent) => {
          if (cancelled) return;
          updateScopedState(scopeKey, (prev) => applyRunnerEvent(prev, event));
        },
        onStatusChange: (status, detail) => {
          if (cancelled) return;
          updateScopedState(scopeKey, (prev) => applyStreamStatus(prev, status, detail ?? null));
        },
      });
    };

    const bootstrap = async () => {
      let afterSeq = 0;
      let streamTarget: RunnerStreamTarget | null = null;
      let alreadyTerminal = false;

      if (effectiveConversationId) {
        try {
          const ledgerResp = await fetchRunnerLedger(effectiveConversationId, 0, readAbort.signal);
          if (cancelled) return;
          const hydrated = hydrateRunnerFromLedger(seedState, ledgerResp.data);
          afterSeq = hydrated.lastSeq;
          setScoped({ scopeKey, state: hydrated });

          if (effectiveRunId) {
            const matchedRun = hydrated.runs.find((r) => r.id === effectiveRunId);
            alreadyTerminal = Boolean(matchedRun && isTerminalRunState(matchedRun.state));
            streamTarget = {
              kind: 'run',
              runId: effectiveRunId,
              conversationId: effectiveConversationId,
            };
          } else if (hydrated.activeRunId) {
            streamTarget = {
              kind: 'run',
              runId: hydrated.activeRunId,
              conversationId: effectiveConversationId,
            };
          } else {
            streamTarget = {
              kind: 'conversation',
              conversationId: effectiveConversationId,
            };
          }
        } catch (err) {
          if (cancelled || readAbort.signal.aborted) return;
          const detail = extractRunnerError(err, '读取会话账本失败');
          updateScopedState(scopeKey, (prev) =>
            applyStreamStatus(prev, 'error', {
              origin: detail.origin ?? 'web',
              code: detail.code ?? 'LEDGER_READ_FAILED',
              message: detail.message,
              status: detail.status,
              retryable: false,
            }),
          );
          if (effectiveRunId) {
            streamTarget = {
              kind: 'run',
              runId: effectiveRunId,
              conversationId: effectiveConversationId,
            };
          } else {
            return;
          }
        }
      } else if (effectiveRunId) {
        streamTarget = { kind: 'run', runId: effectiveRunId };
      }

      if (cancelled || !streamTarget || alreadyTerminal) {
        return;
      }
      openStream(streamTarget, afterSeq);
    };

    void bootstrap();

    return () => {
      // Closing the browser reader NEVER cancels or interrupts the remote Receptor run.
      cancelled = true;
      readAbort.abort();
      subscription?.close();
      subscription = null;
    };
  }, [
    enabled,
    scopeKey,
    effectiveConversationId,
    effectiveRunId,
    projectRoot,
    cellId,
    subscribeImpl,
    updateScopedState,
  ]);

  // Propagate authoritative Core / Projects invalidations into React Query cache.
  useEffect(() => {
    if (scoped.scopeKey !== scopeKey) return;
    if (lastInvalidatedCoreVersionRef.current.scopeKey !== scopeKey) {
      lastInvalidatedCoreVersionRef.current = {
        scopeKey,
        version: effectiveState.coreRefreshVersion,
      };
      return;
    }
    if (effectiveState.coreRefreshVersion <= lastInvalidatedCoreVersionRef.current.version) {
      return;
    }
    lastInvalidatedCoreVersionRef.current = {
      scopeKey,
      version: effectiveState.coreRefreshVersion,
    };

    const resolvedRoot = effectiveState.projectRoot ?? projectRoot;
    const resolvedCellId = effectiveState.cellId ?? cellId;
    const resolvedRequestId = effectiveState.requestId;

    if (resolvedRoot && resolvedRequestId) {
      void queryClient.invalidateQueries({
        queryKey: projectQueries.requestNow(resolvedRoot, resolvedRequestId),
      });
      void queryClient.invalidateQueries({
        queryKey: projectQueries.requestOwner(resolvedRoot, resolvedRequestId),
      });
    }
    if (resolvedRoot) {
      void queryClient.invalidateQueries({
        queryKey: projectQueries.graph(resolvedRoot),
      });
      if (resolvedCellId) {
        void queryClient.invalidateQueries({
          queryKey: projectQueries.enter(resolvedRoot, resolvedCellId),
        });
      }
    }
    if (effectiveState.conversationId) {
      void queryClient.invalidateQueries({
        queryKey: runnerQueries.ledger(effectiveState.conversationId),
      });
    }
  }, [
    effectiveState.coreRefreshVersion,
    effectiveState.projectRoot,
    effectiveState.cellId,
    effectiveState.requestId,
    effectiveState.conversationId,
    projectRoot,
    cellId,
    queryClient,
    scopeKey,
    scoped.scopeKey,
  ]);

  const startRun = useCallback(async (input: StartRunInput): Promise<StartRunResponse> => {
    setIsSubmitting(true);
    setActionError(null);
    try {
      const response = await startRunnerRun(input);
      setInternalTarget({
        conversationId: response.answer.data.conversation_id,
        runId: response.answer.data.run_id,
      });
      return response;
    } catch (err) {
      const detail = extractRunnerError(err, '启动对话运行失败');
      setActionError(detail);
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  }, []);

  const continueRun = useCallback(
    async (input: ContinueRunInput): Promise<StartRunResponse> => {
      const targetRunId = effectiveState.latestRunId ?? effectiveRunId;
      if (!targetRunId) {
        const err = new Error('No run_id available to continue');
        setActionError(extractRunnerError(err, '没有可续接的运行'));
        throw err;
      }
      setIsSubmitting(true);
      setActionError(null);
      try {
        const response = await continueRunnerRun(targetRunId, {
          ...input,
          conversation_id: input.conversation_id ?? effectiveState.conversationId ?? undefined,
        });
        setInternalTarget({
          conversationId: response.answer.data.conversation_id,
          runId: response.answer.data.run_id,
        });
        return response;
      } catch (err) {
        const detail = extractRunnerError(err, '续聊提交失败');
        setActionError(detail);
        throw err;
      } finally {
        setIsSubmitting(false);
      }
    },
    [effectiveRunId, effectiveState.conversationId, effectiveState.latestRunId],
  );

  const interruptRun = useCallback(async (): Promise<void> => {
    const activeId = effectiveState.activeRunId ?? effectiveRunId;
    if (!activeId) return;
    setActionError(null);
    try {
      const resp = await interruptRunnerRun(activeId);
      if (resp.data.cancel_requested) {
        updateScopedState(scopeKey, (prev) => markCancelRequested(prev, activeId));
      }
    } catch (err) {
      setActionError(extractRunnerError(err, '中断运行请求失败'));
      throw err;
    }
  }, [effectiveRunId, effectiveState.activeRunId, scopeKey, updateScopedState]);

  const refreshLedger = useCallback(async (): Promise<void> => {
    const cid = effectiveState.conversationId ?? effectiveConversationId;
    if (!cid) return;
    const resp = await fetchRunnerLedger(cid, 0);
    updateScopedState(scopeKey, (prev) => hydrateRunnerFromLedger(prev, resp.data));
  }, [effectiveConversationId, effectiveState.conversationId, scopeKey, updateScopedState]);

  const refreshStatus = useCallback(
    async (targetRunId?: string): Promise<void> => {
      const rid = targetRunId ?? effectiveState.activeRunId ?? effectiveState.latestRunId ?? effectiveRunId;
      if (!rid) return;
      const resp = await getRunnerRunStatus(rid);
      updateScopedState(scopeKey, (prev) => applyRunStatusSnapshot(prev, resp.data));
    },
    [
      effectiveRunId,
      effectiveState.activeRunId,
      effectiveState.latestRunId,
      scopeKey,
      updateScopedState,
    ],
  );

  const clearActionError = useCallback(() => setActionError(null), []);

  const resetSession = useCallback(() => {
    setInternalTarget({ conversationId: null, runId: null });
    setActionError(null);
    setScoped({
      scopeKey: null,
      state: createInitialRunnerState({ projectRoot, cellId }),
    });
  }, [projectRoot, cellId]);

  return {
    state: effectiveState,
    actionError,
    isSubmitting,
    clearActionError,
    resetSession,
    startRun,
    continueRun,
    interruptRun,
    refreshLedger,
    refreshStatus,
  };
}
