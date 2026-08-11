import { describe, expect, it } from 'vitest';

import { CoChangeGraph } from '../src/co-change-graph.js';

describe('CoChangeGraph', () => {
  it('counts unique files once per commit and normalizes association strength', () => {
    const graph = new CoChangeGraph();
    graph.addCommit(['src/api.ts', 'src/types.ts', 'src/types.ts']);
    graph.addCommit(['src/api.ts', 'src/client.ts']);
    graph.addCommit(['src/api.ts', 'src/types.ts']);

    expect(graph.commitCount).toBe(3);
    expect(graph.fileCount).toBe(3);
    expect(graph.association('src/api.ts', 'src/types.ts')).toEqual({
      coChangeCount: 2,
      score: 2 / Math.sqrt(6),
    });
  });

  it('packs related files without exceeding the token budget', () => {
    const graph = new CoChangeGraph();
    graph.addCommit(['src/target.ts', 'src/small.ts']);
    graph.addCommit(['src/target.ts', 'src/small.ts']);
    graph.addCommit(['src/target.ts', 'src/large.ts']);

    const pack = graph.recommend(
      'src/target.ts',
      [
        { path: 'src/target.ts', estimatedTokens: 10 },
        { path: 'src/small.ts', estimatedTokens: 40 },
        { path: 'src/large.ts', estimatedTokens: 90 },
        { path: 'src/unrelated.ts', estimatedTokens: 5 },
      ],
      { budgetTokens: 100 },
    );

    expect(pack.usedTokens).toBeLessThanOrEqual(100);
    expect(pack.files.map((file) => file.path)).toEqual(['src/small.ts']);
    expect(pack.files.every((file) => file.score > 0)).toBe(true);
  });

  it('rejects invalid budgets instead of silently returning an empty pack', () => {
    const graph = new CoChangeGraph();

    expect(() => graph.recommend('src/target.ts', [], { budgetTokens: 0 })).toThrow(
      'budgetTokens must be a positive safe integer',
    );
  });
});
