/** W2: layout for owner-published parent edges only; never infer ref edges. */
import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type { ProjectGraph } from './projects';

export interface CellNodeData extends Record<string, unknown> {
  title: string;
  question: string;
  parentName: string | null;
  isEntry: boolean;
  requestCount: number;
}

export type ProjectFlowNode = Node<CellNodeData, 'bhCell'>;

const CELL_WIDTH = 258;
const CELL_HEIGHT = 124;

export function layoutProjectGraph(graph: ProjectGraph): {
  nodes: ProjectFlowNode[];
  edges: Edge[];
} {
  const layout = new dagre.graphlib.Graph();
  layout.setGraph({ rankdir: 'LR', ranksep: 96, nodesep: 46, marginx: 48, marginy: 48 });
  layout.setDefaultEdgeLabel(() => ({}));
  const byId = new Map(graph.nodes.map((cell) => [cell.cell_id, cell]));
  for (const cell of graph.nodes) {
    layout.setNode(cell.cell_id, { width: CELL_WIDTH, height: CELL_HEIGHT });
  }

  // Parent edges already come from the Projects public API; they are not inferred
  // from record_refs (which encode record custody, not Cell reference topology).
  const parents = graph.edges.filter(
    (edge) => edge.kind === 'parent' && byId.has(edge.src) && byId.has(edge.dst),
  );
  for (const edge of parents) {
    layout.setEdge(edge.src, edge.dst);
  }
  dagre.layout(layout);

  return {
    nodes: graph.nodes.map((cell) => {
      const pos = layout.node(cell.cell_id);
      return {
        id: cell.cell_id,
        type: 'bhCell',
        position: { x: pos.x - CELL_WIDTH / 2, y: pos.y - CELL_HEIGHT / 2 },
        data: {
          title: cell.name,
          question: cell.intent?.question ?? '',
          parentName: cell.parent_cell_id ? (byId.get(cell.parent_cell_id)?.name ?? null) : null,
          isEntry: cell.cell_id === graph.entry_cell_id,
          requestCount: cell.request_ids?.length ?? 0,
        },
        draggable: false,
        selectable: true,
      };
    }),
    edges: parents.map((edge) => ({
      id: `parent:${edge.src}:${edge.dst}`,
      source: edge.src,
      target: edge.dst,
      type: 'smoothstep',
      animated: false,
      style: { strokeWidth: 1.8, stroke: 'var(--bh-border-muted, #8795a7)' },
      data: { kind: 'parent', source_field: edge.source_field },
    })),
  };
}
