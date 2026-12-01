/**
 * Local-admin Module lifecycle panel (BioHarness host code, not upstream LibreChat).
 *
 * Shown only when the backend enables BIOHARNESS_WEB_MODULE_ADMIN for this workspace.
 * Every button starts one host job that runs the Manager's own `bh-mod`
 * (install-module/bind, upgrade, uninstall --unbind, set-enabled, configure) and
 * restarts the workspace Hub. Secret fields are write-only password inputs: the
 * backend never returns their values, and this panel never keeps them after submit.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings2, Wrench } from 'lucide-react';
import { Button, Spinner } from '@librechat/client';
import {
  BioHarnessApiError,
  bhKeys,
  fetchModuleAdmin,
  fetchModuleAdminJob,
  moduleAdminActions,
  type ModuleAdminJob,
  type ModuleAdminModule,
  type ModuleAdminView,
} from './bioharness';
import { useBhText } from './i18n';

const TERMINAL = new Set(['succeeded', 'failed']);

function ConfigureForm({
  module,
  busy,
  onSubmit,
}: {
  module: ModuleAdminModule;
  busy: boolean;
  onSubmit: (values: Record<string, string>, secrets: Record<string, string>) => void;
}) {
  const { tr } = useBhText();
  const editable = useMemo(() => module.configuration.filter((field) => field.kind !== 'entrypoint_ref'),
    [module.configuration]);
  const initial = useMemo<Record<string, string>>(() => Object.fromEntries(editable
    .filter((field) => field.kind !== 'secret_ref')
    .map((field) => [field.name, field.value ?? ''])), [editable]);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  useEffect(() => setValues(initial), [initial]);

  if (editable.length === 0) {
    return (
      <p className="text-text-tertiary">
        {tr('此模块未声明可配置项。', 'This module declares no configuration.')}
      </p>
    );
  }
  return (
    <form
      data-testid={`bh-module-admin-config-form-${module.module}`}
      className="space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const changed = Object.fromEntries(Object.entries(values)
          .filter(([name, value]) => value !== '' && value !== (initial[name] ?? '')));
        const written = Object.fromEntries(Object.entries(secrets).filter(([, value]) => value !== ''));
        onSubmit(changed, written);
        setSecrets({});
      }}
    >
      {editable.map((field) => {
        const secret = field.kind === 'secret_ref';
        return (
          <label key={field.name} className="block space-y-0.5">
            <span className="text-text-secondary block break-all text-[11px]">
              {field.name}
              {field.required ? ' *' : ''}
              {' · '}{secret ? tr('密钥（只写）', 'secret (write-only)') : field.kind}
              {secret && field.set ? ` · ${tr('已设置', 'set')}` : ''}
            </span>
            <input
              data-testid={`bh-module-admin-config-field-${field.name}`}
              type={secret ? 'password' : 'text'}
              autoComplete={secret ? 'new-password' : 'off'}
              aria-label={field.name}
              value={secret ? (secrets[field.name] ?? '') : (values[field.name] ?? '')}
              placeholder={secret && field.set ? tr('留空则保持不变', 'Leave empty to keep') : ''}
              onChange={(event) => (secret
                ? setSecrets((prev) => ({ ...prev, [field.name]: event.target.value }))
                : setValues((prev) => ({ ...prev, [field.name]: event.target.value })))}
              className="border-border-light bg-surface-primary text-text-primary w-full rounded-md border px-2 py-1.5 outline-none"
            />
          </label>
        );
      })}
      <Button type="submit" size="sm" disabled={busy} data-testid={`bh-module-admin-config-save-${module.module}`}>
        {tr('保存配置', 'Save configuration')}
      </Button>
    </form>
  );
}

export function BioHarnessModuleAdmin({ service, workspace }: { service: string; workspace: string }) {
  const { tr } = useBhText();
  const client = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [configuring, setConfiguring] = useState<string | null>(null);
  const query = useQuery<ModuleAdminView>({
    queryKey: bhKeys.moduleAdmin(service, workspace),
    queryFn: () => fetchModuleAdmin(workspace),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const job = useQuery<ModuleAdminJob>({
    queryKey: ['bh', service, workspace, 'modules', 'admin-job', jobId ?? 'none'],
    queryFn: () => fetchModuleAdminJob(workspace, jobId!),
    enabled: Boolean(jobId),
    refetchInterval: (data) => (data && TERMINAL.has(data.state) ? false : 1000),
  });
  const running = starting || Boolean(jobId && !(job.data && TERMINAL.has(job.data.state)));
  useEffect(() => {
    if (job.data && TERMINAL.has(job.data.state)) {
      client.invalidateQueries({ queryKey: bhKeys.moduleAdmin(service, workspace) });
      client.invalidateQueries({ queryKey: bhKeys.managedCatalog(service, workspace) });
    }
  }, [job.data, client, service, workspace]);

  if (query.isError) {
    const error = query.error;
    if (error instanceof BioHarnessApiError && error.status !== 404) {
      return (
        <p role="alert" className="text-text-destructive text-xs">
          {tr('模块管理暂不可用：', 'Module administration unavailable: ')}{error.message}
        </p>
      );
    }
    return null; // not enabled for this workspace: the read-only directory stays as it is
  }
  if (query.isLoading || !query.data) {
    return null;
  }

  const start = (action: () => Promise<ModuleAdminJob>) => {
    // Clear the finished job and block further clicks until the new one is known.
    setStartError(null);
    setJobId(null);
    setStarting(true);
    action().then((started) => setJobId(started.id)).catch((error: unknown) => {
      setStartError(error instanceof Error ? error.message : String(error));
    }).finally(() => setStarting(false));
  };
  const view = query.data;
  const duplicates = Object.entries(view.duplicate_active_modules);

  return (
    <section data-testid="bh-module-admin-panel"
      className="border-border-light bg-surface-primary space-y-2 rounded-lg border p-3 text-xs">
      <div className="text-text-primary flex items-center gap-1.5 font-semibold">
        <Wrench className="h-4 w-4" aria-hidden="true" />
        {tr('本机模块管理', 'Local module administration')}
      </div>
      <p className="text-text-secondary">
        {tr('每个操作在宿主上运行 bh-mod 并重启本工作区 Hub；同一模块只保留一个安装。',
          'Each action runs the host bh-mod and restarts this workspace Hub; one installation per module.')}
      </p>
      {duplicates.length > 0 && (
        <p role="alert" className="text-amber-700 dark:text-amber-300">
          {tr('检测到重复的活动安装：', 'Duplicate active installations: ')}
          {duplicates.map(([module, ids]) => `${module} (${ids.join(', ')})`).join('; ')}
        </p>
      )}
      {(running || job.data) && (
        <div data-testid="bh-module-admin-job" data-state={job.data?.state ?? 'queued'}
          data-job-id={jobId ?? ''}
          className="border-border-light bg-surface-secondary/30 rounded-md border p-2">
          <div className="text-text-primary flex items-center gap-1.5 font-medium">
            {running && <Spinner className="h-3.5 w-3.5" />}
            {job.data?.action ?? tr('任务', 'Job')} · {job.data?.state ?? 'queued'}
          </div>
          {job.data?.steps.length ? (
            <p className="text-text-tertiary">
              {job.data.steps.map((s) => `${s.step}: ${s.state}`).join(' → ')}
            </p>
          ) : null}
          {job.data?.error && (
            <p role="alert" className="text-text-destructive">{job.data.error}</p>
          )}
        </div>
      )}
      {startError && <p role="alert" className="text-text-destructive">{startError}</p>}
      <ul className="space-y-1.5">
        {view.modules.map((item) => (
          <li key={item.module} data-testid={`bh-module-admin-row-${item.module}`}
            className="border-border-light rounded-md border p-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="min-w-0">
                <span className="text-text-primary font-semibold">{item.module}</span>
                <span className="text-text-tertiary ml-1.5">
                  {item.installed
                    ? `${item.installed.version} · ${item.binding ? (item.binding.enabled
                      ? tr('已启用', 'Enabled') : tr('未启用', 'Disabled')) : tr('未绑定', 'Not bound')}`
                    : `${tr('可安装', 'Available')} ${item.latest_version ?? ''}`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {!item.installed && item.latest_version && (
                  <Button type="button" size="sm" disabled={running}
                    data-testid={`bh-module-admin-install-${item.module}`}
                    onClick={() => start(() => moduleAdminActions.install(workspace, item.module, item.latest_version!))}>
                    {tr('安装', 'Install')} {item.latest_version}
                  </Button>
                )}
                {item.installed && item.upgrade_to && (
                  <Button type="button" size="sm" disabled={running}
                    data-testid={`bh-module-admin-upgrade-${item.module}`}
                    onClick={() => start(() => moduleAdminActions.upgrade(workspace, item.module, item.upgrade_to!))}>
                    {tr('升级到', 'Upgrade to')} v{item.upgrade_to}
                  </Button>
                )}
                {item.installed && item.binding && (
                  <Button type="button" size="sm" variant="outline" disabled={running}
                    data-testid={`bh-module-admin-toggle-${item.module}`}
                    onClick={() => start(() => moduleAdminActions.setEnabled(workspace,
                      item.installed!.installation_id, item.binding!.instance_id, !item.binding!.enabled))}>
                    {item.binding.enabled ? tr('停用', 'Disable') : tr('启用', 'Enable')}
                  </Button>
                )}
                {item.installed && item.binding && (
                  <Button type="button" size="sm" variant="outline" disabled={running}
                    aria-expanded={configuring === item.module}
                    data-testid={`bh-module-admin-configure-${item.module}`}
                    onClick={() => setConfiguring(configuring === item.module ? null : item.module)}>
                    <Settings2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    {tr('配置', 'Configure')}
                  </Button>
                )}
                {item.installed && (
                  <Button type="button" size="sm" variant="destructive-soft" disabled={running}
                    data-testid={`bh-module-admin-uninstall-${item.module}`}
                    onClick={() => start(() => moduleAdminActions.uninstall(workspace, item.installed!.installation_id))}>
                    {tr('卸载', 'Uninstall')}
                  </Button>
                )}
              </div>
            </div>
            {item.binding && item.binding.enabled && item.binding.tools.length > 0 && (
              <p className="text-text-tertiary mt-1 break-words">{item.binding.tools.join(' · ')}</p>
            )}
            {configuring === item.module && item.installed && item.binding && (
              <div className="border-border-light mt-2 border-t pt-2">
                <ConfigureForm module={item} busy={running} onSubmit={(values, secrets) => {
                  setConfiguring(null);
                  start(() => moduleAdminActions.configure(workspace, item.installed!.installation_id,
                    item.binding!.instance_id, values, secrets, []));
                }} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
