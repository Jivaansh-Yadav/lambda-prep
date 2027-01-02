import { Check, Copy, RotateCcw, Search, Terminal, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  ALL_DEV_CONSOLE_SCOPES,
  clearDevConsoleLogs,
  formatDevConsoleLogsText,
  getDevConsoleLogs,
  getDevConsolePrefs,
  resetDevConsolePrefs,
  subscribeDevConsoleLogs,
  subscribeDevConsolePrefs,
  updateDevConsolePrefs,
  type DevConsoleAnyScope,
  type DevConsoleLevel,
  type DevConsoleLogEntry,
  type DevConsolePrefs,
} from '@/lib/dev-console';

const LEVEL_BADGE_CLASS: Record<DevConsoleLevel, string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  info: 'border-blue-500/30 bg-blue-500/12 text-blue-700 dark:text-blue-300',
  debug: 'border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300',
  warn: 'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  error: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
};

export function AdminDebugLogsCard() {
  const [logs, setLogs] = useState<readonly DevConsoleLogEntry[]>([]);
  const [prefs, setPrefs] = useState<DevConsolePrefs>(() => getDevConsolePrefs());
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'all' | DevConsoleLevel>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | DevConsoleAnyScope>('all');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLogs(getDevConsoleLogs());
    setPrefs(getDevConsolePrefs());
    const unsubLogs = subscribeDevConsoleLogs(() => setLogs(getDevConsoleLogs()));
    const unsubPrefs = subscribeDevConsolePrefs(() => setPrefs(getDevConsolePrefs()));
    return () => {
      unsubLogs();
      unsubPrefs();
    };
  }, []);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...logs].reverse().filter((entry) => {
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
      if (scopeFilter !== 'all' && entry.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.scope.toLowerCase().includes(q) ||
        (entry.detail ?? '').toLowerCase().includes(q) ||
        JSON.stringify(entry.meta ?? {}).toLowerCase().includes(q)
      );
    });
  }, [logs, query, levelFilter, scopeFilter]);

  const handleCopy = () => {
    const text = formatDevConsoleLogsText(filteredLogs);
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <Terminal size={18} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-foreground sm:text-base">
                Console Controls &amp; Nerd Options
              </h2>
              <p className="text-xs text-muted-foreground">
                Secrets, API keys, cookies, emails, and raw prompts are redacted automatically. Saved locally in your browser.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => resetDevConsolePrefs()}
          >
            <RotateCcw size={13} /> Reset defaults
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => updateDevConsolePrefs({ enabled: !prefs.enabled })}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              prefs.enabled
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-muted text-muted-foreground'
            }`}
          >
            Console: {prefs.enabled ? 'On' : 'Off'}
          </button>

          <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
            <button
              type="button"
              onClick={() => updateDevConsolePrefs({ mode: 'short' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                prefs.mode === 'short'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Short
            </button>
            <button
              type="button"
              onClick={() => updateDevConsolePrefs({ mode: 'verbose' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                prefs.mode === 'verbose'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Verbose
            </button>
          </div>

          <button
            type="button"
            onClick={() => updateDevConsolePrefs({ showTimestamps: !prefs.showTimestamps })}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              prefs.showTimestamps
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            Timestamps: {prefs.showTimestamps ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={() => updateDevConsolePrefs({ showMeta: !prefs.showMeta })}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              prefs.showMeta
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            Metadata JSON: {prefs.showMeta ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={() => updateDevConsolePrefs({ includeDebug: !prefs.includeDebug })}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              prefs.includeDebug
                ? 'border-violet-500/40 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            Debug level: {prefs.includeDebug ? 'On' : 'Off'}
          </button>
        </div>

        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Active console scopes
          </p>
          <div className="flex flex-wrap gap-1.5">
            {ALL_DEV_CONSOLE_SCOPES.map((scope) => {
              const on = prefs.scopes[scope];
              return (
                <button
                  key={scope}
                  type="button"
                  onClick={() => updateDevConsolePrefs({ scopes: { [scope]: !on } })}
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                    on
                      ? 'border-primary/35 bg-primary/10 text-primary'
                      : 'border-border bg-muted/60 text-muted-foreground line-through opacity-70'
                  }`}
                >
                  {scope}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h3 className="text-sm font-bold text-foreground">
            Verbose Diagnostic Log Buffer{' '}
            <span className="font-mono text-xs font-normal text-muted-foreground">
              ({filteredLogs.length} / {logs.length})
            </span>
          </h3>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopy}
              disabled={filteredLogs.length === 0}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy logs'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => clearDevConsoleLogs()}
              disabled={logs.length === 0}
            >
              <Trash2 size={13} /> Clear
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="relative min-w-[200px] flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              data-admin-search="true"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter logs by message, scope, or metadata…"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <select
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value as 'all' | DevConsoleLevel)}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            aria-label="Filter log level"
          >
            <option value="all">All levels</option>
            <option value="ok">OK</option>
            <option value="info">Info</option>
            <option value="debug">Debug</option>
            <option value="warn">Warn</option>
            <option value="error">Error</option>
          </select>
          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as 'all' | DevConsoleAnyScope)}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
            aria-label="Filter log scope"
          >
            <option value="all">All scopes</option>
            {ALL_DEV_CONSOLE_SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 max-h-[460px] overflow-y-auto rounded-xl border border-border bg-background/80 font-mono text-[11px]">
          {filteredLogs.length === 0 ? (
            <p className="px-4 py-8 text-center font-sans text-xs text-muted-foreground">
              No logs match the current filters yet. Navigate around the app or open a PDF to capture live verbose telemetry.
            </p>
          ) : (
            <ul className="divide-y divide-border/60">
              {filteredLogs.map((entry) => (
                <li key={entry.id} className="space-y-1 px-3 py-2 hover:bg-muted/40">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground">{entry.ts.slice(11, 23)}</span>
                    <span
                      className={`rounded border px-1.5 py-0.25 text-[10px] font-bold uppercase ${LEVEL_BADGE_CLASS[entry.level]}`}
                    >
                      {entry.level}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.25 text-[10px] font-semibold text-foreground">
                      {entry.scope}
                    </span>
                    {entry.verboseOnly && (
                      <span className="rounded border border-border px-1 text-[9px] uppercase text-muted-foreground">
                        verbose
                      </span>
                    )}
                    <span className="font-sans text-xs font-medium text-foreground">
                      {entry.message}
                    </span>
                  </div>
                  {entry.detail && (
                    <p className="pl-2 text-[11px] text-muted-foreground">{entry.detail}</p>
                  )}
                  {entry.meta && Object.keys(entry.meta).length > 0 && (
                    <pre className="ml-2 overflow-x-auto rounded bg-muted/60 px-2 py-1 text-[10px] text-muted-foreground">
                      {JSON.stringify(entry.meta)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
