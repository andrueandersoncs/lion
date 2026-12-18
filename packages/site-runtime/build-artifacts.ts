// Generates all shareable public Lion UI artifacts (docs/artifacts/*.html)
// and the calm, gallery-first Lion Artifact Gallery & Live Studio
// (docs/playground.html) from the flagship JSON programs in packages/examples/.
//
//   bun run artifacts            write docs/artifacts/*.html and docs/playground.html
//   bun run artifacts --check    fail when any generated file is out of date
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildHostedFragmentViewerHtml,
  buildPublicArtifactHtml,
} from "@lionlang/ui/artifact";
import { verifyUiProgram, verifyUiStylesheet } from "@lionlang/ui/verify";
import {
  collectLiveCapabilityInventory,
  syncCapabilityAtlasProgram,
} from "./src/capability-atlas-sync.ts";
import { buildPlaygroundHtml } from "./src/render-playground.ts";
import {
  ARTIFACT_SPECS,
  renderSiteNav,
  SITE_NAV_CSS,
  SITE_NAV_SCRIPT,
} from "./src/site-catalog.ts";

const REPOSITORY = join(import.meta.dirname, "../..");
const DOCS_DIR = join(REPOSITORY, "docs");
const ARTIFACTS_DIR = join(DOCS_DIR, "artifacts");
const EXAMPLES_DIR = join(REPOSITORY, "packages/examples");
const UI_STYLES_PATH = join(REPOSITORY, "packages/ui/src/styles.css");
const STATIC_VIEWER_JS_PATH = join(
  REPOSITORY,
  "packages/ui/dist/static-viewer.js"
);

const checkOnly = process.argv.includes("--check");
if (process.argv.includes("--no-cache")) {
  process.env.LION_NO_RESEARCH_SNAPSHOT_CACHE = "1";
}
const uiCss = readFileSync(UI_STYLES_PATH, "utf8");

// Dynamically verify packages/examples/capability-atlas.json against the live
// 5-in-1 @lionlang/core special forms and primitives surface.
const liveCapabilityInventory = collectLiveCapabilityInventory(REPOSITORY);
const atlasPath = join(EXAMPLES_DIR, "capability-atlas.json");
const atlasRaw = readFileSync(atlasPath, "utf8");
const parsedAtlas = JSON.parse(atlasRaw) as readonly unknown[];
const syncedAtlasProgram = syncCapabilityAtlasProgram(
  parsedAtlas,
  liveCapabilityInventory
);
if (JSON.stringify(parsedAtlas) !== JSON.stringify(syncedAtlasProgram)) {
  if (checkOnly) {
    console.error(
      `STALE live capability atlas: ${atlasPath}. Update special form / primitive counts to match @lionlang/core (${liveCapabilityInventory.specialForms.length} forms, ${liveCapabilityInventory.primitives.length} primitives).`
    );
    process.exit(1);
  }
  const syncedAtlasText = `${JSON.stringify(syncedAtlasProgram, null, 2)}\n`;
  writeFileSync(atlasPath, syncedAtlasText, "utf8");
  console.log(
    `Synced ${atlasPath} (${liveCapabilityInventory.specialForms.length} forms, ${liveCapabilityInventory.primitives.length} primitives)`
  );
}

const presets = ARTIFACT_SPECS.map((spec) => ({
  ...spec,
  program:
    spec.id === "capability-atlas"
      ? syncedAtlasProgram
      : JSON.parse(readFileSync(join(EXAMPLES_DIR, spec.exampleFile), "utf8")),
}));

// Formally verify the UI stylesheet and every generated Lion UI artifact
// against Lion's unified craft Datalog rules before emitting HTML.
const cssVerification = verifyUiStylesheet(uiCss);
if (!cssVerification.passed) {
  console.error(
    `UI stylesheet containment verification failed (${cssVerification.violations.length} violation(s)):`
  );
  for (const violation of cssVerification.violations) {
    console.error(
      `  - [${violation.rule}] ${violation.nodeId}: ${violation.message}`
    );
  }
  process.exit(1);
}

const verifications = new Map<
  string,
  { readonly passed: boolean; readonly violationCount: number }
>();
let verificationFailures = 0;

for (const preset of presets) {
  const { verification } = await verifyUiProgram(preset.program, {
    id: preset.id,
    title: preset.title,
  });
  verifications.set(preset.id, {
    passed: verification.hardPassed,
    violationCount: verification.violations.length,
  });
  if (!verification.hardPassed) {
    verificationFailures += 1;
    console.error(
      `UI/UX verification failed for artifact "${preset.id}" (${verification.violations.length} violation(s)):`
    );
    for (const violation of verification.violations) {
      console.error(
        `  - [${violation.rule}] ${violation.nodeId}: ${violation.message}`
      );
    }
  }
}

if (verificationFailures > 0) {
  console.error(
    `${verificationFailures} artifact(s) failed formal UI/UX verification.`
  );
  process.exit(1);
}

const outputs: { readonly content: string; readonly path: string }[] = [
  ...presets.map((preset) => {
    const summary = verifications.get(preset.id);
    return {
      content: buildPublicArtifactHtml({
        css: uiCss,
        description: preset.description,
        docsHref: "../docs.html",
        galleryHref: "../playground.html",
        homeHref: "../index.html",
        program: preset.program,
        runtimeScriptUrl: "../lion-artifact-runtime.js",
        siteNavCss: SITE_NAV_CSS,
        siteNavHtml: renderSiteNav({
          basePrefix: "../",
          page: preset.id === "capability-atlas" ? "capabilities" : "artifact",
          scrolled: true,
        }),
        siteNavScript: SITE_NAV_SCRIPT,
        studioHref: `../playground.html#preset=${preset.id}`,
        theme: "dark",
        title: preset.title,
        ...(summary
          ? {
              verification: {
                passed: summary.passed,
                skillLabel: "unified-craft",
                violationCount: summary.violationCount,
              },
            }
          : {}),
      }),
      path: join(ARTIFACTS_DIR, preset.slug),
    };
  }),
  {
    content: buildPlaygroundHtml(uiCss, presets),
    path: join(DOCS_DIR, "playground.html"),
  },
  {
    content: buildHostedFragmentViewerHtml({
      inlineViewerJs: readFileSync(STATIC_VIEWER_JS_PATH, "utf8"),
      theme: "dark",
      title: "Lion Zero-Server Architecture Viewer",
    }),
    path: join(DOCS_DIR, "view.html"),
  },
];

let stale = 0;
if (!checkOnly) {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
}

for (const out of outputs) {
  let existing = "";
  let hasExisting = false;
  try {
    existing = readFileSync(out.path, "utf8");
    hasExisting = true;
  } catch {
    existing = "";
  }
  if (checkOnly) {
    if (!hasExisting || existing !== out.content) {
      console.error(`STALE artifact output: ${out.path}`);
      stale += 1;
    }
  } else if (!hasExisting || existing !== out.content) {
    writeFileSync(out.path, out.content, "utf8");
    console.log(
      `Wrote ${out.path} (${Math.round(Buffer.byteLength(out.content, "utf8") / 1024)} KB)`
    );
  }
}

if (checkOnly && stale > 0) {
  console.error(
    `${stale} artifact file(s) out of date. Run \`bun run --cwd packages/site-runtime artifacts\`.`
  );
  process.exit(1);
}
