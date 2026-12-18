import { describe, expect, it } from 'vitest';
import { messages, phase1Messages } from './messages';

describe('interface translations', () => {
  it('provides the same complete interface key set in Uzbek, English, and Russian', () => {
    const keys = Object.keys(messages.en).sort();
    expect(Object.keys(messages.uz).sort()).toEqual(keys);
    expect(Object.keys(messages.ru).sort()).toEqual(keys);
    expect(keys.length).toBeGreaterThan(40);
  });
  it('keeps the core learning philosophy translated', () => {
    expect(messages.en.tagline).toContain('knowledge');
    expect(messages.uz.tagline).toContain('bilim');
    expect(messages.ru.tagline).toContain('знания');
  });
  it('provides every Phase 1 dashboard and authentication string in each locale', () => {
    const keys = Object.keys(phase1Messages.en).sort();
    expect(Object.keys(phase1Messages.uz).sort()).toEqual(keys);
    expect(Object.keys(phase1Messages.ru).sort()).toEqual(keys);
    for (const locale of Object.values(phase1Messages)) {
      expect(Object.values(locale).every((value) => value.trim().length > 0)).toBe(true);
    }
  });
});
