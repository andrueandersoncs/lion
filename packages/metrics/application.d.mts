export function beginVerification(): {
  readonly challenge: { readonly nonce: string };
  readonly start: string;
};
export function snapshot(): string;
