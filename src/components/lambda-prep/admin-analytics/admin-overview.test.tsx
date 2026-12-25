import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminOverview } from './admin-overview';

describe('AdminOverview operational strip & Reports card', () => {
  it('renders all 5 operational cards in a single row above Performance snapshot', () => {
    const onNavigate = vi.fn();
    render(
      <AdminOverview
        rangeLabel="Last 24 hours"
        traffic={null}
        rum={null}
        engagement={null}
        resourceStats={null}
        loading={false}
        latestCommitSlot={<div>Latest commit</div>}
        openIssuesCount={2}
        totalReportsCount={5}
        recentReports={[
          {
            id: 10,
            fileId: 'file-1',
            fileName: 'Physics Specimen 2025.pdf',
            classLabel: 'ICSE Class 10',
            pageUrl: '/classes/icse-10',
            issueType: 'broken_link',
            details: '404 link',
            reporterEmail: null,
            status: 'open',
            createdAt: '2026-12-24T10:00:00.000Z',
            updatedAt: '2026-12-24T10:00:00.000Z',
          },
        ]}
        pendingContributionsCount={3}
        unreadMessagesCount={4}
        lastCrawlSummary={{ delta: 12, grandTotal: 6921, runNumber: 18, createdAt: '2026-12-23T15:06:00.000Z' }}
        onNavigate={onNavigate}
      />,
    );

    const crawlBtn = screen.getByRole('button', { name: /last resource crawl/i });
    const contribBtn = screen.getByRole('button', { name: /pending contributions/i });
    const messagesBtn = screen.getByRole('button', { name: /unread messages/i });
    const openReportsBtn = screen.getByRole('button', { name: /^open reports\b.*flagged/i });
    const reportsBtn = screen.getByRole('button', { name: /^reports\b/i });

    const rowContainer = crawlBtn.parentElement;
    expect(rowContainer).toBeTruthy();
    expect(rowContainer?.className).toContain('xl:grid-cols-5');
    expect(contribBtn.parentElement).toBe(rowContainer);
    expect(messagesBtn.parentElement).toBe(rowContainer);
    expect(openReportsBtn.parentElement).toBe(rowContainer);
    expect(reportsBtn.parentElement).toBe(rowContainer);

    expect(reportsBtn.textContent).toContain('5');
    expect(reportsBtn.textContent).toContain('Latest: Physics Specimen 2025.pdf');

    const snapshotHeading = screen.getByText('Performance snapshot');
    const relation = rowContainer!.compareDocumentPosition(snapshotHeading);
    expect(Boolean(relation & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    reportsBtn.click();
    expect(onNavigate).toHaveBeenCalledWith('issues');
  });

  it('renders a ghost loading skeleton instead of zeroed/stale cards while loading', () => {
    render(
      <AdminOverview
        rangeLabel="Last 24 hours"
        traffic={null}
        rum={null}
        engagement={null}
        resourceStats={null}
        loading={true}
        latestCommitSlot={<div>Latest commit</div>}
        onNavigate={vi.fn()}
      />,
    );

    const status = screen.getByRole('status', { name: /loading overview analytics for last 24 hours/i });
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Performance snapshot')).toBeNull();
    expect(screen.queryByText('Pending contributions')).toBeNull();
  });
});
