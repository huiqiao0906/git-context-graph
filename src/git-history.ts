import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { estimateTokenCount, isProbablyBinary } from './token-estimator.js';
import type { ContextCandidate, GitCommit, GitHistoryOptions } from './types.js';

const RECORD_SEPARATOR = '\u001e';
const FIELD_SEPARATOR = '\u001f';
const MAX_GIT_OUTPUT_BYTES = 128 * 1024 * 1024;

export class GitCommandError extends Error {
  constructor(message: string, readonly stderr: string) {
    super(message);
    this.name = 'GitCommandError';
  }
}

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    execFile(
      'git',
      [...args],
      { cwd, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT_BYTES },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(new GitCommandError(error.message, stderr.trim()));
          return;
        }
        resolveOutput(stdout);
      },
    );
  });
}

function runGitBuffer(args: readonly string[], cwd: string): Promise<Buffer> {
  return new Promise((resolveOutput, reject) => {
    execFile(
      'git',
      [...args],
      { cwd, encoding: null, maxBuffer: MAX_GIT_OUTPUT_BYTES },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(new GitCommandError(error.message, stderr.toString('utf8').trim()));
          return;
        }
        resolveOutput(stdout);
      },
    );
  });
}

function normalizeGitPath(path: string): string {
  return path.trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

export function parseGitLog(output: string): GitCommit[] {
  const commits: GitCommit[] = [];

  for (const rawRecord of output.split(RECORD_SEPARATOR)) {
    const lines = rawRecord
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const header = lines.shift();
    if (header === undefined) {
      continue;
    }

    const [hash, timestampText, parentsText = ''] = header.split(FIELD_SEPARATOR);
    const timestamp = Number(timestampText);
    if (hash === undefined || hash.length === 0 || !Number.isSafeInteger(timestamp)) {
      throw new GitCommandError('Could not parse git log output', header);
    }

    const seen = new Set<string>();
    const files: string[] = [];
    for (const line of lines) {
      const path = normalizeGitPath(line);
      if (path.length > 0 && !seen.has(path)) {
        seen.add(path);
        files.push(path);
      }
    }

    commits.push({
      hash,
      parents: parentsText.split(' ').filter((parent) => parent.length > 0),
      timestamp,
      files,
    });
  }

  return commits;
}

export async function readGitHistory(options: GitHistoryOptions = {}): Promise<GitCommit[]> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const revision = options.revision ?? 'HEAD';
  const output = await runGit(
    [
      '-c',
      'core.quotePath=false',
      'log',
      revision,
      '--reverse',
      '--topo-order',
      `--format=${RECORD_SEPARATOR}%H${FIELD_SEPARATOR}%ct${FIELD_SEPARATOR}%P`,
      '--name-only',
      '--diff-merges=first-parent',
      '--no-renames',
    ],
    cwd,
  );

  return parseGitLog(output);
}

export async function getRepositoryRoot(cwd = process.cwd()): Promise<string> {
  return (await runGit(['rev-parse', '--show-toplevel'], resolve(cwd))).trim();
}

export async function listTrackedFiles(cwd = process.cwd()): Promise<string[]> {
  const output = await runGit(['ls-files', '-z'], resolve(cwd));
  return output
    .split('\0')
    .map(normalizeGitPath)
    .filter((path) => path.length > 0);
}

export async function listFilesAtRevision(
  revision: string,
  cwd = process.cwd(),
): Promise<string[]> {
  const output = await runGit(
    ['-c', 'core.quotePath=false', 'ls-tree', '-r', '-z', '--name-only', revision],
    resolve(cwd),
  );
  return output
    .split('\0')
    .map(normalizeGitPath)
    .filter((path) => path.length > 0);
}

export async function readFileAtRevision(
  revision: string,
  path: string,
  cwd = process.cwd(),
): Promise<Uint8Array> {
  return runGitBuffer(['show', `${revision}:${normalizeGitPath(path)}`], resolve(cwd));
}

export async function listWorkingTreeCandidates(cwd = process.cwd()): Promise<ContextCandidate[]> {
  const root = await getRepositoryRoot(cwd);
  const files = await listTrackedFiles(root);
  const candidates: ContextCandidate[] = [];

  for (const path of files) {
    try {
      const content = await readFile(resolve(root, ...path.split('/')));
      if (!isProbablyBinary(content)) {
        candidates.push({ path, estimatedTokens: estimateTokenCount(content) });
      }
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
  }

  return candidates;
}
