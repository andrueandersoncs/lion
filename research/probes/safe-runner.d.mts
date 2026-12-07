export interface CollectCitedResearchSourcesOptions {
  readonly includeModel?: boolean;
}

export interface ProbeHeaderOptions {
  readonly day?: string;
  readonly title?: string;
}

export interface ProbeHeaderInfo {
  readonly cliVersion: string;
  readonly commit: string;
  readonly coreVersion: string;
  readonly day: string;
  readonly line: string;
}

export interface TimedProbeResult<T> {
  readonly maxMs: number;
  readonly medianMs: number;
  readonly minMs: number;
  readonly ms: number;
  readonly result: T;
  readonly samples: readonly number[];
}

export declare function collectCitedResearchSources(
  repoRoot?: string,
  options?: CollectCitedResearchSourcesOptions
): Set<string>;

export declare function emitOrSnapshot(
  repoRoot: string,
  defaultRelPath: string,
  content: string,
  argv?: readonly string[]
): { readonly path: string | undefined; readonly written: boolean };

export declare function probeHeader(
  repoRoot?: string,
  options?: ProbeHeaderOptions
): ProbeHeaderInfo;

export declare function measureMs<T>(
  fn: (iteration: number) => T,
  runs?: number
): TimedProbeResult<T>;

export declare function measureMsAsync<T>(
  fn: (iteration: number) => Promise<T>,
  runs?: number
): Promise<TimedProbeResult<T>>;
