import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createClient } from "../js/index.js";

const clients = [];

after(async () => {
  await Promise.all(clients.map((client) => client.close()));
});

test("constructs a client with the Python package mounted", async () => {
  const client = await createClient({
    baseUrl: "https://array.example/devmgr/v2",
    username: "admin",
    password: "secret",
    systemId: "demo",
  });
  clients.push(client);

  assert.equal(
    await client.runPython("client.config.base_url"),
    "https://array.example/devmgr/v2",
  );
  assert.deepEqual(await client.call("config.resolved_headers"), {
    Accept: "application/json",
    "Content-Type": "application/json",
  });
  assert.equal(
    await client.runPython(
      "import urllib3.contrib.emscripten.fetch as fetch\n" +
        "fetch._santricity_buffer_empty_bodies",
    ),
    true,
  );
});

test("runPython supports statements followed by an expression", async () => {
  const client = await createClient({
    baseUrl: "https://array.example/devmgr/v2",
    username: "admin",
    password: "secret",
    systemId: "demo",
  });
  clients.push(client);

  const result = await client.runPython(`
value = {"system_id": client.config.system_id}
value
`);
  assert.deepEqual(result, { system_id: "demo" });
});

test("runPython executes snippets with async request support", async () => {
  const client = await createClient({
    baseUrl: "https://array.example/devmgr/v2",
    username: "admin",
    password: "secret",
    systemId: "demo",
  });
  clients.push(client);

  assert.equal(
    await client.runPython(`
async def probe():
    return client.config.system_id
await probe()
`),
    "demo",
  );
});

test("updated Python unit conversion and volume validation are available", async () => {
  const client = await createClient({
    baseUrl: "https://array.example/devmgr/v2",
    username: "admin",
    password: "secret",
    systemId: "demo",
  });
  clients.push(client);

  assert.equal(
    await client.runPython(`
from santricity_client.units import size_to_bytes
size_to_bytes("1.5", "gib")
`),
    1610612736,
  );

  await assert.rejects(
    client.call("volumes.create", [
      {
        poolId: "pool1",
        name: "invalid-raid-token",
        size: String(1024 ** 3),
        sizeUnit: "bytes",
        raidLevel: "1",
      },
    ]),
    /Use 'raid1', not '1'/,
  );
});

test("verifySsl false disables Node certificate checks process-wide", async () => {
  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  const client = await createClient({
    baseUrl: "https://array.example/devmgr/v2",
    username: "admin",
    password: "secret",
    systemId: "demo",
    verifySsl: false,
  });
  clients.push(client);

  assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, "0");
  if (previous === undefined) {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  } else {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
  }
});

test("Node 22 through 24 reject startup without the WASM flag", (t) => {
  const major = Number.parseInt(process.versions.node.split(".")[0], 10);
  if (major < 22 || major > 24) {
    t.skip(`Node ${major} does not require the flag`);
  }

  const entry = fileURLToPath(new URL("../js/index.js", import.meta.url));
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `import(${JSON.stringify(entry)})`], {
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /requires --experimental-wasm-stack-switching/);
});
