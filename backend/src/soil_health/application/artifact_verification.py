"""Shared fail-closed reader for owner-only, hash-pinned local artifacts.

Both the observed-research snapshot and the observed-evaluation framework load a fixed
path whose size, regular-file status, owner-only permissions, and SHA-256 must all be
verified before the bytes are trusted. Keeping one implementation avoids drift between
the two security boundaries.
"""

import hashlib
import hmac
import os
import stat as stat_module
from pathlib import Path
from typing import Any, NoReturn

from soil_health.api.errors import ApiError


def read_verified_owner_only_file(
    path: Path | None,
    expected_sha256: str | None,
    *,
    artifact_label: str,
    not_configured_code: str,
    checksum_code: str,
    max_bytes: int,
) -> bytes:
    """Return the bytes of a fixed, owner-only file after verifying it fully."""

    if path is None or expected_sha256 is None:
        raise ApiError(404, not_configured_code, f"{artifact_label}이(가) 구성되지 않았습니다.")
    configured_path = path.expanduser()
    try:
        resolved = configured_path.resolve(strict=True)
        if resolved != configured_path:
            raise ApiError(
                503,
                f"{not_configured_code}_unsafe_path",
                f"{artifact_label} 경로에는 심볼릭 링크나 정규화되지 않은 구간이 없어야 합니다.",
            )
        flags = (
            os.O_RDONLY
            | getattr(os, "O_CLOEXEC", 0)
            | getattr(os, "O_NOFOLLOW", 0)
            | getattr(os, "O_NONBLOCK", 0)
        )
        descriptor = os.open(resolved, flags)
    except ApiError:
        raise
    except OSError as exc:
        raise ApiError(
            503,
            f"{not_configured_code}_unavailable",
            f"{artifact_label} 파일을 열 수 없습니다.",
        ) from exc

    try:
        before = os.fstat(descriptor)
        if not stat_module.S_ISREG(before.st_mode):
            raise ApiError(
                503,
                f"{not_configured_code}_unavailable",
                f"{artifact_label}은(는) 일반 파일이어야 합니다.",
            )
        if stat_module.S_IMODE(before.st_mode) & 0o077:
            raise ApiError(
                503,
                f"{not_configured_code}_permissions_too_open",
                f"{artifact_label} 파일 권한은 소유자 전용이어야 합니다.",
            )
        if before.st_size <= 0:
            raise ApiError(
                503,
                f"{not_configured_code}_empty",
                f"{artifact_label} 파일은 비어 있을 수 없습니다.",
            )
        if before.st_size > max_bytes:
            raise ApiError(
                503,
                f"{not_configured_code}_too_large",
                f"{artifact_label} 파일이 허용 크기를 초과했습니다.",
            )

        chunks: list[bytes] = []
        received = 0
        while received <= max_bytes:
            chunk = os.read(descriptor, min(64 * 1024, max_bytes + 1 - received))
            if not chunk:
                break
            chunks.append(chunk)
            received += len(chunk)
        content = b"".join(chunks)
        after = os.fstat(descriptor)
        if received > max_bytes:
            raise ApiError(
                503,
                f"{not_configured_code}_too_large",
                f"{artifact_label} 파일이 허용 크기를 초과했습니다.",
            )
        if (
            before.st_dev,
            before.st_ino,
            before.st_size,
            before.st_mtime_ns,
        ) != (
            after.st_dev,
            after.st_ino,
            after.st_size,
            after.st_mtime_ns,
        ) or len(content) != before.st_size:
            raise ApiError(
                503,
                f"{not_configured_code}_changed_during_read",
                f"{artifact_label} 파일이 검증 중 변경되었습니다.",
            )
    except ApiError:
        raise
    except OSError as exc:
        raise ApiError(
            503,
            f"{not_configured_code}_unavailable",
            f"{artifact_label} 파일을 읽을 수 없습니다.",
        ) from exc
    finally:
        os.close(descriptor)

    actual_sha256 = hashlib.sha256(content).hexdigest()
    if not hmac.compare_digest(actual_sha256, expected_sha256):
        raise ApiError(503, checksum_code, f"{artifact_label} checksum이 구성값과 다릅니다.")
    return content


def reject_duplicate_json_pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    """``object_pairs_hook`` that refuses documents with duplicate keys."""

    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def reject_non_finite_json_constant(value: str) -> NoReturn:
    """``parse_constant`` hook that refuses NaN/Infinity JSON literals."""

    raise ValueError(f"non-finite JSON constant: {value}")
