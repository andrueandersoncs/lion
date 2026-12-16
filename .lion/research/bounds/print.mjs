import { evidence, outer, questions, request } from "./questions.mjs";

// Render only request shapes the host knows how to schedule. All decisions
// below happen before execution. The observer sees its old names and calls.
const need = (ok) => {
  if (!ok) {
    throw new TypeError("Unsupported request shape");
  }
};
const q = JSON.stringify;
const piece = (i, subject = "goal") => `${subject}.parts[${i}]`;
const handler = (name) => `  ${name}: (model, goal, vars, optimistic) =>\n    `;
const read = (value, { upper }, pad = "") => {
  const args = [
    "model",
    `${value} as Goal`,
    "vars",
    upper ? "!optimistic" : "optimistic",
  ];
  if (!pad) {
    return `holds(${args.join(", ")})`;
  }
  const line = `\n${pad}  `;
  return `holds(${line}${args.join(`,${line}`)}\n${pad})`;
};
const unary = (name, term, subject, variable, pad) => {
  const { demand: t } = outer(term);
  need(t.yes !== t.no);
  return `${handler(name)}Effect.map(
      ${read(subject, t, pad)},
      (${variable}) => ${t.yes ? "" : "!"}${variable}
    ),`;
};
function conditional(name, term) {
  const t = request(term, false);
  need(typeof t.no === "boolean" && typeof t.yes === "object");
  const next = t.yes;
  need(next.yes === true && next.no === false);
  return `${handler(name)}Effect.flatMap(
      ${read(piece(t.operand), t)},
      (prem) =>
        prem
          ? ${read(piece(next.operand), next)}
          : Effect.succeed(${t.no})
    ),`;
}

// Symbolic terms already denote total Booleans. Use the same tree as
// above. A complete branch is a literal, a true fallback a disjunction.
function symbolic(t) {
  const a = `${["p", "q"][t.operand]} as Formula`;
  const no = `not(${a})`;
  if (t.yes === true && t.no === false) {
    return a;
  }
  if (t.yes === false && t.no === true) {
    return no;
  }
  if (t.no === true) {
    return `or(${no}, ${symbolic(t.yes)})`;
  }
  if (t.no === false) {
    return `and(${a}, ${symbolic(t.yes)})`;
  }
  throw new TypeError("Expected a conditional");
}

const counter = (name = "goal") => `universalCounterexampleGoal(${name})`;
const byBody = (name = "goal") => `counterexampleBodyOf(${name})`;
const bind = (keys, a, b) => {
  need([a, b].toSorted().join() === "0,1");
  return [keys[a], keys[b]].join(", ");
};
function explanation(term, subject) {
  const show = (name, target = subject) =>
    name === "undecided"
      ? `{ undecided: asAsked(${target}, vars) }`
      : `yield* ${name}(telling, ${target}, vars)`;
  const t = evidence(term, false);
  return {
    pass: show(evidence(term, true)),
    fail: `return (yield* holds(telling.model, inner as never, vars${t.upper ? ", true" : ""}))
        ? ${show(t.yes, "inner")}
        : ${show(t.no, "inner")};`,
  };
}
export function parts(rules = questions) {
  const { not, forall, implies } = rules;
  const { op, inside: i } = outer(implies);
  const { inside: f } = outer(forall);
  const child = outer(not).inside;
  const [meet, prem, negative] = i,
    [exists, names, body] = f;
  const end = outer(negative).inside,
    test = outer(body).inside;
  need(meet === "and" && exists === "exists" && child === 0);
  const [a, b] = [
    bind(["premise", "conclusion"], prem, end),
    bind(["names", "body"], names, test),
  ];
  const neg = explanation(not, piece(child));
  const compound = explanation(forall, counter());
  const imp = explanation(implies, counter());
  need(
    neg.fail === compound.fail &&
      imp.fail === compound.fail &&
      imp.pass === compound.pass
  );
  const tagged = (head, parts) => `new LogicForm(${q(head)}, [${parts}])`;
  const obligation = (inside) => tagged(op, inside);
  return {
    simple: unary("not", not, piece(child), "held"),
    all: unary("forall", forall, counter(), "found", "      "),
    conditional: conditional("implies", implies),
    boolean: symbolic(request(implies, false)),
    held: `    if (isForm(goal, "not")) {
      return ${neg.pass};
    }
    if (isForm(goal, "forall", "implies")) {
      return ${compound.pass};
    }`,
    missing: `    if (isForm(goal, "not") || isForm(goal, "forall", "implies")) {
      const inner = isForm(goal, "not")
        ? ${piece(child)}
        : ${counter()};
      ${neg.fail}
    }`,
    counter: `  if (isForm(body, "implies")) {
    const [${a}] = body.parts;
    const negConclusion = negateGoal(conclusion);
    if (premise === true) {
      return negConclusion;
    }
    if (isForm(premise, ${q(meet)})) {
      return ${tagged(meet, "...premise.parts, negConclusion")};
    }
    return ${tagged(meet, "premise, negConclusion")};
  }
  return negateGoal(body);`,
    domain: `  if (goal.form === "forall") {
    const [${b}] = goal.parts as [readonly string[], unknown];
    return ${tagged(exists, `names, ${byBody("body")}`)};
  }
  return ${byBody()};`,
    cancel: `  if (isForm(inner, ${q(op)})) {
    return prepare(${piece(child, "inner")});
  }
  if (isForm(inner, "forall") || isForm(inner, "implies")) {
    return prepare(${counter("inner")});
  }`,
    prepare: `  if (isForm(goal, "forall")) {
    return ${obligation(counter())};
  }
  if (isForm(goal, "implies")) {
    return ${obligation(`prepare(${byBody()})`)};
  }`,
    prove: `    const desugared = ${obligation(`\n      goal.form === "forall"
        ? ${counter()}
        : ${byBody()},
    `)};`,
    witness: `    if (isForm(goal, "forall")) {
      const [${bind(["own", "body"], names, test)}] = goal.parts as [readonly string[], unknown];
      const antecedent = isForm(body, "implies") ? ${piece(prem, "body")} : true;
      const conclusion = isForm(body, "implies") ? ${piece(end, "body")} : body;
      return yield* proveStructuredUniversal(
        model,
        goal,
        own,
        antecedent,
        conclusion,
        vars,
        options
      );
    }
    if (isForm(goal, "implies")) {
      return yield* proveStructuredUniversal(
        model,
        goal,
        [],
        ${piece(prem)},
        ${piece(end)},
        vars,
        options
      );
    }`,
  };
}
export function lower(text, forms) {
  return text.replace(/(?:\.\.\.)?\$bounds\("(\w+)"\)[;,]?/g, (_, key) => {
    need(Object.hasOwn(forms, key));
    return forms[key];
  });
}
