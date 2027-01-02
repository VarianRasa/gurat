import { afterEach, describe, expect, it, vi } from 'vitest';
import {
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

  it('normalizes Google Drive, Dropbox, and GitHub blob links to direct download URLs', () => {
    const gdrive = normalizeCloudBrushUrl(
      new URL('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    );
    expect(gdrive.toString()).toBe(
      'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz',
    );

    const dropbox = normalizeCloudBrushUrl(
      new URL('https://www.dropbox.com/s/abc123/my-brushes.brushset?dl=0'),
    );
    expect(dropbox.searchParams.get('dl')).toBe('1');

    const github = normalizeCloudBrushUrl(
      new URL('https://github.com/artist/brushes/blob/main/ink.kpp'),
    );
    expect(github.toString()).toBe(
      'https://raw.githubusercontent.com/artist/brushes/main/ink.kpp',
    );
  });

  it('returns binary file with filename header for direct brush downloads', async () => {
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

    const res = await fetchBrushUrlPost({ request: req, env: { APP_ORIGIN: 'https://gurat.pages.dev' }, params: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Gurat-Brush-Kind')).toBe('file');
    expect(res.headers.get('X-Gurat-Brush-Filename')).toBe('anime-ink.bundle');
    expect((await res.arrayBuffer()).byteLength).toBe(fakeBrushBytes.byteLength);
  });

  it('returns webpage metadata when the QR URL points to an HTML download page', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<!doctype html><html><head><title>Krita Brush Bundle &amp; Pack</title></head><body>Download</body></html>', {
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
      body: JSON.stringify({ url: 'https://www.creativefabrica.com/subscriptions/graphics/add-ons/brushes/' }),
    });

    const res = await fetchBrushUrlPost({ request: req, env: { APP_ORIGIN: 'https://gurat.pages.dev' }, params: {} });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { kind: string; host: string; pageTitle: string | null };
    expect(data.kind).toBe('webpage');
    expect(data.host).toBe('www.creativefabrica.com');
    expect(data.pageTitle).toBe('Krita Brush Bundle & Pack');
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

    const res = await fetchBrushUrlPost({ request: req, env: { APP_ORIGIN: 'https://gurat.pages.dev' }, params: {} });
    expect(res.status).toBe(400);
  });
});
