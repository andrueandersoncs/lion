/**
 * Shared declarative UiNode builder and canonical snapshot partition helpers for @lionlang/repl.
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
  readonly relations: ReadonlySet<string>;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Collects every top-level `rel` declaration name inside a canonical 5-in-1 Lion program. */
export const collectParsedDeclarations = (
  expr: unknown,
  acc: { readonly relations: Set<string> } = { relations: new Set() }
): ParsedDeclarations => {
  if (Array.isArray(expr) && expr.length > 0) {
    const head = expr[0];
    if (head === "rel" && typeof expr[1] === "string") {
      acc.relations.add(expr[1]);
    } else if (head === "begin") {
      for (let i = 1; i < expr.length; i += 1) {
        collectParsedDeclarations(expr[i], acc);
      }
    }
  }
  return {
    allNames: new Set(acc.relations),
    relations: acc.relations,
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
    if (expr[0] === "quote" || expr[0] === "rat") {
      return false;
    }
    return expr.some((item) => exprReferencesAnyName(item, names));
  }
  if (isPlainRecord(expr)) {
    return Object.values(expr).some((v) => exprReferencesAnyName(v, names));
  }
  return false;
};

const ruleHeadRelation = (form: readonly unknown[]): string | undefined => {
  const head = form[2];
  if (!Array.isArray(head) || head.length === 0) {
    return undefined;
  }
  if (
    head[0] === "exists" &&
    Array.isArray(head[2]) &&
    typeof head[2][0] === "string"
  ) {
    return head[2][0];
  }
  return typeof head[0] === "string" && head[0] !== "=" ? head[0] : undefined;
};

const definedNamesOfForm = (form: readonly unknown[]): readonly string[] => {
  const head = form[0];
  if (head === "rel" && typeof form[1] === "string") {
    return [form[1]];
  }
  if (head === "rule") {
    const target = ruleHeadRelation(form);
    return target === undefined ? [] : [target];
  }
  return [];
};

const isFormDroppedByReplacement = (
  form: readonly unknown[],
  replaced: ParsedDeclarations
): boolean => {
  const head = form[0];
  if (head === "rel" && typeof form[1] === "string") {
    return replaced.relations.has(form[1]);
  }
  if (head === "fact" && typeof form[1] === "string") {
    return replaced.relations.has(form[1]);
  }
  if (head === "rule") {
    const target = ruleHeadRelation(form);
    return target !== undefined && replaced.relations.has(target);
  }
  return false;
};

const formDependsOnSet = (
  form: readonly unknown[],
  deferred: ReadonlySet<string>
): boolean => {
  const head = form[0];
  if (head === "rule") {
    return exprReferencesAnyName(form.slice(2), deferred);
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

/** Partitions a serialized canonical database snapshot into `before` (untouched declarations, facts, and independent rules) and `after` (surviving forms transitively referencing replaced relations to replay after `parsed`). */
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
    if (form[0] === "fact" && typeof form[1] === "string") {
      if (deferred.has(form[1])) {
        after.push(form);
      } else {
        before.push(form);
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
