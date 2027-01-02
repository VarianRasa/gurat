import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELEASES_JSON_PATH = path.resolve(__dirname, 'src/data/releases.json');

interface RawReleasesFile {
  releases?: Array<{ version?: string }>;
}

function readReleasesFile(): { latestVersion: string; releases: unknown[] } {
  const raw = fs.readFileSync(RELEASES_JSON_PATH, 'utf8');
  const parsed = JSON.parse(raw) as RawReleasesFile;
  const releases = Array.isArray(parsed.releases) ? parsed.releases : [];
  const latestVersion =
    typeof releases[0]?.version === 'string' && releases[0].version.trim()
      ? releases[0].version.trim()
      : '2.5.0';
  return { latestVersion, releases };
}

function guratReleaseManifestPlugin(): Plugin {
  let resolvedBuildId = 'dev';

  return {
    name: 'gurat-release-manifest',
    config(_config, env) {
      const { latestVersion } = readReleasesFile();
      resolvedBuildId =
        env.command === 'build'
          ? `v${latestVersion}-${Date.now().toString(36)}`
          : `dev-${latestVersion}`;
      return {
        define: {
          __GURAT_BUILD_ID__: JSON.stringify(resolvedBuildId),
        },
      };
    },
    configureServer(server) {
      server.middlewares.use('/release-manifest.json', (_req, res) => {
        const { latestVersion, releases } = readReleasesFile();
        const payload = JSON.stringify(
          {
            latestVersion,
            buildId: resolvedBuildId,
            releases,
          },
          null,
          2,
        );
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.end(payload);
      });
    },
    generateBundle() {
      const { latestVersion, releases } = readReleasesFile();
      this.emitFile({
        type: 'asset',
        fileName: 'release-manifest.json',
        source: JSON.stringify(
          {
            latestVersion,
            buildId: resolvedBuildId,
            releases,
          },
          null,
          2,
        ),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), guratReleaseManifestPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-three',
              test: /[\\/]node_modules[\\/](three|three-mesh-bvh)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
});
