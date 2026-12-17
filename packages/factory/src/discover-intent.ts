/** Trusted local planning problems. The Lion program derives the distinguishing
 * goal and witness. This adapter verifies each solve and binds human evidence. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSessionMeta, IntentDatabaseHandle } from "./intent-db.ts";
import { isSecretBearingText } from "./intent-kernel.ts";
import {
  type Atom,
  type ChangeProposal,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "./lion-planner.ts";
import { evalLionSync } from "./lion-runtime.ts";
import { digest, plainCopy, requireCondition, strict } from "./plan-world.ts";

const program = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "lion", "discover-intent.json"),
    "utf8"
  )
);
const mechanism = "plan/make-true";
export const intentTopic = (domain: string, atom: Atom) =>
  digest([domain, atom]);
const operators = new Set(["not", "and", "or", "exists", "forall"]);

interface Plan {
  readonly problem: MakeTrueProblem;
  readonly proposal: ChangeProposal;
}
interface Difference {
  readonly alternative: boolean;
  readonly atom: Atom;
  readonly first: boolean;
}
type Comparison = { readonly first: Plan } & (
  | {
      readonly status: "impossible" | "incomplete";
      readonly alternative?: Plan;
    }
  | { readonly status: "settled"; readonly alternative: Plan }
  | {
      readonly status: "question";
      readonly alternative: Plan;
      readonly question: Difference;
    }
);
export type IntentDiscovery =
  | Exclude<Comparison, { status: "question" }>
  | {
      readonly status: "question";
      readonly first: Plan;
      readonly alternative: Plan;
      readonly question: Difference & { readonly id: string };
    };
export interface IntentAnswer {
  readonly excerpt: string;
  readonly holds: boolean;
  readonly id: string;
  readonly locator: string;
  readonly session: AgentSessionMeta;
}

const solve = (problem: MakeTrueProblem): Plan => {
  const proposal = makeTrue(problem);
  requireCondition(
    verifyChange(problem, proposal),
    "Unverified intent proposal"
  );
  return { problem, proposal };
};

const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0;
const checkAtom = (a: Atom) =>
  requireCondition(
    Array.isArray(a) &&
      typeof a[0] === "string" &&
      !operators.has(a[0]) &&
      a
        .slice(1)
        .every(
          (x) =>
            typeof x === "boolean" ||
            Number.isSafeInteger(x) ||
            (typeof x === "string" && !x.startsWith("?"))
        ),
    "Expected an observable ground atom"
  );

// The enforcing rule ID is the canonical JSON of the atom. Neither user text
// nor a generated summary is interpreted as executable Lion.
async function history(db: IntentDatabaseHandle, domain: string) {
  const baseRows = await db.queryIntents([
    "and",
    ["intent_applies_to", "?id", ["quote", domain]],
    ["factory_rule_satisfies", "?rule", "?id", ["quote", mechanism]],
    [
      "intent_record",
      "?id",
      "?_",
      "?topic",
      "?_",
      "?polarity",
      "?_",
      "?source",
      "?_",
      "?_",
      false,
    ],
  ]);
  const activeIds = new Set(
    (
      await db.queryIntents([
        "active_intent",
        "?id",
        "?_",
        "?_",
        "?_",
        "?_",
        "?_",
      ])
    ).map((r) => String(r.id))
  );
  const supersededIds = new Set(
    (await db.queryIntents(["superseded_intent", "?id"])).map((r) =>
      String(r.id)
    )
  );
  const rows: (Record<string, unknown> & { readonly active: boolean })[] = [];
  for (const row of baseRows) {
    const id = String(row.id);
    if (activeIds.has(id)) {
      rows.push({ ...row, active: true });
    } else if (supersededIds.has(id)) {
      rows.push({ ...row, active: false });
    }
  }
  return rows
    .map(({ id, rule, polarity, topic: key, active, source }) => {
      requireCondition(
        typeof rule === "string" &&
          typeof id === "string" &&
          source === "user_explicit" &&
          typeof active === "boolean",
        "Invalid saved rule"
      );
      const atom: Atom = JSON.parse(rule);
      checkAtom(atom);
      requireCondition(
        JSON.stringify(atom) === rule &&
          key === intentTopic(domain, atom) &&
          (polarity === "must" || polarity === "must_not"),
        "Invalid saved requirement"
      );
      return { id, atom, active, holds: polarity === "must" };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Compare verified minima in one policy domain. Each search gets the supplied
 * budget. Settled is relative to the ordered, nonempty observe list only. */
export async function discoverIntent(
  db: IntentDatabaseHandle,
  domain: string,
  source: MakeTrueProblem
): Promise<IntentDiscovery> {
  const input = plainCopy(source);
  requireCondition(
    text(domain) && domain === domain.trim(),
    "Expected a policy domain"
  );
  requireCondition(
    Array.isArray(input.observe) && input.observe.length > 0,
    "Expected observable outcomes"
  );
  for (const atom of input.observe) {
    checkAtom(atom);
  }
  const revision = db.database.revision;
  const saved = await history(db, domain);
  const pair = evalLionSync(
    [
      program,
      ["quote", input],
      ["quote", saved.filter((r) => r.active)],
      "solve",
    ],
    { environment: { solve }, permissions: { readOnly: true } }
  ) as Comparison;
  requireCondition(
    revision === db.database.revision &&
      digest(input) === digest(plainCopy(source)),
    "Intent context changed"
  );
  if (pair.status !== "question") {
    return pair;
  }
  const { first, alternative, question } = pair;
  requireCondition(
    first.proposal.status === "optimal" &&
      alternative.proposal.status === "optimal" &&
      first.proposal.cost === alternative.proposal.cost &&
      question.first !== question.alternative,
    "Expected a verified tie with different observations"
  );
  const id = digest([
    domain,
    saved.map((r) => [r.id, r.active]),
    first.proposal.digest,
    alternative.proposal.digest,
    question.atom,
  ]);
  return { ...pair, question: { ...question, id } };
}

/** The host authenticates the human. Record only a current answer. Saving the
 * database and approving a newly computed plan are separate caller actions. */
export async function answerIntent(
  db: IntentDatabaseHandle,
  domain: string,
  source: MakeTrueProblem,
  response: IntentAnswer
) {
  const answer = plainCopy(response);
  strict(answer, ["id", "holds", "session", "locator", "excerpt"]);
  const { session, holds, locator, excerpt } = answer;
  strict(session, [
    "sessionId",
    "sourceTool",
    "startedAt",
    "sourcePath",
    "cwd",
    "gitBranch",
  ]);
  requireCondition(
    typeof holds === "boolean" &&
      ["antigravity", "claude-code", "codex", "factory", "repo-doc"].includes(
        session.sourceTool
      ) &&
      [
        session.sessionId,
        session.sourcePath,
        session.startedAt,
        session.sourceTool,
        session.cwd,
        session.gitBranch,
        locator,
        excerpt,
      ].every(text),
    "Expected explicit answer evidence"
  );
  const revision = db.database.revision;
  const result = await discoverIntent(db, domain, source);
  requireCondition(
    result.status === "question" &&
      result.question.id === answer.id &&
      revision === db.database.revision,
    "Stale or unresolved intent question"
  );
  const { atom } = result.question;
  const ruleId = JSON.stringify(atom);
  requireCondition(
    !isSecretBearingText(JSON.stringify([domain, atom, answer])),
    "Secret-bearing intent evidence"
  );
  return db.recordIntent(
    session,
    {
      topic: intentTopic(domain, atom),
      component: domain,
      polarity: holds ? "must" : "must_not",
      scope: "general",
      sessionId: session.sessionId,
      recordedAt: new Date().toISOString(),
      sourceFile: session.sourcePath,
      sourceKind: "user_explicit",
      revision: db.database.revision,
      locator,
      excerpt,
      statement: `${domain} ${ruleId} (question ${answer.id})`,
      tags: [mechanism],
    },
    { ruleId, mechanism }
  );
}
