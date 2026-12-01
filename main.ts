// Token Radar, model "radar-2" (Node 22, standard library only).
//
// Reads the sealed snapshot, scores every pre-token protocol with the model in
// lib/model.ts, and writes the ranked board, the dashboard data, the dashboard
// files and screenshots, and the dossier the judge reads into the output
// directory. The board covers the whole watchlist plus the early radar below
// the floor, states its model in the page, and gives every protocol a
// seven-step farm plan with costs and times.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardIssue, buildRadar, dataScript, parseSnapshot } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

// The scorer's own limits: the text cap shapes the dossier, the rest refuse.
const TEXT_MAX_BYTES = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$");
const DASH_LIMITS = { max_files: 400, max_bytes: 4_194_304 };

const rootDir = fileURLToPath(new URL(".", import.meta.url));

/** Stop with a message on stderr and the given exit code. */
function fail(message: string, code: number): never {
  process.stderr.write("token radar: " + message + "\n");
  process.exit(code);
}

/** The value after `--name value` or `--name=value`, or `fallback` when absent. */
function flagValue(name: string, fallback: string): string {
  const argv = process.argv;
  const prefix = "--" + name + "=";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--" + name && i + 1 < argv.length) return argv[i + 1] as string;
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return fallback;
}

/** The snapshot file: the --input path itself when it names a .json file, else snapshot.json under it. */
function snapshotPath(inputOpt: string): string {
  return inputOpt.endsWith(".json") ? inputOpt : join(inputOpt, "snapshot.json");
}

/** Copy one directory's plain files into `to`, skipping dotfiles; returns the names copied. */
function copyDirectory(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.charAt(0) === ".") continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const inputFile = snapshotPath(flagValue("input", "/input"));
if (!existsSync(inputFile)) {
  fail("no snapshot at " + inputFile + ": pass --input <snapshot.json|directory> or mount the sealed /input", 2);
}
const outDir = flagValue("output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

const snapshot = parseSnapshot(readFileSync(inputFile, "utf8"));
const { board, radar } = buildRadar(snapshot);
const problem = boardIssue(board, snapshot);
if (problem !== null) fail("the model wrote a board the gate refuses: " + problem, 1);
if (board.length < 100) fail("the board holds only " + board.length + " rows: the gate takes 100 to 4000", 1);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "board.json"), JSON.stringify({ rows: board }) + "\n");
writeFileSync(join(outDir, "data.js"), dataScript(radar));

const dashboardCopied = copyDirectory(join(rootDir, "dashboard"), join(outDir, "dashboard"));
const shotsCopied = copyDirectory(join(rootDir, "screenshots"), join(outDir, "screenshots"));
if (shotsCopied.length < 3) {
  fail(
    "screenshots/ holds " + shotsCopied.length + " image" + (shotsCopied.length === 1 ? "" : "s") +
      ": hand in 3, the board, a detail view and a filtered view",
    1,
  );
}
for (const name of shotsCopied) {
  if (!SHOT_NAME.test(name)) {
    fail("screenshots/" + name + ": a name is letters, digits and . _ -, 1 to 128 characters", 1);
  }
}

// The dossier goes last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(outDir, "dossier.json"),
  buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SHOT_LIMITS, dashboard: DASH_LIMITS }),
);

process.stdout.write(
  "token radar: " + snapshot.protocols.length + " protocols, " + snapshot.watchlist.length +
    " on the watchlist, " + board.length + " rows scored (" + radar.early_size + " early, " +
    radar.live_size + " live set aside)\n" +
    "token radar: wrote " + join(outDir, "board.json") + ", " + join(outDir, "data.js") + ", " +
    join(outDir, "dashboard") + " (" + dashboardCopied.length + " files), " + join(outDir, "screenshots") +
    " (" + shotsCopied.length + " images) and " + join(outDir, "dossier.json") + "\n",
);
