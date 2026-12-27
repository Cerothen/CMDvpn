import type { ReactNode } from 'react';

/** The (i) beside a field: what it does, then its limit. */
export const about = {
  vpnFile: 'Your provider offers this as a WireGuard .conf or an OpenVPN .ovpn file. Commands inside it are never run.',
  savedLogin: 'Several VPNs from one provider often share a username and password. Save them once, and change them in one place.',
  clientIp: 'The device\'s address on your network. Give the device a fixed address, or the client stops matching when it changes.',
  clientMac: 'The device\'s hardware address. Only works on the gateway\'s own network, not for devices behind another router.',
  until: 'Access ends by itself at this time, and open connections are cut. The client stays in the list, so you can give it access again. Leave it blank for no end.',
  hours: 'Outside these hours the client has no internet through this gateway, and open connections are cut when they end.',
  proxyUser: 'What this client signs in to the SOCKS5 proxy with. Leave it blank to have one made.',
  lanNets: 'Other networks at home that may use this gateway, such as another VLAN. Traffic to them stays at home and skips the VPN.',
  homeIp: 'The public address of your internet connection. The leak tests compare with it to notice DNS lookups that come from home. A hostname is looked up through the VPN before each test. It must lead straight to your home, not to a proxy such as Cloudflare\'s, and whatever keeps it up to date must not use the VPN.',
  vpnDns: 'Looks up names for your clients, always through the VPN. Left blank, the one your VPN provider gives is used. If it stops answering, a backup is used until it works again.',
  bootDns: 'Only used to find the VPN server\'s own address before connecting. This is the one thing looked up outside the VPN.',
  proxyPort: 'Where apps reach the proxy on this gateway. From 1024 to 65535.',
  forwardPort: 'The port your VPN provider opened for you. Not every provider offers this.',
  forwardTo: 'The port the app on the client listens on. Leave it blank if it is the same.',
  leakEvery: 'Tests the connection in use without interrupting it. 0 turns it off.',
  speedEvery: 'Tests each VPN with the main provider, without interrupting clients. VPNs that are switched off are left out.',
  sourceUrl: 'The direct address of a big file, best 100 MB or more. A page with a download button doesn\'t work.',
  sourceSize: 'How much of the file is fetched, for at most 10 seconds. A fast connection needs more to reach its full speed. From 5 to 1000 MB.',
  sourceHost: 'Your own server on the internet, or a public one. Lists of public iperf3 servers are easy to find. One at home can\'t be reached through a VPN.',
  sourcePort: 'iperf3 uses 5201 unless told otherwise.',
  sourcePortTo: 'Public servers often answer on several ports, such as 5201 to 5210, because each serves one visitor at a time. If one is busy, up to three others are tried. Leave it blank for a single port.',
  sourceSecs: 'The server sends as fast as it can for this long, so a fast connection uses a lot of data: 5 seconds at 1 Gbps is about 600 MB. From 1 to 30.',
  leakWatch: 'A quick look at the kill switch, the backup block, the public address and DNS. If the kill switch is damaged, it is loaded again at once. 0 turns it off.',
  quietHour: 'The hour of the day in which clients used the least over the last two weeks. It is 04:00 until there are three days to go by.',
  timezone: 'Used for times of day and for the days in the statistics. Taken from your browser the first time.',
  backAfter: 'How long the higher VPN has to keep working before the gateway goes back to it. If it drops again within an hour of going back, this time doubles.',
  backEvery: 'Each try connects to the higher VPN beside the one in use, which clients don\'t notice.',
  backWait: 'Holds the switch until clients use less than 1 Mbps for two minutes. After this many hours it switches anyway. 0 switches at once.',
  keepNames: 'Counts are kept for each client and day, not the time of each visit. From 1 to 400 days.',
  keep: 'Data, time in use and connections for each day. From 7 to 1825 days.',
  slower: 'How much slower than the best other VPN the one in use must be before the gateway thinks of switching.',
  delay: 'After this time both are tested again. It only switches if the one in use is still slower.',
  spare: 'If the VPN in use drops, the spare takes over in seconds, without connecting first. Clients are still blocked in between, and never get out another way. It takes up one more connection at your VPN provider all the time.',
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
    'With Best connection, the gateway decides which VPN to use. It ranks them by the speed in recent tests. Each time a VPN dropped in the last week costs it a fifth, and one that failed in the last hour comes last. A new VPN is tested about a minute after you add it.',
    'With My order, VPNs are tried from top to bottom, and you decide the order.',
    'Either way, if the VPN in use stops working, the next takes over, and clients are blocked in between. With a hot spare that takes a few seconds, because the next VPN is connected already.',
    'The hot spare can\'t be on the same server as the VPN in use. It uses one more connection at your provider, and speed tests use another for a moment.',
    'All VPNs closes every tunnel at once: the one in use, the hot spare and any being tested. Clients stay blocked, and nothing connects again until you switch it on, not even after a restart.',
    'Use the switch to leave a VPN out without removing it or changing the order. It isn\'t connected, tested or used for failover until you switch it on again.',
    'Changing the order doesn\'t interrupt the VPN in use. Press Use now to go to another one yourself.',
    'You can rename a VPN at any time. Replacing the file or login of the one in use reconnects it.',
    'A saved VPN file is never shown again, because it holds your keys. To change it, add the new file.'] },
  { id: 'vpns/logins', title: 'Saved logins', text: [
    'For VPNs from the same provider that share a username and password. Save the login once, then choose it for each VPN, here or in the VPN\'s own window.',
    'When you change a saved login, every VPN that uses it gets the new one. If the VPN in use is one of them, it reconnects.',
    'To turn the login of a VPN you already have into a saved one, open that VPN and press Share this login. You don\'t need to enter the password again.',
    'Deleting a saved login interrupts nothing. The VPNs that used it keep it as their own.',
    'Only OpenVPN files that ask for a username and password need a login. WireGuard files hold a key instead.',
    'Passwords are stored encrypted and are never shown again.'] },
  { id: 'vpns/back', title: 'Switching', text: [
    'With Best connection, a VPN that works is only left when another is clearly faster in two speed tests, some time apart. After a failover the VPNs are tested again after the same time.',
    'With My order, the gateway can go back to a VPN higher in the list: once that one has kept working for a while, once a day, or never. It does that after a failover.',
    'The higher VPN is tried through a separate tunnel that clients can\'t use. Clients are only blocked for the few seconds of the switch itself.',
    'If it drops again within an hour of going back, it has to work twice as long the next time, up to a day.',
    'It doesn\'t leave a VPN you picked with Use now, unless you allow that.',
    'Two VPNs on the same server can\'t be tried side by side. Those are only gone back to with the once a day setting. If your provider limits simultaneous connections, allow one more.'] },
  { id: 'statistics', title: 'Statistics', text: [
    'Data, time in use and connections are counted for each day. Open a VPN for the public addresses it has had, or a client for when it used which VPN.',
    'Time in use is how long a VPN was the one carrying client traffic.',
    'Hostnames come from the DNS lookups clients send through or to this gateway, and from the proxy. Repeats within 10 seconds count once. Only names are counted, never pages or contents.',
    'Browsers and apps that encrypt their DNS lookups (DoH or DoT) are missing from the hostnames, and so are names a device still remembers.',
    'Deleting a client deletes its statistics too.'] },
  { id: 'settings/statistics', title: 'Statistics settings', text: ['How long statistics are kept, and whether hostnames are counted. You can also leave out a single client, in its own window. Turning counting off here keeps what is there until it expires or you delete it.'] },
  { id: 'clients', title: 'Clients', text: [
    'Nothing can use the VPN until it is a client. Add one yourself, or point a device at the gateway and approve it here.',
    'A client is known by its IP address or its MAC address. Only one is needed. If you enter both, the device must match both. With neither, it can only use the SOCKS5 proxy, from any local device that has the login.',
    'The switch turns gateway and proxy access on or off together, and cuts open connections.',
    'Access can also end at a time you choose, or only be open at certain hours. Set that in the client\'s window, or choose how long when you approve a device. When access ends, open connections are cut within a few seconds, and automatic approval doesn\'t let the device back in.',
    'With "Approve new devices automatically", any device that uses the gateway becomes a client by itself, known by its MAC address. Devices this page was opened from are left out, because they would lose access to it. To keep a device out, switch it off: a deleted one is approved again when it comes back.',
    'A client with an IP or MAC address can\'t open this page or SSH, even while switched off. That can\'t be done for proxy-only clients, because they have no fixed address.'] },
  { id: 'connect', title: 'Connecting a device', text: [
    'To send everything through the VPN, set the gateway\'s address as both the gateway and the DNS server on the device, and turn IPv6 off there.',
    'For one app only, enter the SOCKS5 proxy in that app, with the client\'s login.',
    'A device that has another way out, such as a second gateway, IPv6 or another DNS server at home, can\'t be protected by this gateway.'] },
  { id: 'checks/leaks', title: 'Leak tests', text: [
    'A simulated client inside the gateway sends real traffic, just as a device would, while the VPN is used, cut off, switched or turned off.',
    'The leak watch is a quick look every few minutes: is the kill switch complete, did the backup block catch anything, and do websites and DNS servers see the VPN. A leak test tries much harder.',
    'Check now doesn\'t interrupt anything. The other tests interrupt the VPN for all clients for up to a few minutes.',
    'Enter your home public IP, or a dynamic DNS name for it, under Settings, Network. Without it, the test can\'t tell whether DNS lookups come from home.',
    'Check a real device once too. The tests can\'t see how a device itself is set up.'] },
  { id: 'checks/speeds', title: 'Speed tests', text: [
    'Each VPN gets the same test, from the provider you choose. To test only one VPN, choose it here or use Test speed in its menu under VPNs. VPNs that aren\'t in use are tested through a separate tunnel that clients can\'t use.',
    'Two VPNs on the same server can\'t be tested side by side. If your provider limits simultaneous connections, allow one more.'] },
  { id: 'checks/providers', title: 'Speed test providers', text: [
    'A provider is where a speed test downloads from: a file on a website, or an iperf3 server. Add your own, or use a built-in one.',
    'The main provider is used for the automatic tests, and only its results decide which VPN is best. Results of different providers can\'t be compared, because one may be nearer or faster than another. After you choose another main provider, the VPNs are tested again.',
    'The test always runs inside the VPN, so a server at home can\'t be used. iperf3 measures the download, from the server to you.',
    'If you change a provider\'s address or amount, its earlier results stop counting.'] },
  { id: 'checks/schedule', title: 'Schedule', text: [
    'Leak checks, the leak watch and speed tests run by themselves. None of them interrupts clients.',
    'Speed tests run once a day in the quietest hour unless you choose another time. If the VPN is down then, that day is left out.',
    'With Best connection, the results decide which VPN is used. See VPNs, Switching.'] },
  { id: 'activity', title: 'Activity', text: ['The latest things the gateway did, newest first. Older entries are in the container\'s log: journalctl -u vpngw-net.'] },
  { id: 'system/status', title: 'System', text: [
    'Checks the tools the gateway uses, the container it runs in, the kill switch and its services.',
    'Each problem says what it affects and how to fix it. Commands are only shown here. Nothing is run for you, and nothing on the Proxmox host is ever changed.',
    'Replace CTID with the number of this container.'] },
  { id: 'system/updates', title: 'Updates', text: [
    'Looks for a newer version on GitHub, through the VPN, when you open the page. Nothing is installed until you press Install.',
    'The download is checked against its checksum. If the new version doesn\'t start, the old one is put back.',
    'In the container, the command update does the same. update --branch=dev switches to the development version, and update --branch=main back to releases.'] },
  { id: 'system/backup', title: 'Export and import', text: [
    'The file holds your VPN keys and passwords and isn\'t encrypted, so keep it somewhere safe. Clients keep their proxy passwords.',
    'Importing replaces everything except the web password and the statistics. On another network, check the clients\' IP addresses afterwards.'] },
  { id: 'settings/network', title: 'Network', text: ['Which networks at home may use the gateway, and your home address for the leak tests.', 'Changing the networks reconnects the VPN.'] },
  { id: 'settings/dns', title: 'DNS', text: [
    'If the DNS server stops answering, a backup one is used through the same VPN: 1.1.1.1 or 9.9.9.9. If none answers, the next VPN takes over.',
    'The gateway forwards lookups through the VPN. It doesn\'t run a DNS server. For the statistics it counts which names clients look up, unless you turn that off under Statistics.',
    'Lookups that clients send to another DNS server at home are redirected through the VPN too.'] },
  { id: 'settings/proxy', title: 'SOCKS5 proxy', text: ['Lets a single app use the VPN. Each client signs in with its own login.', 'It handles TCP, not UDP, and is open to local devices that have a login.'] },
  { id: 'settings/ports', title: 'Port forwarding', text: ['Sends incoming connections on a VPN port to one of your clients. It only works if your VPN provider gives you an incoming port.', 'The client needs an IP address.'] },
  { id: 'settings/sso', title: 'Single sign-on', text: [
    'Lets you sign in with an OIDC provider, such as Authentik, Authelia or Keycloak. Your web password keeps working too, unless you turn it off.',
    'To turn the password off, first sign in through the provider. If the provider stops working later, run vpngw-password-on in the container. Changing these settings also turns it back on.',
    'At the provider, create a client with the redirect address shown on the page.'] },
  { id: 'settings/password', title: 'Web password', text: ['Changing it signs everyone out.', 'If you forget it, run vpngw-password in the container.', 'Exporting settings asks for it, even when signing in with it is turned off.'] },
];
export const helpFor = (page: string, tab?: string) => help.find((h) => h.id === `${page}/${tab}`) ?? help.find((h) => h.id === page || h.id.startsWith(`${page}/`));
