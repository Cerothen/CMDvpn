import { ActionIcon, Alert, AppShell, Avatar, Badge, Breadcrumbs, Burger, Button, Group, Menu, NavLink, ScrollArea, Stack, Tabs, Text, Title } from '@mantine/core';
import { useDisclosure, useDocumentTitle } from '@mantine/hooks';
import { IconCheck, IconHelpCircle, IconKey, IconLogout, IconPalette, IconSearch } from '@tabler/icons-react';
import { Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { EditorStack, useEditor } from '../kit/EditorStack';
import { helpFor } from '../text';
import { api, signOut, useLive, useStatus } from './api';
import { ConnectWindow } from './Connect';
import { HelpProvider, useHelp } from './Help';
import { Logo } from './Logo';
import { LoginCard } from './ProxyLogin';
import { Search } from './Search';
import { StateBadge } from './state';
import { useThemeChoice } from './theme';
import { THEMES } from './themes';
import { pageById, tree } from './tree';

const APP = 'CMDvpn';

export const Shell = () => <HelpProvider><LoginCard><ConnectWindow><EditorStack><Frame /></EditorStack></ConnectWindow></LoginCard></HelpProvider>;

function Account() {
  const nav = useNavigate(), theme = useThemeChoice();
  return (
    <Menu position="bottom-end" onClose={() => theme.preview(null)}>
      <Menu.Target><ActionIcon variant="subtle" aria-label="Account"><Avatar size="sm" radius="xl">A</Avatar></ActionIcon></Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Administrator</Menu.Label>
        <Menu.Sub>
          <Menu.Sub.Target><Menu.Sub.Item leftSection={<IconPalette size={14} />}>Theme</Menu.Sub.Item></Menu.Sub.Target>
          <Menu.Sub.Dropdown mah="70vh" style={{ overflowY: 'auto' }} onMouseLeave={() => theme.preview(null)}>
            {[{ id: '', name: 'Same as device' }, ...THEMES].map((t) => (
              <Menu.Item key={t.id} onMouseEnter={() => theme.preview(t.id)} onFocus={() => theme.preview(t.id)} onClick={() => theme.choose(t.id)} rightSection={theme.chosen === t.id ? <IconCheck size={14} aria-label="In use" /> : undefined}>{t.name}</Menu.Item>
            ))}
          </Menu.Sub.Dropdown>
        </Menu.Sub>
        <Menu.Item leftSection={<IconKey size={14} />} onClick={() => void nav({ to: '/$page/$tab', params: { page: 'settings', tab: 'password' } })}>Change password</Menu.Item>
        <Menu.Item leftSection={<IconLogout size={14} />} onClick={() => void signOut()}>Sign out</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/** A link such as ?open=vpn:ID opens that item over its page. */
function useOpenLink() {
  const editor = useEditor();
  useEffect(() => {
    const m = /^(vpn|client|leak):([\w.-]+)$/.exec(new URLSearchParams(location.search).get('open') ?? '');
    if (!m) return;
    history.replaceState(history.state, '', location.pathname);
    editor.open(m[1], m[2]);
  }, [editor]);
}

function Frame() {
  const [open, { toggle, close }] = useDisclosure(false), [finding, setFinding] = useState(false);
  const nav = useNavigate(), s = useStatus(), { offline } = useLive();
  const at = useParams({ strict: false }) as { page?: string; tab?: string };
  const page = pageById(at.page ?? 'dashboard');
  const crumbs = [page?.label, page?.tabs?.find((x) => x.id === at.tab)?.label].filter((x) => !!x);
  useDocumentTitle([...crumbs].reverse().concat(APP).join(' · '));
  useOpenLink();
  // The gateway needs a time zone for "4 at night" to mean that here. It takes this one only if it has none.
  const zoned = !!s.settings.timezone;
  useEffect(() => { if (!zoned) void api('timezone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => {}); }, [zoned]);
  const waiting = s.unknown.length;
  return (
    <AppShell header={{ height: 52 }} navbar={{ width: 230, breakpoint: 'sm', collapsed: { mobile: !open } }} padding="md" styles={{ main: { background: 'var(--app-page)' } }}>
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            <Burger opened={open} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menu" />
            <Group visibleFrom="sm" w={206} gap="xs" wrap="nowrap"><Logo /><Text fw={600} ff="heading" fz={22}>{APP}</Text></Group>
            <Breadcrumbs>{crumbs.map((c, i) => <Text key={c} size="sm" fw={i === crumbs.length - 1 ? 600 : undefined}>{c}</Text>)}</Breadcrumbs>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <ActionIcon variant="subtle" aria-label="Search" title="Ctrl+K" onClick={() => setFinding(true)}><IconSearch size={18} /></ActionIcon>
            <Account />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="xs">
        <AppShell.Section grow component={ScrollArea}>
          {tree.map((g) => (
            <div key={g.id}>
              {g.label && <Text size="xs" c="dimmed" tt="uppercase" px="sm" pt="sm" pb={4}>{g.label}</Text>}
              {g.pages.map((p) => (
                <NavLink key={p.id} component="button" label={p.label} leftSection={<p.icon size={18} />} active={page?.id === p.id} aria-current={page?.id === p.id ? 'page' : undefined}
                  rightSection={p.id === 'clients' && waiting ? <Badge size="sm" variant="light" color="orange" tt="none" title="Devices waiting for approval">{waiting} waiting</Badge> : p.id === 'checks' && (s.lastLeak?.leak || s.watch.leak) ? <Badge size="sm" variant="light" color="red" tt="none">Leak found</Badge> : undefined}
                  onClick={() => { close(); void nav({ to: '/$page', params: { page: p.id } }); }} />
              ))}
            </div>
          ))}
        </AppShell.Section>
        <AppShell.Section p="xs"><Group gap="xs" wrap="nowrap"><StateBadge s={s} /><Text size="xs" c="dimmed" truncate>{s.profiles.find((p) => p.current)?.name}</Text></Group></AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main>
        {offline && <Alert color="orange" mb="md" role="status">The gateway isn't answering. This is the last known state. Traffic stays blocked or on the current VPN.</Alert>}
        <Outlet />
      </AppShell.Main>
      <Search opened={finding} setOpened={setFinding} />
    </AppShell>
  );
}

/** A page of the tree: title, help and tabs. */
export function PageView() {
  const at = useParams({ strict: false }) as { page?: string; tab?: string };
  const nav = useNavigate(), topics = useHelp();
  const page = pageById(at.page ?? '');
  // On a phone the tabs scroll sideways: keep the open one in view.
  // The braces matter: newer browsers return a promise here, and React would call it as the effect's clean-up.
  useEffect(() => { void document.querySelector('[role=tab][data-active]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [at.page, at.tab]);
  if (!page) return <Stack align="flex-start"><Title order={2}>Page not found</Title><Button onClick={() => void nav({ to: '/$page', params: { page: 'dashboard' } })}>Open the dashboard</Button></Stack>;
  const tabs = page.tabs ?? [], tab = tabs.find((x) => x.id === at.tab) ?? tabs[0], Body = tab?.render ?? page.render, topic = helpFor(page.id, tab?.id);
  return (
    <Stack>
      <Group justify="space-between" wrap="nowrap">
        <Title order={2}>{page.label}</Title>
        {topic && page.id !== 'help' && <Button variant="subtle" size="compact-sm" leftSection={<IconHelpCircle size={16} />} onClick={() => topics.open(topic.id)}>Help</Button>}
      </Group>
      {tab && (
        <Tabs value={tab.id} onChange={(v) => v && void nav({ to: '/$page/$tab', params: { page: page.id, tab: v } })}>
          <Tabs.List style={{ overflowX: 'auto', overflowY: 'hidden', flexWrap: 'nowrap' }}>{tabs.map((x) => <Tabs.Tab key={x.id} value={x.id} style={{ flexShrink: 0 }}>{x.label}</Tabs.Tab>)}</Tabs.List>
        </Tabs>
      )}
      {Body && <Body key={`${page.id}/${tab?.id}`} />}
    </Stack>
  );
}
