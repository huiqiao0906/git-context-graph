import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseGitLog, readGitHistory } from '../src/git-history.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe('parseGitLog', () => {
  it('preserves commit and file order while removing duplicate paths', () => {
    const output = [
      '\u001eaaa\u001f100\u001f',
      '',
      'src/first.ts',
      'src/second.ts',
      'src/first.ts',
      '\u001ebbb\u001f200\u001faaa',
      '',
      'README.md',
      '',
    ].join('\n');

    expect(parseGitLog(output)).toEqual([
      {
        hash: 'aaa',
        parents: [],
        timestamp: 100,
        files: ['src/first.ts', 'src/second.ts'],
      },
      {
        hash: 'bbb',
        parents: ['aaa'],
        timestamp: 200,
        files: ['README.md'],
      },
    ]);
  });

  it('retains empty commits so callers can reconstruct the complete parent chain', async () => {
    const repository = await mkdtemp(join(tmpdir(), 'git-context-graph-'));
    temporaryDirectories.push(repository);
    const git = (...args: readonly string[]): void => {
      execFileSync('git', [...args], { cwd: repository, stdio: 'ignore' });
    };

    git('init', '--initial-branch=main');
    git('config', 'user.name', 'Test User');
    git('config', 'user.email', 'test@example.com');
    git('commit', '--allow-empty', '-m', 'root');
    git('commit', '--allow-empty', '-m', 'bridge');
    git('commit', '--allow-empty', '-m', 'head');

    const history = await readGitHistory({ cwd: repository });

    expect(history).toHaveLength(3);
    expect(history.map((commit) => commit.files)).toEqual([[], [], []]);
    expect(history[2]?.parents).toEqual([history[1]?.hash]);
  });

  it('reads merge changes against the first parent used by the benchmark snapshot', async () => {
    const repository = await mkdtemp(join(tmpdir(), 'git-context-graph-'));
    temporaryDirectories.push(repository);
    const git = (...args: readonly string[]): void => {
      execFileSync('git', [...args], { cwd: repository, stdio: 'ignore' });
    };

    git('init', '--initial-branch=main');
    git('config', 'user.name', 'Test User');
    git('config', 'user.email', 'test@example.com');
    await writeFile(join(repository, 'root.txt'), 'root\n', 'utf8');
    git('add', 'root.txt');
    git('commit', '-m', 'root');
    git('switch', '-c', 'feature');
    await writeFile(join(repository, 'feature.txt'), 'feature\n', 'utf8');
    git('add', 'feature.txt');
    git('commit', '-m', 'feature');
    git('switch', 'main');
    await writeFile(join(repository, 'main.txt'), 'main\n', 'utf8');
    git('add', 'main.txt');
    git('commit', '-m', 'main');
    git('merge', '--no-ff', 'feature', '-m', 'merge feature');

    const history = await readGitHistory({ cwd: repository });
    const mergeCommit = history.at(-1);

    expect(mergeCommit?.parents).toHaveLength(2);
    expect(mergeCommit?.files).toEqual(['feature.txt']);
  });
});
