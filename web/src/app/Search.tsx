import { Modal, NavLink, ScrollArea, Text, TextInput } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { IconBell, IconDevices, IconHelpCircle, IconKey, IconSearch, IconWorld } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useEditor } from '../kit/EditorStack';
import { help } from '../text';
import { useStatus } from './api';
import { useHelp } from './Help';
import { tree } from './tree';

interface Hit { key: string; name: string; kind: string; icon: ReactNode; go: () => void }

export function Search({ opened, setOpened }: { opened: boolean; setOpened: (v: boolean) => void }) {
  const [q, setQ] = useState(''), [at, setAt] = useState(0);
  const nav = useNavigate(), editor = useEditor(), topics = useHelp(), s = useStatus();
  useHotkeys([['mod+K', () => setOpened(true)]], []);
  const close = () => { setOpened(false); setQ(''); setAt(0); };
  const all: Hit[] = [
    ...tree.flatMap((g) => g.pages).flatMap((p) => [
      { key: p.id, name: p.label, kind: 'Page', icon: <p.icon size={16} />, go: () => void nav({ to: '/$page', params: { page: p.id } }) },
      ...(p.tabs ?? []).map((t) => ({ key: `${p.id}/${t.id}`, name: t.label, kind: p.label, icon: <p.icon size={16} />, go: () => void nav({ to: '/$page/$tab', params: { page: p.id, tab: t.id } }) })),
    ]),
    ...s.profiles.map((v) => ({ key: v.id, name: v.name, kind: 'VPN', icon: <IconWorld size={16} />, go: () => editor.open('vpn', v.id) })),
    ...s.logins.map((l) => ({ key: `login-${l.id}`, name: l.name, kind: 'Saved login', icon: <IconKey size={16} />, go: () => editor.open('login', l.id) })),
    ...s.alerts.map((a) => ({ key: `alert-${a.id}`, name: a.name, kind: 'Alert', icon: <IconBell size={16} />, go: () => editor.open('alert', a.id) })),
    ...s.clients.map((c) => ({ key: c.id, name: c.name, kind: 'Client', icon: <IconDevices size={16} />, go: () => editor.open('client', c.id) })),
    ...help.map((h) => ({ key: `help-${h.id}`, name: h.title, kind: 'Help', icon: <IconHelpCircle size={16} />, go: () => topics.open(h.id) })),
  ];
  const want = q.trim().toLowerCase();
  const hits = all.filter((h) => h.name.toLowerCase().includes(want)).sort((a, b) => Number(b.name.toLowerCase().startsWith(want)) - Number(a.name.toLowerCase().startsWith(want))).slice(0, 12);
  const pick = (h?: Hit) => { if (!h) return; close(); h.go(); };
  return (
    <Modal opened={opened} onClose={close} withCloseButton={false} yOffset="10vh" zIndex={500} padding="sm" aria-label="Search">
      <TextInput data-autofocus placeholder="Find a page, VPN, client or help" aria-label="Search" leftSection={<IconSearch size={16} />} value={q} onChange={(e) => { setQ(e.currentTarget.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); pick(hits[at]); }
        }} />
      <ScrollArea.Autosize mah="50vh" mt="xs">
        {hits.map((h, i) => <NavLink key={h.key} component="button" active={i === at} label={h.name} leftSection={h.icon} rightSection={<Text size="xs" c="dimmed">{h.kind}</Text>} onClick={() => pick(h)} />)}
        {!hits.length && <Text size="sm" c="dimmed" ta="center" py="md">Nothing found. Try another word.</Text>}
      </ScrollArea.Autosize>
    </Modal>
  );
}
