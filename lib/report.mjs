const MARK = { high: "FAIL", warn: "warn" };

function basisNote() {
  return [
    "  No tax-basis mismatch was found, but this project has no .moneylint.json,",
    "  so only the common spellings (incl/excl, gross/net, preTax) were looked for.",
    "  If your codebase names these differently, add them or the check sees nothing.",
  ];
}

export function formatReport(scan) {
  const { findings, scanned } = scan;
  if (!findings.length) {
    const clean = `moneylint: ${scanned} file(s) checked, nothing to report.`;
    // The note belongs here most of all: "nothing to report" is exactly where
    // silence about the basis vocabulary reads as "there is nothing to find".
    if (scan.basisConfigured === false) return [clean, "", ...basisNote()].join("\n");
    return clean;
  }

  const lines = [];
  const byFile = new Map();
  for (const f of findings) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }

  for (const [file, group] of byFile) {
    lines.push(`  ${file}`);
    for (const f of group) {
      lines.push(`      ${MARK[f.severity]}  ${f.file}:${f.line}  ${f.title}`);
      lines.push(`            ${f.text}`);
      lines.push(`            ${f.why}`);
      lines.push(`            -> ${f.fix}`);
    }
    lines.push("");
  }

  const high = findings.filter((f) => f.severity === "high").length;
  const warn = findings.filter((f) => f.severity === "warn").length;
  const naming = findings.filter((f) => f.kind === "naming").length;
  lines.push(`  ${scanned} file(s) checked — ${high} blocking, ${warn} warning(s)`);
  // Saying nothing about the tax-basis check reads as "there is nothing to
  // find". On the codebase this tool was written for, the default vocabulary
  // matched none of its names, so it found none of the bug it exists for.
  if (!naming && scan.basisConfigured === false) lines.push("", ...basisNote());
  if (naming) {
    lines.push(
      "",
      `  ${naming} of those read names rather than types, so they are judgements, not proofs.`,
      "  Check each one before changing anything."
    );
  }
  return lines.join("\n");
}

/** The paragraph a hook puts in front of Claude for one file being written. */
export function formatHookMessage(findings, file) {
  const serious = findings.filter((f) => f.severity === "high" || f.kind === "naming");
  if (!serious.length) return "";

  const lines = [`moneylint: this touches money in a way that loses or mis-compares it.`, ""];
  for (const f of serious.slice(0, 6)) {
    lines.push(`  ${f.title}`);
    lines.push(`      ${f.text}`);
    lines.push(`      ${f.why}`);
    lines.push(`      ${f.fix}`);
    lines.push("");
  }
  if (serious.length > 6) lines.push(`  ...and ${serious.length - 6} more.`);
  return lines.join("\n").trimEnd();
}
