import { describe, expect, it } from 'vitest';

import { benchmarkHistory } from '../benchmarks/benchmark.js';
import type { ContextCandidate, GitCommit } from '../src/index.js';

describe('benchmarkHistory', () => {
  it('learns only from earlier commits and compares against the same parent snapshot', async () => {
    const history: GitCommit[] = [
      {
        hash: 'c1',
        parents: [],
        timestamp: 100,
        files: ['src/target.ts', 'src/related.ts'],
      },
      {
        hash: 'c2',
        parents: ['c1'],
        timestamp: 200,
        files: ['src/noise.ts', 'src/other.ts'],
      },
      {
        hash: 'c3',
        parents: ['c2'],
        timestamp: 300,
        files: ['src/target.ts', 'src/related.ts'],
      },
    ];
    const candidates: ContextCandidate[] = [
      { path: 'src/target.ts', estimatedTokens: 1 },
      { path: 'src/related.ts', estimatedTokens: 1 },
      { path: 'src/noise.ts', estimatedTokens: 1 },
      { path: 'src/other.ts', estimatedTokens: 1 },
    ];
    const loadedRevisions: string[] = [];

    const report = await benchmarkHistory({
      budgetTokens: 1,
      history,
      loadCandidates: (revision) => {
        loadedRevisions.push(revision);
        return Promise.resolve(candidates);
      },
      repository: '/repo',
      revision: 'HEAD',
    });

    expect(loadedRevisions).toEqual(['c1', 'c2']);
    expect(report.evaluatedCommits).toBe(2);
    expect(report.perCommit[1]?.selections.coChange).toEqual(['src/related.ts']);
    expect(report.perCommit[1]?.selections.recency).toEqual(['src/noise.ts']);
    expect(report.perCommit[1]?.trainingCommits).toBe(2);
    expect(report.methods.coChange.hits).toBe(1);
    expect(report.methods.recency.hits).toBe(0);
  });

  it('does not train on an earlier topological entry from a sibling branch', async () => {
    const history: GitCommit[] = [
      {
        hash: 'root',
        parents: [],
        timestamp: 100,
        files: ['src/target.ts', 'src/related.ts'],
      },
      {
        hash: 'sibling',
        parents: ['root'],
        timestamp: 200,
        files: ['src/target.ts', 'src/noise.ts'],
      },
      {
        hash: 'branch',
        parents: ['root'],
        timestamp: 300,
        files: ['src/target.ts', 'src/related.ts'],
      },
    ];
    const candidates: ContextCandidate[] = [
      { path: 'src/related.ts', estimatedTokens: 1 },
      { path: 'src/noise.ts', estimatedTokens: 1 },
    ];

    const report = await benchmarkHistory({
      budgetTokens: 1,
      history,
      loadCandidates: () => Promise.resolve(candidates),
      repository: '/repo',
      revision: 'HEAD',
    });

    expect(report.perCommit[1]?.commit).toBe('branch');
    expect(report.perCommit[1]?.trainingCommits).toBe(1);
    expect(report.perCommit[1]?.selections.coChange).toEqual(['src/related.ts']);
  });

  it('traverses an empty commit that bridges the evaluated commit to older training data', async () => {
    const history: GitCommit[] = [
      {
        hash: 'root',
        parents: [],
        timestamp: 100,
        files: ['src/target.ts', 'src/related.ts'],
      },
      {
        hash: 'bridge',
        parents: ['root'],
        timestamp: 200,
        files: [],
      },
      {
        hash: 'evaluated',
        parents: ['bridge'],
        timestamp: 300,
        files: ['src/target.ts', 'src/related.ts'],
      },
    ];

    const report = await benchmarkHistory({
      budgetTokens: 1,
      history,
      loadCandidates: () =>
        Promise.resolve([{ path: 'src/related.ts', estimatedTokens: 1 }]),
      repository: '/repo',
      revision: 'HEAD',
    });

    expect(report.evaluatedCommits).toBe(1);
    expect(report.perCommit[0]?.trainingCommits).toBe(2);
    expect(report.perCommit[0]?.selections.coChange).toEqual(['src/related.ts']);
  });
});
