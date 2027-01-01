import { beforeEach, describe, expect, it } from 'vitest';
import {
  FLICKY_COOLDOWN_WINDOW_MS,
  applyServerCooldownLock,
  extractToggleDoodlesAction,
  formatCooldownMmSs,
  getCooldownRemainingMs,
  loadCooldownState,
  recordStudentPromptCooldown,
  shouldAutoDisableDoodles,
} from './flicky-cooldown';

describe('flicky-cooldown & auto Lone Wanderer helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('locks for 60s immediately when the 2nd prompt is submitted within 1 minute', () => {
    const t0 = 1_700_000_000_000;

    // 1st prompt: allowed, not locked
    const first = recordStudentPromptCooldown(t0);
    expect(first.locked).toBe(false);
    expect(first.remainingMs).toBe(0);
    expect(first.state.timestamps).toEqual([t0]);

    // 2nd prompt 8s later: immediately locks for 60 seconds
    const t2 = t0 + 8_000;
    const second = recordStudentPromptCooldown(t2);
    expect(second.locked).toBe(true);
    expect(second.remainingMs).toBe(FLICKY_COOLDOWN_WINDOW_MS);
    expect(formatCooldownMmSs(second.remainingMs)).toBe('01:00');

    // Persists across reloads 15s later
    const loaded = loadCooldownState(t2 + 15_000);
    const rem = getCooldownRemainingMs(loaded, t2 + 15_000);
    expect(rem).toBe(45_000);
    expect(formatCooldownMmSs(rem)).toBe('00:45');

    // Automatically unlocks once the 60s cooldown completes
    const expired = loadCooldownState(t2 + FLICKY_COOLDOWN_WINDOW_MS + 100);
    expect(getCooldownRemainingMs(expired, t2 + FLICKY_COOLDOWN_WINDOW_MS + 100)).toBe(0);
  });

  it('does not lock if the 2nd prompt happens more than 60s after the 1st', () => {
    const t0 = 1_700_000_000_000;
    recordStudentPromptCooldown(t0);

    const t2 = t0 + FLICKY_COOLDOWN_WINDOW_MS + 1_000;
    const second = recordStudentPromptCooldown(t2);
    expect(second.locked).toBe(false);
    expect(second.remainingMs).toBe(0);
    expect(second.state.timestamps).toEqual([t2]);
  });

  it('applies server 429 cooldown locks cleanly', () => {
    const now = 1_700_000_000_000;
    const res = applyServerCooldownLock(42_000, now);
    expect(res.remainingMs).toBe(42_000);
    expect(formatCooldownMmSs(res.remainingMs)).toBe('00:42');
  });

  it('detects shut up / make grrs no more / Lone Wanderer intents without false-positives on study prompts', () => {
    expect(shouldAutoDisableDoodles('shut up')).toBe(true);
    expect(shouldAutoDisableDoodles('Fliky, please be quiet')).toBe(true);
    expect(shouldAutoDisableDoodles('make grrs no more')).toBe(true);
    expect(shouldAutoDisableDoodles('no more grr doodles')).toBe(true);
    expect(shouldAutoDisableDoodles('switch to Lone Wanderer mode')).toBe(true);
    expect(shouldAutoDisableDoodles('turn off doodles')).toBe(true);
    expect(shouldAutoDisableDoodles('stop talking right now')).toBe(true);

    expect(shouldAutoDisableDoodles('Explain Faraday law of electromagnetic induction')).toBe(false);
    expect(shouldAutoDisableDoodles('What is noise pollution in ICSE Geography?')).toBe(false);
    expect(shouldAutoDisableDoodles('List silent letters in English grammar')).toBe(false);
  });

  it('extracts toggle_doodles boolean from assistant action blocks', () => {
    const reply =
      'Alright, switching quietly now!\n\n```action\n{"action":"toggle_doodles","value":false,"label":"Switch to Lone Wanderer"}\n```';
    expect(extractToggleDoodlesAction(reply)).toBe(false);
    expect(extractToggleDoodlesAction('Normal answer without action blocks')).toBeNull();
  });
});
