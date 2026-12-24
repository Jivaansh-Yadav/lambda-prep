import { fireEvent, render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ClassSubjectAnalytics } from '@/lib/analytics-breakdown';

// ResponsiveContainer measures ResizeObserver in a real browser; in jsdom we
// pass explicit non-zero dimensions to its BarChart child so Recharts executes
// the exact React 19 child-type detection and SVG bar generation path.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) =>
      isValidElement(children) ? cloneElement(children, { width: 680, height: 320 }) : null,
  };
});

import { ClassSubjectDetailedPanel } from './class-subject-panel';

const sampleBreakdown: ClassSubjectAnalytics = {
  byClass: [
    {
      classSlug: 'icse-10',
      classLabel: 'ICSE Class 10',
      shortLabel: 'ICSE 10',
      board: 'ICSE',
      pageViews: 120,
      d1Views: 120,
      rumVisits: 40,
      activeMs: 240_000,
      avgActiveMs: 2_000,
      avgScrollPct: 68,
      bounceRatePct: 24,
      pageResourceOpens: 30,
      pageSearches: 12,
      pagesTracked: 8,
      resourceViews: 45,
      resourceTimeMs: 180_000,
      resourceAvgTimeMs: 4_000,
      resourceSessions: 20,
      resourceAvgRating: 4.6,
      resourceRatingsCount: 10,
      resourceComments: 2,
      resourceShares: 3,
      doxxClicks: 4,
      activeResourceFiles: 6,
      sharePct: 100,
    },
  ],
  bySubject: [
    {
      subjectSlug: 'physics',
      subjectLabel: 'Physics',
      classes: ['ICSE 10'],
      pageViews: 75,
      d1Views: 75,
      rumVisits: 25,
      activeMs: 150_000,
      avgActiveMs: 2_000,
      avgScrollPct: 72,
      bounceRatePct: 20,
      pageResourceOpens: 18,
      pageSearches: 7,
      pagesTracked: 4,
      resourceViews: 30,
      resourceTimeMs: 120_000,
      resourceAvgTimeMs: 4_000,
      resourceSessions: 12,
      resourceAvgRating: 4.7,
      resourceRatingsCount: 6,
      resourceComments: 1,
      resourceShares: 2,
      doxxClicks: 2,
      activeResourceFiles: 4,
      sharePct: 62.5,
    },
    {
      subjectSlug: 'chemistry',
      subjectLabel: 'Chemistry',
      classes: ['ICSE 10'],
      pageViews: 45,
      d1Views: 45,
      rumVisits: 15,
      activeMs: 90_000,
      avgActiveMs: 2_000,
      avgScrollPct: 62,
      bounceRatePct: 28,
      pageResourceOpens: 12,
      pageSearches: 5,
      pagesTracked: 4,
      resourceViews: 15,
      resourceTimeMs: 60_000,
      resourceAvgTimeMs: 4_000,
      resourceSessions: 8,
      resourceAvgRating: 4.5,
      resourceRatingsCount: 4,
      resourceComments: 1,
      resourceShares: 1,
      doxxClicks: 2,
      activeResourceFiles: 2,
      sharePct: 37.5,
    },
  ],
  matrix: [
    {
      key: 'icse-10:physics',
      classSlug: 'icse-10',
      classLabel: 'ICSE Class 10',
      shortClassLabel: 'ICSE 10',
      subjectSlug: 'physics',
      subjectLabel: 'Physics',
      pageViews: 75,
      d1Views: 75,
      rumVisits: 25,
      activeMs: 150_000,
      avgActiveMs: 2_000,
      avgScrollPct: 72,
      bounceRatePct: 20,
      resourceViews: 30,
      resourceTimeMs: 120_000,
      resourceAvgRating: 4.7,
      resourceRatingsCount: 6,
      resourceComments: 1,
      resourceShares: 2,
      doxxClicks: 2,
    },
  ],
  totals: {
    classPageViews: 120,
    subjectPageViews: 120,
    resourceViews: 45,
    resourceTimeMs: 180_000,
    doxxClicks: 4,
    unattributedResourceViews: 0,
  },
};

describe('ClassSubjectDetailedPanel subject chart', () => {
  it('renders both stacked SVG bar series and legend for Top subjects without being dropped by React 19 Fragment mismatch', () => {
    render(<ClassSubjectDetailedPanel breakdown={sampleBreakdown} rangeLabel="last 24 hours" />);

    const heading = screen.getByText(/Top subjects by page & resource views/i);
    const chartCard = heading.closest('div')?.parentElement;
    expect(chartCard).toBeTruthy();

    // Both legend labels & SVG bar series must actually mount (previously dropped by Recharts react-is Fragment check!)
    expect(chartCard!.querySelectorAll('.recharts-bar').length).toBe(2);
    expect(chartCard!.querySelectorAll('.recharts-bar-rectangle').length).toBe(4);
    expect(chartCard!.textContent).toContain('Page views');
    expect(chartCard!.textContent).toContain('Resource views');
    expect(chartCard!.textContent).toContain('Physics');
    expect(chartCard!.textContent).toContain('Chemistry');

    // Switching to Read time renders the purple Total time (s) series cleanly too
    fireEvent.click(screen.getByRole('button', { name: 'Read time' }));
    const timeHeading = screen.getByText(/Top subjects by reading time/i);
    const timeCard = timeHeading.closest('div')?.parentElement;
    expect(timeCard!.querySelectorAll('.recharts-bar').length).toBe(1);
    expect(timeCard!.querySelectorAll('.recharts-bar-rectangle').length).toBe(2);
    expect(timeCard!.textContent).toContain('Total time (s)');
  });
});
