import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { WifiOff, X } from "lucide-react";

import { Header, Footer, ContactMessageDialog } from "@/components/lambda-prep/shell";
import { TimetableAnnouncementModal } from "@/components/lambda-prep/timetable-announcement-modal";
import { NewYear2027Popup } from "@/components/lambda-prep/new-year-popup";
import { PdfCardHoverPreview } from "@/components/lambda-prep/pdf-card-hover-preview";
import { CardSpotlightLayer } from "@/components/lambda-prep/card-spotlight-layer";
import { SmartTooltipLayer } from "@/components/lambda-prep/smart-tooltip-layer";
import { DynamicIsland } from "@/components/lambda-prep/dynamic-island";
import { EasterEggQuotePopup } from "@/components/lambda-prep/easter-egg-quote";
import { QuotaLimitMonitor } from "@/components/lambda-prep/quota-limit-popup";
import { RouteLoadingOverlay } from "@/components/lambda-prep/route-loading-overlay";
import { DoxxmarksLink } from "@/components/lambda-prep/doxxmarks-link";
import { SITE_URL, OG_IMAGE } from "@/lib/lambda-prep";
import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { I18nProvider, useI18n, useOptionalI18n } from "../lib/i18n";
import { captureCampaignTouch } from "../lib/campaign-tracking";
import { trackEngagementRoute } from "../lib/engagement-tracker";
import { resolveBeaconToken } from "../lib/cf-beacon";
import { ThemeProvider, themeBootstrapScript } from "../lib/theme";
import {
  installGlobalErrorConsoleLogger,
  logDevBootBanner,
  logDevEvent,
  logSilentError,
  registerDevStatusHelper,
} from "../lib/dev-console";
import {
  OFFLINE_PDF_TTL_MS,
  getOfflineStorageUsedBytes,
  listOfflinePdfs,
  pruneExpiredOfflinePdfs,
  pruneExpiredRecentlyStudiedFullPdfs,
} from "../lib/offline-pdf-store";
import { PDF_CACHE_NAME, PDF_CHUNK_CACHE_TTL_MS } from "../lib/pdf-cache-api";
import { formatFileSize } from "../lib/format";

/** A torn-page book glyph for the 404 state — drawn by hand instead of
 * pulled from the icon set so the ripped corner reads clearly at this size. */
function TornBookIcon() {
  return (
    <svg
      width="88"
      height="88"
      viewBox="0 0 88 88"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="notfound-icon"
    >
      <path
        d="M44 16c-7-5-18-7-28-5v54c10-2 21 0 28 5"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M44 16c7-5 18-7 28-5v54c-10-2-21 0-28 5"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M44 16v54" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      <path
        d="M58 30l5 3-6 2 6 3-7 2 6 4-9 1"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.55"
      />
      <path
        d="M66 48l9-3-6 8 8-1-11 10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="notfound-icon-tear"
      />
    </svg>
  );
}

const NOTFOUND_MESSAGE_KEYS: readonly string[] = [
  'notfound.text',
  'notfound.text2',
  'notfound.text3',
  'notfound.text4',
  'notfound.text5',
  'notfound.text6',
  'notfound.text7',
  'notfound.text8',
  'notfound.text9',
  'notfound.text10',
  'notfound.text11',
  'notfound.text12',
];

function NotFoundComponent() {
  const { t } = useOptionalI18n();
  const [contactOpen, setContactOpen] = useState(false);
  // Chosen deterministically from the pathname rather than via Math.random():
  // the 404 page is server-rendered *and* hydrated on the client, and a fresh
  // random pick on each render made the two texts disagree, which React
  // reported as a hydration mismatch and repaired by re-rendering the tree.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [messageKey] = useState<string>(() => {
    let hash = 0;
    for (let i = 0; i < pathname.length; i += 1) hash = (hash * 31 + pathname.charCodeAt(i)) | 0;
    const index = Math.abs(hash) % NOTFOUND_MESSAGE_KEYS.length;
    return NOTFOUND_MESSAGE_KEYS[index] ?? 'notfound.text';
  });

  // notFoundComponent renders outside the normal route `head()` pipeline, so
  // this page's own title/robots meta are set directly here instead — a
  // distinct, non-indexable title rather than inheriting the root default.
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Lambda Prep | Page not found';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, follow';
    document.head.appendChild(meta);
    return () => {
      document.title = previousTitle;
      meta.remove();
    };
  }, []);

  return (
    // A landmark, not a bare div: this view replaces the route component, so
    // without <main> here the 404 has no main region at all.
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <TornBookIcon />
        <h1 className="mt-4 text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t('notfound.title')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(messageKey)}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            to="/resources"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t('notfound.exploreResources')}
          </Link>
          <DoxxmarksLink
            entry="lp"
            board="ICSE"
            className="doxxmarks-btn inline-flex items-center justify-center rounded-md border px-4 py-2 text-sm font-medium transition-colors"
          >
            {t('notfound.openDoxxmarks')}
          </DoxxmarksLink>
        </div>
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setContactOpen(true)}
            className="inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground hover:bg-accent"
          >
            {t('notfound.sendMessage')}
          </button>
        </div>
      </div>
      <ContactMessageDialog open={contactOpen} onOpenChange={setContactOpen} />
    </main>
  );
}

const STALE_CHUNK_RELOAD_KEY = "lp:chunk-reload-once";

function isStaleChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  return /dynamically imported module|Failed to fetch dynamically imported|Importing a module script failed|ChunkLoadError|Unable to preload CSS/i.test(msg);
}

function tryReloadOnceForStaleChunk(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.getItem(STALE_CHUNK_RELOAD_KEY) === "1") return false;
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, "1");
    window.location.reload();
    return true;
  } catch (err) {
    logSilentError("storage", "Could not access sessionStorage for stale-chunk reload", err);
    return false;
  }
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const { t } = useOptionalI18n();
  const staleChunk = isStaleChunkError(error);
  useEffect(() => {
    if (staleChunk && tryReloadOnceForStaleChunk()) {
      return;
    }
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error, staleChunk]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {t('error.title')}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t('error.text')}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t('error.tryAgain')}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {t('error.goHome')}
          </a>
        </div>
      </div>
    </main>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Lambda Prep" },
      { name: "description", content: "Curated ICSE and ISC resources for clearer understanding." },
      { name: "author", content: "Lambda Education Pvt. Ltd." },
      { property: "og:title", content: "Lambda Prep" },
      { property: "og:description", content: "Curated ICSE and ISC resources for clearer understanding." },
      { property: "og:type", content: "website" },
      { property: "og:url", content: SITE_URL },
      { property: "og:image", content: OG_IMAGE },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "Lambda Prep — ICSE and ISC resources for Classes 9 to 12" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Lambda Prep" },
      { name: "twitter:description", content: "Curated ICSE and ISC resources for clearer understanding." },
      { name: "twitter:image", content: OG_IMAGE },
      { name: "twitter:image:alt", content: "Lambda Prep — ICSE and ISC resources for Classes 9 to 12" },
      { name: "theme-color", content: "#2563eb" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "LambdaPrep" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "sitemap", type: "application/xml", href: "/sitemap.xml" },
      // Preconnect to the font host before the stylesheet request below so the
      // DNS/TLS handshake overlaps with other critical-path work instead of
      // adding latency once the browser reaches this link.
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;450;500;550;600;650;700&family=Manrope:wght@400;500;600;650;700;750;800&family=Nunito:wght@500;600;700&family=Kaushan+Script&display=swap" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

const WEBSITE_JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Lambda Prep",
  url: SITE_URL,
  description: "Curated ICSE and ISC resources for clearer understanding.",
  publisher: {
    "@type": "Organization",
    name: "Lambda Education Pvt. Ltd.",
  },
});

/**
 * Cloudflare Web Analytics site tag for this deployment.
 *
 * A development build renders nothing, so local sessions never touch the real
 * numbers. A production build always reports: `VITE_CF_BEACON_TOKEN` overrides
 * the tag and `off` disables it, but a *missing* variable falls back to the
 * public production tag instead of silently shipping no beacon — that silence
 * is what froze the panel's traffic for two days (see cf-beacon.ts).
 */
const CF_BEACON_TOKEN = resolveBeaconToken({
  isDev: readBuildEnv("DEV") === true,
  override: readBuildEnv("VITE_CF_BEACON_TOKEN"),
});

function readBuildEnv(key: string): string | boolean | undefined {
  // import.meta.env is replaced wholesale at build time, so this lookup is
  // static in the bundle; the cast just keeps TypeScript happy either way.
  const env = (import.meta as unknown as {
    env?: Record<string, string | boolean | undefined>;
  }).env;
  return env?.[key];
}

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: WEBSITE_JSON_LD }}
        />
        {/* Applies the stored/system theme class before first paint to prevent a light->dark flash. */}
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
        {CF_BEACON_TOKEN && (
          /* Cloudflare Web Analytics (RUM) beacon. Keep this hand-installed:
             Cloudflare Pages only auto-injects a beacon for the Pages
             project's own hostname, and this app is also served from hosts
             Cloudflare does not instrument (Eazo production and preview
             aliases), which is where real visitors are. The beacon POST is
             validated server-side against the token — an unknown or deleted
             site tag fails the request outright — and the RUM rows are
             filtered by request hostname in admin-server.ts, which is why one
             token covers every host. Both static.cloudflareinsights.com
             (script) and cloudflareinsights.com (beacon POST) are allowlisted
             in the CSP in src/server.ts. */
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
          ></script>
        )}
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Keyboard users land here first. The link is visually hidden until focused,
 * and every route renders its content inside #main-content, so one Tab
 * jumps past the header and nav.
 */
function SkipToContent() {
  const { t } = useI18n();
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {t('nav.skipToContent')}
    </a>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [isOnline, setIsOnline] = useState(true);
  const [offlineToastVisible, setOfflineToastVisible] = useState(false);

  // Recover seamlessly once per session if a deploy replaced hashed JS/CSS chunks.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const uninstallErrorLogger = installGlobalErrorConsoleLogger();
    const onPreloadError = (event: Event) => {
      logSilentError("router", "Vite preload error; attempting single reload", event);
      event.preventDefault();
      tryReloadOnceForStaleChunk();
    };
    window.addEventListener("vite:preloadError", onPreloadError);
    return () => {
      uninstallErrorLogger();
      window.removeEventListener("vite:preloadError", onPreloadError);
    };
  }, []);

  // Boot DevTools diagnostics banner + live `__lambdaStatus()` inspector.
  useEffect(() => {
    if (typeof window === "undefined") return;
    logDevBootBanner({
      route: window.location.pathname,
      online: navigator.onLine,
      ttlDays: Math.round(OFFLINE_PDF_TTL_MS / (24 * 60 * 60 * 1000)),
    });
    registerDevStatusHelper(async () => {
      const saved = listOfflinePdfs();
      let chunkCacheEntries = 0;
      if ("caches" in window && window.caches) {
        try {
          const cache = await window.caches.open(PDF_CACHE_NAME);
          chunkCacheEntries = (await cache.keys()).length;
        } catch (err) {
          logSilentError("cache", "Failed reading PDF chunk cache entries", err);
          chunkCacheEntries = 0;
        }
      }
      const swActive =
        "serviceWorker" in navigator
          ? Boolean(navigator.serviceWorker.controller)
          : false;
      return {
        online: navigator.onLine,
        route: window.location.pathname,
        offlineCacheTtlDays: Math.round(OFFLINE_PDF_TTL_MS / (24 * 60 * 60 * 1000)),
        chunkCacheTtlDays: Math.round(PDF_CHUNK_CACHE_TTL_MS / (24 * 60 * 60 * 1000)),
        serviceWorkerActive: swActive,
        offlinePdfCount: saved.length,
        offlineBytes: getOfflineStorageUsedBytes(saved),
        chunkCacheEntries,
      };
    });
    void Promise.all([pruneExpiredOfflinePdfs(), pruneExpiredRecentlyStudiedFullPdfs()]).then(([pruned]) => {
      const saved = listOfflinePdfs();
      const used = formatFileSize(getOfflineStorageUsedBytes(saved)) ?? "0 B";
      const days = Math.round(OFFLINE_PDF_TTL_MS / (24 * 60 * 60 * 1000));
      if (pruned > 0) {
        logDevEvent("offline", `Pruned ${pruned} expired offline PDF${pruned === 1 ? "" : "s"}`, {
          detail: `${saved.length} active (${used}) · TTL ${days}d`,
          onceKey: "offline:init",
        });
      } else {
        logDevEvent("offline", "Offline store ready", {
          detail: `${saved.length} full PDFs (${used}) · TTL ${days}d`,
          onceKey: "offline:init",
        });
      }
    });
  }, []);

  // Register offline-first service worker (caches /offline & PDF.js assets).
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const isProdLike = window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (!isProdLike) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        logDevEvent("sw", "Service worker active", {
          detail: reg.active ? "controlling" : reg.installing ? "installing" : "registered",
          onceKey: "sw:init",
        });
      })
      .catch((err) => {
        logSilentError("sw", "Service worker registration failed", err);
      });
  }, []);

  // Always redirect to /offline and show a clear toast whenever there is no internet connection.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncConnectivity = () => {
      const online = navigator.onLine;
      setIsOnline(online);
      setOfflineToastVisible(!online);
      if (!online && pathname !== "/offline") {
        void router.navigate({ to: "/offline", replace: true });
      }
    };
    syncConnectivity();
    window.addEventListener("online", syncConnectivity);
    window.addEventListener("offline", syncConnectivity);
    return () => {
      window.removeEventListener("online", syncConnectivity);
      window.removeEventListener("offline", syncConnectivity);
    };
  }, [pathname, router]);

  // Records the utm tags on the landing URL once per session — the only
  // attribution available for Reddit/Discord/Gmail links, which send no
  // referrer and whose query strings Cloudflare's RUM dataset discards.
  useEffect(() => {
    captureCampaignTouch();
  }, []);

  // Site-wide engagement tracker (active time, scroll depth, bounce, actions).
  // Accumulates in memory and flushes once per route change/hide via sendBeacon.
  useEffect(() => {
    trackEngagementRoute(pathname);
    logDevEvent("router", `Navigated to ${pathname}`, {
      level: "info",
      detail: "shell persistent · content swapped",
    });
  }, [pathname]);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <SkipToContent />
          <Header />
          {/* The page surface. It is opaque and stacked above the docked
              footer, which is what hides the footer until the last screen —
              see .site-content / .site-footer-dock in styles.css. */}
          <div className="site-content">
            {/* Skipping to #main-content focuses this wrapper and lands the
                reader on the page's own <main>; tabIndex={-1} makes a non-form
                element an accepted focus target. */}
            <div id="main-content" tabIndex={-1} className="outline-none">
              <div key={pathname} className="lp-page-transition">
                {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
                <Outlet />
              </div>
            </div>
          </div>
          <Footer />
          <PdfCardHoverPreview />
          <CardSpotlightLayer />
          <SmartTooltipLayer />
          <EasterEggQuotePopup />
          <RouteLoadingOverlay />
          {!pathname.startsWith("/admin") && pathname !== "/offline" && <DynamicIsland />}
          {pathname !== "/offline" && isOnline && <TimetableAnnouncementModal />}
          {pathname !== "/offline" && isOnline && <NewYear2027Popup />}
          <QuotaLimitMonitor enabled={pathname !== "/offline" && isOnline} />
          {offlineToastVisible && (
            <div className="lp-offline-toast" role="status" aria-live="polite" data-testid="offline-toast">
              <span className="lp-offline-toast-icon" aria-hidden="true">
                <WifiOff size={15} />
              </span>
              <span className="lp-offline-toast-text">
                You&apos;re offline — continue studying your saved PDFs.
              </span>
              <button
                type="button"
                className="lp-offline-toast-close"
                onClick={() => setOfflineToastVisible(false)}
                aria-label="Dismiss offline notice"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
