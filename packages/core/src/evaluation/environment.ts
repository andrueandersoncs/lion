/**
 * Lexical scope frames, variable binding lookup/mutation, and parent scope chaining.
 */

import type { ExecutionMeter } from "@/evaluation/sandbox";

export interface HoleRuntimeCollector {
  latestEnvironment: Environment | undefined;
  recordRuntimeHole(
    name: unknown,
    expected: unknown,
    meta: unknown,
    environment: Environment
  ): unknown;
}

export interface Environment {
  readonly bindings: Map<string, unknown>;
  /** True for the scope `define` binds in: a run's top scope, or a call's. */
  readonly body?: boolean;
  /** Optional runtime typed-hole collector for live incomplete evaluation (`undefined` in strict mode). */
  readonly holes?: HoleRuntimeCollector;
  /** When the scope was made, as `madeNow` counts: a later scope is larger. */
  readonly made?: number;
  /** Optional resource meter and permission guard for sandboxed runs. */
  readonly meter?: ExecutionMeter;
  readonly parent: Environment | undefined;
}

export interface Scope {
  readonly bindings: { has(name: string): boolean; keys(): Iterable<string> };
  readonly parent: Scope | undefined;
}

let scopesMade = 0;

/** A number larger than when any scope made so far was made. */
export const madeNow = () => scopesMade;

/** When a scope made now is made, counted from the first. */
export const makingScope = () => {
  scopesMade += 1;
  return scopesMade;
};

/** A scope of the given bindings, inside `parent` when there is one. */
export const makeEnvironment = (
  bindings: Readonly<Record<string, unknown>> | Map<string, unknown>,
  parent?: Environment,
  body = false,
  meter?: ExecutionMeter,
  holes?: HoleRuntimeCollector
): Environment => {
  const activeMeter = meter ?? parent?.meter;
  const activeHoles = holes ?? parent?.holes;
  const env = {
    bindings:
      bindings instanceof Map
        ? bindings
        : new Map<string, unknown>(Object.entries(bindings)),
    ...(body ? { body } : {}),
    ...(activeHoles === undefined ? {} : { holes: activeHoles }),
    made: makingScope(),
    ...(activeMeter === undefined ? {} : { meter: activeMeter }),
    parent,
  } as Environment;
  if (activeHoles !== undefined) {
    activeHoles.latestEnvironment = env;
  }
  return env;
};

/** The value of a name in the nearest scope that binds it. */
export const lookup = (
  environment: Environment,
  name: string
): unknown | typeof UNBOUND => {
  for (
    let scope: Environment | undefined = environment;
    scope !== undefined;
    scope = scope.parent
  ) {
    const value = scope.bindings.get(name);
    if (value !== undefined || scope.bindings.has(name)) {
      return value;
    }
  }
  return UNBOUND;
};

/** True when a scope, or one around it, declares the name. */
export const declares = (scope: Scope | undefined, name: string): boolean => {
  for (let at = scope; at !== undefined; at = at.parent) {
    if (at.bindings.has(name)) {
      return true;
    }
  }
  return false;
};

/** True when a scope, or one around it, binds the name. */
export const isBound = (environment: Environment, name: string) =>
  lookup(environment, name) !== UNBOUND;

/** A scope inside `parent` that declares `names`, for compiling a body. */
export const scopeWith = (
  names: Iterable<string>,
  parent: Scope | undefined
): Scope => ({ bindings: new Set(names), parent });

/** Declares names in a scope that does not bind them yet, so they mean their definitions from the start of the scope. */
export const predeclare = (
  bindings: Map<string, unknown>,
  names: Iterable<string>
) => {
  for (const name of names) {
    if (!bindings.has(name)) {
      bindings.set(name, UNASSIGNED);
    }
  }
};

/** The scope `define` binds in: the nearest call's scope, or the run's. */
export const bodyOf = (environment: Environment): Environment => {
  let scope = environment;
  while (scope.body !== true && scope.parent !== undefined) {
    scope = scope.parent;
  }
  return scope;
};

/** The outermost scope, where a relation or schema is bound. */
export const topOf = (environment: Environment): Environment => {
  let scope = environment;
  while (scope.parent !== undefined) {
    scope = scope.parent;
  }
  return scope;
};

/** Binds a name in the scope `define` binds in: the nearest call's scope, or the top scope of the run. */
export const setLocalBinding = (
  environment: Environment,
  name: string,
  value: unknown
): void => {
  bodyOf(environment).bindings.set(name, value);
};

/** Binds a name in the outermost scope, where a relation or schema is bound. */
export const setGlobalBinding = (
  environment: Environment,
  name: string,
  value: unknown
): void => {
  topOf(environment).bindings.set(name, value);
};

/** The names a scope binds now, which bindings that are added later, by code `eval` runs, are not among. Bindings are never taken away, so those are the ones past the number the scope had. */
const bindingsNow = (bindings: Map<string, unknown>): Scope["bindings"] => {
  const size = bindings.size;
  let later = new Set<string>();
  let seen = size;
  const isLater = (name: string) => {
    if (bindings.size === size) {
      return false;
    }
    if (seen !== bindings.size) {
      later = new Set([...bindings.keys()].slice(size));
      seen = bindings.size;
    }
    return later.has(name);
  };
  return {
    has: (name) => bindings.has(name) && !isLater(name),
    *keys() {
      let at = 0;
      for (const name of bindings.keys()) {
        if (at === size) {
          return;
        }
        at += 1;
        yield name;
      }
    },
  };
};

/** The scope an environment declares now, to compile code in: a string the code reads means what it means now, also when the compiled code asks what its scope declares while it runs, after code `eval` ran has bound more. */
export const asWritten = (environment: Environment): Scope => ({
  bindings: bindingsNow(environment.bindings),
  parent:
    environment.parent === undefined
      ? undefined
      : asWritten(environment.parent),
});

/** Changes the value of the nearest binding of a name, and says whether there was one. */
export const assign = (
  environment: Environment,
  name: string,
  value: unknown
): boolean => {
  const scope = scopeOf(environment, name);
  if (scope === undefined) {
    return false;
  }
  scope.bindings.set(name, value);
  return true;
};

/** The nearest scope that binds a name, if any does. */
export const scopeOf = (
  environment: Environment,
  name: string
): Environment | undefined => {
  for (
    let scope: Environment | undefined = environment;
    scope !== undefined;
    scope = scope.parent
  ) {
    if (scope.bindings.has(name)) {
      return scope;
    }
  }
  return undefined;
};

/** Every name a scope or a scope around it declares. */
export const boundNames = (scope: Scope): ReadonlySet<string> => {
  const names = new Set<string>();
  for (let at: Scope | undefined = scope; at !== undefined; at = at.parent) {
    for (const name of at.bindings.keys()) {
      names.add(name);
    }
  }
  return names;
};

/** What `lookup` gives for a name that nothing is bound to. */
export const UNBOUND: unique symbol = Symbol("unbound");

/** The value of a name a scope declares before its `define` has run. Reading it is an error: the name means its definition, which has no value yet. */
export const UNASSIGNED: unique symbol = Symbol("unassigned");
