#!/usr/bin/env node

import process from 'node:process';

import { runBenchmark } from './benchmark.js';
import type { BenchmarkMethod, BenchmarkReport } from './benchmark.js';

interface CliOptions {
  readonly budgetTokens: number;
  readonly json: boolean;
  readonly repository: string;
}

const METHODS: readonly BenchmarkMethod[] = ['coChange', 'recency'];

function optionValue(args: readonly string[], index: number, option: string): string {
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${option} requires a value`);
  }
  return value;
}

function parseArguments(args: readonly string[]): CliOptions {
  let budgetTokens = 4_096;
  let json = false;
  let repository = process.cwd();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    switch (argument) {
      case '--budget':
        budgetTokens = Number(optionValue(args, index, '--budget'));
        index += 1;
        break;
      case '--json':
        json = true;
        break;
      case '--repo':
        repository = optionValue(args, index, '--repo');
        index += 1;
        break;
      default:
        throw new Error(`Unknown option: ${argument ?? ''}`);
    }
  }

  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new Error('--budget must be a positive integer');
  }

  return { budgetTokens, json, repository };
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function printReport(report: BenchmarkReport): void {
  const lines = [
    'Git context packing walk-forward benchmark',
    `Repository: ${report.repository}`,
    `History: ${report.historyCommits} commits (${report.evaluatedCommits} evaluated, ${report.skippedCommits} skipped)`,
    `Budget: ${report.budgetTokens} estimated tokens per method and commit`,
    '',
    'Method     Recall    Hits/Truth  Used tokens  Budget use  Hits/1k tokens',
  ];

  for (const method of METHODS) {
    const metrics = report.methods[method];
    const label = method === 'coChange' ? 'Co-change' : 'Recency';
    lines.push(
      `${label.padEnd(10)} ${percent(metrics.recall).padEnd(9)} ${`${metrics.hits}/${metrics.truthFiles}`.padEnd(11)} ${String(metrics.usedTokens).padEnd(12)} ${percent(metrics.tokenUtilization).padEnd(11)} ${metrics.tokenEfficiency.toFixed(3)}`,
    );
  }

  lines.push(
    '',
    'Leakage guard: each graph uses only transitive ancestors of the evaluated commit, and candidates come from its first-parent snapshot.',
  );

  if (report.evaluatedCommits < 20) {
    lines.push(
      `Warning: only ${report.evaluatedCommits} commits were evaluable; treat this result as a smoke test, not statistical evidence.`,
    );
  }

  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  const report = await runBenchmark({
    budgetTokens: options.budgetTokens,
    repository: options.repository,
  });

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, undefined, 2)}\n`);
  } else {
    printReport(report);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`benchmark: ${message}\n`);
  process.exitCode = 1;
});
