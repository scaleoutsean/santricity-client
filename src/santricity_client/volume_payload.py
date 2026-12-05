"""Validation helpers for volume-create request payloads."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

VOLUME_RAID_LEVELS = frozenset(
    {
        "raidUnsupported",
        "raidAll",
        "raid0",
        "raid1",
        "raid3",
        "raid5",
        "raid6",
        "raidDiskPool",
        "raid1p",
        "__UNDEFINED",
    }
)


def validate_volume_create_payload(payload: Mapping[str, Any]) -> None:
    """Validate fields where lenient SANtricity parsing can hide mistakes."""
    if not isinstance(payload, Mapping):
        raise TypeError("payload must be a mapping")

    raid_level = payload.get("raidLevel")
    if raid_level is not None and (
        not isinstance(raid_level, str) or raid_level not in VOLUME_RAID_LEVELS
    ):
        supported = ", ".join(sorted(VOLUME_RAID_LEVELS))
        raise ValueError(
            f"Invalid raidLevel: {raid_level!r}. Supported values: {supported}. "
            "Use 'raid1', not '1'."
        )


__all__ = ["VOLUME_RAID_LEVELS", "validate_volume_create_payload"]
