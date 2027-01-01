"""Gives isolated clients their address. Every isolated client has a network of its own with room for one device, so whoever asks there gets
that client's address. The controller (isolated.js) starts this and sends a line of JSON for every change: [{"dev", "ip", "gw"}]."""
import json, selectors, socket, struct, sys

LEASE, ANY = 3600, socket.inet_aton('255.255.255.255')
DISCOVER, OFFER, REQUEST, ACK, NAK, INFORM = 1, 2, 3, 5, 6, 8


def options(b):
    out, i = {}, 0
    while i < len(b) and b[i] != 255:
        if b[i] == 0:
            i += 1
            continue
        if i + 1 >= len(b) or i + 2 + b[i + 1] > len(b):
            break
        out[b[i]] = b[i + 2:i + 2 + b[i + 1]]
        i += 2 + b[i + 1]
    return out


def answer(b, ip, gw):
    """The answer to one request, or None if it isn't for this server."""
    if len(b) < 240 or b[0] != 1 or b[1] != 1 or b[2] != 6 or b[236:240] != b'\x63\x82\x53\x63':
        return None
    o, mine, me = options(b[240:]), socket.inet_aton(ip), socket.inet_aton(gw)
    kind, ciaddr = (o.get(53) or b'\0')[0], b[12:16]
    if kind not in (DISCOVER, REQUEST, INFORM) or kind == REQUEST and o.get(54, me) != me:
        return None
    say = {DISCOVER: OFFER}.get(kind, ACK)
    if kind == REQUEST and (o.get(50) or ciaddr) != mine:  # an address from another network: it has to ask anew
        say = NAK
    opt = bytes([53, 1, say, 54, 4]) + me
    if say != NAK:
        if kind != INFORM:
            opt += bytes([51, 4]) + struct.pack('!I', LEASE)
        opt += bytes([1, 4, 255, 255, 255, 252, 3, 4]) + me + bytes([6, 4]) + me
    yours = mine if say != NAK and kind != INFORM else bytes(4)
    head = bytes([2, 1, 6, 0]) + b[4:8] + bytes(2) + b[10:12] + (ciaddr if say != NAK else bytes(4)) + yours + bytes(4) + bytes(4) + b[28:44] + bytes(192)
    return (head + b'\x63\x82\x53\x63' + opt + b'\xff').ljust(300, b'\0')


def main():
    sel, open_ = selectors.DefaultSelector(), {}
    sel.register(sys.stdin.buffer.raw, selectors.EVENT_READ, None)
    rest = b''
    while True:
        for key, _ in sel.select():
            if key.data is None:
                got = sys.stdin.buffer.raw.read(65536)
                if not got:
                    return  # the controller is gone
                *lines, rest = (rest + got).split(b'\n')
                if not lines:
                    continue
                want = {(c['dev'], c['ip'], c['gw']) for c in json.loads(lines[-1])}
                for c in [c for c in open_ if c not in want]:
                    s = open_.pop(c)
                    sel.unregister(s)
                    s.close()
                for c in want - open_.keys():
                    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                    try:
                        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                        s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, c[0].encode() + b'\0')
                        s.bind(('', 67))
                        s.setblocking(False)
                    except OSError as e:
                        s.close()
                        print(f'{c[0]}: {e.strerror}', flush=True)
                        continue
                    open_[c] = s
                    sel.register(s, selectors.EVENT_READ, c)
            else:
                try:
                    a = answer(key.fileobj.recv(2048), *key.data[1:])
                    if a:
                        key.fileobj.sendto(a, ('255.255.255.255', 68))
                except OSError:
                    pass  # its port went away. The controller says what comes next


if __name__ == '__main__':
    main()
