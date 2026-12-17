<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Amber Oracle

Imagine finding a working amber terminal in the ruins of an observatory. A lion watches from a field of stars. It has been waiting a long time. You can ask it something immediately.

That is the feeling to preserve on **lionlang.dev**. The setting borrows the stillness of an ancient monument and the phosphor glow of a 1980s computer. The first screen works like the title screen of a game. The first move teaches you how Lion reasons.

![Desktop at rest. An ASCII lion above a question about who can start work. Ana is ready and Bo is waiting.](../docs-model/repo/amber-oracle/desktop.png)

[See the same page after approval on a phone](../docs-model/repo/amber-oracle/mobile-approved.png). These are references for composition and emphasis. Glyphs vary by system font.

## What makes it Lion

1. **The lion waits.** Give the face the center and enough darkness to see its silhouette. The distant mountains frame it. The name, one plain sentence and a working 3-tab 5-in-1 Oracle terminal follow. Keep Studio and Docs easy to find. Skip the boot sequence.
2. **The visitor sees live Lion JSON and flips one everyday fact.** Across three everyday tabs (*Can everyone eat tonight's dinner?*, *Can my monthly budget ever go negative?*, and *Can I ever lock myself out?*), Lion starts by catching a real multi-hop risk, exact-rational counterexample, or state-machine lockout trace. One click updates the visible Lion JSON live and re-runs the engine in the browser.
3. **The machine shows its reasoning.** Let the eyes catch the visitor’s attention, then let the visible Lion JSON, formatted `why` tree, or verified proof certificate explain what happened. A reader with all decoration hidden should still be able to understand and reverse the decision.

The owner chose this direction over a heraldic manuscript and a pixel-art adventure. Keep the sense of discovery. Leave coats of arms, quest dialogue and arcade scores in those other worlds.

## How to make a new part fit

| Element | Design cue | Where there is room to change |
| --- | --- | --- |
| Light | Warm near-black `#100e0b`, cream text `#ffe2ad`, phosphor amber `#ffb454`. Reserve cool teal `#a4ffeb` for a positive result. | Vary brightness to suggest distance. A dim border can separate sections without competing with the eyes. |
| Type | Widely spaced Roman capitals give LION its age. Serif chapter headings slow the pace. Monospace makes the rest feel like a working terminal. | Change sizes for legibility. Keep the heading hierarchy and fixed-width artwork. |
| Marks | Brackets, plus signs, asterisks, thin rules and the density of printed characters do most of the drawing. | Extend a horizon or add a small star divider. Keep the brightest, densest detail on the face. |
| Motion | The face grows just 1.5% in seven seconds, then eases back. A few glints suggest life. The strongest light change follows a real answer. | Tune the rhythm until the reader can forget it while reading. Avoid flicker, typing delays, cursor tracking and sound on arrival. |
| Voice | Put the mystery in the scene. Use ordinary words and precise verbs for the interface. | Prefer “Edit in Studio” to “Enter the oracle.” A new example should ask a question someone can answer by changing a fact. |

Below the first screen, the examples, agents and packages read as chapters. Reuse their spacing and small star dividers. If you add a package, give it a clear purpose and a working command. There is only one hero. Let the mountains return quietly above the footer.

## What the light means

| Visitor action | Lion’s answer | Scene |
| --- | --- | --- |
| Arrive (Tab 1 · Rules + Why) | Lion catches a 3-hop allergy risk (`Pesto Pasta → pesto → pine nuts → tree nuts → Sam`). | Warm ivory eyes, no rays. |
| Open **Why** on Tab 1 | Expands the formatted causal derivation tree (`derived` → `given`). | Left constellation brightens while the risk trace is open; right brightens when safe. |
| Swap pine nuts → sunflower seeds (or cap budget on Tab 2 / require key fob on Tab 3) | Live Lion JSON updates; Lion derives `all_safe` (`r-all-safe`), certifies `unsat` via `prove lra + verify`, or certifies `safe` via `check-system + verify`. | Teal eyes (`#a4ffeb`), subtle rays and bright constellations, even with details collapsed. |
| Undo the toggle | Lion immediately catches the risk, overdraft counterexample, or lockout trace again. | Eyes and rays return to rest. |

The important distinction is between **a request and a result**. The CSS watches `[data-ui-key="oracle-why-safe"] [data-why-node="derived"]` (Tab 1) and `[data-ui-key="oracle-cert"][data-proof-status="verified"]` (Tabs 2 & 3). A raw DOM click, a checked input, or a negative risk trace cannot earn the glow. The stars are a visual cue. The expandable derivation or verified certificate is the proof. If you change an example, identify its equivalent proof and a convincing false positive before changing the selector.

## Where to edit

- [Page structure and copy](../packages/site-runtime/src/render-index.ts) and [shared navigation and catalog](../packages/site-runtime/src/site-catalog.ts). Keep the theme scoped to the landing page.
- [Portrait and horizon](../packages/site-runtime/src/amber-oracle.ts). The portrait is preformatted text in a 107-character-wide box. Spaces are coordinates. Preserve line breaks, disable ligatures and keep the eye and glint spans aligned. The scene is decorative and ships in the initial HTML.
- [Styles](../packages/site-runtime/static/styles.css). Search for `Amber Oracle`. Start with the existing variables on `.landing-page`. On a narrow screen the horizon can fall away. The face, question, answer and controls must fit.
- [Hero 5-in-1 program](../packages/examples/everyday-oracle.json) and [browser mount](../packages/site-runtime/static/script.js). The homepage and Studio share the executable example under decision `DEC-AUDIT-UX-004`. Keep one source for the live Lion JSON, the rules/proofs, and their explanations.
- [Guide source](../docs-model/repo/guidelines.json). Edit the `amber-oracle` fact and run `bun run docs`. The guide, agent indexes and HTML are generated. Refresh the two reference images only after reviewing an intentional visual change.

## Review the change

From the repository root, run `bun run build` and `bunx vitest run packages/site-runtime/src/tests/pages.test.ts packages/site-runtime/src/tests/browser-overflow.test.ts`. Serve the resulting `docs/` directory over HTTP. [The browser tests](../packages/site-runtime/src/tests/browser-overflow.test.ts) exercise the live program. Use your eyes for the rest.

- Compare the first screen with the references at 1380 × 880 and 390 × 844. At 320 pixels wide, check the logo, the whole mane and both expanded explanations. Nothing important should require horizontal scrolling.
- Use Tab, Enter and Space to inspect, approve and undo. Keep focus visible. Follow **Edit in Studio** and check that the same task program opens.
- Enable reduced motion and resize the page. The artwork should stay still and the answer should remain clear. With scripting disabled, check the portrait and the link to the standalone example.
- Ask what the brightest mark on the page means. If it points to a promotion, or if the lion celebrates before Lion has an answer, revise the design.
