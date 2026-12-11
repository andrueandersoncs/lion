/**
 * Bounded snapshot dependency tracking (`DependencyTracker`): O(1) opaque validity tokens rotated on matching `TxReport` mutations or any schema/rule/invariant change.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import type { LogicDatabase, TxReport } from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import {
  exceedsDependencyLimit,
  MAX_DEPENDENCY_GROUPS,
  MAX_DEPENDENCY_TERMS,
} from "@/logic/reference-kernel";

export interface DependencySelectorGroup {
  readonly excludeRelations?: readonly string[];
  readonly keyPrefixes?: readonly string[];
  readonly relations?: readonly string[];
}

export interface DependencyRegistration {
  readonly groups: readonly DependencySelectorGroup[];
  readonly id: string;
}

interface TrackedEntry {
  readonly groups: readonly DependencySelectorGroup[];
  readonly id: string;
  token: number;
}

const countSelectorTerms = (
  groups: readonly DependencySelectorGroup[]
): number => {
  let total = 0;
  for (const g of groups) {
    total +=
      (g.relations?.length ?? 0) +
      (g.keyPrefixes?.length ?? 0) +
      (g.excludeRelations?.length ?? 0);
  }
  return total;
};

const groupMatchesReport = (
  group: DependencySelectorGroup,
  report: TxReport,
  database?: LogicDatabase
): boolean => {
  const excluded =
    group.excludeRelations === undefined
      ? undefined
      : new Set(group.excludeRelations);
  const wantedRels =
    group.relations === undefined ? undefined : new Set(group.relations);
  const prefixes = group.keyPrefixes;
  for (const datom of report.txData) {
    if (excluded?.has(datom.relation)) {
      continue;
    }
    if (wantedRels !== undefined && !wantedRels.has(datom.relation)) {
      continue;
    }
    if (prefixes !== undefined && prefixes.length > 0) {
      const keyCol = database?.relations.get(datom.relation)?.key?.[0] ?? 0;
      const k = String(datom.tuple[keyCol] ?? "");
      if (!prefixes.some((p) => k.startsWith(p))) {
        continue;
      }
    }
    return true;
  }
  return false;
};

/** Bounded reactive dependency tracker issuing O(1) validity tokens for cached query/projection invalidation. */
export class DependencyTracker {
  private readonly entries = new Map<string, TrackedEntry>();

  private globalEpoch = 1;

  private unsubscribe: (() => void) | undefined;

  private attachedDb: LogicDatabase | undefined;

  attach(database: LogicDatabase): () => void {
    this.detach();
    this.attachedDb = database;
    const listener = (report: TxReport) => {
      this.onTxReport(report);
    };
    database.txListeners.add(listener);
    this.unsubscribe = () => {
      database.txListeners.delete(listener);
      this.attachedDb = undefined;
    };
    return this.unsubscribe;
  }

  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  /** Registers a bounded selector (<= 16 groups, <= 256 terms) and returns its initial opaque token. */
  register(
    id: string,
    groups: readonly DependencySelectorGroup[]
  ): Effect.Effect<string, LogicError> {
    const terms = countSelectorTerms(groups);
    if (exceedsDependencyLimit(groups.length, terms)) {
      return dbApiError(
        "dependency/register",
        "selector exceeds bounds",
        `groups=${groups.length}/${MAX_DEPENDENCY_GROUPS}, terms=${terms}/${MAX_DEPENDENCY_TERMS}`
      );
    }
    const entry: TrackedEntry = { groups, id, token: 1 };
    this.entries.set(id, entry);
    return Effect.succeed(`${this.globalEpoch}:${entry.token}`);
  }

  unregister(id: string): boolean {
    return this.entries.delete(id);
  }

  /** O(1) opaque validity token for registered selector `id` (changes iff a matching mutation or global schema/rule invalidation occurred). */
  tokenFor(id: string): string | undefined {
    const entry = this.entries.get(id);
    return entry === undefined
      ? undefined
      : `${this.globalEpoch}:${entry.token}`;
  }

  /** Rotates tokens for every selector matching `report`. */
  onTxReport(report: TxReport): readonly string[] {
    const invalidated: string[] = [];
    for (const entry of this.entries.values()) {
      if (
        entry.groups.length === 0 ||
        entry.groups.some((g) => groupMatchesReport(g, report, this.attachedDb))
      ) {
        entry.token += 1;
        invalidated.push(entry.id);
      }
    }
    return invalidated;
  }

  /** Invalidates every registered selector globally (called on schema/rule/invariant structural changes). */
  invalidateAll(): void {
    this.globalEpoch += 1;
  }
}
