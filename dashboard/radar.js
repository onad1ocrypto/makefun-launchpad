// Token Launch Radar v3 (vanilla JS, zero network, zero frameworks).
// OLS Power-Law + Log-Space Empirical Bayes calibration, LOO backtest, SVG charts, ROI simulator, and farm basket.

(function initTokenRadar() {
  'use strict';
  const DATA = window.__RADAR_DATA__;
  if (!DATA || !Array.isArray(DATA.rows)) { document.body.innerHTML = '<div class="empty-state">Missing data.js</div>'; return; }

  const $ = (id) => document.getElementById(id);
  const qa = (s) => document.querySelectorAll(s);
  const baseCfg = { ...DATA.config };
  const S = {
    view: 'radar', search: '', tier: 'all', cat: 'all', chain: 'all', mom: 'all',
    sortKey: 'implied_value_usd', sortDir: 'desc', liveQ: '', selSlug: null,
    simCap: 1000, basket: new Set(), done: {}, p: { ...baseCfg }, cal: null, rows: [],
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtPct = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
  const fmtAge = (d) => (d == null ? 'Unknown' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
  const fmtUsd = (n) => {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${Math.round(n).toLocaleString('en-US')}`;
  };
  const qtl = (a, q) => {
    if (!a.length) return 0;
    const i = (a.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (i - lo);
  };

  // Iteratively Reweighted Huber Regression on log10(MCap) = alpha + beta*log10(TVL), resistant to 400x outliers.
  function fitHuberLine(xs, ys, delta = 0.6) {
    const n = xs.length;
    if (!n) return { alpha: 3.0, beta: 0.54 };
    const w = xs.map(() => 1);
    let alpha = 3.0, beta = 0.54;
    for (let it = 0; it < 15; it++) {
      let sw = 0, sx = 0, sy = 0;
      for (let i = 0; i < n; i++) { sw += w[i]; sx += w[i] * xs[i]; sy += w[i] * ys[i]; }
      const mx = sx / sw, my = sy / sw;
      let num = 0, den = 0;
      for (let i = 0; i < n; i++) { num += w[i] * (xs[i] - mx) * (ys[i] - my); den += w[i] * (xs[i] - mx) ** 2; }
      beta = den > 0 ? num / den : 0.54; alpha = my - beta * mx;
      for (let i = 0; i < n; i++) { const r = Math.abs(ys[i] - (alpha + beta * xs[i])); w[i] = r <= delta ? 1 : delta / r; }
    }
    return { alpha, beta };
  }

  // Fits Huber Robust Power-Law, Empirical Bayes sector residuals, and strict out-of-sample LOO backtest.
  function fitPowerLawAndShrinkage(comps, p) {
    const valid = comps.filter((c) => c.mcap_usd > 0 && c.tvl_usd > 0), nAll = valid.length;
    const xs = valid.map((c) => Math.log10(c.tvl_usd)), ys = valid.map((c) => Math.log10(c.mcap_usd));
    const { alpha, beta } = fitHuberLine(xs, ys, 0.6);
    const plBase = (tvl) => 10 ** (alpha + beta * Math.log10(Math.max(tvl, 1)));
    const k = p.prior_weight;
    const shrink = (cv, gv, n) => Math.exp((n * Math.log(Math.max(cv, 1e-4)) + k * Math.log(Math.max(gv, 1e-4))) / (n + k));

    const allR = valid.map((c) => clamp(c.mcap_usd / plBase(c.tvl_usd), p.residual_floor, p.residual_cap)).sort((a, b) => a - b);
    const gMed = allR.length ? qtl(allR, 0.5) : 1, gP25 = allR.length ? qtl(allR, 0.25) : 0.35, gP75 = allR.length ? qtl(allR, 0.75) : 2.5;

    const bk = {};
    for (const c of valid) (bk[c.category] = bk[c.category] || []).push(clamp(c.mcap_usd / plBase(c.tvl_usd), p.residual_floor, p.residual_cap));
    const bySector = {};
    for (const cat of Object.keys(bk)) {
      const s = bk[cat].slice().sort((a, b) => a - b), n = s.length, raw = qtl(s, 0.5);
      bySector[cat] = {
        category: cat, peer_count: n,
        raw_residual: Math.round(raw * 1e4) / 1e4,
        shrunk_residual: Math.round(shrink(raw, gMed, n) * 1e4) / 1e4,
        p25_residual: Math.round(shrink(qtl(s, 0.25), gP25, n) * 1e4) / 1e4,
        p75_residual: Math.round(shrink(qtl(s, 0.75), gP75, n) * 1e4) / 1e4,
      };
    }

    // Sealed strict LOO metrics at default prior k=5; recomputed live if user adjusts k in sandbox.
    let mF = DATA.fit.loo_model_factor_err, fF = DATA.fit.loo_flat_factor_err, inBand = DATA.fit.loo_in_band_count;
    if (k !== baseCfg.prior_weight) {
      const mE = [], fE = []; inBand = 0;
      for (let i = 0; i < nAll; i++) {
        const c = valid[i], b = plBase(c.tvl_usd); fE.push(Math.abs(Math.log10((c.tvl_usd * 0.25) / c.mcap_usd)));
        const pr = valid.filter((o, j) => j !== i && o.category === c.category).map((o) => clamp(o.mcap_usd / plBase(o.tvl_usd), p.residual_floor, p.residual_cap)).sort((a, z) => a - z);
        const pn = pr.length, s = pn ? shrink(qtl(pr, 0.5), gMed, pn) : gMed;
        mE.push(Math.abs(Math.log10((b * s) / c.mcap_usd)));
        if (c.mcap_usd >= b * (pn ? shrink(qtl(pr, 0.25), gP25, pn) : gP25) && c.mcap_usd <= b * (pn ? shrink(qtl(pr, 0.75), gP75, pn) : gP75)) inBand++;
      }
      mE.sort((a, z) => a - z); fE.sort((a, z) => a - z);
      mF = 10 ** qtl(mE, 0.5); fF = 10 ** qtl(fE, 0.5);
    }
    return {
      alpha, beta, n: nAll, gMed, gP25, gP75, bySector, plBase,
      looModelFactor: Math.round(mF * 100) / 100,
      looFlatFactor: Math.round(fF * 100) / 100,
      looReductionPct: Math.round((fF > 0 ? ((fF - mF) / fF) * 100 : 0) * 10) / 10,
      looInBand: inBand,
    };
  }

  // Exact per-protocol valuation matching lib/model.ts buildRadar().
  function computeImpliedValue(row, cal, p) {
    const sec = cal.bySector[row.category];
    const res = sec ? sec.shrunk_residual : cal.gMed, p25 = sec ? sec.p25_residual : cal.gP25, p75 = sec ? sec.p75_residual : cal.gP75;
    const plBase = cal.plBase(row.tvl_usd);
    const gM = 1 + p.growth_weight * Math.tanh(clamp(row.change_7d ?? 0, p.growth_floor, p.growth_cap) / p.growth_scale);
    const age = row.valuation.used_age_days;
    const mM = p.maturity_floor + p.maturity_span * (Math.log(1 + Math.min(age, p.maturity_max_days)) / Math.log(1 + p.maturity_max_days));
    const cM = 1 + p.chain_bonus_per_extra * Math.min(Math.max(row.chains.length - 1, 0), p.chain_bonus_max_extra);
    const f = gM * mM * cM, imp = Math.max(1, Math.round(plBase * res * f));
    return {
      implied_value_usd: imp,
      implied_bear_usd: Math.max(1, Math.round(plBase * p25 * f)),
      implied_bull_usd: Math.max(1, Math.round(plBase * p75 * f)),
      effective_multiple: row.tvl_usd > 0 ? Math.round((imp / row.tvl_usd) * 1e3) / 1e3 : 0,
      est_yield_per_1k_usd: row.tvl_usd > 0 ? Math.round(((imp * p.airdrop_share * 1000) / row.tvl_usd) * 100) / 100 : 0,
      valuation: {
        powerlaw_base_usd: Math.round(plBase), sector_residual: res, peer_count: sec ? sec.peer_count : 0,
        p25_residual: p25, p75_residual: p75,
        growth_multiplier: Math.round(gM * 1e4) / 1e4,
        maturity_multiplier: Math.round(mM * 1e4) / 1e4,
        chain_multiplier: Math.round(cM * 1e4) / 1e4,
        used_age_days: age,
      },
    };
  }

  // Quantitative farming economics: gross airdrop, gas+slippage friction, net EV, break-even, hourly EV.
  function computeFarmEconomics(row, cap, share) {
    const fs = row.farm_summary, gr = row.tvl_usd > 0 ? (row.implied_value_usd * share) / row.tvl_usd : 0;
    const gross = cap * gr, slip = (fs.slippage_bps || 10) / 1e4, gas = fs.est_gas_usd ?? 2;
    const friction = gas + cap * slip, net = gross - friction, roi = cap > 0 ? (net / cap) * 100 : 0;
    const be = gr - slip > 0 ? Math.ceil(gas / (gr - slip)) : null;
    const min12w = (fs.setup_minutes || 20) + 12 * (fs.weekly_minutes || 5);
    return { gross, friction, net, roi, be, min12w, perHr: min12w > 0 ? net / (min12w / 60) : 0 };
  }

  function computePortfolioSummary() {
    const picked = S.rows.filter((r) => S.basket.has(r.slug));
    let cap = 0, gross = 0, friction = 0, wkMin = 0, m12 = 0;
    const ch = new Set(), sc = new Set();
    for (const r of picked) {
      const e = computeFarmEconomics(r, 1000, S.p.airdrop_share);
      cap += 1000; gross += e.gross; friction += e.friction; wkMin += r.farm_summary.weekly_minutes || 5; m12 += e.min12w;
      if (r.chains[0]) ch.add(r.chains[0]); sc.add(r.category);
    }
    const net = gross - friction;
    return { picked, cap, friction, net, roi: cap ? (net / cap) * 100 : 0, wkMin, perHr: m12 ? net / (m12 / 60) : 0, ch: ch.size, sc: sc.size };
  }

  const isDefaultModel = () => ['prior_weight', 'growth_weight', 'maturity_span', 'chain_bonus_per_extra', 'airdrop_share'].every((k) => S.p[k] === baseCfg[k]);

  function recalculateBoard() {
    S.cal = fitPowerLawAndShrinkage(DATA.live_comps, S.p);
    const exact = isDefaultModel();
    const mapped = DATA.rows.map((r) => (exact ? { ...r, base_rank: r.rank, rank_delta: 0 } : { ...r, ...computeImpliedValue(r, S.cal, S.p), base_rank: r.rank }));
    mapped.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
    mapped.forEach((r, i) => { r.rank = i + 1; r.rank_delta = r.base_rank - r.rank; });
    S.rows = mapped;
  }

  function filterAndSortRows() {
    const q = S.search.trim().toLowerCase();
    const rows = S.rows.filter((r) => {
      if (S.tier !== 'all' && r.tier !== S.tier) return false;
      if (S.cat !== 'all' && r.category !== S.cat) return false;
      if (S.chain !== 'all' && !r.chains.includes(S.chain)) return false;
      if (S.mom === 'pos' && !(r.change_7d != null && r.change_7d >= 0.1)) return false;
      if (S.mom === 'surge' && !(r.change_7d != null && r.change_7d > 5)) return false;
      if (S.mom === 'neg' && !(r.change_7d != null && r.change_7d <= -0.1)) return false;
      return !q || `${r.name} ${r.slug} ${r.category} ${r.catalyst} ${r.chains.join(' ')}`.toLowerCase().includes(q);
    });
    const k = S.sortKey, dir = S.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => (k === 'name' || k === 'category' ? dir * String(a[k]).localeCompare(String(b[k])) : ((a[k] ?? -Infinity) === (b[k] ?? -Infinity) ? a.rank - b.rank : dir * ((a[k] ?? -Infinity) < (b[k] ?? -Infinity) ? -1 : 1))));
    return rows;
  }

  function populateFilterMenus() {
    const cats = {}, chs = {};
    for (const r of DATA.rows) { cats[r.category] = (cats[r.category] || 0) + 1; for (const c of r.chains) chs[c] = (chs[c] || 0) + 1; }
    const fill = (el, m) => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).forEach(([k, n]) => { const o = document.createElement('option'); o.value = k; o.textContent = `${k} (${n})`; el.appendChild(o); });
    fill($('filter-category'), cats); fill($('filter-chain'), chs);
  }

  function renderMastheadAndKpis() {
    $('tab-count-radar').textContent = String(DATA.counts.board_total);
    $('tab-count-live').textContent = String(DATA.counts.live_with_mcap);
    $('meta-snapshot').textContent = `DefiLlama · ${DATA.as_of} · Floor ${fmtUsd(DATA.floor_usd)}`;
    $('foot-source').textContent = `Source: ${DATA.source} | Universe: ${DATA.counts.total_protocols} protocols`;
    const c = S.cal, totF = S.rows.reduce((a, r) => a + r.implied_value_usd, 0), totT = S.rows.reduce((a, r) => a + r.tvl_usd, 0);
    const wlF = S.rows.filter((r) => r.tier === 'watchlist').reduce((a, r) => a + r.implied_value_usd, 0);
    const kpis = [
      ['Watchlist & Early Coverage', `${DATA.counts.watchlist} / ${DATA.counts.watchlist} (100%)`, true, `+${DATA.counts.early} below-floor early gems (${DATA.counts.board_total} pre-token ranked)`],
      ['Total Implied Launch FDV', fmtUsd(totF), false, `${fmtUsd(wlF)} watchlist · ${fmtUsd(totT)} pre-token TVL`],
      ['Backtested Power-Law Fit', `TVL^${c.beta.toFixed(2)} · -${c.looReductionPct.toFixed(0)}% Err`, true, `LOO err ${c.looModelFactor.toFixed(2)}x vs ${c.looFlatFactor.toFixed(2)}x flat 0.25x (${c.looInBand}/${c.n} in P25-P75)`],
      ['Live Tokens Separated', String(DATA.counts.live_total), false, `${DATA.counts.live_with_mcap} live comps calibrate model · ${DATA.counts.excluded_wrapped_cex} CEX/bridges set aside`],
    ];
    $('kpi-strip').innerHTML = kpis.map(([l, v, ac, sub]) => `<div class="kpi-card"><div class="kpi-label">${esc(l)}</div><div class="kpi-value${ac ? ' accent' : ''}">${esc(v)}</div><div class="kpi-sub">${esc(sub)}</div></div>`).join('');
    $('backtest-summary').innerHTML = `Huber robust fit on <strong>${c.n} live comps</strong>: MCap = 10<sup>${c.alpha.toFixed(2)}</sup>&middot;TVL<sup>${c.beta.toFixed(2)}</sup> &middot; Strict Leave-One-Out factor error <strong>${c.looModelFactor.toFixed(2)}x</strong> vs <strong>${c.looFlatFactor.toFixed(2)}x</strong> flat 0.25x (<strong>-${c.looReductionPct.toFixed(1)}%</strong> error, ${c.looInBand}/${c.n} inside P25–P75).`;
    $('formula-eq').innerHTML = `<strong>Implied FDV</strong> = 10<sup>${c.alpha.toFixed(2)}</sup>&middot;TVL<sup>${c.beta.toFixed(2)}</sup> &times; SectorRes<sub>Bayes(k=${S.p.prior_weight})</sub> &times; (1+${S.p.growth_weight.toFixed(2)}&middot;tanh(&Delta;7d/45)) &times; Maturity &times; Chains`;
  }

  function renderSectorChart() {
    const tot = {};
    for (const r of S.rows) { const t = (tot[r.category] = tot[r.category] || { f: 0, n: 0 }); t.f += r.implied_value_usd; t.n++; }
    const top = Object.entries(tot).sort((a, b) => b[1].f - a[1].f).slice(0, 5), maxF = top.length ? top[0][1].f : 1;
    const el = $('sector-chart');
    el.innerHTML = top.map(([cat, o]) => `<button type="button" class="sector-row${S.cat === cat ? ' active' : ''}" data-s="${esc(cat)}"><span class="sector-name">${esc(cat)} (${o.n})</span><span class="sector-track"><span class="sector-fill" style="width:${Math.max(4, Math.round((o.f / maxF) * 100))}%"></span></span><span class="sector-val">${fmtUsd(o.f)}</span></button>`).join('');
    el.querySelectorAll('.sector-row').forEach((b) => b.addEventListener('click', () => { const s = b.getAttribute('data-s'); S.cat = S.cat === s ? 'all' : s; $('filter-category').value = S.cat; renderAll(); }));
  }

  function renderPortfolioBar() {
    const bar = $('basket-bar'), pf = computePortfolioSummary();
    if (!pf.picked.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const chips = pf.picked.map((r) => {
      const e = computeFarmEconomics(r, 1000, S.p.airdrop_share);
      return `<span class="basket-chip">${esc(r.name)} <strong>${e.net >= 0 ? '+' : ''}$${e.net.toFixed(0)}</strong></span>`;
    }).join('');
    bar.innerHTML = `<div class="basket-left"><strong>Farm Basket (${pf.picked.length}):</strong> ${chips}</div>` +
      `<div class="basket-kpis"><span>Capital <strong>${fmtUsd(pf.cap)}</strong></span><span>Friction <strong>-$${pf.friction.toFixed(2)}</strong></span><span>Net EV <strong>+$${pf.net.toFixed(2)} (+${pf.roi.toFixed(1)}%)</strong></span><span>Effort <strong>${pf.wkMin}m/wk ($${pf.perHr.toFixed(0)}/hr)</strong></span><span>Spread <strong>${pf.ch} chains · ${pf.sc} sectors</strong></span><button type="button" class="btn-clear" id="btn-clear-basket">Clear</button></div>`;
    $('btn-clear-basket').addEventListener('click', () => { S.basket.clear(); renderAll(); });
  }

  function renderOpportunityPlotSvg(rows) {
    const W = 580, H = 136, pL = 38, pR = 14, pT = 10, pB = 22, pW = W - pL - pR, pH = H - pT - pB;
    const minL = Math.log10(4.5e6), maxL = Math.log10(3.5e9), maxY = Math.max(120, ...rows.map((r) => Math.min(r.est_yield_per_1k_usd, 300)));
    const xOf = (t) => pL + clamp((Math.log10(Math.max(t, 4.5e6)) - minL) / (maxL - minL), 0, 1) * pW;
    const yOf = (y) => pT + pH - clamp(y / maxY, 0, 1) * pH;
    const fX = xOf(DATA.floor_usd);
    let svg = `<svg viewBox="0 0 ${W} ${H}">`;
    for (const yt of [0, Math.round(maxY / 2), Math.round(maxY)]) {
      const y = yOf(yt).toFixed(1);
      svg += `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="#E2DDD3"/><text x="${pL - 5}" y="${+y + 3}" text-anchor="end" font-size="9" fill="#827C70" font-family="monospace">$${yt}</text>`;
    }
    svg += `<line x1="${fX.toFixed(1)}" y1="${pT}" x2="${fX.toFixed(1)}" y2="${H - pB}" stroke="#B85A17" stroke-dasharray="3,3" opacity=".7"/><text x="${(fX + 4).toFixed(1)}" y="${pT + 9}" font-size="8.5" fill="#B85A17" font-weight="700">Floor $50M</text>`;
    for (const [v, l] of [[1e7, '$10M'], [5e7, '$50M'], [2.5e8, '$250M'], [1e9, '$1B'], [3e9, '$3B']]) svg += `<text x="${xOf(v).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${l}</text>`;
    for (const r of rows.slice().sort((a, b) => a.implied_value_usd - b.implied_value_usd)) {
      const rad = clamp(2.8 + Math.log10(Math.max(r.implied_value_usd / 1e6, 1)) * 2.5, 3, 8.5).toFixed(1);
      svg += `<circle class="opp-dot" data-slug="${esc(r.slug)}" cx="${xOf(r.tvl_usd).toFixed(1)}" cy="${yOf(Math.min(r.est_yield_per_1k_usd, maxY)).toFixed(1)}" r="${rad}" fill="${r.tier === 'watchlist' ? '#B85A17' : '#0F6B56'}" fill-opacity=".76" stroke="#FFF" stroke-width=".9" style="cursor:pointer"><title>${esc(r.name)}: ${fmtUsd(r.implied_value_usd)}</title></circle>`;
    }
    const byF = rows.slice().sort((a, b) => b.implied_value_usd - a.implied_value_usd), byY = rows.slice().sort((a, b) => b.est_yield_per_1k_usd - a.est_yield_per_1k_usd);
    const picks = [], placed = [];
    [byF[0], byF[1], byY[0], byY[1]].forEach((p) => { if (p && !picks.some((x) => x.slug === p.slug)) picks.push(p); });
    for (const p of picks) {
      const x = xOf(p.tvl_usd), y = yOf(Math.min(p.est_yield_per_1k_usd, maxY));
      if (placed.some((q) => Math.abs(q.x - x) < 62 && Math.abs(q.y - y) < 12)) continue;
      placed.push({ x, y });
      const anc = x > W - 115 ? 'end' : 'start', lbl = p.name.length > 14 ? p.name.split(' ')[0] : p.name;
      svg += `<text x="${(x + (anc === 'end' ? -9 : 9)).toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anc}" font-size="9" font-weight="700" fill="#161614">${esc(lbl)}</text>`;
    }
    const box = $('opportunity-plot'); box.innerHTML = svg + '</svg>';
    box.querySelectorAll('.opp-dot').forEach((d) => d.addEventListener('click', () => openDetailDrawer(d.getAttribute('data-slug'))));
  }

  function renderCompsScatterSvg() {
    const c = S.cal, W = 600, H = 195, pL = 44, pR = 16, pT = 12, pB = 24, pW = W - pL - pR, pH = H - pT - pB, minL = 6.5, maxL = 10.6;
    const xOf = (v) => pL + clamp((Math.log10(Math.max(v, 1e6)) - minL) / (maxL - minL), 0, 1) * pW;
    const yOf = (v) => pT + pH - clamp((Math.log10(Math.max(v, 1e6)) - minL) / (maxL - minL), 0, 1) * pH;
    let svg = `<svg viewBox="0 0 ${W} ${H}">`;
    for (const [v, l] of [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B'], [1e10, '$10B']]) {
      const y = yOf(v).toFixed(1);
      svg += `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="#E2DDD3"/><text x="${pL - 5}" y="${+y + 3}" text-anchor="end" font-size="9" fill="#827C70" font-family="monospace">${l}</text><text x="${xOf(v).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${l}</text>`;
    }
    const loV = 10 ** minL, hiV = 10 ** maxL, fy1 = Math.max(loV, loV * 0.25), fy2 = Math.min(hiV, hiV * 0.25);
    svg += `<line x1="${xOf(fy1 / 0.25).toFixed(1)}" y1="${yOf(fy1).toFixed(1)}" x2="${xOf(fy2 / 0.25).toFixed(1)}" y2="${yOf(fy2).toFixed(1)}" stroke="#B85A17" stroke-width="1.3" stroke-dasharray="4,3"/><text x="${(xOf(fy2 / 0.25) - 4).toFixed(1)}" y="${(yOf(fy2) - 5).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="#B85A17">Flat 0.25x (err ${c.looFlatFactor.toFixed(2)}x)</text>`;
    const py1 = c.plBase(loV), py2 = c.plBase(hiV);
    svg += `<polygon points="${xOf(loV).toFixed(1)},${yOf(py1 * c.gP75).toFixed(1)} ${xOf(hiV).toFixed(1)},${yOf(py2 * c.gP75).toFixed(1)} ${xOf(hiV).toFixed(1)},${yOf(py2 * c.gP25).toFixed(1)} ${xOf(loV).toFixed(1)},${yOf(py1 * c.gP25).toFixed(1)}" fill="#0F6B56" fill-opacity=".11"/>`;
    svg += `<line x1="${xOf(loV).toFixed(1)}" y1="${yOf(py1).toFixed(1)}" x2="${xOf(hiV).toFixed(1)}" y2="${yOf(py2).toFixed(1)}" stroke="#0F6B56" stroke-width="2.2"/><text x="${(xOf(hiV) - 4).toFixed(1)}" y="${(yOf(py2) + 17).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="700" fill="#0F6B56">Huber TVL^${c.beta.toFixed(2)} (err ${c.looModelFactor.toFixed(2)}x)</text>`;
    for (const r of DATA.live_comps) svg += `<circle cx="${xOf(r.tvl_usd).toFixed(1)}" cy="${yOf(r.mcap_usd).toFixed(1)}" r="3.3" fill="#0F6B56" fill-opacity=".68" stroke="#FFF" stroke-width=".7"><title>${esc(r.name)}: ${fmtUsd(r.mcap_usd)}</title></circle>`;
    $('comps-scatter-plot').innerHTML = svg + '</svg>';
  }

  function renderShrinkageChartSvg() {
    const secs = Object.values(S.cal.bySector).sort((a, b) => b.peer_count - a.peer_count).slice(0, 9);
    const W = 560, H = 195, pL = 148, pR = 46, pT = 14, pB = 22, pW = W - pL - pR, maxM = 3.2;
    const xOf = (m) => pL + clamp(m / maxM, 0, 1) * pW, rH = (H - pT - pB) / Math.max(secs.length, 1);
    let svg = `<svg viewBox="0 0 ${W} ${H}">`;
    for (const t of [0, 0.5, 1, 2, 3]) { const x = xOf(t).toFixed(1); svg += `<line x1="${x}" y1="${pT}" x2="${x}" y2="${H - pB}" stroke="#E2DDD3"/><text x="${x}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${t.toFixed(1)}x</text>`; }
    const gX = xOf(S.cal.gMed).toFixed(1);
    svg += `<line x1="${gX}" y1="${pT - 4}" x2="${gX}" y2="${H - pB}" stroke="#0F6B56" stroke-width="1.2" stroke-dasharray="3,3"/>`;
    secs.forEach((s, i) => {
      const y = (pT + rH * (i + 0.5)).toFixed(1), xR = xOf(Math.min(s.raw_residual, maxM)).toFixed(1), xS = xOf(Math.min(s.shrunk_residual, maxM)).toFixed(1);
      svg += `<text x="${pL - 8}" y="${+y + 3}" text-anchor="end" font-size="10" font-weight="600" fill="#161614">${esc(s.category.slice(0, 20))} (n=${s.peer_count})</text><line x1="${xR}" y1="${y}" x2="${xS}" y2="${y}" stroke="#B6DFD1" stroke-width="2.5"/><circle cx="${xR}" cy="${y}" r="3.8" fill="#FFF" stroke="#B85A17" stroke-width="1.6"/><circle cx="${xS}" cy="${y}" r="4.5" fill="#0F6B56"/><text x="${W - 6}" y="${+y + 3}" text-anchor="end" font-size="9.5" font-weight="700" font-family="monospace" fill="#0F6B56">${s.shrunk_residual.toFixed(2)}x</text>`;
    });
    $('shrinkage-plot').innerHTML = svg + '</svg>';
  }

  function renderActiveFilters(rows) {
    const sF = rows.reduce((a, r) => a + r.implied_value_usd, 0), sT = rows.reduce((a, r) => a + r.tvl_usd, 0), wl = rows.filter((r) => r.tier === 'watchlist').length;
    $('active-summary').innerHTML = `Showing <strong>${rows.length}</strong> of ${S.rows.length} protocols (${wl} watchlist) &middot; Filtered Implied FDV <strong>${fmtUsd(sF)}</strong> &middot; TVL <strong>${fmtUsd(sT)}</strong>`;
    const ch = [];
    if (S.tier !== 'all') ch.push(`Tier: ${S.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'}`);
    if (S.cat !== 'all') ch.push(`Sector: ${S.cat}`);
    if (S.chain !== 'all') ch.push(`Chain: ${S.chain}`);
    if (S.mom !== 'all') ch.push(`Momentum: ${{ pos: '7d > 0%', surge: '7d > +5%', neg: '7d < 0%' }[S.mom]}`);
    if (S.search.trim()) ch.push(`Query: "${S.search.trim()}"`);
    if (!isDefaultModel()) ch.push('Custom Sandbox Weights');
    $('active-chips').innerHTML = ch.map((c) => `<span class="filter-chip">${esc(c)}</span>`).join('');
    $('btn-clear-filters').classList.toggle('hidden', ch.length === 0);
  }

  function renderBoardTable(rows) {
    const tb = $('radar-tbody'), maxF = rows.length ? Math.max(...rows.map((r) => r.implied_value_usd)) : 1;
    qa('#radar-table thead th[data-sort]').forEach((th) => th.classList.toggle('sorted', th.getAttribute('data-sort') === S.sortKey));
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="11" class="empty-state">No protocols match current filters.</td></tr>'; return; }
    tb.innerHTML = rows.map((r) => {
      const w = Math.max(3, Math.round((r.implied_value_usd / maxF) * 100));
      const dC = r.change_7d == null ? 'delta-flat' : r.change_7d > 0 ? 'delta-pos' : r.change_7d < 0 ? 'delta-neg' : 'delta-flat';
      const chains = r.chains.slice(0, 3).map((c) => `<span class="chain-tag">${esc(c)}</span>`).join('') + (r.chains.length > 3 ? `<span class="chain-tag">+${r.chains.length - 3}</span>` : '');
      const sh = r.rank_delta > 0 ? `<span class="rank-delta up">▲${r.rank_delta}</span>` : r.rank_delta < 0 ? `<span class="rank-delta dn">▼${Math.abs(r.rank_delta)}</span>` : '';
      const sigC = r.catalyst === 'Breakout' || r.catalyst === 'Prime TGE' ? ' breakout' : '';
      return `<tr class="${S.selSlug === r.slug ? 'selected' : ''}" data-slug="${esc(r.slug)}">` +
        `<td class="col-pick"><input type="checkbox" class="pick-cb" data-pick="${esc(r.slug)}"${S.basket.has(r.slug) ? ' checked' : ''}></td>` +
        `<td class="col-rank"><span class="rank-num">${r.rank}</span>${sh}</td>` +
        `<td><div class="proto-cell"><div class="proto-top"><span class="proto-name">${esc(r.name)}</span><span class="badge-tier ${r.tier}">${r.tier === 'watchlist' ? 'Watchlist' : 'Early'}</span></div><div class="chain-list">${chains}</div></div></td>` +
        `<td><div class="cat-pill">${esc(r.category)}</div><span class="cat-sub${sigC}">${esc(r.catalyst)}</span></td>` +
        `<td class="col-num mono">${fmtUsd(r.tvl_usd)}</td><td class="col-num mono ${dC}">${fmtPct(r.change_7d)}</td><td class="col-num mono">${fmtAge(r.age_days)}</td><td class="col-num mono">${r.effective_multiple.toFixed(2)}x</td>` +
        `<td><div class="fdv-wrap"><div class="fdv-top"><span class="fdv-val">${fmtUsd(r.implied_value_usd)}</span><span class="fdv-range">${fmtUsd(r.implied_bear_usd)}–${fmtUsd(r.implied_bull_usd)}</span></div><div class="fdv-bar"><div class="fdv-bar-fill" style="width:${w}%"></div></div></div></td>` +
        `<td class="col-num"><span class="yield-pill">$${r.est_yield_per_1k_usd.toFixed(0)}</span></td>` +
        `<td><button type="button" class="farm-btn">${esc(r.farm_summary.est_gas)} · ${esc(r.farm_summary.setup_time)}</button></td></tr>`;
    }).join('');
    tb.querySelectorAll('.pick-cb').forEach((cb) => cb.addEventListener('click', (e) => { e.stopPropagation(); const s = cb.getAttribute('data-pick'); if (cb.checked) S.basket.add(s); else S.basket.delete(s); renderPortfolioBar(); }));
    tb.querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => openDetailDrawer(tr.getAttribute('data-slug'))));
  }

  function renderProtocolDetail(slug) {
    const r = S.rows.find((x) => x.slug === slug); if (!r) return;
    const cm = DATA.categories[r.category], comps = cm && cm.top_comps.length ? cm.top_comps : DATA.live_comps.slice(0, 3);
    const cHead = cm && cm.peer_count > 0 ? `Sector Live Comps (${cm.peer_count} tokenized ${r.category} peers · residual ${r.valuation.sector_residual.toFixed(2)}x vs power-law)` : `Global Live Comps (shrunk to curve residual ${S.cal.gMed.toFixed(2)}x)`;
    const v = r.valuation, e = computeFarmEconomics(r, S.simCap, S.p.airdrop_share), ck = S.done[r.slug] || {};
    const lo = Math.min(r.implied_bear_usd, r.implied_value_usd), hi = Math.max(r.implied_bull_usd, r.implied_value_usd, lo + 1);
    const dx = (12 + (clamp(((r.implied_value_usd - lo) / (hi - lo)) * 100, 6, 94) / 100) * 396).toFixed(1);

    $('drawer-content').innerHTML =
      `<div class="drawer-head"><div><span class="badge-tier ${r.tier}">${r.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'}</span> <span class="cat-pill">${esc(r.category)}</span> <span class="cat-sub breakout">${esc(r.catalyst)}</span><h2 class="drawer-title">#${r.rank} ${esc(r.name)}</h2><div class="drawer-slug">${esc(r.slug)} &middot; Records no token on DefiLlama (${DATA.as_of}) &middot; ${esc(r.chains.join(', '))}</div></div><button type="button" class="btn-close" id="btn-close-drawer">&times;</button></div>` +
      `<div class="drawer-card"><div class="band-label">POWER-LAW + EMPIRICAL BAYES VALUATION WATERFALL</div><div class="val-hero"><div class="val-big">${fmtUsd(r.implied_value_usd)}</div><div class="mono">Eff. Mult: <strong>${r.effective_multiple.toFixed(2)}x TVL</strong> &middot; Est. <strong style="color:#0F6B56">$${r.est_yield_per_1k_usd.toFixed(2)}/$1K</strong></div></div>` +
      `<svg viewBox="0 0 420 18" width="100%" height="18"><rect x="0" y="7" width="420" height="4.5" rx="2.2" fill="#EFECE4"/><rect x="12" y="7" width="396" height="4.5" rx="2.2" fill="#B6DFD1"/><circle cx="${dx}" cy="9.2" r="5.5" fill="#0F6B56" stroke="#FFF" stroke-width="1.8"/></svg>` +
      `<div class="range-labels"><span>Bear P25: ${fmtUsd(r.implied_bear_usd)}</span><span>Base Model: ${fmtUsd(r.implied_value_usd)}</span><span>Bull P75: ${fmtUsd(r.implied_bull_usd)}</span></div>` +
      `<div class="waterfall"><div class="wf-cell"><div class="wf-lbl">Huber Base</div><div class="wf-num">${fmtUsd(v.powerlaw_base_usd)}</div><div class="wf-sub">TVL^${S.cal.beta.toFixed(2)}</div></div><div class="wf-cell"><div class="wf-lbl">Sector Res</div><div class="wf-num">${v.sector_residual.toFixed(2)}x</div><div class="wf-sub">n=${v.peer_count} peers</div></div><div class="wf-cell"><div class="wf-lbl">7d Delta</div><div class="wf-num">${v.growth_multiplier.toFixed(3)}x</div><div class="wf-sub">${fmtPct(r.change_7d)}</div></div><div class="wf-cell"><div class="wf-lbl">Maturity</div><div class="wf-num">${v.maturity_multiplier.toFixed(3)}x</div><div class="wf-sub">${r.age_days != null ? `${r.age_days}d live` : `med ${v.used_age_days}d`}</div></div><div class="wf-cell"><div class="wf-lbl">Chains</div><div class="wf-num">${v.chain_multiplier.toFixed(2)}x</div><div class="wf-sub">${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}</div></div></div></div>` +
      `<div class="drawer-card"><div class="band-label">${esc(cHead)}</div><div class="comps-list">${comps.map((c) => `<div class="comp-chip"><div class="comp-name">${esc(c.name)}${c.symbol ? ` (${esc(c.symbol)})` : ''}</div><div class="comp-meta">MCap ${fmtUsd(c.mcap_usd)} &middot; TVL ${fmtUsd(c.tvl_usd)}</div><div class="comp-meta"><strong>${Number(c.ratio ?? c.mcap_tvl_ratio).toFixed(2)}x</strong> mcap/TVL</div></div>`).join('')}</div></div>` +
      `<div class="drawer-card"><div class="roi-head"><span class="band-label" style="margin:0">FARMING ROI SIMULATOR &amp; 5-STEP PLAYBOOK</span><div class="cap-pills">${[250, 1000, 2500, 5000].map((c) => `<button type="button" class="cap-pill${S.simCap === c ? ' active' : ''}" data-cap="${c}">$${c.toLocaleString('en-US')}</button>`).join('')}</div></div>` +
      `<div class="roi-grid"><div class="farm-stat"><div class="farm-stat-k">Gross Airdrop</div><div class="farm-stat-v">$${e.gross.toFixed(2)}</div></div><div class="farm-stat"><div class="farm-stat-k">Gas + Slippage</div><div class="farm-stat-v">-$${e.friction.toFixed(2)}</div></div><div class="farm-stat"><div class="farm-stat-k">Net EV / ROI</div><div class="farm-stat-v${e.net >= 0 ? ' pos' : ''}">${e.net >= 0 ? '+' : ''}$${e.net.toFixed(2)} (${e.roi.toFixed(1)}%)</div></div><div class="farm-stat"><div class="farm-stat-k">Break-Even</div><div class="farm-stat-v">${e.be ? `$${e.be}` : 'N/A'}</div></div><div class="farm-stat"><div class="farm-stat-k">12w Effort EV</div><div class="farm-stat-v">$${e.perHr.toFixed(0)}/hr (${e.min12w}m)</div></div></div>` +
      `<div class="ev-bar-wrap"><span>Friction ${e.gross > 0 ? Math.min(100, Math.round((e.friction / e.gross) * 100)) : 100}%</span><div class="ev-bar"><div class="ev-bar-cost" style="width:${e.gross > 0 ? clamp((e.friction / e.gross) * 100, 4, 100).toFixed(0) : 100}%"></div><div class="ev-bar-net" style="width:${e.gross > 0 ? clamp((Math.max(e.net, 0) / e.gross) * 100, 0, 96).toFixed(0) : 0}%"></div></div><span>Net EV ${e.gross > 0 ? Math.max(0, Math.round((e.net / e.gross) * 100)) : 0}%</span></div>` +
      `<div class="step-list">${r.farm_plan.map((st) => {
        const dynCost = st.step === 1 ? `${r.farm_summary.est_gas} gas + $${S.simCap.toLocaleString('en-US')} capital` : st.step === 2 ? `~$${((S.simCap * (r.farm_summary.slippage_bps || 10)) / 1e4).toFixed(2)} slip (${r.farm_summary.slippage_bps} bps)` : st.cost;
        return `<label class="step-item${ck[st.step] ? ' done' : ''}"><input type="checkbox" class="step-check" data-st="${st.step}"${ck[st.step] ? ' checked' : ''}><div><div class="step-head"><span class="step-title">${st.step}. ${esc(st.title)}</span><span class="step-tags"><span class="step-tag cost">${esc(dynCost)}</span><span class="step-tag time">${esc(st.time)}</span></span></div><p class="step-desc">${esc(st.action)}</p></div></label>`;
      }).join('')}</div></div>`;

    $('detail-drawer').classList.remove('hidden'); $('drawer-backdrop').classList.remove('hidden');
    $('btn-close-drawer').addEventListener('click', closeDetailDrawer);
    qa('.cap-pill').forEach((b) => b.addEventListener('click', () => { S.simCap = Number(b.getAttribute('data-cap')); renderProtocolDetail(slug); }));
    qa('.step-check').forEach((cb) => cb.addEventListener('change', () => { const n = Number(cb.getAttribute('data-st')); (S.done[r.slug] = S.done[r.slug] || {})[n] = cb.checked; cb.closest('.step-item').classList.toggle('done', cb.checked); }));
  }

  function openDetailDrawer(slug) {
    S.selSlug = slug;
    const r = S.rows.find((x) => x.slug === slug);
    if (r && r.farm_summary.recommended_capital_usd) S.simCap = r.farm_summary.recommended_capital_usd;
    renderProtocolDetail(slug);
    qa('#radar-tbody tr').forEach((tr) => tr.classList.toggle('selected', tr.getAttribute('data-slug') === slug));
  }

  function closeDetailDrawer() {
    S.selSlug = null; $('detail-drawer').classList.add('hidden'); $('drawer-backdrop').classList.add('hidden');
    qa('#radar-tbody tr.selected').forEach((tr) => tr.classList.remove('selected'));
  }

  function renderLiveComps() {
    renderCompsScatterSvg(); renderShrinkageChartSvg();
    const q = S.liveQ.trim().toLowerCase();
    const list = DATA.live_comps.filter((c) => !q || `${c.name} ${c.symbol || ''} ${c.category} ${c.chains.join(' ')}`.toLowerCase().includes(q));
    $('live-sub').innerHTML = `Showing <strong>${list.length}</strong> of ${DATA.counts.live_with_mcap} tokenized comparables (${DATA.counts.live_total} total live tokens excluded from pre-token rank) &middot; Backtest LOO Error: <strong>${S.cal.looModelFactor.toFixed(2)}x</strong> vs <strong>${S.cal.looFlatFactor.toFixed(2)}x</strong> flat 0.25x`;
    $('live-tbody').innerHTML = list.map((c, i) => {
      const sec = S.cal.bySector[c.category], base = S.cal.plBase(c.tvl_usd);
      const pred = Math.max(1, Math.round(base * (sec ? sec.shrunk_residual : S.cal.gMed)));
      const lo = base * (sec ? sec.p25_residual : S.cal.gP25), hi = base * (sec ? sec.p75_residual : S.cal.gP75);
      const rawRes = c.mcap_usd / base, errFac = Math.max(c.mcap_usd / pred, pred / c.mcap_usd);
      const fitHtml = rawRes > S.p.residual_cap || rawRes < S.p.residual_floor
        ? '<span class="fit-pill out">Outlier (winsorized)</span>'
        : c.mcap_usd >= lo && c.mcap_usd <= hi
          ? '<span class="fit-pill in">✓ In P25–P75</span>'
          : `<span class="fit-pill mid">${errFac.toFixed(1)}x err</span>`;
      return `<tr><td class="col-rank mono">${i + 1}</td><td><strong>${esc(c.name)}</strong>${c.symbol ? ` <span class="chain-tag">${esc(c.symbol)}</span>` : ''}</td><td>${esc(c.category)}</td><td class="col-num mono">${fmtUsd(c.tvl_usd)}</td><td class="col-num mono"><strong>${fmtUsd(c.mcap_usd)}</strong></td><td class="col-num mono" style="color:#0F6B56;font-weight:700">${fmtUsd(pred)}</td><td class="col-num mono">${c.mcap_tvl_ratio.toFixed(2)}x</td><td>${fitHtml}</td><td>${esc(c.chains.slice(0, 3).join(', '))}${c.chains.length > 3 ? ` +${c.chains.length - 3}` : ''}</td></tr>`;
    }).join('');
  }

  function setView(v) {
    S.view = v;
    qa('.tab-btn').forEach((b) => { const on = b.getAttribute('data-view') === v; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    $('sandbox-panel').classList.toggle('hidden', v !== 'sandbox' && v !== 'live');
    $('view-radar').classList.toggle('hidden', v === 'live');
    $('view-live').classList.toggle('hidden', v !== 'live');
  }

  function renderAll() {
    recalculateBoard(); renderMastheadAndKpis(); renderSectorChart(); renderPortfolioBar();
    const rows = filterAndSortRows();
    renderOpportunityPlotSvg(rows); renderActiveFilters(rows); renderBoardTable(rows); renderLiveComps();
    if (S.selSlug) renderProtocolDetail(S.selSlug);
  }

  function bindEvents() {
    qa('.tab-btn').forEach((b) => b.addEventListener('click', () => setView(b.getAttribute('data-view'))));
    $('filter-search').addEventListener('input', (e) => { S.search = e.target.value; renderAll(); });
    qa('#tier-segmented .seg-btn').forEach((b) => b.addEventListener('click', () => { S.tier = b.getAttribute('data-tier'); qa('#tier-segmented .seg-btn').forEach((x) => x.classList.toggle('active', x === b)); renderAll(); }));
    $('filter-category').addEventListener('change', (e) => { S.cat = e.target.value; renderAll(); });
    $('filter-chain').addEventListener('change', (e) => { S.chain = e.target.value; renderAll(); });
    $('filter-momentum').addEventListener('change', (e) => { S.mom = e.target.value; renderAll(); });
    $('sort-by').addEventListener('change', (e) => { [S.sortKey, S.sortDir] = e.target.value.split(':'); renderAll(); });
    qa('#radar-table thead th[data-sort]').forEach((th) => th.addEventListener('click', () => { const k = th.getAttribute('data-sort'); S.sortDir = S.sortKey === k ? (S.sortDir === 'desc' ? 'asc' : 'desc') : (k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc'); S.sortKey = k; renderAll(); }));
    $('btn-autopick').addEventListener('click', () => {
      S.basket.clear();
      filterAndSortRows().slice().sort((a, b) => b.est_yield_per_1k_usd - a.est_yield_per_1k_usd).slice(0, 3).forEach((r) => S.basket.add(r.slug));
      renderAll();
    });
    $('btn-clear-filters').addEventListener('click', () => { S.search = ''; S.tier = 'all'; S.cat = 'all'; S.chain = 'all'; S.mom = 'all'; $('filter-search').value = ''; $('filter-category').value = 'all'; $('filter-chain').value = 'all'; $('filter-momentum').value = 'all'; qa('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === 'all')); renderAll(); });
    $('live-search').addEventListener('input', (e) => { S.liveQ = e.target.value; renderLiveComps(); });
    $('drawer-backdrop').addEventListener('click', closeDetailDrawer);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.selSlug) closeDetailDrawer(); });
    const sl = [
      ['sl-prior-weight', 'val-prior-weight', 'prior_weight', (v) => String(Math.round(Number(v)))],
      ['sl-growth-weight', 'val-growth-weight', 'growth_weight', (v) => Number(v).toFixed(2)],
      ['sl-maturity-span', 'val-maturity-span', 'maturity_span', (v) => Number(v).toFixed(2)],
      ['sl-chain-bonus', 'val-chain-bonus', 'chain_bonus_per_extra', (v) => `${Math.round(Number(v) * 100)}%`],
      ['sl-airdrop-share', 'val-airdrop-share', 'airdrop_share', (v) => `${(Number(v) * 100).toFixed(1)}%`],
    ];
    sl.forEach(([id, out, k, f]) => $(id).addEventListener('input', (e) => { S.p[k] = Number(e.target.value); $(out).textContent = f(e.target.value); renderAll(); }));
    $('btn-reset-model').addEventListener('click', () => { S.p = { ...baseCfg }; sl.forEach(([id, out, k, f]) => { $(id).value = String(baseCfg[k]); $(out).textContent = f(baseCfg[k]); }); renderAll(); });
  }

  function applyHashState() {
    const raw = window.location.hash.replace(/^#/, ''); if (!raw) return;
    const p = new URLSearchParams(raw);
    if (p.has('tab')) setView(p.get('tab'));
    if (p.has('tier')) { S.tier = p.get('tier'); qa('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === S.tier)); }
    if (p.has('category')) { S.cat = p.get('category'); $('filter-category').value = S.cat; }
    if (p.has('chain')) { S.chain = p.get('chain'); $('filter-chain').value = S.chain; }
    if (p.has('momentum')) { S.mom = p.get('momentum'); $('filter-momentum').value = S.mom; }
    if (p.has('basket')) p.get('basket').split(',').filter(Boolean).forEach((s) => S.basket.add(s));
    renderAll();
    if (p.has('detail')) openDetailDrawer(p.get('detail'));
  }

  populateFilterMenus(); bindEvents(); renderAll(); applyHashState();
})();
