/** Original approval and expected outputs recorded in .lion/proofs/realize/arch2.log. */
export const extraction = {
  verifier: "3d4a91d4bb4427b7ca4b773c18e12877be51ea9e",
  before: "f3bf52d166f22499f16942a1215d9f85c842e96e",
  approval: "c1dcb3f62acbb952e40d8fc7acf830363282554e6e246ab004dab700d1d1e533",
  projection:
    "f20260ad5e4ddd948e5580c7751828c11236b905d8916b256e16d39799fc3f4c",
  expected: 5,
  files: 15,
  injectedTypeError: 2322,
} as const;

export const checkReplay = (observed: Record<string, unknown>) => {
  for (const [field, expected] of Object.entries(extraction)) {
    if (observed[field] !== expected) {
      throw new Error(`Historical extraction mismatch in ${field}`);
    }
  }
};
