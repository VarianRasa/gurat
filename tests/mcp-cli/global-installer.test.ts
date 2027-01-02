// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALL_AGENT_IDS,
  parseAgentSelection,
  resolveAgentTargets,
  type AgentId,
} from '../../packages/gurat-mcp/src/agentTargets.ts';
import { isCliMain } from '../../packages/gurat-mcp/src/cli.ts';
import {
  buildAgentMcpEntry,
  formatPrintConfigs,
  installAgentConfigs,
  mergeCodexTomlConfig,
  mergeJsonMcpConfig,
  removeCodexTomlConfig,
  removeJsonMcpConfig,
  resolveTargetFileMode,
  uninstallAgentConfigs,
} from '../../packages/gurat-mcp/src/configMergers.ts';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, '..', '..');
const CLI_DIST_PATH = resolve(REPO_ROOT, 'packages', 'gurat-mcp', 'dist', 'cli.mjs');
const EM_DASH = '\u2014';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeFixture(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content, 'utf8');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('resolveAgentTargets', () => {
  it('resolves exact config paths for all 5 agents on POSIX and Windows', () => {
    const posix = resolveAgentTargets({
      homeDir: '/home/artist',
      platform: 'linux',
      env: {},
    });
    expect(ALL_AGENT_IDS).toEqual(['claude', 'codex', 'antigravity', 'opencode', 'droid']);
    expect(posix.claude.configPath).toBe(join('/home/artist', '.claude.json'));
    expect(posix.codex.configPath).toBe(join('/home/artist', '.codex', 'config.toml'));
    expect(posix.antigravity.configPath).toBe(
      join('/home/artist', '.gemini', 'antigravity', 'mcp_config.json'),
    );
    expect(posix.opencode.configPath).toBe(
      join('/home/artist', '.config', 'opencode', 'opencode.json'),
    );
    expect(posix.droid.configPath).toBe(join('/home/artist', '.factory', 'mcp.json'));

    const win = resolveAgentTargets({
      homeDir: 'C:\\Users\\artist',
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\artist\\AppData\\Roaming' },
    });
    expect(win.opencode.configPath).toBe(
      join('C:\\Users\\artist\\AppData\\Roaming', 'opencode', 'opencode.json'),
    );
  });

  it('parses agent lists and rejects unknown agents', () => {
    expect(parseAgentSelection(undefined)).toEqual(ALL_AGENT_IDS);
    expect(parseAgentSelection('all')).toEqual(ALL_AGENT_IDS);
    expect(parseAgentSelection('claude, Codex, droid, claude')).toEqual([
      'claude',
      'codex',
      'droid',
    ]);
    expect(() => parseAgentSelection('claude,unknown-agent')).toThrow(/unknown/i);
  });
});

describe('non-destructive JSON and TOML mergers', () => {
  it('preserves unrelated keys and servers across JSON merge and uninstall', () => {
    const existing = JSON.stringify(
      {
        theme: 'dark',
        mcpServers: {
          filesystem: { command: 'node', args: ['/tmp/fs.js'] },
          github: { type: 'http', url: 'https://api.github.test/mcp' },
        },
      },
      null,
      2,
    );

    const entry = buildAgentMcpEntry('claude', {
      origin: 'https://gurat.pages.dev',
      mode: 'auto',
      cliScriptPath: CLI_DIST_PATH,
    });
    const merged = mergeJsonMcpConfig(existing, 'claude', entry);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;

    const afterMerge = JSON.parse(merged.nextText) as Record<string, any>;
    expect(afterMerge.theme).toBe('dark');
    expect(afterMerge.mcpServers.filesystem).toEqual({ command: 'node', args: ['/tmp/fs.js'] });
    expect(afterMerge.mcpServers.github).toEqual({
      type: 'http',
      url: 'https://api.github.test/mcp',
    });
    expect(afterMerge.mcpServers.gurat).toEqual({
      type: 'http',
      url: 'https://gurat.pages.dev/api/mcp',
    });

    const removed = removeJsonMcpConfig(merged.nextText, 'claude');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.removed).toBe(true);

    const afterRemove = JSON.parse(removed.nextText) as Record<string, any>;
    expect(afterRemove.theme).toBe('dark');
    expect(afterRemove.mcpServers.filesystem).toBeDefined();
    expect(afterRemove.mcpServers.github).toBeDefined();
    expect(afterRemove.mcpServers.gurat).toBeUndefined();
  });

  it('uses "mcp" container for opencode and rejects malformed JSON', () => {
    const entry = buildAgentMcpEntry('opencode', {
      origin: 'https://gurat.pages.dev',
      mode: 'auto',
      cliScriptPath: CLI_DIST_PATH,
    });
    const merged = mergeJsonMcpConfig(
      JSON.stringify({
        $schema: 'https://opencode.ai/config.json',
        mcp: { other: { type: 'remote', url: 'https://other.test/mcp', enabled: true } },
      }),
      'opencode',
      entry,
    );
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      const parsed = JSON.parse(merged.nextText) as Record<string, any>;
      expect(parsed.mcp.other.url).toBe('https://other.test/mcp');
      expect(parsed.mcp.gurat).toEqual({
        type: 'remote',
        url: 'https://gurat.pages.dev/api/mcp',
        enabled: true,
      });
    }

    expect(mergeJsonMcpConfig('{ broken', 'claude', entry).ok).toBe(false);
    expect(mergeJsonMcpConfig('[1, 2, 3]', 'antigravity', entry).ok).toBe(false);
    expect(mergeJsonMcpConfig('{"mcpServers": "oops"}', 'droid', entry).ok).toBe(false);
    expect(removeJsonMcpConfig('{ broken', 'opencode').ok).toBe(false);
  });

  it('preserves unrelated TOML tables, comments, multiline values, and gurat_other while merging/removing gurat', () => {
    const raw = [
      '# Top-level user comment',
      'model = "o4-mini"',
      '',
      '[mcp_servers.context7]',
      'command = "node"',
      'args = [',
      '  "/opt/context7/index.js",',
      '  "--stdio",',
      ']',
      '',
      '[mcp_servers.gurat_other]',
      'url = "https://other-gurat.example/mcp"',
      '',
      '# Existing gurat config to replace',
      '[mcp_servers.gurat]',
      'url = "https://old.example/api/mcp"',
      '',
      '[mcp_servers.gurat.http_headers]',
      'Authorization = "Bearer old_token"',
      '',
      '# Keep this profile comment and table',
      '[profiles.fast]',
      'notes = """',
      '[mcp_servers.gurat]',
      'not a real header',
      '"""',
      '',
    ].join('\n');

    const merged = mergeCodexTomlConfig(raw, {
      origin: 'https://gurat.pages.dev',
      mode: 'http',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;

    expect(merged.nextText).toContain('# Top-level user comment');
    expect(merged.nextText).toContain('model = "o4-mini"');
    expect(merged.nextText).toContain('[mcp_servers.context7]');
    expect(merged.nextText).toContain('"/opt/context7/index.js",');
    expect(merged.nextText).toContain('[mcp_servers.gurat_other]');
    expect(merged.nextText).toContain('https://other-gurat.example/mcp');
    expect(merged.nextText).toContain('# Keep this profile comment and table');
    expect(merged.nextText).toContain('[profiles.fast]');
    expect(merged.nextText).toContain('not a real header');
    expect(merged.nextText).toContain('url = "https://gurat.pages.dev/api/mcp"');
    expect(merged.nextText).not.toContain('old.example');
    expect(merged.nextText).not.toContain('Bearer old_token');

    const removed = removeCodexTomlConfig(merged.nextText);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.removed).toBe(true);
    expect(removed.nextText).toContain('[mcp_servers.context7]');
    expect(removed.nextText).toContain('[mcp_servers.gurat_other]');
    expect(removed.nextText).toContain('[profiles.fast]');
    expect(removed.nextText).toContain('# Keep this profile comment and table');
    expect(removed.nextText).not.toContain('https://gurat.pages.dev/api/mcp');
    // Multiline literal string content inside [profiles.fast] must survive verbatim.
    expect(removed.nextText).toContain('not a real header');

    expect(
      mergeCodexTomlConfig('[unclosed', {
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
      }).ok,
    ).toBe(false);
    expect(removeCodexTomlConfig('[unclosed').ok).toBe(false);
    expect(
      mergeCodexTomlConfig('bad line without equals', {
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
      }).ok,
    ).toBe(false);
  });

  it('aborts cleanly on dotted or inline-table mcp_servers.gurat without modifying disk or creating .bak', async () => {
    const cases = [
      {
        name: 'top-level dotted key',
        raw: 'mcp_servers.gurat.url = "https://old.example/api/mcp"\n',
      },
      {
        name: 'inline table inside [mcp_servers]',
        raw: '[mcp_servers]\ngurat = { url = "https://old.example/api/mcp" }\nother = { url = "https://other.example/mcp" }\n',
      },
      {
        name: 'dotted key inside [mcp_servers]',
        raw: '[mcp_servers]\ngurat.url = "https://old.example/api/mcp"\n',
      },
      {
        name: 'top-level inline mcp_servers table',
        raw: 'mcp_servers = { gurat = { url = "https://old.example/api/mcp" } }\n',
      },
      {
        name: 'multiline top-level inline mcp_servers table',
        raw: 'mcp_servers = {\n  gurat = { url = "https://old.example/api/mcp" }\n}\n',
      },
    ];

    for (const tc of cases) {
      const merged = mergeCodexTomlConfig(tc.raw, {
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
      });
      expect(merged.ok, tc.name).toBe(false);
      if (!merged.ok) {
        expect(merged.error, tc.name).toMatch(/inline|dotted/i);
      }

      const removed = removeCodexTomlConfig(tc.raw);
      expect(removed.ok, tc.name).toBe(false);

      const homeDir = await makeTempDir('gurat-mcp-inline-');
      const targets = resolveAgentTargets({ homeDir, platform: process.platform, env: {} });
      await writeFixture(targets.codex.configPath, tc.raw);

      const installRes = await installAgentConfigs({
        agents: ['codex'],
        homeDir,
        platform: process.platform,
        env: {},
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
      });
      expect(installRes.ok, tc.name).toBe(false);
      expect(await readFile(targets.codex.configPath, 'utf8'), tc.name).toBe(tc.raw);
      expect(existsSync(`${targets.codex.configPath}.bak`), tc.name).toBe(false);
    }

    // Distinct prefix gurat_other must NOT trigger a collision.
    const nonCollision = mergeCodexTomlConfig(
      '[mcp_servers]\ngurat_other = { url = "https://other.example/mcp" }\n',
      { origin: 'https://gurat.pages.dev', mode: 'http', cliScriptPath: CLI_DIST_PATH },
    );
    expect(nonCollision.ok).toBe(true);
  });

  it('preserves consecutive blank lines inside unrelated TOML multiline strings during replace and uninstall', () => {
    const basicNote = 'note = """line1\n\n\nline2"""';
    const literalNote = "lit = '''a\n\n\nb'''";
    const raw = [
      '[mcp_servers.gurat]',
      'url = "https://old.example/api/mcp"',
      '',
      '[other]',
      basicNote,
      literalNote,
      '',
    ].join('\n');

    const merged = mergeCodexTomlConfig(raw, {
      origin: 'https://gurat.pages.dev',
      mode: 'http',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.nextText).toContain(basicNote);
    expect(merged.nextText).toContain(literalNote);

    const removed = removeCodexTomlConfig(merged.nextText);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.removed).toBe(true);
    expect(removed.nextText).toContain(basicNote);
    expect(removed.nextText).toContain(literalNote);
    expect(removed.nextText).not.toContain('https://gurat.pages.dev/api/mcp');
  });
});

describe('file mode preservation and symlink entrypoint detection', () => {
  it('computes restrictive 0o600 mode when embedding API keys and preserves existing modes otherwise', async () => {
    expect(resolveTargetFileMode(null, true)).toBe(0o600);
    expect(resolveTargetFileMode(0o644, true)).toBe(0o600);
    expect(resolveTargetFileMode(0o600, false)).toBe(0o600);
    expect(resolveTargetFileMode(0o640, false)).toBe(0o640);
    expect(resolveTargetFileMode(null, false)).toBeUndefined();

    if (process.platform !== 'win32') {
      const homeDir = await makeTempDir('gurat-mcp-perms-');
      const env = { APPDATA: join(homeDir, 'AppData', 'Roaming') };
      const targets = resolveAgentTargets({ homeDir, platform: process.platform, env });

      // Existing 0o600 file must stay 0o600 after install (no apiKey) and uninstall.
      await writeFixture(targets.claude.configPath, JSON.stringify({ mcpServers: {} }, null, 2));
      await chmod(targets.claude.configPath, 0o600);

      await installAgentConfigs({
        agents: ['claude'],
        homeDir,
        platform: process.platform,
        env,
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
      });
      expect((await stat(targets.claude.configPath)).mode & 0o777).toBe(0o600);
      expect((await stat(`${targets.claude.configPath}.bak`)).mode & 0o777).toBe(0o600);

      await uninstallAgentConfigs({ agents: ['claude'], homeDir, platform: process.platform, env });
      expect((await stat(targets.claude.configPath)).mode & 0o777).toBe(0o600);

      // New file written with embedded apiKey must be 0o600.
      await installAgentConfigs({
        agents: ['droid'],
        homeDir,
        platform: process.platform,
        env,
        origin: 'https://gurat.pages.dev',
        mode: 'http',
        cliScriptPath: CLI_DIST_PATH,
        apiKey: 'grt_pat_secret_mode_check',
      });
      expect((await stat(targets.droid.configPath)).mode & 0o777).toBe(0o600);
    }
  });

  it('detects direct and symlinked CLI entrypoints via isCliMain', async () => {
    const dir = await makeTempDir('gurat-mcp-symlink-');
    const targetFile = join(dir, 'cli.mjs');
    const linkFile = join(dir, 'gurat-mcp-link.mjs');
    const otherFile = join(dir, 'other.mjs');
    await writeFile(targetFile, 'export {};\n', 'utf8');
    await writeFile(otherFile, 'export {};\n', 'utf8');

    const metaUrl = pathToFileURL(targetFile).href;
    expect(isCliMain(undefined, metaUrl)).toBe(false);
    expect(isCliMain(targetFile, metaUrl)).toBe(true);
    expect(isCliMain(otherFile, metaUrl)).toBe(false);

    let symlinkCreated = false;
    try {
      await symlink(targetFile, linkFile, 'file');
      symlinkCreated = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        // Windows without Developer Mode or elevation disallows file symlinks.
        symlinkCreated = false;
      } else {
        throw err;
      }
    }

    if (symlinkCreated) {
      expect(isCliMain(linkFile, metaUrl)).toBe(true);
    }
  });
});

describe('installAgentConfigs and uninstallAgentConfigs', () => {
  it('installs and uninstalls across all 5 agents with .bak backups and zero data loss', async () => {
    const homeDir = await makeTempDir('gurat-mcp-home-');
    const appData = join(homeDir, 'AppData', 'Roaming');
    const env = { APPDATA: appData };
    const targets = resolveAgentTargets({ homeDir, platform: process.platform, env });

    const originals: Record<AgentId, string> = {
      claude: JSON.stringify(
        { existingFlag: true, mcpServers: { keep: { command: 'echo', args: ['hi'] } } },
        null,
        2,
      ),
      codex: '# Codex header\n[mcp_servers.keep]\nurl = "https://keep.test/mcp"\n',
      antigravity: JSON.stringify(
        { mcpServers: { keep: { serverUrl: 'https://keep.test/mcp' } } },
        null,
        2,
      ),
      opencode: JSON.stringify(
        { mcp: { keep: { type: 'remote', url: 'https://keep.test/mcp', enabled: true } } },
        null,
        2,
      ),
      droid: JSON.stringify(
        { mcpServers: { keep: { type: 'http', url: 'https://keep.test/mcp' } } },
        null,
        2,
      ),
    };

    for (const id of ALL_AGENT_IDS) {
      await writeFixture(targets[id].configPath, originals[id]);
    }

    const installRes = await installAgentConfigs({
      homeDir,
      platform: process.platform,
      env,
      origin: 'https://gurat.pages.dev',
      mode: 'auto',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(installRes.ok).toBe(true);
    expect(installRes.results).toHaveLength(5);

    for (const id of ALL_AGENT_IDS) {
      const target = targets[id];
      const item = installRes.results.find((r) => r.agentId === id);
      expect(item?.status).toBe('installed');
      expect(item?.backupPath).toBe(`${target.configPath}.bak`);
      expect(await readFile(`${target.configPath}.bak`, 'utf8')).toBe(originals[id]);

      const nextRaw = await readFile(target.configPath, 'utf8');
      if (id === 'codex') {
        expect(nextRaw).toContain('# Codex header');
        expect(nextRaw).toContain('[mcp_servers.keep]');
        expect(nextRaw).toContain('[mcp_servers.gurat]');
        expect(nextRaw).toContain('url = "https://gurat.pages.dev/api/mcp"');
      } else {
        const parsed = JSON.parse(nextRaw) as Record<string, any>;
        const containerKey = id === 'opencode' ? 'mcp' : 'mcpServers';
        expect(parsed[containerKey].keep).toBeDefined();
        expect(parsed[containerKey].gurat).toBeDefined();
        if (id === 'antigravity') {
          expect(parsed[containerKey].gurat.serverUrl).toBe('https://gurat.pages.dev/api/mcp');
        } else {
          expect(parsed[containerKey].gurat.url).toBe('https://gurat.pages.dev/api/mcp');
        }
      }
    }

    const uninstallRes = await uninstallAgentConfigs({
      homeDir,
      platform: process.platform,
      env,
    });
    expect(uninstallRes.ok).toBe(true);

    for (const id of ALL_AGENT_IDS) {
      const target = targets[id];
      const nextRaw = await readFile(target.configPath, 'utf8');
      if (id === 'codex') {
        expect(nextRaw).toContain('[mcp_servers.keep]');
        expect(nextRaw).not.toContain('[mcp_servers.gurat]');
      } else {
        const parsed = JSON.parse(nextRaw) as Record<string, any>;
        const containerKey = id === 'opencode' ? 'mcp' : 'mcpServers';
        expect(parsed[containerKey].keep).toBeDefined();
        expect(parsed[containerKey].gurat).toBeUndefined();
      }
    }
  });

  it('aborts cleanly on malformed JSON or TOML without overwriting or creating .bak', async () => {
    const homeDir = await makeTempDir('gurat-mcp-corrupt-');
    const env = { APPDATA: join(homeDir, 'AppData', 'Roaming') };
    const targets = resolveAgentTargets({ homeDir, platform: process.platform, env });

    await writeFixture(targets.claude.configPath, '{ broken');
    await writeFixture(targets.codex.configPath, '[unclosed');

    const installRes = await installAgentConfigs({
      agents: ['claude', 'codex'],
      homeDir,
      platform: process.platform,
      env,
      origin: 'https://gurat.pages.dev',
      mode: 'auto',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(installRes.ok).toBe(false);
    expect(installRes.results.every((r) => r.status === 'error')).toBe(true);
    expect(await readFile(targets.claude.configPath, 'utf8')).toBe('{ broken');
    expect(await readFile(targets.codex.configPath, 'utf8')).toBe('[unclosed');
    expect(existsSync(`${targets.claude.configPath}.bak`)).toBe(false);
    expect(existsSync(`${targets.codex.configPath}.bak`)).toBe(false);

    const uninstallRes = await uninstallAgentConfigs({
      agents: ['claude', 'codex'],
      homeDir,
      platform: process.platform,
      env,
    });
    expect(uninstallRes.ok).toBe(false);
    expect(await readFile(targets.claude.configPath, 'utf8')).toBe('{ broken');
    expect(await readFile(targets.codex.configPath, 'utf8')).toBe('[unclosed');
  });

  it('computes planned edits under dryRun without touching disk', async () => {
    const homeDir = await makeTempDir('gurat-mcp-dryrun-');
    const env = { APPDATA: join(homeDir, 'AppData', 'Roaming') };
    const targets = resolveAgentTargets({ homeDir, platform: process.platform, env });

    const res = await installAgentConfigs({
      homeDir,
      platform: process.platform,
      env,
      origin: 'https://gurat.pages.dev',
      mode: 'auto',
      cliScriptPath: CLI_DIST_PATH,
      dryRun: true,
    });
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(true);
    for (const id of ALL_AGENT_IDS) {
      expect(existsSync(targets[id].configPath)).toBe(false);
      expect(existsSync(`${targets[id].configPath}.bak`)).toBe(false);
      const item = res.results.find((r) => r.agentId === id);
      expect(item?.status).toBe('planned');
      expect(item?.plannedContent).toContain('https://gurat.pages.dev/api/mcp');
    }
  });

  it('uses resolved CLI path or explicit customCommand in stdio mode and never emits npx gurat-mcp', async () => {
    const homeDir = await makeTempDir('gurat-mcp-stdio-');
    const env = { APPDATA: join(homeDir, 'AppData', 'Roaming') };
    const targets = resolveAgentTargets({ homeDir, platform: process.platform, env });

    const res = await installAgentConfigs({
      homeDir,
      platform: process.platform,
      env,
      origin: 'https://gurat.pages.dev',
      mode: 'stdio',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(res.ok).toBe(true);

    for (const id of ALL_AGENT_IDS) {
      const text = await readFile(targets[id].configPath, 'utf8');
      expect(text).not.toMatch(/npx\s+(-y\s+)?gurat-mcp/i);
      if (id === 'codex') {
        expect(text).toContain('command = "node"');
        expect(text).toContain(CLI_DIST_PATH.replaceAll('\\', '\\\\'));
      } else {
        const parsed = JSON.parse(text) as Record<string, any>;
        const containerKey = id === 'opencode' ? 'mcp' : 'mcpServers';
        const gurat = parsed[containerKey].gurat;
        if (id === 'opencode') {
          expect(gurat.type).toBe('local');
          expect(gurat.command).toEqual([
            'node',
            CLI_DIST_PATH,
            'serve',
            '--url',
            'https://gurat.pages.dev',
          ]);
        } else {
          expect(gurat.command).toBe('node');
          expect(gurat.args).toEqual([
            CLI_DIST_PATH,
            'serve',
            '--url',
            'https://gurat.pages.dev',
          ]);
        }
      }
    }

    const custom = buildAgentMcpEntry('claude', {
      origin: 'https://gurat.pages.dev',
      mode: 'stdio',
      cliScriptPath: CLI_DIST_PATH,
      customCommand: ['/usr/local/bin/my-gurat', 'serve', '--local-file', '/tmp/a.gurat'],
    });
    expect(custom).toEqual({
      type: 'stdio',
      command: '/usr/local/bin/my-gurat',
      args: ['serve', '--local-file', '/tmp/a.gurat'],
    });

    const printed = formatPrintConfigs({
      origin: 'https://gurat.pages.dev',
      mode: 'stdio',
      cliScriptPath: CLI_DIST_PATH,
    });
    expect(printed).toContain('Cursor');
    expect(printed).toContain('Windsurf');
    expect(printed).toContain('Cline');
    expect(printed).toContain('Zed');
    expect(printed).not.toContain(EM_DASH);
    expect(printed).not.toMatch(/npx\s+(-y\s+)?gurat-mcp/i);
  });
});

describe('standalone bundle and CLI executable', () => {
  it('builds packages/gurat-mcp/dist/cli.mjs with zero relative src imports and zero em dashes', async () => {
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm run mcp:build'], {
        cwd: REPO_ROOT,
        stdio: 'pipe',
      });
    } else {
      execFileSync('npm', ['run', 'mcp:build'], {
        cwd: REPO_ROOT,
        stdio: 'pipe',
      });
    }

    expect(existsSync(CLI_DIST_PATH)).toBe(true);
    const bundle = await readFile(CLI_DIST_PATH, 'utf8');
    expect(bundle.startsWith('#!/usr/bin/env node')).toBe(true);
    expect(bundle).not.toContain('../../src');
    expect(bundle).not.toContain(EM_DASH);

    const helpOut = execFileSync(process.execPath, [CLI_DIST_PATH, '--help'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(helpOut).toContain('install');
    expect(helpOut).toContain('uninstall');
    expect(helpOut).toContain('doctor');
    expect(helpOut).not.toContain(EM_DASH);
    expect(helpOut).not.toMatch(/npx\s+(-y\s+)?gurat-mcp/i);

    const printOut = execFileSync(
      process.execPath,
      [CLI_DIST_PATH, '--print-config', '--mode', 'stdio', '--url', 'https://gurat.pages.dev'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(printOut).toContain('Cursor');
    expect(printOut).toContain('Zed');
    expect(printOut).toContain(CLI_DIST_PATH.replaceAll('\\', '\\\\'));
    expect(printOut).not.toContain(EM_DASH);

    const dryHome = await makeTempDir('gurat-mcp-cli-dry-');
    const dryEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: dryHome,
      USERPROFILE: dryHome,
      APPDATA: join(dryHome, 'AppData', 'Roaming'),
    };
    const dryOut = execFileSync(
      process.execPath,
      [CLI_DIST_PATH, 'install', '--dry-run', '--agents', 'all', '--json'],
      { cwd: REPO_ROOT, encoding: 'utf8', env: dryEnv },
    );
    const dryParsed = JSON.parse(dryOut) as { ok: boolean; dryRun: boolean; results: Array<{ status: string }> };
    expect(dryParsed.ok).toBe(true);
    expect(dryParsed.dryRun).toBe(true);
    expect(dryParsed.results).toHaveLength(5);
    expect(dryParsed.results.every((r) => r.status === 'planned')).toBe(true);
    expect(existsSync(join(dryHome, '.claude.json'))).toBe(false);
    expect(existsSync(join(dryHome, '.codex', 'config.toml'))).toBe(false);
  }, 60_000);
});
