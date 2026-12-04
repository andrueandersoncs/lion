import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { checkNoteQuotes, evaluatePlan } from "../plan.ts";
import { formatPlanReportText } from "../plan-constraints.ts";
import type { Notes } from "../record.ts";

const topicArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);
const badQuoteKindArb = Schema.Literals([
  "missing",
  "null",
  "empty",
  "spaces",
  "number",
]);
const badQuoteValueOf = (
  kind: "empty" | "missing" | "null" | "number" | "spaces"
): unknown => {
  switch (kind) {
    case "missing":
      return undefined;
    case "null":
      return null;
    case "empty":
      return "";
    case "spaces":
      return "   ";
    default:
      return 42;
  }
};

describe("history plan missing or non-string claim.quote guard", () => {
  it.effect.prop(
    "checkNoteQuotes, evaluatePlan, and formatPlanReportText never crash when claim.quote is missing or non-string",
    {
      badQuoteKind: badQuoteKindArb,
      topic: topicArb,
    },
    ({ badQuoteKind, topic }) =>
      Effect.gen(function* () {
        const badQuote = badQuoteValueOf(badQuoteKind);
        const malformedNotes = {
          claims: [
            {
              ...(badQuote === undefined ? {} : { quote: badQuote }),
              says: {
                area: "record",
                behavior: `${topic}-behavior`,
                is: "supported",
              },
            },
          ],
          decision: `Decision prose for ${topic}.`,
          title: `Malformed ${topic}`,
        } as unknown as Notes;

        const quoteErrors = checkNoteQuotes(malformedNotes);
        expect(quoteErrors.length).toBe(1);
        expect(quoteErrors[0]).toContain("missing or non-string claim.quote");

        const report = yield* evaluatePlan(malformedNotes, []);
        expect(report.complete).toBe(false);
        expect(report.quoteErrors.length).toBe(1);

        // Even if a caller injects undefined directly into quoteErrors, formatter never throws.
        const formatted = formatPlanReportText(topic, {
          ...report,
          quoteErrors: [...report.quoteErrors, undefined as unknown as string],
        });
        expect(formatted).toContain("[QUOTE]");
        expect(formatted).toContain("<missing quote>");
      }),
    { arbitrary: { runs: 15 } }
  );
});
