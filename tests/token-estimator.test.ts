import { describe, expect, it } from 'vitest';

import { estimateTokenCount, isProbablyBinary } from '../src/token-estimator.js';

describe('token estimation', () => {
  it('uses a deterministic UTF-8 byte estimate with a one-token minimum', () => {
    expect(estimateTokenCount('')).toBe(1);
    expect(estimateTokenCount('12345678')).toBe(2);
    expect(estimateTokenCount('你好')).toBe(2);
  });

  it('detects NUL bytes in the inspected prefix', () => {
    expect(isProbablyBinary(Buffer.from([65, 0, 66]))).toBe(true);
    expect(isProbablyBinary(Buffer.from('plain text'))).toBe(false);
  });
});
