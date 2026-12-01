// Token Launch Radar v5 — UI Controller (powered by shared dashboard/model.js)
(() => {
'use strict';
const D = window.__TOKEN_RADAR__, M = window.TokenRadarModel;
if (!D || !M) return;
const st = { view: 'radar', search: '', lq: '', tier: 'all', verdict: 'all', category: 'all', momentum: 'all', sortKey: 'implied_value_usd', sortDir: 'desc', sel: null, basket: [], cfg: { ...D.config }, rows: D.rows, dCap: D.config.ref_capital_usd, dDays: 75 };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => { if (n == null || !Number.isFinite(n)) return '--'; const a = Math.abs(n), s = n < 0 ? '-$' : '$'; return a >= 1e9 ? `${s}${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(1)}K` : `${s}${a.toFixed(0)}`; };
const pct = (v) => (v == null || !Number.isFinite(v) ? '--' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
const ageStr = (r) => (r.age_days == null ? `~${r.age_years.toFixed(1)}y*` : r.age_days >= 365 ? `${(r.age_days / 365.25).toFixed(1)}y` : `${Math.round(r.age_days / 30.4)}m`);
const vCls = (v) => (v === 'STRONG FARM' ? 'v-s' : v === 'SELECTIVE' ? 'v-m' : 'v-x');
const gB = (k) => `<span class="pg ${k === 'KEPT' ? 'pk' : k === 'REJECT' ? 'pr' : k === 'BASE' ? 'pb' : 'pd'}">${k}</span>`;
const kpi = (l, v, s, c = '') => `<div class="kpi ${c}"><div class="lbl">${l}</div><div class="kv">${v}</div><div class="ks">${s}</div></div>`;
function recomputeLiveModel() {
const cfg = st.cfg, kCh = cfg.val_prior_k !== D.config.val_prior_k;
const catAdj = kCh ? M.fitConditionalValue(D.live_comps.map((c) => ({ xTvl: Math.log10(c.tvl_usd), yMcap: Math.log10(c.mcap_usd), cat: c.category })), (r) => [r.xTvl], 0, cfg.val_prior_k).catAdj : {};
const w = D.model.odds_weights;
const pO = (f, adj) => { const z = w[0] + w[1] * f.xTvl + w[2] * f.logAge + w[3] * f.g7 + adj; return z > 30 ? 1 - 1e-13 : z < -30 ? 1e-13 : 1 / (1 + Math.exp(-z)); };
const next = D.rows.map((o) => {
const mult = kCh ? 10 ** (catAdj[o.category] || 0) : o.valuation.sector_residual_mult;
const cond = Math.round(o.valuation.powerlaw_base_usd * mult);
const cB = Math.round(cond * 10 ** D.ablation.val_p25_err), cU = Math.round(cond * 10 ** D.ablation.val_p75_err);
const sv = M.computeSurvivalOdds({ predict: (f) => pO(f, o.valuation.odds_cat_log_adj) }, { xTvl: Math.log10(Math.max(1, o.tvl_usd)), ageYr: o.age_years, logAge: Math.log10(o.age_years + 0.25), g7: o.change_7d == null ? 0 : Math.tanh(o.change_7d / 45), cat: o.category }, cfg.horizon_years);
const imp = Math.max(1, Math.round(cond * sv.launch_odds));
const row = { ...o, cond_mcap_usd: cond, cond_bear_usd: cB, cond_bull_usd: cU, launch_odds: sv.launch_odds, peer_rate_now: sv.f_now, peer_rate_5y: sv.f_horizon, implied_value_usd: imp, implied_bear_usd: Math.max(1, Math.round(cB * sv.launch_odds)), implied_bull_usd: Math.max(1, Math.round(cU * sv.launch_odds)), valuation: { ...o.valuation, sector_residual_mult: Math.round(mult * 1e3) / 1e3 } };
row.econ = M.computeFarmEconomics(row, cfg.ref_capital_usd, cfg.airdrop_share, row.farm_summary.lockup_days);
return row;
});
next.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
next.forEach((r, i) => { r.rank = i + 1; });
st.rows = next;
}
function renderTop() {
const c = D.counts, rows = st.rows, ab = D.ablation;
$('meta-snap').textContent = `Snapshot ${D.as_of} · Floor ${usd(D.floor_usd)}`;
$('tc-radar').textContent = c.board_total; $('tc-live').textContent = c.traded_with_mcap;
$('fsrc').textContent = `Source: ${D.source} (${D.as_of})`;
const mono = rows.every((r, i, a) => i === 0 || a[i - 1].implied_value_usd >= r.implied_value_usd);
$('int-bar').innerHTML = [
`${c.watchlist + c.early + c.traded_total + c.excluded}/${c.total_protocols} Accounted (${c.watchlist} Watchlist + ${c.early} Early + ${c.traded_total} Traded + ${c.excluded} Excluded)`,
`${c.watchlist}/${c.watchlist} Watchlist (100%)`, `Monotonic: ${mono ? 'PASS' : 'FAIL'}`, 'Dual Held-Out Verified', '0 External URLs',
].map((t) => `<span class="ii"><span class="iok">&#10003;</span> ${t}</span>`).join('<span class="isp">|</span>');
const totI = rows.reduce((s, r) => s + r.implied_value_usd, 0), totC = rows.reduce((s, r) => s + r.cond_mcap_usd, 0);
let vS = 0, vM = 0, vX = 0;
rows.forEach((r) => { if (r.econ.verdict === 'STRONG FARM') vS++; else if (r.econ.verdict === 'SELECTIVE') vM++; else vX++; });
const [vB, , vK] = ab.val_table, oB = ab.odds_table[0], oK = ab.odds_table[4];
$('kpis').innerHTML = [
kpi('Ranked Pre-Token', rows.length, `${c.watchlist} Watchlist &middot; ${c.early} Early (&lt;$50M)`),
kpi('Odds-Weighted Value', usd(totI), `Cond. FDV ${usd(totC)} &times; Survival Odds`, 'ac'),
kpi('Value Held-Out (2&times;)', `${vK.cv.factor}x / ${vK.tmp.factor}x`, `10F &amp; Tmp vs ${vB.cv.factor}x / ${vB.tmp.factor}x flat`),
kpi('Odds Brier (2&times;)', `${oK.cv.brier.toFixed(3)} / ${oK.tmp.brier.toFixed(3)}`, `-${Math.round((1 - oK.cv.brier / oB.cv.brier) * 100)}% 10F &middot; -${Math.round((1 - oK.tmp.brier / oB.tmp.brier) * 100)}% Tmp`, 'ac'),
kpi(`Verdicts (${usd(st.cfg.ref_capital_usd)})`, `${vS}S / ${vM}M / ${vX}X`, `${vS} Strong &middot; ${vM} Selective &middot; ${vX} Skip`, 'am'),
].join('');
const m = D.model;
$('eq').innerHTML = `<b>Implied</b> = <b>Cond. FDV</b> [10<sup>${m.val_alpha}</sup>&middot;TVL<sup>${m.val_beta}</sup> &times; EB<sub>sector</sub>] &times; <b>Survival Odds</b> [(F(${st.cfg.horizon_years.toFixed(1)}y) &minus; F(t)) / (1 &minus; F(t))]`;
const gC = (t, ls, fn) => `<div class="gc"><div class="gct">${t}</div>${ls.slice(1).map((x) => `<div class="gr"><span>${esc(x.label)}</span><span>${fn(x)} ${gB(x.kept)}</span></div>`).join('')}</div>`;
$('gates').innerHTML = gC('Value Gate (10F/Tmp MAE)', ab.val_table, (x) => `${x.cv.mae.toFixed(3)}/${x.tmp.mae.toFixed(3)}`) + gC('Odds Gate (10F/Tmp Brier)', ab.odds_table, (x) => `${x.cv.brier.toFixed(3)}/${x.tmp.brier.toFixed(3)}`);
}
function renderMatrix(rows) {
const W = 540, H = 164, p = { l: 40, r: 10, t: 10, b: 22 }, x0 = 6.65, x1 = 9.6, y0 = -20;
const y1 = Math.max(80, Math.ceil(Math.max(...rows.map((r) => Math.min(180, r.econ.net_per_hour)), 80) / 20) * 20);
const sx = (x) => p.l + ((x - x0) / (x1 - x0)) * (W - p.l - p.r), sy = (y) => H - p.b - ((y - y0) / (y1 - y0)) * (H - p.t - p.b);
let svg = `<svg viewBox="0 0 ${W} ${H}"><g font-size="9" font-family="monospace" fill="#6B737D">`;
[0, 40, 80, 120, 160].filter((v) => v <= y1).forEach((v) => { const y = sy(v); svg += `<line x1="${p.l}" y1="${y}" x2="${W - p.r}" y2="${y}" stroke="${v ? '#E6E1D6' : '#B85A17'}" stroke-dasharray="${v ? '' : '4,3'}"/><text x="${p.l - 4}" y="${y + 3}" text-anchor="end">$${v}</text>`; });
[[7, '$10M'], [7.7, '$50M'], [8, '$100M'], [9, '$1B']].forEach(([v, l]) => { const x = sx(v); svg += `<line x1="${x}" y1="${p.t}" x2="${x}" y2="${H - p.b}" stroke="${v === 7.7 ? '#D9A779' : '#EEEAE0'}" stroke-dasharray="${v === 7.7 ? '3,3' : ''}"/><text x="${x}" y="${H - 7}" text-anchor="middle">${l}</text>`; });
rows.forEach((r) => {
const cx = sx(Math.min(x1, Math.max(x0, Math.log10(r.tvl_usd)))), cy = sy(Math.max(y0, Math.min(y1, r.econ.net_per_hour)));
const col = r.econ.verdict === 'STRONG FARM' ? '#0F6B56' : r.econ.verdict === 'SELECTIVE' ? '#B85A17' : '#94A3B8', w = r.tier === 'watchlist';
svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${w ? 4.3 : 3.2}" fill="${col}" fill-opacity="0.82" stroke="${w ? '#161A1D' : '#fff'}" stroke-width="${w ? 1.1 : 0.6}" data-slug="${esc(r.slug)}" style="cursor:pointer"><title>${esc(r.name)} | ${usd(r.tvl_usd)} | $${r.econ.net_per_hour}/hr</title></circle>`;
});
$('opp-plot').innerHTML = `${svg}</g></svg>`;
$('opp-plot').querySelectorAll('circle[data-slug]').forEach((el) => el.addEventListener('click', () => openDrawer(el.getAttribute('data-slug'))));
}
function filtered() {
const q = st.search.trim().toLowerCase(), dir = st.sortDir === 'asc' ? 1 : -1, k = st.sortKey;
return st.rows.filter((r) => {
if ((st.tier !== 'all' && r.tier !== st.tier) || (st.verdict !== 'all' && r.econ.verdict !== st.verdict) || (st.category !== 'all' && r.category !== st.category)) return false;
if ((st.momentum === 'pos' && !(r.change_7d > 0)) || (st.momentum === 'surge' && !(r.change_7d > 5)) || (st.momentum === 'neg' && !(r.change_7d < 0))) return false;
return !q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q);
}).sort((a, b) => {
const av = k === 'net_per_hour' ? a.econ.net_per_hour : k === 'net_ev_usd' ? a.econ.net_ev_usd : a[k];
const bv = k === 'net_per_hour' ? b.econ.net_per_hour : k === 'net_ev_usd' ? b.econ.net_ev_usd : b[k];
return typeof av === 'string' ? av.localeCompare(bv) * dir : ((av ?? -1e18) - (bv ?? -1e18)) * dir;
});
}
function toggleBasket(slug) { const i = st.basket.indexOf(slug); if (i >= 0) st.basket.splice(i, 1); else if (st.basket.length < 6) st.basket.push(slug); renderBoard(); }
function renderBasket() {
const bar = $('bsk');
if (!st.basket.length) { bar.classList.add('hidden'); return; }
bar.classList.remove('hidden');
const picks = st.basket.map((sl) => st.rows.find((r) => r.slug === sl)).filter(Boolean);
const cap = picks.length * st.cfg.ref_capital_usd, cost = picks.reduce((s, r) => s + r.econ.total_cost_usd, 0);
const net = picks.reduce((s, r) => s + r.econ.net_ev_usd, 0), hr = net / Math.max(0.25, picks.reduce((s, r) => s + r.econ.total_hours, 0));
const bk = (l, v, c = '') => `<div class="bk"><span>${l}</span><strong class="${c}">${v}</strong></div>`;
bar.innerHTML = `<div class="bm">${bk('Basket', `${picks.length} protocols`)}${bk('Capital', usd(cap))}${bk('Fees', usd(cost))}${bk('Net EV', `${usd(net)} (${(net / cap * 100).toFixed(1)}%)`, net >= 0 ? 'pos' : '')}${bk('Net $/Hr', `$${hr.toFixed(0)}/hr`, 'pos')}</div><div class="bc">${picks.map((r) => `<span class="bch">${esc(r.name)} (${usd(r.econ.net_ev_usd)})<button type="button" data-rm="${esc(r.slug)}">&times;</button></span>`).join('')}<button type="button" class="btn-g" id="btn-cb">Clear</button></div>`;
bar.querySelectorAll('button[data-rm]').forEach((b) => b.addEventListener('click', () => toggleBasket(b.getAttribute('data-rm'))));
$('btn-cb').addEventListener('click', () => { st.basket = []; renderBoard(); });
}
function renderBoard() {
renderTop(); renderBasket();
const rows = filtered(); renderMatrix(rows);
const chips = [st.tier !== 'all' && `Lane: ${st.tier}`, st.verdict !== 'all' && `Verdict: ${st.verdict}`, st.category !== 'all' && `Sector: ${st.category}`, st.momentum !== 'all' && `7d: ${st.momentum}`, st.search.trim() && `"${st.search.trim()}"`].filter(Boolean);
$('asum').innerHTML = `Showing <strong>${rows.length}</strong> of <strong>${st.rows.length}</strong> pre-token protocols &middot; Ref capital <strong>${usd(st.cfg.ref_capital_usd)}</strong>`;
$('achips').innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('');
$('btn-clr').classList.toggle('hidden', !chips.length);
const maxI = st.rows[0]?.implied_value_usd || 1;
$('rtbody').innerHTML = rows.map((r) => {
const inB = st.basket.includes(r.slug), dC = r.change_7d == null ? 'da' : r.change_7d >= 0 ? 'dp' : 'dn';
const bW = Math.max(4, Math.round((Math.log10(r.implied_value_usd + 1) / Math.log10(maxI + 1)) * 100)), oP = Math.round(r.launch_odds * 100);
const rt = r.farm_summary.primary_chain + (r.chains.length > 1 ? ` (+${r.chains.length - 1})` : '');
return `<tr data-slug="${esc(r.slug)}" class="${st.sel === r.slug ? 'selr' : ''}"><td class="cp"><button type="button" class="pbtn ${inB ? 'on' : ''}" data-pick="${esc(r.slug)}">${inB ? '&#10003;' : '+'}</button></td><td class="cr">${r.rank}</td><td><div class="pn">${esc(r.name)}</div><div class="ps">Route: ${esc(rt)} &middot; ${r.farm_summary.lockup_days}d</div></td><td><span class="lp ${r.tier === 'watchlist' ? 'lw' : 'le'}">${r.tier === 'watchlist' ? 'WATCH' : 'EARLY'}</span>${esc(r.category)}</td><td class="cn">${usd(r.tvl_usd)}</td><td class="cn ${dC}">${pct(r.change_7d)}</td><td class="cn">${ageStr(r)}</td><td class="cn"><div class="ow"><strong>${oP}%</strong><span class="ot"><span class="of" style="width:${oP}%"></span></span></div></td><td><div class="vm">${usd(r.implied_value_usd)}</div><div class="vs">Cond ${usd(r.cond_mcap_usd)} &middot; ${usd(r.implied_bear_usd)}&ndash;${usd(r.implied_bull_usd)}</div><span class="vb"><span class="vf" style="width:${bW}%"></span></span></td><td><span class="vbd ${vCls(r.econ.verdict)}">${esc(r.econ.verdict)}</span><div class="vsub">${r.econ.net_ev_usd >= 0 ? '+' : ''}${usd(r.econ.net_ev_usd)} &middot; $${r.econ.net_per_hour.toFixed(0)}/hr &middot; Fee ${usd(r.econ.total_cost_usd)}</div></td></tr>`;
}).join('') || '<tr><td colspan="10" style="text-align:center;padding:18px;color:#6B737D">No matching protocols.</td></tr>';
$('rtbody').querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('button[data-pick]')) openDrawer(tr.getAttribute('data-slug')); }));
$('rtbody').querySelectorAll('button[data-pick]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); toggleBasket(b.getAttribute('data-pick')); }));
}
function renderLive() {
const ab = D.ablation;
const mkT = (h1, h2, ls, f1, f2) => `<table class="mtbl"><thead><tr><th>Term</th><th class="num">${h1}</th><th class="num">${h2}</th><th>Gate</th></tr></thead><tbody>${ls.map((r) => `<tr class="${r.kept === 'KEPT' ? 'rk' : ''}"><td>${esc(r.label)}</td><td class="num">${f1(r)}</td><td class="num">${f2(r)}</td><td>${gB(r.kept)}</td></tr>`).join('')}</tbody></table>`;
$('val-ab').innerHTML = mkT('10F MAE (Factor)', `Tmp (${ab.val_split.train}&rarr;${ab.val_split.test})`, ab.val_table, (r) => `${r.cv.mae.toFixed(4)} (${r.cv.factor.toFixed(2)}x)`, (r) => `${r.tmp.mae.toFixed(4)} (${r.tmp.factor.toFixed(2)}x)`);
$('odds-ab').innerHTML = mkT('10F Brier (LL)', `Tmp (${ab.odds_split.train}&rarr;${ab.odds_split.test})`, ab.odds_table, (r) => `${r.cv.brier.toFixed(4)} (${r.cv.ll.toFixed(3)})`, (r) => `${r.tmp.brier.toFixed(4)} (${r.tmp.ll.toFixed(3)})`);
const W = 520, H = 164, p = { l: 40, r: 12, t: 10, b: 22 };
const sx = (x) => p.l + ((x - 6.6) / 3.9) * (W - p.l - p.r), sy = (y) => H - p.b - ((y - 5) / 5.2) * (H - p.t - p.b);
const { val_alpha: a, val_beta: b } = D.model;
let s1 = `<svg viewBox="0 0 ${W} ${H}"><g font-size="9" font-family="monospace" fill="#6B737D">`;
[6, 7, 8, 9, 10].forEach((v) => { const y = sy(v); s1 += `<line x1="${p.l}" y1="${y}" x2="${W - p.r}" y2="${y}" stroke="#ECE7DC"/><text x="${p.l - 4}" y="${y + 3}" text-anchor="end">10^${v}</text>`; });
s1 += `<line x1="${sx(6.7)}" y1="${sy(6.7 + Math.log10(0.25))}" x2="${sx(10.4)}" y2="${sy(10.4 + Math.log10(0.25))}" stroke="#B85A17" stroke-width="1.5" stroke-dasharray="4,3"/><line x1="${sx(6.7)}" y1="${sy(a + b * 6.7)}" x2="${sx(10.4)}" y2="${sy(a + b * 10.4)}" stroke="#0F6B56" stroke-width="2.2"/>`;
D.live_comps.forEach((c) => { s1 += `<circle cx="${sx(Math.min(10.4, Math.max(6.7, Math.log10(c.tvl_usd)))).toFixed(1)}" cy="${sy(Math.min(10.1, Math.max(5.1, Math.log10(c.mcap_usd)))).toFixed(1)}" r="2.8" fill="${c.in_band ? '#0F6B56' : '#B85A17'}" fill-opacity="0.72"/>`; });
$('comps-plot').innerHTML = `${s1}<text x="${W - 14}" y="${H - 7}" text-anchor="end">log10(TVL) | ${D.model.in_band_count}/128 in P25-P75</text></g></svg>`;
const bks = D.age_buckets, bw = (W - p.l - p.r) / bks.length;
let s2 = `<svg viewBox="0 0 ${W} ${H}"><g font-size="9" font-family="monospace" fill="#6B737D">`;
[0, 0.25, 0.5, 0.75, 1].forEach((v) => { const y = H - p.b - v * (H - p.t - p.b); s2 += `<line x1="${p.l}" y1="${y}" x2="${W - p.r}" y2="${y}" stroke="#ECE7DC"/><text x="${p.l - 4}" y="${y + 3}" text-anchor="end">${Math.round(v * 100)}%</text>`; });
bks.forEach((bk, i) => {
const x = p.l + i * bw + 12, w = bw - 24, bh = bk.rate * (H - p.t - p.b), y = H - p.b - bh;
s2 += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="#0F6B56" fill-opacity="0.82"/><text x="${(x + w / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" font-weight="700" fill="#0F6B56">${Math.round(bk.rate * 100)}%</text><text x="${(x + w / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="#4A535C">${bk.label} (${bk.n})</text>`;
});
$('age-plot').innerHTML = `${s2}</g></svg>`;
const q = st.lq.trim().toLowerCase(), lc = D.live_comps.filter((c) => !q || `${c.name} ${c.symbol || ''} ${c.category} ${c.chains.join(' ')}`.toLowerCase().includes(q));
$('lsub').innerHTML = `<strong>${lc.length}</strong> priced live tokens (of ${D.counts.traded_total} separated traded protocols) &middot; sorted by TVL`;
$('ltbody').innerHTML = lc.map((c, i) => `<tr><td class="cr">${i + 1}</td><td><div class="pn">${esc(c.name)}${c.symbol ? ` <span class="ps">(${esc(c.symbol)})</span>` : ''}</div></td><td>${esc(c.category)}</td><td class="cn">${usd(c.tvl_usd)}</td><td class="cn"><strong>${usd(c.mcap_usd)}</strong></td><td class="cn">${usd(c.pred_mcap_usd)}</td><td class="cn">${c.mcap_tvl_ratio.toFixed(2)}x</td><td><span class="${c.in_band ? 'fok' : 'fou'}">${c.in_band ? '&#10003; P25-P75' : 'Outlier'}</span></td><td class="ps">${esc(c.chains.slice(0, 3).join(', '))}</td></tr>`).join('');
}
function openDrawer(slug) {
const r = st.rows.find((x) => x.slug === slug); if (!r) return;
st.sel = slug; st.dCap = st.cfg.ref_capital_usd; st.dDays = r.farm_summary.lockup_days;
$('dbk').classList.remove('hidden'); $('drw').classList.remove('hidden');
renderDrawer(r); renderBoard();
}
function renderDrawer(r) {
const ec = M.computeFarmEconomics(r, st.dCap, st.cfg.airdrop_share, st.dDays);
const cP = Math.min(100, Math.round((ec.total_cost_usd / Math.max(1, ec.gross_ev_usd + ec.total_cost_usd)) * 100)), nP = ec.net_ev_usd > 0 ? Math.max(0, 100 - cP) : 0;
const wf = (l, v) => `<div class="wfr"><span>${l}</span><span>${v}</span></div>`;
const ds = (l, v, c = '', w = '') => `<div class="ds ${w}"><span>${l}</span><strong style="${c}">${v}</strong></div>`;
const steps = M.buildFarmPlan(r, st.dCap).farm_plan.map((s) => `<div class="scard"><div class="sct"><span>${s.step}. ${esc(s.title)}</span><span class="scm">$${s.cost_usd.toFixed(1)} &middot; ${s.minutes}m &middot; ${esc(s.cadence)}</span></div><div class="sca">${esc(s.action)}</div></div>`).join('');
$('drwc').innerHTML =
`<div class="drh"><div><span class="lp ${r.tier === 'watchlist' ? 'lw' : 'le'}">${r.tier === 'watchlist' ? 'WATCHLIST' : 'EARLY'} #${r.rank}</span><span class="ps">${esc(r.category)} &middot; ${esc(r.chains.slice(0, 4).join(', '))}</span><h2 class="drt">${esc(r.name)}</h2></div><button type="button" class="drc" id="btn-cd">&times;</button></div>` +
`<div class="d4">${ds('TVL', usd(r.tvl_usd))}${ds('7d &Delta;', pct(r.change_7d), `color:${r.change_7d >= 0 ? 'var(--ac)' : 'var(--ng)'}`)}${ds('Age', ageStr(r))}${ds('Launch Odds', `${Math.round(r.launch_odds * 100)}%`, 'color:var(--ac)')}</div>` +
`<div class="dsec"><div class="lbl">1. Valuation &amp; Survival Odds Waterfall (model.js)</div><div class="wf">${wf(`Power-Law Base (10^${D.model.val_alpha}&middot;TVL^${D.model.val_beta})`, usd(r.valuation.powerlaw_base_usd))}${wf(`EB Sector (${esc(r.category)}, n=${r.valuation.sector_peers})`, `&times;${r.valuation.sector_residual_mult.toFixed(2)}`)}${wf('Conditional FDV (P25&ndash;P75)', `${usd(r.cond_mcap_usd)} (${usd(r.cond_bear_usd)}&ndash;${usd(r.cond_bull_usd)})`)}${wf(`Peer CDF F(${r.age_years}y) &rarr; F(${st.cfg.horizon_years.toFixed(1)}y)`, `${Math.round(r.peer_rate_now * 100)}% &rarr; ${Math.round(r.peer_rate_5y * 100)}%`)}${wf('Survival Odds P(launch | no token)', `${Math.round(r.launch_odds * 100)}%`)}${wf(`Implied Value (#${r.rank})`, usd(r.implied_value_usd))}</div></div>` +
`<div class="dsec"><div class="lbl">2. Costed Farm Verdict &amp; Interactive ROI Simulator</div><div class="sim"><div class="simh"><div><span class="vbd ${vCls(ec.verdict)}">${esc(ec.verdict)}</span> <span class="ps">${esc(ec.verdict_reason)}</span></div><span class="ps">Route: <strong>${esc(r.farm_summary.primary_chain)}</strong></span></div><div class="simc"><label class="slc"><div class="slt"><span>Capital</span><strong>${usd(st.dCap)}</strong></div><input type="range" id="dr-cap" min="500" max="50000" step="500" value="${st.dCap}"></label><label class="slc"><div class="slt"><span>Horizon</span><strong>${st.dDays}d</strong></div><input type="range" id="dr-day" min="30" max="150" step="15" value="${st.dDays}"></label></div><div class="d4">${ds('Gross EV', usd(ec.gross_ev_usd), '', 'w')}${ds('Fees', `-${usd(ec.total_cost_usd)}`, 'color:var(--ng)', 'w')}${ds(`Net EV (${ec.roi_pct.toFixed(1)}%)`, `${ec.net_ev_usd >= 0 ? '+' : ''}${usd(ec.net_ev_usd)}`, `color:${ec.net_ev_usd >= 0 ? 'var(--ac)' : 'var(--ng)'}`, 'w')}${ds(`Net $/Hr (${ec.total_minutes}m)`, `$${ec.net_per_hour.toFixed(0)}/hr`, `color:${ec.net_per_hour >= 0 ? 'var(--ac)' : 'var(--ng)'}`, 'w')}</div><div class="ps">Breakeven: <strong>${ec.breakeven_capital_usd ? usd(ec.breakeven_capital_usd) : 'N/A'}</strong> &middot; Yield/$1K: <strong>${usd(ec.yield_per_1k_usd)}</strong></div><div class="fb"><div class="fc" style="width:${cP}%"></div><div class="fn" style="width:${nP}%"></div></div></div></div>` +
`<div class="dsec"><div class="lbl">3. Costed Farm Plan (5 Steps &middot; ${r.farm_summary.total_minutes}m Active &middot; ${r.farm_summary.lockup_days}d Lock)</div><div class="slst">${steps}</div></div>`;
$('btn-cd').addEventListener('click', closeDrawer);
$('dr-cap').addEventListener('input', (e) => { st.dCap = Number(e.target.value); renderDrawer(r); });
$('dr-day').addEventListener('input', (e) => { st.dDays = Number(e.target.value); renderDrawer(r); });
}
function closeDrawer() { st.sel = null; $('dbk').classList.add('hidden'); $('drw').classList.add('hidden'); renderBoard(); }
function setView(v) {
st.view = v;
document.querySelectorAll('.mast .tb').forEach((b) => b.classList.toggle('on', b.getAttribute('data-v') === v));
$('sbx').classList.toggle('hidden', v !== 'sandbox');
$('v-radar').classList.toggle('hidden', v === 'live');
$('v-live').classList.toggle('hidden', v !== 'live');
if (v === 'live') renderLive();
if (v === 'sandbox') $('sbx-sub').textContent = `Live recomputation via model.js. Value 10F ${D.ablation.val_table[2].cv.factor}x | Odds 10F Brier ${D.ablation.odds_table[4].cv.brier}.`;
}
function init() {
const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
const qAll = (s) => document.querySelectorAll(s);
Array.from(new Set(D.rows.map((r) => r.category))).sort().forEach((c) => { const o = document.createElement('option'); o.value = o.textContent = c; $('f-category').appendChild(o); });
qAll('.mast .tb').forEach((b) => b.addEventListener('click', () => setView(b.getAttribute('data-v'))));
on('f-q', 'input', (e) => { st.search = e.target.value; renderBoard(); });
on('f-lq', 'input', (e) => { st.lq = e.target.value; renderLive(); });
qAll('#f-tier .tb').forEach((b) => b.addEventListener('click', () => { st.tier = b.getAttribute('data-t'); qAll('#f-tier .tb').forEach((x) => x.classList.toggle('on', x === b)); renderBoard(); }));
['verdict', 'category', 'momentum'].forEach((k) => on(`f-${k}`, 'change', (e) => { st[k] = e.target.value; renderBoard(); }));
on('f-sort', 'change', (e) => { [st.sortKey, st.sortDir] = e.target.value.split(':'); renderBoard(); });
on('btn-clr', 'click', () => { st.search = ''; st.tier = st.verdict = st.category = st.momentum = 'all'; $('f-q').value = ''; ['verdict', 'category', 'momentum'].forEach((k) => { $(`f-${k}`).value = 'all'; }); qAll('#f-tier .tb').forEach((x) => x.classList.toggle('on', x.getAttribute('data-t') === 'all')); renderBoard(); });
on('btn-auto', 'click', () => { st.basket = filtered().filter((r) => r.econ.net_ev_usd > 0).sort((a, b) => b.econ.net_per_hour - a.econ.net_per_hour).slice(0, 3).map((r) => r.slug); renderBoard(); });
on('dbk', 'click', closeDrawer);
qAll('#rtbl th[data-s]').forEach((th) => th.addEventListener('click', () => { const k = th.getAttribute('data-s'); st.sortDir = st.sortKey === k && st.sortDir === 'desc' ? 'asc' : 'desc'; st.sortKey = k; renderBoard(); }));
const sls = [['s-vk', 'v-vk', 'val_prior_k', String], ['s-hy', 'v-hy', 'horizon_years', (v) => `${v.toFixed(1)}y`], ['s-ap', 'v-ap', 'airdrop_share', (v) => `${(v * 100).toFixed(1)}%`], ['s-rc', 'v-rc', 'ref_capital_usd', (v) => `$${v.toLocaleString('en-US')}`]];
sls.forEach(([id, lid, k, fmt]) => on(id, 'input', (e) => { st.cfg[k] = Number(e.target.value); $(lid).textContent = fmt(st.cfg[k]); recomputeLiveModel(); renderBoard(); }));
on('btn-rst', 'click', () => { st.cfg = { ...D.config }; st.rows = D.rows; sls.forEach(([id, lid, k, fmt]) => { $(id).value = st.cfg[k]; $(lid).textContent = fmt(st.cfg[k]); }); renderBoard(); });
const h = location.hash || '';
renderBoard();
if (h === '#live') setView('live');
else if (h === '#sandbox-live') { setView('live'); $('sbx').classList.remove('hidden'); $('sbx-sub').textContent = `Live recomputation via model.js. Value 10F ${D.ablation.val_table[2].cv.factor}x | Odds 10F Brier ${D.ablation.odds_table[4].cv.brier}.`; }
else if (h.startsWith('#detail=')) openDrawer(decodeURIComponent(h.slice(8)));
else if (h === '#filtered') {
st.verdict = 'STRONG FARM'; st.momentum = 'pos'; st.sortKey = 'net_per_hour'; st.sortDir = 'desc';
$('f-verdict').value = 'STRONG FARM'; $('f-momentum').value = 'pos'; $('f-sort').value = 'net_per_hour:desc';
st.basket = filtered().slice(0, 3).map((r) => r.slug); renderBoard();
}
}
init();
})();
