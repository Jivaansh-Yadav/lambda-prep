import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Clock,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  File,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Flag,
  Folder,
  FolderOpen,
  FolderPlus,
  Search,
  GitCommit,
  HardDrive,
  HeartHandshake,
  Layers,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  MinusCircle,
  Pencil,
  RefreshCw,
  Share2,
  Star,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { ResourceCatalogueModal } from '@/components/lambda-prep/resource-catalogue-modal';
import { SyncResourcesPanel } from '@/components/lambda-prep/admin-analytics/sync-resources-panel';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  checkAdminPasscode,
  getAdminSession,
  lockAdminSession,
  getAdminTraffic,
  getAdminRum,
  getAdminCampaignSources,
  getAdminDoxxmarksExits,
  getManageResources,
  triggerDatasetUpdate,
  getDatasetUpdateStatus,
  getDatasetUpdateOverview,
  getResourceCatalogueHistory,
  getAdminResourceStats,
  getAdminLatestCommit,
  uploadResource,
  renameResource,
  deleteResource,
  createResourceFolder,
  getDriveWriteCapability,
  ADMIN_DEFAULT_RANGE,
  ANALYTICS_MAX_AGE_DAYS,
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_OPTION_LABEL,
  analyticsRangeLabel,
  type AdminRange,
  type AnalyticsRange,
  type AdminTrafficResult,
  type AdminRumResult,
  type AdminCampaignResult,
  type AdminOutboundResult,
  type RumBreakdownItem,
  type SectionBreakdownItem,
  type ManageResourcesResult,
  type AdminResourceStatsResult,
  type AdminLatestCommitResult,
} from '@/lib/admin-server';
import { formatDurationMs } from '@/lib/engagement-metrics';
import {
  getAdminSiteEngagement,
  type AdminSiteEngagementResult,
} from '@/lib/admin-engagement-server';
import { AdminOverview } from '@/components/lambda-prep/admin-analytics/admin-overview';
import { ResourceStatsSkeleton } from '@/components/lambda-prep/admin-analytics/admin-skeleton';
import {
  DeepAnalyticsView,
  type AnalyticsDashboardMode,
} from '@/components/lambda-prep/admin-analytics/deep-analytics-view';
import { AdminCommandPalette } from '@/components/lambda-prep/admin-analytics/command-palette';
import {
  PRIMARY_ANALYTICS_RANGES,
  SUBDAY_ANALYTICS_RANGES,
} from '@/lib/admin-ranges';
import type { SchemaStatus } from '@/lib/schema-version';
import { getAdminSchemaStatus } from '@/lib/schema-version-server';
import {
  RESOURCE_ISSUE_TYPE_LABELS,
  listAdminResourceIssues,
  updateAdminResourceIssueStatus,
  type AdminResourceIssuesResult,
  type ResourceIssueRow,
  type ResourceIssueStatus,
} from '@/lib/resource-issues-server';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  type AdminTone,
  ExportCsvButton,
  Md5CopyCell,
  ResourceDeltaBadge,
  downloadCsv,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import type { CatalogueWorkflowRunRow, ResourceCountsSummary } from '@/lib/resource-catalogue';
import type { CatalogMd5Coverage } from '@/lib/resource-lookup-server';
import { Md5CoverageStrip } from '@/components/lambda-prep/admin-analytics/md5-coverage-strip';
import { compareValues, sortRows, timeValue, type SortState } from '@/lib/table-sort';
import {
  formatBucketTooltip,
  formatClockLabel,
  formatDayLabel,
  formatHourLabel,
  formatMomentLabel,
  SITE_TIMEZONE_LABEL,
} from '@/lib/time-labels';
import {
  getAdminContributions,
  updateContributionStatus,
  type AdminContributionRow,
  type AdminContributionsResult,
  type ContributionStatus,
} from '@/lib/contribute-server';
import {
  getAdminContactMessages,
  updateContactMessageStatus,
  type AdminContactMessageRow,
  type AdminContactMessagesResult,
  type ContactMessageStatus,
} from '@/lib/contact-server';
import {
  WORKFLOW_CATEGORIES,
  categorizeRun,
  formatDuration,
  runProgress,
  statusTone,
  type CategoryGroup,
  type WorkflowRunStatus,
  type WorkflowRunSummary,
  type WorkflowStep,
} from '@/lib/workflow-progress';
import type { DriveFileEntry } from '@/lib/drive-integration-server';
import { getFileKind, type FileKind } from '@/lib/resources-data';

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
function isDriveFolder(entry: DriveFileEntry): boolean {
  return entry.mimeType === DRIVE_FOLDER_MIME;
}

type AdminSection = 'analytics' | 'manage' | 'stats' | 'contributions' | 'messages' | 'issues';
const ADMIN_SECTIONS: AdminSection[] = ['analytics', 'manage', 'stats', 'contributions', 'messages', 'issues'];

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
  const [resourceStats, setResourceStats] = useState<AdminResourceStatsResult | null>(null);
  const [resourceStatsLoading, setResourceStatsLoading] = useState(false);
  const [resourceStatsError, setResourceStatsError] = useState<string | null>(null);
  const [analyticsMode, setAnalyticsMode] = useState<AnalyticsDashboardMode>('summary');
  const [showPasscode, setShowPasscode] = useState(false);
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
    setResourceStats(null);
    setResourceStatsError(null);
    if (authed) {
      void loadTraffic(next, false, from, to);
      if (!openSection || openSection === 'analytics') {
        void loadRum(next, false, from, to);
        void loadEngagement(next, from, to);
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
    setResourceStats(null);
    setResourceStatsError(null);
    if (!authed) return;
    void loadTraffic('custom', false, from, to);
    if (!openSection || openSection === 'analytics') {
      void loadRum('custom', false, from, to);
      void loadEngagement('custom', from, to);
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
    setResourceStats(null);
    setResourceStatsError(null);
    setOverviewOpsLoaded(false);
  }

  // Keyboard QoL shortcuts: Cmd/Ctrl+K command palette, 1-7 switch views,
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
        '4': 'manage',
        '5': 'contributions',
        '6': 'messages',
        '7': 'issues',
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
      <div className="flex min-h-[72vh] items-center justify-center px-4 py-12">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-md space-y-6 rounded-2xl border border-border bg-card p-8 shadow-sm"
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
              type={showPasscode ? 'text' : 'password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter passcode"
              className="h-12 rounded-2xl border-border/80 bg-background/90 pr-12 text-base"
              autoFocus
            />
            <button
              type="button"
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
      </div>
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
      shortcut: '4',
    },
    contributions: {
      title: 'Contributions',
      subtitle: 'Review community-submitted notes and papers',
      icon: <HeartHandshake size={19} />,
      tone: 'rose',
      shortcut: '5',
    },
    messages: {
      title: 'Contact messages',
      subtitle: 'Read and triage incoming feedback',
      icon: <Mail size={19} />,
      tone: 'sky',
      shortcut: '6',
    },
    issues: {
      title: 'Reports',
      subtitle: 'Review file reports flagged by students — broken links, typos & wrong papers',
      icon: <Flag size={19} />,
      tone: 'amber',
      shortcut: '7',
    },
  };

  const NAV_GROUPS: Array<{ label: string; keys: NavKey[] }> = [
    { label: 'Analytics', keys: ['overview', 'analytics', 'stats'] },
    { label: 'Management', keys: ['manage', 'contributions', 'messages', 'issues'] },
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
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                {group.label}
              </p>
              {group.keys.map((key) => {
                const item = NAV_META[key];
                const styles = ADMIN_TONE_STYLES[item.tone];
                const isActive = activeKey === key;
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
                      {key === 'issues' && openIssuesCount > 0 && (
                        <span className="rounded-full bg-[var(--amber-soft)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--amber-ink)]">
                          {openIssuesCount}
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
            <AdminOverview
              rangeLabel={rangeLabel}
              traffic={result}
              rum={rumResult}
              engagement={engagementResult}
              resourceStats={resourceStats}
              loading={overviewNeedsData}
              latestCommitSlot={<LatestCommitCard />}
              schemaStatus={schemaStatus}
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

        {activeKey === 'manage' && <ManageResourcesCard initialTab={initialManageTab} />}

        {activeKey === 'contributions' && <ContributedResourcesCard />}

        {activeKey === 'messages' && <ContactMessagesCard />}

        {activeKey === 'issues' && (
          <ResourceIssuesCard onOpenCountChange={setOpenIssuesCount} />
        )}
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

/** The analytics lookback-window toggle shown next to the top-level
 * dashboard header and again inside the Deep analytics page — a single
 * Radix Select backs both, driven by the same `range` state so switching
 * it in either place re-fetches the traffic + RUM data for the new
 * window (see handleRangeChange in AdminPage). */
/** Local-time YYYY-MM-DD — not toISOString(), which is UTC and can land on
 * the wrong day for admins east or west of Greenwich. */
function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toIsoDate(date);
}

/**
 * The window picker shared by every admin panel — traffic, RUM, campaign
 * sources, Doxxmarks exits and resource stats. Generic over the range union so
 * each panel declares which selections it can honour; all of them currently
 * pass the same six (the four fixed lookbacks plus all time and custom dates).
 */
function RangeSelect<T extends string>({
  value,
  onChange,
  ranges,
  labels,
  from = '',
  to = '',
  onCustomChange,
}: {
  value: T;
  onChange: (next: T) => void;
  ranges: readonly T[];
  labels: Record<string, string>;
  from?: string;
  to?: string;
  onCustomChange?: (from: string, to: string) => void;
}) {
  const today = isoDaysAgo(0);
  const usesMoreSubmenu = ranges.includes('30m' as T) || ranges.includes('custom' as T);
  const primarySet = new Set<string>(PRIMARY_ANALYTICS_RANGES);
  const subdaySet = new Set<string>(SUBDAY_ANALYTICS_RANGES);
  const primaryOptions = usesMoreSubmenu ? ranges.filter((r) => primarySet.has(r)) : ranges;
  const moreOptions = usesMoreSubmenu
    ? ranges.filter((r) => subdaySet.has(r) || (r as string) === 'custom')
    : [];
  const isMoreActive = moreOptions.includes(value);

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {usesMoreSubmenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-10 min-w-[174px] items-center justify-between gap-2 rounded-2xl border border-border/80 bg-background/80 px-3.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40"
            >
              <span className="truncate">{labels[value] ?? value}</span>
              <ChevronDown size={15} className="shrink-0 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 rounded-2xl p-1.5">
            {primaryOptions.map((r) => {
              const active = r === value;
              return (
                <DropdownMenuItem
                  key={r}
                  onSelect={() => onChange(r)}
                  className={`cursor-pointer justify-between rounded-xl px-3 py-2 text-sm ${
                    active ? 'bg-primary/10 font-semibold text-primary' : ''
                  }`}
                >
                  <span>{labels[r] ?? r}</span>
                  {active && <CheckCircle2 size={14} />}
                </DropdownMenuItem>
              );
            })}
            {moreOptions.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger
                    className={`cursor-pointer rounded-xl px-3 py-2 text-sm ${
                      isMoreActive ? 'bg-primary/10 font-semibold text-primary' : ''
                    }`}
                  >
                    More ranges
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-48 rounded-2xl p-1.5">
                    {moreOptions.map((r) => {
                      const active = r === value;
                      return (
                        <DropdownMenuItem
                          key={r}
                          onSelect={() => onChange(r)}
                          className={`cursor-pointer justify-between rounded-xl px-3 py-2 text-sm ${
                            active ? 'bg-primary/10 font-semibold text-primary' : ''
                          }`}
                        >
                          <span>{labels[r] ?? r}</span>
                          {active && <CheckCircle2 size={14} />}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Select value={value} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger className="h-10 w-[174px] rounded-2xl border-border/80 bg-background/80 text-sm font-medium">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-2xl">
            {ranges.map((r) => (
              <SelectItem key={r} value={r} className="rounded-xl text-sm">
                {labels[r] ?? r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {onCustomChange && (value as string) === 'custom' && (
        <div className="flex basis-full flex-wrap items-center gap-2 sm:basis-auto sm:shrink-0">
          <Input
            type="date"
            value={from}
            min={isoDaysAgo(ANALYTICS_MAX_AGE_DAYS)}
            max={to || today}
            onChange={(e) => onCustomChange(e.target.value, to)}
            aria-label="Start date"
            className="h-10 w-[158px] shrink-0 text-sm"
          />
          <span className="text-sm text-muted-foreground">to</span>
          <Input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => onCustomChange(from, e.target.value)}
            aria-label="End date"
            className="h-10 w-[158px] shrink-0 text-sm"
          />
        </div>
      )}
    </div>
  );
}

/**
 * Every card's explanation, behind one ⓘ button in its header.
 *
 * Admin cards used to carry their caveats as footnotes under the data: what a
 * number counts, which credential produced it, why two figures disagree. That
 * is the right information to have and the wrong thing to read every visit —
 * it buried the data and pushed the useful part of a card below the fold. The
 * convention here is the one readers already expect from software: an info
 * control in the card's top-right corner opens the same prose in a dialog, and
 * the card body keeps only the numbers. Nothing is deleted, only relocated.
 *
 * Rendered as a sibling of the card's own content instead of absolutely
 * positioned, so it lines up with the header's other actions (refresh buttons,
 * window pickers) at every width.
 */
/** Shared `(i)` info dialog button — delegates to AdminCardInfo for uniform design across every admin view. */
function CardInfo({ title, children }: { title: string; children: React.ReactNode }) {
  return <AdminCardInfo title={title}>{children}</AdminCardInfo>;
}

/** Standard lead + body paragraph used inside CardInfo dialogs. */
function InfoNote({ lead, children }: { lead: string; children?: React.ReactNode }) {
  return <AdminInfoNote lead={lead}>{children}</AdminInfoNote>;
}

/**
 * The section breakdown: page views and visits per top-level section, with
 * sortable headers. Kept as a plain <table> rather than the bordered Table
 * component — the panel is three columns of numbers, and the frame would cost
 * more height than the data does. Sorting starts on page views, because that
 * is the number the panel's footnote tells you to compare sections by.
 */
function SectionViewsTable({ sections }: { sections: SectionBreakdownItem[] }) {
  const [sort, toggleSort] = useSortState<'label' | 'pageViews' | 'visits'>('pageViews', {
    textKeys: ['label'],
  });
  const rows = sortRows(sections, sort, {
    label: (s) => s.label,
    pageViews: (s) => s.pageViews,
    visits: (s) => s.visits,
  });

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <SortableTh
              label="Section"
              column="label"
              sort={sort}
              onSort={toggleSort}
              className="py-1 pr-3 font-medium"
            />
            <SortableTh
              label="Page views"
              column="pageViews"
              sort={sort}
              onSort={toggleSort}
              className="py-1 pr-3 text-right font-medium"
            />
            <SortableTh
              label="Visits"
              column="visits"
              sort={sort}
              onSort={toggleSort}
              className="py-1 text-right font-medium"
            />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.path} className="border-t border-border/50">
              <td className="py-1.5 pr-3">
                {s.label} <span className="font-mono text-xs text-muted-foreground">{s.path}</span>
              </td>
              <td className="py-1.5 pr-3 text-right font-mono">{s.pageViews.toLocaleString()}</td>
              <td className="py-1.5 text-right font-mono text-muted-foreground">{s.visits.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Renders the Web Analytics (RUM) detail panel inside the Deep
 * analytics modal: top pages, countries, device types, browsers and
 * referrers for the selected lookback window. Separate from the
 * zone-level traffic chart above it since it's sourced from a different
 * Cloudflare credential/dataset (account-scoped RUM vs zone-scoped
 * httpRequests) — see getAdminRum in admin-server.ts. */
function RumAnalyticsSection({
  result,
  loading,
  label,
}: {
  result: AdminRumResult | null;
  loading: boolean;
  label: string;
}) {
  /** Cloudflare returns each breakdown ranked by visits. A rank is not the
   * only question an admin asks of these lists — "where does India sit against
   * the UK" wants alphabetical — so the whole card shares one ordering switch
   * instead of five separate ones. */
  const [order, setOrder] = useState<'visits' | 'label'>('visits');

  if (loading && !result) {
    return <p className="mt-6 text-sm text-muted-foreground">Loading Web Analytics (RUM) detail…</p>;
  }

  if (!result) return null;

  if (!result.configured) {
    return (
      <Card className="mt-6">
        <CardContent className="pt-6">
          <p className="text-sm font-medium text-foreground">Web Analytics (RUM) not configured</p>
          <p className="mt-2 text-sm text-muted-foreground">{result.reason}</p>
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>
              Find the account ID in the Cloudflare dashboard sidebar, and the site token in{' '}
              <span className="font-mono">Web Analytics → Manage site → Beacon</span>.
            </li>
            <li>
              Create an API token under <span className="font-mono">My Profile → API Tokens</span> with{' '}
              <span className="font-mono">Account → Analytics → Read</span> permission.
            </li>
            <li>
              Set <span className="font-mono">account_id</span> and{' '}
              <span className="font-mono">rum_api_token</span> on the{' '}
              <span className="font-mono">cloudflare_integration</span> row in Neon, then refresh.
            </li>
            <li>
              No site token or site tag is needed — the queries filter by the request hostname taken from{' '}
              <span className="font-mono">SITE_URL</span>, so a new domain or Pages project reports as soon
              as traffic lands on it.
            </li>
          </ol>
        </CardContent>
      </Card>
    );
  }

  if (result.totalVisits === 0) {
    return (
      <Card className="mt-6">
        <CardContent className="pt-6">
          <p className="text-sm text-muted-foreground">
            No Web Analytics (RUM) visits recorded yet for the {label}. Cloudflare Pages
            reports page loads for the project's own hostname automatically, so traffic usually shows up on the
            Pages dashboard first and here within a few minutes of the next visitor.
          </p>
        </CardContent>
      </Card>
    );
  }

  const panels: Array<{ title: string; items: RumBreakdownItem[] }> = [
    { title: 'Top pages', items: result.topPaths },
    { title: 'Top countries', items: result.topCountries },
    { title: 'Device types', items: result.topDeviceTypes },
    { title: 'Browsers', items: result.topBrowsers },
    { title: 'Top referrers', items: result.topReferrers },
  ];

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>Web Analytics (RUM) — {label}</CardTitle>
        <CardInfo title="Web Analytics (RUM)">
          <InfoNote lead="A different Cloudflare dataset from the traffic chart above.">
            The zone chart counts requests; this one is measured by the Web Analytics beacon running in the
            page. It is account-scoped and read with its own credential, which is why the two can disagree.
          </InfoNote>
          <InfoNote lead="It only sees browsers that ran the beacon.">
            A visitor whose browser or an extension blocks it is missing here, so these totals usually sit
            below the zone's page loads — a gap that grows when the beacon is not in the deployed HTML.
          </InfoNote>
          <InfoNote lead="The five lists arrive ranked by visits.">
            The Most visits / A–Z switch re-orders all five together; five separate controls inside a
            five-column grid would cost more room than the lists themselves.
          </InfoNote>
        </CardInfo>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {result.totalVisits.toLocaleString()} real-user page-load visits Cloudflare recorded for this site.
          </p>
          <div
            className="inline-flex items-center rounded-lg border border-border/60 p-0.5"
            role="group"
            aria-label="Order the breakdown lists"
          >
            {(
              [
                ['visits', 'Most visits'],
                ['label', 'A–Z'],
              ] as const
            ).map(([key, text]) => (
              <button
                key={key}
                type="button"
                onClick={() => setOrder(key)}
                aria-pressed={order === key}
                className={`rounded-md px-2 py-1 text-xs transition-colors ${
                  order === key
                    ? 'bg-muted font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {panels.map((panel) => (
            <RumBreakdownList
              key={panel.title}
              title={panel.title}
              items={
                order === 'label'
                  ? [...panel.items].sort((a, b) => compareValues(a.label, b.label))
                  : [...panel.items].sort((a, b) => b.visits - a.visits)
              }
            />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/** Campaign arrivals: the app's own attribution, since Reddit/Discord/Gmail
 * strip the referrer and Cloudflare's RUM dataset drops query strings — so a
 * `?utm_source=reddit` link is invisible to every other panel here. */
function CampaignSourcesSection({
  result,
  loading,
  label,
  cloudflareLoads,
  trackedHost,
}: {
  result: AdminCampaignResult | null;
  loading: boolean;
  label: string;
  /** Page loads Cloudflare recorded on the tracked host for the same window,
   * or null when the traffic query isn't available. Used as a cross-check:
   * every recorded arrival ran this app's own JavaScript, so it must also be
   * a page load Cloudflare saw on some host of this deployment. */
  cloudflareLoads: number | null;
  trackedHost: string | null;
}) {
  const [sort, toggleSort] = useSortState<'source' | 'medium' | 'campaign' | 'sessions' | 'lastSeen'>('lastSeen', {
    textKeys: ['source', 'medium', 'campaign'],
  });

  if (loading && !result) {
    return <p className="mt-6 text-sm text-muted-foreground">Loading campaign sources…</p>;
  }
  if (!result) return null;

  if (!result.configured) {
    return (
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Campaign sources</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{result.reason}</p>
        </CardContent>
      </Card>
    );
  }

  // A tagged arrival is recorded by the browser only after the app's own code
  // runs, which means the page also counted as a Cloudflare page load. If the
  // app counted more arrivals than Cloudflare counted loads, the beacon is not
  // reporting — the failure that left this panel reading 4 visits against 97
  // recorded sessions.
  const beaconGap = cloudflareLoads !== null && result.total > cloudflareLoads;

  const rows = sortRows(result.rows, sort, {
    source: (row) => row.source,
    medium: (row) => row.medium ?? '',
    campaign: (row) => row.campaign ?? '',
    sessions: (row) => row.sessions,
    lastSeen: (row) => timeValue(row.lastSeenAt),
  });

  return (
    <AdminPanel tone="violet">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Campaign sources — {label}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {result.total.toLocaleString()} {result.total === 1 ? 'session' : 'sessions'} arrived with a UTM tag
            {result.allTimeTotal > result.total && (
              <> · {result.allTimeTotal.toLocaleString()} all time</>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'campaigns',
                ['Source', 'Medium', 'Campaign', 'Sessions', 'Last seen'],
                rows.map((r) => [r.source, r.medium ?? '', r.campaign ?? '', r.sessions, r.lastSeenAt]),
                { rangeLabel: label },
              )
            }
            disabled={rows.length === 0}
          />
          <CardInfo title="Campaign sources">
            <InfoNote lead="Counted by this app, not by Cloudflare.">
              Reddit, Discord, Slack and Gmail send no referrer, and the Web Analytics dataset drops query
              strings, so these numbers come from the landing URL's own utm tags — one row per session per
              distinct set of tags.
            </InfoNote>
          <InfoNote lead="A link only appears here if it carries a source tag.">
            Share something like{' '}
            <span className="break-all font-mono text-xs">
              ?utm_source=reddit&amp;utm_medium=post&amp;utm_campaign=class10
            </span>{' '}
            and the session is attributed on arrival; untagged shares stay anonymous.
          </InfoNote>
          <InfoNote lead="This is the only panel that can see off-site arrivals by name.">
            Cloudflare sees the request but not where a Reddit or Discord click really came from, so compare
            this table against the zone's page loads when a campaign looks quiet.
          </InfoNote>
        </CardInfo>
        </div>
      </div>
      <div>

        {result.rows.length === 0 ? (
          <div className="mt-4 space-y-2 text-sm text-muted-foreground">
            <p>No tagged arrivals in this window yet.</p>
            <p>
              Share a link with a source tag and it shows up here:{' '}
              <span className="break-all font-mono text-xs text-foreground">
                ?utm_source=reddit&amp;utm_medium=post&amp;utm_campaign=class10
              </span>
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Source" column="source" sort={sort} onSort={toggleSort} />
                  <SortableHead label="Medium" column="medium" sort={sort} onSort={toggleSort} />
                  <SortableHead label="Campaign" column="campaign" sort={sort} onSort={toggleSort} />
                  <SortableHead
                    label="Sessions"
                    column="sessions"
                    sort={sort}
                    onSort={toggleSort}
                    className="text-right"
                  />
                  <SortableHead
                    label="Last seen"
                    column="lastSeen"
                    sort={sort}
                    onSort={toggleSort}
                    className="text-right"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.source}|${row.medium ?? ''}|${row.campaign ?? ''}`}>
                    <TableCell className="font-mono text-xs text-foreground">{row.source}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.medium ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.campaign ?? '—'}</TableCell>
                    <TableCell className="text-right font-mono text-xs text-foreground">
                      {row.sessions.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {formatRelativeTime(row.lastSeenAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {beaconGap && (
          <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
            <p className="text-sm font-medium text-foreground">Cloudflare's numbers look too low for these arrivals</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {result.total.toLocaleString()} {result.total === 1 ? 'session' : 'sessions'} arrived with a campaign tag
              in this window, but Cloudflare recorded {cloudflareLoads.toLocaleString()}{' '}
              {cloudflareLoads === 1 ? 'page load' : 'page loads'}
              {trackedHost ? (
                <>
                  {' '}
                  on <span className="font-mono">{trackedHost}</span>
                </>
              ) : null}
              . Every recorded arrival ran this app&apos;s own JavaScript, so it also loaded a page somewhere — a gap
              this size means the Web Analytics beacon is not reaching Cloudflare: missing from the deployed HTML,
              blocked by the visitor&apos;s browser or an extension, or the arrivals came in on a hostname this panel
              does not track.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Check the page source for{' '}
              <span className="font-mono">static.cloudflareinsights.com/beacon.min.js</span>; a production build should
              always render it (<span className="font-mono">cf-beacon.ts</span>).
            </p>
          </div>
        )}
      </div>
    </AdminPanel>
  );
}

/**
 * Sessions this site handed to Doxxmarks. The number cannot come from
 * Cloudflare: the click is on a Lambda Prep page and the navigation happens on
 * doxxmarks.pages.dev, so the app counts the click itself
 * (src/lib/outbound-tracking.ts → src/lib/outbound-server.ts), one row per
 * session per entry point.
 */
function DoxxmarksExitsSection({
  result,
  loading,
  label,
}: {
  result: AdminOutboundResult | null;
  loading: boolean;
  label: string;
}) {
  const [sort, toggleSort] = useSortState<'entry' | 'board' | 'klass' | 'subject' | 'clicks' | 'lastSeen'>(
    'lastSeen',
    { textKeys: ['entry', 'board', 'klass', 'subject'] }
  );

  if (loading && !result) {
    return <p className="mt-6 text-sm text-muted-foreground">Loading Doxxmarks exits…</p>;
  }
  if (!result) return null;

  if (!result.configured) {
    return (
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Sent to Doxxmarks</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{result.reason}</p>
        </CardContent>
      </Card>
    );
  }

  const rows = sortRows(result.rows, sort, {
    entry: (row) => (row.entry === 'class-hub' ? 'class-hub' : 'lp'),
    board: (row) => row.board ?? '',
    klass: (row) => row.classSlug ?? '',
    subject: (row) => row.subject ?? '',
    clicks: (row) => row.clicks,
    lastSeen: (row) => timeValue(row.lastSeenAt),
  });

  return (
    <AdminPanel tone="rose">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Sent to Doxxmarks — {label}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {result.total.toLocaleString()} {result.total === 1 ? 'visitor' : 'visitors'} opened Doxxmarks
            {result.allTimeTotal > result.total && (
              <> · {result.allTimeTotal.toLocaleString()} all time</>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'doxxmarks-exits',
                ['Entry', 'Board', 'Class', 'Subject', 'Visitors', 'Last click'],
                rows.map((r) => [r.entry, r.board ?? '', r.classSlug ?? '', r.subject ?? '', r.clicks, r.lastSeenAt]),
                { rangeLabel: label },
              )
            }
            disabled={rows.length === 0}
          />
          <CardInfo title="Sent to Doxxmarks">
            <InfoNote lead="Counted by this app, not by Cloudflare.">
              A click that opens another site in a new tab never reaches this site's page views, so the click
              itself is recorded here — one row per session, so a repeat click in the same tab is not counted
              twice.
            </InfoNote>
            <InfoNote lead="Every link carries utm tags.">
              <span className="font-mono">utm_source=lambda-prep</span> plus an entry-specific{' '}
              <span className="font-mono">utm_medium</span> — <span className="font-mono">lp</span> for the
              landing page, header, quick search and 404 page, <span className="font-mono">class-hub</span> for
              the Open Doxxmarks action on a class page — so Doxxmarks' own analytics sees the same arrivals.
            </InfoNote>
          </CardInfo>
        </div>
      </div>
      <div>

        {result.rows.length === 0 ? (
          <div className="mt-4 space-y-2 text-sm text-muted-foreground">
            <p>No Doxxmarks clicks in this window yet.</p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="From" column="entry" sort={sort} onSort={toggleSort} />
                  <SortableHead label="Board" column="board" sort={sort} onSort={toggleSort} />
                  <SortableHead label="Class" column="klass" sort={sort} onSort={toggleSort} />
                  <SortableHead label="Subject" column="subject" sort={sort} onSort={toggleSort} />
                  <SortableHead
                    label="Visitors"
                    column="clicks"
                    sort={sort}
                    onSort={toggleSort}
                    className="text-right"
                  />
                  <SortableHead
                    label="Last click"
                    column="lastSeen"
                    sort={sort}
                    onSort={toggleSort}
                    className="text-right"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.entry}|${row.board ?? ''}|${row.classSlug ?? ''}|${row.subject ?? ''}`}>
                    <TableCell className="font-mono text-xs text-foreground">
                      {row.entry === 'class-hub' ? 'class-hub' : 'lp'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.board ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.classSlug ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.subject ?? '—'}</TableCell>
                    <TableCell className="text-right font-mono text-xs text-foreground">
                      {row.clicks.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {formatRelativeTime(row.lastSeenAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </AdminPanel>
  );
}

function RumBreakdownList({ title, items }: { title: string; items: RumBreakdownItem[] }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-foreground">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No data yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.label} className="flex items-center justify-between gap-3 text-xs">
              <span className="truncate text-muted-foreground" title={item.label}>
                {item.label}
              </span>
              <span className="shrink-0 font-mono text-foreground">{item.visits.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function formatBytes(size: string | null): string {
  if (!size) return '—';
  const n = Number(size);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const FILE_KIND_ICON: Record<FileKind, typeof FileText> = {
  pdf: FileText,
  docx: File,
  xlsx: FileSpreadsheet,
  pptx: File,
  image: FileImage,
  other: FileText,
};

function formatRelativeTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDayLabel(value);
}

/** Top-summary card showing the 3 latest Git commits (newest on top, with a
 * progressive fade on the 2nd and 3rd entries) via the stored GitHub PAT. */
function LatestCommitCard() {
  const [state, setState] = useState<AdminLatestCommitResult | null>(null);

  useEffect(() => {
    getAdminLatestCommit({ data: {} })
      .then(setState)
      .catch(() => setState({ ok: false, reason: 'Could not load the latest commits.' }));
  }, []);

  const commits = state?.ok
    ? (state.commits?.length ? state.commits : [state.commit]).slice(0, 3)
    : [];

  const fadeClasses = ['opacity-100', 'opacity-65 hover:opacity-100', 'opacity-40 hover:opacity-100'];

  return (
    <AdminPanel tone="sky" className="flex h-full flex-col">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.sky.iconBg}`}>
            <GitCommit size={17} />
          </span>
          Latest deploy commits
        </h3>
        <AdminCardInfo title="Latest deploy commits">
          <AdminInfoNote lead="Three most recent commits on the linked GitHub repository.">
            Sorted newest on top so you can verify whether the latest resource sync or code change is live. Hover older rows to bring them into full focus.
          </AdminInfoNote>
        </AdminCardInfo>
      </div>
      <div className="flex flex-1 flex-col gap-2.5">
        {!state && (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 size={15} className="animate-spin text-primary" /> Loading commits…
          </p>
        )}
        {state && !state.ok && <p className="text-sm text-muted-foreground">{state.reason}</p>}
        {state?.ok &&
          commits.map((commit, idx) => {
            const isLatest = idx === 0;
            return (
              <div
                key={commit.sha}
                className={`rounded-xl border border-border transition-opacity duration-150 ${
                  isLatest ? 'bg-background p-3.5' : 'bg-muted/35 px-3.5 py-2.5'
                } ${fadeClasses[idx] ?? 'opacity-40 hover:opacity-100'}`}
              >
                <a
                  href={commit.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-start justify-between gap-2.5"
                  title={commit.message}
                >
                  <span
                    className={`min-w-0 flex-1 leading-snug text-foreground group-hover:underline ${
                      isLatest ? 'line-clamp-2 text-sm font-medium' : 'line-clamp-1 text-[13px] font-medium'
                    }`}
                  >
                    {commit.message}
                  </span>
                  <ExternalLink
                    size={isLatest ? 15 : 13}
                    className="mt-0.5 shrink-0 text-primary"
                  />
                </a>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                  <a
                    href={commit.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-semibold text-primary hover:underline"
                  >
                    {commit.shortSha}
                  </a>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{commit.authorName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{formatRelativeTime(commit.authoredAt)}</span>
                </div>
              </div>
            );
          })}
      </div>
    </AdminPanel>
  );
}

type WorkflowTabSummary = {
  isRunning: boolean;
  delta: number | null;
  grandTotal: number | null;
};

type DatasetWorkflowPanelProps = {
  rootFolderUrl: string | null;
  /** Called when a tracked run reaches a terminal state, so the caller can
   * refresh the Drive listing it just rebuilt. */
  onFinished: () => void;
  /** Live workflow summary surfaced to the parent tab badge. */
  onWorkflowSummary?: (summary: WorkflowTabSummary) => void;
};

const WORKFLOW_TONE_CLASS: Record<ReturnType<typeof statusTone>, string> = {
  success: 'text-emerald-600 dark:text-emerald-400',
  running: 'text-indigo-600 dark:text-indigo-400',
  queued: 'text-muted-foreground',
  failed: 'text-rose-600 dark:text-rose-400',
  skipped: 'text-muted-foreground/70',
  neutral: 'text-muted-foreground',
};

const WORKFLOW_BADGE_CLASS: Record<ReturnType<typeof statusTone>, string> = {
  success: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
  running: 'border-indigo-500/30 bg-indigo-500/12 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300',
  queued: 'border-border bg-muted/70 text-muted-foreground',
  failed: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
  skipped: 'border-border bg-muted/60 text-muted-foreground',
  neutral: 'border-border bg-muted/60 text-muted-foreground',
};

function WorkflowStatusIcon({ status, conclusion, size = 15 }: { status: string; conclusion: string | null; size?: number }) {
  const tone = statusTone(status, conclusion);
  if (tone === 'running') return <Loader2 size={size} className="animate-spin text-indigo-600 dark:text-indigo-400" />;
  if (tone === 'success') return <CheckCircle2 size={size} className="text-emerald-600 dark:text-emerald-400" />;
  if (tone === 'failed') return <XCircle size={size} className="text-rose-600 dark:text-rose-400" />;
  if (tone === 'skipped') return <MinusCircle size={size} className="text-muted-foreground/70" />;
  return <CircleDashed size={size} className="text-muted-foreground" />;
}

function workflowConclusionLabel(status: string, conclusion: string | null): string {
  if (status === 'queued') return 'Queued';
  if (status === 'in_progress') return 'Running';
  if (conclusion === 'success') return 'Completed';
  if (conclusion === 'skipped') return 'Skipped';
  if (conclusion === 'cancelled') return 'Cancelled';
  if (conclusion) return conclusion.replace(/_/g, ' ');
  return 'Finished';
}

function stepDuration(step: WorkflowStep, now: number): string {
  if (step.status === 'queued' || !step.startedAt) return '—';
  const start = new Date(step.startedAt).getTime();
  const end = step.completedAt ? new Date(step.completedAt).getTime() : now;
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  return formatDuration(Math.max(0, end - start));
}

function CategoryRow({ group, now }: { group: CategoryGroup; now: number }) {
  const [open, setOpen] = useState(group.key !== 'runner');
  const completed = group.steps.filter((step) => step.status === 'completed').length;
  const hasFailure = group.steps.some(
    (step) => step.conclusion && !['success', 'skipped', 'neutral'].includes(step.conclusion)
  );
  const tone = statusTone(group.status, group.conclusion);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-violet-500/[0.04]"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown size={15} className="shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
        )}
        <WorkflowStatusIcon status={group.status} conclusion={group.conclusion} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{group.label}</span>
        <span className={`shrink-0 font-mono text-xs tabular-nums ${hasFailure ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'}`}>
          {completed}/{group.steps.length} · {formatDuration(group.durationMs)}
        </span>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${WORKFLOW_BADGE_CLASS[tone]}`}>
          {workflowConclusionLabel(group.status, group.conclusion)}
        </span>
      </button>

      {open && (
        <ul className="space-y-1.5 pb-3 pl-11 pr-4">
          {group.steps.map((step) => (
            <li key={`${step.categoryKey}-${step.number}-${step.name}`} className="flex items-center gap-2.5 text-xs">
              <WorkflowStatusIcon status={step.status} conclusion={step.conclusion} size={13} />
              <span
                className={
                  step.status === 'in_progress'
                    ? 'min-w-0 flex-1 truncate font-medium text-foreground'
                    : step.conclusion && !['success', 'skipped', 'neutral'].includes(step.conclusion)
                      ? 'min-w-0 flex-1 truncate text-rose-600 dark:text-rose-400'
                      : 'min-w-0 flex-1 truncate text-muted-foreground'
                }
                title={`${step.name}${step.conclusion ? ` — ${step.conclusion.replace(/_/g, ' ')}` : ''}`}
              >
                {step.displayName}
              </span>
              <span className={`shrink-0 font-mono tabular-nums ${WORKFLOW_TONE_CLASS[statusTone(step.status, step.conclusion)]}`}>
                {stepDuration(step, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Live GitHub Actions tracker for the dataset refresh workflow.
 * Displays resource up/down delta badges alongside the catalogue snapshot and
 * every recent workflow run via `getResourceCatalogueHistory`.
 */
function DatasetWorkflowPanel({ rootFolderUrl, onFinished, onWorkflowSummary }: DatasetWorkflowPanelProps) {
  const [run, setRun] = useState<WorkflowRunStatus | null>(null);
  const [history, setHistory] = useState<WorkflowRunSummary[]>([]);
  const [catalogueRuns, setCatalogueRuns] = useState<CatalogueWorkflowRunRow[]>([]);
  const [localSnapshot, setLocalSnapshot] = useState<ResourceCountsSummary | null>(null);
  const [md5Coverage, setMd5Coverage] = useState<CatalogMd5Coverage | null>(null);
  const [meta, setMeta] = useState<{ repo: string; workflowFile: string } | null>(null);
  const [trackedRunId, setTrackedRunId] = useState<number | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const finishedRunRef = useRef<number | null>(null);

  const isRunning = run ? run.status === 'queued' || run.status === 'in_progress' : false;
  const progress = run ? runProgress(run, now) : null;
  const groups = run ? categorizeRun(run) : [];

  const catalogueByRunId = useMemo(() => {
    const map = new Map<number, CatalogueWorkflowRunRow>();
    for (const row of catalogueRuns) map.set(row.runId, row);
    return map;
  }, [catalogueRuns]);

  const latestCatalogueRun = useMemo(
    () => catalogueRuns.find((row) => row.counts !== null) ?? null,
    [catalogueRuns],
  );
  const snapshotCounts = latestCatalogueRun?.counts ?? localSnapshot;
  const snapshotDelta = latestCatalogueRun?.deltaFromPrevious ?? null;

  useEffect(() => {
    onWorkflowSummary?.({
      isRunning,
      delta: snapshotDelta,
      grandTotal: snapshotCounts?.grandTotal ?? null,
    });
  }, [isRunning, snapshotDelta, snapshotCounts?.grandTotal, onWorkflowSummary]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  async function loadOverview() {
    setLoadingOverview(true);
    try {
      const [res, catRes] = await Promise.all([
        getDatasetUpdateOverview({ data: {} }).catch(() => null),
        getResourceCatalogueHistory({ data: { limit: 15 } }).catch(() => null),
      ]);
      if (catRes) {
        setMd5Coverage(catRes.md5Coverage);
        if (catRes.ok) {
          setCatalogueRuns(catRes.runs);
          setLocalSnapshot(catRes.localSnapshot);
        } else if (catRes.localSnapshot) {
          setLocalSnapshot(catRes.localSnapshot);
        }
      }
      if (!res) {
        setError('Could not reach the GitHub integration.');
        return;
      }
      setMd5Coverage(res.md5Coverage);
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setError(null);
      setHistory(res.history);
      setMeta({ repo: res.repo, workflowFile: res.workflowFile });
      const shown = res.active ?? res.latest;
      if (shown) {
        setRun(shown);
        setNow(Date.now());
      }
      setTrackedRunId(res.active ? res.active.runId : null);
    } finally {
      setLoadingOverview(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    if (trackedRunId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      const res = await getDatasetUpdateStatus({
        data: { runId: trackedRunId },
      }).catch(() => null);
      if (cancelled) return;
      if (!res || !res.ok) {
        setError(res ? res.reason : 'Lost connection while checking workflow status.');
        setTrackedRunId(null);
        return;
      }
      setRun(res.status);
      setNow(Date.now());
      if (res.status.status === 'completed') {
        setTrackedRunId(null);
        if (finishedRunRef.current !== res.status.runId) {
          finishedRunRef.current = res.status.runId;
          onFinished();
        }
        void loadOverview();
        return;
      }
      timer = setTimeout(tick, 3000);
    };

    timer = setTimeout(tick, 1200);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedRunId]);

  async function handleTrigger() {
    setShowConfirm(false);
    setTriggering(true);
    setError(null);
    try {
      const res = await triggerDatasetUpdate({ data: {} });
      if (!res.ok) {
        setError(res.reason);
        if (res.activeRunId) {
          setTrackedRunId(res.activeRunId);
          const status = await getDatasetUpdateStatus({
            data: { runId: res.activeRunId },
          }).catch(() => null);
          if (status?.ok) setRun(status.status);
        }
        return;
      }
      setRun(null);
      setTrackedRunId(res.runId);
    } catch {
      setError('Could not trigger the workflow. Try again.');
    } finally {
      setTriggering(false);
    }
  }

  const overallTone = progress ? statusTone(run?.status ?? 'queued', run?.conclusion ?? null) : 'neutral';
  const activeCatalogue = run ? catalogueByRunId.get(run.runId) : undefined;
  const headline = !run
    ? null
    : progress?.isQueued
      ? 'Queued — waiting for a runner'
      : progress?.isRunning
        ? progress.currentStepName
          ? `${groups.find((group) => group.key === progress.currentCategoryKey)?.label ?? 'Working'}: ${progress.currentStepName}`
          : 'Starting…'
        : workflowConclusionLabel(run.status, run.conclusion);

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
            <GitCommit size={20} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-lg font-semibold tracking-tight text-foreground">Update resource datasets</p>
              <ResourceDeltaBadge delta={snapshotDelta} size="sm" showUnit />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Run and monitor the GitHub Actions workflow that crawls Google Drive and rebuilds JSON datasets.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setCatalogueOpen(true)}
            className="h-10 gap-2 whitespace-nowrap rounded-2xl border-violet-500/25 bg-violet-500/[0.06] text-sm font-medium text-violet-700 hover:border-violet-500/45 hover:bg-violet-500/12 dark:border-violet-400/25 dark:text-violet-300"
            title="View per-run resource counts and sums from the update-resources workflow"
          >
            <Layers size={16} />
            Resource catalogue
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
            className="h-10 w-10 rounded-2xl border-border/80 bg-background/80"
            title="Refresh workflow status"
            aria-label="Refresh workflow status"
          >
            {loadingOverview ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          </Button>
          <Button
            onClick={() => setShowConfirm(true)}
            disabled={triggering || isRunning}
            className="h-10 rounded-2xl bg-violet-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-400 dark:text-slate-950"
          >
            {triggering ? 'Starting…' : isRunning ? 'Running…' : 'Update datasets'}
          </Button>
          <AdminCardInfo title="Update resource datasets">
            <AdminInfoNote lead="Re-crawls Drive, regenerates the committed JSON datasets and commits the result.">
              It runs as the <span className="font-mono">{meta?.workflowFile ?? 'update-resources.yml'}</span> GitHub Actions workflow, so it keeps running even if this page is closed.
            </AdminInfoNote>
            <AdminInfoNote lead="Up / down badges track total file count changes.">
              Each completed run compares its indexed total against the previous completed run so you can spot newly added or removed resources instantly.
            </AdminInfoNote>
            <AdminInfoNote lead="A run cannot be stopped from here.">
              It can take several minutes, and the site keeps serving the previous datasets until the new commit deploys.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {/* Catalogue snapshot strip */}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.violet.border} ${ADMIN_TONE_STYLES.violet.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Total resources</p>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {snapshotCounts ? snapshotCounts.grandTotal.toLocaleString() : '—'}
            </span>
            <ResourceDeltaBadge delta={snapshotDelta} size="xs" />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {latestCatalogueRun ? `As of run #${latestCatalogueRun.runNumber}` : localSnapshot ? 'Local snapshot' : 'No snapshot yet'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.indigo.border} ${ADMIN_TONE_STYLES.indigo.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Official CISCE</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {snapshotCounts ? snapshotCounts.sourceSums.cisce.toLocaleString() : '—'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {snapshotCounts ? `ICSE ${snapshotCounts.boardSums.icse.toLocaleString()} · ISC ${snapshotCounts.boardSums.isc.toLocaleString()}` : 'Board breakdown'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.emerald.border} ${ADMIN_TONE_STYLES.emerald.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Community</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {snapshotCounts ? snapshotCounts.sourceSums.community.toLocaleString() : '—'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {snapshotCounts ? `${snapshotCounts.miscTotal.toLocaleString()} misc files` : 'Student-shared files'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${isRunning ? ADMIN_TONE_STYLES.sky.border : ADMIN_TONE_STYLES.neutral.border} bg-background/70`}>
          <p className="text-xs font-medium text-muted-foreground">Latest run status</p>
          <div className="mt-1.5 flex items-center gap-2">
            {run ? (
              <>
                <WorkflowStatusIcon status={run.status} conclusion={run.conclusion} size={18} />
                <span className="text-lg font-semibold text-foreground">
                  {workflowConclusionLabel(run.status, run.conclusion)}
                </span>
              </>
            ) : (
              <span className="text-lg font-semibold text-muted-foreground">—</span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {run ? `Run #${run.runNumber || run.runId} · ${formatRelativeTime(run.startedAt ?? run.createdAt)}` : 'Waiting for history'}
          </p>
        </div>
      </div>

      <Md5CoverageStrip coverage={md5Coverage} className="mt-3" />

      {error && (
        <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {trackedRunId !== null && !run && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={15} className="animate-spin text-violet-500" /> Dispatching run… waiting for GitHub to queue it.
        </p>
      )}

      {run && progress && (
        <div className="mt-5 overflow-hidden rounded-2xl border border-violet-500/20 bg-background/80 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/70 bg-violet-500/[0.04] px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm">
              <a
                href={run.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono font-semibold text-violet-600 hover:underline dark:text-violet-300"
              >
                Run #{run.runNumber || run.runId}
              </a>
              <span className="rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {run.event === 'schedule' ? 'scheduled' : run.event === 'workflow_dispatch' ? 'manual' : run.event}
              </span>
              <ResourceDeltaBadge delta={activeCatalogue?.deltaFromPrevious} size="xs" />
              <span className="text-xs text-muted-foreground">
                started {formatRelativeTime(run.startedAt ?? run.createdAt)}
              </span>
            </div>
            <span className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${WORKFLOW_BADGE_CLASS[overallTone]}`}>
              {workflowConclusionLabel(run.status, run.conclusion)}
            </span>
          </div>

          <div className="space-y-2 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
              <span className={`min-w-0 truncate ${progress.isRunning ? 'font-medium text-foreground' : 'text-muted-foreground'}`} title={headline ?? ''}>
                {progress.isRunning && <Loader2 size={13} className="mr-1.5 inline animate-spin align-[-2px] text-violet-500" />}
                {headline}
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {progress.completedSteps}/{progress.totalSteps} steps · {formatDuration(progress.elapsedMs)}
                {progress.isRunning && progress.etaMs !== null ? ` · ~${formatDuration(progress.etaMs)} left` : ''}
              </span>
            </div>
            <Progress value={progress.percent} className="h-2 rounded-full" />
          </div>

          <ul className="divide-y divide-border/60 border-t border-border/70">
            {groups.map((group) => (
              <CategoryRow key={group.key} group={group} now={now} />
            ))}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            <a href={run.htmlUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-violet-600 hover:underline dark:text-violet-300">
              Open run on GitHub <ExternalLink size={12} />
            </a>
            <span className="font-mono">
              {meta ? `${meta.repo} · ${meta.workflowFile}` : `sha ${run.headSha.slice(0, 7)}`}
            </span>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent runs</p>
            <button
              type="button"
              onClick={() => setCatalogueOpen(true)}
              className="text-xs font-medium text-violet-600 hover:underline dark:text-violet-300"
            >
              Inspect full catalogue →
            </button>
          </div>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/80 bg-background/70">
            {history.map((entry) => {
              const tone = statusTone(entry.status, entry.conclusion);
              const active = run?.runId === entry.runId;
              const cat = catalogueByRunId.get(entry.runId);
              return (
                <li
                  key={entry.runId}
                  className={`flex flex-wrap items-center gap-2.5 px-4 py-2.5 text-xs transition-colors hover:bg-violet-500/[0.04] sm:text-sm ${
                    active ? 'bg-violet-500/[0.06]' : ''
                  }`}
                >
                  <WorkflowStatusIcon status={entry.status} conclusion={entry.conclusion} size={14} />
                  <a href={entry.htmlUrl} target="_blank" rel="noreferrer" className="font-mono font-semibold text-violet-600 hover:underline dark:text-violet-300">
                    #{entry.runNumber || entry.runId}
                  </a>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {entry.event === 'schedule' ? 'scheduled' : entry.event === 'workflow_dispatch' ? 'manual' : entry.event} ·{' '}
                    {formatRelativeTime(entry.createdAt)}
                  </span>
                  {cat?.counts && (
                    <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                      {cat.counts.grandTotal.toLocaleString()} files
                    </span>
                  )}
                  <ResourceDeltaBadge delta={cat?.deltaFromPrevious} size="xs" />
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${WORKFLOW_BADGE_CLASS[tone]}`}>
                    {workflowConclusionLabel(entry.status, entry.conclusion)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
          onClick={() => setShowConfirm(false)}
          role="presentation"
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm dataset update"
          >
            <div className="border-b border-border bg-muted/50 px-6 py-5">
              <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
                  <GitCommit size={18} />
                </span>
                Update resource datasets?
              </h3>
            </div>
            <div className="space-y-4 p-6">
              <p className="text-sm leading-relaxed text-muted-foreground">
                This re-crawls the Google Drive folder below, regenerates every committed JSON dataset, and commits the result to the repo. It runs as a GitHub Actions workflow and is{' '}
                <span className="font-semibold text-foreground">not stoppable</span> once started — it can take several minutes.
              </p>
              <div className="rounded-2xl border border-border/80 bg-muted/30 p-3.5">
                <p className="text-xs font-medium text-muted-foreground">Drive folder to be crawled</p>
                {rootFolderUrl ? (
                  <a
                    href={rootFolderUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 flex items-center gap-1.5 break-all text-sm font-medium text-violet-600 hover:underline dark:text-violet-300"
                  >
                    {rootFolderUrl} <ExternalLink size={13} className="shrink-0" />
                  </a>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">Unknown — Drive isn't configured.</p>
                )}
              </div>
              {meta && (
                <div className="rounded-2xl border border-border/80 bg-muted/30 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">Workflow category breakdown</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {WORKFLOW_CATEGORIES.filter((category) => category.key !== 'runner' && category.key !== 'other')
                      .map((category) => category.label)
                      .join(' → ')}
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-2.5 pt-2">
                <Button variant="outline" className="rounded-2xl" onClick={() => setShowConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  className="rounded-2xl bg-violet-600 text-white hover:bg-violet-700 dark:bg-violet-500 dark:text-slate-950"
                  onClick={() => void handleTrigger()}
                >
                  Start update
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ResourceCatalogueModal open={catalogueOpen} onClose={() => setCatalogueOpen(false)} />
    </div>
  );
}

function ManageResourcesCard({ initialTab = 'drive' }: { initialTab?: 'drive' | 'workflow' | 'sync' }) {
  const [manageTab, setManageTab] = useState<'drive' | 'workflow' | 'sync'>(initialTab);
  const [syncStatus, setSyncStatus] = useState<{ running: boolean; paused: boolean }>({
    running: false,
    paused: false,
  });
  useEffect(() => {
    setManageTab(initialTab);
  }, [initialTab]);
  const [workflowSummary, setWorkflowSummary] = useState<WorkflowTabSummary>({
    isRunning: false,
    delta: null,
    grandTotal: null,
  });
  const [state, setState] = useState<ManageResourcesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasOAuth, setHasOAuth] = useState<boolean | null>(null);

  // Drill-down path into Drive subfolders: an empty array means the
  // configured root folder. Each entry is the folder clicked to get there,
  // so breadcrumbs can jump back to any ancestor level.
  const [path, setPath] = useState<Array<{ id: string; name: string }>>([]);
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const currentFolderId = path.length ? path[path.length - 1]!.id : undefined;
  const currentFolderIdRef = useRef<string | undefined>(undefined);
  currentFolderIdRef.current = currentFolderId;


  // Upload: a hidden <input type="file"> triggered by the "+file" button
  // in the header, so the browser's native picker handles file selection.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Rename: at most one row is "in edit mode" at a time, tracked by file
  // id + a draft name seeded from the current name when the pencil icon
  // is clicked.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  // Delete: the bin icon opens a confirmation modal rather than deleting
  // immediately — Drive trash is recoverable, but an admin still
  // shouldn't be one misclick away from removing a resource everyone
  // else relies on.
  const [deleteTarget, setDeleteTarget] = useState<DriveFileEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // New folder: same modal pattern as delete, since Drive folder creation
  // is a write that should be named explicitly.
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderCreating, setFolderCreating] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  // Client-side filter, kind filter, sort, drag-drop upload & quick notices.
  const [filter, setFilter] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'folders' | 'pdf' | 'other'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'modified'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [dragActive, setDragActive] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const dragCounterRef = useRef(0);

  function showActionNotice(msg: string) {
    setActionNotice(msg);
    setTimeout(() => setActionNotice((cur) => (cur === msg ? null : cur)), 3200);
  }

  function handleSortToggle(col: 'name' | 'size' | 'modified') {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'name' ? 'asc' : 'desc');
    }
  }

  function handleCopyDriveLink(f: DriveFileEntry) {
    if (!f.webViewLink) return;
    void navigator.clipboard?.writeText(f.webViewLink).then(() => {
      setCopiedLinkId(f.id);
      setTimeout(() => setCopiedLinkId((cur) => (cur === f.id ? null : cur)), 1600);
    });
  }

  // Folder drill-down shows ghost rows until its listing arrives, so the
  // parent folder's rows are never re-rendered under the child breadcrumb.
  // `seq` drops responses from navigations the admin has already left.
  const [folderPending, setFolderPending] = useState(false);
  const loadSeqRef = useRef(0);

  async function load(folderId?: string, options?: { ghost?: boolean }) {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    if (options?.ghost) setFolderPending(true);
    setError(null);
    try {
      const data = await getManageResources({ data: { folderId } });
      if (seq !== loadSeqRef.current) return;
      setState(data);
    } catch {
      if (seq !== loadSeqRef.current) return;
      setError('Could not load resources.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setFolderPending(false);
      }
    }
  }

  useEffect(() => {
    void load();
    getDriveWriteCapability({ data: {} })
      .then((res) => setHasOAuth(res.hasOAuth))
      .catch(() => setHasOAuth(false));
  }, []);

  function openFolder(folder: DriveFileEntry) {
    setDirection('in');
    setFilter('');
    setPath((p) => [...p, { id: folder.id, name: folder.name }]);
    void load(folder.id, { ghost: true });
  }

  function goToCrumb(index: number) {
    // index -1 = jump back to the root folder.
    setDirection('out');
    setFilter('');
    const next = index < 0 ? [] : path.slice(0, index + 1);
    setPath(next);
    void load(next.length ? next[next.length - 1]!.id : undefined, { ghost: true });
  }

  async function uploadFiles(files: File[]) {
    if (!files.length || uploading) return;

    setUploading(true);
    setUploadError(null);
    setUploadProgress({ done: 0, total: files.length });
    let uploaded = 0;
    let firstFailure: string | null = null;
    for (const file of files) {
      try {
        const form = new FormData();
        form.set('file', file);
        if (currentFolderId) form.set('folderId', currentFolderId);
        const res = await uploadResource({ data: form });
        if (res.ok) uploaded += 1;
        else firstFailure ??= `${file.name}: ${res.reason}`;
      } catch {
        firstFailure ??= `Could not upload ${file.name}. Try again.`;
      }
      setUploadProgress({ done: uploaded, total: files.length });
    }
    setUploadProgress(null);
    setUploading(false);
    if (firstFailure) setUploadError(firstFailure);
    if (uploaded > 0) {
      showActionNotice(`Uploaded ${uploaded} file${uploaded === 1 ? '' : 's'} to ${currentFolderName}.`);
      void load(currentFolderId);
    }
  }

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // allow re-selecting the same file names later
    await uploadFiles(files);
  }

  function openNewFolder() {
    setFolderError(null);
    setFolderName('');
    setFolderModalOpen(true);
  }

  async function confirmNewFolder() {
    const name = folderName.trim();
    if (!name) {
      setFolderError('Folder name cannot be empty.');
      return;
    }
    setFolderCreating(true);
    setFolderError(null);
    try {
      const res = await createResourceFolder({ data: { name, parentId: currentFolderId } });
      if (res.ok) {
        setFolderModalOpen(false);
        setFilter('');
        showActionNotice(`Created folder “${name}”.`);
        void load(currentFolderId);
      } else {
        setFolderError(res.reason);
      }
    } catch {
      setFolderError('Could not create the folder. Try again.');
    } finally {
      setFolderCreating(false);
    }
  }

  function startRename(f: DriveFileEntry) {
    setRenameError(null);
    setRenamingId(f.id);
    setRenameValue(f.name);
  }

  async function confirmRename(fileId: string) {
    const newName = renameValue.trim();
    if (!newName) {
      setRenameError('Name cannot be empty.');
      return;
    }
    setRenameSaving(true);
    setRenameError(null);
    try {
      const res = await renameResource({ data: { fileId, newName } });
      if (res.ok) {
        setRenamingId(null);
        showActionNotice(`Renamed to “${newName}”.`);
        void load(currentFolderId);
      } else {
        setRenameError(res.reason);
      }
    } catch {
      setRenameError('Could not rename the file. Try again.');
    } finally {
      setRenameSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const deletedName = deleteTarget.name;
      const res = await deleteResource({ data: { fileId: deleteTarget.id } });
      if (res.ok) {
        setDeleteTarget(null);
        showActionNotice(`Moved “${deletedName}” to Drive trash.`);
        void load(currentFolderId);
      } else {
        setDeleteError(res.reason);
      }
    } catch {
      setDeleteError('Could not delete the file. Try again.');
    } finally {
      setDeleting(false);
    }
  }

  const currentFolderName = path.length ? path[path.length - 1]!.name : 'Root';
  const currentFolderUrl = state?.configured
    ? currentFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(currentFolderId)}`
      : state.rootFolderUrl
    : null;
  const query = filter.trim().toLowerCase();
  const folderStats = useMemo(() => {
    if (!state?.configured) return { folders: 0, files: 0, totalBytes: 0 };
    let folders = 0;
    let files = 0;
    let totalBytes = 0;
    for (const f of state.files) {
      if (isDriveFolder(f)) folders += 1;
      else {
        files += 1;
        totalBytes += Number(f.size ?? 0) || 0;
      }
    }
    return { folders, files, totalBytes };
  }, [state]);

  const visibleFiles = useMemo(() => {
    if (!state?.configured) return [];
    const filtered = state.files.filter((f) => {
      if (query && !f.name.toLowerCase().includes(query)) return false;
      const folder = isDriveFolder(f);
      if (kindFilter === 'folders') return folder;
      if (kindFilter === 'pdf') return !folder && f.name.toLowerCase().endsWith('.pdf');
      if (kindFilter === 'other') return !folder && !f.name.toLowerCase().endsWith('.pdf');
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const aFolder = isDriveFolder(a);
      const bFolder = isDriveFolder(b);
      if (aFolder !== bFolder) return aFolder ? -1 : 1;
      if (sortBy === 'size') {
        return ((Number(a.size ?? 0) || 0) - (Number(b.size ?? 0) || 0)) * dir;
      }
      if (sortBy === 'modified') {
        return ((a.modifiedTime ?? '').localeCompare(b.modifiedTime ?? '')) * dir;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [state, query, kindFilter, sortBy, sortDir]);

  const uploadLabel = uploading
    ? uploadProgress && uploadProgress.total > 1
      ? `Uploading ${Math.min(uploadProgress.done + 1, uploadProgress.total)}/${uploadProgress.total}…`
      : 'Uploading…'
    : 'Upload files';

  return (
    <AdminPanel
      tone={manageTab === 'workflow' ? 'violet' : manageTab === 'sync' ? 'teal' : 'emerald'}
      className="space-y-6"
    >
      {/* Workspace tabs: Drive folder browser, GitHub Actions workflow, and Sync resources */}
      <div
        className="flex flex-wrap items-center gap-2.5 border-b border-border/70 pb-4"
        role="tablist"
        aria-label="Manage resources sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'drive'}
          onClick={() => setManageTab('drive')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'drive'
              ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 shadow-xs dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-emerald-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          <FolderOpen size={17} />
          Drive folder resources
          {state?.configured && (
            <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-xs tabular-nums text-foreground/80">
              {state.files.length}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'workflow'}
          onClick={() => setManageTab('workflow')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'workflow'
              ? 'border-violet-500/40 bg-violet-500/12 text-violet-700 shadow-xs dark:border-violet-400/40 dark:bg-violet-400/15 dark:text-violet-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-violet-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          {workflowSummary.isRunning ? (
            <Loader2 size={16} className="animate-spin text-violet-600 dark:text-violet-300" />
          ) : (
            <GitCommit size={17} />
          )}
          GitHub Actions workflow
          <ResourceDeltaBadge delta={workflowSummary.delta} size="xs" />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'sync'}
          onClick={() => setManageTab('sync')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'sync'
              ? 'border-teal-500/40 bg-teal-500/12 text-teal-700 shadow-xs dark:border-teal-400/40 dark:bg-teal-400/15 dark:text-teal-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-teal-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          {syncStatus.running ? (
            <Loader2 size={16} className="animate-spin text-teal-600 dark:text-teal-300" />
          ) : (
            <HardDrive size={17} />
          )}
          Sync resources
          {(syncStatus.running || syncStatus.paused) && (
            <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground/80">
              {syncStatus.paused ? 'Paused' : 'Syncing'}
            </span>
          )}
        </button>
      </div>

      {/* Keep workflow mounted so live run polling continues across tab switches */}
      <div className={manageTab === 'workflow' ? 'block' : 'hidden'} role="tabpanel" aria-label="GitHub Actions workflow">
        <DatasetWorkflowPanel
          rootFolderUrl={state?.configured ? state.rootFolderUrl : null}
          onFinished={() => void load(currentFolderIdRef.current)}
          onWorkflowSummary={setWorkflowSummary}
        />
      </div>

      {/* Keep sync panel mounted so active local folder sync continues across tab switches */}
      <div className={manageTab === 'sync' ? 'block' : 'hidden'} role="tabpanel" aria-label="Sync resources">
        <SyncResourcesPanel
          active={manageTab === 'sync'}
          onStatusChange={setSyncStatus}
        />
      </div>

      <div
        className={manageTab === 'drive' ? 'block' : 'hidden'}
        role="tabpanel"
        aria-label="Drive folder resources"
        onDragEnter={(e) => {
          if (!state?.configured || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dragCounterRef.current += 1;
          setDragActive(true);
        }}
        onDragOver={(e) => {
          if (!state?.configured || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
        }}
        onDragLeave={() => {
          dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
          if (dragCounterRef.current === 0) setDragActive(false);
        }}
        onDrop={(e) => {
          if (!state?.configured) return;
          e.preventDefault();
          dragCounterRef.current = 0;
          setDragActive(false);
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.length > 0) void uploadFiles(files);
        }}
      >
        {dragActive && (
          <div className="mb-4 flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-primary/8 px-4 py-5 text-sm font-medium text-primary">
            <UploadCloud size={18} />
            Drop files to upload into {currentFolderName}
          </div>
        )}

        {actionNotice && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 size={15} />
            {actionNotice}
          </div>
        )}

        {uploadError && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {uploadError}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {state && !state.configured && (
          <div className="rounded-2xl border border-border/80 bg-muted/30 p-5">
            <p className="text-base font-semibold text-foreground">Drive integration not configured</p>
            <p className="mt-2 text-sm text-muted-foreground">{state.reason}</p>
          </div>
        )}

        {state?.configured && (
          <>
            <div className="manage-resources-header">
              <div className="manage-resources-title-group">
                <h2 className="manage-resources-title flex items-center gap-2.5">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.emerald.iconBg}`}>
                    <FolderOpen size={18} strokeWidth={1.8} />
                  </span>
                  Drive folder
                </h2>
                <p className="manage-resources-subtitle text-sm">
                  <span className="manage-resources-subtitle-name font-medium text-foreground">{currentFolderName}</span>
                  {state.files.length > 0 && (
                    <>
                      {' '}
                      · {folderStats.folders} folder{folderStats.folders === 1 ? '' : 's'} · {folderStats.files} file{folderStats.files === 1 ? '' : 's'}
                      {folderStats.totalBytes > 0 && ` · ${formatBytes(folderStats.totalBytes)}`}
                    </>
                  )}
                </p>
              </div>
              <AdminCardInfo title="Manage resources">
                <AdminInfoNote lead="This lists the live Google Drive folder, not the committed JSON datasets.">
                  What you see here is what Drive holds right now; what students see is whatever the last dataset build committed and deployed.
                </AdminInfoNote>
                <AdminInfoNote lead="Upload fills the folder you are currently in.">
                  Renames and deletes are applied to Drive immediately. Uploads need a real Google account with Editor access on the folder.
                </AdminInfoNote>
                <AdminInfoNote lead="Publishing is a second step.">
                  Run the GitHub Actions workflow after a change: it re-crawls this folder, regenerates the datasets, and commits them so the site updates once deployed.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>

            {hasOAuth === false && (
              <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Uploads may fail: no real Google account is configured for Drive writes (only the
                  read-only service account). Set <span className="font-mono">oauth_client_id</span>,{' '}
                  <span className="font-mono">oauth_client_secret</span> and{' '}
                  <span className="font-mono">oauth_refresh_token</span> on the <span className="font-mono">drive_integration</span> row in Neon for an
                  account with Editor access to this folder.
                </p>
              </div>
            )}

            <div className="manage-resources-toolbar" role="toolbar" aria-label="Drive folder actions">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesSelected(e)}
              />
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-700 hover:border-emerald-500/45 hover:bg-emerald-500/10 dark:text-emerald-300"
                onClick={openNewFolder}
                disabled={folderCreating}
                title={`Create a folder inside ${currentFolderName}`}
              >
                <FolderPlus size={14} />
                New folder
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl border-indigo-500/25 bg-indigo-500/[0.05] text-indigo-700 hover:border-indigo-500/45 hover:bg-indigo-500/10 dark:text-indigo-300"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="Upload one or more files into the current folder"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <FilePlus2 size={14} />}
                {uploadLabel}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-2xl"
                onClick={() => void load(currentFolderId)}
                disabled={loading}
                title="Refresh folder"
                aria-label="Refresh folder"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
              </Button>
              {currentFolderUrl && (
                <a
                  href={currentFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="manage-resources-open-drive"
                  title="Open this folder in Google Drive"
                >
                  <ExternalLink size={14} />
                  Open in Drive
                </a>
              )}
            </div>

            {path.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 rounded-lg px-2 text-xs"
                  onClick={() => goToCrumb(path.length - 2)}
                  title="Go up one folder"
                >
                  <ArrowLeft size={12} />
                  Up
                </Button>
                <nav className="content-breadcrumb manage-resources-breadcrumb mb-0" aria-label="Breadcrumb">
                  <button type="button" onClick={() => goToCrumb(-1)} className={path.length === 0 ? 'crumb-current' : ''}>
                    Root
                  </button>
                  {path.map((crumb, i) => (
                    <span key={crumb.id} style={{ display: 'contents' }}>
                      <ChevronRight size={14} />
                      <button
                        type="button"
                        onClick={() => goToCrumb(i)}
                        className={i === path.length - 1 ? 'crumb-current' : ''}
                      >
                        {crumb.name}
                      </button>
                    </span>
                  ))}
                </nav>
              </div>
            )}

            {state.files.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="manage-resources-filter mb-0 min-w-[200px] flex-1">
                  <Search size={14} className="manage-resources-filter-icon" />
                  <input
                    type="text"
                    data-admin-search="true"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter this folder by name (/)"
                    aria-label="Filter files in this folder"
                  />
                  {filter && (
                    <button
                      type="button"
                      className="manage-resources-filter-clear"
                      onClick={() => setFilter('')}
                      aria-label="Clear filter"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by type">
                  {(
                    [
                      ['all', 'All'],
                      ['folders', 'Folders'],
                      ['pdf', 'PDFs'],
                      ['other', 'Other'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        kindFilter === k
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1" role="group" aria-label="Sort Drive items">
                  {(
                    [
                      ['name', 'Name'],
                      ['size', 'Size'],
                      ['modified', 'Date'],
                    ] as const
                  ).map(([col, lbl]) => {
                    const active = sortBy === col;
                    return (
                      <button
                        key={col}
                        type="button"
                        onClick={() => handleSortToggle(col)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                        title={`Sort by ${lbl}`}
                      >
                        {lbl}
                        {active ? (
                          sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                        ) : (
                          <ArrowUpDown size={11} className="opacity-50" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {folderPending ? (
              <div
                className="content-list manage-resources-list"
                aria-busy="true"
                aria-label="Loading folder"
              >
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="content-row manage-resources-row manage-resources-row-ghost"
                    aria-hidden="true"
                  >
                    <span className="manage-resources-row-main">
                      <span className="manage-resources-ghost manage-resources-ghost-icon" />
                      <span
                        className="manage-resources-ghost"
                        style={{ width: `${[62, 44, 71, 38, 55, 48][i]}%` }}
                      />
                    </span>
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 88, marginLeft: 'auto' }}
                    />
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 52, marginLeft: 'auto' }}
                    />
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 74, marginLeft: 'auto' }}
                    />
                    <span className="manage-resources-ghost" style={{ width: 56, marginLeft: 'auto' }} />
                  </div>
                ))}
              </div>
            ) : visibleFiles.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {query ? `No files match “${filter.trim()}” in this folder.` : 'This folder is empty.'}
              </p>
            ) : (
              <div key={path.map((p) => p.id).join('/')} className={`content-list manage-resources-list slide-${direction}`}>
                {visibleFiles.map((f) => {
                  const folder = isDriveFolder(f);
                  const Icon = folder ? Folder : FILE_KIND_ICON[getFileKind(f.name)];
                  const isRenaming = renamingId === f.id;
                  return (
                    <div key={f.id} className="content-row manage-resources-row manage-resources-row-editable">
                      {isRenaming ? (
                        <span className="manage-resources-row-main">
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <Input
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void confirmRename(f.id);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className="h-8"
                          />
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="manage-resources-row-main manage-resources-row-open"
                          onClick={() => {
                            if (folder) openFolder(f);
                            else if (f.webViewLink) window.open(f.webViewLink, '_blank', 'noopener,noreferrer');
                          }}
                        >
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <span className="content-row-title">{f.name}</span>
                        </button>
                      )}

                      {!isRenaming && (
                        <>
                          <span className="manage-resources-row-meta flex justify-end">
                            {folder ? (
                              <span className="font-mono text-xs text-muted-foreground/60">—</span>
                            ) : (
                              <Md5CopyCell md5={f.md5Checksum} />
                            )}
                          </span>
                          <span className="content-row-meta manage-resources-row-meta font-mono tabular-nums">
                            {folder ? '—' : formatBytes(f.size)}
                          </span>
                          <span className="content-row-meta manage-resources-row-meta tabular-nums">
                            {f.modifiedTime ? formatDayLabel(f.modifiedTime) : '—'}
                          </span>
                        </>
                      )}

                      <span className="manage-resources-row-actions">
                        {isRenaming ? (
                          <>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => void confirmRename(f.id)}
                              disabled={renameSaving}
                              aria-label="Save name"
                            >
                              {renameSaving ? <Loader2 size={15} className="animate-spin" /> : '✓'}
                            </button>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => setRenamingId(null)}
                              disabled={renameSaving}
                              aria-label="Cancel rename"
                            >
                              <X size={15} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => startRename(f)}
                              aria-label={`Rename ${f.name}`}
                              title="Rename"
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              type="button"
                              className="manage-resources-icon-btn manage-resources-icon-btn-danger"
                              onClick={() => setDeleteTarget(f)}
                              aria-label={`Delete ${f.name}`}
                              title="Delete"
                            >
                              <Trash2 size={15} />
                            </button>
                            {!folder && f.webViewLink && (
                              <button
                                type="button"
                                className="manage-resources-icon-btn"
                                onClick={() => handleCopyDriveLink(f)}
                                aria-label={`Copy Drive link for ${f.name}`}
                                title={copiedLinkId === f.id ? 'Copied Drive link' : 'Copy Drive link'}
                              >
                                {copiedLinkId === f.id ? (
                                  <Check size={15} className="text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Copy size={15} />
                                )}
                              </button>
                            )}
                            {!folder && f.webViewLink && (
                              <a
                                href={f.webViewLink}
                                target="_blank"
                                rel="noreferrer"
                                className="manage-resources-icon-btn"
                                aria-label={`Open ${f.name}`}
                                title="Open"
                              >
                                <ExternalLink size={15} />
                              </a>
                            )}
                            {folder && (
                              <button
                                type="button"
                                className="manage-resources-icon-btn"
                                onClick={() => openFolder(f)}
                                aria-label={`Open folder ${f.name}`}
                                title="Open"
                              >
                                <ChevronRight size={15} />
                              </button>
                            )}
                          </>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {renamingId && renameError && <p className="mt-3 text-sm text-destructive">{renameError}</p>}
          </>
        )}
      </div>

      {folderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
          onClick={() => !folderCreating && setFolderModalOpen(false)}
          role="presentation"
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="New folder"
          >
            <div className="border-b border-border bg-muted/50 px-6 py-5">
              <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.emerald.iconBg}`}>
                  <FolderPlus size={18} />
                </span>
                New folder
              </h3>
              <p className="mt-1 break-words text-xs text-muted-foreground">
                Created inside <span className="font-semibold text-foreground">{currentFolderName}</span>
              </p>
            </div>
            <div className="p-6">
              <Input
                autoFocus
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void confirmNewFolder();
                  if (e.key === 'Escape' && !folderCreating) setFolderModalOpen(false);
                }}
                placeholder="Folder name"
                className="h-11 rounded-2xl text-sm"
                aria-label="Folder name"
              />
              {folderError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{folderError}</p>}
              <div className="mt-5 flex justify-end gap-2.5">
                <Button
                  variant="outline"
                  className="rounded-2xl"
                  onClick={() => setFolderModalOpen(false)}
                  disabled={folderCreating}
                >
                  Cancel
                </Button>
                <Button
                  className="rounded-2xl bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950"
                  onClick={() => void confirmNewFolder()}
                  disabled={folderCreating}
                >
                  {folderCreating ? 'Creating…' : 'Create folder'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
          role="presentation"
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm delete"
          >
            <div className="border-b border-border bg-muted/50 px-6 py-5">
              <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.rose.iconBg}`}>
                  <Trash2 size={18} />
                </span>
                Delete this file?
              </h3>
            </div>
            <div className="p-6">
              <p className="break-words text-sm leading-relaxed text-muted-foreground">
                <span className="font-semibold text-foreground">{deleteTarget.name}</span> will be moved to the Drive trash. It stays recoverable there for 30 days.
              </p>
              {deleteError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{deleteError}</p>}
              <div className="mt-5 flex justify-end gap-2.5">
                <Button variant="outline" className="rounded-2xl" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                  Cancel
                </Button>
                <Button variant="destructive" className="rounded-2xl" onClick={() => void confirmDelete()} disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Delete'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminPanel>
  );
}

type StatsTab = 'views' | 'time' | 'ratings' | 'comments' | 'shares';

const STATS_TABS: Array<{
  key: StatsTab;
  label: string;
  noun: string;
  icon: typeof Star;
  tone: AdminTone;
  barColor: string;
}> = [
  { key: 'views', label: 'Views', noun: 'files', icon: Eye, tone: 'indigo', barColor: '#6366f1' },
  { key: 'time', label: 'Time spent', noun: 'files', icon: Clock, tone: 'teal', barColor: '#14b8a6' },
  { key: 'ratings', label: 'Ratings', noun: 'files', icon: Star, tone: 'amber', barColor: '#f59e0b' },
  { key: 'comments', label: 'Comments', noun: 'comments', icon: MessageSquareText, tone: 'sky', barColor: '#0ea5e9' },
  { key: 'shares', label: 'Shares', noun: 'files', icon: Share2, tone: 'violet', barColor: '#8b5cf6' },
];

/** "Resource stats" panel: five vibrant curvy summary tiles, inline charts for
 * Top 10 reading time, Top 10 views, and activity distribution, plus
 * searchable & exportable drill-down modal tables. */
function ResourceStatsCard({
  range,
  rangeLabel,
  state,
  loading,
  error,
}: {
  range: AnalyticsRange;
  rangeLabel: string;
  state: AdminResourceStatsResult | null;
  loading: boolean;
  error: string | null;
}) {
  const [openTab, setOpenTab] = useState<StatsTab | null>(null);

  const totalTimeMs = useMemo(
    () => (state?.configured ? state.time.reduce((sum, r) => sum + r.activeMs, 0) : 0),
    [state],
  );
  const totalSessions = useMemo(
    () => (state?.configured ? state.time.reduce((sum, r) => sum + r.sessions, 0) : 0),
    [state],
  );
  const totalViews = useMemo(
    () => (state?.configured ? state.views.reduce((sum, r) => sum + r.viewCount, 0) : 0),
    [state],
  );

  const topTimeChart = useMemo(() => {
    if (!state?.configured) return [];
    return [...state.time]
      .sort((a, b) => b.activeMs - a.activeMs)
      .slice(0, 10)
      .map((r) => ({
        name: r.fileName.length > 26 ? `${r.fileName.slice(0, 25)}…` : r.fileName,
        fullName: r.fileName,
        minutes: Number((r.activeMs / 60000).toFixed(2)),
        activeMs: r.activeMs,
        sessions: r.sessions,
      }));
  }, [state]);

  const topViewsChart = useMemo(() => {
    if (!state?.configured) return [];
    return [...state.views]
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, 10)
      .map((r) => ({
        name: r.fileName.length > 26 ? `${r.fileName.slice(0, 25)}…` : r.fileName,
        fullName: r.fileName,
        views: r.viewCount,
        allTime: r.allTimeViewCount,
      }));
  }, [state]);

  const activityDistribution = useMemo(() => {
    if (!state?.configured) return [];
    return STATS_TABS.map((t) => ({
      label: t.label,
      count: state[t.key].length,
      color: t.barColor,
      key: t.key,
    }));
  }, [state]);

  return (
    <div className="space-y-6">
      <AdminPanel tone="indigo">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-bold tracking-tight text-foreground">
              Activity summary — {rangeLabel}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {range === '24h' ? 'Rolling hourly buckets' : 'IST calendar day buckets'} · Click any card to inspect its searchable, exportable table
            </p>
          </div>
          <AdminCardInfo title="Resource activity summary">
            <AdminInfoNote lead="Five signals tracked per resource file.">
              Views, Time spent, Ratings, Comments, and Shares are scoped to {rangeLabel}. Last 24 hours uses rolling hourly buckets so views and reading time align across midnight; Today uses the current IST calendar day.
            </AdminInfoNote>
            <AdminInfoNote lead="Time spent measures visible reading time.">
              Flushes on tab switch, page hide, or closing the preview (even inside the cross-origin Drive PDF iframe).
            </AdminInfoNote>
            <AdminInfoNote lead="Shares keep a running total only.">
              The window selects which files were shared recently while the count stays all-time.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading && !state && (
          <ResourceStatsSkeleton rangeLabel={rangeLabel} />
        )}

        {state && !state.configured && (
          <div className="rounded-2xl border border-border/80 bg-muted/30 p-5">
            <p className="text-base font-semibold text-foreground">{state.reason}</p>
          </div>
        )}

        {state?.configured && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STATS_TABS.map(({ key, label, noun, icon: Icon, tone }) => {
              const s = ADMIN_TONE_STYLES[tone];
              const count = state[key].length;
              const allTime = state.allTimeFileCounts[key];
              const headline =
                key === 'time'
                  ? formatDurationMs(totalTimeMs)
                  : key === 'views'
                    ? totalViews.toLocaleString()
                    : count.toLocaleString();
              const sub =
                key === 'time'
                  ? `${count.toLocaleString()} files · ${totalSessions.toLocaleString()} sessions`
                  : key === 'views'
                    ? `${count.toLocaleString()} active files`
                    : `${noun} · click to open`;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOpenTab(key)}
                  className={`group flex flex-col items-start rounded-2xl border p-5 text-left transition-colors hover:bg-muted/35 ${s.border} ${s.hoverBorder} ${s.surface}`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${s.iconBg}`}>
                      <Icon size={20} />
                    </span>
                    <ChevronRight
                      size={16}
                      className="text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                    />
                  </div>
                  <span className="mt-4 text-sm font-medium text-muted-foreground">{label}</span>
                  <span className="mt-1 font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
                    {headline}
                  </span>
                  <span className="mt-1.5 text-xs text-muted-foreground">
                    {sub}
                    {allTime > count && (
                      <span className="block opacity-80">{allTime.toLocaleString()} all time</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </AdminPanel>

      {state?.configured && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <AdminPanel tone="teal">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
                    <Clock size={18} />
                  </span>
                  Top resources by reading time
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Total visible minutes spent per file in {rangeLabel}
                </p>
              </div>
              <AdminCardInfo title="Top resources by reading time">
                <AdminInfoNote lead="Ranks the 10 most-studied files in the selected window.">
                  Bars show cumulative visible reading time in minutes. Click &ldquo;Open table&rdquo; to search, sort, or export exact sessions and Drive links.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {topTimeChart.length === 0 ? (
              <div className="flex h-72 flex-col items-center justify-center gap-1.5 text-center text-sm text-muted-foreground">
                <p className="text-base font-medium text-foreground/80">No reading time recorded for {rangeLabel} yet.</p>
                <p className="text-xs opacity-80">Time tracking updates automatically as students read previews.</p>
              </div>
            ) : (
              <>
                <div className="h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topTimeChart}
                      layout="vertical"
                      margin={{ left: 8, right: 20, top: 4, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="statsTimeGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#14b8a6" />
                          <stop offset="100%" stopColor="#06b6d4" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                      <XAxis type="number" tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}m`} />
                      <YAxis type="category" dataKey="name" width={165} tick={{ fontSize: 12 }} />
                      <Tooltip
                        cursor={{ fill: 'rgba(20, 184, 166, 0.08)' }}
                        content={
                          <AdminChartTooltip
                            valueFormatter={(val) => `${val.toFixed(1)} min`}
                          />
                        }
                      />
                      <Bar dataKey="minutes" name="Reading time" fill="url(#statsTimeGrad)" radius={[0, 12, 12, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => setOpenTab('time')}
                    className="h-9 rounded-2xl border-teal-500/25 bg-teal-500/[0.05] text-xs font-semibold text-teal-700 hover:bg-teal-500/10 dark:text-teal-300"
                  >
                    Open reading-time table →
                  </Button>
                </div>
              </>
            )}
          </AdminPanel>

          <AdminPanel tone="indigo">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.indigo.iconBg}`}>
                    <Eye size={18} />
                  </span>
                  Top resources by views
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Most opened resource files in {rangeLabel}
                </p>
              </div>
              <AdminCardInfo title="Top resources by views">
                <AdminInfoNote lead="Ranks the 10 most-opened files in the selected window.">
                  Open the full table to compare recent views against all-time totals and jump straight to the file on Drive.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {topViewsChart.length === 0 ? (
              <div className="flex h-72 flex-col items-center justify-center text-sm text-muted-foreground">
                No file views recorded in {rangeLabel}.
              </div>
            ) : (
              <>
                <div className="h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topViewsChart}
                      layout="vertical"
                      margin={{ left: 8, right: 20, top: 4, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="statsViewsGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#6366f1" />
                          <stop offset="100%" stopColor="#8b5cf6" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                      <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} />
                      <YAxis type="category" dataKey="name" width={165} tick={{ fontSize: 12 }} />
                      <Tooltip
                        cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }}
                        content={<AdminChartTooltip />}
                      />
                      <Bar dataKey="views" name="Views" fill="url(#statsViewsGrad)" radius={[0, 12, 12, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => setOpenTab('views')}
                    className="h-9 rounded-2xl border-indigo-500/25 bg-indigo-500/[0.05] text-xs font-semibold text-indigo-700 hover:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    Open views table →
                  </Button>
                </div>
              </>
            )}
          </AdminPanel>

          <AdminPanel tone="violet" className="xl:col-span-2">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold tracking-tight text-foreground">Activity distribution</h3>
                <p className="mt-1 text-sm text-muted-foreground">Active items per signal in {rangeLabel}</p>
              </div>
              <AdminCardInfo title="Activity distribution">
                <AdminInfoNote lead="Side-by-side count of active files or comments across all five resource signals.">
                  Helps spot whether students are mostly viewing PDFs, reading deeply, rating, commenting, or sharing.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityDistribution} margin={{ left: 0, right: 12, top: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/40" />
                  <XAxis dataKey="label" tick={{ fontSize: 13 }} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(139, 92, 246, 0.08)' }}
                    content={<AdminChartTooltip />}
                  />
                  <Bar dataKey="count" name="Active items" radius={[12, 12, 0, 0]} maxBarSize={68}>
                    {activityDistribution.map((entry) => (
                      <Cell key={entry.key} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </AdminPanel>
        </div>
      )}

      {state?.configured && openTab && (
        <StatsModal tab={openTab} state={state} rangeLabel={rangeLabel} onClose={() => setOpenTab(null)} />
      )}
    </div>
  );
}

/** Which column a table is sorted by, and in which direction.
 *
 * The zero-click view is the one the table exists for: the stats tables start
 * on their time column newest-first ("what moved recently"), the analytics
 * tables on their count column ("what carried the traffic"). Text columns are
 * the exception — clicking one lands on A→Z, not Z→A. Pass them in `textKeys`
 * so the first click on a name column reads the way a reader expects.
 */
function useSortState<K extends string>(
  initialKey: K,
  options?: { textKeys?: readonly K[]; initialDir?: SortState<K>['dir'] }
): [SortState<K>, (key: K) => void] {
  const textKeys = options?.textKeys ?? [];
  const firstDir = (key: K): SortState<K>['dir'] =>
    textKeys.includes(key) ? 'asc' : 'desc';
  const [sort, setSort] = useState<SortState<K>>({
    key: initialKey,
    dir: options?.initialDir ?? firstDir(initialKey),
  });
  const toggle = (key: K) =>
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: firstDir(key) }
    );
  return [sort, toggle];
}

/** The label + arrow shared by every sortable header, so a plain <th> and a
 * <TableHead> read the same. */
function SortHeaderLabel<K extends string>({
  label,
  column,
  sort,
  onSort,
  nowrap = false,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  /** Keep the label and its arrow on one line. The plain analytics tables use
   * this because a wrapped label puts the arrow on its own line under the
   * text; the bordered tables wrap instead, so their five columns still fit a
   * phone. */
  nowrap?: boolean;
}) {
  const active = sort.key === column;
  const Icon = active ? (sort.dir === 'desc' ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      title={
        active
          ? `Sorted by ${label.toLowerCase()} — ${sort.dir === 'desc' ? 'descending' : 'ascending'}, click to reverse`
          : `Sort by ${label.toLowerCase()}`
      }
      className={`inline-flex items-center gap-1 rounded-sm text-left transition-colors hover:text-foreground ${
        nowrap ? 'whitespace-nowrap ' : ''
      }${active ? 'text-foreground' : ''}`}
    >
      {label}
      <Icon size={12} className={active ? 'shrink-0' : 'shrink-0 opacity-40'} />
    </button>
  );
}

function ariaSortFor<K extends string>(column: K, sort: SortState<K>): 'ascending' | 'descending' | 'none' {
  if (sort.key !== column) return 'none';
  return sort.dir === 'desc' ? 'descending' : 'ascending';
}

/** Table header that sorts its column on click and flips on a second click. */
function SortableHead<K extends string>({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  className?: string;
}) {
  return (
    <TableHead className={className} aria-sort={ariaSortFor(column, sort)}>
      <SortHeaderLabel label={label} column={column} sort={sort} onSort={onSort} />
    </TableHead>
  );
}

/** Same behaviour as SortableHead for the plain <table>s in the analytics
 * panel, which are not built on the shadcn Table component. */
function SortableTh<K extends string>({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  className?: string;
}) {
  return (
    <th className={className} aria-sort={ariaSortFor(column, sort)}>
      <SortHeaderLabel label={label} column={column} sort={sort} onSort={onSort} nowrap />
    </th>
  );
}

function StatsModal({
  tab,
  state,
  rangeLabel,
  onClose,
}: {
  tab: StatsTab;
  state: Extract<AdminResourceStatsResult, { configured: true }>;
  rangeLabel: string;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tabMeta = STATS_TABS.find((t) => t.key === tab)!;
  const Icon = tabMeta.icon;
  const toneStyles = ADMIN_TONE_STYLES[tabMeta.tone];

  const [ratingSort, sortRatings] = useSortState<'file' | 'average' | 'count' | 'last'>('last');
  const [commentSort, sortComments] = useSortState<'file' | 'submitted'>('submitted');
  const [viewSort, sortViews] = useSortState<'file' | 'views' | 'allTime' | 'last'>('last');
  const [timeSort, sortTime] = useSortState<'file' | 'total' | 'sessions' | 'avg' | 'last'>('total', {
    textKeys: ['file'],
  });
  const [shareSort, sortShares] = useSortState<'file' | 'shares' | 'last'>('last');

  const q = search.trim().toLowerCase();

  const ratingRows = useMemo(() => {
    const filtered = q
      ? state.ratings.filter(
          (r) => r.fileName.toLowerCase().includes(q) || r.classLabel.toLowerCase().includes(q),
        )
      : state.ratings;
    return sortRows(filtered, ratingSort, {
      file: (r) => r.fileName,
      average: (r) => r.average,
      count: (r) => r.count,
      last: (r) => timeValue(r.lastRatedAt),
    });
  }, [state.ratings, q, ratingSort]);

  const commentRows = useMemo(() => {
    const filtered = q
      ? state.comments.filter(
          (c) =>
            c.fileName.toLowerCase().includes(q) ||
            c.classLabel.toLowerCase().includes(q) ||
            c.body.toLowerCase().includes(q),
        )
      : state.comments;
    return sortRows(filtered, commentSort, {
      file: (c) => c.fileName,
      submitted: (c) => timeValue(c.createdAt),
    });
  }, [state.comments, q, commentSort]);

  const viewRows = useMemo(() => {
    const filtered = q
      ? state.views.filter(
          (v) => v.fileName.toLowerCase().includes(q) || v.classLabel.toLowerCase().includes(q),
        )
      : state.views;
    return sortRows(filtered, viewSort, {
      file: (v) => v.fileName,
      views: (v) => v.viewCount,
      allTime: (v) => v.allTimeViewCount,
      last: (v) => timeValue(v.lastViewedAt, v.lastViewedOn),
    });
  }, [state.views, q, viewSort]);

  const timeRows = useMemo(() => {
    const filtered = q
      ? state.time.filter(
          (t) => t.fileName.toLowerCase().includes(q) || t.classLabel.toLowerCase().includes(q),
        )
      : state.time;
    return sortRows(filtered, timeSort, {
      file: (t) => t.fileName,
      total: (t) => t.activeMs,
      sessions: (t) => t.sessions,
      avg: (t) => t.avgActiveMs,
      last: (t) => timeValue(t.lastActiveAt, t.lastActiveOn),
    });
  }, [state.time, q, timeSort]);

  const shareRows = useMemo(() => {
    const filtered = q
      ? state.shares.filter(
          (s) => s.fileName.toLowerCase().includes(q) || s.classLabel.toLowerCase().includes(q),
        )
      : state.shares;
    return sortRows(filtered, shareSort, {
      file: (s) => s.fileName,
      shares: (s) => s.shareCount,
      last: (s) => timeValue(s.lastSharedAt),
    });
  }, [state.shares, q, shareSort]);

  const activeCount =
    tab === 'ratings'
      ? ratingRows.length
      : tab === 'comments'
        ? commentRows.length
        : tab === 'views'
          ? viewRows.length
          : tab === 'time'
            ? timeRows.length
            : shareRows.length;

  const handleExport = () => {
    if (tab === 'ratings') {
      downloadCsv(
        'resource-ratings',
        ['File', 'Class', 'MD5', 'Average', 'Ratings', 'Last rated', 'Drive URL'],
        ratingRows.map((r) => [r.fileName, r.classLabel, r.md5Checksum ?? '', r.average.toFixed(2), r.count, r.lastRatedAt, r.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'comments') {
      downloadCsv(
        'resource-comments',
        ['File', 'Class', 'MD5', 'Comment', 'Submitted', 'Drive URL'],
        commentRows.map((c) => [c.fileName, c.classLabel, c.md5Checksum ?? '', c.body, c.createdAt, c.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'views') {
      downloadCsv(
        'resource-views',
        ['File', 'Class', 'MD5', 'Views', 'All time', 'Last viewed', 'Drive URL'],
        viewRows.map((v) => [v.fileName, v.classLabel, v.md5Checksum ?? '', v.viewCount, v.allTimeViewCount, v.lastViewedAt ?? v.lastViewedOn, v.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'time') {
      downloadCsv(
        'resource-reading-time',
        ['File', 'Class', 'MD5', 'Total time', 'Total ms', 'Sessions', 'Avg / session', 'Last active', 'Drive URL'],
        timeRows.map((t) => [t.fileName, t.classLabel, t.md5Checksum ?? '', formatDurationMs(t.activeMs), t.activeMs, t.sessions, formatDurationMs(t.avgActiveMs), t.lastActiveAt ?? t.lastActiveOn, t.driveUrl]),
        { rangeLabel },
      );
    } else {
      downloadCsv(
        'resource-shares',
        ['File', 'Class', 'MD5', 'Shares (all time)', 'Last shared', 'Drive URL'],
        shareRows.map((s) => [s.fileName, s.classLabel, s.md5Checksum ?? '', s.shareCount, s.lastSharedAt, s.driveUrl]),
        { rangeLabel: 'all time' },
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tabMeta.label}
      >
        {/* Clean modal header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/50 px-6 py-5">
          <div className="flex items-center gap-3">
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${toneStyles.iconBg}`}>
              <Icon size={20} />
            </span>
            <div>
              <h3 className="flex flex-wrap items-center gap-2 text-lg font-bold text-foreground">
                {tabMeta.label}
                <span className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${toneStyles.badge}`}>
                  {activeCount.toLocaleString()}
                </span>
              </h3>
              <p className="text-xs text-muted-foreground">Showing activity for {rangeLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-background/80 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search + Export toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-6 py-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'comments' ? 'Filter by file, class, or comment…' : 'Filter by file or class…'}
              className="h-9 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-indigo-500/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <ExportCsvButton onClick={handleExport} disabled={activeCount === 0} />
        </div>

        <div className="flex-1 overflow-auto p-6">
          {tab === 'ratings' && (
            ratingRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No ratings match “${search.trim()}”.` : `No ratings in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={ratingSort} onSort={sortRatings} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Average" column="average" sort={ratingSort} onSort={sortRatings} className="text-right" />
                      <SortableHead label="Ratings" column="count" sort={ratingSort} onSort={sortRatings} className="text-right" />
                      <SortableHead label="Last rated" column="last" sort={ratingSort} onSort={sortRatings} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ratingRows.map((r) => (
                      <TableRow key={r.fileId} className="hover:bg-amber-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={r.fileName}>{r.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{r.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={r.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={r.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--amber-ink)]">
                          {r.average.toFixed(1)} / 5
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums">{r.count}</TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground">{formatMomentLabel(r.lastRatedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'comments' && (
            commentRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No comments match “${search.trim()}”.` : `No comments in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={commentSort} onSort={sortComments} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <TableHead>Comment</TableHead>
                      <SortableHead label="Submitted" column="submitted" sort={commentSort} onSort={sortComments} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {commentRows.map((c) => (
                      <TableRow key={c.id} className="hover:bg-sky-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5 align-top">
                          <div className="truncate font-medium text-foreground" title={c.fileName}>{c.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{c.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5 align-top"><Md5CopyCell md5={c.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5 align-top">
                          <a href={c.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="max-w-sm whitespace-pre-wrap break-words py-2.5 text-sm">{c.body}</TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right align-top text-xs text-muted-foreground">{formatMomentLabel(c.createdAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'views' && (
            viewRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No views match “${search.trim()}”.` : `No views in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={viewSort} onSort={sortViews} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Views" column="views" sort={viewSort} onSort={sortViews} className="text-right" />
                      <SortableHead label="All time" column="allTime" sort={viewSort} onSort={sortViews} className="text-right" />
                      <SortableHead label="Last viewed" column="last" sort={viewSort} onSort={sortViews} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewRows.map((v) => (
                      <TableRow key={v.fileId} className="hover:bg-indigo-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={v.fileName}>{v.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{v.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={v.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={v.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-primary">
                          {v.viewCount.toLocaleString()}
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums text-muted-foreground">{v.allTimeViewCount.toLocaleString()}</TableCell>
                        <TableCell
                          className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground"
                          title={v.lastViewedAt ? `Exact view time (${SITE_TIMEZONE_LABEL})` : 'Day only — no timestamp recorded'}
                        >
                          {v.lastViewedAt ? formatMomentLabel(v.lastViewedAt) : `${formatDayLabel(v.lastViewedOn)} (day)`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'time' && (
            timeRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No reading time rows match “${search.trim()}”.` : `No reading time recorded in ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={timeSort} onSort={sortTime} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Total time" column="total" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Sessions" column="sessions" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Avg / session" column="avg" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Last active" column="last" sort={timeSort} onSort={sortTime} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {timeRows.map((t) => (
                      <TableRow key={t.fileId} className="hover:bg-teal-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={t.fileName}>{t.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{t.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={t.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={t.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--teal-ink)]">
                          {formatDurationMs(t.activeMs)}
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums">{t.sessions.toLocaleString()}</TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                          {formatDurationMs(t.avgActiveMs)}
                        </TableCell>
                        <TableCell
                          className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground"
                          title={t.lastActiveAt ? `Exact active time (${SITE_TIMEZONE_LABEL})` : 'Day only — no timestamp recorded'}
                        >
                          {t.lastActiveAt ? formatMomentLabel(t.lastActiveAt) : `${formatDayLabel(t.lastActiveOn)} (day)`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'shares' && (
            shareRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No shares match “${search.trim()}”.` : `No shares in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={shareSort} onSort={sortShares} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Shares (all time)" column="shares" sort={shareSort} onSort={sortShares} className="text-right" />
                      <SortableHead label="Last shared" column="last" sort={shareSort} onSort={sortShares} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shareRows.map((s) => (
                      <TableRow key={s.fileId} className="hover:bg-violet-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={s.fileName}>{s.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{s.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={s.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={s.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--purple-ink)]">
                          {s.shareCount.toLocaleString()}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground">{formatMomentLabel(s.lastSharedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}

const CONTRIBUTION_STATUS_META: Record<ContributionStatus, { label: string; className: string; rowBorder: string }> = {
  pending: {
    label: 'Pending',
    className: 'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300',
    rowBorder: 'border-amber-500/20',
  },
  approved: {
    label: 'Approved',
    className: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
    rowBorder: 'border-emerald-500/20',
  },
  rejected: {
    label: 'Rejected',
    className: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
    rowBorder: 'border-rose-500/20',
  },
};

function ContributedResourcesCard() {
  const [state, setState] = useState<AdminContributionsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContributionStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminContributions({ data: {} });
      setState(data);
    } catch {
      setError('Could not load contributions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function setStatus(row: AdminContributionRow, status: ContributionStatus) {
    setUpdatingId(row.id);
    try {
      const res = await updateContributionStatus({ data: { id: row.id, status } });
      if (res.ok) {
        setState((prev) =>
          prev && prev.configured
            ? { ...prev, contributions: prev.contributions.map((c) => (c.id === row.id ? { ...c, status } : c)) }
            : prev,
        );
      } else {
        setError(res.reason);
      }
    } catch {
      setError('Could not update this contribution. Try again.');
    } finally {
      setUpdatingId(null);
    }
  }

  const rows = state?.configured ? state.contributions : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.fileName.toLowerCase().includes(q) ||
      r.classLabel.toLowerCase().includes(q) ||
      r.subject.toLowerCase().includes(q) ||
      (r.contributorAlias ?? '').toLowerCase().includes(q)
    );
  });
  const counts = {
    all: rows.length,
    pending: rows.filter((r) => r.status === 'pending').length,
    approved: rows.filter((r) => r.status === 'approved').length,
    rejected: rows.filter((r) => r.status === 'rejected').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      setExpandedId(visibleRows[nextIdx]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="rose" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
                  active
                    ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:border-rose-400/40 dark:bg-rose-400/15 dark:text-rose-300'
                    : 'border-border/70 bg-muted/35 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : CONTRIBUTION_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-contributions',
                ['File', 'Class', 'Subject', 'Status', 'From', 'Contact', 'Link', 'Submitted'],
                visibleRows.map((r) => [
                  r.fileName,
                  r.classLabel,
                  r.subject,
                  r.status,
                  r.contributorAlias ?? '',
                  r.contactMethod,
                  r.driveFileLink ?? r.sharedDriveLink ?? '',
                  r.createdAt,
                ]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-2xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh contributions"
            aria-label="Refresh contributions"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Contributed resources">
            <AdminInfoNote lead="Every submission from the public /contribute form.">
              Open a row to review the file or link it points at, then approve or reject it; the tab counts update straight away.
            </AdminInfoNote>
            <AdminInfoNote lead="Approving does not publish it.">
              The file still has to be folded into the real resource folders via Manage resources, and the workflow re-run, before students can find it.
            </AdminInfoNote>
            <AdminInfoNote lead="Rejecting keeps the row.">
              Nothing is deleted, so a submission that is only the wrong format can be revisited instead of lost.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by file, class, subject, or author… (/)"
            className="h-10 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-rose-500/50 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear filter"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-2xl border border-border/80 bg-muted/30 p-4">
          <p className="text-sm font-medium text-foreground">{state.reason}</p>
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {q ? `No contributions match “${search.trim()}”.` : `No contributions ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const badge = CONTRIBUTION_STATUS_META[row.status];
            const expanded = expandedId === row.id;
            return (
              <div
                key={row.id}
                className={`overflow-hidden rounded-2xl border bg-background/70 transition-all hover:shadow-xs ${badge.rowBorder}`}
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/30"
                  onClick={() => setExpandedId(expanded ? null : row.id)}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.rose.iconBg}`}>
                    {row.submissionType === 'upload' ? <UploadCloud size={17} /> : <Link2 size={17} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground sm:text-[15px]" title={row.fileName}>
                      {row.fileName}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {row.classLabel} · {row.subject} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.className}`}>
                    {badge.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border/60 bg-muted/20 px-5 py-4 text-sm">
                    {row.description && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Description</span>
                        {row.description}
                      </p>
                    )}
                    {row.contributorAlias && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">From</span>
                        {row.contributorAlias}
                      </p>
                    )}
                    <p className="text-foreground/90">
                      <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contact</span>
                      {row.contactMethod}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-foreground/90">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">File</span>
                      {row.driveFileLink ? (
                        <a href={row.driveFileLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                          Uploaded file <ExternalLink size={13} />
                        </a>
                      ) : row.sharedDriveLink ? (
                        <a href={row.sharedDriveLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                          {row.sharedDriveLink} <ExternalLink size={13} />
                        </a>
                      ) : (
                        '—'
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <Button
                        size="sm"
                        className="rounded-2xl"
                        variant={row.status === 'approved' ? 'secondary' : 'default'}
                        disabled={updatingId === row.id}
                        onClick={() => void setStatus(row, 'approved')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        className="rounded-2xl"
                        variant={row.status === 'rejected' ? 'secondary' : 'outline'}
                        disabled={updatingId === row.id}
                        onClick={() => void setStatus(row, 'rejected')}
                      >
                        Reject
                      </Button>
                      {row.status !== 'pending' && (
                        <Button
                          size="sm"
                          className="rounded-2xl"
                          variant="ghost"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'pending')}
                        >
                          Reset to pending
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}

const CONTACT_MESSAGE_STATUS_META: Record<ContactMessageStatus, { label: string; className: string; rowBorder: string }> = {
  unread: {
    label: 'Unread',
    className: 'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300',
    rowBorder: 'border-sky-500/25',
  },
  read: {
    label: 'Read',
    className: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
    rowBorder: 'border-border/80',
  },
  archived: {
    label: 'Archived',
    className: 'border-border bg-muted/70 text-muted-foreground',
    rowBorder: 'border-border/70',
  },
};

function ContactMessagesCard() {
  const [state, setState] = useState<AdminContactMessagesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContactMessageStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminContactMessages({ data: {} });
      setState(data);
    } catch {
      setError('Could not load messages.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function setStatus(row: AdminContactMessageRow, status: ContactMessageStatus) {
    setUpdatingId(row.id);
    try {
      const res = await updateContactMessageStatus({ data: { id: row.id, status } });
      if (res.ok) {
        setState((prev) =>
          prev && prev.configured
            ? { ...prev, messages: prev.messages.map((m) => (m.id === row.id ? { ...m, status } : m)) }
            : prev,
        );
      } else {
        setError(res.reason);
      }
    } catch {
      setError('Could not update this message. Try again.');
    } finally {
      setUpdatingId(null);
    }
  }

  async function openRow(row: AdminContactMessageRow) {
    const expanding = expandedId !== row.id;
    setExpandedId(expanding ? row.id : null);
    if (expanding && row.status === 'unread') void setStatus(row, 'read');
  }

  const rows = state?.configured ? state.messages : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.subject.toLowerCase().includes(q) ||
      r.name.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q) ||
      r.message.toLowerCase().includes(q)
    );
  });
  const counts = {
    all: rows.length,
    unread: rows.filter((r) => r.status === 'unread').length,
    read: rows.filter((r) => r.status === 'read').length,
    archived: rows.filter((r) => r.status === 'archived').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      void openRow(visibleRows[nextIdx]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="sky" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(['all', 'unread', 'read', 'archived'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
                  active
                    ? 'border-sky-500/40 bg-sky-500/12 text-sky-700 dark:border-sky-400/40 dark:bg-sky-400/15 dark:text-sky-300'
                    : 'border-border/70 bg-muted/35 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : CONTACT_MESSAGE_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-contact-messages',
                ['Subject', 'Name', 'Email', 'Social', 'Status', 'Message', 'Received'],
                visibleRows.map((m) => [m.subject, m.name, m.email, m.socialHandle ?? '', m.status, m.message, m.createdAt]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-2xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh messages"
            aria-label="Refresh messages"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Contact messages">
            <AdminInfoNote lead="Every message sent through the footer's “Send us a message” popup.">
              The tabs split them by unread, read and archived, and the counts move as you work through the list.
            </AdminInfoNote>
            <AdminInfoNote lead="Opening a message marks it read.">
              Archiving keeps it out of the unread queue without deleting it, so a follow-up can always be found again.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject, name, email, or message… (/)"
            className="h-10 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-sky-500/50 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-2xl border border-border/80 bg-muted/30 p-4">
          <p className="text-sm font-medium text-foreground">{state.reason}</p>
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {q ? `No messages match “${search.trim()}”.` : `No messages ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const badge = CONTACT_MESSAGE_STATUS_META[row.status];
            const expanded = expandedId === row.id;
            return (
              <div
                key={row.id}
                className={`overflow-hidden rounded-2xl border bg-background/70 transition-all hover:shadow-xs ${badge.rowBorder}`}
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/30"
                  onClick={() => void openRow(row)}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.sky.iconBg}`}>
                    <Mail size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground sm:text-[15px]" title={row.subject}>
                      {row.subject}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {row.name} · {row.email} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.className}`}>
                    {badge.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border/60 bg-muted/20 px-5 py-4 text-sm">
                    <p className="whitespace-pre-wrap leading-relaxed text-foreground/95">{row.message}</p>
                    {row.socialHandle && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Discord/Reddit</span>
                        {row.socialHandle}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Reply to</span>
                      <a href={`mailto:${row.email}`} className="font-medium text-sky-600 hover:underline dark:text-sky-400">
                        {row.email}
                      </a>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      {row.status !== 'archived' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-2xl"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'archived')}
                        >
                          Archive
                        </Button>
                      )}
                      {row.status !== 'unread' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="rounded-2xl"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'unread')}
                        >
                          Mark as unread
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}

const RESOURCE_ISSUE_STATUS_META: Record<
  ResourceIssueStatus,
  { label: string; badge: string }
> = {
  open: {
    label: 'Open',
    badge: 'border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] text-[var(--amber-ink)]',
  },
  reviewing: {
    label: 'Reviewing',
    badge: 'border-primary/35 bg-[var(--blue-soft)] text-primary',
  },
  resolved: {
    label: 'Resolved',
    badge: 'border-[var(--green-ink)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]',
  },
  dismissed: {
    label: 'Dismissed',
    badge: 'border-border bg-muted text-muted-foreground',
  },
};

function ResourceIssuesCard({ onOpenCountChange }: { onOpenCountChange: (count: number) => void }) {
  const [state, setState] = useState<AdminResourceIssuesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResourceIssueStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await listAdminResourceIssues({ data: { status: 'all' } });
      setState(res);
      if (res.configured) onOpenCountChange(res.openCount);
    } catch {
      setError('Could not load student issue reports.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setStatus(row: ResourceIssueRow, nextStatus: ResourceIssueStatus) {
    setUpdatingId(row.id);
    try {
      await updateAdminResourceIssueStatus({ data: { id: row.id, status: nextStatus } });
      setState((prev) => {
        if (!prev || !prev.configured) return prev;
        const rows = prev.rows.map((r) => (r.id === row.id ? { ...r, status: nextStatus } : r));
        const openCount = rows.filter((r) => r.status === 'open').length;
        onOpenCountChange(openCount);
        return { ...prev, rows, openCount };
      });
    } catch {
      setError('Could not update issue status.');
    } finally {
      setUpdatingId(null);
    }
  }

  const rows = state?.configured ? state.rows : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.fileName.toLowerCase().includes(q) ||
      r.fileId.toLowerCase().includes(q) ||
      r.details.toLowerCase().includes(q) ||
      (r.classLabel ?? '').toLowerCase().includes(q) ||
      RESOURCE_ISSUE_TYPE_LABELS[r.issueType].toLowerCase().includes(q)
    );
  });

  const counts = {
    all: rows.length,
    open: rows.filter((r) => r.status === 'open').length,
    reviewing: rows.filter((r) => r.status === 'reviewing').length,
    resolved: rows.filter((r) => r.status === 'resolved').length,
    dismissed: rows.filter((r) => r.status === 'dismissed').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      setExpandedId(visibleRows[nextIdx]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="amber" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'open', 'reviewing', 'resolved', 'dismissed'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                  active
                    ? 'border-[var(--amber-ink)]/40 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                    : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : RESOURCE_ISSUE_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-issue-reports',
                ['ID', 'File Name', 'File ID', 'Class', 'Type', 'Status', 'Details', 'Reporter', 'Reported At'],
                visibleRows.map((r) => [
                  r.id,
                  r.fileName,
                  r.fileId,
                  r.classLabel ?? '',
                  RESOURCE_ISSUE_TYPE_LABELS[r.issueType],
                  r.status,
                  r.details,
                  r.reporterEmail ?? '',
                  r.createdAt,
                ]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh issue reports"
            aria-label="Refresh issue reports"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Student issue reports">
            <AdminInfoNote lead="Submitted inline from resource previews with the file ID pre-attached.">
              Use ↑ / ↓ arrow keys to step through reports and triage them as Reviewing, Resolved, or Dismissed.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by file, ID, type, or details… (/)"
            className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear filter"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-xl border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)]/50 p-4 text-sm text-foreground">
          {state.reason}
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {q ? `No reports match “${search.trim()}”.` : `No issue reports ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const expanded = expandedId === row.id;
            const meta = RESOURCE_ISSUE_STATUS_META[row.status];
            return (
              <div key={row.id} className="overflow-hidden rounded-2xl border border-border bg-background">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : row.id)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40"
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.amber.iconBg}`}>
                    <Flag size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{row.fileName}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {RESOURCE_ISSUE_TYPE_LABELS[row.issueType]}
                      {row.classLabel ? ` · ${row.classLabel}` : ''} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badge}`}>
                    {meta.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border bg-muted/20 px-5 py-4 text-sm">
                    <p className="whitespace-pre-wrap leading-relaxed text-foreground">{row.details}</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
                      <span>
                        <strong className="text-foreground">File ID:</strong>{' '}
                        <span className="font-mono">{row.fileId}</span>
                      </span>
                      {row.reporterEmail && (
                        <span>
                          <strong className="text-foreground">Reporter:</strong> {row.reporterEmail}
                        </span>
                      )}
                      {row.pageUrl && (
                        <a href={row.pageUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                          Open resource <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(['reviewing', 'resolved', 'dismissed', 'open'] as const)
                        .filter((s) => s !== row.status)
                        .map((next) => (
                          <Button
                            key={next}
                            size="sm"
                            variant={next === 'resolved' ? 'default' : 'outline'}
                            className="rounded-xl"
                            disabled={updatingId === row.id}
                            onClick={() => void setStatus(row, next)}
                          >
                            {next === 'open' ? 'Reopen' : `Mark ${RESOURCE_ISSUE_STATUS_META[next].label}`}
                          </Button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}
