import { homedir } from 'node:os';
import { join } from 'node:path';

export type AgentId = 'claude' | 'codex' | 'antigravity' | 'opencode' | 'droid';

export const ALL_AGENT_IDS: readonly AgentId[] = [
  'claude',
  'codex',
  'antigravity',
  'opencode',
  'droid',
] as const;

export interface AgentConfigTarget {
  id: AgentId;
  displayName: string;
  format: 'json' | 'toml';
  configPath: string;
  preferredMode: 'http' | 'stdio';
}

export interface ResolveAgentTargetsOptions {
  homeDir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

const AGENT_ID_SET = new Set<string>(ALL_AGENT_IDS);

export function resolveAgentTargets(
  opts: ResolveAgentTargetsOptions = {},
): Record<AgentId, AgentConfigTarget> {
  const homeDir = opts.homeDir?.trim() || homedir();
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;

  const opencodePath =
    platform === 'win32'
      ? join(env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming'), 'opencode', 'opencode.json')
      : join(homeDir, '.config', 'opencode', 'opencode.json');

  return {
    claude: {
      id: 'claude',
      displayName: 'Claude Code',
      format: 'json',
      configPath: join(homeDir, '.claude.json'),
      preferredMode: 'http',
    },
    codex: {
      id: 'codex',
      displayName: 'Codex',
      format: 'toml',
      configPath: join(homeDir, '.codex', 'config.toml'),
      preferredMode: 'http',
    },
    antigravity: {
      id: 'antigravity',
      displayName: 'Antigravity',
      format: 'json',
      configPath: join(homeDir, '.gemini', 'antigravity', 'mcp_config.json'),
      preferredMode: 'http',
    },
    opencode: {
      id: 'opencode',
      displayName: 'OpenCode',
      format: 'json',
      configPath: opencodePath,
      preferredMode: 'http',
    },
    droid: {
      id: 'droid',
      displayName: 'Droid CLI',
      format: 'json',
      configPath: join(homeDir, '.factory', 'mcp.json'),
      preferredMode: 'http',
    },
  };
}

export function parseAgentSelection(raw?: string): AgentId[] {
  if (!raw || raw.trim().length === 0 || raw.trim().toLowerCase() === 'all') {
    return [...ALL_AGENT_IDS];
  }

  const tokens = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    return [...ALL_AGENT_IDS];
  }

  const seen = new Set<AgentId>();
  const out: AgentId[] = [];
  for (const token of tokens) {
    if (token === 'all') {
      return [...ALL_AGENT_IDS];
    }
    if (!AGENT_ID_SET.has(token)) {
      throw new Error(
        `Unknown agent "${token}". Valid agents: ${ALL_AGENT_IDS.join(', ')}, or all.`,
      );
    }
    const id = token as AgentId;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
