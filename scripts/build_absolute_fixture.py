"""Generate public 814-row parcel-level engine fixture for the absolute candidate."""
from __future__ import annotations

import json
from pathlib import Path

from soil_mds.evaluation.absolute_preset import evaluate_absolute

ROOT = Path(__file__).resolve().parents[1]
data = json.loads((ROOT / "frontend/public/shi-fields-v0.1.json").read_text())
values = evaluate_absolute(data)
output = ROOT / "frontend/src/test/fixtures/absolute-engine-v1.json"
output.write_text(json.dumps([float(value) for value in values], ensure_ascii=False) + "\n")
print(f"{len(values)} parcels; mean {values.mean():.8f}; fixture {output}")
