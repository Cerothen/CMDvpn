import { ActionIcon, Alert, AppShell, Avatar, Badge, Breadcrumbs, Button, Group, Menu, NavLink, ScrollArea, Stack, Tabs, Text, Title } from '@mantine/core';
import { useDisclosure, useDocumentTitle, useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconKey, IconLogout, IconMenu2, IconPalette, IconSearch, IconUserCog, IconX } from '@tabler/icons-react';
import { Outlet, useLocation, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { EditorStack, useEditor } from '../kit/EditorStack';
import { HelpLink, HelpTopic } from '../help/help';
import { pageHelp } from '../help/topics';
import { api, signOut, useLive, useStatus } from './api';
import { ConnectWindow } from './Connect';
import { PublicIps } from './Ips';
import { Logo } from './Logo';
import { LoginCard } from './ProxyLogin';
import { Palette } from './Palette';
import { StateBadge } from './state';
import { useThemeChoice } from './theme';
import { THEMES } from './themes';
import { groupOf, pageById, tree } from './tree';
import { t } from '../i18n';

const APP = 'CMDvpn';

export const Shell = () => <LoginCard><ConnectWindow><EditorStack><Frame /></EditorStack></ConnectWindow></LoginCard>;

function Account() {
  const nav = useNavigate(), theme = useThemeChoice();
  return (
    <Menu position="bottom-end" onClose={() => theme.preview(null)}>
      <Menu.Target><ActionIcon variant="subtle" aria-label={t('shell.account')}><Avatar size="sm" radius="xl">A</Avatar></ActionIcon></Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('shell.administrator')}</Menu.Label>
        <Menu.Sub>
          <Menu.Sub.Target><Menu.Sub.Item leftSection={<IconPalette size={14} />}>{t('shell.theme')}</Menu.Sub.Item></Menu.Sub.Target>
          <Menu.Sub.Dropdown mah="70vh" style={{ overflowY: 'auto' }} onMouseLeave={() => theme.preview(null)}>
            {[{ id: '', name: t('shell.sameAsDevice') }, ...THEMES].map((x) => (
              <Menu.Item key={x.id} onMouseEnter={() => theme.preview(x.id)} onFocus={() => theme.preview(x.id)} onClick={() => theme.choose(x.id)} rightSection={theme.chosen === x.id ? <IconCheck size={14} aria-label={t('common.inUse')} /> : undefined}>{x.name}</Menu.Item>
            ))}
          </Menu.Sub.Dropdown>
        </Menu.Sub>
        <Menu.Item leftSection={<IconUserCog size={14} />} onClick={() => void nav({ to: '/$page/$tab', params: { page: 'application', tab: 'personal' } })}>{t('tabs.personal')}</Menu.Item>
        <Menu.Item leftSection={<IconKey size={14} />} onClick={() => void nav({ to: '/$page/$tab', params: { page: 'application', tab: 'password' } })}>{t('common.changePassword')}</Menu.Item>
        <Menu.Item leftSection={<IconLogout size={14} />} onClick={() => void signOut()}>{t('shell.signOut')}</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/** A link such as ?open=vpn:ID opens that item over its page. */
function useOpenLink() {
  const editor = useEditor();
  useEffect(() => {
    const m = /^(vpn|client|group|leak):([\w.-]+)$/.exec(new URLSearchParams(location.search).get('open') ?? '');
    if (!m) return;
    history.replaceState(history.state, '', location.pathname);
    editor.open(m[1], m[2]);
  }, [editor]);
}

function Frame() {
  const [open, { toggle, close }] = useDisclosure(false), [finding, setFinding] = useState(false);
  const nav = useNavigate(), s = useStatus(), { offline } = useLive();
  const at = useParams({ strict: false }) as { page?: string; tab?: string };
  const inHelp = /^\/help(\/|$)/.test(useLocation().pathname);
  const page = pageById(inHelp ? 'help' : at.page ?? 'dashboard');
  const crumbs = [page?.label, page?.tabs?.find((x) => x.id === at.tab)?.label].flatMap((x) => (x ? [t(x)] : []));
  const wide = useMediaQuery('(min-width: 48em)'), group = wide && page && groupOf(page.id);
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
            {/* An icon in the colour of the breadcrumbs, like the search button. Mantine's Burger has hairlines made of backgrounds, which look darker. */}
            <ActionIcon variant="transparent" color="var(--mantine-color-text)" size="lg" ml={-6} onClick={toggle} hiddenFrom="sm" aria-label={t('shell.menu')} aria-expanded={open}>{open ? <IconX size={26} /> : <IconMenu2 size={26} />}</ActionIcon>
            <Group visibleFrom="sm" w={206} gap="xs" wrap="nowrap"><Logo /><Text fw={600} ff="heading" fz={22}>{APP}</Text></Group>
            <Breadcrumbs>{group && <Text size="sm">{t(group)}</Text>}{crumbs.map((c, i) => <Text key={i} size="sm" fw={i === crumbs.length - 1 ? 600 : undefined}>{c}</Text>)}</Breadcrumbs>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <ActionIcon variant="subtle" aria-label={t('common.search')} title="Ctrl+K" onClick={() => setFinding(true)}><IconSearch size={18} /></ActionIcon>
            <Account />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="xs">
        <AppShell.Section grow component={ScrollArea}>
          {tree.map((g) => (
            <div key={g.id}>
              {g.label && <Text size="xs" c="dimmed" tt="uppercase" px="sm" pt="sm" pb={4}>{t(g.label)}</Text>}
              {g.pages.map((p) => (
                <NavLink key={p.id} className="app-nav" component="button" label={t(p.label)} leftSection={<p.icon size={18} />} active={page?.id === p.id} aria-current={page?.id === p.id ? 'page' : undefined}
                  rightSection={p.id === 'clients' && waiting ? <Badge size="sm" variant="light" color="orange" tt="none" title={t('shell.devicesWaitingForApproval')}>{t('shell.waiting', { waiting })}</Badge> : p.id === 'checks' && (s.lastLeak?.leak || s.watch.leak) ? <Badge size="sm" variant="light" color="red" tt="none">{t('common.leakFound')}</Badge> : undefined}
                  onClick={() => { close(); void nav({ to: '/$page', params: { page: p.id } }); }} />
              ))}
            </div>
          ))}
        </AppShell.Section>
        <AppShell.Section p="xs"><Stack gap="xs"><Group gap="xs" wrap="nowrap"><StateBadge s={s} />{s.state !== 'connected' && <Text size="xs" c="dimmed" truncate>{s.profiles.find((p) => p.current)?.name}</Text>}</Group><PublicIps s={s} onGo={close} /></Stack></AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main>
        {offline && <Alert color="orange" mb="md" role="status">{t('shell.theGatewayIsntAnsweringThis')}</Alert>}
        <Outlet />
      </AppShell.Main>
      <Palette opened={finding} setOpened={setFinding} />
    </AppShell>
  );
}

/** A page of the tree: title, help and tabs. */
export function PageView() {
  const at = useParams({ strict: false }) as { page?: string; tab?: string };
  const nav = useNavigate();
  const page = pageById(at.page ?? '');
  // On a phone the tabs scroll sideways: keep the open one in view.
  // The braces matter: newer browsers return a promise here, and React would call it as the effect's clean-up.
  useEffect(() => { void document.querySelector('[role=tab][data-active]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [at.page, at.tab]);
  if (!page) return <Stack align="flex-start"><Title order={2}>{t('shell.pageNotFound')}</Title><Button onClick={() => void nav({ to: '/$page', params: { page: 'dashboard' } })}>{t('shell.openTheDashboard')}</Button></Stack>;
  const tabs = page.tabs ?? [], tab = tabs.find((x) => x.id === at.tab) ?? tabs[0], Body = tab?.render ?? page.render, topic = pageHelp(page.id, tab?.id);
  return (
    <Stack>
      <Group justify="space-between" wrap="nowrap">
        <Title order={2}>{t(page.label)}</Title>
        <HelpLink to={topic} />
      </Group>
      {tab && (
        <Tabs value={tab.id} onChange={(v) => v && void nav({ to: '/$page/$tab', params: { page: page.id, tab: v } })}>
          <Tabs.List style={{ overflowX: 'auto', overflowY: 'hidden', flexWrap: 'nowrap' }}>{tabs.map((x) => <Tabs.Tab key={x.id} value={x.id} style={{ flexShrink: 0 }}>{t(x.label)}</Tabs.Tab>)}</Tabs.List>
        </Tabs>
      )}
      <HelpTopic value={topic}>{Body && <Body key={`${page.id}/${tab?.id}`} />}</HelpTopic>
    </Stack>
  );
}
