/**
 * Thin BioHarness composer adapter seated directly on LibreChat's upstream
 * ComposerFrame, ComposerField, and ComposerActions (SendButton / StopButton)
 * from `@librechat/chat/components` (not upstream LibreChat code).
 *
 * R3.2 additions: restricted research-input upload & workspace-file reference drawer,
 * everyday task model picker (separated from Provider URL/Key admin).
 * Legacy equivalent strategy aliases are not shown as selectable UI choices.
 */
import React, { memo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, MutableRefObject } from 'react';
import { FileText, Paperclip, Upload, Users, X } from 'lucide-react';
import { ComposerActions, ComposerField, ComposerFrame } from '@librechat/chat/components';
import { Popover, PopoverClose, PopoverContent, PopoverPortal, PopoverTrigger } from '@librechat/client';
import type { ComposerActionsProps } from '@librechat/chat/components';
import type {
  AvailableModelOption,
  ModelOverride,
  RunStrategyOption,
  SubagentCapability,
  SubagentOptions,
  WorkspaceInputFile,
  WorkspaceInputsResponse,
} from './bioharness';
import { formatBytes, useBhText } from './i18n';
import BioHarnessSelect from './BioHarnessSelect';

const INACTIVE_STEERING = {
  duringRunActive: false,
} as unknown as ComposerActionsProps['steering'];

const noop = () => undefined;

export interface BioHarnessComposerProps {
  textAreaRef: MutableRefObject<HTMLTextAreaElement | null>;
  maximizeChatSpace: boolean;
  enterToSend: boolean;
  draftText: string;
  onDraftChange: (value: string) => void;
  onSubmit: (event?: FormEvent) => void;
  onCancel: () => void;
  placeholder: string;
  composerBlocked: boolean;
  isActing: boolean;
  isNewConversation: boolean;
  activeRunId: string | null;
  cancelRequested: boolean;
  activeModel: string | null;
  availableModels?: AvailableModelOption[];
  selectedModelOverride?: ModelOverride | null;
  onSelectModelOverride?: (override: ModelOverride | null) => void;
  strategies?: RunStrategyOption[];
  selectedStrategy?: RunStrategyOption['id'];
  onSelectStrategy?: (strategy: RunStrategyOption['id']) => void;
  subagentCapability?: SubagentCapability;
  subagentOptions?: SubagentOptions;
  activeSubagentMode?: SubagentOptions['mode'];
  onSelectSubagents?: (options: SubagentOptions) => void;
  onOpenModelSettings?: () => void;
  inputsState?: WorkspaceInputsResponse | null;
  inputsLoading?: boolean;
  attachedInputs?: WorkspaceInputFile[];
  onAttachInput?: (item: WorkspaceInputFile) => void;
  onRemoveAttachedInput?: (serverPath: string) => void;
  onUploadFile?: (file: File) => Promise<void>;
  uploadingInput?: boolean;
  uploadError?: string | null;
  onClearUploadError?: () => void;
  onInputsDrawerOpenChange?: (open: boolean) => void;
  /** The welcome screen keeps a narrower, centered composer. */
  isLanding?: boolean;
}

const BioHarnessComposer = memo(function BioHarnessComposer({
  textAreaRef,
  maximizeChatSpace,
  enterToSend,
  draftText,
  onDraftChange,
  onSubmit,
  onCancel,
  placeholder,
  composerBlocked,
  isActing,
  isNewConversation,
  activeRunId,
  cancelRequested,
  activeModel,
  availableModels = [],
  selectedModelOverride = null,
  onSelectModelOverride,
  strategies = [],
  selectedStrategy = 'standard',
  onSelectStrategy,
  subagentCapability,
  subagentOptions,
  activeSubagentMode,
  onSelectSubagents,
  onOpenModelSettings,
  inputsState = null,
  inputsLoading = false,
  attachedInputs = [],
  onAttachInput,
  onRemoveAttachedInput,
  onUploadFile,
  uploadingInput = false,
  uploadError = null,
  onClearUploadError,
  onInputsDrawerOpenChange,
  isLanding = false,
}: BioHarnessComposerProps) {
  const { zh, tr } = useBhText();
  const [focused, setFocused] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && enterToSend) {
      e.preventDefault();
      onSubmit();
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadFile) {
      return;
    }
    await onUploadFile(file);
  };

  const currentStrategyObj = strategies.find((s) => s.id === selectedStrategy);
  const modelSelectValue = selectedModelOverride
    ? `${selectedModelOverride.provider_id}::${selectedModelOverride.model}`
    : '';
  const subagentMode = subagentOptions?.mode ?? subagentCapability?.default_mode ?? 'off';
  const displayedSubagentMode = activeRunId ? activeSubagentMode : subagentMode;
  const childModel = subagentOptions?.model_override;
  const childModelIndex = availableModels.findIndex(
    ({ provider_id, model }) => provider_id === childModel?.provider_id && model === childModel?.model,
  );
  const effortModel = childModel ?? selectedModelOverride;
  const effortLevels: NonNullable<SubagentOptions['reasoning_effort']>[] = effortModel
    ? ['inherit', 'default', ...(availableModels.find(
        ({ provider_id, model }) => provider_id === effortModel.provider_id && model === effortModel.model,
      )?.reasoning_efforts ?? [])]
    : (subagentCapability?.reasoning_efforts ?? ['inherit', 'default']);
  const selectedEffort = subagentOptions?.reasoning_effort ?? 'inherit';
  const preferredRoles = subagentOptions?.preferred_role_ids ?? [];
  const modeLabels = {
    off: tr('关', 'Off'),
    on: tr('开', 'On'),
    auto: tr('自动', 'Auto'),
  };
  const attachedPaths = new Set(attachedInputs.map((item) => item.server_path));

  return (
    <ComposerFrame
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(e);
      }}
      direction="auto"
      maximizeChatSpace={maximizeChatSpace}
      clearanceClassName={
        maximizeChatSpace
          ? 'sm:mb-4'
          : isLanding
            ? 'sm:max-w-[min(736px,100cqw_-_2rem)] xl:max-w-[min(736px,100cqw_-_2rem)]'
            : 'sm:mb-4 sm:max-w-[min(776px,100cqw_-_2rem)] xl:max-w-[min(776px,100cqw_-_2rem)]'
      }
      focused={focused}
      isTemporary={false}
      onFocusDraft={() => textAreaRef.current?.focus()}
    >
      <div className="flex flex-col">
        {attachedInputs.length > 0 && (
          <div
            data-testid="bh-attached-inputs"
            className="flex flex-wrap items-center gap-1.5 px-4 pt-3 text-xs"
          >
            {attachedInputs.map((item) => (
              <span
                key={item.server_path}
                data-testid={`bh-attached-chip-${item.name}`}
                className="text-text-primary inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-black/5 pe-1.5 ps-2.5"
                title={`${item.server_path}${item.sha256 ? ` · SHA-256: ${item.sha256}` : ''}`}
              >
                <FileText className="text-text-secondary h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[140px] truncate font-medium">{item.name}</span>
                <span className="text-text-tertiary bh-tnum shrink-0">{formatBytes(item.bytes)}</span>
                <span className="text-text-tertiary shrink-0" title={tr('附带的输入尚待 Core 核验', 'Attached input awaits Core verification')}>
                  {tr('待附带输入', 'Unverified input')}
                </span>
                {onRemoveAttachedInput && (
                  <button
                    type="button"
                    aria-label={tr(`移除资料 ${item.name}`, `Remove ${item.name}`)}
                    onClick={() => onRemoveAttachedInput(item.server_path)}
                    className="text-text-tertiary hover:text-text-primary flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/5"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {drawerOpen && (
          <div
            data-testid="bh-inputs-drawer"
            className="border-b-[color:var(--bh-hairline)] space-y-3 border-b px-4 py-3 text-[13px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-text-primary font-medium">
                {tr(
                  '添加研究资料（上传小型文件或引用服务器已有授权资料）',
                  'Attach research inputs (upload small files or reference authorized workspace files)',
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onInputsDrawerOpenChange?.(false);
                }}
                aria-label={tr('关闭资料面板', 'Close inputs drawer')}
                className="text-text-tertiary hover:text-text-primary rounded p-1"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {inputsState?.upload_enabled ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  data-testid="bh-upload-input-file"
                  className="hidden"
                  accept=".csv,.tsv,.txt,.md,.fasta,.fa,.fna,.faa,.fastq,.fq,.pdf,.json,.jsonl,.png,.jpg,.jpeg,.svg"
                  disabled={uploadingInput || composerBlocked}
                  onChange={(e) => void handleFileChange(e)}
                />
                <button
                  type="button"
                  data-testid="bh-upload-trigger-btn"
                  disabled={uploadingInput || composerBlocked}
                  onClick={() => fileInputRef.current?.click()}
                  className="bh-pill bh-pill--outline"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {uploadingInput
                      ? tr('上传并校验 SHA-256 中…', 'Uploading & hashing…')
                      : tr('上传资料（CSV/TSV/FASTA/PDF）', 'Upload file (CSV/TSV/FASTA/PDF)')}
                  </span>
                </button>
                <span
                  className="text-text-tertiary text-xs"
                  title={tr(
                    "无人工单文件体量上限；上传按流写入、SHA-256 完整核验，不覆盖同名文件；后续仍需 Core 核验。",
                    "No artificial upload-size cutoff; streamed upload, full SHA-256, no overwrite. Core verification remains required.",
                  )}
                >
                  {tr('上传后会校验 SHA-256，不覆盖同名文件', 'Hashed with SHA-256; never overwrites')}
                </span>
              </div>
            ) : (
              <div
                data-testid="bh-upload-disabled-notice"
                className="text-text-secondary text-xs"
              >
                {inputsState?.upload_disabled_reason ||
                  tr(
                    '当前运行环境未配置授权可写上传目录（upload_root），仅支持引用下方已有授权文件。',
                    'Upload directory (upload_root) is not configured for this workspace; reference existing authorized files below.',
                  )}
              </div>
            )}

            {uploadError && (
              <div
                role="alert"
                data-testid="bh-upload-error"
                className="bh-notice bh-notice--error text-[13px]"
              >
                <span>{uploadError}</span>
                {onClearUploadError && (
                  <button
                    type="button"
                    onClick={onClearUploadError}
                    className="text-text-secondary hover:text-text-primary underline"
                  >
                    {tr('关闭', 'Dismiss')}
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1">
              <div className="text-text-secondary text-xs font-semibold">
                {tr('服务器上的授权资料', 'Authorized server files')}
              </div>
              {inputsLoading ? (
                <div className="text-text-tertiary py-1 text-xs">
                  {tr('正在读取授权资料列表…', 'Loading authorized files…')}
                </div>
              ) : !inputsState || inputsState.files.length === 0 ? (
                <div className="text-text-tertiary py-1 text-xs">
                  {tr('当前授权目录中暂无可引用文件。', 'No referenceable files found in authorized directories yet.')}
                </div>
              ) : (
                <ul
                  data-testid="bh-workspace-inputs-list"
                  className="divide-y divide-[color:var(--bh-hairline)] max-h-40 overflow-y-auto rounded-xl bg-[color:var(--bh-bg)]"
                >
                  {inputsState.files.map((item) => {
                    const isAttached = attachedPaths.has(item.server_path);
                    return (
                      <li
                        key={item.server_path}
                        className="flex items-center justify-between gap-2 px-3 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-text-primary truncate font-medium">{item.name}</div>
                          <div className="text-text-tertiary truncate font-mono text-[11px]">
                            {item.server_path} · {formatBytes(item.bytes)}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid={`bh-ref-input-${item.name}`}
                          disabled={isAttached}
                          onClick={() => onAttachInput?.(item)}
                          className="bh-pill bh-pill--outline h-7 shrink-0 text-xs"
                        >
                          {isAttached ? tr('已附带', 'Attached') : tr('引用', 'Attach')}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        <ComposerField
          textAreaRef={textAreaRef}
          ariaLabel={tr('科研问题或回复输入', 'Message')}
          value={draftText}
          listening={false}
          dictationActive={false}
          locked={composerBlocked}
          textareaProps={{
            id: 'prompt-textarea',
            'data-testid': 'bh-composer-input',
            value: draftText,
            disabled: composerBlocked,
            placeholder,
            onFocus: () => setFocused(true),
            onBlur: () => setFocused(false),
            onChange: (e) => onDraftChange(e.target.value),
            onKeyDown: handleKeyDown,
          }}
        />

        <div className="flex items-end justify-between gap-2 px-3 pb-3 pt-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            <button
              type="button"
              data-testid="bh-attach-input-btn"
              aria-expanded={drawerOpen}
              disabled={activeRunId !== null}
              onClick={() =>
                setDrawerOpen((prev) => {
                  const next = !prev;
                  onInputsDrawerOpenChange?.(next);
                  return next;
                })
              }
              className="bh-pill bh-pill--quiet"
              title={tr('上传小型研究资料或引用服务器已有文件', 'Upload small files or reference server files')}
            >
              <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tr('资料', 'Inputs')}</span>
              {attachedInputs.length > 0 && (
                <span className="bh-tnum text-xs text-[color:var(--bh-accent)]">{attachedInputs.length}</span>
              )}
            </button>

            {availableModels.length > 0 && onSelectModelOverride && (
              <BioHarnessSelect quiet
                aria-label={tr('任务模型', 'Task model')}
                data-testid="bh-quick-model-select"
                disabled={activeRunId !== null}
                value={modelSelectValue}
                title={tr(
                  '仅在服务端已授权启用的模型中按次切换；不涉及密钥配置',
                  'Switch among server-configured models for this run without editing provider keys',
                )}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    onSelectModelOverride(null);
                    return;
                  }
                  const [pid, ...rest] = val.split('::');
                  onSelectModelOverride({ provider_id: pid, model: rest.join('::') });
                }}
              >
                <option value="">
                  {activeModel
                    ? activeModel
                    : tr('默认模型', 'Default model')}
                </option>
                {availableModels.map((item) => (
                  <option
                    key={`${item.provider_id}::${item.model}`}
                    value={`${item.provider_id}::${item.model}`}
                  >
                    {availableModels.filter((m) => m.model === item.model).length > 1
                      ? `${item.model} · ${item.provider_name}`
                      : item.model}
                  </option>
                ))}
              </BioHarnessSelect>
            )}

            {strategies.length > 1 && onSelectStrategy && (
              <BioHarnessSelect quiet
                aria-label={tr('科研运行方式', 'Scientific execution mode')}
                data-testid="bh-strategy-select"
                disabled={activeRunId !== null}
                value={selectedStrategy}
                title={
                  currentStrategyObj?.description ||
                  tr(
                    '科研运行方案；仅显示具备实际差异的选项，不包含资源硬限制',
                    'Scientific execution mode; show only meaningful alternatives, without resource caps',
                  )
                }
                onChange={(e) => onSelectStrategy(e.target.value as RunStrategyOption['id'])}
              >
                {strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {zh ? s.label : s.label_en}
                  </option>
                ))}
              </BioHarnessSelect>
            )}

            {subagentCapability && onSelectSubagents && (
              <Popover>
                <PopoverTrigger
                  type="button"
                  data-testid="bh-subagents-trigger"
                  disabled={activeRunId !== null}
                  className="bh-pill bh-pill--quiet"
                >
                  <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {displayedSubagentMode === undefined
                      ? tr('子 Agent · 设置待确认', 'Subagents · Settings unconfirmed')
                      : !activeRunId && !subagentCapability.available
                        ? tr('子 Agent · 不可用', 'Subagents · Unavailable')
                        : tr('子 Agent', 'Subagents') + ' · ' + modeLabels[displayedSubagentMode]}
                  </span>
                </PopoverTrigger>
                <PopoverPortal>
                  <PopoverContent side="top" align="start" sideOffset={8}
                    className="w-80 max-w-[calc(100vw-1.5rem)] space-y-3 rounded-[18px] p-4 text-[13px] shadow-[var(--bh-sh-overlay)]">
                    {!subagentCapability.available && (
                      <p className="text-text-secondary">
                        {tr('当前服务未启用子 Agent。', 'Subagents are not enabled for this service.')}
                      </p>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="text-text-secondary text-xs font-semibold">{tr('委派模式', 'Delegation mode')}</span>
                      <BioHarnessSelect block
                        value={subagentMode}
                        disabled={activeRunId !== null}
                        onChange={(e) => {
                          const mode = e.target.value as SubagentOptions['mode'];
                          onSelectSubagents(mode === 'off' ? { mode } : { ...subagentOptions, mode });
                        }}
                      >
                        {(['off', 'on', 'auto'] as const).map((mode) => (
                          <option key={mode} value={mode} disabled={!subagentCapability.modes.includes(mode)}>
                            {modeLabels[mode]}
                          </option>
                        ))}
                      </BioHarnessSelect>
                    </label>
                    {subagentCapability.available && subagentMode !== 'off' && (
                      <>
                        <label className="flex flex-col gap-1">
                          <span className="text-text-secondary text-xs font-semibold">{tr('子模型', 'Subagent model')}</span>
                          <BioHarnessSelect block
                            value={childModelIndex >= 0 ? String(childModelIndex) : subagentOptions?.model_override ? 'unavailable' : ''}
                            disabled={activeRunId !== null}
                            onChange={(e) => {
                              const selected = e.target.value === '' ? null : availableModels[Number(e.target.value)];
                              onSelectSubagents({
                                ...subagentOptions,
                                mode: subagentMode,
                                model_override: selected ? { provider_id: selected.provider_id, model: selected.model } : null,
                              });
                            }}
                          >
                            <option value="">{tr('继承主模型', 'Inherit main model')}</option>
                            {subagentOptions?.model_override && childModelIndex < 0 && (
                              <option value="unavailable" disabled>{tr('所选模型已不可用', 'Selected model unavailable')}</option>
                            )}
                            {availableModels.map((item, index) => (
                              <option key={JSON.stringify([item.provider_id, item.model])} value={index}>{item.model} ({item.provider_name})</option>
                            ))}
                          </BioHarnessSelect>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-text-secondary text-xs font-semibold">{tr('思考强度', 'Reasoning effort')}</span>
                          <BioHarnessSelect block
                            value={subagentOptions?.reasoning_effort ?? 'inherit'}
                            disabled={activeRunId !== null}
                            onChange={(e) => onSelectSubagents({
                              ...subagentOptions,
                              mode: subagentMode,
                              reasoning_effort: e.target.value as NonNullable<SubagentOptions['reasoning_effort']>,
                            })}
                          >
                            {!effortLevels.includes(selectedEffort) && (
                              <option value={selectedEffort} disabled>
                                {tr('所选强度已不可用', 'Selected effort unavailable')} ({selectedEffort})
                              </option>
                            )}
                            {effortLevels.map((effort) => (
                              <option key={effort} value={effort}>
                                {effort === 'inherit' ? tr('继承', 'Inherit') : effort === 'default'
                                  ? tr('模型默认', 'Model default') : effort === 'low' ? tr('低', 'Low') : tr('高', 'High')}
                              </option>
                            ))}
                          </BioHarnessSelect>
                        </label>
                        <p className="text-text-secondary">
                          {effortLevels.length > 2
                            ? tr('仅提供此端点与模型已验证的强度；实际生效值以 Provider 报告为准。', 'Only reviewed levels for this endpoint and model are offered; actual effort depends on provider reporting.')
                            : tr('此模型尚无已验证的可调强度；使用 Provider 默认值。', 'No adjustable levels have been verified for this model; use the provider default.')}
                          {!effortLevels.includes(selectedEffort) && tr(' 请重新选择强度。', ' Select an available effort before sending.')}
                        </p>
                        {(subagentCapability.role_presets?.length ?? 0) > 0 && (
                          <div className="flex flex-col gap-1.5" role="group"
                            aria-label={tr('常用子 Agent', 'Reusable subagents')}>
                            <span className="text-text-secondary text-xs font-semibold">{tr('常用 Agent 角色（可选）', 'Reusable Agent roles (optional)')}</span>
                            {subagentCapability.role_presets?.map((role) => (
                              <label key={role.id} className="text-text-secondary flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  data-testid={"bh-role-" + role.id}
                                  checked={preferredRoles.includes(role.id)}
                                  disabled={activeRunId !== null}
                                  onChange={(event) => {
                                    const updated = event.target.checked
                                      ? [...preferredRoles, role.id]
                                      : preferredRoles.filter((id) => id !== role.id);
                                    onSelectSubagents({
                                      ...subagentOptions,
                                      mode: subagentMode,
                                      preferred_role_ids: updated.length ? updated : undefined,
                                    });
                                  }}
                                />
                                <span>{zh ? role.label : role.label_en}</span>
                              </label>
                            ))}
                            <p className="text-text-secondary">
                              {tr('常用角色是执行模板；主 Agent 仍可动态派发专项子任务，角色不授予额外工具权限。',
                                'Reusable roles are briefs. The main agent may still delegate dynamic tasks; roles grant no extra tool permissions.')}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                    {onOpenModelSettings && (
                      <PopoverClose asChild>
                        <button type="button" className="text-text-secondary underline" onClick={onOpenModelSettings}>
                          {tr('模型设置', 'Model settings')}
                        </button>
                      </PopoverClose>
                    )}
                  </PopoverContent>
                </PopoverPortal>
              </Popover>
            )}

            <span
              className="sr-only"
              aria-live="polite"
              data-testid={cancelRequested ? 'bh-cancel-requested' : 'bh-composer-status'}
            >
              {activeRunId
                ? cancelRequested
                  ? tr('已请求取消 — 等待运行终态确认…', 'Cancellation requested — awaiting run confirmation…')
                  : tr('后台科研运行进行中…', 'Backend run in progress…')
                : activeModel
                  ? tr(`当前默认：${activeModel}`, `Active model: ${activeModel}`)
                  : tr('未配置模型', 'No model configured')}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ComposerActions
              text={draftText}
              submitButtonRef={submitButtonRef}
              isSubmitting={activeRunId !== null}
              answersAsk={false}
              hasEndpoint={true}
              steering={INACTIVE_STEERING}
              isNewConversation={isNewConversation}
              getText={() => draftText}
              onConsumed={noop}
              enterToSend={enterToSend}
              fileCount={attachedInputs.length}
              sendDisabled={composerBlocked || isActing}
              duringRunDisabled={true}
              showStopButton={activeRunId !== null}
              setShowStopButton={noop}
              stop={(e) => {
                e.preventDefault();
                onCancel();
              }}
              canStop={!cancelRequested && !isActing}
              isPreparingFromUrl={false}
            />
          </div>
        </div>
      </div>
    </ComposerFrame>
  );
});

export default BioHarnessComposer;
