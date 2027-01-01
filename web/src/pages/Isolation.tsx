import { Alert, NativeSelect, NumberInput, SimpleGrid, Stack, Text } from '@mantine/core';
import { useStatus, type Client } from '../app/api';
import { say } from '../app/gateway';
import { info } from '../help/help';
import { Option } from '../kit/Option';
import { t } from '../i18n';

/** Where a client is connected: on the home network as usual, or on a network of its own. */
export interface Place { /** Blank: the home network. */ port: string; /** 0 or blank: none. */ vlan: number | string }
export const placeOf = (c?: Client): Place => ({ port: c?.port ?? '', vlan: c?.vlan || '' });
export const toPlace = (d: Place) => ({ port: d.port, vlan: d.port ? Number(d.vlan) || 0 : 0 });
export const vlanOk = (v: number | string) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 4094;
/** In a few words, such as "VLAN 10 on eth1". */
export const placeText = (c: Pick<Client, 'port' | 'vlan'>) => (c.vlan ? t('isolated.vlanOn', { vlan: c.vlan, port: c.port }) : t('isolated.on', { port: c.port }));

export function PlaceFields({ d, old, set, errors }: { d: Place; old?: Client; set: (x: Partial<Place>) => void; errors: { port?: string; vlan?: string } }) {
  const s = useStatus(), main = s.ports.find((p) => p.main)?.name ?? 'eth0', others = s.ports.filter((p) => !p.main).map((p) => p.name);
  if (old?.port && old.port !== main && !others.includes(old.port)) others.push(old.port);
  const same = old && old.port === d.port && (old.vlan || 0) === (Number(d.vlan) || 0);
  return (
    <Stack gap="sm">
      <SimpleGrid cols={{ base: 1, sm: d.port ? 2 : 1 }}>
        <Option id="port"><NativeSelect {...info(t('isolated.connectsOn'), t('about.clientPort'))} value={d.port} error={errors.port} onChange={(e) => set({ port: e.currentTarget.value })}
          data={[{ value: '', label: t('isolated.mainPort', { port: main }) }, { value: main, label: t('isolated.mainPortVlan', { port: main }) }, ...others.map((p) => ({ value: p, label: t('isolated.otherPort', { port: p }) }))]} /></Option>
        {d.port && <Option id="vlan"><NumberInput {...info(t('isolated.vlan'), t('about.clientVlan'))} min={1} max={4094} allowDecimal={false} hideControls placeholder={d.port === main ? '10' : t('isolated.none')} value={d.vlan} error={errors.vlan} onChange={(vlan) => set({ vlan })} /></Option>}
      </SimpleGrid>
      {d.port && <Text size="sm" c="dimmed">{[t('isolated.onlyReachesItsVpn'), same ? t('isolated.itsAddressIs', { ip: old.ip }) : t('isolated.itGetsAnAddress')].join(' ')}</Text>}
      {same && old.fault && <Alert color="orange">{say(old.fault)}</Alert>}
    </Stack>
  );
}
