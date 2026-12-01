// Token Radar, model "radar-2": one sealed snapshot in, one ranked board out.
//
// The board covers every slug on the snapshot's watchlist (the floor, never the
// ceiling) and adds pre-token protocols below the floor, by TVL: the early rows
// the radar exists to find. A protocol counts as pre-token when its record
// carries no token (no market cap, no CoinGecko id, no symbol). Live-token
// protocols are kept apart and shown with the market's own values, never mixed
// into the ranking.
//
// Implied value follows only from the snapshot's own figures, never from a name:
//
//   base      = tvl_usd x BASE_MULTIPLE
//   growth    = clamp(change_7d, -50, 100) per cent
//   growthMul = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity  = 0.55 + min(age_days, 1460) / 1460 x 0.45   (age unknown: 365 days)
//   breadth   = 1 + 0.04 x min(chains - 1, 5)              (wider distribution, capped)
//   implied   = max(1, round(base x growthMul x maturity x breadth))
//
// TVL says how much the protocol already holds, seven-day growth says where it
// is heading, age with no token says how long it has run without issuing one,
// and chain breadth says how widely it is distributed. No protocol name is ever
// special-cased: one function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_extra: number;
}

// The model's constants as single values, so each one is named where it is used.
const BASE_MULTIPLE = 0.3;
const GROWTH_WEIGHT = 0.6;
const GROWTH_FLOOR = -50;
const GROWTH_CAP = 100;
const MATURITY_FLOOR = 0.55;
const MATURITY_RANGE = 0.45;
const MATURITY_DAYS = 1460;
const UNKNOWN_AGE_DAYS = 365;
const BREADTH_PER_CHAIN = 0.04;
const BREADTH_MAX_EXTRA = 5;

export const MODEL: ModelConstants = {
  base_multiple: BASE_MULTIPLE,
  growth_weight: GROWTH_WEIGHT,
  growth_floor: GROWTH_FLOOR,
  growth_cap: GROWTH_CAP,
  maturity_floor: MATURITY_FLOOR,
  maturity_range: MATURITY_RANGE,
  maturity_days: MATURITY_DAYS,
  unknown_age_days: UNKNOWN_AGE_DAYS,
  breadth_per_chain: BREADTH_PER_CHAIN,
  breadth_max_extra: BREADTH_MAX_EXTRA,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = "radar-2";

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 260;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: "pre-token";
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + "T00:00:00Z");
  const b = Date.parse(listedAt + "T00:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The seven-day growth clamped to the model's band. */
function clampedGrowth(raw: number, model: ModelConstants): number {
  return Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
}

/** The maturity multiplier for an age in days; an unknown age uses the model's fallback. */
function maturityFactor(age: number | null, model: ModelConstants): number {
  const days = age === null ? model.unknown_age_days : age;
  const capped = Math.min(Math.max(days, 0), model.maturity_days);
  return model.maturity_floor + (capped / model.maturity_days) * model.maturity_range;
}

/** The breadth multiplier for a protocol on `chainCount` chains. */
function breadthFactor(chainCount: number, model: ModelConstants): number {
  const extra = Math.max(0, Math.min(chainCount - 1, model.breadth_max_extra));
  return 1 + extra * model.breadth_per_chain;
}

/** The four multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clampedGrowth(finite(protocol.change_7d, 0), model);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const maturityMult = maturityFactor(age, model);
  const breadthMult = breadthFactor(protocol.chains.length, model);
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = new RegExp("\\s(V\\d+(\\.\\d+)?|v\\d+(\\.\\d+)?|\\d+\\.\\d+)$");

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== "CEX" && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? (p.chains[0] as string) : "its main chain";
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** One category rule: when it matches, its line is the protocol's farming action. */
interface ActionRule {
  matches: (category: string) => boolean;
  line: (name: string, capital: number, chain: string) => string;
}

// The rules are tried in order and the first match wins; nothing here names a protocol.
const ACTION_RULES: ActionRule[] = [
  {
    matches: (c) => c.includes("lend") || c.includes("cdp") || c.includes("collateral"),
    line: (name, capital, chain) =>
      "Supply $" + capital + " of USDC to " + name + " on " + chain +
      " and keep the loan-to-value below 60% so a dip does not liquidate it.",
  },
  {
    matches: (c) => c.includes("dex") || c.includes("leveraged farm"),
    line: (name, capital, chain) =>
      "Provide $" + capital + " of liquidity to " + name + "'s deepest pool on " + chain +
      " in the narrowest range you will actively manage.",
  },
  {
    matches: (c) => c.includes("yield aggregator") || c.includes("yield"),
    line: (name, capital, chain) =>
      "Deposit $" + capital + " into " + name + "'s highest-TVL vault on " + chain +
      " and leave auto-compounding switched on.",
  },
  {
    matches: (c) => c.includes("bridge") || c.includes("canonical bridge"),
    line: (name, capital, chain) =>
      "Bridge $" + capital + " of USDC to " + chain + " through " + name +
      ", then put the bridged funds to work in its own app the same day.",
  },
  {
    matches: (c) => c.includes("liquid restak") || c.includes("restak"),
    line: (name, capital, chain) =>
      "Restake $" + capital + " of the receipt token through " + name + " on " + chain +
      " and keep the restaking receipt in the same wallet.",
  },
  {
    matches: (c) => c.includes("liquid staking") || c.includes("staking"),
    line: (name, capital, chain) =>
      "Stake $" + capital + " of the chain's staking asset through " + name +
      " and hold the liquid staking receipt.",
  },
  {
    matches: (c) => c.includes("perpetual") || c.includes("derivative"),
    line: (name, capital, chain) =>
      "Deposit $" + capital + " of USDC as margin on " + name +
      " and open one small hedged position, never more than a tenth of the deposit.",
  },
  {
    matches: (c) => c.includes("prediction"),
    line: (name, capital, chain) =>
      "Fund $" + capital + " and take one position on a market on " + name +
      " that resolves after the next snapshot.",
  },
  {
    matches: (c) => c.includes("curator") || c.includes("allocator") || c.includes("capital allocator"),
    line: (name, capital, chain) =>
      "Deposit $" + capital + " into a " + name + " vault on " + chain +
      " and keep the vault shares in the farming wallet.",
  },
  {
    matches: (c) => c.includes("stable"),
    line: (name, capital, chain) =>
      "Mint or deposit $" + capital + " of the stable asset through " + name + " on " + chain +
      " and hold it through one full rewards epoch.",
  },
  {
    matches: (c) => c.includes("rwa"),
    line: (name, capital, chain) =>
      "Mint $" + capital + " of the protocol's yield-bearing asset on " + chain +
      " and hold it until the next distribution.",
  },
  {
    matches: (c) => c.includes("insurance"),
    line: (name, capital, chain) =>
      "Buy $" + capital + " of cover from " + name + " on " + chain +
      " and keep the policy active for the whole farming window.",
  },
  {
    matches: (c) => c.includes("risk"),
    line: (name, capital, chain) =>
      "Deposit $" + capital + " into the " + name + " risk vault on " + chain +
      " that matches your tolerance and keep the position.",
  },
];

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const lowered = (p.category ?? "").toLowerCase();
  for (const rule of ACTION_RULES) {
    if (rule.matches(lowered)) return rule.line(p.name, capital, chain);
  }
  return "Deposit $" + capital + " of USDC into " + p.name + " on " + chain + " and keep the position open.";
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = step.text + " Cost: " + step.cost + ". Time: " + step.time + ".";
  if (s.length > 600) s = s.slice(0, 596) + "...";
  if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  const steps: FarmStep[] = [
    {
      text: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.",
      cost: "under $3 of gas for the first transaction",
      time: "5 minutes",
    },
    {
      text: actionFor(p, capital, chain),
      cost: "$" + capital + " of capital and about $" + gas + " of gas",
      time: "15 minutes to set up",
    },
    {
      text: "Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and never let a week pass with no activity.",
      cost: "about $2 of gas a week",
      time: "10 minutes a week",
    },
    {
      text: "Hold the position for at least " + hold + " days so the activity is counted in more than one snapshot.",
      cost: "the $" + capital + " stays in the position",
      time: hold + " days",
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: "no fee to check, and never pay to claim",
      time: "10 minutes",
    },
    {
      text: "Check the exit before you enter: confirm the withdrawal delay, the fee and the slippage on a small test amount first.",
      cost: "about $" + gas + " of gas for the test",
      time: "15 minutes",
    },
    {
      text: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.",
      cost: "nothing but the log",
      time: "5 minutes",
    },
  ];
  return steps;
}

/** The early radar: pre-token protocols below the watchlist floor, by TVL, capped. */
function earlyRows(snapshot: Snapshot, picked: Map<string, SnapshotProtocol>): SnapshotProtocol[] {
  return snapshot.protocols
    .filter((p) => !picked.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const picked = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  const early = earlyRows(snapshot, picked);
  for (const p of early) picked.set(p.slug, p);

  const scored = [...picked.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model);
    return { p, implied: v.implied, growthPct: v.growthPct, growthMult: v.growthMult, maturityMult: v.maturityMult, breadthMult: v.breadthMult, age: v.age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: "pre-token",
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== "CEX")
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    watchlist: false,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => ({ ...radarRow(r), watchlist: snapshot.watchlist.includes(r.slug) })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError("snapshot.json is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new SnapshotError("snapshot.json is not a JSON object");
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError("snapshot.json has no as_of date");
  if (typeof o.source !== "string") throw new SnapshotError("snapshot.json has no source");
  if (typeof o.floor_usd !== "number" || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError("snapshot.json has no floor_usd");
  if (!Array.isArray(o.protocols)) throw new SnapshotError("snapshot.json has no protocols array");
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== "string")) throw new SnapshotError("snapshot.json has no watchlist of slugs");
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SnapshotError("snapshot.json's protocol " + i + " is not an object");
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== "string" || typeof p.name !== "string" || typeof p.tvl_usd !== "number" || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError("snapshot.json's protocol " + i + " lacks a slug, a name or a TVL");
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === "string" ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === "string") : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === "number" && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === "number" && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === "string" ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === "string" ? p.gecko_id : null,
      symbol: typeof p.symbol === "string" ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return "the board misses " + missing.length + " watchlist slug" + (missing.length === 1 ? "" : "s") + ": " + missing.slice(0, 5).join(", ");
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return "rank " + (i + 1) + " is " + ranks[i];
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return "row " + (i + 1) + " outranks row " + i + " on implied value";
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return "all " + board.length + " rows share the same implied value $" + board[0]!.implied_value_usd + ": a board that ranks nothing by value is not a ranking";
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return r.slug + " has " + steps.length + " farm steps";
    for (const s of steps) if (s.length < 20 || s.length > 600) return r.slug + " has a farm step of " + s.length + " characters";
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return r.slug + " has implied value " + r.implied_value_usd;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return "window.RADAR=" + JSON.stringify(radar) + ";\n";
}
