import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "pyodide";

const STACK_SWITCHING_FLAG = "--experimental-wasm-stack-switching";
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pythonRoot = path.join(packageRoot, "src");

let runtimePromise;

function requireStackSwitching() {
  const major = Number.parseInt(process.versions.node.split(".")[0], 10);
  if (major < 22 || major > 24) return;

  const nodeOptions = process.env.NODE_OPTIONS ?? "";
  const enabled =
    process.execArgv.some(
      (argument) =>
        argument === STACK_SWITCHING_FLAG ||
        argument.startsWith(`${STACK_SWITCHING_FLAG}=`),
    ) ||
    new RegExp(`(^|\\s)${STACK_SWITCHING_FLAG}(?=\\s|=|$)`).test(nodeOptions);

  if (!enabled) {
    throw new Error(
      `Node.js ${process.versions.node} requires ${STACK_SWITCHING_FLAG} for ` +
        "the SANtricity Pyodide client. Start Node.js with that flag, for example: " +
        `node ${STACK_SWITCHING_FLAG} app.js`,
    );
  }
}

requireStackSwitching();

function convertResult(result) {
  if (!result || typeof result.toJs !== "function") return result;

  try {
    return result.toJs({ dict_converter: Object.fromEntries });
  } finally {
    result.destroy();
  }
}

async function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = initializeRuntime();
  }
  return runtimePromise;
}

async function initializeRuntime() {
  const packageCacheDir = path.join(
    packageRoot,
    "node_modules",
    ".cache",
    "santricity-client",
  );
  await mkdir(packageCacheDir, { recursive: true });

  const pyodide = await loadPyodide({ packageCacheDir });
  await pyodide.loadPackage("micropip");
  pyodide.mountNodeFS("/santricity_src", pythonRoot);

  await pyodide.runPythonAsync(`
import ast
import json
import micropip
import sys

await micropip.install("requests")

if "/santricity_src" not in sys.path:
    sys.path.insert(0, "/santricity_src")

import urllib3.contrib.emscripten.fetch as em_fetch
from santricity_client import SANtricityClient
from santricity_client.auth.basic import BasicAuth

if not getattr(em_fetch, "_santricity_buffer_empty_bodies", False):
    _santricity_send_jspi_request = em_fetch.send_jspi_request

    def _santricity_buffered_send_jspi_request(request, streaming):
        return _santricity_send_jspi_request(request, False)

    em_fetch.send_jspi_request = _santricity_buffered_send_jspi_request
    em_fetch._santricity_buffer_empty_bodies = True

_santricity_clients = {}

def _santricity_create_client(key, options_json):
    options = json.loads(options_json)
    client = SANtricityClient(
        base_url=options["baseUrl"],
        auth_strategy=BasicAuth(
            username=options["username"],
            password=options["password"],
        ),
        verify_ssl=options.get("verifySsl", True),
        timeout=options.get("timeout", 30.0),
        default_headers=options.get("defaultHeaders"),
        query_defaults=options.get("queryDefaults"),
        release_version=options.get("releaseVersion"),
        system_id=options.get("systemId"),
    )
    _santricity_clients[key] = client

def _santricity_call(key, method_path, args_json, kwargs_json):
    target = _santricity_clients[key]
    for part in method_path.split("."):
        target = getattr(target, part)
    args = json.loads(args_json)
    kwargs = json.loads(kwargs_json)
    return target(*args, **kwargs)

async def _santricity_run_python(key, source):
    tree = ast.parse(source, filename="<santricity-client>", mode="exec")
    namespace = {"client": _santricity_clients[key]}
    result_name = "__santricity_result"

    if tree.body and isinstance(tree.body[-1], ast.Expr):
        tree.body[-1] = ast.Assign(
            targets=[ast.Name(id=result_name, ctx=ast.Store())],
            value=tree.body[-1].value,
        )
        ast.fix_missing_locations(tree)

    code = compile(
        tree,
        "<santricity-client>",
        "exec",
        flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT,
    )
    coroutine = eval(code, namespace)
    if coroutine is not None:
        await coroutine
    return namespace.get(result_name)

def _santricity_close_client(key):
    client = _santricity_clients.pop(key, None)
    if client is not None:
        client.close()
`);

  return pyodide;
}

function requiredOption(options, name) {
  const value = options[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function jsonArguments(value, name) {
  try {
    return JSON.stringify(value);
  } catch (error) {
    throw new TypeError(`${name} must contain only JSON-serializable values`, {
      cause: error,
    });
  }
}

class Client {
  #key;
  #closed = false;

  constructor(key) {
    this.#key = key;
  }

  async call(methodPath, args = [], kwargs = {}) {
    this.#ensureOpen();
    if (typeof methodPath !== "string" || methodPath.trim() === "") {
      throw new TypeError("methodPath must be a non-empty string");
    }
    if (!Array.isArray(args)) {
      throw new TypeError("args must be an array");
    }
    if (kwargs === null || Array.isArray(kwargs) || typeof kwargs !== "object") {
      throw new TypeError("kwargs must be an object");
    }

    const pyodide = await getRuntime();
    const argsJson = jsonArguments(args, "args");
    const kwargsJson = jsonArguments(kwargs, "kwargs");
    return convertResult(
      await pyodide.runPythonAsync(
        `_santricity_call(${JSON.stringify(this.#key)}, ` +
          `${JSON.stringify(methodPath)}, ${JSON.stringify(argsJson)}, ` +
          `${JSON.stringify(kwargsJson)})`,
      ),
    );
  }

  invoke(methodPath, args = [], kwargs = {}) {
    return this.call(methodPath, args, kwargs);
  }

  request(method, endpoint, options = {}) {
    const {
      params,
      json,
      data,
      expectJson = true,
      systemScope = true,
    } = options;
    return this.call("request", [method, endpoint], {
      params,
      json_payload: json,
      data_payload: data,
      expect_json: expectJson,
      system_scope: systemScope,
    });
  }

  async runPython(source) {
    this.#ensureOpen();
    if (typeof source !== "string" || source.trim() === "") {
      throw new TypeError("source must be a non-empty string");
    }

    const pyodide = await getRuntime();
    return convertResult(
      await pyodide.runPythonAsync(
        `_santricity_run_python(${JSON.stringify(this.#key)}, ` +
          `${JSON.stringify(source)})`,
      ),
    );
  }

  async close() {
    if (this.#closed) return;

    const pyodide = await getRuntime();
    const close = pyodide.globals.get("_santricity_close_client");
    try {
      close(this.#key);
      this.#closed = true;
    } finally {
      close.destroy();
    }
  }

  #ensureOpen() {
    if (this.#closed) {
      throw new Error("SANtricity client is closed");
    }
  }
}

export async function createClient(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }

  const normalized = {
    baseUrl: requiredOption(options, "baseUrl"),
    username: requiredOption(options, "username"),
    password: requiredOption(options, "password"),
    verifySsl: options.verifySsl !== false,
    timeout: options.timeout,
    defaultHeaders: options.defaultHeaders,
    queryDefaults: options.queryDefaults,
    releaseVersion: options.releaseVersion,
    systemId: options.systemId,
  };

  if (!normalized.verifySsl) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  }

  const pyodide = await getRuntime();
  const key = randomUUID();
  const create = pyodide.globals.get("_santricity_create_client");
  try {
    create(key, jsonArguments(normalized, "options"));
  } finally {
    create.destroy();
  }
  return new Client(key);
}
