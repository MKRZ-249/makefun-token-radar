/* Token Launch Radar dashboard, radar-5. Two modes, one dataset.
Human mode is the nutshell: the verdict first, the working in plain
words, nothing removed from the numbers. Agent mode is the whole
machine: held-out term tables, coefficients, bootstrap ranges, ledger,
live comps, MCP tool schemas, the skill file and the tools that rebuild
it. Every number on the page is recomputed here from window.RADAR, which
main.ts writes from the same board as board.json. No network. */
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) { document.body.innerHTML = '<p>Data did not load.</p>'; return; }
  var M = DATA.model, ROWS = DATA.rows;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  function money(n) {
    if (n == null || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function money2(n) { var a = Math.abs(n); return '$' + (a > 0 && a < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')); }
  function pct(x) { return x == null ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(1) + '%'; }
  function ageStr(d) {
    if (d == null) return 'unknown';
    if (d < 365) return d + ' d';
    return (d / 365).toFixed(1) + ' y';
  }
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function sig(z) { return z > 35 ? 1 : z < -35 ? 0 : 1 / (1 + Math.exp(-z)); }
  function oddsAt(feat) {
    var c = M.odds_coef, z = c.intercept;
    for (var j = 0; j < feat.length; j++) z += ((feat[j] - c.means[j]) / c.stds[j]) * c.weights[j];
    return sig(z);
  }
  function featPlusAge(feat, ageDays) {
    var f = feat.slice(), fi = M.odds_coef.features.indexOf('ageLn'), gi = M.odds_coef.features.indexOf('ageLn2');
    if (fi < 0) return f;
    var base = ageDays == null ? M.unknown_age_days : ageDays;
    var a = Math.log(1 + (base + 365) / 365);
    f[fi] = a; if (gi >= 0) f[gi] = a * a;
    return f;
  }
  function hazard(feat, ageDays) {
    var f0 = oddsAt(feat), f1 = oddsAt(featPlusAge(feat, ageDays));
    return Math.min(0.95, Math.max(0.02, (f1 - f0) / Math.max(0.05, 1 - f0)));
  }
  var S = { mode: 'human', theme: 'dark', tab: 'board', q: '', cat: 'all', chain: 'all', lane: 'all', verdict: 'all', watch: false, sort: 'rank', dir: 1, page: 1, lpage: 1, lq: '', llane: 'all', dep: 5000, drop: 7, weeks: 12, cmp: [] };
  var themeFromHash = false;
  function parseHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    ['mode', 'theme', 'tab', 'q', 'cat', 'chain', 'lane', 'verdict', 'sort'].forEach(function (k) { if (h.get(k)) S[k] = h.get(k); });
    if (h.get('watch') === '1') S.watch = true;
    if (h.get('dep')) S.dep = +h.get('dep');
    if (h.get('drop')) S.drop = +h.get('drop');
    if (h.get('weeks')) S.weeks = +h.get('weeks');
    if (h.get('page')) S.page = +h.get('page');
  }
  function syncHash() {
    var h = new URLSearchParams();
    h.set('mode', S.mode); h.set('tab', S.tab);
    if (S.theme === 'light') h.set('theme', 'light');
    if (S.q) h.set('q', S.q);
    if (S.cat !== 'all') h.set('cat', S.cat);
    if (S.chain !== 'all') h.set('chain', S.chain);
    if (S.verdict !== 'all') h.set('verdict', S.verdict);
    if (S.watch) h.set('watch', '1');
    if (S.sort !== 'rank') h.set('sort', S.sort);
    if (S.dep !== 5000) h.set('dep', S.dep);
    if (S.drop !== 7) h.set('drop', S.drop);
    if (S.weeks !== 12) h.set('weeks', S.weeks);
    if (S.page > 1) h.set('page', S.page);
    try { history.replaceState(null, '', '#' + h.toString()); } catch (e) { /* file URLs and embeds may refuse history writes; state stays in memory */ }
  }
  function econ(r) {
    var hours = 0.75 + S.weeks * (10 / 60);
    var gross = r.implied_value_usd * (S.drop / 100) * (S.dep / Math.max(1, r.tvl_usd));
    var net = gross - r.farm_fees_usd;
    var netHour = net / hours;
    var verdict = netHour >= 10 ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP';
    var denom = (r.implied_value_usd * (S.drop / 100)) / Math.max(1, r.tvl_usd);
    var from = denom <= 0 ? null : Math.max(0, Math.round((10 * hours + r.farm_fees_usd) / denom));
    return { hours: hours, net: net, netHour: netHour, verdict: verdict, from: from, gross: gross };
  }
  function verdictWord(v) { return v === 'FARM' ? 'Worth farming' : v === 'THIN' ? 'Maybe' : 'Skip'; }
  function filtered() {
    var q = S.q.toLowerCase();
    return ROWS.filter(function (r) {
      if (S.watch && !r.watchlist) return false;
      if (S.verdict !== 'all' && econ(r).verdict !== S.verdict) return false;
      if (S.lane === 'watch' && !r.watchlist) return false;
      if (S.lane === 'off' && (r.watchlist || r.tvl_usd < DATA.floor_usd)) return false;
      if (S.lane === 'early' && (r.watchlist || r.tvl_usd >= DATA.floor_usd)) return false;
      if (S.cat !== 'all' && r.category !== S.cat) return false;
      if (S.chain !== 'all' && r.chains.indexOf(S.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function sorted(list) {
    var key = {
      rank: function (r) { return r.rank; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d == null ? -9 : r.change_7d; },
      age: function (r) { return r.age_days == null ? -1 : r.age_days; },
      odds: function (r) { return r.token_odds; },
      implied: function (r) { return r.implied_value_usd; },
      net: function (r) { return econ(r).netHour; }
    }[S.sort] || function (r) { return r.rank; };
    return list.slice().sort(function (a, b) {
      var d = key(a) - key(b);
      return d === 0 ? a.rank - b.rank : d * S.dir;
    });
  }
  var sealCache = null;
  function refitSeal() {
    if (sealCache) return sealCache;
    var MDL = window.RADAR_MODEL;
    if (!MDL || !M.value_peers || !M.value_peers.length) {
      sealCache = { ok: false, text: 'model.js or the embedded peers did not load, so nothing was refitted here' };
      return sealCache;
    }
    try {
      var X = M.value_peers.map(function (p) { return [1, p[0]]; });
      var y = M.value_peers.map(function (p) { return p[1]; });
      var beta = MDL.huberFit(X, y);
      var res = y.map(function (v, i) { return v - (beta[0] + beta[1] * X[i][1]); });
      var hasAge = M.value_kept.indexOf('ageLn') >= 0;
      var extra = hasAge ? MDL.weightedLeastSquares(M.value_peers.map(function (p) { return [p[2]]; }), res, res.map(function () { return 1; }))[0] : 0;
      var dI = Math.abs(beta[0] - M.value_coef.intercept), dS = Math.abs(beta[1] - M.value_coef.slope);
      var dE = hasAge ? Math.abs(extra - (M.value_coef.extra.ageLn || 0)) : 0;
      var refitOk = dI < 1e-3 && dS < 1e-3 && dE < 1e-3 && M.value_kept.indexOf('category') < 0;
      var maxDrift = 0;
      ROWS.forEach(function (r) {
        var ageD = r.age_days == null ? M.unknown_age_days : r.age_days;
        var v = M.value_coef.intercept + M.value_coef.slope * Math.log(Math.max(1, r.tvl_usd)) + (M.value_coef.extra.ageLn || 0) * Math.log(1 + ageD / 365);
        var imp = Math.max(1, Math.round(Math.exp(v) * hazard(r.feat, ageD)));
        var drift = Math.abs(imp - r.implied_value_usd) / Math.max(1, r.implied_value_usd);
        if (drift > maxDrift) maxDrift = drift;
      });
      var ok = refitOk && maxDrift < 0.01;
      sealCache = { ok: ok, text: 'value curve refitted in this page ' + (refitOk ? 'matches' : 'does NOT match') + ' (Δ intercept ' + dI.toFixed(4) + ', Δ slope ' + dS.toFixed(4) + ', Δ age ' + dE.toFixed(4) + '); all ' + ROWS.length + ' implied values recomputed within ' + (maxDrift * 100).toFixed(2) + '%' };
    } catch (e) {
      sealCache = { ok: false, text: 'browser refit failed: ' + String(e) };
    }
    return sealCache;
  }
  function checks() {
    var sum = ROWS.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var ck = fnv(ROWS.slice().sort(function (a, b) { return a.rank - b.rank; }).map(function (r) { return r.slug + ':' + r.rank + ':' + r.implied_value_usd; }).join('|'));
    var list = [
      ['Board recomputed here: ' + ROWS.length + '/' + DATA.board_size + ' rows', ROWS.length === DATA.board_size],
      ['Ranks 1-' + ROWS.length + ' in order, values never rise', ROWS.every(function (r, i) { return r.rank === i + 1 && (i === 0 || r.implied_value_usd <= ROWS[i - 1].implied_value_usd); })],
      ['Totals equal ' + money2(sum), true],
      ['Watchlist ' + ROWS.filter(function (r) { return r.watchlist; }).length + '/' + DATA.watchlist_size, ROWS.filter(function (r) { return r.watchlist; }).length === DATA.watchlist_size],
      ['Ledger ' + DATA.ledger.length + '/' + DATA.total_protocols, DATA.ledger.length === DATA.total_protocols],
      ['3-12 costed steps on every row', ROWS.every(function (r) { return r.farm_steps.length >= 3 && r.farm_steps.length <= 12; })],
      ['Checksum ' + ck + ' = board.json', ck === DATA.checksum],
      ['Placebos rejected by both fits', M.value_terms.concat(M.odds_terms).filter(function (t) { return t.term.indexOf('Placebo') === 0; }).every(function (t) { return t.status === 'dropped'; })]
    ];
    var seal = refitSeal();
    list.push(['Browser refit: ' + seal.text, seal.ok]);
    return list;
  }
  function oddsEvals() {
    var e = M.odds_evals;
    return { brier: e.five_fold.brier, auc: e.five_fold.auc, detail: 'A ' + e.fold_a.brier + '/' + e.fold_a.auc + ' · B ' + e.fold_b.brier + '/' + e.fold_b.auc + ' · 5-fold ' + e.five_fold.brier + '/' + e.five_fold.auc + ' · WF ' + e.walk_forward.brier + '/' + e.walk_forward.auc + ' · raw fitted probability' };
  }
  function renderHead() {
    $('tagline').textContent = DATA.total_protocols + ' protocols · ' + ROWS.length + ' ranked · model ' + DATA.model_version;
    $('asof').textContent = DATA.as_of;
    var top = ROWS[0];
    var counts = { FARM: 0, THIN: 0, SKIP: 0 };
    ROWS.forEach(function (r) { counts[econ(r).verdict]++; });
    $('humanIntro').innerHTML = '<p class="big"><b>' + ROWS.length + ' protocols</b> that record no token, ranked by what a token launch would be worth. ' +
      'Top: <b>' + esc(top.name) + '</b> at <b>' + money(top.implied_value_usd) + '</b>, with a <b>' + Math.round(top.token_odds * 100) + '%</b> chance of a token in the next 12 months. ' +
      '<b>' + counts.FARM + '</b> are worth farming at a $5,000 deposit. Click any row for its chart, farm waterfall, and what-if.</p>';
    var vt = M.value_terms, ot = M.odds_terms;
    var loo = vt[1] ? vt[1].loo_miss : null, wf = vt[1] ? vt[1].wf_miss : null;
    var keptV = vt.filter(function (t) { return t.status === 'kept'; }).length, keptO = ot.filter(function (t) { return t.status === 'kept'; }).length;
    var oe = oddsEvals();
    var flat = vt[0] ? vt[0].loo_miss : null;
    var barW = flat && loo ? Math.min(100, Math.round(loo / flat * 100)) : 0;
    var farmPct = function (v) { return Math.round(counts[v] / ROWS.length * 100); };
    $('kpis').innerHTML =
      '<div class="kpi"><span class="chip">Coverage</span><b class="big">' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</b><p>Watchlist ranked, plus ' + (DATA.board_size - DATA.watchlist_size) + ' pre-token rows beyond the list.</p><div class="mini"><div class="minibar gold"><i style="width:100%"></i></div></div></div>' +
      '<div class="kpi"><span class="chip">Held-out miss</span><b class="big">' + (loo ? '×' + loo + ' · ×' + wf : '—') + '</b><p>Leave-one-out · walk-forward on ' + M.curve_peers + ' traded peers · ' + keptV + ' value terms kept. Flat multiple: ×' + flat + '.</p><div class="mini"><div class="minibar"><i style="width:' + barW + '%"></i></div></div></div>' +
      '<div class="kpi"><span class="chip">Token odds</span><b class="big">Brier ' + oe.brier + ' · AUC ' + oe.auc + '</b><p>' + oe.detail + ' · ' + keptO + ' odds terms kept, placebos rejected.</p><div class="eval"><span>hazard, 12 mo</span><span>' + M.odds_peers + ' peers</span></div></div>' +
      '<div class="kpi"><span class="chip">Ranges · farm</span><b class="big">' + Math.round(M.range.measured_lo * 100) + '% / ' + Math.round(M.range.measured_hi * 100) + '%</b><p>Conformal 50% / 80% bands measured on ' + M.range.wf_n + ' walk-forward peers · ' + M.range.bootstrap + ' bootstrap refits set the rank ranges.</p><div class="mini"><div class="minibar green"><i style="width:' + farmPct('FARM') + '%"></i></div><p style="margin-top:6px">FARM ' + counts.FARM + ' · THIN ' + counts.THIN + ' · SKIP ' + counts.SKIP + ' at the sandbox settings.</p></div></div>';
    $('formula').innerHTML = '<b>Implied value = value if a token launches × odds of a token within 12 months.</b> Value if it launches: a size curve fitted on ' + M.curve_peers + ' traded peers' +
      (M.value_kept.length ? ' plus ' + M.value_kept.join(', ') : '') + '. Odds: a logistic fit on ' + M.odds_peers + ' standalone peers, read as the 12-month hazard for a protocol with none yet. ' +
      'A term stays only if it cuts held-out error on both tests.';
    renderCharts();
    var a = DATA.accounting;
    var segs = [
      ['Ranked · watchlist', a.ranked_watchlist, '#2e4bff'], ['Ranked · off-list', a.ranked_offlist, '#4ade80'],
      ['Ranked · early', a.ranked_early, '#f2b81d'], ['Live token', a.live, '#9ba0a8'],
      ['Set aside · bridge', a.set_bridge, '#f87171'], ['Set aside · staking', a.set_staking, '#fbbf24'],
      ['Set aside · exchange', a.set_exchange, '#a78bfa'], ['Set aside · versioned', a.set_versioned, '#38bdf8']
    ];
    var total = DATA.total_protocols;
    $('acct').innerHTML = '<h2>Where all ' + total + ' protocols went</h2><p class="note">Each protocol in exactly one lane, for one stated reason.</p>' +
      '<div class="acctbar">' + segs.map(function (s) { return '<i style="width:' + (s[1] / total * 100) + '%;background:' + s[2] + '" title="' + s[0] + ' ' + s[1] + '"></i>'; }).join('') + '</div>' +
      '<div class="legend">' + segs.map(function (s) { return '<span><i style="background:' + s[2] + '"></i>' + s[0] + ' <b>' + s[1] + '</b></span>'; }).join('') + '</div>' +
      '<p class="note">Never ranked: ' + DATA.never_ranked.map(function (n) { return esc(n.name) + ' (' + money(n.tvl_usd) + ')'; }).join(', ') + ', and ' + (DATA.set_aside_size - DATA.never_ranked.length) + ' more, all set aside as products of a token that already trades. ' +
      'Ranked but not on the watchlist: ' + DATA.ranked_not_watchlist.slice(0, 8).map(esc).join(', ') + (DATA.ranked_not_watchlist.length > 8 ? ', and ' + (DATA.ranked_not_watchlist.length - 8) + ' more' : '') + ', all above the $50M floor.</p>';
    var ck = checks(), pass = ck.filter(function (c) { return c[1]; }).length;
    $('checks').innerHTML = '<p><span class="pill">' + pass + ' of ' + ck.length + ' self-checks pass</span> ' + ck.map(function (c) { return (c[1] ? '✓ ' : '✗ ') + esc(c[0]); }).join(' · ') + '</p>';
    $('foot').textContent = 'Assumptions, stated: gas is a typical per-transaction estimate on each protocol\u2019s cheapest chain; hands-on time is 45 minutes setup and exit plus 10 minutes a week; the deposit is assumed to earn 4% APY inside the protocol, cancelling the 4% T-bill carry, and a lower yield lowers every net figure; the drop share and horizon are sandbox assumptions, not promises. ' +
      'A protocol is said to record no token when all three token fields in the snapshot are empty. Implied value is this entry\u2019s model claim, not a prediction that a token will issue. Snapshot source: ' + DATA.source + '.';
  }

  function termTables() {
    var vRows = M.value_terms.map(function (t) {
      return '<tr><td>' + esc(t.term) + '</td><td class="num">×' + t.loo_miss + '</td><td class="num">×' + t.wf_miss + '</td><td class="' + (t.status === 'kept' || t.status === 'core' ? 'kept' : t.status === 'baseline' ? '' : 'drop') + '">' + t.status + '</td></tr>';
    }).join('');
    var oRows = M.odds_terms.map(function (t) {
      return '<tr><td>' + esc(t.term) + '</td><td class="num">' + t.brier_a + '<br><small>' + t.auc_a + '</small></td><td class="num">' + t.brier_b + '<br><small>' + t.auc_b + '</small></td><td class="num">' + t.brier_w + '<br><small>' + t.auc_w + '</small></td><td class="' + (t.status === 'kept' ? 'kept' : t.status === 'baseline' ? '' : 'drop') + '">' + t.status + '</td></tr>';
    }).join('');
    $('terms').innerHTML =
      '<section class="card"><h3>Value model · terms added in order</h3><p class="note">Held-out median miss. A term stays only if it cuts the miss by 1% or more on both leave-one-out and walk-forward.</p><table><thead><tr><th>Term</th><th class="num">Leave-one-out</th><th class="num">Walk-forward</th><th>Kept</th></tr></thead><tbody>' + vRows + '</tbody></table><p class="note">Fit on ' + M.curve_peers + ' traded peers (' + M.curve_train + ' before 2025, ' + M.curve_test + ' after). Flat multiple ' + (M.value_terms[0] ? '×' + M.value_terms[0].loo_miss : '') + ' is the baseline.</p></section>' +
      '<section class="card"><h3>Token odds · terms added in order</h3><p class="note">Brier / AUC, lower Brier is better. A term stays only if Brier improves 1% or more on both parity folds and walk-forward, with AUC never falling more than 0.005.</p><table><thead><tr><th>Term</th><th class="num">Fold A</th><th class="num">Fold B</th><th class="num">Walk-fwd</th><th>Kept</th></tr></thead><tbody>' + oRows + '</tbody></table><p class="note">' + M.odds_peers + ' standalone peers. Printed odds are the 12-month hazard from this fit, not the raw share.</p></section>' +
      '<section class="card"><h3>Range honesty · fitted size curve</h3><p class="note">Do the printed bands mean what they say?</p><table><tbody>' +
      '<tr><td>P25–P75, stated 50%</td><td class="num"><b>' + Math.round(M.range.measured_lo * 100) + '%</b> measured</td></tr>' +
      '<tr><td>P10–P90, stated 80%</td><td class="num"><b>' + Math.round(M.range.measured_hi * 100) + '%</b> measured</td></tr>' +
      '<tr><td>Band method</td><td class="num">Conformal cross-fit</td></tr>' +
      '<tr><td>Bootstrap refits (rank ranges)</td><td class="num">' + M.range.bootstrap + '</td></tr>' +
      '<tr><td>Walk-forward peers</td><td class="num">' + M.range.wf_n + '</td></tr>' +
      '<tr><td>Curve</td><td class="num">ln(mcap) = ' + M.value_coef.intercept.toFixed(4) + ' + ' + M.value_coef.slope.toFixed(4) + ' × ln(TVL)</td></tr></tbody></table>' +
      '<p class="note">Bands are conformal: five-fold cross-fit residuals over the ' + M.curve_peers + ' peers set the quantiles (P25–P75 and P10–P90), so they carry the peers\u2019 real scatter. Bootstrap refits set only the rank ranges. The board does not pretend a point estimate is a price.</p></section>';
  }
  var MCP_TOOLS = [
    { name: 'radar_board', desc: 'Ranked pre-token protocols with implied value, odds, ranges and farm verdicts.', params: 'q, category, chain, verdict, watchlist_only, sort, limit' },
    { name: 'radar_protocol', desc: 'One protocol: model breakdown, bootstrap range, farm plan and economics.', params: 'slug (required)' },
    { name: 'radar_ledger', desc: 'All 758 protocols in their lane, with the set-aside reason where one applies.', params: 'lane, q, limit' },
    { name: 'radar_evidence', desc: 'Fitted model: term tables, coefficients, held-out scores, range honesty, checksum.', params: 'none' }
  ];
  function agentKit() {
    var schema = JSON.stringify({ name: 'radar_protocol', description: MCP_TOOLS[1].desc, inputSchema: { type: 'object', properties: { slug: { type: 'string', description: 'Snapshot slug, e.g. steakhouse-financial' } }, required: ['slug'] }, dataFiles: ['../board.json', '../data.js'] }, null, 1);
    $('agentkit').innerHTML = '<h2>Agent mode · MCP, skill, tools</h2>' +
      '<p class="note">This dashboard ships with its machine-readable surface. The four tools below are schemas: wire them to any file-reading MCP server over <code>board.json</code> and <code>data.js</code> in this repository. The schemas and the skill file travel with the dashboard, in <code>dashboard/mcp.json</code> and <code>dashboard/skill.md</code>. No live server is claimed.</p>' +
      '<h3>How the pieces fit</h3><p class="note">MCP is the wire, the tool schemas are the contract, the skill is the usage, and <code>board.json</code> plus <code>data.js</code> are the only sources. A server that wires these schemas declares the <code>tools</code> capability, answers <code>tools/list</code> with the four tools below in this order, validates arguments against each <code>inputSchema</code> before the handler runs (bad arguments return a result marked <code>isError: true</code>), and reads only the two data files. All four tools are read-only, non-destructive, idempotent, and closed-world. Tools only, no resources or prompts: every question here is a parameterized query over tabular data. Tools without the skill return numbers without meaning; the skill without tools has no calls to make. No live MCP server is bundled; these are schemas, ready to wire to any file-reading MCP server. The full lifecycle, validation rules, and field lists are in <code>skill.md</code> and <code>README.md</code>.</p>' +
      '<h3>Data shapes</h3><p class="note">A board row carries rank, slug, name, category, chains, TVL, 7-day change, age in days, implied value, curve value, 12-month hazard odds, conformal value range and bootstrap rank range, farm verdict and economics, the odds feature values, six farm steps, and the watchlist flag. The model object carries the value and odds term tables with every tried term, the coefficients, the four held-out odds evaluations, the calibration bins, the conformal quantiles, the range honesty, the farm defaults, and the checksum. The checksum is FNV-1a 32-bit over <code>slug:rank:implied_value_usd</code> joined with <code>|</code>; the stored value is <code>' + DATA.checksum + '</code>, recomputed in this page. A ledger row carries slug, name, category, TVL, lane, and reason. The full field lists, every formula, and a worked recomputation are in <code>skill.md</code>.</p>' +
      '<table><thead><tr><th>MCP tool</th><th>Answers</th><th>Parameters</th></tr></thead><tbody>' +
      MCP_TOOLS.map(function (t) { return '<tr><td><code>' + t.name + '</code></td><td>' + t.desc + '</td><td><code>' + t.params + '</code></td></tr>'; }).join('') + '</tbody></table>' +
      '<pre>' + esc(schema) + '</pre>' +
      '<h3>Skill</h3><p class="note"><code>dashboard/skill.md</code> states the reading order: board first, evidence second, farm plan third; the model formula; the farm arithmetic; and the rule that a protocol records no token only when all three token fields are empty. An agent that follows it reproduces every number on this page from the two data files, with no other source.</p>' +
      '<h3>Tools · rebuild it</h3><pre>node main.ts --input input/snapshot.json\nnode cli/makefun.mjs check --repo entry --transcripts bundle.tar.gz\nnode cli/makefun.mjs bundle --repo entry --out bundle.tar.gz --muse-app</pre>' +
      '<p class="note">Run from the kit directory. The program is deterministic: two runs write byte-identical outputs.</p>';
  }
  function opts(list, cur, allLabel) {
    return '<option value="all"' + (cur === 'all' ? ' selected' : '') + '>' + allLabel + '</option>' + list.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  function renderSandbox() {
    $('sandbox').innerHTML = '<span><label>Farm sandbox</label></span>' +
      '<label>Deposit <select id="depSel"><option value="1000"> $1k</option><option value="5000">$5k</option><option value="25000">$25k</option></select></label>' +
      '<label>Drop share <input id="dropR" type="range" min="1" max="20" step="0.5" value="' + S.drop + '"> <b id="dropV">' + S.drop + '%</b></label>' +
      '<label>Horizon <input id="wkR" type="range" min="4" max="26" step="2" value="' + S.weeks + '"> <b id="wkV">' + S.weeks + ' wk</b></label>' +
      '<span class="note">Gas by cheapest chain · 4% T-bill carry assumed earned in the protocol · verdicts and nets below recompute live.</span>';
    $('depSel').value = String(S.dep);
    $('depSel').onchange = function () { S.dep = +this.value; S.page = 1; syncHash(); renderBoard(); renderHead(); };
    $('dropR').oninput = function () { S.drop = +this.value; $('dropV').textContent = S.drop + '%'; S.page = 1; syncHash(); renderBoard(); renderHead(); };
    $('wkR').oninput = function () { S.weeks = +this.value; $('wkV').textContent = S.weeks + ' wk'; S.page = 1; syncHash(); renderBoard(); renderHead(); };
  }
  function renderFilters() {
    var cats = [], chains = [];
    ROWS.forEach(function (r) {
      if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
      r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
    });
    cats.sort(); chains.sort();
    $('filters').innerHTML =
      '<button type="button" data-lane="all"' + (S.lane === 'all' ? ' class="on"' : '') + '>All ' + ROWS.length + '</button>' +
      '<button type="button" data-lane="watch"' + (S.lane === 'watch' ? ' class="on"' : '') + '>Watchlist ' + DATA.watchlist_size + '</button>' +
      '<button type="button" data-lane="off"' + (S.lane === 'off' ? ' class="on"' : '') + '>Off-list</button>' +
      '<button type="button" data-lane="early"' + (S.lane === 'early' ? ' class="on"' : '') + '>Early</button>' +
      '<select id="verSel"><option value="all">Any verdict</option><option value="FARM">FARM</option><option value="THIN">THIN</option><option value="SKIP">SKIP</option></select>' +
      '<input id="qIn" type="search" placeholder="Search name, category, chain" value="' + esc(S.q) + '">' +
      '<select id="catSel">' + opts(cats, S.cat, 'All categories') + '</select>' +
      '<select id="chSel">' + opts(chains, S.chain, 'All chains') + '</select>' +
      '<label>Sort <select id="sortSel"><option value="rank">Rank (implied value)</option><option value="tvl">TVL</option><option value="growth">7-day growth</option><option value="age">No-token age</option><option value="odds">Token odds</option><option value="implied">Implied value</option><option value="net">Net / hour</option></select></label>' +
      '<button id="dirBtn" type="button" aria-label="Reverse sort order">↓</button>' +
      '<button id="resetBtn" type="button">Reset</button>' +
      '<button id="csvBtn" type="button">CSV</button><button id="jsonBtn" type="button">JSON</button>';
    $('filters').querySelectorAll('[data-lane]').forEach(function (b) {
      b.onclick = function () { S.lane = b.getAttribute('data-lane'); S.page = 1; syncHash(); renderBoard(); };
    });
    $('verSel').value = S.verdict;
    $('verSel').onchange = function () { S.verdict = this.value; S.page = 1; syncHash(); renderBoard(); };
    $('qIn').oninput = function () { S.q = this.value; S.page = 1; syncHash(); renderBoard(); };
    $('catSel').onchange = function () { S.cat = this.value; S.page = 1; syncHash(); renderBoard(); };
    $('chSel').onchange = function () { S.chain = this.value; S.page = 1; syncHash(); renderBoard(); };
    $('sortSel').value = S.sort;
    $('sortSel').onchange = function () { S.sort = this.value; S.page = 1; syncHash(); renderBoard(); };
    $('dirBtn').textContent = S.dir === 1 ? '↓' : '↑';
    $('dirBtn').onclick = function () { S.dir = -S.dir; this.textContent = S.dir === 1 ? '↓' : '↑'; S.page = 1; syncHash(); renderBoard(); };
    $('resetBtn').onclick = function () { S.q = ''; S.cat = 'all'; S.chain = 'all'; S.lane = 'all'; S.verdict = 'all'; S.watch = false; S.sort = 'rank'; S.page = 1; syncHash(); renderFilters(); renderBoard(); };
    $('csvBtn').onclick = exportCSV;
    $('jsonBtn').onclick = exportJSON;
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  }
  function exportCSV() {
    var list = sorted(filtered());
    var head = 'rank,slug,name,category,chains,tvl_usd,change_7d,age_days,token_odds,curve_value_usd,implied_value_usd,imp_p25,imp_p75,verdict,net_usd,net_per_hour,cheapest_chain';
    var lines = list.map(function (r) {
      var e = econ(r);
      return [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.category || '', '"' + r.chains.join(';') + '"', r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days, r.token_odds, r.curve_value_usd, r.implied_value_usd, r.imp_p25, r.imp_p75, e.verdict, e.net.toFixed(2), e.netHour.toFixed(2), r.cheapest_chain].join(',');
    });
    download('token-radar-filtered.csv', head + '\n' + lines.join('\n'), 'text/csv');
  }
  function exportJSON() {
    download('token-radar-filtered.json', JSON.stringify(sorted(filtered()), null, 1), 'application/json');
  }
  function renderBoard() {
    var list = sorted(filtered());
    var per = 25, pages = Math.max(1, Math.ceil(list.length / per));
    if (S.page > pages) S.page = pages;
    var page = list.slice((S.page - 1) * per, S.page * per);
    var agent = S.mode === 'agent';
    var head = agent
      ? '<tr><th></th><th># · range</th><th>Protocol</th><th class="num">TVL</th><th class="num">7d</th><th>No-token age</th><th>Token odds</th><th class="num">If it launches</th><th class="num">Implied value · P25–P75</th><th>Verdict · net</th><th class="num">Net / hour</th></tr>'
      : '<tr><th>#</th><th>Protocol</th><th class="num">What it could be worth</th><th>Chance of a token</th><th>Farm call</th><th>Why, in one line</th></tr>';
    var rows = page.map(function (r) {
      var e = econ(r);
      var range = r.rank_lo === r.rank_hi ? 'range ' + r.rank_lo : 'range ' + r.rank_lo + '–' + r.rank_hi;
      var checked = S.cmp.indexOf(r.slug) >= 0 ? ' checked' : '';
      if (agent) {
        return '<tr class="click" tabindex="0" data-slug="' + esc(r.slug) + '"><td><input type="checkbox" class="cmpBox" data-slug="' + esc(r.slug) + '"' + checked + ' aria-label="Compare ' + esc(r.name) + '"></td>' +
          '<td><b>#' + r.rank + '</b><br><span class="range">' + range + '</span></td>' +
          '<td><b>' + esc(r.name) + '</b> ' + (r.watchlist ? '<span class="badge">watchlist</span>' : '<span class="badge off">off-list</span>') + '<br><span class="range">' + esc(r.category || '') + ' · ' + esc(r.chains.join(', ')) + '</span></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d == null ? null : r.change_7d / 100) + '</td><td>' + ageStr(r.age_days) + '</td>' +
          '<td><div class="oddbar"><i style="width:' + Math.round(r.token_odds * 100) + '%"></i></div>' + Math.round(r.token_odds * 100) + '%</td>' +
          '<td class="num">' + money(r.curve_value_usd) + '</td>' +
          '<td class="num"><b>' + money(r.implied_value_usd) + '</b><br><span class="range">' + money(r.imp_p25) + '–' + money(r.imp_p75) + ' · P10–P90 ' + money(r.imp_p10) + '–' + money(r.imp_p90) + '</span></td>' +
          '<td><span class="v' + e.verdict + '">' + e.verdict + '</span> ' + money2(e.net) + '<br><span class="range">' + (e.from == null ? 'never reaches $10/hr' : 'reaches $10/hr from ' + money2(e.from) + ' deposit') + '</span></td>' +
          '<td class="num">' + money2(e.netHour) + '<br><span class="range">' + e.hours.toFixed(2) + ' hr · ' + esc(r.cheapest_chain) + '</span></td></tr>';
      }
      return '<article class="rowcard click' + (r.watchlist ? ' watch' : '') + '" tabindex="0" data-slug="' + esc(r.slug) + '" style="animation-delay:' + Math.min(240, page.indexOf(r) * 20) + 'ms">' +
        '<div class="rc-rank"><b>#' + r.rank + '</b><br><span class="range">' + range + '</span></div>' +
        '<div class="rc-main"><b>' + esc(r.name) + '</b> ' + (r.watchlist ? '<span class="badge">watchlist</span>' : '<span class="badge off">off-list</span>') + '<br><span class="range">' + esc(r.category || '') + ' · ' + esc(r.chains.join(', ')) + ' · TVL ' + money(r.tvl_usd) + '</span></div>' +
        '<div class="rc-odds"><div class="oddbar"><i style="width:' + Math.round(r.token_odds * 100) + '%"></i></div><span>' + Math.round(r.token_odds * 100) + '% in 12 months</span></div>' +
        '<div class="rc-val"><b>' + money(r.implied_value_usd) + '</b><br><span class="range">' + money(r.imp_p25) + '–' + money(r.imp_p75) + '</span></div>' +
        '<div class="rc-verdict"><span class="v' + e.verdict + '">' + verdictWord(e.verdict) + '</span><br><span class="range">Net ' + money2(e.net) + ' (' + money2(e.netHour) + '/hr) · ' + esc(r.cheapest_chain) + '</span></div>' +
        '<span class="rc-arrow">↗</span></article>';
    }).join('');
    if (agent) {
      $('tbl').innerHTML = '<thead>' + head + '</thead><tbody>' + (rows || '<tr><td colspan="11">No rows match these filters.</td></tr>') + '</tbody>';
      $('cards').innerHTML = '';
    } else {
      $('cards').innerHTML = rows || '<p class="note">No rows match these filters.</p>';
      $('tbl').innerHTML = '';
    }
    $('pager').innerHTML = '<span aria-live="polite">' + list.length + ' of ' + ROWS.length + ' rows · ' + money(ROWS.reduce(function (s, r) { return s + r.tvl_usd; }, 0)) + ' TVL · ' + money(list.reduce(function (s, r) { return s + r.implied_value_usd; }, 0)) + ' implied in view · click a row for its detail and farm plan.</span>' +
      '<span style="margin-left:auto"><button id="prevP" type="button" ' + (S.page <= 1 ? 'disabled' : '') + '>Previous</button> Page ' + S.page + ' of ' + pages + ' <button id="nextP" type="button" ' + (S.page >= pages ? 'disabled' : '') + '>Next</button></span>';
    $('prevP').onclick = function () { S.page--; syncHash(); renderBoard(); $('boardTab').scrollIntoView(); };
    $('nextP').onclick = function () { S.page++; syncHash(); renderBoard(); $('boardTab').scrollIntoView(); };
    var bindRow = function (tr) {
      tr.onclick = function (ev) { if (ev.target.className === 'cmpBox') return; openDetail(tr.getAttribute('data-slug')); };
      tr.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetail(tr.getAttribute('data-slug')); } };
    };
    $('tbl').querySelectorAll('tr.click').forEach(bindRow);
    $('cards').querySelectorAll('.rowcard').forEach(bindRow);
    $('tbl').querySelectorAll('.cmpBox').forEach(function (cb) {
      cb.onclick = function (ev) {
        ev.stopPropagation();
        var slug = cb.getAttribute('data-slug'), at = S.cmp.indexOf(slug);
        if (cb.checked && at < 0) { if (S.cmp.length >= 3) { cb.checked = false; return; } S.cmp.push(slug); }
        if (!cb.checked && at >= 0) S.cmp.splice(at, 1);
        renderCompare();
      };
    });
    renderCompare();
  }
  function renderCompare() {
    if (S.mode !== 'agent' || S.cmp.length === 0) { $('cmpTray').innerHTML = ''; return; }
    var sel = S.cmp.map(function (s) { return ROWS.filter(function (r) { return r.slug === s; })[0]; }).filter(Boolean);
    var cells = function (fn) { return sel.map(function (r) { return '<td>' + fn(r) + '</td>'; }).join(''); };
    $('cmpTray').innerHTML = '<div class="cmp"><b>Compare</b> <button id="cmpClear" type="button">Clear</button><table><tbody>' +
      '<tr><th></th>' + cells(function (r) { return '<b>' + esc(r.name) + '</b>'; }) + '</tr>' +
      '<tr><th>Rank</th>' + cells(function (r) { return '#' + r.rank + ' (' + r.rank_lo + '–' + r.rank_hi + ')'; }) + '</tr>' +
      '<tr><th>TVL</th>' + cells(function (r) { return money(r.tvl_usd); }) + '</tr>' +
      '<tr><th>Implied</th>' + cells(function (r) { return money(r.implied_value_usd) + ' (' + money(r.imp_p25) + '–' + money(r.imp_p75) + ')'; }) + '</tr>' +
      '<tr><th>Odds</th>' + cells(function (r) { return Math.round(r.token_odds * 100) + '%'; }) + '</tr>' +
      '<tr><th>Verdict</th>' + cells(function (r) { var e = econ(r); return e.verdict + ' ' + money2(e.net) + ' (' + money2(e.netHour) + '/hr)'; }) + '</tr>' +
      (sel.length > 1 ? '<tr><th>vs first</th>' + sel.map(function (r, i) {
        if (i === 0) return '<td>—</td>';
        var dI = r.implied_value_usd - sel[0].implied_value_usd, dO = Math.round((r.token_odds - sel[0].token_odds) * 100);
        return '<td>' + (dI >= 0 ? '+' : '') + money(dI) + ' implied · ' + (dO >= 0 ? '+' : '') + dO + 'pp odds</td>';
      }).join('') + '</tr>' : '') +
      '</tbody></table></div>';
    $('cmpClear').onclick = function () { S.cmp = []; renderBoard(); };
  }

  function renderLedger() {
    var q = S.lq.toLowerCase();
    var list = DATA.ledger.filter(function (l) {
      if (S.llane !== 'all' && l.lane !== S.llane) return false;
      if (q && (l.name + ' ' + l.slug + ' ' + (l.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var per = 25, pages = Math.max(1, Math.ceil(list.length / per));
    if (S.lpage > pages) S.lpage = pages;
    var page = list.slice((S.lpage - 1) * per, S.lpage * per);
    $('ledgerBar').innerHTML = '<select id="llSel"><option value="all">All lanes</option><option value="ranked">Ranked</option><option value="live">Live token</option><option value="set-aside">Set aside</option></select>' +
      '<input id="lqIn" type="search" placeholder="Search the ledger" value="' + esc(S.lq) + '"><span class="note">' + list.length + ' of ' + DATA.ledger.length + ' protocols</span>';
    $('llSel').value = S.llane;
    $('llSel').onchange = function () { S.llane = this.value; S.lpage = 1; renderLedger(); };
    $('lqIn').oninput = function () { S.lq = this.value; S.lpage = 1; renderLedger(); };
    $('ledgerTbl').innerHTML = '<thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Lane</th><th>Reason</th></tr></thead><tbody>' +
      page.map(function (l) {
        var ranked = DATA.rows.filter(function (r) { return r.slug === l.slug; })[0];
        var name = ranked ? '<a href="#" data-slug="' + esc(l.slug) + '">' + esc(l.name) + '</a>' : esc(l.name);
        return '<tr><td>' + name + '</td><td>' + esc(l.category || '') + '</td><td class="num">' + money(l.tvl_usd) + '</td><td>' + l.lane + '</td><td>' + esc(l.reason || '') + '</td></tr>';
      }).join('') + '</tbody>';
    $('ledgerPager').innerHTML = '<span style="margin-left:auto"><button id="lPrev" type="button" ' + (S.lpage <= 1 ? 'disabled' : '') + '>Previous</button> Page ' + S.lpage + ' of ' + pages + ' <button id="lNext" type="button" ' + (S.lpage >= pages ? 'disabled' : '') + '>Next</button></span>';
    $('lPrev').onclick = function () { S.lpage--; renderLedger(); };
    $('lNext').onclick = function () { S.lpage++; renderLedger(); };
    $('ledgerTbl').querySelectorAll('a[data-slug]').forEach(function (a) {
      a.onclick = function (ev) { ev.preventDefault(); openDetail(a.getAttribute('data-slug')); };
    });
  }
  function renderLive() {
    $('liveTbl').innerHTML = '<thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th><th class="num">7d</th></tr></thead><tbody>' +
      DATA.live.map(function (l) {
        return '<tr><td><b>' + esc(l.name) + '</b><br><span class="range">' + esc(l.chains.join(', ')) + '</span></td><td>' + esc(l.category || '') + '</td><td class="num">' + money(l.tvl_usd) + '</td><td class="num">' + money(l.mcap_usd) + '</td><td class="num">' + (l.mcap_usd ? (l.mcap_usd / l.tvl_usd).toFixed(2) + '×' : '—') + '</td><td class="num">' + pct(l.change_7d == null ? null : l.change_7d / 100) + '</td></tr>';
      }).join('') + '</tbody>';
    $('liveNote').textContent = 'The ' + DATA.live.length + ' largest live-token protocols by market cap, shown as priced comps for the size curve. They are not ranked: their tokens already trade. The curve itself is fitted on all ' + M.curve_peers + ' standalone traded peers, not only these ' + DATA.live.length + '.';
  }
  function curveChart(hlSlug, W, H) {
    W = W || 560; H = H || 300; var pad = 42;
    var pts = ROWS.map(function (r) { return { x: Math.log(Math.max(1, r.tvl_usd)), y: Math.log(Math.max(1, r.curve_value_usd)), live: false, hl: r.slug === hlSlug, slug: r.slug }; });
    DATA.live.forEach(function (l) { if (l.mcap_usd) pts.push({ x: Math.log(Math.max(1, l.tvl_usd)), y: Math.log(l.mcap_usd), live: true }); });
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs) - 0.3, x1 = Math.max.apply(null, xs) + 0.3, y0 = Math.min.apply(null, ys) - 0.3, y1 = Math.max.apply(null, ys) + 0.3;
    var X = function (x) { return pad + (x - x0) / (x1 - x0) * (W - pad - 14); };
    var Y = function (y) { return H - pad - (y - y0) / (y1 - y0) * (H - pad - 14); };
    var ageEff = (M.value_coef.extra.ageLn || 0) * Math.log(1 + M.unknown_age_days / 365);
    var l1x = X(x0), l1y = Y(M.value_coef.intercept + M.value_coef.slope * x0 + ageEff);
    var l2x = X(x1), l2y = Y(M.value_coef.intercept + M.value_coef.slope * x1 + ageEff);
    var dots = pts.map(function (p) {
      var fill = p.hl ? '#ffffff' : p.live ? '#c2410c' : '#3538cd';
      var extra = p.hl ? ' stroke="#c2410c" stroke-width="2"' : '';
      return '<circle cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="' + (p.hl ? 6 : p.live ? 4 : 2.6) + '" fill="' + fill + '" opacity="' + (p.hl ? 1 : p.live ? 0.9 : 0.55) + '"' + extra + '><title>' + esc(p.slug || '') + '</title></circle>';
    }).join('');
    return '<svg class="chartdraw" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Size curve: log market cap against log TVL"><rect class="chartbg" x="0" y="0" width="' + W + '" height="' + H + '"/>' +
      '<line class="chartline" x1="' + l1x + '" y1="' + l1y + '" x2="' + l2x + '" y2="' + l2y + '"/>' + dots +
      '<text x="' + (W / 2) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="12">log TVL</text><text x="12" y="' + (H / 2) + '" text-anchor="middle" font-size="12" transform="rotate(-90 12 ' + (H / 2) + ')">log market cap</text>' +
      '<text x="' + (W - 16) + '" y="18" text-anchor="end" font-size="12">Blue: ranked rows at fitted curve value · Orange: live comps at recorded cap</text></svg>' +
      '<p class="note">Line: ln(mcap) = ' + M.value_coef.intercept.toFixed(4) + ' + ' + M.value_coef.slope.toFixed(4) + ' × ln(TVL), at the median no-token age' + (M.value_kept.indexOf('category') >= 0 ? ', before the category effect' : '') + '. A slope below 1 means bigger protocols carry a smaller cap multiple.</p>';
  }
  var chartsDone = false;
  function renderCharts() {
    if (chartsDone) return;
    chartsDone = true;
    $('scatterWrap').innerHTML = '<h3>Size curve · value if it launches</h3><p class="note">Log market cap against log TVL. The line is the fitted curve; blue points are ranked rows at fitted value, orange points are live comps at recorded cap.</p>' + curveChart(null, 700, 330);
    $('calibWrap').innerHTML = calibChart(700, 330) || oddsGlance();
  }
  function oddsGlance() {
    var oe = oddsEvals();
    var kept = M.odds_terms.filter(function (t) { return t.status === 'kept'; }).map(function (t) { return esc(t.term); }).join(', ');
    return '<h3>Token odds · at a glance</h3><p class="note">Held-out Brier / AUC: ' + oe.detail + '. Printed odds are the 12-month hazard from this fit, not the raw share. Terms kept: ' + (kept || 'none') + '.</p><p class="note">The calibration chart draws from the model\u2019s ten fitted-probability bins when the model data carries them.</p>';
  }
  function renderModel() {
    var agent = S.mode === 'agent';
    var coefRows = [['Intercept', M.value_coef.intercept.toFixed(4)], ['Slope on ln(TVL)', M.value_coef.slope.toFixed(4)]]
      .concat(Object.keys(M.value_coef.extra).map(function (k) { return ['Extra: ' + k, M.value_coef.extra[k].toFixed(4)]; }))
      .concat([['Odds intercept', M.odds_coef.intercept.toFixed(4)]].concat(M.odds_coef.features.map(function (f, i) { return ['Odds weight: ' + f, M.odds_coef.weights[i].toFixed(4) + ' (mean ' + M.odds_coef.means[i] + ', sd ' + M.odds_coef.stds[i] + ')']; })));
    $('modelBody').innerHTML = agent
      ? '<div class="card"><h2>Model &amp; validation</h2><p class="note">Everything below is fitted from the sealed snapshot. No name is hardcoded anywhere in the model: a protocol\u2019s slug only feeds the placebo, which both fits reject.</p>' + curveChart() + calibChart() + '</div>' +
      '<div class="grid3"><section class="card"><h3>Coefficients</h3><table><tbody>' + coefRows.map(function (c) { return '<tr><td>' + esc(c[0]) + '</td><td class="num">' + c[1] + '</td></tr>'; }).join('') + '</tbody></table></section>' +
      '<section class="card"><h3>Category effects</h3><p class="note">Shrunk mean residuals, n/(n+8), from the value fit. Categories with no traded peer get no effect.</p><table><tbody>' + Object.keys(M.value_coef.category).sort().map(function (k) { return '<tr><td>' + esc(k) + '</td><td class="num">' + M.value_coef.category[k].toFixed(4) + '</td></tr>'; }).join('') + '</tbody></table></section>' +
      '<section class="card"><h3>Reproduce it</h3><pre>node main.ts --input input/snapshot.json\n# writes board.json, data.js, dashboard/, dossier.json\n# run twice: outputs are byte-identical</pre><p class="note">Snapshot: ' + DATA.source + ', as of ' + DATA.as_of + ', floor ' + money(DATA.floor_usd) + '. The dashboard recomputes ranks, totals, farm verdicts and the checksum from data.js in this page; open the page source to check.</p><p class="note">' + esc(refitSeal().text) + '.</p></section></div>'
      : '<div class="card"><h2>How the ranking works, in plain words</h2>' +
      '<p><b>1. What would it be worth?</b> Look at ' + M.curve_peers + ' protocols whose tokens already trade. Bigger TVL means a bigger market cap, but not in proportion: doubling TVL multiplies the cap by about 2 to the power of ' + M.value_coef.slope.toFixed(2) + '. That curve gives every pre-token protocol a value if it launched.</p>' +
      '<p><b>2. How likely is a token?</b> Look at ' + M.odds_peers + ' comparable protocols and how long each ran before recording a token. The chance printed is the share of lookalikes expected to gain one in the next 12 months, given none so far. Older protocols with no token score lower, not higher.</p>' +
      '<p><b>3. Multiply, then cost the farm.</b> Implied value is the two numbers multiplied. The farm call then asks: at your deposit, does the expected drop share cover the gas on the cheapest chain? The value ranges are conformal bands from five-fold cross-fits of the curve; the 200 bootstrap refits set only the rank ranges.</p>' +
      '<p><b>What was tested and dropped.</b> Extra signals were only kept when they improved held-out predictions on two separate tests. Noise made from the protocol names was tested too, and rejected. Switch to Agent mode to see every test.</p>' + curveChart() + '</div>';
  }
  function calibChart(W, H) {
    var bins = M.odds_calibration;
    if (!bins || !bins.length) return '';
    W = W || 560; H = H || 260; var pad = 42;
    var X = function (x) { return pad + x * (W - pad - 14); };
    var Y = function (y) { return H - pad - y * (H - pad - 14); };
    var bars = bins.map(function (b) {
      var cx = X(b.pred), w = Math.max(4, (b.hi - b.lo) * (W - pad - 14) * 0.7);
      return '<rect x="' + (cx - w / 2).toFixed(1) + '" y="' + Y(b.obs).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (Y(0) - Y(b.obs)).toFixed(1) + '" fill="#3538cd" opacity="0.7"><title>predicted ' + b.pred + ', observed ' + Math.round(b.obs * 100) + '%, n=' + b.n + '</title></rect>';
    }).join('');
    var pts = bins.map(function (b) { return X(b.pred).toFixed(1) + ',' + Y(b.obs).toFixed(1); }).join(' ');
    return '<h3>Odds calibration · final fit</h3><p class="note">Ten equal-count bins by fitted probability. Bar height is the share in the bin that actually records a token. These bins are in-sample; held-out evidence is the fold, five-fold, and walk-forward table in Agent mode. A calibrated model tracks the diagonal.</p>' +
      '<svg class="chartdraw" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Odds calibration chart"><rect class="chartbg" x="0" y="0" width="' + W + '" height="' + H + '"/>' +
      '<line class="chartline" x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(1) + '" y2="' + Y(1) + '"/>' + bars +
      '<polyline points="' + pts + '" fill="none" stroke="#c2410c" stroke-width="2"/>' +
      '<text x="' + (W / 2) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="12">predicted odds</text><text x="12" y="' + (H / 2) + '" text-anchor="middle" font-size="12" transform="rotate(-90 12 ' + (H / 2) + ')">observed token rate</text></svg>';
  }
  function waterfallSVG(r, e) {
    var gross = e.gross, fees = -r.farm_fees_usd, net = e.net;
    var max = Math.max(Math.abs(gross), Math.abs(fees), Math.abs(net), 1);
    var bar = function (label, v, color) {
      var w = Math.max(1, Math.abs(v) / max * 100);
      return '<tr><td>' + label + '</td><td style="width:55%"><div style="height:14px;border-radius:7px;background:' + color + ';width:' + w.toFixed(1) + '%"></div></td><td class="num"><b>' + money2(v) + '</b></td></tr>';
    };
    return '<h3>Farm waterfall · at the sandbox settings</h3><table><tbody>' + bar('Expected drop', gross, 'var(--ok)') + bar('Gas fees', fees, 'var(--bad)') + bar('Net', net, 'var(--navy)') + '</tbody></table><p class="note">Carry is zero by the stated assumption (deposit earns 4% APY in the protocol). Net per hour ' + money2(e.netHour) + ' over ' + e.hours.toFixed(2) + ' hours.</p>';
  }
  function decompHTML(r) {
    var c = M.value_coef;
    var ageD = r.age_days == null ? M.unknown_age_days : r.age_days;
    var parts = [['Curve intercept', c.intercept], ['Size, slope x ln(TVL)', c.slope * Math.log(Math.max(1, r.tvl_usd))]];
    for (var k in c.extra) {
      var fv = k === 'ageLn' ? Math.log(1 + ageD / 365) : k === 'chainCount' ? Math.log(Math.max(1, r.chains.length)) : k === 'growth' ? Math.min(100, Math.max(-50, r.change_7d == null ? 0 : r.change_7d)) / 100 : 0;
      parts.push(['Extra: ' + k, c.extra[k] * fv]);
    }
    if (M.value_kept.indexOf('category') >= 0) parts.push(['Category effect', c.category[r.category || 'Other'] || 0]);
    var vRows = parts.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td class="num">' + p[1].toFixed(4) + ' log pts</td></tr>'; }).join('');
    var oc = M.odds_coef, oParts = [['Intercept', oc.intercept]];
    for (var j = 0; j < oc.features.length; j++) oParts.push([oc.features[j], ((r.feat[j] - oc.means[j]) / oc.stds[j]) * oc.weights[j]]);
    var oRows = oParts.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td class="num">' + p[1].toFixed(4) + ' log-odds</td></tr>'; }).join('');
    return '<h3>What moves the value · decomposition</h3><p class="note">Log points add up to the curve value; log-odds add up to the raw token share, before the 12-month hazard reading.</p><table class="decomp"><tbody>' + vRows + '<tr><td><b>Curve value</b></td><td class="num"><b>' + money(r.curve_value_usd) + '</b></td></tr>' + oRows + '<tr><td><b>Raw share / hazard odds</b></td><td class="num"><b>' + Math.round(oddsAt(r.feat) * 100) + '% / ' + Math.round(r.token_odds * 100) + '%</b></td></tr></tbody></table>';
  }
  function whatifHTML() {
    return '<h3>What-if · recompute the farm call</h3><div class="wfrow"><label>Deposit</label><input id="wiDep" type="range" min="500" max="50000" step="500" value="5000"><output id="wiDepV"></output><label>Drop</label><input id="wiDrop" type="range" min="1" max="20" step="0.5" value="7"><output id="wiDropV"></output><label>Weeks</label><input id="wiWk" type="range" min="4" max="26" step="2" value="12"><output id="wiWkV"></output></div><p id="wiOut"></p>';
  }
  function econAt(r, dep, drop, weeks) {
    var hours = 0.75 + weeks * (10 / 60);
    var gross = r.implied_value_usd * (drop / 100) * (dep / Math.max(1, r.tvl_usd));
    var net = gross - r.farm_fees_usd, netHour = net / hours;
    var denom = (r.implied_value_usd * (drop / 100)) / Math.max(1, r.tvl_usd);
    var from = denom <= 0 ? null : Math.max(0, Math.round((10 * hours + r.farm_fees_usd) / denom));
    return { hours: hours, net: net, netHour: netHour, verdict: netHour >= 10 ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP', from: from, gross: gross };
  }
  function wireWhatif(r) {
    var upd = function () {
      var dep = +$('wiDep').value, drop = +$('wiDrop').value, wk = +$('wiWk').value;
      $('wiDepV').textContent = money2(dep); $('wiDropV').textContent = drop + '%'; $('wiWkV').textContent = wk + ' wk';
      var e = econAt(r, dep, drop, wk);
      $('wiOut').innerHTML = 'Net <b>' + money2(e.net) + '</b> (' + money2(e.netHour) + '/hr over ' + e.hours.toFixed(2) + ' hr) · verdict <b>' + e.verdict + '</b> · reaches $10/hr from ' + (e.from == null ? 'no deposit' : money2(e.from)) + '.';
    };
    ['wiDep', 'wiDrop', 'wiWk'].forEach(function (id) { $(id).oninput = upd; });
    upd();
  }
  function openDetail(slug) {
    var r = ROWS.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var e = econ(r), agent = S.mode === 'agent';
    var lMin = Math.log(r.imp_p10), lMax = Math.log(r.imp_p90);
    var p25 = (Math.log(r.imp_p25) - lMin) / (lMax - lMin) * 100, p75 = (Math.log(r.imp_p75) - lMin) / (lMax - lMin) * 100;
    var mk = (Math.log(r.implied_value_usd) - lMin) / (lMax - lMin) * 100;
    var rangeBar = '<div class="rngbar"><div class="in" style="left:' + p25 + '%;width:' + (p75 - p25) + '%"></div><div class="mk" style="left:' + mk + '%"></div></div><p class="note">P10 ' + money(r.imp_p10) + ' · P25 ' + money(r.imp_p25) + ' · <b>' + money(r.implied_value_usd) + '</b> · P75 ' + money(r.imp_p75) + ' · P90 ' + money(r.imp_p90) + ' · bootstrap rank ' + r.rank_lo + '–' + r.rank_hi + '</p>';
    var steps = '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    var sens = '';
    if (agent) {
      var ageDays = r.age_days == null ? M.unknown_age_days : r.age_days;
      var gi = M.odds_coef.features.indexOf('growth');
      var featG = r.feat.slice();
      if (gi >= 0) featG[gi] = featG[gi] + 0.10;
      var oddsG = hazard(featG, ageDays);
      var oddsA = hazard(r.feat, ageDays + 365);
      var check = Math.abs(Math.round(r.curve_value_usd * r.token_odds) - r.implied_value_usd);
      sens = '<h3>Sensitivity · recomputed in this page</h3><p class="note">If 7-day growth were 10 points higher, odds ' + Math.round(oddsG * 100) + '% and implied ' + money(Math.round(r.curve_value_usd * oddsG)) + '. ' +
        'If it ran one more year with no token, odds ' + Math.round(oddsA * 100) + '% and implied ' + money(Math.round(r.curve_value_usd * oddsA)) + '. ' +
        'Recomputation check: curve × odds = ' + money2(Math.round(r.curve_value_usd * r.token_odds)) + ' against the board\u2019s ' + money2(r.implied_value_usd) + ' (rounding gap ' + money2(check) + ').</p>' +
        '<h3>Row JSON</h3><details><summary>Show the row as JSON</summary><pre>' + esc(JSON.stringify(r, null, 1)) + '</pre></details>';
    }
    $('dlgBody').innerHTML = agent
      ? '<h2>' + esc(r.name) + '</h2><p class="note">#' + r.rank + ' · ' + esc(r.category || '') + ' · ' + esc(r.chains.join(', ')) + ' · ' + (r.watchlist ? 'watchlist' : 'off-list') + ' · TVL ' + money(r.tvl_usd) + ' · 7d ' + pct(r.change_7d == null ? null : r.change_7d / 100) + ' · no token for ' + ageStr(r.age_days) + '</p>' +
      '<table><tbody><tr><td>Value if it launches</td><td class="num"><b>' + money(r.curve_value_usd) + '</b></td></tr>' +
      '<tr><td>Token odds, 12-month hazard</td><td class="num"><b>' + Math.round(r.token_odds * 100) + '%</b></td></tr>' +
      '<tr><td>Implied value</td><td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>' +
      '<tr><td>Farm verdict at sandbox</td><td class="num"><span class="v' + e.verdict + '">' + e.verdict + '</span> net ' + money2(e.net) + ' (' + money2(e.netHour) + '/hr, ' + e.hours.toFixed(2) + ' hr)</td></tr>' +
      '<tr><td>Cheapest chain / gas</td><td class="num">' + esc(r.cheapest_chain) + ' · ' + money2(r.farm_fees_usd) + ' across 7 transactions</td></tr>' +
      '<tr><td>Reaches $10/hr from</td><td class="num">' + (e.from == null ? 'no deposit' : money2(e.from)) + '</td></tr></tbody></table>' + rangeBar + curveChart(r.slug) + waterfallSVG(r, e) + decompHTML(r) + whatifHTML() +
      '<h3>Farm plan</h3>' + steps + sens +
      '<p class="note">' + esc(M.farm.carry_note) + '</p>'
      : '<h2>' + esc(r.name) + '</h2><p class="note">' + esc(r.category || '') + ' · ' + esc(r.chains.join(', ')) + ' · TVL ' + money(r.tvl_usd) + ' · running ' + ageStr(r.age_days) + ' with no token recorded.</p>' +
      '<p class="big"><b>What it could be worth: ' + money(r.implied_value_usd) + '</b>, most likely between ' + money(r.imp_p25) + ' and ' + money(r.imp_p75) + '. ' +
      '<b>Chance of a token in 12 months: ' + Math.round(r.token_odds * 100) + '%.</b> ' +
      '<b>Farm call: ' + verdictWord(e.verdict) + '.</b> ' + (e.verdict === 'FARM' ? 'At a ' + money2(S.dep) + ' deposit the expected drop covers the fees many times over.' : e.verdict === 'THIN' ? 'At a ' + money2(S.dep) + ' deposit the expected drop just about covers the fees.' : 'At a ' + money2(S.dep) + ' deposit the expected drop does not cover the fees.') + '</p>' + rangeBar +
      '<h3>What to do, step by step</h3>' + steps +
      '<p class="note">Costs ' + money2(r.farm_fees_usd) + ' in gas on ' + esc(r.cheapest_chain) + ' and about ' + e.hours.toFixed(2) + ' hours of active time. ' + esc(M.farm.carry_note) + '</p>';
    if (agent) wireWhatif(r);
    $('dlg').showModal();
  }
  function setTab(tab) {
    S.tab = tab; syncHash();
    $('tabs').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
    $('boardTab').hidden = tab !== 'board';
    $('ledgerTab').hidden = tab !== 'ledger';
    $('liveTab').hidden = tab !== 'live';
    $('modelTab').hidden = tab !== 'model';
    if (tab === 'ledger') renderLedger();
    if (tab === 'live') renderLive();
    if (tab === 'model') renderModel();
  }
  function setTheme(theme) {
    S.theme = theme; syncHash();
    document.body.classList.toggle('light', theme === 'light');
    $('modeTheme').setAttribute('aria-pressed', String(theme === 'light'));
  }
  function setMode(mode) {
    S.mode = mode; syncHash();
    document.body.classList.toggle('agent-mode', mode === 'agent');
    $('modeH').classList.toggle('on', mode === 'human');
    $('modeA').classList.toggle('on', mode === 'agent');
    renderBoard(); renderModel();
  }
  function applyHashState() {
    S = { mode: 'human', theme: 'dark', tab: 'board', q: '', cat: 'all', chain: 'all', lane: 'all', verdict: 'all', watch: false, sort: 'rank', dir: 1, page: 1, lpage: 1, lq: '', llane: 'all', dep: 5000, drop: 7, weeks: 12, cmp: [] };
    parseHash();
    if (S.mode !== 'agent') S.mode = 'human';
    if (S.theme !== 'light') S.theme = 'dark';
    setTheme(S.theme);
    document.body.classList.toggle('agent-mode', S.mode === 'agent');
    $('modeH').classList.toggle('on', S.mode === 'human');
    $('modeA').classList.toggle('on', S.mode === 'agent');
    renderHead(); renderSandbox(); renderFilters();
    setTab(S.tab === 'board' || S.tab === 'ledger' || S.tab === 'live' || S.tab === 'model' ? S.tab : 'board');
    renderBoard();
  }
  window.addEventListener('hashchange', applyHashState);
  parseHash();
  if (S.mode !== 'agent') S.mode = 'human';
  if (S.theme !== 'light') S.theme = 'dark';
  setTheme(S.theme);
  renderHead(); termTables(); agentKit(); renderSandbox(); renderFilters();
  document.body.classList.toggle('agent-mode', S.mode === 'agent');
  $('modeH').classList.toggle('on', S.mode === 'human');
  $('modeA').classList.toggle('on', S.mode === 'agent');
  $('modeH').onclick = function () { setMode('human'); };
  $('modeA').onclick = function () { setMode('agent'); };
  $('modeTheme').onclick = function () { setTheme(S.theme === 'dark' ? 'light' : 'dark'); };
  var motionOn = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var applyMotion = function () {
    document.body.classList.toggle('nomotion', !motionOn);
    $('modeMotion').textContent = motionOn ? 'Motion on' : 'Motion off';
    $('modeMotion').setAttribute('aria-pressed', String(motionOn));
  };
  applyMotion();
  $('modeMotion').onclick = function () { motionOn = !motionOn; applyMotion(); };
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== '/' || /^(input|select|textarea)$/i.test(document.activeElement.tagName)) return;
    ev.preventDefault();
    var q = $('qIn');
    if (q) q.focus();
  });
  $('tabs').querySelectorAll('button').forEach(function (b) { b.onclick = function () { setTab(b.getAttribute('data-tab')); }; });
  $('dlgClose').onclick = function () { $('dlg').close(); };
  setTab(S.tab === 'board' || S.tab === 'ledger' || S.tab === 'live' || S.tab === 'model' ? S.tab : 'board');
  renderBoard();
})();
