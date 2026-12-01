// Token Launch Radar: the model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks every protocol that
// records no token yet and is not a wrapped, staked, bridged or exchange product of one that
// trades: the snapshot's 40-name watchlist (TVL at or above the $50M floor) plus every smaller
// pre-token protocol down to the snapshot's own $5M edge. Protocols whose token already trades
// are never ranked; they are the evidence the values are priced from.
//
// The implied value of a launch follows only from the snapshot's own figures:
//
//   multiple   = the median market-cap / TVL ratio of the snapshot's live protocols in the
//                same category, shrunk toward the all-market median (0.205) in log space
//                when a category has few live names — a category priced off one or two
//                live tokens stays near the market until its sample earns a price of its
//                own — then clamped to [0.04, 1.50]
//   growthMult = 1 + clamp(change_7d, -50, +80) / 100 x 0.5 — one week of TVL change is
//                the noisiest figure in the snapshot, so it is counted inside a tight
//                band: a single spike (or a data glitch like a 4,000% week) can move a
//                price by at most +40%, and one bad week can cost it at most 25%
//   seasoned   = 0.6 + 0.4 x min(age_days, 1095) / 1095     (age unknown: 365 days)
//   implied    = round(TVL x multiple x growthMult x seasoned)
//
// No protocol's name is ever special-cased: the same functions score every row, and the live
// protocols a multiple came from are printed beside it in the dashboard's detail view, so a
// reader can check the price against the market's own numbers.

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

export const MODEL_VERSION = 'launch-radar-3';

/** The model's constants, all stated in the dashboard's method strip. */
export const MODEL = {
  /** Live ratios outside (0, 50) are data errors, not prices; they never enter a median. */
  ratio_cap: 50,
  /** In the log-space shrinkage, a category's own median counts once per live name in its
      sample, against this many votes for the all-market median. */
  shrink_prior_weight: 8,
  multiple_floor: 0.04,
  multiple_cap: 1.5,
  growth_floor: -50,
  growth_cap: 80,
  growth_weight: 0.5,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Parse and lightly validate the sealed snapshot; throws SnapshotError on a bad document. */
export function parseSnapshot(text: string): Snapshot {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const s = doc as Partial<Snapshot>;
  if (typeof s.as_of !== 'string' || !Array.isArray(s.protocols) || !Array.isArray(s.watchlist) || typeof s.floor_usd !== 'number') {
    throw new SnapshotError('snapshot is missing as_of, floor_usd, protocols or watchlist');
  }
  return s as Snapshot;
}

const DAY_MS = 86_400_000;

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One category's pricing evidence: the live sample behind its multiple. */
export interface CategoryMultiple {
  category: string;
  /** Live protocols whose market-cap / TVL ratio entered the median. */
  sample: number;
  /** The raw median ratio of the sample (the global median when the sample is empty). */
  raw_median: number;
  /** The multiple the model prices with, after shrinkage and clamping. */
  multiple: number;
}

/**
 * The pricing table: for every category, the median market-cap / TVL of the snapshot's own
 * live protocols, shrunk toward the all-market median in proportion to the sample behind it.
 */
export function categoryMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 5_000_000) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!(ratio > 0) || ratio >= MODEL.ratio_cap) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key);
    if (list === undefined) ratios.set(key, [ratio]);
    else list.push(ratio);
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [category, list] of ratios) {
    const raw = median(list);
    // Shrink in log space: ratios are multiplicative, so the honest pull toward the market
    // median is geometric. A one-name category keeps only 1/(1+prior) of its own log-price.
    const shrunk = Math.exp((list.length * Math.log(raw) + MODEL.shrink_prior_weight * Math.log(global)) / (list.length + MODEL.shrink_prior_weight));
    byCategory.set(category, {
      category,
      sample: list.length,
      raw_median: round4(raw),
      multiple: round4(clamp(shrunk, MODEL.multiple_floor, MODEL.multiple_cap)),
    });
  }
  return { global: round4(global), byCategory };
}

/** The multiple one protocol is priced with, and the evidence behind it. */
export function multipleFor(p: SnapshotProtocol, table: { global: number; byCategory: Map<string, CategoryMultiple> }): CategoryMultiple {
  const found = table.byCategory.get(p.category ?? 'Uncategorised');
  if (found !== undefined) return found;
  // No live name in this category clears the sample bar: the row is priced at the market
  // median, held to the same clamp every sampled category is held to.
  return { category: p.category ?? 'Uncategorised', sample: 0, raw_median: table.global, multiple: round4(clamp(table.global, MODEL.multiple_floor, MODEL.multiple_cap)) };
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const PRODUCT_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether the board may rank a protocol: pre-token, and not a wrapped, staked, bridged or
 * exchange product of a token that already trades. The watchlist's own product rule, applied
 * at every size, so the floor is a floor and never a different standard.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The parts of one protocol's implied value, each printed in its detail view. */
export interface ValueParts {
  implied: number;
  multiple: number;
  multiple_sample: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

/** Price one protocol's launch from the snapshot's figures alone. */
export function impliedValue(p: SnapshotProtocol, asOf: string, table: { global: number; byCategory: Map<string, CategoryMultiple> }): ValueParts {
  const age = ageDays(asOf, p.listed_at);
  const mult = multipleFor(p, table);
  const growthPct = clamp(typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0, MODEL.growth_floor, MODEL.growth_cap);
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const ageForModel = age ?? MODEL.unknown_age_days;
  const maturityMult = MODEL.maturity_floor + (clamp(ageForModel, 0, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * mult.multiple * growthMult * maturityMult));
  return {
    implied,
    multiple: mult.multiple,
    multiple_sample: mult.sample,
    growth_pct: round4(growthPct),
    growth_multiplier: round4(growthMult),
    maturity_multiplier: round4(maturityMult),
    age_days: age,
  };
}

/**
 * A 0..100 launch-readiness signal for display only (never priced into the value): size,
 * seasoning, seven-day momentum and chain breadth, in that order of weight.
 */
export function readiness(p: SnapshotProtocol, age: number | null): number {
  const size = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 7) / 2.5, 0, 1);
  const seasoned = age === null ? 1 / 3 : clamp(age / MODEL.maturity_days, 0, 1);
  const momentum = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? clamp((p.change_7d + 10) / 40, 0, 1) : 0.5;
  const breadth = clamp(p.chains.length / 6, 0, 1);
  return Math.round(40 * size + 25 * seasoned + 20 * momentum + 15 * breadth);
}

/** Typical gas for one on-chain action, in dollars, on the chains farmers actually use. */
const GAS_USD: Record<string, number> = {
  Ethereum: 9, Solana: 0.02, Base: 0.08, Arbitrum: 0.12, Optimism: 0.1, BSC: 0.18, Polygon: 0.01,
  Avalanche: 0.25, Linea: 0.15, Scroll: 0.2, zkSync: 0.15, Mantle: 0.05, Blast: 0.05, Tron: 0.6,
  Sui: 0.01, Aptos: 0.01, Near: 0.01, Cosmos: 0.02, Bitcoin: 1.2, 'OP Mainnet': 0.1,
};

/** The cheapest chain a protocol runs on (where a farmer pays the least gas), else its first. */
export function farmChain(p: SnapshotProtocol): { chain: string; gas: number } {
  let best: { chain: string; gas: number } | null = null;
  for (const chain of p.chains) {
    const gas = GAS_USD[chain];
    if (gas !== undefined && (best === null || gas < best.gas)) best = { chain, gas };
  }
  if (best !== null) return best;
  return { chain: p.chains[0] ?? 'Ethereum', gas: GAS_USD[p.chains[0] ?? ''] ?? 1 };
}

/** Working capital a serious farm position needs, scaled to the protocol's size. */
export function farmCapital(tvl: number): number {
  if (tvl >= 1_000_000_000) return 2500;
  if (tvl >= 250_000_000) return 1500;
  if (tvl >= 50_000_000) return 750;
  if (tvl >= 10_000_000) return 400;
  return 200;
}

const money = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(n < 1 ? 2 : 0)}`);

/**
 * The farm plan for one protocol: six concrete steps with what they cost and how long they
 * take, written from the protocol's category playbook and its own chains and size. The same
 * strings go to board.json and to the dashboard, so the page and the gate read one plan.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const { chain, gas } = farmChain(p);
  const cap = farmCapital(p.tvl_usd);
  const cat = p.category ?? 'protocol';
  const gasRound = (actions: number): string => money(Math.max(0.05, gas * actions));
  const kind = farmKind(p.category);
  const steps: string[] = [];

  steps.push(
    `Set up on ${chain}: fund one wallet with ${money(cap)} of working capital plus gas money, and register it as your single farming wallet for ${p.name} so every later action counts under one address. Cost: ${gasRound(2)} in gas. Time: 30 minutes, week 1.`,
  );

  if (kind === 'dex') {
    steps.push(
      `Trade on ${p.name} every week: swap at least ${money(cap / 2)} of volume in its deepest pair on ${chain}, split across 3 to 4 sessions so the flow looks like real usage, not one wash trade. Cost: ${gasRound(16)} in gas over the season, plus about 0.1% a swap in fees. Time: 20 minutes a week, weeks 1 to 8.`,
    );
    steps.push(
      `Provide liquidity with ${money(cap / 2)} in a core ${p.name} pool and leave it untouched: LP positions are the addresses points programs and launch allocations weigh most, and withdrawing early resets most clocks. Cost: ${gasRound(4)} in gas to enter and exit. Time: 10 minutes to enter, then held weeks 1 to 10.`,
    );
  } else if (kind === 'lending') {
    steps.push(
      `Supply ${money(cap)} of a major stablecoin or ETH to ${p.name} on ${chain} and keep the position open: supplied balances are the standard snapshot metric for lending launches. Cost: ${gasRound(3)} in gas. Time: 15 minutes, week 1, then held weeks 1 to 10.`,
    );
    steps.push(
      `Borrow against the position at under 40% loan-to-value and repay in cycles: take a small loan, hold it 5 to 7 days, repay in full, repeat 4 times so the wallet shows real borrow history without liquidation risk. Cost: ${gasRound(8)} in gas plus a few dollars of interest. Time: 10 minutes a cycle, weeks 2 to 9.`,
    );
  } else if (kind === 'yield') {
    steps.push(
      `Deposit ${money(cap)} into the flagship ${p.name} vault on ${chain} and do not withdraw: vault shares held across weekly snapshots are what yield protocols reward at a launch. Cost: ${gasRound(3)} in gas. Time: 15 minutes, week 1, then held weeks 1 to 10.`,
    );
    steps.push(
      `Compound on schedule: claim and restake whatever the vault pays out every 2 weeks, and add ${money(Math.round(cap / 5))} of fresh capital once mid-season so the balance grows like a real user's. Cost: ${gasRound(6)} in gas. Time: 10 minutes a visit, weeks 2 to 10.`,
    );
  } else if (kind === 'derivatives') {
    steps.push(
      `Trade small and often on ${p.name}: open and close at least 3 modest positions a week on ${chain} with ${money(cap)} of margin, sized so a bad week costs under 5% of the stake. Cost: ${gasRound(24)} in gas plus trading fees of about 0.05% a fill. Time: 30 minutes a week, weeks 1 to 8.`,
    );
    steps.push(
      `Climb one volume tier and hold it: keep weekly volume steady rather than spiking it, because derivatives launches weight consistent makers and takers over one-day bursts. Cost: covered by the trading stake above. Time: weeks 3 to 10.`,
    );
  } else if (kind === 'rwa') {
    steps.push(
      `Onboard properly: complete whatever KYC or allowlist ${p.name} asks for and make a first purchase or mint of ${money(cap)} of its asset on ${chain}; real-world-asset launches reward verified holders, not drive-by wallets. Cost: ${gasRound(3)} in gas. Time: 1 hour including verification, week 1.`,
    );
    steps.push(
      `Hold the asset across month-end snapshots and use its secondary market once a month: one small trade a month keeps the wallet active without churning the position. Cost: ${gasRound(4)} in gas. Time: 10 minutes a month, months 1 to 3.`,
    );
  } else {
    steps.push(
      `Use the core ${cat} product of ${p.name} on ${chain} at least once a week for 8 weeks: real recurring usage, with ${money(cap)} committed, is the behaviour every points program in this category counts. Cost: ${gasRound(16)} in gas over the season. Time: 20 minutes a week, weeks 1 to 8.`,
    );
    steps.push(
      `Take the second product surface too: if ${p.name} offers a vault, a card, a market or a governance module beside its main product, use that one as well; multi-product wallets are consistently weighted above single-action ones. Cost: ${gasRound(4)} in gas. Time: 30 minutes, weeks 2 to 4.`,
    );
  }

  steps.push(
    `Join the program layer: link the same wallet to ${p.name}'s points, quests or governance forum the week it opens, vote on at least 2 proposals if governance exists, and never split activity across Sybil wallets, which launch screens filter out. Cost: ${gasRound(2)} in gas. Time: 30 minutes, weeks 2 to 6.`,
  );
  steps.push(
    `Keep the position through any snapshot window: launches in the ${cat} category are typically announced 2 to 6 weeks before a snapshot, so hold all positions and keep the weekly routine running until a date is public. Cost: no new spend, only the gas above. Time: weeks 6 to 10.`,
  );
  steps.push(
    `Prepare the exit before any launch: keep ${money(Math.max(25, Math.round(cap / 10)))} of gas money on ${chain} untouched, bookmark the official claim or listing page from ${p.name}'s own channels, and be ready to claim within the first 24 hours, when claim windows and liquidity are at their best. Cost: ${gasRound(1)} in gas. Time: 20 minutes, launch week.`,
  );
  return steps;
}

type FarmKind = 'dex' | 'lending' | 'yield' | 'derivatives' | 'rwa' | 'generic';

function farmKind(category: string | null): FarmKind {
  switch (category) {
    case 'Dexs':
      return 'dex';
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'CDP':
    case 'CDP Manager':
    case 'Collateral Markets':
      return 'lending';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Leveraged Farming':
    case 'Farm':
    case 'Liquidity Manager':
    case 'Staking Pool':
    case 'Restaking':
    case 'Basis Trading':
    case 'Onchain Capital Allocator':
    case 'Risk Curators':
      return 'yield';
    case 'Derivatives':
    case 'Prediction Market':
      return 'derivatives';
    case 'RWA':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Wrapper':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return 'rwa';
    default:
      return 'generic';
  }
}

/** One row of board.json: the ranked board's row, with the model's working shown. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  multiple: number;
  multiple_sample: number;
  /** The 7-day change the model actually counted, after its cap band; the raw figure stays in change_7d. */
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  readiness: number;
  farm_capital_usd: number;
  farm_chain: string;
  farm_steps: string[];
}

/** Build the ranked board: every rankable pre-token protocol, most valuable launch first. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const table = categoryMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter(isRankable)
    .map((p) => {
      const v = impliedValue(p, snapshot.as_of, table);
      return { p, v };
    });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.v.age_days,
    on_watchlist: watch.has(s.p.slug),
    implied_value_usd: s.v.implied,
    multiple: s.v.multiple,
    multiple_sample: s.v.multiple_sample,
    growth_pct: s.v.growth_pct,
    growth_multiplier: s.v.growth_multiplier,
    maturity_multiplier: s.v.maturity_multiplier,
    readiness: readiness(s.p, s.v.age_days),
    farm_capital_usd: farmCapital(s.p.tvl_usd),
    farm_chain: farmChain(s.p).chain,
    farm_steps: farmSteps(s.p),
  }));
}

/** A live protocol shown as pricing evidence beside a board row of the same category. */
export interface LivePeer {
  name: string;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

/** Everything the dashboard renders, written by main.ts as data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_multiple: number;
  scanned: number;
  live_count: number;
  product_count: number;
  board_size: number;
  watchlist_size: number;
  /** Watchlist names actually on the board, counted from the rows — the KPI shows this, not the list's own size twice. */
  watchlist_covered: number;
  total_implied_usd: number;
  rows: BoardRow[];
  multiples: CategoryMultiple[];
  peers: Record<string, LivePeer[]>;
}

/** Assemble the dashboard's data from the same board the gate reads. */
export function buildRadar(snapshot: Snapshot, board: BoardRow[]): RadarData {
  const table = categoryMultiples(snapshot);
  const boardCats = new Set(board.map((r) => r.category ?? 'Uncategorised'));
  const peers: Record<string, LivePeer[]> = {};
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 5_000_000) continue;
    const key = p.category ?? 'Uncategorised';
    if (!boardCats.has(key)) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!(ratio > 0) || ratio >= MODEL.ratio_cap) continue;
    (peers[key] ??= []).push({ name: p.name, symbol: p.symbol, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, ratio: round4(ratio) });
  }
  for (const key of Object.keys(peers)) {
    peers[key] = peers[key]!.sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, 5);
  }
  const multiples = [...table.byCategory.values()]
    .filter((m) => boardCats.has(m.category))
    .sort((a, b) => b.sample - a.sample || (a.category < b.category ? -1 : 1));
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: table.global,
    scanned: snapshot.protocols.length,
    live_count: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    product_count: snapshot.protocols.filter((p) => isPreToken(p) && !isRankable(p)).length,
    board_size: board.length,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: board.filter((r) => r.on_watchlist).length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    rows: board,
    multiples,
    peers,
  };
}

/** The dashboard's data as the script the page loads. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The first reason the gate would refuse this board, or null when it stands. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `slug ${r.slug} is not in the snapshot`;
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing`;
  let prev = Number.POSITIVE_INFINITY;
  const ranks = new Set<number>();
  for (const r of board) {
    if (r.rank !== Math.floor(r.rank) || r.rank < 1 || ranks.has(r.rank)) return `rank ${r.rank} is not a fresh positive integer`;
    ranks.add(r.rank);
    if (r.implied_value_usd > prev) return 'implied value rises as rank ascends';
    if (!(r.implied_value_usd > 0)) return 'implied value is not positive';
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a farm step of ${len} characters`;
    }
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
}
