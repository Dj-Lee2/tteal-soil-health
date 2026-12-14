"""Transparent weighting baselines and hierarchical (indicator x domain) weights.

Equal weighting is the mandatory comparison baseline. ``effective_indicator_weights``
makes the *double weighting* problem visible: when a domain holds several correlated
indicators, the effective per-indicator weight is the domain weight divided across that
domain, so a domain with more indicators can dominate even under "equal" indicator
weights. Commonality- and variance-explained weights are deliberately *not* implemented
here; they stay ``exploratory_only`` sensitivity candidates in the design registry
because they reflect sample covariance structure, not soil-health importance.
"""

import math
from collections.abc import Mapping, Sequence

from .errors import EvaluationInputError


def _validate_weights(weights: Sequence[float]) -> list[float]:
    values = [float(weight) for weight in weights]
    if not values:
        raise EvaluationInputError("weights must not be empty")
    for weight in values:
        if not math.isfinite(weight):
            raise EvaluationInputError("weights must be finite")
        if weight < 0:
            raise EvaluationInputError("weights must be non-negative")
    return values


def equal_weights(count: int) -> list[float]:
    """Return ``count`` identical weights that sum to 1.0."""

    if count <= 0:
        raise EvaluationInputError("count must be a positive integer")
    return [1.0 / count] * count


def normalize_weights(weights: Sequence[float]) -> list[float]:
    """Scale non-negative weights so they sum to 1.0."""

    values = _validate_weights(weights)
    total = math.fsum(values)
    if total <= 0:
        raise EvaluationInputError("weights must have a positive sum")
    return [weight / total for weight in values]


def effective_indicator_weights(
    domains: Sequence[str],
    domain_weights: Mapping[str, float],
    within_domain_weights: Sequence[float],
) -> list[float]:
    """Combine domain weights with within-domain weights into per-indicator weights.

    ``within_domain_weights`` is normalised inside each domain, then multiplied by that
    domain's weight. The returned list is aligned with ``domains`` and sums to 1.0 when
    ``domain_weights`` sums to 1.0.
    """

    if len(domains) != len(within_domain_weights):
        raise EvaluationInputError("domains and within_domain_weights must be the same length")
    if not domains:
        raise EvaluationInputError("at least one indicator is required")
    within = _validate_weights(within_domain_weights)
    present_domains = set(domains)
    if set(domain_weights) != present_domains:
        raise EvaluationInputError("domain_weights must cover exactly the domains present")

    domain_totals: dict[str, float] = {domain: 0.0 for domain in present_domains}
    for domain, weight in zip(domains, within, strict=True):
        domain_totals[domain] += weight
    for domain, total in domain_totals.items():
        if total <= 0:
            raise EvaluationInputError(f"domain '{domain}' within-domain weights must have a positive sum")

    effective: list[float] = []
    for domain, weight in zip(domains, within, strict=True):
        domain_weight = float(domain_weights[domain])
        if not math.isfinite(domain_weight) or domain_weight < 0:
            raise EvaluationInputError("domain weights must be finite and non-negative")
        effective.append(domain_weight * weight / domain_totals[domain])
    return effective
