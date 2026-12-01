/** Bounded same-host directory selection; the existing LibreChat sidebar owns navigation. */
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { connectProjectDirectory, fetchProjectCandidates, fetchProjectRoots, type ProjectDirectoryResult } from './bioharness';
import BioHarnessSelect from './BioHarnessSelect';
import { useBhText } from './i18n';

export default function BioHarnessProjectDirectoryPicker({
  service, onConnected,
}: {
  service: string | null;
  onConnected: (workspaceId: string) => void;
}) {
  const { tr } = useBhText();
  const queryClient = useQueryClient();
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [selectedRootId, setSelectedRootId] = useState('');
  const [selectedDirectoryName, setSelectedDirectoryName] = useState('');
  const [newDirectoryName, setNewDirectoryName] = useState('');
  const [lastConnection, setLastConnection] = useState<ProjectDirectoryResult | null>(null);
  const rootQuery = useQuery({
    queryKey: ['bh', service ?? 'svc', 'directory-roots'],
    queryFn: fetchProjectRoots,
    enabled: Boolean(service && directoryOpen),
    refetchOnWindowFocus: false,
  });
  const availableRoots = rootQuery.data?.roots ?? [];
  const effectiveRoot = availableRoots.find((item) => item.id === selectedRootId) ??
    availableRoots.find((item) => item.status === 'available');
  const activeRootId = effectiveRoot?.id ?? '';
  const candidateQuery = useQuery({
    queryKey: ['bh', service ?? 'svc', 'directory-candidates', activeRootId],
    queryFn: () => fetchProjectCandidates(activeRootId),
    enabled: Boolean(directoryOpen && activeRootId && effectiveRoot?.status === 'available'),
    refetchOnWindowFocus: false,
  });
  const candidates = candidateQuery.data?.candidates ?? [];
  const existingSelection = candidates.find((item) => item.name === selectedDirectoryName) ??
    candidates.find((item) => !item.connected);
  const importMutation = useMutation({
    mutationFn: (value: { action: 'import' | 'create'; rootId: string; name: string }) =>
      connectProjectDirectory(value.action, value.rootId, value.name),
    onMutate: () => setLastConnection(null),
    onSuccess: async (result) => {
      setLastConnection(result);
      await queryClient.invalidateQueries({ queryKey: ['bh', service ?? 'svc', 'directory-candidates'] });
    },
  });
  return (
        <div className="shrink-0 px-3 py-1" data-testid="bh-project-directory-control">
          <button
            type="button"
            className="text-text-secondary hover:text-text-primary rounded-md px-2 py-1 text-[12px] hover:bg-black/5"
            aria-expanded={directoryOpen}
            aria-controls="bh-project-directory-panel"
            data-testid="bh-project-directory-toggle"
            onClick={() => setDirectoryOpen((shown) => !shown)}
          >
            {directoryOpen ? tr('收起目录选择', 'Close directory picker') : tr('导入或新建项目目录', 'Connect a project folder')}
          </button>
          {directoryOpen && (
            <div id="bh-project-directory-panel" className="bg-surface-primary mt-1 space-y-2 rounded-lg border border-black/10 p-2 text-[12px]">
              <p className="text-text-tertiary">{tr('仅列出管理员批准的本机目录；不会移动已有文件。', 'Only approved local folders; existing files stay in place.')}</p>
              {rootQuery.isLoading && <p>{tr('正在读取批准的目录…', 'Loading approved folders…')}</p>}
              {rootQuery.isError && <p role="alert">{tr('无法获取允许的目录范围。', 'Approved folders unavailable.')}</p>}
              {availableRoots.length === 0 && !rootQuery.isLoading && !rootQuery.isError && (
                <p>{tr('未配置可导入的目录范围。', 'No import parents are configured.')}</p>
              )}
              {availableRoots.length > 0 && (
                <>
                  <label className="block">
                    {tr('选择目录范围', 'Approved parent')}
                    <BioHarnessSelect
                      className="mt-1 w-full"
                      aria-label={tr('选择目录范围', 'Approved parent')}
                      value={activeRootId}
                      onChange={(event) => {
                        setSelectedRootId(event.target.value);
                        setSelectedDirectoryName('');
                        setLastConnection(null);
                      }}
                    >
                      {availableRoots.map((root) => (
                        <option key={root.id} value={root.id}>
                          {root.id}{root.status !== 'available' ? tr('（不可用）', ' (unavailable)') : ''}
                        </option>
                      ))}
                    </BioHarnessSelect>
                  </label>
                  {effectiveRoot?.status === 'available' ? (
                    <>
                      <label className="block">
                        {tr('已有项目目录', 'Existing project directory')}
                        <BioHarnessSelect
                          className="mt-1 w-full"
                          aria-label={tr('已有项目目录', 'Existing project directory')}
                          value={existingSelection?.name ?? ''}
                          onChange={(event) => setSelectedDirectoryName(event.target.value)}
                        >
                          {candidates.length === 0 && <option value="">{tr('没有可选目录', 'No folders found')}</option>}
                          {candidates.map((item) => (
                            <option key={item.name} value={item.name}>
                              {item.name}{item.connected ? tr('（已接入）', ' (connected)') : ''}
                            </option>
                          ))}
                        </BioHarnessSelect>
                      </label>
                      {candidateQuery.isError && <p role="alert">{tr('无法读取目录列表。', 'Folder listing unavailable.')}</p>}
                      <button
                        type="button"
                        data-testid="bh-import-existing-directory"
                        className="text-text-primary rounded-md border border-black/15 px-2 py-1 hover:bg-black/5 disabled:opacity-50"
                        disabled={!activeRootId || !existingSelection || importMutation.isLoading || candidateQuery.isLoading || candidateQuery.isError}
                        onClick={() => importMutation.mutate({
                          action: 'import', rootId: activeRootId, name: existingSelection!.name,
                        })}
                      >
                        {tr('导入已有目录', 'Connect existing folder')}
                      </button>
                      <label className="block">
                        {tr('新建空项目目录', 'New empty project folder')}
                        <input
                          type="text"
                          className="bg-surface-primary text-text-primary mt-1 w-full rounded-md border border-black/15 px-2 py-1"
                          data-testid="bh-new-directory-name"
                          value={newDirectoryName}
                          onChange={(event) => setNewDirectoryName(event.target.value)}
                          placeholder={tr('项目目录名称', 'Folder name')}
                        />
                      </label>
                      <button
                        type="button"
                        className="text-text-primary rounded-md border border-black/15 px-2 py-1 hover:bg-black/5 disabled:opacity-50"
                        data-testid="bh-create-project-directory"
                        disabled={!newDirectoryName.trim() || importMutation.isLoading}
                        onClick={() => importMutation.mutate({
                          action: 'create', rootId: activeRootId, name: newDirectoryName,
                        })}
                      >
                        {tr('创建最小项目目录', 'Create minimal project folder')}
                      </button>
                    </>
                  ) : <p role="status">{tr('目录范围当前不可用。', 'Approved parent is unavailable.')}</p>}
                  {importMutation.isLoading && <p role="status">{tr('正在核实目录…', 'Verifying directory…')}</p>}
                  {importMutation.isError && <p role="alert">{importMutation.error instanceof Error
                    ? importMutation.error.message : tr('目录操作失败。', 'Directory operation failed.')}</p>}
                  {lastConnection && (
                    <div className="space-y-1" data-testid="bh-directory-connected" role="status">
                      <p>{lastConnection.created
                        ? tr('已新建空项目目录；尚未创建科研请求。', 'Empty project created; no research request started.')
                        : tr('已有目录已连接；原文件保持不变。', 'Existing folder connected; original files unchanged.')}</p>
                      {lastConnection.missing_documents.length > 0 && (
                        <p className="text-text-tertiary">
                          {tr('建议检查缺少的说明文件：', 'Suggested missing documentation: ')}
                          {lastConnection.missing_documents.join(', ')}
                          {tr('。没有自动补写。', '. Nothing was automatically written.')}
                        </p>
                      )}
                      <button type="button" data-testid="bh-open-imported-workspace"
                        className="text-text-primary rounded-md border border-black/15 px-2 py-1 hover:bg-black/5"
                        onClick={() => onConnected(lastConnection.workspace_id)}>
                        {tr('进入该项目', 'Open this project')}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
  );
}
