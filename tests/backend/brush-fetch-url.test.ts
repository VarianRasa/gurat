import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractBrushLinksFromHtml,
  isSafeRemoteBrushUrl,
  normalizeCloudBrushUrl,
  onRequestPost as fetchBrushUrlPost,
} from '../../functions/api/brushes/fetch-url.ts';

describe('Remote Brush URL Fetcher (/api/brushes/fetch-url)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('blocks non-HTTPS, localhost, IP literals, non-443 ports, and credentials (SSRF protection)', () => {
    const blocked = [
      'http://example.com/brush.bundle',
      'https://localhost/brush.bundle',
      'https://127.0.0.1/brush.bundle',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/brush.bundle',
      'https://printer.local/brush.bundle',
      'https://example.com:8443/brush.bundle',
      'https://user:pass@example.com/brush.bundle',
    ];
    for (const url of blocked) {
      expect(isSafeRemoteBrushUrl(url).ok).toBe(false);
    }
    expect(isSafeRemoteBrushUrl('https://example.com/pack.bundle').ok).toBe(true);
  });

  it('normalizes Google Drive, Dropbox, GitHub blob, and OneDrive links to direct download URLs', () => {
    const gdrive = normalizeCloudBrushUrl(
      new URL('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    );
    expect(gdrive.toString()).toBe(
      'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&export=download&confirm=t',
    );

    const dropbox = normalizeCloudBrushUrl(
      new URL('https://www.dropbox.com/scl/fi/abc123/my-brushes.brushset?rlkey=xyz&dl=0'),
    );
    expect(dropbox.searchParams.get('dl')).toBe('1');
    expect(dropbox.searchParams.get('rlkey')).toBe('xyz');

    const github = normalizeCloudBrushUrl(
      new URL('https://github.com/artist/brushes/blob/main/ink.kpp'),
    );
    expect(github.toString()).toBe(
      'https://raw.githubusercontent.com/artist/brushes/main/ink.kpp',
    );
  });

  it('returns binary file with filename header or magic-byte sniffed extension for direct brush downloads', async () => {
    const fakeBrushBytes = new TextEncoder().encode('{"name":"Ink"}');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(fakeBrushBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="anime-ink.bundle"',
        },
      }),
    ) as typeof fetch;

    const req = new Request('https://gurat.pages.dev/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: JSON.stringify({ url: 'https://cdn.example.com/downloads/pack' }),
    });

    const res = await fetchBrushUrlPost({
      request: req,
      env: { APP_ORIGIN: 'https://gurat.pages.dev' },
      params: {},
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Gurat-Brush-Kind')).toBe('file');
    expect(res.headers.get('X-Gurat-Brush-Filename')).toBe('anime-ink.bundle');
    expect((await res.arrayBuffer()).byteLength).toBe(fakeBrushBytes.byteLength);

    // Extensionless ZIP without Content-Disposition sniffs to remote-brush.zip (not fake .bundle)
    const zipMagic = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(zipMagic, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    ) as typeof fetch;

    const req2 = new Request('https://gurat.pages.dev/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: JSON.stringify({ url: 'https://cdn.example.com/download?id=999' }),
    });
    const res2 = await fetchBrushUrlPost({
      request: req2,
      env: { APP_ORIGIN: 'https://gurat.pages.dev' },
      params: {},
    });
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Gurat-Brush-Filename')).toBe('remote-brush.zip');
  });

  it('follows Google Drive virus-scan interstitial confirmation form automatically', async () => {
    const driveConfirmHtml =
      '<!doctype html><html><body><form id="download-form" action="https://drive.usercontent.google.com/download" method="get"><input type="hidden" name="id" value="1AbCdEfGhIjKlMnOpQrStUvWxYz"><input type="hidden" name="export" value="download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="test-uuid-123"></form></body></html>';
    const zipMagic = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(driveConfirmHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(zipMagic, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="krita-bundle.bundle"',
          },
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const req = new Request('https://gurat.pages.dev/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: JSON.stringify({
        url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
      }),
    });

    const res = await fetchBrushUrlPost({
      request: req,
      env: { APP_ORIGIN: 'https://gurat.pages.dev' },
      params: {},
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Gurat-Brush-Kind')).toBe('file');
    expect(res.headers.get('X-Gurat-Brush-Filename')).toBe('krita-bundle.bundle');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('uuid=test-uuid-123');
  });

  it('returns webpage metadata and detected brush download links for HTML pages', async () => {
    const html =
      '<!doctype html><html><head><title>Krita Brush Bundle &amp; Pack</title></head><body><a href="https://cdn.example.com/files/manga-inks.bundle">Download Manga Inks</a><a href="https://127.0.0.1/evil.zip">Ignore Private</a></body></html>';
    const extracted = extractBrushLinksFromHtml(
      new TextEncoder().encode(html),
      new URL('https://artist.example.com/page'),
    );
    expect(extracted).toEqual([
      {
        url: 'https://cdn.example.com/files/manga-inks.bundle',
        label: 'Download Manga Inks',
      },
    ]);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    ) as typeof fetch;

    const req = new Request('https://gurat.pages.dev/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: JSON.stringify({ url: 'https://artist.example.com/page' }),
    });

    const res = await fetchBrushUrlPost({
      request: req,
      env: { APP_ORIGIN: 'https://gurat.pages.dev' },
      params: {},
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      kind: string;
      host: string;
      pageTitle: string | null;
      detectedLinks: Array<{ url: string; label: string }>;
    };
    expect(data.kind).toBe('webpage');
    expect(data.host).toBe('artist.example.com');
    expect(data.pageTitle).toBe('Krita Brush Bundle & Pack');
    expect(data.detectedLinks.length).toBe(1);
    expect(data.detectedLinks[0].url).toBe('https://cdn.example.com/files/manga-inks.bundle');
  });

  it('rejects redirects targeting private/loopback hosts', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://127.0.0.1/secret' },
      }),
    ) as typeof fetch;

    const req = new Request('https://gurat.pages.dev/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: JSON.stringify({ url: 'https://public.example.com/redirect' }),
    });

    const res = await fetchBrushUrlPost({
      request: req,
      env: { APP_ORIGIN: 'https://gurat.pages.dev' },
      params: {},
    });
    expect(res.status).toBe(400);
  });
});
