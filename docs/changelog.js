// Filters and search for the changelog timeline. The page is complete
// without this script; it only hides what a reader filtered out.

const CHANGELOG_TOKEN_RE = /[\p{L}\p{N}_]+/gu;

const tokenizeChangelog = (text) => {
  const out = [];
  for (const m of String(text ?? "")
    .normalize("NFKC")
    .matchAll(CHANGELOG_TOKEN_RE)) {
    const tok = (m[0] ?? "").toLowerCase();
    if (tok.length > 0) {
      out.push(tok);
      if (tok.includes("_")) {
        for (const part of tok.split("_")) {
          if (part.length > 0) {
            out.push(part);
          }
        }
      }
    }
  }
  return out;
};

const osaStep = (a, b, i, j, prev2, prev, curr) => {
  const cost = a[i - 1] === b[j - 1] ? 0 : 1;
  let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
  if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
    val = Math.min(val, prev2[j - 2] + 1);
  }
  return val;
};

const osaDistance = (a, b, maxEdits) => {
  if (a === b) {
    return 0;
  }
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxEdits) {
    return maxEdits + 1;
  }
  let prev2 = new Array(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let curr = new Array(lb + 1).fill(0);
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j += 1) {
      const val = osaStep(a, b, i, j, prev2, prev, curr);
      curr[j] = val;
      if (val < rowMin) {
        rowMin = val;
      }
    }
    if (rowMin > maxEdits) {
      return maxEdits + 1;
    }
    const tmp = prev2;
    prev2 = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
};

const maxEditsForTerm = (len) => {
  if (len < 4) {
    return 0;
  }
  return len < 7 ? 1 : 2;
};

const hasFuzzyToken = (qTerm, vocab) => {
  const maxEdits = maxEditsForTerm(qTerm.length);
  if (maxEdits === 0) {
    return false;
  }
  for (const tok of vocab) {
    if (osaDistance(qTerm, tok, maxEdits) <= maxEdits) {
      return true;
    }
  }
  return false;
};

const scoreChangelogBm25 = (text, query) => {
  const hay = String(text ?? "").toLowerCase();
  const terms = [...new Set(tokenizeChangelog(query))];
  if (terms.length === 0) {
    return hay.includes(query) ? 1 : 0;
  }
  const docTokens = tokenizeChangelog(hay);
  const tfMap = new Map();
  for (const tok of docTokens) {
    tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
  }
  let matched = 0;
  for (const term of terms) {
    if ((tfMap.get(term) ?? 0) > 0 || hasFuzzyToken(term, tfMap.keys())) {
      matched += 1;
    }
  }
  return matched === terms.length || hay.includes(query) ? 1 : 0;
};

const filters = [...document.querySelectorAll(".filter[data-kind]")];
const search = document.querySelector(".changelog-search input");
const expand = document.querySelector(".changelog-expand");
const status = document.querySelector(".changelog-status");
const releases = [...document.querySelectorAll(".timeline-item")];
const gaps = [...document.querySelectorAll(".timeline-gap")];

/** Sections the reader turned off. */
const off = new Set();

const matches = (element, query) =>
  query === "" || scoreChangelogBm25(element.textContent ?? "", query) > 0;

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Shows a section's items that pass, and says how many. */
const filterSection = (section, query) => {
  const on = !off.has(section.dataset.kind);
  let shown = 0;
  for (const item of section.querySelectorAll(".change")) {
    const visible = on && matches(item, query);
    item.hidden = !visible;
    shown += visible ? 1 : 0;
  }
  section.hidden = shown === 0;
  return shown;
};

/** Filters one release, and says what of it is left. */
const filterRelease = (release, query, narrowed) => {
  let shown = 0;
  for (const section of release.querySelectorAll(".kind-section")) {
    shown += filterSection(section, query);
  }
  const list = release.querySelector(".release-changes");
  if (list && narrowed && shown > 0) {
    list.open = true;
  }
  const visible = !narrowed || shown > 0;
  release.hidden = !visible;
  return { shown, visible };
};

/** Shows what the filters and the search leave, release by release. */
const apply = () => {
  const query = search.value.trim().toLowerCase();
  const narrowed = query !== "" || off.size > 0;
  const left = releases.map((release) =>
    filterRelease(release, query, narrowed)
  );
  for (const gap of gaps) {
    gap.hidden = narrowed;
  }
  const total = (key) => left.reduce((sum, part) => sum + Number(part[key]), 0);
  status.textContent = narrowed
    ? `Showing ${plural(total("shown"), "item", "items")} in ${plural(total("visible"), "release", "releases")}.`
    : "";
};

for (const filter of filters) {
  filter.addEventListener("click", () => {
    const pressed = filter.getAttribute("aria-pressed") === "true";
    filter.setAttribute("aria-pressed", String(!pressed));
    if (pressed) {
      off.add(filter.dataset.kind);
    } else {
      off.delete(filter.dataset.kind);
    }
    apply();
  });
}

search?.addEventListener("input", apply);

expand?.addEventListener("click", () => {
  const open = expand.getAttribute("aria-pressed") !== "true";
  for (const list of document.querySelectorAll(".release-changes")) {
    list.open = open;
  }
  expand.setAttribute("aria-pressed", String(open));
  expand.textContent = open ? "Collapse all" : "Expand all";
});

/** Opens what a link leads to, and everything around it. */
const reveal = () => {
  const id = decodeURIComponent(window.location.hash.slice(1));
  const target = id === "" ? null : document.getElementById(id);
  if (!target) {
    return;
  }
  for (let node = target; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) {
      node.open = true;
    }
  }
  for (const marked of document.querySelectorAll(".is-target")) {
    marked.classList.remove("is-target");
  }
  target.classList.add("is-target");
  target.scrollIntoView({ block: "start" });
};

window.addEventListener("hashchange", reveal);
reveal();
