export type FlowchartDirection = 'TD' | 'LR';

export type FlowchartShape = 'rect' | 'round' | 'diamond' | 'circle';

export interface FlowchartNode {
  id: string;
  label: string;
  shape: FlowchartShape;
  fill?: string | undefined;
  stroke?: string | undefined;
}

export interface FlowchartEdge {
  from: string;
  to: string;
  label?: string | undefined;
  dashed?: boolean | undefined;
}

export interface FlowchartGraph {
  direction: FlowchartDirection;
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

export interface LayoutedNode extends FlowchartNode {
  x: number;
  y: number;
  width: number;
  height: number;
  layer: number;
}

export interface LayoutedFlowchart {
  direction: FlowchartDirection;
  width: number;
  height: number;
  nodes: LayoutedNode[];
  edges: Array<
    FlowchartEdge & {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      midX: number;
      midY: number;
      isBackEdge: boolean;
    }
  >;
}

const NODE_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/;

function quoteMermaidLabelText(label: string): string {
  const cleaned = label.replace(/"/g, "'").replace(/\s+/g, ' ').trim();
  if (!cleaned) return '""';
  return `"${cleaned}"`;
}

function needsMermaidQuoting(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return false;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`'))
  ) {
    return false;
  }
  return /[()[\]{}:;,/+&=?<>|]/.test(trimmed);
}

/**
 * Normalizes common LLM-generated Mermaid syntax issues so `mermaid.render()`
 * succeeds reliably:
 * - replaces smart quotes / NBSPs
 * - removes blank/whitespace-only edge labels (`-->| |` → `-->`)
 * - quotes unquoted node labels containing parentheses, `+`, `:`, `/`, etc.
 * - drops `style <id>` lines that reference undefined node IDs
 */
export function sanitizeMermaidCode(raw: string): string {
  const normalized = raw
    .replace(/\u00a0/g, ' ')
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\r\n/g, '\n')
    .trim();

  if (!normalized) return '';

  const isFlowchart = /^\s*(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i.test(normalized);
  if (!isFlowchart) {
    return normalized;
  }

  const lines = normalized.split('\n');
  const definedIds = new Set<string>();
  const styleLines: Array<{ index: number; id: string }> = [];
  const processed: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('%%')) {
      processed.push(line);
      continue;
    }

    // Track style directives for undefined-node pruning after scanning all lines.
    const styleMatch = /^\s*style\s+([A-Za-z_][A-Za-z0-9_-]*)\s+(.+)$/i.exec(line);
    if (styleMatch) {
      styleLines.push({ index: processed.length, id: styleMatch[1]! });
      processed.push(line);
      continue;
    }

    // Strip blank/whitespace-only edge labels: `-->| |` -> `-->`, `---|   |` -> `---`
    line = line.replace(/([-.=]+>|---)\s*\|\s*\|/g, '$1');

    // Strip wrapping parens inside pipe labels that break older Mermaid parsers: `-->|a (b)|` -> `-->|"a (b)"|`
    line = line.replace(/([-.=]+>|---)\s*\|([^|]+)\|/g, (_m, arrow: string, lbl: string) => {
      const cleanLbl = lbl.trim();
      if (!cleanLbl) return arrow;
      if (needsMermaidQuoting(cleanLbl)) {
        return `${arrow}|${quoteMermaidLabelText(cleanLbl)}|`;
      }
      return `${arrow}|${cleanLbl}|`;
    });

    // Quote unquoted node labels: id[...], id(...), id{...}
    line = line.replace(
      /\b([A-Za-z_][A-Za-z0-9_-]*)\s*(\[\s*([^\]]*?)\s*\]|\(\(\s*([^)]*?)\s*\)\)|\(\s*([^)]*?)\s*\)|\{\s*([^}]*?)\s*\})/g,
      (full, id: string, _token: string, rect?: string, circle?: string, round?: string, diamond?: string) => {
        if (/^(subgraph|end|style|classDef|class|click|linkStyle|flowchart|graph)$/i.test(id)) {
          return full;
        }
        definedIds.add(id);
        if (rect !== undefined) {
          return needsMermaidQuoting(rect) ? `${id}[${quoteMermaidLabelText(rect)}]` : `${id}[${rect.trim()}]`;
        }
        if (circle !== undefined) {
          return needsMermaidQuoting(circle) ? `${id}((${quoteMermaidLabelText(circle)}))` : `${id}((${circle.trim()}))`;
        }
        if (round !== undefined) {
          return needsMermaidQuoting(round) ? `${id}(${quoteMermaidLabelText(round)})` : `${id}(${round.trim()})`;
        }
        if (diamond !== undefined) {
          return needsMermaidQuoting(diamond) ? `${id}{${quoteMermaidLabelText(diamond)}}` : `${id}{${diamond.trim()}}`;
        }
        return full;
      },
    );

    // Also capture bare node IDs on edge lines (`A --> B` or `E --> A`).
    const arrowParts = line.split(/\s*(?:--\.?->|==>|-.->|-->|---)(?:\|[^|]*\|)?\s*/);
    if (arrowParts.length > 1) {
      for (const part of arrowParts) {
        const bareId = part.trim().match(/^([A-Za-z_][A-Za-z0-9_-]*)/)?.[1];
        if (
          bareId &&
          !/^(subgraph|end|style|classDef|class|click|linkStyle|flowchart|graph)$/i.test(bareId)
        ) {
          definedIds.add(bareId);
        }
      }
    }

    processed.push(line);
  }

  // Filter out style rules pointing to nonexistent node IDs (e.g. `style R ...`).
  const dropIndices = new Set<number>();
  for (const s of styleLines) {
    if (!definedIds.has(s.id)) {
      dropIndices.add(s.index);
    }
  }

  return processed.filter((_, idx) => !dropIndices.has(idx)).join('\n');
}

function parseNodeToken(token: string): FlowchartNode | null {
  const clean = token.trim();
  if (!clean) return null;

  const stripQuotes = (s: string) => s.trim().replace(/^["']|["']$/g, '').trim();

  const rect = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\[([\s\S]+)\]$/.exec(clean);
  if (rect) return { id: rect[1]!, label: stripQuotes(rect[2]!), shape: 'rect' };

  const circle = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\(\(([\s\S]+)\)\)$/.exec(clean);
  if (circle) return { id: circle[1]!, label: stripQuotes(circle[2]!), shape: 'circle' };

  const round = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\(([\s\S]+)\)$/.exec(clean);
  if (round) return { id: round[1]!, label: stripQuotes(round[2]!), shape: 'round' };

  const diamond = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\{([\s\S]+)\}$/.exec(clean);
  if (diamond) return { id: diamond[1]!, label: stripQuotes(diamond[2]!), shape: 'diamond' };

  if (NODE_ID_RE.test(clean)) {
    return { id: clean, label: clean, shape: 'rect' };
  }
  return null;
}

/**
 * Parses a Mermaid `flowchart` / `graph` snippet into a structured graph for the
 * pure-React SVG fallback renderer whenever Mermaid itself cannot render.
 */
export function parseFlowchartFallback(raw: string): FlowchartGraph | null {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let direction: FlowchartDirection | null = null;
  const nodeMap = new Map<string, FlowchartNode>();
  const edges: FlowchartEdge[] = [];
  const styles = new Map<string, { fill?: string; stroke?: string }>();

  const ensureNode = (parsed: FlowchartNode) => {
    const existing = nodeMap.get(parsed.id);
    if (!existing) {
      nodeMap.set(parsed.id, parsed);
    } else if (existing.label === existing.id && parsed.label !== parsed.id) {
      nodeMap.set(parsed.id, { ...existing, label: parsed.label, shape: parsed.shape });
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || /^subgraph\b/i.test(line) || /^end$/i.test(line)) {
      continue;
    }

    const header = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i.exec(line);
    if (header) {
      const dir = header[1]!.toUpperCase();
      direction = dir === 'LR' || dir === 'RL' ? 'LR' : 'TD';
      continue;
    }

    const styleMatch = /^style\s+([A-Za-z_][A-Za-z0-9_-]*)\s+(.+)$/i.exec(line);
    if (styleMatch) {
      const id = styleMatch[1]!;
      const body = styleMatch[2]!;
      const fill = /fill\s*:\s*([^,\s;]+)/i.exec(body)?.[1];
      const stroke = /stroke\s*:\s*([^,\s;]+)/i.exec(body)?.[1];
      const entry: { fill?: string; stroke?: string } = {};
      if (fill && SAFE_COLOR_RE.test(fill)) entry.fill = fill;
      if (stroke && SAFE_COLOR_RE.test(stroke)) entry.stroke = stroke;
      if (entry.fill || entry.stroke) styles.set(id, entry);
      continue;
    }

    if (/^(?:classDef|class|click|linkStyle)\b/i.test(line)) continue;

    // Edge pattern: `left -- label --> right` or `left -->|label| right` or `left -.-> right`
    const edgeMatch =
      /^(.+?)\s*(-->|-.->|==>|--\s*([^->]+?)\s*-->|---)\s*(?:\|([^|]*)\|)?\s*(.+)$/.exec(line);
    if (edgeMatch) {
      const fromNode = parseNodeToken(edgeMatch[1]!);
      const arrow = edgeMatch[2]!;
      const inlineLabel = edgeMatch[3]?.trim();
      const pipeLabel = edgeMatch[4]?.trim().replace(/^["']|["']$/g, '').trim();
      const toNode = parseNodeToken(edgeMatch[5]!);
      if (fromNode && toNode) {
        ensureNode(fromNode);
        ensureNode(toNode);
        const label = pipeLabel || inlineLabel || undefined;
        edges.push({
          from: fromNode.id,
          to: toNode.id,
          label: label || undefined,
          dashed: arrow.includes('-.'),
        });
        continue;
      }
    }

    // Standalone node declaration
    const solo = parseNodeToken(line);
    if (solo) ensureNode(solo);
  }

  if (!direction && nodeMap.size === 0) return null;
  if (nodeMap.size === 0) return null;

  const nodes = Array.from(nodeMap.values()).map((n) => {
    const st = styles.get(n.id);
    return st ? { ...n, fill: st.fill, stroke: st.stroke } : n;
  });

  return {
    direction: direction ?? 'TD',
    nodes,
    edges,
  };
}

/** Computes a deterministic, non-overlapping layered SVG layout for the React fallback flowchart. */
export function layoutFlowchartGraph(graph: FlowchartGraph): LayoutedFlowchart {
  const { direction, nodes, edges } = graph;
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!inDegree.has(e.from) || !inDegree.has(e.to)) continue;
    outgoing.get(e.from)!.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // Assign layers using BFS starting from roots (fallback to first node if cyclic).
  const layerMap = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      layerMap.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0 && nodes[0]) {
    layerMap.set(nodes[0].id, 0);
    queue.push(nodes[0].id);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const curLayer = layerMap.get(cur) ?? 0;
    for (const next of outgoing.get(cur) ?? []) {
      if (!layerMap.has(next)) {
        layerMap.set(next, curLayer + 1);
        queue.push(next);
      }
    }
  }
  for (const n of nodes) {
    if (!layerMap.has(n.id)) layerMap.set(n.id, 0);
  }

  // Group nodes by layer
  const layers = new Map<number, FlowchartNode[]>();
  for (const n of nodes) {
    const l = layerMap.get(n.id) ?? 0;
    const arr = layers.get(l) ?? [];
    arr.push(n);
    layers.set(l, arr);
  }

  const maxLayer = Math.max(0, ...layers.keys());
  const padX = 48;
  const padY = 28;
  const gapMain = direction === 'TD' ? 46 : 64;
  const gapCross = 28;
  const nodeHeight = 44;

  const measureWidth = (label: string) =>
    Math.max(108, Math.min(220, Math.round(label.length * 7.6 + 32)));

  // Determine canvas cross span
  let maxCross = 0;
  for (const [, group] of layers) {
    const span =
      direction === 'TD'
        ? group.reduce((s, n) => s + measureWidth(n.label), 0) + gapCross * Math.max(0, group.length - 1)
        : group.length * nodeHeight + gapCross * Math.max(0, group.length - 1);
    maxCross = Math.max(maxCross, span);
  }

  const layoutedNodes: LayoutedNode[] = [];
  const nodeLookup = new Map<string, LayoutedNode>();
  let cursorMain = direction === 'TD' ? padY : padX;

  for (let l = 0; l <= maxLayer; l += 1) {
    const group = layers.get(l) ?? [];
    if (group.length === 0) continue;

    if (direction === 'TD') {
      const rowWidth =
        group.reduce((s, n) => s + measureWidth(n.label), 0) + gapCross * Math.max(0, group.length - 1);
      let cursorX = padX + Math.max(0, (maxCross - rowWidth) / 2);
      for (const n of group) {
        const w = measureWidth(n.label);
        const ln: LayoutedNode = { ...n, x: cursorX, y: cursorMain, width: w, height: nodeHeight, layer: l };
        layoutedNodes.push(ln);
        nodeLookup.set(n.id, ln);
        cursorX += w + gapCross;
      }
      cursorMain += nodeHeight + gapMain;
    } else {
      const colMaxW = Math.max(...group.map((n) => measureWidth(n.label)));
      const colHeight = group.length * nodeHeight + gapCross * Math.max(0, group.length - 1);
      let cursorY = padY + Math.max(0, (maxCross - colHeight) / 2);
      for (const n of group) {
        const w = measureWidth(n.label);
        const ln: LayoutedNode = {
          ...n,
          x: cursorMain + (colMaxW - w) / 2,
          y: cursorY,
          width: w,
          height: nodeHeight,
          layer: l,
        };
        layoutedNodes.push(ln);
        nodeLookup.set(n.id, ln);
        cursorY += nodeHeight + gapCross;
      }
      cursorMain += colMaxW + gapMain;
    }
  }

  const width =
    direction === 'TD' ? Math.max(320, maxCross + padX * 2) : Math.max(320, cursorMain - gapMain + padX + 24);
  const height =
    direction === 'TD' ? Math.max(160, cursorMain - gapMain + padY) : Math.max(160, maxCross + padY * 2);

  const layoutedEdges: LayoutedFlowchart['edges'] = [];
  for (const e of edges) {
    const a = nodeLookup.get(e.from);
    const b = nodeLookup.get(e.to);
    if (!a || !b) continue;
    const isBackEdge = b.layer <= a.layer && a.id !== b.id;

    if (direction === 'TD') {
      if (isBackEdge) {
        const x1 = a.x;
        const y1 = a.y + a.height / 2;
        const x2 = b.x;
        const y2 = b.y + b.height / 2;
        const loopX = Math.max(14, Math.min(x1, x2) - 34);
        layoutedEdges.push({
          ...e,
          x1,
          y1,
          x2,
          y2,
          midX: loopX,
          midY: (y1 + y2) / 2,
          isBackEdge: true,
        });
      } else {
        const x1 = a.x + a.width / 2;
        const y1 = a.y + a.height;
        const x2 = b.x + b.width / 2;
        const y2 = b.y;
        layoutedEdges.push({
          ...e,
          x1,
          y1,
          x2,
          y2,
          midX: (x1 + x2) / 2,
          midY: (y1 + y2) / 2,
          isBackEdge: false,
        });
      }
    } else {
      if (isBackEdge) {
        const x1 = a.x + a.width / 2;
        const y1 = a.y + a.height;
        const x2 = b.x + b.width / 2;
        const y2 = b.y + b.height;
        const loopY = Math.min(height - 10, Math.max(y1, y2) + 26);
        layoutedEdges.push({
          ...e,
          x1,
          y1,
          x2,
          y2,
          midX: (x1 + x2) / 2,
          midY: loopY,
          isBackEdge: true,
        });
      } else {
        const x1 = a.x + a.width;
        const y1 = a.y + a.height / 2;
        const x2 = b.x;
        const y2 = b.y + b.height / 2;
        layoutedEdges.push({
          ...e,
          x1,
          y1,
          x2,
          y2,
          midX: (x1 + x2) / 2,
          midY: (y1 + y2) / 2,
          isBackEdge: false,
        });
      }
    }
  }

  return { direction, width, height, nodes: layoutedNodes, edges: layoutedEdges };
}
