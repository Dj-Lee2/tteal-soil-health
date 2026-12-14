"""Errors for the evaluation-design primitives."""

from ..errors import SoilMDSError


class EvaluationInputError(SoilMDSError, ValueError):
    """Raised when an evaluation primitive receives invalid inputs or parameters."""
