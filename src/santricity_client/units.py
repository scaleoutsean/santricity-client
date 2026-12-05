"""Storage capacity unit conversion helpers."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

_UNIT_MULTIPLIERS = {
    "b": 1,
    "bytes": 1,
    "kb": 1000,
    "mb": 1000**2,
    "gb": 1000**3,
    "tb": 1000**4,
    "kib": 1024,
    "mib": 1024**2,
    "gib": 1024**3,
    "tib": 1024**4,
}


def size_to_bytes(size: str | int | float, unit: str) -> int:
    """Convert a SI or IEC capacity to an exact byte count."""
    normalized_unit = unit.lower()
    if normalized_unit not in _UNIT_MULTIPLIERS:
        raise ValueError(f"Invalid unit: {unit}. Supported units: {', '.join(_UNIT_MULTIPLIERS)}")

    try:
        value = Decimal(str(size))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid size: {size}") from exc

    if not value.is_finite() or value < 0:
        raise ValueError(f"Invalid size: {size}")

    byte_value = value * _UNIT_MULTIPLIERS[normalized_unit]
    if byte_value != byte_value.to_integral_value():
        raise ValueError(f"Size {size} {unit} does not resolve to a whole byte.")
    return int(byte_value)


__all__ = ["size_to_bytes"]
