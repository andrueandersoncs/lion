import {
  BookOpenIcon,
  CheckCircle2Icon,
  DownloadIcon,
  Link2Icon,
  RouteIcon,
  SearchIcon,
  ShieldCheckIcon,
  UploadIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  LiveServerController,
  LiveServerSnapshot,
} from "./use-live-server";

interface OntologyTabProps {
  readonly liveServer: LiveServerController;
  readonly snapshot: LiveServerSnapshot;
}

function RelationsCatalogSection({
  snapshot,
}: {
  readonly snapshot: LiveServerSnapshot;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-xs">
          <BookOpenIcon className="size-3.5 text-primary" />
          Governed Relations ({snapshot.relations.length})
        </span>
      </div>
      {snapshot.relations.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No relations declared yet. Load and commit the Ontology Demo to
          explore.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {snapshot.relations.map((rel) => (
            <div
              className="flex flex-col gap-1 rounded-md border bg-muted/20 p-2.5 text-xs"
              key={rel.name}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <code className="font-semibold">{rel.name}</code>
                  {rel.certified ? (
                    <Badge
                      className="px-1.5 py-0 text-[10px]"
                      variant="default"
                    >
                      <CheckCircle2Icon className="mr-0.5 size-3" />
                      certified
                    </Badge>
                  ) : null}
                </div>
                <Badge variant="outline">{rel.facts} facts</Badge>
              </div>
              {rel.description ? (
                <p className="text-[11px] text-muted-foreground">
                  {rel.description}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-1">
                {rel.columns.map((col) => (
                  <code
                    className="rounded bg-muted px-1 py-0.5 text-[10px]"
                    key={col}
                  >
                    {col}
                  </code>
                ))}
                {(rel.synonyms ?? []).map((syn) => (
                  <Badge
                    className="px-1.5 py-0 text-[10px]"
                    key={syn}
                    variant="secondary"
                  >
                    ≈ {syn}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function JoinPathResultBox({
  result,
}: {
  readonly result: NonNullable<LiveServerController["joinPathResult"]>;
}) {
  if (!result.found) {
    return (
      <div className="rounded border bg-muted/20 p-2 font-mono text-[11px] text-muted-foreground">
        No join path between {result.from} and {result.to}.
      </div>
    );
  }
  if (result.path.length === 0) {
    return (
      <div className="rounded border bg-muted/20 p-2 font-mono text-[11px]">
        Same relation ({result.from})
      </div>
    );
  }
  return (
    <div className="rounded border bg-muted/20 p-2 font-mono text-[11px]">
      {result.path.map((hop, idx) => (
        <div key={`${hop.from}.${hop.fromColumn}->${hop.to}.${hop.toColumn}`}>
          {idx + 1}. {hop.from}.{hop.fromColumn} ↔ {hop.to}.{hop.toColumn} (
          {hop.source})
        </div>
      ))}
    </div>
  );
}

function ForeignKeysAndJoinPathSection({
  liveServer,
  snapshot,
}: OntologyTabProps) {
  const relNames = snapshot.relations.map((r) => r.name);
  const [fromRel, setFromRel] = useState(relNames[0] ?? "");
  const [toRel, setToRel] = useState(relNames[1] ?? relNames[0] ?? "");

  const handleFindPath = async () => {
    const f = fromRel.trim() || relNames[0] || "";
    const t = toRel.trim() || relNames[1] || "";
    if (!(f && t)) {
      return;
    }
    try {
      await liveServer.findJoinPathOnServer(f, t);
    } catch {
      // Displayed via server error alert.
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 font-medium text-xs">
        <Link2Icon className="size-3.5 text-primary" />
        Foreign Keys ({snapshot.foreignKeys.length})
      </span>
      {snapshot.foreignKeys.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No declared or inferred foreign keys yet.
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {snapshot.foreignKeys.map((fk) => (
            <div
              className="flex items-center justify-between gap-2 rounded border bg-muted/15 px-2 py-1 font-mono text-[11px]"
              key={`${fk.from}.${fk.fromColumn}->${fk.to}.${fk.toColumn}`}
            >
              <span>
                {fk.from}.{fk.fromColumn} → {fk.to}.{fk.toColumn}
              </span>
              <Badge
                className="px-1.5 py-0 text-[10px]"
                variant={fk.source === "declared" ? "default" : "secondary"}
              >
                {fk.source}
              </Badge>
            </div>
          ))}
        </div>
      )}

      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <Input
          aria-label="Join path from relation"
          className="h-7 w-28 font-mono text-xs"
          onChange={(e) => setFromRel(e.target.value)}
          placeholder={relNames[0] ?? "from"}
          value={fromRel}
        />
        <span className="text-muted-foreground text-xs">→</span>
        <Input
          aria-label="Join path to relation"
          className="h-7 w-28 font-mono text-xs"
          onChange={(e) => setToRel(e.target.value)}
          placeholder={relNames[1] ?? "to"}
          value={toRel}
        />
        <Button
          disabled={liveServer.busy}
          onClick={handleFindPath}
          size="sm"
          type="button"
          variant="outline"
        >
          <RouteIcon data-icon="inline-start" />
          Join Path
        </Button>
      </div>

      {liveServer.joinPathResult ? (
        <JoinPathResultBox result={liveServer.joinPathResult} />
      ) : null}
    </div>
  );
}

function SearchAndAnswerableSection({
  liveServer,
}: {
  readonly liveServer: LiveServerController;
}) {
  const [query, setQuery] = useState("vendor");
  const [question, setQuestion] = useState(
    "Total approved vendor freight delivery qty"
  );

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor="ontology-search-input">
          Semantic Search (synonyms, columns, descriptions)
        </Label>
        <div className="flex gap-1.5">
          <Input
            className="h-8 text-xs"
            id="ontology-search-input"
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. vendor, delivery, budget"
            value={query}
          />
          <Button
            disabled={liveServer.busy || query.trim() === ""}
            onClick={() => {
              liveServer.searchOntologyOnServer(query).catch(() => undefined);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <SearchIcon data-icon="inline-start" />
            Search
          </Button>
        </div>
        {liveServer.ontologyHits.length > 0 ? (
          <div className="flex flex-col gap-1">
            {liveServer.ontologyHits.map((hit) => (
              <div
                className="flex items-center justify-between rounded border bg-muted/20 px-2 py-1 text-xs"
                key={hit.name}
              >
                <span className="font-medium font-mono">{hit.name}</span>
                <div className="flex items-center gap-1">
                  {hit.certified ? (
                    <Badge className="px-1 py-0 text-[10px]">certified</Badge>
                  ) : null}
                  <Badge className="px-1 py-0 text-[10px]" variant="outline">
                    score {hit.score}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor="ontology-answerable-input">
          Pre-Flight Answerability Check
        </Label>
        <div className="flex gap-1.5">
          <Input
            className="h-8 text-xs"
            id="ontology-answerable-input"
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a domain question..."
            value={question}
          />
          <Button
            disabled={liveServer.busy || question.trim() === ""}
            onClick={() => {
              liveServer
                .checkAnswerableOnServer(question)
                .catch(() => undefined);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <ShieldCheckIcon data-icon="inline-start" />
            Grade
          </Button>
        </div>
        {liveServer.answerability ? (
          <div className="flex flex-col gap-1 rounded border bg-muted/20 p-2 text-xs">
            <div className="flex items-center justify-between">
              <span>
                Coverage:{" "}
                <strong>
                  {Math.round(liveServer.answerability.coverage * 100)}%
                </strong>
              </span>
              <Badge
                variant={
                  liveServer.answerability.answerable ? "default" : "secondary"
                }
              >
                {liveServer.answerability.answerable ? "Answerable" : "Partial"}
              </Badge>
            </div>
            {liveServer.answerability.missing.length > 0 ? (
              <div className="flex flex-wrap gap-1 text-[11px]">
                <span className="text-muted-foreground">Missing:</span>
                {liveServer.answerability.missing.map((m) => (
                  <Badge
                    className="px-1 py-0 text-[10px]"
                    key={m}
                    variant="outline"
                  >
                    {m}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function OssieInterchangeSection({ liveServer, snapshot }: OntologyTabProps) {
  const [importYaml, setImportYaml] = useState("");
  const [showImport, setShowImport] = useState(false);

  const handleExport = async () => {
    try {
      const files = await liveServer.exportOssieOnServer();
      if (files) {
        toast.success("Exported Apache Ossie 3-file YAML bundle");
      }
    } catch {
      // Displayed via server error alert.
    }
  };

  const handleImport = async () => {
    if (importYaml.trim() === "") {
      return;
    }
    try {
      const res = await liveServer.importOssieOnServer(importYaml);
      if (res) {
        toast.success(
          `Imported ${res.importedRelations.length} relation(s) from Ossie YAML`
        );
        setShowImport(false);
      }
    } catch {
      // Displayed via server error alert.
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-xs">Apache Ossie YAML Bundle</span>
        <div className="flex items-center gap-1.5">
          <Button
            disabled={liveServer.busy}
            onClick={handleExport}
            size="sm"
            type="button"
            variant="outline"
          >
            <DownloadIcon data-icon="inline-start" />
            Export Ossie
          </Button>
          <Button
            disabled={liveServer.busy || snapshot.mode === "replica"}
            onClick={() => setShowImport((prev) => !prev)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <UploadIcon data-icon="inline-start" />
            Import
          </Button>
        </div>
      </div>

      {showImport ? (
        <div className="flex flex-col gap-1.5">
          <Textarea
            className="min-h-[96px] font-mono text-[11px]"
            onChange={(e) => setImportYaml(e.target.value)}
            placeholder="Paste semantic_model.yaml content..."
            value={importYaml}
          />
          <Button
            disabled={liveServer.busy || importYaml.trim() === ""}
            onClick={handleImport}
            size="sm"
            type="button"
          >
            Commit Imported Relations
          </Button>
        </div>
      ) : null}

      {liveServer.ossieBundle ? (
        <div className="flex flex-col gap-1.5">
          <pre className="max-h-40 overflow-auto rounded border bg-muted/30 p-2 font-mono text-[11px]">
            {`# semantic_model.yaml\n${liveServer.ossieBundle["semantic_model.yaml"]}\n# ontology.yaml\n${liveServer.ossieBundle["ontology.yaml"]}`}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

export function OntologyTab({ liveServer, snapshot }: OntologyTabProps) {
  return (
    <TabsContent className="flex flex-col gap-4 pt-2" value="ontology">
      <RelationsCatalogSection snapshot={snapshot} />
      <Separator />
      <ForeignKeysAndJoinPathSection
        liveServer={liveServer}
        snapshot={snapshot}
      />
      <Separator />
      <SearchAndAnswerableSection liveServer={liveServer} />
      <Separator />
      <OssieInterchangeSection liveServer={liveServer} snapshot={snapshot} />
    </TabsContent>
  );
}
