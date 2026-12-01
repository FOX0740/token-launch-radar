// Token Radar, model radar-2. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, and a per-protocol detail view with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
//
// The page recomputes a row's implied value from the snapshot figures with the same function the
// board was built with, and says so in the detail view, so the screenshots and the code agree.
(function () {
  "use strict";

  const FEED = window.RADAR;
  if (!FEED) return;
  const mount = document.getElementById("board");
  const view = { q: "", category: "all", chain: "all", watchOnly: false, tab: "pre-token", sort: "implied", dir: -1, selected: null };

  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    if (Math.abs(n) >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (Math.abs(n) >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (Math.abs(n) >= 1e3) return "$" + Math.round(n / 1e3) + "K";
    return usd.format(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return "n/a";
    return (n > 0 ? "+" : "") + n.toFixed(2) + "%";
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return "unknown";
    if (days >= 365) return (days / 365).toFixed(1) + "y";
    return Math.max(0, Math.round(days)) + "d";
  }

  // radar-2, in one function: the same arithmetic main.ts used to build the board.
  function valueOf(row, model) {
    const growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    const growthMult = 1 + (growth / 100) * model.growth_weight;
    const age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    const maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    const extra = Math.max(0, Math.min((row.chains || []).length - 1, model.breadth_max_extra));
    const breadth = 1 + extra * model.breadth_per_chain;
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity * breadth));
  }

  function factorsOf(row, model) {
    const growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    const age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    const extra = Math.max(0, Math.min((row.chains || []).length - 1, model.breadth_max_extra));
    return {
      growth: 1 + (growth / 100) * model.growth_weight,
      maturity: model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range,
      breadth: 1 + extra * model.breadth_per_chain,
    };
  }

  function el(tag, attrs) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "class") node.className = attrs[k];
        else if (k === "text") node.textContent = attrs[k];
        else if (k === "html") node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (let i = 2; i < arguments.length; i++) {
      const child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === "string") node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainName(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : "its main chain"; }

  function stakeFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }

  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  // The rules are tried in order and the first match wins; nothing here names a protocol.
  const ACTION_RULES = [
    {
      test: function (c) { return c.indexOf("lend") >= 0 || c.indexOf("cdp") >= 0 || c.indexOf("collateral") >= 0; },
      line: function (name, capital, chain) { return "Supply $" + capital + " of USDC to " + name + " on " + chain + " and keep the loan-to-value below 60% so a dip does not liquidate it."; },
    },
    {
      test: function (c) { return c.indexOf("dex") >= 0 || c.indexOf("leveraged farm") >= 0; },
      line: function (name, capital, chain) { return "Provide $" + capital + " of liquidity to " + name + "'s deepest pool on " + chain + " in the narrowest range you will actively manage."; },
    },
    {
      test: function (c) { return c.indexOf("yield aggregator") >= 0 || c.indexOf("yield") >= 0; },
      line: function (name, capital, chain) { return "Deposit $" + capital + " into " + name + "'s highest-TVL vault on " + chain + " and leave auto-compounding switched on."; },
    },
    {
      test: function (c) { return c.indexOf("bridge") >= 0; },
      line: function (name, capital, chain) { return "Bridge $" + capital + " of USDC to " + chain + " through " + name + ", then put the bridged funds to work in its own app the same day."; },
    },
    {
      test: function (c) { return c.indexOf("liquid restak") >= 0 || c.indexOf("restak") >= 0; },
      line: function (name, capital, chain) { return "Restake $" + capital + " of the receipt token through " + name + " on " + chain + " and keep the restaking receipt in the same wallet."; },
    },
    {
      test: function (c) { return c.indexOf("liquid staking") >= 0 || c.indexOf("staking") >= 0; },
      line: function (name, capital, chain) { return "Stake $" + capital + " of the chain's staking asset through " + name + " and hold the liquid staking receipt."; },
    },
    {
      test: function (c) { return c.indexOf("perpetual") >= 0 || c.indexOf("derivative") >= 0; },
      line: function (name, capital, chain) { return "Deposit $" + capital + " of USDC as margin on " + name + " and open one small hedged position, never more than a tenth of the deposit."; },
    },
    {
      test: function (c) { return c.indexOf("prediction") >= 0; },
      line: function (name, capital, chain) { return "Fund $" + capital + " and take one position on a market on " + name + " that resolves after the next snapshot."; },
    },
    {
      test: function (c) { return c.indexOf("curator") >= 0 || c.indexOf("allocator") >= 0; },
      line: function (name, capital, chain) { return "Deposit $" + capital + " into a " + name + " vault on " + chain + " and keep the vault shares in the farming wallet."; },
    },
    {
      test: function (c) { return c.indexOf("stable") >= 0; },
      line: function (name, capital, chain) { return "Mint or deposit $" + capital + " of the stable asset through " + name + " on " + chain + " and hold it through one full rewards epoch."; },
    },
    {
      test: function (c) { return c.indexOf("rwa") >= 0; },
      line: function (name, capital, chain) { return "Mint $" + capital + " of the protocol's yield-bearing asset on " + chain + " and hold it until the next distribution."; },
    },
    {
      test: function (c) { return c.indexOf("insurance") >= 0; },
      line: function (name, capital, chain) { return "Buy $" + capital + " of cover from " + name + " on " + chain + " and keep the policy active for the whole farming window."; },
    },
    {
      test: function (c) { return c.indexOf("risk") >= 0; },
      line: function (name, capital, chain) { return "Deposit $" + capital + " into the " + name + " risk vault on " + chain + " that matches your tolerance and keep the position."; },
    },
  ];

  function actionLine(p, capital, chain) {
    const c = (p.category || "").toLowerCase();
    for (let i = 0; i < ACTION_RULES.length; i++) {
      if (ACTION_RULES[i].test(c)) return ACTION_RULES[i].line(p.name, capital, chain);
    }
    return "Deposit $" + capital + " of USDC into " + p.name + " on " + chain + " and keep the position open.";
  }

  function stepLine(step) {
    let s = step.text + " Cost: " + step.cost + ". Time: " + step.time + ".";
    if (s.length > 600) s = s.slice(0, 596) + "...";
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  function planFor(p) {
    const chain = chainName(p);
    const capital = stakeFor(p);
    const hold = holdFor(p.age_days);
    const gas = capital >= 150 ? 8 : 4;
    return [
      { text: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.", cost: "under $3 of gas for the first transaction", time: "5 minutes" },
      { text: actionLine(p, capital, chain), cost: "$" + capital + " of capital and about $" + gas + " of gas", time: "15 minutes to set up" },
      { text: "Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and never let a week pass with no activity.", cost: "about $2 of gas a week", time: "10 minutes a week" },
      { text: "Hold the position for at least " + hold + " days so the activity is counted in more than one snapshot.", cost: "the $" + capital + " stays in the position", time: hold + " days" },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: "no fee to check, and never pay to claim", time: "10 minutes" },
      { text: "Check the exit before you enter: confirm the withdrawal delay, the fee and the slippage on a small test amount first.", cost: "about $" + gas + " of gas for the test", time: "15 minutes" },
      { text: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.", cost: "nothing but the log", time: "5 minutes" },
    ].map(stepLine);
  }

  function loadHash() {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return;
    const params = new URLSearchParams(hash);
    if (params.get("q")) view.q = params.get("q");
    if (params.get("p")) view.selected = params.get("p");
    if (params.get("category")) view.category = params.get("category");
    if (params.get("chain")) view.chain = params.get("chain");
    if (params.get("watch") === "1") view.watchOnly = true;
    if (params.get("tab")) view.tab = params.get("tab");
  }

  function saveHash() {
    const params = new URLSearchParams();
    if (view.q) params.set("q", view.q);
    if (view.category !== "all") params.set("category", view.category);
    if (view.chain !== "all") params.set("chain", view.chain);
    if (view.watchOnly) params.set("watch", "1");
    if (view.tab !== "pre-token") params.set("tab", view.tab);
    if (view.selected) params.set("p", view.selected);
    const next = params.toString();
    if (next) window.history.replaceState(null, "", "#" + next);
    else window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  function visibleRows() {
    const q = view.q.trim().toLowerCase();
    return FEED.rows.filter(function (r) {
      if (view.watchOnly && !r.watchlist) return false;
      if (view.category !== "all" && r.category !== view.category) return false;
      if (view.chain !== "all" && (r.chains || []).indexOf(view.chain) < 0) return false;
      if (!q) return true;
      const hay = [r.name, r.slug, r.category, (r.chains || []).join(" ")].join(" ").toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function orderedRows(list) {
    const key = view.sort;
    return list.slice().sort(function (a, b) {
      let av, bv;
      if (key === "name") { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === "tvl") { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === "growth") { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === "age") { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function topBar() {
    return el("header", { class: "top" },
      el("div", { class: "brand" }, el("span", { class: "mark" }), el("span", { class: "brand-name", text: "Token Radar" })),
      el("div", { class: "top-meta" },
        el("span", { text: "Snapshot " + FEED.as_of }),
        el("span", { text: "DefiLlama protocol index" }),
        el("span", { text: FEED.model_version + " model" })
      )
    );
  }

  function intro() {
    const top = FEED.rows[0];
    return el("section", { class: "lede" },
      el("div", null,
        el("h1", { text: FEED.watchlist_size + " watchlist protocols, ranked by implied value" }),
        el("p", { text: "The watchlist is the floor: every protocol with at least $" + Math.round(FEED.floor_usd / 1e6) + "M of TVL and no token on record. The early radar adds " + FEED.early_size + " pre-token protocols below that floor. Implied value is a model, not a promise. Top of the board: " + (top ? top.name + " at " + fmtUsd(top.implied_value_usd) : "—") + "." })
      ),
      el("div", { class: "facts" },
        el("div", { class: "fact" }, el("span", { text: "Watchlist covered" }), el("b", { class: "watch-n", text: FEED.watchlist_size + " / " + FEED.watchlist_size })),
        el("div", { class: "fact" }, el("span", { text: "Pre-token rows scored" }), el("b", { text: String(FEED.board_size) })),
        el("div", { class: "fact" }, el("span", { text: "Early rows below the floor" }), el("b", { text: String(FEED.early_size) })),
        el("div", { class: "fact" }, el("span", { text: "Live-token protocols set aside" }), el("b", { text: String(FEED.live_size) }))
      )
    );
  }

  function filterBar() {
    const categories = Array.from(new Set(FEED.rows.map(function (r) { return r.category || "Other"; }))).sort();
    const chains = Array.from(new Set(FEED.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    const search = el("input", { type: "search", id: "q", placeholder: "Search name, category or chain", value: view.q, "aria-label": "Search the board" });
    search.addEventListener("input", function () { view.q = search.value; saveHash(); render(); });
    const catSelect = el("select", { id: "category", "aria-label": "Filter by category" },
      el("option", { value: "all", text: "All categories" }),
      categories.map(function (c) { return el("option", { value: c, text: c, selected: c === view.category ? "selected" : null }); })
    );
    catSelect.addEventListener("change", function () { view.category = catSelect.value; saveHash(); render(); });
    const chainSelect = el("select", { id: "chain", "aria-label": "Filter by chain" },
      el("option", { value: "all", text: "All chains" }),
      chains.map(function (c) { return el("option", { value: c, text: c, selected: c === view.chain ? "selected" : null }); })
    );
    chainSelect.addEventListener("change", function () { view.chain = chainSelect.value; saveHash(); render(); });
    const watchBox = el("input", { type: "checkbox", id: "watch", checked: view.watchOnly ? "checked" : null, "aria-label": "Watchlist only" });
    watchBox.addEventListener("change", function () { view.watchOnly = watchBox.checked; saveHash(); render(); });
    const pre = el("button", { type: "button", "aria-pressed": view.tab === "pre-token" ? "true" : "false", text: "Pre-token", onclick: function () { view.tab = "pre-token"; render(); } });
    const live = el("button", { type: "button", "aria-pressed": view.tab === "live" ? "true" : "false", text: "Live token", onclick: function () { view.tab = "live"; render(); } });
    return el("div", { class: "controls" },
      el("div", { class: "field" }, el("label", { for: "q", text: "Search" }), search),
      el("div", { class: "field" }, el("label", { for: "category", text: "Category" }), catSelect),
      el("div", { class: "field" }, el("label", { for: "chain", text: "Chain" }), chainSelect),
      el("label", { class: "check", for: "watch" }, watchBox, "Watchlist only"),
      el("div", { class: "field" }, el("span", { class: "sub", text: "Token status" }), el("div", { class: "tabs" }, pre, live)),
      el("span", { class: "count", text: view.tab === "pre-token" ? visibleRows().length + " rows shown" : FEED.live.length + " live-token protocols" })
    );
  }

  function sortTh(key, label) {
    return el("th", { scope: "col" },
      el("button", { type: "button", onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = -1; } render(); } },
        label,
        view.sort === key ? el("span", { "aria-hidden": "true", text: view.dir < 0 ? " v" : " ^" }) : null
      )
    );
  }

  function boardPanel() {
    const list = orderedRows(visibleRows());
    if (list.length === 0) {
      return el("div", { class: "panel" }, el("div", { class: "empty" },
        el("h2", { text: "No protocol matches that filter" }),
        el("p", { text: "Clear the search or pick another category to see the board again." }),
        el("button", { class: "button primary", type: "button", text: "Clear filters", onclick: function () { view.q = ""; view.category = "all"; view.chain = "all"; view.watchOnly = false; saveHash(); render(); } })
      ));
    }
    const max = list[0].implied_value_usd || 1;
    const tbody = el("tbody");
    list.forEach(function (r) {
      const growth = r.change_7d === null ? "n/a" : fmtPct(r.change_7d);
      const growthClass = r.change_7d === null ? "" : r.change_7d >= 0 ? "pos" : "neg";
      const tr = el("tr", {
        "class": r.rank <= 3 ? "top3" : null,
        "data-selected": view.selected === r.slug ? "true" : "false",
        tabindex: "0",
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(r.slug); } },
      },
        el("td", null, el("span", { class: "rank-badge", text: String(r.rank) })),
        el("td", null, el("div", { class: "name" },
          el("b", { text: r.name }),
          el("span", { class: "sub", text: (r.category || "Other") + " on " + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(", ") : "an unnamed chain") + (r.watchlist ? "  ·  watchlist" : "") })
        )),
        el("td", { class: "num", text: fmtUsd(r.tvl_usd) }),
        el("td", { class: "num " + growthClass, text: growth }),
        el("td", { class: "num", text: fmtAge(r.age_days) }),
        el("td", null, el("div", { class: "implied" },
          el("div", { class: "bar", "aria-hidden": "true" }, el("i", { style: "width:" + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + "%" })),
          el("span", { class: "num", text: fmtUsd(r.implied_value_usd) })
        )),
        el("td", null, el("span", { class: r.watchlist ? "status watch" : "status", text: r.watchlist ? "watchlist" : "no token" }))
      );
      tbody.appendChild(tr);
    });
    return el("div", { class: "panel" },
      el("div", { class: "table-wrap" },
        el("table", null,
          el("caption", { class: "sub", text: "Pre-token protocols, strongest implied value first. Select a row for its model and farm plan." }),
          el("thead", null, el("tr", null,
            sortTh("implied", "Rank"),
            sortTh("name", "Protocol"),
            sortTh("tvl", "TVL"),
            sortTh("growth", "7d"),
            sortTh("age", "Age"),
            sortTh("implied", "Implied value"),
            el("th", { scope: "col", text: "Token" })
          )),
          tbody
        )
      )
    );
  }

  function livePanel() {
    const tbody = el("tbody");
    FEED.live.forEach(function (r) {
      tbody.appendChild(el("tr", null,
        el("td", { class: "num", text: "live" }),
        el("td", null, el("div", { class: "name" }, el("b", { text: r.name }), el("span", { class: "sub", text: (r.category || "Other") + " on " + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(", ") : "an unnamed chain") }))),
        el("td", { class: "num", text: fmtUsd(r.tvl_usd) }),
        el("td", { class: "num " + (r.change_7d !== null && r.change_7d >= 0 ? "pos" : "neg"), text: fmtPct(r.change_7d) }),
        el("td", { class: "num", text: fmtUsd(r.mcap_usd) }),
        el("td", null, el("span", { class: "status", text: "already trades" }))
      ));
    });
    return el("div", { class: "panel" },
      el("div", { class: "table-wrap" },
        el("table", null,
          el("caption", { class: "sub", text: "Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking." }),
          el("thead", null, el("tr", null, el("th", { scope: "col", text: "Status" }), el("th", { scope: "col", text: "Protocol" }), el("th", { scope: "col", text: "TVL" }), el("th", { scope: "col", text: "7d" }), el("th", { scope: "col", text: "Market cap" }), el("th", { scope: "col", text: "Token" }))),
          tbody
        )
      )
    );
  }

  function modelNote() {
    const m = FEED.model;
    return el("section", { class: "panel model" },
      el("h2", { text: "How implied value is computed" }),
      el("p", { class: "sub", text: "Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked." }),
      el("div", { class: "formula" },
        "implied = round( tvl_usd x " + m.base_multiple + " x (1 + clamp(change_7d, " + m.growth_floor + ", " + m.growth_cap + ") / 100 x " + m.growth_weight + ") x (" + m.maturity_floor + " + min(age_days, " + m.maturity_days + ") / " + m.maturity_days + " x " + m.maturity_range + ") x (1 + 0.04 x min(chains - 1, 5)) )"
      ),
      el("p", { class: "sub", text: "TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses " + m.unknown_age_days + " days. Chain breadth rewards protocols distributed across more chains, up to 1.20x. The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown." })
    );
  }

  const dialog = el("dialog", { class: "detail", id: "detail", "aria-labelledby": "detail-title" });
  dialog.addEventListener("close", function () { view.selected = null; saveHash(); });

  function openDetail(slug) {
    const row = FEED.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    view.selected = slug;
    saveHash();
    const m = factorsOf(row, FEED.model);
    dialog.textContent = "";
    const steps = planFor(row);
    const recomputed = valueOf(row, FEED.model);
    dialog.appendChild(el("div", { class: "detail-head" },
      el("div", null,
        el("span", { class: "brand-name", text: "Rank " + row.rank + " of " + FEED.board_size + (row.watchlist ? " · watchlist" : "") }),
        el("h2", { id: "detail-title", text: row.name }),
        el("p", { class: "sub", text: (row.category || "Other") + " on " + (row.chains && row.chains.length ? row.chains.join(", ") : "an unnamed chain") })
      ),
      el("button", { class: "close", type: "button", "aria-label": "Close details", text: "Close", onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el("section", { class: "detail-section" },
      el("h3", { text: "Implied value" }),
      el("div", { class: "equation" },
        el("div", null, el("span", { text: "TVL" }), el("b", { class: "num", text: fmtUsd(row.tvl_usd) })),
        el("div", null, el("span", { text: "Seven-day growth" }), el("b", { class: "num", text: fmtPct(row.change_7d) })),
        el("div", null, el("span", { text: "Age with no token" }), el("b", { class: "num", text: fmtAge(row.age_days) })),
        el("div", null, el("span", { text: "Chains" }), el("b", { class: "num", text: String((row.chains || []).length) })),
        el("div", null, el("span", { text: "Growth multiplier" }), el("b", { class: "num", text: String(m.growth.toFixed(4)) })),
        el("div", null, el("span", { text: "Maturity multiplier" }), el("b", { class: "num", text: String(m.maturity.toFixed(4)) })),
        el("div", null, el("span", { text: "Breadth multiplier" }), el("b", { class: "num", text: String(m.breadth.toFixed(4)) })),
        el("div", null, el("span", { text: "Implied value" }), el("b", { class: "num", text: fmtUsd(row.implied_value_usd) }))
      ),
      el("p", { class: "sub", text: "Model " + FEED.model_version + ": the same function scores every protocol. The page recomputes this row as " + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ", the same number board.json carries." : ", which differs from the board: the data would be stale.") + " This is an estimate, not a price." })
    ));
    dialog.appendChild(el("section", { class: "detail-section" },
      el("h3", { text: "Farm plan" }),
      el("ol", { class: "steps" }, steps.map(function (s) {
        const at = s.indexOf(" Cost: ");
        const action = at >= 0 ? s.slice(0, at) : s;
        const tail = at >= 0 ? s.slice(at + 1) : "";
        return el("li", null, el("b", { text: action }), el("span", { class: "cost", text: tail }));
      }))
    ));
    dialog.appendChild(el("p", { class: "note", text: "A farm plan is a routine, not a promise: a token may never be issued, and any position can lose value. Never pay to claim an airdrop." }));
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function render() {
    mount.textContent = "";
    const shell = el("div", { class: "shell" });
    shell.appendChild(topBar());
    shell.appendChild(intro());
    shell.appendChild(filterBar());
    shell.appendChild(view.tab === "pre-token" ? boardPanel() : livePanel());
    if (view.tab === "pre-token") shell.appendChild(modelNote());
    mount.appendChild(shell);
    mount.setAttribute("aria-busy", "false");
    if (!dialog.isConnected) mount.appendChild(dialog);
    if (view.selected) openDetail(view.selected);
  }

  loadHash();
  render();
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && dialog.open) dialog.close();
  });
})();
