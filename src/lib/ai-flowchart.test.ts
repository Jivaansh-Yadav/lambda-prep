import { describe, expect, it } from 'vitest';
import {
  layoutFlowchartGraph,
  parseFlowchartFallback,
  sanitizeMermaidCode,
} from './ai-flowchart';

const BROKEN_CIRCUIT_DIAGRAM = `flowchart TD
    A[Battery +] -->|V| B[Resistor R]
    B -->|I| C[Key Switch]
    C -->|0 A| D[Ammeter]
    D -->|V| E[Voltmeter (parallel)]
    E -->| | A
    style A fill:#bbf,stroke:#333
    style R fill:#fbb,stroke:#333
    style D fill:#bfb,stroke:#333
    style E fill:#bfb,stroke:#333`;

describe('ai-flowchart', () => {
  it('quotes parenthesized node labels, removes blank pipe labels, and drops undefined style refs', () => {
    const cleaned = sanitizeMermaidCode(BROKEN_CIRCUIT_DIAGRAM);
    expect(cleaned).toContain('E["Voltmeter (parallel)"]');
    expect(cleaned).not.toContain('-->| |');
    expect(cleaned).toContain('E --> A');
    expect(cleaned).not.toContain('style R ');
    expect(cleaned).toContain('style A fill:#bbf,stroke:#333');
  });

  it('parses and lays out the circuit diagram into a cyclic React SVG fallback graph', () => {
    const cleaned = sanitizeMermaidCode(BROKEN_CIRCUIT_DIAGRAM);
    const graph = parseFlowchartFallback(cleaned);
    expect(graph).not.toBeNull();
    expect(graph!.direction).toBe('TD');
    expect(graph!.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(graph!.nodes.find((n) => n.id === 'E')?.label).toBe('Voltmeter (parallel)');
    expect(graph!.nodes.find((n) => n.id === 'A')?.fill).toBe('#bbf');
    expect(graph!.edges).toHaveLength(5);

    const layout = layoutFlowchartGraph(graph!);
    expect(layout.nodes).toHaveLength(5);
    const backEdge = layout.edges.find((e) => e.from === 'E' && e.to === 'A');
    expect(backEdge?.isBackEdge).toBe(true);
    expect(layout.width).toBeGreaterThanOrEqual(320);
    expect(layout.height).toBeGreaterThan(200);
  });

  it('supports LR graphs with diamonds and dashed arrows', () => {
    const graph = parseFlowchartFallback(`graph LR
      S(Start) --> D{Valid?}
      D -->|Yes| O[Done]
      D -.->|No| S`);
    expect(graph?.direction).toBe('LR');
    expect(graph?.nodes.find((n) => n.id === 'D')?.shape).toBe('diamond');
    expect(graph?.edges.find((e) => e.dashed)?.label).toBe('No');
  });
});
