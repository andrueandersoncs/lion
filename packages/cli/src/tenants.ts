/**
 * Multi-tenant actor host with automatic LRU eviction and idle hibernation
 * (Cloudflare Durable Objects / Rivet Actor pattern) backed by a shared
 * prefix-isolated `ObjectStore` (SQLite, FS, S3, R2, or Durable Object KV).
 */
import { LogicError } from "@lionlang/core/errors/evaluation";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation/sandbox";
import {
  type ObjectStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { LionRuntimeSession } from "./mcp.ts";

const VALID_TENANT_ID = /^[a-zA-Z0-9._-]{1,64}$/;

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

  private async wakeTenant(
    tenantId: string,
    nowMs: number
  ): Promise<LionRuntimeSession> {
    while (this.active.size >= this.maxActiveTenants) {
      const oldestId = this.active.keys().next().value;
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
      lastAccessMs: nowMs,
      session,
      wokeAtMs: nowMs,
    });
    return session;
  }

  /** Passivates `tenantId`, optionally compacting its journal before releasing memory. */
  async hibernate(tenantId: string): Promise<HibernateResult> {
    const slot = this.active.get(tenantId);
    if (slot === undefined) {
      return {
        compacted: false,
        hibernated: false,
        revision: undefined,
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

  /** Hibernates every active tenant idle for at least `idleTimeoutMs`. */
  async hibernateIdle(nowMs = Date.now()): Promise<readonly string[]> {
    const idleIds: string[] = [];
    for (const [tenantId, slot] of this.active) {
      if (nowMs - slot.lastAccessMs >= this.idleTimeoutMs) {
        idleIds.push(tenantId);
      }
    }
    for (const tenantId of idleIds) {
      await this.hibernate(tenantId);
    }
    return idleIds;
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
        persisted.add(rest.slice(0, slash));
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

  /** Hibernates all active tenants gracefully. */
  async close(): Promise<void> {
    for (const tenantId of [...this.active.keys()]) {
      await this.hibernate(tenantId);
    }
  }
}
