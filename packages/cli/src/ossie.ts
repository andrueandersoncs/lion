// Generated from specs/cli/ossie.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure OSSIE specification engine for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import { keyColumns } from "@lionlang/core/logic/model";
import { discoverForeignKeys } from "@lionlang/core/logic/ontology";

export interface OssieBundle {
  readonly "mapping.yaml": string;
  readonly "ontology.yaml": string;
  readonly "semantic_model.yaml": string;
}

export interface OssieExportOptions {
  readonly includeInferredFks?: boolean;
  readonly modelName?: string;
}

interface YamlLine {
  readonly indent: number;
  readonly text: string;
}

interface Cursor {
  index: number;
  readonly lines: readonly YamlLine[];
}

interface ParsedConceptMeta {
  readonly certified?: boolean;
  readonly description?: string;
  readonly synonyms?: readonly string[];
}

export type DetectedModelFormat = "ossie" | "unknown";

type OssieImportInput = | Partial<OssieBundle>
  | {
      readonly mappingYaml?: string;
      readonly ontologyYaml?: string;
      readonly semanticModelYaml: string;
    };

export const OSSIE_EXPORT_FILES = ["semantic_model.yaml", "ontology.yaml", "mapping.yaml"] as const;

const SAFE_BARE_YAML = /^[A-Za-z_][A-Za-z0-9_./-]*$/;

const YAML_KEYWORDS = new Set(["false", "no", "null", "off", "on", "true", "yes", "~"]);

const formatYamlScalar = (value: unknown): string => {
  if ((value === null) || (value === undefined)) {
    return "null";
  }
  if (((typeof value) === "boolean") || ((typeof value) === "number")) {
    return String(value);
  }
  const text = String(value);
  if ((SAFE_BARE_YAML.test(text) && !(YAML_KEYWORDS.has(text.toLowerCase()))) && !(text.includes(": "))) {
    return text;
  }
  return JSON.stringify(text);
};

const isScalar = (value: unknown): boolean =>
  ((((value === null) || (value === undefined)) || ((typeof value) === "string")) || ((typeof value) === "number")) || ((typeof value) === "boolean");

const serializeArrayItem = (item: unknown, pad: string, indent: number): string => {
  if (isScalar(item)) {
    return `${pad}- ${formatYamlScalar(item)}`;
  }
  if (Array.isArray(item)) {
    return `${pad}-\n${serializeYaml(item, (indent + 2))}`;
  }
  const entries = (Object.entries((item as Record<string, unknown>))).filter((([, val]) => val !== undefined));
  if (entries.length === 0) {
    return `${pad}- {}`;
  }
  const [firstKey, firstVal] = entries[0] as [string, unknown];
  const rest = Object.fromEntries(entries.slice(1));
  const firstLine = isScalar(firstVal) ? `${pad}- ${formatYamlScalar(firstKey)}: ${formatYamlScalar(firstVal)}` : `${pad}- ${formatYamlScalar(firstKey)}:\n${serializeYaml(firstVal, (indent + 4))}`;
  return entries.length === 1 ? firstLine : `${firstLine}\n${serializeYaml(rest, (indent + 2))}`;
};

export const serializeYaml = (value: unknown, indent = 0): string => {
  const pad = (" ").repeat(indent);
  if (isScalar(value)) {
    return `${pad}${formatYamlScalar(value)}`;
  }
  if (Array.isArray(value)) {
    {
      if (value.length === 0) {
        return `${pad}[]`;
      }
      return (value.map(((item) => serializeArrayItem(item, pad, indent)))).join("\n");
    }
  }
  const entries = (Object.entries((value as Record<string, unknown>))).filter((([, val]) => val !== undefined));
  if (entries.length === 0) {
    return `${pad}{}`;
  }
  return (entries.map((([key, val]) => {
  if (isScalar(val)) {
    return `${pad}${formatYamlScalar(key)}: ${formatYamlScalar(val)}`;
  }
  if (Array.isArray(val) && (val.length === 0)) {
    return `${pad}${formatYamlScalar(key)}: []`;
  }
  return `${pad}${formatYamlScalar(key)}:\n${serializeYaml(val, (indent + 2))}`;
}))).join("\n");
};

const parseYamlScalar = (raw: string): unknown => {
  const trimmed = (raw.trim()).replace(/\s+#[^"']*$/, "");
  if (trimmed.startsWith("[") && trimmed.endsWith("]") && (trimmed.length > 2)) {
    {
      const inner = (trimmed.slice(1, -1)).trim();
      const parts = [] as string[];
      let cur: string = "";
      let inD = false;
      let inS = false;
      let depth: number = 0;
      let idx: number = 0;
      while (idx < inner.length) {
        {
          const c = inner[idx];
          if ((c === "\"") && !(inS)) {
            inD = !(inD);
          } else if ((c === "'") && !(inD)) {
            inS = !(inS);
          }
          if (!(inD) && !(inS)) {
            {
              if ((c === "[") || (c === "{")) {
                depth += 1;
              }
              if ((c === "]") || (c === "}")) {
                depth -= 1;
              }
            }
          }
          if ((c === ",") && (depth === 0) && !(inD) && !(inS)) {
            {
              parts.push(cur);
              cur = "";
            }
          } else {
            cur = `${cur}${c}`;
          }
          idx += 1;
        }
      }
      if ((cur.trim()).length > 0) {
        parts.push(cur);
      }
      return parts.map(((p) => parseYamlScalar(p)));
    }
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}") && (trimmed.length > 2)) {
    try {
      return JSON.parse(trimmed);
    } catch (_jsonErr) {
      {
        const inner = (trimmed.slice(1, -1)).trim();
        const outObj = {  } as Record<string, unknown>;
        const parts = inner.split(",");
        for (const part of parts) {
          {
            const kv = splitKeyValue(part.trim());
            if (kv !== undefined) {
              outObj[kv[0]] = kv[1] !== undefined ? parseYamlScalar(kv[1]) : null;
            }
          }
        }
        return outObj;
      }
    }
  }
  if (((trimmed === "") || (trimmed === "null")) || (trimmed === "~")) {
    return null;
  }
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  if (trimmed === "[]") {
    return [];
  }
  if (trimmed === "{}") {
    return {  };
  }
  if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    return JSON.parse(trimmed);
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return (trimmed.slice(1, -1)).replaceAll("''", "'");
  }
  if (NUMBER_RE.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
};

const splitKeyValue = (text: string): readonly [string, string | undefined] | undefined => {
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (((ch === "\"") && !(inSingle)) && (text[(i - 1)] !== "\\")) {
      inDouble = !(inDouble);
    } else if ((ch === "'") && !(inDouble)) {
      inSingle = !(inSingle);
    } else if ((((ch === ":") && !(inDouble)) && !(inSingle)) && (((i + 1) === text.length) || (text[(i + 1)] === " "))) {
      {
        const rawKey = (text.slice(0, i)).trim();
        const key = String(parseYamlScalar(rawKey));
        const rest = (text.slice((i + 1))).trim();
        return [key, (rest.length === 0 ? undefined : rest)];
      }
    }
  }
  return undefined;
};

const tokenizeYamlLines = (source: string): YamlLine[] => {
  const lines: YamlLine[] = [];
  for (const raw of source.split("\n")) {
    const clean = raw.replace(TRAILING_CR_RE, "");
    const trimmed = clean.trim();
    if ((trimmed.length === 0) || trimmed.startsWith("#")) {
      continue;
    }
    const indent = clean.length - (clean.trimStart()).length;
    lines.push({ indent, "text": trimmed });
  }
  return lines;
};

const readNestedOrScalar = (cursor: Cursor, parentIndent: number, val: string | undefined): unknown => {
  if (val !== undefined) {
    return parseYamlScalar(val);
  }
  const next = cursor.lines[cursor.index];
  return (next !== undefined) && (next.indent > parentIndent) ? parseYamlBlock(cursor, next.indent) : null;
};

const parseYamlSequenceItem = (cursor: Cursor, itemIndent: number, rest: string): unknown => {
  if (rest.length === 0) {
    return readNestedOrScalar(cursor, itemIndent, undefined);
  }
  const inlineKv = splitKeyValue(rest);
  if (inlineKv === undefined) {
    return parseYamlScalar(rest);
  }
  const [key, val] = inlineKv;
  const obj: Record<string, unknown> = { [key]: readNestedOrScalar(cursor, itemIndent, val) };
  const childIndent = itemIndent + 2;
  while (cursor.index < cursor.lines.length) {
    const peek = cursor.lines[cursor.index];
    if (((peek === undefined) || (peek.indent !== childIndent)) || peek.text.startsWith("-")) {
      break;
    }
    const kv = splitKeyValue(peek.text);
    if (kv === undefined) {
      break;
    }
    cursor.index += 1;
    obj[kv[0]] = readNestedOrScalar(cursor, childIndent, kv[1]);
  }
  return obj;
};

const parseYamlSequence = (cursor: Cursor, baseIndent: number): unknown[] => {
  const out: unknown[] = [];
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index];
    if (((line === undefined) || (line.indent !== baseIndent)) || !(((line.text === "-") || line.text.startsWith("- ")))) {
      break;
    }
    cursor.index += 1;
    const rest = (line.text.slice(1)).trim();
    out.push(parseYamlSequenceItem(cursor, baseIndent, rest));
  }
  return out;
};

const parseYamlMapping = (cursor: Cursor, baseIndent: number): Record<string, unknown> => {
  const obj: Record<string, unknown> = {  };
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index];
    if (((line === undefined) || (line.indent !== baseIndent)) || line.text.startsWith("- ")) {
      break;
    }
    const kv = splitKeyValue(line.text);
    if (kv === undefined) {
      break;
    }
    cursor.index += 1;
    const [key, val] = kv;
    if (val === undefined) {
      {
        const next = cursor.lines[cursor.index];
        obj[key] = (next !== undefined) && (next.indent > baseIndent) ? parseYamlBlock(cursor, next.indent) : null;
      }
    } else {
      obj[key] = parseYamlScalar(val);
    }
  }
  return obj;
};

const parseYamlBlock = (cursor: Cursor, baseIndent: number): unknown => {
  const first = cursor.lines[cursor.index];
  if (first === undefined) {
    return null;
  }
  if ((first.text === "-") || first.text.startsWith("- ")) {
    return parseYamlSequence(cursor, baseIndent);
  }
  if (splitKeyValue(first.text) !== undefined) {
    return parseYamlMapping(cursor, baseIndent);
  }
  cursor.index += 1;
  return parseYamlScalar(first.text);
};

export const parseYaml = (source: string): unknown => {
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    return {  };
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const lines = tokenizeYamlLines(source);
  if (lines.length === 0) {
    return {  };
  }
  const cursor: Cursor = { "index": 0, lines };
  return parseYamlBlock(cursor, (lines[0]?.indent ?? 0));
};

export const detectModelFormat = (document: unknown): DetectedModelFormat => {
  if (((((typeof document) === "object") && (document !== null)) && !(Array.isArray(document))) && Array.isArray(((document as Record<string, unknown>)).semantic_model)) {
    return "ossie";
  }
  return "unknown";
};

export const exportOssieBundle = (database: LogicDatabase, options: OssieExportOptions = {  }): OssieBundle => {
  const modelName = options.modelName ?? "lion";
  const relations = ([...(database.relations.values())]).sort(((a, b) => a.name.localeCompare(b.name)));
  const fks = discoverForeignKeys(database, { "includeInferred": (options.includeInferredFks ?? true) });
  const datasets = relations.map(((rel) => {
  const pk = rel.key === undefined ? undefined : (keyColumns(rel)).filter(((col): col is string => col !== undefined));
  return { ...((rel.description === undefined ? {  } : { "description": rel.description })), "fields": rel.columns.map(((column) => ({ "name": column }))), "name": rel.name, ...(((pk === undefined) || (pk.length === 0) ? {  } : { "primary_key": pk })) };
}));
  const relationships = fks.map(((edge) => ({ "from": edge.from, "from_columns": [edge.fromColumn], "name": `${edge.from}_${edge.fromColumn}_to_${edge.to}_${edge.toColumn}`, "source": edge.source, "to": edge.to, "to_columns": [edge.toColumn] })));
  const semanticModelDoc = { "semantic_model": [{ datasets, "name": modelName, ...((relationships.length === 0 ? {  } : { relationships })) }], "version": "1.0" };
  const ontologyDoc = { "ontology": relations.map(((rel) => ({ ...((rel.certified === undefined ? {  } : { "certified": rel.certified })), "concept": rel.name, ...((rel.description === undefined ? {  } : { "description": rel.description })), ...(((rel.synonyms === undefined) || (rel.synonyms.length === 0) ? {  } : { "synonyms": [...(rel.synonyms)] })) }))), "version": "1.0" };
  const mappingDoc = { "mappings": relations.map(((rel) => ({ "concept": rel.name, "dataset": rel.name, "fields": [...(rel.columns)] }))), "ontology_ref": { "iri": "./ontology.yaml" }, "semantic_model_ref": { "iri": "./semantic_model.yaml" }, "version": "1.0" };
  return { "mapping.yaml": `${serializeYaml(mappingDoc)}\n`, "ontology.yaml": `${serializeYaml(ontologyDoc)}\n`, "semantic_model.yaml": `${serializeYaml(semanticModelDoc)}\n` };
};

const indexOntologyConcepts = (ontologyYaml: string | undefined): Map<string, ParsedConceptMeta> => {
  const byConcept = new Map<string, ParsedConceptMeta>();
  if ((ontologyYaml === undefined) || ((ontologyYaml.trim()).length === 0)) {
    return byConcept;
  }
  const parsed = parseYaml(ontologyYaml) as Record<string, unknown>;
  const entries = Array.isArray(parsed.ontology) ? parsed.ontology : [];
  for (const item of entries) {
    if (((typeof item) !== "object") || (item === null)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if ((typeof rec.concept) !== "string") {
      continue;
    }
    const synonyms = Array.isArray(rec.synonyms) ? rec.synonyms.filter(((s): s is string => (typeof s) === "string")) : undefined;
    byConcept.set(rec.concept, { ...(((typeof rec.certified) === "boolean" ? { "certified": rec.certified } : {  })), ...(((typeof rec.description) === "string" ? { "description": rec.description } : {  })), ...(((synonyms !== undefined) && (synonyms.length > 0) ? { synonyms } : {  })) });
  }
  return byConcept;
};

const indexDatasetAliases = (mappingYaml: string | undefined): Map<string, string> => {
  const datasetToConcept = new Map<string, string>();
  if ((mappingYaml === undefined) || ((mappingYaml.trim()).length === 0)) {
    return datasetToConcept;
  }
  const parsed = parseYaml(mappingYaml) as Record<string, unknown>;
  const mappings = Array.isArray(parsed.mappings) ? parsed.mappings : [];
  for (const item of mappings) {
    if (((typeof item) !== "object") || (item === null)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (((typeof rec.dataset) === "string") && ((typeof rec.concept) === "string")) {
      datasetToConcept.set(rec.dataset, rec.concept);
    }
  }
  return datasetToConcept;
};

const indexRelationships = (relationships: readonly unknown[]): Map<string, Record<string, readonly [string, string]>> => {
  const byFrom = new Map<string, Record<string, readonly [string, string]>>();
  for (const rel of relationships) {
    if (((typeof rel) !== "object") || (rel === null)) {
      continue;
    }
    const rec = rel as Record<string, unknown>;
    const from = rec.from;
    const to = rec.to;
    const fromCols = Array.isArray(rec.from_columns) ? rec.from_columns : [];
    const toCols = Array.isArray(rec.to_columns) ? rec.to_columns : [];
    if (((((typeof from) !== "string") || ((typeof to) !== "string")) || ((typeof fromCols[0]) !== "string")) || ((typeof toCols[0]) !== "string")) {
      continue;
    }
    const existing = byFrom.get(from) ?? {  };
    existing[fromCols[0]] = [to, toCols[0]];
    byFrom.set(from, existing);
  }
  return byFrom;
};

const extractFieldName = (field: unknown): string | undefined => {
  if ((typeof field) === "string") {
    return field;
  }
  if (((typeof field) === "object") && (field !== null)) {
    {
      const name = ((field as Record<string, unknown>)).name;
      return (typeof name) === "string" ? name : undefined;
    }
  }
  return undefined;
};

const buildRelationFromDataset = (dataset: Record<string, unknown>, concepts: ReadonlyMap<string, ParsedConceptMeta>, datasetToConcept: ReadonlyMap<string, string>, relsByFrom: ReadonlyMap<string, Record<string, readonly [string, string]>>): unknown[] | undefined => {
  const name = dataset.name;
  if (((typeof name) !== "string") || (name.length === 0)) {
    return undefined;
  }
  const rawFields = Array.isArray(dataset.fields) ? dataset.fields : [];
  const columns = (rawFields.map(extractFieldName)).filter(((col): col is string => col !== undefined));
  if (columns.length === 0) {
    return undefined;
  }
  const pk = Array.isArray(dataset.primary_key) ? dataset.primary_key.filter(((c): c is string => (typeof c) === "string")) : [];
  const conceptName = datasetToConcept.get(name) ?? name;
  const conceptMeta = concepts.get(conceptName);
  const description = conceptMeta?.description ?? ((typeof dataset.description) === "string" ? dataset.description : undefined);
  const references = relsByFrom.get(name);
  const options: Record<string, unknown> = { ...((pk.length === 0 ? {  } : { "key": pk })), ...((description === undefined ? {  } : { description })), ...((conceptMeta?.synonyms === undefined ? {  } : { "synonyms": conceptMeta.synonyms })), ...((conceptMeta?.certified === undefined ? {  } : { "certified": conceptMeta.certified })), ...((references === undefined ? {  } : { references })) };
  return (Object.keys(options)).length === 0 ? ["relation", name, columns] : ["relation", name, columns, options];
};

const readBundleField = (bundle: OssieImportInput, yamlKey: keyof OssieBundle, camelKey: "mappingYaml" | "ontologyYaml" | "semanticModelYaml"): string | undefined => {
  const rec = bundle as Record<string, unknown>;
  const raw = rec[yamlKey] ?? rec[camelKey];
  return (typeof raw) === "string" ? raw : undefined;
};

const collectModelRelations = (model: Record<string, unknown>, concepts: ReadonlyMap<string, ParsedConceptMeta>, datasetToConcept: ReadonlyMap<string, string>, forms: unknown[][], relationNames: string[]): void => {
  const datasets = Array.isArray(model.datasets) ? model.datasets : [];
  const rels = Array.isArray(model.relationships) ? model.relationships : [];
  const relsByFrom = indexRelationships(rels);
  for (const dataset of datasets) {
    if (((typeof dataset) !== "object") || (dataset === null)) {
      continue;
    }
    const form = buildRelationFromDataset((dataset as Record<string, unknown>), concepts, datasetToConcept, relsByFrom);
    if (form !== undefined) {
      {
        forms.push(form);
        relationNames.push((form[1] as string));
      }
    }
  }
};

export const importOssieBundle = (bundle: OssieImportInput): { readonly program: unknown[]; readonly relations: readonly string[] } => {
  const semanticYaml = readBundleField(bundle, "semantic_model.yaml", "semanticModelYaml");
  if ((semanticYaml === undefined) || ((semanticYaml.trim()).length === 0)) {
    throw new Error("Ossie import requires \"semantic_model.yaml\" content.");
  }
  const parsed = parseYaml(semanticYaml);
  if (detectModelFormat(parsed) !== "ossie") {
    throw new Error("Unrecognized model format: expected an Apache Ossie document with a top-level \"semantic_model\" list.");
  }
  const concepts = indexOntologyConcepts(readBundleField(bundle, "ontology.yaml", "ontologyYaml"));
  const datasetToConcept = indexDatasetAliases(readBundleField(bundle, "mapping.yaml", "mappingYaml"));
  const models = ((parsed as { readonly semantic_model: readonly unknown[] })).semantic_model;
  const forms: unknown[][] = [];
  const relationNames: string[] = [];
  for (const model of models) {
    if (((typeof model) === "object") && (model !== null)) {
      collectModelRelations((model as Record<string, unknown>), concepts, datasetToConcept, forms, relationNames);
    }
  }
  return { "program": ["begin", ...(forms)], "relations": relationNames };
};

const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

const TRAILING_CR_RE = /\r$/;
