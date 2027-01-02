import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Eye,
  EyeOff,
  Flag,
  FolderOpen,
  HeartHandshake,
  LayoutDashboard,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  RefreshCw,
  Star,
  Terminal,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  checkAdminPasscode,
  getAdminSession,
  lockAdminSession,
  getAdminTraffic,
  getAdminRum,
  getAdminCampaignSources,
  getAdminDoxxmarksExits,
  getResourceCatalogueHistory,
  getAdminResourceStats,
  ADMIN_DEFAULT_RANGE,
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_OPTION_LABEL,
  analyticsRangeLabel,
  type AnalyticsRange,
  type AdminTrafficResult,
  type AdminRumResult,
  type AdminCampaignResult,
  type AdminOutboundResult,
  type AdminResourceStatsResult,
} from '@/lib/admin-server';
import {
  getAdminSiteEngagement,
  type AdminSiteEngagementResult,
} from '@/lib/admin-engagement-server';
import {
  getAdminD1Usage,
  type AdminD1UsageResult,
} from '@/lib/admin-d1-usage-server';
import {
  getAdminFunctionsUsage,
  type AdminFunctionsUsageResult,
} from '@/lib/admin-functions-usage-server';
import {
  getAdminFlickyPrompts,
  type AdminFlickyPromptsResult,
} from '@/lib/admin-flicky-prompts-server';
import { AdminOverview } from '@/components/lambda-prep/admin-analytics/admin-overview';
import { AdminPasscodeCanvas } from '@/components/lambda-prep/admin-analytics/admin-passcode-canvas';
import {
  DeepAnalyticsView,
  type AnalyticsDashboardMode,
} from '@/components/lambda-prep/admin-analytics/deep-analytics-view';
import { AdminCommandPalette } from '@/components/lambda-prep/admin-analytics/command-palette';
import type { SchemaStatus } from '@/lib/schema-version';
import { getAdminSchemaStatus } from '@/lib/schema-version-server';
import {
  listAdminResourceIssues,
  type ResourceIssueRow,
} from '@/lib/resource-issues-server';
import {
  ADMIN_TONE_STYLES,
  type AdminTone,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import {
  formatClockLabel,
  SITE_TIMEZONE_LABEL,
} from '@/lib/time-labels';
import { getAdminContributions } from '@/lib/contribute-server';
import { getAdminContactMessages } from '@/lib/contact-server';
import { RangeSelect, isoDaysAgo } from '@/components/lambda-prep/admin-analytics/admin-table-sort';
import {
  CampaignSourcesSection,
  DoxxmarksExitsSection,
} from '@/components/lambda-prep/admin-analytics/admin-analytics-sections';
import { LatestCommitCard } from '@/components/lambda-prep/admin-analytics/admin-dataset-workflow';
import { ManageResourcesCard } from '@/components/lambda-prep/admin-analytics/admin-manage-resources';
import { ResourceStatsCard } from '@/components/lambda-prep/admin-analytics/admin-resource-stats';
import {
  ContributedResourcesCard,
  ContactMessagesCard,
  ResourceIssuesCard,
} from '@/components/lambda-prep/admin-analytics/admin-inbox-cards';
import { AdminAiSummaryCard } from '@/components/lambda-prep/admin-analytics/admin-ai-summary';
import { AdminAiChatPanel } from '@/components/lambda-prep/admin-analytics/admin-ai-chat-panel';
import { AdminDebugLogsCard } from '@/components/lambda-prep/admin-analytics/admin-debug-logs';
import type { AdminAnalyticsContextPayload } from '@/lib/ai-types';

type AdminSection = 'analytics' | 'stats' | 'manage' | 'contributions' | 'messages' | 'issues' | 'ai-chat' | 'logs';
const ADMIN_SECTIONS: AdminSection[] = ['analytics', 'stats', 'manage', 'contributions', 'messages', 'issues', 'ai-chat', 'logs'];

interface AdminSearch {
  section?: AdminSection | undefined;
}

export const Route = createFileRoute('/admin')({
  validateSearch: (search: Record<string, unknown>): AdminSearch => ({
    section: ADMIN_SECTIONS.includes(search['section'] as AdminSection) ? (search['section'] as AdminSection) : undefined,
  }),
  head: () => ({ meta: [{ name: 'robots', content: 'noindex, nofollow' }, { title: 'Lambda Prep | Admin' }] }),
  component: AdminPage,
});

// The passcode never lives in this module any more. Unlocking exchanges it
// for an HttpOnly session cookie (see admin-session.ts), so the browser can
// be reloaded or navigated within /admin without holding the secret, and a
// simple GET tells us whether the cookie is still valid. Sessions expire on
// their own after eight hours (GH issue #3).
function AdminPage() {
  // null = still asking the server; false = locked; true = unlocked.
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState('');
  const passcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AdminTrafficResult | null>(null);
  const [range, setRange] = useState<AnalyticsRange>(ADMIN_DEFAULT_RANGE);
  // Only meaningful while `range === 'custom'`: the inclusive YYYY-MM-DD span
  // the admin picked. Kept in state across switches so toggling back to
  // "Custom range" restores the span they last used.
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const { section: openSection } = Route.useSearch();
  const navigate = Route.useNavigate();
  function setOpenSection(next: AdminSection | null) {
    void navigate({ search: (prev) => ({ ...prev, section: next ?? undefined }) });
  }
  const [rumResult, setRumResult] = useState<AdminRumResult | null>(null);
  const [rumLoading, setRumLoading] = useState(false);
  const [campaignResult, setCampaignResult] = useState<AdminCampaignResult | null>(null);
  const [campaignLoading, setCampaignLoading] = useState(false);
  const [doxxResult, setDoxxResult] = useState<AdminOutboundResult | null>(null);
  const [doxxLoading, setDoxxLoading] = useState(false);
  const [engagementResult, setEngagementResult] = useState<AdminSiteEngagementResult | null>(null);
  const [engagementLoading, setEngagementLoading] = useState(false);
  const [d1Usage, setD1Usage] = useState<AdminD1UsageResult | null>(null);
  const [d1UsageLoading, setD1UsageLoading] = useState(false);
  const [functionsUsage, setFunctionsUsage] = useState<AdminFunctionsUsageResult | null>(null);
  const [functionsUsageLoading, setFunctionsUsageLoading] = useState(false);
  const [flickyPrompts, setFlickyPrompts] = useState<AdminFlickyPromptsResult | null>(null);
  const [flickyPromptsLoading, setFlickyPromptsLoading] = useState(false);
  const [resourceStats, setResourceStats] = useState<AdminResourceStatsResult | null>(null);
  const [resourceStatsLoading, setResourceStatsLoading] = useState(false);
  const [resourceStatsError, setResourceStatsError] = useState<string | null>(null);
  const [analyticsMode, setAnalyticsMode] = useState<AnalyticsDashboardMode>('summary');
  const [showPasscode, setShowPasscode] = useState(false);
  const [supportsTextSecurity, setSupportsTextSecurity] = useState(false);
  useEffect(() => {
    setSupportsTextSecurity(
      typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('-webkit-text-security', 'disc'),
    );
  }, []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [schemaStatus, setSchemaStatus] = useState<SchemaStatus | null>(null);
  const [openIssuesCount, setOpenIssuesCount] = useState(0);
  const [totalReportsCount, setTotalReportsCount] = useState(0);
  const [recentReports, setRecentReports] = useState<ResourceIssueRow[]>([]);
  const [pendingContributionsCount, setPendingContributionsCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [lastCrawlSummary, setLastCrawlSummary] = useState<{
    delta: number | null;
    grandTotal: number | null;
    runNumber?: number | null;
    createdAt?: string | null;
    md5Percent?: number | null;
    md5Missing?: number | null;
  } | null>(null);
  const [overviewOpsLoaded, setOverviewOpsLoaded] = useState(false);
  const [initialManageTab, setInitialManageTab] = useState<'drive' | 'workflow' | 'sync'>('drive');

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const check = await checkAdminPasscode({ data: { passcode } });
      if (check.ok) {
        // The response set an HttpOnly session cookie; drop the typed value
        // immediately so it isn't sitting in React state for the session.
        setPasscode('');
        // Drop anything fetched before the session existed (a deep link to
        // ?section=analytics mounts this component unauthenticated, so its
        // effects can fire and set sticky errors).
        setResult(null);
        setRumResult(null);
        setCampaignResult(null);
        setDoxxResult(null);
        setEngagementResult(null);
        setFlickyPrompts(null);
        setResourceStats(null);
        setResourceStatsError(null);
        setOverviewOpsLoaded(false);
        setAuthed(true);
        await loadTraffic(range);
      } else if (check.lockedOutSeconds) {
        setError(`Too many attempts. Try again in ${check.lockedOutSeconds}s.`);
      } else {
        setError('Incorrect passcode.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      setError(
        message && message.length <= 200 ? `Could not verify the passcode: ${message}` : 'Something went wrong. Try again.',
      );
    } finally {
      setLoading(false);
    }
  }

  // Cloudflare's RUM rows are keyed by request hostname, and this app is
  // served from several (Eazo production alias, a custom domain, pages.dev).
  // Ask about the host the panel is open on so the numbers always describe
  // the site the admin is actually looking at.
  function viewHost(): string | undefined {
    return typeof window === 'undefined' ? undefined : window.location.hostname;
  }

  async function loadTraffic(forRange: AnalyticsRange, force = false, from = customFrom, to = customTo) {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminTraffic({ data: { range: forRange, from, to, force, host: viewHost() } });
      setResult(data);
    } catch (error) {
      // Surface what actually failed. Server functions throw for a rejected
      // passcode ("Unauthorized") but also for a Neon/Cloudflare failure, and
      // a single opaque message for both sends you looking in the wrong place.
      const message = error instanceof Error ? error.message.trim() : '';
      const unauthorized = /unauthor/i.test(message);
      setError(
        unauthorized
          ? 'Passcode rejected — unlock again.'
          : message && message.length <= 200
            ? `Could not load analytics: ${message}`
            : 'Could not load analytics. Try unlocking again.',
      );
      setAuthed(false);
      void lockAdminSession();
    } finally {
      setLoading(false);
    }
  }

  // Ask the server once whether this browser already holds a session, so a
  // reload keeps the panel unlocked without re-typing the passcode.
  useEffect(() => {
    let cancelled = false;
    getAdminSession()
      .then((session) => {
        if (!cancelled) setAuthed(session.authenticated);
      })
      .catch(() => {
        if (!cancelled) setAuthed(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authed && !result && !loading) {
      void loadTraffic(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  async function loadRum(forRange: AnalyticsRange, force = false, from = customFrom, to = customTo) {
    setRumLoading(true);
    try {
      const data = await getAdminRum({ data: { range: forRange, from, to, force, host: viewHost() } });
      setRumResult(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        // Same passcode as the traffic panel; if this one is rejected the
        // session is gone, so show the unlock form again rather than a
        // "not configured" card with setup instructions that don't apply.
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setRumResult(null);
        return;
      }
      setRumResult({
        configured: false,
        reason:
          message && message.length <= 200
            ? `Could not load Web Analytics (RUM) data: ${message}`
            : 'Could not load Web Analytics (RUM) data. Try again.',
      });
    } finally {
      setRumLoading(false);
    }
  }

  // Lazily fetches RUM detail the first time the Deep analytics modal is
  // opened, rather than on every page load — it's a second Cloudflare
  // credential/dataset the admin may not have configured yet.
  useEffect(() => {
    if (!authed) return;
    if (openSection === 'analytics' && !rumResult && !rumLoading) {
      void loadRum(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSection, authed]);

  async function loadCampaign(forRange: AnalyticsRange, from = customFrom, to = customTo) {
    setCampaignLoading(true);
    try {
      const data = await getAdminCampaignSources({ data: { range: forRange, from, to } });
      setCampaignResult(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setCampaignResult(null);
        return;
      }
      setCampaignResult({
        configured: false,
        reason:
          message && message.length <= 200
            ? `Could not load campaign sources: ${message}`
            : 'Could not load campaign sources. Try again.',
      });
    } finally {
      setCampaignLoading(false);
    }
  }

  async function loadDoxx(forRange: AnalyticsRange, from = customFrom, to = customTo) {
    setDoxxLoading(true);
    try {
      const data = await getAdminDoxxmarksExits({ data: { range: forRange, from, to } });
      setDoxxResult(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setDoxxResult(null);
        return;
      }
      setDoxxResult({
        configured: false,
        reason:
          message && message.length <= 200
            ? `Could not load Doxxmarks exits: ${message}`
            : 'Could not load Doxxmarks exits. Try again.',
      });
    } finally {
      setDoxxLoading(false);
    }
  }

  async function loadEngagement(forRange: AnalyticsRange, from = customFrom, to = customTo) {
    setEngagementLoading(true);
    try {
      const data = await getAdminSiteEngagement({ data: { range: forRange, from, to } });
      setEngagementResult(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setEngagementResult(null);
        return;
      }
      setEngagementResult({
        configured: false,
        reason:
          message && message.length <= 200
            ? `Could not load site engagement: ${message}`
            : 'Could not load site engagement. Try again.',
      });
    } finally {
      setEngagementLoading(false);
    }
  }

  async function loadD1Usage(forceRefresh = false) {
    setD1UsageLoading(true);
    try {
      const data = await getAdminD1Usage({ data: { forceRefresh } });
      setD1Usage(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setD1Usage(null);
        return;
      }
      setD1Usage(null);
    } finally {
      setD1UsageLoading(false);
    }
  }

  async function loadFunctionsUsage(forceRefresh = false) {
    setFunctionsUsageLoading(true);
    try {
      const data = await getAdminFunctionsUsage({ data: { forceRefresh } });
      setFunctionsUsage(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setFunctionsUsage(null);
        return;
      }
      setFunctionsUsage(null);
    } finally {
      setFunctionsUsageLoading(false);
    }
  }

  async function loadFlickyPrompts(forRange: AnalyticsRange, from = customFrom, to = customTo) {
    setFlickyPromptsLoading(true);
    try {
      const data = await getAdminFlickyPrompts({ data: { range: forRange, from, to } });
      setFlickyPrompts(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setFlickyPrompts(null);
        return;
      }
      setFlickyPrompts({
        configured: false,
        reason:
          message && message.length <= 200
            ? `Could not load Fliky prompts: ${message}`
            : 'Could not load Fliky prompts. Try again.',
      });
    } finally {
      setFlickyPromptsLoading(false);
    }
  }

  async function loadResourceStats(forRange: AnalyticsRange, from = customFrom, to = customTo) {
    setResourceStatsLoading(true);
    setResourceStatsError(null);
    try {
      const data = await getAdminResourceStats({ data: { range: forRange, from, to } });
      setResourceStats(data);
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : '';
      if (/unauthor/i.test(message)) {
        setError('Passcode rejected — unlock again.');
        setAuthed(false);
        void lockAdminSession();
        setResourceStats(null);
        return;
      }
      setResourceStatsError(
        message && message.length <= 200
          ? `Could not load resource stats: ${message}`
          : 'Could not load resource stats.',
      );
    } finally {
      setResourceStatsLoading(false);
    }
  }

  // Load Overview + Deep analytics + schema guard + open issue badge whenever authenticated.
  useEffect(() => {
    if (!authed) return;
    if (!schemaStatus) {
      void getAdminSchemaStatus().then(setSchemaStatus).catch(() => undefined);
    }
    let cancelled = false;
    const issuesTask = listAdminResourceIssues({ data: { status: 'all' } })
      .then((res) => {
        if (!cancelled && res.configured) {
          setOpenIssuesCount(res.openCount);
          setTotalReportsCount(res.rows.length);
          setRecentReports(res.rows.slice(0, 5));
        }
      })
      .catch(() => undefined);
    const contribTask = getAdminContributions({ data: {} })
      .then((res) => {
        if (!cancelled && res.configured) {
          setPendingContributionsCount(
            res.contributions.filter((c) => c.status === 'pending').length,
          );
        }
      })
      .catch(() => undefined);
    const msgTask = getAdminContactMessages({ data: {} })
      .then((res) => {
        if (!cancelled && res.configured) {
          setUnreadMessagesCount(res.messages.filter((m) => m.status === 'unread').length);
        }
      })
      .catch(() => undefined);
    const crawlTask = getResourceCatalogueHistory({ data: { limit: 10 } })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          const withCounts = res.runs.find((r) => r.counts !== null);
          if (withCounts && withCounts.counts) {
            setLastCrawlSummary({
              delta: withCounts.deltaFromPrevious,
              grandTotal: withCounts.counts.grandTotal,
              runNumber: withCounts.runNumber,
              createdAt: withCounts.createdAt,
              md5Percent: res.md5Coverage.percent,
              md5Missing: res.md5Coverage.missingMd5,
            });
          } else if (res.localSnapshot) {
            setLastCrawlSummary({
              delta: null,
              grandTotal: res.localSnapshot.grandTotal,
              md5Percent: res.md5Coverage.percent,
              md5Missing: res.md5Coverage.missingMd5,
            });
          }
        } else if (res.localSnapshot) {
          setLastCrawlSummary({
            delta: null,
            grandTotal: res.localSnapshot.grandTotal,
            md5Percent: res.md5Coverage?.percent ?? null,
            md5Missing: res.md5Coverage?.missingMd5 ?? null,
          });
        }
      })
      .catch(() => undefined);
    if (!overviewOpsLoaded) {
      void Promise.allSettled([issuesTask, contribTask, msgTask, crawlTask]).then(() => {
        if (!cancelled) setOverviewOpsLoaded(true);
      });
    }
    if ((!openSection || openSection === 'analytics') && !rumResult && !rumLoading) {
      void loadRum(range);
    }
    if ((!openSection || openSection === 'analytics') && !engagementResult && !engagementLoading) {
      void loadEngagement(range);
    }
    if ((!openSection || openSection === 'analytics') && !d1Usage && !d1UsageLoading) {
      void loadD1Usage(false);
    }
    if ((!openSection || openSection === 'analytics') && !functionsUsage && !functionsUsageLoading) {
      void loadFunctionsUsage(false);
    }
    if ((!openSection || openSection === 'analytics' || openSection === 'ai-chat') && !flickyPrompts && !flickyPromptsLoading) {
      void loadFlickyPrompts(range);
    }
    if ((!openSection || openSection === 'stats' || openSection === 'analytics') && !resourceStats && !resourceStatsLoading) {
      void loadResourceStats(range);
    }
    if (openSection === 'analytics' && !campaignResult && !campaignLoading) {
      void loadCampaign(range);
    }
    if (openSection === 'analytics' && !doxxResult && !doxxLoading) {
      void loadDoxx(range);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSection, authed]);

  function handleRangeChange(next: AnalyticsRange) {
    let from = customFrom;
    let to = customTo;
    if (next === 'custom' && (!from || !to)) {
      from = isoDaysAgo(29);
      to = isoDaysAgo(0);
      setCustomFrom(from);
      setCustomTo(to);
    }

    setRange(next);
    setResult(null);
    setRumResult(null);
    setCampaignResult(null);
    setDoxxResult(null);
    setEngagementResult(null);
    setFlickyPrompts(null);
    setResourceStats(null);
    setResourceStatsError(null);
    if (authed) {
      void loadTraffic(next, false, from, to);
      if (!openSection || openSection === 'analytics') {
        void loadRum(next, false, from, to);
        void loadEngagement(next, from, to);
        void loadFlickyPrompts(next, from, to);
      }
      if (!openSection || openSection === 'stats' || openSection === 'analytics') {
        void loadResourceStats(next, from, to);
      }
      if (openSection === 'analytics') {
        void loadCampaign(next, from, to);
        void loadDoxx(next, from, to);
      }
    }
  }

  function handleCustomRangeChange(from: string, to: string) {
    setCustomFrom(from);
    setCustomTo(to);
    if (range !== 'custom' || !from || !to || from > to) return;
    setResult(null);
    setRumResult(null);
    setCampaignResult(null);
    setDoxxResult(null);
    setEngagementResult(null);
    setFlickyPrompts(null);
    setResourceStats(null);
    setResourceStatsError(null);
    if (!authed) return;
    void loadTraffic('custom', false, from, to);
    if (!openSection || openSection === 'analytics') {
      void loadRum('custom', false, from, to);
      void loadEngagement('custom', from, to);
      void loadFlickyPrompts('custom', from, to);
    }
    if (!openSection || openSection === 'stats' || openSection === 'analytics') {
      void loadResourceStats('custom', from, to);
    }
    if (openSection === 'analytics') {
      void loadCampaign('custom', from, to);
      void loadDoxx('custom', from, to);
    }
  }

  function refreshAll() {
    if (!authed) return;
    void loadTraffic(range, true);
    if (!openSection || openSection === 'analytics') {
      void loadRum(range, true);
      void loadEngagement(range);
      void loadFlickyPrompts(range);
    }
    if (!openSection || openSection === 'stats' || openSection === 'analytics') {
      void loadResourceStats(range);
    }
    if (openSection === 'analytics') {
      void loadCampaign(range);
      void loadDoxx(range);
    }
  }

  function handleLock() {
    void lockAdminSession();
    setAuthed(false);
    setResult(null);
    setRumResult(null);
    setCampaignResult(null);
    setDoxxResult(null);
    setEngagementResult(null);
    setD1Usage(null);
    setFunctionsUsage(null);
    setFlickyPrompts(null);
    setResourceStats(null);
    setResourceStatsError(null);
    setOverviewOpsLoaded(false);
  }

  // Keyboard QoL shortcuts: Cmd/Ctrl+K command palette, 1-9 switch views,
  // R refreshes, / focuses the visible search input, Esc closes modals/inputs.
  useEffect(() => {
    if (!authed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);
      if (e.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
          return;
        }
        if (typing && target) {
          target.blur();
        }
        return;
      }
      if (typing) return;
      if (e.key === '/') {
        const searchEl = document.querySelector<HTMLInputElement>('[data-admin-search="true"]:not([disabled])');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
        return;
      }
      const keyMap: Record<string, AdminSection | null> = {
        '1': null,
        '2': 'analytics',
        '3': 'stats',
        '4': 'ai-chat',
        '5': 'manage',
        '6': 'contributions',
        '7': 'messages',
        '8': 'issues',
        '9': 'logs',
      };
      if (e.key in keyMap) {
        e.preventDefault();
        setOpenSection(keyMap[e.key]!);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        refreshAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, range, openSection, customFrom, customTo, paletteOpen]);

  const rangeLabel = analyticsRangeLabel(range, customFrom, customTo);

  // First paint asks the server about the cookie; show a placeholder instead
  // of flashing the unlock form at an admin who is already signed in.
  if (authed === null) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-4">
        <div className="flex items-center gap-3 rounded-full border border-indigo-500/20 bg-card px-5 py-3 text-sm font-medium text-muted-foreground shadow-sm">
          <Loader2 className="animate-spin text-indigo-500" size={17} /> Checking session…
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <AdminPasscodeCanvas focusTargetRef={passcodeInputRef}>
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-md space-y-6 rounded-2xl border border-border bg-card/95 p-8 shadow-lg backdrop-blur-sm"
        >
          <div className="flex items-center gap-4">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--blue-soft)] text-primary">
              <Lock size={21} />
            </span>
            <div>
              <h1 className="text-2xl font-bold leading-tight text-foreground">Admin access</h1>
              <p className="mt-0.5 text-sm text-muted-foreground">Enter your passcode to open the analytics suite.</p>
            </div>
          </div>
          <div className="relative">
            <Input
              ref={passcodeInputRef}
              type={showPasscode || supportsTextSecurity ? 'text' : 'password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              onCopy={(e) => { if (!showPasscode) e.preventDefault(); }}
              onCut={(e) => { if (!showPasscode) e.preventDefault(); }}
              placeholder="Enter passcode"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
              data-lpignore="true"
              data-1p-ignore="true"
              aria-label="Admin passcode"
              className={`h-12 rounded-2xl border-border/80 bg-background/90 pr-12 text-base${!showPasscode ? ' lp-passcode-masked' : ''}`}
              autoFocus
            />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowPasscode((prev) => !prev)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
            >
              {showPasscode ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {error && (
            <p className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            disabled={loading}
            className="h-12 w-full rounded-xl bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {loading ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={16} className="animate-spin" /> Checking…
              </span>
            ) : (
              'Unlock Admin Panel'
            )}
          </Button>
        </form>
      </AdminPasscodeCanvas>
    );
  }

  type NavKey = 'overview' | AdminSection;
  const activeKey: NavKey = openSection ?? 'overview';

  const NAV_META: Record<
    NavKey,
    { title: string; subtitle: string; icon: React.ReactNode; tone: AdminTone; shortcut: string }
  > = {
    overview: {
      title: 'Overview',
      subtitle: 'Your live snapshot of visitors, reading rhythm & resources',
      icon: <LayoutDashboard size={19} />,
      tone: 'indigo',
      shortcut: '1',
    },
    analytics: {
      title: 'Deep analytics',
      subtitle:
        analyticsMode === 'summary'
          ? 'The crux of traffic, engagement, pages & audience trends'
          : 'Full breakdown across every source, route, query & metric',
      icon: <Activity size={19} />,
      tone: 'violet',
      shortcut: '2',
    },
    stats: {
      title: 'Resource stats',
      subtitle: 'Views, study time, ratings, comments & shares',
      icon: <Star size={19} />,
      tone: 'amber',
      shortcut: '3',
    },
    manage: {
      title: 'Manage resources',
      subtitle: 'Drive folder library & GitHub Actions sync workflow',
      icon: <FolderOpen size={19} />,
      tone: 'emerald',
      shortcut: '5',
    },
    contributions: {
      title: 'Contributions',
      subtitle: 'Review community-submitted notes and papers',
      icon: <HeartHandshake size={19} />,
      tone: 'rose',
      shortcut: '6',
    },
    messages: {
      title: 'Contact messages',
      subtitle: 'Read and triage incoming feedback',
      icon: <Mail size={19} />,
      tone: 'sky',
      shortcut: '7',
    },
    issues: {
      title: 'Reports',
      subtitle: 'Review file reports flagged by students — broken links, typos & wrong papers',
      icon: <Flag size={19} />,
      tone: 'amber',
      shortcut: '8',
    },
    'ai-chat': {
      title: 'AI Chat',
      subtitle: 'Ask codebase, wiki, D1 quota & live analytics questions — saved on disk',
      icon: <MessageSquareText size={19} />,
      tone: 'violet',
      shortcut: '4',
    },
    logs: {
      title: 'Logs & debug',
      subtitle: 'Console modes, scope filters & redacted verbose logs',
      icon: <Terminal size={19} />,
      tone: 'sky',
      shortcut: '9',
    },
  };

  const NAV_GROUPS: Array<{ label: string; keys: NavKey[] }> = [
    { label: 'Analytics', keys: ['overview', 'analytics', 'stats', 'ai-chat'] },
    { label: 'Management', keys: ['manage', 'contributions', 'messages', 'issues', 'logs'] },
  ];

  const activeMeta = NAV_META[activeKey];
  const activeToneStyles = ADMIN_TONE_STYLES[activeMeta.tone];
  const showRangeControls = activeKey === 'overview' || activeKey === 'analytics' || activeKey === 'stats';
  const overviewNeedsData =
    loading ||
    rumLoading ||
    engagementLoading ||
    resourceStatsLoading ||
    !result ||
    !rumResult ||
    !engagementResult ||
    (!resourceStats && !resourceStatsError) ||
    !overviewOpsLoaded;

  const deepAnalyticsNeedsData =
    loading ||
    rumLoading ||
    engagementLoading ||
    resourceStatsLoading ||
    !result ||
    !rumResult ||
    !engagementResult ||
    (!resourceStats && !resourceStatsError) ||
    (analyticsMode === 'detailed' &&
      (campaignLoading || doxxLoading || !campaignResult || !doxxResult));

  const resourceStatsNeedsData =
    (resourceStatsLoading || !resourceStats) && !resourceStatsError;

  const isRefreshing =
    loading ||
    (activeKey === 'overview' && overviewNeedsData) ||
    (activeKey === 'analytics' && deepAnalyticsNeedsData) ||
    (activeKey === 'stats' && resourceStatsNeedsData);

  const selectNav = (key: NavKey) => setOpenSection(key === 'overview' ? null : key);

  return (
    <div className="mx-auto flex w-full max-w-[1580px] flex-col gap-6 px-4 py-6 lg:flex-row lg:items-start lg:gap-7 lg:py-8">
      {/* Persistent Clean Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-6 lg:flex lg:w-[264px] lg:shrink-0 lg:flex-col lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:p-4">
        <div className="mb-5 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <LayoutDashboard size={18} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold text-foreground">Admin Panel</p>
              <p className="truncate text-xs text-muted-foreground">
                {result?.configured ? result.trackedHost : 'Lambda Prep'}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLock}
            title="Lock admin panel (sign out)"
            aria-label="Lock admin panel"
            className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground transition-colors hover:bg-[var(--rose-soft)] hover:text-[var(--rose-ink)]"
          >
            <Lock size={16} />
          </Button>
        </div>

        <nav className="flex-1 space-y-6" aria-label="Admin navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1.5">
                      <p className="flex items-center justify-between px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                        <span>{group.label}</span>
                        {group.label === 'Management' &&
                          pendingContributionsCount + unreadMessagesCount + openIssuesCount > 0 && (
                            <span
                              className="inline-flex h-2 w-2 rounded-full bg-rose-500 animate-pulse"
                              title={`${pendingContributionsCount + unreadMessagesCount + openIssuesCount} unread or pending items`}
                            />
                          )}
                      </p>
                      {group.keys.map((key) => {
                        const item = NAV_META[key];
                        const isActive = activeKey === key;
                        const badgeCount =
                          key === 'contributions'
                            ? pendingContributionsCount
                            : key === 'messages'
                              ? unreadMessagesCount
                              : key === 'issues'
                                ? openIssuesCount
                                : 0;
                        const badgeClass =
                          key === 'contributions'
                            ? 'bg-[var(--rose-soft)] text-[var(--rose-ink)]'
                            : key === 'messages'
                              ? 'bg-[var(--blue-soft)] text-primary'
                              : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]';
                        const badgeTitle =
                          key === 'contributions'
                            ? `${badgeCount} pending contribution${badgeCount === 1 ? '' : 's'}`
                            : key === 'messages'
                              ? `${badgeCount} unread message${badgeCount === 1 ? '' : 's'}`
                              : `${badgeCount} open report${badgeCount === 1 ? '' : 's'}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => selectNav(key)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-[15px] font-medium transition-colors ${
                              isActive
                                ? 'border-primary/25 bg-[var(--blue-soft)] font-semibold text-primary'
                                : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="shrink-0">{item.icon}</span>
                              <span className="truncate">{item.title}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {badgeCount > 0 && (
                                <span
                                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${badgeClass}`}
                                  title={badgeTitle}
                                  data-testid={`admin-nav-badge-${key}`}
                                >
                                  {badgeCount > 99 ? '99+' : badgeCount}
                                </span>
                              )}
                              <kbd
                                className={`hidden rounded-md px-1.5 py-0.5 font-mono text-[10px] xl:inline-block ${
                                  isActive ? 'bg-background/70 text-foreground/80' : 'text-muted-foreground/50'
                                }`}
                              >
                                {item.shortcut}
                              </kbd>
                            </span>
                          </button>
                        );
                      })}
            </div>
          ))}
        </nav>

        {result?.configured && (
          <div className="mt-6 rounded-2xl border border-border/60 bg-muted/30 px-3.5 py-3">
            <p className="text-xs font-medium text-muted-foreground">
              {result.cache.hit ? 'Cached snapshot' : 'Live snapshot'}
            </p>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-foreground">
              {formatClockLabel(result.cache.fetchedAt)} {SITE_TIMEZONE_LABEL}
            </p>
          </div>
        )}
      </aside>

      {/* Mobile horizontal navigation */}
      <div className="flex flex-col gap-3 lg:hidden">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <LayoutDashboard size={17} />
            </span>
            <span className="text-base font-bold text-foreground">Admin Panel</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLock}
            title="Lock admin panel (sign out)"
            aria-label="Lock admin panel"
            className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground transition-colors hover:bg-[var(--rose-soft)] hover:text-[var(--rose-ink)]"
          >
            <Lock size={16} />
          </Button>
        </div>
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Admin navigation">
          {NAV_GROUPS.flatMap((g) => g.keys).map((key) => {
            const item = NAV_META[key];
            const isActive = activeKey === key;
            const badgeCount =
              key === 'contributions'
                ? pendingContributionsCount
                : key === 'messages'
                  ? unreadMessagesCount
                  : key === 'issues'
                    ? openIssuesCount
                    : 0;
            const badgeClass =
              key === 'contributions'
                ? 'bg-[var(--rose-soft)] text-[var(--rose-ink)]'
                : key === 'messages'
                  ? 'bg-[var(--blue-soft)] text-primary'
                  : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]';
            return (
              <button
                key={key}
                type="button"
                onClick={() => selectNav(key)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'border-primary/25 bg-[var(--blue-soft)] font-semibold text-primary'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.icon}
                {item.title}
                {badgeCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${badgeClass}`}
                  >
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Workspace Pane */}
      <main className="min-w-0 flex-1 space-y-6">
        <header
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card px-6 py-4"
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${activeToneStyles.iconBg}`}
            >
              {activeMeta.icon}
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold leading-tight text-foreground sm:text-2xl">
                {activeMeta.title}
              </h1>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">{activeMeta.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeKey === 'analytics' && (
              <div
                className="inline-flex items-center rounded-xl border border-border bg-muted p-1"
                role="group"
                aria-label="Analytics view mode"
              >
                {(
                  [
                    ['summary', 'Summary'],
                    ['detailed', 'Full Detailed'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAnalyticsMode(key)}
                    aria-pressed={analyticsMode === key}
                    className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                      analyticsMode === key
                        ? 'bg-card text-primary shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {showRangeControls && (
              <RangeSelect
                value={range}
                onChange={handleRangeChange}
                ranges={ANALYTICS_RANGES}
                labels={ANALYTICS_RANGE_OPTION_LABEL}
                from={customFrom}
                to={customTo}
                onCustomChange={handleCustomRangeChange}
              />
            )}
            {showRangeControls && (
              <Button
                variant="outline"
                size="icon"
                onClick={refreshAll}
                disabled={isRefreshing}
                title={isRefreshing ? 'Refreshing…' : 'Refresh analytics (R)'}
                aria-label="Refresh analytics"
                className="h-10 w-10 shrink-0 rounded-2xl border-border/80 bg-background/80 hover:border-indigo-500/40 hover:bg-indigo-500/10"
              >
                {isRefreshing ? (
                  <Loader2 size={18} className="animate-spin text-indigo-500" />
                ) : (
                  <RefreshCw size={18} />
                )}
              </Button>
            )}
          </div>
        </header>

        {error && (
          <div className="rounded-2xl border border-destructive/35 bg-destructive/10 px-5 py-3.5 text-sm text-destructive">
            {error}
          </div>
        )}

        {activeKey === 'overview' && (
          <>
            {result && !result.configured && (
              <Card className="border-amber-500/30 bg-amber-500/5">
                <CardContent className="flex items-start justify-between gap-4 pt-6">
                  <div>
                    <p className="text-sm font-medium text-foreground">Cloudflare Traffic not configured</p>
                    <p className="mt-1 text-sm text-muted-foreground">{result.reason}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      D1 engagement tracking and resource reading time still display normally.
                    </p>
                  </div>
                  <AdminCardInfo title="Configuring Cloudflare Traffic">
                    <AdminInfoNote lead="1. Find your Cloudflare account ID">
                      Copy it from the Cloudflare dashboard sidebar.
                    </AdminInfoNote>
                    <AdminInfoNote lead="2. Create an API token">
                      Under My Profile → API Tokens, grant Account → Analytics → Read permission.
                    </AdminInfoNote>
                    <AdminInfoNote lead="3. Save in D1">
                      Set account_id and rum_api_token on the cloudflare_integration row, then click Refresh.
                    </AdminInfoNote>
                  </AdminCardInfo>
                </CardContent>
              </Card>
            )}
            {(() => {
              const reportCounts = new Map<string, { name: string; count: number }>();
              for (const rep of recentReports) {
                if (rep.status === 'resolved' || rep.status === 'dismissed') continue;
                const prev = reportCounts.get(rep.fileId);
                reportCounts.set(rep.fileId, { name: rep.fileName, count: (prev?.count ?? 0) + 1 });
              }
              const repeatedReports = Array.from(reportCounts.values()).filter((x) => x.count >= 2);
              const alerts: Array<{ id: string; text: string; section: AdminSection; tone: 'amber' | 'rose' | 'sky' }> = [];
              if (openIssuesCount >= 3) {
                alerts.push({ id: 'issues', text: `${openIssuesCount} open student issue reports need review`, section: 'issues', tone: 'amber' });
              }
              for (const r of repeatedReports.slice(0, 2)) {
                alerts.push({ id: `rep:${r.name}`, text: `Repeated reports (${r.count}×): ${r.name}`, section: 'issues', tone: 'rose' });
              }
              if (pendingContributionsCount > 0) {
                alerts.push({ id: 'contrib', text: `${pendingContributionsCount} pending contribution${pendingContributionsCount === 1 ? '' : 's'} waiting for approval`, section: 'contributions', tone: 'rose' });
              }
              if (unreadMessagesCount > 0) {
                alerts.push({ id: 'msgs', text: `${unreadMessagesCount} unread student message${unreadMessagesCount === 1 ? '' : 's'}`, section: 'messages', tone: 'sky' });
              }
              if (alerts.length === 0) return null;
              return (
                <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/8 p-4" role="region" aria-label="Watchlist and anomaly alerts">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    Watchlist &amp; Alerts
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {alerts.map((alert) => (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => setOpenSection(alert.section)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:opacity-85 ${
                          alert.tone === 'rose'
                            ? 'border-rose-500/30 bg-rose-500/12 text-rose-800 dark:text-rose-200'
                            : alert.tone === 'sky'
                              ? 'border-sky-500/30 bg-sky-500/12 text-sky-800 dark:text-sky-200'
                              : 'border-amber-500/35 bg-background/80 text-amber-900 dark:text-amber-200'
                        }`}
                      >
                        {alert.text}
                        <ChevronRight size={12} />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
            {(() => {
              const trafficDays = result?.configured ? result.days : [];
              const totalPageLoads = trafficDays.reduce((s, d) => s + d.pageLoads, 0);
              const totalVisits = trafficDays.reduce((s, d) => s + d.visits, 0);
              const engDays = engagementResult?.configured ? engagementResult.days : [];
              const engSessions = engDays.reduce((s, d) => s + d.sessions, 0);
              const engPageViews = engDays.reduce((s, d) => s + d.pageViews, 0);
              const engBounces = engDays.reduce((s, d) => s + d.bounceSessions, 0);
              const engActiveMs = engDays.reduce((s, d) => s + d.activeMs, 0);
              const rsData = resourceStats?.configured ? resourceStats : null;
              const rsViews = rsData ? rsData.views.reduce((s, r) => s + r.viewCount, 0) : 0;
              const rsStudyMs = rsData ? rsData.time.reduce((s, r) => s + r.activeMs, 0) : 0;
              const repCounts = new Map<string, { name: string; count: number }>();
              for (const rep of recentReports) {
                if (rep.status === 'resolved' || rep.status === 'dismissed') continue;
                const prev = repCounts.get(rep.fileId);
                repCounts.set(rep.fileId, { name: rep.fileName, count: (prev?.count ?? 0) + 1 });
              }
              const repeated = Array.from(repCounts.values()).filter((x) => x.count >= 2);
              const aiPayload: AdminAnalyticsContextPayload = {
                rangeLabel,
                trackedHost: result?.configured ? result.trackedHost : null,
                traffic: result?.configured
                  ? {
                      totalPageLoads,
                      totalVisits,
                      totalBytes: 0,
                      avgDailyLoads: trafficDays.length > 0 ? totalPageLoads / trafficDays.length : 0,
                      bounceRatePct: engSessions > 0 ? (engBounces / engSessions) * 100 : null,
                    }
                  : null,
                engagement: engagementResult?.configured
                  ? {
                      sessions: engSessions,
                      pageViews: engPageViews,
                      avgActiveSeconds: engSessions > 0 ? engActiveMs / engSessions / 1000 : 0,
                      bounceRatePct: engSessions > 0 ? (engBounces / engSessions) * 100 : null,
                    }
                  : null,
                resourceStats: rsData
                  ? {
                      totalViews: rsViews,
                      totalStudyMs: rsStudyMs,
                      trackedFiles: rsData.time.length,
                      ratingsCount: rsData.ratings.length,
                      commentsCount: rsData.comments.length,
                      sharesCount: rsData.shares.reduce((s, r) => s + r.shareCount, 0),
                      topFiles: [...rsData.time]
                        .sort((a, b) => b.activeMs - a.activeMs)
                        .slice(0, 6)
                        .map((t) => ({
                          name: t.fileName,
                          classLabel: t.classLabel,
                          views: t.sessions,
                          activeMs: t.activeMs,
                        })),
                    }
                  : null,
                d1Usage: d1Usage?.configured
                  ? {
                      rowsWritten24h: d1Usage.rowsWritten,
                      rowsWrittenLimit: d1Usage.writesLimit,
                      rowsRead24h: d1Usage.rowsRead,
                      rowsReadLimit: d1Usage.readsLimit,
                    }
                  : null,
                functionsUsage: functionsUsage?.configured
                  ? {
                      requests24h: functionsUsage.totalRequests,
                      dailyLimit: functionsUsage.dailyLimit,
                      errorRatePct: functionsUsage.errorRatePct,
                    }
                  : null,
                ops: {
                  openIssuesCount,
                  totalReportsCount,
                  pendingContributionsCount,
                  unreadMessagesCount,
                  schemaVersionOk: schemaStatus?.upToDate ?? null,
                  schemaDetail: schemaStatus && !schemaStatus.upToDate
                    ? `Current v${schemaStatus.currentVersion ?? 'unknown'}, expected v${schemaStatus.expectedVersion}`
                    : null,
                  grandTotalFiles: lastCrawlSummary?.grandTotal ?? null,
                  md5Percent: lastCrawlSummary?.md5Percent ?? null,
                  md5Missing: lastCrawlSummary?.md5Missing ?? null,
                  lastCrawlDelta: lastCrawlSummary?.delta ?? null,
                  repeatedReports: repeated,
                },
              };
              return (
                <AdminAiSummaryCard
                  analytics={aiPayload}
                  dataReady={!overviewNeedsData}
                  onAskAi={() => setOpenSection('ai-chat')}
                />
              );
            })()}
            <AdminOverview
              rangeLabel={rangeLabel}
              traffic={result}
              rum={rumResult}
              engagement={engagementResult}
              resourceStats={resourceStats}
              loading={overviewNeedsData}
              latestCommitSlot={<LatestCommitCard />}
              schemaStatus={schemaStatus}
              d1Usage={d1Usage}
              openIssuesCount={openIssuesCount}
              totalReportsCount={totalReportsCount}
              recentReports={recentReports}
              pendingContributionsCount={pendingContributionsCount}
              unreadMessagesCount={unreadMessagesCount}
              lastCrawlSummary={lastCrawlSummary}
              onNavigate={(section) => setOpenSection(section)}
            />
          </>
        )}

        {activeKey === 'ai-chat' && (() => {
          const trafficDays = result?.configured ? result.days : [];
          const totalPageLoads = trafficDays.reduce((s, d) => s + d.pageLoads, 0);
          const totalVisits = trafficDays.reduce((s, d) => s + d.visits, 0);
          const engDays = engagementResult?.configured ? engagementResult.days : [];
          const engSessions = engDays.reduce((s, d) => s + d.sessions, 0);
          const engPageViews = engDays.reduce((s, d) => s + d.pageViews, 0);
          const engBounces = engDays.reduce((s, d) => s + d.bounceSessions, 0);
          const engActiveMs = engDays.reduce((s, d) => s + d.activeMs, 0);
          const rsData = resourceStats?.configured ? resourceStats : null;
          const rsViews = rsData ? rsData.views.reduce((s, r) => s + r.viewCount, 0) : 0;
          const rsStudyMs = rsData ? rsData.time.reduce((s, r) => s + r.activeMs, 0) : 0;
          const aiPayload: AdminAnalyticsContextPayload = {
            rangeLabel,
            trackedHost: result?.configured ? result.trackedHost : null,
            traffic: result?.configured
              ? {
                  totalPageLoads,
                  totalVisits,
                  totalBytes: 0,
                  avgDailyLoads: trafficDays.length > 0 ? totalPageLoads / trafficDays.length : 0,
                  bounceRatePct: engSessions > 0 ? (engBounces / engSessions) * 100 : null,
                }
              : null,
            engagement: engagementResult?.configured
              ? {
                  sessions: engSessions,
                  pageViews: engPageViews,
                  avgActiveSeconds: engSessions > 0 ? engActiveMs / engSessions / 1000 : 0,
                  bounceRatePct: engSessions > 0 ? (engBounces / engSessions) * 100 : null,
                }
              : null,
            resourceStats: rsData
              ? {
                  totalViews: rsViews,
                  totalStudyMs: rsStudyMs,
                  trackedFiles: rsData.time.length,
                  ratingsCount: rsData.ratings.length,
                  commentsCount: rsData.comments.length,
                  sharesCount: rsData.shares.reduce((s, r) => s + r.shareCount, 0),
                  topFiles: [...rsData.time]
                    .sort((a, b) => b.activeMs - a.activeMs)
                    .slice(0, 6)
                    .map((t) => ({
                      name: t.fileName,
                      classLabel: t.classLabel,
                      views: t.sessions,
                      activeMs: t.activeMs,
                    })),
                }
              : null,
            d1Usage: d1Usage?.configured
              ? {
                  rowsWritten24h: d1Usage.rowsWritten,
                  rowsWrittenLimit: d1Usage.writesLimit,
                  rowsRead24h: d1Usage.rowsRead,
                  rowsReadLimit: d1Usage.readsLimit,
                }
              : null,
            functionsUsage: functionsUsage?.configured
              ? {
                  requests24h: functionsUsage.totalRequests,
                  dailyLimit: functionsUsage.dailyLimit,
                  errorRatePct: functionsUsage.errorRatePct,
                }
              : null,
            ops: {
              openIssuesCount,
              totalReportsCount,
              pendingContributionsCount,
              unreadMessagesCount,
              schemaVersionOk: schemaStatus?.upToDate ?? null,
              schemaDetail: schemaStatus && !schemaStatus.upToDate
                ? `Current v${schemaStatus.currentVersion ?? 'unknown'}, expected v${schemaStatus.expectedVersion}`
                : null,
              grandTotalFiles: lastCrawlSummary?.grandTotal ?? null,
              md5Percent: lastCrawlSummary?.md5Percent ?? null,
              md5Missing: lastCrawlSummary?.md5Missing ?? null,
              lastCrawlDelta: lastCrawlSummary?.delta ?? null,
            },
            flickyPrompts: flickyPrompts?.configured
              ? {
                  totalPrompts: flickyPrompts.totalPrompts,
                  uniqueUsers: flickyPrompts.uniqueUsers,
                  withAttachmentCount: flickyPrompts.withAttachmentCount,
                  recentPrompts: flickyPrompts.prompts.slice(0, 8).map((p) => ({
                    userId: p.userId,
                    hasAttachment: p.hasAttachment,
                    attachmentSignal: p.attachmentSignal,
                    day: p.day,
                    prompt: p.prompt.slice(0, 140),
                  })),
                }
              : null,
          };
          return <AdminAiChatPanel analytics={aiPayload} />;
        })()}

        {activeKey === 'analytics' && (
          <DeepAnalyticsView
            mode={analyticsMode}
            rangeLabel={rangeLabel}
            traffic={result}
            rum={rumResult}
            engagement={engagementResult}
            campaign={campaignResult}
            doxx={doxxResult}
            resourceStats={resourceStats}
            d1Usage={d1Usage}
            d1UsageLoading={d1UsageLoading}
            onRefreshD1Usage={() => void loadD1Usage(true)}
            functionsUsage={functionsUsage}
            functionsUsageLoading={functionsUsageLoading}
            onRefreshFunctionsUsage={() => void loadFunctionsUsage(true)}
            flickyPrompts={flickyPrompts}
            flickyPromptsLoading={flickyPromptsLoading}
            loading={deepAnalyticsNeedsData}
            campaignSection={
              <CampaignSourcesSection
                result={campaignResult}
                loading={campaignLoading}
                label={rangeLabel}
                cloudflareLoads={
                  result?.configured
                    ? result.days.reduce((sum, day) => sum + day.pageLoads, 0)
                    : null
                }
                trackedHost={result?.configured ? result.trackedHost : null}
              />
            }
            doxxSection={
              <DoxxmarksExitsSection result={doxxResult} loading={doxxLoading} label={rangeLabel} />
            }
          />
        )}

        {activeKey === 'stats' && (
          <ResourceStatsCard
            range={range}
            rangeLabel={rangeLabel}
            state={resourceStats}
            loading={resourceStatsNeedsData}
            error={resourceStatsError}
          />
        )}

        {activeKey === 'manage' && (
          <ManageResourcesCard initialTab={initialManageTab} resourceStats={resourceStats} />
        )}

        {activeKey === 'contributions' && (
          <ContributedResourcesCard onPendingCountChange={setPendingContributionsCount} />
        )}

        {activeKey === 'messages' && (
          <ContactMessagesCard onUnreadCountChange={setUnreadMessagesCount} />
        )}

        {activeKey === 'issues' && (
          <ResourceIssuesCard onOpenCountChange={setOpenIssuesCount} />
        )}

        {activeKey === 'logs' && <AdminDebugLogsCard />}
      </main>

      <AdminCommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={(section) => selectNav(section)}
        onSelectRange={(next) => {
          handleRangeChange(next);
          if (!showRangeControls) setOpenSection('analytics');
        }}
        onRefresh={refreshAll}
        onJumpToFolder={(folder) => setInitialManageTab(folder)}
        onLock={handleLock}
        onOpenSearch={(q) => {
          const searchEl = document.querySelector<HTMLInputElement>('[data-admin-search="true"]:not([disabled])');
          if (searchEl) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(searchEl, q);
            searchEl.dispatchEvent(new Event('input', { bubbles: true }));
            searchEl.focus();
          }
        }}
      />
    </div>
  );
}
