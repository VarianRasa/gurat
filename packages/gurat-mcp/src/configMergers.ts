import { randomBytes } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  ALL_AGENT_IDS,
  resolveAgentTargets,
  type AgentId,
  type ResolveAgentTargetsOptions,
} from './agentTargets.ts';
import { normalizeOrigin } from './auth.ts';

export type InstallMode = 'auto' | 'http' | 'stdio';

export interface McpEntryOptions {
  origin: string;
  mode: InstallMode;
  cliScriptPath: string;
  customCommand?: string[];
  apiKey?: string;
}

export interface AgentOperationResult {
  agentId: AgentId;
  displayName: string;
  configPath: string;
  format: 'json' | 'toml';
  modeUsed: 'http' | 'stdio';
  status: 'installed' | 'uninstalled' | 'unchanged' | 'planned' | 'error';
  backupPath?: string;
  plannedContent?: string;
  error?: string;
}

export interface BatchAgentOperationResult {
  ok: boolean;
  dryRun: boolean;
  results: AgentOperationResult[];
}

export interface InstallAgentConfigsOptions extends McpEntryOptions, ResolveAgentTargetsOptions {
  agents?: readonly AgentId[];
  dryRun?: boolean;
}

export interface UninstallAgentConfigsOptions extends ResolveAgentTargetsOptions {
  agents?: readonly AgentId[];
  dryRun?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrnoWithCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code;
}

function getJsonContainerKey(agentId: Exclude<AgentId, 'codex'>): 'mcp' | 'mcpServers' {
  return agentId === 'opencode' ? 'mcp' : 'mcpServers';
}

function resolveEffectiveMode(mode: InstallMode, customCommand?: string[]): 'http' | 'stdio' {
  if (mode === 'http') return 'http';
  if (mode === 'stdio') return 'stdio';
  return customCommand && customCommand.length > 0 ? 'stdio' : 'http';
}

function resolveStdioInvocation(
  origin: string,
  cliScriptPath: string,
  customCommand?: string[],
): { command: string; args: string[] } {
  if (customCommand && customCommand.length > 0) {
    const cleaned = customCommand.map((part) => part.trim()).filter((part) => part.length > 0);
    if (cleaned.length === 0) {
      throw new Error('Custom command must contain at least one non-empty token.');
    }
    return { command: cleaned[0], args: cleaned.slice(1) };
  }
  const absCliPath = resolve(cliScriptPath);
  return {
    command: 'node',
    args: [absCliPath, 'serve', '--url', origin],
  };
}

function cleanApiKey(apiKey?: string): string | undefined {
  const trimmed = apiKey?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function buildAgentMcpEntry(
  agentId: AgentId,
  opts: McpEntryOptions,
): Record<string, unknown> {
  const origin = normalizeOrigin(opts.origin);
  const mcpUrl = `${origin}/api/mcp`;
  const effectiveMode = resolveEffectiveMode(opts.mode, opts.customCommand);
  const apiKey = cleanApiKey(opts.apiKey);

  if (effectiveMode === 'http') {
    if (agentId === 'antigravity') {
      const entry: Record<string, unknown> = { serverUrl: mcpUrl };
      if (apiKey) {
        entry.headers = { Authorization: `Bearer ${apiKey}` };
      }
      return entry;
    }
    if (agentId === 'opencode') {
      const entry: Record<string, unknown> = {
        type: 'remote',
        url: mcpUrl,
        enabled: true,
      };
      if (apiKey) {
        entry.headers = { Authorization: `Bearer ${apiKey}` };
      }
      return entry;
    }
    if (agentId === 'codex') {
      return {
        url: mcpUrl,
        ...(apiKey ? { http_headers: { Authorization: `Bearer ${apiKey}` } } : {}),
      };
    }
    // claude and droid share Streamable HTTP MCP shape.
    const entry: Record<string, unknown> = {
      type: 'http',
      url: mcpUrl,
    };
    if (apiKey) {
      entry.headers = { Authorization: `Bearer ${apiKey}` };
    }
    return entry;
  }

  const { command, args } = resolveStdioInvocation(origin, opts.cliScriptPath, opts.customCommand);

  if (agentId === 'opencode') {
    const entry: Record<string, unknown> = {
      type: 'local',
      command: [command, ...args],
      enabled: true,
    };
    if (apiKey) {
      entry.environment = { GURAT_API_KEY: apiKey };
    }
    return entry;
  }

  if (agentId === 'antigravity' || agentId === 'codex') {
    const entry: Record<string, unknown> = { command, args };
    if (apiKey) {
      entry.env = { GURAT_API_KEY: apiKey };
    }
    return entry;
  }

  // claude and droid
  const entry: Record<string, unknown> = {
    type: 'stdio',
    command,
    args,
  };
  if (apiKey) {
    entry.env = { GURAT_API_KEY: apiKey };
  }
  return entry;
}

function parseJsonConfigObject(
  raw: string | null,
  agentId: Exclude<AgentId, 'codex'>,
): { ok: true; root: Record<string, unknown>; containerKey: 'mcp' | 'mcpServers' } | { ok: false; error: string } {
  const containerKey = getJsonContainerKey(agentId);
  if (raw === null || raw.trim().length === 0) {
    const fresh: Record<string, unknown> =
      agentId === 'opencode' ? { $schema: 'https://opencode.ai/config.json' } : {};
    return { ok: true, root: fresh, containerKey };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      error: `Malformed JSON for ${agentId}: ${err instanceof Error ? err.message : 'parse error'}`,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: `Invalid JSON config for ${agentId}: expected a top-level JSON object.`,
    };
  }

  if (parsed[containerKey] !== undefined && !isPlainObject(parsed[containerKey])) {
    return {
      ok: false,
      error: `Invalid JSON config for ${agentId}: "${containerKey}" must be a JSON object.`,
    };
  }

  return { ok: true, root: parsed, containerKey };
}

export function mergeJsonMcpConfig(
  raw: string | null,
  agentId: Exclude<AgentId, 'codex'>,
  entry: Record<string, unknown>,
): { ok: true; nextText: string } | { ok: false; error: string } {
  const parsed = parseJsonConfigObject(raw, agentId);
  if (!parsed.ok) return parsed;

  const existingContainer = isPlainObject(parsed.root[parsed.containerKey])
    ? (parsed.root[parsed.containerKey] as Record<string, unknown>)
    : {};

  const nextRoot: Record<string, unknown> = {
    ...parsed.root,
    [parsed.containerKey]: {
      ...existingContainer,
      gurat: entry,
    },
  };

  return { ok: true, nextText: `${JSON.stringify(nextRoot, null, 2)}\n` };
}

export function removeJsonMcpConfig(
  raw: string,
  agentId: Exclude<AgentId, 'codex'>,
): { ok: true; nextText: string; removed: boolean } | { ok: false; error: string } {
  const parsed = parseJsonConfigObject(raw, agentId);
  if (!parsed.ok) return parsed;

  const existingContainer = parsed.root[parsed.containerKey];
  if (!isPlainObject(existingContainer) || !Object.prototype.hasOwnProperty.call(existingContainer, 'gurat')) {
    return { ok: true, nextText: raw, removed: false };
  }

  const nextContainer: Record<string, unknown> = { ...existingContainer };
  delete nextContainer.gurat;

  const nextRoot: Record<string, unknown> = {
    ...parsed.root,
    [parsed.containerKey]: nextContainer,
  };

  return { ok: true, nextText: `${JSON.stringify(nextRoot, null, 2)}\n`, removed: true };
}

function escapeTomlBasicString(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return `"${out}"`;
}

function renderCodexTomlBlock(opts: McpEntryOptions, eol: string): string {
  const origin = normalizeOrigin(opts.origin);
  const mcpUrl = `${origin}/api/mcp`;
  const effectiveMode = resolveEffectiveMode(opts.mode, opts.customCommand);
  const apiKey = cleanApiKey(opts.apiKey);

  const lines: string[] = ['[mcp_servers.gurat]'];
  if (effectiveMode === 'http') {
    lines.push(`url = ${escapeTomlBasicString(mcpUrl)}`);
    if (apiKey) {
      lines.push('');
      lines.push('[mcp_servers.gurat.http_headers]');
      lines.push(`Authorization = ${escapeTomlBasicString(`Bearer ${apiKey}`)}`);
    }
  } else {
    const { command, args } = resolveStdioInvocation(origin, opts.cliScriptPath, opts.customCommand);
    const renderedArgs = args.map((arg) => escapeTomlBasicString(arg)).join(', ');
    lines.push(`command = ${escapeTomlBasicString(command)}`);
    lines.push(`args = [${renderedArgs}]`);
    if (apiKey) {
      lines.push('');
      lines.push('[mcp_servers.gurat.env]');
      lines.push(`GURAT_API_KEY = ${escapeTomlBasicString(apiKey)}`);
    }
  }

  return lines.join(eol);
}

interface TomlSectionSpan {
  headerSegments: string[];
  isGurat: boolean;
  startLine: number;
  endLine: number;
}

interface InlineGuratKeyHit {
  line: number;
  key: string;
}

interface ParsedTomlDocument {
  lines: string[];
  eol: string;
  endsWithNewline: boolean;
  sections: TomlSectionSpan[];
  inlineGuratKeys: InlineGuratKeyHit[];
}

function parseTomlKeyPath(rawKey: string): string[] | null {
  const segments: string[] = [];
  let i = 0;
  const len = rawKey.length;

  while (i < len) {
    while (i < len && (rawKey[i] === ' ' || rawKey[i] === '\t')) i += 1;
    if (i >= len) return null;

    if (rawKey[i] === '"') {
      i += 1;
      let buf = '';
      let closed = false;
      while (i < len) {
        const ch = rawKey[i];
        if (ch === '\\') {
          if (i + 1 >= len) return null;
          buf += rawKey[i + 1];
          i += 2;
          continue;
        }
        if (ch === '"') {
          i += 1;
          closed = true;
          break;
        }
        buf += ch;
        i += 1;
      }
      if (!closed) return null;
      segments.push(buf);
    } else if (rawKey[i] === "'") {
      i += 1;
      let buf = '';
      let closed = false;
      while (i < len) {
        const ch = rawKey[i];
        if (ch === "'") {
          i += 1;
          closed = true;
          break;
        }
        buf += ch;
        i += 1;
      }
      if (!closed) return null;
      segments.push(buf);
    } else {
      const start = i;
      while (i < len && /[A-Za-z0-9_-]/.test(rawKey[i])) i += 1;
      if (i === start) return null;
      segments.push(rawKey.slice(start, i));
    }

    while (i < len && (rawKey[i] === ' ' || rawKey[i] === '\t')) i += 1;
    if (i === len) break;
    if (rawKey[i] !== '.') return null;
    i += 1;
    if (i === len) return null;
  }

  return segments.length > 0 ? segments : null;
}

function stripInlineCommentOutsideQuotes(line: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function findEqualsOutsideQuotes(line: string): number {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '=') {
      return i;
    }
  }
  return -1;
}

interface TomlScanState {
  mlQuote: '"""' | "'''" | null;
  bracketDepth: number;
  braceDepth: number;
}

function scanTomlFragment(
  text: string,
  state: TomlScanState,
  lineNumber: number,
): { ok: true } | { ok: false; error: string } {
  let i = 0;
  let singleLineQuote: '"' | "'" | null = null;

  while (i < text.length) {
    if (state.mlQuote === '"""') {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text.startsWith('"""', i)) {
        state.mlQuote = null;
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    if (state.mlQuote === "'''") {
      if (text.startsWith("'''", i)) {
        state.mlQuote = null;
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    const ch = text[i];
    if (singleLineQuote === '"') {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        singleLineQuote = null;
      }
      i += 1;
      continue;
    }
    if (singleLineQuote === "'") {
      if (ch === "'") {
        singleLineQuote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '#') {
      break;
    }
    if (text.startsWith('"""', i)) {
      state.mlQuote = '"""';
      i += 3;
      continue;
    }
    if (text.startsWith("'''", i)) {
      state.mlQuote = "'''";
      i += 3;
      continue;
    }
    if (ch === '"' || ch === "'") {
      singleLineQuote = ch;
      i += 1;
      continue;
    }
    if (ch === '[') {
      state.bracketDepth += 1;
    } else if (ch === ']') {
      state.bracketDepth -= 1;
      if (state.bracketDepth < 0) {
        return { ok: false, error: `Invalid TOML on line ${lineNumber}: unexpected "]".` };
      }
    } else if (ch === '{') {
      state.braceDepth += 1;
    } else if (ch === '}') {
      state.braceDepth -= 1;
      if (state.braceDepth < 0) {
        return { ok: false, error: `Invalid TOML on line ${lineNumber}: unexpected "}".` };
      }
    }
    i += 1;
  }

  if (singleLineQuote !== null) {
    return { ok: false, error: `Invalid TOML on line ${lineNumber}: unclosed string literal.` };
  }
  return { ok: true };
}

function isGuratHeader(segments: string[]): boolean {
  return segments.length >= 2 && segments[0] === 'mcp_servers' && segments[1] === 'gurat';
}

function inlineTableDefinesGuratKey(valuePart: string): boolean {
  const trimmed = valuePart.trim();
  if (!trimmed.startsWith('{')) return false;
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let expectingKey = true;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (quote === '"') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '#') {
      while (i < trimmed.length && trimmed[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      if (depth === 1) expectingKey = true;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) break;
      continue;
    }
    if (ch === '[' && depth >= 1) {
      depth += 1;
      continue;
    }
    if (ch === ']' && depth >= 2) {
      depth -= 1;
      continue;
    }
    if (depth === 1) {
      if (ch === ',') {
        expectingKey = true;
        continue;
      }
      if (expectingKey && !/\s/.test(ch)) {
        let eqIdx = -1;
        let scanQuote: '"' | "'" | null = null;
        for (let j = i; j < trimmed.length; j += 1) {
          const jc = trimmed[j];
          if (scanQuote === '"') {
            if (jc === '\\') {
              j += 1;
              continue;
            }
            if (jc === '"') scanQuote = null;
            continue;
          }
          if (scanQuote === "'") {
            if (jc === "'") scanQuote = null;
            continue;
          }
          if (jc === '"' || jc === "'") {
            scanQuote = jc;
            continue;
          }
          if (jc === '=') {
            eqIdx = j;
            break;
          }
          if (jc === ',' || jc === '}') break;
        }
        if (eqIdx > i) {
          const segs = parseTomlKeyPath(trimmed.slice(i, eqIdx).trim());
          if (segs && segs[0] === 'gurat') return true;
          i = eqIdx;
        }
        expectingKey = false;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
  }
  return false;
}

function formatInlineGuratError(hit: InlineGuratKeyHit, action: 'install' | 'uninstall'): string {
  const verb = action === 'install' ? 'convert or remove' : 'remove';
  return (
    `Existing inline/dotted Codex entry "${hit.key}" found on line ${hit.line}. ` +
    `Please ${verb} it manually before running ${action} so config.toml stays valid TOML.`
  );
}

function parseAndValidateToml(
  raw: string,
): { ok: true; doc: ParsedTomlDocument } | { ok: false; error: string } {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const endsWithNewline = raw.endsWith('\n');
  const normalized = raw.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const lines = endsWithNewline ? rawLines.slice(0, -1) : rawLines;

  const state: TomlScanState = {
    mlQuote: null,
    bracketDepth: 0,
    braceDepth: 0,
  };
  const sections: TomlSectionSpan[] = [];
  const inlineGuratKeys: InlineGuratKeyHit[] = [];
  let current: TomlSectionSpan | null = null;
  let insideTopLevelMcpServersInlineTable = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineNumber = idx + 1;

    if (state.mlQuote !== null || state.bracketDepth > 0 || state.braceDepth > 0) {
      if (insideTopLevelMcpServersInlineTable && state.mlQuote === null && state.braceDepth === 1) {
        const inlineTrimmed = line.trim();
        const inlineEq = findEqualsOutsideQuotes(inlineTrimmed);
        if (inlineEq > 0) {
          const inlineSegs = parseTomlKeyPath(inlineTrimmed.slice(0, inlineEq).trim());
          if (inlineSegs && inlineSegs[0] === 'gurat') {
            inlineGuratKeys.push({
              line: lineNumber,
              key: `mcp_servers.${inlineTrimmed.slice(0, inlineEq).trim()}`,
            });
          }
        }
      }
      const scanRes = scanTomlFragment(line, state, lineNumber);
      if (!scanRes.ok) return scanRes;
      if (state.braceDepth === 0) {
        insideTopLevelMcpServersInlineTable = false;
      }
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    if (trimmed.startsWith('[')) {
      const withoutComment = stripInlineCommentOutsideQuotes(trimmed).trim();
      let inner = '';
      if (withoutComment.startsWith('[[')) {
        if (!withoutComment.endsWith(']]') || withoutComment.length <= 4) {
          return {
            ok: false,
            error: `Invalid TOML table header on line ${lineNumber}: ${trimmed}`,
          };
        }
        inner = withoutComment.slice(2, -2).trim();
      } else {
        if (!withoutComment.endsWith(']') || withoutComment.length <= 2) {
          return {
            ok: false,
            error: `Invalid TOML table header on line ${lineNumber}: ${trimmed}`,
          };
        }
        inner = withoutComment.slice(1, -1).trim();
      }

      const segments = parseTomlKeyPath(inner);
      if (!segments) {
        return {
          ok: false,
          error: `Invalid TOML table header key on line ${lineNumber}: ${trimmed}`,
        };
      }

      if (current) {
        current.endLine = idx;
      }
      current = {
        headerSegments: segments,
        isGurat: isGuratHeader(segments),
        startLine: idx,
        endLine: lines.length,
      };
      sections.push(current);
      continue;
    }

    const eqIdx = findEqualsOutsideQuotes(trimmed);
    if (eqIdx <= 0) {
      return {
        ok: false,
        error: `Invalid TOML assignment on line ${lineNumber}: ${trimmed}`,
      };
    }

    const keyPart = trimmed.slice(0, eqIdx).trim();
    const valuePart = trimmed.slice(eqIdx + 1).trim();
    const keySegments = parseTomlKeyPath(keyPart);
    if (!keySegments) {
      return {
        ok: false,
        error: `Invalid TOML key on line ${lineNumber}: ${keyPart}`,
      };
    }
    if (valuePart.length === 0 || valuePart.startsWith('#')) {
      return {
        ok: false,
        error: `Invalid TOML value on line ${lineNumber}: missing value for "${keyPart}".`,
      };
    }

    const isTopLevelDottedGurat =
      current === null &&
      keySegments.length >= 2 &&
      keySegments[0] === 'mcp_servers' &&
      keySegments[1] === 'gurat';
    const isTopLevelInlineTableGurat =
      current === null &&
      keySegments.length === 1 &&
      keySegments[0] === 'mcp_servers' &&
      inlineTableDefinesGuratKey(valuePart);
    const isInsideMcpServersGurat =
      current !== null &&
      current.headerSegments.length === 1 &&
      current.headerSegments[0] === 'mcp_servers' &&
      keySegments[0] === 'gurat';

    if (isTopLevelDottedGurat || isTopLevelInlineTableGurat || isInsideMcpServersGurat) {
      inlineGuratKeys.push({ line: lineNumber, key: keyPart });
    }

    const scanRes = scanTomlFragment(valuePart, state, lineNumber);
    if (!scanRes.ok) return scanRes;
    if (
      current === null &&
      keySegments.length === 1 &&
      keySegments[0] === 'mcp_servers' &&
      valuePart.trimStart().startsWith('{') &&
      state.braceDepth > 0
    ) {
      insideTopLevelMcpServersInlineTable = true;
    }
  }

  if (state.mlQuote !== null) {
    return { ok: false, error: 'Invalid TOML: unclosed multiline string.' };
  }
  if (state.bracketDepth !== 0) {
    return { ok: false, error: 'Invalid TOML: unclosed array.' };
  }
  if (state.braceDepth !== 0) {
    return { ok: false, error: 'Invalid TOML: unclosed inline table.' };
  }

  return {
    ok: true,
    doc: {
      lines,
      eol,
      endsWithNewline,
      sections,
      inlineGuratKeys,
    },
  };
}

function stripGuratTomlSections(doc: ParsedTomlDocument): {
  keptLines: string[];
  removedCount: number;
  insertIndex: number | null;
} {
  const dropLine = new Array<boolean>(doc.lines.length).fill(false);
  let removedCount = 0;
  let insertIndex: number | null = null;

  for (let s = 0; s < doc.sections.length; s += 1) {
    const sec = doc.sections[s];
    if (!sec.isGurat) continue;
    removedCount += 1;
    if (insertIndex === null) {
      insertIndex = sec.startLine;
    }

    const nextSec = doc.sections[s + 1];
    let dropEnd = sec.endLine;

    // Keep comment lines attached immediately above a following non-gurat table header.
    if (nextSec && !nextSec.isGurat) {
      let cursor = sec.endLine - 1;
      while (cursor > sec.startLine && doc.lines[cursor].trim().length === 0) {
        cursor -= 1;
      }
      if (cursor > sec.startLine && doc.lines[cursor].trim().startsWith('#')) {
        while (cursor > sec.startLine && doc.lines[cursor].trim().startsWith('#')) {
          cursor -= 1;
        }
        dropEnd = cursor + 1;
      }
    }

    for (let i = sec.startLine; i < dropEnd; i += 1) {
      dropLine[i] = true;
    }
  }

  const keptLines: string[] = [];
  let adjustedInsertIndex: number | null = null;
  for (let i = 0; i < doc.lines.length; i += 1) {
    if (insertIndex !== null && i === insertIndex && adjustedInsertIndex === null) {
      adjustedInsertIndex = keptLines.length;
    }
    if (!dropLine[i]) {
      keptLines.push(doc.lines[i]);
    }
  }
  if (insertIndex !== null && adjustedInsertIndex === null) {
    adjustedInsertIndex = keptLines.length;
  }

  return { keptLines, removedCount, insertIndex: adjustedInsertIndex };
}

function collapseExcessBlankLines(lines: string[]): string[] {
  const out: string[] = [];
  const state: TomlScanState = {
    mlQuote: null,
    bracketDepth: 0,
    braceDepth: 0,
  };
  let consecutiveBlanks = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (state.mlQuote !== null) {
      out.push(line);
      consecutiveBlanks = 0;
      scanTomlFragment(line, state, idx + 1);
      continue;
    }

    if (line.trim().length === 0) {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1) {
        out.push('');
      }
      continue;
    }

    consecutiveBlanks = 0;
    out.push(line);
    scanTomlFragment(line, state, idx + 1);
  }

  while (out.length > 0 && out[out.length - 1].trim().length === 0) {
    out.pop();
  }
  return out;
}

export function mergeCodexTomlConfig(
  raw: string | null,
  opts: McpEntryOptions,
): { ok: true; nextText: string } | { ok: false; error: string } {
  if (raw === null || raw.trim().length === 0) {
    const block = renderCodexTomlBlock(opts, '\n');
    return { ok: true, nextText: `${block}\n` };
  }

  const parsed = parseAndValidateToml(raw);
  if (!parsed.ok) return parsed;

  const { doc } = parsed;
  if (doc.inlineGuratKeys.length > 0) {
    return { ok: false, error: formatInlineGuratError(doc.inlineGuratKeys[0], 'install') };
  }

  const blockLines = renderCodexTomlBlock(opts, doc.eol).split(doc.eol);
  const { keptLines, removedCount, insertIndex } = stripGuratTomlSections(doc);

  let nextLines: string[];
  if (removedCount > 0 && insertIndex !== null) {
    const before = keptLines.slice(0, insertIndex);
    const after = keptLines.slice(insertIndex);
    const merged: string[] = [...before];
    if (merged.length > 0 && merged[merged.length - 1].trim().length > 0) {
      merged.push('');
    }
    merged.push(...blockLines);
    if (after.length > 0 && after[0].trim().length > 0) {
      merged.push('');
    }
    merged.push(...after);
    nextLines = collapseExcessBlankLines(merged);
  } else {
    const merged: string[] = [...keptLines];
    while (merged.length > 0 && merged[merged.length - 1].trim().length === 0) {
      merged.pop();
    }
    if (merged.length > 0) {
      merged.push('');
    }
    merged.push(...blockLines);
    nextLines = merged;
  }

  return { ok: true, nextText: `${nextLines.join(doc.eol)}${doc.eol}` };
}

export function removeCodexTomlConfig(
  raw: string,
): { ok: true; nextText: string; removed: boolean } | { ok: false; error: string } {
  if (raw.trim().length === 0) {
    return { ok: true, nextText: raw, removed: false };
  }

  const parsed = parseAndValidateToml(raw);
  if (!parsed.ok) return parsed;

  const { doc } = parsed;
  if (doc.inlineGuratKeys.length > 0) {
    return { ok: false, error: formatInlineGuratError(doc.inlineGuratKeys[0], 'uninstall') };
  }

  const { keptLines, removedCount } = stripGuratTomlSections(doc);
  if (removedCount === 0) {
    return { ok: true, nextText: raw, removed: false };
  }

  const cleaned = collapseExcessBlankLines(keptLines);
  const nextText = cleaned.length > 0 ? `${cleaned.join(doc.eol)}${doc.eol}` : '';
  return { ok: true, nextText, removed: true };
}

export function inspectAgentConfig(
  raw: string | null,
  agentId: AgentId,
): { ok: true; hasGurat: boolean } | { ok: false; error: string } {
  if (raw === null || raw.trim().length === 0) {
    return { ok: true, hasGurat: false };
  }
  if (agentId === 'codex') {
    const parsed = parseAndValidateToml(raw);
    if (!parsed.ok) return parsed;
    return {
      ok: true,
      hasGurat:
        parsed.doc.sections.some((sec) => sec.isGurat) ||
        parsed.doc.inlineGuratKeys.length > 0,
    };
  }
  const parsed = parseJsonConfigObject(raw, agentId);
  if (!parsed.ok) return parsed;
  const container = parsed.root[parsed.containerKey];
  const hasGurat =
    isPlainObject(container) && Object.prototype.hasOwnProperty.call(container, 'gurat');
  return { ok: true, hasGurat };
}

async function readOptionalFile(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    if (isErrnoWithCode(err, 'ENOENT')) {
      return null;
    }
    throw err;
  }
}

export function resolveTargetFileMode(
  existingMode: number | null,
  restrictMode: boolean,
): number | undefined {
  if (restrictMode) {
    return 0o600;
  }
  return existingMode !== null ? existingMode & 0o777 : undefined;
}

async function readExistingFileMode(filePath: string): Promise<number | null> {
  if (process.platform === 'win32') {
    return null;
  }
  try {
    const info = await stat(filePath);
    return info.mode & 0o777;
  } catch (err) {
    if (isErrnoWithCode(err, 'ENOENT')) {
      return null;
    }
    throw err;
  }
}

async function writeFileAtomic(
  filePath: string,
  content: string,
  opts: { mode?: number; restrictMode?: boolean } = {},
): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const existingMode = await readExistingFileMode(filePath);
  const targetMode =
    opts.mode !== undefined
      ? opts.mode
      : resolveTargetFileMode(existingMode, Boolean(opts.restrictMode));
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmpPath, content, {
      encoding: 'utf8',
      ...(targetMode !== undefined ? { mode: targetMode } : {}),
    });
    if (process.platform !== 'win32' && targetMode !== undefined) {
      await chmod(tmpPath, targetMode);
    }
    await rename(tmpPath, filePath);
  } catch (err) {
    try {
      await unlink(tmpPath);
    } catch {
      // Ignore cleanup failure for missing temp file.
    }
    throw err;
  }
}

export async function installAgentConfigs(
  opts: InstallAgentConfigsOptions,
): Promise<BatchAgentOperationResult> {
  const origin = normalizeOrigin(opts.origin);
  const targets = resolveAgentTargets({
    homeDir: opts.homeDir,
    platform: opts.platform,
    env: opts.env,
  });
  const selectedIds = opts.agents ? [...opts.agents] : [...ALL_AGENT_IDS];
  const dryRun = Boolean(opts.dryRun);
  const modeUsed = resolveEffectiveMode(opts.mode, opts.customCommand);

  const results: AgentOperationResult[] = [];
  let allOk = true;

  for (const agentId of selectedIds) {
    const target = targets[agentId];
    let raw: string | null;
    try {
      raw = await readOptionalFile(target.configPath);
    } catch (err) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed,
        status: 'error',
        error: `Failed to read config: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
      continue;
    }

    const merged =
      target.format === 'toml'
        ? mergeCodexTomlConfig(raw, { ...opts, origin })
        : mergeJsonMcpConfig(
            raw,
            agentId as Exclude<AgentId, 'codex'>,
            buildAgentMcpEntry(agentId, { ...opts, origin }),
          );

    if (!merged.ok) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed,
        status: 'error',
        error: merged.error,
      });
      continue;
    }

    if (dryRun) {
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed,
        status: 'planned',
        plannedContent: merged.nextText,
      });
      continue;
    }

    try {
      let backupPath: string | undefined;
      await mkdir(dirname(target.configPath), { recursive: true });
      if (raw !== null) {
        const existingMode = await readExistingFileMode(target.configPath);
        backupPath = `${target.configPath}.bak`;
        await copyFile(target.configPath, backupPath);
        if (process.platform !== 'win32' && existingMode !== null) {
          await chmod(backupPath, existingMode);
        }
      }
      const restrictMode = Boolean(cleanApiKey(opts.apiKey));
      await writeFileAtomic(target.configPath, merged.nextText, { restrictMode });
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed,
        status: 'installed',
        ...(backupPath ? { backupPath } : {}),
      });
    } catch (err) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed,
        status: 'error',
        error: `Failed to write config: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
    }
  }

  return { ok: allOk, dryRun, results };
}

export async function uninstallAgentConfigs(
  opts: UninstallAgentConfigsOptions = {},
): Promise<BatchAgentOperationResult> {
  const targets = resolveAgentTargets({
    homeDir: opts.homeDir,
    platform: opts.platform,
    env: opts.env,
  });
  const selectedIds = opts.agents ? [...opts.agents] : [...ALL_AGENT_IDS];
  const dryRun = Boolean(opts.dryRun);

  const results: AgentOperationResult[] = [];
  let allOk = true;

  for (const agentId of selectedIds) {
    const target = targets[agentId];
    let raw: string | null;
    try {
      raw = await readOptionalFile(target.configPath);
    } catch (err) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'error',
        error: `Failed to read config: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
      continue;
    }

    if (raw === null) {
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'unchanged',
      });
      continue;
    }

    const removed =
      target.format === 'toml'
        ? removeCodexTomlConfig(raw)
        : removeJsonMcpConfig(raw, agentId as Exclude<AgentId, 'codex'>);

    if (!removed.ok) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'error',
        error: removed.error,
      });
      continue;
    }

    if (!removed.removed) {
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'unchanged',
      });
      continue;
    }

    if (dryRun) {
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'planned',
        plannedContent: removed.nextText,
      });
      continue;
    }

    try {
      const existingMode = await readExistingFileMode(target.configPath);
      const backupPath = `${target.configPath}.bak`;
      await copyFile(target.configPath, backupPath);
      if (process.platform !== 'win32' && existingMode !== null) {
        await chmod(backupPath, existingMode);
      }
      await writeFileAtomic(target.configPath, removed.nextText);
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'uninstalled',
        backupPath,
      });
    } catch (err) {
      allOk = false;
      results.push({
        agentId,
        displayName: target.displayName,
        configPath: target.configPath,
        format: target.format,
        modeUsed: target.preferredMode,
        status: 'error',
        error: `Failed to write config: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
    }
  }

  return { ok: allOk, dryRun, results };
}

export function formatPrintConfigs(opts: McpEntryOptions): string {
  const origin = normalizeOrigin(opts.origin);
  const mcpUrl = `${origin}/api/mcp`;
  const effectiveMode = resolveEffectiveMode(opts.mode, opts.customCommand);
  const apiKey = cleanApiKey(opts.apiKey);
  const stdio = resolveStdioInvocation(origin, opts.cliScriptPath, opts.customCommand);

  const genericHttpEntry: Record<string, unknown> = {
    url: mcpUrl,
    ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
  };
  const genericStdioEntry: Record<string, unknown> = {
    command: stdio.command,
    args: stdio.args,
    ...(apiKey ? { env: { GURAT_API_KEY: apiKey } } : {}),
  };
  const genericEntry = effectiveMode === 'http' ? genericHttpEntry : genericStdioEntry;

  const sections: string[] = [];

  for (const agentId of ALL_AGENT_IDS) {
    if (agentId === 'codex') {
      sections.push(`# Codex (~/.codex/config.toml)\n${renderCodexTomlBlock({ ...opts, origin }, '\n')}`);
      continue;
    }
    const labelMap: Record<Exclude<AgentId, 'codex'>, string> = {
      claude: 'Claude Code (~/.claude.json)',
      antigravity: 'Antigravity (~/.gemini/antigravity/mcp_config.json)',
      opencode: 'OpenCode (~/.config/opencode/opencode.json or %APPDATA%\\opencode\\opencode.json)',
      droid: 'Droid CLI (~/.factory/mcp.json)',
    };
    const containerKey = getJsonContainerKey(agentId);
    const payload =
      agentId === 'opencode'
        ? {
            $schema: 'https://opencode.ai/config.json',
            [containerKey]: { gurat: buildAgentMcpEntry(agentId, { ...opts, origin }) },
          }
        : {
            [containerKey]: { gurat: buildAgentMcpEntry(agentId, { ...opts, origin }) },
          };
    sections.push(`# ${labelMap[agentId]}\n${JSON.stringify(payload, null, 2)}`);
  }

  sections.push(
    `# Cursor (~/.cursor/mcp.json)\n${JSON.stringify({ mcpServers: { gurat: genericEntry } }, null, 2)}`,
  );
  sections.push(
    `# Windsurf (~/.codeium/windsurf/mcp_config.json)\n${JSON.stringify(
      { mcpServers: { gurat: effectiveMode === 'http' ? { serverUrl: mcpUrl, ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}) } : genericStdioEntry } },
      null,
      2,
    )}`,
  );
  sections.push(
    `# Cline (cline_mcp_settings.json)\n${JSON.stringify(
      {
        mcpServers: {
          gurat:
            effectiveMode === 'http'
              ? { type: 'streamableHttp', url: mcpUrl, ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}) }
              : genericStdioEntry,
        },
      },
      null,
      2,
    )}`,
  );
  const zedConfig =
    effectiveMode === 'http'
      ? {
          context_servers: {
            gurat: {
              url: mcpUrl,
              ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
            },
          },
        }
      : {
          context_servers: {
            gurat: {
              command: {
                path: stdio.command,
                args: stdio.args,
                ...(apiKey ? { env: { GURAT_API_KEY: apiKey } } : {}),
              },
            },
          },
        };
  sections.push(`# Zed (~/.config/zed/settings.json)\n${JSON.stringify(zedConfig, null, 2)}`);

  return `${sections.join('\n\n')}\n`;
}
