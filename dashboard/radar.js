// Token Launch Radar interactive dashboard (vanilla JS, zero network, zero frameworks).
// Mirrors lib/model.ts Empirical-Bayes peer-calibrated formula so screenshots, board.json, and live sandbox agree.

(function initTokenRadar() {
  'use strict';

  const DATA = window.__RADAR_DATA__;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.body.innerHTML = '<div class="empty-state">Missing data.js — run node main.ts first.</div>';
    return;
  }

  const baseConfig = Object.assign({}, DATA.config);
  const state = {
    view: 'radar',
    search: '',
    tier: 'all',
    category: 'all',
    chain: 'all',
    momentum: 'all',
    sortKey: 'implied_value_usd',
    sortDir: 'desc',
    liveSearch: '',
    selectedSlug: null,
    checkedSteps: {},
    params: Object.assign({}, baseConfig),
    computedRows: [],
  };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'Unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y (' + days + 'd)';
    return days + 'd';
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Exact valuation equation mirroring lib/model.ts buildRadar().
  function computeImpliedValue(row, params) {
    const v = row.valuation;
    const clampedGrowth = clamp(row.change_7d ?? 0, params.growth_floor, params.growth_cap);
    const growthMult = 1 + params.growth_weight * Math.tanh(clampedGrowth / params.growth_scale);
    const usedAge = v.used_age_days;
    const ageRatio = Math.log(1 + Math.min(usedAge, params.maturity_max_days)) / Math.log(1 + params.maturity_max_days);
    const maturityMult = params.maturity_floor + params.maturity_span * ageRatio;
    const extraChains = Math.min(Math.max(row.chains.length - 1, 0), params.chain_bonus_max_extra);
    const chainMult = 1 + params.chain_bonus_per_extra * extraChains;
    const factor = growthMult * maturityMult * chainMult;

    const implied = Math.max(1, Math.round(row.tvl_usd * v.peer_multiple * factor));
    const bear = Math.max(1, Math.round(row.tvl_usd * v.peer_p25 * factor));
    const bull = Math.max(1, Math.round(row.tvl_usd * v.peer_p75 * factor));
    const estYield = row.tvl_usd > 0 ? Math.round(((implied * params.airdrop_share * 1000) / row.tvl_usd) * 100) / 100 : 0;

    return {
      implied_value_usd: implied,
      implied_bear_usd: bear,
      implied_bull_usd: bull,
      est_yield_per_1k_usd: estYield,
      growth_multiplier: Math.round(growthMult * 10000) / 10000,
      maturity_multiplier: Math.round(maturityMult * 10000) / 10000,
      chain_multiplier: Math.round(chainMult * 10000) / 10000,
    };
  }

  function isDefaultModel() {
    return (
      state.params.growth_weight === baseConfig.growth_weight &&
      state.params.maturity_span === baseConfig.maturity_span &&
      state.params.chain_bonus_per_extra === baseConfig.chain_bonus_per_extra &&
      state.params.airdrop_share === baseConfig.airdrop_share
    );
  }

  function recalculateBoard() {
    const useExact = isDefaultModel();
    const mapped = DATA.rows.map((row) => {
      if (useExact) {
        return Object.assign({}, row, { base_rank: row.rank, rank_delta: 0 });
      }
      const calc = computeImpliedValue(row, state.params);
      return Object.assign({}, row, {
        base_rank: row.rank,
        implied_value_usd: calc.implied_value_usd,
        implied_bear_usd: calc.implied_bear_usd,
        implied_bull_usd: calc.implied_bull_usd,
        est_yield_per_1k_usd: calc.est_yield_per_1k_usd,
        valuation: Object.assign({}, row.valuation, {
          growth_multiplier: calc.growth_multiplier,
          maturity_multiplier: calc.maturity_multiplier,
          chain_multiplier: calc.chain_multiplier,
        }),
      });
    });

    mapped.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
    mapped.forEach((r, idx) => {
      r.rank = idx + 1;
      r.rank_delta = r.base_rank - r.rank;
    });
    state.computedRows = mapped;
  }

  function filterAndSortRows() {
    const q = state.search.trim().toLowerCase();
    const filtered = state.computedRows.filter((r) => {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      if (state.momentum === 'pos' && !(r.change_7d !== null && r.change_7d >= 0.1)) return false;
      if (state.momentum === 'surge' && !(r.change_7d !== null && r.change_7d > 5)) return false;
      if (state.momentum === 'neg' && !(r.change_7d !== null && r.change_7d <= -0.1)) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const key = state.sortKey;
    const dir = state.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      let va;
      let vb;
      if (key === 'peer_multiple') {
        va = a.valuation.peer_multiple;
        vb = b.valuation.peer_multiple;
      } else if (key === 'name' || key === 'category') {
        return dir * String(a[key]).localeCompare(String(b[key]));
      } else {
        va = a[key] ?? -Infinity;
        vb = b[key] ?? -Infinity;
      }
      if (va === vb) return a.rank - b.rank;
      return dir * (va < vb ? -1 : 1);
    });

    return filtered;
  }

  function populateFilterMenus() {
    const catCounts = {};
    const chainCounts = {};
    for (const r of DATA.rows) {
      catCounts[r.category] = (catCounts[r.category] || 0) + 1;
      for (const c of r.chains) chainCounts[c] = (chainCounts[c] || 0) + 1;
    }

    const catSel = document.getElementById('filter-category');
    Object.entries(catCounts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([cat, cnt]) => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat + ' (' + cnt + ')';
        catSel.appendChild(opt);
      });

    const chainSel = document.getElementById('filter-chain');
    Object.entries(chainCounts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([ch, cnt]) => {
        const opt = document.createElement('option');
        opt.value = ch;
        opt.textContent = ch + ' (' + cnt + ')';
        chainSel.appendChild(opt);
      });
  }

  function renderMastheadAndKpis() {
    document.getElementById('tab-count-radar').textContent = String(DATA.counts.board_total);
    document.getElementById('tab-count-live').textContent = String(DATA.counts.live_with_mcap);
    document.getElementById('meta-snapshot').textContent =
      'DefiLlama · ' + DATA.as_of + ' · Floor ' + fmtUsd(DATA.floor_usd);
    document.getElementById('foot-source').textContent =
      'Source: ' + DATA.source + ' | Model: ' + DATA.config.version;

    const totalImplied = state.computedRows.reduce((s, r) => s + r.implied_value_usd, 0);
    const totalTvl = state.computedRows.reduce((s, r) => s + r.tvl_usd, 0);
    const wlImplied = state.computedRows
      .filter((r) => r.tier === 'watchlist')
      .reduce((s, r) => s + r.implied_value_usd, 0);

    const kpis = [
      {
        label: 'Watchlist & Early Coverage',
        value: DATA.counts.watchlist + ' / ' + DATA.counts.watchlist + ' (100%)',
        accent: true,
        sub: '+' + DATA.counts.early + ' below-floor early gems ranked (' + DATA.counts.board_total + ' total)',
      },
      {
        label: 'Total Implied Launch FDV',
        value: fmtUsd(totalImplied),
        accent: false,
        sub: fmtUsd(wlImplied) + ' watchlist · ' + fmtUsd(totalTvl) + ' tracked pre-token TVL',
      },
      {
        label: 'Peer-Calibrated Base Multiple',
        value: DATA.global_median_multiple.toFixed(3) + 'x',
        accent: false,
        sub: 'Shrunk from ' + DATA.counts.live_with_mcap + ' live-token mcap/TVL comparables',
      },
      {
        label: 'Live Tokens Separated',
        value: String(DATA.counts.live_total),
        accent: false,
        sub: 'Trading tokens excluded from board · ' + DATA.counts.excluded_wrapped_cex + ' CEX/bridges set aside',
      },
    ];

    document.getElementById('kpi-strip').innerHTML = kpis
      .map(
        (k) =>
          '<div class="kpi-card">' +
          '<div class="kpi-label">' + esc(k.label) + '</div>' +
          '<div class="kpi-value' + (k.accent ? ' accent' : '') + '">' + esc(k.value) + '</div>' +
          '<div class="kpi-sub">' + esc(k.sub) + '</div>' +
          '</div>',
      )
      .join('');

    const gw = state.params.growth_weight.toFixed(2);
    const ms = state.params.maturity_span.toFixed(2);
    const cb = Math.round(state.params.chain_bonus_per_extra * 100);
    document.getElementById('formula-eq').innerHTML =
      '<strong>Implied FDV</strong> = TVL &times; PeerMult<sub>sector</sub> &times; (1 + ' +
      gw +
      '&middot;tanh(&Delta;7d/45)) &times; (0.65 + ' +
      ms +
      '&middot;ln(1+age)/ln(1096)) &times; (1 + ' +
      cb +
      '%&middot;extraChains)';
  }

  function renderSectorChart() {
    const totals = {};
    for (const r of state.computedRows) {
      if (!totals[r.category]) totals[r.category] = { fdv: 0, count: 0 };
      totals[r.category].fdv += r.implied_value_usd;
      totals[r.category].count += 1;
    }
    const top = Object.entries(totals)
      .sort((a, b) => b[1].fdv - a[1].fdv)
      .slice(0, 5);
    const maxFdv = top.length > 0 ? top[0][1].fdv : 1;

    const el = document.getElementById('sector-chart');
    el.innerHTML = top
      .map(([cat, info]) => {
        const pct = Math.max(4, Math.round((info.fdv / maxFdv) * 100));
        const active = state.category === cat ? ' active' : '';
        return (
          '<button type="button" class="sector-row' + active + '" data-sector="' + esc(cat) + '">' +
          '<span class="sector-name">' + esc(cat) + ' (' + info.count + ')</span>' +
          '<span class="sector-track"><span class="sector-fill" style="width:' + pct + '%"></span></span>' +
          '<span class="sector-val">' + fmtUsd(info.fdv) + '</span>' +
          '</button>'
        );
      })
      .join('');

    el.querySelectorAll('.sector-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = btn.getAttribute('data-sector');
        state.category = state.category === sec ? 'all' : sec;
        document.getElementById('filter-category').value = state.category;
        renderAll();
      });
    });
  }

  function renderActiveFilters(rows) {
    const sumFdv = rows.reduce((s, r) => s + r.implied_value_usd, 0);
    const sumTvl = rows.reduce((s, r) => s + r.tvl_usd, 0);
    const wlCount = rows.filter((r) => r.tier === 'watchlist').length;
    document.getElementById('active-summary').innerHTML =
      'Showing <strong>' + rows.length + '</strong> of ' + state.computedRows.length +
      ' protocols (' + wlCount + ' watchlist) &middot; Filtered Implied FDV <strong>' + fmtUsd(sumFdv) +
      '</strong> &middot; TVL <strong>' + fmtUsd(sumTvl) + '</strong>';

    const chips = [];
    if (state.tier !== 'all') chips.push('Tier: ' + (state.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early <$50M'));
    if (state.category !== 'all') chips.push('Sector: ' + state.category);
    if (state.chain !== 'all') chips.push('Chain: ' + state.chain);
    if (state.momentum !== 'all') {
      const map = { pos: '7d > 0%', surge: '7d > +5%', neg: '7d < 0%' };
      chips.push('Momentum: ' + map[state.momentum]);
    }
    if (state.search.trim()) chips.push('Query: "' + state.search.trim() + '"');
    if (!isDefaultModel()) chips.push('Custom Sandbox Weights');

    document.getElementById('active-chips').innerHTML = chips
      .map((c) => '<span class="filter-chip">' + esc(c) + '</span>')
      .join('');
    document.getElementById('btn-clear-filters').classList.toggle('hidden', chips.length === 0);
  }

  function renderBoardTable(rows) {
    const tbody = document.getElementById('radar-tbody');
    const maxFdv = rows.length > 0 ? Math.max(...rows.map((r) => r.implied_value_usd)) : 1;

    document.querySelectorAll('#radar-table thead th[data-sort]').forEach((th) => {
      const k = th.getAttribute('data-sort');
      th.classList.toggle('sorted', k === state.sortKey);
    });

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No pre-token protocols match the current filters.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((r) => {
        const pctWidth = Math.max(3, Math.round((r.implied_value_usd / maxFdv) * 100));
        const deltaCls = r.change_7d === null ? 'delta-flat' : r.change_7d > 0 ? 'delta-pos' : r.change_7d < 0 ? 'delta-neg' : 'delta-flat';
        const chainHtml = r.chains
          .slice(0, 3)
          .map((c) => '<span class="chain-tag">' + esc(c) + '</span>')
          .join('') + (r.chains.length > 3 ? '<span class="chain-tag">+' + (r.chains.length - 3) + '</span>' : '');
        const rankShift =
          r.rank_delta > 0
            ? '<span class="rank-delta up">▲' + r.rank_delta + '</span>'
            : r.rank_delta < 0
              ? '<span class="rank-delta dn">▼' + Math.abs(r.rank_delta) + '</span>'
              : '';
        const selectedCls = state.selectedSlug === r.slug ? ' selected' : '';
        return (
          '<tr class="' + selectedCls + '" data-slug="' + esc(r.slug) + '">' +
          '<td class="col-rank"><span class="rank-num">' + r.rank + '</span>' + rankShift + '</td>' +
          '<td><div class="proto-cell"><div class="proto-top"><span class="proto-name">' + esc(r.name) + '</span>' +
          '<span class="badge-tier ' + r.tier + '">' + (r.tier === 'watchlist' ? 'Watchlist' : 'Early') + '</span></div>' +
          '<div class="chain-list">' + chainHtml + '</div></div></td>' +
          '<td><span class="cat-pill">' + esc(r.category) + '</span></td>' +
          '<td class="col-num mono">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="col-num mono ' + deltaCls + '">' + fmtPct(r.change_7d) + '</td>' +
          '<td class="col-num mono">' + fmtAge(r.age_days) + '</td>' +
          '<td class="col-num mono">' + r.valuation.peer_multiple.toFixed(2) + 'x</td>' +
          '<td><div class="fdv-wrap"><div class="fdv-top"><span class="fdv-val">' + fmtUsd(r.implied_value_usd) + '</span>' +
          '<span class="fdv-range">' + fmtUsd(r.implied_bear_usd) + '–' + fmtUsd(r.implied_bull_usd) + '</span></div>' +
          '<div class="fdv-bar"><div class="fdv-bar-fill" style="width:' + pctWidth + '%"></div></div></div></td>' +
          '<td class="col-num"><span class="yield-pill">$' + r.est_yield_per_1k_usd.toFixed(0) + '</span></td>' +
          '<td><button type="button" class="farm-btn" data-open="' + esc(r.slug) + '">5 steps · ' + esc(r.farm_summary.est_gas) + '</button></td>' +
          '</tr>'
        );
      })
      .join('');

    tbody.querySelectorAll('tr[data-slug]').forEach((tr) => {
      tr.addEventListener('click', () => openDetailDrawer(tr.getAttribute('data-slug')));
    });
  }

  function renderValuationRangeSvg(row) {
    const lo = Math.min(row.implied_bear_usd, row.implied_value_usd);
    const hi = Math.max(row.implied_bull_usd, row.implied_value_usd, lo + 1);
    const pos = clamp(((row.implied_value_usd - lo) / (hi - lo)) * 100, 6, 94);
    return (
      '<svg viewBox="0 0 400 22" width="100%" height="22" aria-label="Bear to bull valuation range">' +
      '<rect x="0" y="9" width="400" height="5" rx="2.5" fill="#EFECE4"/>' +
      '<rect x="12" y="9" width="376" height="5" rx="2.5" fill="#B6DFD1"/>' +
      '<circle cx="' + (12 + (pos / 100) * 376).toFixed(1) + '" cy="11.5" r="6" fill="#0F6B56" stroke="#FFFFFF" stroke-width="2"/>' +
      '</svg>'
    );
  }

  function renderProtocolDetail(slug) {
    const row = state.computedRows.find((r) => r.slug === slug);
    if (!row) return;
    const catInfo = DATA.categories[row.category];
    const comps = catInfo && catInfo.top_comps.length > 0 ? catInfo.top_comps : DATA.live_comps.slice(0, 3);
    const compHeading =
      catInfo && catInfo.peer_count > 0
        ? 'Sector Live Comps (' + catInfo.peer_count + ' tokenized ' + row.category + ' peers · raw median ' + catInfo.raw_median.toFixed(2) + 'x)'
        : 'Global Live Comps (no tokenized ' + row.category + ' peers · shrunk to global median ' + DATA.global_median_multiple.toFixed(2) + 'x)';

    const v = row.valuation;
    const checks = state.checkedSteps[row.slug] || {};

    const html =
      '<div class="drawer-head">' +
      '<div>' +
      '<span class="badge-tier ' + row.tier + '">' + (row.tier === 'watchlist' ? 'Watchlist ≥$50M' : 'Early Radar <$50M') + '</span> ' +
      '<span class="cat-pill">' + esc(row.category) + '</span>' +
      '<h2 class="drawer-title" id="drawer-title">#' + row.rank + ' ' + esc(row.name) + '</h2>' +
      '<div class="drawer-slug">' + esc(row.slug) + ' &middot; Records no token on DefiLlama (' + DATA.as_of + ') &middot; ' + esc(row.chains.join(', ')) + '</div>' +
      '</div>' +
      '<button type="button" class="btn-close" id="btn-close-drawer" aria-label="Close detail">&times;</button>' +
      '</div>' +

      '<div class="drawer-card">' +
      '<div class="band-label">IMPLIED LAUNCH VALUATION &amp; FACTOR WATERFALL</div>' +
      '<div class="val-hero">' +
      '<div class="val-big">' + fmtUsd(row.implied_value_usd) + '</div>' +
      '<div class="mono">Est. Airdrop Yield: <strong style="color:#0F6B56">$' + row.est_yield_per_1k_usd.toFixed(2) + ' / $1K</strong> (' + (state.params.airdrop_share * 100).toFixed(1) + '% TGE pool)</div>' +
      '</div>' +
      '<div class="val-range-wrap">' + renderValuationRangeSvg(row) +
      '<div class="range-labels"><span>Bear P25: ' + fmtUsd(row.implied_bear_usd) + '</span>' +
      '<span>Base Model: ' + fmtUsd(row.implied_value_usd) + '</span>' +
      '<span>Bull P75: ' + fmtUsd(row.implied_bull_usd) + '</span></div></div>' +
      '<div class="waterfall">' +
      '<div class="wf-cell"><div class="wf-lbl">Snapshot TVL</div><div class="wf-num">' + fmtUsd(row.tvl_usd) + '</div><div class="wf-sub">DefiLlama</div></div>' +
      '<div class="wf-cell"><div class="wf-lbl">Peer Mult</div><div class="wf-num">' + v.peer_multiple.toFixed(3) + 'x</div><div class="wf-sub">n=' + v.peer_count + ' peers</div></div>' +
      '<div class="wf-cell"><div class="wf-lbl">7d Momentum</div><div class="wf-num">' + v.growth_multiplier.toFixed(3) + 'x</div><div class="wf-sub">' + fmtPct(row.change_7d) + ' 7d</div></div>' +
      '<div class="wf-cell"><div class="wf-lbl">Maturity</div><div class="wf-num">' + v.maturity_multiplier.toFixed(3) + 'x</div><div class="wf-sub">' + (row.age_days !== null ? row.age_days + 'd live' : 'median ' + v.used_age_days + 'd') + '</div></div>' +
      '<div class="wf-cell"><div class="wf-lbl">Chains</div><div class="wf-num">' + v.chain_multiplier.toFixed(2) + 'x</div><div class="wf-sub">' + row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's') + '</div></div>' +
      '</div>' +
      '</div>' +

      '<div class="drawer-card">' +
      '<div class="band-label">' + esc(compHeading) + '</div>' +
      '<div class="comps-list">' +
      comps
        .map(
          (c) =>
            '<div class="comp-chip">' +
            '<div class="comp-name">' + esc(c.name) + (c.symbol ? ' (' + esc(c.symbol) + ')' : '') + '</div>' +
            '<div class="comp-meta">MCap ' + fmtUsd(c.mcap_usd) + ' &middot; TVL ' + fmtUsd(c.tvl_usd) + '</div>' +
            '<div class="comp-meta"><strong>' + Number(c.ratio ?? c.mcap_tvl_ratio).toFixed(2) + 'x</strong> mcap/TVL</div>' +
            '</div>',
        )
        .join('') +
      '</div>' +
      '</div>' +

      '<div class="drawer-card">' +
      '<div class="band-label">CONCRETE FARMING PLAYBOOK (5 STEPS · COST &amp; TIME)</div>' +
      '<div class="farm-meta-row">' +
      '<div class="farm-stat"><div class="farm-stat-k">Target Capital</div><div class="farm-stat-v">' + esc(row.farm_summary.capital_range) + '</div></div>' +
      '<div class="farm-stat"><div class="farm-stat-k">Est. Total Gas</div><div class="farm-stat-v">' + esc(row.farm_summary.est_gas) + '</div></div>' +
      '<div class="farm-stat"><div class="farm-stat-k">Initial Setup</div><div class="farm-stat-v">' + esc(row.farm_summary.setup_time) + '</div></div>' +
      '<div class="farm-stat"><div class="farm-stat-k">Maintenance</div><div class="farm-stat-v">' + esc(row.farm_summary.cadence) + '</div></div>' +
      '</div>' +
      '<div class="step-list">' +
      row.farm_plan
        .map((st) => {
          const done = Boolean(checks[st.step]);
          return (
            '<label class="step-item' + (done ? ' done' : '') + '">' +
            '<input type="checkbox" class="step-check" data-step="' + st.step + '"' + (done ? ' checked' : '') + '>' +
            '<div>' +
            '<div class="step-head">' +
            '<span class="step-title">' + st.step + '. ' + esc(st.title) + '</span>' +
            '<span class="step-tags">' +
            '<span class="step-tag cost">' + esc(st.cost) + '</span>' +
            '<span class="step-tag time">' + esc(st.time) + '</span>' +
            '</span>' +
            '</div>' +
            '<p class="step-desc">' + esc(st.action) + '</p>' +
            '</div>' +
            '</label>'
          );
        })
        .join('') +
      '</div>' +
      '</div>';

    const drawer = document.getElementById('detail-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    document.getElementById('drawer-content').innerHTML = html;
    drawer.classList.remove('hidden');
    backdrop.classList.remove('hidden');

    document.getElementById('btn-close-drawer').addEventListener('click', closeDetailDrawer);
    drawer.querySelectorAll('.step-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const n = Number(cb.getAttribute('data-step'));
        state.checkedSteps[row.slug] = state.checkedSteps[row.slug] || {};
        state.checkedSteps[row.slug][n] = cb.checked;
        cb.closest('.step-item').classList.toggle('done', cb.checked);
      });
    });
  }

  function openDetailDrawer(slug) {
    state.selectedSlug = slug;
    renderProtocolDetail(slug);
    document.querySelectorAll('#radar-tbody tr').forEach((tr) => {
      tr.classList.toggle('selected', tr.getAttribute('data-slug') === slug);
    });
  }

  function closeDetailDrawer() {
    state.selectedSlug = null;
    document.getElementById('detail-drawer').classList.add('hidden');
    document.getElementById('drawer-backdrop').classList.add('hidden');
    document.querySelectorAll('#radar-tbody tr.selected').forEach((tr) => tr.classList.remove('selected'));
  }

  function renderLiveComps() {
    const q = state.liveSearch.trim().toLowerCase();
    const list = DATA.live_comps.filter((c) => {
      if (!q) return true;
      return (c.name + ' ' + (c.symbol || '') + ' ' + c.category + ' ' + c.chains.join(' ')).toLowerCase().includes(q);
    });
    document.getElementById('live-sub').textContent =
      'Showing ' + list.length + ' of ' + DATA.counts.live_with_mcap + ' live-token protocols with reported market cap (' +
      DATA.counts.live_total + ' total live tokens separated from pre-token rankings). Global median MCap/TVL: ' +
      DATA.global_median_multiple.toFixed(3) + 'x.';

    document.getElementById('live-tbody').innerHTML = list
      .map((c, idx) => {
        const deltaCls = c.change_7d === null ? 'delta-flat' : c.change_7d > 0 ? 'delta-pos' : 'delta-neg';
        return (
          '<tr>' +
          '<td class="col-rank mono">' + (idx + 1) + '</td>' +
          '<td><strong>' + esc(c.name) + '</strong>' + (c.symbol ? ' <span class="chain-tag">' + esc(c.symbol) + '</span>' : '') + '</td>' +
          '<td>' + esc(c.category) + '</td>' +
          '<td class="col-num mono">' + fmtUsd(c.tvl_usd) + '</td>' +
          '<td class="col-num mono"><strong>' + fmtUsd(c.mcap_usd) + '</strong></td>' +
          '<td class="col-num mono" style="color:#0F6B56;font-weight:700">' + c.mcap_tvl_ratio.toFixed(2) + 'x</td>' +
          '<td class="col-num mono ' + deltaCls + '">' + fmtPct(c.change_7d) + '</td>' +
          '<td>' + esc(c.chains.slice(0, 3).join(', ')) + (c.chains.length > 3 ? ' +' + (c.chains.length - 3) : '') + '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function renderAll() {
    recalculateBoard();
    renderMastheadAndKpis();
    renderSectorChart();
    const rows = filterAndSortRows();
    renderActiveFilters(rows);
    renderBoardTable(rows);
    renderLiveComps();
    if (state.selectedSlug) renderProtocolDetail(state.selectedSlug);
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        state.view = view;
        document.querySelectorAll('.tab-btn').forEach((b) => {
          const active = b.getAttribute('data-view') === view;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.getElementById('sandbox-panel').classList.toggle('hidden', view !== 'sandbox');
        document.getElementById('view-radar').classList.toggle('hidden', view === 'live');
        document.getElementById('view-live').classList.toggle('hidden', view !== 'live');
      });
    });

    document.getElementById('filter-search').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderAll();
    });

    document.querySelectorAll('#tier-segmented .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tier = btn.getAttribute('data-tier');
        document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderAll();
      });
    });

    document.getElementById('filter-category').addEventListener('change', (e) => {
      state.category = e.target.value;
      renderAll();
    });

    document.getElementById('filter-chain').addEventListener('change', (e) => {
      state.chain = e.target.value;
      renderAll();
    });

    document.getElementById('filter-momentum').addEventListener('change', (e) => {
      state.momentum = e.target.value;
      renderAll();
    });

    document.getElementById('sort-by').addEventListener('change', (e) => {
      const parts = e.target.value.split(':');
      state.sortKey = parts[0];
      state.sortDir = parts[1] || 'desc';
      renderAll();
    });

    document.querySelectorAll('#radar-table thead th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.getAttribute('data-sort');
        if (state.sortKey === k) {
          state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.sortKey = k;
          state.sortDir = k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc';
        }
        renderAll();
      });
    });

    document.getElementById('btn-clear-filters').addEventListener('click', () => {
      state.search = '';
      state.tier = 'all';
      state.category = 'all';
      state.chain = 'all';
      state.momentum = 'all';
      document.getElementById('filter-search').value = '';
      document.getElementById('filter-category').value = 'all';
      document.getElementById('filter-chain').value = 'all';
      document.getElementById('filter-momentum').value = 'all';
      document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === 'all'));
      renderAll();
    });

    document.getElementById('live-search').addEventListener('input', (e) => {
      state.liveSearch = e.target.value;
      renderLiveComps();
    });

    document.getElementById('drawer-backdrop').addEventListener('click', closeDetailDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.selectedSlug) closeDetailDrawer();
    });

    const sliders = [
      { id: 'sl-growth-weight', out: 'val-growth-weight', key: 'growth_weight', fmt: (v) => Number(v).toFixed(2) },
      { id: 'sl-maturity-span', out: 'val-maturity-span', key: 'maturity_span', fmt: (v) => Number(v).toFixed(2) },
      { id: 'sl-chain-bonus', out: 'val-chain-bonus', key: 'chain_bonus_per_extra', fmt: (v) => Math.round(Number(v) * 100) + '%' },
      { id: 'sl-airdrop-share', out: 'val-airdrop-share', key: 'airdrop_share', fmt: (v) => (Number(v) * 100).toFixed(1) + '%' },
    ];
    sliders.forEach((s) => {
      const el = document.getElementById(s.id);
      el.addEventListener('input', () => {
        state.params[s.key] = Number(el.value);
        document.getElementById(s.out).textContent = s.fmt(el.value);
        renderAll();
      });
    });

    document.getElementById('btn-reset-model').addEventListener('click', () => {
      state.params = Object.assign({}, baseConfig);
      sliders.forEach((s) => {
        document.getElementById(s.id).value = String(baseConfig[s.key]);
        document.getElementById(s.out).textContent = s.fmt(baseConfig[s.key]);
      });
      renderAll();
    });
  }

  function applyHashState() {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    const params = new URLSearchParams(raw);
    if (params.has('tier')) {
      state.tier = params.get('tier');
      document.querySelectorAll('#tier-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tier') === state.tier));
    }
    if (params.has('category')) {
      state.category = params.get('category');
      document.getElementById('filter-category').value = state.category;
    }
    if (params.has('chain')) {
      state.chain = params.get('chain');
      document.getElementById('filter-chain').value = state.chain;
    }
    if (params.has('momentum')) {
      state.momentum = params.get('momentum');
      document.getElementById('filter-momentum').value = state.momentum;
    }
    if (params.has('sort')) {
      const parts = params.get('sort').split(':');
      state.sortKey = parts[0];
      state.sortDir = parts[1] || 'desc';
      document.getElementById('sort-by').value = state.sortKey + ':' + state.sortDir;
    }
    renderAll();
    if (params.has('detail')) openDetailDrawer(params.get('detail'));
  }

  populateFilterMenus();
  bindEvents();
  renderAll();
  applyHashState();
})();
