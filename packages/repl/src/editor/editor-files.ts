/**
 * Starter documents and browser File System Access / download helpers for `@lionlang/repl`.
 */

export const STARTER_SOURCE = `[
	"+",
	1,
	2
]
`;

export const JEV_STARTER_SOURCE = `[
	"typesafe/system-one",
	{
		"model": [
			"quote",
			"jev-latest"
		],
		"state": [
			"quote",
			{
				"ticket": {
					"subject": "Duplicate charge",
					"message": "Help! I was charged twice and need this fixed today."
				}
			}
		],
		"questions": {
			"urgent": [
				"typesafe/noul",
				[
					"quote",
					"Does ticket.message convey urgency?"
				],
				[
					"quote",
					{
						"true": "The customer explicitly needs prompt action",
						"false": "The customer does not indicate urgency"
					}
				]
			],
			"department": [
				"typesafe/choice",
				[
					"quote",
					"Which team should handle this ticket?"
				],
				[
					"quote",
					{
						"billing": "Payments, charges, invoices, and refunds",
						"technical": "Bugs, outages, and integrations",
						"sales": "Pricing, upgrades, and new accounts"
					}
				]
			],
			"frustration": [
				"typesafe/score",
				[
					"quote",
					"How frustrated is the customer?"
				],
				[
					"quote",
					[
						"Calm or neutral",
						"Concerned",
						"Clearly frustrated",
						"Extremely angry"
					]
				]
			]
		}
	}
]
`;

export interface FileIdentity {
  readonly direct: boolean;
  readonly lastModified: number | null;
  readonly name: string;
}

interface WritableLike {
  close(): Promise<void>;
  write(data: string): Promise<void>;
}

export interface LionFileHandle {
  createWritable(): Promise<WritableLike>;
  getFile(): Promise<File>;
  readonly name: string;
  queryPermission?(options: {
    readonly mode: "readwrite";
  }): Promise<PermissionState>;
  requestPermission?(options: {
    readonly mode: "readwrite";
  }): Promise<PermissionState>;
}

interface LionWindow extends Window {
  showOpenFilePicker?(options: unknown): Promise<readonly LionFileHandle[]>;
  showSaveFilePicker?(options: unknown): Promise<LionFileHandle>;
}

export const readValidatedLocalFile = async (
  file: File,
  handle: LionFileHandle | null = null
): Promise<{
  readonly identity: FileIdentity;
  readonly sourceText: string;
}> => {
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("This file exceeds the 10 MB local editor limit.");
  }
  const sourceText = await file.text();
  if (sourceText.includes("\uFFFD")) {
    throw new Error(
      "The file contains invalid UTF-8 bytes. Re-export it as UTF-8 before editing."
    );
  }
  return {
    identity: {
      direct: handle !== null,
      lastModified: file.lastModified || null,
      name: file.name || handle?.name || "untitled.lion.json",
    },
    sourceText,
  };
};

export const pickOpenLionFile = async (): Promise<
  | {
      readonly file: File;
      readonly handle: LionFileHandle;
    }
  | null
  | undefined
> => {
  const picker = (window as LionWindow).showOpenFilePicker;
  if (!picker) {
    return undefined;
  }
  const [handle] = await picker({
    multiple: false,
    types: [
      {
        accept: { "application/json": [".json"] },
        description: "Lion JSON",
      },
    ],
  });
  if (!handle) {
    return null;
  }
  return { file: await handle.getFile(), handle };
};

export const triggerSourceDownload = (
  sourceText: string,
  fileName: string
): void => {
  const blob = new Blob([sourceText], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
};

export const writeSourceToFileHandle = async (
  handle: LionFileHandle,
  sourceText: string,
  expectedLastModified: number | null,
  overwrite: boolean
): Promise<FileIdentity> => {
  const permission = await handle.queryPermission?.({ mode: "readwrite" });
  if (permission === "denied") {
    const requested = await handle.requestPermission?.({ mode: "readwrite" });
    if (requested !== "granted") {
      throw new Error(
        "Write permission was denied; the document remains unsaved."
      );
    }
  }
  const backingFile = await handle.getFile();
  if (
    !overwrite &&
    expectedLastModified !== null &&
    backingFile.lastModified !== expectedLastModified
  ) {
    throw new Error("EXTERNAL_CHANGE");
  }
  const writable = await handle.createWritable();
  await writable.write(sourceText);
  await writable.close();
  const updated = await handle.getFile();
  return {
    direct: true,
    lastModified: updated.lastModified,
    name: handle.name,
  };
};

export const pickSaveLionHandle = async (
  suggestedName: string
): Promise<LionFileHandle | undefined> => {
  const picker = (window as LionWindow).showSaveFilePicker;
  if (!picker) {
    return undefined;
  }
  return await picker({
    suggestedName,
    types: [
      {
        accept: { "application/json": [".json"] },
        description: "Lion JSON",
      },
    ],
  });
};

export interface EditorFileManager {
  readonly download: () => void;
  readonly getIdentity: () => FileIdentity;
  readonly loadFile: (
    file: File,
    handle?: LionFileHandle | null
  ) => Promise<void>;
  readonly loadJevExample: () => void;
  readonly newDocument: () => void;
  readonly openFile: () => Promise<boolean>;
  readonly reloadFile: () => Promise<void>;
  readonly save: (overwrite?: boolean) => Promise<"download" | "saved">;
  readonly saveAs: () => Promise<"download" | "saved">;
}

export const createEditorFileManager = (deps: {
  readonly getSourceText: () => string;
  readonly markSaved: () => void;
  readonly resetDocument: (sourceText: string) => void;
}): EditorFileManager => {
  let identity: FileIdentity = {
    direct: false,
    lastModified: null,
    name: "untitled.lion.json",
  };
  let fileHandle: LionFileHandle | null = null;

  const loadFile = async (
    file: File,
    handle: LionFileHandle | null = null
  ): Promise<void> => {
    const loaded = await readValidatedLocalFile(file, handle);
    fileHandle = handle;
    identity = loaded.identity;
    deps.resetDocument(loaded.sourceText);
  };

  const newDocument = () => {
    fileHandle = null;
    identity = {
      direct: false,
      lastModified: null,
      name: "untitled.lion.json",
    };
    deps.resetDocument(STARTER_SOURCE);
  };

  const loadJevExample = () => {
    fileHandle = null;
    identity = {
      direct: false,
      lastModified: null,
      name: "jev-playground.lion.json",
    };
    deps.resetDocument(JEV_STARTER_SOURCE);
  };

  const openFile = async (): Promise<boolean> => {
    const picked = await pickOpenLionFile();
    if (picked === undefined) {
      return false;
    }
    if (picked !== null) {
      await loadFile(picked.file, picked.handle);
    }
    return true;
  };

  const reloadFile = async (): Promise<void> => {
    if (!fileHandle) {
      throw new Error(
        "This imported document has no direct backing file to reload."
      );
    }
    await loadFile(await fileHandle.getFile(), fileHandle);
  };

  const download = () => {
    triggerSourceDownload(deps.getSourceText(), identity.name);
    deps.markSaved();
  };

  const writeHandle = async (
    handle: LionFileHandle,
    overwrite = false
  ): Promise<void> => {
    const nextId = await writeSourceToFileHandle(
      handle,
      deps.getSourceText(),
      identity.lastModified,
      overwrite
    );
    fileHandle = handle;
    identity = nextId;
    deps.markSaved();
  };

  const saveAs = async (): Promise<"download" | "saved"> => {
    const handle = await pickSaveLionHandle(identity.name);
    if (!handle) {
      download();
      return "download";
    }
    await writeHandle(handle, true);
    return "saved";
  };

  const save = async (overwrite = false): Promise<"download" | "saved"> => {
    if (!fileHandle) {
      return saveAs();
    }
    await writeHandle(fileHandle, overwrite);
    return "saved";
  };

  return {
    download,
    getIdentity: () => identity,
    loadFile,
    loadJevExample,
    newDocument,
    openFile,
    reloadFile,
    save,
    saveAs,
  };
};
