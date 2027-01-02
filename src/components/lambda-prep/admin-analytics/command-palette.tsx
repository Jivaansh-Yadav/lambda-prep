import {
  Activity,
  BarChart3,
  Clock,
  Flag,
  FolderOpen,
  HardDrive,
  HeartHandshake,
  LayoutDashboard,
  Lock,
  Mail,
  MessageSquareText,
  RefreshCw,
  Search,
  Star,
  Terminal,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ANALYTICS_RANGE_OPTION_LABEL,
  PRIMARY_ANALYTICS_RANGES,
  SUBDAY_ANALYTICS_RANGES,
  type AnalyticsRange,
} from '@/lib/admin-ranges';

export type AdminPaletteSection =
  | 'overview'
  | 'analytics'
  | 'stats'
  | 'manage'
  | 'contributions'
  | 'messages'
  | 'issues'
  | 'ai-chat'
  | 'logs';

type PaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  keywords: string;
  onSelect: () => void;
};

export function AdminCommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onSelectRange,
  onRefresh,
  onJumpToFolder,
  onOpenSearch,
  onLock,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onNavigate: (section: AdminPaletteSection) => void;
  onSelectRange: (range: AnalyticsRange) => void;
  onRefresh: () => void;
  onJumpToFolder?: (folder: 'drive' | 'workflow' | 'sync') => void;
  onOpenSearch?: (query: string) => void;
  onLock?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const close = (fn: () => void) => () => {
      onOpenChange(false);
      fn();
    };

    const navItems: PaletteItem[] = [
      {
        id: 'nav-overview',
        group: 'Navigate',
        label: 'Overview',
        hint: '1',
        icon: <LayoutDashboard size={15} />,
        keywords: 'home summary dashboard overview',
        onSelect: close(() => onNavigate('overview')),
      },
      {
        id: 'nav-analytics',
        group: 'Navigate',
        label: 'Deep analytics',
        hint: '2',
        icon: <Activity size={15} />,
        keywords: 'traffic rum d1 edge charts pages analytics',
        onSelect: close(() => onNavigate('analytics')),
      },
      {
        id: 'nav-stats',
        group: 'Navigate',
        label: 'Resource stats',
        hint: '3',
        icon: <Star size={15} />,
        keywords: 'views ratings study time shares comments pdf',
        onSelect: close(() => onNavigate('stats')),
      },
      {
        id: 'nav-ai-chat',
        group: 'Navigate',
        label: 'AI Chat',
        hint: '4',
        icon: <MessageSquareText size={15} />,
        keywords: 'ai chat assistant copilot wiki readme codebase analytics nemotron',
        onSelect: close(() => onNavigate('ai-chat')),
      },
      {
        id: 'nav-manage',
        group: 'Navigate',
        label: 'Manage resources',
        hint: '5',
        icon: <FolderOpen size={15} />,
        keywords: 'drive folders upload sync catalogue workflow',
        onSelect: close(() => onNavigate('manage')),
      },
      {
        id: 'nav-contributions',
        group: 'Navigate',
        label: 'Contributions',
        hint: '6',
        icon: <HeartHandshake size={15} />,
        keywords: 'submissions pending approve student contributions',
        onSelect: close(() => onNavigate('contributions')),
      },
      {
        id: 'nav-messages',
        group: 'Navigate',
        label: 'Contact messages',
        hint: '7',
        icon: <Mail size={15} />,
        keywords: 'inbox feedback emails contact messages',
        onSelect: close(() => onNavigate('messages')),
      },
      {
        id: 'nav-issues',
        group: 'Navigate',
        label: 'Reports',
        hint: '8',
        icon: <Flag size={15} />,
        keywords: 'broken link typo wrong paper reports issues flag files',
        onSelect: close(() => onNavigate('issues')),
      },
      {
        id: 'nav-logs',
        group: 'Navigate',
        label: 'Logs & debug',
        hint: '9',
        icon: <Terminal size={15} />,
        keywords: 'console verbose short debug logs scopes redact diagnostics',
        onSelect: close(() => onNavigate('logs')),
      },
    ];

    const folderItems: PaletteItem[] = onJumpToFolder
      ? [
          {
            id: 'folder-drive',
            group: 'Resource folders',
            label: 'Manage resources · Google Drive library',
            icon: <FolderOpen size={15} />,
            keywords: 'drive folder icse isc cisce community',
            onSelect: close(() => {
              onNavigate('manage');
              onJumpToFolder('drive');
            }),
          },
          {
            id: 'folder-workflow',
            group: 'Resource folders',
            label: 'Manage resources · GitHub sync & catalogue',
            icon: <BarChart3 size={15} />,
            keywords: 'github workflow sync diff history rollback',
            onSelect: close(() => {
              onNavigate('manage');
              onJumpToFolder('workflow');
            }),
          },
          {
            id: 'folder-sync',
            group: 'Resource folders',
            label: 'Manage resources · Local Sync & MD5',
            icon: <HardDrive size={15} />,
            keywords: 'local folder sync md5 cross-sync manifest download',
            onSelect: close(() => {
              onNavigate('manage');
              onJumpToFolder('sync');
            }),
          },
        ]
      : [];

    const rangeItems: PaletteItem[] = [
      ...PRIMARY_ANALYTICS_RANGES,
      ...SUBDAY_ANALYTICS_RANGES,
    ].map((range) => ({
      id: `range-${range}`,
      group: 'Timeframe',
      label: `Range: ${ANALYTICS_RANGE_OPTION_LABEL[range]}`,
      hint: range,
      icon: <Clock size={15} />,
      keywords: `time range window ${range} ${ANALYTICS_RANGE_OPTION_LABEL[range]}`.toLowerCase(),
      onSelect: close(() => onSelectRange(range)),
    }));

    const actionItems: PaletteItem[] = [
      {
        id: 'act-refresh',
        group: 'Actions',
        label: 'Refresh current analytics',
        hint: 'R',
        icon: <RefreshCw size={15} />,
        keywords: 'reload refresh fetch data',
        onSelect: close(onRefresh),
      },
      ...(onLock
        ? [
            {
              id: 'act-lock',
              group: 'Actions',
              label: 'Lock admin session',
              icon: <Lock size={15} />,
              keywords: 'sign out logout lock passcode session',
              onSelect: close(onLock),
            },
          ]
        : []),
    ];

    const all = [...navItems, ...folderItems, ...rangeItems, ...actionItems];
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return all;

    const matched = all.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmed) ||
        item.group.toLowerCase().includes(trimmed) ||
        item.keywords.includes(trimmed),
    );

    if (onOpenSearch && query.trim().length > 0) {
      matched.push({
        id: 'custom-search',
        group: 'Search',
        label: `Search current admin tables for “${query.trim()}”`,
        icon: <Search size={15} />,
        keywords: trimmed,
        onSelect: close(() => onOpenSearch(query.trim())),
      });
    }
    return matched;
  }, [query, onOpenChange, onNavigate, onSelectRange, onRefresh, onJumpToFolder, onOpenSearch, onLock]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const grouped = useMemo(() => {
    const groups = new Map<string, PaletteItem[]>();
    items.forEach((item) => {
      const existing = groups.get(item.group) ?? [];
      existing.push(item);
      groups.set(item.group, existing);
    });
    return [...groups.entries()];
  }, [items]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex]!.onSelect();
    }
  };

  let flatIdx = -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-xl">
        <DialogHeader className="sr-only">
          <DialogTitle>Admin command palette</DialogTitle>
          <DialogDescription>Jump to any tab, timeframe, folder, or action.</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2.5 border-b border-border py-3 pl-4 pr-11">
          <Search size={16} className="shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Jump to a tab, timeframe (30m, 7d), folder, or action…"
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No matching commands.</p>
          ) : (
            grouped.map(([groupName, groupItems]) => (
              <div key={groupName} className="mb-2 last:mb-0">
                <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {groupName}
                </p>
                {groupItems.map((item) => {
                  flatIdx += 1;
                  const idx = flatIdx;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onSelect}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                        active
                          ? 'bg-primary/10 text-primary'
                          : 'text-foreground hover:bg-muted/60'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className={active ? 'text-primary' : 'text-muted-foreground'}>
                          {item.icon}
                        </span>
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      {item.hint && (
                        <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {item.hint}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ Navigate · ↵ Select · / Search · 1–7 Tabs</span>
          <span className="font-mono">Ctrl/⌘ + K</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
