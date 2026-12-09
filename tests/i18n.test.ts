import { describe, expect, it } from 'vitest';
import { getLang, LANGS, listNames, t, TEXTS, type TextKey } from '../src/ui/i18n';

/** The `{name}` placeholders of a text, sorted. */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

describe('game text in three languages', () => {
  it('has every text in every language, with the same placeholders as English', () => {
    const keys = Object.keys(TEXTS.en) as TextKey[];
    for (const lang of LANGS) {
      expect(Object.keys(TEXTS[lang]).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        const text = TEXTS[lang][key];
        expect(text.trim().length, `${lang} ${key}`).toBeGreaterThan(0);
        expect(placeholders(text), `${lang} ${key}`).toEqual(placeholders(TEXTS.en[key]));
      }
    }
  });

  it('is English outside a browser, and fills in the placeholders', () => {
    expect(getLang()).toBe('en');
    expect(t('toast.trapped', { names: 'Ana', points: 200 })).toBe('You trapped Ana! +200');
    expect(t('status.many', { n: 5 })).toBe('5 players online');
  });

  it('lists names in a sentence', () => {
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
    expect(listNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 more');
  });
});
