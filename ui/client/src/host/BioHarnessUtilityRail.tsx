/** Collapsible research resource rail within the adopted LibreChat Root pane.
 * A local device label is never proof of connectivity or live resources.
 * Module listings come from Hub's existing public BFF read; no tool dispatch.
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useMediaQuery } from '@librechat/client';
import {
  Activity, BookOpenText, ChevronRight, CircleHelp,
  Cpu, Database, HardDrive, Laptop2, PanelRightClose, PanelRightOpen,
  Plus, Server, Settings2, Trash2, Wrench, X,
} from 'lucide-react';
import { useBioHarnessWorkspace } from './workspace';
import {
  fetchHubCatalogue, knowledgeTool, readLocalDeviceLabels, saveLocalDeviceLabels,
  toolSummaries, type DeviceLabel, type ResourceTab, type ToolSummary,
} from './resourcePanel';

const TABS: Array<{ id: ResourceTab; name: string; icon: typeof Server }> = [
  { id: 'devices', name: '设备', icon: Server },
  { id: 'tools', name: '工具', icon: Wrench },
  { id: 'knowledge', name: '知识', icon: BookOpenText },
];

const ROLES: Record<DeviceLabel['role'], string> = {
  compute: '计算节点',
  storage: '存储节点',
  management: '管理节点',
  other: '其他设备',
};

const BLANK_DEVICE: Omit<DeviceLabel, 'id'> = {
  name: '', role: 'compute', cpu: '', gpu: '', memory: '', note: '',
};

function MiniLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-text-tertiary text-[10px] font-semibold tracking-widest">{children}</span>;
}

function DeviceView() {
  const [devices, setDevices] = useState<DeviceLabel[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Omit<DeviceLabel, 'id'>>(BLANK_DEVICE);
  const [saveProblem, setSaveProblem] = useState(false);
  useEffect(() => { setDevices(readLocalDeviceLabels()); }, []);

  const register = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    const entry: DeviceLabel = {
      ...draft, id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: draft.name.trim().slice(0, 80),
    };
    const next = [...devices, entry];
    if (!saveLocalDeviceLabels(next)) { setSaveProblem(true); return; }
    setDevices(next);
    setSelected(entry.id);
    setAdding(false);
    setDraft(BLANK_DEVICE);
    setSaveProblem(false);
  };

  const remove = (id: string) => {
    const next = devices.filter((entry) => entry.id !== id);
    if (!saveLocalDeviceLabels(next)) { setSaveProblem(true); return; }
    setDevices(next);
    setSelected(null);
  };

  const active = devices.find((entry) => entry.id === selected) ?? null;

  return (
    <div className="space-y-4" data-testid="bh-device-registry">
      <div className="flex items-center justify-between gap-2">
        <MiniLabel>设备档案</MiniLabel>
        <button
          type="button"
          data-testid="bh-device-add"
          className="text-text-secondary hover:text-text-primary flex items-center gap-1 text-[11px]"
          onClick={() => { setAdding((value) => !value); setSelected(null); }}
        >
          {adding ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {adding ? '取消' : '登记设备'}
        </button>
      </div>
      <p className="text-text-tertiary text-xs leading-relaxed">
        这里只登记设备名称与资源说明，保存在当前浏览器。不连接 SSH，也不代表实时资源监控。
      </p>

      {adding && (
        <form onSubmit={register} className="border-border-light bg-surface-primary space-y-3 rounded-xl border p-3" data-testid="bh-device-form">
          <label className="block space-y-1">
            <span className="text-text-secondary text-xs">设备名称</span>
            <input required maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="例如：计算节点 A" className="border-border-light bg-surface-canvas text-text-primary w-full rounded-lg border px-3 py-2 text-xs" />
          </label>
          <label className="block space-y-1">
            <span className="text-text-secondary text-xs">类型</span>
            <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as DeviceLabel['role'] })}
              className="border-border-light bg-surface-canvas text-text-primary w-full rounded-lg border px-3 py-2 text-xs">
              {Object.entries(ROLES).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
            </select>
          </label>
          {(['cpu', 'gpu', 'memory'] as const).map((field) => (
            <label key={field} className="block space-y-1">
              <span className="text-text-secondary text-xs">{field === 'memory' ? '内存' : field.toUpperCase()}（登记值）</span>
              <input maxLength={100} value={draft[field]}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                placeholder={field === 'gpu' ? '例如：NVIDIA GPU（可留空）' : '可留空'}
                className="border-border-light bg-surface-canvas text-text-primary w-full rounded-lg border px-3 py-2 text-xs" />
            </label>
          ))}
          <label className="block space-y-1">
            <span className="text-text-secondary text-xs">用途 / 备注</span>
            <textarea rows={2} maxLength={320} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              className="border-border-light bg-surface-canvas text-text-primary w-full resize-y rounded-lg border px-3 py-2 text-xs" />
          </label>
          <button type="submit" className="w-full rounded-lg bg-slate-900 py-2.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900">保存设备信息</button>
        </form>
      )}

      {saveProblem && <p role="alert" className="text-amber-700 text-xs">浏览器无法保存设备信息，请检查站点存储权限。</p>}
      {devices.length === 0 && !adding && (
        <div className="border-border-light bg-surface-primary rounded-xl border px-4 py-6 text-center">
          <HardDrive className="text-text-tertiary mx-auto h-6 w-6" strokeWidth={1.5} />
          <p className="text-text-primary mt-2 text-xs font-medium">尚无已登记设备</p>
          <p className="text-text-tertiary mt-1 text-[11px]">点击上方“登记设备”建立一份本地档案。</p>
        </div>
      )}
      <div className="space-y-2">
        {devices.map((entry) => (
          <button
            type="button"
            key={entry.id}
            data-testid={`bh-device-${entry.id}`}
            aria-expanded={selected === entry.id}
            onClick={() => setSelected(selected === entry.id ? null : entry.id)}
            className="border-border-light bg-surface-primary hover:bg-surface-hover flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors"
          >
            <span className="text-text-secondary flex h-9 w-9 items-center justify-center rounded-lg bg-slate-500/10">
              {entry.role === 'compute' ? <Cpu className="h-4 w-4" /> :
                entry.role === 'storage' ? <Database className="h-4 w-4" /> :
                entry.role === 'management' ? <Laptop2 className="h-4 w-4" /> : <Server className="h-4 w-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-text-primary block truncate text-xs font-medium">{entry.name}</span>
              <span className="text-text-tertiary text-[11px]">{ROLES[entry.role]} · 手动登记</span>
            </span>
            <ChevronRight className={selected === entry.id ? 'text-text-tertiary h-4 w-4 rotate-90' : 'text-text-tertiary h-4 w-4'} />
          </button>
        ))}
      </div>
      {active && (
        <section className="border-border-light bg-surface-primary space-y-3 rounded-xl border p-4" data-testid="bh-device-detail">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-text-primary truncate text-sm font-semibold">{active.name}</h3>
            <button type="button" onClick={() => remove(active.id)} aria-label="删除本地设备档案"
              className="text-text-tertiary hover:text-red-500 rounded-lg p-1"><Trash2 className="h-4 w-4" /></button>
          </div>
          {([
            ['设备类型', ROLES[active.role]],
            ['CPU', active.cpu],
            ['GPU', active.gpu],
            ['内存', active.memory],
            ['用途', active.note],
          ] as const).map(([field, value]) => (
            <div key={field} className="flex flex-col gap-1 border-b border-border-light pb-2 last:border-0 last:pb-0">
              <MiniLabel>{field}</MiniLabel>
              <span className="text-text-primary break-words text-xs">{value || '未登记'}</span>
            </div>
          ))}
          <div className="text-text-tertiary flex items-start gap-1.5 text-[11px] leading-relaxed">
            <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            实时 CPU / GPU / 内存占用尚无受信设备资源读取接口，不能据此判断在线状态。
          </div>
        </section>
      )}
    </div>
  );
}

function ToolView({ workspace, knowledgeOnly = false }: { workspace: string | null; knowledgeOnly?: boolean }) {
  const query = useQuery({
    queryKey: ['bh', 'hub', 'catalogue', workspace],
    queryFn: () => fetchHubCatalogue(workspace!),
    enabled: Boolean(workspace),
    staleTime: 30_000,
    retry: false,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const names = useMemo(
    () => toolSummaries(query.data?.data.pages).filter((tool) => knowledgeOnly ? knowledgeTool(tool.name) : true),
    [query.data, knowledgeOnly],
  );

  if (!workspace) return <p className="text-text-tertiary text-xs">未选择工作区，无法查询 Modules Hub。</p>;
  return (
    <section className="space-y-3" data-testid={knowledgeOnly ? 'bh-knowledge-tools' : 'bh-module-tools'}>
      <div className="flex items-center justify-between">
        <MiniLabel>{knowledgeOnly ? '知识能力' : 'Modules Hub 工具目录'}</MiniLabel>
        <span className="text-text-tertiary text-[11px]">{query.data ? `${names.length} 项` : '—'}</span>
      </div>
      <p className="text-text-tertiary text-xs leading-relaxed">
        目录来自 Hub 公共接口。已列出不代表安装、当前可调用或已实际执行。
      </p>
      {query.isFetching && <p role="status" className="text-text-tertiary text-xs">正在检查 Hub 工具目录…</p>}
      {query.isError && (
        <div role="status" className="border-border-light bg-surface-primary rounded-xl border px-3 py-4">
          <Activity className="text-text-tertiary h-4 w-4" />
          <p className="text-text-primary mt-2 text-xs">工作区 Hub 未接通或目录不可读取</p>
          <p className="text-text-tertiary mt-1 text-[11px]">请由 Modules owner 配置公开接口，Web 不推测工具状态。</p>
        </div>
      )}
      {query.data && names.length === 0 && (
        <p className="text-text-tertiary rounded-xl border border-border-light p-3 text-xs">
          {knowledgeOnly ? '当前公开目录没有 Knowledge / Memory 工具。' : '当前公开目录没有工具。'}
        </p>
      )}
      <div className="space-y-2">
        {names.map((tool: ToolSummary) => (
          <div key={tool.name} className="border-border-light bg-surface-primary overflow-hidden rounded-xl border">
            <button
              type="button"
              onClick={() => setSelected(selected === tool.name ? null : tool.name)}
              aria-expanded={selected === tool.name}
              className="text-text-primary flex w-full items-center gap-2.5 px-3 py-3 text-left text-xs"
            >
              <Wrench className="text-text-tertiary h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate font-medium" title={tool.name}>{tool.name}</span>
              <ChevronRight className={selected === tool.name ? 'text-text-tertiary h-4 w-4 rotate-90' : 'text-text-tertiary h-4 w-4'} />
            </button>
            {selected === tool.name && (
              <div className="text-text-secondary border-t border-border-light px-3 py-3 text-xs leading-relaxed">
                <p className="whitespace-pre-wrap break-words">{tool.description || '没有公开描述。'}</p>
                <p className="text-text-tertiary mt-2 text-[11px]">输入字段：{tool.fields.join('、') || '未提供'}</p>
                <p className="text-text-tertiary mt-2 text-[11px]">仅查看目录 · 执行由独立 Runner 负责</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

const BioHarnessUtilityRail = memo(function BioHarnessUtilityRail() {
  const { workspace } = useBioHarnessWorkspace();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [opened, setOpened] = useState(false);
  const [tab, setTab] = useState<ResourceTab>('devices');

  useEffect(() => {
    if (pathname.startsWith('/p/')) setOpened(false);
  }, [pathname]);

  const openTab = (next: ResourceTab) => {
    setTab(next);
    setOpened(true);
  };

  const panel = (
    <>
      <div className="border-border-light flex shrink-0 items-center justify-between border-b px-4 py-4">
        <div className="flex items-center gap-2">
          <Settings2 className="text-text-tertiary h-4 w-4" />
          <span className="text-text-primary text-sm font-semibold">资源与工具</span>
        </div>
        <button type="button" aria-label="收起右边栏" onClick={() => setOpened(false)}
          data-testid="bh-right-collapse" className="text-text-secondary hover:bg-surface-hover rounded-lg p-1.5">
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>
      <div className="flex shrink-0 gap-1 border-b border-border-light px-3 py-2.5">
        {TABS.map(({ id, name, icon: Icon }) => (
          <button
            key={id} type="button" data-testid={`bh-right-tab-${id}`}
            aria-selected={tab === id} role="tab"
            onClick={() => setTab(id)}
            className={[
              'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-medium',
              tab === id ? 'bg-surface-hover text-text-primary' : 'text-text-tertiary hover:text-text-primary hover:bg-surface-hover',
            ].join(' ')}
          >
            <Icon className="h-3.5 w-3.5" /> {name}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5" role="tabpanel">
        {tab === 'devices' && <DeviceView />}
        {tab === 'tools' && <ToolView workspace={workspace} />}
        {tab === 'knowledge' && (
          <div className="space-y-5">
            <ToolView workspace={workspace} knowledgeOnly />
            <button type="button" onClick={() => { navigate('/knowledge'); setOpened(false); }}
              className="text-text-primary border-border-light hover:bg-surface-hover flex w-full items-center justify-between rounded-xl border px-3 py-3 text-xs">
              打开知识库页面 <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
      <div className="text-text-tertiary border-t border-border-light px-4 py-3 text-[10px]">
        Web 只呈现元数据，不替代设备管理和科研模块。
      </div>
    </>
  );

  return desktop ? (
      <aside
        data-testid="bh-right-rail"
        aria-label="科研资源侧栏"
        className="border-border-light bg-surface-sidebar hidden h-full shrink-0 border-s lg:flex lg:flex-col"
        style={{ width: opened ? 324 : 54, transition: 'width 180ms ease' }}
      >
        {opened ? panel : (
          <div className="flex h-full flex-col items-center gap-3 py-4">
            <button type="button" data-testid="bh-right-expand" aria-label="展开右边栏"
              onClick={() => setOpened(true)} className="text-text-secondary hover:bg-surface-hover rounded-lg p-2">
              <PanelRightOpen className="h-[18px] w-[18px]" />
            </button>
            <span className="border-border-light h-px w-6 border-t" aria-hidden="true" />
            {TABS.map(({ id, name, icon: Icon }) => (
              <button key={id} type="button" aria-label={name} title={name}
                data-testid={`bh-right-icon-${id}`} onClick={() => openTab(id)}
                className={`rounded-lg p-2.5 transition-colors ${tab === id ? 'bg-surface-hover text-text-primary' : 'text-text-tertiary hover:bg-surface-hover hover:text-text-primary'}`}>
                <Icon className="h-[18px] w-[18px]" />
              </button>
            ))}
          </div>
        )}
      </aside>
  ) : (
      <div>
        <button
          type="button"
          data-testid="bh-mobile-resources-open"
          aria-label="查看设备与科研工具"
          onClick={() => setOpened(true)}
          className="bg-surface-primary border-border-light text-text-primary absolute bottom-5 right-4 z-30 flex h-11 w-11 items-center justify-center rounded-full border shadow-lg"
        >
          <Wrench className="h-5 w-5" />
        </button>
        {opened && (
          <div className="absolute inset-0 z-40" data-testid="bh-mobile-resources">
            <button type="button" className="absolute inset-0 w-full bg-slate-900/35" aria-label="关闭资源面板" onClick={() => setOpened(false)} />
            <aside aria-label="科研资源面板" className="bg-surface-sidebar absolute inset-y-0 right-0 flex w-[min(88vw,350px)] flex-col shadow-2xl">
              {panel}
            </aside>
          </div>
        )}
      </div>
  );
});

export default BioHarnessUtilityRail;
