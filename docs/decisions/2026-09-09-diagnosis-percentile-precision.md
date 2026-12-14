# Diagnosis percentile precision correction (SCI-05)

## Decision

Compare the field's unrounded `indices[0]` against the equally unrounded cohort
indices. The definition stays `100 × count(reference ≤ field) / reference.length`;
round the returned percentile to one decimal only after ranking.

## Reproduction and scope

For a synthetic linear upward [0, 1] score and reference values [0.50004, 0.9],
the first row's SHI is 50.004000000000005. The old display mean (50.00) compared
below its own raw reference, yielding 0 instead of the correct 50 percentile.
Rounding upward can also include a strictly higher reference (0.89999999 → 90.00).

This approved numerical correction changes derived diagnostic percentiles only.
The SHI engine, raw indices, weights, integration, grade boundaries/counts,
reference data and displayed SHI/means remain unchanged. Partial diagnosis still
uses the same selected-and-entered subset on both sides.

## Version impact

No global model or saved-framework calculation-version bump is made: neither the
stored symbolic settings nor the SHI calculation changes, and diagnosis results
are not persisted by this module. The correction is versioned by this decision
and its dedicated commit. Previously recorded/exported diagnostic percentiles
near rounding ties should be recomputed from the original inputs; they can differ.
Do not relabel old diagnostic outputs as corrected without recomputation.

## Regression

`/usr/bin/node node_modules/vitest/vitest.mjs run frontend/src/test/diagnosis-precision.test.ts frontend/src/test/diagnosis.test.ts frontend/src/test/shi-recompute.test.ts`

Independent raw-order assertions cover self ties, duplicate ties, just-below and
just-above references, lower/upper endpoints, partial inputs and unchanged display
rounding. The dedicated new suite failed five assertions before the correction.
