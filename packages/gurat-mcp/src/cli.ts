import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAgentSelection, resolveAgentTargets, type AgentId } from './agentTargets.ts';
import {
  clearCredentials,
  getCredentialsPath,
  loadCredentials,
  normalizeOrigin,
  runOAuthLoopbackLogin,
  saveCredentials,
} from './auth.ts';
import {
  formatPrintConfigs,
  inspectAgentConfig,
  installAgentConfigs,
  uninstallAgentConfigs,
  type InstallMode,
} from './configMergers.ts';
import { GuratRemoteMcpClient } from './remoteClient.ts';
import { createStdioMcpServer } from './stdioBridge.ts';

const DEFAULT_ORIGIN = 'https://gurat.pages.dev';

interface ParsedCliArgs {
  command: string;
  agentsRaw?: string;
  url: string;
  mode: InstallMode;
  customCommandRaw?: string;
  apiKey?: string;
  localFile?: string;
  dryRun: boolean;
  printConfig: boolean;
  json: boolean;
  help: boolean;
}

function splitCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let inToken = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += input[i + 1];
        i += 1;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (quote) {
    throw new Error('Unterminated quote in --command value.');
  }
  if (inToken) {
    tokens.push(current);
  }
  return tokens;
}

function parseCliArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): ParsedCliArgs {
  const out: ParsedCliArgs = {
    command: '',
    url: env.GURAT_MCP_URL?.trim() || DEFAULT_ORIGIN,
    mode: 'auto',
    dryRun: false,
    printConfig: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      out.help = true;
      continue;
    }
    if (arg === '--print-config') {
      out.printConfig = true;
      continue;
    }
    if (arg === '--dry-run') {
      out.dryRun = true;
      continue;
    }
    if (arg === '--json') {
      out.json = true;
      continue;
    }

    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      const flagName = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
      const readValue = (): string => {
        if (eqIdx >= 0) return arg.slice(eqIdx + 1);
        const next = argv[i + 1];
        if (next === undefined) {
          throw new Error(`Missing value for flag ${flagName}.`);
        }
        i += 1;
        return next;
      };

      switch (flagName) {
        case '--agents':
          out.agentsRaw = readValue();
          break;
        case '--url':
          out.url = readValue();
          break;
        case '--mode': {
          const val = readValue().trim().toLowerCase();
          if (val !== 'auto' && val !== 'http' && val !== 'stdio') {
            throw new Error(`Invalid --mode "${val}". Expected auto, http, or stdio.`);
          }
          out.mode = val;
          break;
        }
        case '--command':
          out.customCommandRaw = readValue();
          break;
        case '--api-key':
          out.apiKey = readValue();
          break;
        case '--local-file':
          out.localFile = readValue();
          break;
        default:
          throw new Error(`Unknown flag "${flagName}". Run with --help for usage.`);
      }
      continue;
    }

    if (!out.command) {
      out.command = arg.trim().toLowerCase();
      continue;
    }

    throw new Error(`Unexpected argument "${arg}". Run with --help for usage.`);
  }

  return out;
}

function getHelpText(): string {
  return [
    'Gurat MCP CLI',
    '',
    'Usage:',
    '  gurat-mcp <command> [options]',
    '  node packages/gurat-mcp/dist/cli.mjs <command> [options]',
    '',
    'Commands:',
    '  install      Configure Gurat MCP across global AI agent configs',
    '  uninstall    Remove only the gurat entry from global AI agent configs',
    '  login        Authenticate via OAuth 2.1 PKCE browser loopback (or --api-key)',
    '  logout       Clear stored Gurat MCP credentials',
    '  serve        Run a local stdio MCP server (remote proxy or --local-file)',
    '  status       Show credential state and detected agent installations',
    '  doctor       Validate runtime, config files, auth, and remote connectivity',
    '',
    'Options:',
    '  --agents <list>      Target agents: all or comma-separated (claude,codex,antigravity,opencode,droid)',
    '  --url <origin>       Gurat origin URL (default: https://gurat.pages.dev)',
    '  --mode <mode>        Install mode: auto, http, or stdio (default: auto)',
    '  --command <cmd>      Custom stdio command override for agent configs',
    '  --api-key <key>      Personal API key (grt_pat_...) for auth or config headers',
    '  --local-file <path>  Serve a local .gurat project file offline via stdio',
    '  --dry-run            Compute planned config edits without writing disk',
    '  --print-config       Print copy-pasteable JSON/TOML snippets for common editors',
    '  --json               Emit machine-readable JSON output',
    '  -h, --help           Show this help text',
    '',
    'Notes:',
    '  In auto mode, Remote Streamable HTTP (<origin>/api/mcp) is preferred.',
    '  In stdio mode, configs point to this local CLI script via node.',
    '  Existing config files are backed up to <file>.bak before modification.',
    '',
  ].join('\n');
}

function writeOut(text: string): void {
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
}

function writeErr(text: string): void {
  process.stderr.write(text.endsWith('\n') ? text : `${text}\n`);
}

function openBrowserBestEffort(url: string): void {
  let cmd: string;
  let args: string[];
  if (process.platform === 'win32') {
    cmd = 'rundll32';
    args = ['url.dll,FileProtocolHandler', url];
  } else if (process.platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }
  try {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {
      // Auth URL is already printed to stderr as fallback.
    });
    child.unref();
  } catch {
    // Ignore spawn errors; user can open the printed URL manually.
  }
}

async function readOptionalConfig(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function gatherAgentStatuses(agentIds: readonly AgentId[]): Promise<
  Array<{
    agentId: AgentId;
    displayName: string;
    configPath: string;
    exists: boolean;
    valid: boolean;
    installed: boolean;
    error?: string;
  }>
> {
  const targets = resolveAgentTargets();
  const list: Array<{
    agentId: AgentId;
    displayName: string;
    configPath: string;
    exists: boolean;
    valid: boolean;
    installed: boolean;
    error?: string;
  }> = [];

  for (const agentId of agentIds) {
    const target = targets[agentId];
    let raw: string | null;
    try {
      raw = await readOptionalConfig(target.configPath);
    } catch (err) {
      list.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        exists: true,
        valid: false,
        installed: false,
        error: err instanceof Error ? err.message : 'Unable to read config file.',
      });
      continue;
    }
    if (raw === null) {
      list.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        exists: false,
        valid: true,
        installed: false,
      });
      continue;
    }
    const inspected = inspectAgentConfig(raw, agentId);
    if (!inspected.ok) {
      list.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        exists: true,
        valid: false,
        installed: false,
        error: inspected.error,
      });
      continue;
    }
    list.push({
      agentId,
      displayName: target.displayName,
      configPath: target.configPath,
      exists: true,
      valid: true,
      installed: inspected.hasGurat,
    });
  }

  return list;
}

function getCliScriptPath(): string {
  return resolve(fileURLToPath(import.meta.url));
}

async function runCli(argv: string[]): Promise<number> {
  const args = parseCliArgs(argv);
  const cliScriptPath = getCliScriptPath();

  if (args.help || (!args.command && !args.printConfig)) {
    writeOut(getHelpText());
    return 0;
  }

  const origin = normalizeOrigin(args.url);
  const customCommand = args.customCommandRaw ? splitCommandLine(args.customCommandRaw) : undefined;

  if (args.printConfig) {
    writeOut(
      formatPrintConfigs({
        origin,
        mode: args.mode,
        cliScriptPath,
        customCommand,
        apiKey: args.apiKey,
      }),
    );
    return 0;
  }

  switch (args.command) {
    case 'help':
      writeOut(getHelpText());
      return 0;

    case 'install': {
      const agents = parseAgentSelection(args.agentsRaw);
      const res = await installAgentConfigs({
        agents,
        origin,
        mode: args.mode,
        cliScriptPath,
        customCommand,
        apiKey: args.apiKey,
        dryRun: args.dryRun,
      });

      if (args.json) {
        writeOut(JSON.stringify(res, null, 2));
      } else {
        const heading = res.dryRun
          ? `Dry run for Gurat MCP (${origin}, mode: ${args.mode})`
          : `Installed Gurat MCP (${origin}, mode: ${args.mode})`;
        writeOut(heading);
        for (const item of res.results) {
          if (item.status === 'error') {
            writeOut(`  [error] ${item.displayName}: ${item.configPath} (${item.error})`);
          } else if (item.status === 'planned') {
            writeOut(`  [plan]  ${item.displayName}: ${item.configPath} (${item.modeUsed})`);
          } else {
            const bakNote = item.backupPath ? ` [backup: ${item.backupPath}]` : '';
            writeOut(`  [ok]    ${item.displayName}: ${item.configPath} (${item.modeUsed})${bakNote}`);
          }
        }
      }
      return res.ok ? 0 : 1;
    }

    case 'uninstall': {
      const agents = parseAgentSelection(args.agentsRaw);
      const res = await uninstallAgentConfigs({
        agents,
        dryRun: args.dryRun,
      });

      if (args.json) {
        writeOut(JSON.stringify(res, null, 2));
      } else {
        writeOut(res.dryRun ? 'Dry run uninstall for Gurat MCP' : 'Uninstalled Gurat MCP');
        for (const item of res.results) {
          if (item.status === 'error') {
            writeOut(`  [error]     ${item.displayName}: ${item.configPath} (${item.error})`);
          } else if (item.status === 'unchanged') {
            writeOut(`  [unchanged] ${item.displayName}: ${item.configPath}`);
          } else if (item.status === 'planned') {
            writeOut(`  [plan]      ${item.displayName}: ${item.configPath}`);
          } else {
            const bakNote = item.backupPath ? ` [backup: ${item.backupPath}]` : '';
            writeOut(`  [removed]   ${item.displayName}: ${item.configPath}${bakNote}`);
          }
        }
      }
      return res.ok ? 0 : 1;
    }

    case 'login': {
      if (args.apiKey?.trim()) {
        const savedPath = await saveCredentials({
          origin,
          authKind: 'api_key',
          accessToken: args.apiKey.trim(),
          savedAt: Math.floor(Date.now() / 1000),
        });
        if (args.json) {
          writeOut(JSON.stringify({ ok: true, origin, authKind: 'api_key', credentialsPath: savedPath }));
        } else {
          writeOut(`Saved Personal API Key for ${origin} at ${savedPath}.`);
        }
        return 0;
      }

      const creds = await runOAuthLoopbackLogin(origin, {
        openBrowser: (authUrl) => {
          writeErr(`Open this URL in your browser to sign in to Gurat:\n  ${authUrl}`);
          openBrowserBestEffort(authUrl);
        },
      });
      const credsPath = getCredentialsPath();
      if (args.json) {
        writeOut(
          JSON.stringify({
            ok: true,
            origin: creds.origin,
            authKind: creds.authKind,
            scopes: creds.scopes ?? [],
            expiresAt: creds.expiresAt ?? null,
            credentialsPath: credsPath,
          }),
        );
      } else {
        writeOut(`Signed in to ${creds.origin}. Credentials stored at ${credsPath}.`);
      }
      return 0;
    }

    case 'logout': {
      await clearCredentials();
      const credsPath = getCredentialsPath();
      if (args.json) {
        writeOut(JSON.stringify({ ok: true, credentialsPath: credsPath }));
      } else {
        writeOut(`Cleared Gurat MCP credentials at ${credsPath}.`);
      }
      return 0;
    }

    case 'serve': {
      if (args.localFile) {
        const localFilePath = resolve(args.localFile);
        const server = createStdioMcpServer({
          localFilePath,
          stdin: process.stdin,
          stdout: process.stdout,
          stderr: process.stderr,
        });
        await server.start();
        return 0;
      }

      const apiKey = args.apiKey?.trim() || process.env.GURAT_API_KEY?.trim() || undefined;
      const client = new GuratRemoteMcpClient({
        origin,
        apiKey,
      });
      const server = createStdioMcpServer({
        client,
        stdin: process.stdin,
        stdout: process.stdout,
        stderr: process.stderr,
      });
      await server.start();
      return 0;
    }

    case 'status': {
      const agents = parseAgentSelection(args.agentsRaw);
      const creds = await loadCredentials(origin);
      const credsPath = getCredentialsPath();
      const agentStatuses = await gatherAgentStatuses(agents);
      const nowSec = Math.floor(Date.now() / 1000);
      const expired = creds?.expiresAt !== undefined ? creds.expiresAt <= nowSec : false;

      const summary = {
        origin,
        credentials: {
          path: credsPath,
          authenticated: Boolean(creds),
          authKind: creds?.authKind ?? null,
          expired,
          expiresAt: creds?.expiresAt ?? null,
          scopes: creds?.scopes ?? [],
        },
        agents: agentStatuses,
      };

      if (args.json) {
        writeOut(JSON.stringify(summary, null, 2));
      } else {
        writeOut(`Gurat MCP Status (${origin})`);
        if (creds) {
          const expiryNote = expired ? ' (access token expired; refresh available on next request)' : '';
          writeOut(`  Auth:   ${creds.authKind}${expiryNote} [${credsPath}]`);
        } else {
          writeOut(`  Auth:   not signed in [${credsPath}]`);
        }
        writeOut('  Agents:');
        for (const item of agentStatuses) {
          const state = !item.valid
            ? `error (${item.error})`
            : item.installed
              ? 'installed'
              : item.exists
                ? 'not configured'
                : 'missing file';
          writeOut(`    - ${item.displayName}: ${state} (${item.configPath})`);
        }
      }
      return 0;
    }

    case 'doctor': {
      const agents = parseAgentSelection(args.agentsRaw);
      const creds = await loadCredentials(origin);
      const apiKey = args.apiKey?.trim() || process.env.GURAT_API_KEY?.trim() || undefined;
      const agentStatuses = await gatherAgentStatuses(agents);
      const cliExists = existsSync(cliScriptPath);

      let metadataOk = false;
      let metadataError: string | undefined;
      try {
        const res = await fetch(`${origin}/.well-known/oauth-protected-resource`, {
          headers: { Accept: 'application/json' },
        });
        metadataOk = res.ok;
        if (!res.ok) {
          metadataError = `HTTP ${res.status}`;
        }
      } catch (err) {
        metadataError = err instanceof Error ? err.message : 'network error';
      }

      let pingResult: { checked: boolean; ok: boolean; status: number; error?: string } = {
        checked: false,
        ok: false,
        status: 0,
      };
      if (apiKey || creds) {
        const client = new GuratRemoteMcpClient({ origin, apiKey, credentials: creds });
        const ping = await client.ping();
        pingResult = { checked: true, ...ping };
      }

      const invalidConfigs = agentStatuses.filter((a) => !a.valid);
      const ok =
        cliExists &&
        invalidConfigs.length === 0 &&
        metadataOk &&
        (!pingResult.checked || pingResult.ok);

      const report = {
        ok,
        nodeVersion: process.version,
        cliScriptPath,
        cliExists,
        origin,
        metadata: { ok: metadataOk, ...(metadataError ? { error: metadataError } : {}) },
        auth: {
          hasCredentials: Boolean(creds),
          hasApiKey: Boolean(apiKey),
          authKind: creds?.authKind ?? (apiKey ? 'api_key' : null),
        },
        ping: pingResult,
        agents: agentStatuses,
      };

      if (args.json) {
        writeOut(JSON.stringify(report, null, 2));
      } else {
        writeOut(`Gurat MCP Doctor (${origin})`);
        writeOut(`  [${cliExists ? 'ok' : 'error'}] CLI script: ${cliScriptPath}`);
        writeOut(`  [ok] Node runtime: ${process.version}`);
        writeOut(
          `  [${metadataOk ? 'ok' : 'error'}] OAuth metadata: ${origin}/.well-known/oauth-protected-resource${metadataError ? ` (${metadataError})` : ''}`,
        );
        if (pingResult.checked) {
          writeOut(
            `  [${pingResult.ok ? 'ok' : 'error'}] MCP ping: ${pingResult.ok ? `HTTP ${pingResult.status}` : pingResult.error}`,
          );
        } else {
          writeOut('  [info] MCP ping skipped (no stored credentials or --api-key).');
        }
        for (const item of agentStatuses) {
          if (!item.valid) {
            writeOut(`  [error] ${item.displayName}: ${item.error}`);
          } else {
            writeOut(
              `  [ok]    ${item.displayName}: ${item.installed ? 'configured' : 'not configured'} (${item.configPath})`,
            );
          }
        }
      }
      return ok ? 0 : 1;
    }

    default:
      throw new Error(`Unknown command "${args.command}". Run with --help for usage.`);
  }
}

export function isCliMain(argv1: string | undefined, metaUrl: string): boolean {
  if (typeof argv1 !== 'string' || argv1.length === 0) {
    return false;
  }
  const entryPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(entryPath);
  } catch {
    return resolve(argv1) === resolve(entryPath);
  }
}

if (isCliMain(process.argv[1], import.meta.url)) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) {
        process.exit(code);
      }
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Unexpected CLI error.';
      writeErr(`Error: ${message}`);
      process.exit(1);
    });
}
