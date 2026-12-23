import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { checkLine } from "./rules.mjs";

const CODE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cjs", ".cts"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".cache", "vendor"]);

/** Strip comments and string literals so neither can trip a rule. */
export function stripNoise(line) {
  return (
    String(line)
      .replace(/\/\/[^\n]*$/, " ")
      .replace(/\/\*.*?\*\//g, " ")
      .replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``")
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      // A regex literal is full of slashes and was being read as division. On
      // one real file `re: /(^|[/\\])\.netrc$/i` was reported as money divided
      // without rounding. A literal only counts where a value cannot: after
      // `=`, `(`, `,`, `:` or `return`.
      .replace(/(^|[=(,:[!&|?]|\breturn)\s*\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+\/[gimsuy]*/g, "$1 RE ")
      // JSX text is prose, not code: `<span>Cost / procurement</span>` was
      // reported as a money value divided without rounding. Only on lines that
      // actually open a tag, because `a >= b && c` matches the same shape and
      // the first version of this rewrote it to `a >< b`, inventing a finding.
      .replace(/(<[A-Za-z][\w.-]*(?:\s[^<>]*)?>)([^<>{}]*)(<)/g, "$1$3")
  );
}

/** Check one file's text. */
export function checkText(text, { file = null, basis, ignore = [] } = {}) {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    // Multi-line comments span lines, so they need state rather than a regex.
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end === -1) continue;
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    const open = line.lastIndexOf("/*");
    if (open !== -1 && line.indexOf("*/", open) === -1) {
      inBlockComment = true;
      line = line.slice(0, open);
    }

    const clean = stripNoise(line);
    if (!clean.trim()) continue;
    findings.push(...checkLine(clean, { lineNumber: i + 1, file, basis, ignore }));
  }
  return findings;
}

/** Walk a project and check every source file. */
export function scanProject(cwd = process.cwd(), { max = 6000, ignoreFiles = [], basis, ignore = [] } = {}) {
  const findings = [];
  let scanned = 0;

  const walk = (dir) => {
    if (scanned > max) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scanned > max) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile() || !CODE_EXT.has(extname(entry.name))) continue;
      if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(entry.name)) continue;
      const rel = relative(cwd, full);
      if (ignoreFiles.some((p) => rel.includes(p))) continue;
      scanned++;
      try {
        if (statSync(full).size > 2 * 1024 * 1024) continue;
        findings.push(...checkText(readFileSync(full, "utf8"), { file: rel, basis, ignore }));
      } catch {}
    }
  };

  walk(cwd);
  return { cwd, scanned, findings };
}
