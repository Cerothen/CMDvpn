import { Badge, Button, Group, Kbd, Modal, NavLink, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import { useDebouncedValue, useHotkeys } from '@mantine/hooks';
import { IconAdjustments, IconArrowLeft, IconChartBar, IconFile, IconHelpCircle, IconPlayerPlay, IconPlus } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { searchIndex } from '../help/docs';
import { useHelp } from '../help/help';
import { t } from '../i18n';
import { useEditor } from '../kit/EditorStack';
import { act } from '../kit/form';
import { useStatus } from './api';
import { useConnect } from './Connect';
import { itemsOf, type Kind } from './items';
import { commands, groupOf, kinds, tree, views, type Opt } from './tree';

interface Hit { id: string; label: string; /** Where it is: Application › Settings › Personal. */ path?: string; /** Also searched, not shown. */ words?: string; icon: ComponentType<{ size?: number }>; go: () => void; /** The palette stays open for a second question. */ stays?: boolean }
/** Without accents and capitals, so that "tache" finds "Tâche". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** 0: starts with it, 1: a word does, 2: in the name, 3: in its place or explanation, 9: not at all. */
function rank(h: Hit, words: string[]) {
  const name = fold(h.label), rest = fold(`${h.label} ${h.path ?? ''} ${h.words ?? ''}`);
  if (!words.every((w) => rest.includes(w))) return 9;
  if (!words.every((w) => name.includes(w))) return 3;
  return name.startsWith(words[0]) ? 0 : name.split(/\s/).some((n) => n.startsWith(words[0])) ? 1 : 2;
}

/** Ctrl+K: every page, tab, setting, item, field, command and help article. */
export function Palette({ opened, setOpened }: { opened: boolean; setOpened: (v: boolean) => void }) {
  const s = useStatus(), nav = useNavigate(), editor = useEditor(), help = useHelp(), connect = useConnect();
  const [q, setQ] = useState(''), [at, setAt] = useState(0);
  /** A field of a kind was chosen: now the question is of which item. */
  const [of, setOf] = useState<{ kind: Kind; label: string; open: (id: string) => void } | null>(null);
  useHotkeys([['mod+K', () => setOpened(true)]], [], true);
  const text = q.trim(), [late] = useDebouncedValue(text, 150);
  const articles = useQuery({ queryKey: ['help-search', late], enabled: opened && late.length > 2, queryFn: async () => (await searchIndex()).find(late) }).data;
  const row = useRef<HTMLAnchorElement>(null);
  useEffect(() => { row.current?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const goTo = (page: string, tab?: string, hash?: string) => void nav(tab ? { to: '/$page/$tab', params: { page, tab }, hash } : { to: '/$page', params: { page }, hash });
  const shown = (o: Opt) => !o.when || o.when(s), about = (o: Opt) => (o.about ? t(o.about) : '');
  const all: Hit[] = [];
  const ask = (next: NonNullable<typeof of>) => { setOf(next); setQ(''); setAt(0); };
  if (!opened) { /* nothing to list */ } else if (of) {
    for (const x of itemsOf(s, of.kind)) all.push({ id: x.id, label: x.name, icon: IconFile, go: () => of.open(x.id) });
  } else {
    for (const p of tree.flatMap((g) => g.pages)) {
      const group = groupOf(p.id), name = t(p.label), page = group ? `${t(group)} › ${name}` : name;
      all.push({ id: p.id, label: name, path: group && t(group), icon: p.icon, go: () => goTo(p.id) });
      for (const o of p.options?.filter(shown) ?? []) all.push({ id: `${p.id}#${o.id}`, label: t(o.label), path: page, words: about(o), icon: IconAdjustments, go: () => goTo(p.id, undefined, o.id) });
      for (const b of p.tabs ?? []) {
        all.push({ id: `${p.id}/${b.id}`, label: t(b.label), path: page, icon: p.icon, go: () => goTo(p.id, b.id) });
        for (const o of b.options?.filter(shown) ?? []) all.push({ id: `${p.id}/${b.id}#${o.id}`, label: t(o.label), path: `${page} › ${t(b.label)}`, words: about(o), icon: IconAdjustments, go: () => goTo(p.id, b.id, o.id) });
      }
    }
    for (const c of commands.filter((x) => !x.when || x.when(s))) all.push({ id: `do:${c.id}`, label: t(c.label), path: t('search.command'), icon: IconPlayerPlay, go: () => { if (c.page) goTo(...c.page); if (c.id === 'connect') connect({}); if (c.run) void act(c.run); } });
    for (const k of kinds) {
      const many = t(`kind.${k.id}.many`), items = itemsOf(s, k.id);
      all.push({ id: `new:${k.id}`, label: t(`kind.${k.id}.new`), icon: IconPlus, go: () => editor.open(k.id, null) });
      for (const x of items) all.push({ id: `${k.id}:${x.id}`, label: x.name, path: many, icon: IconFile, go: () => editor.open(k.id, x.id) });
      if (!items.length) continue;
      for (const o of k.options) all.push({ id: `${k.id}#${o.id}`, label: t(o.label), path: t('search.inEach', { what: many }), words: about(o), icon: IconAdjustments, stays: true, go: () => ask({ kind: k.id, label: t(o.label), open: (id) => editor.open(k.id, id, undefined, o.id) }) });
      for (const v of views.filter((x) => x.of === k.id)) all.push({ id: `${k.id}#${v.id}`, label: t(v.label), path: t('search.inEach', { what: many }), icon: IconChartBar, stays: true, go: () => ask({ kind: k.id, label: t(v.label), open: (id) => editor.open(v.id, id) }) });
    }
  }
  const words = fold(text).split(/\s+/).filter(Boolean);
  // With nothing typed: the pages, what can be made and done. In the second question: all items.
  const hits = words.length === 0 ? all.filter((h) => of || !/[:#/]/.test(h.id) || /^(new|do):/.test(h.id))
    : all.map((h) => ({ h, r: rank(h, words) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).map((x) => x.h).slice(0, 30);
  if (!of && words.length) for (const s of articles?.slice(0, 6) ?? []) hits.push({ id: `help:${s.id}`, label: s.heading, path: s.heading === s.title ? t('nav.help') : `${t('nav.help')} › ${s.title}`, icon: IconHelpCircle, go: () => help.show(s.id) });

  const leave = () => { setOpened(false); setOf(null); setQ(''); setAt(0); };
  const go = (h?: Hit) => { if (!h) return; if (!h.stays) leave(); h.go(); };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') setAt((n) => Math.min(n + 1, hits.length - 1));
    else if (e.key === 'ArrowUp') setAt((n) => Math.max(n - 1, 0));
    else if (e.key === 'Enter') go(hits[at]);
    else if (e.key === 'Backspace' && !q && of) setOf(null);
    else return;
    e.preventDefault();
  };
  return (
    <Modal opened={opened} onClose={leave} withCloseButton={false} padding="xs" size="lg" yOffset="10vh" zIndex={500} aria-label={t('search.open')}>
      <Stack gap="xs">
        {of && <Group gap="xs"><Button size="compact-sm" variant="subtle" leftSection={<IconArrowLeft size={14} />} onClick={() => setOf(null)}>{t('common.back')}</Button><Badge variant="light" tt="none">{of.label}</Badge><Text size="sm">{t('search.which')}</Text></Group>}
        <TextInput data-autofocus role="combobox" aria-expanded aria-controls="palette" aria-activedescendant={hits[at] && `hit-${at}`} aria-label={t('search.open')} placeholder={of ? t('search.item') : t('search.placeholder')} value={q} onChange={(e) => { setQ(e.currentTarget.value); setAt(0); }} onKeyDown={keys} rightSectionWidth={60} rightSection={<Kbd size="xs">Enter</Kbd>} />
        <ScrollArea.Autosize mah="50vh" type="auto">
          <div role="listbox" id="palette" aria-label={t('search.open')}>
            {hits.map((h, i) => <NavLink key={h.id} ref={i === at ? row : undefined} id={`hit-${i}`} role="option" aria-selected={i === at} tabIndex={-1} active={i === at} label={h.label} description={h.path} leftSection={<h.icon size={18} />} onClick={() => go(h)} />)}
          </div>
          {hits.length === 0 && <Text size="sm" c="dimmed" p="sm">{t('search.none')}</Text>}
        </ScrollArea.Autosize>
      </Stack>
    </Modal>
  );
}
