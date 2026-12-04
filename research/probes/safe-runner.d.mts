export declare function collectCitedResearchSources(
  repoRoot?: string
): Set<string>;

export declare function emitOrSnapshot(
  repoRoot: string,
  defaultRelPath: string,
  content: string,
  argv?: readonly string[]
): { readonly path: string | undefined; readonly written: boolean };
