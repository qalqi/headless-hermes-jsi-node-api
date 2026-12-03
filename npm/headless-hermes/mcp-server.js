#!/usr/bin/env node
'use strict';
// headless-hermes MCP server (stdio JSON-RPC).
//
// Exposes five tools to any MCP client (Claude Code, Cursor, etc.):
//   hermes_run        Run a JS file (or -e snippet) on the bundled hermes, return stdout/stderr/exit.
//   napi_run          Load a .node addon + run a test script on napi-host, return stdout/stderr/exit.
//   napi_conformance  Return the shipped conformance catalog (155 functions, known differences, since-version).
//   build_info        Return the engine's provenance: hermes commit, bytecode, napi-host version, RN-line.
//   manifest_write    Create or update .headless/verify.json (the deterministic CI replay manifest).
//
// Zero external dependencies. Requires @qalqi/headless-hermes (the npm package) to be installed.
//
// Protocol: newline-delimited JSON-RPC 2.0 on stdin/stdout. The server speaks the MCP 2024-11-05 shape.
//
// Usage from an MCP client config:
//   "mcpServers": {
//     "headless-hermes": { "command": "npx", "args": ["@qalqi/headless-hermes", "mcp"] }
//   }
// Or directly:
//   node node_modules/@qalqi/headless-hermes/mcp-server.js

const fs = require('fs');
const path = require('path');
const { spawnSync, execSync } = require('child_process');

// ---------------------------------------------------------------------------
// Provenance + shipped data. Every helper degrades gracefully whether the server
// runs from the installed package, a repo checkout, or a CI build dir.
// ---------------------------------------------------------------------------
function hh() {
  // mcp-server.js lives at the package root (next to index.js), in both the installed
  // package and a repo checkout, so the main entry is the sibling index.js.
  try { return require(path.join(__dirname, 'index.js')); }
  catch { return require('../index.js'); }
}

// The shipped conformance catalog lives next to mcp-server.js in the MAIN package
// (npm/headless-hermes/conformance.json), not in the platform package. Check there first,
// then the platform pkg, then a repo-dev source. Normalize both the shipped shape (rows[]
// with {function,since,header,note}) and the node-api-symbols.json shape (functions[] with
// {name,since,header}) to a common row shape.
function conformance() {
  const candidates = [
    path.join(__dirname, 'conformance.json'),
    (() => { try { return path.join(hh().platformPackageDir(), 'conformance.json'); } catch { return null; } })(),
    path.join(__dirname, '..', '..', 'scripts', 'node-api-symbols.json'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    let d = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (Array.isArray(d.functions) && d.functions.length && typeof d.functions[0] === 'object') {
      d.rows = d.functions.map(f => ({ function: f.name, since: f.since, header: f.header, note: '' }));
    }
    d.functions = (d.rows ? d.rows.length : 0) || d.functions || 0;
    return d;
  }
  return { functions: 0, known_differences: [], rows: [], error: 'conformance data not found' };
}

// React Native line a Hermes commit corresponds to. Update when the mapping changes.
const RN_LINE = { '64d47e22': '0.8x', 'd41288df': '0.8x', '4ec71941': '0.8x' };

function buildInfo() {
  let info = {};
  try { info = hh().buildInfo ? hh().buildInfo() : {}; } catch (e) { info = {}; }
  let version = info.version || null;
  if (!version) {
    for (const p of [path.join(__dirname, 'package.json'), path.join(__dirname, '..', '..', 'npm', 'headless-hermes', 'package.json')]) {
      try { version = JSON.parse(fs.readFileSync(p, 'utf8')).version; break; } catch {}
    }
  }
  const hermes = info.hermes || {};
  let commit = (hermes.commit || '');
  // Repo-checkout fallback: read HERMES_COMMIT directly when the platform package isn't installed.
  if (!commit) {
    for (const p of [path.join(__dirname, '..', '..', 'HERMES_COMMIT')]) {
      try { commit = fs.readFileSync(p, 'utf8').trim().replace(/\s+/g, ''); break; } catch {}
    }
  }
  const bytecode = hermes.bytecodeVersion || null;
  return {
    version: version || 'unknown',
    hermes_commit: (commit || 'unknown').slice(0, 12),
    bytecode_version: bytecode,
    napi_version: 10,
    rn_line: RN_LINE[commit ? commit.slice(0, 8) : ''] || 'unknown',
  };
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'hermes_run',
    description: 'Run a JS file or -e snippet on the headless Hermes engine. Returns stdout, stderr, and exit code.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Path to the .js file to run (relative to cwd).' },
        eval: { type: 'string', description: 'JS source to evaluate inline (-e mode).' },
        addon: { type: 'string', description: 'Optional .node addon to load before the script.' },
      },
    },
  },
  {
    name: 'napi_run',
    description: 'Load a .node addon and run a test script on napi-host (Node-API on Hermes). Returns stdout, stderr, exit code.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'The .js test script to run.' },
        addon: { type: 'string', description: 'The .node addon file to load (exposed as a global).' },
        args: { type: 'array', items: { type: 'string' }, description: 'Script arguments (after -- in CLI).' },
      },
      required: ['script'],
    },
  },
  {
    name: 'napi_conformance',
    description: 'Return the Node-API 10 conformance catalog for this Hermes build: all 155 functions, which are known-different, and the N-API since-version of each.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'array', items: { type: 'string' }, description: 'Optional: return only these function names.' },
      },
    },
  },
  {
    name: 'build_info',
    description: 'Return the engine provenance: Hermes commit, bytecode version, N-API version, napi-host version, and the React Native line this commit corresponds to.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'manifest_write',
    description: 'Create or update .headless/verify.json (the deterministic CI replay manifest). Fields: engine (hermesCommit, bytecode, rnLine), tests (array of {script, addon, args, expected}), conformance (minNapiVersion).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Where to write the manifest (default: .headless/verify.json relative to cwd).' },
        manifest: {
          type: 'object',
          description: 'The manifest object to write. Must have a "tests" array.',
          required: ['tests'],
        },
      },
    },
  },
];

function handleTool(name, args) {
  // Resolve a host binary lazily and safely: env override first, then the installed
  // platform package (which may not be present in a repo checkout / CI build dir).
  const hostBin = (kind) => {
    const env = kind === 'hermes' ? process.env.HH_HERMES : process.env.HH_NAPI_HOST;
    if (env && fs.existsSync(env)) return env;
    try { return hh().bin(kind === 'hermes' ? 'hermes' : 'napi-host'); }
    catch (e) { throw new Error(`the ${kind} binary isn't available: ${e.message}`); }
  };
  switch (name) {
    case 'hermes_run': {
      let cmdArgs;
      if (args.file) {
        cmdArgs = [args.file];
      } else if (args.eval) {
        cmdArgs = ['-e', args.eval];
      } else {
        return { error: 'hermes_run: provide either file or eval' };
      }
      const r = spawnSync(hostBin('hermes'), cmdArgs, { encoding: 'utf8', timeout: 30000 });
      return {
        stdout: r.stdout || '',
        stderr: r.stderr || '',
        exitCode: r.status === null ? -1 : r.status,
      };
    }

    case 'napi_run': {
      const cmdArgs = [args.script];
      if (args.addon) cmdArgs.push(args.addon);
      if (args.args && args.args.length) {
        cmdArgs.push('--', ...args.args);
      }
      const r = spawnSync(hostBin('napi'), cmdArgs, { encoding: 'utf8', timeout: 60000, cwd: process.cwd() });
      return {
        stdout: r.stdout || '',
        stderr: r.stderr || '',
        exitCode: r.status === null ? -1 : r.status,
      };
    }

    case 'napi_conformance': {
      const data = conformance();
      let rows = data.rows || data.functions || [];
      if (Array.isArray(rows) && rows.length && typeof rows[0] === 'object') {
        // node-api-symbols.json shape: [{name, since, header}]
      } else {
        rows = [];
      }
      if (args.filter && Array.isArray(args.filter)) {
        rows = rows.filter(r => args.filter.includes(r.name || r.function));
      }
      return {
        napi_version: data.napi_version,
        hermes_commit: data.hermes_commit,
        napi_host_version: data.napi_host_version,
        functions: data.functions,
        known_differences: data.known_differences,
        rows,
      };
    }

    case 'build_info':
      return buildInfo();

    case 'manifest_write': {
      const out = args.path || path.join(process.cwd(), '.headless', 'verify.json');
      const dir = path.dirname(out);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(out, JSON.stringify(args.manifest, null, 2) + '\n');
      return { path: out, bytes: fs.statSync(out).size };
    }

    default:
      return { error: `unknown tool: ${name}` };
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 over stdio (newline-delimited)
// ---------------------------------------------------------------------------
const PROTOCOL_VERSION = '2024-11-05';

function respond(id, result, error) {
  const msg = { jsonrpc: '2.0', id };
  if (error) msg.error = error;
  else msg.result = result;
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleRequest(req) {
  const { id, method, params } = req;
  if (!method) return;

  switch (method) {
    case 'initialize':
      respond(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'headless-hermes', version: '0.2.1' },
      });
      break;

    case 'notifications/initialized':
      // No response for notifications.
      break;

    case 'tools/list':
      respond(id, { tools: TOOLS });
      break;

    case 'tools/call': {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      let result;
      try {
        result = handleTool(name, args);
      } catch (e) {
        result = { error: e.message || String(e) };
      }
      const isError = result && result.error;
      respond(id, {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !!isError,
      });
      break;
    }

    case 'ping':
      respond(id, {});
      break;

    default:
      respond(id, null, { code: -32601, message: `method not found: ${method}` });
  }
}

// Read stdin as newline-delimited JSON.
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let req;
    try { req = JSON.parse(line); } catch { continue; }
    handleRequest(req);
  }
});
process.stdin.on('end', () => process.exit(0));
