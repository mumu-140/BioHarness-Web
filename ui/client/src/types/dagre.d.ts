declare module '@dagrejs/dagre' {
  export interface GraphLabel {
    rankdir?: 'TB' | 'BT' | 'LR' | 'RL';
    ranksep?: number;
    nodesep?: number;
    marginx?: number;
    marginy?: number;
  }

  export interface NodeLayout {
    width: number;
    height: number;
    x: number;
    y: number;
  }

  export class Graph {
    setGraph(label: GraphLabel): this;
    setDefaultEdgeLabel(fn: () => Record<string, unknown>): this;
    setNode(id: string, value: { width: number; height: number }): this;
    setEdge(src: string, dst: string): this;
    node(id: string): NodeLayout;
  }

  export const graphlib: {
    Graph: typeof Graph;
  };

  export function layout(graph: Graph): void;

  const dagre: {
    graphlib: typeof graphlib;
    layout: typeof layout;
  };
  export default dagre;
}
