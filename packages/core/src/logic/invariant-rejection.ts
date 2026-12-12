import { LogicError } from "@/errors/evaluation";

// Distinguish a rejected write from evaluation failures without parsing diagnostic text.
const invariantRejections = new WeakSet<LogicError>();
export const invariantRejected = (error: unknown): boolean =>
  error instanceof LogicError && invariantRejections.has(error);
export const assertionFailure = (message: string, subject: string) => {
  const error = new LogicError({ message });
  if (subject === "invariant") {
    invariantRejections.add(error);
  }
  return error;
};
