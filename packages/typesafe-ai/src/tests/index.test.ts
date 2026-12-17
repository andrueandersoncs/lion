import { describe, expect, it } from "@effect/vitest";
import {
  createKernel,
  type JsonExpr,
  objGet,
  ratToNumber,
  vStr,
} from "@lionlang/core";
import type { Fetch } from "@typesafe-ai/sdk";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyTypesafeMember,
  isKnownTypesafeMember,
  isNetworkTypesafeMember,
  jsonToVal,
  makeTypeSafeBindings,
  makeTypeSafeKernelBindings,
  makeTypeSafeKernelHandler,
  makeTypeSafeModule,
  qualifyTypesafeBinding,
  runWithTypeSafeEffects,
  valToJson,
  wilson,
} from "../index.ts";

const response = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status: 200,
  });

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const KNOWN_MEMBERS = [
  "symbol",
  "noul",
  "choice",
  "score",
  "system-one",
  "models",
  "abstain",
  "driftAudit",
  "graduate",
  "snapshotFallback",
  "wilson",
] as const;

describe("TypeSafe AI 5-in-1 Lion kernel bindings", () => {
  it("builds every question type and evaluates them with Jev via runWithTypeSafeEffects", async () => {
    const requests: Array<{ body: unknown; method: string; url: string }> = [];
    const fetch: Fetch = (url, init) => {
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) : null,
        method: init?.method ?? "GET",
        url,
      });

      return Promise.resolve(
        response({
          model: "jev-1.13.0",
          answers: {
            urgent: { type: "noul", noul: 0.92 },
            department: {
              type: "choice",
              choice: "billing",
              probabilities: { billing: 0.85, technical: 0.15 },
              confidence: 0.7,
            },
            frustration: {
              type: "score",
              score: 1.6,
              legend: { "0": "Calm", "1": "Frustrated", "2": "Angry" },
              probabilities: { "0": 0.05, "1": 0.3, "2": 0.65 },
              confidence: 0.78,
            },
          },
          usage: { input_tokens: 312, output_tokens: 48 },
        })
      );
    };

    const bindings = makeTypeSafeBindings({ apiKey: "test", fetch });
    const program: JsonExpr = [
      "typesafe/system-one",
      {
        state: ["quote", "Help! My payouts have been failing for 3 days."],
        questions: {
          urgent: [
            "typesafe/noul",
            ["quote", "Does this convey urgency?"],
            {
              true: ["quote", "Explicitly time-sensitive"],
              false: ["quote", "No urgency expressed"],
            },
          ],
          department: [
            "typesafe/choice",
            ["quote", "Which team should handle this?"],
            {
              billing: ["quote", "Payments"],
              technical: ["quote", "Bugs"],
            },
          ],
          frustration: [
            "typesafe/score",
            ["quote", "How frustrated is the customer?"],
            ["quote", ["Calm", "Frustrated", "Angry"]],
          ],
        },
      },
    ];

    const outcome = await runWithTypeSafeEffects(program, bindings);
    expect(outcome.tag).toBe("ok");
    if (outcome.tag === "ok" && outcome.value.tag === "obj") {
      const jsonOut = valToJson(outcome.value);
      expect(jsonOut).toEqual({
        tag: "ok",
        value: {
          model: "jev-1.13.0",
          answers: {
            urgent: { type: "noul", noul: 0.92 },
            department: {
              type: "choice",
              choice: "billing",
              probabilities: { billing: 0.85, technical: 0.15 },
              confidence: 0.7,
            },
            frustration: {
              type: "score",
              score: 1.6,
              legend: { "0": "Calm", "1": "Frustrated", "2": "Angry" },
              probabilities: { "0": 0.05, "1": 0.3, "2": 0.65 },
              confidence: 0.78,
            },
          },
          usage: { input_tokens: 312, output_tokens: 48 },
        },
      });
    }

    expect(requests).toEqual([
      {
        body: {
          state: "Help! My payouts have been failing for 3 days.",
          questions: {
            urgent: {
              type: "noul",
              instructions: "Does this convey urgency?",
              criteria: {
                true: "Explicitly time-sensitive",
                false: "No urgency expressed",
              },
            },
            department: {
              type: "choice",
              instructions: "Which team should handle this?",
              criteria: { billing: "Payments", technical: "Bugs" },
            },
            frustration: {
              type: "score",
              instructions: "How frustrated is the customer?",
              criteria: ["Calm", "Frustrated", "Angry"],
            },
          },
          model: "jev-latest",
        },
        method: "POST",
        url: "https://api.typesafe.ai/v1/systemone",
      },
    ]);
  });

  it("lists every Jev model available to the account via host bindings and kernel effects", async () => {
    const fetch: Fetch = () =>
      Promise.resolve(
        response({
          models: [
            {
              name: "jev-latest",
              description: "Latest stable Jev model",
              release_date: "2026-09-15",
            },
          ],
        })
      );

    const mod = makeTypeSafeModule({ apiKey: "test", fetch });
    const directModels = await mod.models();
    expect(directModels).toEqual([
      {
        name: "jev-latest",
        description: "Latest stable Jev model",
        release_date: "2026-09-15",
      },
    ]);

    const bindings = makeTypeSafeBindings({ apiKey: "test", fetch });
    const outcome = await runWithTypeSafeEffects(["typesafe/models"], bindings);
    expect(outcome.tag).toBe("ok");
    if (outcome.tag === "ok" && outcome.value.tag === "arr") {
      expect(valToJson(outcome.value)).toEqual({
        tag: "ok",
        value: directModels,
      });
    }
  });

  it("composes TypeSafe AI effect calls with stateful 5-in-1 Datalog facts and queries", async () => {
    const fetch: Fetch = () =>
      Promise.resolve(
        response({
          model: "jev-1.13.0",
          answers: {
            route: {
              type: "choice",
              choice: "security",
              probabilities: { billing: 0.1, security: 0.9 },
              confidence: 0.9,
            },
          },
          usage: { input_tokens: 40, output_tokens: 10 },
        })
      );

    const handler = makeTypeSafeKernelHandler({ apiKey: "test", fetch });
    const session = createKernel({ bindings: handler.bindings });

    const outcome = await runWithTypeSafeEffects(
      [
        "let",
        [
          [
            "res",
            [
              "typesafe/system-one",
              {
                state: ["quote", "Unauthorized login attempt detected"],
                questions: {
                  route: [
                    "typesafe/choice",
                    ["quote", "Target queue?"],
                    {
                      billing: ["quote", "Billing"],
                      security: ["quote", "Security"],
                    },
                  ],
                },
              },
            ],
          ],
          ["answers", ["get", "res", ["quote", "answers"]]],
          [
            "team",
            [
              "get",
              ["get", "answers", ["quote", "route"]],
              ["quote", "choice"],
            ],
          ],
        ],
        [
          "begin",
          ["rel", "ticket_route", ["quote", ["str", "str"]]],
          ["fact", "ticket_route", ["quote", "t-1"], "team"],
          ["query", ["ticket_route", ["quote", "t-1"], "?queue"]],
        ],
      ],
      handler,
      { session }
    );

    expect(outcome.tag).toBe("ok");
    if (outcome.tag === "ok" && outcome.value.tag === "arr") {
      expect(outcome.value.items.length).toBe(1);
      const row = outcome.value.items[0];
      expect(row?.tag).toBe("obj");
      if (row?.tag === "obj") {
        expect(objGet(row, "?queue")).toEqual(vStr("security"));
      }
    }
  });

  it("supports pure sync kernel builders, Lion algebraic handle interception, and blocks unhandled network calls", async () => {
    const k = createKernel({ bindings: makeTypeSafeKernelBindings() });

    // Pure builders run synchronously with zero API key.
    const noulRes = k.eval(["typesafe/noul", ["quote", "Is this urgent?"]]);
    expect(noulRes.tag).toBe("ok");
    if (noulRes.tag === "ok" && noulRes.value.tag === "obj") {
      expect(valToJson(noulRes.value)).toEqual({
        tag: "ok",
        value: { type: "noul", instructions: "Is this urgent?" },
      });
    }

    // Unhandled network call in pure sync kernel returns blocked steering outcome.
    const blockedRes = k.eval(["typesafe/models"]);
    expect(blockedRes).toEqual({
      tag: "blocked",
      capability: "unhandled:typesafe/models",
    });

    // Pure Lion algebraic `handle` can intercept `typesafe/system-one` synchronously!
    const handledRes = k.eval([
      "handle",
      [
        "typesafe/system-one",
        {
          state: ["quote", "hello"],
          questions: { q: ["typesafe/noul", ["quote", "Greeting?"]] },
        },
      ],
      [
        [
          "typesafe/system-one",
          "req",
          "k",
          ["k", { echoedState: ["get", "req", ["quote", "state"]] }],
        ],
      ],
    ]);
    expect(handledRes.tag).toBe("ok");
    if (handledRes.tag === "ok" && handledRes.value.tag === "obj") {
      expect(valToJson(handledRes.value)).toEqual({
        tag: "ok",
        value: { echoedState: "hello" },
      });
    }

    // Rejects unresolved typed holes cleanly instead of sending over HTTP.
    const fetch: Fetch = () => Promise.resolve(response({ models: [] }));
    const holeErr = await runWithTypeSafeEffects(
      [
        "typesafe/system-one",
        { state: ["hole", "missing_input"], questions: {} },
      ],
      { apiKey: "test", fetch }
    );
    expect(holeErr.tag).toBe("err");

    // Propagates custom fallback handler for non-TypeSafe effects and reports unhandled ops as blocked.
    const handler = makeTypeSafeKernelHandler({ apiKey: "test", fetch });
    const customRes = await runWithTypeSafeEffects(
      ["perform", "custom/ping", ["quote", "hello"]],
      handler,
      {
        onUnhandledOp: (op) => ({
          tag: "resume",
          reply: vStr(`pong:${op.arg.tag === "str" ? op.arg.value : ""}`),
        }),
      }
    );
    expect(customRes).toEqual({ tag: "ok", value: vStr("pong:hello") });

    const unhandledRes = await runWithTypeSafeEffects(
      ["perform", "custom/unknown", null],
      handler
    );
    expect(unhandledRes).toEqual({
      tag: "blocked",
      capability: "unhandled:custom/unknown",
    });

    // Respects cooperative fuel budget on effectful evaluation.
    const fuelRes = await runWithTypeSafeEffects(
      ["let", [["loop", ["fn", ["n"], ["loop", ["+", "n", 1]]]]], ["loop", 0]],
      handler,
      { fuelBudget: 8 }
    );
    expect(fuelRes).toEqual({ tag: "outOfFuel" });
  });

  it.effect.prop(
    "supports custom namespaces in makeTypeSafeBindings + runWithTypeSafeEffects",
    { ns: Schema.Literals(["ai", "jev", "oracle"]) },
    ({ ns }) =>
      Effect.promise(async () => {
        const fetch: Fetch = () =>
          Promise.resolve(
            response({
              models: [
                {
                  name: "jev-custom",
                  description: "Custom ns test",
                  release_date: "2026-09-15",
                },
              ],
            })
          );
        const bindings = makeTypeSafeBindings({ apiKey: "test", fetch }, ns);
        const out = await runWithTypeSafeEffects([`${ns}/models`], bindings);
        expect(out.tag).toBe("ok");
        if (out.tag === "ok" && out.value.tag === "arr") {
          expect(valToJson(out.value)).toEqual({
            tag: "ok",
            value: [
              {
                name: "jev-custom",
                description: "Custom ns test",
                release_date: "2026-09-15",
              },
            ],
          });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "binding classification, namespace qualification, JSON/Val roundtrip, and kernel wilson satisfy exact invariants",
    {
      member: Schema.String,
      ns: Schema.Literals(["typesafe", "jev", "ai"]),
      s: intRange(0, 100),
      t: intRange(1, 100),
      scoreNum: intRange(-500, 500),
    },
    ({ member, ns, s, t, scoreNum }) => {
      // Every network member is a known member; pure builders are never network.
      for (const known of KNOWN_MEMBERS) {
        expect(isKnownTypesafeMember(known)).toBe(true);
        const cls = classifyTypesafeMember(known);
        expect(cls).toBe(isNetworkTypesafeMember(known) ? "network" : "pure");
        expect(qualifyTypesafeBinding(ns, known)).toBe(`${ns}/${known}`);
      }
      if (isNetworkTypesafeMember(member)) {
        expect(isKnownTypesafeMember(member)).toBe(true);
        expect(classifyTypesafeMember(member)).toBe("network");
      } else if (isKnownTypesafeMember(member)) {
        expect(classifyTypesafeMember(member)).toBe("pure");
      } else {
        expect(classifyTypesafeMember(member)).toBe("unknown");
      }

      // JSON <-> Val roundtrip preserves values exactly.
      const sample = {
        flag: s % 2 === 0,
        items: [scoreNum, scoreNum / 100, member, null],
        label: member,
      };
      const val = jsonToVal(sample);
      expect(valToJson(val)).toEqual({ tag: "ok", value: sample });

      // Kernel `typesafe/wilson` matches JS `wilson` exactly.
      const k = createKernel({ bindings: makeTypeSafeKernelBindings() });
      const clampedS = Math.min(s, t);
      const wRes = k.eval(["typesafe/wilson", clampedS, t]);
      expect(wRes.tag).toBe("ok");
      if (wRes.tag === "ok" && wRes.value.tag === "rat") {
        expect(ratToNumber(wRes.value.value)).toBeCloseTo(
          wilson(clampedS, t),
          12
        );
      }
    },
    { arbitrary: { runs: 50 } }
  );
});
