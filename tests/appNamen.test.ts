import { describe, expect, it } from 'vitest';
import { leseEigenesThema } from '../src/lib/eigeneThemen';
import {
  fieldNames,
  onlyField,
  suggest,
  suggestSeeded,
  suggestVariants,
  themeBySlug,
} from '../src/lib/generator';

const FELDER = ['time', 'data', 'web', 'media', 'dev'];

describe('App-Namen', () => {
  it.each(['app-names', 'app-namen'])('%s: jedes Wortfeld fuellt die laengste Liste', (themeSlug) => {
    const theme = themeBySlug(themeSlug)!;
    expect(fieldNames(theme)).toEqual(FELDER);
    for (const field of FELDER) {
      const stapel = suggest({ themeSlug, field, count: 40, seed: 1, mutationChance: 0 });
      expect(stapel.suggestions).toHaveLength(40);
      expect(stapel.recipes.every((r) => theme.fields![field].includes(r.themeWord))).toBe(true);
    }
  });

  it('gleicher Seed, gleiche Namen - mit und ohne Feld verschieden', () => {
    const namen = (field: string) =>
      suggest({ themeSlug: 'app-names', field, seed: 9 }).suggestions.map((s) => s.name);
    expect(namen('time')).toEqual(namen('time'));
    expect(namen('time')).not.toEqual(namen(''));
    expect(namen('gibtesnicht')).toEqual(namen(''));
  });

  it('ein Feldname wie eine Objekteigenschaft aendert nichts', () => {
    const theme = themeBySlug('app-names')!;
    expect(onlyField(theme, 'constructor')).toBe(theme);
    expect(onlyField(themeBySlug('animals')!, 'toString')).toBe(themeBySlug('animals'));
  });

  it('haelt beim Variieren Wort oder Endung', () => {
    const stapel = suggest({ themeSlug: 'app-names', count: 40, seed: 4, mutationChance: 0 });
    const index = stapel.suggestions.findIndex((s) => s.pattern === 'theme-suffix');
    const base = stapel.recipes[index];
    const theme = stapel.theme!;
    const wort = suggestVariants({ base, theme, keep: 'word', seed: 2, mutationChance: 0 });
    expect(wort.suggestions).toHaveLength(20);
    expect(wort.suggestions.map((s) => s.name)).not.toContain(stapel.suggestions[index].name);
    const endung = suggestVariants({ base, theme, keep: 'modifier', seed: 2 });
    expect(new Set(endung.recipes.map((r) => r.suffix))).toEqual(new Set([base.suffix]));
  });

  it('nennt abgegriffene Teile, auch bei Mix und Kunstwort', () => {
    const smart = suggestSeeded({ word: 'Smart', partner: 'app-names', field: 'time', seed: 1 });
    expect(smart.worn.every((w) => w.includes('smart'))).toBe(true);
    const tiere = suggestSeeded({ word: 'Smart', partner: 'animals', seed: 1 });
    expect(tiere.worn.flat()).toEqual([]);
    for (const method of ['words', 'coined', 'blend'] as const) {
      const mix = suggest({ themeSlug: 'app-names', mix: 'animals', method, seed: 1 });
      expect(mix.theme?.overused).toEqual(themeBySlug('app-names')?.overused);
    }
  });

  it('liest Wortfelder, Endungen und Warnliste aus einer eigenen Datei', () => {
    const text =
      'language: de\npatterns: [theme-suffix]\nsuffixes: [stube]\noverused: [cafe]\nwords: [Kanne|f]\n' +
      'fields:\n  hot: [Mokka|m, Tee|m]\n  cold: [Saft|m, Tee]\n';
    const erg = leseEigenesThema(text, 'cafe.yaml', new Set());
    if (!erg.ok) throw new Error('erwartet ok');
    expect(erg.theme.words).toEqual(['Kanne', 'Mokka', 'Tee', 'Saft']);
    expect(erg.theme.genders).toEqual(['f', 'm', 'm', 'm']);
    expect(erg.theme.fields).toEqual({ hot: ['Mokka', 'Tee'], cold: ['Saft', 'Tee'] });
    expect(erg.theme.suffixes).toEqual(['stube']);
    expect(leseEigenesThema('fields: [a, b]\n', 'x.yaml', new Set())).toEqual({ ok: false, fehler: 'kaputt' });
  });
});
