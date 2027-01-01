import { Button, NumberInput, SegmentedControl, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { api, refresh, useStatus, type Status } from '../app/api';
import { portsOf } from '../app/items';
import { info } from '../help/help';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';
import { ItemList } from '../kit/ItemList';
import { PickLink } from '../kit/Links';
import { Option } from '../kit/Option';
import { t } from '../i18n';

type Num = number | string;
type Port = ReturnType<typeof portsOf>[number];
const port = (v: Num) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 65535;

function useRemove() {
  const confirm = useConfirm();
  return async (f: Port) => {
    if (!(await confirm({ title: t('ports.deleteTheForwardedPort', { port: f.port, x: f.proto.toUpperCase() }), body: t('ports.canNoLongerBeReached', { name: f.to }), confirmLabel: t('common.delete'), danger: true }))) return false;
    return act(async () => { await api('forward', { remove: f.id }); await refresh(); }, t('common.deleted'));
  };
}

/** Devices on the home network are reached directly, so only isolated clients need a port from there. */
const usableFrom = (s: Status, side: string) => s.clients.filter((c) => (side === 'home' ? c.port : c.ip));

function PortEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = portsOf(s).find((f) => f.id === id), remove = useRemove();
  const f = useForm<{ side: string; proto: string; port: Num; client: string; toPort: Num; only: string }>({ side: old ? (old.side ?? 'vpn') : 'vpn', only: old?.only?.join(', ') ?? '', proto: old?.proto ?? 'tcp', port: old?.port ?? '', client: old?.client ?? '', toPort: old && old.toPort !== old.port ? old.toPort : '' }, {
    port: (d) => (port(d.port) ? '' : t('ports.enterThePortFromYour')), client: (d) => (usableFrom(s, d.side).some((c) => c.id === d.client) ? '' : t('ports.chooseAClient')), toPort: (d) => (d.toPort === '' || port(d.toPort) ? '' : t('ports.chooseAClientPortFrom')),
  });
  const home = f.d.side === 'home', usable = usableFrom(s, f.d.side);
  const save = async () => {
    if (!(await f.save(async (d) => { await api('forward', { ...d, only: d.only.split(/[\s,]+/).filter(Boolean), ...(old ? { id } : {}) }); await refresh(); }))) return;
    saved(); if (!old) onSaved?.(`${home ? 'home-' : ''}${f.d.proto}-${f.d.port}`); onClose();
  };
  // After a save under another port the old one is gone for a moment while the window closes.
  if (id && !old && !f.dirty) return <EditorWindow title={t('ports.portNotFound')}><Text size="sm">{t('ports.thisPortHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={old ? old.name : t('ports.newForwardedPort')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>{t('common.delete')}</Button>}>
      <Stack gap="sm">
        <Option id="side"><Text size="sm" fw={500} mb={4}>{t('ports.from')}</Text><SegmentedControl aria-label={t('ports.from')} data={[{ value: 'vpn', label: t('ports.theVpn') }, { value: 'home', label: t('ports.homeNetwork') }]} value={f.d.side} onChange={(side) => f.set({ side, client: usableFrom(s, side).some((c) => c.id === f.d.client) ? f.d.client : '' })} /></Option>
        <Text size="sm" c="dimmed">{home ? t('ports.opensAPortOnTheGateway', { ip: s.lan?.ip ?? '' }) : t('ports.onlyWorksIfYourVpn')}</Text>
        <Option id="proto"><Text size="sm" fw={500} mb={4}>{t('common.type')}</Text><SegmentedControl aria-label={t('common.type')} data={[{ value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }]} value={f.d.proto} onChange={(proto) => f.set({ proto })} /></Option>
        <Option id="client"><PickLink kind="client" label={t('common.client')} description={home ? (usable.length ? t('ports.onlyIsolatedClients') : t('ports.noClientIsIsolated')) : usable.length ? t('ports.onlyClientsWithAnIp') : t('ports.noClientHasAnIp')} options={usable.map((c) => ({ value: c.id, label: c.name, hint: c.ip }))} value={f.d.client} error={f.errors.client} onChange={(client) => f.set({ client })} /></Option>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="port"><NumberInput {...(home ? info(t('ports.portOnTheGateway'), t('about.forwardHomePort')) : info(t('ports.portFromTheProvider'), t('about.forwardPort')))} min={1} max={65535} allowDecimal={false} value={f.d.port} error={f.errors.port} onBlur={f.text('port').onBlur} onChange={(v) => f.set({ port: v })} /></Option>
          <Option id="toPort"><NumberInput {...info(t('ports.portOnTheClient'), t('about.forwardTo'))} placeholder={t('common.same')} min={1} max={65535} allowDecimal={false} value={f.d.toPort} error={f.errors.toPort} onBlur={f.text('toPort').onBlur} onChange={(v) => f.set({ toPort: v })} /></Option>
        </SimpleGrid>
        {home && <Option id="only"><TextInput {...info(t('ports.onlyFromThese'), t('about.forwardOnly'))} placeholder={t('ports.everyDeviceAtHome')} {...f.text('only')} /></Option>}
      </Stack>
    </EditorWindow>
  );
}
registerEditor('port', PortEditor);

export function Ports() {
  const s = useStatus(), remove = useRemove();
  return (
    <ItemList kind="port" text={t('ports.fromTheVpnOrHome')} rows={portsOf(s)} empty={t('ports.noPortsAreForwarded')} onRemove={(f) => void remove(f)}
      columns={[
        { key: 'port', title: t('common.port'), card: 'title', value: (f) => f.port },
        { key: 'side', title: t('ports.from'), card: 'line', filter: 'select', value: (f) => (f.side === 'home' ? t('ports.homeNetwork') : t('ports.theVpn')) },
        { key: 'proto', title: t('common.type'), card: 'badge', filter: 'select', value: (f) => f.proto.toUpperCase() },
        { key: 'to', title: t('common.client'), card: 'line', filter: 'text', value: (f) => f.to },
        { key: 'toPort', title: t('ports.portOnTheClient'), card: 'line', value: (f) => f.toPort },
      ]} />
  );
}
