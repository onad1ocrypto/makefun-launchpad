// Token Launch Radar v2 (vanilla JS, zero network, zero frameworks).
// Log-space Empirical Bayes peer calibration, valuation scoring, SVG charts, and farming ROI simulator.

(function initTokenRadar() {
  'use strict';

  const DATA = window.__RADAR_DATA__;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.body.innerHTML = '<div class="empty-state">Missing data.js — run node main.ts first.</div>';
    return;
  }

  const byId = (id) => document.getElementById(id);
  const baseConfig = { ...DATA.config };
  const state = {
    view: 'radar', search: '', tier: 'all', category: 'all', chain: 'all', momentum: 'all',
    sortKey: 'implied_value_usd', sortDir: 'desc', liveSearch: '', selectedSlug: null,
    simCapital: 1000, checkedSteps: {}, params: { ...baseConfig }, calibration: null, computedRows: [],
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtPct = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
  const fmtAge = (d) => (d == null ? 'Unknown' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);

  function fmtUsd(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${Math.round(n).toLocaleString('en-US')}`;
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    if (sorted.length === 1) return sorted[0];
    const i = (sorted.length - 1) * q;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }

  // Empirical Bayes log-space calibration directly from live-token mcap/TVL comparables.
  function calibrateSectorMultiples(liveComps, p) {
    const all = [], buckets = {};
    for (const c of liveComps) {
      if (c.mcap_usd <= 0 || c.tvl_usd <= 0) continue;
      const w = clamp(c.mcap_usd / c.tvl_usd, p.ratio_floor, p.ratio_cap);
      all.push(w);
      (buckets[c.category] = buckets[c.category] || []).push(w);
    }
    all.sort((a, b) => a - b);
    const gMed = all.length ? quantile(all, 0.5) : 0.214;
    const gP25 = all.length ? quantile(all, 0.25) : 0.08;
    const gP75 = all.length ? quantile(all, 0.75) : 0.65;
    const k = p.prior_weight;
    const shrink = (cv, gv, n) => Math.exp((n * Math.log(Math.max(cv, 1e-4)) + k * Math.log(Math.max(gv, 1e-4))) / (n + k));

    const bySector = {};
    for (const cat of Object.keys(buckets)) {
      const s = buckets[cat].slice().sort((a, b) => a - b);
      const n = s.length, rawMed = quantile(s, 0.5);
      bySector[cat] = {
        category: cat, peer_count: n,
        raw_median: Math.round(rawMed * 1e3) / 1e3,
        shrunk_multiple: Math.round(shrink(rawMed, gMed, n) * 1e4) / 1e4,
        p25: Math.round(shrink(quantile(s, 0.25), gP25, n) * 1e4) / 1e4,
        p75: Math.round(shrink(quantile(s, 0.75), gP75, n) * 1e4) / 1e4,
      };
    }
    return {
      globalMedian: Math.round(gMed * 1e4) / 1e4,
      globalP25: Math.round(gP25 * 1e4) / 1e4,
      globalP75: Math.round(gP75 * 1e4) / 1e4,
      bySector,
    };
  }

  // Exact per-protocol valuation matching lib/model.ts buildRadar().
  function computeImpliedValue(row, cal, p) {
    const sec = cal.bySector[row.category];
    const peerMult = sec ? sec.shrunk_multiple : cal.globalMedian;
    const peerP25 = sec ? sec.p25 : cal.globalP25;
    const peerP75 = sec ? sec.p75 : cal.globalP75;
    const peerCount = sec ? sec.peer_count : 0;

    const cg = clamp(row.change_7d ?? 0, p.growth_floor, p.growth_cap);
    const gMult = 1 + p.growth_weight * Math.tanh(cg / p.growth_scale);
    const usedAge = row.valuation.used_age_days;
    const mMult = p.maturity_floor + p.maturity_span * (Math.log(1 + Math.min(usedAge, p.maturity_max_days)) / Math.log(1 + p.maturity_max_days));
    const cMult = 1 + p.chain_bonus_per_extra * Math.min(Math.max(row.chains.length - 1, 0), p.chain_bonus_max_extra);
    const f = gMult * mMult * cMult;

    const implied = Math.max(1, Math.round(row.tvl_usd * peerMult * f));
    return {
      implied_value_usd: implied,
      implied_bear_usd: Math.max(1, Math.round(row.tvl_usd * peerP25 * f)),
      implied_bull_usd: Math.max(1, Math.round(row.tvl_usd * peerP75 * f)),
      est_yield_per_1k_usd: row.tvl_usd > 0 ? Math.round(((implied * p.airdrop_share * 1000) / row.tvl_usd) * 100) / 100 : 0,
      valuation: {
        peer_multiple: peerMult, peer_count: peerCount, peer_p25: peerP25, peer_p75: peerP75,
        growth_multiplier: Math.round(gMult * 1e4) / 1e4,
        maturity_multiplier: Math.round(mMult * 1e4) / 1e4,
        chain_multiplier: Math.round(cMult * 1e4) / 1e4,
        used_age_days: usedAge,
      },
    };
  }

  // Quantitative farming economics: gross airdrop, gas+slippage friction, net EV, break-even, hourly EV.
  function computeFarmEconomics(row, capitalUsd, airdropShare) {
    const fs = row.farm_summary;
    const grossRate = row.tvl_usd > 0 ? (row.implied_value_usd * airdropShare) / row.tvl_usd : 0;
    const grossUsd = capitalUsd * grossRate;
    const slipRate = (fs.slippage_bps || 10) / 1e4;
    const gasUsd = fs.est_gas_usd ?? 2;
    const frictionUsd = gasUsd + capitalUsd * slipRate;
    const netUsd = grossUsd - frictionUsd;
    const roiPct = capitalUsd > 0 ? (netUsd / capitalUsd) * 100 : 0;
    const netMargin = grossRate - slipRate;
    const breakEvenUsd = netMargin > 0 ? Math.ceil(gasUsd / netMargin) : null;
    const totalMinutes12w = (fs.setup_minutes || 20) + 12 * (fs.weekly_minutes || 5);
    const usdPerHour = totalMinutes12w > 0 ? netUsd / (totalMinutes12w / 60) : 0;
    return { grossUsd, frictionUsd, gasUsd, netUsd, roiPct, breakEvenUsd, totalMinutes12w, usdPerHour };
  }

  const isDefaultModel = () =>
    ['prior_weight', 'growth_weight', 'maturity_span', 'chain_bonus_per_extra', 'airdrop_share']
      .every((k) => state.params[k] === baseConfig[k]);

  function recalculateBoard() {
    state.calibration = calibrateSectorMultiples(DATA.live_comps, state.params);
    const exact = isDefaultModel();
    const mapped = DATA.rows.map((r) =>
      exact ? { ...r, base_rank: r.rank, rank_delta: 0 } : { ...r, ...computeImpliedValue(r, state.calibration, state.params), base_rank: r.rank },
    );
    mapped.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
    mapped.forEach((r, i) => { r.rank = i + 1; r.rank_delta = r.base_rank - r.rank; });
    state.computedRows = mapped;
  }

  function filterAndSortRows() {
    const q = state.search.trim().toLowerCase();
    const rows = state.computedRows.filter((r) => {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      if (state.momentum === 'pos' && !(r.change_7d !== null && r.change_7d >= 0.1)) return false;
      if (state.momentum === 'surge' && !(r.change_7d !== null && r.change_7d > 5)) return false;
      if (state.momentum === 'neg' && !(r.change_7d !== null && r.change_7d <= -0.1)) return false;
      if (q && !`${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const k = state.sortKey, dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (k === 'name' || k === 'category') return dir * String(a[k]).localeCompare(String(b[k]));
      const va = k === 'peer_multiple' ? a.valuation.peer_multiple : (a[k] ?? -Infinity);
      const vb = k === 'peer_multiple' ? b.valuation.peer_multiple : (b[k] ?? -Infinity);
      return va === vb ? a.rank - b.rank : dir * (va < vb ? -1 : 1);
    });
    return rows;
  }

  function populateFilterMenus() {
    const cats = {}, chains = {};
    for (const r of DATA.rows) {
      cats[r.category] = (cats[r.category] || 0) + 1;
      for (const c of r.chains) chains[c] = (chains[c] || 0) + 1;
    }
    const fill = (sel, map) => Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([k, n]) => { const o = document.createElement('option'); o.value = k; o.textContent = `${k} (${n})`; sel.appendChild(o); });
    fill(byId('filter-category'), cats);
    fill(byId('filter-chain'), chains);
  }

  function renderMastheadAndKpis() {
    byId('tab-count-radar').textContent = String(DATA.counts.board_total);
    byId('tab-count-live').textContent = String(DATA.counts.live_with_mcap);
    byId('meta-snapshot').textContent = `DefiLlama · ${DATA.as_of} · Floor ${fmtUsd(DATA.floor_usd)}`;
    byId('foot-source').textContent = `Source: ${DATA.source} | Universe: ${DATA.counts.total_protocols} protocols`;

    const totFdv = state.computedRows.reduce((s, r) => s + r.implied_value_usd, 0);
    const totTvl = state.computedRows.reduce((s, r) => s + r.tvl_usd, 0);
    const wlFdv = state.computedRows.filter((r) => r.tier === 'watchlist').reduce((s, r) => s + r.implied_value_usd, 0);
    const kpis = [
      ['Watchlist & Early Coverage', `${DATA.counts.watchlist} / ${DATA.counts.watchlist} (100%)`, true, `+${DATA.counts.early} below-floor early gems (${DATA.counts.board_total} pre-token ranked)`],
      ['Total Implied Launch FDV', fmtUsd(totFdv), false, `${fmtUsd(wlFdv)} watchlist · ${fmtUsd(totTvl)} pre-token TVL`],
      ['Empirical Peer Multiple', `${state.calibration.globalMedian.toFixed(3)}x`, false, `Log-Bayes (k=${state.params.prior_weight}) from ${DATA.counts.live_with_mcap} live comps`],
      ['Live Tokens Separated', String(DATA.counts.live_total), false, `Trading tokens excluded · ${DATA.counts.excluded_wrapped_cex} CEX/bridges set aside`],
    ];
    byId('kpi-strip').innerHTML = kpis.map(([l, v, ac, sub]) =>
      `<div class="kpi-card"><div class="kpi-label">${esc(l)}</div><div class="kpi-value${ac ? ' accent' : ''}">${esc(v)}</div><div class="kpi-sub">${esc(sub)}</div></div>`,
    ).join('');

    byId('formula-eq').innerHTML =
      `<strong>Implied FDV</strong> = TVL &times; PeerMult<sub>Bayes(k=${state.params.prior_weight})</sub> &times; (1+${state.params.growth_weight.toFixed(2)}&middot;tanh(&Delta;7d/45)) &times; (0.65+${state.params.maturity_span.toFixed(2)}&middot;ln(1+age)/ln(1096)) &times; (1+${Math.round(state.params.chain_bonus_per_extra * 100)}%&middot;chains)`;
  }

  function renderSectorChart() {
    const totals = {};
    for (const r of state.computedRows) {
      const t = (totals[r.category] = totals[r.category] || { fdv: 0, count: 0 });
      t.fdv += r.implied_value_usd; t.count += 1;
    }
    const top = Object.entries(totals).sort((a, b) => b[1].fdv - a[1].fdv).slice(0, 5);
    const maxFdv = top.length ? top[0][1].fdv : 1;
    const el = byId('sector-chart');
    el.innerHTML = top.map(([cat, info]) => {
      const pct = Math.max(4, Math.round((info.fdv / maxFdv) * 100));
      return `<button type="button" class="sector-row${state.category === cat ? ' active' : ''}" data-sector="${esc(cat)}"><span class="sector-name">${esc(cat)} (${info.count})</span><span class="sector-track"><span class="sector-fill" style="width:${pct}%"></span></span><span class="sector-val">${fmtUsd(info.fdv)}</span></button>`;
    }).join('');
    el.querySelectorAll('.sector-row').forEach((btn) => btn.addEventListener('click', () => {
      const s = btn.getAttribute('data-sector');
      state.category = state.category === s ? 'all' : s;
      byId('filter-category').value = state.category;
      renderAll();
    }));
  }

  // Bespoke SVG Opportunity Matrix: Log10(TVL) vs Est. Airdrop Yield / $1K.
  function renderOpportunityPlotSvg(rows) {
    const W = 580, H = 136, pL = 36, pR = 14, pT = 10, pB = 22, pW = W - pL - pR, pH = H - pT - pB;
    const minL = Math.log10(4.5e6), maxL = Math.log10(3.5e9);
    const maxY = Math.max(42, ...rows.map((r) => Math.min(r.est_yield_per_1k_usd, 65)));
    const xOf = (t) => pL + clamp((Math.log10(Math.max(t, 4.5e6)) - minL) / (maxL - minL), 0, 1) * pW;
    const yOf = (y) => pT + pH - clamp(y / maxY, 0, 1) * pH;
    const fX = xOf(DATA.floor_usd);

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pre-token TVL versus airdrop yield">`;
    for (const yt of [0, Math.round(maxY / 2), Math.round(maxY)]) {
      const y = yOf(yt).toFixed(1);
      svg += `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="#E2DDD3"/><text x="${pL - 5}" y="${+y + 3}" text-anchor="end" font-size="9" fill="#827C70" font-family="monospace">$${yt}</text>`;
    }
    svg += `<line x1="${fX.toFixed(1)}" y1="${pT}" x2="${fX.toFixed(1)}" y2="${H - pB}" stroke="#B85A17" stroke-dasharray="3,3" opacity="0.7"/><text x="${(fX + 4).toFixed(1)}" y="${pT + 9}" font-size="8.5" fill="#B85A17" font-weight="700">Floor $50M</text>`;
    for (const [v, lbl] of [[1e7, '$10M'], [5e7, '$50M'], [2.5e8, '$250M'], [1e9, '$1B'], [3e9, '$3B']]) {
      svg += `<text x="${xOf(v).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${lbl}</text>`;
    }
    for (const r of rows.slice().sort((a, b) => a.implied_value_usd - b.implied_value_usd)) {
      const rad = clamp(2.8 + Math.log10(Math.max(r.implied_value_usd / 1e6, 1)) * 2.1, 3, 8.5).toFixed(1);
      const col = r.tier === 'watchlist' ? '#B85A17' : '#0F6B56';
      svg += `<circle class="opp-dot" data-slug="${esc(r.slug)}" cx="${xOf(r.tvl_usd).toFixed(1)}" cy="${yOf(Math.min(r.est_yield_per_1k_usd, maxY)).toFixed(1)}" r="${rad}" fill="${col}" fill-opacity="0.76" stroke="#FFF" stroke-width="0.9" style="cursor:pointer"><title>${esc(r.name)}: ${fmtUsd(r.implied_value_usd)}, $${r.est_yield_per_1k_usd.toFixed(0)}/$1K</title></circle>`;
    }
    const byF = rows.slice().sort((a, b) => b.implied_value_usd - a.implied_value_usd);
    const byY = rows.slice().sort((a, b) => b.est_yield_per_1k_usd - a.est_yield_per_1k_usd);
    const picks = [], placed = [];
    [byF[0], byF[1], byY[0], byY[1]].forEach((p) => { if (p && !picks.some((x) => x.slug === p.slug)) picks.push(p); });
    for (const p of picks) {
      const x = xOf(p.tvl_usd), y = yOf(Math.min(p.est_yield_per_1k_usd, maxY));
      if (placed.some((q) => Math.abs(q.x - x) < 58 && Math.abs(q.y - y) < 12)) continue;
      placed.push({ x, y });
      const anc = x > W - 115 ? 'end' : 'start', dx = anc === 'end' ? -9 : 9;
      const lbl = p.name.length > 15 ? p.name.split(' ')[0] : p.name;
      svg += `<text x="${(x + dx).toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anc}" font-size="9" font-weight="700" fill="#161614">${esc(lbl)}</text>`;
    }
    const box = byId('opportunity-plot');
    box.innerHTML = svg + '</svg>';
    box.querySelectorAll('.opp-dot').forEach((d) => d.addEventListener('click', () => openDetailDrawer(d.getAttribute('data-slug'))));
  }

  // Calibration SVG 1: Log-Log live-token market comparables scatter.
  function renderCompsScatterSvg() {
    const W = 600, H = 195, pL = 44, pR = 16, pT = 12, pB = 24, pW = W - pL - pR, pH = H - pT - pB;
    const minL = 6.5, maxL = 10.6;
    const xOf = (v) => pL + clamp((Math.log10(Math.max(v, 1e6)) - minL) / (maxL - minL), 0, 1) * pW;
    const yOf = (v) => pT + pH - clamp((Math.log10(Math.max(v, 1e6)) - minL) / (maxL - minL), 0, 1) * pH;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Live-token TVL vs Market Cap">`;
    for (const [v, l] of [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B'], [1e10, '$10B']]) {
      const y = yOf(v).toFixed(1);
      svg += `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="#E2DDD3"/><text x="${pL - 5}" y="${+y + 3}" text-anchor="end" font-size="9" fill="#827C70" font-family="monospace">${l}</text><text x="${xOf(v).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${l}</text>`;
    }
    for (const [m, lbl, col] of [[0.1, '0.10x', '#A8A092'], [state.calibration.globalMedian, `${state.calibration.globalMedian.toFixed(2)}x med`, '#0F6B56'], [1.0, '1.00x', '#B85A17']]) {
      const lo = 10 ** minL, hi = 10 ** maxL;
      const y1 = Math.max(lo, lo * m), x1 = y1 / m, y2 = Math.min(hi, hi * m), x2 = y2 / m;
      svg += `<line x1="${xOf(x1).toFixed(1)}" y1="${yOf(y1).toFixed(1)}" x2="${xOf(x2).toFixed(1)}" y2="${yOf(y2).toFixed(1)}" stroke="${col}" stroke-width="1.2" stroke-dasharray="4,3"/><text x="${(xOf(x2) - 4).toFixed(1)}" y="${(yOf(y2) + 10).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="${col}">${lbl}</text>`;
    }
    for (const c of DATA.live_comps) {
      svg += `<circle cx="${xOf(c.tvl_usd).toFixed(1)}" cy="${yOf(c.mcap_usd).toFixed(1)}" r="3.4" fill="#0F6B56" fill-opacity="0.65" stroke="#FFF" stroke-width="0.7"><title>${esc(c.name)}: ${c.mcap_tvl_ratio.toFixed(2)}x</title></circle>`;
    }
    byId('comps-scatter-plot').innerHTML = svg + '</svg>';
  }

  // Calibration SVG 2: Raw sector peer median vs Empirical Bayes shrunk multiple dumbbell chart.
  function renderShrinkageChartSvg() {
    const secs = Object.values(state.calibration.bySector).sort((a, b) => b.peer_count - a.peer_count).slice(0, 9);
    const W = 560, H = 195, pL = 148, pR = 46, pT = 14, pB = 22, pW = W - pL - pR, maxM = 1.1;
    const xOf = (m) => pL + clamp(m / maxM, 0, 1) * pW;
    const rowH = (H - pT - pB) / Math.max(secs.length, 1);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sector Empirical Bayes shrinkage">`;
    for (const t of [0, 0.25, 0.5, 0.75, 1.0]) {
      const x = xOf(t).toFixed(1);
      svg += `<line x1="${x}" y1="${pT}" x2="${x}" y2="${H - pB}" stroke="#E2DDD3"/><text x="${x}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#827C70" font-family="monospace">${t.toFixed(2)}x</text>`;
    }
    svg += `<line x1="${xOf(state.calibration.globalMedian).toFixed(1)}" y1="${pT - 4}" x2="${xOf(state.calibration.globalMedian).toFixed(1)}" y2="${H - pB}" stroke="#0F6B56" stroke-width="1.2" stroke-dasharray="3,3"/>`;
    secs.forEach((s, i) => {
      const y = (pT + rowH * (i + 0.5)).toFixed(1);
      const xR = xOf(Math.min(s.raw_median, maxM)).toFixed(1), xS = xOf(Math.min(s.shrunk_multiple, maxM)).toFixed(1);
      svg += `<text x="${pL - 8}" y="${+y + 3}" text-anchor="end" font-size="10" font-weight="600" fill="#161614">${esc(s.category.slice(0, 20))} (n=${s.peer_count})</text>` +
        `<line x1="${xR}" y1="${y}" x2="${xS}" y2="${y}" stroke="#B6DFD1" stroke-width="2.5"/>` +
        `<circle cx="${xR}" cy="${y}" r="3.8" fill="#FFF" stroke="#B85A17" stroke-width="1.6"/>` +
        `<circle cx="${xS}" cy="${y}" r="4.5" fill="#0F6B56"/>` +
        `<text x="${W - 6}" y="${+y + 3}" text-anchor="end" font-size="9.5" font-weight="700" font-family="monospace" fill="#0F6B56">${s.shrunk_multiple.toFixed(2)}x</text>`;
    });
    byId('shrinkage-plot').innerHTML = svg + '</svg>';
  }

  function renderActiveFilters(rows) {
    const sumFdv = rows.reduce((s, r) => s + r.implied_value_usd, 0);
    const sumTvl = rows.reduce((s, r) => s + r.tvl_usd, 0);
    const wl = rows.filter((r) => r.tier === 'watchlist').length;
    byId('active-summary').innerHTML = `Showing <strong>${rows.length}</strong> of ${state.computedRows.length} protocols (${wl} watchlist) &middot; Filtered Implied FDV <strong>${fmtUsd(sumFdv)}</strong> &middot; TVL <strong>${fmtUsd(sumTvl)}</strong>`;
    const chips = [];
    if (state.tier !== 'all') chips.push(`Tier: ${state.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'}`);
    if (state.category !== 'all') chips.push(`Sector: ${state.category}`);
    if (state.chain !== 'all') chips.push(`Chain: ${state.chain}`);
    if (state.momentum !== 'all') chips.push(`Momentum: ${{ pos: '7d > 0%', surge: '7d > +5%', neg: '7d < 0%' }[state.momentum]}`);
    if (state.search.trim()) chips.push(`Query: "${state.search.trim()}"`);
    if (!isDefaultModel()) chips.push('Custom Sandbox Weights');
    byId('active-chips').innerHTML = chips.map((c) => `<span class="filter-chip">${esc(c)}</span>`).join('');
    byId('btn-clear-filters').classList.toggle('hidden', chips.length === 0);
  }

  function renderBoardTable(rows) {
    const tbody = byId('radar-tbody');
    const maxFdv = rows.length ? Math.max(...rows.map((r) => r.implied_value_usd)) : 1;
    document.querySelectorAll('#radar-table thead th[data-sort]').forEach((th) => th.classList.toggle('sorted', th.getAttribute('data-sort') === state.sortKey));
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No pre-token protocols match the current filters.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map((r) => {
      const w = Math.max(3, Math.round((r.implied_value_usd / maxFdv) * 100));
      const dCls = r.change_7d == null ? 'delta-flat' : r.change_7d > 0 ? 'delta-pos' : r.change_7d < 0 ? 'delta-neg' : 'delta-flat';
      const chains = r.chains.slice(0, 3).map((c) => `<span class="chain-tag">${esc(c)}</span>`).join('') + (r.chains.length > 3 ? `<span class="chain-tag">+${r.chains.length - 3}</span>` : '');
      const shift = r.rank_delta > 0 ? `<span class="rank-delta up">▲${r.rank_delta}</span>` : r.rank_delta < 0 ? `<span class="rank-delta dn">▼${Math.abs(r.rank_delta)}</span>` : '';
      return `<tr class="${state.selectedSlug === r.slug ? 'selected' : ''}" data-slug="${esc(r.slug)}">` +
        `<td class="col-rank"><span class="rank-num">${r.rank}</span>${shift}</td>` +
        `<td><div class="proto-cell"><div class="proto-top"><span class="proto-name">${esc(r.name)}</span><span class="badge-tier ${r.tier}">${r.tier === 'watchlist' ? 'Watchlist' : 'Early'}</span></div><div class="chain-list">${chains}</div></div></td>` +
        `<td><span class="cat-pill">${esc(r.category)}</span></td>` +
        `<td class="col-num mono">${fmtUsd(r.tvl_usd)}</td>` +
        `<td class="col-num mono ${dCls}">${fmtPct(r.change_7d)}</td>` +
        `<td class="col-num mono">${fmtAge(r.age_days)}</td>` +
        `<td class="col-num mono">${r.valuation.peer_multiple.toFixed(2)}x</td>` +
        `<td><div class="fdv-wrap"><div class="fdv-top"><span class="fdv-val">${fmtUsd(r.implied_value_usd)}</span><span class="fdv-range">${fmtUsd(r.implied_bear_usd)}–${fmtUsd(r.implied_bull_usd)}</span></div><div class="fdv-bar"><div class="fdv-bar-fill" style="width:${w}%"></div></div></div></td>` +
        `<td class="col-num"><span class="yield-pill">$${r.est_yield_per_1k_usd.toFixed(0)}</span></td>` +
        `<td><button type="button" class="farm-btn">${esc(r.farm_summary.est_gas)} · ${esc(r.farm_summary.setup_time)}</button></td></tr>`;
    }).join('');
    tbody.querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => openDetailDrawer(tr.getAttribute('data-slug'))));
  }

  function renderProtocolDetail(slug) {
    const row = state.computedRows.find((r) => r.slug === slug);
    if (!row) return;
    const catMeta = DATA.categories[row.category];
    const comps = catMeta && catMeta.top_comps.length ? catMeta.top_comps : DATA.live_comps.slice(0, 3);
    const compHead = catMeta && catMeta.peer_count > 0
      ? `Sector Live Comps (${catMeta.peer_count} tokenized ${row.category} peers · raw median ${catMeta.raw_median.toFixed(2)}x)`
      : `Global Live Comps (no tokenized ${row.category} peers · shrunk to global median ${state.calibration.globalMedian.toFixed(2)}x)`;
    const v = row.valuation;
    const econ = computeFarmEconomics(row, state.simCapital, state.params.airdrop_share);
    const checks = state.checkedSteps[row.slug] || {};
    const lo = Math.min(row.implied_bear_usd, row.implied_value_usd);
    const hi = Math.max(row.implied_bull_usd, row.implied_value_usd, lo + 1);
    const dotX = (12 + (clamp(((row.implied_value_usd - lo) / (hi - lo)) * 100, 6, 94) / 100) * 396).toFixed(1);

    byId('drawer-content').innerHTML =
      `<div class="drawer-head"><div><span class="badge-tier ${row.tier}">${row.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early Radar <$50M'}</span> <span class="cat-pill">${esc(row.category)}</span>` +
      `<h2 class="drawer-title" id="drawer-title">#${row.rank} ${esc(row.name)}</h2>` +
      `<div class="drawer-slug">${esc(row.slug)} &middot; Records no token on DefiLlama (${DATA.as_of}) &middot; ${esc(row.chains.join(', '))}</div></div>` +
      `<button type="button" class="btn-close" id="btn-close-drawer" aria-label="Close">&times;</button></div>` +

      `<div class="drawer-card"><div class="band-label">IMPLIED LAUNCH VALUATION &amp; FACTOR WATERFALL</div>` +
      `<div class="val-hero"><div class="val-big">${fmtUsd(row.implied_value_usd)}</div><div class="mono">Est. Yield: <strong style="color:#0F6B56">$${row.est_yield_per_1k_usd.toFixed(2)}/$1K</strong> (${(state.params.airdrop_share * 100).toFixed(1)}% TGE pool)</div></div>` +
      `<svg viewBox="0 0 420 18" width="100%" height="18"><rect x="0" y="7" width="420" height="4.5" rx="2.2" fill="#EFECE4"/><rect x="12" y="7" width="396" height="4.5" rx="2.2" fill="#B6DFD1"/><circle cx="${dotX}" cy="9.2" r="5.5" fill="#0F6B56" stroke="#FFF" stroke-width="1.8"/></svg>` +
      `<div class="range-labels"><span>Bear P25: ${fmtUsd(row.implied_bear_usd)}</span><span>Base: ${fmtUsd(row.implied_value_usd)}</span><span>Bull P75: ${fmtUsd(row.implied_bull_usd)}</span></div>` +
      `<div class="waterfall">` +
      `<div class="wf-cell"><div class="wf-lbl">TVL</div><div class="wf-num">${fmtUsd(row.tvl_usd)}</div><div class="wf-sub">Snapshot</div></div>` +
      `<div class="wf-cell"><div class="wf-lbl">Peer Mult</div><div class="wf-num">${v.peer_multiple.toFixed(3)}x</div><div class="wf-sub">n=${v.peer_count} peers</div></div>` +
      `<div class="wf-cell"><div class="wf-lbl">7d Delta</div><div class="wf-num">${v.growth_multiplier.toFixed(3)}x</div><div class="wf-sub">${fmtPct(row.change_7d)}</div></div>` +
      `<div class="wf-cell"><div class="wf-lbl">Maturity</div><div class="wf-num">${v.maturity_multiplier.toFixed(3)}x</div><div class="wf-sub">${row.age_days != null ? `${row.age_days}d live` : `med ${v.used_age_days}d`}</div></div>` +
      `<div class="wf-cell"><div class="wf-lbl">Chains</div><div class="wf-num">${v.chain_multiplier.toFixed(2)}x</div><div class="wf-sub">${row.chains.length} chain${row.chains.length === 1 ? '' : 's'}</div></div></div></div>` +

      `<div class="drawer-card"><div class="band-label">${esc(compHead)}</div><div class="comps-list">` +
      comps.map((c) => `<div class="comp-chip"><div class="comp-name">${esc(c.name)}${c.symbol ? ` (${esc(c.symbol)})` : ''}</div><div class="comp-meta">MCap ${fmtUsd(c.mcap_usd)} &middot; TVL ${fmtUsd(c.tvl_usd)}</div><div class="comp-meta"><strong>${Number(c.ratio ?? c.mcap_tvl_ratio).toFixed(2)}x</strong> mcap/TVL</div></div>`).join('') +
      `</div></div>` +

      `<div class="drawer-card"><div class="roi-head"><span class="band-label" style="margin:0">FARMING ROI SIMULATOR &amp; 5-STEP PLAYBOOK</span><div class="cap-pills">` +
      [250, 1000, 2500, 5000].map((p) => `<button type="button" class="cap-pill${state.simCapital === p ? ' active' : ''}" data-cap="${p}">$${p.toLocaleString('en-US')}</button>`).join('') +
      `</div></div><div class="roi-grid">` +
      `<div class="farm-stat"><div class="farm-stat-k">Gross Airdrop</div><div class="farm-stat-v">$${econ.grossUsd.toFixed(2)}</div></div>` +
      `<div class="farm-stat"><div class="farm-stat-k">Gas + Slippage</div><div class="farm-stat-v">-$${econ.frictionUsd.toFixed(2)}</div></div>` +
      `<div class="farm-stat"><div class="farm-stat-k">Net EV / ROI</div><div class="farm-stat-v${econ.netUsd >= 0 ? ' pos' : ''}">${econ.netUsd >= 0 ? '+' : ''}$${econ.netUsd.toFixed(2)} (${econ.roiPct.toFixed(1)}%)</div></div>` +
      `<div class="farm-stat"><div class="farm-stat-k">Break-Even</div><div class="farm-stat-v">${econ.breakEvenUsd ? `$${econ.breakEvenUsd}` : 'N/A'}</div></div>` +
      `<div class="farm-stat"><div class="farm-stat-k">12w Effort EV</div><div class="farm-stat-v">$${econ.usdPerHour.toFixed(0)}/hr (${econ.totalMinutes12w}m)</div></div></div>` +
      `<div class="step-list">` +
      row.farm_plan.map((st) => {
        const done = Boolean(checks[st.step]);
        return `<label class="step-item${done ? ' done' : ''}"><input type="checkbox" class="step-check" data-step="${st.step}"${done ? ' checked' : ''}><div><div class="step-head"><span class="step-title">${st.step}. ${esc(st.title)}</span><span class="step-tags"><span class="step-tag cost">${esc(st.cost)}</span><span class="step-tag time">${esc(st.time)}</span></span></div><p class="step-desc">${esc(st.action)}</p></div></label>`;
      }).join('') + `</div></div>`;

    byId('detail-drawer').classList.remove('hidden');
    byId('drawer-backdrop').classList.remove('hidden');
    byId('btn-close-drawer').addEventListener('click', closeDetailDrawer);
    document.querySelectorAll('.cap-pill').forEach((b) => b.addEventListener('click', () => { state.simCapital = Number(b.getAttribute('data-cap')); renderProtocolDetail(slug); }));
    document.querySelectorAll('.step-check').forEach((cb) => cb.addEventListener('change', () => {
      const n = Number(cb.getAttribute('data-step'));
      (state.checkedSteps[row.slug] = state.checkedSteps[row.slug] || {})[n] = cb.checked;
      cb.closest('.step-item').classList.toggle('done', cb.checked);
    }));
  }

  function openDetailDrawer(slug) {
    state.selectedSlug = slug;
    const row = state.computedRows.find((r) => r.slug === slug);
    if (row && row.farm_summary.recommended_capital_usd) state.simCapital = row.farm_summary.recommended_capital_usd;
    renderProtocolDetail(slug);
    document.querySelectorAll('#radar-tbody tr').forEach((tr) => tr.classList.toggle('selected', tr.getAttribute('data-slug') === slug));
  }

  function closeDetailDrawer() {
    state.selectedSlug = null;
    byId('detail-drawer').classList.add('hidden');
    byId('drawer-backdrop').classList.add('hidden');
    document.querySelectorAll('#radar-tbody tr.selected').forEach((tr) => tr.classList.remove('selected'));
  }

  function renderLiveComps() {
    renderCompsScatterSvg();
    renderShrinkageChartSvg();
    const q = state.liveSearch.trim().toLowerCase();
    const list = DATA.live_comps.filter((c) => !q || `${c.name} ${c.symbol || ''} ${c.category} ${c.chains.join(' ')}`.toLowerCase().includes(q));
    byId('live-sub').innerHTML = `Showing <strong>${list.length}</strong> of ${DATA.counts.live_with_mcap} tokenized comparables (${DATA.counts.live_total} total live tokens separated from pre-token rankings) &middot; Global median <strong>${state.calibration.globalMedian.toFixed(3)}x</strong>`;
    byId('live-tbody').innerHTML = list.map((c, i) => {
      const cls = c.change_7d == null ? 'delta-flat' : c.change_7d > 0 ? 'delta-pos' : 'delta-neg';
      return `<tr><td class="col-rank mono">${i + 1}</td><td><strong>${esc(c.name)}</strong>${c.symbol ? ` <span class="chain-tag">${esc(c.symbol)}</span>` : ''}</td><td>${esc(c.category)}</td><td class="col-num mono">${fmtUsd(c.tvl_usd)}</td><td class="col-num mono"><strong>${fmtUsd(c.mcap_usd)}</strong></td><td class="col-num mono" style="color:#0F6B56;font-weight:700">${c.mcap_tvl_ratio.toFixed(2)}x</td><td class="col-num mono ${cls}">${fmtPct(c.change_7d)}</td><td>${esc(c.chains.slice(0, 3).join(', '))}${c.chains.length > 3 ? ` +${c.chains.length - 3}` : ''}</td></tr>`;
    }).join('');
  }

  function setView(view) {
    state.view = view;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const on = b.getAttribute('data-view') === view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    byId('sandbox-panel').classList.toggle('hidden', view !== 'sandbox' && view !== 'live');
    byId('view-radar').classList.toggle('hidden', view === 'live');
    byId('view-live').classList.toggle('hidden', view !== 'live');
  }

  function renderAll() {
    recalculateBoard();
    renderMastheadAndKpis();
    renderSectorChart();
    const rows = filterAndSortRows();
    renderOpportunityPlotSvg(rows);
    renderActiveFilters(rows);
    renderBoardTable(rows);
    renderLiveComps();
    if (state.selectedSlug) renderProtocolDetail(state.selectedSlug);
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => setView(b.getAttribute('data-view'))));
    byId('filter-search').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.querySelectorAll('#tier-segmented .seg-btn').forEach((btn) => btn.addEventListener('click', () => {
      state.tier = btn.getAttribute('data-tier');
      document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderAll();
    }));
    byId('filter-category').addEventListener('change', (e) => { state.category = e.target.value; renderAll(); });
    byId('filter-chain').addEventListener('change', (e) => { state.chain = e.target.value; renderAll(); });
    byId('filter-momentum').addEventListener('change', (e) => { state.momentum = e.target.value; renderAll(); });
    byId('sort-by').addEventListener('change', (e) => { [state.sortKey, state.sortDir] = e.target.value.split(':'); renderAll(); });
    document.querySelectorAll('#radar-table thead th[data-sort]').forEach((th) => th.addEventListener('click', () => {
      const k = th.getAttribute('data-sort');
      state.sortDir = state.sortKey === k ? (state.sortDir === 'desc' ? 'asc' : 'desc') : (k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc');
      state.sortKey = k;
      renderAll();
    }));
    byId('btn-clear-filters').addEventListener('click', () => {
      state.search = ''; state.tier = 'all'; state.category = 'all'; state.chain = 'all'; state.momentum = 'all';
      byId('filter-search').value = ''; byId('filter-category').value = 'all'; byId('filter-chain').value = 'all'; byId('filter-momentum').value = 'all';
      document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === 'all'));
      renderAll();
    });
    byId('live-search').addEventListener('input', (e) => { state.liveSearch = e.target.value; renderLiveComps(); });
    byId('drawer-backdrop').addEventListener('click', closeDetailDrawer);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.selectedSlug) closeDetailDrawer(); });

    const sliders = [
      ['sl-prior-weight', 'val-prior-weight', 'prior_weight', (v) => String(Math.round(Number(v)))],
      ['sl-growth-weight', 'val-growth-weight', 'growth_weight', (v) => Number(v).toFixed(2)],
      ['sl-maturity-span', 'val-maturity-span', 'maturity_span', (v) => Number(v).toFixed(2)],
      ['sl-chain-bonus', 'val-chain-bonus', 'chain_bonus_per_extra', (v) => `${Math.round(Number(v) * 100)}%`],
      ['sl-airdrop-share', 'val-airdrop-share', 'airdrop_share', (v) => `${(Number(v) * 100).toFixed(1)}%`],
    ];
    sliders.forEach(([id, out, key, fmt]) => byId(id).addEventListener('input', (e) => {
      state.params[key] = Number(e.target.value);
      byId(out).textContent = fmt(e.target.value);
      renderAll();
    }));
    byId('btn-reset-model').addEventListener('click', () => {
      state.params = { ...baseConfig };
      sliders.forEach(([id, out, key, fmt]) => { byId(id).value = String(baseConfig[key]); byId(out).textContent = fmt(baseConfig[key]); });
      renderAll();
    });
  }

  function applyHashState() {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    const p = new URLSearchParams(raw);
    if (p.has('tab')) setView(p.get('tab'));
    if (p.has('tier')) {
      state.tier = p.get('tier');
      document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === state.tier));
    }
    if (p.has('category')) { state.category = p.get('category'); byId('filter-category').value = state.category; }
    if (p.has('chain')) { state.chain = p.get('chain'); byId('filter-chain').value = state.chain; }
    if (p.has('momentum')) { state.momentum = p.get('momentum'); byId('filter-momentum').value = state.momentum; }
    renderAll();
    if (p.has('detail')) openDetailDrawer(p.get('detail'));
  }

  populateFilterMenus();
  bindEvents();
  renderAll();
  applyHashState();
})();
