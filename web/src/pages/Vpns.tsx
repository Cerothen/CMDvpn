import { ActionIcon, Alert, Badge, Box, Button, Card, Checkbox, Group, Menu, SegmentedControl, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { IconDotsVertical, IconPlus } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { api, refresh, useStatus, type Settings, type Status, type Vpn } from '../app/api';
import { ago, duration, number, size, time } from '../app/format';
import { say } from '../app/gateway';
import { backText, spareText } from '../app/state';
import { Info } from '../help/help';
import { useEditor } from '../kit/EditorStack';
import { act } from '../kit/form';
import { Option } from '../kit/Option';
import { Two } from '../kit/parts';
import { SortableCards, type SortParts } from '../kit/Sortable';
import { t } from '../i18n';
import { noSpeedTest } from './Checks';
import { noPing, pingNow } from './Reach';
import { QuotaBar } from './Limits';
import { saveSettings } from './Settings';
import './VpnBulk';
import './VpnEditor';
import { KIND, useRemoveVpns } from './VpnParts';

function Result({ v, connected }: { v: Vpn; connected: boolean }) {
  if (!v.enabled) return <Badge variant="light" tt="none" color="gray">{t('common.off')}</Badge>;
  if (v.quota?.full) return <Tooltip label={t('vpns.itIsntUsedUntilIts', { to: time(v.quota.to) })} multiline maw={320} events={{ hover: true, focus: true, touch: true }}><Badge variant="light" tt="none" color="orange" tabIndex={0}>{t('vpns.limitReached')}</Badge></Tooltip>;
  if (v.current) return <Badge variant="light" tt="none" color={connected ? 'green' : 'yellow'}>{connected ? t('common.inUse') : t('common.connecting')}</Badge>;
  if (v.result && !v.result.ok) return <Tooltip label={say(v.result.error ?? '')} multiline maw={320} events={{ hover: true, focus: true, touch: true }}><Badge variant="light" tt="none" color="red" tabIndex={0}>{t('common.failed')}</Badge></Tooltip>;
  return <Badge variant="light" tt="none" color={v.result ? 'blue' : 'gray'}>{v.result ? t('vpns.ready') : t('vpns.notTriedYet')}</Badge>;
}

/** What else decides the place of a VPN while the gateway chooses. Its speed is shown beside it. */
function reason(s: Status, r?: Status['ranking'][number]) {
  if (!r) return '';
  const via = s.speed.sources.find((x) => x.id === r.source)?.name ?? '';
  return [!r.mbps || r.source === r.scale ? '' : r.comparable ? t('vpns.countsAs', { via, as: r.as }) : t('vpns.notComparableYet', { via }), r.failing ? t('vpns.failedRecently') : r.mbps ? '' : t('vpns.notTestedYet'), r.drops ? t('vpns.droppedWeek', { count: r.drops }) : ''].filter(Boolean).join('. ');
}

function Row({ v, i, sort, connected, ticked, onTick }: { v: Vpn; ticked: boolean; onTick: (on: boolean) => void; i: number; /** Without a handle, the gateway chooses the order. */ sort: SortParts; connected: boolean }) {
  const editor = useEditor(), remove = useRemoveVpns(), s = useStatus(), mine = !!sort.handle;
  const testing = s.speed.running === v.name, speed = v.speed, rank = s.ranking.find((r) => r.id === v.id), why = reason(s, rank), usual = mine ? speed?.usual : rank?.mbps;
  const turn = (on: boolean) => act(async () => { await api('enableProfile', { id: v.id, on }); await refresh(); });
  return (
      <Group gap="sm" justify="space-between">
        <Group gap="xs" wrap="nowrap" style={{ flex: '1 1 260px', minWidth: 0 }}>
          <Checkbox size="xs" checked={ticked} aria-label={t('vpns.select', { name: v.name })} onChange={(e) => onTick(e.currentTarget.checked)} />
          {sort.handle}
          <Text size="sm" c="dimmed" w={18} ta="right">{i + 1}</Text>
          <Switch checked={v.enabled} disabled={s.tests.running} aria-label={t('vpns.use', { name: v.name })} title={v.enabled ? t('vpns.switchOffItKeepsIts') : t('common.switchOn')} onChange={(e) => void turn(e.currentTarget.checked)} />
          <div style={{ minWidth: 0, opacity: v.enabled ? 1 : .6 }}><Text fw={600} truncate>{v.name}</Text><Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{KIND[v.type]}, {v.server}</Text>{!mine && why && <Text size="xs" c="dimmed">{why}</Text>}</div>
        </Group>
        <Group gap="lg" style={{ flex: '2 1 300px' }}>
          <Box miw={96}>{s.spare?.id === v.id && s.spare.state === 'ready' ? <Badge variant="light" tt="none" color="blue">{t('common.hotSpare')}</Badge> : <Result v={v} connected={connected} />}{v.enabled && v.result && !v.current && <Text size="xs" c="dimmed">{ago(v.result.t)}</Text>}{v.current && v.exit && <Text size="xs" c="dimmed">{v.exit}</Text>}</Box>
          <Box miw={110} fz="sm"><Two sub={testing ? t('vpns.testingNow') : speed?.error ? say(speed.error) : usual ? t('vpns.usuallyMbps', { usual }) : speed?.ms ? t('vpns.msDelay', { ms: speed.ms }) : t('vpns.noSpeedTestYet')}>{speed?.error ? t('vpns.speedTestFailed') : speed?.mbps ? t('common.mbps', { mbps: speed.mbps }) : t('vpns.speedUnknown')}</Two>{v.ping.now && <Text size="xs" c="dimmed">{t('reach.pingMs', { ms: number(v.ping.now.ms) })}</Text>}</Box>
          <Box miw={90} fz="sm"><Two sub={t('common.up2', { tx: size(v.tx) })}>{t('common.down2', { rx: size(v.rx) })}</Two><QuotaBar limit={v.limit} quota={v.quota} /></Box>
          <Box miw={90} fz="sm"><Two sub={t('vpns.inUse')}>{duration(v.ms)}</Two></Box>
        </Group>
        <Group gap={4} wrap="nowrap" ml="auto">
          {sort.arrows}
          <Button size="compact-sm" variant="light" onClick={() => editor.open('vpn', v.id)}>{t('common.edit')}</Button>
          <Menu position="bottom-end">
            <Menu.Target><ActionIcon variant="subtle" aria-label={t('vpns.moreActionsFor', { name: v.name })}><IconDotsVertical size={16} /></ActionIcon></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => editor.open('vpnstats', v.id)}>{t('common.statistics')}</Menu.Item>
              <Menu.Item disabled={!!noSpeedTest(s) || v.quota?.full} title={noSpeedTest(s) || undefined} onClick={() => void act(async () => { await api('speedNow', { id: v.id }); await refresh(); })}>{t('common.testSpeed')}</Menu.Item>
              <Menu.Item disabled={!!noPing(s) || v.quota?.full} title={noPing(s) || undefined} onClick={() => void pingNow(v)}>{t('reach.ping')}</Menu.Item>
              <Menu.Item disabled={!s.enabled || !v.enabled || v.quota?.full || v.current || s.tests.running} onClick={() => void act(async () => { await api('use', { id: v.id }); await refresh(); })}>{t('vpns.useNow')}</Menu.Item>
              <Menu.Item color="red" onClick={() => void remove([v])}>{t('common.delete')}</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>
  );
}

/** Closes every tunnel at once, and keeps them closed until it is switched on again. */
export function AllVpns() {
  const s = useStatus(), turn = (on: boolean) => act(async () => { await api(on ? 'connect' : 'disconnect'); await refresh(); });
  return <Switch label={t('vpns.allVpns')} title={s.enabled ? t('vpns.switchOffToCloseEvery') : t('vpns.switchOnToConnectAgain')} checked={s.enabled} onChange={(e) => void turn(e.currentTarget.checked)} style={{ flexShrink: 0 }} />;
}

const ORDERS = () => [{ value: 'best', label: t('vpns.bestConnection') }, { value: 'mine', label: t('vpns.myOrder') }];
/** Which VPN to use, and whether the next one waits connected. */
function Choice() {
  const s = useStatus(), best = s.settings.order === 'best', set = (part: Partial<Settings>) => void act(() => saveSettings(() => part));
  return (
    <Card withBorder>
      <Stack gap="sm">
        <Option id="order">
          <SegmentedControl aria-label={t('vpns.whichVpnToUse')} data={ORDERS()} value={s.settings.order} onChange={(v) => set({ order: v as Settings['order'] })} />
          <Text size="sm" c="dimmed" mt={6}>{best ? t('vpns.theGatewayTestsTheSpeed') : t('vpns.triedFromTopToBottom')}{s.failback && ` ${backText(s.failback)}`}</Text>
          {s.failback?.state === 'picked' && <Button mt="xs" size="compact-sm" variant="light" onClick={() => void act(async () => { await api('auto'); await refresh(); }, t('vpns.theGatewayChoosesAgain'))}>{t('vpns.letTheGatewayChooseAgain')}</Button>}
        </Option>
        <Option id="spare">
          <Group gap={4} wrap="nowrap"><Switch label={t('vpns.keepTheNextVpnConnected')} checked={s.settings.spare} onChange={(e) => set({ spare: e.currentTarget.checked })} /><Info text={t('about.spare')} /></Group>
          {s.spare && <Text size="sm" c="dimmed" mt={6}>{s.state !== 'connected' ? t('vpns.itConnectsOnceAVpn') : s.spare.state === 'none' ? s.spare.error ? t('vpns.noneRightNow', { error: say(s.spare.error) }) : t('vpns.noneRightNowItNeeds') : `${spareText(s.spare)}.`}</Text>}
        </Option>
      </Stack>
    </Card>
  );
}

export function Vpns() {
  const s = useStatus(), editor = useEditor(), remove = useRemoveVpns(), [ids, setIds] = useState<string[] | null>(null), [ticked, setTicked] = useState<string[]>([]);
  const known = s.profiles.map((p) => p.id).join();
  useEffect(() => { setIds(null); }, [known]); // the gateway's own order wins as soon as it is known
  const best = s.settings.order === 'best', place = (p: Vpn) => { const n = s.ranking.findIndex((r) => r.id === p.id); return n < 0 ? s.profiles.length : n; };
  const list = best ? [...s.profiles].sort((a, b) => place(a) - place(b)) : ids ? ids.flatMap((id) => s.profiles.find((p) => p.id === id) ?? []) : s.profiles;
  const chosen = list.filter((p) => ticked.includes(p.id)), all = chosen.length === list.length;
  const move = async (from: number, to: number) => {
    if (from < 0 || to < 0 || from === to) return;
    const next = list.map((p) => p.id); next.splice(to, 0, ...next.splice(from, 1)); setIds(next);
    if (await act(async () => { await api('orderProfiles', { ids: next }); await refresh(); })) return;
    setIds(null);
  };
  return (
    <Stack>
      {!s.enabled && <Alert color="orange" title={t('vpns.allVpnsAreSwitchedOff')}>{t('vpns.everyTunnelIsClosedAnd')}</Alert>}
      <Choice />
      <Group justify="space-between"><Text size="sm" c="dimmed">{[best ? t('vpns.bestFirst') : '', t('vpns.oneThatIsSwitchedOff')].filter(Boolean).join(' ')}</Text><Group><Option id="allVpns"><AllVpns /></Option><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('vpn', null)}>{t('vpns.addVpns')}</Button></Group></Group>
      {!list.length && <Card withBorder><Text size="sm" c="dimmed" ta="center" py="md">{t('vpns.noVpnYetAddOne')}</Text></Card>}
      {list.length > 0 && (
        <Group gap="md" mih={26} px="sm">
          <Checkbox size="xs" label={chosen.length ? t('common.selected', { n: chosen.length }) : t('vpns.selectAll')} aria-label={t('vpns.selectAll')} checked={all} indeterminate={!all && chosen.length > 0} onChange={() => setTicked(all ? [] : list.map((p) => p.id))} />
          {chosen.length > 0 && <Group gap="xs"><Button size="compact-sm" variant="light" onClick={() => (chosen.length > 1 ? editor.open('vpnbulk', chosen.map((p) => p.id).join()) : editor.open('vpn', chosen[0].id))}>{t('common.edit')}</Button><Button size="compact-sm" variant="light" color="red" onClick={() => void remove(chosen)}>{t('common.delete')}</Button><Button size="compact-sm" variant="subtle" onClick={() => setTicked([])}>{t('common.clearSelection')}</Button></Group>}
        </Group>
      )}
      <SortableCards items={list} onMove={best ? undefined : (from, to) => void move(from, to)}>
        {(v, i, sort) => <Row v={v} i={i} sort={sort} connected={s.state === 'connected'} ticked={ticked.includes(v.id)} onTick={(on) => setTicked((x) => (on ? [...x, v.id] : x.filter((y) => y !== v.id)))} />}
      </SortableCards>
    </Stack>
  );
}
