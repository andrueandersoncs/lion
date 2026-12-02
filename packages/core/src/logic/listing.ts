// Generated from specs/listing.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Unlisted infinite/symbolic set representation for constrained query answers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { LogicError } from "@/errors/evaluation";
import { isPredicate, listWithoutMost, namesItself, notAShape, openWithoutRest } from "@/logic/reasons";
import { optionalInner, throughNames } from "@/logic/symbols";
import { allowedBy, buildOf, isPlainObject, LogicValue, nameOf, relationOf, scalarsetAtoms, scalarsetSpec, type SchemaInfo, schemaOf, show, Unknown, valueKey } from "@/logic/terms";
import { isRecursiveInductive } from "@/logic/fit";

interface Path {
  readonly around: ReadonlySet<SchemaInfo>;
  readonly here: ReadonlySet<SchemaInfo>;
}

type Listing = Unlisted | (() => readonly unknown[]);

/** The most values one listing gives, so that it ends soon. */
export const MOST_LISTED = 100_000;

/** Why a schema cannot list the values it allows. */
class Unlisted {
  readonly why: string;

  constructor(why: string) {
    this.why = why;
  }
}

/** One step into the value: no named schema is met there yet. */
const inward = ({ around }: Path): Path =>
  ({ around, "here": new Set() });

const tooMany = () =>
  new LogicError({ "message": `A schema that stands for each value it allows may allow at most ${MOST_LISTED.toLocaleString("en")} values, so that listing them ends soon. Narrow it, or bind the value with a relation goal first.` });

/** Each listing in turn, or the first that cannot list. */
const all = (listings: readonly Listing[]) => {
  for (const listing of listings) {
    if (listing instanceof Unlisted) {
      return listing;
    }
  }
  return listings as readonly (() => readonly unknown[])[];
};

/** Every way of extending what was chosen so far with one of the choices, or of leaving it as it is too, when `optional`. */
const extend = <T>(sofar: readonly T[], choices: readonly unknown[], add: (chosen: T, choice: unknown) => T, optional = false): T[] => {
  const out: T[] = [];
  for (const chosen of sofar) {
    if (optional) {
      out.push(chosen);
    }
    for (const choice of choices) {
      out.push(add(chosen, choice));
    }
    if (out.length > MOST_LISTED) {
      throw tooMany();
    }
  }
  return out;
};

const collectionListing = <T>(partListings: readonly Listing[], rest: Listing | undefined, seed: () => T, addPart: (acc: readonly T[], values: readonly unknown[], at: number) => T[], restFilter: (value: unknown) => boolean, addRest: (chosen: T, other: unknown) => T): Listing => {
  const parts = all(partListings);
  if (parts instanceof Unlisted) {
    return parts;
  }
  if (rest instanceof Unlisted) {
    return rest;
  }
  return () => {
  let out: T[] = [seed()];
  for (const [at, part] of parts.entries()) {
    out = addPart(out, part(), at);
  }
  return rest === undefined ? out : extend(out, (rest()).filter(restFilter), addRest);
};
};

/** A record of schemas: every way of choosing a value for each key, one whose schema is optional left out too, with what the schema of its rest lists for the other keys. */
const recordListing = (fields: readonly (readonly [string, unknown])[], rest: Listing | undefined, path: Path): Listing => {
  const entries = fields.map((([key, part]) => {
  const inner = optionalInner(part);
  return { key, "optional": inner !== undefined, "schema": inner ?? part };
}));
  return collectionListing<Record<string, unknown>>(entries.map((({ schema }) => listing(schema, inward(path)))), rest, (() => ({  })), ((records, values, at) => {
  const { key, optional } = entries[at] as (typeof entries)[number];
  return extend(records, values, ((record, value) => ({ ...(record), [key]: value })), optional);
}), isPlainObject, ((record, other) => ({ ...(record), ...((other as Record<string, unknown>)) })));
};

/** A list of schemas: every way of choosing a value for each item, followed by what the schema of its rest lists for the items after them. */
const listListing = (items: readonly unknown[], rest: Listing | undefined, path: Path): Listing =>
  collectionListing<unknown[]>(items.map(((item) => listing(item, inward(path)))), rest, (() => []), ((lists, values) => extend(lists, values, ((list, value) => [...(list), value]))), Array.isArray, ((list, after) => [...(list), ...((after as unknown[]))]));

const arrayOfListing = (item: unknown, most: unknown, schema: unknown, path: Path): Listing => {
  if (most === undefined) {
    return new Unlisted(listWithoutMost(schema, item));
  }
  if (most === 0) {
    return () => [[]];
  }
  const each = listing(item, inward(path));
  if (each instanceof Unlisted) {
    return each;
  }
  return () => {
  const choices = each();
  let longest: unknown[][] = [[]];
  const lists: unknown[][] = [[]];
  for (let length = 1; length <= (most as number); length += 1) {
    longest = extend(longest, choices, ((list, value) => [...(list), value]));
    lists.push(...(longest));
    if (lists.length > MOST_LISTED) {
      throw tooMany();
    }
  }
  return lists;
};
};

const extraBuiltListing = (name: string | undefined, args: readonly unknown[], schema: unknown, path: Path): Listing | undefined => {
  if (name === "schema/fn") {
    return new Unlisted(`${show(schema)} allows functions, which cannot be listed`);
  }
  if (name === "schema/dependent") {
    return new Unlisted(`${show(schema)} has a dependent schema that cannot be listed directly`);
  }
  if (name === "schema/inductive") {
    const indName = args[0] as string;
    const ctors = args[1] as Record<string, Record<string, unknown>>;
    if (isRecursiveInductive(indName, ctors)) {
      return new Unlisted(`"${indName}" is a recursive inductive schema`);
    }
    const variants = (Object.entries(ctors)).map(((entry) => ({ "tag": entry[0], ...(entry[1]) })));
    const parts = all(variants.map(((v) => listing(v, path))));
    return parts instanceof Unlisted ? parts : (() => parts.flatMap(((p) => p())));
  }
  return undefined;
};

/** The values what a function of the `schema` module builds allows. */
const builtListing = (name: string | undefined, args: readonly unknown[], schema: unknown, path: Path): Listing | undefined => {
  switch (name) {
    case "schema/anyOf":
      {
        const parts = all(args.map(((part) => listing(part, path))));
        return parts instanceof Unlisted ? parts : (() => parts.flatMap(((part) => part())));
      }
    case "schema/allOf":
      {
        const parts = args.map(((part) => listing(part, path)));
        return (parts.find(((part) => !((part instanceof Unlisted)))) ?? parts[0]) ?? new Unlisted("schema/allOf of no schemas allows every value");
      }
    case "schema/optional":
      return listing(args[0], path);
    case "schema/arrayOf":
      return arrayOfListing(args[0], args[1], schema, path);
    case "schema/recordOf":
      return new Unlisted(`${show(schema)} allows records with any keys`);
    case "schema/open":
      {
        const [shape, ...rest] = args;
        if (rest.length === 0) {
          return new Unlisted(openWithoutRest(schema));
        }
        const after = listing(rest[0], inward(path));
        const items = throughNames(shape);
        if (Array.isArray(items)) {
          return listListing(items, after, path);
        }
        return isPlainObject(items) ? recordListing(Object.entries(items), after, path) : new Unlisted(notAShape(shape));
      }
    case "schema/scalarset":
      const spec = scalarsetSpec(args);
      return () => scalarsetAtoms(spec.domain, spec.size);
    default:
      return extraBuiltListing(name, args, schema, path);
  }
};

/** The values a function allows as a schema. */
const functionListing = (schema: unknown, path: Path): Listing => {
  const named = schemaOf(schema);
  if (named !== undefined) {
    if (named.definition === undefined) {
      return new Unlisted(`"${named.name}" is still being declared`);
    }
    if (path.here.has(named)) {
      return () => [];
    }
    if (path.around.has(named)) {
      return new Unlisted(namesItself(named.name));
    }
    return listing(named.shape, { "around": new Set([...(path.around), named]), "here": new Set([...(path.here), named]) });
  }
  const allowed = allowedBy(schema);
  if (allowed !== undefined) {
    return () => allowed;
  }
  const built = buildOf(schema);
  const listingBuilt = built === undefined ? undefined : builtListing(nameOf(built.by), built.args, schema, path);
  if (listingBuilt !== undefined) {
    return listingBuilt;
  }
  const relation = relationOf(schema);
  if (relation !== undefined) {
    return new Unlisted(`"${relation.name}" is a relation; bind the value with the relation goal ["${relation.name}", value] instead`);
  }
  return new Unlisted(isPredicate(schema));
};

/** The values a schema allows, or why it cannot list them. */
const listing = (schema: unknown, path: Path = START): Listing => {
  if (schema instanceof LogicValue) {
    return new Unlisted(`${show(schema)} is not known yet`);
  }
  if ((typeof schema) === "function") {
    return functionListing(schema, path);
  }
  if (Array.isArray(schema)) {
    return listListing(schema, undefined, path);
  }
  if (isPlainObject(schema) && !((schema instanceof Unknown))) {
    return recordListing(Object.entries(schema), undefined, path);
  }
  return () => [schema];
};

/** Why a schema cannot stand for each value it allows, as a sentence; undefined when it can. */
export const unlisted = (schema: unknown): string | undefined => {
  const found = listing(schema);
  return found instanceof Unlisted ? sentence(found) : undefined;
};

const sentence = ({ why }: Unlisted) =>
  `A schema binds the value it checks only when it can stand for each value it allows, and here ${why}.`;

/** The values a schema can stand for, each once: every value that fits it is among them. Fails when the schema cannot list them, or lists too many. */
export const candidatesOf = (schema: unknown): readonly unknown[] => {
  const found = listing(schema);
  if (found instanceof Unlisted) {
    throw new LogicError({ "message": sentence(found) });
  }
  const values = found();
  if (values.length > MOST_LISTED) {
    throw tooMany();
  }
  return [...((new Map(values.map(((value) => [valueKey(value), value])))).values())];
};

const START: Path = { "around": new Set(), "here": new Set() };
