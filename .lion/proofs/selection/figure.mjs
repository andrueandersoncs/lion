import { deepStrictEqual as equal } from "node:assert/strict";
import { chromium } from "playwright";
import { contracts, meets, plans } from "./check.mjs";

const proof = await Bun.file(
  new URL("../selection.lion.json", import.meta.url)
).json();
const full = plans(
  proof
    .filter((form) => form[0] === "fact")
    .flatMap(([, ...facts]) =>
      facts.filter(([relation]) => relation === "plan").map(([, ...row]) => row)
    )
);
equal(
  full.map(({ name }) => name),
  ["individual", "direct", "inherit"]
);
const families = contracts(2);
const url = new URL("../../research/behaviour/selection.html", import.meta.url);
const names = (matches) => matches.map(({ name }) => name).join(" ");
const labels = (matches) =>
  matches.map(({ name }) => name[0].toUpperCase() + name.slice(1)).join(", ");

function oracle(requests, kept) {
  const rows = {};
  let lost = 0;
  for (const request of requests) {
    const original = full.filter((plan) => meets(plan, request));
    const remaining = original.filter((plan) => kept.includes(plan));
    const status = remaining.length
      ? "kept"
      : original.length
        ? "lost"
        : "impossible";
    if (status === "lost") {
      lost++;
    }
    const key = [1, 2]
      .map((bit) =>
        request.mask & bit ? Number(Boolean(request.value & bit)) : "*"
      )
      .join("");
    const terms = ["F", "N"].flatMap((letter, i) =>
      key[i] === "*" ? [] : [(key[i] === "1" ? "" : "¬") + letter]
    );
    rows[key] = {
      status,
      original: names(original),
      kept: names(remaining),
      cells: [
        terms.join(" ∧ ") || "Base",
        labels(original) || "None",
        labels(remaining) || (original.length ? "Lost" : "Impossible"),
      ],
    };
  }
  return { rows, lost, safe: lost === 0 };
}

function inspect() {
  const rows = [...document.querySelectorAll("tbody tr")];
  const verdict = document.querySelector("#verdict");
  return {
    rows: Object.fromEntries(
      rows.map((row) => [
        row.dataset.request,
        {
          status: row.dataset.status,
          original: row.dataset.original,
          kept: row.dataset.kept,
          cells: [...row.cells].map((cell) => cell.innerText),
        },
      ])
    ),
    count: rows.length,
    lost: verdict.dataset.lost,
    safe: verdict.dataset.safe,
    title: verdict.querySelector("h2").innerText,
    overflow: [
      ...document.querySelectorAll(
        "html,body,main,fieldset,label,th,td,#verdict"
      ),
    ]
      .filter((node) => node.scrollWidth > node.clientWidth)
      .map((node) => node.outerHTML.slice(0, 90)),
  };
}

async function run(browser, viewport) {
  const errors = [];
  const mobile = viewport.width < 500;
  const page = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  await page.goto(url.href);
  equal(
    await page
      .locator("input:checked")
      .evaluateAll((controls) =>
        controls.map((control) => control.id || control.value)
      ),
    ["individual", "inherit", "signed"]
  );
  const initial = await page.evaluate(inspect);
  equal(initial.title, "One request lost · F ∧ N");
  equal(initial.rows, oracle(families.signed, [full[0], full[2]]).rows);
  if (process.env.SCREENSHOTS) {
    await page.screenshot({
      path: `.lion/selection-study/figure-${viewport.width}.png`,
      fullPage: true,
    });
  }
  let states = 0;
  let requests = 0;
  const preserved = {};
  for (const [contract, queries] of Object.entries(families)) {
    await page.locator(`input[value="${contract}"]`).check();
    preserved[contract] = 0;
    for (let mask = 0; mask < 2 ** full.length; mask++) {
      const kept = full.filter((_, i) => mask & (1 << i));
      for (const plan of full) {
        await page.locator(`#${plan.name}`).setChecked(kept.includes(plan));
      }
      const actual = await page.evaluate(inspect);
      const expected = oracle(queries, kept);
      equal(actual.overflow, []);
      equal(actual.count, queries.length);
      equal(actual.rows, expected.rows);
      equal(actual.safe, String(expected.safe));
      equal(actual.lost, String(expected.lost));
      equal(actual.title.includes("Every feasible"), expected.safe);
      if (expected.safe) {
        preserved[contract]++;
      }
      states++;
      requests += actual.count;
    }
  }
  await page.close();
  equal(errors, []);
  equal([states, requests], [32, 152]);
  return { viewport, states, requests, preserved, errors };
}

const browser = await chromium.launch();
try {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 320, height: 640 },
  ]) {
    console.log(JSON.stringify(await run(browser, viewport)));
  }
} finally {
  await browser.close();
}
