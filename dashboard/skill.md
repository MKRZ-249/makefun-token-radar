# Token Launch Radar skill

Read a sealed DefiLlama snapshot and rank the protocols that record no
token by the value a token launch would imply, with a costed farm plan
for each. This skill is the usage contract for the entry that ships
with this dashboard. Follow it and every number on the page reproduces
from the two data files, with no other source. If any number cannot be
traced to the two data files through the formulas below, do not quote
it.

## 1. How the pieces fit

Four pieces, four different jobs. Do not collapse them.

**The model is the producer.** `model.js` at the repository root,
run by `main.ts`, is the only place the fit happens. It reads the
snapshot, applies the eligibility rule, fits the value curve and the
odds fit, builds the board, and writes the two data files. The
dashboard loads the same file in the browser and refits the value
curve from the embedded peers, comparing its seal against the
program's output. The dashboard never invents a number: it
recomputes ranks, totals, verdicts, the checksum, the curve, the
farm waterfall, the decomposition, and the what-if results from the
data files with the same formulas.

**The data files are the only sources.** `board.json` is the
ranked board. `data.js` is `window.RADAR`: the same rows plus the
fitted model (term tables, coefficients, held-out scores, range
honesty, farm defaults, checksum), the ledger of all 758 protocols,
and the 24 largest live-token comps. Nothing else may be read: no
live price, no website, no social post, no memory of a protocol's
reputation. Section 2 lists every field.

**MCP is the wire, the tool schemas are the contract.** MCP, the
Model Context Protocol, is the wire a model uses to call outside
capabilities (specification, tools, 2026-07-28). Three roles: a
host runs the model, a client connects, a server exposes
capabilities. A server exposes tools, resources, or prompts; this
entry uses tools only, because every question it answers is a
parameterized query over tabular data. Lifecycle: an `initialize`
handshake agrees the protocol version and exchanges capabilities,
then the client discovers tools with `tools/list` and invokes one
with `tools/call`, over JSON-RPC 2.0. A server that supports tools
MUST declare the `tools` capability and MUST answer `tools/list`
with its tools in a deterministic order. Each tool has a unique
`name`, an optional `title`, a `description`, an `inputSchema` in
JSON Schema, an optional `outputSchema`, and `annotations` as
behavior hints. Arguments are validated against the schema before
the handler runs; bad arguments return a result marked
`isError: true`. Tools are model-controlled and a human SHOULD
always be able to deny an invocation. `dashboard/mcp.json` holds
the four tool schemas. They are schemas only: wire them to any
file-reading MCP server over the two data files. No live MCP server
is bundled or claimed. All four tools are read-only,
non-destructive, idempotent, and closed-world.

**This skill is the usage.** It states the reading order, the
model, the farm arithmetic, and the language rule. Tools without
the skill return numbers without meaning: a caller that does not
know the kept-term rule quotes dropped terms, and one that does not
know the hazard conversion quotes the raw fitted probability as the
12-month odds. The skill without tools has no calls to make. Read
the skill first, then call the tools. When the skill and a tool
result disagree, the skill's formulas decide.

**The dashboard is the surface.** It renders the board, the detail
view, the ledger, the live comps, and the model evidence from the
same two data files, in two modes: Human (easy, plain words) and
Agent (the full machine). Both modes recompute from `data.js` with
no network. Section 6 lists every control.

## 2. Data files, field by field

Top level of `data.js`: `as_of` (`2026-11-14`); `source` (the
DefiLlama endpoint and fetch time); `floor_usd` (50000000);
`model` (below); `model_version` (`radar-5`); `watchlist_size`
(40); `board_size` (198); `early_size` (158); `live_size` (24);
`total_protocols` (758); `set_aside_size` (144); `checksum`
(`3a75ac5c`); `accounting` (section 3); `never_ranked` (the six
largest set-aside pre-token protocols, name, TVL, reason);
`ranked_not_watchlist` (board rows not on the watchlist at or above
the floor); `rows` (198 board rows); `live` (24 live-token comps);
`ledger` (all 758 protocols).

A board row carries: `rank` (1 to 198, unique, implied value
non-increasing with rank); `slug`; `name`; `category`; `chains`;
`tvl_usd`; `change_7d` (percent, may be null); `mcap_usd` (null for
every ranked row); `listed_at` (date or null); `age_days`;
`implied_value_usd` (whole dollars, at least 1);
`curve_value_usd`; `token_odds` (the 12-month hazard, 0.02 to
0.95); `rank_lo`/`rank_hi` (10th/90th percentile ranks across 200
bootstrap refits); `imp_p10`/`imp_p25`/`imp_p75`/`imp_p90`
(conformal band endpoints); `verdict` (FARM, THIN, SKIP at the
sandbox defaults); `cheapest_chain`; `farm_fees_usd`,
`farm_hours`, `farm_net_usd`, `farm_net_hour`, `farm_from_usd`
(the deposit at which net per hour reaches $10, or null); `feat`
(the four odds feature values before standardization: ageLn, ageLn
squared, category token share, brand count); `farm_steps` (6
strings, 20 to 600 characters each); `watchlist`.

A ledger row carries `slug`, `name`, `category`, `tvl_usd`, `lane`
(`ranked`, `live`, `set-aside`), and `reason`. A live row carries
`slug`, `name`, `category`, `chains`, `tvl_usd`, `mcap_usd`, and
`change_7d`, sorted by market cap descending, top 24.
`board.json` carries the `rows` array only, under the key `rows`.

Model object: `version` (`radar-5`); `unknown_age_days` and
`median_age_days` (677); `curve_peers` (94); `curve_train` (42);
`curve_test` (29); `value_terms`; `value_kept` (`["ageLn"]`);
`value_coef`: intercept 8.633330193317537, slope
0.42575757023122673, extra `ageLn` -0.05218571534788151, category
effect `{}` (dropped); `value_peers` (94 `[ln TVL, ln mcap,
ageLn]` triples the browser refits from); `conformal`: q10
-2.4229, q25 -1.2285, q75 1.5870, q90 2.1668; `odds_peers` (525);
`odds_terms`; `odds_kept` (`["age", "catShare", "brandN"]`);
`odds_coef`: intercept 0.5298, weights [0.3754, 0.5420, 0.3624,
0.6810], means [0.9718, 1.1433, 0.5934, 0.3063], stds [0.4461,
0.8566, 0.2226, 0.4527], features `["ageLn", "ageLn2",
"catShare", "brandN"]`; `odds_evals`: fold A 0.1834/0.7917, fold
B 0.1759/0.7987, walk-forward 0.2118/0.6830, five-fold
0.1820/0.7883 (Brier/AUC, raw fitted probability, quoted
separately, never as one mean); `odds_calibration` (ten
equal-count bins: n, predicted range, mean predicted, observed
rate); `range`: stated 0.5/0.8, measured 0.5862/0.7241, `wf_n`
29, `bootstrap` 200, method conformal cross-fit bands; `farm` (the
defaults, section 4).

Checksum: FNV-1a 32-bit over `slug:rank:implied_value_usd`
joined with `|`, in rank order. Stored value `3a75ac5c`. The page
recomputes it and prints the comparison as a self-check. A
mismatch means the rows were altered after the model ran.

## 3. Eligibility, accounting, and the two fits

A protocol ranks when all three token fields are null
(`mcap_usd`, `gecko_id`, `symbol`) AND it is not in a set-aside
group: Bridge (Bridge, Canonical Bridge); Staking (Liquid
Staking, Liquid Restaking, Restaked BTC); Exchange (CEX);
Versioned (name ends in a version marker, contains the whole word
wrapped, staked, or staking, or starts with Binance, Coinbase,
Bybit, Kraken, Bitget, OKX, Bitfinex, or Gemini). Standalone means
the category is not in the six excluded categories; Cross Chain
Bridge is not excluded, so the standalone count is 525, not 518
(the 518 variant was tested and rejected by measurement).

The 758 account exactly: ranked watchlist 40, ranked off-list at
or above the floor 20, ranked early below the floor 138, live
token 416, set aside bridge 43, staking 43, exchange 42,
versioned 16. The six largest set-aside pre-token protocols:
Bybit $13,824,458,555, Bitfinex $12,570,924,793, Robinhood
$12,173,647,267 (exchange products); WBTC $7,908,800,359 and
Coinbase Bridge $7,230,438,318 (bridge products); Binance staked
ETH $7,448,338,841 (a staking receipt).

**Value if a token launches.** Fit set: 94 standalone peers with
a token, positive market cap and TVL. Core: Huber-robust log-log
regression of `ln(mcap)` on `ln(TVL)`, up to 25 reweighting
rounds, residual median and MAD scale (factor 1.4826), Huber
constant 1.345 times the scale, stopping below 1e-10 coefficient
movement. Candidate extras, greedily in order category effect,
chain count (ln), 7-day change (clamped -50 to 100, /100),
no-token age (ln of 1 + age in years), placebo, each in one
residual pass after the core (numeric extras jointly; category as
the shrunk mean residual, `n / (n + 8)`). Kept gate: median miss
multiple improves by at least 1% relative on BOTH leave-one-out
and walk-forward. Term table (leave-one-out, walk-forward): flat
4.5045/4.1766; core 3.6714/2.0292; category dropped 3.7119/2.2388;
chain count dropped 3.3943/2.5144; growth dropped 3.7771/2.0286;
age KEPT 3.3942/1.9992; placebo dropped 3.4316/1.9818. Final:
`ln(mcap) = 8.633330193317537 + 0.42575757023122673 x ln(TVL) -
0.05218571534788151 x ln(1 + ageYears)`, ageYears = age_days /
365, 677 days when unlisted. Quote both misses, never one alone.

**Token odds.** Fit set: 525 standalone protocols sorted by
slug, label 1 when a token is recorded. Features: age group
(ageLn, ageLn squared); size (ln TVL); growth (clamped, /100);
category and chain token shares, leave-one-out, falling back to
the base rate; chain count (ln); no-date flag; placebo (slug
hash); brand count (ln of the number of snapshot protocols
sharing the first word of the name, over all 758). Fit: logistic
regression, standardized features, separate intercept, batch
gradient descent, learning rate 0.2, L2 0.01, early stop below
1e-7 gradient norm, 800 iterations for selection, 1500 for the
final fit. Evaluations: parity fold A (even index) and fold B
(odd), each tested by a model trained on the other; walk-forward
split at the median listed date among dated protocols (undated
excluded from walk-forward, included in parity and the final
fit); five-fold over the slug-sorted list. Kept gate: Brier
improves by at least 1% on fold A, fold B, AND walk-forward,
with AUC never falling more than 0.005 on any of the three.
Greedy order: age, size, growth, category share, chain share,
chain count, no-date, placebo, brand count. Kept: age, category
share, brand count. The full trial table is in the model object:
size, growth, chain share, chain count, no-date, and placebo each
failed the gate, no-date improving both parity folds sharply
while leaving walk-forward Brier unchanged. Five-fold AUC 0.7883
and walk-forward AUC 0.6830 are the honest headlines; the
walk-forward leg is the weak one and must be quoted with them.

**From fitted probability to printed odds.** The printed
`token_odds` is the 12-month hazard: `odds12 = (F(age + 1 year) -
F(age)) / max(0.05, 1 - F(age))`, clamped to 0.02 and 0.95,
rounded to four decimals, where `F` is the fitted probability
with the listing date shifted 365 days earlier. When the age term
is not kept, the fitted probability itself is returned. Evidence
is evaluated on the raw fitted probability, never on the hazard;
the dashboard says which is which wherever odds appear.

**Ranges and implied value.** Bands are conformal: five-fold
cross-fit residuals over the 94 peers set the quantiles
(q10/q25/q75/q90 above); a row's band is its fitted curve value
times the fixed odds, shifted by those quantiles in log space.
Bootstrap refits (200, mulberry32 seed 20261114) set only the
rank ranges. Range honesty on the 29 walk-forward peers: the
stated 50% band held 58.62%, the stated 80% band held 72.41%.
The 80% band under-covers; print the measured figures beside the
stated ones. Implied value: `round(curve_value_usd x
token_odds)`, minimum 1, sorted descending, slug ascending for
ties, ranks 1 to 198. It is a model estimate, not a price, and
never predicts whether or when a token is issued.

## 4. Farm arithmetic, in full

Defaults: deposit $5,000, drop share 7%, horizon 12 weeks,
T-bill 4%, seven fee transactions. Hours: 0.75 + weeks x 10/60
(2.75 at 12 weeks). Fees: seven times the cheapest-chain gas,
rounded to cents. Gas: Ethereum $6, Base $0.20, Arbitrum $0.30,
Optimism $0.25, Solana $0.02, Polygon $0.05, any other chain
$0.50. Gross: implied value x drop share x deposit / TVL. Net:
gross minus fees. Net per hour: net / hours. Verdict: FARM when
net per hour reaches $10, THIN when net reaches $0, SKIP
otherwise. Break-even deposit: the deposit at which net per hour
reaches $10, null when none reaches it. Carry: the deposit is
assumed to earn 4% APY inside the protocol, cancelling the 4%
T-bill carry; if it earns less, subtract the difference from
every net figure. The carry note is printed wherever verdicts
appear.

Steps are category templates with name, capital tier, and
cheapest chain inserted. Capital tier by TVL: at least $5B $250;
$1B $150; $100M $100; otherwise $50. Hold days: unknown age 30,
under 180 days 60, under 365 days 45, otherwise 30. Six steps:
fresh wallet and offline seed phrase; the category deposit
action; the weekly qualifying action; the hold; the exit check
(the protocol's own rewards page, claim only from its published
link, never pay to claim); the log step with net, verdict, and
break-even deposit at the defaults. No step claims a token, a
points program, or an airdrop exists. Verdict distribution at the
defaults: FARM 104, THIN 78, SKIP 16.

Worked example, recomputed from the stored numbers. Steakhouse
Financial, rank 1: TVL $2,753,981,495, change -2.1935%, listed
2025-05-20, age 543 days, Risk Curators, 11 chains, watchlist,
cheapest chain Solana. Features: ageLn 0.9113, ageLn squared
0.8306, category share 0.1316, brand count 0 (unique first
word). Value: ln(TVL) 21.7359, ln(mcap) = 8.63333 + 0.42576 x
21.7359 - 0.05219 x 0.9113 = 17.8399, curve $55,961,299. Odds:
fitted probability 0.2826 now, 0.4538 one year older, hazard
(0.4538 - 0.2826) / (1 - 0.2826) = 0.2386. Implied:
$55,961,299 x 0.2386 = $13,352,366. Farm: gross $1.70, fees 7 x
$0.02 = $0.14, net $1.56, net per hour $0.57, THIN, break-even
deposit $81,441, range P10 $1,183,876 to P90 $116,570,192, rank
range 1 to 3. Recompute any other row the same way; if the
recomputation disagrees with a stored field, rebuild the row,
never patch it.

## 5. The tools, in full

All four tools are read-only, non-destructive, idempotent, and
closed-world. Invalid arguments are rejected with an `isError:
true` result before any handler runs.

- `radar_board`: ranked rows, full row shape, plus the total
  count. Parameters: `q` (substring over name, slug, category,
  chain); `category` (exact); `chain` (exact); `verdict` (FARM,
  THIN, SKIP); `watchlist_only` (boolean); `sort` (rank, tvl,
  growth, age, odds, implied, net; default rank); `limit` (1 to
  198, default 25). Answers from `board.json`.
- `radar_protocol`: one row by `slug` (required, for example
  `steakhouse-financial`), with the feature vector, the conformal
  range, the farm economics, and the six farm steps. Answers from
  `data.js`. An unknown slug is an error, not an empty row.
- `radar_ledger`: all 758 protocols in their lane. Parameters:
  `lane` (ranked, live, set-aside); `q` (substring over name,
  slug, category); `limit` (1 to 758, default 100). Returns
  ledger rows plus the total count. The three lanes must sum to
  758, and every watchlist slug must appear in the ranked lane.
- `radar_evidence`: the fitted model whole, no parameters: term
  tables, coefficients, held-out scores, calibration bins, range
  honesty, farm defaults, checksum. Use it before quoting any
  coefficient, held-out score, or range figure, and check its
  checksum against the recomputed one.

## 6. Reading order, interpretation, and controls

Reading order: (1) board first, sorted by implied value, never
re-sorted by TVL and called the ranking; (2) evidence second,
term tables before any coefficient, a dropped term never quoted
as if it mattered; (3) farm plan third, read with the sandbox
defaults; (4) ledger last, for coverage audits.

Language rule: say a protocol "records no token", never that it
"has no token". Never claim a token, a points program, or an
airdrop exists, is coming, or is confirmed. Never present implied
value as a price, a valuation, or a prediction that a token will
issue. Never present a farm verdict as a promise of a drop.

Controls. Human mode: summary, four proof cards, formula band,
charts (size curve; calibration chart from the ten
fitted-probability bins), farm sandbox, filter pills, rich rows,
plain-words detail dialog, ledger, live comps, plain-words model
tab. Agent mode adds: value and odds term tables, coefficients,
machine surface, dense sortable table with compare checkboxes
(up to three rows, differences row), detail dialog with
breakdown, range bar, curve plot, farm waterfall, decomposition,
what-if sliders, sensitivity, row JSON, full model tab with the
browser refit seal. Charts are SVG, no library. Calculative
tools, all live recomputation: farm sandbox; detail what-if;
break-even solver; compare-3; decomposition; sensitivity (TVL
plus or minus 20%, growth plus or minus 10 points, age plus one
year). Page state lives in the hash (mode, theme, tab, query,
category, chain, lane, verdict, sort, watchlist, deposit, drop,
weeks, page); editing the hash in an open tab applies on
hashchange. Theme opens dark. Motion stops under the header
toggle or the operating system's reduced-motion setting.
Keyboard: rows focus, Enter or Space opens the detail, slash
focuses search.

## 7. Rebuild, verify, limits

From the kit directory: `node main.ts --input
input/snapshot.json`. Deterministic: two runs write byte-identical
outputs, the bootstrap is seeded, no clock, network, or unseeded
randomness enters. Gate, from the kit rules: dashboard holds
`index.html`, at least one CSS and one JS file, within 400 files
and 4 MiB, no `http://` or `https://` in a relevant attribute, CSS
file, or JS import; `board.json` holds 100 to 4,000 rows, every
row a snapshot slug with a positive whole implied value and 3 to
12 farm steps of 20 to 600 characters; ranks exactly 1 to N,
implied value non-increasing, not all equal; every watchlist slug
appears; 3 to 4 screenshots, each at most 512 KiB; `dossier.json`
byte-matches the vendored builder, at most 1.5 MiB. Dashboard
source shown to the judge is capped at 65,536 bytes: the dossier
text holds files whole in path order until the cap, then cuts the
first file that does not fit and omits the rest, so the total
dashboard source is kept as small as the feature set allows and
the evidence the text cannot hold is carried by the screenshots.
Screenshots are recaptured from the submitted build after the
animations settle, and visually inspected.

Limits, quoted with every headline: the snapshot is frozen at
2026-11-14; the model is fitted on 94 value peers and 525 odds
peers; walk-forward odds AUC is 0.6830, below the parity folds
(0.7917, 0.7987) and the five-fold (0.7883); the 80% conformal
band measured 72.41% against a stated 80%. Farm verdicts assume
the stated drop share, gas table, and carry assumption. The MCP
schemas are contracts, not a running server.
