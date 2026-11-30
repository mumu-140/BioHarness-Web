import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import BioHarnessComposer from '../BioHarnessComposer';
import type { SubagentCapability, SubagentOptions } from '../bioharness';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { resolvedLanguage: 'en', language: 'en' },
  }),
}));

const capability: SubagentCapability = {
  available: true, unavailable_reason: null, default_mode: 'off',
  modes: ['off', 'on', 'auto'], reasoning_efforts: ['inherit', 'default'],
  role_presets: [
    { id: 'evidence-auditor', label: '证据与来源核查', label_en: 'Evidence auditor', version: 1 },
    { id: 'method-checker', label: '方法与可复现性核查', label_en: 'Method checker', version: 1 },
  ],
};

function Composer({ enabled, initialMode = 'off', autoDefault = false, activeRunId = null, activeSubagentMode }: {
  enabled: boolean;
  initialMode?: SubagentOptions['mode'] | null;
  autoDefault?: boolean;
  activeRunId?: string | null;
  activeSubagentMode?: SubagentOptions['mode'];
}) {
  const [options, setOptions] = React.useState<SubagentOptions | undefined>(initialMode === null ? undefined : { mode: initialMode });
  return (
    <BioHarnessComposer
      textAreaRef={{ current: null }}
      maximizeChatSpace={false}
      enterToSend
      draftText="Fixture"
      onDraftChange={jest.fn()}
      onSubmit={jest.fn()}
      onCancel={jest.fn()}
      placeholder="Message"
      composerBlocked={false}
      isActing={false}
      isNewConversation
      activeRunId={activeRunId}
      activeSubagentMode={activeSubagentMode}
      cancelRequested={false}
      activeModel="fixture-main"
      availableModels={[
        { provider_id: 'child', provider_name: 'Fixture provider', model: 'fixture-child', reasoning_efforts: ['low', 'high'] },
        { provider_id: 'other', provider_name: 'Other provider', model: 'unverified-child' },
      ]}
      subagentCapability={enabled ? { ...capability, default_mode: autoDefault ? 'auto' : 'off' } : {
        available: false, unavailable_reason: 'SERVICE_DISABLED', default_mode: 'off',
        modes: ['off'], reasoning_efforts: [],
      }}
      subagentOptions={options}
      onSelectSubagents={setOptions}
    />
  );
}

it('uses the advertised AUTO default but honors an explicit OFF selection', () => {
  render(<Composer enabled initialMode={null} autoDefault />);
  fireEvent.click(screen.getByRole('button', { name: 'Subagents · Auto' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'off' } });
  expect(screen.getByRole('button', { name: 'Subagents · Off' })).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Subagent model' })).not.toBeInTheDocument();
});

it('honors explicit off, exposes authorized child choices, and clears them when turned off', () => {
  render(<Composer enabled />);
  fireEvent.click(screen.getByRole('button', { name: 'Subagents · Off' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'auto' } });
  expect(screen.getByRole('button', { name: 'Subagents · Auto' })).toBeInTheDocument();
  const child = screen.getByRole('combobox', { name: 'Subagent model' });
  fireEvent.change(child, { target: { value: '0' } });
  expect(child).toHaveValue('0');
  expect(screen.getAllByRole('option', { name: /inherit|model default/i })).toHaveLength(3);
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'off' } });
  expect(screen.queryByRole('combobox', { name: 'Subagent model' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'on' } });
  expect(screen.getByRole('combobox', { name: 'Subagent model' })).toHaveValue('');
});

it('shows service unavailability, not a working delegation switch', () => {
  render(<Composer enabled={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Subagents · Unavailable' }));
  expect(screen.getByText('Subagents are not enabled for this service.')).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'On' })).toBeDisabled();
  expect(screen.getByRole('option', { name: 'Auto' })).toBeDisabled();
  expect(screen.queryByRole('combobox', { name: 'Subagent model' })).not.toBeInTheDocument();
});

it('displays only the recorded mode while running and locks the selector', () => {
  const { rerender } = render(<Composer enabled activeRunId="fixture-run" />);
  expect(screen.getByRole('button', { name: 'Subagents · Settings unconfirmed' })).toBeDisabled();
  rerender(<Composer enabled activeRunId="fixture-run" activeSubagentMode="on" />);
  expect(screen.getByRole('button', { name: 'Subagents · On' })).toBeDisabled();
});

it('scopes effort options to the selected child model and discloses an invalid saved choice', () => {
  render(<Composer enabled />);
  fireEvent.click(screen.getByRole('button', { name: 'Subagents · Off' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'on' } });
  expect(screen.queryByRole('option', { name: 'High' })).not.toBeInTheDocument();
  const child = screen.getByRole('combobox', { name: 'Subagent model' });
  fireEvent.change(child, { target: { value: '0' } });
  const effort = screen.getByRole('combobox', { name: 'Reasoning effort' });
  fireEvent.change(effort, { target: { value: 'high' } });
  expect(effort).toHaveValue('high');
  fireEvent.change(child, { target: { value: '1' } });
  expect(screen.queryByRole('option', { name: 'High' })).not.toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Selected effort unavailable (high)' })).toBeDisabled();
  fireEvent.change(effort, { target: { value: 'default' } });
  expect(effort).toHaveValue('default');
});


it('offers reusable briefs with independent selection while dynamic delegation remains available', () => {
  render(<Composer enabled />);
  fireEvent.click(screen.getByRole('button', { name: 'Subagents · Off' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'on' } });
  const evidence = screen.getByRole('checkbox', { name: 'Evidence auditor' });
  const method = screen.getByRole('checkbox', { name: 'Method checker' });
  expect(evidence).not.toBeChecked();
  fireEvent.click(evidence);
  expect(evidence).toBeChecked();
  expect(method).not.toBeChecked();
  fireEvent.click(evidence);
  expect(evidence).not.toBeChecked();
  expect(screen.getByText(/main agent may still delegate dynamic tasks/i)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'off' } });
  expect(screen.queryByRole('checkbox', { name: 'Evidence auditor' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Delegation mode' }), { target: { value: 'on' } });
  expect(screen.getByRole('checkbox', { name: 'Evidence auditor' })).not.toBeChecked();
});
