import pytest

from santricity_client.units import size_to_bytes


@pytest.mark.parametrize(
    ("size", "unit", "expected"),
    [
        ("1", "gb", 1000**3),
        ("1", "gib", 1024**3),
        ("1.5", "gb", 1_500_000_000),
        ("1.5", "gib", 1_610_612_736),
        (1000, "mb", 1000**3),
    ],
)
def test_size_to_bytes_uses_standard_si_and_iec_units(size, unit, expected):
    assert size_to_bytes(size, unit) == expected


@pytest.mark.parametrize("unit", ["invalid", "gigabytes"])
def test_size_to_bytes_rejects_unknown_unit(unit):
    with pytest.raises(ValueError, match="Invalid unit"):
        size_to_bytes(1, unit)


def test_size_to_bytes_rejects_fractional_bytes():
    with pytest.raises(ValueError, match="whole byte"):
        size_to_bytes("0.5", "bytes")
