#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { scanProject, checkText } from "../lib/scan.mjs";
import { ALL_RULES } from "../lib/rules.mjs";
import { formatReport } from "../lib/report.mjs";
import { loadConfig } from "../lib/config.mjs";

const HELP = `moneylint — code that handles money, checked for the ways it loses it

  moneylint                  check this project
  moneylint file.ts          check one file
  moneylint --dir DIR        check somewhere else
  moneylint --rules          list the checks
  moneylint --json           machine-readable
  moneylint --help           this text

Two kinds of finding, kept apart: provable ones (a float is a float, toFixed
rounds the wrong value) are failures, and naming ones (a value called
priceIncGst compared against price) are warnings, because the tool is reading
names rather than types.

Exit code is 1 when something provable was found.
`;

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n, fallback) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

if (flag("--help") || flag("-h")) {
  process.stdout.write(HELP);
  process.exit(0);
}

if (flag("--rules")) {
  for (const r of ALL_RULES) {
    process.stdout.write(`  ${r.severity.padEnd(5)} ${r.kind.padEnd(9)} ${r.id.padEnd(30)} ${r.title}\n`);
  }
  process.exit(0);
}

const positional = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));

if (positional[0]) {
  let text = "";
  try {
    text = readFileSync(positional[0], "utf8");
  } catch {
    process.stderr.write(`moneylint: cannot read ${positional[0]}\n`);
    process.exit(2);
  }
  const config = loadConfig(process.cwd());
  const findings = checkText(text, { file: positional[0], basis: config.basis, ignore: config.ignore });
  const scan = { cwd: process.cwd(), scanned: 1, findings };
  process.stdout.write((flag("--json") ? JSON.stringify(scan, null, 2) : formatReport(scan)) + "\n");
  process.exit(findings.some((f) => f.severity === "high") ? 1 : 0);
}

const dir = value("--dir", process.cwd());
const config = loadConfig(dir);
const scan = scanProject(dir, config);
scan.basisConfigured = config.configured;
process.stdout.write((flag("--json") ? JSON.stringify(scan, null, 2) : formatReport(scan)) + "\n");
process.exit(scan.findings.some((f) => f.severity === "high") ? 1 : 0);
