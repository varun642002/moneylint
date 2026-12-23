# Contributing to moneylint

Thanks for looking. Small, focused pull requests are very welcome.

## Running the tests

No dependencies, no build step:

```bash
git clone https://github.com/varun642002/moneylint && cd moneylint && node test/smoke.mjs
```

Every change needs a test. Each false positive listed below has one.

## The bar for a rule

A rule must name a way money is **lost or mis-compared**, and it must be
actionable. "True but unactionable" is the failure mode that killed the first
draft: 410 of its 685 findings said a money value was typed `number`, which in
TypeScript is the only numeric type available. All correct, none useful, and a
report nobody can act on is a report nobody reads.

Severity has a precise meaning:

- **provable** — the language guarantees the problem. `toFixed` rounds the
  binary value; `===` on two computed amounts is a coin toss. These fail.
- **naming** — the tool is reading identifiers, not types. These warn, and must
  never fail a build. A linter that fails on a guess gets switched off.

## False positives, all found on production code

Please do not regress these; each has a test:

- `invoiceId === other.id` is **not** a money comparison. Names ending in `Id`,
  `Status`, `Count`, `Name`, `Date` and similar are excluded.
- A **regex literal** is not division: `re: /(^|[/\\])\.netrc$/i`.
- **JSX text** is prose: `<span>Cost / procurement</span>`. The first fix for
  this rewrote `a >= b && c` into `a >< b` and invented a finding, so tag
  matching is explicit now.
- `round2(...)` **is** rounding. The guard matches any `round*` helper.
- A name that *starts* with a money word — `chargeInclGst` — must match. The
  pattern originally required a character before the keyword, so it did not.

## Basis vocabulary

The tax-basis words are configurable because every codebase names this
differently, and the report says plainly when none are configured. Silence there
reads as "nothing to find", which on the codebase this tool was written for was
exactly wrong.

## License

By contributing you agree your work is released under the [MIT License](LICENSE).
