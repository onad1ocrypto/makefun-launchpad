// Econometric Power-Law + Log-Space Empirical Bayes token launch valuation model
// and quantitative farming playbook engine (Node 22 stdlib only, deterministic, zero hardcoded names).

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

export interface SnapshotDocument {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConfig {
  version: string;
  prior_weight: number;
  residual_floor: number;
  residual_cap: number;
  growth_weight: number;
  growth_scale: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_span: number;
  maturity_max_days: number;
  chain_bonus_per_extra: number;
  chain_bonus_max_extra: number;
  airdrop_share: number;
}

export const DEFAULT_CONFIG: ModelConfig = {
  version: 'huber-powerlaw-bayes-v4',
  prior_weight: 5,
  residual_floor: 0.1,
  residual_cap: 4.0,
  growth_weight: 0.35,
  growth_scale: 45,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.65,
  maturity_span: 0.45,
  maturity_max_days: 1095,
  chain_bonus_per_extra: 0.04,
  chain_bonus_max_extra: 5,
  airdrop_share: 0.075,
};

export interface PowerLawFit {
  alpha: number;
  beta: number;
  r2: number;
  n: number;
  global_residual_median: number;
  global_residual_p25: number;
  global_residual_p75: number;
  loo_model_log_err: number;
  loo_model_factor_err: number;
  loo_flat_log_err: number;
  loo_flat_factor_err: number;
  loo_error_reduction_pct: number;
  loo_in_band_count: number;
}

export interface CategoryCalibration {
  category: string;
  peer_count: number;
  raw_residual: number;
  shrunk_residual: number;
  p25_residual: number;
  p75_residual: number;
  raw_mcap_tvl_median: number;
  top_comps: { slug: string; name: string; symbol: string | null; tvl_usd: number; mcap_usd: number; ratio: number }[];
}

export interface FarmStepDetail {
  step: number;
  title: string;
  action: string;
  cost: string;
  time: string;
  cadence: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  tier: 'watchlist' | 'early';
  catalyst: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_bear_usd: number;
  implied_bull_usd: number;
  effective_multiple: number;
  est_yield_per_1k_usd: number;
  valuation: {
    powerlaw_base_usd: number;
    sector_residual: number;
    peer_count: number;
    p25_residual: number;
    p75_residual: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    used_age_days: number;
  };
  farm_summary: {
    capital_range: string;
    recommended_capital_usd: number;
    est_gas: string;
    est_gas_usd: number;
    slippage_bps: number;
    setup_time: string;
    setup_minutes: number;
    weekly_minutes: number;
    cadence: string;
  };
  farm_plan: FarmStepDetail[];
  farm_steps: string[];
}

export interface LiveCompRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl_ratio: number;
  pred_mcap_usd: number;
  change_7d: number | null;
  listed_at: string | null;
}

export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  config: ModelConfig;
  fit: PowerLawFit;
  median_pretoken_age_days: number;
  counts: {
    total_protocols: number;
    watchlist: number;
    early: number;
    board_total: number;
    live_total: number;
    live_with_mcap: number;
    excluded_wrapped_cex: number;
  };
  categories: Record<string, CategoryCalibration>;
  rows: BoardRow[];
  live_comps: LiveCompRow[];
}

const MS_PER_DAY = 86_400_000;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function roundTo(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

export function computeAgeDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / MS_PER_DAY));
}

export function hasRecordedToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
}

export function isEligibleEarlyProtocol(p: SnapshotProtocol, floorUsd: number): boolean {
  if (hasRecordedToken(p)) return false;
  if (p.tvl_usd >= floorUsd) return false;
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_OR_STAKED.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

export function parseSnapshot(raw: string): SnapshotDocument {
  const doc = JSON.parse(raw) as Partial<SnapshotDocument>;
  if (!doc || typeof doc.as_of !== 'string' || typeof doc.source !== 'string' || typeof doc.floor_usd !== 'number') {
    throw new Error('snapshot.json is missing required top-level fields');
  }
  if (!Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('snapshot.json protocols and watchlist must be arrays');
  }
  return doc as SnapshotDocument;
}

function fitHuberLine(xs: number[], ys: number[], delta = 0.6): { alpha: number; beta: number } {
  const n = xs.length;
  if (n === 0) return { alpha: 3.0, beta: 0.54 };
  const w = xs.map(() => 1);
  let alpha = 3.0;
  let beta = 0.54;
  for (let it = 0; it < 15; it++) {
    let sw = 0;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sw += w[i]!;
      sx += w[i]! * xs[i]!;
      sy += w[i]! * ys[i]!;
    }
    const mx = sx / sw;
    const my = sy / sw;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += w[i]! * (xs[i]! - mx) * (ys[i]! - my);
      den += w[i]! * (xs[i]! - mx) ** 2;
    }
    beta = den > 0 ? num / den : 0.54;
    alpha = my - beta * mx;
    for (let i = 0; i < n; i++) {
      const r = Math.abs(ys[i]! - (alpha + beta * xs[i]!));
      w[i] = r <= delta ? 1 : delta / r;
    }
  }
  return { alpha, beta };
}

export function fitPowerLawAndCalibration(
  protocols: SnapshotProtocol[],
  cfg: ModelConfig,
): { fit: PowerLawFit; byCategory: Record<string, CategoryCalibration>; liveComps: LiveCompRow[] } {
  const rawLive = protocols
    .filter((p) => hasRecordedToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (b.tvl_usd - a.tvl_usd) || (a.slug < b.slug ? -1 : 1));

  const nAll = rawLive.length;
  const xs = rawLive.map((p) => Math.log10(p.tvl_usd));
  const ys = rawLive.map((p) => Math.log10(p.mcap_usd!));
  const { alpha, beta } = fitHuberLine(xs, ys, 0.6);
  const my = nAll > 0 ? ys.reduce((a, b) => a + b, 0) / nAll : 7.3;
  const ssRes = ys.reduce((s, y, i) => s + (y - (alpha + beta * xs[i]!)) ** 2, 0);
  const ssTot = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  const powerLawBase = (tvl: number): number => 10 ** (alpha + beta * Math.log10(Math.max(tvl, 1)));
  const logShrink = (cv: number, gv: number, n: number): number =>
    Math.exp((n * Math.log(Math.max(cv, 1e-4)) + cfg.prior_weight * Math.log(Math.max(gv, 1e-4))) / (n + cfg.prior_weight));

  const allResiduals = rawLive
    .map((p) => clamp(p.mcap_usd! / powerLawBase(p.tvl_usd), cfg.residual_floor, cfg.residual_cap))
    .sort((a, b) => a - b);
  const gMed = allResiduals.length > 0 ? quantile(allResiduals, 0.5) : 1.0;
  const gP25 = allResiduals.length > 0 ? quantile(allResiduals, 0.25) : 0.35;
  const gP75 = allResiduals.length > 0 ? quantile(allResiduals, 0.75) : 2.5;

  const catBuckets = new Map<string, { residuals: number[]; rawRatios: number[]; comps: SnapshotProtocol[] }>();
  for (const p of rawLive) {
    const cat = p.category ?? 'Other';
    let b = catBuckets.get(cat);
    if (!b) {
      b = { residuals: [], rawRatios: [], comps: [] };
      catBuckets.set(cat, b);
    }
    b.residuals.push(clamp(p.mcap_usd! / powerLawBase(p.tvl_usd), cfg.residual_floor, cfg.residual_cap));
    b.rawRatios.push(p.mcap_usd! / p.tvl_usd);
    b.comps.push(p);
  }

  const byCategory: Record<string, CategoryCalibration> = {};
  for (const [cat, b] of [...catBuckets.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const sRes = [...b.residuals].sort((a, b) => a - b);
    const sRat = [...b.rawRatios].sort((a, b) => a - b);
    const n = sRes.length;
    const rawMed = quantile(sRes, 0.5);
    const topComps = [...b.comps]
      .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((c) => ({
        slug: c.slug,
        name: c.name,
        symbol: c.symbol,
        tvl_usd: c.tvl_usd,
        mcap_usd: c.mcap_usd!,
        ratio: roundTo(c.mcap_usd! / c.tvl_usd, 3),
      }));
    byCategory[cat] = {
      category: cat,
      peer_count: n,
      raw_residual: roundTo(rawMed, 4),
      shrunk_residual: roundTo(logShrink(rawMed, gMed, n), 4),
      p25_residual: roundTo(logShrink(quantile(sRes, 0.25), gP25, n), 4),
      p75_residual: roundTo(logShrink(quantile(sRes, 0.75), gP75, n), 4),
      raw_mcap_tvl_median: roundTo(quantile(sRat, 0.5), 3),
      top_comps: topComps,
    };
  }

  // Leave-One-Out Cross-Validation backtest across all live-token comparables (re-fitting Huber line per fold).
  const modelErrs: number[] = [];
  const flatErrs: number[] = [];
  let inBand = 0;

  for (let i = 0; i < nAll; i++) {
    const target = rawLive[i]!;
    const tCat = target.category ?? 'Other';
    const xtr = xs.filter((_, j) => j !== i);
    const ytr = ys.filter((_, j) => j !== i);
    const fold = fitHuberLine(xtr, ytr, 0.6);
    const foldBase = (tvl: number): number => 10 ** (fold.alpha + fold.beta * Math.log10(Math.max(tvl, 1)));
    const base = foldBase(target.tvl_usd);
    flatErrs.push(Math.abs(Math.log10((target.tvl_usd * 0.25) / target.mcap_usd!)));

    const otherAll = rawLive
      .filter((_, j) => j !== i)
      .map((p) => clamp(p.mcap_usd! / foldBase(p.tvl_usd), cfg.residual_floor, cfg.residual_cap))
      .sort((a, b) => a - b);
    const oMed = otherAll.length ? quantile(otherAll, 0.5) : 1;
    const oP25 = otherAll.length ? quantile(otherAll, 0.25) : 0.35;
    const oP75 = otherAll.length ? quantile(otherAll, 0.75) : 2.5;

    const peerRes = rawLive
      .filter((p, j) => j !== i && (p.category ?? 'Other') === tCat)
      .map((p) => clamp(p.mcap_usd! / foldBase(p.tvl_usd), cfg.residual_floor, cfg.residual_cap))
      .sort((a, b) => a - b);
    const pn = peerRes.length;
    const shr = pn ? logShrink(quantile(peerRes, 0.5), oMed, pn) : oMed;
    const shr25 = pn ? logShrink(quantile(peerRes, 0.25), oP25, pn) : oP25;
    const shr75 = pn ? logShrink(quantile(peerRes, 0.75), oP75, pn) : oP75;

    const pred = base * shr;
    modelErrs.push(Math.abs(Math.log10(pred / target.mcap_usd!)));
    if (target.mcap_usd! >= base * shr25 && target.mcap_usd! <= base * shr75) inBand++;
  }

  modelErrs.sort((a, b) => a - b);
  flatErrs.sort((a, b) => a - b);
  const looModelLog = modelErrs.length ? quantile(modelErrs, 0.5) : 0;
  const looFlatLog = flatErrs.length ? quantile(flatErrs, 0.5) : 0;
  const looModelFactor = 10 ** looModelLog;
  const looFlatFactor = 10 ** looFlatLog;
  const reductionPct = looFlatFactor > 0 ? ((looFlatFactor - looModelFactor) / looFlatFactor) * 100 : 0;

  const liveComps: LiveCompRow[] = rawLive.map((p) => {
    const cat = p.category ?? 'Other';
    const shr = byCategory[cat]?.shrunk_residual ?? gMed;
    return {
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: cat,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl_ratio: roundTo(p.mcap_usd! / p.tvl_usd, 3),
      pred_mcap_usd: Math.max(1, Math.round(powerLawBase(p.tvl_usd) * shr)),
      change_7d: p.change_7d,
      listed_at: p.listed_at,
    };
  });

  return {
    fit: {
      alpha: roundTo(alpha, 4),
      beta: roundTo(beta, 4),
      r2: roundTo(r2, 4),
      n: nAll,
      global_residual_median: roundTo(gMed, 4),
      global_residual_p25: roundTo(gP25, 4),
      global_residual_p75: roundTo(gP75, 4),
      loo_model_log_err: roundTo(looModelLog, 4),
      loo_model_factor_err: roundTo(looModelFactor, 2),
      loo_flat_log_err: roundTo(looFlatLog, 4),
      loo_flat_factor_err: roundTo(looFlatFactor, 2),
      loo_error_reduction_pct: roundTo(reductionPct, 1),
      loo_in_band_count: inBand,
    },
    byCategory,
    liveComps,
  };
}

interface ChainCostProfile {
  gasPerTx: string;
  bridgeTime: string;
  walletNote: string;
  estTotalGas: string;
  estGasUsd: number;
}

function getChainCostProfile(chains: string[]): { primary: string; profile: ChainCostProfile } {
  const primary = chains[0] ?? 'Ethereum';
  if (primary === 'Ethereum') {
    return {
      primary,
      profile: {
        gasPerTx: '$4-$16 L1 gas',
        bridgeTime: '3-5 min',
        walletNote: 'EVM wallet on Ethereum mainnet (execute off-peak when base fee < 15 gwei)',
        estTotalGas: '$15-$45',
        estGasUsd: 26,
      },
    };
  }
  if (primary === 'Bitcoin' || primary === 'BSquared' || primary === 'Mezo') {
    return {
      primary,
      profile: {
        gasPerTx: '$3-$12 BTC/L2 fee',
        bridgeTime: '15-40 min (2-6 blocks)',
        walletNote: `Bitcoin/EVM-compatible wallet funded on ${primary}`,
        estTotalGas: '$8-$25',
        estGasUsd: 14,
      },
    };
  }
  if (['Solana', 'Sui', 'Algorand', 'Tron', 'Noble', 'Stellar', 'Ripple', 'Bittensor'].includes(primary)) {
    return {
      primary,
      profile: {
        gasPerTx: '<$0.05 network fee',
        bridgeTime: '1-2 min',
        walletNote: `native ${primary} wallet with $5 gas buffer`,
        estTotalGas: '<$1',
        estGasUsd: 0.25,
      },
    };
  }
  return {
    primary,
    profile: {
      gasPerTx: '$0.05-$0.60 L2 gas',
      bridgeTime: '2-4 min',
      walletNote: `EVM wallet bridged to ${primary} with $5 native gas`,
      estTotalGas: '$1-$4',
      estGasUsd: 2.2,
    },
  };
}

function getCapitalSizing(tvlUsd: number): { range: string; recommendedUsd: number; minLabel: string; rationale: string } {
  if (tvlUsd >= 500_000_000) {
    return {
      range: '$1,000-$3,000',
      recommendedUsd: 1500,
      minLabel: '$1,000+',
      rationale: 'high-TVL pool requires larger stake to clear minimum points cutoff',
    };
  }
  if (tvlUsd >= 100_000_000) {
    return {
      range: '$500-$1,500',
      recommendedUsd: 1000,
      minLabel: '$500+',
      rationale: 'mid-to-large TVL balances dilution against reasonable sybil threshold',
    };
  }
  if (tvlUsd >= 50_000_000) {
    return {
      range: '$300-$1,000',
      recommendedUsd: 500,
      minLabel: '$300+',
      rationale: 'watchlist-tier TVL with moderate competition per point',
    };
  }
  return {
    range: '$150-$500',
    recommendedUsd: 250,
    minLabel: '$150+',
    rationale: 'early below-floor TVL offers low dilution per dollar deposited',
  };
}

interface CategoryPlaybook {
  depositTitle: string;
  depositAction: (name: string, chain: string, size: string) => string;
  activeTitle: string;
  activeAction: (name: string, chain: string) => string;
  cadence: string;
  setupTime: string;
  setupMinutes: number;
  weeklyMinutes: number;
  slippageBps: number;
}

function getCategoryPlaybook(category: string): CategoryPlaybook {
  switch (category) {
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return {
        depositTitle: 'Allocate to curated vault',
        depositAction: (n, c, sz) => `Deposit ${sz} in USDC or blue-chip collateral into ${n}'s primary curated vault on ${c} to accrue curator and underlying-market points.`,
        activeTitle: 'Rotate and compound across vaults',
        activeAction: (n, c) => `Split allocation across 2 curated ${n} vaults on ${c}, claim accrued rewards bi-weekly, and rebalance if cap utilization shifts.`,
        cadence: 'Bi-weekly (10m)', setupTime: '15-20m', setupMinutes: 18, weeklyMinutes: 5, slippageBps: 8,
      };
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
      return {
        depositTitle: 'Supply collateral and open conservative borrow',
        depositAction: (n, c, sz) => `Supply ${sz} of ETH, BTC, or stablecoins on ${n} (${c}) and borrow 30%-40% LTV in a correlated asset to capture both supply and borrow multipliers.`,
        activeTitle: 'Maintain health factor and repay cycle',
        activeAction: (n, c) => `Check LTV health factor (>1.8) weekly on ${n} (${c}), execute one partial repay/re-borrow cycle per month to log active borrower history.`,
        cadence: 'Weekly (5m)', setupTime: '15-25m', setupMinutes: 20, weeklyMinutes: 5, slippageBps: 10,
      };
    case 'Dexs':
    case 'Liquidity Manager':
      return {
        depositTitle: 'Provide concentrated liquidity and log swaps',
        depositAction: (n, c, sz) => `Execute 3-5 organic spot swaps ($50-$200 each) on ${n} (${c}), then deploy ${sz} into a tight blue-chip or stable LP range.`,
        activeTitle: 'Generate weekly swap volume and rebalance LP',
        activeAction: (n, c) => `Run 2-3 swaps weekly on ${n} (${c}) across distinct days and tighten LP range whenever price exits range to keep fee-earning uptime above 80%.`,
        cadence: 'Weekly (15m)', setupTime: '20m', setupMinutes: 20, weeklyMinutes: 15, slippageBps: 25,
      };
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return {
        depositTitle: 'Deposit margin and open delta-neutral trades',
        depositAction: (n, c, sz) => `Deposit ${sz} margin into ${n} on ${c} and open low-leverage (1.5x-2x) or hedged perpetual positions to build maker volume and open-interest hours.`,
        activeTitle: 'Sustain weekly volume and funding capture',
        activeAction: (n, c) => `Place limit (maker) orders on ${n} (${c}) across 3+ days per week to minimize taker fees while maintaining steady open interest.`,
        cadence: '2-3x/wk (20m)', setupTime: '20-30m', setupMinutes: 25, weeklyMinutes: 20, slippageBps: 30,
      };
    case 'RWA':
    case 'CeDeFi':
    case 'OTC Marketplace':
      return {
        depositTitle: 'Mint or subscribe to yield-bearing RWA',
        depositAction: (n, c, sz) => `Complete any required wallet verification and allocate ${sz} in USDC into ${n}'s yield-bearing RWA token or treasury vault on ${c}.`,
        activeTitle: 'Hold through epochs and use in DeFi',
        activeAction: (n, c) => `Hold ${n}'s receipt token on ${c} for at least 60-90 days across full yield epochs, and pair it in a supported DeFi pool if eligible for boosted points.`,
        cadence: 'Monthly (10m)', setupTime: '20-35m', setupMinutes: 25, weeklyMinutes: 3, slippageBps: 10,
      };
    case 'Basis Trading':
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
      return {
        depositTitle: 'Mint yield strategy token and stake',
        depositAction: (n, c, sz) => `Deposit ${sz} in stablecoins or ETH into ${n}'s flagship basis/yield vault on ${c} and stake the receipt token for full epoch weighting.`,
        activeTitle: 'Compound epochs and diversify tenor',
        activeAction: (n, c) => `Maintain uninterrupted stake on ${n} (${c}) across 4+ consecutive weekly epochs; roll matured tranches rather than withdrawing mid-epoch.`,
        cadence: 'Bi-weekly (10m)', setupTime: '15m', setupMinutes: 15, weeklyMinutes: 5, slippageBps: 12,
      };
    case 'CDP':
    case 'CDP Manager':
    case 'Stablecoin Wrapper':
    case 'Dual-Token Stablecoin':
      return {
        depositTitle: 'Mint native stablecoin via collateral vault',
        depositAction: (n, c, sz) => `Lock ${sz} in blue-chip collateral on ${n} (${c}) to mint its native stablecoin at a safe 180%-220% collateral ratio.`,
        activeTitle: 'Deploy minted stablecoin into stability pool',
        activeAction: (n, c) => `Stake minted stablecoins in ${n}'s stability or LP pool on ${c} and monitor collateral ratio weekly to prevent liquidation fees.`,
        cadence: 'Weekly (10m)', setupTime: '20m', setupMinutes: 20, weeklyMinutes: 10, slippageBps: 15,
      };
    case 'Restaking':
    case 'Staking Pool':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return {
        depositTitle: 'Stake base asset and delegate to operator',
        depositAction: (n, c, sz) => `Deposit ${sz} of native gas or BTC collateral into ${n} on ${c} and delegate to an active validator/operator with >99% uptime.`,
        activeTitle: 'Maintain uninterrupted staking lock',
        activeAction: (n, c) => `Keep ${n} stake active on ${c} through full unbonding epochs (30-90 days) and claim or restake periodic staking rewards.`,
        cadence: 'Monthly (10m)', setupTime: '15-25m', setupMinutes: 20, weeklyMinutes: 3, slippageBps: 5,
      };
    case 'Prediction Market':
      return {
        depositTitle: 'Fund account and trade liquid markets',
        depositAction: (n, c, sz) => `Deposit ${sz} USDC on ${n} (${c}) and place limit orders across 5+ high-liquidity markets to earn maker liquidity and volume credit.`,
        activeTitle: 'Maintain weekly settled market diversity',
        activeAction: (n, c) => `Trade across 3+ distinct categories weekly on ${n} (${c}), holding selected positions through settlement to build real PnL and volume history.`,
        cadence: 'Weekly (20m)', setupTime: '15m', setupMinutes: 15, weeklyMinutes: 20, slippageBps: 40,
      };
    case 'Chain':
    case 'Payments':
    case 'Cross Chain Bridge':
      return {
        depositTitle: 'Bridge funds and seed native activity',
        depositAction: (n, c, sz) => `Bridge ${sz} onto ${n} (${c}) via the canonical route and run 3-5 native transfers or liquidity channel opens to register an active address.`,
        activeTitle: 'Sustain multi-week native transactions',
        activeAction: (n, c) => `Execute 2-4 distinct on-chain interactions per week on ${n} (${c}) across different apps or channels for 6+ consecutive weeks.`,
        cadence: 'Weekly (10m)', setupTime: '15-25m', setupMinutes: 20, weeklyMinutes: 10, slippageBps: 15,
      };
    default:
      return {
        depositTitle: 'Seed core protocol position',
        depositAction: (n, c, sz) => `Deposit ${sz} into ${n}'s primary pool or product on ${c} to qualify for ongoing early-user points and fee rebates.`,
        activeTitle: 'Sustain recurring on-chain usage',
        activeAction: (n, c) => `Log at least 2 active transactions per month on ${n} (${c}) and claim or compound incentives to maintain active-user eligibility.`,
        cadence: 'Bi-weekly (10m)', setupTime: '15-20m', setupMinutes: 18, weeklyMinutes: 5, slippageBps: 12,
      };
  }
}

function classifyCatalyst(p: SnapshotProtocol, ageDays: number | null, floorUsd: number): string {
  if (p.tvl_usd < floorUsd && p.change_7d !== null && p.change_7d >= 10) return 'Breakout';
  if (p.tvl_usd >= floorUsd && ageDays !== null && ageDays >= 180 && ageDays <= 730) return 'Prime TGE';
  if (ageDays !== null && ageDays > 730) return 'Mature';
  if (p.change_7d !== null && p.change_7d >= 3) return 'Inflow';
  return p.tvl_usd >= floorUsd ? 'Established' : 'Early Gem';
}

export function generateFarmPlan(
  p: SnapshotProtocol,
  ageDays: number | null,
): { summary: BoardRow['farm_summary']; plan: FarmStepDetail[]; steps: string[] } {
  const category = p.category ?? 'DeFi';
  const { primary, profile } = getChainCostProfile(p.chains);
  const sizing = getCapitalSizing(p.tvl_usd);
  const playbook = getCategoryPlaybook(category);
  const secondaryChain = p.chains.length > 1 ? p.chains[1]! : null;

  const step1: FarmStepDetail = {
    step: 1,
    title: 'Fund & bridge to primary chain',
    action: `Prepare a ${profile.walletNote} with ${sizing.range} deposit capital (${sizing.rationale}).`,
    cost: `${profile.gasPerTx} + ${sizing.range} principal`,
    time: profile.bridgeTime,
    cadence: 'One-time',
  };
  const step2: FarmStepDetail = {
    step: 2,
    title: playbook.depositTitle,
    action: playbook.depositAction(p.name, primary, sizing.range),
    cost: `${profile.gasPerTx} (${playbook.slippageBps} bps slippage)`,
    time: '5-10 min',
    cadence: 'Initial setup',
  };
  const step3: FarmStepDetail = {
    step: 3,
    title: playbook.activeTitle,
    action: playbook.activeAction(p.name, primary),
    cost: `${profile.gasPerTx} per cycle`,
    time: playbook.cadence,
    cadence: 'Recurring',
  };
  const step4: FarmStepDetail = {
    step: 4,
    title: secondaryChain ? 'Add cross-chain footprint' : 'Build multi-week duration',
    action: secondaryChain
      ? `Mirror 20%-30% of your ${p.name} activity onto ${secondaryChain} (2nd deployment chain) to qualify for cross-chain multipliers across its ${p.chains.length} chains.`
      : `Keep ${p.name} position active on ${primary} across at least 6 distinct weekly snapshot intervals rather than single-block farming to clear anti-sybil duration filters.`,
    cost: secondaryChain ? `${profile.gasPerTx} + $1-$5 bridge fee` : '$0 extra capital',
    time: secondaryChain ? '10 min setup' : '6+ weeks hold',
    cadence: secondaryChain ? 'Once + monthly' : 'Continuous',
  };
  const momentumText =
    p.change_7d !== null && p.change_7d > 10
      ? `TVL rose +${p.change_7d.toFixed(1)}% in 7d — points dilution is accelerating, so enter early and monitor pool caps weekly.`
      : p.change_7d !== null && p.change_7d < -10
        ? `TVL contracted ${p.change_7d.toFixed(1)}% in 7d — lower competition per point, but verify smart-contract health and peg stability before scaling above ${sizing.minLabel}.`
        : ageDays !== null && ageDays > 365
          ? `Protocol has operated ${ageDays}d without a recorded token — keep a persistent baseline balance to avoid missing a sudden retroactive TGE snapshot.`
          : `Track DefiLlama TVL and official governance announcements bi-weekly; unwind cleanly if TVL drops >35% in 7d or upon TGE snapshot confirmation.`;
  const step5: FarmStepDetail = {
    step: 5,
    title: 'Monitor snapshot risk & exit discipline',
    action: momentumText,
    cost: `$0 monitoring (exit gas ${profile.gasPerTx})`,
    time: '5 min / week',
    cadence: 'Weekly',
  };

  const plan = [step1, step2, step3, step4, step5];
  const steps = plan.map((s) => `${s.title}: ${s.action} [Cost: ${s.cost} | Time: ${s.time}]`);
  return {
    summary: {
      capital_range: sizing.range,
      recommended_capital_usd: sizing.recommendedUsd,
      est_gas: profile.estTotalGas,
      est_gas_usd: profile.estGasUsd,
      slippage_bps: playbook.slippageBps,
      setup_time: playbook.setupTime,
      setup_minutes: playbook.setupMinutes,
      weekly_minutes: playbook.weeklyMinutes,
      cadence: playbook.cadence,
    },
    plan,
    steps,
  };
}

export function buildRadar(snapshot: SnapshotDocument, cfg: ModelConfig = DEFAULT_CONFIG): { board: BoardRow[]; radar: RadarPayload } {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);
  const { fit, byCategory, liveComps } = fitPowerLawAndCalibration(snapshot.protocols, cfg);

  const selected: { protocol: SnapshotProtocol; tier: 'watchlist' | 'early' }[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) selected.push({ protocol: p, tier: 'watchlist' });
  }
  for (const p of snapshot.protocols) {
    if (watchlistSet.has(p.slug)) continue;
    if (isEligibleEarlyProtocol(p, snapshot.floor_usd)) {
      selected.push({ protocol: p, tier: 'early' });
    }
  }

  const knownAges = selected
    .map((s) => computeAgeDays(snapshot.as_of, s.protocol.listed_at))
    .filter((d): d is number => d !== null)
    .sort((a, b) => a - b);
  const medianAgeDays = knownAges.length > 0 ? Math.round(quantile(knownAges, 0.5)) : 365;

  const liveTotal = snapshot.protocols.filter((p) => hasRecordedToken(p)).length;
  const excludedWrappedCex = snapshot.protocols.length - liveTotal - selected.length;

  const scored = selected.map(({ protocol: p, tier }) => {
    const category = p.category ?? 'Other';
    const catCal = byCategory[category];
    const secRes = catCal ? catCal.shrunk_residual : fit.global_residual_median;
    const p25Res = catCal ? catCal.p25_residual : fit.global_residual_p25;
    const p75Res = catCal ? catCal.p75_residual : fit.global_residual_p75;
    const peerCount = catCal ? catCal.peer_count : 0;

    const powerlawBase = 10 ** (fit.alpha + fit.beta * Math.log10(Math.max(p.tvl_usd, 1)));
    const ageDays = computeAgeDays(snapshot.as_of, p.listed_at);
    const usedAge = ageDays ?? medianAgeDays;

    const clampedGrowth = clamp(p.change_7d ?? 0, cfg.growth_floor, cfg.growth_cap);
    const growthMult = 1 + cfg.growth_weight * Math.tanh(clampedGrowth / cfg.growth_scale);
    const ageRatio = Math.log(1 + Math.min(usedAge, cfg.maturity_max_days)) / Math.log(1 + cfg.maturity_max_days);
    const maturityMult = cfg.maturity_floor + cfg.maturity_span * ageRatio;
    const extraChains = Math.min(Math.max(p.chains.length - 1, 0), cfg.chain_bonus_max_extra);
    const chainMult = 1 + cfg.chain_bonus_per_extra * extraChains;

    const factor = growthMult * maturityMult * chainMult;
    const implied = Math.max(1, Math.round(powerlawBase * secRes * factor));
    const impliedBear = Math.max(1, Math.round(powerlawBase * p25Res * factor));
    const impliedBull = Math.max(1, Math.round(powerlawBase * p75Res * factor));
    const effMult = p.tvl_usd > 0 ? roundTo(implied / p.tvl_usd, 3) : 0;
    const estYieldPer1k = p.tvl_usd > 0 ? roundTo((implied * cfg.airdrop_share * 1000) / p.tvl_usd, 2) : 0;

    const farm = generateFarmPlan(p, ageDays);

    return {
      slug: p.slug,
      name: p.name,
      tier,
      catalyst: classifyCatalyst(p, ageDays, snapshot.floor_usd),
      category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays,
      implied_value_usd: implied,
      implied_bear_usd: impliedBear,
      implied_bull_usd: impliedBull,
      effective_multiple: effMult,
      est_yield_per_1k_usd: estYieldPer1k,
      valuation: {
        powerlaw_base_usd: Math.round(powerlawBase),
        sector_residual: roundTo(secRes, 4),
        peer_count: peerCount,
        p25_residual: roundTo(p25Res, 4),
        p75_residual: roundTo(p75Res, 4),
        growth_multiplier: roundTo(growthMult, 4),
        maturity_multiplier: roundTo(maturityMult, 4),
        chain_multiplier: roundTo(chainMult, 4),
        used_age_days: usedAge,
      },
      farm_summary: farm.summary,
      farm_plan: farm.plan,
      farm_steps: farm.steps,
    };
  });

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const board: BoardRow[] = scored.map((row, idx) => ({ rank: idx + 1, ...row }));

  const radar: RadarPayload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    config: cfg,
    fit,
    median_pretoken_age_days: medianAgeDays,
    counts: {
      total_protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      early: board.length - snapshot.watchlist.length,
      board_total: board.length,
      live_total: liveTotal,
      live_with_mcap: liveComps.length,
      excluded_wrapped_cex: excludedWrappedCex,
    },
    categories: byCategory,
    rows: board,
    live_comps: liveComps,
  };

  return { board, radar };
}

export function validateBoard(board: BoardRow[], snapshot: SnapshotDocument): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} outside [100, 4000]`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prevVal = Infinity;
  const distinctVals = new Set<number>();

  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank mismatch at index ${i}: got ${r.rank}`;
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `invalid implied_value_usd for ${r.slug}`;
    }
    if (r.implied_value_usd > prevVal) return `implied_value_usd rises at rank ${r.rank}`;
    prevVal = r.implied_value_usd;
    distinctVals.add(r.implied_value_usd);
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `invalid farm_steps count for ${r.slug}`;
    }
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `farm_step length ${len} out of [20, 600] for ${r.slug}`;
    }
  }
  if (distinctVals.size < 2) return 'all implied_value_usd values are identical';
  for (const wl of snapshot.watchlist) {
    if (!seen.has(wl)) return `missing watchlist slug ${wl}`;
  }
  return null;
}

export function serializeDataScript(radar: RadarPayload): string {
  const safeJson = JSON.stringify(radar).replace(/<\//g, '<\\/');
  return `window.__RADAR_DATA__ = ${safeJson};\n`;
}
