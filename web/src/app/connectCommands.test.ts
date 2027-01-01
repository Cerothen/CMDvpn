import { expect, it } from 'vitest';
import { container, containerOk, linux, windows } from './connectCommands';

const to = { ip: '192.168.70.51', bits: 24, mask: '255.255.255.0', gw: '192.168.70.60' };

it('puts the addresses in every command', () => {
  expect(windows(to)).toContain('static 192.168.70.51 255.255.255.0 192.168.70.60');
  expect(windows(to)).toContain('static 192.168.70.60 primary');
  expect(linux(to)).toContain('ipv4.addresses 192.168.70.51/24 ipv4.gateway 192.168.70.60 ipv4.dns 192.168.70.60');
  expect(container('105', to)).toContain('"$keep,ip=192.168.70.51/24,gw=192.168.70.60" -nameserver 192.168.70.60');
});
it('takes only container numbers, because they go into a command', () => {
  for (const id of ['100', '105', '100000']) expect(containerOk(id)).toBe(true);
  for (const id of ['', '5', '099', '105;reboot', '105 ', '1e5', '-105']) expect(containerOk(id)).toBe(false);
});
