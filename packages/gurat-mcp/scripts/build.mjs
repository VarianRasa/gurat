import { execFileSync } from 'node:child_process';
import { chmod, mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_DIR = resolve(SCRIPT_DIR, '..');
const REPO_ROOT = resolve(PKG_DIR, '..', '..');
const TSCONFIG_PATH = resolve(PKG_DIR, 'tsconfig.json');
const TSC_BIN = resolve(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const ENTRY_FILE = resolve(PKG_DIR, 'src', 'cli.ts');
const OUT_FILE = resolve(PKG_DIR, 'dist', 'cli.mjs');
const EM_DASH = '\u2014';

async function main() {
  console.log('[mcp:build] Typechecking packages/gurat-mcp...');
  execFileSync(process.execPath, [TSC_BIN, '-p', TSCONFIG_PATH, '--noEmit'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  console.log('[mcp:build] Bundling standalone CLI to packages/gurat-mcp/dist/cli.mjs...');
  await mkdir(dirname(OUT_FILE), { recursive: true });

  const bundle = await rolldown({
    input: ENTRY_FILE,
    platform: 'node',
    external: (id) => id.startsWith('node:'),
    resolve: {
      alias: {
        '@': resolve(REPO_ROOT, 'src'),
      },
    },
  });

  try {
    await bundle.write({
      file: OUT_FILE,
      format: 'esm',
      banner: '#!/usr/bin/env node',
      codeSplitting: false,
    });
  } finally {
    await bundle.close();
  }

  if (process.platform !== 'win32') {
    await chmod(OUT_FILE, 0o755);
  }

  const text = await readFile(OUT_FILE, 'utf8');
  if (!text.startsWith('#!/usr/bin/env node')) {
    throw new Error('Bundle is missing #!/usr/bin/env node shebang.');
  }
  if (text.includes('../../src')) {
    throw new Error('Bundle unexpectedly contains a relative "../../src" import.');
  }
  if (text.includes(EM_DASH)) {
    throw new Error('Bundle unexpectedly contains an em dash character.');
  }
  if (/npx\s+(-y\s+)?gurat-mcp/i.test(text)) {
    throw new Error('Bundle unexpectedly references unpublished "npx gurat-mcp".');
  }

  const info = await stat(OUT_FILE);
  const kb = (info.size / 1024).toFixed(1);
  console.log(`[mcp:build] Done: ${OUT_FILE} (${kb} KB)`);
}

main().catch((err) => {
  console.error('[mcp:build] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
