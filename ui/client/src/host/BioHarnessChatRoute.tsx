/**
 * BioHarness native vertical slice seated inside LibreChat's adopted ChatScreen, MessagesView,
 * Markdown renderer, and upstream Composer primitives (not upstream LibreChat code).
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMediaQuery } from '@librechat/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRecoilValue } from 'recoil';
import { Constants } from 'librechat-data-provider';
import type { TConversation, TMessage } from 'librechat-data-provider';
import { ChatScreen } from '@librechat/chat/components';
import { ChatContext } from '@librechat/chat/react';
import type { ChatContract } from '@librechat/chat/react';
import { AddedChatContext, EditorProvider } from '~/Providers';
import { MessageSurfaceContext } from '~/components/Chat/Messages/ui/surface';
import ApprovalProvider from '~/components/Chat/Messages/Content/ApprovalContext';
import { OwnerTextProvider } from '~/components/Chat/Messages/PrivateText';
import { preloadMessages, renderMessages } from '~/components/Chat/Messages/load';
import AppChatSurface from '~/components/Chat/Surface';
import store from '~/store';
import type {
  ConversationStateResponse,
  ModelOverride,
  NewScopeSelection,
  NowData,
  RunStrategyOption,
  SubagentOptions,
  Snapshot,
  TreeData,
  WorkspaceInputFile,
  WorkspaceInputsResponse,
} from './bioharness';
import {
  BIOHARNESS_ENDPOINT,
  BioHarnessApiError,
  EN_MESSAGE_LABELS,
  ZH_MESSAGE_LABELS,
  attachConversationRequest,
  bhKeys,
  cancelRun,
  createConversation,
  deriveRunStatus,
  eventsToMessages,
  extractTreeProjects,
  extractTreeScopes,
  fetchConversationState,
  fetchView,
  fetchWorkspaceInputs,
  startRun,
  uploadWorkspaceInput,
} from './bioharness';
import { useBhText } from './i18n';
import { useBioHarnessConversationEvents, useBioHarnessVersionStream } from './events';
import { useBioHarnessWorkspace, useOperationContextRef } from './workspace';
import type { BranchSourceRef } from './workspace';
import BioHarnessChatBanners from './BioHarnessChatBanners';
import BioHarnessComposer from './BioHarnessComposer';
import BioHarnessRequestHeader from './BioHarnessRequestHeader';
import OpenSidebar from '~/components/Chat/Menus/OpenSidebar';
import BioHarnessScopePicker from './BioHarnessScopePicker';
import { BioHarnessActivityPanel, DelegateBatchProvider } from './BioHarnessDelegateBatch';
import { ConclusionCard, ConclusionProvider, isDeliveredNow } from './BioHarnessConclusionCard';
import { projectDelegateBatches } from './delegateBatchEvents';

const EMPTY_FILES = new Map();
const DEFAULT_AUTO_SUBAGENTS: SubagentOptions = { mode: 'auto' };
const noop = () => undefined;

const BioHarnessChatRoute = memo(function BioHarnessChatRoute() {
  const { conversationId: rawParam } = useParams();
  const isNew = !rawParam || rawParam === Constants.NEW_CONVO;
  const activeConversationId = isNew ? null : rawParam;

  const queryClient = useQueryClient();
  const enterToSend = useRecoilValue(store.enterToSend);
  const maximizeChatSpace = useRecoilValue(store.maximizeChatSpace);

  const { zh, tr } = useBhText();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const {
    meta,
    service,
    workspace,
    selectedRequestId,
    selectedScopeId: workspaceScopeId,
    branchSource,
    setBranchSource,
    pendingScopeDraft,
    setPendingScopeDraft,
    pendingAttachments,
    clearPendingAttachments,
    openConversation,
    openNewResearch,
    openModelSettings,
    openExecutionsView,
    openEvidenceView,
    getDraft,
    setDraft,
    clearDraft,
    getContinuationDraft,
    setContinuationDraft,
    clearContinuationDraft,
  } = useBioHarnessWorkspace();

  const runtimeEnabled = meta?.runtime?.enabled === true;
  const ordinaryChat = Boolean(meta?.ordinary_chat?.route && workspace === meta.ordinary_chat.route);
  const historyOnly = Boolean(workspace && meta?.workspace_details?.[workspace]?.history_only);
  const activeModel = meta?.runtime?.model ?? null;

  useEffect(() => {
    void preloadMessages().catch(() => undefined);
  }, []);

  const stateQuery = useQuery<ConversationStateResponse>({
    queryKey: bhKeys.conversation(service ?? 'svc', workspace ?? '', activeConversationId ?? ''),
    queryFn: () => fetchConversationState(workspace!, activeConversationId!),
    enabled: Boolean(service && workspace && activeConversationId && runtimeEnabled),
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  });

  const log = useBioHarnessConversationEvents(
    service,
    runtimeEnabled ? workspace : null,
    runtimeEnabled ? activeConversationId : null,
  );

  const boundRequestId = stateQuery.data?.conversation.request_id ?? null;
  const effectiveRequestId = activeConversationId ? boundRequestId : selectedRequestId;

  useBioHarnessVersionStream(service, ordinaryChat ? null : workspace, effectiveRequestId);

  const nowQuery = useQuery<Snapshot<NowData>>({
    queryKey: bhKeys.view(service ?? 'svc', workspace ?? '', 'now', {
      request_id: effectiveRequestId ?? undefined,
    }),
    queryFn: () => fetchView<NowData>(workspace!, 'now', { request_id: effectiveRequestId! }),
    enabled: Boolean(service && workspace && effectiveRequestId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  const treeQuery = useQuery<Snapshot<TreeData>>({
    queryKey: bhKeys.view(service ?? 'svc', workspace ?? '', 'tree'),
    queryFn: () => fetchView<TreeData>(workspace!, 'tree'),
    enabled: Boolean(service && workspace && isNew && !selectedRequestId && !ordinaryChat),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const scopes = useMemo(() => {
    const direct = extractTreeScopes(treeQuery.data);
    const base = direct.length > 0 ? direct : extractTreeProjects(treeQuery.data);
    if (workspaceScopeId && !base.some((s) => s.scope_id === workspaceScopeId)) {
      return [{ scope_id: workspaceScopeId, title: workspaceScopeId }, ...base];
    }
    return base;
  }, [treeQuery.data, workspaceScopeId]);
  const [scopeMode, setScopeMode] = useState<'none' | 'existing' | 'new'>('none');
  const [selectedScopeId, setSelectedScopeId] = useState('');
  const [newScopeId, setNewScopeId] = useState('');
  const [parentScopeId, setParentScopeId] = useState('');
  const [selectedModelOverride, setSelectedModelOverride] = useState<ModelOverride | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState<RunStrategyOption['id']>('standard');
  const [attachedInputs, setAttachedInputs] = useState<WorkspaceInputFile[]>([]);
  const [uploadingInput, setUploadingInput] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [inputsDrawerOpen, setInputsDrawerOpen] = useState(false);

  const inputsQuery = useQuery<WorkspaceInputsResponse>({
    queryKey: bhKeys.inputs(service ?? 'svc', workspace ?? '', ordinaryChat ? activeConversationId : null),
    queryFn: () => fetchWorkspaceInputs(workspace!, ordinaryChat ? activeConversationId : null),
    enabled: Boolean(service && workspace && inputsDrawerOpen),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const contextKey = `${service ?? 'svc'}::${workspace ?? 'ws'}::${activeConversationId ?? 'new'}::${selectedRequestId ?? 'none'}::${workspaceScopeId ?? 'none'}`;
  const scopeIntent = activeConversationId || selectedRequestId ? null :
    [scopeMode, selectedScopeId, newScopeId.trim(), parentScopeId];
  const [subagentSelection, setSubagentSelection] = useState<{
    contextKey: string;
    options: SubagentOptions;
  }>();
  // Missing preference and explicit OFF are distinct now that the service can
  // recommend AUTO. Only explicit choices are saved in the ordinary draft.
  const explicitSubagentOptions = subagentSelection?.contextKey === contextKey
    ? subagentSelection.options : undefined;
  const subagentOptions = explicitSubagentOptions ??
    (meta?.runtime?.subagents?.available && meta.runtime.subagents.default_mode === 'auto'
      ? DEFAULT_AUTO_SUBAGENTS : undefined);
  const contextKeyRef = useOperationContextRef(JSON.stringify([contextKey, scopeIntent]));
  const continuationKey =
    activeConversationId ??
    (selectedRequestId
      ? `req:${selectedRequestId}`
      : workspaceScopeId
        ? `scope:${workspaceScopeId}`
        : 'new');
  const hydratedContextRef = useRef<string>('');
  const skipContinuationWriteRef = useRef(false);
  const userEditedRunOptsRef = useRef<boolean>(false);

  useEffect(() => {
    setScopeMode('none');
    setSelectedScopeId('');
    setNewScopeId('');
    setParentScopeId('');
    setInputsDrawerOpen(false);
  }, [workspace, selectedRequestId, workspaceScopeId, activeConversationId]);

  // Restore per-context continuation draft (model override, strategy, staged attachments) across reload
  // while strictly isolating different workspaces, projects, requests, and conversations.
  useEffect(() => {
    hydratedContextRef.current = contextKey;
    // The other effect in this render still sees the previous owner's state.
    skipContinuationWriteRef.current = true;
    userEditedRunOptsRef.current = false;
    setUploadError(null);
    setUploadingInput(false);
    setIsActing(false);
    const saved = getContinuationDraft?.(continuationKey) ?? null;
    // Reuse the existing per-service/workspace/context draft; never let an
    // earlier conversation's ON/AUTO selection leak into a new research request.
    setSubagentSelection(saved?.subagents
      ? { contextKey, options: saved.subagents }
      : undefined);
    if (saved) {
      setSelectedModelOverride(saved.modelOverride);
      // Old drafts may carry concise/thorough; both are obsolete no-op aliases.
      // Keep the historical recorded event unchanged, but do not silently
      // propagate a deprecated choice into a new research run.
      setSelectedStrategy('standard');
      setAttachedInputs(saved.attachedInputs);
      if (saved.modelOverride) {
        userEditedRunOptsRef.current = true;
      }
    } else {
      setSelectedModelOverride(null);
      setSelectedStrategy('standard');
      setAttachedInputs([]);
    }
  }, [contextKey, continuationKey, getContinuationDraft]);

  // For existing conversations reloaded in a fresh tab (no sessionStorage override), restore
  // the last run's recorded strategy and enabled model override from the authoritative event log.
  useEffect(() => {
    if (!activeConversationId || userEditedRunOptsRef.current || log.events.length === 0) {
      return;
    }
    const lastRunStart = [...log.events]
      .reverse()
      .find((ev) => ev.type === 'run.started');
    if (!lastRunStart) {
      return;
    }
    // Historical run.started.strategy remains in the immutable event log.
    // It is not a selectable/current execution budget after quotas were retired.
    setSelectedStrategy('standard');
    const pid = typeof lastRunStart.data?.provider_id === 'string' ? lastRunStart.data.provider_id : null;
    const mod = typeof lastRunStart.data?.model === 'string' ? lastRunStart.data.model : null;
    if (pid && mod) {
      const enabled = (meta?.runtime?.available_models ?? []).some(
        (m) => m.provider_id === pid && m.model === mod,
      );
      if (enabled) {
        setSelectedModelOverride({ provider_id: pid, model: mod });
      }
    }
  }, [activeConversationId, log.events, meta?.runtime?.available_models]);

  // Persist current context's model override, strategy, and staged attachments for reload continuation.
  useEffect(() => {
    if (hydratedContextRef.current !== contextKey) {
      return;
    }
    if (skipContinuationWriteRef.current) {
      skipContinuationWriteRef.current = false;
      return;
    }
    setContinuationDraft?.(continuationKey, {
      modelOverride: selectedModelOverride,
      strategy: selectedStrategy,
      attachedInputs,
      subagents: explicitSubagentOptions ?? null,
    });
  }, [
    contextKey,
    continuationKey,
    selectedModelOverride,
    selectedStrategy,
    explicitSubagentOptions,
    attachedInputs,
    setContinuationDraft,
  ]);

  useEffect(() => {
    if (!pendingAttachments || pendingAttachments.length === 0) {
      return;
    }
    setAttachedInputs((prev) => {
      const merged = [...prev];
      for (const item of pendingAttachments) {
        if (!merged.some((x) => x.server_path === item.server_path)) {
          merged.push(item);
        }
      }
      return merged;
    });
    clearPendingAttachments?.();
  }, [pendingAttachments, clearPendingAttachments]);

  useEffect(() => {
    if (!isNew || selectedRequestId || !pendingScopeDraft) {
      return;
    }
    setScopeMode(pendingScopeDraft.mode);
    if (pendingScopeDraft.mode === 'existing' && pendingScopeDraft.scopeId) {
      setSelectedScopeId(pendingScopeDraft.scopeId);
    } else if (pendingScopeDraft.mode === 'new') {
      setNewScopeId(pendingScopeDraft.scopeId ?? '');
      setParentScopeId(pendingScopeDraft.parentId ?? '');
    }
    setPendingScopeDraft?.(null);
  }, [isNew, selectedRequestId, pendingScopeDraft, setPendingScopeDraft]);

  const runStatus = useMemo(
    () => deriveRunStatus(log.events, stateQuery.data?.active_run?.id),
    [log.events, stateQuery.data?.active_run?.id],
  );
  const [optimisticCancelRunId, setOptimisticCancelRunId] = useState<string | null>(null);
  useEffect(() => {
    if (!runStatus.activeRunId || runStatus.activeRunId !== optimisticCancelRunId) {
      setOptimisticCancelRunId(null);
    }
  }, [runStatus.activeRunId, optimisticCancelRunId]);

  const activeRunId = runStatus.activeRunId;
  const recordedSubagents = activeRunId
    ? log.events.find((event) => event.type === 'run.started' && event.run_id === activeRunId)?.data.subagents
    : null;
  const recordedMode = recordedSubagents && typeof recordedSubagents === 'object' && 'mode' in recordedSubagents
    ? recordedSubagents.mode
    : undefined;
  const activeSubagentMode = recordedMode === 'off' || recordedMode === 'on' || recordedMode === 'auto'
    ? recordedMode
    : undefined;
  const cancelRequested =
    runStatus.cancelRequested ||
    (activeRunId !== null && optimisticCancelRunId === activeRunId);

  const nowData = nowQuery.data?.ok ? nowQuery.data.data : null;
  const isDelivered = nowData?.phase === 'DELIVERED';
  const beginReconcile = stateQuery.data?.begin_reconcile ?? null;
  const isUnknownBegin = beginReconcile !== null;
  const needsExplicitRequestStart = isNew && Boolean(selectedRequestId);

  const [problem, setProblem] = useState<string | null>(null);
  const [isActing, setIsActing] = useState(false);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setProblem(null);
  }, [workspace, activeConversationId, selectedRequestId]);

  const draftKey = continuationKey;
  const draftText = getDraft(draftKey);

  const scopeProblem = useMemo(() => {
    if (ordinaryChat || !isNew || selectedRequestId) {
      return null;
    }
    if (scopeMode === 'existing' && !selectedScopeId) {
      return tr('请选择一个已有科研项目，或切换为独立问题。', 'Choose an existing scope or switch to No scope.');
    }
    if (scopeMode === 'new' && !newScopeId.trim()) {
      return tr('请输入新项目/子项目标识（如 project-a），或切换为独立问题。', 'Enter a new scope ID or switch to No scope.');
    }
    return null;
  }, [ordinaryChat, isNew, selectedRequestId, scopeMode, selectedScopeId, newScopeId, tr]);

  const messages: TMessage[] = useMemo(() => {
    if (!activeConversationId) {
      return [];
    }
    return eventsToMessages(log.events, log.draft, activeConversationId, activeModel,
      zh ? ZH_MESSAGE_LABELS : EN_MESSAGE_LABELS);
  }, [activeConversationId, log.events, log.draft, activeModel, zh]);

  /* The row standing for Core's delivery confirmation becomes the conclusion card. */
  const deliveryMessageId = useMemo(() => {
    for (let i = log.events.length - 1; i >= 0; i -= 1) {
      const ev = log.events[i];
      if (ev.type === 'notice' && ev.data?.code === 'CORE_DELIVERY_CONFIRMED' &&
          (!ev.data.request_id || ev.data.request_id === effectiveRequestId)) {
        return `e-${ev.seq ?? 0}`;
      }
    }
    return null;
  }, [log.events, effectiveRequestId]);

  /* Activity panel: open while subagents run on a wide screen, otherwise on request. */
  const batchCount = useMemo(() => (activeConversationId && service && workspace
    ? projectDelegateBatches(log.events, activeConversationId,
      { service, workspace, requestId: effectiveRequestId }).size
    : 0), [log.events, activeConversationId, service, workspace, effectiveRequestId]);
  const [activityPref, setActivityPref] = useState<boolean | null>(null);
  const [focusedBatch, setFocusedBatch] = useState<string | null>(null);
  useEffect(() => {
    setActivityPref(null);
    setFocusedBatch(null);
  }, [activeConversationId]);

  const messagesRef = useRef<TMessage[]>(messages);
  messagesRef.current = messages;

  /* Omit conversation.model so LibreChat's HeaderLabel never back-fills historical rows with activeModel. */
  const syntheticConversation: TConversation = useMemo(
    () => ({
      conversationId: activeConversationId ?? Constants.NEW_CONVO,
      title: effectiveRequestId ? `Request ${effectiveRequestId}` : 'New research',
      endpoint: BIOHARNESS_ENDPOINT,
      model: undefined,
      createdAt: stateQuery.data?.conversation.created_at ?? '',
      updatedAt: '',
    }),
    [activeConversationId, effectiveRequestId, stateQuery.data?.conversation.created_at],
  );

  const runAction = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T | null> => {
      if (isActing) {
        return null;
      }
      const snapKey = contextKeyRef.current;
      setIsActing(true);
      setProblem(null);
      try {
        const result = await work();
        if (contextKeyRef.current !== snapKey) {
          return null;
        }
        return result;
      } catch (err) {
        if (contextKeyRef.current !== snapKey) {
          return null;
        }
        if (err instanceof BioHarnessApiError) {
          if (err.status === 401) {
            void queryClient.invalidateQueries({ queryKey: bhKeys.meta() });
          }
          setProblem(`${err.code}: ${err.message}`);
        } else {
          setProblem((err as Error)?.message || 'Request failed');
        }
        return null;
      } finally {
        if (contextKeyRef.current === snapKey) setIsActing(false);
      }
    },
    [isActing, queryClient],
  );

  const handleStartRequestConversation = useCallback(async () => {
    if (!workspace || !service || !selectedRequestId || !runtimeEnabled) {
      return;
    }
    const created = await runAction(() =>
      createConversation(workspace, { request_id: selectedRequestId }),
    );
    if (created) {
      void queryClient.invalidateQueries({ queryKey: bhKeys.conversations(service, workspace) });
      openConversation(created.conversation.id, { requestId: selectedRequestId });
    }
  }, [workspace, service, selectedRequestId, runtimeEnabled, runAction, queryClient, openConversation]);

  const handleAttachRequest = useCallback(
    async (requestId: string) => {
      const trimmed = requestId.trim();
      if (!workspace || !service || !activeConversationId || !trimmed) {
        return;
      }
      const res = await runAction(() =>
        attachConversationRequest(workspace, activeConversationId, trimmed),
      );
      if (res) {
        void queryClient.invalidateQueries({ queryKey: bhKeys.conversations(service, workspace) });
        void queryClient.invalidateQueries({
          queryKey: bhKeys.conversation(service, workspace, activeConversationId),
        });
        void queryClient.invalidateQueries({ queryKey: bhKeys.viewRoot(service, workspace) });
      }
    },
    [workspace, service, activeConversationId, runAction, queryClient],
  );

  const handleCancel = useCallback(async () => {
    if (!workspace || !activeConversationId || !activeRunId || cancelRequested) {
      return;
    }
    const res = await runAction(() => cancelRun(workspace, activeConversationId, activeRunId));
    if (res) {
      setOptimisticCancelRunId(activeRunId);
    }
  }, [workspace, activeConversationId, activeRunId, cancelRequested, runAction]);

  const handleContinueFromCore = useCallback(
    async (overrideStrategy?: RunStrategyOption['id']) => {
      if (!workspace || !service || !activeConversationId || activeRunId) {
        return;
      }
      const effectiveStrategy = overrideStrategy ?? selectedStrategy;
      if (overrideStrategy) {
        setSelectedStrategy(overrideStrategy);
      }
      const attachmentRefs =
        attachedInputs.length > 0
          ? attachedInputs.map((item) => ({
              path: item.server_path,
              sha256: item.sha256,
              name: item.name,
              bytes: item.bytes,
            }))
          : undefined;
      const runOpts = {
        ...(selectedModelOverride ? { model_override: selectedModelOverride } : {}),
        ...(effectiveStrategy !== 'standard' ? { strategy: effectiveStrategy } : {}),
        ...(attachmentRefs ? { attachments: attachmentRefs } : {}),
        ...(subagentOptions ? { subagents: subagentOptions } : {}),
      };
      const res = await runAction(() =>
        startRun(workspace, activeConversationId, null, runOpts),
      );
      if (res) {
        setContinuationDraft?.(continuationKey, {
          modelOverride: selectedModelOverride,
          strategy: effectiveStrategy,
          attachedInputs: [],
          subagents: subagentOptions ?? null,
        });
        setAttachedInputs([]);
        void queryClient.invalidateQueries({
          queryKey: bhKeys.conversation(service, workspace, activeConversationId),
        });
      }
    },
    [
      workspace,
      service,
      activeConversationId,
      activeRunId,
      selectedModelOverride,
      selectedStrategy,
      subagentOptions,
      attachedInputs,
      runAction,
      queryClient,
    ],
  );

  const composerBlocked =
    uploadingInput ||
    !runtimeEnabled ||
    !workspace ||
    isActing ||
    activeRunId !== null ||
    isUnknownBegin ||
    isDelivered ||
    needsExplicitRequestStart ||
    (historyOnly && !activeConversationId) ||
    scopeProblem !== null;

  const handleUploadFile = useCallback(
    async (file: File) => {
      if (!workspace || !service) {
        return;
      }
      const snapKey = contextKeyRef.current;
      const snapWs = workspace;
      const snapSvc = service;
      setUploadingInput(true);
      setUploadError(null);
      try {
        const activeScope =
          scopeMode === 'existing'
            ? selectedScopeId || undefined
            : scopeMode === 'new'
              ? newScopeId.trim() || parentScopeId || undefined
              : workspaceScopeId || undefined;
        let targetConversation = activeConversationId;
        if (ordinaryChat && !targetConversation) {
          const created = await createConversation(snapWs, {});
          targetConversation = created.conversation.id;
        }
        const uploaded = await uploadWorkspaceInput(snapWs, file, ordinaryChat ? undefined : activeScope,
          ordinaryChat ? targetConversation : null);
        void queryClient.invalidateQueries({ queryKey: bhKeys.inputs(snapSvc, snapWs) });
        if (ordinaryChat && !activeConversationId && targetConversation) {
          setContinuationDraft?.(targetConversation, {
            modelOverride: selectedModelOverride, strategy: selectedStrategy,
            attachedInputs: [uploaded], subagents: { mode: 'off' },
          });
          setDraft(targetConversation, draftText);
          if (contextKeyRef.current === snapKey) {
            clearDraft(draftKey);
            openConversation(targetConversation);
          }
          void queryClient.invalidateQueries({ queryKey: bhKeys.conversations(snapSvc, snapWs) });
          return;
        }
        if (contextKeyRef.current !== snapKey) {
          return;
        }
        setAttachedInputs((prev) =>
          prev.some((item) => item.server_path === uploaded.server_path) ? prev : [...prev, uploaded],
        );
      } catch (err) {
        if (contextKeyRef.current !== snapKey) {
          return;
        }
        if (err instanceof BioHarnessApiError) {
          setUploadError(`${err.code}: ${err.message}`);
        } else {
          setUploadError((err as Error)?.message || tr('上传失败，请重试。', 'Upload failed.'));
        }
      } finally {
        if (contextKeyRef.current === snapKey) {
          setUploadingInput(false);
        }
      }
    },
    [workspace, service, scopeMode, selectedScopeId, newScopeId, parentScopeId, workspaceScopeId, queryClient, tr,
      ordinaryChat, activeConversationId, setContinuationDraft, selectedModelOverride, selectedStrategy,
      setDraft, draftText, clearDraft, draftKey, openConversation],
  );

  const handleSubmitText = useCallback(
    async (event?: React.FormEvent) => {
      event?.preventDefault();
      if (composerBlocked || !workspace || !service || !draftText.trim()) {
        return;
      }
      // Keep user's scientific question 100% verbatim; bind workspace input files separately.
      const verbatimText = draftText;
      const attachmentRefs =
        attachedInputs.length > 0
          ? attachedInputs.map((item) => ({
              path: item.server_path,
              sha256: item.sha256,
              name: item.name,
              bytes: item.bytes,
            }))
          : undefined;
      const runOpts = {
        ...(selectedModelOverride ? { model_override: selectedModelOverride } : {}),
        ...(selectedStrategy !== 'standard' ? { strategy: selectedStrategy } : {}),
        ...(attachmentRefs ? { attachments: attachmentRefs } : {}),
        ...(ordinaryChat ? { subagents: { mode: 'off' as const } } :
          subagentOptions ? { subagents: subagentOptions } : {}),
      };
      if (!activeConversationId) {
        let scope: NewScopeSelection | undefined;
        if (!ordinaryChat && scopeMode === 'existing') {
          scope = { id: selectedScopeId };
        } else if (!ordinaryChat && scopeMode === 'new') {
          scope = {
            id: newScopeId.trim(),
            create: true,
            ...(parentScopeId ? { parent_id: parentScopeId } : {}),
          };
        }
        const created = await runAction(() =>
          createConversation(workspace, {
            text: verbatimText,
            ...(scope ? { scope } : {}),
            ...runOpts,
          }),
        );
        if (created) {
          clearDraft(draftKey);
          clearContinuationDraft?.(continuationKey);
          // A newly created conversation has its own identity: carry the user's
          // explicit next-run preference into that owner before navigating.
          setContinuationDraft?.(created.conversation.id, {
            modelOverride: selectedModelOverride,
            strategy: selectedStrategy,
            attachedInputs: [],
            subagents: subagentOptions ?? null,
          });
          setAttachedInputs([]);
          setBranchSource(null);
          void queryClient.invalidateQueries({ queryKey: bhKeys.conversations(service, workspace) });
          void queryClient.invalidateQueries({ queryKey: bhKeys.viewRoot(service, workspace) });
          openConversation(created.conversation.id, { requestId: created.conversation.request_id });
        }
      } else {
        const res = await runAction(() =>
          startRun(workspace, activeConversationId, verbatimText, runOpts),
        );
        if (res) {
          clearDraft(draftKey);
          setContinuationDraft?.(continuationKey, {
            modelOverride: selectedModelOverride,
            strategy: selectedStrategy,
            attachedInputs: [],
            subagents: subagentOptions ?? null,
          });
          setAttachedInputs([]);
          void queryClient.invalidateQueries({
            queryKey: bhKeys.conversation(service, workspace, activeConversationId),
          });
        }
      }
    },
    [
      composerBlocked,
      ordinaryChat,
      workspace,
      service,
      draftText,
      attachedInputs,
      selectedModelOverride,
      selectedStrategy,
      subagentOptions,
      activeConversationId,
      scopeMode,
      selectedScopeId,
      newScopeId,
      parentScopeId,
      runAction,
      clearDraft,
      draftKey,
      setBranchSource,
      queryClient,
      openConversation,
    ],
  );

  const insertIntoDraft = useCallback(
    (snippet: string) => {
      const next = draftText.trim() ? `${draftText.trimEnd()} ${snippet}` : snippet;
      setDraft(draftKey, next);
      textAreaRef.current?.focus();
    },
    [draftText, draftKey, setDraft],
  );

  const chatContextValue = useMemo<ChatContract>(
    () =>
      ({
        index: 0,
        conversation: syntheticConversation,
        setConversation: noop,
        isSubmitting: activeRunId !== null,
        setIsSubmitting: noop,
        getMessages: () => messagesRef.current,
        setMessages: noop,
        ask: noop,
        regenerate: noop,
        stopGenerating: () => {
          void handleCancel();
        },
        handleStopGenerating: (e: React.MouseEvent<HTMLButtonElement>) => {
          e.preventDefault();
          void handleCancel();
        },
        newConversation: () => openNewResearch(),
        files: EMPTY_FILES,
        setFiles: noop,
        filesLoading: false,
        setFilesLoading: noop,
        showPopover: false,
        setShowPopover: noop,
        abortScroll: false,
        setAbortScroll: noop,
        preset: null,
        setPreset: noop,
        optionSettings: {},
        setOptionSettings: noop,
        showAgentSettings: false,
        setShowAgentSettings: noop,
        latestMessage: messages[messages.length - 1] ?? null,
        setLatestMessage: noop,
        latestMessageId: messages[messages.length - 1]?.messageId ?? null,
        latestMessageDepth: messages.length,
        hasMessages: messages.length > 0,
        conversationId: activeConversationId ?? Constants.NEW_CONVO,
        endpoint: BIOHARNESS_ENDPOINT,
      }) as unknown as ChatContract,
    [syntheticConversation, activeRunId, handleCancel, openNewResearch, messages, activeConversationId],
  );

  const placeholder = !runtimeEnabled
    ? tr('独立 Runner 尚未连接，当前不能发送消息', 'Independent Runner is not connected — message sending is unavailable')
    : ordinaryChat
      ? tr('输入消息…', 'Type a message…')
      : isDelivered
      ? tr('已交付，可从结论继续研究', 'Delivered — continue from the conclusion')
      : isUnknownBegin
        ? tr('请先完成上方的请求核对与绑定，再发送新消息', 'Reconcile the request binding above before sending another message')
        : needsExplicitRequestStart
          ? tr('请先为所选科研请求开始对话', 'Start a conversation for the selected request above first')
          : activeConversationId
            ? tr('继续回复，或按 Core 提示输入确认语…', 'Reply, or send the exact Core confirmation phrase…')
            : tr('描述你的科学问题，它会原样交给 Core…', 'Describe your scientific question — it goes to Core verbatim…');

  const activityOpen = Boolean(activeConversationId) &&
    (activityPref ?? (isDesktop && activeRunId !== null && batchCount > 0));
  const openActivity = useCallback((operationId: string) => {
    setFocusedBatch(operationId);
    setActivityPref(true);
  }, []);
  const inspectExecution = useCallback((runId: string, operationId: string) => openExecutionsView({
    requestId: effectiveRequestId, conversationId: activeConversationId,
    scopeId: workspaceScopeId, runId, operationId,
  }), [openExecutionsView, effectiveRequestId, activeConversationId, workspaceScopeId]);

  const delivered = isDeliveredNow(nowData);
  const conclusionValue = useMemo(() => (activeConversationId ? {
    conversationId: activeConversationId,
    deliveryMessageId,
    nowData,
    runActive: activeRunId !== null,
    onBranch: (src: BranchSourceRef) => openNewResearch({ branchSource: src }),
    onOpenEvidence: () => openEvidenceView({ requestId: effectiveRequestId, conversationId: activeConversationId }),
  } : null), [activeConversationId, deliveryMessageId, nowData, activeRunId, openNewResearch,
    openEvidenceView, effectiveRequestId]);

  const headerSlot = !runtimeEnabled && !selectedRequestId ? (
    <header className="border-border-light bg-surface-canvas flex h-14 shrink-0 items-center justify-between border-b px-4 md:px-6" data-testid="bh-chat-simple-header">
      <div className="flex min-w-0 items-center gap-3">
        <OpenSidebar className="lg:hidden" testId="bh-chat-open-sidebar" />
        <span className="text-text-primary text-sm font-semibold">Chat</span>
        <span className="text-text-tertiary text-xs">/ 新对话</span>
      </div>
      <span className="text-text-tertiary rounded-full border border-border-light px-2.5 py-1 text-[11px]">
        Runner 未连接
      </span>
    </header>
  ) : (
    <BioHarnessRequestHeader
      activeTab="conversation"
      requestId={effectiveRequestId}
      conversationId={activeConversationId}
      activeRunId={activeRunId}
      cancelRequested={cancelRequested}
      sseConnected={log.connected}
      showContinueFromCore={Boolean(
        activeConversationId && boundRequestId && !isDelivered && !activeRunId && runtimeEnabled,
      )}
      continueDisabled={isActing}
      onContinueFromCore={() => void handleContinueFromCore()}
      activityOpen={activityOpen}
      onToggleActivity={activeConversationId ? () => setActivityPref(!activityOpen) : undefined}
    />
  );

  const landingView = (
    <div
      className="mx-auto flex w-full max-w-[720px] flex-col items-center px-6 pb-7 text-center"
      data-testid="bh-landing"
    >
      <h2 className="text-text-primary text-[clamp(28px,4vw,40px)] font-bold leading-[1.15] tracking-[-0.03em]">
        {ordinaryChat || !selectedRequestId ? tr('今天想聊些什么？', 'How can I help today?') : tr('今天想研究什么？', 'What would you like to research today?')}
      </h2>
      <p className="text-text-secondary mt-3 max-w-[640px] text-balance text-[15px] leading-relaxed">
        {runtimeEnabled
          ? ordinaryChat ? tr('普通聊天使用 Core 科研指导和已有工具；科学问题按需进入科研流程。',
              'Chat uses Core guidance and available tools. Scientific questions enter the research workflow as needed.') : (
              <>
                <span className="inline-block">
                  {tr('问题会原样交给 Core 规划、执行并留下证据。', 'Your question goes to Core verbatim to plan, run and leave evidence. ')}
                </span>
                <span className="inline-block">
                  {tr('可以附带 CSV / TSV / FASTA / PDF。', 'Attach CSV / TSV / FASTA / PDF if needed.')}
                </span>
              </>
            )
          : tr(
              '聊天界面已经就绪，但独立 Runner 尚未接通。现在不能真正发送消息或保存会话。你仍可浏览 Project 与知识库。',
              'The chat interface is ready, but the separate Runner is not connected. Messages and history are unavailable until then; Projects and the library remain browsable.',
            )}
      </p>
    </div>
  );

  const examples = useMemo(() => (zh ? [
    '比较 DESeq2 与 edgeR 在小样本 RNA-seq 差异表达中的假阳性率',
    '这组 FASTA 序列里哪些蛋白含有跨膜结构域？',
    '解释 ATAC-seq 峰的 motif 富集结果应如何做背景校正',
  ] : [
    'Compare false-positive rates of DESeq2 and edgeR for small-sample RNA-seq',
    'Which proteins in this FASTA set contain transmembrane domains?',
    'How should motif enrichment in ATAC-seq peaks be background-corrected?',
  ]), [zh]);

  const landingExtras = isNew && !selectedRequestId && runtimeEnabled && !ordinaryChat && !historyOnly ? (
    <div className="mx-auto flex w-full max-w-[736px] flex-col gap-5 px-4 pt-3 sm:px-2">
      <div className="px-4">
        <BioHarnessScopePicker
          scopes={scopes}
          scopeMode={scopeMode}
          onScopeModeChange={(value) => { if (value !== scopeMode) { setUploadError(null); setUploadingInput(false); setIsActing(false); } setScopeMode(value); }}
          selectedScopeId={selectedScopeId}
          onSelectedScopeIdChange={(value) => { if (value !== selectedScopeId) { setUploadError(null); setUploadingInput(false); setIsActing(false); } setSelectedScopeId(value); }}
          newScopeId={newScopeId}
          onNewScopeIdChange={(value) => { if (value !== newScopeId) { setUploadError(null); setUploadingInput(false); setIsActing(false); } setNewScopeId(value); }}
          parentScopeId={parentScopeId}
          onParentScopeIdChange={(value) => { if (value !== parentScopeId) { setUploadError(null); setUploadingInput(false); setIsActing(false); } setParentScopeId(value); }}
          scopeProblem={scopeProblem}
        />
      </div>
      {!draftText.trim() && !branchSource && (
        <ul className="flex flex-col items-start gap-0.5 px-5" aria-label={tr('示例问题', 'Example questions')}
          data-testid="bh-landing-examples">
          {examples.map((example) => (
            <li key={example} className="max-w-full">
              <button
                type="button"
                onClick={() => {
                  setDraft(draftKey, example);
                  textAreaRef.current?.focus();
                }}
                className="text-text-tertiary hover:text-text-primary line-clamp-2 max-w-full py-1 text-left text-[14px] transition-colors [overflow-wrap:anywhere] [word-break:keep-all] sm:truncate"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null;

  const addedChatValue = useMemo(
    () => ({
      conversation: null,
      setConversation: noop,
      generateConversation: () => syntheticConversation,
    }),
    [syntheticConversation],
  );

  return (
    <ChatContext.Provider value={chatContextValue}>
      <AddedChatContext.Provider value={addedChatValue}>
        <ApprovalProvider pendingAction={null}>
          <AppChatSurface>
            <EditorProvider>
              <DelegateBatchProvider conversationId={activeConversationId}
                service={service} workspace={workspace} requestId={effectiveRequestId}
                events={log.events} connected={log.connected}
                inspect={inspectExecution} openActivity={openActivity}
                focusedOperationId={focusedBatch}>
                <ConclusionProvider value={conclusionValue}>
                  <main
                    className="bh-chat bg-surface-canvas flex h-full min-h-0 w-full flex-col overflow-hidden"
                    role="main"
                    data-testid="bh-chat-route"
                  >
                    {headerSlot}
                    <div className="relative flex min-h-0 flex-1">
                      <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        <MessageSurfaceContext.Provider value="bg-surface-canvas">
                          <ChatScreen
                            index={0}
                            conversationId={activeConversationId ?? Constants.NEW_CONVO}
                            messages={activeConversationId ? messages : null}
                            isLoading={Boolean(
                              activeConversationId && stateQuery.isLoading && messages.length === 0,
                            )}
                            landingFooter={false}
                            configuredFooter={false}
                            renderHeader={() => (
                              <>
                                <BioHarnessChatBanners
                                  problem={problem}
                                  onDismissProblem={() => setProblem(null)}
                                  stateError={
                                    stateQuery.isError && activeConversationId
                                      ? (stateQuery.error as Error)?.message || tr('无法读取对话状态。', 'Failed to load conversation state.')
                                      : null
                                  }
                                  needsExplicitRequestStart={needsExplicitRequestStart}
                                  selectedRequestId={selectedRequestId}
                                  runtimeEnabled={runtimeEnabled}
                                  isActing={isActing}
                                  onStartRequestConversation={() => void handleStartRequestConversation()}
                                  stateData={stateQuery.data}
                                  beginReconcile={beginReconcile}
                                  onAttachRequest={(id) => void handleAttachRequest(id)}
                                  nowData={nowData}
                                  activeRunId={activeRunId}
                                  lastFinishedState={runStatus.lastFinishedState}
                                  onContinueTask={(strat) => void handleContinueFromCore(strat)}
                                  onInsertIntoDraft={insertIntoDraft}
                                  isNew={isNew}
                                  branchSource={branchSource}
                                  onClearBranchSource={() => setBranchSource(null)}
                                />
                                {/* Delivered without a recorded confirmation row in this thread:
                                    the conclusion still leads, above the history. */}
                                {activeConversationId && delivered && nowData && !deliveryMessageId && (
                                  <div className="mx-auto w-full max-w-[760px] px-4 pt-3">
                                    <ConclusionCard
                                      nowData={nowData}
                                      runActive={activeRunId !== null}
                                      onBranch={(src) => openNewResearch({ branchSource: src })}
                                      onOpenEvidence={() => openEvidenceView({ requestId: effectiveRequestId, conversationId: activeConversationId })}
                                    />
                                  </div>
                                )}
                              </>
                            )}
                            renderMessages={renderMessages}
                            landing={landingView}
                            renderColumn={(column) => (
                              <OwnerTextProvider
                                messages={activeConversationId ? messages : null}
                                conversationId={activeConversationId ?? Constants.NEW_CONVO}
                                isSubmitting={activeRunId !== null}
                              >
                                {column}
                              </OwnerTextProvider>
                            )}
                            renderComposer={({ isLanding }) => (
                              <>
                                <BioHarnessComposer
                                  textAreaRef={textAreaRef}
                                  maximizeChatSpace={maximizeChatSpace}
                                  enterToSend={enterToSend}
                                  draftText={draftText}
                                  onDraftChange={(val) => setDraft(draftKey, val)}
                                  onSubmit={(e) => void handleSubmitText(e)}
                                  onCancel={() => void handleCancel()}
                                  placeholder={placeholder}
                                  composerBlocked={composerBlocked}
                                  isActing={isActing}
                                  isNewConversation={!activeConversationId}
                                  activeRunId={activeRunId}
                                  cancelRequested={cancelRequested}
                                  activeModel={activeModel}
                                  availableModels={meta?.runtime?.available_models ?? []}
                                  selectedModelOverride={selectedModelOverride}
                                  onSelectModelOverride={(next) => {
                                    userEditedRunOptsRef.current = true;
                                    setSelectedModelOverride(next);
                                  }}
                                  strategies={meta?.runtime?.strategies ?? []}
                                  selectedStrategy={selectedStrategy}
                                  onSelectStrategy={(next) => {
                                    userEditedRunOptsRef.current = true;
                                    setSelectedStrategy(next);
                                  }}
                                  subagentCapability={ordinaryChat ? undefined : meta?.runtime?.subagents}
                                  subagentOptions={ordinaryChat ? { mode: 'off' } : subagentOptions}
                                  activeSubagentMode={activeSubagentMode}
                                  onSelectSubagents={(options) => setSubagentSelection({ contextKey, options })}
                                  onOpenModelSettings={openModelSettings}
                                  inputsState={inputsQuery.data ?? null}
                                  inputsLoading={inputsQuery.isLoading}
                                  attachedInputs={attachedInputs}
                                  onAttachInput={(item) =>
                                    setAttachedInputs((prev) =>
                                      prev.some((x) => x.server_path === item.server_path) ? prev : [...prev, item],
                                    )
                                  }
                                  onRemoveAttachedInput={(serverPath) =>
                                    setAttachedInputs((prev) => prev.filter((x) => x.server_path !== serverPath))
                                  }
                                  onUploadFile={handleUploadFile}
                                  uploadingInput={uploadingInput}
                                  uploadError={uploadError}
                                  onClearUploadError={() => setUploadError(null)}
                                  onInputsDrawerOpenChange={setInputsDrawerOpen}
                                  isLanding={isLanding}
                                />
                                {isLanding && landingExtras}
                              </>
                            )}
                          />
                        </MessageSurfaceContext.Provider>
                      </div>
                      {activityOpen && isDesktop && (
                        <BioHarnessActivityPanel onClose={() => setActivityPref(false)} />
                      )}
                    </div>
                    {activityOpen && !isDesktop && (
                      <div className="fixed inset-0 z-50 flex flex-col justify-end" data-testid="bh-activity-sheet">
                        <button
                          type="button"
                          aria-label={tr('关闭活动面板', 'Close activity panel')}
                          className="absolute inset-0 bg-black/25"
                          onClick={() => setActivityPref(false)}
                        />
                        <div className="relative">
                          <BioHarnessActivityPanel variant="sheet" onClose={() => setActivityPref(false)} />
                        </div>
                      </div>
                    )}
                  </main>
                </ConclusionProvider>
              </DelegateBatchProvider>
            </EditorProvider>
          </AppChatSurface>
        </ApprovalProvider>
      </AddedChatContext.Provider>
    </ChatContext.Provider>
  );
});

export default BioHarnessChatRoute;
