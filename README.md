# santricity-client

[![CI](https://github.com/scaleoutsean/santricity-client/actions/workflows/ci.yml/badge.svg)](https://github.com/scaleoutsean/santricity-client/actions/workflows/ci.yml)

A lightweight Python client library and CLI for managing NetApp E-Series SANtricity systems over the REST API.

The same package can be installed from a GitHub tag and used from Node.js. The Python source is loaded directly into Pyodide, so there is no wheel build step and no separate JavaScript repository to keep in sync.

The goal is to provide a consistent abstraction for the most frequently used storage-management actions while keeping the codebase easy to extend as new requirements emerge:

- Storage pools (list only)
- Volume
- Host(s)
- Volume mappings
- Snapshots and Linked Clones

Additional features can be added as required.

This makes `santricity-client` suitable for most Day 1+ needs and convenient use in automation pipelines and integrations.

## Features

- Configurable authentication strategies: Basic, JWT bearer token, and a pluggable SAML2 placeholder for future use.
- `requests`-based HTTP layer with retry-friendly hooks and centralized error translation.
- Modular resource surface area (pools, volumes, interfaces, hosts, snapshots, mappings, clones) to keep the client maintainable.
- Capability matrix with feature flags to smooth over SANtricity firmware differences and provide graceful fallbacks.
- Optional Typer-powered CLI for day-to-day listing and provisioning tasks.
- Type-hinted models and utility helpers intended to keep responses predictable across applications.
- Pytest test suite with `requests-mock` fixtures for offline validation.

## Quick Start

```bash
pip install -e .[dev]
```

```python
from santricity_client import SANtricityClient
from santricity_client.auth.basic import BasicAuth

client = SANtricityClient(
    base_url="https://array01.example.com:8443/devmgr/v2",
    auth_strategy=BasicAuth(username="admin", password="secret"),
    release_version="12.1",
    system_id="600A098000F63714000000005E79C17C",  # storage-system WWN (see below)
)

for pool in client.pools.list():
    label = pool.get("label", "<unnamed>")
    total_size = pool.get("totalRaidedSpace")
    used_space = pool.get("usedSpace")
    free_space = pool.get("freeSpace")
    print(label, total_size, used_space, free_space)
```

### Node.js with Pyodide

Install directly from the Git tag:

```bash
npm install github:scaleoutsean/santricity-client#0.3.5
```

Node.js 22 through 24 must be started with WebAssembly stack switching enabled. The library cannot enable this process flag itself and fails with a clear error when it is missing:

```bash
node --experimental-wasm-stack-switching app.mjs
```

The wrapper initializes Pyodide, installs `requests` and its dependencies with micropip, applies the urllib3 Emscripten empty-response-body workaround, and creates a Python client with Basic authentication:

```js
import { createClient } from "santricity-client";

const client = await createClient({
  baseUrl: "https://array01.example.com:8443/devmgr/v2",
  username: "admin",
  password: "secret",
  systemId: "600A098000F63714000000005E79C17C",
  releaseVersion: "12.1",
});

try {
  const pools = await client.call("pools.list");
  const volume = await client.call("volumes.get", ["02000000..."]);
  const custom = await client.request("GET", "/something-else");
  const mapped = await client.runPython(`
client.reports.mappings()
`);
  console.log({ pools, volume, custom, mapped });
} finally {
  await client.close();
}
```

`call(methodPath, args = [], kwargs = {})` follows dotted attributes on the Python client, so new Python resource methods do not need individual JavaScript wrappers. `request(method, path, options)` supports `params`, `json`, `data`,
`expectJson`, and `systemScope`. `runPython(source)` is an escape hatch whose scope contains `client`; the final expression is returned to JavaScript.

The package includes TypeScript declarations for the JavaScript wrapper.
Dynamic calls can provide an expected result type without changing the runtime:

```ts
type Volume = {
  id: string;
  volumeRef: string;
  name: string;
  capacity: string;
};

const volume = await client.call<Volume>("volumes.get", [volumeRef]);
```

The TypeScript declarations do not encode every dotted Python resource method;
the runtime API remains intentionally dynamic and accepts future methods
without a JavaScript release.

Set `verifySsl: false` only for arrays with no usable CA certificate. This sets `NODE_TLS_REJECT_UNAUTHORIZED=0`, which **disables certificate checks for every HTTPS request in the Node.js process**, including code outside this library. Certificate checks remain enabled by default.

Pyodide is pinned to `314.0.8`. Its runtime files and the wheels installed by micropip are downloaded on first use and cached under `node_modules`; they are not committed to this repository. Update the dependency pin deliberately when moving to a newer Pyodide runtime.

For resources not yet implemented in the library, use `client.request()` directly. The library handles authentication, system scoping, and error translation the same way the built-in resource methods do:

```python
# GET /storage-systems/<system_id>/something-else
data = client.request("GET", "/something-else")

# POST with a JSON body
result = client.request(
    "POST",
    "/something-else",
    json_payload={"key": "value"},
)

# Path outside the system scope (e.g. /devmgr/v2/storage-systems)
systems = client.request("GET", "/storage-systems", system_scope=False)
```

`system_scope=True` (the default) prepends `/storage-systems/<system_id>` to the path automatically. Set it to `False` for top-level SANtricity endpoints.

## Project Layout

- `src/santricity_client`: library code split into auth strategies, HTTP helpers, and resource modules.
- `tests`: pytest-based regression tests with `requests-mock`.

## Development

1. Create a virtual environment (`uv`, `venv`, or your preferred tool).
2. Install dependencies and dev tooling.
   ```bash
   pip install -e .[dev]
   ```
3. Run formatting and tests.
   ```bash
   ruff check .
   pytest
   ```

The pytest configuration limits discovery to `tests/`, so ad-hoc scripts such
as `test_cleanup.py` are not collected or executed. Unit tests must not depend
on a live array. For opt-in live checks, pass the simulator connection through
the environment rather than storing it in `pytest.ini`:

```bash
SANTRICITY_CONTROLLER=simulator2 \
SANTRICITY_PORT=8447 \
pytest tests/integration
```

Here `tests/integration` represents an opt-in live test suite; there is no live
suite in the repository yet. Use `SANTRICITY_USERNAME` and
`SANTRICITY_PASSWORD` in the environment for credentials as well. Keep `.env`
local; it is ignored by Git. A run can load it with `set -a; source .env;
set +a` before invoking pytest.

## Command-Line Interface

Install the optional CLI extra (automatically included with `[dev]`):

```bash
pip install -e .[cli]
```

### Storage-System Scoping

Every SANtricity v2 request must include the storage-system identifier (WWN) in the path: `/devmgr/v2/storage-systems/<wwn>/...`. Pass the WWN via the `system_id` argument (Python) or `--system-id` flag (CLI). If you omit it, the client auto-discovers the first entry from `/storage-systems`, but providing the explicit WWN avoids accidentally targeting the implicit "system 1" wildcard which has no practical consequence except that URLs look generic. It is advisable to both specify, and check, that the targeted system ID is correct.

Fetch the WWN once per session:

```bash
santricity system version \
    --base-url https://array01.example.com/devmgr/v2 \
    --username admin \
    --password secret
```

Or programmatically:

```python
system_info = client.system.release_summary()
print(system_info["version"], system_info.get("bundleDisplay"))
print(system_info.get("errors"))
```

### TLS Verification Options

- TLS verification is enabled by default and uses the host CA store.
- Pass `--no-verify` (or `SANTRICITY_VERIFY_SSL=0`) when you must talk to arrays that only expose self-signed certificates. The client now suppresses `urllib3` warning spam for that mode so output stays readable.
- Provide `--cert /path/to/ca-bundle.pem` (or set `SANTRICITY_CA_CERT`) to trust a custom CA bundle without disabling verification outright. The CLI validates the file exists and refuses to mix `--cert` with `--no-verify`.
- Any connection failure surfaces the root error raised by `requests`/`urllib3` (for example `CERTIFICATE_VERIFY_FAILED`) inside the CLI, making it easier to diagnose TLS issues quickly.

Use `--no-verify` to skip TLS verification for self-signed certificates.

Environment variables supported by the CLI:

- `SANTRICITY_VERIFY_SSL`: when set, the CLI will use this value as the default for `--verify/--no-verify`.
    - Common falsey values are accepted to disable verification: `0`, `false`, `no`, `off` (case-insensitive).
    - Any other value (or an absent variable) enables verification by default.
- `SANTRICITY_CA_CERT`: path to a PEM file to use as a custom CA bundle (equivalent to `--cert /path/to/ca-bundle.pem`).

Examples:

```sh
export SANTRICITY_VERIFY_SSL=0
export SANTRICITY_CA_CERT=/path/to/ca-bundle.pem
```

Notes:

- The CLI refuses to combine a custom CA bundle with disabled verification (for example `SANTRICITY_CA_CERT` with `SANTRICITY_VERIFY_SSL=0`).
- When verification is disabled the client suppresses `urllib3`'s `InsecureRequestWarning` for cleaner CLI output.

### CLI Examples

In addition to command-line flags, the CLI honors these environment variables for convenience:

```sh
$ export SANTRICITY_BASE_URL=https://controller_b:8443/devmgr/v2
$ export SANTRICITY_USERNAME=admin
$ export SANTRICITY_PASSWORD=secret
```

List pools:

```bash
santricity pools list \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --no-verify # skip TLS verification if needed
```

List snapshots (without certificate validation):

```bash
santricity snapshots list-images \ 
    --base-url https://array:8444/devmgr/v2 \
    --username admin --password secret --no-verify
```

Create a volume:

```bash
santricity volumes create \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --pool-id 0400 \
    --name demo \
    --size 10 \
    --size-unit gb \
    --require-unique-name

# Delete a volume
santricity volumes delete <volume-ref>

# Expand a volume to 50GB (new total size)
santricity volumes expand <volume-ref> 50 --unit gb

# Delete a mapping
santricity mappings delete <mapping-ref>

# Change RAID-based volume's segment size to 256 KiB (WARNING: creates a very long-running background job!)
santricity volumes modify <volume-ref> --segment-size 256
```

`volumes create` interprets `kb`/`mb`/`gb`/`tb` as SI units and
`kib`/`mib`/`gib`/`tib` as IEC units, converting them to exact bytes before
calling SANtricity. Low-level resource payloads and `--payload-file` payloads
are sent verbatim; note that SANtricity's native `gb` unit is binary GiB.

The CLI validates object name uniqueness (within the same category) by default.

Using from Python, expand a volume to a new total capacity of 100 GiB.

```python
client.volumes.expand(
    volume_ref="020000006D039EA0...", 
    expansion_size=100, 
    unit="gib"
)
```

SANtricity accepts bytes and other size units. This client accepts
`bytes|b|kb|mb|gb|tb|kib|mib|gib|tib` and converts to bytes in the volume
expansion payload:
- Decimal units (e.g., 10 gb -> 10 * 1000^3) (`mb`, `gb`, `tb`)
- Binary units (e.g., 10 gib -> 10 * 1024^3) (`mib`, `gib`, `tib`)

### Create host 

This client currently supports one initiator per host, which seems to be the norm anyway.

iSCSI hosts can be created with IQN and optionally client-side CHAP credentials:

```python
client.hosts.add_initiator(
    host_ref="...", 
    name="iqn.2010-01.com.example:...", 
    type="iscsi", 
    chap_secret="secret123"
)
```

NVMe/RoCE hosts can be defined (one port per host) like so:

```python
client.hosts.add_initiator(
    host_ref="...",
    name="nqn.2014-08.org.nvmexpress:uuid:...",
    type="nvmeof",
    label="my-nvme-initiator"
)
```

Once hosts are added, hosts groups can be formed without protocol-specific information.

FC WWNs might work, but FC is not actively tested.

### Power-user extras

You can include arbitrary key/value pairs in the API payload using the `--extras` flag. Provide comma-separated `k=v` pairs; values are coerced to booleans, numbers, or `None` when appropriate. Example:

```bash
santricity volumes create \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --pool-id 0400 \
    --name demo \
    --size 10 \
    --size-unit gb \
    --extras enableCache=True,someVar=1
```

Notes:
- Extras are merged into the generated payload and take precedence over named CLI options (power-user convenience).
- For complex or nested payloads prefer `--payload` (path to a JSON file) or using `--json` with programmatic clients.
 - If you supply size-related values via `--extras`, provide sizes in bytes (the CLI's `--size`/`--size-unit` helpers are not applied to extras).

Audit duplicate names at any time (although they *should* be rejected by SANtricity):

```bash
santricity volumes check-names \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret
```

The command exits with a non-zero status if duplicates are found, printing the conflicting names and their `volumeRef` identifiers for safe remediation.

List mappings:

```bash
santricity mappings list \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret
```

Use `--resolve` to resolve volume and storage pool names and show them instead of the long IDs.

Map a volume to a specific host (even if it belongs to a host group):

```bash
santricity mappings create \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --volume-ref 12345 \
    --host app-01
```

The command accepts exactly one of `--host`, `--host-ref`, `--host-group`, or `--cluster-ref`. Mapping directly to a host that resides inside a host group is valid - the host simply receives an individual LUN assignment - while mapping to the host group (`--host-group`/`--cluster-ref`) shares the volume across every host in that cluster.

Review host membership to decide which scope to target:

```bash
santricity hosts membership \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret
```

The helper lists each host alongside the `hostGroup` (if any) so operators can see whether a host already participates in a cluster before mapping new LUNs.

Inspect the controller software version reported by both the firmware bundle metadata and the legacy `symbolapi` endpoint:

```bash
santricity system version \
    --base-url https://array/devmgr/v2 \
    --username admin \
    --password secret
```

The command returns a JSON summary that includes the bundle display string (`11.90R2` in the sample output), management firmware build, and symbol API identifiers so you can feed the detected release back into automation without guessing.

### Report Examples

Use pre-filtered reports when you want stable, snake-cased output for external systems (Grafana, Prometheus exporters, CSI sidecars, and similar tooling).

List host-side interface report rows:

```bash
santricity reports interfaces \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --json
```

Filter interface report rows by controller and transport/protocol:

```bash
santricity reports interfaces \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --controller a \
    --protocol ethernet \
    --json
```

List controllers with embedded host-side interface details:

```bash
santricity reports controllers \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --protocol fibre \
    --json
```

List controllers only (without embedded interface payloads):

```bash
santricity reports controllers \
    --base-url https://array/devmgr/v2 \
    --system-id 600A098000F63714000000005E79C17C \
    --username admin \
    --password secret \
    --no-hostside-interfaces \
    --json
```

Programmatic usage is available through the same report facade:

```python
interface_rows = client.reports.interfaces(controller="all", protocol="iscsi")
controller_rows = client.reports.controllers(protocol="all", include_hostside_interfaces=True)
```

## Releasing

Note: this package *may* be published to PyPI, but that is unlikely because I think there isn't enough interest in this library to justify the burden of maintaining a PyPI package.

- Update `CHANGELOG.md` and bump the version in `pyproject.toml`.
- Build the package with `python -m build`.
- Publish to PyPI via `twine upload dist/*`.
