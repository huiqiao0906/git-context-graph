# Git Context Graph Agent Guide

## Project purpose

This repository provides a TypeScript SDK and CLI that recommends context files for coding agents from Git co-change history.

## Project structure

- `src/co-change-graph.ts`: co-change graph construction, scoring, and budget-aware packing.
- `src/git-history.ts`: read-only Git history and tracked-file adapters.
- `src/token-estimator.ts`: deterministic token-cost approximation.
- `src/cli.ts`: dependency-free command-line interface.
- `src/index.ts`: public SDK exports.
- `tests/`: unit tests for graph, parser, and budget behavior.
- `benchmarks/`: historical walk-forward benchmark scripts.

## Development commands

- `npm run typecheck`: type-check source, tests, and benchmarks without emitting files.
- `npm run lint`: run typed ESLint rules.
- `npm test`: run the test suite once.
- `npm run build`: emit the SDK and CLI to `dist/`.
- `npm run benchmark`: compare co-change packing with the recency baseline.

## Coding conventions

- Use Node.js 20 or later and ECMAScript modules.
- Keep the public SDK free of mandatory runtime dependencies.
- Use explicit `.js` suffixes for relative imports so emitted ESM runs in Node.js.
- Preserve Git path order when it is semantically meaningful, especially the benchmark target file.
- Prefer deterministic ordering for ties and outputs.
- Keep source and documentation UTF-8 without a BOM and use LF line endings.

## Validation requirements

- Run `typecheck`, `lint`, `test`, and `build` after behavior changes.
- Do not weaken assertions to make tests pass.
- Benchmark evaluation must build each co-change graph only from commits preceding the evaluated commit.
- Benchmark methods must receive the same candidate universe and token budget.
