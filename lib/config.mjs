import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BASIS } from "./rules.mjs";

/**
 * `.moneylint.json`, if the project has one.
 *
 *   {
 *     "basis": { "inclusive": ["withGst"], "exclusive": ["rate", "sellingPrice"] },
 *     "ignore": ["money-divided-without-rounding"],
 *     "ignoreFiles": ["src/generated/"]
 *   }
 *
 * The basis words are configurable because every codebase names this
 * differently. One real project used `sellingPrice` for the pre-tax figure and
 * `rate` for the billed one — no spelling of "inclusive" anywhere — so the
 * default vocabulary found nothing at all in the code whose tax-basis bug
 * started this tool.
 */
export function loadConfig(cwd = process.cwd()) {
  let parsed = {};
  try {
    parsed = JSON.parse(readFileSync(join(cwd, ".moneylint.json"), "utf8")) || {};
  } catch {
    parsed = {};
  }
  const basis = parsed.basis || {};
  return {
    basis: {
      inclusive: [...(DEFAULT_BASIS.inclusive || []), ...(Array.isArray(basis.inclusive) ? basis.inclusive : [])],
      exclusive: [...(DEFAULT_BASIS.exclusive || []), ...(Array.isArray(basis.exclusive) ? basis.exclusive : [])],
    },
    ignore: Array.isArray(parsed.ignore) ? parsed.ignore.map(String) : [],
    ignoreFiles: Array.isArray(parsed.ignoreFiles) ? parsed.ignoreFiles.map(String) : [],
    configured: Boolean(basis.inclusive || basis.exclusive),
  };
}
