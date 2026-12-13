/** Completion is a one-to-one, ordered match against an independently planned inventory.
 * Array.every skips holes, which are significant in concurrent work queues. */
export const requireCoverage = (
  label: string,
  expected: readonly string[],
  received: readonly string[]
): void => {
  if (expected.length !== received.length) {
    throw new Error(
      `${label}: incomplete coverage (${received.length}/${expected.length})`
    );
  }
  for (let index = 0; index < expected.length; index++) {
    if (
      typeof expected[index] !== "string" ||
      expected[index] !== received[index]
    ) {
      throw new Error(
        `${label}: missing or mismatched item ${index + 1} (${expected[index]})`
      );
    }
  }
};
