import { Alert, List, SimpleGrid, Stack, Tabs, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import { HelpLink } from '../help/help';
import { Copy, CopyBlock, Line } from '../kit/parts';
import { placeText } from '../pages/Isolation';
import { useStatus, type Client } from './api';
import { containerOk, interfaces, isolated } from './connectCommands';
import { t } from '../i18n';

const BRIDGE = /^[A-Za-z][A-Za-z0-9_.-]{0,14}$/;

/** For a client with a network of its own: what to set on the switch, and that the device needs nothing else. */
export function IsolatedSteps({ c }: { c: Client }) {
  const s = useStatus(), main = s.ports.find((p) => p.main)?.name === c.port, [id, setId] = useState(''), [bridge, setBridge] = useState(main ? 'vmbr0' : 'vmbr1');
  const badId = !containerOk(id), badBridge = !BRIDGE.test(bridge), gw = c.ip.replace(/\d+$/, (x) => String(Number(x) - 1)), ports = s.forwards.filter((f) => f.client === c.id && f.side === 'home');
  return (
    <Stack gap="sm">
      <Text size="sm">{t('isolated.thisClientIsIsolated', { place: placeText(c) })}</Text>
      <Tabs defaultValue="container" keepMounted={false}>
        <Tabs.List><Tabs.Tab value="container">{t('isolated.proxmoxContainer')}</Tabs.Tab><Tabs.Tab value="vm">{t('isolated.proxmoxVm')}</Tabs.Tab><Tabs.Tab value="switch">{t('isolated.switch')}</Tabs.Tab></Tabs.List>
        <Tabs.Panel value="container" pt="sm">
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput label={t('connect.containerNumber')} placeholder="105" inputMode="numeric" value={id} onChange={(e) => setId(e.currentTarget.value.trim())} error={id && badId ? t('connect.enterTheNumberOfThe') : undefined} />
              <TextInput label={t('isolated.bridge')} description={t('isolated.theOneTheGateways', { port: c.port })} inputWrapperOrder={['label', 'input', 'description', 'error']} value={bridge} onChange={(e) => setBridge(e.currentTarget.value.trim())} error={badBridge ? t('isolated.enterABridge') : undefined} />
            </SimpleGrid>
            {badId || badBridge ? <Text size="sm" c="dimmed">{t('connect.fillThisInToSeeContainer')}</Text> : (
              <>
                <Text size="sm">{t('connect.runThisOnTheProxmox')}</Text>
                <CopyBlock value={isolated(id, bridge, c.vlan)} />
                <Alert color="orange">{t('isolated.onlyInterface')}<CopyBlock value={interfaces(id)} /></Alert>
              </>
            )}
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="vm" pt="sm">
          <List type="ordered" size="sm" spacing="xs">
            <List.Item>{t('isolated.openTheVm')}</List.Item>
            <List.Item>{c.vlan ? t('isolated.chooseTheBridgeAndTag', { vlan: c.vlan, port: c.port }) : t('isolated.chooseTheBridge', { port: c.port })}</List.Item>
            <List.Item>{t('isolated.removeOtherNetworkDevices')}</List.Item>
          </List>
        </Tabs.Panel>
        <Tabs.Panel value="switch" pt="sm">
          {c.vlan ? (
            <List type="ordered" size="sm" spacing="xs">
              <List.Item>{t('isolated.switchDevicePort', { vlan: c.vlan })}</List.Item>
              <List.Item>{t('isolated.switchGatewayPort', { vlan: c.vlan, port: c.port })}</List.Item>
            </List>
          ) : <Text size="sm">{t('isolated.plugItIn', { port: c.port })}</Text>}
        </Tabs.Panel>
      </Tabs>
      <Text size="sm">{t('isolated.leaveOnAutomatic')}</Text>
      <Stack gap={6}>
        <Line label={t('common.ipAddress')}><Copy value={c.ip} label={t('connect.theIpAddress')} /></Line>
        <Line label={t('connect.subnetMask')}><Copy value="255.255.255.252" label={t('connect.theSubnetMask')} /></Line>
        <Line label={t('common.gateway')}><Copy value={gw} label={t('common.theGatewayAddress')} /></Line>
        <Line label={t('common.dnsServer')}><Copy value={gw} label={t('common.theDnsAddress')} /></Line>
      </Stack>
      <Text size="sm">{ports.length && s.lan ? t('isolated.reachItAt', { list: ports.map((f) => `${s.lan!.ip}:${f.port}`).join(', ') }) : t('isolated.toReachIt')}</Text>
      <HelpLink to="isolated-clients.md" />
    </Stack>
  );
}
