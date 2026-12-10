/**
 * Finite-state JSON polynomial tool-interface trees (PolyTr-inspired) pairing state-indexed tool positions with per-tool typed output direction schemas, strict epoch-gated reshaping at idle boundaries, calibrated schema token reduction, and declarative harness fact builders.
 */

import { quoteData } from "@lionlang/core/logic/reconcile";
import {
  canCommitEpochReshape,
  computeEpochReshapeNextEpoch,
  estimateCatalogSchemaTokens,
  isActiveSchemaEpochSafe,
  isFiniteTreeDepthWithinBound,
} from "./polynomial-tool-interface-kernel.ts";

export interface ToolDirectionSchema {
  readonly description?: string;
  readonly outcomeKinds: readonly string[];
  readonly schema: Readonly<Record<string, unknown>>;
}

export interface PolynomialToolPosition {
  readonly directionSchema: ToolDirectionSchema;
  readonly name: string;
  readonly requiresApproval?: boolean;
  readonly transitions?: Readonly<Record<string, string>>;
}

export interface PolynomialInterfaceState {
  readonly description: string;
  readonly id: string;
  readonly positions: readonly PolynomialToolPosition[];
  readonly terminal?: boolean;
}

export interface PolynomialToolInterfaceTree {
  readonly id: string;
  readonly initialState: string;
  readonly maxDepth: number;
  readonly states: Readonly<Record<string, PolynomialInterfaceState>>;
}

export interface PolynomialEpochRuntimeState {
  readonly activeSchemaEpoch: number;
  readonly activeState: string;
  readonly approved: boolean;
  readonly approvedEpoch: number;
  readonly depth: number;
  readonly epoch: number;
  readonly inFlight: boolean;
  readonly pendingNextState: string | null;
  readonly pendingReason: string | null;
  readonly pendingReshape: boolean;
  readonly systemPromptEpoch: number;
  readonly turnStartEpoch: number;
}

export interface PolynomialTreeValidationResult {
  readonly errors: readonly string[];
  readonly maxBranching: number;
  readonly ok: boolean;
  readonly stateCount: number;
}

export interface PolynomialDirectionCheckResult {
  readonly error?: string;
  readonly nextState: string;
  readonly ok: boolean;
}

export interface PolynomialReshapeOutcome {
  readonly committed: boolean;
  readonly reason?: string;
  readonly state: PolynomialEpochRuntimeState;
}

export interface PolynomialTokenSavings {
  readonly activeTokens: number;
  readonly fullTokens: number;
  readonly reductionPercent: number;
  readonly savedTokensPerTurn: number;
}

export interface PolynomialInterfaceFacade {
  readonly approveReshape: () => {
    readonly error?: string;
    readonly ok: boolean;
    readonly state: PolynomialEpochRuntimeState;
  };
  readonly beginTurn: () => PolynomialEpochRuntimeState;
  readonly commitReshape: () => PolynomialReshapeOutcome;
  readonly finishTurn: () => PolynomialEpochRuntimeState;
  readonly getActiveToolNames: () => readonly string[];
  readonly getState: () => PolynomialEpochRuntimeState;
  readonly getTokenSavings: (
    fullCatalogSize?: number,
    tokensPerTool?: number
  ) => PolynomialTokenSavings;
  readonly stageReshape: (
    targetState: string,
    reason?: string
  ) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly state: PolynomialEpochRuntimeState;
  };
  readonly tree: PolynomialToolInterfaceTree;
  readonly validateToolOutput: (
    toolName: string,
    outcomeKind: string,
    output: unknown
  ) => PolynomialDirectionCheckResult;
}

export const DEFAULT_TOKENS_PER_TOOL_SCHEMA: number = 65;

export const DEFAULT_AGENT_POLYNOMIAL_TREE: PolynomialToolInterfaceTree = {
  id: "lion-agent-default-polytr",
  initialState: "explore",
  maxDepth: 16,
  states: {
    done: {
      description:
        "Terminal constant leaf (y^0): no further tool calls exposed.",
      id: "done",
      positions: [],
      terminal: true,
    },
    edit: {
      description:
        "Focused mutation phase exposing structural Lion AST and workspace edit tools.",
      id: "edit",
      positions: [
        {
          directionSchema: {
            description: "File slice string or truncated spill envelope.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "string" },
          },
          name: "read-file",
          transitions: { "*": "edit" },
        },
        {
          directionSchema: {
            description: "Updated file content string or error.",
            outcomeKinds: ["edited", "error"],
            schema: { type: "string" },
          },
          name: "edit-file",
          requiresApproval: true,
          transitions: { edited: "verify", error: "edit" },
        },
        {
          directionSchema: {
            description: "Atomic multi-edit summary string or error.",
            outcomeKinds: ["edited", "error"],
            schema: { type: "string" },
          },
          name: "multi-edit",
          requiresApproval: true,
          transitions: { edited: "verify", error: "edit" },
        },
        {
          directionSchema: {
            description: "Byte-count write receipt string or error.",
            outcomeKinds: ["edited", "error"],
            schema: { type: "string" },
          },
          name: "write-file",
          requiresApproval: true,
          transitions: { edited: "verify", error: "edit" },
        },
        {
          directionSchema: {
            description: "Structured AST outline or applied patch summary.",
            outcomeKinds: ["edited", "outline", "error"],
            schema: { type: "object" },
          },
          name: "lion-patch",
          requiresApproval: true,
          transitions: { edited: "verify", outline: "edit", error: "edit" },
        },
        {
          directionSchema: {
            description: "Checked Lion definition edit result.",
            outcomeKinds: ["edited", "error"],
            schema: { type: "object" },
          },
          name: "lion-edit",
          requiresApproval: true,
          transitions: { edited: "verify", error: "edit" },
        },
        {
          directionSchema: {
            description: "Static Lion analysis and lint check result.",
            outcomeKinds: ["passed", "failed"],
            schema: { required: ["ok"], type: "object" },
          },
          name: "lion-check",
          transitions: { passed: "verify", failed: "edit" },
        },
      ],
    },
    explore: {
      description:
        "Read-only reconnaissance phase exposing 8 inspection tools without mutating workspace state.",
      id: "explore",
      positions: [
        {
          directionSchema: {
            description: "File slice string or truncated spill envelope.",
            outcomeKinds: ["ok", "ready_to_edit", "error"],
            schema: { type: "string" },
          },
          name: "read-file",
          transitions: { ready_to_edit: "edit", "*": "explore" },
        },
        {
          directionSchema: {
            description: "Sorted directory entry names.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "array" },
          },
          name: "read-directory",
          transitions: { "*": "explore" },
        },
        {
          directionSchema: {
            description: "Matching relative file paths.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "array" },
          },
          name: "glob-files",
          transitions: { "*": "explore" },
        },
        {
          directionSchema: {
            description: "Bounded path:line grep hit lines.",
            outcomeKinds: ["ok", "ready_to_edit", "error"],
            schema: { type: "string" },
          },
          name: "grep-files",
          transitions: { ready_to_edit: "edit", "*": "explore" },
        },
        {
          directionSchema: {
            description: "Progressive disclosure AST view payload.",
            outcomeKinds: ["ok", "ready_to_edit", "error"],
            schema: { type: "object" },
          },
          name: "lion-view",
          transitions: { ready_to_edit: "edit", "*": "explore" },
        },
        {
          directionSchema: {
            description: "Semantic Lion symbol search results.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "object" },
          },
          name: "lion-find",
          transitions: { "*": "explore" },
        },
        {
          directionSchema: {
            description: "Semantic symbol definitions and references.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "object" },
          },
          name: "lion-refs",
          transitions: { "*": "explore" },
        },
        {
          directionSchema: {
            description: "Read-only journal evaluation summary.",
            outcomeKinds: ["ok", "ready_to_edit", "done", "error"],
            schema: { required: ["ok"], type: "object" },
          },
          name: "lion-eval",
          transitions: { ready_to_edit: "edit", done: "done", "*": "explore" },
        },
      ],
    },
    verify: {
      description:
        "Verification and reporting phase checking Lion invariants, holes, and board status.",
      id: "verify",
      positions: [
        {
          directionSchema: {
            description: "Static analysis verification outcome.",
            outcomeKinds: ["passed", "failed"],
            schema: { required: ["ok"], type: "object" },
          },
          name: "lion-check",
          transitions: { passed: "done", failed: "edit" },
        },
        {
          directionSchema: {
            description: "Typed-hole and merge-conflict audit outcome.",
            outcomeKinds: ["passed", "failed"],
            schema: { type: "object" },
          },
          name: "lion-holes",
          transitions: { passed: "verify", failed: "edit" },
        },
        {
          directionSchema: {
            description: "Read-only proof/query verification outcome.",
            outcomeKinds: ["passed", "failed"],
            schema: { required: ["ok"], type: "object" },
          },
          name: "lion-eval",
          transitions: { passed: "done", failed: "edit" },
        },
        {
          directionSchema: {
            description: "Board handoff/report receipt.",
            outcomeKinds: ["ok", "error"],
            schema: { required: ["ok"], type: "object" },
          },
          name: "board-post",
          transitions: { ok: "done", error: "verify" },
        },
        {
          directionSchema: {
            description: "Read-only verification inspection.",
            outcomeKinds: ["ok", "error"],
            schema: { type: "string" },
          },
          name: "read-file",
          transitions: { "*": "verify" },
        },
      ],
    },
  },
};

/** Validates a finite-state JSON polynomial tool-interface tree: checks initial state existence, positive finite truncation maxDepth, per-position directionSchema integrity, and closed transition targets. */
export const validatePolynomialInterfaceTree = (
  tree: PolynomialToolInterfaceTree
): PolynomialTreeValidationResult => {
  const errors = [] as string[];
  const stateEntries = Object.entries(tree.states);
  if (stateEntries.length === 0) {
    errors.push("Polynomial interface tree must declare at least one state.");
  }
  if (!isFiniteTreeDepthWithinBound(0, tree.maxDepth)) {
    errors.push(
      "Polynomial interface tree maxDepth must be a finite integer >= 1."
    );
  }
  if (tree.states[tree.initialState] === undefined) {
    errors.push(
      `${"Initial state not found in tree.states: "}${tree.initialState}`
    );
  }
  let maxBranching = 0;
  for (const pair of stateEntries) {
    const stateKey = pair[0];
    const st = pair[1];
    if (st.id !== stateKey) {
      errors.push(`${"State key mismatch: "}${stateKey}${" != "}${st.id}`);
    }
    if (st.positions.length > maxBranching) {
      maxBranching = st.positions.length;
    }
    const seenTools = new Set();
    for (const pos of st.positions) {
      if (pos.name.trim().length === 0) {
        errors.push(`${"Empty tool position name in state: "}${stateKey}`);
      }
      if (seenTools.has(pos.name)) {
        errors.push(
          `${"Duplicate tool position in state "}${stateKey}${": "}${pos.name}`
        );
      }
      seenTools.add(pos.name);
      if (pos.directionSchema.outcomeKinds.length === 0) {
        errors.push(
          `${"Direction schema must list at least one outcomeKind for "}${stateKey}${"."}${pos.name}`
        );
      }
      if (pos.transitions !== undefined) {
        for (const tr of Object.entries(pos.transitions)) {
          const targetId = tr[1];
          if (tree.states[targetId] === undefined) {
            errors.push(
              `${"Transition target state does not exist: "}${targetId}`
            );
          }
        }
      }
    }
  }
  return {
    errors,
    maxBranching,
    ok: errors.length === 0,
    stateCount: stateEntries.length,
  };
};

/** Creates the initial idle epoch-1 polynomial interface runtime state anchored to tree.initialState and static systemPromptEpoch. */
export const createInitialPolynomialEpochState = (
  tree: PolynomialToolInterfaceTree,
  systemPromptEpoch = 0
): PolynomialEpochRuntimeState => {
  return {
    activeSchemaEpoch: 1,
    activeState: tree.initialState,
    approved: false,
    approvedEpoch: 1,
    depth: 0,
    epoch: 1,
    inFlight: false,
    pendingNextState: null,
    pendingReason: null,
    pendingReshape: false,
    systemPromptEpoch,
    turnStartEpoch: 1,
  };
};

/** Returns the active tool positions p(1) indexed by stateId (empty array for unknown or terminal y^0 states). */
export const getActivePolynomialPositions = (
  tree: PolynomialToolInterfaceTree,
  stateId: string
): readonly PolynomialToolPosition[] => {
  const st = tree.states[stateId];
  if (st === undefined) {
    return [];
  }
  return st.positions;
};

/** Returns the tool position names exposed in stateId. */
export const getActivePolynomialToolNames = (
  tree: PolynomialToolInterfaceTree,
  stateId: string
): readonly string[] => {
  return getActivePolynomialPositions(tree, stateId).map((p) => p.name);
};

/** Verifies active schema epoch immutability and approval bounds via the formally verified polynomial-tool-interface-kernel. */
export const checkPolynomialEpochSafety = (
  state: PolynomialEpochRuntimeState
): boolean => {
  return isActiveSchemaEpochSafe(
    state.inFlight ? 1 : 0,
    state.activeSchemaEpoch,
    state.turnStartEpoch,
    state.epoch,
    state.approvedEpoch
  );
};

/** Validates a tool response against the active state's dependent directionSchema p[i] and resolves the next finite polynomial state. */
export const validateToolOutputAgainstDirection = (
  tree: PolynomialToolInterfaceTree,
  stateId: string,
  toolName: string,
  outcomeKind: string,
  output: unknown
): PolynomialDirectionCheckResult => {
  const positions = getActivePolynomialPositions(tree, stateId);
  const pos = positions.find((p) => p.name === toolName);
  if (pos === undefined) {
    return {
      error: `${'Tool "'}${toolName}${'" is not exposed in polynomial state "'}${stateId}${'".'}`,
      nextState: stateId,
      ok: false,
    };
  }
  if (!pos.directionSchema.outcomeKinds.includes(outcomeKind)) {
    return {
      error: `${'Outcome "'}${outcomeKind}${'" is not a declared direction for '}${stateId}${"."}${toolName}`,
      nextState: stateId,
      ok: false,
    };
  }
  const schema = pos.directionSchema.schema;
  const expectedType = schema["type"];
  if (expectedType === "string" && typeof output !== "string") {
    return {
      error: `${"Direction schema for "}${toolName}${" expects string output."}`,
      nextState: stateId,
      ok: false,
    };
  }
  if (expectedType === "array" && !Array.isArray(output)) {
    return {
      error: `${"Direction schema for "}${toolName}${" expects array output."}`,
      nextState: stateId,
      ok: false,
    };
  }
  if (
    expectedType === "object" &&
    (output === null || typeof output !== "object" || Array.isArray(output))
  ) {
    return {
      error: `${"Direction schema for "}${toolName}${" expects object output."}`,
      nextState: stateId,
      ok: false,
    };
  }
  const requiredKeys = schema["required"];
  if (
    Array.isArray(requiredKeys) &&
    output !== null &&
    typeof output === "object"
  ) {
    const recordOut = output as Record<string, unknown>;
    for (const reqKey of requiredKeys) {
      if (typeof reqKey === "string" && recordOut[reqKey] === undefined) {
        return {
          error: `${"Direction schema for "}${toolName}${' missing required output key "'}${reqKey}${'".'}`,
          nextState: stateId,
          ok: false,
        };
      }
    }
  }
  const transitions = pos.transitions;
  const nextState =
    transitions === undefined
      ? stateId
      : (transitions[outcomeKind] ?? transitions["*"] ?? stateId);
  return { nextState, ok: true };
};

/** Pins turnStartEpoch to the current epoch and marks the turn in flight so activeSchemaEpoch stays immutable until finishPolynomialTurn. */
export const beginPolynomialTurn = (
  state: PolynomialEpochRuntimeState
): PolynomialEpochRuntimeState => {
  if (state.inFlight) {
    return state;
  }
  return { ...state, inFlight: true, turnStartEpoch: state.epoch };
};

/** Clears the in-flight flag at turn completion without mutating activeSchemaEpoch or dropping staged pending reshapes. */
export const finishPolynomialTurn = (
  state: PolynomialEpochRuntimeState
): PolynomialEpochRuntimeState => {
  return { ...state, inFlight: false };
};

/** Stages a pending interface-tree transition without mutating activeSchemaEpoch (safe even while a turn is in flight); resets prior approval until re-approved for the staged target. */
export const stagePolynomialReshape = (
  tree: PolynomialToolInterfaceTree,
  state: PolynomialEpochRuntimeState,
  targetState: string,
  reason = "phase_transition"
): {
  readonly error?: string;
  readonly ok: boolean;
  readonly state: PolynomialEpochRuntimeState;
} => {
  if (tree.states[targetState] === undefined) {
    return {
      error: `${"Unknown polynomial interface target state: "}${targetState}`,
      ok: false,
      state,
    };
  }
  if (!isFiniteTreeDepthWithinBound(state.depth + 1, tree.maxDepth)) {
    return {
      error: `${"Polynomial interface tree depth bound exceeded (maxDepth="}${tree.maxDepth.toString()}${")."}`,
      ok: false,
      state,
    };
  }
  return {
    ok: true,
    state: {
      ...state,
      approved: false,
      pendingNextState: targetState,
      pendingReason: reason,
      pendingReshape: true,
    },
  };
};

/** Records explicit approval for the currently staged interface reshape (approvedEpoch = epoch + 1) without mutating activeSchemaEpoch while in flight. */
export const approvePolynomialReshape = (
  state: PolynomialEpochRuntimeState
): {
  readonly error?: string;
  readonly ok: boolean;
  readonly state: PolynomialEpochRuntimeState;
} => {
  if (!state.pendingReshape || state.pendingNextState === null) {
    return {
      error: "Cannot approve polynomial reshape: no pending reshape is staged.",
      ok: false,
      state,
    };
  }
  return {
    ok: true,
    state: { ...state, approved: true, approvedEpoch: state.epoch + 1 },
  };
};

/** Commits a staged and approved polynomial interface-tree reshape strictly at an idle epoch boundary (inFlight=0, pendingReshape=1, approved=1, approvedEpoch=epoch+1) while keeping systemPromptEpoch immutable. */
export const commitEpochGatedReshape = (
  tree: PolynomialToolInterfaceTree,
  state: PolynomialEpochRuntimeState
): PolynomialReshapeOutcome => {
  const inFlightInt = state.inFlight ? 1 : 0;
  const pendingInt = state.pendingReshape ? 1 : 0;
  const approvedInt = state.approved ? 1 : 0;
  if (
    !canCommitEpochReshape(
      inFlightInt,
      pendingInt,
      approvedInt,
      state.epoch,
      state.approvedEpoch
    )
  ) {
    return {
      committed: false,
      reason: state.inFlight
        ? "Epoch barrier: cannot commit interface reshape while a turn is in flight."
        : state.pendingReshape
          ? state.approved
            ? "Approved epoch does not match epoch + 1."
            : "Pending polynomial interface reshape is not approved."
          : "No pending polynomial interface reshape staged.",
      state,
    };
  }
  const targetState = state.pendingNextState;
  if (targetState === null || tree.states[targetState] === undefined) {
    return {
      committed: false,
      reason: "Staged target state is missing from polynomial interface tree.",
      state,
    };
  }
  const nextDepth = state.depth + 1;
  if (!isFiniteTreeDepthWithinBound(nextDepth, tree.maxDepth)) {
    return {
      committed: false,
      reason: "Polynomial interface tree finite depth bound exceeded.",
      state,
    };
  }
  const nextEpoch = computeEpochReshapeNextEpoch(
    inFlightInt,
    pendingInt,
    approvedInt,
    state.epoch,
    state.approvedEpoch
  );
  const nextState = {
    activeSchemaEpoch: nextEpoch,
    activeState: targetState,
    approved: false,
    approvedEpoch: state.approvedEpoch,
    depth: nextDepth,
    epoch: nextEpoch,
    inFlight: false,
    pendingNextState: null,
    pendingReason: null,
    pendingReshape: false,
    systemPromptEpoch: state.systemPromptEpoch,
    turnStartEpoch: state.turnStartEpoch,
  };
  if (!checkPolynomialEpochSafety(nextState)) {
    return {
      committed: false,
      reason: "Kernel epoch safety check failed for candidate state.",
      state,
    };
  }
  return { committed: true, state: nextState };
};

/** Computes calibrated schema token savings when narrowing a full tool catalog to the active polynomial state's positions. */
export const computePolynomialTokenSavings = (
  fullCatalogSize: number,
  activePositionCount: number,
  tokensPerTool = 65
): PolynomialTokenSavings => {
  const fullTokens = estimateCatalogSchemaTokens(
    fullCatalogSize,
    tokensPerTool
  );
  const activeTokens = estimateCatalogSchemaTokens(
    activePositionCount,
    tokensPerTool
  );
  const savedTokensPerTurn = Math.max(0, fullTokens - activeTokens);
  const reductionPercent =
    fullTokens <= 0
      ? 0
      : Math.round((savedTokensPerTurn / fullTokens) * 1000) / 10;
  return { activeTokens, fullTokens, reductionPercent, savedTokensPerTurn };
};

/** Builds a canonical 9-column polynomial_interface_state Lion fact atom for harness.json. */
export const buildPolynomialStateFactAtom = (
  runtimeState: PolynomialEpochRuntimeState
): readonly unknown[] => {
  return [
    "polynomial_interface_state",
    quoteData(runtimeState.activeState),
    runtimeState.epoch,
    runtimeState.activeSchemaEpoch,
    runtimeState.turnStartEpoch,
    runtimeState.approvedEpoch,
    runtimeState.inFlight ? 1 : 0,
    runtimeState.pendingReshape ? 1 : 0,
    runtimeState.approved ? 1 : 0,
    runtimeState.systemPromptEpoch,
  ];
};

/** Builds bootstrap polynomial_interface_state, polynomial_state_position, and polynomial_state_transition fact atoms for harness.json. */
export const buildPolynomialInterfaceFacts = (
  tree: PolynomialToolInterfaceTree,
  runtimeState: PolynomialEpochRuntimeState
): readonly unknown[] => {
  const facts = [buildPolynomialStateFactAtom(runtimeState)] as unknown[];
  for (const pair of Object.entries(tree.states)) {
    const stateId = pair[0];
    const st = pair[1];
    for (const pos of st.positions) {
      facts.push([
        "polynomial_state_position",
        quoteData(stateId),
        quoteData(pos.name),
        quoteData(JSON.stringify(pos.directionSchema)),
      ]);
      if (pos.transitions !== undefined) {
        for (const tr of Object.entries(pos.transitions)) {
          facts.push([
            "polynomial_state_transition",
            quoteData(stateId),
            quoteData(pos.name),
            quoteData(tr[0]),
            quoteData(tr[1]),
          ]);
        }
      }
    }
  }
  return facts;
};

/** Creates a stateful epoch-gated PolynomialInterfaceFacade around a validated PolynomialToolInterfaceTree with optional journal persistence callback. */
export const createPolynomialInterfaceFacade = (
  tree: PolynomialToolInterfaceTree,
  onStateChange:
    | ((
        factAtom: readonly unknown[],
        state: PolynomialEpochRuntimeState
      ) => void)
    | undefined = undefined,
  systemPromptEpoch = 0
): PolynomialInterfaceFacade => {
  const check = validatePolynomialInterfaceTree(tree);
  if (!check.ok) {
    throw new Error(
      `${"Invalid polynomialInterfaceTree: "}${check.errors.join("; ")}`
    );
  }
  let currentState = createInitialPolynomialEpochState(tree, systemPromptEpoch);
  const persistState = (nextState: PolynomialEpochRuntimeState) => {
    currentState = nextState;
    if (onStateChange !== undefined) {
      onStateChange(buildPolynomialStateFactAtom(nextState), nextState);
    }
    return nextState;
  };
  return {
    approveReshape: () => {
      const res = approvePolynomialReshape(currentState);
      if (res.ok) {
        persistState(res.state);
      }
      return res;
    },
    beginTurn: () => {
      return persistState(beginPolynomialTurn(currentState));
    },
    commitReshape: () => {
      const res = commitEpochGatedReshape(tree, currentState);
      if (res.committed) {
        persistState(res.state);
      }
      return res;
    },
    finishTurn: () => {
      return persistState(finishPolynomialTurn(currentState));
    },
    getActiveToolNames: () => {
      return getActivePolynomialToolNames(tree, currentState.activeState);
    },
    getState: () => {
      return currentState;
    },
    getTokenSavings: (
      fullCatalogSize: number | undefined,
      tokensPerTool: number | undefined
    ) => {
      return computePolynomialTokenSavings(
        fullCatalogSize ?? 32,
        getActivePolynomialToolNames(tree, currentState.activeState).length,
        tokensPerTool ?? DEFAULT_TOKENS_PER_TOOL_SCHEMA
      );
    },
    stageReshape: (targetState: string, reason: string | undefined) => {
      const res = stagePolynomialReshape(
        tree,
        currentState,
        targetState,
        reason ?? "phase_transition"
      );
      if (res.ok) {
        persistState(res.state);
      }
      return res;
    },
    tree,
    validateToolOutput: (
      toolName: string,
      outcomeKind: string,
      output: unknown
    ) => {
      return validateToolOutputAgainstDirection(
        tree,
        currentState.activeState,
        toolName,
        outcomeKind,
        output
      );
    },
  };
};
