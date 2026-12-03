/**
 * Host-owned Manager module directory inside the adopted LibreChat Settings UI.
 *
 * Only Manager's installed/bound releases are shown. A Module's MCP and CLI
 * interfaces have independent verification states. Installation, toggling,
 * operator configuration and external MCP providers have different owners;
 * no browser mutation or parallel package registry is introduced here.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Puzzle, RefreshCw, Search } from 'lucide-react';
import { Button, Spinner } from '@librechat/client';
import {
  BioHarnessApiError,
  bhKeys,
  fetchManagedModuleCatalog,
  type ManagedModuleCatalogItem,
  type ManagedModuleCatalogResponse,
} from './bioharness';
import { useBhText } from './i18n';
import { useBioHarnessWorkspace } from './workspace';

type Filter = 'all' | 'enabled' | 'attention';

function isManagerUnconfigured(error: unknown): boolean {
  return error instanceof BioHarnessApiError && error.code === 'MANAGER_UNCONFIGURED';
}

function needsAttention(module: ManagedModuleCatalogItem): boolean {
  if (module.retired || module.installed === false || module.installed === null) return true;
  if (module.enabled !== true) return false;
  return module.mcp_status === 'partial_or_unavailable' ||
    module.mcp_status === 'unavailable' ||
    module.mcp_status === 'unknown' ||
    ['unavailable', 'not_bound', 'invalid_release', 'unknown'].includes(module.cli.status);
}

export function BioHarnessModuleManagerSettings() {
  const { tr } = useBhText();
  const { service, workspace, openCapabilitiesView } = useBioHarnessWorkspace();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [chosenInstallation, setChosenInstallation] = useState<string | null>(null);
  const query = useQuery<ManagedModuleCatalogResponse>({
    queryKey: bhKeys.managedCatalog(service ?? 'svc', workspace ?? ''),
    queryFn: () => fetchManagedModuleCatalog(workspace!),
    enabled: Boolean(service && workspace),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  if (!workspace) {
    return <p className="text-text-tertiary text-xs">{tr('请先选择工作区。', 'Select a workspace first.')}</p>;
  }

  const catalog = query.data;
  const all = catalog?.modules ?? [];
  const needle = search.trim().toLowerCase();
  const visible = all.filter((item) => {
    if (filter === 'enabled' && item.enabled !== true) return false;
    if (filter === 'attention' && !needsAttention(item)) return false;
    return [item.module, item.version, item.installation_id, ...item.contributions, ...item.mcp_tools]
      .some((value) => value.toLowerCase().includes(needle));
  });
  const selected = visible.find((item) => item.installation_id === chosenInstallation) ?? visible[0];
  const hasDrift = Boolean(catalog && (!catalog.hub_current || catalog.workspace.pending_recovery ||
    catalog.workspace.config_drift || catalog.workspace.binding_drift || catalog.workspace.user_changes_pending));

  return (
    <div data-testid="bh-settings-modules-panel" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="text-text-primary flex items-center gap-1.5 font-semibold">
            <Puzzle className="h-4 w-4" aria-hidden="true" />
            {tr('模块目录与管理', 'Module Directory & Management')}
          </div>
          <p className="text-text-secondary">
            {tr('来自 Module Manager 的当前工作区绑定；外部 MCP / Provider 不属于安装目录。',
              'Live Manager bindings for this workspace; external MCP/providers are not managed installations.')}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" onClick={() => query.refetch()}
            aria-label={tr('刷新模块目录', 'Refresh module directory')}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button type="button" size="sm" variant="outline"
            onClick={() => openCapabilitiesView({ tab: 'modules' })}>
            <ExternalLink className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {tr('专业模块工作台', 'Module Workbench')}
          </Button>
        </div>
      </div>
      {query.isLoading && !catalog ? (
        <div className="flex items-center gap-2 py-2">
          <Spinner className="h-3.5 w-3.5" />
          {tr('正在读取 Manager…', 'Reading Manager…')}
        </div>
      ) : query.isError && !catalog && isManagerUnconfigured(query.error) ? (
        <p data-testid="bh-module-manager-unconfigured" className="text-text-secondary">
          {tr('此工作区未配置 Module Manager（BIOHARNESS_WEB_MODULE_HUBS），没有受管安装目录可显示。已配置的 MCP 服务与 CLI 模块请在专业模块工作台查看。',
            'No Module Manager is configured for this workspace (BIOHARNESS_WEB_MODULE_HUBS), so there is no managed installation directory. See the Module Workbench for configured MCP servers and CLI modules.')}
        </p>
      ) : query.isError && !catalog ? (
        <p role="alert" className="text-text-destructive">
          {tr('Manager 状态无法核实，不能按空目录处理。请检查宿主服务后刷新。',
            'Manager is unavailable; this is not an empty catalog. Check the host and retry.')}
        </p>
      ) : catalog ? (
        <>
          <div className="border-border-light bg-surface-secondary/30 space-y-1 rounded-lg border p-2.5">
            <div className="text-text-primary font-medium">
              {tr('已登记发行', 'Recorded releases')}: {all.length} ·
              {' '}{tr('已启用', 'Enabled')}: {all.filter((item) => item.enabled === true).length}
              {' · '}Hub {catalog.hub_generation} / Manager {catalog.workspace.generation}
            </div>
            <p className="text-text-tertiary">
              {catalog.hub_current ? tr('Hub 与 Manager 同步', 'Hub and Manager synchronized') :
                tr('Hub 绑定世代不一致', 'Hub generation mismatch')}
              {' · '}CLI {catalog.cli_plan_status === 'verified' ?
                tr('绑定已核实', 'bindings verified') :
                tr('绑定未核实', 'bindings unverified')}
            </p>
          </div>
          {(hasDrift || catalog.cli_plan_status !== 'verified' || query.isError) && (
            <p role="alert" className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {tr('检测到管理状态、Hub 世代或 CLI 接口异常。保留已核实的模块记录，不将未核实调用误报为未安装。',
                'Manager, Hub, or CLI status needs attention. Keep known installations distinct from unverified execution.')}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <label className="border-border-light bg-surface-primary flex min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2">
              <Search className="text-text-tertiary h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">{tr('搜索模块', 'Search modules')}</span>
              <input type="search" aria-label={tr('搜索模块', 'Search modules')}
                value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder={tr('按名称、版本或工具搜索', 'Search name, version, tool')}
                className="text-text-primary min-w-0 flex-1 bg-transparent py-2 outline-none" />
            </label>
            {(['all', 'enabled', 'attention'] as const).map((value) => (
              <Button type="button" size="sm" variant={filter === value ? 'default' : 'outline'}
                key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                {value === 'all' ? tr('全部', 'All') :
                  value === 'enabled' ? tr('已启用', 'Enabled') : tr('需检查', 'Attention')}
              </Button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="text-text-tertiary py-3">
              {tr('没有符合筛选条件的受管发行记录。', 'No managed releases match the filters.')}
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
              <div className="max-h-64 space-y-1.5 overflow-auto" aria-label={tr('模块发行列表', 'Module releases')}>
                {visible.map((item) => (
                  <button key={item.installation_id} type="button"
                    data-testid={`bh-managed-module-${item.module}`}
                    aria-pressed={selected?.installation_id === item.installation_id}
                    onClick={() => setChosenInstallation(item.installation_id)}
                    className={`border-border-light w-full rounded-md border p-2 text-left hover:bg-surface-hover ${selected?.installation_id === item.installation_id ? 'bg-surface-secondary' : 'bg-surface-primary'}`}>
                    <span className="text-text-primary block truncate font-semibold">
                      {item.module}
                    </span>
                    <span className="text-text-tertiary block text-[11px]">{item.version}</span>
                    <span className={needsAttention(item) ? 'text-amber-700 dark:text-amber-300' : 'text-text-secondary'}>
                      {item.retired ? tr('已退役', 'Retired') :
                        item.installed === false ? tr('安装已缺失', 'Installation missing') :
                        item.installed === null ? tr('安装未核实', 'Installation unknown') :
                        item.enabled === true ? tr('已启用', 'Enabled') :
                        item.enabled === false ? tr('未启用', 'Disabled') :
                        tr('绑定未知', 'Binding unknown')}
                    </span>
                  </button>
                ))}
              </div>
              {selected && (
                <section data-testid="bh-module-manager-detail"
                  className="border-border-light bg-surface-primary min-w-0 space-y-2 rounded-md border p-3">
                  <div className="text-text-primary font-semibold">{selected.module} · {selected.version}</div>
                  <p className="text-text-tertiary break-all text-[11px]">
                    {tr('发行', 'Release')}: {selected.installation_id}
                    {' · '}{tr('源码版本', 'Revision')}: {selected.revision.slice(0, 12)}
                  </p>
                  <p className="text-text-secondary">
                    {tr('贡献', 'Contributions')}: {selected.contributions.join(' · ') ||
                      tr('未发布', 'Not published')}
                  </p>
                  <div>
                    <div className="text-text-primary font-medium">
                      MCP · {selected.mcp_status}
                    </div>
                    {selected.mcp_unavailable && (
                      <p className="text-text-secondary break-words" data-testid="bh-module-mcp-unavailable">
                        {selected.mcp_unavailable.code}: {selected.mcp_unavailable.reason}
                      </p>
                    )}
                    {selected.mcp_status === 'requires_execution_context' && (
                      <p className="text-text-tertiary">
                        {tr('工具仅在指定研究目录的会话中列出', 'Tools are listed only with a research directory context')}
                      </p>
                    )}
                    <p className="text-text-tertiary">
                      {tr('已发现', 'Observed')} {selected.mcp_observed_tools.length}/{selected.mcp_tools.length}
                      {' · '}{tr('工具名称由 Hub 提供', 'Tools reported by Hub')}
                    </p>
                    {selected.mcp_tools.length > 0 && (
                      <p className="text-text-secondary break-words">
                        {selected.mcp_tools.map((tool) =>
                          selected.mcp_observed_tools.includes(tool) ? tool : `${tool} (unverified)`
                        ).join(' · ')}
                      </p>
                    )}
                  </div>
                  <div>
                    <div className="text-text-primary font-medium">
                      CLI · {selected.cli.status}
                    </div>
                    {selected.cli.actions.length > 0 && (
                      <p className="text-text-tertiary">
                        {selected.cli.actions.join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="border-border-light border-t pt-2">
                    <div className="text-text-primary font-medium">
                      {tr('模块配置与生命周期', 'Configuration & Lifecycle')}
                    </div>
                    <p className="text-text-tertiary mt-1">
                      {tr('由可信宿主 operator 管理。当前 Manager 只提供状态和 CLI 绑定查询，尚未发布配置字段及安全的写入接口；Web 不会猜测参数或直接修改凭据。',
                        'Host operator controlled. The current Manager publishes status and CLI binding reads, but no editable configuration schema or safe mutation endpoint. Web cannot infer settings or change credentials.')}
                    </p>
                    {selected.actually_used === true && (
                      <p className="text-text-secondary mt-1">
                        {tr('当前绑定世代中观察到 MCP 成功调用', 'Successful MCP calls in this binding generation')}:
                        {' '}{selected.use_count ?? 0}
                      </p>
                    )}
                    {selected.actually_used === null && (
                      <p className="text-text-tertiary mt-1">
                        {tr('独立 CLI / Advisor 使用次数未知', 'Independent CLI / Advisor usage is unknown')}
                      </p>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
