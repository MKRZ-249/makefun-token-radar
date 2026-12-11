// Token Radar entry, radar-6 (Node 22, standard library only).
//
// The snapshot is read, two models are fitted from it, the board is
// scored, and the output directory is filled in that order: board.json
// and data.js first, the dashboard and screenshots copied next, and the
// dossier written last, because the scorer rebuilds the dossier from the
// finished output and compares the bytes. The model lives in one file,
// model.js at the repository root, which Node imports here and the
// dashboard loads from the output root, so the page a reader sees and
// the board the gate reads can
// never drift apart. The dashboard is a static page with no framework and
// no network: index.html, app.css and app.js read data.js and model.js,
// which this program writes from the same board.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import radarModel from './model.js';
import { buildDossier } from './vendor/makefun-board.ts';

const { boardIssue, buildRadar, dataScript, fitModel, parseSnapshot } = radarModel;

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const model = fitModel(snapshot);
const { board, radar } = buildRadar(snapshot, model);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
copyFileSync(join(here, 'model.js'), join(out, 'model.js'));
copyFileSync(join(here, 'skill.md'), join(out, 'skill.md'));
copyFileSync(join(here, 'mcp.json'), join(out, 'mcp.json'));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashCopied = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3 or 4, the board, a detail view, a filtered view, and the agent evidence\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside, ${radar.set_aside_size} pre-token set aside)\n` +
    `token radar: model radar-6, curve peers ${model.curve_peers}, value terms kept: ${model.value_kept.join(', ') || 'none'}, odds terms kept: ${model.odds_kept.join(', ') || 'none'}, odds fold A ${model.odds_evals.fold_a.auc} / B ${model.odds_evals.fold_b.auc} / walk-forward ${model.odds_evals.walk_forward.auc} / five-fold ${model.odds_evals.five_fold.auc} AUC, range measured ${model.range.measured_lo}/${model.range.measured_hi} on ${model.range.wf_n} walk-forward peers, checksum ${radar.checksum}\n` +
    `token radar: top 3: ${board.slice(0, 3).map((r) => `${r.rank}. ${r.slug} $${r.implied_value_usd} (curve $${r.curve_value_usd}, odds ${r.token_odds}, ${r.verdict})`).join('; ')}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'model.js')}, ${join(out, 'skill.md')}, ${join(out, 'mcp.json')}, ${join(out, 'dashboard')} (${dashCopied.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
