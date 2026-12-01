"""Histogram bucket math and approximate percentile estimation (Section 4.2).

Fixed latency histogram upper bounds (ms):
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, +inf
Percentiles computed from these buckets are approximate.
"""

from __future__ import annotations

from typing import Dict, Mapping, Optional, Tuple

BUCKET_BOUNDS_MS: Tuple[int, ...] = (5, 10, 25, 50, 100, 250, 500, 1000, 2500)
BUCKET_FIELDS: Tuple[str, ...] = tuple(f"b_{b}" for b in BUCKET_BOUNDS_MS) + ("b_inf",)


def bucket_field_for_ms(duration_ms: float) -> str:
    """Return the Redis hash field name for a given latency in milliseconds."""
    for bound in BUCKET_BOUNDS_MS:
        if duration_ms <= bound:
            return f"b_{bound}"
    return "b_inf"


def estimate_percentile(bucket_counts: Mapping[str, int], quantile: float) -> Optional[float]:
    """Estimate a quantile (e.g. 0.50, 0.95, 0.99) from fixed histogram bucket counts.

    Uses linear interpolation within the target bucket; returns None if total == 0.
    For the overflow bucket (`b_inf`), returns the highest finite bound (2500.0 ms).
    """
    if not 0.0 <= quantile <= 1.0:
        raise ValueError(f"quantile must be between 0 and 1, got {quantile}")

    total = sum(int(bucket_counts.get(f, 0) or 0) for f in BUCKET_FIELDS)
    if total <= 0:
        return None

    target_rank = quantile * total
    cumulative = 0
    lower_bound = 0.0

    for bound in BUCKET_BOUNDS_MS:
        field = f"b_{bound}"
        count = int(bucket_counts.get(field, 0) or 0)
        if count > 0 and cumulative + count >= target_rank:
            fraction = (target_rank - cumulative) / count
            return round(lower_bound + fraction * (bound - lower_bound), 2)
        cumulative += count
        lower_bound = float(bound)

    # Falls in b_inf
    return float(BUCKET_BOUNDS_MS[-1])


def merge_bucket_counts(dest: Dict[str, int], source: Mapping[str, object]) -> None:
    """Add bucket counts from a Redis hash into `dest` in place."""
    for field in BUCKET_FIELDS:
        val = source.get(field, 0)
        if val:
            dest[field] = dest.get(field, 0) + int(val)
