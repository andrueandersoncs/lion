/**
 * Shared declarative UiNode builder for @lionlang/repl panels.
 */

import type { UiChild, UiNode, UiProps } from "@lionlang/ui/types";

/** Builds a declarative UiNode, filtering out null, undefined, and false children. */
export const ui = (
  kind: UiNode["$ui"],
  props: UiProps,
  ...children: readonly (UiChild | null | undefined | false)[]
): UiNode => ({
  $ui: kind,
  children: children.filter(
    (c): c is UiChild => c !== null && c !== undefined && c !== false
  ),
  props,
});

export interface ReplActionPayload {
  readonly action?: string;
  readonly field?: string;
  readonly mode?: string;
  readonly pointer?: string;
  readonly presetId?: string;
  readonly searchId?: string;
  readonly source?: string;
  readonly step?: number;
  readonly suggestionId?: string;
  readonly type: string;
  readonly viewId?: string;
}

export const LION_MARK_SVG =
  '<svg aria-label="Lion" class="lion-mark" role="img" viewBox="0 0 36 36">\n  <path d="M5 5h20l6 6v20H11l-6-6V5Z" fill="currentColor" opacity=".16"/>\n  <path d="M5 5h20v6h6M5 5v20l6 6M11 31V11h20" fill="none" stroke="currentColor" stroke-width="2"/>\n  <path d="m15 15 7 3-7 3v-6Z" fill="currentColor"/>\n</svg>';

export const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "AbortError";

export const createEl = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs?: Readonly<Record<string, string>>
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
  }
  return el;
};

export const isActionPayload = (value: unknown): value is ReplActionPayload =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof (value as { type?: unknown }).type === "string";

export interface ParsedDeclarations {
  readonly allNames: ReadonlySet<string>;
  readonly defines: ReadonlySet<string>;
  readonly relations: ReadonlySet<string>;
  readonly schemas: ReadonlySet<string>;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const collectSchemaNames = (
  form: readonly unknown[],
  out: Set<string>
): void => {
  for (let i = 1; i + 1 < form.length; i += 2) {
    if (typeof form[i] === "string") {
      out.add(form[i] as string);
    }
  }
};

/** Collects every top-level relation, schema (including alternating multi-schema pairs), and persisted define name declared inside a Lion program. */
export const collectParsedDeclarations = (
  expr: unknown,
  acc: {
    readonly defines: Set<string>;
    readonly relations: Set<string>;
    readonly schemas: Set<string>;
  } = { defines: new Set(), relations: new Set(), schemas: new Set() }
): ParsedDeclarations => {
  if (Array.isArray(expr) && expr.length > 0) {
    const head = expr[0];
    if (head === "relation" && typeof expr[1] === "string") {
      acc.relations.add(expr[1]);
    } else if (head === "schema") {
      collectSchemaNames(expr, acc.schemas);
    } else if (
      head === "define" &&
      typeof expr[1] === "string" &&
      isPlainRecord(expr[3]) &&
      expr[3].persist === true
    ) {
      acc.defines.add(expr[1]);
    } else if (head === "begin") {
      for (let i = 1; i < expr.length; i += 1) {
        collectParsedDeclarations(expr[i], acc);
      }
    }
  }
  return {
    allNames: new Set([...acc.relations, ...acc.schemas, ...acc.defines]),
    defines: acc.defines,
    relations: acc.relations,
    schemas: acc.schemas,
  };
};

const exprReferencesAnyName = (
  expr: unknown,
  names: ReadonlySet<string>
): boolean => {
  if (typeof expr === "string") {
    return names.has(expr);
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote") {
      return false;
    }
    return expr.some((item) => exprReferencesAnyName(item, names));
  }
  if (isPlainRecord(expr)) {
    return Object.values(expr).some((v) => exprReferencesAnyName(v, names));
  }
  return false;
};

const filterSchemaForm = (
  form: readonly unknown[],
  replacedSchemas: ReadonlySet<string>
): readonly unknown[] | null => {
  const kept: unknown[] = ["schema"];
  for (let i = 1; i + 1 < form.length; i += 2) {
    const name = form[i];
    if (typeof name === "string" && replacedSchemas.has(name)) {
      continue;
    }
    kept.push(name, form[i + 1]);
  }
  return kept.length > 1 ? kept : null;
};

const definedNamesOfForm = (form: readonly unknown[]): readonly string[] => {
  const head = form[0];
  if (
    (head === "relation" || head === "define") &&
    typeof form[1] === "string"
  ) {
    return [form[1]];
  }
  if (head === "schema") {
    const names = new Set<string>();
    collectSchemaNames(form, names);
    return [...names];
  }
  if (
    head === "rule" &&
    Array.isArray(form[1]) &&
    typeof form[1][0] === "string"
  ) {
    return [form[1][0]];
  }
  return [];
};

const isFormDroppedByReplacement = (
  form: readonly unknown[],
  replaced: ParsedDeclarations
): boolean => {
  const head = form[0];
  if (head === "relation" && typeof form[1] === "string") {
    return replaced.relations.has(form[1]);
  }
  if (head === "define" && typeof form[1] === "string") {
    return replaced.defines.has(form[1]);
  }
  if (head === "rule") {
    return definedNamesOfForm(form).some((n) => replaced.relations.has(n));
  }
  if (head === "invariant") {
    return exprReferencesAnyName(form[1], replaced.relations);
  }
  return false;
};

const schemaShapesDependOn = (
  form: readonly unknown[],
  deferred: ReadonlySet<string>
): boolean => {
  for (let i = 2; i < form.length; i += 2) {
    if (exprReferencesAnyName(form[i], deferred)) {
      return true;
    }
  }
  return false;
};

const formDependsOnSet = (
  form: readonly unknown[],
  deferred: ReadonlySet<string>
): boolean => {
  const head = form[0];
  if (head === "relation") {
    const opts = form[3];
    return (
      isPlainRecord(opts) &&
      isPlainRecord(opts.merge) &&
      exprReferencesAnyName(opts.merge, deferred)
    );
  }
  if (head === "define") {
    return exprReferencesAnyName(form[2], deferred);
  }
  if (head === "schema") {
    return schemaShapesDependOn(form, deferred);
  }
  if (head === "rule") {
    return exprReferencesAnyName(form.slice(1), deferred);
  }
  if (head === "invariant") {
    return exprReferencesAnyName(form[1], deferred);
  }
  return false;
};

const propagateDeferredNames = (
  surviving: readonly unknown[],
  deferred: Set<string>
): void => {
  let changed = true;
  while (changed) {
    changed = false;
    for (const form of surviving) {
      if (!Array.isArray(form) || form.length === 0 || form[0] === "fact") {
        continue;
      }
      if (!formDependsOnSet(form, deferred)) {
        continue;
      }
      for (const name of definedNamesOfForm(form)) {
        if (!deferred.has(name)) {
          deferred.add(name);
          changed = true;
        }
      }
    }
  }
};

/** Partitions a serialized database snapshot into `before` (untouched declarations, facts, and independent rules/invariants) and `after` (surviving forms transitively referencing replaced relations/schemas/defines to replay after `parsed`). */
export const partitionPreservedSnapshot = (
  snapshotProgram: unknown,
  replaced: ParsedDeclarations
): {
  readonly after: readonly unknown[];
  readonly before: readonly unknown[];
} => {
  if (!Array.isArray(snapshotProgram) || snapshotProgram[0] !== "begin") {
    return { after: [], before: [] };
  }
  const surviving: unknown[] = [];
  for (let i = 1; i < snapshotProgram.length; i += 1) {
    const form = snapshotProgram[i];
    if (!Array.isArray(form) || form.length === 0) {
      surviving.push(form);
      continue;
    }
    if (form[0] === "schema") {
      const keptSchema = filterSchemaForm(form, replaced.schemas);
      if (keptSchema !== null) {
        surviving.push(keptSchema);
      }
      continue;
    }
    if (isFormDroppedByReplacement(form, replaced)) {
      continue;
    }
    surviving.push(form);
  }
  const deferred = new Set<string>(replaced.allNames);
  propagateDeferredNames(surviving, deferred);
  const before: unknown[] = [];
  const after: unknown[] = [];
  for (const form of surviving) {
    if (!Array.isArray(form) || form.length === 0) {
      before.push(form);
      continue;
    }
    if (form[0] === "fact") {
      const beforeFacts: unknown[] = [];
      const afterFacts: unknown[] = [];
      for (const item of form.slice(1)) {
        const rel =
          Array.isArray(item) && typeof item[0] === "string"
            ? item[0]
            : undefined;
        if (rel !== undefined && replaced.relations.has(rel)) {
          continue;
        }
        if (rel !== undefined && deferred.has(rel)) {
          afterFacts.push(item);
        } else {
          beforeFacts.push(item);
        }
      }
      if (beforeFacts.length > 0) {
        before.push(["fact", ...beforeFacts]);
      }
      if (afterFacts.length > 0) {
        after.push(["fact", ...afterFacts]);
      }
      continue;
    }
    if (formDependsOnSet(form, deferred)) {
      after.push(form);
    } else {
      before.push(form);
    }
  }
  return { after, before };
};
