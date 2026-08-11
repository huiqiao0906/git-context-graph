#!/usr/bin/env node

import { isAbsolute, relative, resolve, sep } from 'node:path';
import process from 'node:process';

import { CoChangeGraph } from './co-change-graph.js';
import {
  getRepositoryRoot,
  listWorkingTreeCandidates,
  readGitHistory,
} from './git-history.js';

interface CliOptions {
  readonly budgetTokens: number;
  readonly json: boolean;
  readonly repository: string;
  readonly targetFile: string;
}

const USAGE = `git-context-graph

Usage:
  git-context-graph recommend <target-file> [--repo <path>] [--budget <tokens>] [--json]

Options:
  --repo <path>       Git repository to inspect (default: current directory)
  --budget <tokens>   Maximum estimated context tokens (default: 8000)
  --json              Print machine-readable JSON
  --help              Show this help
`;

function readOptionValue(args: readonly string[], index: number, option: string): string {
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${option} requires a value`);
  }
  return value;
}

function parseArguments(args: readonly string[]): CliOptions | undefined {
  if (args.length === 0 || args.includes('--help')) {
    return undefined;
  }

  if (args[0] !== 'recommend') {
    throw new Error(`Unknown command: ${args[0] ?? ''}`);
  }

  const targetFile = args[1];
  if (targetFile === undefined || targetFile.startsWith('--')) {
    throw new Error('recommend requires a target file');
  }

  let budgetTokens = 8_000;
  let json = false;
  let repository = process.cwd();

  for (let index = 2; index < args.length; index += 1) {
    const argument = args[index];
    switch (argument) {
      case '--budget': {
        const value = readOptionValue(args, index, '--budget');
        budgetTokens = Number(value);
        index += 1;
        break;
      }
      case '--json':
        json = true;
        break;
      case '--repo':
        repository = readOptionValue(args, index, '--repo');
        index += 1;
        break;
      default:
        throw new Error(`Unknown option: ${argument ?? ''}`);
    }
  }

  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new Error('--budget must be a positive integer');
  }

  return { budgetTokens, json, repository, targetFile };
}

function toGitPath(targetFile: string, repositoryRoot: string): string {
  const absoluteTarget = isAbsolute(targetFile)
    ? resolve(targetFile)
    : resolve(repositoryRoot, targetFile);
  const relativeTarget = relative(repositoryRoot, absoluteTarget);

  if (relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`)) {
    throw new Error('target file must be inside the repository');
  }

  return relativeTarget.split(sep).join('/');
}

async function run(options: CliOptions): Promise<void> {
  const repositoryRoot = await getRepositoryRoot(options.repository);
  const targetFile = toGitPath(options.targetFile, repositoryRoot);
  const history = await readGitHistory({ cwd: repositoryRoot });
  const graph = new CoChangeGraph();

  for (const commit of history) {
    graph.addCommit(commit.files);
  }

  const candidates = await listWorkingTreeCandidates(repositoryRoot);
  const pack = graph.recommend(targetFile, candidates, {
    budgetTokens: options.budgetTokens,
  });

  if (options.json) {
    process.stdout.write(`${JSON.stringify(pack, undefined, 2)}\n`);
    return;
  }

  const lines = [
    `Target: ${pack.targetFile}`,
    `Budget: ${pack.usedTokens}/${pack.budgetTokens} estimated tokens`,
    '',
  ];

  if (pack.files.length === 0) {
    lines.push('No historically associated files fit the budget.');
  } else {
    for (const [index, file] of pack.files.entries()) {
      lines.push(
        `${index + 1}. ${file.path} (${file.estimatedTokens} tokens, score ${file.score.toFixed(4)}, ${file.coChangeCount} co-changes)`,
      );
    }
  }

  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  if (options === undefined) {
    process.stdout.write(USAGE);
    return;
  }
  await run(options);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`git-context-graph: ${message}\n`);
  process.exitCode = 1;
});
