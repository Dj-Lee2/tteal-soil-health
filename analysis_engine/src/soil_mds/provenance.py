from __future__ import annotations

import hashlib
import json
import locale
import os
import platform
import time
from importlib import metadata
from importlib.resources import files
from pathlib import Path

import numpy as np

from .contracts import MDSSettings, RuntimeProvenance
from .errors import AnalysisComputationError

PROTOCOL_VERSION = "pca-mds-v0.1"
RESULT_SCHEMA_VERSION = "soil-mds-result-v0.1"
PACKAGE_DISTRIBUTION = "soil-mds-analysis-engine"
PACKAGE_VERSION_FALLBACK = "0.1.0"


def canonical_sha256(value: object) -> str:
    encoded = json.dumps(
        value,
        allow_nan=False,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def package_source_sha256() -> str:
    package_root = Path(__file__).resolve().parent
    source_files = sorted(package_root.rglob("*.py"), key=lambda path: path.relative_to(package_root).as_posix())
    digest = hashlib.sha256()
    for source_file in source_files:
        relative = source_file.relative_to(package_root).as_posix().encode("utf-8")
        content = source_file.read_bytes()
        digest.update(len(relative).to_bytes(4, "big"))
        digest.update(relative)
        digest.update(len(content).to_bytes(8, "big"))
        digest.update(content)
    return digest.hexdigest()


def dependency_lock_sha256() -> str:
    try:
        digest = files("soil_mds.data").joinpath("dependency_lock_sha256.txt").read_text(encoding="ascii").strip()
    except FileNotFoundError as error:
        raise AnalysisComputationError("packaged dependency lock checksum is missing") from error
    if len(digest) != 64:
        raise AnalysisComputationError("packaged dependency lock checksum is invalid")
    try:
        int(digest, 16)
    except ValueError as error:
        raise AnalysisComputationError("packaged dependency lock checksum is not hexadecimal") from error
    return digest


def _blas_name() -> str:
    configuration = getattr(np.__config__, "CONFIG", {})
    if isinstance(configuration, dict):
        dependencies = configuration.get("Build Dependencies", {})
        if isinstance(dependencies, dict):
            blas = dependencies.get("blas", {})
            if isinstance(blas, dict):
                name = blas.get("name")
                if isinstance(name, str) and name:
                    return name
    return "unavailable"


def runtime_provenance(settings: MDSSettings) -> RuntimeProvenance:
    try:
        package_version = metadata.version(PACKAGE_DISTRIBUTION)
    except metadata.PackageNotFoundError:
        package_version = PACKAGE_VERSION_FALLBACK
    git_commit = os.environ.get("SOIL_MDS_GIT_COMMIT")
    if git_commit is not None and not git_commit.strip():
        git_commit = None
    return RuntimeProvenance(
        package_name=PACKAGE_DISTRIBUTION,
        package_version=package_version,
        protocol_version=PROTOCOL_VERSION,
        python_version=platform.python_version(),
        implementation=platform.python_implementation(),
        operating_system=platform.system(),
        os_release=platform.release(),
        machine=platform.machine(),
        numpy_version=np.__version__,
        blas=_blas_name(),
        numeric_locale=locale.setlocale(locale.LC_NUMERIC, None),
        timezone=tuple(time.tzname),
        rng="numpy.random.Generator(PCG64) with SeedSequence child streams",
        seed=settings.seed,
        git_commit=git_commit,
    )


def make_run_id(
    *,
    dataset_sha256: str,
    dictionary_sha256: str,
    settings_sha256: str,
    dependency_lock_sha256: str,
    package_sha256: str,
) -> str:
    digest = canonical_sha256(
        {
            "protocol_version": PROTOCOL_VERSION,
            "dataset_sha256": dataset_sha256,
            "dictionary_sha256": dictionary_sha256,
            "settings_sha256": settings_sha256,
            "dependency_lock_sha256": dependency_lock_sha256,
            "package_source_sha256": package_sha256,
        }
    )
    return f"mds_{digest[:24]}"
