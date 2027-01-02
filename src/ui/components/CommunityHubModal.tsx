import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Box,
  Brush,
  Check,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  Flag,
  FolderOpen,
  Globe,
  Heart,
  Link2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  User,
  Users,
  X,
} from 'lucide-react';
import type { CustomBrushDefinition, GuratProject } from '../../engine/core/types';
import { deserializeBrushFile } from '../../storage/BrushSerializer';
import { deserializeGuratProject } from '../../storage/GuratSerializer';
import {
  CommunityApiError,
  createPassCheckout,
  deleteCommunityArtwork,
  deleteCommunityBrush,
  downloadCommunityArtwork,
  downloadCommunityBrush,
  fetchCreatorProfile,
  fetchCurrencyContext,
  formatIdr,
  formatShortDate,
  formatUsdCents,
  isOfflinePreviewError,
  listCommunityArtworks,
  listCommunityBrushes,
  listMyMemberships,
  logoutAccount,
  manageMembership,
  reportCommunityContent,
  toggleCommunityLike,
  toggleCreatorFollow,
  updateCommunityArtwork,
  updateCommunityBrush,
  updateCreatorProfile,
  upsertMyCreatorTier,
  type AccessLevel,
  type CommunityArtwork,
  type CommunityBrush,
  type CommunityTab,
  type ContentReportReason,
  type CreatorProfileResponse,
  type CreatorTier,
  type CurrencyCode,
  type MembershipItem,
  type PaymentProvider,
} from '../../services/communityApi';
import {
  convertIdrToUsd,
  convertUsdToIdr,
  createFallbackCurrencyContext,
  getCountryName,
  getUsdToIdrRate,
  resolveViewerLocalPrice,
  type CurrencyContext,
} from '../../services/currency';
import { useGuratStore } from '../store/useGuratStore';
import { Community3DPreviewModal } from './Community3DPreviewModal';

export interface CommunityHubModalProps {
  refreshSignal?: number;
  onOpenArtworkInStudio: (project: GuratProject, title: string) => Promise<void> | void;
  onInstallCommunityBrush: (
    brush: CustomBrushDefinition,
    meta: { lockedSource: boolean; authorName: string },
  ) => Promise<void> | void;
}

type FeedFilter = 'all' | 'free' | 'subscribers' | 'following';

const FEED_FILTERS: ReadonlyArray<{ id: FeedFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'free', label: 'Free' },
  { id: 'subscribers', label: 'Subscribers Only' },
  { id: 'following', label: 'Following' },
];

const BRUSH_CATEGORY_FILTERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sketch', label: 'Sketch' },
  { id: 'ink', label: 'Ink' },
  { id: 'paint', label: 'Paint' },
  { id: 'marker', label: 'Marker' },
  { id: 'sculpt', label: 'Sculpt' },
  { id: 'nature', label: 'Nature' },
  { id: 'pattern', label: 'Pattern' },
  { id: 'custom', label: 'Custom' },
];

const REPORT_REASONS: ReadonlyArray<{ value: ContentReportReason; label: string }> = [
  { value: 'spam', label: 'Spam' },
  { value: 'copyright', label: 'Copyright' },
  { value: 'inappropriate', label: 'Inappropriate' },
  { value: 'broken', label: 'Broken file' },
  { value: 'other', label: 'Other' },
];

function formatProviderLabel(provider: PaymentProvider): string {
  if (provider === 'stripe') return 'Stripe';
  if (provider === 'midtrans') return 'Midtrans';
  return 'Sandbox';
}

function triggerTextFileDownload(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/json; charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore URL teardown errors
      }
    }, 1000);
  }
}

function AvatarBadge({
  name,
  avatarUrl,
  size = 'sm',
}: {
  name: string;
  avatarUrl: string | null;
  size?: 'sm' | 'lg';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (name.trim().charAt(0) || '?').toUpperCase();
  const dims = size === 'lg' ? 'h-14 w-14 text-[20px]' : 'h-7 w-7 text-[11px]';

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        width={size === 'lg' ? 56 : 28}
        height={size === 'lg' ? 56 : 28}
        onError={() => setImgFailed(true)}
        className={`${dims} shrink-0 rounded-full border border-[var(--studio-border)] object-cover`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dims} flex shrink-0 items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] font-semibold text-[var(--studio-fg)]`}
    >
      {initial}
    </span>
  );
}

function SkeletonGrid() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading community items"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div
          key={i}
          className="overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]"
        >
          <div className="aspect-[4/3] w-full animate-pulse bg-[var(--studio-hover)]" />
          <div className="flex flex-col gap-2.5 p-3.5">
            <div className="h-4 w-2/3 animate-pulse rounded-md bg-[var(--studio-hover)]" />
            <div className="h-3 w-1/3 animate-pulse rounded-md bg-[var(--studio-hover)]" />
            <div className="mt-1 h-10 w-full animate-pulse rounded-xl bg-[var(--studio-hover)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function AccessBadge({
  accessLevel,
  isUnlocked,
}: {
  accessLevel: AccessLevel;
  isUnlocked: boolean;
}) {
  if (accessLevel === 'free') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--studio-fg)]">
        <Globe className="h-3 w-3 shrink-0" strokeWidth={1.9} />
        <span>Free</span>
      </span>
    );
  }
  if (isUnlocked) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-active-bg)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--studio-active-fg)]">
        <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} />
        <span>Unlocked</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-active-bg)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--studio-active-fg)]">
      <Lock className="h-3 w-3 shrink-0" strokeWidth={2} />
      <span>Subscribers</span>
    </span>
  );
}

function ErrorPanel({
  message,
  isOffline,
  onRetry,
}: {
  message: string;
  isOffline: boolean;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-5 py-10 text-center"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]">
        <AlertCircle className="h-5 w-5" strokeWidth={1.75} />
      </div>
      <div className="max-w-md">
        <h3 className="text-[14px] font-semibold text-[var(--studio-fg)]">
          {isOffline ? 'Community offline in static preview' : 'Could not load Community content'}
        </h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
          {message}
        </p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-4"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
          <span>Retry</span>
        </button>
      ) : null}
    </div>
  );
}

export function CommunityHubModal({
  refreshSignal = 0,
  onOpenArtworkInStudio,
  onInstallCommunityBrush,
}: CommunityHubModalProps) {
  const open = useGuratStore((s) => s.communityOpen);
  const initialTab = useGuratStore((s) => s.communityInitialTab);
  const initialCreatorUsername = useGuratStore((s) => s.communityCreatorUsername);
  const currentUser = useGuratStore((s) => s.currentUser);
  const authProviders = useGuratStore((s) => s.authProviders);
  const closeCommunity = useGuratStore((s) => s.closeCommunity);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);
  const openPublishModal = useGuratStore((s) => s.openPublishModal);
  const openCustomBrushStudio = useGuratStore((s) => s.openCustomBrushStudio);
  const setCurrentUser = useGuratStore((s) => s.setCurrentUser);
  const showToast = useGuratStore((s) => s.showToast);

  const [activeTab, setActiveTab] = useState<CommunityTab>(initialTab);
  const [previousDiscoverTab, setPreviousDiscoverTab] = useState<'artworks' | 'brushes'>('artworks');
  const [creatorUsername, setCreatorUsername] = useState<string | null>(initialCreatorUsername);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [brushCategory, setBrushCategory] = useState<string>('all');

  // Artworks feed state
  const [artworks, setArtworks] = useState<CommunityArtwork[]>([]);
  const [artworksLoading, setArtworksLoading] = useState(false);
  const [artworksError, setArtworksError] = useState<string | null>(null);
  const [artworksOffline, setArtworksOffline] = useState(false);

  // Brushes feed state
  const [brushes, setBrushes] = useState<CommunityBrush[]>([]);
  const [brushesLoading, setBrushesLoading] = useState(false);
  const [brushesError, setBrushesError] = useState<string | null>(null);
  const [brushesOffline, setBrushesOffline] = useState(false);

  // Action busy states
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    item: CommunityArtwork;
    project: GuratProject;
    projectJson: string;
    filename: string;
  } | null>(null);

  // Creator Profile state
  const [creatorProfile, setCreatorProfile] = useState<CreatorProfileResponse | null>(null);
  const [creatorLoading, setCreatorLoading] = useState(false);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [creatorOffline, setCreatorOffline] = useState(false);
  const [creatorBusyAction, setCreatorBusyAction] = useState<string | null>(null);

  // My Studio Dashboard state
  const [dashLoading, setDashLoading] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);
  const [dashOffline, setDashOffline] = useState(false);
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profileWebsiteUrl, setProfileWebsiteUrl] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [savedTier, setSavedTier] = useState<CreatorTier | null>(null);
  const [tierTitle, setTierTitle] = useState('');
  const [tierDescription, setTierDescription] = useState('');
  const [tierPriceIdr, setTierPriceIdr] = useState('0');
  const [tierPriceUsd, setTierPriceUsd] = useState('0');
  const [tierPriceDirty, setTierPriceDirty] = useState(false);
  const [tierActive, setTierActive] = useState(false);
  const [autoConvertPrice, setAutoConvertPrice] = useState(true);
  const [currencyCtx, setCurrencyCtx] = useState<CurrencyContext>(() =>
    createFallbackCurrencyContext(authProviders?.viewerCountry),
  );
  const [tierSaving, setTierSaving] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const [passConfirm, setPassConfirm] = useState<
    | {
        kind: 'save-tier';
        intent: 'enable' | 'disable' | 'update';
        payload: {
          title: string;
          description: string;
          priceIdr: number;
          priceUsdCents: number;
          isActive: boolean;
        };
      }
    | {
        kind: 'checkout';
        profile: CreatorProfileResponse;
        provider: PaymentProvider;
        currency?: CurrencyCode;
      }
    | null
  >(null);
  const [myArtworks, setMyArtworks] = useState<CommunityArtwork[]>([]);
  const [myBrushes, setMyBrushes] = useState<CommunityBrush[]>([]);
  const [myMemberships, setMyMemberships] = useState<MembershipItem[]>([]);
  const [membershipFeedback, setMembershipFeedback] = useState<string | null>(null);
  const [membershipError, setMembershipError] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [dashSubscriberCount, setDashSubscriberCount] = useState(0);
  const [dashFollowerCount, setDashFollowerCount] = useState(0);

  // Content moderation report state
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'artwork' | 'brush';
    targetId: string;
    title: string;
  } | null>(null);
  const [reportReason, setReportReason] = useState<ContentReportReason>('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportedItems, setReportedItems] = useState<Record<string, 'submitted' | 'already'>>({});

  const idPrefix = useId();

  // Sync modal open props
  useEffect(() => {
    if (!open) {
      setPreviewState(null);
      return;
    }
    if (initialTab === 'creator' && initialCreatorUsername) {
      setActiveTab('creator');
      setCreatorUsername(initialCreatorUsername);
    } else if (initialTab === 'creator') {
      setActiveTab('artworks');
      setCreatorUsername(null);
    } else {
      setActiveTab(initialTab);
      if (initialTab === 'artworks' || initialTab === 'brushes') {
        setPreviousDiscoverTab(initialTab);
      }
      setCreatorUsername(initialCreatorUsername);
    }
    setConfirmDeleteKey(null);
    setPassConfirm(null);
    setReportTarget(null);
    setReportError(null);
    setMembershipFeedback(null);
    setMembershipError(null);
    setProfileError(null);
    setProfileStatus(null);
  }, [open, initialTab, initialCreatorUsername]);

  // Load detected country and exchange rates when viewing Creator Pass pricing or My Studio
  useEffect(() => {
    if (!open || (activeTab !== 'creator' && activeTab !== 'dashboard')) return;
    let active = true;
    void fetchCurrencyContext(authProviders?.viewerCountry).then((ctx) => {
      if (active) setCurrencyCtx(ctx);
    });
    return () => {
      active = false;
    };
  }, [open, activeTab, authProviders?.viewerCountry]);

  // Keep unsaved default draft USD price aligned once live exchange rates load
  useEffect(() => {
    if (savedTier !== null || tierPriceDirty || !autoConvertPrice) return;
    const idrNum = Number(tierPriceIdr);
    if (!Number.isFinite(idrNum) || idrNum <= 0) return;
    setTierPriceUsd(String(convertIdrToUsd(idrNum, currencyCtx.rates)));
  }, [currencyCtx.rates, savedTier, tierPriceDirty, autoConvertPrice, tierPriceIdr]);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Close on Escape when topmost modal (dismiss confirmation or inline report form first)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const state = useGuratStore.getState();
        if (state.authModalOpen || state.publishModalOpen || previewState !== null) return;
        e.stopPropagation();
        if (passConfirm !== null) {
          if (!tierSaving && creatorBusyAction === null) {
            setPassConfirm(null);
          }
          return;
        }
        if (reportTarget !== null) {
          setReportTarget(null);
          setReportDetails('');
          setReportError(null);
          return;
        }
        closeCommunity();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, previewState, passConfirm, tierSaving, creatorBusyAction, reportTarget, closeCommunity]);

  const loadArtworks = useCallback(async () => {
    setArtworksLoading(true);
    setArtworksError(null);
    setArtworksOffline(false);
    try {
      const res = await listCommunityArtworks({
        q: debouncedQuery || undefined,
        filter: feedFilter,
        limit: 36,
      });
      setArtworks(res.artworks);
    } catch (err) {
      setArtworksOffline(isOfflinePreviewError(err));
      setArtworksError(
        err instanceof CommunityApiError ? err.message : 'Failed to load artworks.',
      );
    } finally {
      setArtworksLoading(false);
    }
  }, [debouncedQuery, feedFilter]);

  const loadBrushes = useCallback(async () => {
    setBrushesLoading(true);
    setBrushesError(null);
    setBrushesOffline(false);
    try {
      const res = await listCommunityBrushes({
        q: debouncedQuery || undefined,
        category: brushCategory,
        filter: feedFilter,
        limit: 36,
      });
      setBrushes(res.brushes);
    } catch (err) {
      setBrushesOffline(isOfflinePreviewError(err));
      setBrushesError(
        err instanceof CommunityApiError ? err.message : 'Failed to load brushes.',
      );
    } finally {
      setBrushesLoading(false);
    }
  }, [debouncedQuery, brushCategory, feedFilter]);

  const loadCreator = useCallback(async (username: string) => {
    setCreatorLoading(true);
    setCreatorError(null);
    setCreatorOffline(false);
    try {
      const res = await fetchCreatorProfile(username);
      setCreatorProfile(res);
    } catch (err) {
      setCreatorProfile(null);
      setCreatorOffline(isOfflinePreviewError(err));
      setCreatorError(
        err instanceof CommunityApiError ? err.message : 'Failed to load creator profile.',
      );
    } finally {
      setCreatorLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!currentUser) return;
    setDashLoading(true);
    setDashError(null);
    setDashOffline(false);
    setProfileDisplayName(currentUser.displayName);
    setProfileBio(currentUser.bio);
    setProfileWebsiteUrl(currentUser.websiteUrl ?? '');
    try {
      const [profileRes, membershipsRes] = await Promise.all([
        fetchCreatorProfile(currentUser.username),
        listMyMemberships(),
      ]);
      setMyArtworks(profileRes.artworks);
      setMyBrushes(profileRes.brushes);
      setDashSubscriberCount(profileRes.activeSubscribersCount);
      setDashFollowerCount(profileRes.followersCount);
      setMyMemberships(membershipsRes.memberships);
      if (profileRes.creator.websiteUrl !== undefined) {
        setProfileWebsiteUrl(profileRes.creator.websiteUrl ?? '');
      }
      if (profileRes.tier) {
        setSavedTier(profileRes.tier);
        setTierPriceDirty(false);
        setTierTitle(profileRes.tier.title);
        setTierDescription(profileRes.tier.description);
        setTierPriceIdr(String(profileRes.tier.priceIdr));
        setTierPriceUsd(
          profileRes.tier.priceUsdCents > 0
            ? (profileRes.tier.priceUsdCents / 100).toFixed(
                profileRes.tier.priceUsdCents % 100 === 0 ? 0 : 2,
              )
            : '0',
        );
        setTierActive(profileRes.tier.isActive);
      } else {
        setSavedTier(null);
        setTierPriceDirty(false);
        setTierTitle('Creator Pass');
        setTierDescription('');
        setTierPriceIdr('25000');
        setTierPriceUsd(String(convertIdrToUsd(25000)));
        setTierActive(false);
      }
    } catch (err) {
      setDashOffline(isOfflinePreviewError(err));
      setDashError(
        err instanceof CommunityApiError ? err.message : 'Failed to load studio dashboard.',
      );
    } finally {
      setDashLoading(false);
    }
  }, [currentUser]);

  // Trigger fetches when open / tab / filter / user / refreshSignal changes
  useEffect(() => {
    if (!open) return;
    if (activeTab === 'artworks') {
      void loadArtworks();
    } else if (activeTab === 'brushes') {
      void loadBrushes();
    } else if (activeTab === 'creator' && creatorUsername) {
      void loadCreator(creatorUsername);
    } else if (activeTab === 'dashboard' && currentUser) {
      void loadDashboard();
    }
  }, [
    open,
    activeTab,
    creatorUsername,
    currentUser,
    refreshSignal,
    loadArtworks,
    loadBrushes,
    loadCreator,
    loadDashboard,
  ]);

  const navigateToCreator = useCallback(
    (username: string) => {
      if (activeTab === 'artworks' || activeTab === 'brushes') {
        setPreviousDiscoverTab(activeTab);
      }
      setCreatorUsername(username);
      setActiveTab('creator');
    },
    [activeTab],
  );

  const handleToggleLike = useCallback(
    async (targetType: 'artwork' | 'brush', targetId: string) => {
      if (!currentUser) {
        openAuthModal('login');
        return;
      }
      try {
        const res = await toggleCommunityLike(targetType, targetId);
        if (targetType === 'artwork') {
          setArtworks((prev) =>
            prev.map((item) =>
              item.id === targetId
                ? { ...item, likedByMe: res.liked, likesCount: res.likesCount }
                : item,
            ),
          );
          setCreatorProfile((prev) =>
            prev
              ? {
                  ...prev,
                  artworks: prev.artworks.map((item) =>
                    item.id === targetId
                      ? { ...item, likedByMe: res.liked, likesCount: res.likesCount }
                      : item,
                  ),
                }
              : prev,
          );
        } else {
          setBrushes((prev) =>
            prev.map((item) =>
              item.id === targetId
                ? { ...item, likedByMe: res.liked, likesCount: res.likesCount }
                : item,
            ),
          );
          setCreatorProfile((prev) =>
            prev
              ? {
                  ...prev,
                  brushes: prev.brushes.map((item) =>
                    item.id === targetId
                      ? { ...item, likedByMe: res.liked, likesCount: res.likesCount }
                      : item,
                  ),
                }
              : prev,
          );
        }
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 401) {
          openAuthModal('login');
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not update like.');
      }
    },
    [currentUser, openAuthModal, showToast],
  );

  const handlePreviewArtwork = useCallback(
    async (item: CommunityArtwork) => {
      if (!item.isUnlocked) {
        navigateToCreator(item.author.username);
        return;
      }
      setBusyItemId(`preview-${item.id}`);
      try {
        const { projectJson, filename } = await downloadCommunityArtwork(item.id);
        const parsed = deserializeGuratProject(projectJson);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        setPreviewState({
          item,
          project: parsed.project,
          projectJson,
          filename,
        });
        setArtworks((prev) =>
          prev.map((a) =>
            a.id === item.id ? { ...a, downloadsCount: a.downloadsCount + 1 } : a,
          ),
        );
        setCreatorProfile((prev) =>
          prev
            ? {
                ...prev,
                artworks: prev.artworks.map((a) =>
                  a.id === item.id ? { ...a, downloadsCount: a.downloadsCount + 1 } : a,
                ),
              }
            : prev,
        );
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 403) {
          navigateToCreator(item.author.username);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not load 3D preview.');
      } finally {
        setBusyItemId(null);
      }
    },
    [navigateToCreator, showToast],
  );

  const handleOpenArtwork = useCallback(
    async (item: CommunityArtwork) => {
      if (!item.isUnlocked) {
        navigateToCreator(item.author.username);
        return;
      }
      setBusyItemId(`open-${item.id}`);
      try {
        const { projectJson } = await downloadCommunityArtwork(item.id);
        const parsed = deserializeGuratProject(projectJson);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        await onOpenArtworkInStudio(parsed.project, item.title);
        setArtworks((prev) =>
          prev.map((a) =>
            a.id === item.id ? { ...a, downloadsCount: a.downloadsCount + 1 } : a,
          ),
        );
        closeCommunity();
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 403) {
          navigateToCreator(item.author.username);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not open artwork.');
      } finally {
        setBusyItemId(null);
      }
    },
    [navigateToCreator, onOpenArtworkInStudio, closeCommunity, showToast],
  );

  const handleDownloadArtworkFile = useCallback(
    async (item: CommunityArtwork) => {
      if (!item.isUnlocked) {
        navigateToCreator(item.author.username);
        return;
      }
      setBusyItemId(`dl-${item.id}`);
      try {
        const { projectJson, filename } = await downloadCommunityArtwork(item.id);
        triggerTextFileDownload(projectJson, filename);
        setArtworks((prev) =>
          prev.map((a) =>
            a.id === item.id ? { ...a, downloadsCount: a.downloadsCount + 1 } : a,
          ),
        );
        showToast(`Downloaded ${filename}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not download artwork.');
      } finally {
        setBusyItemId(null);
      }
    },
    [navigateToCreator, showToast],
  );

  const handleInstallBrush = useCallback(
    async (item: CommunityBrush) => {
      if (!item.isUnlocked) {
        navigateToCreator(item.author.username);
        return;
      }
      setBusyItemId(`brush-${item.id}`);
      try {
        const { brushJson } = await downloadCommunityBrush(item.id);
        const parsed = deserializeBrushFile(brushJson);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        await onInstallCommunityBrush(parsed.brush, {
          lockedSource: item.accessLevel === 'subscribers',
          authorName: item.author.displayName,
        });
        setBrushes((prev) =>
          prev.map((b) =>
            b.id === item.id ? { ...b, downloadsCount: b.downloadsCount + 1 } : b,
          ),
        );
        setCreatorProfile((prev) =>
          prev
            ? {
                ...prev,
                brushes: prev.brushes.map((b) =>
                  b.id === item.id ? { ...b, downloadsCount: b.downloadsCount + 1 } : b,
                ),
              }
            : prev,
        );
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 403) {
          navigateToCreator(item.author.username);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not install brush.');
      } finally {
        setBusyItemId(null);
      }
    },
    [navigateToCreator, onInstallCommunityBrush, showToast],
  );

  const handleToggleFollow = useCallback(
    async (profile: CreatorProfileResponse) => {
      if (!currentUser) {
        openAuthModal('login');
        return;
      }
      setCreatorBusyAction('follow');
      try {
        const res = await toggleCreatorFollow(profile.creator.id);
        setCreatorProfile((prev) =>
          prev && prev.creator.id === profile.creator.id
            ? { ...prev, isFollowing: res.following, followersCount: res.followersCount }
            : prev,
        );
        showToast(
          res.following
            ? `Following @${profile.creator.username}`
            : `Unfollowed @${profile.creator.username}`,
        );
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 401) {
          openAuthModal('login');
          return;
        }
        showToast(err instanceof Error ? err.message : 'Could not update follow status.');
      } finally {
        setCreatorBusyAction(null);
      }
    },
    [currentUser, openAuthModal, showToast],
  );

  const requestCheckoutConfirm = useCallback(
    (
      profile: CreatorProfileResponse,
      provider: PaymentProvider,
      currency?: CurrencyCode,
    ) => {
      if (!currentUser) {
        openAuthModal('login');
        return;
      }
      setPassConfirm({ kind: 'checkout', profile, provider, currency });
    },
    [currentUser, openAuthModal],
  );

  const handleCheckout = useCallback(
    async (
      profile: CreatorProfileResponse,
      provider: PaymentProvider,
      currency?: CurrencyCode,
    ) => {
      if (!currentUser) {
        openAuthModal('login');
        return;
      }
      setCreatorBusyAction(`pay-${provider}`);
      try {
        const res = await createPassCheckout({
          creatorId: profile.creator.id,
          provider,
          currency,
        });
        setPassConfirm(null);
        if (res.mode === 'sandbox') {
          showToast(
            `Activated 30-day sandbox pass for @${profile.creator.username}`,
          );
          await loadCreator(profile.creator.username);
          return;
        }
        const redirectTarget = res.mode === 'stripe' ? res.checkoutUrl : res.redirectUrl;
        window.location.assign(redirectTarget);
      } catch (err) {
        setPassConfirm(null);
        if (err instanceof CommunityApiError && err.status === 401) {
          openAuthModal('login');
          return;
        }
        showToast(err instanceof Error ? err.message : 'Checkout could not be started.');
      } finally {
        setCreatorBusyAction(null);
      }
    },
    [currentUser, openAuthModal, loadCreator, showToast],
  );

  const handleCancelMembership = useCallback(
    async (membershipId: string, refreshCreatorName?: string) => {
      setCreatorBusyAction(`cancel-${membershipId}`);
      setMembershipError(null);
      setMembershipFeedback(null);
      try {
        const res = await manageMembership({ action: 'cancel', membershipId });
        if (!res.ok) {
          const msg = res.error || 'Could not cancel subscription.';
          setMembershipError(msg);
          showToast(msg);
          return;
        }
        const periodLabel = res.currentPeriodEnd
          ? ` Access remains active until ${formatShortDate(res.currentPeriodEnd)}.`
          : '';
        const msg = `Subscription cancelled.${periodLabel}`;
        setMembershipFeedback(msg);
        showToast(msg);
        setMyMemberships((prev) =>
          prev.map((m) =>
            m.id === membershipId
              ? {
                  ...m,
                  status: res.status ?? 'cancelled',
                  currentPeriodEnd: res.currentPeriodEnd ?? m.currentPeriodEnd,
                }
              : m,
          ),
        );
        if (refreshCreatorName) {
          await loadCreator(refreshCreatorName);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not cancel subscription.';
        setMembershipError(msg);
        showToast(msg);
      } finally {
        setCreatorBusyAction(null);
      }
    },
    [loadCreator, showToast],
  );

  const handleOpenBillingPortal = useCallback(
    async (membershipId: string) => {
      setCreatorBusyAction(`portal-${membershipId}`);
      setMembershipError(null);
      setMembershipFeedback(null);
      try {
        const res = await manageMembership({ action: 'portal', membershipId });
        if (res.ok && res.portalUrl) {
          setMembershipFeedback('Opened Stripe Billing Portal.');
          showToast('Opened Stripe Billing Portal.');
          window.open(res.portalUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        const msg =
          res.error || 'External billing portal is not available for this membership.';
        setMembershipError(msg);
        showToast(msg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not open billing portal.';
        setMembershipError(msg);
        showToast(msg);
      } finally {
        setCreatorBusyAction(null);
      }
    },
    [showToast],
  );

  const handleOpenReportForm = useCallback(
    (targetType: 'artwork' | 'brush', targetId: string, title: string) => {
      if (!currentUser) {
        openAuthModal('login');
        return;
      }
      setReportTarget({ targetType, targetId, title });
      setReportReason('spam');
      setReportDetails('');
      setReportError(null);
    },
    [currentUser, openAuthModal],
  );

  const handleSubmitReport = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!reportTarget) return;
      setReportSubmitting(true);
      setReportError(null);
      try {
        const trimmedDetails = reportDetails.trim();
        const res = await reportCommunityContent({
          targetType: reportTarget.targetType,
          targetId: reportTarget.targetId,
          reason: reportReason,
          details: trimmedDetails.length > 0 ? trimmedDetails : undefined,
        });
        const key = `${reportTarget.targetType}:${reportTarget.targetId}`;
        setReportedItems((prev) => ({
          ...prev,
          [key]: res.alreadyReported ? 'already' : 'submitted',
        }));
        showToast(
          res.alreadyReported
            ? 'You have already reported this item.'
            : 'Report submitted for moderation review.',
        );
        setReportTarget(null);
        setReportDetails('');
      } catch (err) {
        if (err instanceof CommunityApiError && err.status === 401) {
          openAuthModal('login');
          return;
        }
        setReportError(err instanceof Error ? err.message : 'Could not submit report.');
      } finally {
        setReportSubmitting(false);
      }
    },
    [openAuthModal, reportDetails, reportReason, reportTarget, showToast],
  );

  const handleSignOut = useCallback(async () => {
    try {
      await logoutAccount();
    } catch {
      // Clear local user state even if server session was already expired.
    }
    setCurrentUser(null);
    showToast('Signed out');
    if (activeTab === 'dashboard') {
      setActiveTab('artworks');
    }
  }, [activeTab, setCurrentUser, showToast]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileStatus(null);
    const trimmedName = profileDisplayName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      setProfileError('Display name must be between 2 and 50 characters.');
      return;
    }
    const trimmedBio = profileBio.trim();
    if (trimmedBio.length > 280) {
      setProfileError('Bio must be 280 characters or fewer.');
      return;
    }
    const trimmedWebsite = profileWebsiteUrl.trim();
    if (trimmedWebsite.length > 0) {
      try {
        const parsed = new URL(trimmedWebsite);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          setProfileError('Website URL must start with http:// or https://.');
          return;
        }
      } catch {
        setProfileError('Enter a valid Website URL starting with http:// or https://.');
        return;
      }
    }

    setProfileSaving(true);
    try {
      const res = await updateCreatorProfile({
        displayName: trimmedName,
        bio: trimmedBio,
        websiteUrl: trimmedWebsite.length > 0 ? trimmedWebsite : null,
      });
      setCurrentUser(res.user);
      setProfileWebsiteUrl(res.user.websiteUrl ?? '');
      setProfileStatus('Creator profile updated.');
      showToast('Creator profile updated');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save profile.';
      setProfileError(msg);
      showToast(msg);
    } finally {
      setProfileSaving(false);
    }
  };

  const buildTierPayload = (nextActive: boolean) => {
    setTierError(null);
    const trimmedTitle = tierTitle.trim();
    if (!trimmedTitle) {
      setTierError('Enter a title for your 30-Day Creator Pass tier.');
      return null;
    }
    const priceIdr = Math.max(0, Math.round(Number(tierPriceIdr) || 0));
    const usdFloat = Number(tierPriceUsd);
    const priceUsdCents =
      Number.isFinite(usdFloat) && usdFloat > 0 ? Math.round(usdFloat * 100) : 0;

    if (nextActive && priceIdr === 0 && priceUsdCents === 0) {
      setTierError('Enable at least IDR or USD pricing when the tier is active.');
      return null;
    }

    return {
      title: trimmedTitle,
      description: tierDescription.trim(),
      priceIdr,
      priceUsdCents,
      isActive: nextActive,
    };
  };

  const commitSaveTier = async (
    payload: {
      title: string;
      description: string;
      priceIdr: number;
      priceUsdCents: number;
      isActive: boolean;
    },
    intent: 'enable' | 'disable' | 'update',
  ) => {
    setTierSaving(true);
    setTierError(null);
    try {
      const res = await upsertMyCreatorTier(payload);
      const nextTier = res.tier;
      setSavedTier(nextTier);
      setTierPriceDirty(false);
      setTierActive(nextTier.isActive);
      setTierTitle(nextTier.title);
      setTierDescription(nextTier.description);
      setTierPriceIdr(String(nextTier.priceIdr));
      setTierPriceUsd(
        nextTier.priceUsdCents > 0
          ? (nextTier.priceUsdCents / 100).toFixed(
              nextTier.priceUsdCents % 100 === 0 ? 0 : 2,
            )
          : '0',
      );
      setPassConfirm(null);
      showToast(
        intent === 'enable'
          ? 'Creator Pass activated'
          : intent === 'disable'
            ? 'Creator Pass deactivated'
            : 'Creator Pass updated',
      );
    } catch (err) {
      setPassConfirm(null);
      setTierError(err instanceof Error ? err.message : 'Could not save Creator Pass tier.');
    } finally {
      setTierSaving(false);
    }
  };

  const handleToggleTierActive = () => {
    const nextActive = !tierActive;
    const payload = buildTierPayload(nextActive);
    if (!payload) return;
    setPassConfirm({
      kind: 'save-tier',
      intent: nextActive ? 'enable' : 'disable',
      payload,
    });
  };

  const handleTierPriceIdrChange = (raw: string) => {
    setTierPriceDirty(true);
    setTierPriceIdr(raw);
    if (!autoConvertPrice) return;
    const idrNum = Number(raw);
    if (!raw.trim() || !Number.isFinite(idrNum) || idrNum <= 0) {
      setTierPriceUsd('0');
      return;
    }
    setTierPriceUsd(String(convertIdrToUsd(idrNum, currencyCtx.rates)));
  };

  const handleTierPriceUsdChange = (raw: string) => {
    setTierPriceDirty(true);
    setTierPriceUsd(raw);
    if (!autoConvertPrice) return;
    const usdNum = Number(raw);
    if (!raw.trim() || !Number.isFinite(usdNum) || usdNum <= 0) {
      setTierPriceIdr('0');
      return;
    }
    setTierPriceIdr(String(convertUsdToIdr(usdNum, currencyCtx.rates)));
  };

  const handleSaveTier = async (e: FormEvent) => {
    e.preventDefault();
    const shouldActivate = !savedTier && !tierActive;
    const nextActive = shouldActivate ? true : tierActive;
    const payload = buildTierPayload(nextActive);
    if (!payload) return;

    if (shouldActivate) {
      setPassConfirm({ kind: 'save-tier', intent: 'enable', payload });
      return;
    }
    if (nextActive) {
      setPassConfirm({ kind: 'save-tier', intent: 'update', payload });
      return;
    }
    await commitSaveTier(payload, 'update');
  };

  const handleToggleItemAccess = async (kind: 'artwork' | 'brush', id: string, current: AccessLevel) => {
    const next: AccessLevel = current === 'free' ? 'subscribers' : 'free';
    try {
      if (kind === 'artwork') {
        const res = await updateCommunityArtwork(id, { accessLevel: next });
        setMyArtworks((prev) => prev.map((a) => (a.id === id ? res.artwork : a)));
      } else {
        const res = await updateCommunityBrush(id, { accessLevel: next });
        setMyBrushes((prev) => prev.map((b) => (b.id === id ? res.brush : b)));
      }
      showToast(next === 'free' ? 'Changed to Free (Public)' : 'Changed to Subscribers Only');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update access level.');
    }
  };

  const handleDeleteItem = async (kind: 'artwork' | 'brush', id: string) => {
    try {
      if (kind === 'artwork') {
        await deleteCommunityArtwork(id);
        setMyArtworks((prev) => prev.filter((a) => a.id !== id));
      } else {
        await deleteCommunityBrush(id);
        setMyBrushes((prev) => prev.filter((b) => b.id !== id));
      }
      setConfirmDeleteKey(null);
      showToast(kind === 'artwork' ? 'Artwork deleted' : 'Brush deleted');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete item.');
    }
  };

  const isViewingOwnProfile = useMemo(
    () => Boolean(currentUser && creatorProfile && currentUser.id === creatorProfile.creator.id),
    [currentUser, creatorProfile],
  );

  if (!open) return null;

  const renderInlineReportPanel = (
    targetType: 'artwork' | 'brush',
    targetId: string,
    title: string,
  ) => {
    const key = `${targetType}:${targetId}`;
    const reportedStatus = reportedItems[key];
    const isReporting =
      reportTarget?.targetType === targetType && reportTarget.targetId === targetId;

    if (isReporting) {
      return (
        <form
          onSubmit={(e) => void handleSubmitReport(e)}
          aria-label={`Report form for ${title}`}
          className="mt-1 flex flex-col gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--studio-fg)]">
              Report {targetType === 'artwork' ? 'Artwork' : 'Brush'}
            </span>
            <button
              type="button"
              onClick={() => {
                setReportTarget(null);
                setReportError(null);
              }}
              aria-label="Cancel report"
              className="studio-btn h-10 w-10"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.85} />
            </button>
          </div>

          {reportError ? (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-lg border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              <span>{reportError}</span>
            </div>
          ) : null}

          <label className="flex flex-col gap-1 text-[11.5px] font-medium text-[var(--studio-fg)]">
            <span>Reason</span>
            <select
              aria-label="Report reason"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as ContentReportReason)}
              className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-[12.5px] text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
            >
              {REPORT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11.5px] font-medium text-[var(--studio-fg)]">
            <span>Details (optional)</span>
            <textarea
              aria-label="Report details"
              rows={2}
              maxLength={400}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Share context for moderators..."
              className="w-full resize-none rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
            />
          </label>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={reportSubmitting}
              className="studio-chip studio-chip-active min-h-10 flex-1 justify-center gap-1.5 px-3 text-[12px] font-semibold"
            >
              {reportSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Flag className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              )}
              <span>{reportSubmitting ? 'Submitting...' : 'Submit Report'}</span>
            </button>
            <button
              type="button"
              disabled={reportSubmitting}
              onClick={() => {
                setReportTarget(null);
                setReportError(null);
              }}
              className="studio-chip min-h-10 border border-[var(--studio-border)] px-3 text-[12px]"
            >
              Cancel
            </button>
          </div>
        </form>
      );
    }

    if (reportedStatus) {
      return (
        <div
          role="status"
          className="mt-1 flex items-center gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-2 text-[11.5px] text-[var(--studio-fg-muted)]"
        >
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" strokeWidth={2} />
          <span>
            {reportedStatus === 'already'
              ? 'Already reported. Moderators have this item in queue.'
              : 'Report submitted. Thank you for helping keep Gurat safe.'}
          </span>
        </div>
      );
    }

    return null;
  };

  const renderArtworkCard = (item: CommunityArtwork) => {
    const isPreviewing = busyItemId === `preview-${item.id}`;
    const isOpening = busyItemId === `open-${item.id}`;
    const isDownloading = busyItemId === `dl-${item.id}`;

    return (
      <article
        key={item.id}
        className="flex flex-col overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]"
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--studio-canvas)]">
          {item.previewUrl ? (
            <img
              src={item.previewUrl}
              alt={item.title}
              width={400}
              height={300}
              loading="lazy"
              className={`h-full w-full object-cover ${
                !item.isUnlocked ? 'scale-105 blur-[10px]' : ''
              }`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--studio-fg-muted)]">
              {item.isUnlocked ? (
                <Box className="h-7 w-7" strokeWidth={1.5} />
              ) : (
                <Lock className="h-7 w-7" strokeWidth={1.6} />
              )}
            </div>
          )}

          {!item.isUnlocked ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/45 p-3 text-center text-white">
              <Lock className="h-5 w-5" strokeWidth={2} />
              <span className="text-[11.5px] font-semibold">Subscribers Only</span>
            </div>
          ) : null}

          <div className="absolute left-2.5 top-2.5">
            <AccessBadge accessLevel={item.accessLevel} isUnlocked={item.isUnlocked} />
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 p-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
              {item.title}
            </h3>
            <button
              type="button"
              onClick={() => navigateToCreator(item.author.username)}
              className="mt-0.5 inline-flex min-h-6 items-center gap-1.5 text-[12px] text-[var(--studio-fg-muted)] transition-colors hover:text-[var(--studio-fg)]"
            >
              <span>@{item.author.username}</span>
            </button>
          </div>

          {item.description ? (
            <p className="line-clamp-2 text-[12px] leading-snug text-[var(--studio-fg-muted)]">
              {item.description}
            </p>
          ) : null}

          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleToggleLike('artwork', item.id)}
              aria-label={item.likedByMe ? `Unlike ${item.title}` : `Like ${item.title}`}
              aria-pressed={item.likedByMe}
              className={`studio-chip min-h-10 gap-1.5 px-2.5 tabular-nums ${
                item.likedByMe ? 'studio-chip-active' : ''
              }`}
            >
              <Heart
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.85}
                fill={item.likedByMe ? 'currentColor' : 'none'}
              />
              <span>{item.likesCount}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{item.downloadsCount}</span>
              </span>
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => handleOpenReportForm('artwork', item.id, item.title)}
                  aria-label={`Report ${item.title}`}
                  title={`Report ${item.title}`}
                  className="studio-btn min-h-10 min-w-10 text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]"
                >
                  <Flag className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          </div>

          {renderInlineReportPanel('artwork', item.id, item.title)}

          {item.isUnlocked ? (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                disabled={isPreviewing}
                onClick={() => void handlePreviewArtwork(item)}
                className="studio-chip min-h-10 w-full gap-1.5 border border-[var(--studio-border)] px-3 font-medium"
              >
                {isPreviewing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                )}
                <span>Preview 3D</span>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isOpening}
                  onClick={() => void handleOpenArtwork(item)}
                  className="studio-chip studio-chip-active min-h-10 flex-1 gap-1.5 px-3 font-semibold"
                >
                  {isOpening ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                  ) : (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                  )}
                  <span>Open in Studio</span>
                </button>
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() => void handleDownloadArtworkFile(item)}
                  aria-label={`Download ${item.title} .gurat`}
                  title="Download .gurat file"
                  className="studio-chip min-h-10 min-w-10 shrink-0 border border-[var(--studio-border)] px-2.5"
                >
                  {isDownloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => navigateToCreator(item.author.username)}
              className="studio-chip min-h-10 w-full gap-1.5 border border-[var(--studio-border)] px-3 font-semibold"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
              <span>Unlock via Creator Pass</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  const renderBrushCard = (item: CommunityBrush) => {
    const isInstalling = busyItemId === `brush-${item.id}`;

    return (
      <article
        key={item.id}
        className="flex flex-col overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]"
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--studio-canvas)]">
          {item.previewUrl ? (
            <img
              src={item.previewUrl}
              alt={`${item.name} stroke preview`}
              width={400}
              height={300}
              loading="lazy"
              className={`h-full w-full object-cover ${
                !item.isUnlocked ? 'scale-105 blur-[10px]' : ''
              }`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--studio-fg-muted)]">
              {item.isUnlocked ? (
                <Brush className="h-7 w-7" strokeWidth={1.5} />
              ) : (
                <Lock className="h-7 w-7" strokeWidth={1.6} />
              )}
            </div>
          )}

          {!item.isUnlocked ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/45 p-3 text-center text-white">
              <Lock className="h-5 w-5" strokeWidth={2} />
              <span className="text-[11.5px] font-semibold">Subscribers Only</span>
            </div>
          ) : null}

          <div className="absolute left-2.5 top-2.5">
            <AccessBadge accessLevel={item.accessLevel} isUnlocked={item.isUnlocked} />
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 p-3.5">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
                {item.name}
              </h3>
              <span className="shrink-0 rounded-full border border-[var(--studio-border)] px-2 py-0.5 text-[10px] font-medium capitalize text-[var(--studio-fg-muted)]">
                {item.category}
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigateToCreator(item.author.username)}
              className="mt-0.5 inline-flex min-h-6 items-center gap-1.5 text-[12px] text-[var(--studio-fg-muted)] transition-colors hover:text-[var(--studio-fg)]"
            >
              <span>@{item.author.username}</span>
            </button>
          </div>

          {item.description ? (
            <p className="line-clamp-2 text-[12px] leading-snug text-[var(--studio-fg-muted)]">
              {item.description}
            </p>
          ) : null}

          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleToggleLike('brush', item.id)}
              aria-label={item.likedByMe ? `Unlike ${item.name}` : `Like ${item.name}`}
              aria-pressed={item.likedByMe}
              className={`studio-chip min-h-10 gap-1.5 px-2.5 tabular-nums ${
                item.likedByMe ? 'studio-chip-active' : ''
              }`}
            >
              <Heart
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.85}
                fill={item.likedByMe ? 'currentColor' : 'none'}
              />
              <span>{item.likesCount}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{item.downloadsCount}</span>
              </span>
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => handleOpenReportForm('brush', item.id, item.name)}
                  aria-label={`Report ${item.name}`}
                  title={`Report ${item.name}`}
                  className="studio-btn min-h-10 min-w-10 text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]"
                >
                  <Flag className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          </div>

          {renderInlineReportPanel('brush', item.id, item.name)}

          {item.isUnlocked ? (
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => void handleInstallBrush(item)}
              className="studio-chip studio-chip-active min-h-10 w-full gap-1.5 px-3 font-semibold"
            >
              {isInstalling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              )}
              <span>Install Brush</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigateToCreator(item.author.username)}
              className="studio-chip min-h-10 w-full gap-1.5 border border-[var(--studio-border)] px-3 font-semibold"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
              <span>Unlock via Creator Pass</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  const renderCreatorView = () => {
    if (creatorLoading) return <SkeletonGrid />;
    if (creatorError) {
      return (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setActiveTab(previousDiscoverTab)}
            className="studio-chip min-h-10 w-fit gap-1.5 px-3"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.85} />
            <span>Back to Discover</span>
          </button>
          <ErrorPanel
            message={creatorError}
            isOffline={creatorOffline}
            onRetry={creatorUsername ? () => void loadCreator(creatorUsername) : undefined}
          />
        </div>
      );
    }
    if (!creatorProfile) return null;

    const { creator, tier, followersCount, activeSubscribersCount, isFollowing, membership } =
      creatorProfile;
    const payments = authProviders?.payments;
    const canMidtrans = Boolean(payments?.midtrans && tier && tier.priceIdr > 0);
    const canStripe = Boolean(payments?.stripe && tier && tier.priceUsdCents > 0);
    const canSandbox = Boolean(payments?.sandbox);
    const hasAnyPaymentProvider = canMidtrans || canStripe || canSandbox;

    return (
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setActiveTab(previousDiscoverTab)}
            className="studio-chip min-h-10 gap-1.5 px-3"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.85} />
            <span>Back to Discover</span>
          </button>
        </div>

        {/* Profile Header */}
        <div className="flex flex-col gap-5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-5 md:flex-row md:items-start md:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <AvatarBadge name={creator.displayName} avatarUrl={creator.avatarUrl} size="lg" />
            <div className="min-w-0">
              <h3 className="truncate text-[18px] font-semibold tracking-tight text-[var(--studio-fg)]">
                {creator.displayName}
              </h3>
              <p className="text-[13px] text-[var(--studio-fg-muted)]">@{creator.username}</p>
              {creator.bio ? (
                <p className="mt-2 max-w-[65ch] text-[13px] leading-relaxed text-[var(--studio-fg)]">
                  {creator.bio}
                </p>
              ) : null}
              {creator.websiteUrl && /^https?:\/\//i.test(creator.websiteUrl) ? (
                <a
                  href={creator.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex min-h-8 items-center gap-1.5 text-[12.5px] font-medium text-[var(--studio-accent)] hover:underline"
                >
                  <Link2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                  <span className="truncate max-w-[300px]">{creator.websiteUrl}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.85} />
                </a>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-4 text-[12px] text-[var(--studio-fg-muted)]">
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Users className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                  <strong className="font-semibold text-[var(--studio-fg)]">
                    {followersCount}
                  </strong>{' '}
                  {followersCount === 1 ? 'Follower' : 'Followers'}
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <strong className="font-semibold text-[var(--studio-fg)]">
                    {activeSubscribersCount}
                  </strong>{' '}
                  {activeSubscribersCount === 1 ? 'Subscriber' : 'Subscribers'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {isViewingOwnProfile ? (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="studio-chip min-h-10 border border-[var(--studio-border)] px-4"
              >
                Manage My Studio
              </button>
            ) : (
              <button
                type="button"
                disabled={creatorBusyAction === 'follow'}
                onClick={() => void handleToggleFollow(creatorProfile)}
                aria-pressed={isFollowing}
                className={`studio-chip min-h-10 gap-1.5 px-5 font-semibold ${
                  isFollowing
                    ? 'border border-[var(--studio-border)]'
                    : 'studio-chip-active'
                }`}
              >
                {creatorBusyAction === 'follow' ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                ) : isFollowing ? (
                  <Check className="h-4 w-4" strokeWidth={2} />
                ) : (
                  <Plus className="h-4 w-4" strokeWidth={2} />
                )}
                <span>{isFollowing ? 'Following' : 'Follow'}</span>
              </button>
            )}
          </div>
        </div>

        {/* 30-Day Creator Pass Card */}
        {tier && tier.isActive ? (
          <section
            aria-label="30-Day Creator Pass"
            className="flex flex-col gap-4 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-5"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h4 className="text-[15px] font-semibold tracking-tight text-[var(--studio-fg)]">
                  {tier.title}
                </h4>
                {tier.description ? (
                  <p className="mt-1 max-w-[65ch] text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
                    {tier.description}
                  </p>
                ) : (
                  <p className="mt-1 text-[12.5px] text-[var(--studio-fg-muted)]">
                    30-day access to all subscriber-only 3D artworks and custom brushes from @{creator.username}.
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-baseline gap-2.5 tabular-nums sm:flex-col sm:items-end sm:gap-0.5">
                {(() => {
                  const localEstimate = resolveViewerLocalPrice(tier, currencyCtx);
                  const countryLabel = getCountryName(currencyCtx.country);
                  const preferUsdFirst = currencyCtx.currency !== 'IDR';
                  return (
                    <>
                      {localEstimate && !localEstimate.isExactBillingCurrency ? (
                        <span className="text-[15.5px] font-semibold text-[var(--studio-fg)]">
                          ≈ {localEstimate.formatted}
                          <span className="text-[11.5px] font-normal text-[var(--studio-fg-muted)]">
                            {' '}/ 30 days{countryLabel ? ` (${currencyCtx.currency})` : ''}
                          </span>
                        </span>
                      ) : null}
                      {preferUsdFirst ? (
                        <>
                          {tier.priceUsdCents > 0 ? (
                            <span
                              className={
                                localEstimate && !localEstimate.isExactBillingCurrency
                                  ? 'text-[12px] font-medium text-[var(--studio-fg-muted)]'
                                  : 'text-[15px] font-semibold text-[var(--studio-fg)]'
                              }
                            >
                              {formatUsdCents(tier.priceUsdCents)}
                              <span className="text-[11.5px] font-normal text-[var(--studio-fg-muted)]">
                                {' '}/ 30 days
                              </span>
                            </span>
                          ) : null}
                          {tier.priceIdr > 0 ? (
                            <span className="text-[12.5px] font-medium text-[var(--studio-fg-muted)]">
                              {formatIdr(tier.priceIdr)}
                              <span className="text-[11.5px] font-normal text-[var(--studio-fg-muted)]">
                                {' '}/ 30 days
                              </span>
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          {tier.priceIdr > 0 ? (
                            <span className="text-[15px] font-semibold text-[var(--studio-fg)]">
                              {formatIdr(tier.priceIdr)}
                              <span className="text-[11.5px] font-normal text-[var(--studio-fg-muted)]">
                                {' '}/ 30 days
                              </span>
                            </span>
                          ) : null}
                          {tier.priceUsdCents > 0 ? (
                            <span className="text-[13px] font-medium text-[var(--studio-fg-muted)]">
                              {formatUsdCents(tier.priceUsdCents)}
                              <span className="text-[11.5px] font-normal text-[var(--studio-fg-muted)]">
                                {' '}/ 30 days
                              </span>
                            </span>
                          ) : null}
                        </>
                      )}
                      {countryLabel ? (
                        <span className="text-[11px] font-normal text-[var(--studio-fg-muted)]">
                          Region: {countryLabel} ({currencyCtx.currency})
                        </span>
                      ) : null}
                    </>
                  );
                })()}
              </div>
            </div>

            {membership ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--studio-divider)] pt-3.5">
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--studio-fg)]">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-active-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--studio-active-fg)]">
                    <Check className="h-3 w-3" strokeWidth={2.2} />
                    <span>
                      {membership.status === 'cancelled' ? 'Cancelled' : 'Active'}
                    </span>
                  </span>
                  <span>
                    {membership.status === 'cancelled' ? 'Access until' : 'Active until'}{' '}
                    <strong>{formatShortDate(membership.currentPeriodEnd)}</strong>
                    {membership.provider === 'sandbox' ? ' (Sandbox)' : ''}
                  </span>
                </div>

                {membership.status === 'active' ? (
                  <button
                    type="button"
                    disabled={creatorBusyAction === `cancel-${membership.id}`}
                    onClick={() => void handleCancelMembership(membership.id, creator.username)}
                    className="studio-chip studio-btn-danger min-h-10 border border-[var(--studio-border)] px-3.5"
                  >
                    Cancel Renewal
                  </button>
                ) : null}
              </div>
            ) : !isViewingOwnProfile ? (
              <div className="flex flex-col gap-2.5 border-t border-[var(--studio-divider)] pt-3.5">
                {hasAnyPaymentProvider ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {canMidtrans ? (
                      <button
                        type="button"
                        disabled={creatorBusyAction !== null}
                        onClick={() => requestCheckoutConfirm(creatorProfile, 'midtrans', 'IDR')}
                        className="studio-chip studio-chip-active min-h-10 gap-2 px-4 font-semibold"
                      >
                        {creatorBusyAction === 'pay-midtrans' ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                        )}
                        <span>Pay with Midtrans (IDR)</span>
                      </button>
                    ) : null}

                    {canStripe ? (
                      <button
                        type="button"
                        disabled={creatorBusyAction !== null}
                        onClick={() => requestCheckoutConfirm(creatorProfile, 'stripe', 'USD')}
                        className="studio-chip studio-chip-active min-h-10 gap-2 px-4 font-semibold"
                      >
                        {creatorBusyAction === 'pay-stripe' ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                        )}
                        <span>Pay with Stripe (USD)</span>
                      </button>
                    ) : null}

                    {canSandbox ? (
                      <button
                        type="button"
                        disabled={creatorBusyAction !== null}
                        onClick={() => requestCheckoutConfirm(creatorProfile, 'sandbox')}
                        className={`studio-chip min-h-10 gap-2 px-4 font-semibold ${
                          !canMidtrans && !canStripe
                            ? 'studio-chip-active'
                            : 'border border-[var(--studio-border)]'
                        }`}
                      >
                        {creatorBusyAction === 'pay-sandbox' ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        ) : (
                          <Check className="h-4 w-4 shrink-0" strokeWidth={2} />
                        )}
                        <span>Activate 30-Day Test Pass (Sandbox)</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--studio-fg-muted)]">
                    Payment providers are not configured yet on this server.
                  </p>
                )}

                {canSandbox ? (
                  <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                    Sandbox mode is enabled for testing. No real payment is charged.
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Creator Artworks */}
        <section className="flex flex-col gap-3">
          <h4 className="text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
            Artworks ({creatorProfile.artworks.length})
          </h4>
          {creatorProfile.artworks.length === 0 ? (
            <p className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-6 text-center text-[12.5px] text-[var(--studio-fg-muted)]">
              No published artworks yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {creatorProfile.artworks.map(renderArtworkCard)}
            </div>
          )}
        </section>

        {/* Creator Brushes */}
        <section className="flex flex-col gap-3">
          <h4 className="text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
            Brushes &amp; Tools ({creatorProfile.brushes.length})
          </h4>
          {creatorProfile.brushes.length === 0 ? (
            <p className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-6 text-center text-[12.5px] text-[var(--studio-fg-muted)]">
              No published brushes yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {creatorProfile.brushes.map(renderBrushCard)}
            </div>
          )}
        </section>
      </div>
    );
  };

  const renderDashboardView = () => {
    if (!currentUser) {
      return (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg)]">
            <User className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div className="max-w-sm">
            <h3 className="text-[15px] font-semibold text-[var(--studio-fg)]">
              Sign in to access My Studio
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
              Manage your creator profile, configure your 30-Day Creator Pass tier, and oversee your published artworks, brushes, and memberships.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="studio-chip studio-chip-active min-h-10 gap-2 px-5 font-semibold"
          >
            <LogIn className="h-4 w-4" strokeWidth={1.85} />
            <span>Sign In</span>
          </button>
        </div>
      );
    }

    if (dashLoading) return <SkeletonGrid />;
    if (dashError) {
      return (
        <ErrorPanel
          message={dashError}
          isOffline={dashOffline}
          onRetry={() => void loadDashboard()}
        />
      );
    }

    return (
      <div className="flex flex-col gap-6">
        {/* Top Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
          <div className="flex min-w-0 items-center gap-3">
            <AvatarBadge name={currentUser.displayName} avatarUrl={currentUser.avatarUrl} size="lg" />
            <div className="min-w-0">
              <h3 className="truncate text-[16px] font-semibold text-[var(--studio-fg)]">
                {currentUser.displayName}
              </h3>
              <p className="text-[12.5px] text-[var(--studio-fg-muted)]">
                @{currentUser.username} ·{' '}
                <span className="tabular-nums">{dashFollowerCount}</span> followers ·{' '}
                <span className="tabular-nums">{dashSubscriberCount}</span> subscribers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigateToCreator(currentUser.username)}
            className="studio-chip min-h-10 border border-[var(--studio-border)] px-3.5"
          >
            View Public Profile
          </button>
        </div>

        {/* Profile + Tier Forms */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <form
            onSubmit={(e) => void handleSaveProfile(e)}
            className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-5"
          >
            <h4 className="text-[15px] font-semibold tracking-tight text-[var(--studio-fg)]">
              Creator Profile
            </h4>

            {profileError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[12px] text-[var(--studio-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span>{profileError}</span>
              </div>
            ) : null}

            {profileStatus ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[12px] text-[var(--studio-fg)]"
              >
                <Check className="h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={2} />
                <span>{profileStatus}</span>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${idPrefix}-dash-name`}
                className="text-[12px] font-medium text-[var(--studio-fg)]"
              >
                Display Name
              </label>
              <input
                id={`${idPrefix}-dash-name`}
                type="text"
                maxLength={50}
                value={profileDisplayName}
                onChange={(e) => {
                  setProfileDisplayName(e.target.value);
                  setProfileError(null);
                  setProfileStatus(null);
                }}
                className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${idPrefix}-dash-bio`}
                className="text-[12px] font-medium text-[var(--studio-fg)]"
              >
                Bio
              </label>
              <textarea
                id={`${idPrefix}-dash-bio`}
                rows={3}
                maxLength={280}
                value={profileBio}
                onChange={(e) => {
                  setProfileBio(e.target.value);
                  setProfileError(null);
                  setProfileStatus(null);
                }}
                placeholder="Tell visitors what you create in 3D."
                className="w-full resize-none rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${idPrefix}-dash-website`}
                className="text-[12px] font-medium text-[var(--studio-fg)]"
              >
                Website URL
              </label>
              <input
                id={`${idPrefix}-dash-website`}
                type="url"
                maxLength={512}
                value={profileWebsiteUrl}
                onChange={(e) => {
                  setProfileWebsiteUrl(e.target.value);
                  setProfileError(null);
                  setProfileStatus(null);
                }}
                placeholder="https://your-portfolio.com"
                className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={profileSaving}
              className="studio-chip studio-chip-active mt-auto min-h-10 w-fit px-4 font-semibold"
            >
              {profileSaving ? 'Saving...' : 'Save Profile'}
            </button>
          </form>

          <form
            onSubmit={(e) => void handleSaveTier(e)}
            className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-[15px] font-semibold tracking-tight text-[var(--studio-fg)]">
                    30-Day Creator Pass Tier
                  </h4>
                  {tierActive ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-active-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--studio-active-fg)]">
                      <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                      <span>Active</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--studio-fg-muted)]">
                      Inactive
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                  {tierActive
                    ? 'Live on your profile. Update details below or deactivate anytime.'
                    : savedTier
                      ? 'Paused on your profile. Click Activate when ready to offer it again.'
                      : 'Not active yet. Set your price below, then click Activate.'}
                </p>
              </div>
              <button
                type="button"
                disabled={tierSaving}
                onClick={handleToggleTierActive}
                className={`studio-chip min-h-10 shrink-0 px-3.5 ${
                  tierActive
                    ? 'studio-btn-danger border border-[var(--studio-border)] font-medium'
                    : 'studio-chip-active font-semibold'
                }`}
              >
                <span>{tierActive ? 'Deactivate' : 'Activate'}</span>
              </button>
            </div>

            {tierError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[12px] text-[var(--studio-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span>{tierError}</span>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${idPrefix}-tier-title`}
                className="text-[12px] font-medium text-[var(--studio-fg)]"
              >
                Tier Title
              </label>
              <input
                id={`${idPrefix}-tier-title`}
                type="text"
                maxLength={80}
                value={tierTitle}
                onChange={(e) => setTierTitle(e.target.value)}
                placeholder="Studio Member Pass"
                className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${idPrefix}-tier-desc`}
                className="text-[12px] font-medium text-[var(--studio-fg)]"
              >
                Description
              </label>
              <textarea
                id={`${idPrefix}-tier-desc`}
                rows={2}
                maxLength={500}
                value={tierDescription}
                onChange={(e) => setTierDescription(e.target.value)}
                placeholder="What supporters unlock for 30 days."
                className="w-full resize-none rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[11.5px]">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-[var(--studio-fg)]">
                <input
                  type="checkbox"
                  checked={autoConvertPrice}
                  onChange={(e) => setAutoConvertPrice(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-[var(--studio-accent)]"
                />
                <span>Auto-convert IDR / USD</span>
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                1 USD ≈ {formatIdr(Math.round(getUsdToIdrRate(currencyCtx.rates)))}
                {currencyCtx.source === 'live' ? ' (live)' : ' (est.)'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${idPrefix}-tier-idr`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Monthly Price (IDR)
                </label>
                <input
                  id={`${idPrefix}-tier-idr`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={tierPriceIdr}
                  onChange={(e) => handleTierPriceIdrChange(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] tabular-nums text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${idPrefix}-tier-usd`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Monthly Price (USD)
                </label>
                <input
                  id={`${idPrefix}-tier-usd`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.01}
                  value={tierPriceUsd}
                  onChange={(e) => handleTierPriceUsdChange(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] tabular-nums text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
                />
              </div>
            </div>

            {(() => {
              if (currencyCtx.currency === 'IDR' || currencyCtx.currency === 'USD') return null;
              const previewTier = {
                priceIdr: Math.max(0, Math.round(Number(tierPriceIdr) || 0)),
                priceUsdCents: Math.max(0, Math.round((Number(tierPriceUsd) || 0) * 100)),
              };
              const localPreview = resolveViewerLocalPrice(previewTier, currencyCtx);
              if (!localPreview) return null;
              const countryLabel = getCountryName(currencyCtx.country);
              return (
                <p className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                  Local estimate{countryLabel ? ` (${countryLabel})` : ''}: ≈{' '}
                  <strong className="font-semibold text-[var(--studio-fg)]">
                    {localPreview.formatted}
                  </strong>{' '}
                  / 30 days
                </p>
              );
            })()}

            <button
              type="submit"
              disabled={tierSaving}
              className="studio-chip studio-chip-active mt-auto min-h-10 w-fit px-4 font-semibold"
            >
              {tierSaving
                ? 'Saving...'
                : tierActive
                  ? 'Save Changes'
                  : savedTier
                    ? 'Save Draft'
                    : 'Activate Creator Pass'}
            </button>
          </form>
        </div>

        {/* My Published Items */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
              My Published Items ({myArtworks.length + myBrushes.length})
            </h4>
            <button
              type="button"
              onClick={() => openPublishModal('artwork')}
              className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5"
            >
              <UploadCloud className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              <span>Publish New</span>
            </button>
          </div>

          {myArtworks.length === 0 && myBrushes.length === 0 ? (
            <p className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-6 text-center text-[12.5px] text-[var(--studio-fg-muted)]">
              You have not published any artworks or brushes yet.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {myArtworks.map((item) => {
                const delKey = `artwork:${item.id}`;
                return (
                  <div
                    key={delKey}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Box className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.8} />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[var(--studio-fg)]">
                          {item.title}
                        </p>
                        <p className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                          Artwork · {item.downloadsCount} downloads · {item.likesCount} likes
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleItemAccess('artwork', item.id, item.accessLevel)
                        }
                        className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3"
                      >
                        {item.accessLevel === 'free' ? (
                          <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
                        ) : (
                          <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        <span>
                          {item.accessLevel === 'free' ? 'Free' : 'Subscribers Only'}
                        </span>
                      </button>

                      {confirmDeleteKey === delKey ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem('artwork', item.id)}
                            className="studio-chip min-h-10 bg-[var(--studio-danger)] px-3 font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="studio-chip min-h-10 px-3"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(delKey)}
                          aria-label={`Delete ${item.title}`}
                          className="studio-chip studio-btn-danger min-h-10 min-w-10 px-2.5 text-[var(--studio-danger)]"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {myBrushes.map((item) => {
                const delKey = `brush:${item.id}`;
                return (
                  <div
                    key={delKey}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Brush className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.8} />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[var(--studio-fg)]">
                          {item.name}
                        </p>
                        <p className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                          Brush · {item.downloadsCount} installs · {item.likesCount} likes
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleItemAccess('brush', item.id, item.accessLevel)
                        }
                        className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3"
                      >
                        {item.accessLevel === 'free' ? (
                          <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
                        ) : (
                          <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        <span>
                          {item.accessLevel === 'free' ? 'Free' : 'Subscribers Only'}
                        </span>
                      </button>

                      {confirmDeleteKey === delKey ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem('brush', item.id)}
                            className="studio-chip min-h-10 bg-[var(--studio-danger)] px-3 font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="studio-chip min-h-10 px-3"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(delKey)}
                          aria-label={`Delete ${item.name}`}
                          className="studio-chip studio-btn-danger min-h-10 min-w-10 px-2.5 text-[var(--studio-danger)]"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Memberships & Payment Gateway Status */}
        <section
          aria-label="Memberships and Payment Status"
          className="flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
              My Memberships ({myMemberships.length})
            </h4>
            <div
              aria-label="Payment gateway readiness"
              className="flex flex-wrap items-center gap-1.5 text-[11px]"
            >
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1 font-medium text-[var(--studio-fg)]">
                <CreditCard className="h-3 w-3 shrink-0" strokeWidth={1.8} />
                <span>
                  Stripe: {authProviders?.payments.stripe ? 'Ready' : 'Setup pending'}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1 font-medium text-[var(--studio-fg)]">
                <CreditCard className="h-3 w-3 shrink-0" strokeWidth={1.8} />
                <span>
                  Midtrans: {authProviders?.payments.midtrans ? 'Ready' : 'Setup pending'}
                </span>
              </span>
              {authProviders?.payments.sandbox ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1 font-medium text-[var(--studio-fg-muted)]">
                  <span>Sandbox: Enabled</span>
                </span>
              ) : null}
            </div>
          </div>

          {membershipError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[12px] text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span>{membershipError}</span>
            </div>
          ) : null}

          {membershipFeedback ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[12px] text-[var(--studio-fg)]"
            >
              <Check className="h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={2} />
              <span>{membershipFeedback}</span>
            </div>
          ) : null}

          {myMemberships.length === 0 ? (
            <p className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-6 text-center text-[12.5px] text-[var(--studio-fg-muted)]">
              You have no active Creator Pass memberships yet.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {myMemberships.map((m) => {
                const isCancelling = creatorBusyAction === `cancel-${m.id}`;
                const isOpeningPortal = creatorBusyAction === `portal-${m.id}`;
                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <AvatarBadge
                        name={m.creator.displayName}
                        avatarUrl={m.creator.avatarUrl}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigateToCreator(m.creator.username)}
                            className="truncate text-[13px] font-medium text-[var(--studio-fg)] hover:underline"
                          >
                            {m.tier.title} by @{m.creator.username}
                          </button>
                          <span className="inline-flex items-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--studio-fg)]">
                            {formatProviderLabel(m.provider)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
                          {m.isSandboxRevoked
                            ? 'Sandbox paused'
                            : m.status === 'cancelled'
                              ? `Cancelled, access until ${formatShortDate(m.currentPeriodEnd)}`
                              : `Renews / active until ${formatShortDate(m.currentPeriodEnd)}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isOpeningPortal || isCancelling}
                        onClick={() => void handleOpenBillingPortal(m.id)}
                        className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5 text-[12px]"
                      >
                        {isOpeningPortal ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                        )}
                        <span>Billing Portal</span>
                      </button>

                      {m.status === 'active' && m.isActiveAccess ? (
                        <button
                          type="button"
                          disabled={isCancelling || isOpeningPortal}
                          onClick={() => void handleCancelMembership(m.id)}
                          className="studio-chip studio-btn-danger min-h-10 border border-[var(--studio-border)] px-3.5 text-[12px]"
                        >
                          {isCancelling ? 'Cancelling...' : 'Cancel Subscription'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  };

  return (
    <>
    <div
      className="studio-backdrop fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeCommunity();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Gurat Community"
        className="studio-popover flex h-[min(92vh,880px)] w-[min(1120px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--studio-divider)] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 shrink-0 text-[var(--studio-fg)]" strokeWidth={1.85} />
            <h2 className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]">
              Community
            </h2>
          </div>

          <div className="order-3 flex w-full items-center gap-2 md:order-2 md:w-auto md:flex-1 md:justify-center md:px-4">
            <div className="relative w-full md:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--studio-fg-muted)]"
                strokeWidth={1.8}
              />
              <input
                type="search"
                aria-label="Search community"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search artworks, brushes, or @creators"
                className="min-h-10 w-full rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-9 pr-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="order-2 flex shrink-0 items-center gap-1.5 md:order-3">
            <button
              type="button"
              onClick={() => openPublishModal(activeTab === 'brushes' ? 'brush' : 'artwork')}
              className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3.5 font-semibold"
            >
              <UploadCloud className="h-4 w-4 shrink-0" strokeWidth={1.85} />
              <span className="hidden sm:inline">Publish</span>
            </button>

            {currentUser ? (
              <div className="flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-0.5 pl-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('dashboard')}
                  className="inline-flex min-h-9 items-center gap-1.5 pr-1 text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  <span>@{currentUser.username}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  aria-label="Sign out"
                  title="Sign Out"
                  className="studio-btn min-h-9 min-w-9"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.8} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5"
              >
                <LogIn className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={closeCommunity}
              aria-label="Close community hub"
              className="studio-btn shrink-0"
            >
              <X className="h-4 w-4" strokeWidth={1.85} />
            </button>
          </div>
        </header>

        {/* Tabs */}
        <nav
          role="tablist"
          aria-label="Community sections"
          className="grid grid-cols-3 items-center gap-1 border-b border-[var(--studio-divider)] px-3 py-2 sm:flex sm:gap-1.5 sm:px-5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'artworks'}
            onClick={() => {
              setPreviousDiscoverTab('artworks');
              setActiveTab('artworks');
            }}
            className={`studio-chip min-h-10 min-w-0 justify-center gap-1 px-2 text-[11.5px] font-medium sm:shrink-0 sm:gap-1.5 sm:px-3.5 sm:text-[12.5px] ${
              activeTab === 'artworks' ? 'studio-chip-active' : ''
            }`}
          >
            <Box className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" strokeWidth={1.8} />
            <span className="truncate">Artworks</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-label="Brushes & Tools"
            aria-selected={activeTab === 'brushes'}
            onClick={() => {
              setPreviousDiscoverTab('brushes');
              setActiveTab('brushes');
            }}
            className={`studio-chip min-h-10 min-w-0 justify-center gap-1 px-2 text-[11.5px] font-medium sm:shrink-0 sm:gap-1.5 sm:px-3.5 sm:text-[12.5px] ${
              activeTab === 'brushes' ? 'studio-chip-active' : ''
            }`}
          >
            <Brush className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" strokeWidth={1.8} />
            <span className="truncate">
              Brushes<span className="hidden sm:inline"> &amp; Tools</span>
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dashboard'}
            onClick={() => setActiveTab('dashboard')}
            className={`studio-chip min-h-10 min-w-0 justify-center gap-1 px-2 text-[11.5px] font-medium sm:shrink-0 sm:gap-1.5 sm:px-3.5 sm:text-[12.5px] ${
              activeTab === 'dashboard' ? 'studio-chip-active' : ''
            }`}
          >
            <User className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" strokeWidth={1.8} />
            <span className="truncate">My Studio</span>
          </button>
        </nav>

        {/* Body */}
        <div className="studio-scrollbar flex-1 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'artworks' ? (
            <div className="flex flex-col gap-4">
              <div
                role="group"
                aria-label="Filter artworks"
                className="flex flex-wrap items-center gap-1.5"
              >
                {FEED_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={feedFilter === f.id}
                    onClick={() => setFeedFilter(f.id)}
                    className={`studio-chip min-h-10 px-3.5 ${
                      feedFilter === f.id ? 'studio-chip-active' : ''
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {artworksLoading ? (
                <SkeletonGrid />
              ) : artworksError ? (
                <ErrorPanel
                  message={artworksError}
                  isOffline={artworksOffline}
                  onRetry={() => void loadArtworks()}
                />
              ) : artworks.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-5 py-12 text-center">
                  <Box className="h-6 w-6 text-[var(--studio-fg-muted)]" strokeWidth={1.6} />
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[var(--studio-fg)]">
                      No artworks found
                    </h3>
                    <p className="mt-1 text-[12.5px] text-[var(--studio-fg-muted)]">
                      {feedFilter === 'following' && !currentUser
                        ? 'Sign in and follow creators to see their latest 3D sketches here.'
                        : 'Try another filter or be the first to publish a 3D artwork.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openPublishModal('artwork')}
                    className="studio-chip studio-chip-active min-h-10 gap-1.5 px-4 font-semibold"
                  >
                    <UploadCloud className="h-4 w-4 shrink-0" strokeWidth={1.85} />
                    <span>Publish First Artwork</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {artworks.map(renderArtworkCard)}
                </div>
              )}
            </div>
          ) : activeTab === 'brushes' ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <div
                  role="group"
                  aria-label="Filter brushes"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {FEED_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={feedFilter === f.id}
                      onClick={() => setFeedFilter(f.id)}
                      className={`studio-chip min-h-10 px-3.5 ${
                        feedFilter === f.id ? 'studio-chip-active' : ''
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div
                  role="group"
                  aria-label="Brush category filter"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {BRUSH_CATEGORY_FILTERS.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={brushCategory === cat.id}
                      onClick={() => setBrushCategory(cat.id)}
                      className={`studio-chip min-h-10 px-3 text-[11.5px] ${
                        brushCategory === cat.id
                          ? 'studio-chip-active'
                          : 'border border-[var(--studio-border)] bg-transparent'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {brushesLoading ? (
                <SkeletonGrid />
              ) : brushesError ? (
                <ErrorPanel
                  message={brushesError}
                  isOffline={brushesOffline}
                  onRetry={() => void loadBrushes()}
                />
              ) : brushes.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-5 py-12 text-center">
                  <Brush className="h-6 w-6 text-[var(--studio-fg-muted)]" strokeWidth={1.6} />
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[var(--studio-fg)]">
                      No community brushes found
                    </h3>
                    <p className="mt-1 text-[12.5px] text-[var(--studio-fg-muted)]">
                      Try another category or craft a custom brush to share with the community.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeCommunity();
                      openCustomBrushStudio(null);
                    }}
                    className="studio-chip studio-chip-active min-h-10 gap-1.5 px-4 font-semibold"
                  >
                    <Plus className="h-4 w-4 shrink-0" strokeWidth={2} />
                    <span>Create Custom Brush</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {brushes.map(renderBrushCard)}
                </div>
              )}
            </div>
          ) : activeTab === 'creator' ? (
            renderCreatorView()
          ) : (
            renderDashboardView()
          )}
        </div>
      </div>
    </div>

    <Community3DPreviewModal
      open={previewState !== null}
      title={previewState?.item.title ?? ''}
      authorName={previewState?.item.author.displayName ?? ''}
      authorUsername={previewState?.item.author.username}
      project={previewState?.project ?? null}
      strokeCount={previewState?.project.strokes.length ?? previewState?.item.strokeCount}
      fillCount={previewState?.project.fills?.length ?? 0}
      isOpening={
        previewState ? busyItemId === `open-${previewState.item.id}` : false
      }
      onClose={() => setPreviewState(null)}
      onOpenInStudio={() => {
        if (!previewState) return;
        const { project, item } = previewState;
        setBusyItemId(`open-${item.id}`);
        void Promise.resolve(onOpenArtworkInStudio(project, item.title))
          .then(() => {
            setPreviewState(null);
            closeCommunity();
          })
          .catch((err) => {
            showToast(err instanceof Error ? err.message : 'Could not open artwork.');
          })
          .finally(() => setBusyItemId(null));
      }}
      onDownloadGurat={() => {
        if (!previewState) return;
        triggerTextFileDownload(previewState.projectJson, previewState.filename);
        showToast(`Downloaded ${previewState.filename}`);
      }}
    />

    {passConfirm !== null ? (() => {
      const isBusy = tierSaving || creatorBusyAction !== null;
      const isTierSave = passConfirm.kind === 'save-tier';
      const tierIntent = isTierSave ? passConfirm.intent : null;
      const tierForCheckout = !isTierSave ? passConfirm.profile.tier : null;
      const formattedPrices = isTierSave
        ? [
            passConfirm.payload.priceIdr > 0 ? formatIdr(passConfirm.payload.priceIdr) : null,
            passConfirm.payload.priceUsdCents > 0
              ? formatUsdCents(passConfirm.payload.priceUsdCents)
              : null,
          ]
            .filter(Boolean)
            .join(' / ') || 'Rp0'
        : passConfirm.provider === 'midtrans'
          ? formatIdr(tierForCheckout?.priceIdr ?? 0)
          : passConfirm.provider === 'stripe'
            ? formatUsdCents(tierForCheckout?.priceUsdCents ?? 0)
            : [
                (tierForCheckout?.priceIdr ?? 0) > 0
                  ? formatIdr(tierForCheckout?.priceIdr ?? 0)
                  : null,
                (tierForCheckout?.priceUsdCents ?? 0) > 0
                  ? formatUsdCents(tierForCheckout?.priceUsdCents ?? 0)
                  : null,
              ]
                .filter(Boolean)
                .join(' / ') || 'Rp0';

      const checkoutLocalEstimate =
        !isTierSave && tierForCheckout
          ? resolveViewerLocalPrice(tierForCheckout, currencyCtx)
          : null;
      const checkoutBillingCurrency =
        !isTierSave
          ? passConfirm.provider === 'midtrans'
            ? 'IDR'
            : passConfirm.provider === 'stripe'
              ? 'USD'
              : null
          : null;
      const showLocalEstimateInConfirm =
        checkoutLocalEstimate !== null &&
        checkoutBillingCurrency !== null &&
        checkoutLocalEstimate.currency !== checkoutBillingCurrency;

      const confirmHeading = isTierSave
        ? tierIntent === 'disable'
          ? 'Confirm Deactivate Creator Pass'
          : tierIntent === 'update'
            ? 'Confirm Creator Pass Update'
            : 'Confirm Creator Pass Activation'
        : passConfirm.provider === 'sandbox'
          ? 'Confirm 30-Day Test Pass Activation'
          : 'Confirm Creator Pass Purchase';

      const confirmActionLabel = isTierSave
        ? tierIntent === 'disable'
          ? tierSaving
            ? 'Deactivating...'
            : 'Yes, Deactivate Creator Pass'
          : tierIntent === 'update'
            ? tierSaving
              ? 'Saving...'
              : 'Yes, Save Changes'
            : tierSaving
              ? 'Activating...'
              : 'Yes, Activate Creator Pass'
        : passConfirm.provider === 'sandbox'
          ? creatorBusyAction !== null
            ? 'Activating...'
            : 'Yes, Activate Pass'
          : creatorBusyAction !== null
            ? 'Starting Payment...'
            : `Yes, Continue to ${formatProviderLabel(passConfirm.provider)}`;

      return (
        <div
          className="studio-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isBusy) {
              setPassConfirm(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${idPrefix}-pass-confirm-title`}
            className="studio-popover flex w-full max-w-md flex-col gap-4 rounded-[22px] border border-[var(--studio-border)] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CreditCard
                  className="h-5 w-5 shrink-0 text-[var(--studio-accent)]"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <h3
                  id={`${idPrefix}-pass-confirm-title`}
                  className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]"
                >
                  {confirmHeading}
                </h3>
              </div>
              <button
                type="button"
                disabled={isBusy}
                aria-label="Close confirmation"
                onClick={() => setPassConfirm(null)}
                className="studio-chip min-h-10 min-w-10 shrink-0 px-2"
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <p className="text-[13px] leading-relaxed text-[var(--studio-fg-muted)]">
              {isTierSave
                ? tierIntent === 'disable'
                  ? 'Please review what happens when you deactivate your 30-Day Creator Pass tier.'
                  : 'Please review your 30-Day Creator Pass details carefully before saving.'
                : 'Please review the pass summary below before proceeding.'}
            </p>

            <dl className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5 text-[13px]">
              {isTierSave ? (
                <>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Tier Title</dt>
                    <dd className="text-right font-semibold text-[var(--studio-fg)]">
                      {passConfirm.payload.title}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Status</dt>
                    <dd className="text-right font-semibold text-[var(--studio-fg)]">
                      {passConfirm.payload.isActive ? 'Active (Public)' : 'Inactive (Hidden)'}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Price (30 days)</dt>
                    <dd className="text-right font-semibold tabular-nums text-[var(--studio-fg)]">
                      {formattedPrices}
                    </dd>
                  </div>
                  {passConfirm.payload.description ? (
                    <div className="flex flex-col gap-0.5 border-t border-[var(--studio-divider)] pt-2">
                      <dt className="text-[12px] text-[var(--studio-fg-muted)]">Description</dt>
                      <dd className="text-[12.5px] leading-snug text-[var(--studio-fg)]">
                        {passConfirm.payload.description}
                      </dd>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Creator</dt>
                    <dd className="text-right font-semibold text-[var(--studio-fg)]">
                      {passConfirm.profile.creator.displayName} (@{passConfirm.profile.creator.username})
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Pass Tier</dt>
                    <dd className="text-right font-semibold text-[var(--studio-fg)]">
                      {tierForCheckout?.title ?? 'Creator Pass'}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Duration</dt>
                    <dd className="text-right font-medium text-[var(--studio-fg)]">30 days</dd>
                  </div>
                  {showLocalEstimateInConfirm && checkoutLocalEstimate ? (
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-[var(--studio-fg-muted)]">
                        Estimated ({checkoutLocalEstimate.currency})
                      </dt>
                      <dd className="text-right font-semibold tabular-nums text-[var(--studio-fg)]">
                        ≈ {checkoutLocalEstimate.formatted}
                      </dd>
                    </div>
                  ) : null}
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">
                      {showLocalEstimateInConfirm ? 'Billed Amount' : 'Amount'}
                    </dt>
                    <dd className="text-right font-semibold tabular-nums text-[var(--studio-fg)]">
                      {formattedPrices}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[var(--studio-fg-muted)]">Payment Method</dt>
                    <dd className="text-right font-medium text-[var(--studio-fg)]">
                      {passConfirm.provider === 'midtrans'
                        ? 'Midtrans (IDR)'
                        : passConfirm.provider === 'stripe'
                          ? 'Stripe (USD)'
                          : 'Sandbox Test Mode'}
                    </dd>
                  </div>
                </>
              )}
            </dl>

            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
              {isTierSave && tierIntent === 'disable' ? (
                <>
                  <li>
                    New supporters will no longer see or purchase your Creator Pass on Community Hub or Gurat Hub.
                  </li>
                  <li>
                    Existing active subscribers keep access until their current 30-day period ends.
                  </li>
                  <li>
                    You can activate your Creator Pass again anytime from My Studio.
                  </li>
                </>
              ) : isTierSave ? (
                <>
                  <li>
                    Your Creator Pass price will be publicly visible on Community Hub and Gurat Hub.
                  </li>
                  <li>
                    Supporters unlock all artworks and custom brushes marked as Subscribers Only for 30 days.
                  </li>
                  <li>
                    You can update pricing or deactivate this tier anytime from My Studio.
                  </li>
                </>
              ) : passConfirm.provider === 'sandbox' ? (
                <>
                  <li>
                    Sandbox mode is for testing only and does not charge real money.
                  </li>
                  <li>
                    Sandbox test passes may be revoked automatically when live billing is enforced.
                  </li>
                </>
              ) : (
                <>
                  <li>
                    You will be redirected to {formatProviderLabel(passConfirm.provider)} to complete payment securely.
                  </li>
                  <li>
                    Your 30-day access activates automatically once payment settles.
                  </li>
                </>
              )}
              <li>
                By continuing, you agree to the{' '}
                <a
                  href="/terms.html"
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 text-[var(--studio-fg)]"
                >
                  Gurat Terms of Service
                </a>
                .
              </li>
            </ul>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--studio-divider)] pt-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setPassConfirm(null)}
                className="studio-chip min-h-[44px] border border-[var(--studio-border)] px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  if (passConfirm.kind === 'save-tier') {
                    void commitSaveTier(passConfirm.payload, passConfirm.intent);
                  } else {
                    void handleCheckout(
                      passConfirm.profile,
                      passConfirm.provider,
                      passConfirm.currency,
                    );
                  }
                }}
                className={`studio-chip min-h-[44px] gap-2 px-4 font-semibold ${
                  isTierSave && tierIntent === 'disable'
                    ? 'studio-btn-danger border border-[var(--studio-border)]'
                    : 'studio-chip-active'
                }`}
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Check className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{confirmActionLabel}</span>
              </button>
            </div>
          </div>
        </div>
      );
    })() : null}
    </>
  );
}
