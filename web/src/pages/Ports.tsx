import { Button, NumberInput, SegmentedControl, SimpleGrid, Stack, Text } from '@mantine/core';
import { api, refresh, useStatus } from '../app/api';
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

function PortEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = portsOf(s).find((f) => f.id === id), usable = s.clients.filter((c) => c.ip), remove = useRemove();
  const f = useForm<{ proto: string; port: Num; client: string; toPort: Num }>({ proto: old?.proto ?? 'tcp', port: old?.port ?? '', client: old?.client ?? '', toPort: old && old.toPort !== old.port ? old.toPort : '' }, {
    port: (d) => (port(d.port) ? '' : t('ports.enterThePortFromYour')), client: (d) => (usable.some((c) => c.id === d.client) ? '' : t('ports.chooseAClient')), toPort: (d) => (d.toPort === '' || port(d.toPort) ? '' : t('ports.chooseAClientPortFrom')),
  });
  const save = async () => {
    if (!(await f.save(async (d) => { await api('forward', { ...d, ...(old ? { id } : {}) }); await refresh(); }))) return;
    saved(); if (!old) onSaved?.(`${f.d.proto}-${f.d.port}`); onClose();
  };
  // After a save under another port the old one is gone for a moment while the window closes.
  if (id && !old && !f.dirty) return <EditorWindow title={t('ports.portNotFound')}><Text size="sm">{t('ports.thisPortHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={old ? old.name : t('ports.newForwardedPort')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>{t('common.delete')}</Button>}>
      <Stack gap="sm">
        <Option id="proto"><Text size="sm" fw={500} mb={4}>{t('common.type')}</Text><SegmentedControl aria-label={t('common.type')} data={[{ value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }]} value={f.d.proto} onChange={(proto) => f.set({ proto })} /></Option>
        <Option id="client"><PickLink kind="client" label={t('common.client')} description={usable.length ? t('ports.onlyClientsWithAnIp') : t('ports.noClientHasAnIp')} options={usable.map((c) => ({ value: c.id, label: c.name, hint: c.ip }))} value={f.d.client} error={f.errors.client} onChange={(client) => f.set({ client })} /></Option>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="port"><NumberInput {...info(t('ports.portFromTheProvider'), t('about.forwardPort'))} min={1} max={65535} allowDecimal={false} value={f.d.port} error={f.errors.port} onBlur={f.text('port').onBlur} onChange={(v) => f.set({ port: v })} /></Option>
          <Option id="toPort"><NumberInput {...info(t('ports.portOnTheClient'), t('about.forwardTo'))} placeholder={t('common.same')} min={1} max={65535} allowDecimal={false} value={f.d.toPort} error={f.errors.toPort} onBlur={f.text('toPort').onBlur} onChange={(v) => f.set({ toPort: v })} /></Option>
        </SimpleGrid>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('port', PortEditor);

export function Ports() {
  const s = useStatus(), remove = useRemove();
  return (
    <ItemList kind="port" text={t('ports.onlyWorksIfYourVpn')} rows={portsOf(s)} empty={t('ports.noPortsAreForwarded')} onRemove={(f) => void remove(f)}
      columns={[
        { key: 'port', title: t('common.port'), card: 'title', value: (f) => f.port },
        { key: 'proto', title: t('common.type'), card: 'badge', filter: 'select', value: (f) => f.proto.toUpperCase() },
        { key: 'to', title: t('common.client'), card: 'line', filter: 'text', value: (f) => f.to },
        { key: 'toPort', title: t('ports.portOnTheClient'), card: 'line', value: (f) => f.toPort },
      ]} />
  );
}
