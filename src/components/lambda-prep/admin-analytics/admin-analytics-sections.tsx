import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminRumResult,
  RumBreakdownItem,
  SectionBreakdownItem,
} from '@/lib/admin-server';
import {
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import { compareValues, sortRows, timeValue } from '@/lib/table-sort';
import {
  SortableHead,
  SortableTh,
  formatRelativeTime,
  useSortState,
} from './admin-table-sort';

export function SectionViewsTable({ sections }: { sections: SectionBreakdownItem[] }) {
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

export function RumBreakdownList({ title, items }: { title: string; items: RumBreakdownItem[] }) {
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

export function RumAnalyticsSection({
  result,
  loading,
  label,
}: {
  result: AdminRumResult | null;
  loading: boolean;
  label: string;
}) {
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
        <AdminCardInfo title="Web Analytics (RUM)">
          <AdminInfoNote lead="A different Cloudflare dataset from the traffic chart above.">
            The zone chart counts requests; this one is measured by the Web Analytics beacon running in the
            page. It is account-scoped and read with its own credential, which is why the two can disagree.
          </AdminInfoNote>
          <AdminInfoNote lead="It only sees browsers that ran the beacon.">
            A visitor whose browser or an extension blocks it is missing here, so these totals usually sit
            below the zone's page loads — a gap that grows when the beacon is not in the deployed HTML.
          </AdminInfoNote>
          <AdminInfoNote lead="The five lists arrive ranked by visits.">
            The Most visits / A–Z switch re-orders all five together; five separate controls inside a
            five-column grid would cost more room than the lists themselves.
          </AdminInfoNote>
        </AdminCardInfo>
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

export function CampaignSourcesSection({
  result,
  loading,
  label,
  cloudflareLoads,
  trackedHost,
}: {
  result: AdminCampaignResult | null;
  loading: boolean;
  label: string;
  cloudflareLoads: number | null;
  trackedHost: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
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
          <AdminCardInfo title="Campaign sources">
            <AdminInfoNote lead="Counted by this app, not by Cloudflare.">
              Reddit, Discord, Slack and Gmail send no referrer, and the Web Analytics dataset drops query
              strings, so these numbers come from the landing URL's own utm tags — one row per session per
              distinct set of tags.
            </AdminInfoNote>
            <AdminInfoNote lead="A link only appears here if it carries a source tag.">
              Share something like{' '}
              <span className="break-all font-mono text-xs">
                ?utm_source=reddit&amp;utm_medium=post&amp;utm_campaign=class10
              </span>{' '}
              and the session is attributed on arrival; untagged shares stay anonymous.
            </AdminInfoNote>
            <AdminInfoNote lead="This is the only panel that can see off-site arrivals by name.">
              Cloudflare sees the request but not where a Reddit or Discord click really came from, so compare
              this table against the zone's page loads when a campaign looks quiet.
            </AdminInfoNote>
          </AdminCardInfo>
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
                {(showAll ? rows : rows.slice(0, 8)).map((row) => (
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
            {rows.length > 8 && (
              <div className="flex justify-center pt-3">
                <button
                  type="button"
                  onClick={() => setShowAll((prev) => !prev)}
                  className="rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {showAll ? 'Show less' : `View more (${rows.length - 8} more)`}
                </button>
              </div>
            )}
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

export function DoxxmarksExitsSection({
  result,
  loading,
  label,
}: {
  result: AdminOutboundResult | null;
  loading: boolean;
  label: string;
}) {
  const [showAll, setShowAll] = useState(false);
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
    entry: (row) => row.entry,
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
          <AdminCardInfo title="Sent to Doxxmarks">
            <AdminInfoNote lead="Counted by this app, not by Cloudflare.">
              A click that opens another site in a new tab never reaches this site's page views, so the click
              itself is recorded here — one row per session, so a repeat click in the same tab is not counted
              twice.
            </AdminInfoNote>
            <AdminInfoNote lead="Every link carries utm tags.">
              <span className="font-mono">utm_source=lambda-prep</span> plus an entry-specific{' '}
              <span className="font-mono">utm_medium</span> — <span className="font-mono">lp</span> for the
              landing page, header, quick search and 404 page, <span className="font-mono">class-hub</span> for
              the Open Doxxmarks action on a class page, and <span className="font-mono">new-year-2027</span> for
              the New Year 2027 popup (<span className="font-mono">utm_medium=new-year-popup</span>) — so
              Doxxmarks&apos; own analytics sees the same arrivals.
            </AdminInfoNote>
          </AdminCardInfo>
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
                {(showAll ? rows : rows.slice(0, 8)).map((row) => (
                  <TableRow key={`${row.entry}|${row.board ?? ''}|${row.classSlug ?? ''}|${row.subject ?? ''}`}>
                    <TableCell className="font-mono text-xs text-foreground">
                      {row.entry}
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
            {rows.length > 8 && (
              <div className="flex justify-center pt-3">
                <button
                  type="button"
                  onClick={() => setShowAll((prev) => !prev)}
                  className="rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {showAll ? 'Show less' : `View more (${rows.length - 8} more)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </AdminPanel>
  );
}
