import type { ReactNode } from 'react';

/** The (i) beside a field: what it does, then its limit. */
export const about = {
  vpnFile: 'Your provider offers this as a WireGuard .conf or an OpenVPN .ovpn file. Commands inside it are never run.',
  clientIp: 'The device\'s address on your network. Give the device a fixed address, or the client stops matching when it changes.',
  clientMac: 'The device\'s hardware address. Only works on the gateway\'s own network, not for devices behind another router.',
  proxyUser: 'What this client signs in to the SOCKS5 proxy with. Leave it blank to have one made.',
  lanNets: 'Other networks at home that may use this gateway, such as another VLAN. Traffic to them stays at home and skips the VPN.',
  homeIp: 'The public address of your internet connection. The leak tests compare with it to notice DNS lookups that come from home.',
  vpnDns: 'Looks up names for your clients, always through the VPN. Left blank, the one your VPN provider gives is used.',
  bootDns: 'Only used to find the VPN server\'s own address before connecting. This is the one thing looked up outside the VPN.',
  proxyPort: 'Where apps reach the proxy on this gateway. From 1024 to 65535.',
  forwardPort: 'The port your VPN provider opened for you. Not every provider offers this.',
  forwardTo: 'The port the app on the client listens on. Leave it blank if it is the same.',
  leakEvery: 'Tests the connection in use without interrupting it. 0 turns it off.',
  speedEvery: 'Downloads up to 50 MB through each VPN without interrupting clients. 0 turns it off.',
  slower: 'How much slower than another VPN the one in use must be before it counts as slow.',
  delay: 'After this time both are tested again. It only switches if the first is still slow.',
  issuer: 'The address of your sign-in provider, exactly as the provider writes it.',
  baseUrl: 'The address you open this page with. The provider sends you back to it.',
  users: 'Usernames or verified email addresses, separated by commas. Nobody else can sign in.',
  groups: 'Group names from the provider, separated by commas. Everyone in them can sign in.',
  oidcIp: 'For a provider at home: the local address of whatever answers for it, such as your reverse proxy. Without it the provider is reached through the VPN, so signing in this way fails while the VPN is down.',
  oidcCa: 'Only needed if the provider\'s certificate comes from a private authority. Paste it as text.',
};

export interface HelpTopic { id: string; title: string; text: ReactNode[] }
/** One topic for each page or tab, under the same name as its address. */
export const help: HelpTopic[] = [
  { id: 'dashboard', title: 'Dashboard', text: [
    'Shows whether client traffic is going through the VPN right now, and anything that needs you.',
    'While the VPN is down or switched off, clients have no internet. They never fall back to your home connection.',
    'Caught by backup block counts packets that got past the main firewall and were stopped by a second, separate one. It should stay at 0. If it doesn\'t, run the leak tests.'] },
  { id: 'vpns', title: 'VPNs', text: [
    'VPNs are tried from top to bottom. If the one in use stops working, the next takes over, and clients are blocked in between.',
    'Changing the order doesn\'t interrupt the VPN in use. After a failover the gateway stays on the VPN that works. Press Use now to go back to another one.',
    'You can rename a VPN at any time. Replacing the file or login of the one in use reconnects it.',
    'A saved VPN file is never shown again, because it holds your keys. To change it, add the new file.'] },
  { id: 'clients', title: 'Clients', text: [
    'Nothing can use the VPN until it is a client. Add one yourself, or point a device at the gateway and approve it here.',
    'A client is known by its IP address, its MAC address or both. If you give both, both must match. With neither, it can only use the SOCKS5 proxy, from any local device that has the login.',
    'The switch turns gateway and proxy access on or off together, and cuts open connections.',
    'A client with an IP or MAC address can\'t open this page or SSH, even while switched off. That can\'t be done for proxy-only clients, because they have no fixed address.'] },
  { id: 'connect', title: 'Connecting a device', text: [
    'To send everything through the VPN, set the gateway\'s address as both the gateway and the DNS server on the device, and turn IPv6 off there.',
    'For one app only, enter the SOCKS5 proxy in that app, with the client\'s login.',
    'A device that has another way out, such as a second gateway, IPv6 or another DNS server at home, can\'t be protected by this gateway.'] },
  { id: 'checks/leaks', title: 'Leak tests', text: [
    'A simulated client inside the gateway sends real traffic, just as a device would, while the VPN is used, cut off, switched or turned off.',
    'Check now doesn\'t interrupt anything. The other tests interrupt the VPN for all clients for up to a few minutes.',
    'Enter your home public IP under Settings, Network. Without it, the test can\'t tell whether DNS lookups come from home.',
    'Check a real device once too. The tests can\'t see how a device itself is set up.'] },
  { id: 'checks/speeds', title: 'Speed tests', text: [
    'Each VPN gets the same download of up to 50 MB. VPNs that aren\'t in use are tested through a separate tunnel that clients can\'t use.',
    'Two VPNs on the same server can\'t be tested side by side. If your provider limits simultaneous connections, allow one more.'] },
  { id: 'checks/schedule', title: 'Schedule', text: [
    'Leak checks and speed tests can run by themselves. Neither interrupts clients.',
    'If the VPN in use is much slower than another, the gateway waits, tests both again and only then switches. Switching blocks clients for a few seconds.'] },
  { id: 'activity', title: 'Activity', text: ['The latest things the gateway did, newest first. Older entries are in the container\'s log: journalctl -u vpngw-net.'] },
  { id: 'system', title: 'System', text: [
    'Checks the tools the gateway uses, the container it runs in, the kill switch and its services.',
    'Each problem says what it affects and how to fix it. Commands are only shown here. Nothing is run for you, and nothing on the Proxmox host is ever changed.',
    'Replace CTID with the number of this container.'] },
  { id: 'settings/network', title: 'Network', text: ['Which networks at home may use the gateway, and your home address for the leak tests.', 'Changing the networks reconnects the VPN.'] },
  { id: 'settings/dns', title: 'DNS', text: [
    'The gateway forwards lookups through the VPN. It doesn\'t run a DNS server and keeps no log.',
    'Lookups that clients send to another DNS server at home are redirected through the VPN too.'] },
  { id: 'settings/proxy', title: 'SOCKS5 proxy', text: ['Lets a single app use the VPN. Each client signs in with its own login.', 'It handles TCP, not UDP, and is open to local devices that have a login.'] },
  { id: 'settings/ports', title: 'Port forwarding', text: ['Sends incoming connections on a VPN port to one of your clients. It only works if your VPN provider gives you an incoming port.', 'The client needs an IP address.'] },
  { id: 'settings/sso', title: 'Single sign-on', text: [
    'Lets you sign in with an OIDC provider, such as Authentik, Authelia or Keycloak. Your web password keeps working, in case the provider is down.',
    'At the provider, create a client with the redirect address shown on the page.'] },
  { id: 'settings/password', title: 'Web password', text: ['Changing it signs everyone out.', 'If you forget it, run vpngw-password in the container.'] },
];
export const helpFor = (page: string, tab?: string) => help.find((h) => h.id === `${page}/${tab}`) ?? help.find((h) => h.id === page || h.id.startsWith(`${page}/`));
