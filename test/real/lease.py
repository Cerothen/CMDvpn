"""Asks for an address by DHCP on eth0, as a device does when it is plugged in, and uses it. Prints the address and the gateway."""
import os, socket, struct, subprocess, sys, time

s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, b'eth0\0')
s.bind(('', 68))
s.settimeout(1)
mac = bytes.fromhex(open('/sys/class/net/eth0/address').read().strip().replace(':', ''))


def ask(options, want):
    xid = os.urandom(4)
    for _ in range(20):
        s.sendto(bytes([1, 1, 6, 0]) + xid + bytes(2) + b'\x80\0' + bytes(16) + mac + bytes(202) + b'\x63\x82\x53\x63' + options + b'\xff', ('255.255.255.255', 67))
        try:
            while True:
                b = s.recv(2048)
                if b[4:8] == xid and bytes([53, 1, want]) in b[240:]:
                    return b
        except TimeoutError:
            pass
    sys.exit('No answer to DHCP')


ip = ask(bytes([53, 1, 1]), 2)[16:20]
b = ask(bytes([53, 1, 3, 50, 4]) + ip, 5)
i, o = 240, {}
while b[i] != 255:
    o[b[i]] = b[i + 2:i + 2 + b[i + 1]]
    i += 2 + b[i + 1]
text = socket.inet_ntoa
for a in (['addr', 'add', f'{text(ip)}/{bin(struct.unpack("!I", o[1])[0]).count("1")}', 'dev', 'eth0'], ['route', 'add', 'default', 'via', text(o[3])]):
    subprocess.run(['ip', *a], check=True)
print(text(ip), text(o[3]), text(o[6]))
