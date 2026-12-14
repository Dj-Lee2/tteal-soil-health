# Default-TDS R² presentation contract (SCI-06 / UI-06)

## Reference and applicability

The existing `tdsReference` defines the fixed reference: all indicators, default
linear score thresholds, equal weighting, additive integration. No numerical
formula, weight, grade, source artifact or saved-framework version changes here.

All indicators selected is not sufficient to establish identity. The shared
`tds-validation.ts` helper compares effective curves, active score thresholds,
normalized weights and the integration rule. It never infers identity from R²=1,
rounded display values or coincident sample outputs. Comparisons are exact to
avoid hiding small intentional setting changes. Explicit linear overrides can
cancel a global nonlinear label; inactive fit/weight overrides are irrelevant.
Basis/provenance labels and grade cuts do not generate continuous SHI indices;
a grade-only change can therefore retain the same TDS index while changing grades.

- Same index-generating settings: `해당 없음`, no numerical R² candidate.
- Reduced indicator settings: numeric R² (when finite), described as reduced-setting
  versus default-TDS linear association on the same fields.
- Alternative all-indicator settings: numeric R² (when finite), described as an
  all-indicator alternative, not a reduced model.
- Undefined correlation (e.g. constant vector): `—`, with the reason visible.

The statistic remains squared Pearson correlation. A value of 1 can describe
scaled or otherwise affine-related indices with different magnitudes; it is not
an equality test. Neither automatic overall quality rankings nor cluster agreement
claims are made. The maximum finite non-identity value is the R² highlight.

## Surfaces

The current metric card, current/saved comparison columns and CSV/JSON downloads
consume the same comparison object. Downloads preserve existing stage/SI rows and
add a `⑤ R² 해석` row identical to the table's interpretation row. Legacy low-level
`buildCompareGrid` remains untouched for its existing callers; the product export
uses `buildTdsCompareGrid` to apply the shared semantics.

## Accessibility

The saved comparison wrapper reuses the existing `.fw-matrix-scroll[tabindex]`
focus ring and has `role="region"`, accessible name `평가체계 비교표`, `tabIndex={0}`.
The assigned base has no `.fw-matrix-wrap` selector. Native horizontal arrow-key
scrolling is preserved rather than intercepted with custom keyboard handlers.

## Verification

New `tds-validation.test.ts` and `ValidationSemantics.test.tsx` cover effective
identity, nonlinear/custom thresholds/weights/aggregation, reduced/undefined
values, grade-only/inactive-setting cases, exact-tolerance boundaries, numeric
R²=1 for a nonidentity model, nonidentity maxima, shared CSV/JSON values and the
focusable named region. Synthetic inputs are explicitly marked; none are research
results. The UI suite failed 12 assertions before the presentation correction.
