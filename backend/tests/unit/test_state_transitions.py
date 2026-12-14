import pytest

from soil_health.domain.states import DatasetVersionState, StateTransitionError, transition_state


@pytest.mark.parametrize(
    ("current", "target"),
    [
        (DatasetVersionState.VERIFIED, DatasetVersionState.MAPPED),
        (DatasetVersionState.MAPPED, DatasetVersionState.QC_FAILED),
        (DatasetVersionState.MAPPED, DatasetVersionState.QC_PASSED),
        (DatasetVersionState.QC_FAILED, DatasetVersionState.MAPPED),
        (DatasetVersionState.QC_PASSED, DatasetVersionState.MAPPED),
        (DatasetVersionState.QC_PASSED, DatasetVersionState.FROZEN),
    ],
)
def test_allowed_dataset_version_transitions(
    current: DatasetVersionState, target: DatasetVersionState
) -> None:
    assert transition_state(current, target) is target


@pytest.mark.parametrize(
    ("current", "target"),
    [
        (DatasetVersionState.VERIFIED, DatasetVersionState.FROZEN),
        (DatasetVersionState.MAPPED, DatasetVersionState.FROZEN),
        (DatasetVersionState.QC_FAILED, DatasetVersionState.FROZEN),
        (DatasetVersionState.FROZEN, DatasetVersionState.MAPPED),
    ],
)
def test_forbidden_dataset_version_transitions(
    current: DatasetVersionState, target: DatasetVersionState
) -> None:
    with pytest.raises(StateTransitionError):
        transition_state(current, target)
