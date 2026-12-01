// Token Launch Radar entrypoint (Node 22, standard library only).
// Reads /input/snapshot.json, scores pre-token protocols via empirical peer-calibrated multiples,
// writes /output/board.json, /output/data.js, copies dashboard/ and screenshots/, and builds /output/dossier.json.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot, serializeDataScript, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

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
  try {
    chmodSync(dir, 0o755);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod.
  }
}

function writeReadableFile(path: string, content: string | Uint8Array): void {
  writeFileSync(path, content, { mode: 0o644 });
  try {
    chmodSync(path, 0o644);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod.
  }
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
    if (!VALID_ASSET_NAME.test(name)) {
      throw new Error(`invalid asset filename: ${name}`);
    }
    const dstPath = join(dstDir, name);
    copyFileSync(srcPath, dstPath);
    try {
      chmodSync(dstPath, 0o644);
    } catch {
      // Ignore on filesystems that do not support POSIX chmod.
    }
    copied.push(name);
  }
  return copied;
}

function run(): void {
  try {
    process.umask(0o022);
  } catch {
    // Ignore on platforms where umask is unsupported.
  }

  const inputArg = readCliArg('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    process.stderr.write(`token-radar: snapshot not found at ${snapshotPath}\n`);
    process.exit(2);
  }

  const outputDir = readCliArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  const validationError = validateBoard(board, snapshot);
  if (validationError !== null) {
    process.stderr.write(`token-radar: board validation failed: ${validationError}\n`);
    process.exit(1);
  }

  ensureReadableDir(outputDir);
  writeReadableFile(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeReadableFile(join(outputDir, 'data.js'), serializeDataScript(radar));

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

  const totalImpliedB = (board.reduce((s, r) => s + r.implied_value_usd, 0) / 1e9).toFixed(2);
  process.stdout.write(
    `token-radar: scored ${board.length} pre-token protocols (${radar.counts.watchlist} watchlist, ${radar.counts.early} early; ${radar.counts.live_total} live separated) | total implied FDV $${totalImpliedB}B | dashboard=${dashboardFiles.length} files, screenshots=${screenshots.length}\n`,
  );
}

run();
