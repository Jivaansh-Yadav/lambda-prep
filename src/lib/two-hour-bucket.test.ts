import { describe, expect, it } from 'vitest';
import { twoHourBucketIso } from './db';
import { formatTwoHourRangeLabel } from './time-labels';

describe('2-hour resource reading time buckets', () => {
  it('floors both even and odd UTC hours to the same even 2-hour frame', () => {
    expect(twoHourBucketIso(new Date('2027-01-01T12:14:55.123Z'))).toBe('2027-01-01T12:00:00.000Z');
    expect(twoHourBucketIso(new Date('2027-01-01T13:59:59.999Z'))).toBe('2027-01-01T12:00:00.000Z');
    expect(twoHourBucketIso(new Date('2027-01-01T01:05:00.000Z'))).toBe('2027-01-01T00:00:00.000Z');
    expect(twoHourBucketIso(new Date('2027-01-01T23:45:00.000Z'))).toBe('2027-01-01T22:00:00.000Z');
  });

  it('formats 2-hour frames cleanly in IST with the :30 offset preserved', () => {
    expect(formatTwoHourRangeLabel('2027-01-01T12:00:00.000Z')).toBe('5:30 PM–7:30 PM');
  });
});
