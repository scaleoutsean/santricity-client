# Python Library Examples

These examples show the raw Python library API. They describe request
identifiers, payload behavior, return values, and common exceptions so scripts
do not need to infer behavior from the REST implementation.

## 1. Find a volume by name

Use `client.volumes.get_volume_by_name(...)`. A `SANtricityClient` instance
must already be configured with a base URL, authentication strategy, and
usually an explicit `system_id`:

```python
from santricity_client import SANtricityClient
from santricity_client.auth.basic import BasicAuth

client = SANtricityClient(
    base_url="https://array.example.com:8443/devmgr/v2",
    auth_strategy=BasicAuth("admin", "secret"),
    system_id="600A098000F63714000000005E79C17C",
    verify_ssl=True,
)

volume = client.volumes.get_volume_by_name("database")
if volume is None:
    raise RuntimeError("Volume 'database' was not found")

volume_ref = volume["volumeRef"]
volume_id = volume.get("id", volume_ref)
volume_label = volume.get("label") or volume.get("name")
print(volume_ref, volume_label, volume.get("capacity"))
```

To disambiguate duplicate labels across storage pools:

```python
volume = client.volumes.get_volume_by_name(
    "database",
    pool_name="pool1",
)
```

### Identifier expectations

- `name` is matched against the returned volume's `label` or `name`.
- `pool_name`, when provided, is matched against a storage pool's `label` or
  `name`.
- Use the returned `volumeRef` for later volume and mapping operations.
  `id` is often equivalent in SANtricity responses, but `volumeRef` is the
  preferred identifier for this client.
- The helper performs a list operation. It does not take a volume reference
  or accept a raw REST payload.

### Payload and return value

- No create/update payload is sent. The operation performs `GET /volumes`;
  when `pool_name` is supplied it also performs a storage-pool lookup.
- Return value: a volume dictionary, including fields such as `volumeRef`,
  `id`, `name`, `label`, `volumeGroupRef`, and `capacity`, or `None` when no
  match is found.
- If `pool_name` is supplied and that pool does not exist, the method also
  returns `None`.

### Exceptions

- `RequestError`: the array was unreachable or returned an HTTP failure.
- `UnexpectedResponseError`: the array returned a success response containing
  invalid JSON.
- A missing volume is not an exception: it is represented by `None`.

## 2. Create a volume

Resolve the target pool first, then use
`client.pools.create_volume(pool_ref, payload)`. The pool reference is normally
the pool's `id` or `volumeGroupRef`.

```python
pool = client.pools.get_by_name("pool1")
if pool is None:
    raise RuntimeError("Storage pool 'pool1' was not found")

pool_ref = pool["id"]
```

### 2.1 Traditional RAID volume: omit `raidLevel`

For the usual case, let the pool select its supported RAID behavior:

```python
size_gib = 10

volume = client.pools.create_volume(
    pool_ref,
    {
        "name": "database",
        "size": str(size_gib * 1024**3),
        "sizeUnit": "bytes",
    },
)

volume_ref = volume["volumeRef"]
print(volume_ref, volume["name"], volume["capacity"])
```

`create_volume` adds `"poolId": pool_ref` if the payload does not already
contain it. Omitting `raidLevel` is preferable for traditional RAID volume
groups because the pool's existing RAID level and supported candidate data
remain authoritative.

### 2.2 DDP/raid-pool volume with an explicit RAID level

The documented SANtricity create enum uses full RAID names. Numeric shorthand
such as `"1"` is not a valid value. For a pool whose supported volume candidate
allows RAID1, the native syntax is:

```python
volume = client.pools.create_volume(
    pool_ref,
    {
        "name": "database-raid1",
        "size": str(10 * 1024**3),
        "sizeUnit": "bytes",
        "raidLevel": "raid1",
    },
)
```

The client rejects `"raidLevel": "1"` with `ValueError` rather than forwarding
it. This matters because the 12.10 simulator accepted the numeric value
without applying RAID1 and created a RAID6 volume instead; this is not treated
as supported physical-array behavior.

RAID selection is still pool- and controller-dependent. A DDP's pool-level
`raidLevel` is `raidDiskPool`; this does not describe the RAID level of an
individual DDP volume. Inspect each free extent's `ddpRAIDCapacities`:

```python
pool = client.pools.get_by_name("pool1")
for extent in pool.get("extents", []):
    print(extent.get("ddpRAIDCapacities"))
```

An older EF600 trace advertised both:

```json
[
  {
    "ddpVolRAIDLevel": "raid6",
    "usableCapacity": "193952133152768",
    "allocGranularity": "8589934592"
  },
  {
    "ddpVolRAIDLevel": "raid1",
    "usableCapacity": "121220083220480",
    "allocGranularity": "5368709120"
  }
]
```

That pool could return volume objects with `raidLevel: "raid1"`. This was
confirmed against physical 12.10 hardware: a DDP with a RAID1 candidate
accepted `"raidLevel": "raid1"` and returned:

```json
{
  "raidLevel": "raid1",
  "capacity": "10737418240",
  "volumeRef": "020000006D039EA000493A260000162B6B137DEF",
  "diskPool": true,
  "allocGranularity": "5368709120"
}
```

The local simulator instead advertised only a `raid6` candidate, so it
rejected `raid1` and `raid1p` with HTTP 422:

```text
Creating a volume in a disk pool with RAID level raid1 is not supported
```

This is a simulator API bug or simulator capability limitation, not a general
SANtricity 12.10 behavior change. On the simulator pool, omitted `raidLevel`,
`raidAll`, `raidDiskPool`, and `raid6` all created volumes whose returned
`raidLevel` was `raid6`. On a RAID6-only target, an explicit supported request
looks like:

```python
volume = client.pools.create_volume(
    pool_ref,
    {
        "name": "database-raid6",
        "size": str(10 * 1024**3),
        "sizeUnit": "bytes",
        "raidLevel": "raid6",
    },
)
```

The OpenAPI `VolumeCreateRequest` enum describes accepted request tokens but
does not guarantee that every DDP free extent supports every token. The
`ddpRAIDCapacities` list is the useful capability check for the target pool.
Treat `raid1` as the correct syntax, not proof that the selected DDP has a
RAID1 candidate. Do not silently retry without `raidLevel`; that can create a
RAID6 volume instead.

### Identifier, payload, and return expectations

- `pool_ref` identifies the target storage pool. Prefer `pool["id"]`, falling
  back to `pool["volumeGroupRef"]` only for older response shapes.
- `name` becomes the SANtricity volume name/label.
- Low-level Python resource calls send valid `size`, `sizeUnit`, and `raidLevel`
  values verbatim.
  Supplying exact bytes avoids SANtricity's native `gb` quirk: SANtricity 12.10
  interprets native `"gb"` as GiB.
- The client raises `TypeError` if the payload is not a mapping.
- The client raises `ValueError` for an undocumented `raidLevel` such as
  `"1"`. It does not silently reinterpret numeric shorthand as the server's
  default candidate.
- `client.volumes.create(payload)` uses the legacy `/volumes` endpoint.
  `client.pools.create_volume(...)` tries the pool-scoped endpoint and falls
  back for arrays returning 404 or 405.
- Return value: a dictionary for the created volume. Prefer `volumeRef` for
  subsequent operations.

### Exceptions

- `TypeError`: `payload` is not a mapping.
- `ValueError`: `raidLevel` is not one of the values documented by the 12.10
  OpenAPI schema.
- `RequestError`: the pool was invalid, the requested capacity or RAID level
  was rejected, or communication/API handling failed. HTTP status is available
  as `RequestError.status_code`; the response text is in
  `RequestError.details`.
- `UnexpectedResponseError`: a successful response was not valid JSON.

## 3. Delete a volume

Delete using the volume reference, not the name:

```python
result = client.volumes.delete(volume_ref)
print(result)  # Usually None for SANtricity 204/empty responses.
```

### Identifier, payload, and return expectations

- `volume_ref` is the `volumeRef` returned by create, list, or lookup.
- No request payload is sent.
- Return value: a response dictionary if SANtricity includes JSON, otherwise
  `None`. A successful empty response is still a successful deletion.
- Deleting a volume can also remove its mappings; avoid relying on the
  resulting mapping state if an explicit unmap audit trail is needed.

### Exceptions

- `RequestError`: deletion failed, the volume was not found, or the request
  could not be completed.
- A delete call returning `None` is not an error.

## 4. Map a volume to a host group

Resolve the host group by name, then map the volume:

```python
group = client.hosts.find_group("kvm-cluster-1")
if group is None:
    raise RuntimeError("Host group 'kvm-cluster-1' was not found")

mapping = client.mappings.map_volume(
    volume_ref,
    host_group="kvm-cluster-1",
)

mapping_id = mapping["id"]
print(mapping_id, mapping.get("lun"))
```

The helper resolves the group name itself, so the lookup above is only an
optional pre-check. Pass an explicit cluster reference to avoid name
resolution:

```python
mapping = client.mappings.map_volume(
    volume_ref,
    cluster_ref=group["clusterRef"],
    lun=10,
)
```

### Identifier, payload, and return expectations

- `volume_ref` is the volume's `volumeRef`.
- Exactly one target form is expected: `host`, `host_ref`, `host_group`, or
  `cluster_ref`.
- The generated native payload is:

  ```python
  {
      "mappableObjectId": volume_ref,
      "targetId": resolved_host_or_cluster_ref,
      # "lun": lun, only when provided
      # "perms": perms, only when provided
  }
  ```

- Return value: the created mapping dictionary. Use `mapping["id"]` to delete
  the mapping.
- Do not assume the returned `mapRef` is the endpoint identifier. On
  SANtricity 12.10, a host-group mapping's `mapRef` matched the target host
  group reference, while `id` was the mapping resource identifier.

### Exceptions

- `ResolutionError`: no target was supplied, target options were combined
  incorrectly, or the named host/group could not be resolved.
- `RequestError`: SANtricity rejected the LUN, permissions, volume, or target,
  or the request failed.

## 5. Unmap a volume

Delete the mapping resource using the mapping `id`, not the volume reference:

```python
result = client.mappings.delete(mapping["id"])
print(result)  # Usually None for a 204/empty response.
```

The former `map_ref` keyword remains accepted for compatibility:

```python
client.mappings.delete(map_ref=mapping["id"])
```

### Identifier, payload, and return expectations

- `mapping_id` is the mapping dictionary's `id`.
- No payload is sent.
- Return value: a response dictionary or `None` for an empty success response.
- Deleting a volume and deleting a mapping are separate operations.

### Exceptions

- `ValueError`: no mapping identifier was supplied, or both identifier forms
  were supplied.
- `RequestError`: the mapping does not exist or deletion failed.

## 6. Expand a volume

`client.volumes.expand(...)` takes the new **total capacity**, not an amount
to add:

```python
# Existing capacity: 10 GiB
# Resulting capacity: 20 GiB (adds 10 GiB, but requests total 20 GiB)
progress = client.volumes.expand(
    volume_ref,
    20,
    unit="gib",
)

print(progress)
```

The client converts the requested target capacity to bytes and sends:

```python
{
    "expansionSize": 20 * 1024**3,
    "sizeUnit": "bytes",
}
```

On SANtricity 12.10, the returned object contains fields such as
`percentComplete`, `timeToCompletion`, and `action`.

### Supported units

- SI: `kb`, `mb`, `gb`, `tb`, using powers of 1000.
- IEC: `kib`, `mib`, `gib`, `tib`, using powers of 1024.
- `bytes` and `b` specify an exact byte count.

The target may be smaller than or equal to the current capacity only if the
array accepts such a request; callers should read the current capacity first
and explicitly validate `target_bytes > int(volume["capacity"])`.

### Identifier, payload, and return expectations

- `volume_ref` is the volume's `volumeRef`.
- `expansion_size` is a **target total**, despite the API field name
  `expansionSize`.
- Return value: a dictionary describing operation progress; it is not the
  updated volume object. Read `client.volumes.get(volume_ref)` to inspect the
  resulting capacity.

### Exceptions

- `ValueError`: the unit is unsupported, the numeric value is invalid, or the
  conversion does not produce a whole byte.
- `RequestError`: SANtricity rejected the target capacity or could not start
  the expansion.

## Common error handling

```python
from santricity_client.exceptions import RequestError, ResolutionError

try:
    volume = client.volumes.get_volume_by_name("database")
    if volume is None:
        raise RuntimeError("Volume does not exist")

    client.volumes.expand(
        volume["volumeRef"],
        20,
        unit="gib",
    )
except ResolutionError as exc:
    print(f"Identifier could not be resolved: {exc}")
except RequestError as exc:
    print(f"SANtricity request failed ({exc.status_code}): {exc}")
```
