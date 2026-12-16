// No changes to the evaluator, including the handling of public step
// limits. This adapter provides one ordinary first-class host procedure.
import { createSession, safeStdlib } from "@lionlang/core";

export const evaluate = (program, maxSteps) => (read) => {
  const session = createSession({
    environment: { ...safeStdlib, "read-bit": read },
  });
  try {
    const value = session.evalSync(
      program,
      maxSteps === undefined ? {} : { limits: { maxSteps } }
    );
    return { returned: value };
  } catch (e) {
    if (e?._tag !== "ResourceLimitError" || e.limit !== "steps") {
      throw e;
    }
    return { stopped: JSON.parse(JSON.stringify(e)) };
  }
};
