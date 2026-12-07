(() => {
  const PAGE_SIZE = 20;
  const feed = document.getElementById("updates-feed");
  if (!feed) {
    return;
  }
  const cards = Array.from(feed.querySelectorAll(".update-card"));
  const tabs = Array.from(document.querySelectorAll("[data-updates-filter]"));
  const searchInput = document.getElementById("updates-search");
  const prevBtn = document.getElementById("updates-prev");
  const nextBtn = document.getElementById("updates-next");
  const pageStatus = document.getElementById("updates-page-status");
  const emptyMsg = document.getElementById("updates-empty");

  let activeKind = "all";
  let query = "";
  let page = 1;

  const syncHash = () => {
    const raw = location.hash.startsWith("#")
      ? location.hash.slice(1)
      : location.hash;
    if (["blog", "research", "improvement", "changelog"].includes(raw)) {
      activeKind = raw;
    }
  };

  const cardMatches = (card, q) => {
    const kind = card.getAttribute("data-kind") || "";
    if (activeKind !== "all" && kind !== activeKind) {
      return false;
    }
    if (q.length === 0) {
      return true;
    }
    return (card.getAttribute("data-search") || "").toLowerCase().includes(q);
  };

  const updateControls = (start, end, total, totalPages) => {
    if (emptyMsg) {
      emptyMsg.hidden = total > 0;
    }
    for (const btn of tabs) {
      const isCurrent = btn.getAttribute("data-updates-filter") === activeKind;
      btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
      btn.classList.toggle("is-active", isCurrent);
    }
    if (pageStatus) {
      pageStatus.textContent =
        total === 0
          ? "0 matching updates"
          : `Showing ${start + 1}–${Math.min(end, total)} of ${total} · Page ${page}/${totalPages}`;
    }
    if (prevBtn) {
      prevBtn.disabled = page <= 1;
    }
    if (nextBtn) {
      nextBtn.disabled = page >= totalPages;
    }
  };

  const render = () => {
    const q = query.trim().toLowerCase();
    const matched = cards.filter((card) => cardMatches(card, q));
    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    page = Math.min(Math.max(1, page), totalPages);
    const start = (page - 1) * PAGE_SIZE;
    const end = start + PAGE_SIZE;
    const visibleSet = new Set(matched.slice(start, end));
    for (const card of cards) {
      card.hidden = !visibleSet.has(card);
    }
    updateControls(start, end, total, totalPages);
  };

  for (const btn of tabs) {
    btn.addEventListener("click", () => {
      activeKind = btn.getAttribute("data-updates-filter") || "all";
      page = 1;
      render();
    });
  }
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      query = searchInput.value || "";
      page = 1;
      render();
    });
  }
  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      if (page > 1) {
        page -= 1;
        render();
      }
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      page += 1;
      render();
    });
  }
  syncHash();
  render();
})();
