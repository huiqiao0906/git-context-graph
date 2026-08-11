import type {
  AssociationScore,
  ContextCandidate,
  ContextPack,
  ContextSelection,
  RecommendOptions,
} from './types.js';

function normalizePath(filePath: string): string {
  return filePath.trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

function uniquePaths(files: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const file of files) {
    const normalized = normalizePath(file);
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

function compareSelections(left: ContextSelection, right: ContextSelection): number {
  return (
    right.utilityPerToken - left.utilityPerToken ||
    right.score - left.score ||
    right.coChangeCount - left.coChangeCount ||
    left.path.localeCompare(right.path)
  );
}

export class CoChangeGraph {
  readonly #commitCounts = new Map<string, number>();
  readonly #edges = new Map<string, Map<string, number>>();
  #commitCount = 0;

  get commitCount(): number {
    return this.#commitCount;
  }

  get fileCount(): number {
    return this.#commitCounts.size;
  }

  addCommit(files: readonly string[]): void {
    const uniqueFiles = uniquePaths(files);
    if (uniqueFiles.length === 0) {
      return;
    }

    this.#commitCount += 1;

    for (const file of uniqueFiles) {
      this.#commitCounts.set(file, (this.#commitCounts.get(file) ?? 0) + 1);
      if (!this.#edges.has(file)) {
        this.#edges.set(file, new Map());
      }
    }

    for (let leftIndex = 0; leftIndex < uniqueFiles.length; leftIndex += 1) {
      const left = uniqueFiles[leftIndex];
      if (left === undefined) {
        continue;
      }

      for (let rightIndex = leftIndex + 1; rightIndex < uniqueFiles.length; rightIndex += 1) {
        const right = uniqueFiles[rightIndex];
        if (right === undefined) {
          continue;
        }

        this.#incrementEdge(left, right);
        this.#incrementEdge(right, left);
      }
    }
  }

  association(leftPath: string, rightPath: string): AssociationScore {
    const left = normalizePath(leftPath);
    const right = normalizePath(rightPath);
    const coChangeCount = this.#edges.get(left)?.get(right) ?? 0;
    const leftCount = this.#commitCounts.get(left) ?? 0;
    const rightCount = this.#commitCounts.get(right) ?? 0;

    if (coChangeCount === 0 || leftCount === 0 || rightCount === 0) {
      return { coChangeCount: 0, score: 0 };
    }

    return {
      coChangeCount,
      score: coChangeCount / Math.sqrt(leftCount * rightCount),
    };
  }

  recommend(
    targetFile: string,
    candidates: readonly ContextCandidate[],
    options: RecommendOptions,
  ): ContextPack {
    if (!Number.isSafeInteger(options.budgetTokens) || options.budgetTokens <= 0) {
      throw new RangeError('budgetTokens must be a positive safe integer');
    }

    const maxFiles = options.maxFiles ?? Number.POSITIVE_INFINITY;
    if (!(maxFiles === Number.POSITIVE_INFINITY || (Number.isSafeInteger(maxFiles) && maxFiles > 0))) {
      throw new RangeError('maxFiles must be a positive safe integer when provided');
    }

    const normalizedTarget = normalizePath(targetFile);
    const uniqueCandidates = new Map<string, ContextCandidate>();

    for (const candidate of candidates) {
      const path = normalizePath(candidate.path);
      if (
        path.length === 0 ||
        path === normalizedTarget ||
        !Number.isSafeInteger(candidate.estimatedTokens) ||
        candidate.estimatedTokens <= 0
      ) {
        continue;
      }

      const current = uniqueCandidates.get(path);
      if (current === undefined || candidate.estimatedTokens < current.estimatedTokens) {
        uniqueCandidates.set(path, { path, estimatedTokens: candidate.estimatedTokens });
      }
    }

    const ranked: ContextSelection[] = [];
    for (const candidate of uniqueCandidates.values()) {
      const association = this.association(normalizedTarget, candidate.path);
      if (association.score <= 0) {
        continue;
      }

      ranked.push({
        ...candidate,
        ...association,
        utilityPerToken: association.score / candidate.estimatedTokens,
      });
    }

    ranked.sort(compareSelections);

    const files: ContextSelection[] = [];
    let usedTokens = 0;

    for (const candidate of ranked) {
      if (files.length >= maxFiles) {
        break;
      }

      if (usedTokens + candidate.estimatedTokens <= options.budgetTokens) {
        files.push(candidate);
        usedTokens += candidate.estimatedTokens;
      }
    }

    return {
      targetFile: normalizedTarget,
      budgetTokens: options.budgetTokens,
      usedTokens,
      unspentTokens: options.budgetTokens - usedTokens,
      files,
    };
  }

  #incrementEdge(source: string, target: string): void {
    const neighbors = this.#edges.get(source);
    if (neighbors === undefined) {
      throw new Error(`Missing graph node for ${source}`);
    }
    neighbors.set(target, (neighbors.get(target) ?? 0) + 1);
  }
}
