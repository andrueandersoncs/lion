/**
 * Multi-tenant actor host with automatic LRU eviction and idle hibernation
 * (Cloudflare Durable Objects / Rivet Actor pattern) backed by a shared
 * prefix-isolated `ObjectStore` (SQLite, FS, S3, R2, or Durable Object KV).
 */
import { randomBytes } from "node:crypto";
import { LogicError } from "@lionlang/core/errors/evaluation";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation/sandbox";
import { decodeWire } from "@lionlang/core/evaluation/wire";
import {
  type JournaledDatabase,
  openJournal,
} from "@lionlang/core/logic/journal";
import {
  type ObjectStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { saveDatabase } from "@lionlang/core/logic/snapshot";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { LionRuntimeSession } from "./mcp.ts";
import { needsLruEviction, shouldHibernateTenant } from "./tenants-kernel.ts";

const VALID_TENANT_ID = /^[a-zA-Z0-9._-]{1,64}$/;
const SUPERVISOR_TENANT = "_supervisor";

const ADJECTIVES = [
  "amber",
  "brisk",
  "calm",
  "crisp",
  "ember",
  "lucid",
  "quiet",
  "swift",
] as const;

const NOUNS = [
  "cedar",
  "falcon",
  "fox",
  "harbor",
  "lynx",
  "otter",
  "ridge",
  "spruce",
] as const;

const SUPERVISOR_SCHEMA: readonly unknown[] = [
  "begin",
  [
    "relation",
    "thread",
    [
      "id",
      "parent",
      "actor",
      "instance",
      "name",
      "parent_base_revision",
      "child_base_revision",
      "created_at",
    ],
    { key: ["id"] },
  ],
  ["relation", "thread_scope", ["scope_key", "id"], { key: ["scope_key"] }],
  ["relation", "ancestor", ["anc", "desc"]],
  [
    "rule",
    ["ancestor", "?p", "?c"],
    ["thread", "?c", "?p", "?_", "?_", "?_", "?_", "?_", "?_"],
    ["boolean/not", ["value/null?", "?p"]],
  ],
  [
    "rule",
    ["ancestor", "?a", "?c"],
    ["ancestor", "?a", "?p"],
    ["thread", "?c", "?p", "?_", "?_", "?_", "?_", "?_", "?_"],
  ],
  ["invariant", ["ancestor", "?x", "?x"], { assert: "none" }],
];

export interface ThreadRecord {
  readonly actor: string;
  readonly childBaseRevision: number;
  readonly createdAtMs: number;
  readonly id: string;
  readonly instance: string;
  readonly name: string;
  readonly parent: string | null;
  readonly parentBaseRevision: number;
}

export interface ThreadLineage {
  readonly ancestors: readonly string[];
  readonly children: readonly ThreadRecord[];
  readonly depth: number;
  readonly thread: ThreadRecord;
}

export interface MergeThreadResult {
  readonly changed: boolean;
  readonly childId: string;
  readonly deduplicated?: boolean;
  readonly mergedEntries: number;
  readonly parentId: string;
  readonly parentRevision: number;
}

const generateFriendlySlug = (): string => {
  const bytes = randomBytes(4);
  const adj = ADJECTIVES[(bytes[0] ?? 0) % ADJECTIVES.length] ?? "quiet";
  const noun = NOUNS[(bytes[1] ?? 0) % NOUNS.length] ?? "fox";
  const token = bytes.subarray(2, 4).toString("hex");
  return `${adj}-${noun}-${token}`;
};

const toThreadRecord = (row: Record<string, unknown>): ThreadRecord => ({
  actor: String(row.actor),
  childBaseRevision: Number(row.child_base_revision ?? 0),
  createdAtMs: Number(row.created_at ?? 0),
  id: String(row.id),
  instance: String(row.instance),
  name: String(row.name),
  parent: typeof row.parent === "string" ? row.parent : null,
  parentBaseRevision: Number(row.parent_base_revision ?? 0),
});

export interface TenantHostOptions {
  /** Key prefix under which per-tenant journals live (default `"tenants/"`). */
  readonly basePrefix?: string;
  /** Compact a tenant's journal before hibernating so next wake replays 0 WAL frames (default true). */
  readonly compactOnHibernate?: boolean;
  readonly environment?: Record<string, unknown>;
  /** Idle duration in ms before `hibernateIdle` passivates a tenant (default 60_000). */
  readonly idleTimeoutMs?: number;
  readonly limits?: ExecutionLimits;
  /** Maximum concurrently awake tenants in memory before LRU hibernation (default 128). */
  readonly maxActiveTenants?: number;
  readonly objectStore: ObjectStore;
  readonly permissions?: DatabasePermissions;
}

export interface ActiveTenantInfo {
  readonly lastAccessMs: number;
  readonly revision: number;
  readonly tenantId: string;
  readonly wokeAtMs: number;
}

export interface TenantSummary {
  readonly active: readonly ActiveTenantInfo[];
  readonly hibernated: readonly string[];
  readonly idleTimeoutMs: number;
  readonly maxActiveTenants: number;
}

export interface HibernateResult {
  readonly compacted: boolean;
  readonly hibernated: boolean;
  readonly revision: number | undefined;
  readonly tenantId: string;
}

interface ActiveSlot {
  inFlightCount: number;
  lastAccessMs: number;
  readonly session: LionRuntimeSession;
  readonly wokeAtMs: number;
}

const normalizeBasePrefix = (prefix: string): string => {
  if (prefix === "" || prefix.endsWith("/")) {
    return prefix;
  }
  return `${prefix}/`;
};

/**
 * Validates that a tenant identifier is safe for object-store prefixing.
 */
export const validateTenantId = (tenantId: string): string | undefined => {
  if (
    !VALID_TENANT_ID.test(tenantId) ||
    tenantId === "." ||
    tenantId === ".."
  ) {
    return `Invalid tenant id "${tenantId}": expected 1-64 characters of [a-zA-Z0-9._-].`;
  }
  return undefined;
};

/**
 * Manages isolated per-tenant `LionRuntimeSession` actors over a single shared
 * `ObjectStore`, waking tenants on demand, coalescing concurrent cold starts,
 * and hibernating idle or LRU-evicted tenants back to durable storage.
 */
export class TenantHost {
  readonly basePrefix: string;
  readonly compactOnHibernate: boolean;
  readonly idleTimeoutMs: number;
  readonly maxActiveTenants: number;
  readonly objectStore: ObjectStore;
  private readonly environment: Record<string, unknown> | undefined;
  private readonly limits: ExecutionLimits | undefined;
  private readonly permissions: DatabasePermissions | undefined;
  private readonly active = new Map<string, ActiveSlot>();
  private readonly waking = new Map<string, Promise<LionRuntimeSession>>();
  private supervisorPromise: Promise<JournaledDatabase> | undefined;

  constructor(options: TenantHostOptions) {
    this.objectStore = options.objectStore;
    this.basePrefix = normalizeBasePrefix(options.basePrefix ?? "tenants/");
    this.compactOnHibernate = options.compactOnHibernate ?? true;
    this.idleTimeoutMs = Math.max(1, options.idleTimeoutMs ?? 60_000);
    this.maxActiveTenants = Math.max(1, options.maxActiveTenants ?? 128);
    this.environment = options.environment;
    this.limits = options.limits;
    this.permissions = options.permissions;
  }

  get activeCount(): number {
    return this.active.size;
  }

  isActive(tenantId: string): boolean {
    return this.active.has(tenantId);
  }

  private tenantPrefix(tenantId: string): string {
    return `${this.basePrefix}${tenantId}/`;
  }

  private touch(tenantId: string, slot: ActiveSlot, nowMs: number): void {
    slot.lastAccessMs = nowMs;
    this.active.delete(tenantId);
    this.active.set(tenantId, slot);
  }

  /**
   * Returns an active `LionRuntimeSession` for `tenantId`, waking it from
   * durable storage if hibernated and evicting the LRU tenant if at capacity.
   */
  async getOrWake(
    tenantId: string,
    nowMs = Date.now()
  ): Promise<LionRuntimeSession> {
    const problem = validateTenantId(tenantId);
    if (problem !== undefined) {
      throw new LogicError({ message: problem });
    }
    const existing = this.active.get(tenantId);
    if (existing !== undefined) {
      this.touch(tenantId, existing, nowMs);
      return existing.session;
    }
    const pending = this.waking.get(tenantId);
    if (pending !== undefined) {
      return await pending;
    }
    const wakePromise = this.wakeTenant(tenantId, nowMs).finally(() => {
      this.waking.delete(tenantId);
    });
    this.waking.set(tenantId, wakePromise);
    return await wakePromise;
  }

  /**
   * Acquires an in-flight lease on `tenantId` for the duration of `fn`,
   * preventing idle or LRU hibernation from evicting an active tenant mid-request.
   */
  async withTenant<T>(
    tenantId: string,
    fn: (session: LionRuntimeSession) => Promise<T>,
    nowMs = Date.now()
  ): Promise<T> {
    const session = await this.getOrWake(tenantId, nowMs);
    const slot = this.active.get(tenantId);
    if (slot !== undefined) {
      slot.inFlightCount += 1;
    }
    try {
      return await fn(session);
    } finally {
      if (slot !== undefined) {
        slot.inFlightCount = Math.max(0, slot.inFlightCount - 1);
        slot.lastAccessMs = Date.now();
      }
    }
  }

  private oldestEvictableTenant(): string | undefined {
    for (const [id, slot] of this.active) {
      if (slot.inFlightCount === 0) {
        return id;
      }
    }
    return undefined;
  }

  private async wakeTenant(
    tenantId: string,
    nowMs: number
  ): Promise<LionRuntimeSession> {
    while (needsLruEviction(this.active.size, this.maxActiveTenants)) {
      const oldestId = this.oldestEvictableTenant();
      if (oldestId === undefined) {
        break;
      }
      await this.hibernate(oldestId);
    }
    const journalStore = await Effect.runPromise(
      openObjectStoreJournal(this.objectStore, this.tenantPrefix(tenantId))
    );
    const session = await Effect.runPromise(
      LionRuntimeSession.create({
        ...(this.environment === undefined
          ? {}
          : { environment: { ...this.environment } }),
        ...(this.limits === undefined ? {} : { limits: this.limits }),
        objectStoreJournal: journalStore,
        ...(this.permissions === undefined
          ? {}
          : { permissions: this.permissions }),
        store: journalStore,
      })
    );
    this.active.set(tenantId, {
      inFlightCount: 0,
      lastAccessMs: nowMs,
      session,
      wokeAtMs: nowMs,
    });
    return session;
  }

  /** Passivates `tenantId`, skipping eviction while requests are in flight unless `force` is true. */
  async hibernate(tenantId: string, force = false): Promise<HibernateResult> {
    const slot = this.active.get(tenantId);
    if (slot === undefined) {
      return {
        compacted: false,
        hibernated: false,
        revision: undefined,
        tenantId,
      };
    }
    if (!force && slot.inFlightCount > 0) {
      return {
        compacted: false,
        hibernated: false,
        revision: slot.session.revision,
        tenantId,
      };
    }
    this.active.delete(tenantId);
    let compacted = false;
    const revision = slot.session.revision;
    if (this.compactOnHibernate && revision > 0) {
      await Effect.runPromise(slot.session.compact(false));
      compacted = true;
    }
    return {
      compacted,
      hibernated: true,
      revision,
      tenantId,
    };
  }

  /** Hibernates every active tenant idle for at least `idleTimeoutMs` with zero in-flight requests. */
  async hibernateIdle(nowMs = Date.now()): Promise<readonly string[]> {
    const idleIds: string[] = [];
    for (const [tenantId, slot] of this.active) {
      if (
        shouldHibernateTenant(
          nowMs,
          slot.lastAccessMs,
          this.idleTimeoutMs,
          slot.inFlightCount
        )
      ) {
        idleIds.push(tenantId);
      }
    }
    const hibernated: string[] = [];
    for (const tenantId of idleIds) {
      const res = await this.hibernate(tenantId);
      if (res.hibernated) {
        hibernated.push(tenantId);
      }
    }
    return hibernated;
  }

  /** Lists all active and persisted hibernated tenants under `basePrefix`. */
  async listTenants(): Promise<TenantSummary> {
    const keys = await Effect.runPromise(
      this.objectStore.list(this.basePrefix)
    );
    const persisted = new Set<string>();
    for (const key of keys) {
      const rest = key.slice(this.basePrefix.length);
      const slash = rest.indexOf("/");
      if (slash > 0) {
        const tenant = rest.slice(0, slash);
        if (tenant !== SUPERVISOR_TENANT) {
          persisted.add(tenant);
        }
      }
    }
    const activeList: ActiveTenantInfo[] = [];
    for (const [tenantId, slot] of this.active) {
      activeList.push({
        lastAccessMs: slot.lastAccessMs,
        revision: slot.session.revision,
        tenantId,
        wokeAtMs: slot.wokeAtMs,
      });
      persisted.delete(tenantId);
    }
    activeList.sort((a, b) => a.tenantId.localeCompare(b.tenantId));
    return {
      active: activeList,
      hibernated: [...persisted].sort(),
      idleTimeoutMs: this.idleTimeoutMs,
      maxActiveTenants: this.maxActiveTenants,
    };
  }

  private getSupervisor(): Promise<JournaledDatabase> {
    const self = this;
    this.supervisorPromise ??= Effect.runPromise(
      Effect.gen(function* () {
        const journalStore = yield* openObjectStoreJournal(
          self.objectStore,
          self.tenantPrefix(SUPERVISOR_TENANT)
        );
        const journal = yield* openJournal(journalStore, { ...safeStdlib });
        if (journal.revision === 0) {
          yield* journal.commit(SUPERVISOR_SCHEMA);
        }
        return journal;
      })
    );
    return this.supervisorPromise;
  }

  private async lookupThreadById(
    supervisor: JournaledDatabase,
    threadId: string
  ): Promise<ThreadRecord | undefined> {
    const rows = (await Effect.runPromise(
      supervisor.read([
        "query",
        [
          "thread",
          threadId,
          "?parent",
          "?actor",
          "?instance",
          "?name",
          "?parent_base_revision",
          "?child_base_revision",
          "?created_at",
        ],
      ])
    )) as readonly Record<string, unknown>[];
    const row = rows[0];
    return row === undefined
      ? undefined
      : toThreadRecord({ ...row, id: threadId });
  }

  private async lookupThreadByScope(
    supervisor: JournaledDatabase,
    scopeKey: string
  ): Promise<ThreadRecord | undefined> {
    const ids = (await Effect.runPromise(
      supervisor.read(["find", "?id", ["thread_scope", scopeKey, "?id"]])
    )) as readonly string[];
    const id = ids[0];
    return id === undefined
      ? undefined
      : await this.lookupThreadById(supervisor, id);
  }

  /**
   * Allocates (or reuses by `(actor, instance, name)`) a root actor thread
   * tracked in the supervisor Lion database.
   */
  async allocateRootThread(options: {
    readonly actor?: string;
    readonly instance: string;
    readonly name?: string;
  }): Promise<ThreadRecord> {
    const actor = options.actor ?? "default";
    const instance = options.instance;
    const actorErr = validateTenantId(actor);
    if (actorErr !== undefined) {
      throw new LogicError({ message: `Invalid actor: ${actorErr}` });
    }
    const instErr = validateTenantId(instance);
    if (instErr !== undefined) {
      throw new LogicError({ message: `Invalid instance: ${instErr}` });
    }
    const supervisor = await this.getSupervisor();
    if (options.name !== undefined) {
      const existing = await this.lookupThreadByScope(
        supervisor,
        `${actor}:${instance}::${options.name}`
      );
      if (existing !== undefined) {
        return existing;
      }
    }
    const name = options.name ?? generateFriendlySlug();
    const scopeKey = `${actor}:${instance}::${name}`;
    const id = `th-${generateFriendlySlug()}`;
    const createdAtMs = Date.now();
    await Effect.runPromise(
      supervisor.commit(
        [
          "begin",
          [
            "fact",
            ["thread", id, null, actor, instance, name, 0, 0, createdAtMs],
            ["thread_scope", scopeKey, id],
          ],
        ],
        { idempotencyKey: `alloc:${scopeKey}` }
      )
    );
    return {
      actor,
      childBaseRevision: 0,
      createdAtMs,
      id,
      instance,
      name,
      parent: null,
      parentBaseRevision: 0,
    };
  }

  /**
   * Allocates a child thread under `parentThreadId`, recording lineage in the
   * supervisor Lion DB and (when `forkState !== false`) initializing the child
   * tenant with a copy-on-write snapshot of the parent's current database.
   */
  async allocateChildThread(options: {
    readonly forkState?: boolean;
    readonly name?: string;
    readonly parentThreadId: string;
  }): Promise<ThreadRecord> {
    const supervisor = await this.getSupervisor();
    const parent = await this.lookupThreadById(
      supervisor,
      options.parentThreadId
    );
    if (parent === undefined) {
      throw new LogicError({
        message: `Unknown parent thread "${options.parentThreadId}".`,
      });
    }
    if (options.name !== undefined) {
      const existing = await this.lookupThreadByScope(
        supervisor,
        `${parent.actor}:${parent.instance}:${parent.id}:${options.name}`
      );
      if (existing !== undefined) {
        return existing;
      }
    }
    const name = options.name ?? generateFriendlySlug();
    const scopeKey = `${parent.actor}:${parent.instance}:${parent.id}:${name}`;
    const id = `th-${generateFriendlySlug()}`;
    const parentSession = await this.getOrWake(parent.id);
    const parentBaseRevision = parentSession.revision;
    let childBaseRevision = 0;

    if (options.forkState !== false && parentSession.journal !== undefined) {
      if (
        parentBaseRevision > 0 &&
        parentSession.objectStoreJournal !== undefined
      ) {
        await Effect.runPromise(
          parentSession.cloneStore(this.tenantPrefix(id))
        );
        const childSession = await this.getOrWake(id);
        childBaseRevision = childSession.revision;
      } else {
        const childSession = await this.getOrWake(id);
        if (childSession.journal !== undefined && parentBaseRevision > 0) {
          const snapshot = await Effect.runPromise(
            saveDatabase(parentSession.journal.database)
          );
          const seeded = await Effect.runPromise(
            childSession.journal.commit(snapshot, {
              idempotencyKey: `fork-seed:${id}`,
            })
          );
          childBaseRevision = seeded.revision;
        }
      }
    }

    const createdAtMs = Date.now();
    await Effect.runPromise(
      supervisor.commit(
        [
          "begin",
          [
            "fact",
            [
              "thread",
              id,
              parent.id,
              parent.actor,
              parent.instance,
              name,
              parentBaseRevision,
              childBaseRevision,
              createdAtMs,
            ],
            ["thread_scope", scopeKey, id],
          ],
        ],
        { idempotencyKey: `alloc:${scopeKey}` }
      )
    );
    return {
      actor: parent.actor,
      childBaseRevision,
      createdAtMs,
      id,
      instance: parent.instance,
      name,
      parent: parent.id,
      parentBaseRevision,
    };
  }

  /**
   * Atomically merges all commits recorded on `childThreadId` since its fork
   * base revision back into its parent thread, enforced by the parent's Lion
   * invariants and optional `expectedRevision` / `idempotencyKey`.
   */
  async mergeChildThread(
    childThreadId: string,
    options: {
      readonly idempotencyKey?: string;
      readonly requireBaseRevision?: boolean;
    } = {}
  ): Promise<MergeThreadResult> {
    const supervisor = await this.getSupervisor();
    const child = await this.lookupThreadById(supervisor, childThreadId);
    if (child === undefined) {
      throw new LogicError({
        message: `Unknown thread "${childThreadId}".`,
      });
    }
    if (child.parent === null) {
      throw new LogicError({
        message: `Thread "${childThreadId}" is a root thread and has no parent to merge into.`,
      });
    }
    const parentSession = await this.getOrWake(child.parent);
    const childSession = await this.getOrWake(child.id);
    if (
      parentSession.journal === undefined ||
      childSession.journal === undefined
    ) {
      throw new LogicError({
        message: "Both parent and child threads must be writable journals.",
      });
    }
    const entries = await Effect.runPromise(
      childSession.journal.store.readRange(child.childBaseRevision)
    );
    const programs = await Effect.runPromise(
      Effect.forEach(entries, (entry) => decodeWire(entry.program))
    );
    let combined: unknown = null;
    if (programs.length === 1) {
      combined = programs[0];
    } else if (programs.length > 1) {
      combined = ["begin", ...programs];
    }
    const expectedRevision =
      options.requireBaseRevision === false
        ? undefined
        : child.parentBaseRevision;
    const committed = await Effect.runPromise(
      parentSession.journal.commit(combined, {
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(options.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: options.idempotencyKey }),
      })
    );
    return {
      changed: committed.changed,
      childId: child.id,
      ...(committed.deduplicated === true ? { deduplicated: true } : {}),
      mergedEntries: entries.length,
      parentId: child.parent,
      parentRevision: committed.revision,
    };
  }

  /** Returns a thread's supervisor record, ancestor chain, depth, and direct children. */
  async getThreadLineage(threadId: string): Promise<ThreadLineage> {
    const supervisor = await this.getSupervisor();
    const thread = await this.lookupThreadById(supervisor, threadId);
    if (thread === undefined) {
      throw new LogicError({ message: `Unknown thread "${threadId}".` });
    }
    const ancestors = (await Effect.runPromise(
      supervisor.read(["find", "?a", ["ancestor", "?a", threadId]])
    )) as readonly string[];
    const childRows = (await Effect.runPromise(
      supervisor.read([
        "query",
        [
          "thread",
          "?id",
          threadId,
          "?actor",
          "?instance",
          "?name",
          "?parent_base_revision",
          "?child_base_revision",
          "?created_at",
        ],
        { order: "created_at" },
      ])
    )) as readonly Record<string, unknown>[];
    return {
      ancestors,
      children: childRows.map((row) =>
        toThreadRecord({ ...row, parent: threadId })
      ),
      depth: ancestors.length,
      thread,
    };
  }

  /** Lists all threads registered in the supervisor Lion database. */
  async listThreads(
    filter: { readonly actor?: string; readonly instance?: string } = {}
  ): Promise<readonly ThreadRecord[]> {
    const supervisor = await this.getSupervisor();
    const rows = (await Effect.runPromise(
      supervisor.read([
        "query",
        [
          "thread",
          "?id",
          "?parent",
          filter.actor ?? "?actor",
          filter.instance ?? "?instance",
          "?name",
          "?parent_base_revision",
          "?child_base_revision",
          "?created_at",
        ],
        { order: "created_at" },
      ])
    )) as readonly Record<string, unknown>[];
    return rows.map((row) =>
      toThreadRecord({
        ...row,
        ...(filter.actor === undefined ? {} : { actor: filter.actor }),
        ...(filter.instance === undefined ? {} : { instance: filter.instance }),
      })
    );
  }

  /** Hibernates all active tenants gracefully. */
  async close(): Promise<void> {
    for (const tenantId of [...this.active.keys()]) {
      await this.hibernate(tenantId, true);
    }
  }
}
