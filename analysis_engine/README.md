# soil_mds analysis engine

`analysis_engine/` is a standalone Python package whose import name is `soil_mds`. It implements the exploratory PCA minimum-data-set (MDS) procedure defined for the v0.1 public demo. It has no FastAPI, database, filesystem-upload, scoring, SHI, grading, prediction, or recommendation behavior.

> **Synthetic data only:** the bundled organic-soil fixture is generated, contains no observations from farms or people, and is not evidence for agronomic thresholds or decisions. Results always declare `synthetic=true` and `validation_level="exploratory"`.

## Reproducible development

Python 3.12 is selected by `.python-version`; runtime and development dependencies are frozen in `uv.lock`.

```bash
cd analysis_engine
uv sync --frozen
uv run --frozen pytest
uv run --frozen pytest --cov=soil_mds --cov-report=term-missing
uv run --frozen ruff check .
```

## Public API

```python
from soil_mds import MDSSettings, run_demo_mds

result = run_demo_mds(MDSSettings())
json_payload = result.to_dict()       # JSON-compatible Python values
json_text = result.to_json(indent=2)  # strict JSON; NaN is rejected
```

`run_demo_mds()` accepts only `MDSSettings` or an allowlisted settings mapping. It never accepts a file, URL, command, or arbitrary dataset. `run_pca_mds(dataset, settings)` is the framework-independent API for a preconstructed `AnalysisDataset` contract.

## v0.1 calculation

1. Validate one row per independent analysis/resampling unit (`analysis_unit_id=resampling_unit_id=site_id`), stable row/sample IDs, at least 30 independent units, `G > p`, finite numeric completeness, and nonzero sample variance. Repeated units are blocked in v0.1.
2. Fit sample z-scores and SVD PCA on the correlation matrix representation.
3. Report eigenvalues, explained and cumulative variance, and deterministic Monte Carlo normal-data parallel-analysis linear 95th-percentile thresholds.
4. Retain a contiguous leading sequence of components by Monte Carlo parallel analysis, or use the explicit Kaiser (`eigenvalue >= 1`) / cumulative-variance sensitivity options. No PC1 fallback is forced.
5. Apply no rotation or Kaiser-normalized orthogonal varimax (gamma 1), record convergence provenance, and label rotated axes `RC1`, `RC2`, ... rather than treating them as eigenvalue axes.
6. Apply the retained-component communality floor first, then extract component candidates by highest absolute loading, within 10% of that maximum, or an absolute loading threshold.
7. Greedily remove Spearman-redundant candidates (`|rho|` threshold) using relative axis loading, communality, and stable indicator ID in that order. Bootstrap results never participate inside a refit. Missingness, measurement cost, and interpretability values are never invented.
8. Warn rather than force a missing physical, chemical, or biological domain.
9. Resample independent `site_id` units and refit scaling, PCA, retention, rotation, extraction, communality, and redundancy in every replicate. Release defaults use 1,000 parallel-analysis simulations and 1,000 resampling replicates. Report selection frequency, Wilson Monte Carlo intervals, stability states, component-count distribution, Jaccard stability, and domain inclusion; failed refits are counted and reported, not hidden.
10. Return selected/excluded reasons, candidate correlations, checksums, assumptions, scope, and runtime/package provenance.

No score, weight, SHI, grade, outcome metric, causal statement, or management advice is calculated.

## Bundled data assets

- `src/soil_mds/data/synthetic_organic_soil_v0_1.csv`: deterministic synthetic wide fixture, 72 independent sites with one analysis row per site across two labelled years, 12 indicators.
- `src/soil_mds/data/indicator_dictionary_v0_1.json`: machine-readable synthetic indicator dictionary. Direction candidates are deliberately `null` and are not used by MDS.
- `src/soil_mds/data/fixture_manifest_v0_1.json`: frozen SHA-256 checksums and design metadata.

The numeric ranges exist only to exercise code paths and must not be interpreted as reference distributions, acceptable ranges, or observed results.
