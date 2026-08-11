import { describe, expect, it } from 'vitest';

import { parseGitLog } from '../src/git-history.js';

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
});
