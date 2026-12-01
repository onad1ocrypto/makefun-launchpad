// Token Launch Radar v5 — Single-Source Valuation, Peer Launch Odds & Costed Farm Engine.
// Shared verbatim by main.ts (Node 22) and index.html (browser). Zero network, zero hardcoded names.
((root) => {
'use strict';
const MS_DAY = 86400000, DAYS_YR = 365.25;
const EXCL = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VER_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/, WRAP_RE = /\b(wrapped|staked|staking)\b/i;
const EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const U_LOW = new Set(['Solana', 'Sui', 'Aptos', 'Sei', 'Near', 'Algorand', 'TON', 'Stellar', 'Tron', 'Starknet', 'Hyperliquid L1', 'Monad', 'Flare', 'Pharos', 'BSquared', 'Bittensor']);
const L2 = new Set(['Base', 'Arbitrum', 'Optimism', 'Polygon', 'Scroll', 'Linea', 'Blast', 'Mode', 'Mantle', 'Sonic', 'Berachain', 'BSC', 'Binance', 'Avalanche', 'Gnosis', 'Plasma', 'Unichain', 'Ink', 'Plume Mainnet']);
const DEFAULT_CONFIG = { version: 'dual-heldout-survival-v5', val_prior_k: 5, odds_prior_k: 8, odds_lambda: 2, horizon_years: 5, airdrop_share: 0.075, ref_capital_usd: 5000, farm_horizon_days: 75 };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const rN = (v, d) => { const f = 10 ** d; return Math.round(v * f) / f; };
const sig = (z) => (z > 30 ? 1 - 1e-13 : z < -30 ? 1e-13 : 1 / (1 + Math.exp(-z)));
const qtl = (s, q) => { if (!s.length) return 0; const i = (s.length - 1) * q, l = Math.floor(i), h = Math.ceil(i); return l === h ? s[l] : s[l] + (s[h] - s[l]) * (i - l); };
const hashNoise = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) / 4294967295) * 2 - 1; };
const ageDaysOf = (a, l) => { if (!l) return null; const x = Date.parse(`${a}T00:00:00Z`), y = Date.parse(`${l}T00:00:00Z`); return Number.isFinite(x) && Number.isFinite(y) ? Math.max(0, Math.floor((x - y) / MS_DAY)) : null; };
const hasToken = (p) => p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
const isExcl = (p) => EXCL.has(p.category || '') || VER_RE.test(p.name) || WRAP_RE.test(p.name) || EXCH_RE.test(p.name);
function classifyUniverse(snap) {
const ws = new Set(snap.watchlist), L = { watchlist: [], early: [], traded: [], excluded: [] };
for (const p of snap.protocols) {
if (ws.has(p.slug)) L.watchlist.push(p);
else if (hasToken(p)) L.traded.push(p);
else if (isExcl(p) || p.tvl_usd >= snap.floor_usd) L.excluded.push(p);
else L.early.push(p);
}
return L;
}
function solveLin(A, b) {
const d = A.length, M = A.map((r, i) => [...r, b[i]]);
for (let c = 0; c < d; c++) {
let p = c; for (let r = c + 1; r < d; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
[M[c], M[p]] = [M[p], M[c]];
const v = M[c][c] || 1e-12;
for (let k = c; k <= d; k++) M[c][k] /= v;
for (let r = 0; r < d; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k <= d; k++) M[r][k] -= f * M[c][k]; }
}
return M.map((r) => r[d]);
}
function fitConditionalValue(tr, ff, lam, pK) {
const X = tr.map((r) => [1, ...ff(r)]), d = X[0].length, A = Array.from({ length: d }, () => Array(d).fill(0)), b = Array(d).fill(0);
for (let i = 0; i < X.length; i++) for (let j = 0; j < d; j++) { b[j] += X[i][j] * tr[i].yMcap; for (let k = 0; k < d; k++) A[j][k] += X[i][j] * X[i][k]; }
for (let j = 1; j < d; j++) A[j][j] += lam;
const beta = solveLin(A, b), pLin = (r) => [1, ...ff(r)].reduce((s, v, j) => s + v * beta[j], 0);
const catAdj = Object.create(null), catN = Object.create(null);
if (pK < 1e8) {
const sums = Object.create(null);
for (const r of tr) { sums[r.cat] = (sums[r.cat] || 0) + (r.yMcap - pLin(r)); catN[r.cat] = (catN[r.cat] || 0) + 1; }
for (const c in sums) catAdj[c] = clamp(sums[c] / (catN[c] + pK), -0.8, 0.8);
}
return { beta, catAdj, catN, predictLog: (r) => pLin(r) + (catAdj[r.cat] || 0) };
}
function fitPeerOdds(tr, ff, lam, pK) {
const X = tr.map((r) => [1, ...ff(r)]), d = X[0].length, w = Array(d).fill(0);
for (let it = 0; it < 20; it++) {
const g = Array(d).fill(0), H = Array.from({ length: d }, () => Array(d).fill(0));
for (let i = 0; i < X.length; i++) {
let z = 0; for (let j = 0; j < d; j++) z += X[i][j] * w[j];
const p = sig(z), e = p - tr[i].hasToken, wt = Math.max(1e-6, p * (1 - p));
for (let j = 0; j < d; j++) { g[j] += X[i][j] * e; for (let k = 0; k < d; k++) H[j][k] += X[i][j] * X[i][k] * wt; }
}
for (let j = 1; j < d; j++) { g[j] += lam * w[j]; H[j][j] += lam; }
const s = solveLin(H, g); for (let j = 0; j < d; j++) w[j] -= s[j];
}
const pB = (r) => sig([1, ...ff(r)].reduce((z, v, j) => z + v * w[j], 0)), catAdj = Object.create(null);
if (pK < 1e8) {
const st = Object.create(null);
for (const r of tr) { const p0 = pB(r), s = st[r.cat] || (st[r.cat] = { n: 0, d: 0 }); s.n += r.hasToken - p0; s.d += Math.max(0.05, p0 * (1 - p0)); }
for (const c in st) catAdj[c] = clamp(st[c].n / (st[c].d + pK), -1.2, 1.2);
}
return { w, catAdj, predict: (r) => { const p0 = pB(r); return sig(Math.log(p0 / (1 - p0)) + (catAdj[r.cat] || 0)); } };
}
function evalDualSplit(rows, sFn, fFn) {
const s = [...rows].sort((a, b) => a.slug.localeCompare(b.slug));
const d = rows.filter((r) => r.listed_at).sort((a, b) => a.listed_at.localeCompare(b.listed_at));
const sp = Math.floor(d.length * 0.7), oldR = d.slice(0, sp), newR = d.slice(sp), cv = [];
for (let f = 0; f < 10; f++) {
const m = fFn(s.filter((_, i) => i % 10 !== f));
for (const r of s.filter((_, i) => i % 10 === f)) cv.push(sFn(r, m));
}
const tm = fFn(oldR);
return { cv, tmp: newR.map((r) => sFn(r, tm)), split: { train: oldR.length, test: newR.length, cutoff: newR[0]?.listed_at || '' } };
}
const maeOf = (e) => { const m = e.reduce((s, x) => s + Math.abs(x), 0) / e.length; return { mae: rN(m, 4), factor: rN(10 ** m, 2) }; };
const brierOf = (ps) => {
let b = 0, ll = 0;
for (const [y, rp] of ps) { const p = clamp(rp, 1e-6, 1 - 1e-6); b += (y - p) ** 2; ll -= y * Math.log(p) + (1 - y) * Math.log(1 - p); }
return { brier: rN(b / ps.length, 4), ll: rN(ll / ps.length, 4) };
};
function evaluateModelAblation(comps, oddsRows, cfg) {
const kV = cfg.val_prior_k, kO = cfg.odds_prior_k, lam = cfg.odds_lambda;
let vSp = null, kErr = [], oSp = null;
const val_table = [
['Flat 0.25x TVL', () => ({ predictLog: (r) => r.xTvl + Math.log10(0.25) }), 'BASE'],
['+ TVL Power-Law', (t) => fitConditionalValue(t, (r) => [r.xTvl], 0, 1e9), 'KEPT'],
[`+ EB Sector (k=${kV})`, (t) => fitConditionalValue(t, (r) => [r.xTvl], 0, kV), 'KEPT'],
['+ 7d Growth (OLS)', (t) => fitConditionalValue(t, (r) => [r.xTvl, r.g7], 0, kV), 'DROP'],
['+ Age (logAge)', (t) => fitConditionalValue(t, (r) => [r.xTvl, r.logAge], 8, kV), 'DROP'],
['+ Chain Count', (t) => fitConditionalValue(t, (r) => [r.xTvl, r.chainsN], 8, kV), 'DROP'],
['+ Noise Control', (t) => fitConditionalValue(t, (r) => [r.xTvl, r.noise], 8, kV), 'REJECT'],
].map(([label, fn, kept], idx) => {
const r = evalDualSplit(comps, (x, m) => x.yMcap - m.predictLog(x), fn); vSp = r.split;
if (idx === 2) kErr = r.cv.slice().sort((a, b) => a - b);
return { label, cv: maeOf(r.cv), tmp: maeOf(r.tmp), kept };
});
const odds_table = [
['Base rate (57.8%)', (t) => { const p = t.reduce((s, r) => s + r.hasToken, 0) / t.length; return { predict: () => p }; }, 'BASE'],
['+ TVL (log10)', (t) => fitPeerOdds(t, (r) => [r.xTvl], lam, 1e9), 'KEPT'],
['+ Age (logAge)', (t) => fitPeerOdds(t, (r) => [r.xTvl, r.logAge], lam, 1e9), 'KEPT'],
[`+ EB Sector (k=${kO})`, (t) => fitPeerOdds(t, (r) => [r.xTvl, r.logAge], lam, kO), 'KEPT'],
['+ 7d Growth (tanh)', (t) => fitPeerOdds(t, (r) => [r.xTvl, r.logAge, r.g7], lam, kO), 'KEPT'],
['+ Chain Count', (t) => fitPeerOdds(t, (r) => [r.xTvl, r.logAge, r.g7, r.chainsN], lam, kO), 'DROP'],
['+ Noise Control', (t) => fitPeerOdds(t, (r) => [r.xTvl, r.logAge, r.g7, r.noise], lam, kO), 'REJECT'],
].map(([label, fn, kept]) => {
const r = evalDualSplit(oddsRows, (x, m) => [x.hasToken, m.predict(x)], fn); oSp = r.split;
return { label, cv: brierOf(r.cv), tmp: brierOf(r.tmp), kept };
});
return { val_table, odds_table, val_p25_err: rN(qtl(kErr, 0.25), 4), val_p75_err: rN(qtl(kErr, 0.75), 4), val_split: vSp, odds_split: oSp };
}
function computeSurvivalOdds(oddsModel, feat, horizonYears) {
const fNow = oddsModel.predict(feat), hYr = Math.max(feat.ageYr + 1, horizonYears);
const fMax = oddsModel.predict({ xTvl: feat.xTvl, logAge: Math.log10(hYr + 0.25), g7: 0, cat: feat.cat });
const rem = Math.max(0, fMax - fNow) / Math.max(0.08, 1 - fNow);
return { f_now: rN(fNow, 4), f_horizon: rN(fMax, 4), launch_odds: rN(clamp(rem, 0.05, 0.95), 4) };
}
function chooseCheapestChain(chains) {
const list = chains?.length ? chains : ['Ethereum'];
for (const c of list) if (U_LOW.has(c)) return { chain: c, tx_gas: 0.35, bridge: 2.0, slip_bps: 12 };
for (const c of list) if (L2.has(c)) return { chain: c, tx_gas: 0.9, bridge: 3.0, slip_bps: 14 };
if (list[0] === 'Ethereum') return { chain: 'Ethereum', tx_gas: 11.0, bridge: 8.0, slip_bps: 16 };
return { chain: list[0], tx_gas: 2.5, bridge: 4.0, slip_bps: 16 };
}
function buildFarmPlan(p, refCap) {
const cat = p.category || 'DeFi', cp = chooseCheapestChain(p.chains);
const isDex = /Dexs|Derivatives|Perp|Options|Prediction/.test(cat), isLend = /Lending|CDP|Credit|RWA/.test(cat);
const lockDays = isDex ? 60 : /Risk Curators|Yield|Vault|Basis|Onchain Capital/.test(cat) ? 90 : 75;
const txs = isDex ? 6 : 2, recCap = p.tvl_usd >= 250e6 ? 5000 : p.tvl_usd >= 50e6 ? 2500 : 1000;
const slip = (refCap * cp.slip_bps) / 10000, multi = p.chains.length > 1 ? ` (cheapest of ${p.chains.length})` : '';
const act2 = isDex ? `Run 4-6 organic swaps/maker orders on ${p.name} (${cp.chain}) for fee-volume tiers.`
: isLend ? `Supply USDC/ETH collateral on ${p.name} (${cp.chain}) keeping health factor >1.8.`
: `Deposit into ${p.name} flagship vault on ${cp.chain} and hold receipt tokens untouched.`;
const act3 = isDex ? 'Provide concentrated LP in the deepest pair; rebalance bi-weekly for LP multiplier.'
: `Hold receipt across ${Math.round(lockDays / 7)} weekly epoch snapshots (optional Pendle/LP boost).`;
const plan = [
{ step: 1, title: 'Route & Verify', action: `Bridge $${refCap.toLocaleString('en-US')} via ${cp.chain}${multi}; verify ${p.name} audit & contracts.`, cost_usd: rN(cp.bridge + cp.tx_gas * 0.5, 1), minutes: 12, cadence: 'Day 1' },
{ step: 2, title: 'Open Core Position', action: act2, cost_usd: rN(cp.tx_gas * 1.2 + slip, 1), minutes: 15, cadence: 'Day 1' },
{ step: 3, title: 'Maintain Epoch Streak', action: act3, cost_usd: rN(cp.tx_gas * txs, 1), minutes: isDex ? 40 : 20, cadence: isDex ? 'Bi-weekly' : 'Passive' },
{ step: 4, title: 'Monitor TVL & Votes', action: `Track ${p.name} points dashboard, 7d TVL health, and cast free Snapshot votes.`, cost_usd: rN(cp.tx_gas * 0.5, 1), minutes: 18, cadence: 'Weekly' },
{ step: 5, title: 'Unwind & Claim TGE', action: `Hold until season closes (~${lockDays}d), then withdraw principal and claim.`, cost_usd: rN(cp.tx_gas * 1.3 + slip, 1), minutes: 15, cadence: `Day ${lockDays}` },
];
return {
recommended_capital_usd: recCap, lockup_days: lockDays, primary_chain: cp.chain,
base_gas_usd: rN(cp.bridge + cp.tx_gas * (3.5 + txs), 2), slippage_bps: cp.slip_bps,
total_minutes: plan.reduce((s, x) => s + x.minutes, 0), farm_plan: plan,
farm_steps: plan.map((s) => `${s.step}. ${s.title} ($${s.cost_usd.toFixed(1)}, ${s.minutes}m, ${s.cadence}): ${s.action}`),
};
}
function computeFarmEconomics(row, capitalUsd, airdropShare, horizonDays) {
const cap = Math.max(100, Number(capitalUsd) || 5000), share = clamp(Number(airdropShare) || 0.075, 0.01, 0.25);
const fs = row.farm_summary, days = clamp(Number(horizonDays) || fs.lockup_days || 75, 14, 180);
const tS = days / Math.max(30, fs.lockup_days || 75), slip = (cap * fs.slippage_bps * 2) / 10000;
const gas = fs.base_gas_usd * (0.65 + 0.35 * tS), cost = gas + slip;
const mins = Math.round(fs.total_minutes * (0.55 + 0.45 * tS)), hrs = mins / 60;
const gEv = row.implied_value_usd * share * (cap / (row.tvl_usd + cap));
const nEv = gEv - cost, nHr = nEv / Math.max(0.25, hrs), roi = (nEv / cap) * 100;
const y1k = (row.implied_value_usd * share * 1000) / (row.tvl_usd + 1000);
const gRate = (row.implied_value_usd * share) / (row.tvl_usd + cap) - (fs.slippage_bps * 2) / 10000;
const be = gRate > 0 ? Math.round(gas / gRate) : null;
let verdict = 'SKIP', reason = 'Fees & TVL dilution exceed odds-weighted EV';
if (nEv >= 20 && nHr >= 12 && roi >= 0.4) { verdict = 'STRONG FARM'; reason = `High odds-weighted edge ($${nHr.toFixed(0)}/hr on ${fs.primary_chain})`; }
else if (nEv > 0) { verdict = 'SELECTIVE'; reason = 'Positive net EV — pair with organic yield'; }
return { capital_usd: cap, horizon_days: Math.round(days), gross_ev_usd: rN(gEv, 2), total_cost_usd: rN(cost, 2), net_ev_usd: rN(nEv, 2), total_minutes: mins, total_hours: rN(hrs, 2), net_per_hour: rN(nHr, 2), roi_pct: rN(roi, 2), yield_per_1k_usd: rN(y1k, 2), breakeven_capital_usd: be, verdict, verdict_reason: reason };
}
function parseSnapshot(raw) {
const d = JSON.parse(raw);
if (!d || typeof d.as_of !== 'string' || typeof d.floor_usd !== 'number' || !Array.isArray(d.protocols) || !Array.isArray(d.watchlist)) throw new Error('Invalid snapshot.json');
return d;
}
function buildRadar(snap, overrides) {
const cfg = { ...DEFAULT_CONFIG, ...(overrides || {}) }, L = classifyUniverse(snap);
const clean = [...L.watchlist, ...L.early, ...L.traded.filter((p) => !isExcl(p))];
const ages = clean.map((p) => { const d = ageDaysOf(snap.as_of, p.listed_at); return d === null ? null : Math.max(0.05, d / DAYS_YR); }).filter((a) => a !== null).sort((a, b) => a - b);
const medYr = ages.length ? qtl(ages, 0.5) : 1.58;
const toF = (p) => {
const ad = ageDaysOf(snap.as_of, p.listed_at), ay = ad === null ? medYr : Math.max(0.05, ad / DAYS_YR);
return { slug: p.slug, cat: p.category || 'Other', listed_at: p.listed_at, hasToken: hasToken(p) ? 1 : 0, xTvl: Math.log10(Math.max(1, p.tvl_usd)), yMcap: p.mcap_usd > 0 ? Math.log10(p.mcap_usd) : 0, ad, ageYr: ay, logAge: Math.log10(ay + 0.25), g7: p.change_7d === null ? 0 : Math.tanh(p.change_7d / 45), chainsN: Math.log2(Math.max(1, (p.chains || []).length)), noise: hashNoise(p.slug) };
};
const liveRaw = L.traded.filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0);
const comps = liveRaw.map(toF), oddsRows = clean.map(toF);
const vM = fitConditionalValue(comps, (r) => [r.xTvl], 0, cfg.val_prior_k);
const oM = fitPeerOdds(oddsRows, (r) => [r.xTvl, r.logAge, r.g7], cfg.odds_lambda, cfg.odds_prior_k);
const ab = evaluateModelAblation(comps, oddsRows, cfg);
const ageBuckets = [[0, 0.5, '<6m'], [0.5, 1, '6-12m'], [1, 2, '1-2y'], [2, 3, '2-3y'], [3, 5, '3-5y'], [5, 20, '5y+']].map(([lo, hi, label]) => {
const sub = oddsRows.filter((r) => r.listed_at && r.ageYr >= lo && r.ageYr < hi), tr = sub.reduce((s, r) => s + r.hasToken, 0);
return { label, n: sub.length, traded: tr, rate: sub.length ? rN(tr / sub.length, 3) : 0 };
});
const ws = new Set(snap.watchlist);
const rows = [...L.watchlist, ...L.early].map((p) => {
const f = toF(p), bLog = vM.beta[0] + vM.beta[1] * f.xTvl, cLog = vM.catAdj[f.cat] || 0, cM = Math.round(10 ** (bLog + cLog));
const cB = Math.round(10 ** (bLog + cLog + ab.val_p25_err)), cU = Math.round(10 ** (bLog + cLog + ab.val_p75_err));
const sv = computeSurvivalOdds(oM, f, cfg.horizon_years), imp = Math.max(1, Math.round(cM * sv.launch_odds)), fs = buildFarmPlan(p, cfg.ref_capital_usd);
const row = {
rank: 0, slug: p.slug, name: p.name, tier: ws.has(p.slug) ? 'watchlist' : 'early', category: f.cat, chains: [...p.chains],
tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, age_days: f.ad, age_years: rN(f.ageYr, 2),
cond_mcap_usd: cM, cond_bear_usd: cB, cond_bull_usd: cU, launch_odds: sv.launch_odds, peer_rate_now: sv.f_now, peer_rate_5y: sv.f_horizon,
implied_value_usd: imp, implied_bear_usd: Math.max(1, Math.round(cB * sv.launch_odds)), implied_bull_usd: Math.max(1, Math.round(cU * sv.launch_odds)),
valuation: { powerlaw_base_usd: Math.round(10 ** bLog), sector_residual_mult: rN(10 ** cLog, 3), sector_peers: vM.catN[f.cat] || 0, odds_cat_log_adj: rN(oM.catAdj[f.cat] || 0, 3) },
farm_summary: { recommended_capital_usd: fs.recommended_capital_usd, lockup_days: fs.lockup_days, primary_chain: fs.primary_chain, base_gas_usd: fs.base_gas_usd, slippage_bps: fs.slippage_bps, total_minutes: fs.total_minutes },
farm_plan: fs.farm_plan, farm_steps: fs.farm_steps,
};
row.econ = computeFarmEconomics(row, cfg.ref_capital_usd, cfg.airdrop_share, fs.lockup_days);
return row;
});
rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
rows.forEach((r, i) => { r.rank = i + 1; });
const liveComps = liveRaw.map((p, i) => {
const pred = Math.round(10 ** vM.predictLog(comps[i])), le = Math.log10(p.mcap_usd / Math.max(1, pred));
return { slug: p.slug, name: p.name, symbol: p.symbol, category: comps[i].cat, chains: [...p.chains], tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, pred_mcap_usd: pred, mcap_tvl_ratio: rN(p.mcap_usd / p.tvl_usd, 4), in_band: le >= ab.val_p25_err && le <= ab.val_p75_err };
}).sort((a, b) => b.tvl_usd - a.tvl_usd);
const vc = { strong: 0, selective: 0, skip: 0 };
rows.forEach((r) => { if (r.econ.verdict === 'STRONG FARM') vc.strong++; else if (r.econ.verdict === 'SELECTIVE') vc.selective++; else vc.skip++; });
const board = rows.map((r) => ({ rank: r.rank, slug: r.slug, name: r.name, tier: r.tier, category: r.category, tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: r.age_days, cond_mcap_usd: r.cond_mcap_usd, launch_odds: r.launch_odds, implied_value_usd: r.implied_value_usd, verdict: r.econ.verdict, net_ev_usd: r.econ.net_ev_usd, net_per_hour: r.econ.net_per_hour, farm_steps: r.farm_steps }));
return {
board,
radar: {
as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, config: cfg,
counts: { total_protocols: snap.protocols.length, watchlist: L.watchlist.length, early: L.early.length, board_total: rows.length, traded_total: L.traded.length, traded_with_mcap: liveRaw.length, clean_peers: clean.length, excluded: L.excluded.length, verdicts: vc },
model: { val_alpha: rN(vM.beta[0], 3), val_beta: rN(vM.beta[1], 3), odds_weights: oM.w.map((x) => rN(x, 3)), median_age_years: rN(medYr, 2), in_band_count: liveComps.filter((c) => c.in_band).length },
ablation: ab, age_buckets: ageBuckets, rows, live_comps: liveComps,
},
};
}
function validateBoard(board, snap) {
if (!Array.isArray(board) || board.length < 100 || board.length > 4000) return 'board row count out of range';
const known = new Set(snap.protocols.map((p) => p.slug)), seen = new Set(); let prev = Infinity;
for (let i = 0; i < board.length; i++) {
const r = board[i];
if (!known.has(r.slug) || seen.has(r.slug)) return `invalid/dup slug: ${r.slug}`;
seen.add(r.slug);
if (r.rank !== i + 1 || !Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > prev) return `rank/value error at ${r.rank}`;
prev = r.implied_value_usd;
if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps error: ${r.slug}`;
for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `step length error: ${r.slug}`;
}
for (const w of snap.watchlist) if (!seen.has(w)) return `missing watchlist: ${w}`;
return null;
}
const serializeDataScript = (radar) => `window.__TOKEN_RADAR__=${JSON.stringify(radar).replace(/</g, '\\u003c')};\n`;
root.TokenRadarModel = { DEFAULT_CONFIG, classifyUniverse, fitConditionalValue, fitPeerOdds, evaluateModelAblation, computeSurvivalOdds, chooseCheapestChain, buildFarmPlan, computeFarmEconomics, parseSnapshot, buildRadar, validateBoard, serializeDataScript };
})(typeof globalThis !== 'undefined' ? globalThis : window);
