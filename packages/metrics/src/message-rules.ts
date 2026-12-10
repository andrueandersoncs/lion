/**
 * Loads and evaluates message-rules.json in Lion to audit core error message readings and wording unity.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { evaluate, type Lion } from "./lion.ts";

export interface Group {
  readonly because?: string;
  readonly rule: string;
  readonly says: string;
  readonly texts: readonly string[];
  readonly topic: string;
}

export interface Topic {
  readonly messages: number;
  readonly rules: number;
  readonly topic: string;
}

export interface MessageRules {
  /** Readings of messages the source no longer has. */
  readonly gone: readonly (readonly [text: string, rule: string])[];
  /** Rules kept in several wordings, with why each stays. */
  readonly kept: readonly Group[];
  /** Rules kept on purpose that one wording states now. */
  readonly keptAlone: readonly string[];
  readonly topics: readonly Topic[];
  /** Rules stated in several wordings that nothing keeps. */
  readonly toUnify: readonly Group[];
  /** Messages no reading says the rule of. */
  readonly unread: readonly string[];
  /** Rules a reading names that the model does not state. */
  readonly unstated: readonly string[];
}

type Row = readonly string[];

const RULES = join(import.meta.dirname, "message-rules.json");

export const messageRulesForms = (
  text: string = readFileSync(RULES, "utf8")
): unknown[] => (JSON.parse(text) as unknown[]).slice(1);

export const messageRulesProgram = (
  messages: readonly string[],
  forms: readonly unknown[] = messageRulesForms()
): unknown => [
  "begin",
  ...forms,
  ...(messages.length === 0
    ? []
    : [["fact", ...messages.map((text) => ["message", ["quote", text]])]]),
  [
    "array/make",
    [
      "find",
      ["array/make", "?r", "?k", "?s", "?ts"],
      ["to_unify", "?r", "?k", "?s", "?ts"],
    ],
    [
      "find",
      ["array/make", "?r", "?k", "?s", "?ts", "?b"],
      ["and", ["several", "?r", "?k", "?s", "?ts"], ["kept", "?r", "?b"]],
    ],
    [
      "find",
      ["array/make", "?k", "?n", "?m"],
      ["topic_size", "?k", "?n", "?m"],
    ],
    ["find", "?t", ["unread", "?t"]],
    ["find", ["array/make", "?t", "?r"], ["gone", "?t", "?r"]],
    ["find", "?r", ["unstated", "?r"]],
    ["find", "?r", ["kept_alone", "?r"]],
  ],
];

const group = (row: readonly unknown[]): Group => {
  const rule = row[0] as string;
  const topic = row[1] as string;
  const says = row[2] as string;
  const texts = row[3] as readonly string[];
  const because = row[4] as string | undefined;
  return because === undefined
    ? { rule, says, texts, topic }
    : { because, rule, says, texts, topic };
};

export const messageRules = (
  lion: Lion,
  messages: readonly string[],
  forms?: readonly unknown[]
): Effect.Effect<MessageRules, string> =>
  Effect.flatMap(
    evaluate(lion, messageRulesProgram(messages, forms)),
    (outcome) => {
      if (!outcome.ok) {
        return Effect.fail(outcome.error);
      }
      const tuple = outcome.value as [
        Row[],
        Row[],
        [string, number, number][],
        string[],
        [string, string][],
        string[],
        string[],
      ];
      return Effect.succeed({
        gone: tuple[4],
        kept: tuple[1].map(group),
        keptAlone: tuple[6],
        toUnify: tuple[0].map(group),
        topics: tuple[2].map((row) => ({
          messages: row[2],
          rules: row[1],
          topic: row[0],
        })),
        unread: tuple[3],
        unstated: tuple[5],
      });
    }
  );

const listed = (heading: string, items: readonly string[]): string[] =>
  items.length === 0 ? [] : ["", heading, ...items.map((item) => `  ${item}`)];

const groupLines = (groups: readonly Group[]): string[] =>
  groups.flatMap((__p0) => {
    const because = __p0.because;
    const rule = __p0.rule;
    const says = __p0.says;
    const texts = __p0.texts;
    const topic = __p0.topic;
    return [
      `  ${rule} (${topic}): ${says}`,
      ...(because === undefined ? [] : [`    kept: ${because}`]),
      ...texts.map((text) => `    ${JSON.stringify(text)}`),
    ];
  });

export const messageRulesLines = (model: MessageRules): string[] => {
  const messages = model.topics.reduce((sum, __p1) => {
    const n = __p1.messages;
    return sum + n;
  }, 0);
  const rules = model.topics.reduce((sum, __p1) => {
    const n = __p1.rules;
    return sum + n;
  }, 0);
  return [
    `messages read: ${messages}, stating ${rules} rules in ${model.topics.length} topics`,
    `rules in several wordings: ${model.toUnify.length} to unify, ${model.kept.length} kept`,
    ...model.topics.map((__p0) => {
      const n = __p0.messages;
      const k = __p0.rules;
      const topic = __p0.topic;
      return `  ${topic}: ${k} rules, ${n} messages`;
    }),
    ...(model.toUnify.length === 0
      ? []
      : ["", "To unify:", ...groupLines(model.toUnify)]),
    ...(model.kept.length === 0
      ? []
      : ["", "Kept:", ...groupLines(model.kept)]),
    ...listed("Messages no reading says the rule of:", model.unread),
    ...listed(
      "Readings of messages the source no longer has:",
      model.gone.map((__p0) => {
        const text = __p0[0];
        const rule = __p0[1];
        return `${JSON.stringify(text)}: ${rule}`;
      })
    ),
    ...listed("Rules a reading names that are not stated:", model.unstated),
    ...listed("Rules kept that one wording states now:", model.keptAlone),
  ];
};
