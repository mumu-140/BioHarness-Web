/**
 * Interactive chat & research composer backed by W6-B Receptor contracts (Slice W6-C).
 *
 * Reuses pinned `react-textarea-autosize` and Radix `Select` / `Switch` / `Tooltip`
 * primitives; preserves IME composition guard (`isComposing`) and explicit cancel semantics
 * from `7fe33e5:BioHarnessComposer.tsx`.
 */
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import {
  Bot,
  Brain,
  Cpu,
  FlaskConical,
  MessageSquare,
  Paperclip,
  Send,
  Square,
} from 'lucide-react';
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Switch,
  Tooltip,
} from '~/components/ui/primitives';
import type {
  ContinueRunInput,
  RunnerMode,
  RunnerOrganizationMode,
  RunnerRouteSummary,
  RunnerThinking,
  StartRunInput,
} from '~/lib/runner';
import type { OwnerHealthState } from '~/lib/resourcePanel';

type ThinkingOption = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
type OrgOption = 'default' | RunnerOrganizationMode;

export interface ChatComposerProps {
  runnerState: OwnerHealthState;
  routes: RunnerRouteSummary[];
  projectRoot: string | null;
  projectName: string | null;
  cellId: string | null;
  cellName: string | null;
  activeConversationId: string | null;
  conversationMode: string | null;
  activeRunId: string | null;
  hasPreviousRun: boolean;
  cancelRequested: boolean;
  isSubmitting: boolean;
  /** Optional staged text (e.g. `确认主线 A1`) inserted by banners; never auto-submits. */
  stagedDraft?: { nonce: number; text: string } | null;
  /** Incrementing nonce requesting focus on the composer textarea. */
  focusNonce?: number;
  onStartRun: (input: StartRunInput) => Promise<unknown>;
  onContinueRun: (input: ContinueRunInput) => Promise<unknown>;
  onInterruptRun: () => Promise<void>;
}

export default function ChatComposer({
  runnerState,
  routes,
  projectRoot,
  projectName,
  cellId,
  cellName,
  activeConversationId,
  conversationMode,
  activeRunId,
  hasPreviousRun,
  cancelRequested,
  isSubmitting,
  stagedDraft = null,
  focusNonce = 0,
  onStartRun,
  onContinueRun,
  onInterruptRun,
}: ChatComposerProps) {
  const hasResearchScope = Boolean(projectRoot && cellId);
  const isContinuation = Boolean(activeConversationId && hasPreviousRun);
  const isRunning = Boolean(activeRunId);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState('');
  const [selectedMode, setSelectedMode] = useState<RunnerMode>(() =>
    hasResearchScope ? 'research' : 'chat',
  );
  const [selectedRoute, setSelectedRoute] = useState<string>(() => routes[0]?.name ?? '');
  const [thinking, setThinking] = useState<ThinkingOption>('default');
  const [orgMode, setOrgMode] = useState<OrgOption>('default');
  const [saveT3, setSaveT3] = useState<boolean>(true);

  const validRouteNames = useMemo(
    () => routes.map((r) => r.name).filter((name): name is string => Boolean(name && name.trim())),
    [routes],
  );

  // Sync default route when Receptor info loads or changes.
  useEffect(() => {
    if (validRouteNames.length === 0) {
      setSelectedRoute('');
      return;
    }
    if (!selectedRoute || !validRouteNames.includes(selectedRoute)) {
      setSelectedRoute(validRouteNames[0]);
    }
  }, [validRouteNames, selectedRoute]);

  // Stage text requested by a domain banner (e.g. `确认主线 A1`) and focus without auto-submitting.
  useEffect(() => {
    if (!stagedDraft) return;
    setDraft(stagedDraft.text);
    textareaRef.current?.focus();
  }, [stagedDraft]);

  useEffect(() => {
    if (focusNonce > 0) {
      textareaRef.current?.focus();
    }
  }, [focusNonce]);

  const effectiveMode: RunnerMode =
    isContinuation && (conversationMode === 'chat' || conversationMode === 'research')
      ? conversationMode
      : selectedMode;

  const runnerReady = runnerState === 'connected';
  const missingResearchScope = !isContinuation && effectiveMode === 'research' && !hasResearchScope;
  const missingRoute = !isContinuation && !selectedRoute;
  const canSubmit =
    runnerReady &&
    !isRunning &&
    !isSubmitting &&
    draft.trim().length > 0 &&
    !missingResearchScope &&
    !missingRoute;

  const submitMessage = async () => {
    if (!canSubmit) return;
    const text = draft;
    try {
      if (isContinuation) {
        await onContinueRun({
          user_message: text,
          conversation_id: activeConversationId ?? undefined,
          ...(effectiveMode === 'research' && orgMode !== 'default'
            ? { organization_mode: orgMode }
            : {}),
        });
      } else if (effectiveMode === 'research') {
        if (!projectRoot || !cellId) return;
        const thinkingValue: RunnerThinking | undefined =
          thinking === 'default' ? undefined : thinking;
        await onStartRun({
          mode: 'research',
          user_message: text,
          route: selectedRoute,
          project_root: projectRoot,
          cell_id: cellId,
          ...(thinkingValue !== undefined ? { thinking: thinkingValue } : {}),
          ...(orgMode !== 'default' ? { organization_mode: orgMode } : {}),
          save_t3: saveT3,
        });
      } else {
        const thinkingValue: RunnerThinking | undefined =
          thinking === 'default' ? undefined : thinking;
        await onStartRun({
          mode: 'chat',
          user_message: text,
          route: selectedRoute,
          ...(thinkingValue !== undefined ? { thinking: thinkingValue } : {}),
        });
      }
      setDraft('');
    } catch {
      // Preserve draft text on failure so user never loses typed input; error is shown by ChatWorkbench.
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const placeholder = !runnerReady
    ? '配置并启动 BioHarness Receptor 后可在此发起科研对话…'
    : isRunning
      ? '本轮运行进行中，可点击右侧按钮显式停止…'
      : isContinuation
        ? '输入续聊指令（Enter 发送，Shift+Enter 换行）…'
        : effectiveMode === 'research'
          ? hasResearchScope
            ? `在「${cellName || cellId}」分支发起科研任务（Enter 发送，Shift+Enter 换行）…`
            : '科研模式需先在左侧选择一个项目分支（Cell），或切换为「普通对话」…'
          : '输入普通对话消息（Enter 发送，Shift+Enter 换行）…';

  return (
    <form
      onSubmit={handleFormSubmit}
      data-testid="bh-chat-composer"
      className="border-t border-[var(--bh-border)] px-5 py-3.5"
    >
      <div className="mx-auto max-w-[820px] rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-3">
        {missingResearchScope && runnerReady && (
          <div
            data-testid="bh-composer-scope-warning"
            className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--bh-amber)] bg-[var(--bh-amber-soft)] px-2.5 py-1.5 text-[12px] text-[var(--bh-text-primary)]"
          >
            <span>当前未绑定具体 Project / Cell，无法发起科研任务（research）。</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedMode('chat')}
            >
              切换为普通对话
            </Button>
          </div>
        )}

        {!isContinuation && effectiveMode === 'research' && hasResearchScope && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--bh-text-secondary)]">
            <Badge tone="accent">科研作用域</Badge>
            <span className="truncate">
              {projectName || '当前项目'} · {cellName || cellId}
            </span>
          </div>
        )}

        <TextareaAutosize
          ref={textareaRef}
          data-testid="bh-composer-textarea"
          minRows={2}
          maxRows={8}
          value={draft}
          disabled={!runnerReady || isRunning || isSubmitting}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="科研指令输入框"
          placeholder={placeholder}
          className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[var(--bh-text-primary)] placeholder:text-[var(--bh-text-muted)] outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bh-border)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Mode selector: locked once conversation exists */}
            <Select
              value={effectiveMode}
              disabled={!runnerReady || isRunning || isContinuation}
              onValueChange={(val) => setSelectedMode(val as RunnerMode)}
            >
              <SelectTrigger
                aria-label="对话模式"
                data-testid="bh-composer-mode"
                className="min-w-[110px]"
              >
                <span className="inline-flex items-center gap-1">
                  {effectiveMode === 'research' ? (
                    <FlaskConical className="h-3.5 w-3.5 text-[var(--bh-accent)]" aria-hidden="true" />
                  ) : (
                    <MessageSquare className="h-3.5 w-3.5 text-[var(--bh-blue)]" aria-hidden="true" />
                  )}
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="chat">普通对话</SelectItem>
                <SelectItem value="research">科研任务</SelectItem>
              </SelectContent>
            </Select>

            {/* Route selector from Receptor /v1/info */}
            <Select
              value={selectedRoute}
              disabled={!runnerReady || isRunning || isContinuation || validRouteNames.length === 0}
              onValueChange={setSelectedRoute}
            >
              <SelectTrigger
                aria-label="模型路由"
                data-testid="bh-composer-route"
                className="max-w-[200px]"
              >
                <span className="inline-flex items-center gap-1">
                  <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <SelectValue placeholder="无可用路由" />
                </span>
              </SelectTrigger>
              <SelectContent>
                {validRouteNames.map((name) => {
                  const routeObj = routes.find((r) => r.name === name);
                  return (
                    <SelectItem key={name} value={name}>
                      {name}
                      {routeObj?.model ? ` · ${routeObj.model}` : ''}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>

            {/* Thinking intensity (new runs only) */}
            {!isContinuation && (
              <Select
                value={thinking}
                disabled={!runnerReady || isRunning}
                onValueChange={(val) => setThinking(val as ThinkingOption)}
              >
                <SelectTrigger
                  aria-label="思考强度"
                  data-testid="bh-composer-thinking"
                >
                  <span className="inline-flex items-center gap-1">
                    <Brain className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <SelectValue />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">思考：默认</SelectItem>
                  <SelectItem value="low">思考：low</SelectItem>
                  <SelectItem value="medium">思考：medium</SelectItem>
                  <SelectItem value="high">思考：high</SelectItem>
                  <SelectItem value="xhigh">思考：xhigh</SelectItem>
                  <SelectItem value="max">思考：max</SelectItem>
                </SelectContent>
              </Select>
            )}

            {/* Organization mode (research mode only) */}
            {effectiveMode === 'research' && (
              <Select
                value={orgMode}
                disabled={!runnerReady || isRunning}
                onValueChange={(val) => setOrgMode(val as OrgOption)}
              >
                <SelectTrigger
                  aria-label="Subagent 协作模式"
                  data-testid="bh-composer-org-mode"
                >
                  <span className="inline-flex items-center gap-1">
                    <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <SelectValue />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">协作：默认</SelectItem>
                  <SelectItem value="off">协作：off</SelectItem>
                  <SelectItem value="manual">协作：manual</SelectItem>
                  <SelectItem value="auto">协作：auto</SelectItem>
                </SelectContent>
              </Select>
            )}

            {/* save_t3 toggle (new research runs only) */}
            {!isContinuation && effectiveMode === 'research' && (
              <label className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2 py-1 text-[12px] text-[var(--bh-text-secondary)]">
                <span>保存 T3</span>
                <Switch
                  ariaLabel="保存 T3 科研记录"
                  checked={saveT3}
                  disabled={!runnerReady || isRunning}
                  onCheckedChange={setSaveT3}
                />
              </label>
            )}

            {/* O-9 attachment upload stays explicitly disabled */}
            <Tooltip content="附件上传暂未开放（待 Receptor O-9 写入适配器完成）">
              <span className="inline-flex">
                <Button
                  size="sm"
                  variant="outline"
                  disabled
                  data-testid="bh-composer-attach"
                  aria-label="文件挂载（O-9 暂未开放）"
                >
                  <Paperclip className="h-3.5 w-3.5" aria-hidden="true" /> 文件挂载
                </Button>
              </span>
            </Tooltip>
          </div>

          <div className="flex items-center gap-2">
            {isRunning ? (
              cancelRequested ? (
                <Badge tone="amber" className="h-7 px-2.5">
                  <span data-testid="bh-cancel-requested" className="inline-flex items-center gap-1.5">
                    <Spinner className="h-3.5 w-3.5" />
                    已请求中断，等待确认…
                  </span>
                </Badge>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  data-testid="bh-composer-stop"
                  onClick={() => void onInterruptRun()}
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                  停止运行
                </Button>
              )
            ) : (
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={!canSubmit}
                data-testid="bh-composer-send"
              >
                {isSubmitting ? (
                  <>
                    <Spinner className="h-3.5 w-3.5" />
                    发送中…
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    {!runnerReady
                      ? '等待 Receptor 启动'
                      : isContinuation
                        ? '续聊发送'
                        : '发送'}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
