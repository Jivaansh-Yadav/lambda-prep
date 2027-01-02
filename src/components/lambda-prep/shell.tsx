import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { Menu, X, Home, BookOpen, Bookmark, CalendarDays, ChevronDown, FileStack, HardDrive, MonitorPlay, Search, Sun, Moon, HeartHandshake, Mail, CheckCircle2, Loader2, ArrowUpRight, Clock, CornerDownLeft, ShieldCheck, Sparkles, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { BRAND_MARK } from '@/lib/brand';
import { classes } from '@/lib/lambda-prep';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { StreakBadge } from '@/components/lambda-prep/streak-badge';
import { triggerMotivationQuotePopup } from '@/components/lambda-prep/easter-egg-quote';
import { FooterDoodles } from '@/components/lambda-prep/footer-doodles';
import { HeaderDoodlePeek } from '@/components/lambda-prep/header-doodle-peek';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { submitContactMessage } from '@/lib/contact-server';
import { getOrCreateFlickyUserId, markHasStudentInboxActivity } from '@/lib/flicky-prompt-log';
import {
  clearRecentSearches,
  loadRecentSearches,
  RECENT_SEARCHES_EVENT,
  removeRecentSearch,
  saveRecentSearch,
} from '@/lib/recent-searches';
import { trackEngagementSearch } from '@/lib/engagement-tracker';
import {
  getUniqueBookmarkCount,
  hydrateStudyStorage,
  loadStudyLists,
  subscribeStudyStorage,
} from '@/lib/study-storage';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function Brand() {
  const clicksRef = useRef<number[]>([]);

  function handleClick(e: React.MouseEvent) {
    const now = Date.now();
    const recent = [...clicksRef.current.filter((t) => now - t < 1200), now];
    clicksRef.current = recent;
    if (recent.length >= 3) {
      e.preventDefault();
      clicksRef.current = [];
      triggerMotivationQuotePopup();
    }
  }

  return (
    <Link to="/" className="brand" aria-label="Lambda Prep home" onClick={handleClick}>
      <img src={BRAND_MARK} alt="" width={50} height={50} />
      <span>lambda<span className="brand-period">.</span></span>
    </Link>
  );
}
function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  // Shows only the *other* theme's icon — the one clicking will switch to.
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="theme-toggle"
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {isDark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function HeaderBookmarksButton({ onClick }: { onClick?: () => void } = {}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isActive = pathname === '/bookmarks';
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = () => setCount(getUniqueBookmarkCount(loadStudyLists()));
    sync();
    void hydrateStudyStorage().then(sync);
    return subscribeStudyStorage(sync);
  }, []);

  return (
    <Link
      to="/bookmarks"
      onClick={onClick}
      className={`header-bookmarks ${isActive ? 'is-active' : ''}`}
      aria-label={count > 0 ? `My bookmarks (${count})` : 'My bookmarks'}
      title={count > 0 ? `My bookmarks (${count})` : 'My bookmarks'}
    >
      <Bookmark size={16} fill={isActive || count > 0 ? 'currentColor' : 'none'} />
      {count > 0 && <span className="header-bookmarks-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </Link>
  );
}
/** Seed queries shown until the reader has recent searches of their own. */
const STARTER_TERMS = ['Sample papers', 'Previous year papers', 'Revision notes'] as const;

/**
 * Header search: a compact trigger plus the Ctrl/⌘+K shortcut, both opening
 * the same dialog. Submitting hands the term to the resource library through
 * `?q=` (and a same-route event, see resources.index.tsx) instead of building
 * a second, parallel search UI in the header.
 *
 * Layout: a centred card from 641px up, a bottom sheet below that. On a phone
 * the keyboard shrinks the *visual* viewport while the layout viewport stays
 * put, so a vertically centred box ends up wedged under the top edge with the
 * form clipped and nothing scrollable — hence the sheet anchoring (see
 * `.quick-search-dialog` in styles.css) and the sheet owning the scroll.
 */
function QuickSearch() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>([]);

  // Recent terms live in localStorage, so they are read after mount (there is
  // no storage during SSR) and re-read whenever another surface — the library
  // search bar uses the same key — writes to it.
  useEffect(() => {
    if (!open) return;
    const sync = () => setRecent(loadRecentSearches());
    sync();
    window.addEventListener(RECENT_SEARCHES_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(RECENT_SEARCHES_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [open]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (pathname === '/admin' || pathname.startsWith('/admin/')) return;
      const target = e.target as HTMLElement | null;
      const typing = target?.isContentEditable
        || target?.tagName === 'INPUT'
        || target?.tagName === 'TEXTAREA'
        || target?.tagName === 'SELECT';
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
        return;
      }
      // Bare "/" is the usual quick-search key, but must not steal a slash
      // the user is typing into a field or a contenteditable.
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen(true);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [pathname]);

  function runSearch(term: string) {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecent(saveRecentSearch(trimmed));
    trackEngagementSearch(trimmed);
    setOpen(false);
    setQuery('');
    if (pathname === '/resources') {
      window.dispatchEvent(new CustomEvent('lambda-prep:quick-search', { detail: trimmed }));
    }
    navigate({ to: '/resources', search: { q: trimmed } });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    runSearch(query);
  }

  return (
    <>
      <button
        type="button"
        className="header-search"
        aria-label={t('nav.searchTitle')}
        title={t('nav.searchTitle')}
        onClick={() => setOpen(true)}
      >
        <Search size={17} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="quick-search-dialog">
          <div className="quick-search-grab" aria-hidden="true" />
          <DialogHeader className="quick-search-head">
            <DialogTitle className="quick-search-title">
              {t('nav.search')}<span className="text-primary">.</span>
            </DialogTitle>
            <DialogDescription className="quick-search-hint">{t('nav.searchHint')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="quick-search-form">
            <label className="quick-search-field">
              <Search size={17} className="quick-search-field-icon" aria-hidden="true" />
              <input
                autoFocus
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                aria-label={t('nav.searchTitle')}
                placeholder={t('nav.searchPlaceholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="quick-search-clear"
                  aria-label={t('nav.clearQuery')}
                  onClick={() => setQuery('')}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </label>
            <Button type="submit" className="quick-search-submit" disabled={!query.trim()}>
              {t('nav.searchSubmit')}
              <CornerDownLeft size={14} aria-hidden="true" />
            </Button>
          </form>
          <div className="quick-search-body">
            {recent.length > 0 ? (
              <section className="quick-search-section">
                <div className="quick-search-section-head">
                  <h3>
                    <Clock size={12} aria-hidden="true" />
                    {t('nav.recentSearches')}
                  </h3>
                  <button
                    type="button"
                    className="quick-search-section-action"
                    onClick={() => setRecent(clearRecentSearches())}
                  >
                    {t('nav.clearRecent')}
                  </button>
                </div>
                <div className="quick-search-chips">
                  {recent.map((term) => (
                    <span key={term} className="quick-search-chip">
                      <button type="button" className="quick-search-chip-label" onClick={() => runSearch(term)}>
                        {term}
                      </button>
                      <button
                        type="button"
                        className="quick-search-chip-remove"
                        aria-label={`${t('nav.removeRecent')}: ${term}`}
                        onClick={() => setRecent(removeRecentSearch(term, recent))}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              </section>
            ) : (
              <section className="quick-search-section">
                <div className="quick-search-section-head">
                  <h3>
                    <Sparkles size={12} aria-hidden="true" />
                    {t('nav.trySearching')}
                  </h3>
                </div>
                <div className="quick-search-chips">
                  {STARTER_TERMS.map((term) => (
                    <span key={term} className="quick-search-chip">
                      <button
                        type="button"
                        className="quick-search-chip-label"
                        onClick={() => runSearch(term)}
                      >
                        {term}
                      </button>
                    </span>
                  ))}
                </div>
              </section>
            )}
            <section className="quick-search-section">
              <div className="quick-search-section-head">
                <h3>
                  <ArrowUpRight size={12} aria-hidden="true" />
                  {t('nav.jumpTo')}
                </h3>
              </div>
              <div className="quick-search-links">
                <Link to="/bookmarks" className="quick-search-link" onClick={() => setOpen(false)}>
                  <Bookmark size={15} aria-hidden="true" />
                  <span>My bookmarks</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/offline" className="quick-search-link" onClick={() => setOpen(false)}>
                  <HardDrive size={15} aria-hidden="true" />
                  <span>Offline library</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/resources" className="quick-search-link" onClick={() => setOpen(false)}>
                  <FileStack size={15} aria-hidden="true" />
                  <span>{t('nav.quickLibrary')}</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/resources/community" className="quick-search-link" onClick={() => setOpen(false)}>
                  <UsersRound size={15} aria-hidden="true" />
                  <span>{t('nav.quickCommunity')}</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/resources/cisce" className="quick-search-link" onClick={() => setOpen(false)}>
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>{t('nav.quickCisce')}</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/timetables" className="quick-search-link" onClick={() => setOpen(false)}>
                  <CalendarDays size={15} aria-hidden="true" />
                  <span>{t('nav.quickTimetables')}</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <Link to="/contribute" className="quick-search-link" onClick={() => setOpen(false)}>
                  <HeartHandshake size={15} aria-hidden="true" />
                  <span>Contribute a resource</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </Link>
                <DoxxmarksLink
                  entry="lp"
                  board="ICSE"
                  className="quick-search-link quick-search-link-doxxmarks"
                  onClick={() => setOpen(false)}
                >
                  <MonitorPlay size={15} aria-hidden="true" />
                  <span>{t('nav.quickDoxxmarks')}</span>
                  <ArrowUpRight size={12} className="quick-search-link-arrow" aria-hidden="true" />
                </DoxxmarksLink>
              </div>
            </section>
          </div>
          <div className="quick-search-foot">
            <span><kbd>/</kbd>{t('nav.searchFootOpen')}</span>
            <span><kbd>↵</kbd>{t('nav.searchFootSubmit')}</span>
            <span><kbd>esc</kbd>{t('nav.searchFootClose')}</span>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Header() {
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { t } = useI18n();
  const pathname = useRouterState({ select: s => s.location.pathname });
  const isHome = pathname === '/';
  const isClasses = pathname.startsWith('/classes');

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (navRef.current && navRef.current.contains(target)) return;
      // The Classes dropdown is portaled to <body>, so clicks inside it land
      // outside navRef — don't treat those as "outside" clicks.
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  // Escape closes the drawer. Without this the only ways out were clicking a
  // link or clicking elsewhere — keyboard users got stuck in the open menu.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      // Send focus back to the trigger so the next Tab continues from the
      // header instead of restarting at the top of the document.
      menuButtonRef.current?.focus();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  return <header className="site-header"><div className="container header-inner" ref={navRef}><Brand /><Link to="/contribute" onClick={() => setOpen(false)} className="header-contribute-link header-desktop-only" aria-label={t('footer.contribute')} title={t('footer.contribute')}><HeartHandshake size={15} /><span className="header-contribute-full">{t('footer.contribute')}</span><span className="header-contribute-compact">{t('header.contributeShort')}</span><span className="header-contribute-sheen" aria-hidden="true" /></Link><nav id="primary-nav" className={`quick-nav ${open ? 'is-open' : ''}`} aria-label="Main navigation">
    <Link to="/" onClick={() => setOpen(false)} className={`nav-link ${isHome ? 'nav-active' : ''}`}><Home size={16} />{t('nav.home')}</Link>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={`nav-link nav-link-trigger ${isClasses ? 'nav-active' : ''}`}><BookOpen size={16} />{t('nav.classes')}<ChevronDown size={14} className="nav-chevron" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="nav-dropdown-content">
        <DropdownMenuLabel className="nav-dropdown-label">ICSE</DropdownMenuLabel>
        <span className="nav-dropdown-row">
          {classes.filter(c => c.board === 'ICSE').map(c => <DropdownMenuItem key={c.slug} asChild>
            <Link to="/classes/$classId" params={{ classId: c.slug }} onClick={() => setOpen(false)}>{c.roman}</Link>
          </DropdownMenuItem>)}
        </span>
        <div className="nav-dropdown-separator" />
        <DropdownMenuLabel className="nav-dropdown-label">ISC</DropdownMenuLabel>
        <span className="nav-dropdown-row">
          {classes.filter(c => c.board === 'ISC').map(c => <DropdownMenuItem key={c.slug} asChild>
            <Link to="/classes/$classId" params={{ classId: c.slug }} onClick={() => setOpen(false)}>{c.roman}</Link>
          </DropdownMenuItem>)}
        </span>
        <div className="nav-dropdown-separator" />
        <DropdownMenuLabel className="nav-dropdown-label">{t('nav.timetables')}</DropdownMenuLabel>
        <div className="nav-dropdown-timetable-links">
          <DropdownMenuItem asChild>
            <Link to="/timetables/$examSlug" params={{ examSlug: 'icse-2027' }} onClick={() => setOpen(false)}>
              ICSE 2027
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/timetables/$examSlug" params={{ examSlug: 'isc-2027' }} onClick={() => setOpen(false)}>
              ISC 2027
            </Link>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
    <DoxxmarksLink entry="lp" board="ICSE" onClick={() => setOpen(false)} className="nav-link"><MonitorPlay size={16} />{t('nav.doxxmarks')}</DoxxmarksLink>
    <Link to="/resources" onClick={() => setOpen(false)} className="nav-link" activeProps={{ className: 'nav-link nav-active' }}><FileStack size={16} />{t('nav.resources')}</Link>
    <div className="nav-mobile-extras">
      <Link to="/contribute" onClick={() => setOpen(false)} className="header-contribute-link nav-mobile-contribute" aria-label={t('footer.contribute')} title={t('footer.contribute')}>
        <HeartHandshake size={15} />
        <span>{t('footer.contribute')}</span>
        <span className="header-contribute-sheen" aria-hidden="true" />
      </Link>
      <div className="nav-mobile-icon-row">
        <HeaderBookmarksButton onClick={() => setOpen(false)} />
        <ThemeToggle />
      </div>
    </div>
  </nav><div className="header-right-actions"><StreakBadge /><span className="header-desktop-only"><HeaderBookmarksButton /></span><QuickSearch /><span className="header-desktop-only"><ThemeToggle /></span></div><Button ref={menuButtonRef} variant="ghost" size="icon" className="mobile-menu" aria-label={open ? t('nav.close') : t('nav.open')} aria-expanded={open} aria-controls="primary-nav" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</Button></div>{!pathname.startsWith('/admin') && <HeaderDoodlePeek />}</header>;
}

export function Footer() {
  const { t } = useI18n();
  const [contactOpen, setContactOpen] = useState(false);
  const [statementCovered, setStatementCovered] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const statementRef = useRef<HTMLElement>(null);
  const pullStateRef = useRef<{
    dragging: boolean;
    pointerId: number;
    startY: number;
    baseOffset: number;
    lastY: number;
    lastT: number;
    velocityY: number;
    currentOffset: number;
  }>({
    dragging: false,
    pointerId: -1,
    startY: 0,
    baseOffset: 0,
    lastY: 0,
    lastT: 0,
    velocityY: 0,
    currentOffset: 0,
  });
  // Show the success banner and playing footer doodles on every route except `/admin`.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const showStatement = !isAdminRoute;

  // Reset cover state whenever leaving or returning to `/admin`.
  useEffect(() => {
    setStatementCovered(false);
    pullStateRef.current.dragging = false;
    pullStateRef.current.pointerId = -1;
    pullStateRef.current.currentOffset = 0;
    const contentEl = document.querySelector<HTMLElement>('.site-content');
    if (contentEl) {
      contentEl.style.removeProperty('transform');
      contentEl.classList.remove('is-elastic-dragging', 'is-elastic-snap', 'is-statement-covered');
    }
  }, [showStatement]);

  // The footer is docked to the viewport bottom instead of sitting in the
  // document flow, so its height never pushes, pads or re-measures the page.
  // The one thing it still owes the document is the scroll room it used to
  // occupy: that is what the spacer element below takes, and its height is
  // published here as --site-footer-h (see styles.css). A ResizeObserver
  // keeps the number honest when the statement band appears/disappears, the
  // viewport is resized, or the copy reflows.
  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty('--site-footer-h', `${Math.round(dock.getBoundingClientRect().height)}px`);
      const statementH = statementRef.current ? Math.round(statementRef.current.getBoundingClientRect().height) : 0;
      root.style.setProperty('--footer-statement-h', `${statementH}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(dock);
    window.addEventListener('orientationchange', publish);
    return () => {
      observer.disconnect();
      window.removeEventListener('orientationchange', publish);
      root.style.removeProperty('--site-footer-h');
      root.style.removeProperty('--footer-statement-h');
    };
  }, [showStatement]);

  // Drag-only curtain over `.footer-statement` (never transforms or shifts `.site-content`,
  // so pages never scroll out of bounds or leave blank/black space above).
  useEffect(() => {
    if (!showStatement) return;
    const contentEl = document.querySelector<HTMLElement>('.site-content');
    const statementEl = statementRef.current;
    if (!contentEl || !statementEl) return;

    const getStatementHeight = () => {
      const h = statementEl.getBoundingClientRect().height;
      return Math.max(80, Math.round(h));
    };

    const clampOffset = (y: number, maxCover: number) => Math.max(0, Math.min(maxCover, y));

    // Create the opaque page-matched curtain inside `.footer-statement` (strictly clipped).
    const curtain = document.createElement('div');
    curtain.className = 'footer-statement-curtain';
    curtain.setAttribute('aria-hidden', 'true');
    statementEl.appendChild(curtain);

    // Mount the drag-only handle along the lower border of `.site-content`.
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'site-content-elastic-handle';
    handle.setAttribute('aria-label', 'Drag down to cover or up to reveal closing statement');
    handle.setAttribute('aria-pressed', 'false');
    handle.innerHTML = '<span class="site-content-elastic-grip" aria-hidden="true"></span>';
    contentEl.appendChild(handle);

    const applyOffset = (y: number, animate: boolean) => {
      const maxCover = getStatementHeight();
      const clamped = clampOffset(y, maxCover);
      pullStateRef.current.currentOffset = clamped;
      curtain.classList.toggle('is-snap', animate);
      handle.classList.toggle('is-snap', animate);
      // Slide curtain strictly within [0, maxCover] over the banner (never outside).
      curtain.style.transform = `translate3d(0, ${(clamped - maxCover).toFixed(1)}px, 0)`;
      // Track handle gently along the curtain edge without touching `.site-content`.
      handle.style.transform = `translate3d(-50%, ${clamped.toFixed(1)}px, 0)`;
    };

    const setCoveredState = (covered: boolean, animate = true) => {
      const maxCover = getStatementHeight();
      const targetY = covered ? maxCover : 0;
      pullStateRef.current.dragging = false;
      pullStateRef.current.pointerId = -1;
      document.body.classList.remove('is-statement-dragging');
      handle.classList.remove('is-dragging');
      handle.setAttribute('aria-pressed', covered ? 'true' : 'false');
      applyOffset(targetY, animate);
      setStatementCovered(covered);
    };

    // Start cleanly tucked above the banner (fully revealed).
    applyOffset(0, false);

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const st = pullStateRef.current;
      st.dragging = true;
      st.pointerId = e.pointerId;
      st.startY = e.clientY;
      st.lastY = e.clientY;
      st.lastT = performance.now();
      st.velocityY = 0;
      st.baseOffset = st.currentOffset;
      try {
        handle.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      curtain.classList.remove('is-snap');
      handle.classList.remove('is-snap');
      handle.classList.add('is-dragging');
      document.body.classList.add('is-statement-dragging');
      e.preventDefault();
      e.stopPropagation();
    };

    const onPointerMove = (e: PointerEvent) => {
      const st = pullStateRef.current;
      if (!st.dragging || e.pointerId !== st.pointerId) return;
      const now = performance.now();
      const dt = now - st.lastT;
      if (dt > 0) {
        const instantV = (e.clientY - st.lastY) / Math.max(4, dt);
        if (Math.abs(e.clientY - st.lastY) > 0.4) {
          st.velocityY = st.velocityY * 0.35 + instantV * 0.65;
        } else if (dt > 80) {
          st.velocityY = 0;
        }
        st.lastY = e.clientY;
        st.lastT = now;
      }

      const rawDelta = e.clientY - st.startY;
      const maxCover = getStatementHeight();
      // Strictly clamped 1:1 tracking inside [0, maxCover] — zero overflow or rubber-band stretch.
      const nextY = clampOffset(st.baseOffset + rawDelta, maxCover);
      applyOffset(nextY, false);
    };

    const finishDrag = (e: PointerEvent) => {
      const st = pullStateRef.current;
      if (!st.dragging || e.pointerId !== st.pointerId) return;
      try {
        if (handle.hasPointerCapture(e.pointerId)) {
          handle.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      const rawDelta = e.clientY - st.startY;
      const velocityY = performance.now() - st.lastT > 110 ? 0 : st.velocityY;
      const maxCover = getStatementHeight();
      const coverThreshold = Math.min(64, Math.max(36, maxCover * 0.28));
      const revealThreshold = Math.min(50, Math.max(28, maxCover * 0.24));
      const wasCovered = st.baseOffset >= maxCover * 0.5;

      // Drag-only: simple clicks/taps never jump or scroll the page.
      if (Math.abs(rawDelta) < 12 && Math.abs(velocityY) < 0.28) {
        setCoveredState(wasCovered, true);
        return;
      }

      if (!wasCovered) {
        const pullDownToCover = rawDelta >= coverThreshold || (velocityY > 0.3 && rawDelta > 20);
        setCoveredState(pullDownToCover, true);
      } else {
        const pullUpToReveal = rawDelta <= -revealThreshold || (velocityY < -0.3 && rawDelta < -20);
        setCoveredState(!pullUpToReveal, true);
      }
    };

    const cancelActiveDrag = () => {
      const st = pullStateRef.current;
      if (!st.dragging) return;
      const maxCover = getStatementHeight();
      setCoveredState(st.baseOffset >= maxCover * 0.5, true);
    };

    const onScrollReset = () => {
      if (pullStateRef.current.dragging || pullStateRef.current.currentOffset <= 0) return;
      const docHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      const distFromBottom = docHeight - (window.scrollY + window.innerHeight);
      const threshold = Math.max(260, getStatementHeight() + 140);
      if (distFromBottom > threshold) {
        setCoveredState(false, true);
      }
    };

    const onResizeSync = () => {
      if (pullStateRef.current.dragging) return;
      const isCovered = handle.getAttribute('aria-pressed') === 'true';
      applyOffset(isCovered ? getStatementHeight() : 0, false);
    };

    handle.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', cancelActiveDrag);
    window.addEventListener('blur', cancelActiveDrag);
    window.addEventListener('resize', onResizeSync);
    window.addEventListener('scroll', onScrollReset, { passive: true });

    return () => {
      handle.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', cancelActiveDrag);
      window.removeEventListener('blur', cancelActiveDrag);
      window.removeEventListener('resize', onResizeSync);
      window.removeEventListener('scroll', onScrollReset);
      document.body.classList.remove('is-statement-dragging');
      handle.remove();
      curtain.remove();
      contentEl.style.removeProperty('transform');
      contentEl.classList.remove('is-elastic-dragging', 'is-elastic-snap', 'is-statement-covered');
    };
  }, [showStatement]);

  return <>
    {/* Takes exactly the dock's height at the end of the document, so the
        last screen of every page scrolls the footer into view. */}
    <div className="site-footer-spacer" aria-hidden="true" data-statement-covered={statementCovered ? 'true' : 'false'} />
    <div className="site-footer-dock" ref={dockRef}>
      {showStatement && <section ref={statementRef} className={`footer-statement${statementCovered ? ' is-covered' : ''}`} aria-label={t('footer.statementEyebrow')}>
        <div className="container footer-statement-inner">
          <span className="footer-statement-eyebrow">{t('footer.statementEyebrow')}</span>
          <p className="footer-statement-line">{t('footer.statementLead')}{' '}
            <span className="footer-statement-highlight">{t('footer.statementHighlight')}</span>.
          </p>
        </div>
      </section>}
      {!isAdminRoute && (
        <div className={`lp-footer-doodles-anchor${showStatement ? ' has-success-banner' : ''}`}>
          <FooterDoodles />
        </div>
      )}
      <footer className="site-footer"><div className="container"><div className="footer-top"><div><Brand /></div><div className="footer-links"><div><p>{t('footer.tagline')}<br />{t('footer.tagline2')}</p><button type="button" className="footer-contact-link" onClick={() => setContactOpen(true)}><Mail size={14} />{t('footer.sendMessage')}</button></div></div></div><div className="footer-bottom"><span>{t('footer.copyright')}</span><span className="tiny-lambda"> λ</span></div></div></footer>
    </div>
    <ContactMessageDialog open={contactOpen} onOpenChange={setContactOpen} />
  </>;
}

type ContactMessageDialogProps = { open: boolean; onOpenChange: (next: boolean) => void };

/** The footer's "Send us a message" popup — a lightweight contact form
 * (name, email, subject, message) that lands in the contact_messages
 * table via submitContactMessage(). No email is sent automatically;
 * an admin reads these from the database later. Resets to a blank form
 * every time it's reopened, and shows a brief confirmation state before
 * closing itself on a successful send.
 *
 * Exported so other surfaces (e.g. the 404 page) can reuse the same
 * contact flow without duplicating the dialog/form. */
export function ContactMessageDialog({ open, onOpenChange }: ContactMessageDialogProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [socialHandle, setSocialHandle] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  function resetForm() {
    setName('');
    setEmail('');
    setSubject('');
    setSocialHandle('');
    setMessage('');
    setStatus('idle');
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetForm();
    onOpenChange(next);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === 'sending') return;
    setStatus('sending');
    setError(null);
    try {
      const res = await submitContactMessage({
        data: {
          name: name.trim(),
          email: email.trim(),
          subject: subject.trim(),
          message: message.trim(),
          socialHandle: socialHandle.trim(),
          userId: getOrCreateFlickyUserId(),
        },
      });
      if (res.ok) {
        markHasStudentInboxActivity();
        setStatus('sent');
      } else {
        setStatus('error');
        setError(res.reason);
      }
    } catch {
      setStatus('error');
      setError('Something went wrong. Please try again.');
    }
  }

  const canSubmit = name.trim() && email.trim() && subject.trim() && message.trim() && status !== 'sending';

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="contact-dialog">
        {status === 'sent' ? (
          <div className="contact-dialog-success">
            <span className="contact-dialog-success-icon"><CheckCircle2 size={32} strokeWidth={1.6} /></span>
            <DialogTitle>Message sent<span className="text-primary">.</span></DialogTitle>
            <p>Berry sweet! Thanks for reaching out — lettuce stay in touch and we'll get back to you soon.</p>
            <Button type="button" onClick={() => handleOpenChange(false)}>Close</Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Lettuce stay in touch</DialogTitle>
              <DialogDescription>Have a question, suggestion or issue? We'd be berry glad to hear from you.</DialogDescription>
            </DialogHeader>
            <form className="contact-dialog-form" onSubmit={handleSubmit}>
              <div className="contact-dialog-field">
                <Label htmlFor="contact-name">Name</Label>
                <Input id="contact-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="Your name" />
              </div>
              <div className="contact-dialog-field">
                <Label htmlFor="contact-email">Email</Label>
                <Input id="contact-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} placeholder="you@example.com" />
              </div>
              <div className="contact-dialog-field">
                <Label htmlFor="contact-subject">Subject</Label>
                <Input id="contact-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="What's this about?" />
              </div>
              <div className="contact-dialog-field">
                <Label htmlFor="contact-social">Discord or Reddit <span className="contact-dialog-optional">(optional)</span></Label>
                <Input id="contact-social" value={socialHandle} onChange={(e) => setSocialHandle(e.target.value)} maxLength={200} placeholder="e.g. @username or u/username" />
              </div>
              <div className="contact-dialog-field">
                <Label htmlFor="contact-message">Message</Label>
                <Textarea id="contact-message" value={message} onChange={(e) => setMessage(e.target.value.slice(0, 4000))} rows={4} placeholder="Tell us more…" />
              </div>
              {error && <p className="contact-dialog-error">{error}</p>}
              <Button type="submit" className="w-full" disabled={!canSubmit}>
                {status === 'sending' ? <><Loader2 size={16} className="animate-spin" /> Sending…</> : 'Send message'}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
