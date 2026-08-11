const DEFAULT_BYTES_PER_TOKEN = 4;

export function isProbablyBinary(content: Uint8Array): boolean {
  const sampleLength = Math.min(content.byteLength, 8_192);
  for (let index = 0; index < sampleLength; index += 1) {
    if (content[index] === 0) {
      return true;
    }
  }
  return false;
}

export function estimateTokenCount(content: string | Uint8Array): number {
  const byteLength =
    typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength;
  return Math.max(1, Math.ceil(byteLength / DEFAULT_BYTES_PER_TOKEN));
}
