import {
  CoChangeGraph,
  estimateTokenCount,
  getRepositoryRoot,
  isProbablyBinary,
  listFilesAtRevision,
  readFileAtRevision,
  readGitHistory,
} from '../src/index.js';
import type { ContextCandidate, ContextPack, GitCommit } from '../src/index.js';

export type BenchmarkMethod = 'coChange' | 'recency';

export interface BenchmarkOptions {
  readonly budgetTokens: number;
  readonly repository?: string;
  readonly revision?: string;
}

export interface MethodMetrics {
  readonly hits: number;
  readonly recall: number;
  readonly selectedFiles: number;
  readonly tokenEfficiency: number;
  readonly tokenUtilization: number;
  readonly truthFiles: number;
  readonly usedTokens: number;
}

export interface CommitBenchmarkResult {
  readonly commit: string;
  readonly groundTruth: readonly string[];
  readonly methods: Readonly<Record<BenchmarkMethod, MethodMetrics>>;
  readonly parent: string;
  readonly selections: Readonly<Record<BenchmarkMethod, readonly string[]>>;
  readonly targetFile: string;
  readonly trainingCommits: number;
}

export interface BenchmarkReport {
  readonly budgetTokens: number;
  readonly evaluatedCommits: number;
  readonly historyCommits: number;
  readonly methods: Readonly<Record<BenchmarkMethod, MethodMetrics>>;
  readonly perCommit: readonly CommitBenchmarkResult[];
  readonly repository: string;
  readonly revision: string;
  readonly skippedCommits: number;
}

interface BenchmarkHistoryOptions {
  readonly budgetTokens: number;
  readonly history: readonly GitCommit[];
  readonly loadCandidates: (revision: string) => Promise<readonly ContextCandidate[]>;
  readonly repository: string;
  readonly revision: string;
}

interface MutableMethodTotals {
  hits: number;
  selectedFiles: number;
  truthFiles: number;
  usedTokens: number;
}

function uniqueGroundTruth(files: readonly string[], targetFile: string): string[] {
  return [...new Set(files.slice(1).filter((path) => path !== targetFile))];
}

function collectAncestorHashes(
  commit: GitCommit,
  commitsByHash: ReadonlyMap<string, GitCommit>,
  memo: Map<string, ReadonlySet<string>>,
): ReadonlySet<string> {
  const cached = memo.get(commit.hash);
  if (cached !== undefined) {
    return cached;
  }

  const ancestors = new Set<string>();
  for (const parentHash of commit.parents) {
    ancestors.add(parentHash);
    const parent = commitsByHash.get(parentHash);
    if (parent !== undefined) {
      for (const ancestorHash of collectAncestorHashes(parent, commitsByHash, memo)) {
        ancestors.add(ancestorHash);
      }
    }
  }

  memo.set(commit.hash, ancestors);
  return ancestors;
}

function buildTrainingState(
  history: readonly GitCommit[],
  ancestorHashes: ReadonlySet<string>,
): {
  graph: CoChangeGraph;
  lastChanged: ReadonlyMap<string, number>;
  trainingCommits: number;
} {
  const graph = new CoChangeGraph();
  const lastChanged = new Map<string, number>();
  let trainingCommits = 0;

  for (const commit of history) {
    if (!ancestorHashes.has(commit.hash)) {
      continue;
    }

    trainingCommits += 1;
    graph.addCommit(commit.files);
    for (const path of commit.files) {
      const previousTimestamp = lastChanged.get(path) ?? Number.NEGATIVE_INFINITY;
      lastChanged.set(path, Math.max(previousTimestamp, commit.timestamp));
    }
  }

  return { graph, lastChanged, trainingCommits };
}

function packByRecency(
  targetFile: string,
  candidates: readonly ContextCandidate[],
  lastChanged: ReadonlyMap<string, number>,
  budgetTokens: number,
): ContextPack {
  const uniqueCandidates = new Map<string, ContextCandidate>();
  for (const candidate of candidates) {
    if (
      candidate.path === targetFile ||
      !Number.isSafeInteger(candidate.estimatedTokens) ||
      candidate.estimatedTokens <= 0
    ) {
      continue;
    }

    const current = uniqueCandidates.get(candidate.path);
    if (current === undefined || candidate.estimatedTokens < current.estimatedTokens) {
      uniqueCandidates.set(candidate.path, candidate);
    }
  }

  const ranked = [...uniqueCandidates.values()].sort(
    (left, right) =>
      (lastChanged.get(right.path) ?? -1) - (lastChanged.get(left.path) ?? -1) ||
      left.path.localeCompare(right.path),
  );
  const files = [];
  let usedTokens = 0;

  for (const candidate of ranked) {
    if (usedTokens + candidate.estimatedTokens <= budgetTokens) {
      files.push({
        ...candidate,
        coChangeCount: 0,
        score: lastChanged.get(candidate.path) ?? -1,
        utilityPerToken: 0,
      });
      usedTokens += candidate.estimatedTokens;
    }
  }

  return {
    targetFile,
    budgetTokens,
    usedTokens,
    unspentTokens: budgetTokens - usedTokens,
    files,
  };
}

function measure(pack: ContextPack, groundTruth: readonly string[]): MethodMetrics {
  const truth = new Set(groundTruth);
  const hits = pack.files.reduce(
    (count, candidate) => count + (truth.has(candidate.path) ? 1 : 0),
    0,
  );

  return {
    hits,
    recall: groundTruth.length === 0 ? 0 : hits / groundTruth.length,
    selectedFiles: pack.files.length,
    tokenEfficiency: pack.usedTokens === 0 ? 0 : (hits * 1_000) / pack.usedTokens,
    tokenUtilization: pack.usedTokens / pack.budgetTokens,
    truthFiles: groundTruth.length,
    usedTokens: pack.usedTokens,
  };
}

function accumulate(totals: MutableMethodTotals, metrics: MethodMetrics): void {
  totals.hits += metrics.hits;
  totals.selectedFiles += metrics.selectedFiles;
  totals.truthFiles += metrics.truthFiles;
  totals.usedTokens += metrics.usedTokens;
}

function summarize(totals: MutableMethodTotals, budgetTokens: number, commits: number): MethodMetrics {
  const totalBudget = budgetTokens * commits;
  return {
    hits: totals.hits,
    recall: totals.truthFiles === 0 ? 0 : totals.hits / totals.truthFiles,
    selectedFiles: totals.selectedFiles,
    tokenEfficiency:
      totals.usedTokens === 0 ? 0 : (totals.hits * 1_000) / totals.usedTokens,
    tokenUtilization: totalBudget === 0 ? 0 : totals.usedTokens / totalBudget,
    truthFiles: totals.truthFiles,
    usedTokens: totals.usedTokens,
  };
}

export async function benchmarkHistory(options: BenchmarkHistoryOptions): Promise<BenchmarkReport> {
  if (!Number.isSafeInteger(options.budgetTokens) || options.budgetTokens <= 0) {
    throw new RangeError('budgetTokens must be a positive safe integer');
  }

  const perCommit: CommitBenchmarkResult[] = [];
  const commitsByHash = new Map(options.history.map((commit) => [commit.hash, commit]));
  const ancestorMemo = new Map<string, ReadonlySet<string>>();
  const totals: Record<BenchmarkMethod, MutableMethodTotals> = {
    coChange: { hits: 0, selectedFiles: 0, truthFiles: 0, usedTokens: 0 },
    recency: { hits: 0, selectedFiles: 0, truthFiles: 0, usedTokens: 0 },
  };

  for (const commit of options.history) {
    const targetFile = commit.files[0];
    const parent = commit.parents[0];
    const groundTruth =
      targetFile === undefined ? [] : uniqueGroundTruth(commit.files, targetFile);

    if (targetFile !== undefined && parent !== undefined && groundTruth.length > 0) {
      const ancestorHashes = collectAncestorHashes(commit, commitsByHash, ancestorMemo);
      const { graph, lastChanged, trainingCommits } = buildTrainingState(
        options.history,
        ancestorHashes,
      );
      const candidates = await options.loadCandidates(parent);
      const packs = {
        coChange: graph.recommend(targetFile, candidates, {
          budgetTokens: options.budgetTokens,
        }),
        recency: packByRecency(
          targetFile,
          candidates,
          lastChanged,
          options.budgetTokens,
        ),
      } satisfies Record<BenchmarkMethod, ContextPack>;
      const metrics = {
        coChange: measure(packs.coChange, groundTruth),
        recency: measure(packs.recency, groundTruth),
      } satisfies Record<BenchmarkMethod, MethodMetrics>;

      accumulate(totals.coChange, metrics.coChange);
      accumulate(totals.recency, metrics.recency);
      perCommit.push({
        commit: commit.hash,
        groundTruth,
        methods: metrics,
        parent,
        selections: {
          coChange: packs.coChange.files.map((file) => file.path),
          recency: packs.recency.files.map((file) => file.path),
        },
        targetFile,
        trainingCommits,
      });
    }
  }

  return {
    budgetTokens: options.budgetTokens,
    evaluatedCommits: perCommit.length,
    historyCommits: options.history.length,
    methods: {
      coChange: summarize(totals.coChange, options.budgetTokens, perCommit.length),
      recency: summarize(totals.recency, options.budgetTokens, perCommit.length),
    },
    perCommit,
    repository: options.repository,
    revision: options.revision,
    skippedCommits: options.history.length - perCommit.length,
  };
}

async function loadRevisionCandidates(
  repository: string,
  revision: string,
): Promise<ContextCandidate[]> {
  const files = await listFilesAtRevision(revision, repository);
  const candidates: ContextCandidate[] = [];

  for (const path of files) {
    const content = await readFileAtRevision(revision, path, repository);
    if (!isProbablyBinary(content)) {
      candidates.push({ path, estimatedTokens: estimateTokenCount(content) });
    }
  }

  return candidates;
}

export async function runBenchmark(options: BenchmarkOptions): Promise<BenchmarkReport> {
  const repository = await getRepositoryRoot(options.repository ?? process.cwd());
  const revision = options.revision ?? 'HEAD';
  const history = await readGitHistory({ cwd: repository, revision });

  return benchmarkHistory({
    budgetTokens: options.budgetTokens,
    history,
    loadCandidates: (parent) => loadRevisionCandidates(repository, parent),
    repository,
    revision,
  });
}
