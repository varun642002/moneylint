<div align="center">

# 💷 moneylint

### Code that handles money, checked for the ways it loses it

*A 15% discount measured as 0%, because one side of the comparison already included tax.*

[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Claude Code](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://claude.com/claude-code)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)
[![Tests](https://img.shields.io/badge/tests-51-success.svg)](test/smoke.mjs)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

</div>

---

## 😖 The problem

Money bugs do not crash. They produce a number, the number looks plausible, and
somebody is charged it.

```js
(1.005).toFixed(2)                      // "1.00"  — not 1.01
0.1 + 0.2 === 0.3                       // false
if (sellingPrice !== prev.sellingPrice) // two floats, one approval gate
```

And the one that is hardest to see: a charge with tax added, compared against a
list price that already included it. The comparison is wrong by exactly the tax
rate, so **a 15% discount on a ₹1,000 bill at 18% GST measures as 0%** and walks
straight through the approval that was supposed to catch it.

## ✨ What it does

```text
  src/context/ERPContext.tsx
      FAIL  src/context/ERPContext.tsx:1484  Two money values compared with === or !==
            if (!isOwner && prev && product.sellingPrice !== prev.sellingPrice) {
            Amounts equal to the paisa can still differ in the last bit, so a
            balance check says a settled bill is unpaid.
            -> Compare in integer units, or against an explicit tolerance.

  553 file(s) checked — 2 blocking, 1 warning(s)
```

Real output, from a real billing codebase. Both blocking findings were float
comparisons sitting directly on a price-change approval gate.

## 🎚️ Provable findings fail. Judgements only warn.

| Kind | Example | Severity |
|---|---|---|
| **provable** | `toFixed` rounds the binary value; `===` on two computed amounts | fails the build |
| **naming** | `chargeInclGst > listPriceExclGst` | warns only |

The naming checks read identifiers, not types. They cannot be certain, so they
never fail a build — because a linter that fails on a guess is a linter people
switch off, and then it catches nothing at all.

```bash
moneylint --rules
```

```text
  high  provable  tofixed-for-money              toFixed used to round money
  high  provable  float-equality-on-money        Two money values compared with === or !==
  warn  provable  money-divided-without-rounding A money value divided with no rounding in sight
  warn  provable  unrounded-fraction-of-money    A money value multiplied by a fraction with no rounding
  warn  naming    mixed-tax-basis                Two money values on different tax bases
```

## 🧾 Teach it your vocabulary

Every codebase names tax basis differently. The defaults cover `incl`/`excl`,
`gross`/`net` and `preTax` — and on the very codebase this tool was written
for, **none of those words appear anywhere**. It used `sellingPrice` for the
pre-tax figure and `rate` for the billed one, so the check found nothing.

So when no basis words are configured, moneylint **says so** rather than
implying there is nothing to find:

```text
  No tax-basis mismatch was found, but this project has no .moneylint.json,
  so only the common spellings (incl/excl, gross/net, preTax) were looked for.
  If your codebase names these differently, add them or the check sees nothing.
```

```json
{
  "basis": {
    "inclusive": ["rate", "billedAmount"],
    "exclusive": ["sellingPrice", "basePrice"]
  },
  "ignore": ["money-divided-without-rounding"],
  "ignoreFiles": ["src/generated/"]
}
```

## 🚀 Install

```bash
claude plugin marketplace add varun642002/moneylint
```

```bash
claude plugin install moneylint@moneylint
```

Or run it directly, no install:

```bash
npx github:varun642002/moneylint
```

## 🖥️ CLI

```bash
moneylint                  # check this project
moneylint src/billing.ts   # check one file
moneylint --dir ../api     # check somewhere else
moneylint --rules          # list the checks
moneylint --json           # machine-readable
```

| Exit code | Meaning |
|---|---|
| `0` | Nothing provable (warnings do not fail) |
| `1` | A provable problem |
| `2` | Could not read the file you named |

## 🪝 As a hook

A `PreToolUse` hook on `Write` and `Edit`. When money code is written, it says
how that code loses or mis-compares the amount — before it ships, not after a
customer has been charged.

| Environment variable | Effect |
|---|---|
| `MONEYLINT=0` | Turns the hook off without uninstalling it |

## 🔬 How the noise was removed

The first version reported **685 findings across 553 files**. That is not a
report, it is wallpaper. Getting it to 3 took five fixes, each a real false
positive found by running it on production code:

- **410 of them said "this money value is typed `number`."** True, and useless:
  in TypeScript `number` is the only numeric type there is. The rule is gone.
- **`invoiceId === other.id` was read as a float comparison**, because
  "invoice" is a money word. Names ending in `Id`, `Status`, `Count`, `Name`
  and similar are now excluded — an identifier is not a sum.
- **A regex literal was read as division.** `re: /(^|[/\\])\.netrc$/i` became
  "money divided without rounding".
- **JSX text was read as code.** `<span>Cost / procurement</span>` is prose. The
  first fix for this was worse: it rewrote `a >= b && c` into `a >< b` and
  invented a finding, so tag matching is now explicit.
- **`round2(...)` was not recognised as rounding**, because the guard matched
  `\bround\b`. Any `round*` helper counts now.

A sixth fix came from the tests: a name that *starts* with a money word —
`chargeInclGst`, `priceExclGst` — matched nothing at all, because the pattern
required at least one character before the keyword.

## ⚠️ Worth knowing

- **It reads lines, not types.** No compiler, no inference. That is why it runs
  on 550 files in a second, and why the naming checks are warnings.
- **It cannot see through a helper.** If your rounding lives in
  `applyTax(amount)`, the call site looks unrounded. Add the helper's name to
  `ignore` or accept the warning.
- **Comments, strings and regex literals are stripped first**, so none of them
  can trip a rule.
- **Test files are skipped**, since a fixture full of float arithmetic is not a
  billing bug.
- **It makes no claim about your rounding policy being correct** — only about
  there being one. Half-up versus banker's rounding is your call and your
  auditor's.

## 📄 License

MIT — see [LICENSE](LICENSE).
