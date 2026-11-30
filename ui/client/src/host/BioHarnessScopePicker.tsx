/**
 * One quiet row under the new-research composer: which research project the first question
 * belongs to (not upstream LibreChat code). Core declares a project from that first real
 * question; no empty placeholder project is created.
 */
import React, { memo } from 'react';
import type { TreeScopeNode } from './bioharness';
import BioHarnessSelect from './BioHarnessSelect';
import { useBhText } from './i18n';

export type ScopeMode = 'none' | 'existing' | 'new';

export interface BioHarnessScopePickerProps {
  scopes: TreeScopeNode[];
  scopeMode: ScopeMode;
  onScopeModeChange: (mode: ScopeMode) => void;
  selectedScopeId: string;
  onSelectedScopeIdChange: (id: string) => void;
  newScopeId: string;
  onNewScopeIdChange: (id: string) => void;
  parentScopeId?: string;
  onParentScopeIdChange?: (id: string) => void;
  scopeProblem: string | null;
}

const scopeLabel = (s: TreeScopeNode) =>
  s.path && s.path.length > 1 ? s.path.join(' / ') : s.title || s.name || s.scope_id;

const BioHarnessScopePicker = memo(function BioHarnessScopePicker({
  scopes,
  scopeMode,
  onScopeModeChange,
  selectedScopeId,
  onSelectedScopeIdChange,
  newScopeId,
  onNewScopeIdChange,
  parentScopeId = '',
  onParentScopeIdChange,
  scopeProblem,
}: BioHarnessScopePickerProps) {
  const { tr } = useBhText();
  const path = parentScopeId ? `${parentScopeId} / ${newScopeId.trim() || tr('子项目', 'sub-project')}` : null;

  return (
    <fieldset
      data-testid="bh-scope-selector"
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]"
    >
      <legend className="sr-only">{tr('研究项目归属', 'Research project for this question')}</legend>
      <label className="flex items-center gap-1.5">
        <span className="text-text-tertiary">{tr('归入', 'File under')}</span>
        <BioHarnessSelect quiet
          aria-label={tr('归入方式', 'Project mode')}
          data-testid="bh-scope-mode"
          name="bh-scope-mode"
          value={scopeMode}
          onChange={(e) => {
            const next = e.target.value as ScopeMode;
            onScopeModeChange(next);
            if (next === 'existing' && !selectedScopeId && scopes[0]) {
              onSelectedScopeIdChange(scopes[0].scope_id);
            }
          }}
          className="h-7 text-[13px]"
          title={tr(
            'Core 以第一个真实科学问题声明研究项目，不会创建空的占位项目。',
            'Core declares a project from your first real scientific question — no empty placeholder projects.',
          )}
        >
          <option value="none">{tr('独立问题', 'No project')}</option>
          {scopes.length > 0 && <option value="existing">{tr('已有项目', 'Existing project')}</option>}
          <option value="new">{parentScopeId ? tr('新建子项目…', 'New sub-project…') : tr('新建项目…', 'New project…')}</option>
        </BioHarnessSelect>
      </label>

      {scopeMode === 'existing' && scopes.length > 0 && (
        <BioHarnessSelect
          aria-label={tr('已有项目', 'Existing scope')}
          data-testid="bh-existing-scope-select"
          value={selectedScopeId}
          onChange={(e) => onSelectedScopeIdChange(e.target.value)}
          className="h-7 text-[13px]"
        >
          {scopes.map((s) => (
            <option key={s.scope_id} value={s.scope_id}>
              {scopeLabel(s)}
            </option>
          ))}
        </BioHarnessSelect>
      )}

      {scopeMode === 'new' && (
        <>
          {scopes.length > 0 && onParentScopeIdChange && (
            <BioHarnessSelect quiet
              aria-label={tr('上级项目', 'Parent scope')}
              data-testid="bh-parent-scope-select"
              value={parentScopeId}
              onChange={(e) => onParentScopeIdChange(e.target.value)}
              className="h-7 text-[13px]"
              title={tr('上级项目（可选）', 'Parent project (optional)')}
            >
              <option value="">{tr('作为根项目', 'As a root project')}</option>
              {scopes.map((s) => (
                <option key={s.scope_id} value={s.scope_id}>
                  {tr(`在 ${scopeLabel(s)} 下`, `Under ${scopeLabel(s)}`)}
                </option>
              ))}
            </BioHarnessSelect>
          )}
          <input
            type="text"
            aria-label={tr('新项目或子项目标识', 'New scope ID')}
            data-testid="bh-new-scope-input"
            value={newScopeId}
            onChange={(e) => onNewScopeIdChange(e.target.value)}
            placeholder={parentScopeId ? tr('子项目标识，如 subtask-1', 'e.g. subtask-1') : tr('项目标识，如 project-a', 'e.g. project-a')}
            className="bh-field h-7 w-44"
          />
          {path && (
            <span className="text-text-tertiary truncate" data-testid="bh-scope-path">
              {path}
            </span>
          )}
        </>
      )}

      {scopeProblem && (
        <span className="text-text-tertiary basis-full text-[13px]" role="status">
          {scopeProblem}
        </span>
      )}
    </fieldset>
  );
});

export default BioHarnessScopePicker;
