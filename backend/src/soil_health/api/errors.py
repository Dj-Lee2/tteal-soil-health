"""Application exceptions rendered through one stable JSON error contract."""

from collections.abc import Mapping


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        field: str | None = None,
        severity: str = "error",
        row: int | None = None,
        column: str | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.field = field
        self.severity = severity
        self.row = row
        self.column = column
        self.headers = dict(headers or {})
