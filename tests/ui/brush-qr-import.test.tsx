// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { classifyQrPayload } from '../../src/storage/BrushQrImporter';
import { serializeBrushFile } from '../../src/storage/BrushSerializer';
import { importExternalBrushBuffer } from '../../src/storage/ExternalBrushImporter';
import { createZipArchive } from '../../src/storage/ZipArchive';
import { BrushQrImportModal } from '../../src/ui/components/BrushQrImportModal';
import type { CustomBrushDefinition } from '../../src/engine/core/types';

function makeSampleBrush(): CustomBrushDefinition {
  return {
    id: 'custom-qr-ink',
    name: 'QR Sketch Ink',
    category: 'custom',
    isBuiltIn: false,
    builder: 'textured-ribbon',
    grainTextureId: 'pencil',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.06,
    defaultOpacity: 0.95,
    taperStart: 0.15,
    taperEnd: 0.2,
    spacing: 0.25,
    pressureSizeInfluence: 0.7,
    pressureOpacityInfluence: 0.2,
    description: 'Sample QR brush',
  };
}

describe('QR brush payload classification, ZIP pack import, and BrushQrImportModal', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('classifies HTTPS URLs, www links, embedded Gurat brush JSON, and plain text accurately', () => {
    const urlRes = classifyQrPayload('https://www.creativefabrica.com/brushes/pack');
    expect(urlRes.kind).toBe('url');
    if (urlRes.kind === 'url') {
      expect(urlRes.host).toBe('www.creativefabrica.com');
    }

    const wwwRes = classifyQrPayload('www.example.com/my.bundle');
    expect(wwwRes.kind).toBe('url');
    if (wwwRes.kind === 'url') {
      expect(wwwRes.url).toBe('https://www.example.com/my.bundle');
    }

    const brushJson = serializeBrushFile(makeSampleBrush());
    const embeddedRes = classifyQrPayload(brushJson);
    expect(embeddedRes.kind).toBe('embedded-brush');

    const uriRes = classifyQrPayload(`guratbrush:${btoa(brushJson)}`);
    expect(uriRes.kind).toBe('embedded-brush');

    const plainRes = classifyQrPayload('Hello artists');
    expect(plainRes.kind).toBe('text');
  });

  it('extracts supported brush files wrapped inside a generic .zip download pack', async () => {
    const brushJson = serializeBrushFile(makeSampleBrush());
    const zipBytes = createZipArchive([
      {
        name: 'pack/qr-sketch-ink.guratbrush',
        data: new TextEncoder().encode(brushJson),
      },
      {
        name: '__MACOSX/._qr-sketch-ink.guratbrush',
        data: new Uint8Array([0, 1, 2]),
      },
    ]);
    const buf = new ArrayBuffer(zipBytes.byteLength);
    new Uint8Array(buf).set(zipBytes);

    const parsed = await importExternalBrushBuffer('artist-brushes.zip', buf);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.candidates.length).toBe(1);
      expect(parsed.candidates[0].name).toBe('QR Sketch Ink');
    }
  });

  it('downloads direct brush file links and shows actionable download page card for HTML links', async () => {
    const onClose = vi.fn();
    const onImportBrushFile = vi.fn();
    const onOpenFilePicker = vi.fn();

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          kind: 'webpage',
          finalUrl: 'https://www.creativefabrica.com/subscriptions/graphics/add-ons/brushes/',
          host: 'www.creativefabrica.com',
          pageTitle: 'Krita Brush Bundle',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    render(
      <BrushQrImportModal
        open={true}
        onClose={onClose}
        onImportBrushFile={onImportBrushFile}
        onOpenFilePicker={onOpenFilePicker}
      />,
    );

    // Switch to Direct Link / Code tab and submit a storefront page URL
    fireEvent.click(screen.getByRole('tab', { name: /direct link \/ code/i }));
    const input = screen.getByLabelText(/brush download url or embedded code/i);
    fireEvent.change(input, {
      target: { value: 'https://www.creativefabrica.com/subscriptions/graphics/add-ons/brushes/' },
    });
    fireEvent.click(screen.getByRole('button', { name: /download & import/i }));

    expect(await screen.findByText('Krita Brush Bundle')).toBeTruthy();
    const openLink = screen.getByRole('link', { name: /open download page/i });
    expect(openLink.getAttribute('href')).toBe(
      'https://www.creativefabrica.com/subscriptions/graphics/add-ons/brushes/',
    );

    // Clicking Import Downloaded File closes modal and opens file picker
    fireEvent.click(screen.getByRole('button', { name: /import downloaded file/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenFilePicker).toHaveBeenCalledTimes(1);

    // Direct brush binary download hands off File directly to onImportBrushFile
    onClose.mockClear();
    const sampleBytes = new TextEncoder().encode(serializeBrushFile(makeSampleBrush()));
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(sampleBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Gurat-Brush-Kind': 'file',
          'X-Gurat-Brush-Filename': 'qr-sketch-ink.guratbrush',
          'X-Gurat-Brush-Final-Url': 'https://cdn.example.com/qr-sketch-ink.guratbrush',
        },
      }),
    ) as typeof fetch;

    fireEvent.change(input, {
      target: { value: 'https://cdn.example.com/qr-sketch-ink.guratbrush' },
    });
    fireEvent.click(screen.getByRole('button', { name: /download & import/i }));

    await waitFor(() => {
      expect(onImportBrushFile).toHaveBeenCalledTimes(1);
    });
    expect((onImportBrushFile.mock.calls[0][0] as File).name).toBe('qr-sketch-ink.guratbrush');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
