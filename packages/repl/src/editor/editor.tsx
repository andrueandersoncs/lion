import { pathToPointer } from "@lionlang/core/analysis/analyze";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BracesIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  DownloadIcon,
  FileInputIcon,
  FilePlus2Icon,
  FolderOpenIcon,
  KeyboardIcon,
  KeyRoundIcon,
  PlayIcon,
  PlusIcon,
  Redo2Icon,
  ReplaceIcon,
  SaveIcon,
  SearchIcon,
  SendIcon,
  ServerIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareTerminalIcon,
  Trash2Icon,
  Undo2Icon,
  WrapTextIcon,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { valueAtPath } from "./document";
import { LiveServerPanel } from "./live-server-panel";
import { searchProjection } from "./parse";
import {
  extractProofInspection,
  PROOF_DEMO_PRESETS,
  ProofResultView,
} from "./proof-inspector";
import { SemanticGraph } from "./semantic-graph";
import type { EditIntent, IndexedSemanticNode } from "./types";
import {
  type EditorController,
  MissingJevApiKeyError,
  useEditor,
} from "./use-editor";
import { useLiveServer } from "./use-live-server";

const isAbortError = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";

const useNarrowLayout = () => {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 899px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
};

interface EditorShortcutActions {
  readonly newDocument: () => void;
  readonly onError: (error: unknown) => void;
  readonly openDocument: () => void;
  readonly openPalette: () => void;
  readonly run: () => Promise<void>;
  readonly save: () => Promise<boolean>;
  readonly saveAs: () => Promise<unknown>;
}

const useEditorShortcuts = ({
  newDocument,
  onError,
  openDocument,
  openPalette,
  run,
  save,
  saveAs,
}: EditorShortcutActions) => {
  useEffect(() => {
    const actions: Readonly<Record<string, () => Promise<unknown>>> = {
      enter: run,
      k: async () => openPalette(),
      n: async () => newDocument(),
      o: async () => openDocument(),
      s: save,
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      const key = event.key === "Enter" ? "enter" : event.key.toLowerCase();
      const action = key === "s" && event.shiftKey ? saveAs : actions[key];
      if (!(modifier && action)) {
        return;
      }
      event.preventDefault();
      Promise.resolve(action()).catch(onError);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newDocument, onError, openDocument, openPalette, run, save, saveAs]);
};

interface EditorCommand {
  readonly disabledReason?: string;
  readonly group: "Document" | "Edit" | "Navigate" | "Run";
  readonly icon: typeof SaveIcon;
  readonly id: string;
  readonly label: string;
  readonly run: () => void;
  readonly shortcut?: string;
}

interface MutationDialogState {
  readonly key: string;
  readonly mode: "replace" | "insert";
  readonly source: string;
}

const EMPTY_MUTATION: MutationDialogState = {
  mode: "replace",
  source: "null",
  key: "",
};

const templateValues = [
  { label: "Value", description: "Literal null", value: "null" },
  { label: "Record", description: "Named fields", value: "{}" },
  {
    label: "Call",
    description: "Invoke a binding",
    value: '["number/add", 1, 2]',
  },
  {
    label: "Sequence",
    description: "Run in order",
    value: '["begin", null]',
  },
  {
    label: "Function",
    description: "Parameters and body",
    value: '["lambda", ["x"], "x"]',
  },
  {
    label: "Branch",
    description: "Conditional paths",
    value: '["cond", [true, null]]',
  },
] as const;

function LionMark() {
  return (
    <svg aria-label="Lion" className="lion-mark" role="img" viewBox="0 0 36 36">
      <path d="M5 5h20l6 6v20H11l-6-6V5Z" fill="currentColor" opacity=".16" />
      <path
        d="M5 5h20v6h6M5 5v20l6 6M11 31V11h20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path d="m15 15 7 3-7 3v-6Z" fill="currentColor" />
    </svg>
  );
}

function ToolButton({
  label,
  shortcut,
  ...props
}: React.ComponentProps<typeof Button> & {
  readonly label: string;
  readonly shortcut?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button aria-label={label} {...props} />
      </TooltipTrigger>
      <TooltipContent>
        <span>{label}</span>
        {shortcut ? <Kbd className="ml-2">{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

function DocumentStatus({ editor }: { readonly editor: EditorController }) {
  const status = editor.projection.status;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <p className="truncate font-semibold text-sm">
        {editor.fileIdentity.name}
      </p>
      {editor.snapshot.dirty ? (
        <Badge variant="secondary">Unsaved</Badge>
      ) : null}
      {status === "invalid-json" ? (
        <Badge variant="destructive">Invalid JSON</Badge>
      ) : null}
      {status === "invalid-lion" ? (
        <Badge variant="destructive">Invalid Lion</Badge>
      ) : null}
      {editor.graphStale ? (
        <Badge variant="outline">
          Graph at r{editor.graphProjection?.revision ?? "—"}
        </Badge>
      ) : null}
      {!editor.graphStale && status === "valid" ? (
        <Badge className="document-revision" variant="outline">
          Current r{editor.snapshot.revision}
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * What the analysis finds wrong though nothing fails, such as a match case
 * no value can reach: the program still graphs and runs.
 */
function Warnings({ editor }: { readonly editor: EditorController }) {
  const warned = editor.projection.nodes.filter(
    (node) => node.warning !== undefined
  );
  const [first] = warned;
  if (first === undefined) {
    return null;
  }
  return (
    <Alert className="m-3 w-auto" data-testid="analysis-warnings">
      <CircleAlertIcon />
      <AlertTitle>
        {warned.length === 1
          ? "One part needs a look"
          : `${warned.length} parts need a look`}
      </AlertTitle>
      <AlertDescription>
        <span>
          {first.pointer || "/"}: {first.warning}
        </span>
      </AlertDescription>
    </Alert>
  );
}

function Diagnostics({ editor }: { readonly editor: EditorController }) {
  const diagnostic = editor.projection.diagnostics[0];
  if (!(diagnostic || editor.workerError)) {
    return <Warnings editor={editor} />;
  }
  return (
    <Alert className="m-3 w-auto" variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>
        {editor.workerError
          ? "Analysis worker stopped"
          : "Document cannot be graphed"}
      </AlertTitle>
      <AlertDescription className="flex items-center justify-between gap-3">
        <span>{editor.workerError ?? diagnostic?.message}</span>
        {editor.workerError ? (
          <Button onClick={editor.restartWorker} size="sm" variant="outline">
            Restart analysis
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

const JevAnswerSchema = z
  .object({
    type: z.string().optional(),
    noul: z.number().optional(),
    choice: z.string().optional(),
    score: z.number().optional(),
    confidence: z.number().optional(),
    probabilities: z.record(z.string(), z.number()).optional(),
    legend: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

const JevResultSchema = z
  .object({
    model: z.string(),
    answers: z.record(z.string(), JevAnswerSchema),
    usage: z
      .object({
        input_tokens: z.number().optional(),
        output_tokens: z.number().optional(),
      })
      .optional(),
  })
  .passthrough();

type JevAnswerValue = z.infer<typeof JevAnswerSchema>;
type JevResult = z.infer<typeof JevResultSchema>;

const asJevResult = (value: unknown): JevResult | null => {
  const parsed = JevResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const formatProbability = (value: number) =>
  new Intl.NumberFormat(undefined, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value);

function JevAnswer({
  answer,
  name,
}: {
  readonly answer: JevAnswerValue;
  readonly name: string;
}) {
  const type = answer.type ?? "answer";
  const confidence = answer.confidence ?? null;
  const probabilities = Object.entries(answer.probabilities ?? {});
  const legend = answer.legend;
  return (
    <section className="flex flex-col gap-3 border-crease border-b pb-4 last:border-0 last:pb-0">
      <header className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-sm">{name}</h3>
        <Badge variant="outline">{type}</Badge>
      </header>
      {typeof answer.noul === "number" ? (
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground text-xs">
            True probability
          </span>
          <strong className="font-mono text-lg tabular-nums">
            {formatProbability(answer.noul)}
          </strong>
        </div>
      ) : null}
      {typeof answer.choice === "string" ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground text-xs">Selected</span>
          <Badge variant="secondary">{answer.choice}</Badge>
        </div>
      ) : null}
      {typeof answer.score === "number" ? (
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground text-xs">Score</span>
          <strong className="font-mono text-lg tabular-nums">
            {answer.score.toFixed(2)}
          </strong>
        </div>
      ) : null}
      {confidence === null ? null : (
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">Confidence</span>
          <span className="font-mono tabular-nums">
            {formatProbability(confidence)}
          </span>
        </div>
      )}
      {probabilities.length > 0 ? (
        <div className="flex flex-col gap-2">
          {probabilities.map(([key, probability]) => (
            <div className="flex flex-col gap-1" key={key}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="truncate">
                  {typeof legend?.[key] === "string" ? legend[key] : key}
                </span>
                <span className="font-mono tabular-nums">
                  {formatProbability(probability)}
                </span>
              </div>
              <Progress
                aria-label={`${name}: ${key}`}
                className="h-1.5"
                value={Math.max(0, Math.min(100, probability * 100))}
              />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function JevResultView({
  raw,
  result,
}: {
  readonly raw: string;
  readonly result: JevResult;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{result.model}</Badge>
        {result.usage?.input_tokens === undefined ? null : (
          <span className="text-muted-foreground text-xs">
            {result.usage.input_tokens} input tokens
          </span>
        )}
        {result.usage?.output_tokens === undefined ? null : (
          <span className="text-muted-foreground text-xs">
            {result.usage.output_tokens} output tokens
          </span>
        )}
      </div>
      <div className="flex flex-col gap-4">
        {Object.entries(result.answers).map(([name, answer]) => (
          <JevAnswer answer={answer} key={name} name={name} />
        ))}
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground text-xs">
          Raw JSON
        </summary>
        <pre className="result-code mt-2">{raw}</pre>
      </details>
    </div>
  );
}

function EvaluationBody({ editor }: { readonly editor: EditorController }) {
  const { evaluation } = editor;
  const jevResult = asJevResult(evaluation.result);
  const proofInspection = jevResult
    ? null
    : extractProofInspection(evaluation.result);
  const evaluationTarget = evaluation.target
    ? `${evaluation.target.label} at ${evaluation.target.pointer || "root"}`
    : null;
  return (
    <div className="graph-evaluation-content">
      {evaluation.transcript.length > 0 ? (
        <section>
          <h3 className="mb-2 font-semibold text-xs uppercase tracking-wide">
            Console
          </h3>
          <pre className="result-code">{evaluation.transcript.join("\n")}</pre>
        </section>
      ) : null}
      {evaluation.status === "scheduled" ? (
        <p className="text-muted-foreground text-sm">
          Live evaluation is queued until typing settles.
        </p>
      ) : null}
      {evaluation.status === "running" ? (
        <p className="text-sm">
          Evaluating {evaluationTarget ?? `revision ${evaluation.revision}`}…
        </p>
      ) : null}
      {evaluation.status === "canceled" ? (
        <p className="text-muted-foreground text-sm">Evaluation canceled.</p>
      ) : null}
      {evaluation.error ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Evaluation failed</AlertTitle>
          <AlertDescription>{evaluation.error}</AlertDescription>
        </Alert>
      ) : null}
      {jevResult ? (
        <JevResultView raw={evaluation.rendered} result={jevResult} />
      ) : null}
      {proofInspection ? (
        <ProofResultView
          inspection={proofInspection}
          raw={evaluation.rendered}
        />
      ) : null}
      {evaluation.rendered && !jevResult && !proofInspection ? (
        <pre className="result-code">{evaluation.rendered}</pre>
      ) : null}
    </div>
  );
}
function EvaluationDock({ editor }: { readonly editor: EditorController }) {
  const [expanded, setExpanded] = useState(true);
  const { evaluation } = editor;
  if (evaluation.status === "idle") {
    return null;
  }
  const value = evaluation.error ?? evaluation.rendered;
  const targetLabel = evaluation.target
    ? `${evaluation.target.label} · ${evaluation.target.pointer || "/"}`
    : `Revision ${evaluation.revision ?? "—"}`;
  const toggleLabel = `${expanded ? "Hide" : "Show"} evaluation output: ${evaluation.status}`;
  const copyResult = () => {
    if (!value) {
      toast.info("No evaluation output to copy");
      return;
    }
    navigator.clipboard
      .writeText(value)
      .then(() => toast.success("Result copied"))
      .catch(() => toast.error("Could not copy the result"));
  };

  return (
    <section
      aria-label={`Evaluation output: ${evaluation.status}`}
      className="evaluation-dock"
    >
      <header className="evaluation-dock-header">
        <button
          aria-controls="evaluation-dock-body"
          aria-expanded={expanded}
          aria-label={toggleLabel}
          className="evaluation-dock-summary"
          onClick={() => setExpanded((current) => !current)}
          title={toggleLabel}
          type="button"
        >
          <div className="evaluation-dock-meta">
            <span
              aria-hidden
              className="evaluation-status-mark"
              data-status={evaluation.status}
            />
            <SquareTerminalIcon aria-hidden />
            <strong>Output</strong>
            <Badge
              variant={
                evaluation.status === "failed" ? "destructive" : "outline"
              }
            >
              {evaluation.status}
            </Badge>
            {evaluation.stale ? <Badge variant="secondary">Stale</Badge> : null}
            <span className="evaluation-dock-preview">{targetLabel}</span>
          </div>
          <ChevronDownIcon aria-hidden className="evaluation-dock-chevron" />
        </button>
        <Button
          aria-label="Copy evaluation output"
          disabled={!value}
          onClick={copyResult}
          size="icon-sm"
          title="Copy output"
          variant="ghost"
        >
          <CopyIcon />
        </Button>
      </header>
      {expanded ? (
        <div
          aria-live="polite"
          className="evaluation-dock-body"
          id="evaluation-dock-body"
        >
          <EvaluationBody editor={editor} />
        </div>
      ) : null}
    </section>
  );
}

function SearchBar({ editor }: { readonly editor: EditorController }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const matches = useMemo(
    () =>
      editor.graphProjection
        ? searchProjection(editor.graphProjection, query)
        : [],
    [editor.graphProjection, query]
  );
  const reveal = (index: number) => {
    const match = matches[index];
    if (!match) {
      return;
    }
    setActiveIndex(index);
    editor.setSelectedId(match.id);
  };
  const move = (direction: -1 | 1) => {
    if (matches.length === 0) {
      return;
    }
    if (activeIndex < 0 || activeIndex >= matches.length) {
      reveal(direction === 1 ? 0 : matches.length - 1);
      return;
    }
    reveal((activeIndex + direction + matches.length) % matches.length);
  };
  const resultLabel =
    activeIndex >= 0 && activeIndex < matches.length
      ? `${activeIndex + 1} of ${matches.length}`
      : `${matches.length} match${matches.length === 1 ? "" : "es"}`;

  return (
    <div className="graph-search">
      <div className="graph-search-field">
        <SearchIcon aria-hidden />
        <Input
          aria-label="Search graph by name, value, or JSON Pointer"
          id="graph-search-input"
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              setQuery("");
              setActiveIndex(-1);
              return;
            }
            if (event.key === "Enter") {
              move(event.shiftKey ? -1 : 1);
            }
          }}
          placeholder="Search name, value, /path"
          type="search"
          value={query}
        />
      </div>
      {query ? (
        <>
          <span aria-live="polite" className="graph-search-status">
            {resultLabel}
          </span>
          <ToolButton
            disabled={matches.length === 0}
            label="Previous match"
            onClick={() => move(-1)}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowUpIcon />
          </ToolButton>
          <ToolButton
            disabled={matches.length === 0}
            label="Next match"
            onClick={() => move(1)}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowDownIcon />
          </ToolButton>
        </>
      ) : null}
    </div>
  );
}

function Breadcrumbs({ editor }: { readonly editor: EditorController }) {
  const byId = new Map(
    editor.graphProjection?.nodes.map((node) => [node.id, node]) ?? []
  );
  const chain: IndexedSemanticNode[] = [];
  let current = editor.selectedNode;
  while (current) {
    chain.unshift(current);
    current = current.parentId ? (byId.get(current.parentId) ?? null) : null;
  }
  return (
    <nav aria-label="Selection path" className="selection-breadcrumbs">
      {chain.map((node, index) => (
        <Fragment key={node.id}>
          {index > 0 ? <ChevronRightIcon aria-hidden /> : null}
          <button onClick={() => editor.setSelectedId(node.id)} type="button">
            {node.label}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

const getRunDisabledReason = (editor: EditorController) => {
  if (editor.evaluation.status === "running") {
    return "Evaluation already running";
  }
  if (editor.projection.status !== "valid" || editor.graphStale) {
    return "Open a valid Lion document before running";
  }
  return undefined;
};

interface GraphWorkspaceProps {
  readonly editor: EditorController;
  readonly narrow: boolean;
  readonly onDelete: (id: string) => void;
  readonly onMutate: (
    mode: MutationDialogState["mode"],
    nodeId?: string
  ) => void;
  readonly onReorder: (id: string, direction: -1 | 1) => void;
  readonly onRun: (id: string) => void;
  readonly onWrap: (id: string) => void;
}

function GraphWorkspace({
  editor,
  narrow,
  onDelete,
  onMutate,
  onReorder,
  onRun,
  onWrap,
}: GraphWorkspaceProps) {
  if (!editor.graphProjection) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BracesIcon />
          </EmptyMedia>
          <EmptyTitle>Start with one Lion expression</EmptyTitle>
          <EmptyDescription>
            Open a valid Lion JSON file or start a new document.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SearchBar editor={editor} />
      <div className="graph-context-bar">
        <Breadcrumbs editor={editor} />
      </div>
      <div className="graph-stage min-h-0 flex-1">
        <SemanticGraph
          layout={editor.layout}
          narrow={narrow}
          onConstraint={toast.info}
          onDelete={onDelete}
          onEdit={(id) => onMutate("replace", id)}
          onInsert={(id) => onMutate("insert", id)}
          onIntent={editor.applyIntent}
          onReorder={onReorder}
          onRun={onRun}
          onSelect={editor.setSelectedId}
          onWrap={onWrap}
          projection={editor.graphProjection}
          selectedId={editor.selectedId}
          stale={editor.graphStale}
        />
        <EvaluationDock editor={editor} />
      </div>
    </div>
  );
}

const EMPTY_SERVER_BINDINGS: readonly string[] = [];

export function GraphEditor() {
  const liveServer = useLiveServer();
  const serverBindings = useMemo(() => {
    if (liveServer.status !== "connected" || !liveServer.snapshot) {
      return EMPTY_SERVER_BINDINGS;
    }
    const names = new Set<string>();
    for (const rel of liveServer.snapshot.relations) {
      names.add(rel.name);
    }
    for (const schema of liveServer.snapshot.schemas) {
      names.add(schema);
    }
    return [...names].sort();
  }, [liveServer.snapshot, liveServer.status]);
  const editor = useEditor(serverBindings);
  const narrow = useNarrowLayout();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mutation, setMutation] = useState<MutationDialogState | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [unsavedOpen, setUnsavedOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [jevKeyOpen, setJevKeyOpen] = useState(false);
  const [jevKeyInput, setJevKeyInput] = useState("");
  const [jevKeyError, setJevKeyError] = useState<string | null>(null);
  const [runAfterJevKey, setRunAfterJevKey] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingActionRef = useRef<(() => void | Promise<void>) | null>(null);
  const pendingEvaluationRef = useRef<(() => Promise<void>) | null>(null);
  const editorRef = useRef(editor);
  editorRef.current = editor;

  useEffect(() => {
    setHydrated(true);
  }, []);

  const graphEditingReason = editor.graphStale
    ? "Open a valid Lion document before editing the graph."
    : undefined;

  const handleError = useCallback((error: unknown) => {
    if (isAbortError(error)) {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (message === "EXTERNAL_CHANGE") {
      setConflictOpen(true);
      return;
    }
    toast.error(message);
  }, []);

  const openJevKeyDialog = useCallback((afterSave?: () => Promise<void>) => {
    pendingEvaluationRef.current = afterSave ?? null;
    setJevKeyInput("");
    setJevKeyError(null);
    setRunAfterJevKey(Boolean(afterSave));
    setJevKeyOpen(true);
  }, []);

  const runEvaluation = useCallback(
    async (action: () => Promise<void>) => {
      if (editor.evaluation.status === "running") {
        return;
      }
      try {
        await action();
      } catch (error) {
        if (error instanceof MissingJevApiKeyError) {
          openJevKeyDialog(action);
          return;
        }
        handleError(error);
      }
    },
    [editor.evaluation.status, handleError, openJevKeyDialog]
  );

  const runCurrentRevision = useCallback(
    () => runEvaluation(() => editorRef.current.runEvaluation()),
    [runEvaluation]
  );
  const runNodeExpression = useCallback(
    (id: string) => {
      const action = async () => {
        const currentEditor = editorRef.current;
        const node = currentEditor.graphProjection?.nodes.find(
          ({ id: nodeId }) => nodeId === id
        );
        if (!node) {
          throw new Error("The selected expression no longer exists.");
        }
        currentEditor.setSelectedId(id);
        await currentEditor.runExpression(node);
      };
      return runEvaluation(action);
    },
    [runEvaluation]
  );

  useEffect(() => {
    const pendingEvaluation = pendingEvaluationRef.current;
    if (!(editor.jev.configured && runAfterJevKey && pendingEvaluation)) {
      return;
    }
    pendingEvaluationRef.current = null;
    setRunAfterJevKey(false);
    pendingEvaluation().catch(handleError);
  }, [editor.jev.configured, handleError, runAfterJevKey]);

  const saveJevKey = () => {
    const apiKey = jevKeyInput.trim();
    if (!apiKey) {
      setJevKeyError("Enter a TypeSafe API key.");
      return;
    }
    editor.setJevApiKey(apiKey);
    setJevKeyError(null);
    setJevKeyOpen(false);
    toast.success("TypeSafe API key ready for this tab");
  };

  const forgetJevKey = () => {
    editor.setJevApiKey(null);
    setJevKeyInput("");
    setJevKeyError(null);
    pendingEvaluationRef.current = null;
    setRunAfterJevKey(false);
    setJevKeyOpen(false);
    toast.info("TypeSafe API key forgotten");
  };

  const startOpen = useCallback(async () => {
    try {
      const handled = await editor.openFile();
      if (!handled) {
        fileInputRef.current?.click();
      }
    } catch (error) {
      handleError(error);
    }
  }, [editor, handleError]);

  const guardDestructive = useCallback(
    (action: () => void | Promise<void>) => {
      if (editor.snapshot.dirty) {
        pendingActionRef.current = action;
        setUnsavedOpen(true);
        return;
      }
      Promise.resolve(action()).catch(handleError);
    },
    [editor.snapshot.dirty, handleError]
  );

  const save = useCallback(
    async (overwrite = false) => {
      try {
        const outcome = await editor.save(overwrite);
        toast.success(
          outcome === "download" ? "Downloaded a copy" : "Saved to disk"
        );
        return true;
      } catch (error) {
        handleError(error);
        return false;
      }
    },
    [editor, handleError]
  );
  const beginMutation = useCallback(
    (mode: MutationDialogState["mode"], nodeId?: string) => {
      if (nodeId) {
        editor.setSelectedId(nodeId);
      }
      setMutation({ ...EMPTY_MUTATION, mode });
      setMutationError(null);
    },
    [editor]
  );

  const applyMutation = () => {
    if (!(mutation && editor.selectedNode)) {
      return;
    }
    try {
      const value = JSON.parse(mutation.source) as unknown;
      let intent: EditIntent;
      let nextSelectionId = editor.selectedNode.id;
      if (mutation.mode === "replace") {
        intent = { type: "replace", path: editor.selectedNode.path, value };
      } else {
        const selectedValue = valueAtPath(
          editor.snapshot.sourceText,
          editor.selectedNode.path
        );
        if (Array.isArray(selectedValue)) {
          intent = {
            type: "insert",
            parentPath: editor.selectedNode.path,
            index: selectedValue.length,
            value,
          };
          nextSelectionId = pathToPointer([
            ...editor.selectedNode.path,
            selectedValue.length,
          ]);
        } else if (selectedValue && typeof selectedValue === "object") {
          intent = {
            type: "insert",
            parentPath: editor.selectedNode.path,
            key: mutation.key,
            value,
          };
          nextSelectionId = pathToPointer([
            ...editor.selectedNode.path,
            mutation.key,
          ]);
        } else {
          throw new Error("Select an array or record before adding a child.");
        }
      }
      editor.applyIntent(intent);
      editor.setSelectedId(nextSelectionId, false);
      setMutation(null);
      setMutationError(null);
    } catch (error) {
      setMutationError(error instanceof Error ? error.message : String(error));
    }
  };

  const deleteSelected = () => {
    if (!editor.selectedNode?.parentId) {
      return;
    }
    const parentId = editor.selectedNode.parentId;
    editor.applyIntent({ type: "remove", path: editor.selectedNode.path });
    editor.setSelectedId(parentId);
    setDeleteOpen(false);
  };

  const reorderNode = (id: string, direction: -1 | 1) => {
    const selected = editor.graphProjection?.nodes.find(
      (node) => node.id === id
    );
    if (!(selected?.parentId && editor.graphProjection)) {
      return;
    }
    const parent = editor.graphProjection.nodes.find(
      ({ id: nodeId }) => nodeId === selected.parentId
    );
    if (!parent) {
      return;
    }
    const target = selected.order + direction;
    if (target < 0 || target >= parent.children.length) {
      toast.info("Already at the edge of this ordered role.");
      return;
    }
    editor.applyIntent({
      type: "reorder",
      parentPath: parent.path,
      from: selected.order,
      to: target,
    });
  };

  const wrapNode = useCallback(
    (id: string) => {
      const selected = editor.graphProjection?.nodes.find(
        (node) => node.id === id
      );
      if (!selected) {
        return;
      }
      const value = valueAtPath(editor.snapshot.sourceText, selected.path);
      editor.applyIntent({
        type: "replace",
        path: selected.path,
        value: ["quote", value],
      });
    },
    [editor]
  );

  const requestDelete = (id: string) => {
    editor.setSelectedId(id);
    setDeleteOpen(true);
  };

  const formatDocument = useCallback(() => {
    try {
      editor.replaceSource(
        `${JSON.stringify(JSON.parse(editor.snapshot.sourceText), null, "\t")}\n`
      );
      toast.success("Document formatted");
    } catch {
      toast.error("Format requires valid JSON.");
    }
  }, [editor]);

  const commands = useMemo<readonly EditorCommand[]>(
    () => [
      {
        id: "new",
        label: "New document",
        group: "Document",
        shortcut: "⌘N",
        icon: FilePlus2Icon,
        run: () => guardDestructive(editor.newDocument),
      },
      {
        id: "open",
        label: "Open local file",
        group: "Document",
        shortcut: "⌘O",
        icon: FolderOpenIcon,
        run: () => guardDestructive(startOpen),
      },
      {
        id: "jev-playground",
        label: "Open Jev playground",
        group: "Document",
        icon: SparklesIcon,
        run: () => guardDestructive(editor.loadJevExample),
      },
      {
        id: "save",
        label: "Save",
        group: "Document",
        shortcut: "⌘S",
        icon: SaveIcon,
        run: () => {
          save().catch(handleError);
        },
      },
      {
        id: "save-as",
        label: "Save as",
        group: "Document",
        shortcut: "⇧⌘S",
        icon: DownloadIcon,
        run: () => {
          editor
            .saveAs()
            .then(() => toast.success("Saved a copy"))
            .catch(handleError);
        },
      },
      {
        id: "undo",
        label: "Undo",
        group: "Edit",
        shortcut: "⌘Z",
        icon: Undo2Icon,
        disabledReason: editor.snapshot.canUndo
          ? undefined
          : "No earlier change",
        run: editor.undo,
      },
      {
        id: "redo",
        label: "Redo",
        group: "Edit",
        shortcut: "⇧⌘Z",
        icon: Redo2Icon,
        disabledReason: editor.snapshot.canRedo ? undefined : "No later change",
        run: editor.redo,
      },
      {
        id: "replace",
        label: "Replace selected expression",
        group: "Edit",
        shortcut: "↵",
        icon: ReplaceIcon,
        disabledReason: graphEditingReason,
        run: () => beginMutation("replace"),
      },
      {
        id: "insert",
        label: "Add child to selected expression",
        group: "Edit",
        shortcut: "A",
        icon: PlusIcon,
        disabledReason: graphEditingReason,
        run: () => beginMutation("insert"),
      },
      {
        id: "wrap",
        label: "Wrap selection in quote",
        group: "Edit",
        shortcut: "Q",
        icon: WrapTextIcon,
        disabledReason: graphEditingReason,
        run: () => {
          if (editor.selectedNode) {
            wrapNode(editor.selectedNode.id);
          }
        },
      },
      {
        id: "delete",
        label: "Delete selected subtree",
        group: "Edit",
        shortcut: "⌫",
        icon: Trash2Icon,
        disabledReason:
          graphEditingReason ??
          (editor.selectedNode?.parentId
            ? undefined
            : "The root must be replaced"),
        run: () => setDeleteOpen(true),
      },
      {
        id: "format",
        label: "Format document",
        group: "Edit",
        icon: BracesIcon,
        disabledReason:
          editor.projection.status === "invalid-json"
            ? "Repair JSON first"
            : undefined,
        run: formatDocument,
      },
      {
        id: "back",
        label: "Previous selection",
        group: "Navigate",
        shortcut: "⌃-",
        icon: ArrowLeftIcon,
        disabledReason:
          editor.selectionIndex <= 0 ? "No earlier selection" : undefined,
        run: () => editor.navigateSelection(-1),
      },
      {
        id: "forward",
        label: "Next selection",
        group: "Navigate",
        shortcut: "⌃⇧-",
        icon: ArrowRightIcon,
        disabledReason:
          editor.selectionIndex >= editor.selectionHistory.length - 1
            ? "No later selection"
            : undefined,
        run: () => editor.navigateSelection(1),
      },
      {
        id: "jev-key",
        label: editor.jev.configured
          ? "Replace TypeSafe API key"
          : "Add TypeSafe API key",
        group: "Run",
        icon: KeyRoundIcon,
        run: () => openJevKeyDialog(),
      },
      {
        id: "run",
        label: "Run current revision",
        group: "Run",
        shortcut: "⌘↵",
        icon: PlayIcon,
        disabledReason: getRunDisabledReason(editor),
        run: () => {
          runCurrentRevision().catch(handleError);
        },
      },
      {
        id: "live-server",
        label:
          liveServer.status === "connected"
            ? `Open live server (${liveServer.branch} · r${liveServer.snapshot?.revision ?? 0})`
            : "Connect to live lion serve",
        group: "Run",
        icon: ServerIcon,
        run: () => setServerOpen(true),
      },
      {
        id: "live-server-commit",
        label: "Commit document to live server",
        group: "Run",
        icon: SendIcon,
        disabledReason:
          liveServer.status === "connected"
            ? undefined
            : "Connect to a live server first",
        run: () => {
          liveServer
            .runOnServer("commit", editor.snapshot.sourceText)
            .then((result) =>
              toast.success(
                `Committed on ${result.branch} (r${result.revision})`
              )
            )
            .catch(handleError);
        },
      },
      {
        id: "graph-search",
        label: "Focus graph search",
        group: "Navigate",
        shortcut: "/",
        icon: SearchIcon,
        run: () => document.getElementById("graph-search-input")?.focus(),
      },
    ],
    [
      beginMutation,
      editor,
      formatDocument,
      graphEditingReason,
      guardDestructive,
      handleError,
      liveServer,
      openJevKeyDialog,
      runCurrentRevision,
      save,
      startOpen,
      wrapNode,
    ]
  );

  useEditorShortcuts({
    newDocument: () => guardDestructive(editor.newDocument),
    onError: handleError,
    openDocument: () => guardDestructive(startOpen),
    openPalette: () => setPaletteOpen(true),
    run: runCurrentRevision,
    save,
    saveAs: editor.saveAs,
  });

  const graphPane = (
    <GraphWorkspace
      editor={editor}
      narrow={narrow}
      onDelete={requestDelete}
      onMutate={beginMutation}
      onReorder={reorderNode}
      onRun={(id) => {
        runNodeExpression(id).catch(handleError);
      }}
      onWrap={wrapNode}
    />
  );

  return (
    <main className="editor-shell" data-hydrated={hydrated}>
      <header className="command-strip">
        <div className="flex min-w-0 items-center gap-3">
          <LionMark />
          <div className="min-w-0">
            <p className="font-display font-semibold text-sm">Lion Fold Map</p>
            <DocumentStatus editor={editor} />
          </div>
        </div>
        <div
          aria-label="Document commands"
          className="command-group"
          role="toolbar"
        >
          <ToolButton
            label="New document"
            onClick={() => guardDestructive(editor.newDocument)}
            size="icon-sm"
            variant="ghost"
          >
            <FilePlus2Icon />
          </ToolButton>
          <Button
            aria-label="Open"
            onClick={() => guardDestructive(startOpen)}
            size="sm"
            variant="outline"
          >
            <FolderOpenIcon data-icon="inline-start" />
            <span className="document-action-label">Open</span>
          </Button>
          <Button
            aria-label="Save"
            disabled={!editor.snapshot.dirty}
            onClick={() => {
              save().catch(handleError);
            }}
            size="sm"
            variant="outline"
          >
            <SaveIcon data-icon="inline-start" />
            <span className="document-action-label">Save</span>
          </Button>
          <Separator orientation="vertical" />
          <ToolButton
            disabled={!editor.snapshot.canUndo}
            label="Undo"
            onClick={editor.undo}
            shortcut="⌘Z"
            size="icon-sm"
            variant="ghost"
          >
            <Undo2Icon />
          </ToolButton>
          <ToolButton
            disabled={!editor.snapshot.canRedo}
            label="Redo"
            onClick={editor.redo}
            shortcut="⇧⌘Z"
            size="icon-sm"
            variant="ghost"
          >
            <Redo2Icon />
          </ToolButton>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {editor.jev.active ? (
            <>
              <Badge variant="secondary">Jev · explicit run</Badge>
              <ToolButton
                label={
                  editor.jev.configured
                    ? "Replace TypeSafe API key"
                    : "Add TypeSafe API key"
                }
                onClick={() => openJevKeyDialog()}
                size="icon-sm"
                variant="ghost"
              >
                <KeyRoundIcon />
              </ToolButton>
            </>
          ) : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline">
                    <ShieldCheckIcon data-icon="inline-start" />
                    Proofs
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel>
                    Proof &amp; SMT Inspector Demos
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {PROOF_DEMO_PRESETS.map((preset) => (
                    <DropdownMenuItem
                      className="flex flex-col items-start gap-0.5 py-2"
                      key={preset.id}
                      onSelect={() => {
                        editor.replaceSource(preset.source);
                        toast.success(`Loaded ${preset.label}`);
                      }}
                    >
                      <span className="font-medium text-xs">
                        {preset.label}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {preset.description}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                onClick={() => guardDestructive(editor.loadJevExample)}
                size="sm"
                variant="outline"
              >
                <SparklesIcon data-icon="inline-start" />
                Jev
              </Button>
              <label
                className="flex items-center gap-2 text-xs"
                htmlFor="live-evaluation"
              >
                <span>Live</span>
                <Switch
                  checked={editor.live}
                  id="live-evaluation"
                  onCheckedChange={editor.setLive}
                />
              </label>
            </>
          )}
          <Button
            aria-busy={editor.evaluation.status === "running"}
            disabled={
              editor.evaluation.status === "running" ||
              editor.graphStale ||
              editor.projection.status !== "valid"
            }
            onClick={() => runCurrentRevision().catch(handleError)}
            size="sm"
          >
            {editor.evaluation.status === "running" ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlayIcon data-icon="inline-start" />
            )}
            {editor.evaluation.status === "running" ? "Running…" : "Run"}
          </Button>
          <Button
            aria-label="Live Lion server"
            onClick={() => setServerOpen(true)}
            size="sm"
            variant={
              liveServer.status === "connected" ? "secondary" : "outline"
            }
          >
            <ServerIcon data-icon="inline-start" />
            <span className="hidden sm:inline">
              {liveServer.status === "connected"
                ? `${liveServer.branch} · r${liveServer.snapshot?.revision ?? 0}`
                : "Server"}
            </span>
          </Button>
          <Button
            aria-label="Open command palette"
            onClick={() => setPaletteOpen(true)}
            size="sm"
            variant="outline"
          >
            <KeyboardIcon data-icon="inline-start" />
            <span className="hidden sm:inline">Commands</span>
            <Kbd>⌘K</Kbd>
          </Button>
        </div>
      </header>

      <input
        accept="application/json,.json"
        aria-label="Import Lion JSON file"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            editor.loadFile(file).catch(handleError);
          }
          event.target.value = "";
        }}
        ref={fileInputRef}
        type="file"
      />
      <Diagnostics editor={editor} />

      <section className="min-h-0 flex-1">{graphPane}</section>

      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {editor.graphStale
          ? "Graph is stale; mutations and evaluation are paused."
          : `Graph current at revision ${editor.snapshot.revision}.`}
      </div>

      <CommandDialog onOpenChange={setPaletteOpen} open={paletteOpen}>
        <CommandInput placeholder="Type a command or action…" />
        <CommandList>
          <CommandEmpty>No command found.</CommandEmpty>
          {(["Document", "Edit", "Navigate", "Run"] as const).map((group) => (
            <CommandGroup heading={group} key={group}>
              {commands
                .filter((command) => command.group === group)
                .map((command) => (
                  <CommandItem
                    disabled={Boolean(command.disabledReason)}
                    key={command.id}
                    onSelect={() => {
                      command.run();
                      setPaletteOpen(false);
                    }}
                    value={`${command.label} ${command.disabledReason ?? ""}`}
                  >
                    <command.icon />
                    {command.label}
                    {command.disabledReason ? (
                      <span className="ml-auto text-muted-foreground text-xs">
                        {command.disabledReason}
                      </span>
                    ) : null}
                    {!command.disabledReason && command.shortcut ? (
                      <CommandShortcut>{command.shortcut}</CommandShortcut>
                    ) : null}
                  </CommandItem>
                ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>

      <Dialog
        onOpenChange={(open) => {
          setJevKeyOpen(open);
          if (!open) {
            setJevKeyError(null);
            setRunAfterJevKey(false);
            pendingEvaluationRef.current = null;
          }
        }}
        open={jevKeyOpen}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveJevKey();
            }}
          >
            <DialogHeader>
              <DialogTitle>TypeSafe API key</DialogTitle>
              <DialogDescription>
                Connect this tab to Jev. The key stays in memory and is never
                written into the Lion document.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field data-invalid={Boolean(jevKeyError)}>
                <FieldLabel htmlFor="jev-api-key">
                  {editor.jev.configured ? "Replacement API key" : "API key"}
                </FieldLabel>
                <Input
                  aria-invalid={Boolean(jevKeyError)}
                  autoComplete="off"
                  id="jev-api-key"
                  onChange={(event) => {
                    setJevKeyInput(event.target.value);
                    setJevKeyError(null);
                  }}
                  placeholder="Paste your TypeSafe API key"
                  type="password"
                  value={jevKeyInput}
                />
                <FieldDescription>
                  Closing or refreshing this tab clears the credential.
                </FieldDescription>
                <FieldError>{jevKeyError}</FieldError>
              </Field>
            </FieldGroup>
            <Alert>
              <CircleAlertIcon />
              <AlertTitle>Browser credential</AlertTitle>
              <AlertDescription>
                Requests travel through this app&apos;s same-origin proxy. Use a
                scoped development key rather than a production credential.
              </AlertDescription>
            </Alert>
            <DialogFooter>
              {editor.jev.configured ? (
                <Button onClick={forgetJevKey} type="button" variant="outline">
                  Forget key
                </Button>
              ) : null}
              <Button
                onClick={() => {
                  setJevKeyOpen(false);
                  setJevKeyError(null);
                  setRunAfterJevKey(false);
                }}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button type="submit">
                {runAfterJevKey ? "Save and run" : "Save key"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setMutation(null);
            setMutationError(null);
          }
        }}
        open={mutation !== null}
      >
        <DialogContent className="expression-dialog">
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              applyMutation();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {mutation?.mode === "insert"
                  ? "Add a child expression"
                  : "Replace expression"}
              </DialogTitle>
              <DialogDescription>
                Build from a Lion pattern or enter any strict JSON value. Only
                the selected expression changes.
              </DialogDescription>
            </DialogHeader>
            <section
              aria-labelledby="expression-patterns"
              className="flex flex-col gap-2"
            >
              <div>
                <h3 className="font-semibold text-sm" id="expression-patterns">
                  Start from a pattern
                </h3>
                <p className="text-muted-foreground text-xs">
                  Pick once, then refine the exact JSON below.
                </p>
              </div>
              <ToggleGroup
                aria-label="Expression pattern"
                className="expression-template-grid"
                onValueChange={(source) => {
                  if (source) {
                    setMutation((current) =>
                      current ? { ...current, source } : current
                    );
                  }
                }}
                spacing={2}
                type="single"
                value={
                  templateValues.some(({ value }) => value === mutation?.source)
                    ? mutation?.source
                    : ""
                }
                variant="outline"
              >
                {templateValues.map((template) => (
                  <ToggleGroupItem
                    aria-label={`Use ${template.label} pattern`}
                    key={template.label}
                    value={template.value}
                  >
                    <span>{template.label}</span>
                    <small>{template.description}</small>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </section>
            <FieldGroup>
              {mutation?.mode === "insert" &&
              editor.selectedNode &&
              !Array.isArray(
                valueAtPath(
                  editor.snapshot.sourceText,
                  editor.selectedNode.path
                )
              ) ? (
                <Field>
                  <FieldLabel htmlFor="expression-key">
                    Property name
                  </FieldLabel>
                  <Input
                    id="expression-key"
                    onChange={(event) =>
                      setMutation((current) =>
                        current
                          ? { ...current, key: event.target.value }
                          : current
                      )
                    }
                    placeholder="newField"
                    value={mutation.key}
                  />
                </Field>
              ) : null}
              <Field data-invalid={Boolean(mutationError)}>
                <FieldLabel htmlFor="expression-source">
                  Expression JSON
                </FieldLabel>
                <Textarea
                  aria-invalid={Boolean(mutationError)}
                  className="min-h-36 font-mono"
                  id="expression-source"
                  onChange={(event) =>
                    setMutation((current) =>
                      current
                        ? { ...current, source: event.target.value }
                        : current
                    )
                  }
                  spellCheck={false}
                  value={mutation?.source ?? ""}
                />
                <FieldDescription>
                  The change remains undoable after applying.
                </FieldDescription>
                <FieldError>{mutationError}</FieldError>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button
                onClick={() => setMutation(null)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button type="submit">
                <CheckIcon data-icon="inline-start" />
                {mutation?.mode === "insert" ? "Add expression" : "Replace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setDeleteOpen} open={deleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this subtree?</DialogTitle>
            <DialogDescription>
              The selected expression and all of its descendants will be removed
              in one undoable transaction.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setDeleteOpen(false)} variant="outline">
              Cancel
            </Button>
            <Button onClick={deleteSelected} variant="destructive">
              <Trash2Icon data-icon="inline-start" />
              Delete subtree
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setUnsavedOpen} open={unsavedOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              Save the current document before replacing it, discard it, or keep
              editing.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setUnsavedOpen(false)} variant="outline">
              Cancel
            </Button>
            <Button
              onClick={() => {
                const action = pendingActionRef.current;
                setUnsavedOpen(false);
                pendingActionRef.current = null;
                Promise.resolve(action?.()).catch(handleError);
              }}
              variant="destructive"
            >
              Discard
            </Button>
            <Button
              onClick={() => {
                save()
                  .then((saved) => {
                    if (saved) {
                      const action = pendingActionRef.current;
                      setUnsavedOpen(false);
                      pendingActionRef.current = null;
                      return action?.();
                    }
                  })
                  .catch(handleError);
              }}
            >
              <SaveIcon data-icon="inline-start" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setConflictOpen} open={conflictOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>File changed outside Lion</DialogTitle>
            <DialogDescription>
              The backing file is newer than the version opened here. Reload it,
              overwrite it, or save the editor text to another file.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setConflictOpen(false)} variant="outline">
              Cancel
            </Button>
            <Button
              onClick={() =>
                editor
                  .reloadFile()
                  .then(() => setConflictOpen(false))
                  .catch(handleError)
              }
              variant="outline"
            >
              <FolderOpenIcon data-icon="inline-start" />
              Reload
            </Button>
            <Button
              onClick={() =>
                editor
                  .saveAs()
                  .then(() => setConflictOpen(false))
                  .catch(handleError)
              }
              variant="outline"
            >
              <FileInputIcon data-icon="inline-start" />
              Save as
            </Button>
            <Button
              onClick={() =>
                save(true).then((saved) => saved && setConflictOpen(false))
              }
            >
              <SaveIcon data-icon="inline-start" />
              Overwrite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LiveServerPanel
        liveServer={liveServer}
        onLoadSource={(source) => editor.replaceSource(source)}
        onOpenChange={setServerOpen}
        open={serverOpen}
        sourceText={editor.snapshot.sourceText}
      />
    </main>
  );
}
