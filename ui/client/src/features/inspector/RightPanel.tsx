/**
 * Right 4-tab Inspector Panel:
 * 1. 研究实况 (Muse-style Cell inspector or Pure-Display Category inspector)
 * 2. 项目文件 (Honest read boundary without exposing unapproved host paths)
 * 3. 调用工具 (Live W1 Modules Hub catalogue read)
 * 4. 算力设备 (Manual local device labels, explicitly non-telemetry)
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Cpu, FolderOpen, Plus, RefreshCw, Trash2, Wrench } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '~/components/ui/primitives';
import type { DisplayCategory, ProjectDisplayState } from '~/lib/categories';
import type { CellManifest } from '~/lib/projects';
import {
  classifyOwnerError,
  fetchHubCatalogue,
  readLocalDeviceLabels,
  saveLocalDeviceLabels,
  toolSummaries,
  type DeviceLabel,
} from '~/lib/resourcePanel';
import CellPanel, { CategoryInspector } from './CellPanel';

export interface RightPanelProps {
  workspaceName: string | null;
  projectRoot: string | null;
  cells: CellManifest[];
  activeCell: CellManifest | null;
  selectedCategory: DisplayCategory | null;
  display: ProjectDisplayState;
  onRenameCategory: (cat: DisplayCategory) => void;
  onAddSubcategory: (parentId: string) => void;
  onDissolveCategory: (catId: string) => void;
  onUnassignCell: (cellId: string) => void;
  onSelectCell: (cellId: string) => void;
  onCreateChildCell?: (parentCell: CellManifest) => void;
  onMutated?: () => void;
}

export default function RightPanel({
  workspaceName,
  projectRoot,
  cells,
  activeCell,
  selectedCategory,
  display,
  onRenameCategory,
  onAddSubcategory,
  onDissolveCategory,
  onUnassignCell,
  onSelectCell,
  onCreateChildCell,
  onMutated,
}: RightPanelProps) {
  const [tab, setTab] = useState<'live' | 'files' | 'tools' | 'devices'>('live');
  const [devices, setDevices] = useState<DeviceLabel[]>(() => readLocalDeviceLabels());
  const [newDevName, setNewDevName] = useState('');
  const [newDevNote, setNewDevNote] = useState('');

  const hubCatalogQuery = useQuery({
    queryKey: ['bh-hub-catalog', workspaceName],
    queryFn: () => fetchHubCatalogue(workspaceName!),
    enabled: Boolean(workspaceName) && tab === 'tools',
  });

  const tools = toolSummaries(hubCatalogQuery.data?.data?.pages);

  function addDevice(e: React.FormEvent) {
    e.preventDefault();
    const name = newDevName.trim();
    if (!name) return;
    const next: DeviceLabel[] = [
      ...devices,
      {
        id: `dev-${Date.now()}`,
        name,
        role: 'compute',
        cpu: '',
        gpu: '',
        memory: '',
        note: newDevNote.trim(),
      },
    ];
    setDevices(next);
    saveLocalDeviceLabels(next);
    setNewDevName('');
    setNewDevNote('');
  }

  function removeDevice(id: string) {
    const next = devices.filter((d) => d.id !== id);
    setDevices(next);
    saveLocalDeviceLabels(next);
  }

  return (
    <aside
      data-testid="bh-right-panel"
      className="flex h-full flex-col overflow-hidden border-l border-[var(--bh-border)] bg-[var(--bh-bg-app)]"
    >
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as 'live' | 'files' | 'tools' | 'devices')}
        className="flex h-full flex-col overflow-hidden"
      >
        <TabsList className="grid-cols-4">
          <TabsTrigger value="live">研究实况</TabsTrigger>
          <TabsTrigger value="files">项目文件</TabsTrigger>
          <TabsTrigger value="tools">调用工具</TabsTrigger>
          <TabsTrigger value="devices">算力设备</TabsTrigger>
        </TabsList>

        <TabsContent value="live" className="min-h-0 flex-1 overflow-y-auto p-3">
          {selectedCategory ? (
            <CategoryInspector
              category={selectedCategory}
              display={display}
              cells={cells}
              onRename={() => onRenameCategory(selectedCategory)}
              onAddSubcategory={
                selectedCategory.parent_category_id === null
                  ? () => onAddSubcategory(selectedCategory.category_id)
                  : undefined
              }
              onDissolve={() => onDissolveCategory(selectedCategory.category_id)}
              onUnassign={onUnassignCell}
              onSelectCell={onSelectCell}
            />
          ) : projectRoot && activeCell ? (
            <CellPanel
              root={projectRoot}
              cell={activeCell}
              onCreateChildCell={onCreateChildCell}
              onMutated={onMutated}
            />
          ) : (
            <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-4 text-[13px] text-[var(--bh-text-secondary)]">
              在左侧选择科研项目与研究分支后，此处展示长期分支目标、最新交接、记录引用与所有者原始警告。
            </div>
          )}
        </TabsContent>

        <TabsContent value="files" className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
                <FolderOpen className="h-3.5 w-3.5" /> 项目文件目录
              </span>
              <Badge tone="muted">D-9 边界</Badge>
            </div>
            <p className="text-[12.5px] leading-relaxed text-[var(--bh-text-secondary)]">
              真实磁盘目录与科研树独立解耦。普通会话遵循 D-9 策略不展示宿主机绝对路径；绑定工作区目录浏览与证据预览抽屉将在切片 3 接通。
            </p>
            {activeCell && (
              <div className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5 text-[12.5px]">
                <div className="font-medium text-[var(--bh-text-primary)]">当前分支记录引用</div>
                <div className="mt-1 text-[var(--bh-text-muted)]">
                  共 {activeCell.record_refs?.length ?? 0} 条带 SHA-256 锚点的记录（可在「研究实况」中逐条核验阅读）。
                </div>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="tools" className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
                <Wrench className="h-3.5 w-3.5" /> Hub 公开工具目录
              </span>
              <Badge tone="muted">{tools.length} 项</Badge>
            </div>

            {!workspaceName && (
              <div
                data-testid="bh-hub-unconfigured"
                className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5 text-[12.5px] text-[var(--bh-text-muted)]"
              >
                工具模块中心（Hub）当前未配置或未开放；后续开放生产接口后将自动展示。
              </div>
            )}
            {workspaceName && hubCatalogQuery.isLoading && (
              <div className="flex items-center gap-2 text-[12.5px] text-[var(--bh-text-muted)]">
                <Spinner className="h-3.5 w-3.5" /> 正在查询 Hub tools/list…
              </div>
            )}
            {workspaceName && hubCatalogQuery.isError && (
              classifyOwnerError(hubCatalogQuery.error) === 'unconfigured' ? (
                <div
                  data-testid="bh-hub-unconfigured"
                  className="space-y-2 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5 text-[12.5px] text-[var(--bh-text-secondary)]"
                >
                  <p>工具模块中心（Hub）当前未配置或尚未开放生产接口，暂不展示猜测列表。</p>
                  <Button size="sm" variant="outline" onClick={() => void hubCatalogQuery.refetch()}>
                    <RefreshCw className="h-3 w-3" /> 重新检测
                  </Button>
                </div>
              ) : (
                <div
                  role="alert"
                  data-testid="bh-hub-error"
                  className="space-y-2 rounded-[6px] bg-[var(--bh-amber-soft)] p-2.5 text-[12.5px] text-[var(--bh-amber)]"
                >
                  <p>Modules Hub 目录查询异常（服务不可达或返回错误，未缓存猜测列表）。</p>
                  <Button size="sm" variant="outline" onClick={() => void hubCatalogQuery.refetch()}>
                    <RefreshCw className="h-3 w-3" /> 重试
                  </Button>
                </div>
              )
            )}
            {tools.length > 0 && (
              <div className="space-y-2">
                {tools.map((tool) => (
                  <div
                    key={tool.name}
                    className="rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-elevated)] p-2.5"
                  >
                    <div className="font-mono text-[12.5px] font-semibold text-[var(--bh-text-primary)]">
                      {tool.name}
                    </div>
                    {tool.description && (
                      <p className="mt-0.5 text-[12px] text-[var(--bh-text-secondary)]">
                        {tool.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="devices" className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="space-y-3">
            <div className="rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--bh-text-secondary)]">
                  <Cpu className="h-3.5 w-3.5" /> 本地设备登记（纯备忘）
                </span>
                <Badge tone="muted">非实时遥测</Badge>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--bh-text-muted)]">
                仅保存在浏览器本地，用于科研人员记录常用算力节点角色；不代表实时 CPU/GPU 遥测或连接凭据。
              </p>
              <form onSubmit={addDevice} className="mt-3 space-y-2">
                <Input
                  value={newDevName}
                  onChange={(e) => setNewDevName(e.target.value)}
                  placeholder="节点名称（例如：GPU 算力节点）"
                />
                <Input
                  value={newDevNote}
                  onChange={(e) => setNewDevNote(e.target.value)}
                  placeholder="用途说明（可选）"
                />
                <Button type="submit" size="sm" variant="primary" className="w-full">
                  <Plus className="h-3.5 w-3.5" /> 添加登记
                </Button>
              </form>
            </div>

            {devices.map((dev) => (
              <div
                key={dev.id}
                className="flex items-start justify-between gap-2 rounded-[8px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold">{dev.name}</div>
                  {dev.note && (
                    <div className="mt-0.5 text-[12.5px] text-[var(--bh-text-secondary)]">
                      {dev.note}
                    </div>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`移除 ${dev.name}`}
                  onClick={() => removeDevice(dev.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </aside>
  );
}
