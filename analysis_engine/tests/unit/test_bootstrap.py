from __future__ import annotations

import numpy as np

from soil_mds.bootstrap import cluster_bootstrap_indices


def test_cluster_bootstrap_resamples_whole_sites() -> None:
    site_ids = np.asarray(["a", "a", "b", "b", "b", "c"])
    rng = np.random.default_rng(9)

    resample = cluster_bootstrap_indices(site_ids, rng)

    assert len(resample.sampled_clusters) == 3
    cursor = 0
    for cluster in resample.sampled_clusters:
        expected = np.flatnonzero(site_ids == cluster)
        actual = resample.indices[cursor : cursor + len(expected)]
        np.testing.assert_array_equal(actual, expected)
        cursor += len(expected)
    assert cursor == len(resample.indices)


def test_cluster_bootstrap_is_seed_deterministic() -> None:
    sites = np.asarray(["a", "a", "b", "b", "c", "c"])

    first = cluster_bootstrap_indices(sites, np.random.default_rng(42))
    second = cluster_bootstrap_indices(sites, np.random.default_rng(42))

    assert first.sampled_clusters == second.sampled_clusters
    np.testing.assert_array_equal(first.indices, second.indices)
