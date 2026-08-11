export interface GitCommit {
  readonly hash: string;
  readonly parents: readonly string[];
  readonly timestamp: number;
  readonly files: readonly string[];
}

export interface ContextCandidate {
  readonly path: string;
  readonly estimatedTokens: number;
}

export interface ContextSelection extends ContextCandidate {
  readonly coChangeCount: number;
  readonly score: number;
  readonly utilityPerToken: number;
}

export interface ContextPack {
  readonly targetFile: string;
  readonly budgetTokens: number;
  readonly usedTokens: number;
  readonly unspentTokens: number;
  readonly files: readonly ContextSelection[];
}

export interface RecommendOptions {
  readonly budgetTokens: number;
  readonly maxFiles?: number;
}

export interface AssociationScore {
  readonly coChangeCount: number;
  readonly score: number;
}

export interface GitHistoryOptions {
  readonly cwd?: string;
  readonly revision?: string;
}
