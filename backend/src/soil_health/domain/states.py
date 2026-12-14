"""Dataset ingestion states and explicit transitions."""

from enum import StrEnum


class DatasetVersionState(StrEnum):
    VERIFIED = "verified"
    MAPPED = "mapped"
    QC_FAILED = "qc_failed"
    QC_PASSED = "qc_passed"
    FROZEN = "frozen"
    REJECTED = "rejected"


class StateTransitionError(ValueError):
    pass


_ALLOWED_TRANSITIONS: dict[DatasetVersionState, frozenset[DatasetVersionState]] = {
    DatasetVersionState.VERIFIED: frozenset({DatasetVersionState.MAPPED}),
    DatasetVersionState.MAPPED: frozenset(
        {DatasetVersionState.QC_FAILED, DatasetVersionState.QC_PASSED}
    ),
    DatasetVersionState.QC_FAILED: frozenset({DatasetVersionState.MAPPED}),
    DatasetVersionState.QC_PASSED: frozenset(
        {DatasetVersionState.MAPPED, DatasetVersionState.FROZEN}
    ),
    DatasetVersionState.FROZEN: frozenset(),
    DatasetVersionState.REJECTED: frozenset(),
}


def transition_state(
    current: DatasetVersionState, target: DatasetVersionState
) -> DatasetVersionState:
    if target not in _ALLOWED_TRANSITIONS[current]:
        raise StateTransitionError(f"cannot transition dataset version from {current} to {target}")
    return target
