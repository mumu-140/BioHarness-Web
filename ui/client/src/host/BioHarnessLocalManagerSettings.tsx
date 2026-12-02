/** T6: same Manager/CLI as terminal clients, with no new module registry or runtime. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Blocks, CheckCircle2, ChevronRight, RefreshCw, Search, Shield, Unplug } from 'lucide-react';
import { Button, Spinner } from '@librechat/client';
import { BioHarnessModuleManagerSettings } from './BioHarnessModuleManagerSettings';
import BioHarnessSelect from './BioHarnessSelect';
import {
  BioHarnessApiError, fetchLocalManagerDirectory, fetchLocalManager, fetchLocalModuleConfig, performLocalManagerAction,
  type LocalManagerAction, type LocalManagerDirectory, type LocalRelease, type LocalConsumer,
  type LocalBinding,
} from './bioharness';
import { useBhText } from './i18n';
import { useBioHarnessWorkspace } from './workspace';

type View = 'public' | 'personal' | 'consumer';
type Pending = { target: string; action: LocalManagerAction; label: string };
const safe = (c: LocalConsumer) => c.status === 'verified' && c.bindings !== null &&
  c.state != null && !c.state.pending_recovery && !c.state.binding_drift &&
  !c.state.config_drift && !c.state.user_changes_pending;

export function BioHarnessLocalManagerSettings() {
  const { tr } = useBhText();
  const { service } = useBioHarnessWorkspace();
  const queryClient = useQueryClient();
  const [draftToken, setDraftToken] = useState('');
  // Independent operator credential is held in React state only: no cookies,
  // localStorage, URL, React Query cache keys, logs, or model/tool context.
  const [operatorToken, setOperatorToken] = useState('');
  const [authAttempt, setAuthAttempt] = useState(0);
  const [authRejected, setAuthRejected] = useState(false);
  const svc = service ?? 'svc';
  const directory = useQuery({
    queryKey: ['bh', svc, 'local-manager-directory', authAttempt],
    queryFn: () => fetchLocalManagerDirectory(operatorToken),
    retry: false, refetchOnWindowFocus: false,
  });
  const lock = () => {
    // A private directory, config and settled mutation are all local operator
    // metadata. Remove every matching cache entry, not only the visible list.
    queryClient.removeQueries({ queryKey: ['bh', svc, 'local-manager'] });
    queryClient.removeQueries({ queryKey: ['bh', svc, 'local-manager-config'] });
    queryClient.removeQueries({ queryKey: ['bh', svc, 'local-manager-directory'] });
    const cache = queryClient.getMutationCache();
    for (const m of cache.getAll()) {
      const key = m.options.mutationKey;
      if (Array.isArray(key) && key[0] === 'bh' && key[1] === svc &&
          key[2] === 'local-manager-action') cache.remove(m);
    }
    setOperatorToken(''); setDraftToken(''); setAuthRejected(false); setAuthAttempt((a) => a + 1);
  };
  const requiresOperator = directory.error instanceof BioHarnessApiError &&
    directory.error.code === 'LOCAL_OPERATOR_REQUIRED';
  useEffect(() => {
    if (requiresOperator && operatorToken) {
      setOperatorToken('');
      setAuthRejected(true);
      // Invalid credentials never remain cached as a query key or active form state.
    }
  }, [requiresOperator, operatorToken]);
  if (requiresOperator) {
    return <form className="border-border-light space-y-3 rounded-lg border p-3"
      onSubmit={(e) => { e.preventDefault(); if (draftToken.trim()) {
        setOperatorToken(draftToken); setDraftToken(''); setAuthRejected(false); setAuthAttempt((a) => a + 1);
      } }}>
      <div className="text-text-primary text-sm font-semibold">
        {tr('解锁本地管理端', 'Unlock local Manager')}
      </div>
      <p className="text-text-secondary text-xs">
        {tr('请输入独立 operator 凭据。普通 Web 登录不授予模块管理权限；凭据仅在当前页面内存中使用。',
          'Use the independent operator credential. Ordinary Web login has no Module management authority; no browser persistence.')}
      </p>
      <input type="password" aria-label={tr('operator 凭据', 'Operator credential')} autoComplete="off"
        value={draftToken} onChange={(e) => setDraftToken(e.target.value)}
        className="border-border-light bg-surface-primary text-text-primary w-full rounded-md border px-3 py-2 text-sm" />
      <Button type="submit" size="sm" disabled={!draftToken.trim()}>
        {tr('解锁', 'Unlock')}
      </Button>
      {authRejected && <p role="alert" className="text-text-destructive text-xs">
        {tr('凭据无效或已失效。请检查并重新输入。', 'Credential rejected. Re-enter the operator credential.')}
      </p>}
    </form>;
  }
  if (directory.isLoading && !directory.data) {
    return <div className="text-text-secondary flex items-center gap-2 p-3 text-xs">
      <Spinner className="h-4 w-4" /> {tr('核实本地 Manager…', 'Checking local Manager…')}
    </div>;
  }
  // Remote/shared Web still renders its existing read-only module directory.
  if (!directory.data?.enabled) {
    return <>
      {directory.isError && <p className="text-text-secondary text-xs" role="alert">
        {tr('本地 Manager 不可用，科研功能不受影响。下面是原有只读工作区目录。',
          'Local Manager is unavailable; scientific features remain available. Showing the existing read-only directory.')}
      </p>}
      <BioHarnessModuleManagerSettings />
    </>;
  }
  return <>
    <div className="flex justify-end">
      <Button size="sm" type="button" variant="outline" onClick={lock}>
        {tr('锁定管理端', 'Lock management')}
      </Button>
    </div>
    <LocalPanel key={`${svc}-${authAttempt}`} service={svc} authAttempt={authAttempt}
      operatorToken={operatorToken} directory={directory.data} />
  </>;
}

function LocalPanel({ service, directory, operatorToken, authAttempt }: {
  service: string; directory: LocalManagerDirectory; operatorToken: string; authAttempt: number;
}) {
  const { tr } = useBhText();
  const { openCapabilitiesView } = useBioHarnessWorkspace();
  const [view, setView] = useState<View>('public');
  const [targetId, setTargetId] = useState('');
  const [search, setSearch] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [releaseId, setReleaseId] = useState('');
  const [consumerId, setConsumerId] = useState('');
  const [bindingId, setBindingId] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [drained, setDrained] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const targets = directory.targets.filter((t) => view === 'consumer' || t.scope === view);
  const target = targets.find((t) => t.id === targetId) ?? targets[0];
  const query = useQuery({
    queryKey: ['bh', service, 'local-manager', authAttempt, target?.id ?? ''],
    queryFn: () => fetchLocalManager(target!.id, operatorToken), enabled: Boolean(target),
    retry: false, refetchOnWindowFocus: false,
  });
  const data = query.data;
  const releases = data?.installations ?? [];
  const items = releases.filter((r) => (showHistory || !r.retired) &&
    [r.module, r.version, r.id].some((s) => s.toLowerCase().includes(search.trim().toLowerCase())));
  const release = items.find((r) => r.id === releaseId) ?? items[0];
  const consumer = data?.consumers.find((c) => c.id === consumerId) ?? data?.consumers[0];
  const bindings = consumer?.bindings ?? [];
  const binding = bindings.find((b) => `${b.installation_id}:${b.instance_id}` === bindingId) ?? bindings[0];
  const config = useQuery({
    queryKey: ['bh', service, 'local-manager-config', authAttempt, target?.id, consumer?.id,
      binding?.installation_id, binding?.instance_id, consumer?.generation],
    queryFn: () => fetchLocalModuleConfig(target!.id, consumer!.id, binding!.installation_id, binding!.instance_id, operatorToken),
    enabled: Boolean(showConfig && target && consumer && binding?.configuration_read),
    retry: false, refetchOnWindowFocus: false,
  });
  const mutation = useMutation({
    mutationKey: ['bh', service, 'local-manager-action', authAttempt],
    mutationFn: (p: Pending) => performLocalManagerAction(p.target, p.action, operatorToken),
    retry: false,
    onSettled: async () => {
      setPending(null); setDrained(false); setShowConfig(false);
      await query.refetch();
    },
  });
  const busy = mutation.isLoading || query.isFetching;
  const writable = Boolean(data?.writable && !query.isError && !busy);
  const confirmedAt = query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toLocaleString() : null;
  const selectTarget = (id: string) => {
    setTargetId(id); setReleaseId(''); setConsumerId(''); setBindingId('');
    setShowConfig(false); setPending(null); setDrained(false); mutation.reset();
  };
  const propose = (action: LocalManagerAction, label: string) => {
    if (!target || !writable) return;
    setDrained(false); mutation.reset(); setPending({ target: target.id, action, label });
  };
  const boundAction = (operation: 'enable' | 'disable' | 'unbind', b: LocalBinding, c: LocalConsumer) => {
    const r = releases.find((r) => r.id === b.installation_id);
    if (!r || c.generation === null || !safe(c)) return;
    propose({ operation, consumer: c.id, installation: r.id, revision: r.revision,
      instance: b.instance_id, generation: c.generation, confirmed: true },
    `${c.id} · ${b.module} · ${operation}`);
  };
  const historyLabel = (r: LocalRelease) => r.retired ? tr('已退役', 'Retired') :
    r.installed === true ? tr('已核实安装', 'Installed') :
      r.installed === false ? tr('安装不存在', 'Not installed') : tr('安装未核实', 'Installation unverified');
  return <div data-testid="bh-local-manager" className="space-y-4 text-sm">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-text-primary flex items-center gap-2 text-base font-semibold">
          <Blocks className="h-5 w-5" aria-hidden="true" /> {tr('模块管理', 'Module management')}
        </div>
        <p className="text-text-tertiary mt-1 text-xs">{tr('安装与消费分离 · 与文本端共用 Module Manager',
          'One Module Manager for Web and terminal clients · installations and consumers stay separate')}</p>
      </div>
      <Button size="sm" variant="outline" type="button" disabled={!target || busy}
        aria-label={tr('刷新管理状态', 'Refresh Manager')} onClick={() => { setPending(null); setShowConfig(false); void query.refetch(); }}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
    <div className="bg-surface-secondary flex flex-wrap gap-1 rounded-lg p-1" aria-label={tr('管理视图', 'Management views')}>
      {(['public', 'personal', 'consumer'] as View[]).map((v) =>
        <Button key={v} type="button" size="sm" variant={v === view ? 'default' : 'outline'}
          className="flex-1 whitespace-nowrap" aria-pressed={v === view} disabled={mutation.isLoading}
          onClick={() => { setView(v); selectTarget(''); }}>
          {v === 'public' ? tr('公共模块', 'Public') : v === 'personal' ? tr('个人模块', 'Personal') : tr('消费端', 'Consumers')}
        </Button>)}
    </div>
    {!target ? <div className="space-y-3">
      <p className="text-text-secondary text-xs">{tr('此范围没有配置本地 Manager。未配置不代表没有安装。',
        'No local Manager is configured for this scope. This does not mean no modules are installed.')}</p>
      {view === 'public' && <BioHarnessModuleManagerSettings />}
    </div> : <>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <BioHarnessSelect aria-label={tr('选择管理范围', 'Manager target')} value={target.id} disabled={mutation.isLoading}
          onChange={(e) => selectTarget(e.target.value)}>
          {targets.map((t) => <option value={t.id} key={t.id}>{t.id}</option>)}
        </BioHarnessSelect>
        <span className="text-text-tertiary flex items-center gap-1">
          <Shield className="h-3.5 w-3.5" />{target.writable ? tr('本地 operator', 'Local operator') : tr('只读', 'Read-only')}
        </span>
      </div>
      {query.isError && <p role="alert" className="text-text-destructive text-xs">{tr('Manager 状态不可核实；保留上次记录，不允许继续变更。',
        'Manager unavailable; last record is not proof of current state. Changes are disabled.')}
        {confirmedAt && <span> · {tr('上次成功读取', 'Last successful read')}: {confirmedAt}</span>}
      </p>}
      {query.isLoading && <Spinner className="h-4 w-4" />}
      {confirmedAt && !query.isError && <p className="text-text-tertiary text-xs">
        {tr('上次成功读取', 'Last successful read')}: {confirmedAt} · {tr('非自动实时监测', 'No live polling')}
      </p>}
      {data && <>
        {Object.keys(data.module_conflicts).length > 0 && <p className="text-text-destructive text-xs" role="alert">
          {tr('存在重复活动模块；由 Manager 拒绝冲突操作：', 'Conflicting active releases; Manager enforces uniqueness: ')}
          {Object.keys(data.module_conflicts).join(', ')}
        </p>}
        {view !== 'consumer' ? <>
          <div className="border-border-light flex items-center gap-2 rounded-lg border px-3 py-2">
            <Search className="text-text-tertiary h-4 w-4 shrink-0" aria-hidden="true" />
            <input className="text-text-primary min-w-0 flex-1 bg-transparent text-xs outline-none" type="search"
              aria-label={tr('搜索安装模块', 'Search installed modules')} placeholder={tr('搜索模块或版本', 'Search modules or versions')}
              value={search} onChange={(e) => { setSearch(e.target.value); setPending(null); }} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-text-secondary">{releases.filter((r) => !r.retired).length} {tr('活动发行', 'active releases')}</span>
            <label className="text-text-secondary flex items-center gap-2">
              <input type="checkbox" checked={showHistory} onChange={(e) => { setShowHistory(e.target.checked); setPending(null); }} />
              {tr('显示历史发行', 'Show retired releases')}
            </label>
          </div>
          <div className="border-border-light divide-border-light max-h-64 divide-y overflow-auto rounded-lg border">
            {items.map((r) => <button key={r.id} type="button" aria-pressed={r.id === release?.id}
              data-testid={`bh-local-release-${r.id}`} onClick={() => { setReleaseId(r.id); setPending(null); }}
              className={`hover:bg-surface-hover flex w-full items-center gap-3 px-3 py-2.5 text-left ${r.id === release?.id ? 'bg-surface-secondary' : ''}`}>
              <Blocks className="text-text-secondary h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="text-text-primary block break-words font-medium">{r.module}</span>
                <span className="text-text-tertiary block text-xs">v{r.version} · {historyLabel(r)}</span>
              </span>
              <ChevronRight className="text-text-tertiary h-4 w-4 shrink-0" />
            </button>)}
            {!items.length && <p className="text-text-tertiary p-3 text-xs">{tr('没有匹配的发行记录。', 'No matching releases.')}</p>}
          </div>
          {release && <section className="border-border-light space-y-3 rounded-lg border p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-text-primary break-words font-semibold">{release.module} <span className="text-text-tertiary font-normal">v{release.version}</span></p>
                <p className="text-text-secondary text-xs">{release.managed_locally ? tr('本地受管发行', 'Locally managed release') : tr('非本地管理或已退役', 'Not locally managed or retired')}</p>
              </div>
              <span className="text-text-secondary text-xs">{historyLabel(release)}</span>
            </div>
            <p className="text-text-secondary text-xs">{tr('已登记配置字段', 'Declared configuration fields')}: {release.configuration.length}</p>
            <details className="text-text-tertiary text-xs">
              <summary>{tr('发行详情', 'Release details')}</summary>
              <p className="break-all">{release.id}</p><p className="break-all">{release.revision}</p>
              {release.configuration.map((f) => <p key={f.name} className="break-all">{f.name} · {f.kind}{f.required ? ' *' : ''}</p>)}
            </details>
            {release.managed_locally && !release.retired && <Button type="button" size="sm" variant="outline"
              disabled={!writable} onClick={() => propose({ operation: 'uninstall', installation: release.id,
                revision: release.revision, confirmed: true }, `${release.module} · ${tr('逻辑卸载', 'Uninstall')}`)}>
              {tr('逻辑卸载', 'Uninstall')}
            </Button>}
          </section>}
        </> : <section className="space-y-3">
          <p className="text-text-tertiary text-xs">{tr('Consumer 是文本端或 Web 的技术身份，不是科研项目。绑定不等于工具已在线。',
            'A Consumer is a technical client identity, not a research project. Bindings are not live tool availability.')}</p>
          {data.consumers.length === 0 ? <p className="text-text-secondary text-xs">{tr('没有明确登记到此视图的消费端。', 'No consumers were configured for this view.')}</p> :
            <BioHarnessSelect block aria-label={tr('选择消费端', 'Select consumer')} value={consumer?.id ?? ''}
              disabled={mutation.isLoading} onChange={(e) => { setConsumerId(e.target.value); setBindingId(''); setShowConfig(false); setPending(null); }}>
              {data.consumers.map((c) => <option key={c.id} value={c.id}>{c.id} · {c.role}</option>)}
            </BioHarnessSelect>}
          {consumer && <div className="border-border-light space-y-3 rounded-lg border p-3">
            <div className="text-text-secondary flex items-center justify-between gap-2 text-xs">
              <span>{consumer.status === 'verified' ? tr('绑定已读取', 'Binding read') : tr('状态不可用', 'Unavailable')}</span>
              <span>{consumer.generation === null ? '—' : `Generation ${consumer.generation}`}</span>
            </div>
            {!safe(consumer) && <p role="alert" className="text-text-destructive text-xs">{tr('绑定、漂移或恢复状态异常，请先在 Manager 核对。',
              'Binding, drift or recovery state needs operator review.')}</p>}
            {consumer.bindings !== null && !bindings.length && <p className="text-text-tertiary text-xs">{tr('当前没有绑定。', 'No current bindings.')}</p>}
            {bindings.map((b) => <button key={`${b.installation_id}:${b.instance_id}`} type="button"
              aria-pressed={binding === b} onClick={() => { setBindingId(`${b.installation_id}:${b.instance_id}`); setShowConfig(false); setPending(null); }}
              className={`border-border-light hover:bg-surface-hover flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-xs ${binding === b ? 'bg-surface-secondary' : ''}`}>
              {b.enabled ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Unplug className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1 break-words font-medium">{b.module}</span>
              <span className="text-text-tertiary">{b.enabled ? tr('已启用', 'Enabled') : tr('未启用', 'Disabled')}</span>
            </button>)}
            {binding && <>
              <p className="text-text-secondary break-words text-xs">{binding.contributions.join(' · ')} · {binding.transport}</p>
              <details className="text-text-tertiary text-xs"><summary>{tr('声明的工具与实例', 'Declared tools & instance')}</summary>
                <p className="break-all">{binding.instance_id}</p><p className="break-words">{binding.tools.join(' · ')}</p>
              </details>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" type="button" variant="outline" disabled={!writable || !safe(consumer)}
                  onClick={() => boundAction(binding.enabled ? 'disable' : 'enable', binding, consumer)}>
                  {binding.enabled ? tr('停用', 'Disable') : tr('启用', 'Enable')}
                </Button>
                <Button size="sm" type="button" variant="outline" disabled={!writable || !safe(consumer)}
                  onClick={() => boundAction('unbind', binding, consumer)}>{tr('解除绑定', 'Unbind')}</Button>
                {binding.configuration_read && <Button size="sm" type="button" variant="outline"
                  onClick={() => setShowConfig(!showConfig)}>{tr('查看配置', 'View configuration')}</Button>}
              </div>
              {showConfig && <div className="bg-surface-secondary space-y-1 rounded-md p-3 text-xs">
                {config.isLoading && <Spinner className="h-4 w-4" />}
                {config.isError && <p role="alert">{tr('本地 MCP 配置不可核实。', 'Local MCP configuration unavailable.')}</p>}
                {config.data && <>
                  <p className="font-medium">{tr('已存储配置（非实时应用状态）', 'Stored configuration (not live application)')}: {config.data.state}</p>
                  {config.data.fields.map((f) => <div className="flex flex-wrap justify-between gap-1" key={f.name}>
                    <span className="break-all">{f.name} {f.required ? '*' : ''}</span>
                    <span className="text-text-tertiary">{f.configured ? tr('已设置', 'Set') : tr('未设置', 'Missing')}</span>
                  </div>)}
                </>}
              </div>}
            </>}
          </div>}
          <p className="text-text-tertiary text-xs">{tr('新增绑定与凭据由 operator 使用已有 bh-mod apply / secret-stdin 准备；不从浏览器改写绑定文件。',
            'New bindings and credentials use the existing owner bh-mod apply / secret-stdin commands; no browser-side binding file edits.')}</p>
        </section>}
        <p className="text-text-tertiary text-xs">
          {tr('安装、升级与批量配置请使用现有 owner CLI（bh-mod）。这些较长操作尚无持久操作回执，Web 不触发它们。',
            'Use the existing owner bh-mod CLI for installations, upgrades and configuration. Web does not launch long operations without a durable operation receipt.')}
        </p>
        {pending && <section className="border-border-light bg-surface-secondary space-y-3 rounded-lg border p-3" role="group"
          aria-label={tr('确认管理操作', 'Confirm management operation')}>
          <p className="text-text-primary break-all font-medium">{pending.label}</p>
          <p className="text-text-secondary text-xs">{tr('仅执行所选 Manager 操作。相关 Hub 及所有消费端需先由 operator 停止或排空；不会自动重启、重试或删除数据。',
            'Execute only the selected Manager operation. The operator must first drain/stop the relevant Hub and clients; no automatic restart, retry or data deletion.')}</p>
          <label className="text-text-secondary flex items-start gap-2 text-xs">
            <input type="checkbox" checked={drained} disabled={mutation.isLoading} onChange={(e) => setDrained(e.target.checked)} />
            {tr('我已核对相关消费端并完成必要的排空 / 停机。', 'I verified and drained/stopped relevant consumers as required.')}
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={mutation.isLoading} onClick={() => setPending(null)}>{tr('取消', 'Cancel')}</Button>
            <Button type="button" size="sm" disabled={!drained || !writable || mutation.isLoading} onClick={() => mutation.mutate(pending)}>
              {mutation.isLoading ? <Spinner className="h-4 w-4" /> : tr('执行', 'Execute')}
            </Button>
          </div>
        </section>}
        {mutation.isSuccess && <p role="status" className="text-text-secondary text-xs">{tr('Manager 已完成所选操作；实际 Hub 刷新和工具发现需独立核实。',
          'Manager completed the operation; verify actual Hub refresh and tool discovery independently.')}</p>}
        {mutation.isError && <p role="alert" className="text-text-destructive text-xs">{tr('操作未确认完成。请刷新并通过原 Manager 核对，不自动重试。',
          'Operation not confirmed complete. Refresh and reconcile with Manager; no automatic retry.')}</p>}
      </>}
    </>}
    <Button type="button" size="sm" variant="outline" onClick={() => openCapabilitiesView({ tab: 'modules' })}>
      {tr('查看实际科研模块与工具', 'View actual research modules and tools')}
    </Button>
  </div>;
}
