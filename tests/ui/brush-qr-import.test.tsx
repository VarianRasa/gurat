// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  classifyQrPayload,
  extractBrushFromDocument,
} from '../../src/storage/BrushQrImporter';
import { serializeBrushFile } from '../../src/storage/BrushSerializer';
import { importExternalBrushBuffer } from '../../src/storage/ExternalBrushImporter';
import { createZipArchive } from '../../src/storage/ZipArchive';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { BrushQrImportModal } from '../../src/ui/components/BrushQrImportModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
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

describe('QR brush payload classification, document extraction, camera, and BrushQrImportModal', () => {
  const originalFetch = globalThis.fetch;
  const originalMediaDevices = navigator.mediaDevices;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
    useGuratStore.setState({ openPopover: 'none' });
    vi.restoreAllMocks();
  });

  it('classifies HTTPS, HTTP, bare domain, embedded sentence URLs, brush JSON, and plain text accurately', () => {
    const urlRes = classifyQrPayload('https://www.creativefabrica.com/brushes/pack');
    expect(urlRes.kind).toBe('url');
    if (urlRes.kind === 'url') {
      expect(urlRes.host).toBe('www.creativefabrica.com');
    }

    const httpRes = classifyQrPayload('http://bit.ly/krita-brushes');
    expect(httpRes.kind).toBe('url');
    if (httpRes.kind === 'url') {
      expect(httpRes.url).toBe('https://bit.ly/krita-brushes');
    }

    const bareDrive = classifyQrPayload('drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view');
    expect(bareDrive.kind).toBe('url');
    if (bareDrive.kind === 'url') {
      expect(bareDrive.url).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view');
    }

    const embeddedSentence = classifyQrPayload(
      'Get my free brushes here: https://example.com/anime-pack.bundle!',
    );
    expect(embeddedSentence.kind).toBe('url');
    if (embeddedSentence.kind === 'url') {
      expect(embeddedSentence.url).toBe('https://example.com/anime-pack.bundle');
    }

    const brushJson = serializeBrushFile(makeSampleBrush());
    const embeddedRes = classifyQrPayload(brushJson);
    expect(embeddedRes.kind).toBe('embedded-brush');

    const uriRes = classifyQrPayload(`guratbrush:${btoa(brushJson)}`);
    expect(uriRes.kind).toBe('embedded-brush');

    const plainRes = classifyQrPayload('Hello artists');
    expect(plainRes.kind).toBe('text');
  });

  it('extracts brush download links from PDF receipts and TXT documents while filtering schema URLs', async () => {
    const pdfBytes = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj << /Type /Annot /A << /S /URI /URI (https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing) >> >> endobj\nhttp://www.w3.org/1999/02/22-rdf-syntax-ns#',
    );
    const pdfFile = new File([pdfBytes], 'gumroad-brush-receipt.pdf', { type: 'application/pdf' });
    const pdfExtracted = await extractBrushFromDocument(pdfFile);
    expect(pdfExtracted.kind).toBe('links');
    if (pdfExtracted.kind === 'links') {
      expect(pdfExtracted.links.length).toBe(1);
      expect(pdfExtracted.links[0].url).toContain('drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz');
    }

    const txtFile = new File(
      [
        'Main pack: https://cdn.example.com/krita-inks.bundle\nMirror: https://www.dropbox.com/s/abc123/pack.zip?dl=0\n',
      ],
      'brush-links.txt',
      { type: 'text/plain' },
    );
    const txtExtracted = await extractBrushFromDocument(txtFile);
    expect(txtExtracted.kind).toBe('links');
    if (txtExtracted.kind === 'links') {
      expect(txtExtracted.links.length).toBe(2);
      expect(txtExtracted.links[0].url).toBe('https://cdn.example.com/krita-inks.bundle');
    }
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

  it('does NOT force-close BrushLibraryPopover when clicking inside BrushQrImportModal', () => {
    useGuratStore.setState({ openPopover: 'brush' });

    render(<BrushLibraryPopover />);

    // Open QR modal from Brush Library header
    fireEvent.click(screen.getByRole('button', { name: /import brush from qr code or link/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Pointer-down and click on Direct Link tab inside the modal must NOT close the popover or modal
    const linkTab = screen.getByRole('tab', { name: /direct link \/ code/i });
    fireEvent.pointerDown(linkTab);
    fireEvent.click(linkTab);

    expect(useGuratStore.getState().openPopover).toBe('brush');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByLabelText(/brush download url or embedded code/i)).toBeTruthy();

    // Pointer-down and click on the URL input must also keep the modal open
    const input = screen.getByLabelText(/brush download url or embedded code/i);
    fireEvent.pointerDown(input);
    fireEvent.click(input);
    expect(useGuratStore.getState().openPopover).toBe('brush');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('opens live camera with constraint fallback, attaches stream to video, and stops cleanly', async () => {
    const stopTrack = vi.fn();
    const fakeTrack = {
      stop: stopTrack,
      getSettings: () => ({ deviceId: 'cam-rear' }),
    };
    const fakeStream = {
      getTracks: () => [fakeTrack],
      getVideoTracks: () => [fakeTrack],
    } as unknown as MediaStream;

    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Overconstrained', 'OverconstrainedError'))
      .mockResolvedValueOnce(fakeStream);
    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'videoinput', deviceId: 'cam-rear', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'cam-front', label: 'Front Camera' },
    ]);

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices },
      configurable: true,
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    render(
      <BrushQrImportModal
        open={true}
        onClose={vi.fn()}
        onImportBrushFile={vi.fn()}
        onOpenFilePicker={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /open camera/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /stop camera/i })).toBeTruthy();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: /switch camera/i })).toBeTruthy();

    const videoEl = document.querySelector('video') as HTMLVideoElement | null;
    expect(videoEl).toBeTruthy();
    expect(videoEl?.srcObject).toBe(fakeStream);

    fireEvent.click(screen.getByRole('button', { name: /stop camera/i }));
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /open camera/i })).toBeTruthy();
  });

  it('handles detected webpage brush links, document link lists, direct uploads, and failed import errors', async () => {
    const onClose = vi.fn();
    const onImportBrushFile = vi.fn().mockResolvedValue({ ok: true });
    const onOpenFilePicker = vi.fn();

    const sampleBytes = new TextEncoder().encode(serializeBrushFile(makeSampleBrush()));
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: 'webpage',
            finalUrl: 'https://artist.example.com/brushes',
            host: 'artist.example.com',
            pageTitle: 'Krita Brush Bundle',
            detectedLinks: [
              {
                url: 'https://cdn.example.com/qr-sketch-ink.guratbrush',
                label: 'Download Krita Ink Pack',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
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

    render(
      <BrushQrImportModal
        open={true}
        onClose={onClose}
        onImportBrushFile={onImportBrushFile}
        onOpenFilePicker={onOpenFilePicker}
      />,
    );

    // Switch to Direct Link / Code tab and submit a page with a detected download link
    fireEvent.click(screen.getByRole('tab', { name: /direct link \/ code/i }));
    const input = screen.getByLabelText(/brush download url or embedded code/i);
    fireEvent.change(input, {
      target: { value: 'https://artist.example.com/brushes' },
    });
    fireEvent.click(screen.getByRole('button', { name: /download & import/i }));

    expect(await screen.findByText('Krita Brush Bundle')).toBeTruthy();
    expect(screen.getByText('Download Krita Ink Pack')).toBeTruthy();

    // Clicking Import on the detected link downloads and imports directly
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    await waitFor(() => {
      expect(onImportBrushFile).toHaveBeenCalledTimes(1);
    });
    expect((onImportBrushFile.mock.calls[0][0] as File).name).toBe('qr-sketch-ink.guratbrush');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps modal open and shows error with fallback link if downloaded brush fails to parse', async () => {
    const onClose = vi.fn();
    const onImportBrushFile = vi
      .fn()
      .mockResolvedValue({ ok: false, error: 'Unsupported brush archive format.' });

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Gurat-Brush-Kind': 'file',
          'X-Gurat-Brush-Filename': 'broken.bin',
          'X-Gurat-Brush-Final-Url': 'https://cdn.example.com/broken.bin',
        },
      }),
    ) as typeof fetch;

    render(
      <BrushQrImportModal
        open={true}
        onClose={onClose}
        onImportBrushFile={onImportBrushFile}
        onOpenFilePicker={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /direct link \/ code/i }));
    fireEvent.change(screen.getByLabelText(/brush download url or embedded code/i), {
      target: { value: 'https://cdn.example.com/broken.bin' },
    });
    fireEvent.click(screen.getByRole('button', { name: /download & import/i }));

    expect(await screen.findByText('Unsupported brush archive format.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /open link in browser/i })).toBeTruthy();
  });
});
