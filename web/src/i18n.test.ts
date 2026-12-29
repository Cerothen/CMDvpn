import { expect, it } from 'vitest';

const files = import.meta.glob('./locales/*.json', { import: 'default', eager: true }) as Record<string, object>;
const code = Object.values(import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.*'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>).join('\n');
const flat = (o: object, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`)));
const all = Object.fromEntries(Object.entries(files).map(([f, o]) => [f.slice(10, -5), new Map(flat(o))]));
const plain = (k: string) => k.replace(/_(one|other)$/, '');
const en = [...all.en.keys()], groups = Object.keys(files['./locales/en.json']).join('|');
const wanted = new Set([...code.matchAll(/\b(?:t|tk)\(\s*'([\w.]+)'|i18nKey="([\w.]+)"/g)].map((m) => m[1] ?? m[2]));
/** Also t(yes ? 'a.b' : 'a.c'). */
const named = new Set([...wanted, ...[...code.matchAll(new RegExp(`'((?:${groups})\\.\\w+)'`, 'g'))].map((m) => m[1])]);
/** t(`n.${unit}`) uses all of n. */
const begins = [...code.matchAll(/\bt\(\s*`([\w.]+)\$\{/g)].map((m) => m[1]);
const holes = (s = '') => [...s.matchAll(/{{(\w+)[^}]*}}|<\/?\w+>/g)].map((m) => m[1] ?? m[0]).sort().join();
/** A unit such as " min" goes right after a number. */
const spaces = (s = '') => /^\s/.test(s) || /\s$/.test(s);

it('has a text for every key in the code', () => {
  const known = new Set(en.map(plain));
  expect([...wanted].filter((k) => !known.has(k))).toEqual([]);
});
it('has no unused text', () => expect(en.filter((k) => !named.has(plain(k)) && !begins.some((b) => k.startsWith(b)))).toEqual([]));
it.each(['fr', 'de', 'it'])('%s has the same keys, placeholders and spaces as English', (l) => {
  expect([...all[l].keys()].sort()).toEqual([...en].sort());
  expect(en.filter((k) => holes(all[l].get(k)) !== holes(all.en.get(k)) || spaces(all[l].get(k)) !== spaces(all.en.get(k)))).toEqual([]);
});
