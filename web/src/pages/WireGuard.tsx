import { Alert, Button, Card, Group, NumberInput, SegmentedControl, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconDownload } from '@tabler/icons-react';
import { useState } from 'react';
import { encode } from 'uqr';
import { api, refresh, useStatus, type Client } from '../app/api';
import { ago } from '../app/format';
import { say } from '../app/gateway';
import { info } from '../help/help';
import { t } from '../i18n';
import { useConfirm } from '../kit/Confirm';
import { act, useForm, useUnsaved } from '../kit/form';
import { Option } from '../kit/Option';
import { Copy, Line } from '../kit/parts';
import { between, SaveBar, saveSettings, type Num } from './Settings';

const IP = /^(\d{1,3}\.){3}\d{1,3}$/, HOST = /^(?=.{4,253}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*\.?$/i;

/** Settings: whether devices may connect with WireGuard, and from where. */
export function WireGuard() {
  const s = useStatus(), now = s.settings.wg;
  const f = useForm<{ enabled: boolean; wgPort: Num; away: boolean; wgHost: string }>({ enabled: now.enabled, wgPort: now.port, away: now.away, wgHost: now.host }, {
    wgPort: (d) => between(d.wgPort, 1024, 65535, t('common.port')),
    wgHost: (d) => (!d.wgHost.trim() || IP.test(d.wgHost.trim()) || HOST.test(d.wgHost.trim()) ? '' : t('settings.enterAnIpAddressSuch')),
  });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('wireguard.forDevicesWhose')}</Text>
        {now.enabled && s.wg.error && <Alert color="red" title={t('wireguard.notRunning')}>{say(s.wg.error)}</Alert>}
        <Option id="wgOn"><Switch label={t('wireguard.on')} checked={f.d.enabled} onChange={(e) => f.set({ enabled: e.currentTarget.checked })} /></Option>
        <Option id="wgAway"><Switch label={t('wireguard.away')} description={t('wireguard.awayNeeds', { port: f.d.wgPort, ip: s.lan?.ip ?? t('common.theGatewayAddress') })} checked={f.d.away} disabled={!f.d.enabled} onChange={(e) => f.set({ away: e.currentTarget.checked })} /></Option>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="wgPort"><NumberInput {...info(t('wireguard.port'), t('about.wgPort'))} min={1024} max={65535} allowDecimal={false} value={f.d.wgPort} error={f.errors.wgPort} onChange={(wgPort) => f.set({ wgPort })} onBlur={f.text('wgPort').onBlur} /></Option>
          <Option id="wgHost"><TextInput {...info(t('wireguard.host'), t('about.wgHost'))} placeholder={s.wg.address || 'home.example.com'} disabled={!f.d.away} {...f.text('wgHost')} /></Option>
        </SimpleGrid>
        {(Number(f.d.wgPort) !== now.port || f.d.wgHost.trim() !== now.host) && s.clients.some((c) => c.wg) && <Text size="sm" c="orange">{t('wireguard.codesKeepTheOld')}</Text>}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings(() => ({ wg: { enabled: d.enabled, port: Number(d.wgPort), away: d.away, host: d.wgHost.trim() } }))} />
    </Card>
  );
}

/** Dark on white in every theme, because cameras need that. */
function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 3 });
  return (
    <svg role="img" aria-label={t('wireguard.qrCode')} viewBox={`0 0 ${size} ${size}`} style={{ width: '100%', maxWidth: 320, borderRadius: 8, alignSelf: 'center' }} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="var(--mantine-color-white)" /><path fill="var(--mantine-color-black)" d={data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')} />
    </svg>
  );
}
/** WireGuard takes the name of the tunnel from the file: at most 15 letters, without spaces. */
export const fileName = (name: string) => `${name.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 15) || 'cmdvpn'}.conf`;
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' })), a = document.createElement('a');
  a.href = url; a.download = fileName(name); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Makes the QR code and file for one client, and shows them this one time. */
export function DeviceCode({ c }: { c: Client }) {
  const s = useStatus(), confirm = useConfirm(), [from, setFrom] = useState<'home' | 'away'>(s.settings.wg.away ? 'away' : 'home'), [conf, setConf] = useState(''), [busy, setBusy] = useState(false);
  if (!s.settings.wg.enabled) return <Alert color="orange">{t('wireguard.isOff')}</Alert>;
  const away = from === 'away' && s.settings.wg.away, lost = away && !s.wg.address;
  const make = async () => {
    if (c.wg && !(await confirm({ title: t('wireguard.replaceTitle', { name: c.name }), body: t('wireguard.replaceBody'), confirmLabel: t('wireguard.replace') }))) return;
    setBusy(true); await act(async () => { const r = await api<{ conf: string }>('deviceCode', { id: c.id, away }); setConf(r.conf); await refresh(); }); setBusy(false);
  };
  if (conf) return (
    <Stack gap="sm">
      <Text size="sm">{t('wireguard.scanIt')}</Text>
      <Qr text={conf} />
      <Group gap="xs"><Button variant="light" leftSection={<IconDownload size={16} />} onClick={() => download(c.name, conf)}>{t('wireguard.download')}</Button></Group>
      <Alert color="orange">{t('wireguard.shownOnce')}</Alert>
    </Stack>
  );
  return (
    <Stack gap="sm">
      {c.wg && <Stack gap={6}><Line label={t('wireguard.lastConnected')}>{c.wg.last ? ago(c.wg.last) : t('wireguard.never')}</Line><Line label={t('wireguard.itsAddress')}><Copy value={c.wg.ip} label={t('common.ipAddress')} /></Line></Stack>}
      {s.settings.wg.away && <SegmentedControl value={from} onChange={(x) => setFrom(x as 'home' | 'away')} data={[{ value: 'away', label: t('wireguard.alsoAway') }, { value: 'home', label: t('wireguard.onlyAtHome') }]} />}
      {lost ? <Alert color="orange">{t('wireguard.addressUnknown')}</Alert> : <Text size="sm" c="dimmed">{t('wireguard.connectsTo', { address: `${away ? s.wg.address : s.lan?.ip}:${s.settings.wg.port}` })}</Text>}
      <Group><Button onClick={() => void make()} loading={busy} disabled={lost}>{c.wg ? t('wireguard.makeNew') : t('wireguard.make')}</Button></Group>
    </Stack>
  );
}
