import { describe, expect, it } from 'vitest';
import { bucketLabel, changeBp, changeSpoken, changeText, groupName, groupOf, parseCommand, shortBucketLabel } from '../src';

describe('naming a day / week / month bucket', () => {
  it.each([
    ['2026-12-24', 'day', '24 Dec'],
    ['2026-01-05', 'day', '5 Jan'],
    ['2026-12-21', 'week', '21–27 Dec'],
    ['2026-12-28', 'week', '28 Dec–3 Jan'], // a week that crosses into the next month
    ['2026-12-01', 'month', 'Dec 26'],
  ] as const)('%s as a %s → %s', (bucket, group, want) => {
    expect(bucketLabel(bucket, group)).toBe(want);
  });

  it('has a short form for under a bar', () => {
    expect(shortBucketLabel('2026-12-24', 'day')).toBe('24');
    expect(shortBucketLabel('2026-12-21', 'week')).toBe('21/12');
    expect(shortBucketLabel('2026-12-01', 'month')).toBe('Dec');
  });

  it('gives the text back unchanged rather than inventing a date', () => {
    expect(bucketLabel('', 'day')).toBe('');
    expect(shortBucketLabel('nonsense', 'week')).toBe('nonsense');
  });

  it('names the bucket in the shop’s own words', () => {
    expect([groupName.day, groupName.week, groupName.month]).toEqual(['din', 'hafta', 'mahina']);
    expect([groupOf.day, groupOf.week, groupOf.month]).toEqual(['din', 'hafte', 'mahine']);
  });
});

describe('one bucket against the one before it', () => {
  it('is a percentage change in basis points', () => {
    expect(changeBp(11000, 10000)).toBe(1000); // +10%
    expect(changeBp(9000, 10000)).toBe(-1000);
    expect(changeBp(10000, 10000)).toBe(0);
    expect(changeBp(30000, 10000)).toBe(20000); // tripled
  });

  it('has nothing to compare against a zero baseline, which is not "no change"', () => {
    expect(changeBp(5000, 0)).toBeNull();
    expect(changeBp(0, 0)).toBeNull();
    expect(changeText(null)).toBeNull();
    expect(changeSpoken(undefined)).toBeNull();
  });

  it('measures from how big the baseline was, not its sign', () => {
    expect(changeBp(-500, -1000)).toBe(5000); // a loss halved reads as +50%, not -50%
    expect(changeBp(-2000, -1000)).toBe(-10000); // a loss doubled reads as -100%
  });

  it('writes and says the change', () => {
    expect(changeText(1000)).toBe('+10%');
    expect(changeText(-834)).toBe('−8%');
    expect(changeText(0)).toBe('0%');
    expect(changeSpoken(1000)).toBe('10 percent zyada');
    expect(changeSpoken(-834)).toBe('8 percent kam');
    expect(changeSpoken(0)).toBe('utni hi');
  });
});

describe('asking for a breakdown by voice', () => {
  const one = (text: string) => parseCommand(text).commands[0];

  it.each([
    ['din ke hisaab se dikhao', 'day'],
    ['roz ke hisaab se batao', 'day'],
    ['hafte ke hisaab se dikhao', 'week'],
    ['mahine ke hisaab se hisaab', 'month'],
    ['daily report', 'day'],
    ['weekly hisaab', 'week'],
    ['monthly analysis', 'month'],
  ])('%s → %s', (text, group) => {
    expect(one(text)).toEqual({ intent: 'TREND', group });
  });

  it('still reads a single period as that period’s own total', () => {
    expect(one('is hafte kitna bika')).toMatchObject({ intent: 'REPORT', period: 'this_week' });
    expect(one('pichhle mahine ka munafa kitna hua')).toMatchObject({ intent: 'REPORT', metric: 'profit', period: 'last_month' });
    expect(one('aaj kitna bika')).toMatchObject({ intent: 'REPORT', period: 'today' });
  });
});
