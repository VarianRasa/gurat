import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../src/engine/core/GuratEngine';
import { createDefaultMaterial } from '../../src/engine/core/types';
import { STARTER_ASSET_DEFINITIONS } from '../../src/engine/assets/AssetLibrary';
import type * as communityApi from '../../src/services/communityApi';
import { AiImageTo3DModal } from '../../src/ui/components/AiImageTo3DModal';
import { CommunityHubModal } from '../../src/ui/components/CommunityHubModal';
import { StudioWorkspaceModal } from '../../src/ui/components/StudioWorkspaceModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createMockUser(overrides: Partial<communityApi.AuthUser> = {}): communityApi.AuthUser {
  return {
    id: 'user-1',
    username: 'sari_art',
    displayName: 'Sari Pratama',
    email: 'sari@example.com',
    emailVerified: true,
    avatarUrl: null,
    bio: 'Spatial architectural illustrator.',
    websiteUrl: 'https://sari.design',
    role: 'user',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function createMockArtwork(
  overrides: Partial<communityApi.CommunityArtwork> = {},
): communityApi.CommunityArtwork {
  return {
    id: 'art-101',
    authorId: 'creator-2',
    author: {
      id: 'creator-2',
      username: 'budi3d',
      displayName: 'Budi Santoso',
      avatarUrl: null,
    },
    title: 'Courtyard Pavilion',
    description: 'Clean timber spatial study',
    tags: ['architecture'],
    accessLevel: 'free',
    isUnlocked: true,
    previewUrl: null,
    thumbnailUrl: null,
    downloadUrl: '/api/community/artworks/art-101/download',
    strokeCount: 18,
    downloadsCount: 5,
    likesCount: 4,
    likedByMe: false,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

function createMockBrush(
  overrides: Partial<communityApi.CommunityBrush> = {},
): communityApi.CommunityBrush {
  return {
    id: 'brush-202',
    authorId: 'creator-2',
    author: {
      id: 'creator-2',
      username: 'budi3d',
      displayName: 'Budi Santoso',
      avatarUrl: null,
    },
    name: 'Charcoal Grain Flat',
    category: 'sketch',
    description: 'Textured architectural charcoal stroke',
    accessLevel: 'free',
    isUnlocked: true,
    previewUrl: null,
    downloadUrl: '/api/community/brushes/brush-202/download',
    downloadsCount: 9,
    likesCount: 6,
    likedByMe: false,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...overrides,
  };
}

function createMockMembership(
  overrides: Partial<communityApi.MembershipItem> = {},
): communityApi.MembershipItem {
  return {
    id: 'mem-stripe-1',
    creatorId: 'creator-2',
    creator: {
      id: 'creator-2',
      username: 'budi3d',
      displayName: 'Budi Santoso',
      avatarUrl: null,
    },
    tier: {
      id: 'tier-1',
      title: 'Budi Studio Pass',
      priceIdr: 35000,
      priceUsdCents: 400,
    },
    status: 'active',
    provider: 'stripe',
    isActiveAccess: true,
    isSandboxRevoked: false,
    currentPeriodEnd: '2027-02-15T00:00:00.000Z',
    createdAt: '2027-01-15T00:00:00.000Z',
    updatedAt: '2027-01-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('Wave 2B UI: Creator Profile Editor, Membership Management, Moderation Reports, AI 3D Proxy, and Studio Interactive Launchers', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      currentUser: null,
      authProviders: {
        email: true,
        google: false,
        github: false,
        payments: { stripe: true, midtrans: false, sandbox: true },
        backendReady: true,
        storageReady: true,
      },
      authModalOpen: false,
      communityOpen: false,
      communityInitialTab: 'artworks',
      communityCreatorUsername: null,
      publishModalOpen: false,
      studioHubOpen: false,
      studioHubTab: 'measure',
      toastMessage: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('CommunityHubModal Creator Profile Editor validates and submits Display Name, Bio, and Website URL to updateCreatorProfile', async () => {
    const user = createMockUser();
    let patchPayload: unknown = null;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/api/creators/${user.username}`) {
        return jsonResponse({
          creator: user,
          tier: null,
          followersCount: 3,
          activeSubscribersCount: 2,
          isFollowing: false,
          hasAccess: true,
          membership: null,
          artworks: [],
          brushes: [],
        });
      }
      if (url === '/api/payments/memberships') {
        return jsonResponse({ memberships: [] });
      }
      if (url === '/api/creators/profile' && init?.method === 'PATCH') {
        patchPayload = JSON.parse(String(init.body));
        const body = patchPayload as {
          displayName: string;
          bio: string;
          websiteUrl: string | null;
        };
        return jsonResponse({
          user: {
            ...user,
            displayName: body.displayName,
            bio: body.bio,
            websiteUrl: body.websiteUrl,
          },
        });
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

    const nameInput = await screen.findByLabelText(/display name/i);
    const bioInput = screen.getByLabelText(/^bio$/i);
    const websiteInput = screen.getByLabelText(/website url/i);

    // Client-side validation catches invalid URL before hitting backend
    fireEvent.change(nameInput, { target: { value: 'Sari Studio' } });
    fireEvent.change(bioInput, { target: { value: '3D drafting & concept art.' } });
    fireEvent.change(websiteInput, { target: { value: 'javascript:alert(1)' } });
    fireEvent.submit(nameInput.closest('form')!);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(patchPayload).toBeNull();

    // Valid Website URL submits PATCH /api/creators/profile and updates store
    fireEvent.change(websiteInput, { target: { value: 'https://sari-studio.example' } });
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }));

    await waitFor(() => {
      expect(patchPayload).toEqual({
        displayName: 'Sari Studio',
        bio: '3D drafting & concept art.',
        websiteUrl: 'https://sari-studio.example',
      });
    });

    expect(useGuratStore.getState().currentUser?.displayName).toBe('Sari Studio');
    expect(useGuratStore.getState().currentUser?.bio).toBe('3D drafting & concept art.');
    expect(useGuratStore.getState().currentUser?.websiteUrl).toBe('https://sari-studio.example');
    expect(await screen.findByText(/creator profile updated/i)).toBeTruthy();
  });

  it('CommunityHubModal renders payment readiness, Billing Portal, and active membership cancellation via manageMembership', async () => {
    const user = createMockUser();
    const stripeMembership = createMockMembership({ id: 'mem-stripe-1', provider: 'stripe' });
    const sandboxMembership = createMockMembership({
      id: 'mem-sandbox-2',
      creatorId: 'creator-3',
      creator: {
        id: 'creator-3',
        username: 'dina3d',
        displayName: 'Dina Putri',
        avatarUrl: null,
      },
      tier: {
        id: 'tier-2',
        title: 'Dina Sketch Pass',
        priceIdr: 20000,
        priceUsdCents: 200,
      },
      provider: 'sandbox',
    });

    const manageCalls: Array<Record<string, unknown>> = [];
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/api/creators/${user.username}`) {
        return jsonResponse({
          creator: user,
          tier: null,
          followersCount: 0,
          activeSubscribersCount: 0,
          isFollowing: false,
          hasAccess: true,
          membership: null,
          artworks: [],
          brushes: [],
        });
      }
      if (url === '/api/payments/memberships') {
        return jsonResponse({ memberships: [stripeMembership, sandboxMembership] });
      }
      if (url === '/api/payments/manage' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        manageCalls.push(body);
        if (body.action === 'portal' && body.membershipId === 'mem-stripe-1') {
          return jsonResponse({
            ok: true,
            action: 'portal',
            provider: 'stripe',
            portalUrl: 'https://billing.stripe.com/session/test_123',
          });
        }
        if (body.action === 'cancel' && body.membershipId === 'mem-stripe-1') {
          return jsonResponse({
            ok: true,
            action: 'cancel',
            membershipId: 'mem-stripe-1',
            creatorId: 'creator-2',
            provider: 'stripe',
            status: 'cancelled',
            cancelAtPeriodEnd: true,
            currentPeriodEnd: '2027-02-15T00:00:00.000Z',
          });
        }
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    useGuratStore.setState({
      currentUser: user,
      communityOpen: true,
      communityInitialTab: 'dashboard',
      authProviders: {
        email: true,
        google: false,
        github: false,
        payments: { stripe: true, midtrans: false, sandbox: true },
        backendReady: true,
        storageReady: true,
      },
    });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={vi.fn()}
        onInstallCommunityBrush={vi.fn()}
      />,
    );

    // Honest payment gateway readiness badges
    expect(await screen.findByText(/stripe: ready/i)).toBeTruthy();
    expect(screen.getByText(/midtrans: setup pending/i)).toBeTruthy();

    // Provider badges displayed on memberships
    expect(screen.getByText('Stripe')).toBeTruthy();
    expect(screen.getByText('Sandbox')).toBeTruthy();

    // Billing Portal action
    const portalButtons = screen.getAllByRole('button', { name: /billing portal/i });
    fireEvent.click(portalButtons[0]);

    await waitFor(() => {
      expect(manageCalls).toContainEqual({
        action: 'portal',
        membershipId: 'mem-stripe-1',
      });
      expect(openSpy).toHaveBeenCalledWith(
        'https://billing.stripe.com/session/test_123',
        '_blank',
        'noopener,noreferrer',
      );
    });

    // Cancel Subscription action
    const cancelButtons = screen.getAllByRole('button', { name: /cancel subscription/i });
    fireEvent.click(cancelButtons[0]);

    await waitFor(() => {
      expect(manageCalls).toContainEqual({
        action: 'cancel',
        membershipId: 'mem-stripe-1',
      });
    });

    expect(await screen.findByText(/subscription cancelled/i)).toBeTruthy();
  });

  it('CommunityHubModal submits content moderation reports on artwork and brush cards and shows already-reported feedback', async () => {
    const user = createMockUser();
    const artwork = createMockArtwork();
    const brush = createMockBrush();
    const reportPayloads: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/community/artworks')) {
        return jsonResponse({ artworks: [artwork], limit: 36, offset: 0, hasMore: false });
      }
      if (url.startsWith('/api/community/brushes')) {
        return jsonResponse({ brushes: [brush], limit: 36, offset: 0, hasMore: false });
      }
      if (url === '/api/community/reports' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        reportPayloads.push(body);
        if (body.targetType === 'brush') {
          return jsonResponse({
            ok: true,
            alreadyReported: true,
            reportId: 'rep-existing',
            status: 'open',
          });
        }
        return jsonResponse(
          {
            ok: true,
            alreadyReported: false,
            report: {
              id: 'rep-1',
              targetType: body.targetType,
              targetId: body.targetId,
              reason: body.reason,
              details: body.details ?? null,
              status: 'open',
              createdAt: '2027-01-01T00:00:00.000Z',
            },
          },
          201,
        );
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    useGuratStore.setState({
      currentUser: user,
      communityOpen: true,
      communityInitialTab: 'artworks',
    });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={vi.fn()}
        onInstallCommunityBrush={vi.fn()}
      />,
    );

    const reportArtBtn = await screen.findByRole('button', {
      name: /report courtyard pavilion/i,
    });
    fireEvent.click(reportArtBtn);

    fireEvent.change(screen.getByLabelText(/report reason/i), {
      target: { value: 'copyright' },
    });
    fireEvent.change(screen.getByLabelText(/report details/i), {
      target: { value: 'Reuploaded without permission' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit report/i }));

    await waitFor(() => {
      expect(reportPayloads[0]).toEqual({
        targetType: 'artwork',
        targetId: 'art-101',
        reason: 'copyright',
        details: 'Reuploaded without permission',
      });
    });
    expect(await screen.findByText(/report submitted/i)).toBeTruthy();

    // Switch to Brushes tab and test already-reported flow
    fireEvent.click(screen.getByRole('tab', { name: /brushes & tools/i }));
    const reportBrushBtn = await screen.findByRole('button', {
      name: /report charcoal grain flat/i,
    });
    fireEvent.click(reportBrushBtn);
    fireEvent.change(screen.getByLabelText(/report reason/i), {
      target: { value: 'broken' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit report/i }));

    await waitFor(() => {
      expect(reportPayloads[1]).toEqual({
        targetType: 'brush',
        targetId: 'brush-202',
        reason: 'broken',
      });
    });
    expect(await screen.findByText(/already reported/i)).toBeTruthy();
  });

  it('AiImageTo3DModal shows honest unconfigured proxy notice and supports Gurat Cloud Proxy when configured', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    // 1. Unconfigured proxy status
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/ai/image-to-3d') {
        return jsonResponse({
          configured: false,
          providers: [
            { id: 'meshy', configured: false },
            { id: 'tripo', configured: false },
          ],
          maxImageBytes: 4 * 1024 * 1024,
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    const { rerender } = render(
      <AiImageTo3DModal open onClose={vi.fn()} onApplyGuide={vi.fn()} />,
    );

    expect(
      await screen.findByText(/server-side meshy and tripo proxy keys are not configured yet/i),
    ).toBeTruthy();
    expect(screen.getByText(/local 3d relief/i)).toBeTruthy();

    // Close and reopen with configured server proxy
    let proxyPostPayload: unknown = null;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/ai/image-to-3d' && (!init?.method || init.method === 'GET')) {
        return jsonResponse({
          configured: true,
          providers: [
            { id: 'meshy', configured: true },
            { id: 'tripo', configured: false },
          ],
          maxImageBytes: 4 * 1024 * 1024,
        });
      }
      if (url === '/api/ai/image-to-3d' && init?.method === 'POST') {
        proxyPostPayload = JSON.parse(String(init.body));
        return jsonResponse({
          ok: true,
          provider: 'meshy',
          taskId: 'meshy-task-99',
          status: 'PENDING',
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as typeof fetch;

    rerender(<AiImageTo3DModal open={false} onClose={vi.fn()} onApplyGuide={vi.fn()} />);
    rerender(<AiImageTo3DModal open onClose={vi.fn()} onApplyGuide={vi.fn()} />);

    expect(
      await screen.findByText(/gurat cloud proxy \(no api key required\)/i),
    ).toBeTruthy();

    // Enable Cloud Proxy mode
    fireEvent.click(screen.getByRole('button', { name: /use cloud proxy/i }));
    expect(screen.queryByLabelText(/api key/i)).toBeNull();

    // Attach image file and confirm consent
    const fileInput = screen.getByLabelText(/select reference image for 3d guide/i);
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'chair.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    const consentCheckbox = screen.getByRole('checkbox');
    fireEvent.click(consentCheckbox);

    fireEvent.click(
      screen.getByRole('button', { name: /generate via gurat cloud proxy \(meshy\)/i }),
    );

    await waitFor(() => {
      expect(proxyPostPayload).toMatchObject({
        provider: 'meshy',
      });
      expect(
        String((proxyPostPayload as { imageDataUrl?: string })?.imageDataUrl ?? ''),
      ).toMatch(/^data:image\/png;base64,/);
    });

    expect(await screen.findByText(/meshy-task-99/i)).toBeTruthy();
  });

  it('StudioWorkspaceModal launches interactive canvas calibration, chain dimension, push/pull, and ghost asset placement', () => {
    const setCanvasMeasureMode = vi.fn();
    const startVolumePushPull = vi.fn(() => true);
    const startAssetPlacement = vi.fn(() => true);

    const baseSnap = createDefaultEngineSnapshot();
    const snapshot: EngineSnapshot = {
      ...baseSnap,
      volumes: [
        {
          id: 'vol-wall-1',
          name: 'Cafe Perimeter Wall',
          groupId: baseSnap.activeGroupId,
          planeOrigin: [0, 0, 0],
          planeNormal: [0, 1, 0],
          planeTangent: [1, 0, 0],
          contour: [
            [0, 0],
            [4, 0],
            [4, 6],
            [0, 6],
          ],
          heightMeters: 3,
          wallThicknessMeters: 0.15,
          offsetDirection: 'inward',
          openings: [],
          material: createDefaultMaterial(),
        },
      ],
    };

    const mockEngine = {
      getSnapshot: () => snapshot,
      setCanvasMeasureMode,
      startVolumePushPull,
      startAssetPlacement,
    } as unknown as GuratEngine;

    useGuratStore.setState({
      engine: mockEngine,
      snapshot,
      studioHubOpen: true,
      studioHubTab: 'measure',
    });

    render(<StudioWorkspaceModal projectStore={null} />);

    // Measure tab: Pick 2 Points on Canvas
    fireEvent.click(screen.getByRole('button', { name: /pick 2 points on canvas/i }));
    expect(setCanvasMeasureMode).toHaveBeenCalledWith('calibrate');
    expect(useGuratStore.getState().studioHubOpen).toBe(false);

    // Reopen Measure tab: Chain Dimension on Canvas
    act(() => {
      useGuratStore.setState({ studioHubOpen: true, studioHubTab: 'measure' });
    });
    fireEvent.click(screen.getByRole('button', { name: /chain dimension on canvas/i }));
    expect(setCanvasMeasureMode).toHaveBeenCalledWith('chain');
    expect(useGuratStore.getState().studioHubOpen).toBe(false);

    // Modeling tab: Interactive Push/Pull on existing volume
    act(() => {
      useGuratStore.setState({ studioHubOpen: true, studioHubTab: 'modeling' });
    });
    fireEvent.click(screen.getByRole('button', { name: /interactive push\/pull/i }));
    expect(startVolumePushPull).toHaveBeenCalledWith('vol-wall-1');
    expect(useGuratStore.getState().studioHubOpen).toBe(false);

    // Modeling tab: Place in 3D (Ghost Preview) on first starter asset
    act(() => {
      useGuratStore.setState({ studioHubOpen: true, studioHubTab: 'modeling' });
    });
    const ghostButtons = screen.getAllByRole('button', {
      name: /place in 3d \(ghost preview\)/i,
    });
    expect(ghostButtons.length).toBeGreaterThan(0);
    fireEvent.click(ghostButtons[0]);
    expect(startAssetPlacement).toHaveBeenCalledWith(STARTER_ASSET_DEFINITIONS[0].id);
    expect(useGuratStore.getState().studioHubOpen).toBe(false);
  });
});
