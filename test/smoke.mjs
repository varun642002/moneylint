import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

import { checkLine, looksLikeMoney, taxBasis, findBasisMismatch, ALL_RULES, DEFAULT_BASIS } from "../lib/rules.mjs";
import { stripNoise, checkText, scanProject } from "../lib/scan.mjs";
import { loadConfig } from "../lib/config.mjs";
import { formatReport, formatHookMessage } from "../lib/report.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "bin", "moneylint.mjs");
const HOOK = join(HERE, "..", "hooks", "pre-tool-use.mjs");

let passed = 0;
let failed = 0;
const made = [];

const test = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}`);
    console.error(`      ${err.message.split("\n").join("\n      ")}`);
  }
};

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), "moneylint-"));
  made.push(dir);
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body, null, 2), "utf8");
  }
  return dir;
}

const ids = (line) => checkLine(stripNoise(line)).map((f) => f.id);

const runHook = (payload, env = {}) =>
  execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, MONEYLINT: "", ...env },
  });

const runCli = (args, cwd) => {
  try {
    return { out: execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" }), code: 0 };
  } catch (err) {
    return { out: String(err.stdout || "") + String(err.stderr || ""), code: err.status };
  }
};

// ------------------------------------------------------------ what is money

test("looksLikeMoney accepts amount-ish names", () => {
  assert.equal(looksLikeMoney("totalAmount"), true);
  assert.equal(looksLikeMoney("sellingPrice"), true);
  assert.equal(looksLikeMoney("row.actualPrice"), true);
});

test("looksLikeMoney rejects identifiers that merely mention money", () => {
  // `invoiceId === other.id` was reported as a float comparison on real code.
  assert.equal(looksLikeMoney("invoiceId"), false);
  assert.equal(looksLikeMoney("quickPaymentInvoice.id"), false);
  assert.equal(looksLikeMoney("paymentStatus"), false);
  assert.equal(looksLikeMoney("invoiceNumber"), false);
  assert.equal(looksLikeMoney("priceLabel"), false);
});

test("looksLikeMoney judges the last path segment", () => {
  assert.equal(looksLikeMoney("order.totalAmount"), true);
  assert.equal(looksLikeMoney("totalAmount.id"), false);
});

test("looksLikeMoney rejects unrelated names", () => {
  assert.equal(looksLikeMoney("userName"), false);
  assert.equal(looksLikeMoney(""), false);
});

// ------------------------------------------------------------ noise removal

test("stripNoise removes comments", () => {
  assert.doesNotMatch(stripNoise("const a = 1; // total / count"), /total/);
});

test("stripNoise blanks strings", () => {
  assert.doesNotMatch(stripNoise(`const a = "amount / 2";`), /amount/);
});

test("stripNoise removes a regex literal", () => {
  // `re: /(^|[/\\])\.netrc$/i` was read as money divided without rounding.
  const out = stripNoise(`{ name: "x", re: /(^|[/\\\\])\\.netrc$/i },`);
  assert.match(out, /RE/);
  assert.doesNotMatch(out, /netrc/);
});

test("stripNoise removes a regex literal after a negation", () => {
  const out = stripNoise(`if (!/\\binvoice/.test(t)) s += 5;`);
  assert.doesNotMatch(out, /invoice/);
});

test("stripNoise removes JSX text but keeps comparison operators", () => {
  // The first version rewrote `a >= b && c` to `a >< b`, inventing a finding.
  assert.equal(stripNoise(`<span className="x">Cost / procurement</span>`), `<span className="">\u003c/span>`);
  assert.match(stripNoise("if (a.due_date >= we && o.amount > 0) {"), />= we/);
});

test("stripNoise leaves ordinary division alone", () => {
  assert.match(stripNoise("const perHead = totalAmount / people;"), /totalAmount \/ people/);
});

// -------------------------------------------------------------------- rules

test("toFixed on money is blocking", () => {
  assert.ok(ids("return totalAmount.toFixed(2);").includes("tofixed-for-money"));
});

test("toFixed on something that is not money is ignored", () => {
  assert.deepEqual(ids("return ratio.toFixed(2);"), []);
});

test("comparing two money values with !== is blocking", () => {
  // Real finding: this gates a price-change approval.
  assert.ok(ids("if (product.sellingPrice !== prev.sellingPrice) {").includes("float-equality-on-money"));
});

test("comparing ids is not a money comparison", () => {
  assert.deepEqual(ids("if (r.invoiceId === quickPaymentInvoice.id) {"), []);
});

test("dividing money with no rounding warns", () => {
  assert.ok(ids("const perHead = totalAmount / people;").includes("money-divided-without-rounding"));
});

test("dividing money inside any round helper is fine", () => {
  // round2(), roundTo() and roundMoney() are all rounding; \bround\b missed them.
  assert.deepEqual(ids("const refund = round2((line.lineTotal / line.quantity) * quantity);"), []);
  assert.deepEqual(ids("const x = Math.round(totalAmount / people);"), []);
});

test("a fraction of money with no rounding warns", () => {
  assert.ok(ids("const part = overdueTotal * 0.2;").includes("unrounded-fraction-of-money"));
});

test("a rounded fraction of money is fine", () => {
  assert.deepEqual(ids("const part = Math.round(overdueTotal * 0.2);"), []);
});

test("every rule carries an id, severity, kind and title", () => {
  assert.equal(ALL_RULES.length, 5);
  for (const r of ALL_RULES) assert.ok(r.id && r.severity && r.kind && r.title, JSON.stringify(r));
});

test("a rule can be switched off", () => {
  const found = checkLine("const perHead = totalAmount / people;", { ignore: ["money-divided-without-rounding"] });
  assert.deepEqual(found, []);
});

// ---------------------------------------------------------------- tax basis

test("taxBasis reads the common spellings", () => {
  assert.equal(taxBasis("priceInclGst"), "inclusive");
  assert.equal(taxBasis("priceExclGst"), "exclusive");
  assert.equal(taxBasis("grossAmount"), "inclusive");
  assert.equal(taxBasis("preTaxTotal"), "exclusive");
  assert.equal(taxBasis("amount"), null);
});

test("comparing an inclusive value against an exclusive one is a naming warning", () => {
  // The bug that started this: a charge with tax added compared against a list
  // price that already included it, so 15% off measured as 0%.
  const found = findBasisMismatch("if (chargeInclGst > listPriceExclGst) {");
  assert.equal(found.length, 1);
  assert.equal(found[0].severity, "warn");
  assert.equal(found[0].kind, "naming");
  assert.match(found[0].why, /off by the tax rate|wrong by the tax rate/);
});

test("two values on the same basis are not a mismatch", () => {
  assert.deepEqual(findBasisMismatch("if (priceInclGst > otherInclGst) {"), []);
});

test("a basis word a project defines is picked up", () => {
  const basis = { inclusive: [...DEFAULT_BASIS.inclusive, "billedRate"], exclusive: [...DEFAULT_BASIS.exclusive, "sellingPrice"] };
  const found = findBasisMismatch("if (billedRateAmount > sellingPriceAmount) {", basis);
  assert.equal(found.length, 1);
});

// --------------------------------------------------------------------- scan

test("checkText reports the line number", () => {
  const found = checkText("const a = 1;\nconst t = totalAmount.toFixed(2);\n");
  assert.equal(found[0].line, 2);
});

test("checkText ignores a multi-line comment", () => {
  const found = checkText("/*\n  totalAmount.toFixed(2)\n*/\nconst a = 1;\n");
  assert.deepEqual(found, []);
});

test("scanProject skips test files and node_modules", () => {
  const dir = project({
    "src/a.ts": "const t = totalAmount.toFixed(2);",
    "src/a.test.ts": "const t = totalAmount.toFixed(2);",
    "node_modules/p/i.js": "const t = totalAmount.toFixed(2);",
  });
  const scan = scanProject(dir);
  assert.equal(scan.findings.length, 1);
  assert.match(scan.findings[0].file, /a\.ts$/);
});

test("scanProject reports a relative path", () => {
  const dir = project({ "src/a.ts": "const t = totalAmount.toFixed(2);" });
  assert.ok(!/^[A-Za-z]:[\\/]/.test(scanProject(dir).findings[0].file));
});

// ------------------------------------------------------------------- config

test("loadConfig merges project basis words with the defaults", () => {
  const dir = project({ ".moneylint.json": { basis: { exclusive: ["sellingPrice"] } } });
  const config = loadConfig(dir);
  assert.ok(config.basis.exclusive.includes("sellingPrice"));
  assert.ok(config.basis.exclusive.includes("pretax"));
  assert.equal(config.configured, true);
});

test("a project with no config is marked unconfigured", () => {
  assert.equal(loadConfig(project({})).configured, false);
});

test("a corrupt config falls back to the defaults", () => {
  const dir = project({ ".moneylint.json": "{not json" });
  assert.deepEqual(loadConfig(dir).ignore, []);
});

// ------------------------------------------------------------------ reports

test("a clean project says so", () => {
  assert.match(formatReport({ scanned: 3, findings: [] }), /nothing to report/);
});

test("the report says when the basis check had no vocabulary to work with", () => {
  // Silence here reads as "nothing to find", and on the codebase this tool was
  // written for the default words matched none of its names.
  const text = formatReport({ scanned: 3, findings: [], basisConfigured: false });
  assert.match(text, /no \.moneylint\.json/);
});

test("the report separates judgements from proofs", () => {
  const findings = checkText("if (chargeInclGst > listPriceExclGst) {", { file: "a.ts" });
  const text = formatReport({ scanned: 1, findings });
  assert.match(text, /judgements, not proofs/);
});

test("the hook message is empty for clean code", () => {
  assert.equal(formatHookMessage(checkText("const a = 1;"), "a.ts"), "");
});

test("the hook message explains the loss", () => {
  const msg = formatHookMessage(checkText("const t = totalAmount.toFixed(2);", { file: "a.ts" }), "a.ts");
  assert.match(msg, /loses or mis-compares/);
  assert.match(msg, /binary value/);
});

// --------------------------------------------------------------------- hook

test("the hook warns on money code being written", () => {
  const out = JSON.parse(
    runHook({ tool_name: "Write", tool_input: { file_path: "/p/src/bill.ts", content: "const t = totalAmount.toFixed(2);" } })
  );
  assert.equal(out.hookSpecificOutput.permissionDecision, "allow");
  assert.match(out.systemMessage, /toFixed/);
});

test("the hook reads an Edit's replacement text", () => {
  const out = JSON.parse(
    runHook({ tool_name: "Edit", tool_input: { file_path: "/p/src/bill.ts", new_string: "const t = totalAmount.toFixed(2);" } })
  );
  assert.match(out.systemMessage, /toFixed/);
});

test("the hook ignores non-source files", () => {
  const out = JSON.parse(
    runHook({ tool_name: "Write", tool_input: { file_path: "/p/notes.md", content: "const t = totalAmount.toFixed(2);" } })
  );
  assert.equal(out.systemMessage, undefined);
});

test("the hook ignores test files", () => {
  const out = JSON.parse(
    runHook({ tool_name: "Write", tool_input: { file_path: "/p/a.test.ts", content: "const t = totalAmount.toFixed(2);" } })
  );
  assert.equal(out.systemMessage, undefined);
});

test("the hook stays quiet on clean code", () => {
  const out = JSON.parse(
    runHook({ tool_name: "Write", tool_input: { file_path: "/p/src/a.ts", content: "const a = 1;" } })
  );
  assert.equal(out.systemMessage, undefined);
});

test("MONEYLINT=0 turns the hook off", () => {
  const out = JSON.parse(
    runHook(
      { tool_name: "Write", tool_input: { file_path: "/p/src/a.ts", content: "const t = totalAmount.toFixed(2);" } },
      { MONEYLINT: "0" }
    )
  );
  assert.equal(out.systemMessage, undefined);
});

test("the hook survives an unparseable payload", () => {
  const out = execFileSync(process.execPath, [HOOK], {
    input: "{not json",
    encoding: "utf8",
    env: { ...process.env, MONEYLINT: "" },
  });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, "allow");
});

// ---------------------------------------------------------------------- CLI

test("the CLI exits 1 on a provable finding", () => {
  const dir = project({ "src/a.ts": "const t = totalAmount.toFixed(2);" });
  const { out, code } = runCli([], dir);
  assert.equal(code, 1);
  assert.match(out, /toFixed/);
});

test("the CLI exits 0 when only warnings were found", () => {
  // A warning must not fail a build, or the tool gets switched off.
  const dir = project({ "src/a.ts": "const perHead = totalAmount / people;" });
  const { out, code } = runCli([], dir);
  assert.equal(code, 0);
  assert.match(out, /divided/);
});

test("the CLI exits 0 on clean code", () => {
  assert.equal(runCli([], project({ "src/a.ts": "const a = 1;" })).code, 0);
});

test("a single file can be checked", () => {
  const dir = project({ "a.ts": "const t = totalAmount.toFixed(2);" });
  const { code, out } = runCli([join(dir, "a.ts")], dir);
  assert.equal(code, 1);
  assert.match(out, /toFixed/);
});

test("an unreadable file exits 2, not 1", () => {
  assert.equal(runCli([join(project({}), "missing.ts")], process.cwd()).code, 2);
});

test("--rules lists the checks with their kind", () => {
  const { out, code } = runCli(["--rules"], process.cwd());
  assert.equal(code, 0);
  assert.match(out, /provable/);
  assert.match(out, /naming/);
});

test("--json gives the scan as data", () => {
  const dir = project({ "src/a.ts": "const t = totalAmount.toFixed(2);" });
  const parsed = JSON.parse(runCli(["--json"], dir).out);
  assert.ok(parsed.findings.some((f) => f.id === "tofixed-for-money"));
});

test("--help prints usage and exits 0", () => {
  const { out, code } = runCli(["--help"], process.cwd());
  assert.equal(code, 0);
  assert.match(out, /the ways it loses it/);
});

for (const dir of made) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
