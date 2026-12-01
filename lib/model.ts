// Empirical peer-calibrated token launch valuation model and farming playbook engine.
// Standard library only (Node 22 erasable TypeScript). Deterministic, zero hardcoded protocol names.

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
  ratio_floor: number;
  ratio_cap: number;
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
  version: 'log-empirical-bayes-v1',
  prior_weight: 5,
  ratio_floor: 0.03,
  ratio_cap: 1.5,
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

export interface CategoryCalibration {
  category: string;
  peer_count: number;
  raw_median: number;
  shrunk_multiple: number;
  p25: number;
  p75: number;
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
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_bear_usd: number;
  implied_bull_usd: number;
  est_yield_per_1k_usd: number;
  valuation: {
    peer_multiple: number;
    peer_count: number;
    peer_p25: number;
    peer_p75: number;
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
  change_7d: number | null;
  listed_at: string | null;
}

export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  config: ModelConfig;
  global_median_multiple: number;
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
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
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

export function calibrateCategoryMultiples(
  protocols: SnapshotProtocol[],
  cfg: ModelConfig,
): { globalMedian: number; globalP25: number; globalP75: number; byCategory: Record<string, CategoryCalibration>; liveComps: LiveCompRow[] } {
  const liveComps: LiveCompRow[] = [];
  const allRatios: number[] = [];
  const catBuckets = new Map<string, { ratios: number[]; comps: LiveCompRow[] }>();

  for (const p of protocols) {
    if (!hasRecordedToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const rawRatio = p.mcap_usd / p.tvl_usd;
    const winsorized = clamp(rawRatio, cfg.ratio_floor, cfg.ratio_cap);
    const cat = p.category ?? 'Other';
    const row: LiveCompRow = {
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: cat,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: roundTo(rawRatio, 3),
      change_7d: p.change_7d,
      listed_at: p.listed_at,
    };
    liveComps.push(row);
    allRatios.push(winsorized);
    let bucket = catBuckets.get(cat);
    if (!bucket) {
      bucket = { ratios: [], comps: [] };
      catBuckets.set(cat, bucket);
    }
    bucket.ratios.push(winsorized);
    bucket.comps.push(row);
  }

  allRatios.sort((a, b) => a - b);
  const globalMedian = allRatios.length > 0 ? quantile(allRatios, 0.5) : 0.22;
  const globalP25 = allRatios.length > 0 ? quantile(allRatios, 0.25) : 0.08;
  const globalP75 = allRatios.length > 0 ? quantile(allRatios, 0.75) : 0.65;

  liveComps.sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));

  const logShrink = (catVal: number, globalVal: number, n: number): number =>
    Math.exp((n * Math.log(Math.max(catVal, 1e-4)) + cfg.prior_weight * Math.log(Math.max(globalVal, 1e-4))) / (n + cfg.prior_weight));

  const byCategory: Record<string, CategoryCalibration> = {};
  for (const [cat, bucket] of [...catBuckets.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const sorted = [...bucket.ratios].sort((a, b) => a - b);
    const n = sorted.length;
    const rawMed = quantile(sorted, 0.5);
    const shrunk = logShrink(rawMed, globalMedian, n);
    const shrunkP25 = logShrink(quantile(sorted, 0.25), globalP25, n);
    const shrunkP75 = logShrink(quantile(sorted, 0.75), globalP75, n);
    const topComps = [...bucket.comps]
      .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((c) => ({
        slug: c.slug,
        name: c.name,
        symbol: c.symbol,
        tvl_usd: c.tvl_usd,
        mcap_usd: c.mcap_usd,
        ratio: c.mcap_tvl_ratio,
      }));
    byCategory[cat] = {
      category: cat,
      peer_count: n,
      raw_median: roundTo(rawMed, 3),
      shrunk_multiple: roundTo(shrunk, 4),
      p25: roundTo(shrunkP25, 4),
      p75: roundTo(shrunkP75, 4),
      top_comps: topComps,
    };
  }

  return {
    globalMedian: roundTo(globalMedian, 4),
    globalP25: roundTo(globalP25, 4),
    globalP75: roundTo(globalP75, 4),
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
        depositAction: (name, chain, size) =>
          `Deposit ${size} in USDC or blue-chip collateral into ${name}'s primary curated vault on ${chain} to accrue curator and underlying-market points.`,
        activeTitle: 'Rotate and compound across vaults',
        activeAction: (name, chain) =>
          `Split allocation across 2 curated ${name} vaults on ${chain}, claim accrued rewards bi-weekly, and rebalance if cap utilization shifts.`,
        cadence: 'Bi-weekly (10m)',
        setupTime: '15-20m',
        setupMinutes: 18,
        weeklyMinutes: 5,
        slippageBps: 8,
      };
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
      return {
        depositTitle: 'Supply collateral and open conservative borrow',
        depositAction: (name, chain, size) =>
          `Supply ${size} of ETH, BTC, or stablecoins on ${name} (${chain}) and borrow 30%-40% LTV in a correlated asset to capture both supply and borrow multipliers.`,
        activeTitle: 'Maintain health factor and repay cycle',
        activeAction: (name, chain) =>
          `Check LTV health factor (>1.8) weekly on ${name} (${chain}), execute one partial repay/re-borrow cycle per month to log active borrower history.`,
        cadence: 'Weekly (5m)',
        setupTime: '15-25m',
        setupMinutes: 20,
        weeklyMinutes: 5,
        slippageBps: 10,
      };
    case 'Dexs':
    case 'Liquidity Manager':
      return {
        depositTitle: 'Provide concentrated liquidity and log swaps',
        depositAction: (name, chain, size) =>
          `Execute 3-5 organic spot swaps ($50-$200 each) on ${name} (${chain}), then deploy ${size} into a tight blue-chip or stable LP range.`,
        activeTitle: 'Generate weekly swap volume and rebalance LP',
        activeAction: (name, chain) =>
          `Run 2-3 swaps weekly on ${name} (${chain}) across distinct days and tighten LP range whenever price exits range to keep fee-earning uptime above 80%.`,
        cadence: 'Weekly (15m)',
        setupTime: '20m',
        setupMinutes: 20,
        weeklyMinutes: 15,
        slippageBps: 25,
      };
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return {
        depositTitle: 'Deposit margin and open delta-neutral trades',
        depositAction: (name, chain, size) =>
          `Deposit ${size} margin into ${name} on ${chain} and open low-leverage (1.5x-2x) or hedged perpetual positions to build maker volume and open-interest hours.`,
        activeTitle: 'Sustain weekly volume and funding capture',
        activeAction: (name, chain) =>
          `Place limit (maker) orders on ${name} (${chain}) across 3+ days per week to minimize taker fees while maintaining steady open interest.`,
        cadence: '2-3x/wk (20m)',
        setupTime: '20-30m',
        setupMinutes: 25,
        weeklyMinutes: 20,
        slippageBps: 30,
      };
    case 'RWA':
    case 'CeDeFi':
    case 'OTC Marketplace':
      return {
        depositTitle: 'Mint or subscribe to yield-bearing RWA',
        depositAction: (name, chain, size) =>
          `Complete any required wallet verification and allocate ${size} in USDC into ${name}'s yield-bearing RWA token or treasury vault on ${chain}.`,
        activeTitle: 'Hold through epochs and use in DeFi',
        activeAction: (name, chain) =>
          `Hold ${name}'s receipt token on ${chain} for at least 60-90 days across full yield epochs, and pair it in a supported DeFi pool if eligible for boosted points.`,
        cadence: 'Monthly (10m)',
        setupTime: '20-35m',
        setupMinutes: 25,
        weeklyMinutes: 3,
        slippageBps: 10,
      };
    case 'Basis Trading':
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
      return {
        depositTitle: 'Mint yield strategy token and stake',
        depositAction: (name, chain, size) =>
          `Deposit ${size} in stablecoins or ETH into ${name}'s flagship basis/yield vault on ${chain} and stake the receipt token for full epoch weighting.`,
        activeTitle: 'Compound epochs and diversify tenor',
        activeAction: (name, chain) =>
          `Maintain uninterrupted stake on ${name} (${chain}) across 4+ consecutive weekly epochs; roll matured tranches rather than withdrawing mid-epoch.`,
        cadence: 'Bi-weekly (10m)',
        setupTime: '15m',
        setupMinutes: 15,
        weeklyMinutes: 5,
        slippageBps: 12,
      };
    case 'CDP':
    case 'CDP Manager':
    case 'Stablecoin Wrapper':
    case 'Dual-Token Stablecoin':
      return {
        depositTitle: 'Mint native stablecoin via collateral vault',
        depositAction: (name, chain, size) =>
          `Lock ${size} in blue-chip collateral on ${name} (${chain}) to mint its native stablecoin at a safe 180%-220% collateral ratio.`,
        activeTitle: 'Deploy minted stablecoin into stability pool',
        activeAction: (name, chain) =>
          `Stake minted stablecoins in ${name}'s stability or LP pool on ${chain} and monitor collateral ratio weekly to prevent liquidation fees.`,
        cadence: 'Weekly (10m)',
        setupTime: '20m',
        setupMinutes: 20,
        weeklyMinutes: 10,
        slippageBps: 15,
      };
    case 'Restaking':
    case 'Staking Pool':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return {
        depositTitle: 'Stake base asset and delegate to operator',
        depositAction: (name, chain, size) =>
          `Deposit ${size} of native gas or BTC collateral into ${name} on ${chain} and delegate to an active validator/operator with >99% uptime.`,
        activeTitle: 'Maintain uninterrupted staking lock',
        activeAction: (name, chain) =>
          `Keep ${name} stake active on ${chain} through full unbonding epochs (30-90 days) and claim or restake periodic staking rewards.`,
        cadence: 'Monthly (10m)',
        setupTime: '15-25m',
        setupMinutes: 20,
        weeklyMinutes: 3,
        slippageBps: 5,
      };
    case 'Prediction Market':
      return {
        depositTitle: 'Fund account and trade liquid markets',
        depositAction: (name, chain, size) =>
          `Deposit ${size} USDC on ${name} (${chain}) and place limit orders across 5+ high-liquidity markets to earn maker liquidity and volume credit.`,
        activeTitle: 'Maintain weekly settled market diversity',
        activeAction: (name, chain) =>
          `Trade across 3+ distinct categories weekly on ${name} (${chain}), holding selected positions through settlement to build real PnL and volume history.`,
        cadence: 'Weekly (20m)',
        setupTime: '15m',
        setupMinutes: 15,
        weeklyMinutes: 20,
        slippageBps: 40,
      };
    case 'Chain':
    case 'Payments':
    case 'Cross Chain Bridge':
      return {
        depositTitle: 'Bridge funds and seed native activity',
        depositAction: (name, chain, size) =>
          `Bridge ${size} onto ${name} (${chain}) via the canonical route and run 3-5 native transfers or liquidity channel opens to register an active address.`,
        activeTitle: 'Sustain multi-week native transactions',
        activeAction: (name, chain) =>
          `Execute 2-4 distinct on-chain interactions per week on ${name} (${chain}) across different apps or channels for 6+ consecutive weeks.`,
        cadence: 'Weekly (10m)',
        setupTime: '15-25m',
        setupMinutes: 20,
        weeklyMinutes: 10,
        slippageBps: 15,
      };
    case 'Insurance':
    case 'Governance Incentives':
    case 'Indexes':
    case 'Crypto Card Issuer':
    default:
      return {
        depositTitle: 'Seed core protocol position',
        depositAction: (name, chain, size) =>
          `Deposit ${size} into ${name}'s primary pool or product on ${chain} to qualify for ongoing early-user points and fee rebates.`,
        activeTitle: 'Sustain recurring on-chain usage',
        activeAction: (name, chain) =>
          `Log at least 2 active transactions per month on ${name} (${chain}) and claim or compound incentives to maintain active-user eligibility.`,
        cadence: 'Bi-weekly (10m)',
        setupTime: '15-20m',
        setupMinutes: 18,
        weeklyMinutes: 5,
        slippageBps: 12,
      };
  }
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
    cost: `${profile.gasPerTx} (0.05%-0.30% slippage/fee)`,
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

  const multiChainDetail = secondaryChain
    ? `Mirror 20%-30% of your ${p.name} activity onto ${secondaryChain} (2nd deployment chain) to qualify for cross-chain multipliers across its ${p.chains.length} chains.`
    : `Keep ${p.name} position active on ${primary} across at least 6 distinct weekly snapshot intervals rather than single-block farming to clear anti-sybil duration filters.`;

  const step4: FarmStepDetail = {
    step: 4,
    title: secondaryChain ? 'Add cross-chain footprint' : 'Build multi-week duration',
    action: multiChainDetail,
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
    cost: '$0 monitoring (exit gas ' + profile.gasPerTx + ')',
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
  const calibrated = calibrateCategoryMultiples(snapshot.protocols, cfg);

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
    const catCal = calibrated.byCategory[category];
    const peerMult = catCal ? catCal.shrunk_multiple : calibrated.globalMedian;
    const peerP25 = catCal ? catCal.p25 : calibrated.globalP25;
    const peerP75 = catCal ? catCal.p75 : calibrated.globalP75;
    const peerCount = catCal ? catCal.peer_count : 0;

    const ageDays = computeAgeDays(snapshot.as_of, p.listed_at);
    const usedAge = ageDays ?? medianAgeDays;

    const clampedGrowth = clamp(p.change_7d ?? 0, cfg.growth_floor, cfg.growth_cap);
    const growthMult = 1 + cfg.growth_weight * Math.tanh(clampedGrowth / cfg.growth_scale);

    const ageRatio = Math.log(1 + Math.min(usedAge, cfg.maturity_max_days)) / Math.log(1 + cfg.maturity_max_days);
    const maturityMult = cfg.maturity_floor + cfg.maturity_span * ageRatio;

    const extraChains = Math.min(Math.max(p.chains.length - 1, 0), cfg.chain_bonus_max_extra);
    const chainMult = 1 + cfg.chain_bonus_per_extra * extraChains;

    const factor = growthMult * maturityMult * chainMult;
    const implied = Math.max(1, Math.round(p.tvl_usd * peerMult * factor));
    const impliedBear = Math.max(1, Math.round(p.tvl_usd * peerP25 * factor));
    const impliedBull = Math.max(1, Math.round(p.tvl_usd * peerP75 * factor));
    const estYieldPer1k = p.tvl_usd > 0 ? roundTo((implied * cfg.airdrop_share * 1000) / p.tvl_usd, 2) : 0;

    const farm = generateFarmPlan(p, ageDays);

    return {
      slug: p.slug,
      name: p.name,
      tier,
      category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays,
      implied_value_usd: implied,
      implied_bear_usd: impliedBear,
      implied_bull_usd: impliedBull,
      est_yield_per_1k_usd: estYieldPer1k,
      valuation: {
        peer_multiple: roundTo(peerMult, 4),
        peer_count: peerCount,
        peer_p25: roundTo(peerP25, 4),
        peer_p75: roundTo(peerP75, 4),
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
    global_median_multiple: calibrated.globalMedian,
    median_pretoken_age_days: medianAgeDays,
    counts: {
      total_protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      early: board.length - snapshot.watchlist.length,
      board_total: board.length,
      live_total: liveTotal,
      live_with_mcap: calibrated.liveComps.length,
      excluded_wrapped_cex: excludedWrappedCex,
    },
    categories: calibrated.byCategory,
    rows: board,
    live_comps: calibrated.liveComps,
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
