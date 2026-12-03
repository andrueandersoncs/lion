/**
 * Stage-0 pure static ESM barrel/registry synthesis helper (zero I/O, zero
 * spec self-dependency; mirrors `emitBarrel` in `specs/lion-compiler.lion.json`).
 */

export interface LionBarrelEntrySpec {
  readonly export?: string;
  readonly from: string;
  readonly key?: string;
  readonly reExportNames?: readonly string[];
  readonly reExportTypeNames?: readonly string[];
  readonly registry?: string;
}

export interface LionBarrelRegistrySpec {
  readonly doc?: string;
  readonly kind: "array" | "record";
  readonly name: string;
  readonly type?: string;
}

export interface LionBarrelSpec {
  readonly entries?: readonly LionBarrelEntrySpec[];
  readonly registries?: readonly LionBarrelRegistrySpec[];
}

export interface LionRegisterInSpec extends Omit<LionBarrelEntrySpec, "from"> {
  readonly barrel: string;
}

export interface EmittedBarrelSections {
  readonly imports: readonly string[];
  readonly reExports: readonly string[];
  readonly registries: readonly string[];
}

export const barrelEntryKey = (entry: LionBarrelEntrySpec): string =>
  `${entry.from}\u0000${entry.registry ?? ""}\u0000${entry.key ?? ""}\u0000${entry.export ?? ""}`;

export const emitBarrel = (
  barrel: LionBarrelSpec | undefined,
  helpers: {
    readonly compareKey: (a: string, b: string) => number;
    readonly emitImport: (imp: {
      readonly from: string;
      readonly names?: readonly string[];
    }) => string;
    readonly emitReExport: (re: {
      readonly from: string;
      readonly names?: readonly string[];
      readonly typeNames?: readonly string[];
    }) => string;
  }
): EmittedBarrelSections => {
  if (barrel === undefined) {
    return { imports: [], reExports: [], registries: [] };
  }
  const sorted = [...(barrel.entries ?? [])].sort((a, b) =>
    helpers.compareKey(barrelEntryKey(a), barrelEntryKey(b))
  );
  const regEntries = sorted
    .filter((e) => (e.export ?? "").length > 0 && (e.registry ?? "").length > 0)
    .map((entry, idx) => ({ alias: `__barrel_${idx}`, entry }));
  const imports = regEntries.map(({ alias, entry }) =>
    helpers.emitImport({
      from: entry.from,
      names: [`${entry.export} as ${alias}`],
    })
  );
  const reExports = sorted
    .filter(
      (e) =>
        (e.reExportNames?.length ?? 0) + (e.reExportTypeNames?.length ?? 0) > 0
    )
    .map((e) =>
      helpers.emitReExport({
        from: e.from,
        names: e.reExportNames ?? [],
        typeNames: e.reExportTypeNames ?? [],
      })
    );
  const registries = (barrel.registries ?? []).map((reg) => {
    const matched = regEntries.filter(
      ({ entry }) => entry.registry === reg.name
    );
    const doc = reg.doc ? `/** ${reg.doc.replaceAll("*/", "*\\/")} */\n` : "";
    const typeAnn = reg.type ? `: ${reg.type}` : "";
    if (reg.kind === "record") {
      const body = matched
        .map(
          ({ alias, entry }) =>
            `${JSON.stringify(entry.key ?? entry.export ?? "")}: ${alias}`
        )
        .join(", ");
      const obj = body.length > 0 ? `{ ${body} }` : "{}";
      return `${doc}export const ${reg.name}${typeAnn} = ${obj};`;
    }
    const items = matched.map(({ alias }) => alias).join(", ");
    return `${doc}export const ${reg.name}${typeAnn} = [${items}];`;
  });
  return { imports, reExports, registries };
};
