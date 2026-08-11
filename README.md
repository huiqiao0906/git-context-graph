# git-context-graph

`git-context-graph` is a TypeScript SDK and CLI for assembling coding-agent context from files that historically change together in Git commits.

## Why

Large repositories contain far more code than an agent can load at once. File names and recent edits are useful hints, but Git history also records repeated maintenance relationships. This project converts those relationships into a weighted co-change graph and packs the strongest candidates into a fixed token budget.

## Installation

The project requires Node.js 20 or later.

```bash
npm install
npm run build
```

## CLI

Recommend context files for a target file in the current repository:

```bash
node dist/cli.js recommend src/cli.ts --budget 8000
```

Use another repository or emit JSON:

```bash
node dist/cli.js recommend src/cli.ts --repo ../another-repo --budget 12000 --json
```

The CLI reads Git history and the working tree without modifying either one.

## SDK

```ts
import {
  CoChangeGraph,
  listWorkingTreeCandidates,
  readGitHistory,
} from 'git-context-graph';

const history = await readGitHistory({ cwd: process.cwd() });
const graph = new CoChangeGraph();

for (const commit of history) {
  graph.addCommit(commit.files);
}

const candidates = await listWorkingTreeCandidates(process.cwd());
const pack = graph.recommend('src/cli.ts', candidates, {
  budgetTokens: 8_000,
});
```

Each association score is the pair's co-change count normalized by the geometric mean of both files' commit counts. Packing prioritizes association value per estimated token and uses stable path ordering for ties.

## Development

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Generated output is written to `dist/`.

## Benchmark methodology

Run the walk-forward comparison against this repository's own history:

```bash
npm run benchmark
```

For every non-root commit that changes at least two files, the first changed path is the target and the remaining paths are ground truth. Both methods receive files from the first-parent snapshot and the same estimated-token budget:

- **Co-change** ranks files from a graph built only from transitive ancestor commits.
- **Recency** ranks files by the latest ancestor commit that touched them, then by path.

The report includes micro recall, budget utilization, and ground-truth hits per 1,000 estimated tokens. Sibling-branch and descendant commits are excluded from training, preventing future-data leakage.

## Benchmark results

Snapshot: commit `bab0c76` on 2026-08-11, using a 4,096 estimated-token budget per method and commit.

| Method | Recall | Hits / truth | Used tokens | Budget use | Hits / 1,000 tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Co-change | 50.00% | 4 / 8 | 3,327 | 81.23% | 1.202 |
| Recency | 37.50% | 3 / 8 | 4,066 | 99.27% | 0.738 |

The repository had 3 commits, but only 1 was evaluable because the root commit has no parent and the dependency-lock commit changed one file. Co-change performed better on this smoke sample, but one evaluable commit is not statistical evidence of a general accuracy advantage. Re-run the benchmark after the repository has accumulated at least 20 evaluable commits before drawing comparative conclusions.

## Project status

This is an early MVP. Token counts are deterministic UTF-8 byte estimates rather than model-specific tokenizer results, and renamed paths are currently treated as distinct nodes.
