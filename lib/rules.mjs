/**
 * Checks on code that handles money.
 *
 * The bar is **actionable**, not merely true. An earlier draft reported 685
 * findings across 553 files of a real billing codebase, 410 of them saying
 * "this money value is typed `number`" — which in TypeScript is the only
 * numeric type there is. All true, all unactionable, and a report nobody can
 * act on is a report nobody reads. Those rules are gone.
 *
 * What is left is in two kinds, kept apart:
 *
 *   provable — `toFixed` rounds the binary value, not the decimal one; `===`
 *     on two computed amounts is a coin toss. Reported as failures.
 *
 *   naming   — a value whose name says it includes tax compared against one
 *     that says it does not. The tool is reading names, not types, so these
 *     are warnings and never fail a build.
 */

export const MONEY_WORDS =
  "amount|price|total|subtotal|cost|charge|fee|discount|balance|payable|refund|salary|wage|invoice|payment|paid|due";

// No leading `[A-Za-z_$]` before the optional prefix: requiring one character
// first means a name that *is* the keyword, or starts with it, never matches.
// `chargeInclGst` and `priceExclGst` were both invisible until this was fixed.
const MONEY_RE = new RegExp(`\\b[\\w$]*(?:${MONEY_WORDS})[\\w$]*\\b`, "i");

/**
 * Endings that mean the name is about an amount without being one.
 *
 * `invoiceId` contains "invoice" and holds no money at all, so
 * `invoiceId === other.id` was being reported as a float comparison on a real
 * codebase. An identifier, a status or a count is not a sum.
 */
const NOT_MONEY_SUFFIX =
  /(?:id|ids|key|keys|name|names|status|statuses|type|types|count|counts|date|dates|at|on|url|uri|ref|refs|label|text|mode|flag|code|codes|no|nos|number|numbers|qty|quantity|index|idx)$/i;

export function looksLikeMoney(name) {
  const text = String(name || "");
  if (!MONEY_RE.test(text)) return false;
  // Test the final path segment: `order.invoiceId` is about the id, not the order.
  const leaf = text.split(".").pop() || text;
  return !NOT_MONEY_SUFFIX.test(leaf);
}

/**
 * Which side of a tax line a name claims to be on.
 *
 * Projects name this differently, so the words are configurable. The defaults
 * cover the common spellings; a codebase using its own vocabulary — `rate`
 * versus `sellingPrice`, say — has to say so in `.moneylint.json`, and the tool
 * says plainly that it found nothing rather than implying there is nothing.
 */
export const DEFAULT_BASIS = {
  inclusive: ["incl", "inclusive", "inctax", "incgst", "incvat", "withtax", "gross"],
  exclusive: ["excl", "exclusive", "extax", "exgst", "exvat", "pretax", "beforetax", "nett", "netof"],
};

export function taxBasis(name, basis = DEFAULT_BASIS) {
  const text = String(name || "").toLowerCase();
  if ((basis.exclusive || []).some((w) => text.includes(w.toLowerCase()))) return "exclusive";
  if ((basis.inclusive || []).some((w) => text.includes(w.toLowerCase()))) return "inclusive";
  return null;
}

const RULES = [
  {
    id: "tofixed-for-money",
    severity: "high",
    kind: "provable",
    title: "toFixed used to round money",
    why: "toFixed rounds the binary value, not the decimal one: (1.005).toFixed(2) is '1.00'. It also returns a string, which then gets added to a number.",
    fix: "Round in integer units with a stated policy, and format only at the edge.",
    test: (line) => new RegExp(`\\b[\\w$.]*(?:${MONEY_WORDS})[\\w$]*\\s*\\.\\s*toFixed\\s*\\(`, "i").test(line),
  },
  {
    id: "float-equality-on-money",
    severity: "high",
    kind: "provable",
    title: "Two money values compared with === or !==",
    why: "Amounts equal to the paisa can still differ in the last bit, so a balance check says a settled bill is unpaid.",
    fix: "Compare in integer units, or against an explicit tolerance.",
    test: (line) => {
      const re = new RegExp(
        `\\b([\\w$.]*(?:${MONEY_WORDS})[\\w$.]*)\\s*[!=]==\\s*([\\w$.]*(?:${MONEY_WORDS})[\\w$.]*)\\b`,
        "gi"
      );
      let m;
      while ((m = re.exec(line))) if (looksLikeMoney(m[1]) && looksLikeMoney(m[2])) return true;
      return false;
    },
  },
  {
    id: "money-divided-without-rounding",
    severity: "warn",
    kind: "provable",
    title: "A money value divided with no rounding in sight",
    why: "Splitting 100 three ways leaves a paisa somewhere. With no stated policy the remainder is dropped or paid twice.",
    fix: "Divide in integer units and decide who gets the remainder.",
    test: (line) => {
      if (/\b(?:Math\.(?:round|floor|ceil|trunc)|round\w*|toFixed|BigInt)\b/.test(line)) return false;
      const re = new RegExp(`\\b([\\w$.]*(?:${MONEY_WORDS})[\\w$.]*)\\s*\\/\\s*[\\w$.(]`, "gi");
      let m;
      while ((m = re.exec(line))) if (looksLikeMoney(m[1])) return true;
      return false;
    },
  },
  {
    id: "unrounded-fraction-of-money",
    severity: "warn",
    kind: "provable",
    title: "A money value multiplied by a fraction with no rounding",
    why: "A rate or percentage times an amount almost never lands on a whole paisa, and the leftover fraction propagates into the total and the ledger.",
    fix: "Round where it is computed, in integer units, with a stated policy.",
    test: (line) =>
      new RegExp(`\\b[\\w$.]*(?:${MONEY_WORDS}|gst|vat|tax)[\\w$]*\\s*\\*\\s*\\(?\\s*(?:0?\\.\\d+|[\\w$.]*(?:rate|gst|vat|tax)[\\w$]*)`, "i").test(
        line
      ) && !/\b(?:Math\.(?:round|floor|ceil|trunc)|round\w*|toFixed|BigInt)\b/.test(line),
  },
];

/**
 * A comparison or assignment between two names that claim different tax bases.
 *
 * This is the one that cost real money: a charge with tax added, compared
 * against a list price that already included it, so a fifteen percent discount
 * measured as zero and went straight through the approval gate.
 */
export function findBasisMismatch(line, basis = DEFAULT_BASIS) {
  const out = [];
  const re = /([A-Za-z_$][\w$.]*)\s*(===?|!==?|[<>]=?|[-+])\s*([A-Za-z_$][\w$.]*)/g;
  let m;
  while ((m = re.exec(String(line || "")))) {
    const [, left, op, right] = m;
    if (!looksLikeMoney(left) || !looksLikeMoney(right)) continue;
    const a = taxBasis(left, basis);
    const b = taxBasis(right, basis);
    if (!a || !b || a === b) continue;
    out.push({
      id: "mixed-tax-basis",
      severity: "warn",
      kind: "naming",
      title: `\`${left}\` (${a} of tax) ${op} \`${right}\` (${b} of tax)`,
      why: "One side includes tax and the other does not, so this is wrong by the tax rate. A 15% discount can read as 0%.",
      fix: "Convert one side before comparing, and name the result for the basis it is on.",
    });
  }
  return out;
}

export function checkLine(line, { lineNumber = 0, file = null, basis = DEFAULT_BASIS, ignore = [] } = {}) {
  const findings = [];
  const skip = new Set(ignore);
  for (const rule of RULES) {
    if (skip.has(rule.id) || !rule.test(line)) continue;
    findings.push({
      id: rule.id,
      severity: rule.severity,
      kind: rule.kind,
      title: rule.title,
      why: rule.why,
      fix: rule.fix,
      line: lineNumber,
      file,
      text: line.trim().slice(0, 150),
    });
  }
  if (!skip.has("mixed-tax-basis")) {
    for (const found of findBasisMismatch(line, basis)) {
      findings.push({ ...found, line: lineNumber, file, text: line.trim().slice(0, 150) });
    }
  }
  return findings;
}

export const ALL_RULES = [
  ...RULES.map((r) => ({ id: r.id, severity: r.severity, kind: r.kind, title: r.title })),
  { id: "mixed-tax-basis", severity: "warn", kind: "naming", title: "Two money values on different tax bases" },
];
