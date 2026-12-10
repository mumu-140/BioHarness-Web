import { knowledgeTool, readLocalDeviceLabels, saveLocalDeviceLabels, toolSummaries } from '../resourcePanel';

describe('right rail owner and device presentation', () => {
  beforeEach(() => window.localStorage.clear());

  it('reads only names and public tool fields from returned Hub catalogue pages', () => {
    const tools = toolSummaries([
      { tools: [{ name: 'knowledge_search', description: 'Search public knowledge', inputSchema: {
        properties: { query: { type: 'string' }, retrieval_mode: { type: 'string' } },
      } }] },
      { tools: [{ name: 'memory_recall', description: 'Recall memory' },
        { name: 'statistics_report', description: 'Statistical report' }] },
    ]);
    expect(tools).toHaveLength(3);
    expect(tools[0]).toEqual({
      name: 'knowledge_search', description: 'Search public knowledge',
      fields: ['query', 'retrieval_mode'],
    });
    expect(tools.filter((item) => knowledgeTool(item.name)).map((item) => item.name))
      .toEqual(['knowledge_search', 'memory_recall']);
    expect(toolSummaries([{ tools: [{ description: 'No name' }] }])).toHaveLength(0);
  });

  it('persists only declared device labels in browser storage, never claims telemetry', () => {
    const device = {
      id: 'ui-1', name: 'Manual compute node', role: 'compute' as const,
      cpu: '32-core (declared)', gpu: '', memory: '128 GiB (declared)', note: 'Scientific tasks',
    };
    expect(saveLocalDeviceLabels([device])).toBe(true);
    expect(readLocalDeviceLabels()).toEqual([device]);
    window.localStorage.setItem('bioharness:ui-device-labels:v1',
      JSON.stringify([{ ...device, gpu: 12 }, null, { id: 'x' }]));
    expect(readLocalDeviceLabels()).toHaveLength(0);
  });
});
