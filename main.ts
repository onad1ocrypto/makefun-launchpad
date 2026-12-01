// Token Launch Radar v5 entrypoint (Node 22, standard library only).
// Imports the exact single-source model engine from dashboard/model.js so that
// board.json, data.js, and the dossier-inspected dashboard share identical code.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './dashboard/model.js';
import { buildDossier } from './vendor/makefun-board.ts';

const Model = (globalThis as unknown as {
  TokenRadarModel: {
    parseSnapshot(raw: string): { as_of: string; source: string; floor_usd: number; protocols: unknown[]; watchlist: string[] };
    buildRadar(snapshot: unknown): {
      board: { implied_value_usd: number }[];
      radar: { counts: { watchlist: number; early: number; traded_total: number; excluded: number; total_protocols: number; verdicts: { strong: number; selective: number; skip: number } } };
    };
    validateBoard(board: unknown, snapshot: unknown): string | null;
    serializeDataScript(radar: unknown): string;
  };
}).TokenRadarModel;

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const DOSSIER_TEXT_MAX_BYTES = 65_536;
const DOSSIER_SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DOSSIER_DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const VALID_ASSET_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readCliArg(name: string, fallback: string): string {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const prefix = `${flag}=`;
  const eq = process.argv.find((item) => item.startsWith(prefix));
  return eq !== undefined ? eq.slice(prefix.length) : fallback;
}

function ensureReadableDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  try { chmodSync(dir, 0o755); } catch { /* ignore on non-POSIX */ }
}

function writeReadableFile(path: string, content: string | Uint8Array): void {
  writeFileSync(path, content, { mode: 0o644 });
  try { chmodSync(path, 0o644); } catch { /* ignore on non-POSIX */ }
}

function copyDirectoryAssets(srcDir: string, dstDir: string): string[] {
  if (!existsSync(srcDir)) return [];
  ensureReadableDir(dstDir);
  const names = readdirSync(srcDir).sort();
  const copied: string[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const srcPath = join(srcDir, name);
    const st = statSync(srcPath);
    if (!st.isFile()) continue;
    if (!VALID_ASSET_NAME.test(name)) throw new Error(`invalid asset filename: ${name}`);
    const dstPath = join(dstDir, name);
    copyFileSync(srcPath, dstPath);
    try { chmodSync(dstPath, 0o644); } catch { /* ignore on non-POSIX */ }
    copied.push(name);
  }
  return copied;
}

function run(): void {
  try { process.umask(0o022); } catch { /* ignore on Windows */ }
  const inputArg = readCliArg('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    process.stderr.write(`token-radar: snapshot not found at ${snapshotPath}\n`);
    process.exit(2);
  }

  const outputDir = readCliArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const snapshot = Model.parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = Model.buildRadar(snapshot);

  const validationError = Model.validateBoard(board, snapshot);
  if (validationError !== null) {
    process.stderr.write(`token-radar: board validation failed: ${validationError}\n`);
    process.exit(1);
  }

  ensureReadableDir(outputDir);
  writeReadableFile(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeReadableFile(join(outputDir, 'data.js'), Model.serializeDataScript(radar));

  const dashboardFiles = copyDirectoryAssets(join(ROOT_DIR, 'dashboard'), join(outputDir, 'dashboard'));
  if (!dashboardFiles.includes('index.html')) {
    process.stderr.write('token-radar: dashboard/index.html is missing\n');
    process.exit(1);
  }

  const skipDossier = process.argv.includes('--skip-dossier');
  const screenshots = copyDirectoryAssets(join(ROOT_DIR, 'screenshots'), join(outputDir, 'screenshots'));

  if (!skipDossier) {
    if (screenshots.length < 3 || screenshots.length > 4) {
      process.stderr.write(`token-radar: expected 3-4 screenshots in screenshots/, found ${screenshots.length}\n`);
      process.exit(1);
    }
    const dossierBytes = buildDossier(outputDir, {
      text_max_bytes: DOSSIER_TEXT_MAX_BYTES,
      screenshots: DOSSIER_SCREENSHOT_CAPS,
      dashboard: DOSSIER_DASHBOARD_CAPS,
    });
    writeReadableFile(join(outputDir, 'dossier.json'), dossierBytes);
  }

  const totalImpliedM = (board.reduce((s, r) => s + r.implied_value_usd, 0) / 1e6).toFixed(1);
  const c = radar.counts;
  process.stdout.write(
    `token-radar v5: ${c.total_protocols} total (${c.watchlist} watchlist + ${c.early} early + ${c.traded_total} traded + ${c.excluded} excluded) | implied $${totalImpliedM}M | verdicts ${c.verdicts.strong}S/${c.verdicts.selective}M/${c.verdicts.skip}X\n`,
  );
}

run();
