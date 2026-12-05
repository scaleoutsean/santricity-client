import pytest

from santricity_client import SANtricityClient
from santricity_client.auth.basic import BasicAuth

DEFAULT_SYSTEM_ID = "600A098000F63714"


def build_client(
    *,
    release_version: str | None = None,
    base_url: str = "https://array/devmgr/v2",
    system_id: str | None = DEFAULT_SYSTEM_ID,
):
    return SANtricityClient(
        base_url=base_url,
        auth_strategy=BasicAuth("u", "p"),
        release_version=release_version,
        system_id=system_id,
    )


def test_create_volume_requires_mapping_payload():
    client = build_client()

    with pytest.raises(TypeError, match="payload must be a mapping"):
        client.volumes.create("Lab-Vol-A")  # type: ignore[arg-type]


def test_create_volume_rejects_numeric_raid_level():
    client = build_client()

    with pytest.raises(ValueError, match="Use 'raid1', not '1'"):
        client.volumes.create(
            {
                "poolId": "pool1",
                "name": "r1demo",
                "size": "10737418240",
                "sizeUnit": "bytes",
                "raidLevel": "1",
            }
        )


def test_delete_volume_allows_empty_response(requests_mock):
    client = build_client()
    requests_mock.delete(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/vol1",
        status_code=204,
    )

    assert client.volumes.delete("vol1") is None


def test_expand_volume_bytes(requests_mock):
    client = build_client()
    volume_ref = "vol1"
    new_size = 10737418240  # 10 GiB in bytes

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/{volume_ref}/expand",
        json={"percentComplete": 0, "timeToCompletion": 0, "action": "none"},
        additional_matcher=lambda request: request.json()
        == {"expansionSize": new_size, "sizeUnit": "bytes"},
    )

    result = client.volumes.expand(volume_ref, new_size)
    assert result["percentComplete"] == 0


def test_expand_volume_gb_decimal(requests_mock):
    client = build_client()
    volume_ref = "vol1"
    size_gb = 10
    expected_bytes = 10 * (1000**3)

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/{volume_ref}/expand",
        json={"percentComplete": 0},
        additional_matcher=lambda request: request.json()
        == {"expansionSize": expected_bytes, "sizeUnit": "bytes"},
    )

    client.volumes.expand(volume_ref, size_gb, unit="gb")


def test_expand_volume_gib_binary(requests_mock):
    client = build_client()
    volume_ref = "vol1"
    size_gib = 10
    expected_bytes = 10 * (1024**3)

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/{volume_ref}/expand",
        json={"percentComplete": 0},
        additional_matcher=lambda request: request.json()
        == {"expansionSize": expected_bytes, "sizeUnit": "bytes"},
    )

    client.volumes.expand(volume_ref, size_gib, unit="gib")


def test_expand_volume_invalid_unit():
    client = build_client()
    with pytest.raises(ValueError, match="Invalid unit: bad_unit"):
        client.volumes.expand("vol1", 100, unit="bad_unit")


def test_update_volume_name(requests_mock):
    client = build_client()
    volume_ref = "vol1"
    new_name = "vol_renamed"

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/{volume_ref}",
        json={"volumeRef": volume_ref, "name": new_name, "label": new_name},
        additional_matcher=lambda request: request.json() == {"name": new_name},
    )

    result = client.volumes.update(volume_ref, name=new_name)
    assert result["name"] == new_name


def test_rename_volume(requests_mock):
    client = build_client()
    volume_ref = "vol1"
    new_name = "vol_renamed_alias"

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/volumes/{volume_ref}",
        json={"volumeRef": volume_ref, "name": new_name, "label": new_name},
        additional_matcher=lambda request: request.json() == {"name": new_name},
    )

    result = client.volumes.rename(volume_ref, new_name)
    assert result["name"] == new_name


def test_update_volume_empty_payload():
    client = build_client()
    with pytest.raises(ValueError, match="No update properties provided."):
        client.volumes.update("vol1")


def test_start_segment_sizing(requests_mock):
    client = build_client()
    volume_ref = "vol2"
    new_segment_size = 131072  # 128 KiB

    requests_mock.post(
        f"https://array/devmgr/v2/storage-systems/{DEFAULT_SYSTEM_ID}/symbol/startVolumeSegmentSizing?verboseErrorResponse=true",
        text="ok",
        additional_matcher=lambda request: request.json()
        == {"volumeRef": volume_ref, "newSegmentSize": new_segment_size},
    )

    result = client.volumes.start_segment_sizing(volume_ref, new_segment_size)
    assert result == "ok"
