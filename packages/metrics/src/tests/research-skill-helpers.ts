/**
 * Shared evaluator harness, provenance/leads reference models, arbitraries, and
 * typed script/eval loaders for `research-skill.test.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Arbitrary, Effect } from "effect";
import {
  canonical,
  cloneDatabase,
  evaluate,
  load,
  preloadDatabase,
} from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { loadScaledTimeout } from "../timeout.ts";
import { between, element, oneOf, text } from "./generators.ts";

export const SKILL = join(REPOSITORY, "skills/lion-research");
// Scale explicit per-test timeouts only when V8 coverage tracing (`affected --map`) is active.
export const TRACE_SCALE = Math.max(
  1,
  Number(process.env.LION_TRACE_TIMEOUT_SCALE ?? 1) || 1
);
// Each property runs a whole skill model 200 times, which takes seconds
// alone, and longer beside the grid when every package's tests run at once.
export const OPTIONS = {
  timeout: loadScaledTimeout(120_000 * TRACE_SCALE),
  arbitrary: { runs: 200 },
};

export const asset = (name: string): unknown =>
  JSON.parse(readFileSync(join(SKILL, "assets", name), "utf8"));
export const core = asset("core.json");
const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));
const baseCore = lion.then((evaluator) =>
  Effect.runPromise(preloadDatabase(evaluator, core))
);

export const answerOf = (program: unknown) =>
  Effect.gen(function* () {
    const evaluator = yield* Effect.promise(() => lion);
    if (
      Array.isArray(program) &&
      program[0] === "begin" &&
      program[1] === core
    ) {
      const base = yield* Effect.promise(() => baseCore);
      return yield* evaluate(evaluator, ["begin", ...program.slice(2)], {
        database: cloneDatabase(evaluator, base),
      });
    }
    return yield* evaluate(evaluator, program);
  });

export interface Claim {
  readonly id: string;
  /** How the source put it. Claims that differ only here answer alike. */
  readonly note: number;
  readonly source: string;
  readonly topic: string;
  readonly value: number;
}

export interface World {
  /** A claim's id, and a source its own source says it took the claim from. */
  readonly attributed: readonly (readonly [string, string])[];
  readonly claims: readonly Claim[];
  /** When each source was published, if it says. */
  readonly published: Readonly<Record<string, number | null>>;
  /** Who stands behind each source. Sources that share one are one voice. */
  readonly publishers: Readonly<Record<string, string>>;
  readonly sources: readonly string[];
}

/**
 * A few sources and claims, with few enough publishers, topics, values, and
 * dates that sources often share a publisher, claims often say the same
 * thing, a publisher often says something else later, and a claim is often
 * credited to a source that says something else.
 */
export const world: Arbitrary.Arbitrary<World> = Arbitrary.map(
  Arbitrary.all({
    attributed: Arbitrary.array(Arbitrary.all([between(0, 5), between(0, 3)]), {
      maxLength: 6,
    }),
    claims: Arbitrary.array(
      Arbitrary.all({
        note: between(0, 1),
        source: between(0, 3),
        topic: between(0, 1),
        value: between(0, 1),
      }),
      { maxLength: 8 }
    ),
    publishers: Arbitrary.all([
      between(0, 2),
      between(0, 2),
      between(0, 2),
      between(0, 2),
    ]),
    published: Arbitrary.array(between(0, 3), { minLength: 4, maxLength: 4 }),
    sourceCount: between(1, 4),
  }),
  ({ attributed, claims, published, publishers, sourceCount }) => {
    const named = claims.map((claim, at) => ({
      id: `c${at}`,
      note: claim.note,
      source: `s${claim.source % sourceCount}`,
      topic: `t${claim.topic}`,
      value: claim.value,
    }));
    const pairs = attributed.flatMap(([claim, source]) => {
      const from = named[claim];
      const to = `s${source % sourceCount}`;
      // A claim cannot be taken from the source that makes it.
      return from === undefined || from.source === to
        ? []
        : [[from.id, to] as const];
    });
    return {
      attributed: [
        ...new Map(pairs.map((pair) => [pair.join(), pair])).values(),
      ],
      claims: named,
      // Day 0 stands for a source that gives no date.
      published: Object.fromEntries(
        published.map((day, at) => [`s${at}`, day === 0 ? null : day])
      ),
      publishers: Object.fromEntries(
        publishers.map((publisher, at) => [`s${at}`, `p${publisher}`])
      ),
      sources: Array.from({ length: sourceCount }, (_, at) => `s${at}`),
    };
  }
);

export const says = ({ note, topic, value }: Claim) => ({ note, topic, value });

export const rows = (columns: readonly string[], goal: readonly unknown[]) => [
  "find",
  ["array/make", ...columns],
  goal,
];

export const program = ({
  attributed,
  claims,
  published,
  publishers,
  sources,
}: World) => [
  "begin",
  core,
  [
    "fact",
    ...sources.map((source) => [
      "source",
      source,
      `https://example.com/${source}`,
      ["quote", `Source ${source}`],
      publishers[source],
      "primary",
      published[source] ?? null,
    ]),
    ...claims.map((claim) => [
      "claim",
      claim.id,
      claim.source,
      ["quote", "said so"],
      ["quote", says(claim)],
    ]),
    ...attributed.map(([claim, to]) => ["attributed", claim, to]),
    ["assumption", "low", ["quote", "No claim gives the value 1"]],
  ],
  [
    "rule",
    ["answer", { topic: "?topic" }, "?value", "?claim"],
    [
      "claim",
      "?claim",
      "?_",
      "?_",
      ["schema/open", { topic: "?topic", value: "?value" }],
    ],
  ],
  [
    "rule",
    ["violated", "low", "?claim"],
    ["claim", "?claim", "?_", "?_", ["schema/open", { value: 1 }]],
  ],
  {
    backing: rows(
      ["?question", "?value", "?publishers"],
      ["backing", "?question", "?value", "?publishers"]
    ),
    corroborated: rows(
      ["?question", "?value"],
      ["corroborated", "?question", "?value"]
    ),
    disputed: rows(
      ["?question", "?values"],
      ["disputed", "?question", "?values"]
    ),
    holds: ["find", "?assumption", ["holds", "?assumption"]],
    misquoted: rows(
      ["?claim", "?to", "?question", "?relayed", "?said"],
      ["misquoted", "?claim", "?to", "?question", "?relayed", "?said"]
    ),
    reliance: rows(
      ["?publisher", "?answers"],
      ["reliance", "?publisher", "?answers"]
    ),
    restated: rows(
      ["?question", "?publisher", "?before", "?after"],
      ["restated", "?question", "?publisher", "?before", "?after"]
    ),
    secondhand: rows(
      ["?question", "?value", "?credited"],
      ["secondhand", "?question", "?value", "?credited"]
    ),
    single: rows(
      ["?question", "?value", "?publisher"],
      ["single_origin", "?question", "?value", "?publisher"]
    ),
    unread: ["find", "?source", ["unread", "?source"]],
  },
];

export const unique = <A>(items: readonly A[]) => [
  ...new Map(items.map((item) => [canonical(item), item])).values(),
];

/**
 * What the skill says its core derives, computed the plain way. A claim is
 * first-hand when its source credits nobody for it. A publisher restates an
 * answer when its latest dated word on the question gives other values and
 * not that one. An answer is backed by the publishers who give it first-hand
 * and have not restated it, is withdrawn when it was restated and nobody
 * backs it, is second-hand when nobody gives it first-hand, and is misquoted
 * when the source it is credited to answers the question, and never with
 * that value.
 */
export const expected = ({
  attributed,
  claims,
  published,
  publishers,
}: World) => {
  const creditsOf = (claim: Claim) =>
    attributed.filter(([id]) => id === claim.id).map(([, to]) => to);
  const said = claims
    .filter((claim) => creditsOf(claim).length === 0)
    .map((claim) => ({
      day: published[claim.source] ?? null,
      publisher: publishers[claim.source] as string,
      topic: claim.topic,
      value: claim.value,
    }));
  const restated = unique(
    said.flatMap((earlier) => {
      const days = said
        .filter(
          (other) =>
            other.topic === earlier.topic &&
            other.publisher === earlier.publisher &&
            other.day !== null
        )
        .map((other) => other.day as number);
      const last = Math.max(...days);
      const latest = said.filter(
        (other) =>
          other.topic === earlier.topic &&
          other.publisher === earlier.publisher &&
          other.day === last
      );
      return earlier.day !== null &&
        earlier.day < last &&
        !latest.some((other) => other.value === earlier.value)
        ? latest.map((other) => [
            { topic: earlier.topic },
            earlier.publisher,
            earlier.value,
            other.value,
          ])
        : [];
    })
  );
  const isRestated = (topic: string, publisher: string, value: number) =>
    restated.some(
      ([question, by, before]) =>
        canonical(question) === canonical({ topic }) &&
        by === publisher &&
        before === value
    );
  const answers = unique(claims.map(({ topic, value }) => ({ topic, value })));
  const backersOf = ({ topic, value }: { topic: string; value: number }) =>
    unique(
      said
        .filter(
          (s) =>
            s.topic === topic &&
            s.value === value &&
            !isRestated(topic, s.publisher, value)
        )
        .map((s) => s.publisher)
    ).sort();
  const withdrawn = (answer: { topic: string; value: number }) =>
    backersOf(answer).length === 0 &&
    restated.some(
      ([question, , before]) =>
        canonical(question) === canonical({ topic: answer.topic }) &&
        before === answer.value
    );
  const giving = ({ topic, value }: { topic: string; value: number }) =>
    claims.filter((claim) => claim.topic === topic && claim.value === value);
  const backing = answers.flatMap((answer) => {
    const backers = backersOf(answer);
    return backers.length === 0 ? [] : [{ ...answer, backers }];
  });
  const single = backing.filter(({ backers }) => backers.length === 1);
  return {
    backing: backing.map(({ backers, topic, value }) => [
      { topic },
      value,
      backers,
    ]),
    corroborated: backing
      .filter(({ backers }) => backers.length > 1)
      .map(({ topic, value }) => [{ topic }, value]),
    disputed: unique(claims.map((claim) => claim.topic)).flatMap((topic) => {
      const values = unique(
        claims
          .filter((claim) => claim.topic === topic)
          .map((c) => c.value)
          .filter((value) => !withdrawn({ topic, value }))
      ).sort();
      return values.length > 1 ? [[{ topic }, values]] : [];
    }),
    holds: claims.some((claim) => claim.value === 1) ? [] : ["low"],
    misquoted: claims.flatMap((claim) =>
      creditsOf(claim).flatMap((to) => {
        const theirs = claims.filter(
          (other) => other.source === to && other.topic === claim.topic
        );
        return theirs.some((other) => other.value === claim.value)
          ? []
          : unique(theirs.map((other) => other.value)).map((saidValue) => [
              claim.id,
              to,
              { topic: claim.topic },
              claim.value,
              saidValue,
            ]);
      })
    ),
    reliance: unique(single.map(({ backers }) => backers[0])).map(
      (publisher) => [
        publisher,
        single.filter(({ backers }) => backers[0] === publisher).length,
      ]
    ),
    restated,
    secondhand: answers.flatMap((answer) => {
      const given = giving(answer);
      const credited = unique(given.flatMap(creditsOf)).sort();
      return backersOf(answer).length > 0 ||
        withdrawn(answer) ||
        credited.length === 0
        ? []
        : [[{ topic: answer.topic }, answer.value, credited]];
    }),
    single: single.map(({ backers, topic, value }) => [
      { topic },
      value,
      backers[0],
    ]),
    unread: unique(attributed.map(([, to]) => to)).filter(
      (to) => !claims.some((claim) => claim.source === to)
    ),
  };
};

/** Each answer as a set: the rules say which rows there are, not their order. */
export const asSets = (answers: Record<string, readonly unknown[]>) =>
  Object.fromEntries(
    Object.entries(answers).map(([name, items]) => [
      name,
      items.map(canonical).sort(),
    ])
  );

/** Text in order, with null, a sense nobody stated, first, as Lion sorts it. */
export const nullFirst = (a: string | null, b: string | null) => {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return -1;
  }
  return b === null ? 1 : a.localeCompare(b);
};

// ------------------------------------------------------------------ leads

export interface Lead {
  readonly id: string;
  readonly patience: number;
  /** The questions it pursues, as patterns: a topic, or any question. */
  readonly pursues: readonly Record<string, string>[];
}

export interface Inquiry {
  readonly leads: readonly Lead[];
  /** A source, a lead it was read for, and the order it was read in. */
  readonly reads: readonly (readonly [string, string, number])[];
  readonly world: World;
}

/**
 * The provenance world above, with leads pursuing one topic, the other, or
 * any question, and sources read for them in an order with ties, so leads
 * often pay off, miss, run out of patience, and finish.
 */
export const inquiry: Arbitrary.Arbitrary<Inquiry> = Arbitrary.map(
  Arbitrary.all({
    leads: Arbitrary.array(
      Arbitrary.all({
        patience: between(1, 2),
        pursues: Arbitrary.array(between(0, 2), { minLength: 1, maxLength: 2 }),
      }),
      { minLength: 1, maxLength: 3 }
    ),
    reads: Arbitrary.array(
      Arbitrary.all([between(0, 3), between(0, 2), between(1, 4)]),
      { maxLength: 8 }
    ),
    world,
  }),
  ({ leads, reads, world: given }) => {
    const named = leads.map((lead, at) => ({
      id: `l${at}`,
      patience: lead.patience,
      pursues: unique(
        lead.pursues.map((which) => (which === 2 ? {} : { topic: `t${which}` }))
      ),
    }));
    const pairs = reads.flatMap(([source, lead, order]) => {
      const to = named[lead % named.length]?.id as string;
      return [[`s${source % given.sources.length}`, to, order] as const];
    });
    return {
      leads: named,
      // A source is read for a lead once.
      reads: [
        ...new Map(
          pairs.map((read) => [`${read[0]} ${read[1]}`, read])
        ).values(),
      ],
      world: given,
    };
  }
);

export const inquiryProgram = ({ leads, reads, world: given }: Inquiry) => {
  const base = program(given) as unknown[];
  return [
    ...base.slice(0, -1),
    [
      "fact",
      ...leads.flatMap((lead) => [
        ["lead", lead.id, ["quote", "look"], lead.patience],
        ...lead.pursues.map((pattern) => [
          "pursues",
          lead.id,
          ["quote", pattern],
        ]),
      ]),
      ...reads.map(([source, lead, order]) => [
        "read_for",
        source,
        lead,
        order,
      ]),
    ],
    {
      done: ["find", "?l", ["done", "?l"]],
      exhausted: ["find", "?l", ["exhausted", "?l"]],
      live: ["find", "?l", ["live", "?l"]],
      miss: rows(["?l", "?s"], ["miss", "?l", "?s"]),
      paid: rows(["?l", "?s"], ["paid_off", "?l", "?s"]),
      progress: rows(
        ["?l", "?r", "?p", "?m"],
        ["progress", "?l", "?r", "?p", "?m"]
      ),
    },
  ];
};

/**
 * What the skill says leads derive, the plain way. A lead covers each answer
 * whose question fits a pattern it pursues, and is done when every pattern
 * covers an answer two publishers give first-hand. A source read for it pays
 * off when it says something first-hand that the lead covers; the sources
 * that do not, read after its last payoff, are its misses, and a lead with
 * as many misses as its patience is set aside.
 */
export const inquiryExpected = ({ leads, reads, world: given }: Inquiry) => {
  const corroborated = expected(given).corroborated.map(
    ([question]) => (question as { topic: string }).topic
  );
  const fits = (pattern: Record<string, string>, topic: string) =>
    pattern.topic === undefined || pattern.topic === topic;
  const firstHand = (source: string) =>
    given.claims
      .filter(
        (claim) =>
          claim.source === source &&
          !given.attributed.some(([id]) => id === claim.id)
      )
      .map((claim) => claim.topic);
  const paidOf = (lead: Lead) =>
    reads.filter(
      ([source, id]) =>
        id === lead.id &&
        firstHand(source).some((topic) =>
          lead.pursues.some((pattern) => fits(pattern, topic))
        )
    );
  const missesOf = (lead: Lead) => {
    const paid = paidOf(lead);
    const last =
      paid.length === 0 ? undefined : Math.max(...paid.map(([, , n]) => n));
    return reads.filter(
      (read) =>
        read[1] === lead.id &&
        !paid.includes(read) &&
        (last === undefined || read[2] >= last)
    );
  };
  const done = leads
    .filter((lead) =>
      lead.pursues.every((pattern) =>
        corroborated.some((topic) => fits(pattern, topic))
      )
    )
    .map((lead) => lead.id);
  const exhausted = leads
    .filter((lead) => missesOf(lead).length >= lead.patience)
    .map((lead) => lead.id);
  return {
    done,
    exhausted,
    live: leads
      .map((lead) => lead.id)
      .filter((id) => !(done.includes(id) || exhausted.includes(id))),
    miss: leads.flatMap((lead) =>
      missesOf(lead).map(([source]) => [lead.id, source])
    ),
    paid: leads.flatMap((lead) =>
      paidOf(lead).map(([source]) => [lead.id, source])
    ),
    progress: leads.map((lead) => [
      lead.id,
      reads.filter(([, id]) => id === lead.id).length,
      paidOf(lead).length,
      missesOf(lead).length,
    ]),
  };
};

// ------------------------------------------------------------------ scripts

export const scripts = <A>(name: string) =>
  import(join(SKILL, "scripts", name)) as Promise<A>;

export interface Passages {
  readonly marks: Record<string, readonly [number, number]>;
  readonly texts: Record<string, string>;
}

export type Build = (page: {
  readonly database: unknown;
  readonly engine: string;
  readonly generated: string;
  readonly page: unknown;
  readonly passages?: Passages;
}) => string;

export type Queries = (page: unknown) => Record<string, unknown>;

export const builder = import(
  join(SKILL, "scripts/build-explorer.mjs")
) as Promise<{
  readonly buildExplorer: Build;
  readonly namedReadingsOf: Queries;
  readonly passagesOf: (
    database: unknown,
    textOf: (source: string) => string | undefined
  ) => Passages;
  readonly queriesOf: Queries;
}>;

/** Text with the characters that end an element, or a replace pattern. */
export const awkward = oneOf(
  text(/^[a-z <>/!&$'"-]{0,12}$/),
  element([
    "</script>",
    "</title>",
    "<!--",
    "<script>",
    "&amp;",
    "&lt;b>",
    "$&",
    "$1",
    "\u2028",
  ])
);

export const DATA =
  /<script type="application\/json" id="lion-data">([\s\S]*?)<\/script/;
export const ENGINE =
  /<script type="text\/plain" id="lion-engine">([\s\S]*?)<\/script/;
export const TITLE = /<title>([\s\S]*?)<\/title/;

/** The bytes of the engine a page runs, as its worker is made from them. */
export const engineIn = (html: string) =>
  Buffer.from(ENGINE.exec(html)?.[1]?.trim() ?? "", "base64");

export const unescaped = (html: string) =>
  html.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const reader = scripts<{
  readonly htmlToText: (html: string) => string;
}>("page-text.mjs");

export interface Checked {
  readonly found: readonly unknown[];
  readonly missing: readonly unknown[];
  readonly unsaved: readonly unknown[];
}

export const checker = scripts<{
  readonly checkQuotes: (
    claims: readonly unknown[],
    textOf: (source: string) => string | undefined
  ) => Checked;
  readonly claimsOf: (model: unknown) => readonly unknown[];
}>("check-quotes.mjs");

export const locator = scripts<{
  readonly normalize: (text: string) => string;
  readonly whereIn: (
    text: string,
    quote: string
  ) => readonly [number, number] | undefined;
}>("check-quotes.mjs");

export const words = asset("words.json") as Record<string, unknown>;
export const withWords = (expression: unknown) => [
  "begin",
  ...Object.entries(words).map(([name, value]) => ["define", name, value]),
  expression,
];

/** Names as a sentence lists them, the plain way. */
export const listedPlainly = (names: readonly string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export interface Notes {
  readonly claims: readonly {
    readonly credits: readonly string[];
    readonly id: string;
    readonly quote: string;
    readonly says: unknown;
    readonly source: string;
    readonly where?: string;
  }[];
  readonly decisions?: readonly {
    readonly key: string;
    readonly value: unknown;
    readonly words: string;
  }[];
  readonly leads?: readonly {
    readonly id: string;
    readonly patience?: number;
    readonly pursues: readonly unknown[];
    readonly statement: string;
  }[];
  readonly sources: readonly Record<string, unknown>[];
}

export const recorder = scripts<{
  readonly normalizePublished: (v: number | null) => number | null;
  readonly problemsOf: (
    notes: Notes,
    textOf: (source: string) => string | undefined
  ) => readonly string[];
  readonly readBefore: (name: string, folder?: string) => number;
  readonly stepOf: (notes: Notes, first?: number) => unknown;
}>("record.mjs");

export const replayer = scripts<{
  readonly LEGACY_UTC_SHIMS: {
    readonly "utc-minutes": unknown;
    readonly "utc-text": unknown;
  };
  readonly expanded: (
    program: unknown,
    helpers: Record<string, unknown>
  ) => unknown;
  readonly replaySteps: (
    steps: readonly string[],
    building: string,
    run?: (args: readonly string[]) => {
      readonly status: number | null;
      readonly stdout?: string;
      readonly stderr?: string;
    }
  ) =>
    | {
        readonly ok: true;
        readonly mode: "batch" | "sequential";
        readonly invocations: number;
      }
    | {
        readonly ok: false;
        readonly mode: "batch" | "sequential";
        readonly invocations: number;
        readonly step: string;
        readonly output: string;
      };
}>("replay.mjs");

export const CASE = join(SKILL, "evals/verifies-company-figures");

export interface Check {
  readonly check: string;
  readonly rests_on: readonly string[];
}

export const grader = import(join(CASE, "grade.mjs")) as Promise<{
  readonly answers: () => readonly Check[];
  readonly queriesOf: (checks: readonly Check[]) => Record<string, unknown>;
  readonly verdicts: (
    checks: readonly Check[],
    found: Record<string, unknown>
  ) => readonly (Check & { readonly pass: boolean })[];
}>;

export const caseFile = (...path: string[]) =>
  readFileSync(join(CASE, ...path), "utf8");

/** The corpus's sources, by the id each is recorded under. */
const TEXT_FILE = /\.txt$/;
export const CORPUS = readdirSync(join(CASE, "corpus")).map((name) =>
  name.replace(TEXT_FILE, "")
);
