import { play as auth, authority } from "./authority.mjs";
import { play as deploy, deployment } from "./deployment.mjs";
import { play as perm, permissions } from "./permissions.mjs";
export function machines() {
  const { machine, control } = deployment();
  return [...permissions(), machine, control, ...authority()];
}
export function native(name, id, sequence) {
  const fn = name.startsWith("deployment")
    ? deploy
    : name.startsWith("authority")
      ? auth
      : perm;
  return fn(name, id, sequence);
}
