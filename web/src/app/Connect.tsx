import { Alert, Button, Group, List, Modal, Stack, Tabs, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Copy, Line } from '../kit/parts';
import { useStatus, type Client, type Login } from './api';

interface Ask { /** Blank: any device. */ id?: string; /** Only right after it was made: the one time its password is known. */ login?: Login; /** It was approved because it uses the gateway already. */ already?: boolean }
const Ctx = createContext<(a: Ask) => void>(() => {});
/** Shows how to set up a device for this gateway, with the addresses to enter. */
export const useConnect = () => useContext(Ctx);

const num = (ip: string) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);
const inNet = (ip: string, cidr: string) => { const [net, bits] = cidr.split('/'), size = 2 ** (32 - Number(bits)); return Math.floor(num(ip) / size) === Math.floor(num(net) / size); };
const maskOf = (bits: number) => [0, 1, 2, 3].map((i) => 256 - 2 ** (8 - Math.min(8, Math.max(0, bits - i * 8)))).join('.');
/** Made up by the device itself, as phones do for each Wi-Fi network, and not the one it came with. */
const isPrivate = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) > 0;

const CLOSED = { off: 'This client is switched off, so it has no access until you switch it on.', ended: 'Access has ended for this client. Set a new end in its window first.', hours: 'This client has no access right now, because it is outside its hours.', data: 'This client has reached its data limit, so it has no access until its next period starts.' };
const V6 = 'If your home network has IPv6, turn it off on your router, or some traffic goes around the VPN.';

/** What the MAC address asks of a device: it has to keep showing the one that was entered. */
function macStep(mac: string, own: string, made: string) {
  if (!mac) return [];
  return [isPrivate(mac) ? `${mac} looks like a private address, made up by the device for this network. ${made}` : own];
}

function steps(c: Client | undefined): { id: string; label: string; list: string[]; /** Ways to do the first step, by brand. */ brands?: string[]; note: string[] }[] {
  const mac = c?.mac ?? '';
  return [
    { id: 'windows', label: 'Windows', list: [
      'Press Windows+R, type ncpa.cpl and press Enter. Right-click the connection in use and choose Properties.',
      'Clear the box at Internet Protocol Version 6 (TCP/IPv6).',
      'Select Internet Protocol Version 4 (TCP/IPv4) and press Properties.',
      'Choose "Use the following IP address" and enter the IP address, subnet mask and gateway from above.',
      'Enter the DNS server as the preferred one, and leave the alternate one blank.',
      ...macStep(mac, 'On Wi-Fi, turn off "Random hardware addresses" under Settings > Network & internet > Wi-Fi, and in the properties of this network.', 'Leave "Random hardware addresses" as it is for this network, or turn it off and enter the PC\'s real address in the client.')],
    note: ['If Wi-Fi and a cable are both connected, disconnect the one you didn\'t set up.'] },
    { id: 'iphone', label: 'iPhone', list: [
      'Open Settings > Wi-Fi and tap the (i) beside your network.',
      ...macStep(mac, 'Set Private Wi-Fi Address to Off. Otherwise the iPhone shows another MAC address and is blocked.', 'Set Private Wi-Fi Address to Fixed, not Rotating, and check that the address below it is the same.'),
      'Tap Configure IP > Manual. Enter the IP address and subnet mask from above, and the gateway as Router.',
      'Tap Configure DNS > Manual. Remove the servers listed there and add the DNS server from above.'],
    note: [`Phones can't turn IPv6 off themselves. ${V6}`, 'On mobile data or another Wi-Fi, it doesn\'t use the VPN. Turn off Wi-Fi Assist, at the bottom of the mobile data settings, or it may switch to mobile data while the VPN is down.'] },
    { id: 'android', label: 'Android', list: [
      'Open Settings > Network & internet > Internet and tap the gear beside your network. On Samsung: Settings > Connections > Wi-Fi.',
      ...macStep(mac, 'Under Privacy, choose "Use device MAC". On Samsung, set "MAC address type" to "Phone MAC". Otherwise the phone shows another MAC address and is blocked.', 'Leave the Privacy or "MAC address type" setting as it is, and check that the MAC address shown for this network is the same.'),
      'Edit the network (the pencil, or "View more" on Samsung) and set IP settings to Static.',
      'Enter the IP address, gateway and prefix length from above. Enter the DNS server as DNS 1, and leave DNS 2 blank.'],
    note: [`Phones can't turn IPv6 off themselves. ${V6}`, 'On mobile data or another Wi-Fi, it doesn\'t use the VPN. Turn off switching to mobile data automatically, or it may do that while the VPN is down.'] },
    { id: 'tv', label: 'TV', list: [
      'Open the settings of the network the TV is connected to, and change them from automatic to manual. The names differ by model.',
      'Enter the IP address, subnet mask or prefix length, gateway and DNS server from above.',
      ...macStep(mac, 'If the TV has a setting for a random or private MAC address, turn it off.', 'If the TV has a setting for a random or private MAC address, leave it as it is.')],
    brands: [
      'Google TV and Android TV: Settings > Network & Internet > your network > IP settings > Static.',
      'Samsung: Network Status > IP Settings > Enter manually, for the IP address and for the DNS server.',
      'LG: Network > your connection > Advanced or Edit, and clear "Set Automatically".',
      'Apple TV: Settings > Network > your network > Configure IP and Configure DNS > Manual.'],
    note: ['Some, such as Roku, have no such settings. If your router can give one device its own gateway and DNS server, enter them there instead.', `Most TVs can't turn IPv6 off themselves. ${V6}`] },
  ];
}

function ProxySteps({ c, login }: { c?: Client; login?: Login }) {
  const s = useStatus(), on = s.settings.socks.enabled;
  if (!on) return <Alert color="orange">The SOCKS5 proxy is switched off. Switch it on under Settings &gt; SOCKS5 proxy.</Alert>;
  return (
    <Stack gap="sm">
      <Stack gap={6}>
        <Line label="Type">SOCKS5</Line>
        <Line label="Server">{s.lan ? <Copy value={s.lan.ip} label="the proxy address" /> : 'Not known yet'}</Line>
        <Line label="Port"><Copy value={String(s.settings.socks.port)} label="the port" /></Line>
        {(login || c) && <Line label="Username"><Copy value={login?.user ?? c!.user} label="the username" /></Line>}
        <Line label="Password">{login ? <Copy value={login.pass} label="the password" /> : 'Shown only when it is made'}</Line>
      </Stack>
      {login ? <Text size="sm">Copy the password now. It isn't shown again, but you can make a new one later.</Text> : <Text size="sm">{c ? 'If you no longer have the password, make a new one in the client\'s window.' : 'Each client has its own username and password.'}</Text>}
      <List type="ordered" size="sm" spacing="xs">
        <List.Item>Open the proxy settings of the app itself, not those of the whole device.</List.Item>
        <List.Item>Choose SOCKS5 and enter the values above.</List.Item>
        <List.Item>If the app offers to look up names through the proxy, turn that on. Otherwise its DNS lookups can go out over your home connection.</List.Item>
      </List>
      <Text size="sm" c="dimmed">Only that app uses the VPN, and only for TCP. Chrome, Edge and Firefox can't sign in to a SOCKS5 proxy with their own settings.{c?.ip ? ` This login only works from ${c.ip}.` : ''}</Text>
    </Stack>
  );
}

function Steps({ c, login, already }: { c?: Client; login?: Login; already?: boolean }) {
  const s = useStatus(), lan = s.lan, bits = Number(lan?.own.split('/')[1]);
  const only = !!c && !c.ip && !c.mac, far = !!c?.ip && !!lan && !inNet(c.ip, lan.own);
  const closed = c?.access.why ? CLOSED[c.access.why] : '';
  return (
    <Stack gap="sm">
      {closed && <Alert color="orange">{closed}</Alert>}
      {far && <Alert color="orange">{c.ip} isn't on the gateway's own network, {lan.own}, so the device can't use it as its gateway directly. Move it to that network, or have the router of its own network send its traffic to {lan.ip}. The proxy works from where it is.</Alert>}
      {only && <Text size="sm">This client has no IP or MAC address, so it can only use the proxy. To send everything on a device through the VPN, enter one of them in the client.</Text>}
      {only || far ? <ProxySteps c={c} login={login} /> : !lan ? <Text size="sm">The gateway's address isn't known yet. Try again in a moment.</Text> : (
        <>
          <Text size="sm">{already ? 'This device already uses the gateway. Check that its DNS server and the other settings are right too.' : 'To send everything through the VPN, set these on the device. For one app only, see Proxy.'}</Text>
          <Tabs defaultValue="windows" keepMounted={false}>
            <Tabs.List>{steps(c).map((d) => <Tabs.Tab key={d.id} value={d.id}>{d.label}</Tabs.Tab>)}<Tabs.Tab value="proxy">Proxy</Tabs.Tab></Tabs.List>
            {steps(c).map((d) => (
              <Tabs.Panel key={d.id} value={d.id} pt="sm">
                <Stack gap="sm">
                  <Stack gap={6}>
                    <Line label="IP address">{c?.ip ? <Copy value={c.ip} label="the IP address" /> : `A free one in ${lan.own} that your router doesn't hand out`}</Line>
                    {d.id !== 'android' && <Line label="Subnet mask"><Copy value={maskOf(bits)} label="the subnet mask" /></Line>}
                    {(d.id === 'android' || d.id === 'tv') && <Line label="Prefix length"><Copy value={String(bits)} label="the prefix length" /></Line>}
                    <Line label="Gateway"><Copy value={lan.ip} label="the gateway address" /></Line>
                    <Line label="DNS server"><Copy value={lan.ip} label="the DNS address" /></Line>
                  </Stack>
                  <List type="ordered" size="sm" spacing="xs">{d.list.map((x, i) => <List.Item key={x}>{x}{i === 0 && d.brands && <List size="sm" listStyleType="disc" withPadding mt={4}>{d.brands.map((b) => <List.Item key={b}>{b}</List.Item>)}</List>}</List.Item>)}</List>
                  {d.note.map((x) => <Text key={x} size="sm" c="dimmed">{x}</Text>)}
                </Stack>
              </Tabs.Panel>
            ))}
            <Tabs.Panel value="proxy" pt="sm"><ProxySteps c={c} login={login} /></Tabs.Panel>
          </Tabs>
          {login && s.settings.socks.enabled && <Text size="sm">The login for the proxy is under Proxy. Its password is only shown until you close this, but you can make a new one later.</Text>}
        </>
      )}
      {!c && <Text size="sm">The device also has to be a client. Add it first, or approve it under Clients once it tries to connect.</Text>}
      {s.state === 'connected' && s.publicIp && <Text size="sm">To check it, open a website that shows your IP address, on the device or in the app. It should show {s.publicIp}.</Text>}
    </Stack>
  );
}

export function ConnectWindow({ children }: { children: ReactNode }) {
  const s = useStatus(), [ask, setAsk] = useState<Ask | null>(null), full = useMediaQuery('(max-width: 48em)');
  const c = s.clients.find((x) => x.id === ask?.id), close = () => setAsk(null);
  return (
    <Ctx.Provider value={setAsk}>
      {children}
      <Modal opened={!!ask} onClose={close} title={c ? `Connect "${c.name}"` : 'Connect a device'} size="lg" fullScreen={full} centered zIndex={800} closeOnClickOutside={!ask?.login} closeButtonProps={{ 'aria-label': 'Close' }}>
        {ask && (ask.id && !c ? <Text size="sm">This client has been deleted.</Text> : <Steps c={c} login={ask.login} already={ask.already} />)}
        <Group justify="flex-end" mt="md"><Button onClick={close}>Done</Button></Group>
      </Modal>
    </Ctx.Provider>
  );
}
