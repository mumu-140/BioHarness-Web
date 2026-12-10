/** W2 owner-edge, identity and topology contract checks. */
import { layoutProjectGraph } from '../projectLayout';
import { buildProjectTree, projectIdFromPath } from '../BioHarnessProjectSidebar';
import { projectHref, resolveProject } from '../projects';
import type { CellManifest, ProjectDiscovery, ProjectGraph } from '../projects';

const cell = (id: string, parent: string | null): CellManifest => ({
  cell_id: id,
  project_id: 'P-1',
  name: id,
  parent_cell_id: parent,
  intent: { question: `Question ${id}`, purpose: 'purpose', scope: 'scope' },
  schema_version: 1,
  workdir: null,
  capability_refs: [],
  request_ids: [],
  session_refs: [],
  record_refs: [
    { cell_id: 'C1', record_id: 'R1', sha256: 'a'.repeat(64) },
  ],
  last_handoff: null,
});

const graph: ProjectGraph = {
  nodes: [cell('C1', null), cell('C2', 'C1')],
  edges: [
    { src: 'C1', dst: 'C2', kind: 'parent', source_field: 'CellManifest.parent_cell_id' },
  ],
  entry_cell_id: 'C1',
  unavailable: [{ part: 'ref_edges', gap: 'G42', owner: 'bioharness-projects', reason: 'Not published' }],
};
const discovery: ProjectDiscovery = {
  projects: [{
    root: '/private/synthetic/project',
    manifest: { schema_version: 1, project_id: 'P-1', name: 'TF project',
      entry_cell_id: 'C1', workspace_root: '/private/synthetic/project' },
  }],
  scanErrors: [],
  observedAt: '2026-12-10T00:00:00Z',
};

describe('W2 Projects presentation contract', () => {
  it('draws precisely one owner-published solid parent edge without inventing reference edges', () => {
    const view = layoutProjectGraph(graph);
    expect(view.nodes).toHaveLength(2);
    expect(view.edges).toHaveLength(1);
    expect(view.edges[0].id).toBe('parent:C1:C2');
    expect(view.edges[0].data).toMatchObject({ kind: 'parent', source_field: 'CellManifest.parent_cell_id' });
    expect(view.edges[0].style?.strokeDasharray).toBeUndefined();
    expect(view.nodes[0].position).not.toEqual(view.nodes[1].position);
    // A reference to the same record on two cells does NOT establish a Cell-to-Cell reference edge.
    expect(graph.nodes[0].record_refs).toEqual(graph.nodes[1].record_refs);
    expect(view.edges).toHaveLength(1);
  });

  it('does not derive a project identity from its server path', () => {
    expect(resolveProject(discovery, 'P-1')?.manifest?.name).toBe('TF project');
    expect(resolveProject(discovery, '/private/synthetic/project')).toBeNull();
    expect(projectHref('P-1', 'C2')).toBe('/p/P-1?cell=C2');
    expect(projectIdFromPath('/p/P-1')).toBe('P-1');
    expect(projectIdFromPath('/api/projects/private')).toBeNull();
  });

  it('keeps the Project/Cell sidebar on public parent relationships', () => {
    const nodes = buildProjectTree(discovery, 'P-1', graph);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].key).toBe('project:P-1');
    expect(nodes[0].children).toHaveLength(1);
    expect(nodes[0].children?.[0].key).toBe('cell:P-1:C1');
    expect(nodes[0].children?.[0].children?.[0].key).toBe('cell:P-1:C2');
  });

  it('keeps the sidebar at two levels while retaining the owner graph topology', () => {
    const nodes = buildProjectTree(discovery, 'P-1', graph, { compact: true });
    expect(nodes[0].children).toHaveLength(2);
    expect(nodes[0].children?.every((child) => child.children == null)).toBe(true);
    expect(layoutProjectGraph(graph).edges).toHaveLength(1);
  });

  it('rejects ambiguous owner project IDs instead of picking an arbitrary root', () => {
    const duplicated = { ...discovery, projects: [...discovery.projects, { ...discovery.projects[0], root: '/another' }] };
    expect(() => resolveProject(duplicated, 'P-1')).toThrow('AMBIGUOUS_PROJECT_ID');
  });
});
