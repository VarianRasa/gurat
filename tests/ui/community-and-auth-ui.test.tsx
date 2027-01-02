import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brushRegistry } from '../../src/engine/brushes/BrushRegistry';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../src/engine/core/GuratEngine';
import { createDefaultMaterial, createDefaultProject, type CustomBrushDefinition } from '../../src/engine/core/types';
import { serializeBrushFile } from '../../src/storage/BrushSerializer';
import * as communityApi from '../../src/services/communityApi';
import { AuthModal } from '../../src/ui/components/AuthModal';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { CommunityHubModal } from '../../src/ui/components/CommunityHubModal';
import { PublishCommunityModal } from '../../src/ui/components/PublishCommunityModal';
import { TopBar } from '../../src/ui/components/TopBar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const sourceModules = import.meta.glob<string>(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/services/**/*.{ts,tsx}', '../../src/App.tsx'],
  { eager: true, query: '?raw', import: 'default' },
);

const MOCK_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const MOCK_BLUR_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQDwAEhQGAhA==';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function htmlFallbackResponse(): Response {
  return new Response('<!doctype html><html><body>Gurat SPA</body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function createMockUser(overrides: Partial<communityApi.AuthUser> = {}): communityApi.AuthUser {
  return {
    id: 'user-1',
    username: 'sari_art',
    displayName: 'Sari Pratama',
    email: 'sari@example.com',
    emailVerified: false,
    avatarUrl: null,
    bio: '3D ink and architectural sketcher.',
    role: 'user',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function createMockBrush(
  overrides: Partial<CustomBrushDefinition> = {},
): CustomBrushDefinition {
  return {
    id: 'custom-sumi-wash',
    name: 'Sumi Wash Ribbon',
    category: 'custom',
    description: 'Soft tapered wash brush',
    builder: 'textured-ribbon',
    grainTextureId: 'ink-wash',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.08,
    defaultOpacity: 0.85,
    taperStart: 0.14,
    taperEnd: 0.18,
    isBuiltIn: false,
    createdAt: 1700000000000,
    ...overrides,
  };
}

function createMockArtwork(
  overrides: Partial<communityApi.CommunityArtwork> = {},
): communityApi.CommunityArtwork {
  return {
    id: 'art-1',
    authorId: 'creator-1',
    author: {
      id: 'creator-1',
      username: 'budi3d',
      displayName: 'Budi Santoso',
      avatarUrl: null,
    },
    title: 'Lantern Courtyard',
    description: 'Warm spatial sketch study',
    tags: ['architecture'],
    accessLevel: 'free',
    isUnlocked: true,
    previewUrl: '/api/community/artworks/art-1/preview',
    thumbnailUrl: '/api/community/artworks/art-1/thumbnail',
    downloadUrl: '/api/community/artworks/art-1/download',
    strokeCount: 42,
    downloadsCount: 7,
    likesCount: 3,
    likedByMe: false,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

function createMockCommunityBrush(
  overrides: Partial<communityApi.CommunityBrush> = {},
): communityApi.CommunityBrush {
  return {
    id: 'brush-1',
    authorId: 'creator-1',
    author: {
      id: 'creator-1',
      username: 'budi3d',
      displayName: 'Budi Santoso',
      avatarUrl: null,
    },
    name: 'Bamboo Ink Nib',
    category: 'ink',
    description: 'Crisp calligraphic taper',
    accessLevel: 'free',
    isUnlocked: true,
    previewUrl: '/api/community/brushes/brush-1/preview',
    downloadUrl: '/api/community/brushes/brush-1/download',
    downloadsCount: 12,
    likesCount: 5,
    likedByMe: false,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...overrides,
  };
}

function createMockEngine(initial: Partial<EngineSnapshot> = {}) {
  const snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    projectName: 'Shibuya Sketch',
    strokeCount: 14,
    ...initial,
  };
  const engine = {
    getSnapshot: vi.fn(() => snapshot),
    events: {
      on: vi.fn(() => () => {}),
    },
    captureThumbnail: vi.fn(() => MOCK_PNG),
    getExportableProject: vi.fn((opts?: { stripLockedBrushes?: boolean }) => {
      const base = createDefaultProject('proj-1', 'Shibuya Sketch');
      if (opts?.stripLockedBrushes) {
        return { ...base, customBrushes: [] };
      }
      return {
        ...base,
        customBrushes: [createMockBrush({ id: 'locked-1', lockedSource: true })],
      };
    }),
    setBrush: vi.fn(),
    refreshBrushes: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    setTool: vi.fn(),
  } as unknown as GuratEngine;
  return { engine, snapshot };
}

describe('Community Hub, AuthModal, PublishCommunityModal & TopBar integration', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    brushRegistry.setUserBrushes([]);
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      theme: 'light',
      handedness: 'right',
      settingsOpen: false,
      toastMessage: null,
      currentUser: null,
      authProviders: {
        email: true,
        google: false,
        github: false,
        payments: { stripe: false, midtrans: false, sandbox: true },
        backendReady: true,
        storageReady: true,
      },
      authModalOpen: false,
      authModalMode: 'login',
      communityOpen: false,
      communityInitialTab: 'artworks',
      communityCreatorUsername: null,
      publishModalOpen: false,
      publishInitialKind: 'artwork',
      publishInitialBrushId: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    brushRegistry.setUserBrushes([]);
  });

  it('has zero em dashes across src/ui/, src/services/, and src/App.tsx', () => {
    const offenders: string[] = [];
    for (const [path, content] of Object.entries(sourceModules)) {
      if (content.includes('\u2014')) {
        offenders.push(path);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('handles HTML fallback and plain 404 responses from static vite preview gracefully without crashing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(htmlFallbackResponse());

    await expect(communityApi.fetchAuthProviders()).rejects.toMatchObject({
      name: 'CommunityApiError',
      code: 'offline_preview',
      status: 503,
      message:
        'Community backend is offline in local preview mode. Local 3D sketching and Custom Brushes remain fully available.',
    });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));
    await expect(communityApi.listCommunityArtworks()).rejects.toMatchObject({
      name: 'CommunityApiError',
      code: 'offline_preview',
      status: 503,
      message:
        'Community backend is offline in local preview mode. Local 3D sketching and Custom Brushes remain fully available.',
    });

    expect(communityApi.formatAuthErrorMessage('unverified_email_collision')).toMatch(
      /sign in with your password first/i,
    );
  });

  it('AuthModal handles Sign In, Register, honest disabled OAuth notice, and Escape close', async () => {
    const user = createMockUser();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/login' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ identifier: 'sari@example.com', password: 'secretpassword' });
        return jsonResponse({ user });
      }
      if (url === '/api/auth/register' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.username).toBe('new_artist');
        return jsonResponse({ user: createMockUser({ username: 'new_artist' }) }, 201);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    useGuratStore.setState({ authModalOpen: true, authModalMode: 'login' });
    render(<AuthModal />);

    // OAuth buttons are honestly disabled when unconfigured
    const googleBtn = screen.getByRole('button', { name: /continue with google/i });
    const githubBtn = screen.getByRole('button', { name: /continue with github/i });
    expect((googleBtn as HTMLButtonElement).disabled).toBe(true);
    expect((githubBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/oauth keys not configured yet/i)).toBeTruthy();

    // Sign in form submit
    fireEvent.change(screen.getByLabelText(/email or username/i), {
      target: { value: 'sari@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'secretpassword' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(useGuratStore.getState().currentUser?.username).toBe('sari_art');
      expect(useGuratStore.getState().authModalOpen).toBe(false);
    });

    // Reopen in register mode with Google enabled and test password length validation + register
    act(() => {
      useGuratStore.setState({
        currentUser: null,
        authModalOpen: true,
        authModalMode: 'register',
        authProviders: {
          email: true,
          google: true,
          github: false,
          payments: { stripe: false, midtrans: false, sandbox: true },
          backendReady: true,
          storageReady: true,
        },
      });
    });

    expect(
      (screen.getByRole('button', { name: /continue with google/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByRole('button', { name: /continue with github/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'new@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^username$/i), {
      target: { value: 'new_artist' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'short' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^create account$/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'strongpass123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^create account$/i }));

    await waitFor(() => {
      expect(useGuratStore.getState().currentUser?.username).toBe('new_artist');
    });

    // Escape closes dialog
    act(() => {
      useGuratStore.setState({ authModalOpen: true });
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().authModalOpen).toBe(false);
  });

  it('CommunityHubModal renders empty, offline error, locked subscriber card -> Creator Profile -> Follow & Sandbox pass, and 1-click brush install', async () => {
    const user = createMockUser();
    let unlockedAfterSandbox = false;
    let isFollowing = false;

    const lockedArtwork = createMockArtwork({
      id: 'art-locked',
      title: 'Paid Dragon Study',
      accessLevel: 'subscribers',
      isUnlocked: false,
      thumbnailUrl: null,
      downloadUrl: null,
    });
    const publicBrush = createMockCommunityBrush();
    const brushFileJson = serializeBrushFile(
      createMockBrush({ id: 'bamboo-nib', name: 'Bamboo Ink Nib', category: 'custom' }),
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/community/artworks?')) {
        return jsonResponse({ artworks: [lockedArtwork], limit: 36, offset: 0, hasMore: false });
      }
      if (url.startsWith('/api/community/brushes?')) {
        return jsonResponse({ brushes: [publicBrush], limit: 36, offset: 0, hasMore: false });
      }
      if (url === '/api/community/brushes/brush-1/download') {
        return new Response(brushFileJson, {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': 'attachment; filename="bamboo-ink-nib.guratbrush"',
          },
        });
      }
      if (url === '/api/payments/currency') {
        return jsonResponse({
          country: 'SG',
          currency: 'SGD',
          base: 'USD',
          rates: { USD: 1, IDR: 16000, SGD: 1.35 },
          source: 'live',
          updatedAt: '2027-01-02T00:00:00.000Z',
        });
      }
      if (url === '/api/creators/budi3d') {
        return jsonResponse({
          creator: {
            id: 'creator-1',
            username: 'budi3d',
            displayName: 'Budi Santoso',
            avatarUrl: null,
            bio: 'Character & creature sculptor.',
            role: 'user',
            createdAt: '2026-11-01T00:00:00.000Z',
          },
          tier: {
            id: 'tier-1',
            creatorId: 'creator-1',
            title: 'Budi Studio Pass',
            description: 'All subscriber brushes and 3D sketches.',
            priceIdr: 25000,
            priceUsdCents: 300,
            isActive: true,
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          followersCount: isFollowing ? 11 : 10,
          activeSubscribersCount: unlockedAfterSandbox ? 5 : 4,
          isFollowing,
          hasAccess: unlockedAfterSandbox,
          membership: unlockedAfterSandbox
            ? {
                id: 'mem-1',
                status: 'active',
                provider: 'sandbox',
                currentPeriodEnd: '2027-01-29T00:00:00.000Z',
              }
            : null,
          artworks: [
            {
              ...lockedArtwork,
              isUnlocked: unlockedAfterSandbox,
            },
          ],
          brushes: [publicBrush],
        });
      }
      if (url === '/api/community/follows' && init?.method === 'POST') {
        isFollowing = !isFollowing;
        return jsonResponse({ following: isFollowing, followersCount: isFollowing ? 11 : 10, creatorId: 'creator-1' });
      }
      if (url === '/api/payments/checkout' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ creatorId: 'creator-1', provider: 'sandbox', currency: undefined });
        unlockedAfterSandbox = true;
        return jsonResponse({
          mode: 'sandbox',
          orderId: 'order-1',
          membershipId: 'mem-1',
          currentPeriodEnd: '2027-01-29T00:00:00.000Z',
          amount: 25000,
          currency: 'IDR',
          status: 'paid',
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    const onOpenArtworkInStudio = vi.fn();
    const onInstallCommunityBrush = vi.fn();

    useGuratStore.setState({
      currentUser: user,
      communityOpen: true,
      communityInitialTab: 'artworks',
      authProviders: {
        email: true,
        google: false,
        github: false,
        payments: { stripe: true, midtrans: true, sandbox: true },
        backendReady: true,
        storageReady: true,
      },
    });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={onOpenArtworkInStudio}
        onInstallCommunityBrush={onInstallCommunityBrush}
      />,
    );

    // Locked artwork card appears and routes to Creator Profile on Unlock click
    expect(await screen.findByText('Paid Dragon Study')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /unlock via creator pass/i }));

    // Creator Profile loads with Follow + local SGD estimate + Midtrans + Stripe + honest Sandbox button
    expect(await screen.findByText('Budi Studio Pass')).toBeTruthy();
    expect(await screen.findByText(/region: singapore \(sgd\)/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /pay with midtrans \(idr\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /pay with stripe \(usd\)/i })).toBeTruthy();
    const sandboxBtn = screen.getByRole('button', {
      name: /activate 30-day test pass \(sandbox\)/i,
    });
    expect(sandboxBtn).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^follow$/i }));
    expect(await screen.findByRole('button', { name: /^following$/i })).toBeTruthy();

    fireEvent.click(sandboxBtn);
    expect(await screen.findByText(/confirm 30-day test pass activation/i)).toBeTruthy();
    // Canceling does not activate pass
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByText(/confirm 30-day test pass activation/i)).toBeNull();
    expect(screen.queryByText(/active until/i)).toBeNull();

    // Confirming with Yes activates the pass
    fireEvent.click(sandboxBtn);
    expect(await screen.findByText(/confirm 30-day test pass activation/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /yes, activate pass/i }));
    await waitFor(() => {
      expect(screen.getByText(/active until/i)).toBeTruthy();
    });

    // Switch to Brushes & Tools tab and test 1-click Install Brush
    fireEvent.click(screen.getByRole('tab', { name: /brushes & tools/i }));
    expect(await screen.findByText('Bamboo Ink Nib')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /install brush/i }));

    await waitFor(() => {
      expect(onInstallCommunityBrush).toHaveBeenCalledTimes(1);
      expect(onInstallCommunityBrush.mock.calls[0][1]).toEqual({
        lockedSource: false,
        authorName: 'Budi Santoso',
      });
    });

    // Escape should NOT close CommunityHub when AuthModal is open above it
    act(() => {
      useGuratStore.setState({ authModalOpen: true });
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().communityOpen).toBe(true);
  });

  it('CommunityHubModal shows empty and offline preview error states honestly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(htmlFallbackResponse());

    useGuratStore.setState({
      communityOpen: true,
      communityInitialTab: 'artworks',
    });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={vi.fn()}
        onInstallCommunityBrush={vi.fn()}
      />,
    );

    expect(await screen.findByText(/community offline in static preview/i)).toBeTruthy();

    // Retry returns empty array -> clean empty state CTA
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse({ artworks: [], limit: 36, offset: 0, hasMore: false }),
    );
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText(/no artworks found/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /publish first artwork/i })).toBeTruthy();
  });

  it('CommunityHubModal My Studio saves Creator Pass tier and manages published items', async () => {
    const user = createMockUser();
    const myArt = createMockArtwork({
      id: 'my-art-1',
      authorId: user.id,
      author: { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: null },
      title: 'My Temple Study',
      accessLevel: 'free',
    });

    let putTierPayload: unknown = null;
    let persistedTier: Record<string, unknown> | null = null;
    let deletedArtworkId: string | null = null;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/payments/currency') {
        return jsonResponse({
          country: 'ID',
          currency: 'IDR',
          base: 'USD',
          rates: { USD: 1, IDR: 16000 },
          source: 'live',
          updatedAt: '2027-01-02T00:00:00.000Z',
        });
      }
      if (url === `/api/creators/${user.username}`) {
        return jsonResponse({
          creator: user,
          tier: persistedTier,
          followersCount: 2,
          activeSubscribersCount: 1,
          isFollowing: false,
          hasAccess: true,
          membership: null,
          artworks: [myArt],
          brushes: [],
        });
      }
      if (url === '/api/payments/memberships') {
        return jsonResponse({ memberships: [] });
      }
      if (url.startsWith('/api/community/artworks') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ artworks: [myArt], limit: 36, offset: 0, hasMore: false });
      }
      if (url === '/api/creators/tier' && init?.method === 'PUT') {
        putTierPayload = JSON.parse(String(init.body));
        persistedTier = {
          id: 't-1',
          creatorId: user.id,
          ...(putTierPayload as object),
          updatedAt: '2027-01-02T00:00:00.000Z',
        };
        return jsonResponse({ tier: persistedTier });
      }
      if (url === '/api/community/artworks/my-art-1' && init?.method === 'DELETE') {
        deletedArtworkId = 'my-art-1';
        return jsonResponse({ ok: true, id: 'my-art-1' });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    useGuratStore.setState({
      currentUser: user,
      communityOpen: true,
      communityInitialTab: 'dashboard',
    });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={vi.fn()}
        onInstallCommunityBrush={vi.fn()}
      />,
    );

    expect(await screen.findByLabelText(/tier title/i)).toBeTruthy();

    // Unsaved tier shows Inactive status and a clear Activate action button
    expect(screen.getByText(/^inactive$/i)).toBeTruthy();
    const activateBtn = screen.getByRole('button', { name: /^activate$/i });
    expect(activateBtn).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/tier title/i), {
      target: { value: 'Sketch Club Pass' },
    });

    // Auto-convert IDR -> USD works automatically and keeps HTML5 step validity for exact cents/rupiah
    const idrInput = screen.getByLabelText(/monthly price \(idr\)/i) as HTMLInputElement;
    const usdInput = screen.getByLabelText(/monthly price \(usd\)/i) as HTMLInputElement;
    fireEvent.change(idrInput, { target: { value: '10000' } });
    expect(usdInput.value).toBe('0.63');
    expect(usdInput.checkValidity()).toBe(true);
    fireEvent.change(idrInput, { target: { value: '27500' } });
    expect(idrInput.checkValidity()).toBe(true);
    fireEvent.change(idrInput, { target: { value: '32000' } });
    expect(usdInput.value).toBe('2');

    // Turning off Auto-convert allows independent custom IDR and USD prices
    fireEvent.click(screen.getByLabelText(/auto-convert idr \/ usd/i));
    fireEvent.change(screen.getByLabelText(/monthly price \(idr\)/i), {
      target: { value: '35000' },
    });
    fireEvent.change(screen.getByLabelText(/monthly price \(usd\)/i), {
      target: { value: '4.5' },
    });

    // Clicking Activate opens confirmation popup before activating
    fireEvent.click(activateBtn);
    expect(await screen.findByText(/confirm creator pass activation/i)).toBeTruthy();
    expect(putTierPayload).toBeNull();

    // Pressing Escape dismisses confirmation without closing CommunityHub or saving
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/confirm creator pass activation/i)).toBeNull();
    expect(useGuratStore.getState().communityOpen).toBe(true);
    expect(putTierPayload).toBeNull();
    expect(screen.getByRole('button', { name: /^activate$/i })).toBeTruthy();

    // Re-click Activate and click Yes to confirm activation
    fireEvent.click(screen.getByRole('button', { name: /^activate$/i }));
    expect(await screen.findByText(/confirm creator pass activation/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /yes, activate creator pass/i }));

    await waitFor(() => {
      expect(putTierPayload).toEqual({
        title: 'Sketch Club Pass',
        description: '',
        priceIdr: 35000,
        priceUsdCents: 450,
        isActive: true,
      });
    });
    expect(screen.getByText(/^active$/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^deactivate$/i })).toBeTruthy();

    // Switch away to Artworks tab and return to My Studio: Active state persists!
    fireEvent.click(screen.getByRole('tab', { name: /artworks/i }));
    expect(await screen.findByText('My Temple Study')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /my studio/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^deactivate$/i })).toBeTruthy();
    });

    // Clicking Deactivate prompts deactivation confirmation and persists Inactive
    fireEvent.click(screen.getByRole('button', { name: /^deactivate$/i }));
    expect(await screen.findByText(/confirm deactivate creator pass/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /yes, deactivate creator pass/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^activate$/i })).toBeTruthy();
    });

    // Inline confirmed delete
    fireEvent.click(screen.getByRole('button', { name: /delete my temple study/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm delete/i }));
    await waitFor(() => {
      expect(deletedArtworkId).toBe('my-art-1');
    });
  });

  it('PublishCommunityModal prompts sign in when logged out, strips locked brushes on free artwork publish, and publishes blurred teaser for subscribers-only', async () => {
    const { engine } = createMockEngine();
    const user = createMockUser();
    const userBrush = createMockBrush();
    brushRegistry.setUserBrushes([userBrush]);

    vi.spyOn(communityApi, 'createBlurredPreviewDataUrl').mockResolvedValue(MOCK_BLUR_PNG);

    const publishedArtworks: Array<Record<string, unknown>> = [];
    const publishedBrushes: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/community/artworks' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        publishedArtworks.push(body);
        return jsonResponse({ artwork: createMockArtwork({ title: String(body.title) }) }, 201);
      }
      if (url === '/api/community/brushes' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        publishedBrushes.push(body);
        return jsonResponse({ brush: createMockCommunityBrush({ name: String(body.name) }) }, 201);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    useGuratStore.setState({
      engine,
      snapshot: engine.getSnapshot(),
      currentUser: null,
      publishModalOpen: true,
      publishInitialKind: 'artwork',
    });

    render(<PublishCommunityModal />);

    // Logged out shows sign-in prompt
    fireEvent.click(screen.getByRole('button', { name: /sign in to publish/i }));
    expect(useGuratStore.getState().authModalOpen).toBe(true);

    // Sign in and publish free artwork -> strips locked brushes!
    act(() => {
      useGuratStore.setState({ authModalOpen: false, currentUser: user });
    });

    fireEvent.click(screen.getByRole('button', { name: /^publish artwork$/i }));
    await waitFor(() => {
      expect(publishedArtworks.length).toBe(1);
    });
    expect(engine.getExportableProject).toHaveBeenCalledWith({ stripLockedBrushes: true });
    expect(publishedArtworks[0].accessLevel).toBe('free');
    expect(publishedArtworks[0].previewDataUrl).toBeUndefined();

    // Reopen and publish Subscribers Only artwork -> calls createBlurredPreviewDataUrl
    act(() => {
      useGuratStore.setState({ publishModalOpen: true, publishInitialKind: 'artwork' });
    });
    fireEvent.click(screen.getByRole('button', { name: /subscribers only/i }));
    fireEvent.click(screen.getByRole('button', { name: /^publish artwork$/i }));
    await waitFor(() => {
      expect(publishedArtworks.length).toBe(2);
    });
    expect(engine.getExportableProject).toHaveBeenCalledWith({ stripLockedBrushes: false });
    expect(publishedArtworks[1].accessLevel).toBe('subscribers');
    expect(publishedArtworks[1].previewDataUrl).toBe(MOCK_BLUR_PNG);

    // Reopen and publish Custom Brush
    act(() => {
      useGuratStore.setState({
        publishModalOpen: true,
        publishInitialKind: 'brush',
        publishInitialBrushId: userBrush.id,
      });
    });
    fireEvent.click(screen.getByRole('button', { name: /^publish brush$/i }));
    await waitFor(() => {
      expect(publishedBrushes.length).toBe(1);
    });
    expect(publishedBrushes[0].name).toBe('Sumi Wash Ribbon');
    expect(publishedBrushes[0].previewDataUrl).toBeUndefined();

    // Locked subscriber brushes are excluded from PublishCommunityModal selector
    const lockedBrush = createMockBrush({
      id: 'locked-sub-brush',
      name: 'Locked Creator Brush',
      lockedSource: true,
    });
    brushRegistry.setUserBrushes([lockedBrush]);
    act(() => {
      useGuratStore.setState({
        publishModalOpen: true,
        publishInitialKind: 'brush',
        publishInitialBrushId: lockedBrush.id,
      });
    });
    expect(screen.queryByRole('option', { name: /locked creator brush/i })).toBeNull();
    expect(screen.getByText(/subscriber-only community brushes cannot be republished/i)).toBeTruthy();
  });

  it('PublishCommunityModal lets the user select and publish another saved canvas project without switching the open canvas', async () => {
    const { engine } = createMockEngine();
    const user = createMockUser();
    const publishedPayloads: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/community/artworks' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        publishedPayloads.push(body);
        return jsonResponse({ artwork: createMockArtwork({ title: body.title }) }, 201);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    const otherBase = createDefaultProject('proj-other-2', 'Kyoto Temple 3D');
    const otherProject = {
      ...otherBase,
      strokes: [
        {
          id: 'stroke-other-1',
          groupId: otherBase.activeGroupId,
          guideId: null,
          brushId: 'technical-pen',
          size: 0.05,
          material: { ...createDefaultMaterial(), color: '#111111' },
          points: [
            { position: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], pressure: 1, tilt: [0, 0] as [number, number], t: 0 },
            { position: [1, 1, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], pressure: 1, tilt: [0, 0] as [number, number], t: 1 },
          ],
        },
      ],
    };

    const loadProjectForPublish = vi.fn(async (id: string) => {
      if (id === 'proj-other-2') {
        return {
          project: otherProject,
          thumbnailDataUrl: MOCK_BLUR_PNG,
        };
      }
      return null;
    });

    useGuratStore.setState({
      engine,
      snapshot: engine.getSnapshot(),
      currentUser: user,
      publishModalOpen: true,
      publishInitialKind: 'artwork',
    });

    render(
      <PublishCommunityModal
        projects={[
          {
            id: engine.getSnapshot().projectId,
            name: engine.getSnapshot().projectName,
            updatedAt: 1000,
            thumbnailDataUrl: MOCK_BLUR_PNG,
            source: 'local',
          },
          {
            id: 'proj-other-2',
            name: 'Kyoto Temple 3D',
            updatedAt: 2000,
            thumbnailDataUrl: MOCK_BLUR_PNG,
            source: 'cloud',
          },
        ]}
        loadProjectForPublish={loadProjectForPublish}
      />,
    );

    const projectSelect = screen.getByLabelText(/choose canvas project/i) as HTMLSelectElement;
    expect(projectSelect.options.length).toBe(2);

    // Switch to another saved project without changing active engine canvas
    fireEvent.change(projectSelect, { target: { value: 'proj-other-2' } });
    await waitFor(() => {
      expect(loadProjectForPublish).toHaveBeenCalledWith('proj-other-2');
    });
    expect(await screen.findByText(/1 stroke ready to export as \.gurat/i)).toBeTruthy();
    expect((screen.getByLabelText(/artwork title/i) as HTMLInputElement).value).toBe('Kyoto Temple 3D');

    fireEvent.click(screen.getByRole('button', { name: /^publish artwork$/i }));
    await waitFor(() => {
      expect(publishedPayloads.length).toBe(1);
    });
    expect(publishedPayloads[0].title).toBe('Kyoto Temple 3D');
    expect(String(publishedPayloads[0].projectJson)).toContain('stroke-other-1');
    // Engine canvas was never replaced
    expect(engine.getSnapshot().projectId).not.toBe('proj-other-2');
  });

  it('TopBar integrates Community, Account, and App Menu Community Hub / Publish entries', () => {
    const { engine } = createMockEngine();
    useGuratStore.setState({
      engine,
      snapshot: engine.getSnapshot(),
      currentUser: null,
    });

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
        saveStatus="Saved"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^community$/i }));
    expect(useGuratStore.getState().communityOpen).toBe(true);
    expect(useGuratStore.getState().communityInitialTab).toBe('artworks');

    fireEvent.click(screen.getByRole('button', { name: /^account$/i }));
    expect(useGuratStore.getState().authModalOpen).toBe(true);

    // When signed in, Account opens My Studio dashboard
    act(() => {
      useGuratStore.setState({
        currentUser: createMockUser(),
        authModalOpen: false,
        communityOpen: false,
      });
    });
    fireEvent.click(screen.getByRole('button', { name: /^account$/i }));
    expect(useGuratStore.getState().communityOpen).toBe(true);
    expect(useGuratStore.getState().communityInitialTab).toBe('dashboard');

    // App Menu entries
    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /publish to community/i }));
    expect(useGuratStore.getState().publishModalOpen).toBe(true);
  });

  it('BrushLibraryPopover disables Export for lockedSource subscriber brushes', () => {
    const lockedBrush = createMockBrush({
      id: 'locked-export-brush',
      name: 'Creator Locked Brush',
      lockedSource: true,
    });
    const ownBrush = createMockBrush({
      id: 'own-export-brush',
      name: 'Own Custom Brush',
      lockedSource: false,
    });
    brushRegistry.setUserBrushes([lockedBrush, ownBrush]);

    const onExport = vi.fn();
    useGuratStore.setState({
      openPopover: 'brush',
      snapshot: {
        ...createDefaultEngineSnapshot(),
        brushId: lockedBrush.id,
        customBrushes: [lockedBrush, ownBrush],
      },
    });

    render(<BrushLibraryPopover onExportCustomBrush={onExport} />);

    const lockedExportBtn = screen.getByRole('button', {
      name: /export creator locked brush/i,
    }) as HTMLButtonElement;
    expect(lockedExportBtn.disabled).toBe(true);
    expect(lockedExportBtn.title).toBe('Subscriber brush cannot be exported');
    fireEvent.click(lockedExportBtn);
    expect(onExport).not.toHaveBeenCalled();

    const ownExportBtn = screen.getByRole('button', {
      name: /export own custom brush/i,
    }) as HTMLButtonElement;
    expect(ownExportBtn.disabled).toBe(false);
    fireEvent.click(ownExportBtn);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onExport.mock.calls[0][0].id).toBe('own-export-brush');
  });
});
