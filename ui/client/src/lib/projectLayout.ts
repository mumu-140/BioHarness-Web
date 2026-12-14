/** Layout for owner-published parent edges only; never infers ref edges (G42). */
import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type { ProjectGraph } from './projects';

export interface CellNodeData extends Record<string, unknown> {
  title: string;
  question: string;
  parentName: string | null;
  isEntry: boolean;
  requestCount: number;
  categoryName: string | null;
}

export type ProjectFlowNode = Node<CellNodeData, 'bhCell'>;

const CELL_WIDTH = 252;
const CELL_HEIGHT = 118;

export function layoutProjectGraph(
  graph: ProjectGraph,
  categoryByCellId?: Map<string, string>,
): {
  nodes: ProjectFlowNode[];
  edges: Edge[];
} {
  const layout = new dagre.graphlib.Graph();
  layout.setGraph({ rankdir: 'LR', ranksep: 92, nodesep: 44, marginx: 42, marginy: 42 });
  layout.setDefaultEdgeLabel(() => ({}));

  const byId = new Map(graph.nodes.map((cell) => [cell.cell_id, cell]));
  for (const cell of graph.nodes) {
    layout.setNode(cell.cell_id, { width: CELL_WIDTH, height: CELL_HEIGHT });
  }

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
          categoryName: categoryByCellId?.get(cell.cell_id) ?? null,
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
      style: { strokeWidth: 1.7, stroke: 'var(--bh-text-muted)' },
      data: { kind: 'parent', source_field: edge.source_field },
    })),
  };
}
