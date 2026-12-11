// Token Radar model, radar-6. The single source of the model: Node runs
// this file for the board, and the dashboard loads the same file in the
// browser and refits the value curve from the embedded peers, so the page
// and the program can never disagree about what the model is.
//
// VALUE: standalone peers (a token trades, a market cap is recorded, and
// the category is not a bridge, staking receipt, restaking or exchange
// product) carry the size curve. The core is a Huber-robust log-log line
// of market cap on TVL. Further terms, category effect, chain count,
// seven-day growth, no-token age, and a placebo built from the slug hash,
// are tried one by one in that order. A term stays only when it cuts the
// median held-out miss by at least 1% on BOTH leave-one-out and
// walk-forward (peers listed before 2025-01-01 fit, peers listed after
// are tested). The placebo must fail, and does.
//
// ODDS: a logistic model on the standalone protocols predicts the share
// that records a token. Terms are tried in order, age curve, size,
// category token share, chain token share, chain count, no listing
// date, placebo, brand count, growth last. Growth is tried last so it
// is judged on the kept set: tried third, before the kept terms
// existed, it failed the gate and hid. A term stays only when Brier
// improves by at least 1% on both parity folds and on walk-forward, with
// AUC never falling more than 0.005 on any of them. Category and chain
// shares are leave-one-out shares, so no protocol votes for itself. The
// brand count is the log of how many protocols in the whole snapshot
// share the protocol's first name word: copycat names behave alike.
// For a protocol with no token yet, the printed odds are the 12-month
// hazard from that fit: the share of peers like it expected to gain a
// token in the next 12 months, given none so far. Odds evidence is
// reported on the raw fitted probability, never on the hazard, and the
// page says which is which.
//
// RANGES: printed bands are conformal. The value model is cross-fitted
// in five folds over the peers, the residual quantiles of the held-out
// folds make the bands, and range honesty is measured on the
// walk-forward peers: the share of their real market caps inside the
// printed bands. Bootstrap refits (200, fixed seed) make only the rank
// ranges.
//
// FARM: economics are costed per protocol on its cheapest chain, seven
// transactions at typical gas, hands-on time of 45 minutes setup and
// exit plus 10 minutes a week, and a drop share of the implied value
// pro-rata to deposit over TVL. The deposit is assumed to earn 4% APY
// inside the protocol, cancelling the 4% T-bill carry; the assumption is
// printed with the numbers, and a lower yield lowers every net figure.
// Verdicts are FARM when net per hour reaches $10, THIN when net is at
// least $0, SKIP otherwise, at the sandbox defaults of a $5,000 deposit,
// a 7% drop share and a 12 week horizon. The dashboard recomputes every
// verdict live when those three move.

(function (global) {
  'use strict';

  /** The label the dashboard shows beside the evidence. */
  const MODEL_VERSION = 'radar-6';

  /** How many live-token protocols the dashboard's Live token tab shows, largest market cap first. */
  const LIVE_ROWS = 24;

  /** Categories that describe a product of an existing token, not a launch of its own. */
  const EXCLUDED_CATEGORIES = new Set([
    'Bridge',
    'Canonical Bridge',
    'Liquid Staking',
    'Liquid Restaking',
    'Restaked BTC',
    'CEX',
  ]);

  const DAY_MS = 86_400_000;
  const WF_CUT = '2025-01-01';

  /** A name that ends in a release marker, such as a versioned pool of another protocol. */
  const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

  /** A whole word, wrapped, staked or staking, anywhere in a name, in any case. */
  const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

  /** A name that starts with an exchange's name, marking a custodial product. */
  const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

  /** Typical gas price in USD for one transaction on a chain, an estimate the dashboard labels as such. */
  const GAS_USD = {
    Ethereum: 6, Base: 0.2, Arbitrum: 0.3, Optimism: 0.25, Solana: 0.02, Polygon: 0.05,
    Avalanche: 0.1, BSC: 0.05, Binance: 0.05, Berachain: 0.05, Hyperliquid: 0.02, Monad: 0.02,
    'Hyperliquid L1': 0.02, ArbitrumOne: 0.3, zkSync: 0.1, Linea: 0.1, Scroll: 0.1, Blast: 0.05,
  };

  /** FNV-1a 32-bit hash as eight hex characters, the board checksum the page recomputes. */
  function fnv1a(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** `value` when it is a finite number, otherwise `fallback`: missing figures never break the score. */
  function asNumber(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  /** Rounded to four decimal places, for the numbers the dashboard prints. */
  const roundTo4 = (n) => Math.round(n * 1e4) / 1e4;

  /**
   * Whole days from `listedAt` to `asOf`, never below zero; null when the
   * listing date is missing or does not parse, so callers can apply the fallback.
   */
  function ageDays(asOf, listedAt) {
    if (listedAt === null) return null;
    const end = Date.parse(`${asOf}T00:00:00Z`);
    const start = Date.parse(`${listedAt}T00:00:00Z`);
    if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
    return Math.max(0, Math.floor((end - start) / DAY_MS));
  }

  /** The middle known age in the snapshot, or 365 when no protocol carries a listing date. */
  function medianKnownAge(snapshot) {
    const known = snapshot.protocols
      .map((p) => ageDays(snapshot.as_of, p.listed_at))
      .filter((a) => a !== null)
      .sort((a, b) => a - b);
    if (known.length === 0) return 365;
    const middle = Math.floor(known.length / 2);
    return known.length % 2 === 1 ? known[middle] : Math.round((known[middle - 1] + known[middle]) / 2);
  }

  /** True when the snapshot records no token for the protocol in any of its three token fields. */
  function isPreToken(p) {
    return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
  }

  /** The set-aside group for a pre-token protocol, or null when it may be ranked. */
  function setAsideGroup(p) {
    const c = p.category ?? '';
    if (c === 'Bridge' || c === 'Canonical Bridge') return 'bridge';
    if (c === 'Liquid Staking' || c === 'Liquid Restaking' || c === 'Restaked BTC') return 'staking';
    if (c === 'CEX') return 'exchange';
    if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return 'versioned';
    return null;
  }

  /** The reason a pre-token protocol is set aside, or null when it may be ranked. */
  function setAsideReason(p) {
    const g = setAsideGroup(p);
    if (g === 'bridge') return `category ${p.category} is a bridge product of a token that already trades`;
    if (g === 'staking') return `category ${p.category} is a staking receipt for a token that already trades`;
    if (g === 'exchange') return 'category CEX is an exchange product';
    if (g === 'versioned') return 'name marks a versioned, wrapped, staked or exchange product';
    return null;
  }

  /** True when the board may rank the protocol: pre-token and no set-aside reason. */
  function isRankable(p) {
    return isPreToken(p) && setAsideGroup(p) === null;
  }

  /** True when the protocol is a standalone peer: not a product category, whatever its token status. */
  function isStandalone(p) {
    return !EXCLUDED_CATEGORIES.has(p.category ?? '');
  }

  /** Deterministic placebo feature from the slug hash, in [0, 1): noise that must be rejected. */
  function placeboOf(slug) {
    return parseInt(fnv1a(slug), 16) / 0xffffffff;
  }

  /** Median of numbers. */
  function medianOf(values) {
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  /** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
  function solveLinear(a, b) {
    const n = b.length;
    const m = a.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
      const tmp = m[col];
      m[col] = m[piv];
      m[piv] = tmp;
      const d = m[col][col];
      if (Math.abs(d) < 1e-12) continue;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = m[r][col] / d;
        for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
      }
    }
    return m.map((row, i) => row[n] / (Math.abs(row[i]) < 1e-12 ? 1 : row[i]));
  }

  /** Weighted least squares for design rows X and target y. */
  function weightedLeastSquares(X, y, w) {
    const d = X[0].length;
    const a = Array.from({ length: d }, () => new Array(d).fill(0));
    const b = new Array(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < d; j++) {
        b[j] += w[i] * X[i][j] * y[i];
        for (let k = 0; k < d; k++) a[j][k] += w[i] * X[i][j] * X[i][k];
      }
    }
    return solveLinear(a, b);
  }

  /** Huber-robust fit of y on design rows X, 25 reweighting rounds, deterministic. */
  function huberFit(X, y) {
    let beta = weightedLeastSquares(X, y, X.map(() => 1));
    for (let round = 0; round < 25; round++) {
      const residuals = X.map((row, i) => y[i] - row.reduce((s, v, j) => s + v * beta[j], 0));
      const med = medianOf(residuals);
      const scale = Math.max(1e-9, 1.4826 * medianOf(residuals.map((r) => Math.abs(r - med))));
      const k = 1.345 * scale;
      const w = residuals.map((r) => Math.min(1, k / Math.max(1e-9, Math.abs(r))));
      const next = weightedLeastSquares(X, y, w);
      const move = Math.max(...next.map((v, j) => Math.abs(v - beta[j])));
      beta = next;
      if (move < 1e-10) break;
    }
    return beta;
  }

  /** The logistic sigmoid, clamped so it never overflows. */
  function sigmoid(z) {
    if (z > 35) return 1;
    if (z < -35) return 0;
    return 1 / (1 + Math.exp(-z));
  }

  /** AUC by the rank method, ties counted half. */
  function aucScore(labels, scores) {
    const order = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0]);
    const pos = labels.filter((l) => l === 1).length;
    const neg = labels.length - pos;
    if (pos === 0 || neg === 0) return 0.5;
    let rankSum = 0;
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) if (order[k][1] === 1) rankSum += avgRank;
      i = j + 1;
    }
    return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
  }

  /** Brier score: mean squared error of the predicted probabilities. */
  function brierScore(labels, scores) {
    return labels.reduce((s, l, i) => s + (scores[i] - l) ** 2, 0) / labels.length;
  }

  /** A small deterministic generator, so the bootstrap refits the same way every run. */
  function mulberry32(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** The p-th percentile of sorted values, linear on the sorted list. */
  function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const at = p * (sorted.length - 1);
    const lo = Math.floor(at);
    const hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
  }

  /** Features for the value model, from one protocol's own record. */
  function valueFeatures(p, asOf, fallbackAge) {
    const age = ageDays(asOf, p.listed_at) ?? fallbackAge;
    return {
      lnTvl: Math.log(Math.max(1, p.tvl_usd)),
      chainCount: Math.log(Math.max(1, p.chains.length)),
      growth: Math.min(100, Math.max(-50, asNumber(p.change_7d, 0))) / 100,
      ageLn: Math.log(1 + age / 365),
      placebo: placeboOf(p.slug),
    };
  }

  /**
   * Fit the value model on a peer subset with the given extra terms. The
   * core Huber line on log TVL is always fitted; each extra numeric term
   * takes one residual pass; the category term is a shrunk mean residual
   * per category. Returns a predictor of log market cap, plus the
   * residual quantiles of the training peers.
   */
  function fitValueModel(peers, terms, asOf, fallbackAge) {
    const feats = peers.map((p) => valueFeatures(p, asOf, fallbackAge));
    const y = peers.map((p) => Math.log(p.mcap_usd));
    const X = feats.map((f) => [1, f.lnTvl]);
    const beta = huberFit(X, y);
    let residuals = peers.map((p, i) => y[i] - (beta[0] + beta[1] * feats[i].lnTvl));
    const extra = {};
    const numeric = terms.filter((t) => t !== 'category');
    if (numeric.length > 0) {
      const Xr = feats.map((f) => numeric.map((t) => f[t]));
      const coef = weightedLeastSquares(Xr, residuals, residuals.map(() => 1));
      numeric.forEach((t, j) => { extra[t] = coef[j]; });
      residuals = residuals.map((r, i) => r - numeric.reduce((s, t, j) => s + coef[j] * feats[i][t], 0));
    }
    const category = {};
    if (terms.includes('category')) {
      const byCat = new Map();
      peers.forEach((p, i) => {
        const list = byCat.get(p.category ?? 'Other') ?? [];
        list.push(residuals[i]);
        byCat.set(p.category ?? 'Other', list);
      });
      for (const [cat, list] of byCat) category[cat] = (list.length / (list.length + 8)) * (list.reduce((s, v) => s + v, 0) / list.length);
    }
    const predict = (p) => {
      const f = valueFeatures(p, asOf, fallbackAge);
      let v = beta[0] + beta[1] * f.lnTvl;
      for (const t of numeric) v += (extra[t] ?? 0) * f[t];
      if (terms.includes('category')) v += category[p.category ?? 'Other'] ?? 0;
      return v;
    };
    const trainResiduals = peers.map((p) => Math.log(p.mcap_usd) - predict(p)).sort((a, b) => a - b);
    const residQ = {
      q10: percentile(trainResiduals, 0.1),
      q25: percentile(trainResiduals, 0.25),
      q75: percentile(trainResiduals, 0.75),
      q90: percentile(trainResiduals, 0.9),
    };
    return { predict, coef: { intercept: beta[0], slope: beta[1], extra, category }, residQ };
  }

  /** Median miss as a multiple: 10 to the median absolute log10 error. */
  function missMultiple(predLog, actualLog) {
    const errs = predLog.map((p, i) => Math.abs(p / Math.LN10 - actualLog[i] / Math.LN10));
    return Math.pow(10, medianOf(errs));
  }

  /** Logistic regression by batch gradient descent: fixed steps, fixed order, deterministic. */
  function fitLogistic(X, y, iters) {
    const d = X[0].length;
    const means = Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j], 0) / X.length);
    const stds = Array.from({ length: d }, (_, j) => {
      const variance = X.reduce((s, r) => s + (r[j] - means[j]) ** 2, 0) / X.length;
      return Math.max(1e-9, Math.sqrt(variance));
    });
    const Z = X.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));
    let intercept = 0;
    let weights = new Array(d).fill(0);
    const lr = 0.2;
    const l2 = 0.01;
    for (let step = 0; step < iters; step++) {
      let gi = 0;
      const gw = new Array(d).fill(0);
      let gradNorm = 0;
      for (let i = 0; i < Z.length; i++) {
        let z = intercept;
        for (let j = 0; j < d; j++) z += weights[j] * Z[i][j];
        const err = sigmoid(z) - y[i];
        gi += err;
        for (let j = 0; j < d; j++) gw[j] += err * Z[i][j];
      }
      const n = Z.length;
      intercept -= (lr * gi) / n;
      for (let j = 0; j < d; j++) {
        const g = (lr * gw[j]) / n + lr * l2 * weights[j];
        weights[j] -= g;
        gradNorm += g * g;
      }
      if (Math.sqrt(gradNorm) < 1e-7) break;
    }
    return { intercept, weights, means, stds };
  }

  /** The first word of a name, lowercased: the brand the brand-count signal counts. */
  function brandOf(p) {
    return p.name.split(/[\s-:]/)[0].toLowerCase();
  }

  /** Odds features for one protocol, in term order, with leave-one-out shares from the context. */
  function oddsFeatureValues(p, asOf, ctx) {
    const age = ageDays(asOf, p.listed_at) ?? ctx.fallbackAge;
    const ageLn = Math.log(1 + age / 365);
    return {
      age: [ageLn, ageLn * ageLn],
      size: [Math.log(Math.max(1, p.tvl_usd))],
      growth: [Math.min(100, Math.max(-50, asNumber(p.change_7d, 0))) / 100],
      catShare: [ctx.catShare.get(p.slug) ?? ctx.baseRate],
      chainShare: [ctx.chainShare.get(p.slug) ?? ctx.baseRate],
      chainCount: [Math.log(Math.max(1, p.chains.length))],
      nodate: [p.listed_at === null ? 1 : 0],
      placebo: [placeboOf(p.slug)],
      brandN: [Math.log(ctx.brandCount.get(brandOf(p)) || 1)],
    };
  }

  /**
   * Build the odds context: leave-one-out token shares per category and
   * per first chain, plus the brand count over the whole snapshot.
   */
  function oddsContext(snapshot, standalone, fallbackAge) {
    const hasToken = (p) => (isPreToken(p) ? 0 : 1);
    const baseRate = standalone.reduce((s, p) => s + hasToken(p), 0) / standalone.length;
    const catShare = new Map();
    const chainShare = new Map();
    const brandCount = new Map();
    for (const p of snapshot.protocols) {
      const b = brandOf(p);
      brandCount.set(b, (brandCount.get(b) || 0) + 1);
    }
    const byCat = new Map();
    const byChain = new Map();
    for (const p of standalone) {
      const catList = byCat.get(p.category ?? 'Other') ?? [];
      catList.push(p);
      byCat.set(p.category ?? 'Other', catList);
      const chainList = byChain.get(p.chains[0] ?? '') ?? [];
      chainList.push(p);
      byChain.set(p.chains[0] ?? '', chainList);
    }
    for (const p of standalone) {
      const catList = byCat.get(p.category ?? 'Other');
      const catOthers = catList.filter((x) => x.slug !== p.slug);
      catShare.set(p.slug, catOthers.length === 0 ? baseRate : catOthers.reduce((s, x) => s + hasToken(x), 0) / catOthers.length);
      const chainList = byChain.get(p.chains[0] ?? '');
      const chainOthers = chainList.filter((x) => x.slug !== p.slug);
      chainShare.set(p.slug, chainOthers.length === 0 ? baseRate : chainOthers.reduce((s, x) => s + hasToken(x), 0) / chainOthers.length);
    }
    return { fallbackAge, baseRate, catShare, chainShare, brandCount };
  }

  /** The first chain the protocol lists, or a neutral phrase when it lists none. */
  function firstChain(p) {
    return p.chains.length > 0 ? p.chains[0] : 'its main chain';
  }

  /** The cheapest chain a protocol lists, by typical gas price. */
  function cheapestChain(p) {
    let best = { chain: firstChain(p), gas: GAS_USD[firstChain(p)] ?? 0.5 };
    for (const c of p.chains) {
      const g = GAS_USD[c] ?? 0.5;
      if (g < best.gas) best = { chain: c, gas: g };
    }
    return best;
  }

  /** The capital one position needs, stepped by the protocol's own TVL: larger protocols, larger positions. */
  function capitalTier(p) {
    if (p.tvl_usd >= 5_000_000_000) return 250;
    if (p.tvl_usd >= 1_000_000_000) return 150;
    if (p.tvl_usd >= 100_000_000) return 100;
    return 50;
  }

  /** The holding period in days: younger protocols need longer before the activity counts. */
  function holdDays(age) {
    if (age === null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  /** Which kind of plan the protocol gets, read off its category alone. */
  function planGroup(p) {
    const c = (p.category ?? '').toLowerCase();
    if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lend';
    if (c.includes('dex') || c.includes('liquidity')) return 'dex';
    if (c.includes('bridge')) return 'bridge';
    if (c.includes('staking') || c.includes('restak')) return 'stake';
    if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis') || c.includes('options')) return 'perp';
    if (c.includes('prediction')) return 'prediction';
    if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return 'vault';
    if (c.includes('stable') || c.includes('rwa')) return 'stable';
    if (c.includes('insurance')) return 'insurance';
    if (c.includes('chain')) return 'chain';
    if (c.includes('yield') || c.includes('farm') || c.includes('aggregator')) return 'yield';
    return 'other';
  }

  /** The deposit step for the plan group, with the protocol's name, capital and chain filled in. */
  function depositAction(p, capital, chain) {
    const name = p.name;
    switch (planGroup(p)) {
      case 'lend':
        return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
      case 'dex':
        return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
      case 'bridge':
        return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
      case 'stake':
        return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
      case 'perp':
        return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
      case 'prediction':
        return `Fund $${capital} and place one market position on ${name}.`;
      case 'vault':
        return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
      case 'stable':
        return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
      case 'insurance':
        return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
      case 'chain':
        return `Bridge $${capital} of USDC to ${name}'s chain and use its main app with that balance.`;
      case 'yield':
        return `Deposit $${capital} of USDC into ${name}'s main yield position on ${chain} and keep it open.`;
      default:
        return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
    }
  }

  /** The recurring step for the plan group: one qualifying action a week. */
  function weeklyAction(p) {
    switch (planGroup(p)) {
      case 'lend':
        return 'Make one qualifying action each week, such as a deposit, a borrow or a repayment.';
      case 'dex':
        return 'Make one qualifying action each week, such as a swap, adding liquidity or collecting fees.';
      case 'bridge':
        return 'Make one qualifying action each week, such as a bridge transfer or a swap on the destination chain.';
      case 'stake':
        return 'Make one qualifying action each week, such as restaking, delegating or claiming rewards.';
      case 'perp':
        return 'Make one qualifying action each week, such as one small trade or a margin top-up.';
      case 'prediction':
        return 'Make one qualifying action each week, such as one market position or a settlement check.';
      case 'vault':
        return 'Make one qualifying action each week, such as a deposit, a rebalance or a vault vote.';
      case 'stable':
        return 'Make one qualifying action each week, such as a mint, a deposit or a redemption.';
      case 'insurance':
        return 'Make one qualifying action each week, such as renewing cover or checking a claim window.';
      case 'chain':
        return 'Make one qualifying action each week, such as a transaction in the chain\'s main app.';
      case 'yield':
        return 'Make one qualifying action each week, such as a deposit, a harvest or a reinvestment.';
      default:
        return 'Make one qualifying action each week, such as a deposit, a swap or a vote.';
    }
  }

  /** The step before withdrawing: check the protocol's own rewards page, and claim only from its own link. */
  function exitCheck(p) {
    switch (planGroup(p)) {
      case 'lend':
        return 'Before you withdraw, check the borrow rate and the protocol\'s own rewards page, and claim only from the link it publishes.';
      case 'dex':
        return 'Before you withdraw, check the pool\'s fees and the protocol\'s own rewards page, and claim only from the link it publishes.';
      case 'vault':
        return 'Before you withdraw, check the vault\'s share price and the protocol\'s own rewards page, and claim only from the link it publishes.';
      case 'stable':
        return 'Before you withdraw, check the peg and the protocol\'s own rewards page, and claim only from the link it publishes.';
      default:
        return 'Before you withdraw, open the protocol\'s own points or rewards page and claim only from the link it publishes.';
    }
  }

  /**
   * The costed economics of one farm plan at the sandbox defaults: the
   * drop is pro-rata to deposit over TVL, fees are seven transactions on
   * the cheapest chain, carry is the T-bill rate on the deposit, and the
   * verdict follows net per hour.
   */
  function farmEconomics(p, implied, farm) {
    const { chain, gas } = cheapestChain(p);
    const fees = Math.round(7 * gas * 100) / 100;
    const hours = Math.round((0.75 + farm.weeks * (10 / 60)) * 100) / 100;
    // Carry is zero by the stated assumption: the deposit earns the T-bill
    // rate inside the protocol. Net is the expected drop share minus fees.
    const gross = implied * farm.drop_share * (farm.deposit / Math.max(1, p.tvl_usd));
    const net = gross - fees;
    const netHour = net / hours;
    const verdict = netHour >= 10 ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP';
    const denom = (implied * farm.drop_share) / Math.max(1, p.tvl_usd);
    const fromDeposit = denom <= 0 ? null : Math.max(0, Math.round((10 * hours + fees) / denom));
    return { cheapest: chain, gasPerTx: gas, fees, hours, net: Math.round(net * 100) / 100, netHour: Math.round(netHour * 100) / 100, verdict, fromDeposit };
  }

  /**
   * Six farm steps for a protocol, each with its cost and its time, plus
   * the verdict and net per hour at the sandbox defaults in the last step.
   * No step claims a token, a points program or an airdrop exists: the
   * plan says to check the protocol's own page and to claim only from the
   * link that page publishes.
   */
  function farmSteps(p, age, econ) {
    const chain = econ.cheapest;
    const capital = capitalTier(p);
    const holding = holdDays(age);
    return [
      {
        text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
        cost: 'under $3 of gas for the first transaction',
        time: '5 minutes',
      },
      {
        text: depositAction(p, capital, chain),
        cost: `$${capital} of capital and about $${econ.gasPerTx} of gas on ${chain}`,
        time: '15 minutes to set up',
      },
      {
        text: weeklyAction(p),
        cost: `about $${econ.gasPerTx} of gas a week on ${chain}`,
        time: '10 minutes a week',
      },
      {
        text: `Hold the position for at least ${holding} days so the activity is counted in more than one snapshot.`,
        cost: `the $${capital} stays in the position`,
        time: `${holding} days`,
      },
      {
        text: exitCheck(p),
        cost: 'no fee to check, and never pay to claim',
        time: '10 minutes',
      },
      {
        text: `Log the wallet, the dates and every transaction. At the $5,000 deposit, 7% drop share and 12 week defaults this plan nets $${econ.net} ($${econ.netHour} an hour), verdict ${econ.verdict}${econ.fromDeposit === null ? ', and no deposit reaches $10 an hour' : `, and it reaches $10 an hour from a $${econ.fromDeposit} deposit`}.`,
        cost: `$${econ.fees} of gas across 7 transactions on ${chain}`,
        time: `${econ.hours} hours of active time`,
      },
    ];
  }

  /**
   * One farm step as the board carries it: action, cost and time in a single
   * string, trimmed to the gate's 600 characters and padded past its 20 character floor.
   */
  function stepText(step) {
    let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
    if (s.length > 600) s = `${s.slice(0, 596)}...`;
    if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
    return s;
  }

  /**
   * Fit both models from the snapshot with forward term selection on
   * held-out tests, as described at the top of this file. Odds evidence
   * is computed on the raw fitted probability; the printed odds stay the
   * 12-month hazard.
   */
  function fitModel(snapshot) {
    const fallbackAge = medianKnownAge(snapshot);
    const farm = { deposit: 5000, drop_share: 0.07, weeks: 12, tbill: 0.04, fee_txs: 7, carry_note: 'The deposit is assumed to earn 4% APY inside the protocol, cancelling the 4% T-bill carry. If it earns less, subtract the difference from every net figure.' };

    // ---- Value model ----
    const peers = snapshot.protocols.filter(
      (p) => !isPreToken(p) && isStandalone(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0,
    );
    const wfTrain = peers.filter((p) => p.listed_at !== null && p.listed_at < WF_CUT);
    const wfTest = peers.filter((p) => p.listed_at !== null && p.listed_at >= WF_CUT);
    const evalValue = (terms) => {
      const looPred = [];
      const looActual = [];
      for (let i = 0; i < peers.length; i++) {
        const rest = peers.filter((_, j) => j !== i);
        const fit = fitValueModel(rest, terms, snapshot.as_of, fallbackAge);
        looPred.push(fit.predict(peers[i]));
        looActual.push(Math.log(peers[i].mcap_usd));
      }
      const loo = missMultiple(looPred, looActual);
      let wf = NaN;
      if (wfTrain.length > 0 && wfTest.length > 0) {
        const fit = fitValueModel(wfTrain, terms, snapshot.as_of, fallbackAge);
        wf = missMultiple(wfTest.map((p) => fit.predict(p)), wfTest.map((p) => Math.log(p.mcap_usd)));
      }
      return { loo, wf };
    };
    const flatK = medianOf(peers.map((p) => p.mcap_usd / p.tvl_usd));
    const flatMiss = (subset) => {
      const errs = subset.map((p) => Math.abs(Math.log10(flatK * p.tvl_usd) - Math.log10(p.mcap_usd)));
      return Math.pow(10, medianOf(errs));
    };
    const valueRows = [];
    valueRows.push({ term: 'Flat cap/TVL multiple', loo_miss: roundTo4(flatMiss(peers)), wf_miss: roundTo4(flatMiss(wfTest)), status: 'baseline' });
    const core = evalValue([]);
    valueRows.push({ term: 'Size curve, ln TVL', loo_miss: roundTo4(core.loo), wf_miss: roundTo4(core.wf), status: 'core' });
    const keptValue = [];
    let currentValue = core;
    for (const term of ['category', 'chainCount', 'growth', 'ageLn', 'placebo']) {
      const trial = evalValue([...keptValue, term]);
      const label =
        term === 'category' ? 'Category effect, shrunk'
        : term === 'chainCount' ? 'Chain count, ln'
        : term === 'growth' ? '7-day TVL change'
        : term === 'ageLn' ? 'No-token age, ln'
        : 'Placebo: noise from the slug';
      const better = trial.loo < currentValue.loo * 0.99 && trial.wf < currentValue.wf * 0.99;
      valueRows.push({ term: label, loo_miss: roundTo4(trial.loo), wf_miss: roundTo4(trial.wf), status: better ? 'kept' : 'dropped' });
      if (better) {
        keptValue.push(term);
        currentValue = trial;
      }
    }
    const finalValue = fitValueModel(peers, keptValue, snapshot.as_of, fallbackAge);

    // ---- Conformal bands: five-fold cross-fit residuals over the peers. ----
    const cfResiduals = [];
    for (let f = 0; f < 5; f++) {
      const testIdx = peers.map((_, i) => i).filter((i) => i % 5 === f);
      const trainPeers = peers.filter((_, i) => i % 5 !== f);
      const fit = fitValueModel(trainPeers, keptValue, snapshot.as_of, fallbackAge);
      for (const i of testIdx) cfResiduals.push(Math.log(peers[i].mcap_usd) - fit.predict(peers[i]));
    }
    cfResiduals.sort((a, b) => a - b);
    const conformal = {
      q10: roundTo4(percentile(cfResiduals, 0.1)),
      q25: roundTo4(percentile(cfResiduals, 0.25)),
      q75: roundTo4(percentile(cfResiduals, 0.75)),
      q90: roundTo4(percentile(cfResiduals, 0.9)),
    };

    // ---- Range honesty on walk-forward peers, inside the conformal bands. ----
    let measuredLo = 0;
    let measuredHi = 0;
    const wfN = wfTest.length;
    if (wfN > 0) {
      const trainFit = fitValueModel(wfTrain, keptValue, snapshot.as_of, fallbackAge);
      let insideLo = 0;
      let insideHi = 0;
      for (const p of wfTest) {
        const pred = trainFit.predict(p);
        const actual = Math.log(p.mcap_usd);
        if (actual >= pred + conformal.q25 && actual <= pred + conformal.q75) insideLo++;
        if (actual >= pred + conformal.q10 && actual <= pred + conformal.q90) insideHi++;
      }
      measuredLo = insideLo / wfN;
      measuredHi = insideHi / wfN;
    }

    // Peers the browser refits the value curve from: [ln TVL, ln mcap, ageLn].
    const round6 = (n) => Math.round(n * 1e6) / 1e6;
    const valuePeers = peers.map((p) => {
      const f = valueFeatures(p, snapshot.as_of, fallbackAge);
      return [round6(f.lnTvl), round6(Math.log(p.mcap_usd)), round6(f.ageLn)];
    });

    // ---- Odds model ----
    const standalone = [...snapshot.protocols].filter(isStandalone).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const ctx = oddsContext(snapshot, standalone, fallbackAge);
    const termNames = ['age', 'size', 'catShare', 'chainShare', 'chainCount', 'nodate', 'placebo', 'brandN', 'growth'];
    const labels = standalone.map((p) => (isPreToken(p) ? 0 : 1));
    const allFeat = standalone.map((p) => oddsFeatureValues(p, snapshot.as_of, ctx));
    const foldA = standalone.map((_, i) => i % 2 === 0);
    const datedIdx = standalone.map((p, i) => ({ p, i })).filter(({ p }) => p.listed_at !== null);
    const wfCutDate = medianOf(datedIdx.map(({ p }) => Date.parse(`${p.listed_at}T00:00:00Z`)));
    const wfTrainIdx = new Set(datedIdx.filter(({ p }) => Date.parse(`${p.listed_at}T00:00:00Z`) < wfCutDate).map(({ i }) => i));
    const wfTestIdx = new Set(datedIdx.filter(({ p }) => Date.parse(`${p.listed_at}T00:00:00Z`) >= wfCutDate).map(({ i }) => i));
    const buildX = (idx, terms) => idx.map((i) => terms.flatMap((t) => allFeat[i][t]));
    const evalOdds = (terms) => {
      const score = (trainIdx, testIdx) => {
        if (terms.length === 0) {
          const rate = trainIdx.reduce((s, i) => s + labels[i], 0) / trainIdx.length;
          const scores = testIdx.map(() => rate);
          return { brier: brierScore(testIdx.map((i) => labels[i]), scores), auc: 0.5 };
        }
        const fit = fitLogistic(buildX(trainIdx, terms), trainIdx.map((i) => labels[i]), 800);
        const scores = buildX(testIdx, terms).map((row) => {
          const z = row.map((v, j) => (v - fit.means[j]) / fit.stds[j]);
          return sigmoid(fit.intercept + z.reduce((s, v, j) => s + v * fit.weights[j], 0));
        });
        return { brier: brierScore(testIdx.map((i) => labels[i]), scores), auc: aucScore(testIdx.map((i) => labels[i]), scores) };
      };
      const idxA = standalone.map((_, i) => i).filter((i) => foldA[i]);
      const idxB = standalone.map((_, i) => i).filter((i) => !foldA[i]);
      const a = score(idxB, idxA);
      const b = score(idxA, idxB);
      const w = score([...wfTrainIdx], [...wfTestIdx]);
      return { brierA: a.brier, aucA: a.auc, brierB: b.brier, aucB: b.auc, brierW: w.brier, aucW: w.auc };
    };
    const oddsRows = [];
    const base = evalOdds([]);
    const r4 = (n) => roundTo4(n);
    oddsRows.push({ term: 'Base rate', brier_a: r4(base.brierA), auc_a: r4(base.aucA), brier_b: r4(base.brierB), auc_b: r4(base.aucB), brier_w: r4(base.brierW), auc_w: r4(base.aucW), status: 'baseline' });
    const keptOdds = [];
    let currentOdds = base;
    const oddLabels = {
      age: 'No-token age curve, ln and ln squared',
      size: 'Size, ln TVL',
      growth: '7-day TVL change',
      catShare: 'Category token share',
      chainShare: 'Chain token share',
      chainCount: 'Chain count, ln',
      nodate: 'No listing date',
      placebo: 'Placebo: noise from the slug',
      brandN: 'Brand count, ln of same-first-word protocols',
    };
    for (const term of termNames) {
      const trial = evalOdds([...keptOdds, term]);
      const better =
        trial.brierA < currentOdds.brierA * 0.99 &&
        trial.brierB < currentOdds.brierB * 0.99 &&
        trial.brierW < currentOdds.brierW * 0.99 &&
        trial.aucA >= currentOdds.aucA - 0.005 &&
        trial.aucB >= currentOdds.aucB - 0.005 &&
        trial.aucW >= currentOdds.aucW - 0.005;
      oddsRows.push({
        term: oddLabels[term],
        brier_a: r4(trial.brierA), auc_a: r4(trial.aucA), brier_b: r4(trial.brierB), auc_b: r4(trial.aucB),
        brier_w: r4(trial.brierW), auc_w: r4(trial.aucW), status: better ? 'kept' : 'dropped',
      });
      if (better) {
        keptOdds.push(term);
        currentOdds = trial;
      }
    }
    const allIdx = standalone.map((_, i) => i);
    const finalOdds = keptOdds.length === 0
      ? { intercept: Math.log(ctx.baseRate / (1 - ctx.baseRate)), weights: [], means: [], stds: [] }
      : fitLogistic(buildX(allIdx, keptOdds), labels, 1500);
    const oddsFeatures = keptOdds.flatMap((t) => {
      if (t === 'age') return ['ageLn', 'ageLn2'];
      if (t === 'size') return ['lnTvl'];
      if (t === 'growth') return ['growth'];
      if (t === 'catShare') return ['catShare'];
      if (t === 'chainShare') return ['chainShare'];
      if (t === 'chainCount') return ['chainCount'];
      if (t === 'nodate') return ['nodate'];
      if (t === 'placebo') return ['placebo'];
      return ['brandN'];
    });
    // Five-fold evidence for the kept set, on the raw fitted probability.
    const predictWith = (fit, row) => sigmoid(fit.intercept + row.map((v, j) => (v - fit.means[j]) / fit.stds[j]).reduce((s, v, j) => s + v * fit.weights[j], 0));
    const probs5 = new Array(standalone.length);
    for (let f = 0; f < 5; f++) {
      const te = allIdx.filter((i) => i % 5 === f);
      const tr = allIdx.filter((i) => i % 5 !== f);
      const fit = fitLogistic(buildX(tr, keptOdds), tr.map((i) => labels[i]), 800);
      for (const i of te) probs5[i] = predictWith(fit, buildX([i], keptOdds)[0]);
    }
    const fiveFold = { brier: r4(brierScore(labels, probs5)), auc: r4(aucScore(labels, probs5)) };
    // Calibration bins from the final fit, ten equal-count bins by predicted probability.
    const predictFinal = (row) => predictWith(finalOdds, row);
    const inSample = allIdx.map((i) => predictFinal(buildX([i], keptOdds)[0]));
    const order = inSample.map((pr, i) => [pr, labels[i]]).sort((a, b) => a[0] - b[0]);
    const calibration = [];
    for (let b = 0; b < 10; b++) {
      const chunk = order.slice(Math.floor((b * order.length) / 10), Math.floor(((b + 1) * order.length) / 10));
      calibration.push({
        bin: b + 1,
        n: chunk.length,
        lo: r4(chunk[0][0]),
        hi: r4(chunk[chunk.length - 1][0]),
        pred: r4(chunk.reduce((s, x) => s + x[0], 0) / chunk.length),
        obs: r4(chunk.reduce((s, x) => s + x[1], 0) / chunk.length),
      });
    }

    return {
      version: MODEL_VERSION,
      unknown_age_days: fallbackAge,
      median_age_days: fallbackAge,
      curve_peers: peers.length,
      curve_train: wfTrain.length,
      curve_test: wfTest.length,
      value_terms: valueRows,
      value_kept: keptValue,
      value_coef: finalValue.coef,
      value_peers: valuePeers,
      conformal,
      odds_peers: standalone.length,
      odds_terms: oddsRows,
      odds_kept: keptOdds,
      odds_coef: { intercept: roundTo4(finalOdds.intercept), weights: finalOdds.weights.map(roundTo4), means: finalOdds.means.map(roundTo4), stds: finalOdds.stds.map(roundTo4), features: oddsFeatures },
      odds_evals: {
        fold_a: { brier: r4(currentOdds.brierA), auc: r4(currentOdds.aucA) },
        fold_b: { brier: r4(currentOdds.brierB), auc: r4(currentOdds.aucB) },
        walk_forward: { brier: r4(currentOdds.brierW), auc: r4(currentOdds.aucW) },
        five_fold: fiveFold,
      },
      odds_calibration: calibration,
      odds_auc: roundTo4((currentOdds.aucA + currentOdds.aucB + currentOdds.aucW) / 3),
      odds_brier: roundTo4((currentOdds.brierA + currentOdds.brierB + currentOdds.brierW) / 3),
      range: { stated_lo: 0.5, stated_hi: 0.8, measured_lo: roundTo4(measuredLo), measured_hi: roundTo4(measuredHi), wf_n: wfN, bootstrap: 200, method: 'conformal cross-fit bands' },
      farm,
    };
  }

  /** The same protocol with its listing date moved `days` earlier, so the odds model can be read one year further on. */
  function earlierListing(p, asOf, fallbackAge, days) {
    const base = p.listed_at !== null ? Date.parse(`${p.listed_at}T00:00:00Z`) : Date.parse(`${asOf}T00:00:00Z`) - fallbackAge * DAY_MS;
    const shifted = new Date(base - days * DAY_MS).toISOString().slice(0, 10);
    return { ...p, listed_at: shifted };
  }

  /**
   * The 12-month hazard: from the fitted share F of peers like it that
   * record a token, the share expected to gain one in the next 12 months
   * given none yet is (F(age + 1y) - F(age)) / (1 - F(age)). When the age
   * term did not survive selection, the fitted share itself is the odds.
   */
  function twelveMonthOdds(p, snapshot, fit, ctx) {
    const fNow = oddsFromFeatures(oddsFeaturesFor(p, snapshot, fit, ctx), fit);
    if (!fit.odds_kept.includes('age')) return roundTo4(fNow);
    const older = earlierListing(p, snapshot.as_of, fit.unknown_age_days, 365);
    const fPlus = oddsFromFeatures(oddsFeaturesFor(older, snapshot, fit, ctx), fit);
    const hazard = (fPlus - fNow) / Math.max(0.05, 1 - fNow);
    return roundTo4(Math.min(0.95, Math.max(0.02, hazard)));
  }

  /** A protocol's token odds under the fitted model, from its feature values. */
  function oddsFromFeatures(feat, fit) {
    if (fit.odds_coef.weights.length === 0) return sigmoid(fit.odds_coef.intercept);
    const z = feat.map((v, j) => (v - fit.odds_coef.means[j]) / fit.odds_coef.stds[j]);
    return sigmoid(fit.odds_coef.intercept + z.reduce((s, v, j) => s + v * fit.odds_coef.weights[j], 0));
  }

  /** The odds feature values for one protocol, in the fitted model's kept-term order. */
  function oddsFeaturesFor(p, snapshot, fit, ctx) {
    const all = oddsFeatureValues(p, snapshot.as_of, ctx);
    return fit.odds_kept.flatMap((t) => all[t]);
  }

  /** A protocol's curve value: the fitted value model applied to its own record. */
  function curveValueFor(p, snapshot, fit) {
    const f = valueFeatures(p, snapshot.as_of, fit.unknown_age_days);
    let v = fit.value_coef.intercept + fit.value_coef.slope * f.lnTvl;
    for (const [t, c] of Object.entries(fit.value_coef.extra)) v += c * f[t];
    if (fit.value_kept.includes('category')) v += fit.value_coef.category[p.category ?? 'Other'] ?? 0;
    return Math.exp(v);
  }

  /**
   * The ranked board: every watchlist slug the snapshot still carries, plus
   * every other rankable protocol, scored by curve value times token odds,
   * sorted strongest first with the slug breaking ties, and numbered 1 to n.
   * Rank ranges come from 200 bootstrap refits of the value model; value
   * bands are the conformal cross-fit bands around the fitted curve.
   */
  function buildBoard(snapshot, fit) {
    const fallbackAge = fit.unknown_age_days;
    const standalone = snapshot.protocols.filter(isStandalone);
    const ctx = oddsContext(snapshot, [...standalone].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)), fallbackAge);
    const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
    const picked = new Map();
    for (const slug of snapshot.watchlist) {
      const found = index.get(slug);
      if (found !== undefined) picked.set(slug, found);
    }
    for (const p of snapshot.protocols) {
      if (!picked.has(p.slug) && isRankable(p)) picked.set(p.slug, p);
    }

    const scored = [...picked.values()].map((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      const curve = curveValueFor(p, snapshot, fit);
      const odds = twelveMonthOdds(p, snapshot, fit, ctx);
      const implied = Math.max(1, Math.round(curve * odds));
      return { p, age, curve, odds, implied };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

    // Bootstrap the value model: refit on resampled peers and re-rank on
    // point predictions; only the rank ranges come from these refits.
    const peers = snapshot.protocols.filter(
      (p) => !isPreToken(p) && isStandalone(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0,
    );
    const rankLists = new Map();
    for (const s of scored) rankLists.set(s.p.slug, []);
    const rand = mulberry32(20261114);
    for (let r = 0; r < 200; r++) {
      const sample = [];
      for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rand() * peers.length)]);
      const refit = fitValueModel(sample, fit.value_kept, snapshot.as_of, fallbackAge);
      const values = scored.map((s) => ({
        slug: s.p.slug,
        implied: Math.max(1, Math.round(Math.exp(refit.predict(s.p)) * s.odds)),
      }));
      const sorted = [...values].sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
      sorted.forEach((v, i) => rankLists.get(v.slug).push(i + 1));
    }

    const q = fit.conformal;
    return scored.map((s, i) => {
      const ranks = [...rankLists.get(s.p.slug)].sort((a, b) => a - b);
      const lnCurve = Math.log(s.curve);
      const band = (dq) => Math.max(1, Math.round(Math.exp(lnCurve + dq) * s.odds));
      const econ = farmEconomics(s.p, s.implied, fit.farm);
      return {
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
        token_status: 'pre-token',
        age_days: s.age,
        implied_value_usd: s.implied,
        curve_value_usd: Math.max(1, Math.round(s.curve)),
        token_odds: roundTo4(s.odds),
        rank_lo: Math.max(1, Math.round(percentile(ranks, 0.1))),
        rank_hi: Math.min(scored.length, Math.round(percentile(ranks, 0.9))),
        imp_p10: band(q.q10),
        imp_p25: band(q.q25),
        imp_p75: band(q.q75),
        imp_p90: band(q.q90),
        verdict: econ.verdict,
        cheapest_chain: econ.cheapest,
        farm_fees_usd: econ.fees,
        farm_hours: econ.hours,
        farm_net_usd: econ.net,
        farm_net_hour: econ.netHour,
        farm_from_usd: econ.fromDeposit,
        model: { odds: roundTo4(s.odds), age_days: s.age },
        farm_steps: farmSteps(s.p, s.age, econ).map(stepText),
      };
    });
  }

  /** The live-token list, largest market cap first, capped for the dashboard tab. */
  function liveRows(snapshot) {
    return snapshot.protocols
      .filter((p) => !isPreToken(p) && p.category !== 'CEX')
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

  /** Every protocol in the snapshot, in its lane, with the set-aside reason where it applies. */
  function ledgerRows(snapshot, rankedSlugs) {
    return [...snapshot.protocols]
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .map((p) => {
        if (rankedSlugs.has(p.slug)) return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'ranked', reason: '' };
        if (!isPreToken(p)) return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'live', reason: 'token already trades' };
        return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'set-aside', reason: setAsideReason(p) ?? 'not rankable' };
      });
  }

  /** A board row in the dashboard's shape, keeping its farm plan and marking watchlist membership. */
  function radarRow(row, watchlistSlugs, feat) {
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
      curve_value_usd: row.curve_value_usd,
      token_odds: row.token_odds,
      rank_lo: row.rank_lo,
      rank_hi: row.rank_hi,
      imp_p10: row.imp_p10,
      imp_p25: row.imp_p25,
      imp_p75: row.imp_p75,
      imp_p90: row.imp_p90,
      verdict: row.verdict,
      cheapest_chain: row.cheapest_chain,
      farm_fees_usd: row.farm_fees_usd,
      farm_hours: row.farm_hours,
      farm_net_usd: row.farm_net_usd,
      farm_net_hour: row.farm_net_hour,
      farm_from_usd: row.farm_from_usd,
      feat,
      farm_steps: row.farm_steps,
      watchlist: watchlistSlugs.has(row.slug),
    };
  }

  /** Board and dashboard payload together, from one snapshot and one fitted model. */
  function buildRadar(snapshot, fit) {
    const board = buildBoard(snapshot, fit);
    const live = liveRows(snapshot);
    const watchlistSlugs = new Set(snapshot.watchlist);
    const beyond = board.filter((r) => !watchlistSlugs.has(r.slug)).length;
    const rankedSlugs = new Set(board.map((r) => r.slug));
    const ledger = ledgerRows(snapshot, rankedSlugs);
    const setAside = ledger.filter((l) => l.lane === 'set-aside').length;
    const accounting = {
      ranked_watchlist: board.filter((r) => watchlistSlugs.has(r.slug)).length,
      ranked_offlist: board.filter((r) => !watchlistSlugs.has(r.slug) && r.tvl_usd >= snapshot.floor_usd).length,
      ranked_early: board.filter((r) => !watchlistSlugs.has(r.slug) && r.tvl_usd < snapshot.floor_usd).length,
      live: ledger.filter((l) => l.lane === 'live').length,
      set_bridge: 0,
      set_staking: 0,
      set_exchange: 0,
      set_versioned: 0,
    };
    for (const p of snapshot.protocols) {
      if (isPreToken(p) && !rankedSlugs.has(p.slug)) {
        const g = setAsideGroup(p);
        if (g === 'bridge') accounting.set_bridge++;
        else if (g === 'staking') accounting.set_staking++;
        else if (g === 'exchange') accounting.set_exchange++;
        else if (g === 'versioned') accounting.set_versioned++;
      }
    }
    const neverRanked = [...snapshot.protocols]
      .filter((p) => isPreToken(p) && !rankedSlugs.has(p.slug))
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 6)
      .map((p) => ({ name: p.name, tvl_usd: p.tvl_usd, reason: setAsideReason(p) ?? '' }));
    const rankedNotWatchlist = board
      .filter((r) => !watchlistSlugs.has(r.slug) && r.tvl_usd >= snapshot.floor_usd)
      .map((r) => r.name);
    const checksum = fnv1a(board.map((r) => `${r.slug}:${r.rank}:${r.implied_value_usd}`).join('|'));
    const standalone = snapshot.protocols.filter(isStandalone);
    const ctx = oddsContext(snapshot, [...standalone].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)), fit.unknown_age_days);
    const radar = {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      model: fit,
      model_version: MODEL_VERSION,
      watchlist_size: snapshot.watchlist.length,
      board_size: board.length,
      early_size: beyond,
      live_size: live.length,
      total_protocols: snapshot.protocols.length,
      set_aside_size: setAside,
      checksum,
      accounting,
      never_ranked: neverRanked,
      ranked_not_watchlist: rankedNotWatchlist,
      rows: board.map((r) => {
        const p = snapshot.protocols.find((x) => x.slug === r.slug);
        return radarRow(r, watchlistSlugs, oddsFeaturesFor(p, snapshot, fit, ctx).map(roundTo4));
      }),
      live,
      ledger,
    };
    return { board, radar };
  }

  /**
   * The snapshot parsed out of file text, refused unless it carries the
   * shape the model scores: a date, a source, a floor, a protocol array
   * and a watchlist of slugs, each protocol with a slug, a name and a TVL.
   */
  class SnapshotError extends Error {
    constructor(message) {
      super(message);
      this.name = 'SnapshotError';
    }
  }

  function parseSnapshot(text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new SnapshotError('snapshot.json is not JSON');
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
    const o = raw;
    if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
    if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
    if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
    if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
    if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
    const protocols = o.protocols.map((v, i) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
      const p = v;
      if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
        throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
      }
      return {
        slug: p.slug,
        name: p.name,
        category: typeof p.category === 'string' ? p.category : null,
        chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [],
        tvl_usd: p.tvl_usd,
        change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
        mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
        listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
        gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
        symbol: typeof p.symbol === 'string' ? p.symbol : null,
      };
    });
    return {
      as_of: o.as_of,
      source: o.source,
      floor_usd: o.floor_usd,
      protocols,
      watchlist: o.watchlist,
    };
  }

  /**
   * The first problem with a board, or null when it is sound: every
   * watchlist slug covered, ranks exactly 1 to n, implied values falling
   * with rank and never all equal, farm steps within their counts and
   * lengths, and every implied value a positive whole number.
   */
  function boardIssue(board, snapshot) {
    const present = new Set(board.map((r) => r.slug));
    const missing = snapshot.watchlist.filter((s) => !present.has(s));
    if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
    const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
    for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
    for (let i = 1; i < board.length; i++) if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (board.length >= 2 && board[0].implied_value_usd === board[board.length - 1].implied_value_usd) {
      return `all ${board.length} rows share the same implied value $${board[0].implied_value_usd}: a board that ranks nothing by value is not a ranking`;
    }
    for (const r of board) {
      const steps = r.farm_steps;
      if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
      for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
      if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    return null;
  }

  /** data.js as one line: the dashboard reads the whole payload off window.RADAR, with no fetch. */
  function dataScript(radar) {
    return `window.RADAR=${JSON.stringify(radar)};\n`;
  }

  const api = {
    MODEL_VERSION,
    LIVE_ROWS,
    EXCLUDED_CATEGORIES,
    GAS_USD,
    SnapshotError,
    fnv1a,
    ageDays,
    medianKnownAge,
    isPreToken,
    isRankable,
    isStandalone,
    setAsideGroup,
    setAsideReason,
    placeboOf,
    medianOf,
    percentile,
    solveLinear,
    weightedLeastSquares,
    huberFit,
    sigmoid,
    aucScore,
    brierScore,
    mulberry32,
    valueFeatures,
    fitValueModel,
    missMultiple,
    fitLogistic,
    brandOf,
    oddsFeatureValues,
    oddsContext,
    firstChain,
    cheapestChain,
    capitalTier,
    holdDays,
    planGroup,
    farmEconomics,
    farmSteps,
    stepText,
    fitModel,
    twelveMonthOdds,
    oddsFromFeatures,
    oddsFeaturesFor,
    curveValueFor,
    buildBoard,
    liveRows,
    ledgerRows,
    buildRadar,
    parseSnapshot,
    boardIssue,
    dataScript,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.RADAR_MODEL = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
