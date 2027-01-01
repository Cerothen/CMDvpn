#!/usr/bin/env python3
"""Pings and DNS lookups through one tunnel, for the controller, which starts it for each job and reads the answer.

Every socket is tied to the tunnel's own device before anything is sent. If that fails, or the tunnel goes away, nothing is sent
at all: there is no other way out, whatever the routes say. Only numbers are accepted as addresses, so nothing is looked up here.

Job, on stdin:  {"dev": "vpn0", "ping": ["10.8.0.1"]}  or  {"dev": "vpn0", "dns": {"server": "10.8.0.1", "name": "example.com", "type": "A"}}
Answer:         {"pings": {"10.8.0.1": [12.3, null]}}  or  {"status": "NOERROR", "ms": 20.1, "answers": [...], ...}  or  {"error": "..."}
"""
import json
import os
import select
import socket
import struct
import sys
import time

TYPES = {'A': 1, 'NS': 2, 'CNAME': 5, 'SOA': 6, 'PTR': 12, 'MX': 15, 'TXT': 16, 'AAAA': 28, 'SRV': 33, 'CAA': 257}
NAMES = {v: k for k, v in TYPES.items()}
STATUS = {0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED'}
COUNT, GAP, WAIT = 5, 0.2, 2.0  # pings to each address, seconds between them, and how long to wait for the last


def tied(dev, kind, proto=0):
    s = socket.socket(socket.AF_INET, kind, proto)
    try:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, dev.encode() + b'\0')
    except OSError:
        s.close()
        raise
    return s


def ping(dev, hosts):
    out = {h: [None] * COUNT for h in hosts}
    socks = {}
    for h in hosts:
        s = tied(dev, socket.SOCK_DGRAM, socket.IPPROTO_ICMP)
        s.setblocking(False)
        try:
            s.connect((h, 0))  # answers from any other address are not passed on
        except OSError:
            s.close()
            continue
        socks[s] = h
    sent = {}
    start = time.perf_counter()
    for n in range(COUNT + 1):
        until = start + (n * GAP if n < COUNT else (COUNT - 1) * GAP + WAIT)
        while True:
            left = until - time.perf_counter()
            if left <= 0 or n == COUNT and all(None not in out[h] for h in socks.values()):
                break
            for s in select.select(list(socks), [], [], left)[0]:
                now = time.perf_counter()
                try:
                    data = s.recv(2048)
                except OSError:
                    continue
                if len(data) < 8 or data[0] != 0:
                    continue
                seq = struct.unpack('!H', data[6:8])[0]
                if (s, seq) in sent and out[socks[s]][seq] is None:
                    out[socks[s]][seq] = round((now - sent[s, seq]) * 1000, 2)
        if n < COUNT:
            for s in socks:
                sent[s, n] = time.perf_counter()
                try:
                    s.send(struct.pack('!BBHHH', 8, 0, 0, 0, n) + os.urandom(48))  # the kernel fills in the number and the checksum
                except OSError:
                    del sent[s, n]
    return {'pings': out}


def encode(name):
    out = b''
    for label in name.rstrip('.').split('.') if name.rstrip('.') else []:
        b = label.encode('ascii')
        if not 0 < len(b) < 64:
            raise ValueError('name')
        out += bytes([len(b)]) + b
    return out + b'\0'


def text(b):
    return ''.join(chr(c) if 32 <= c < 127 else f'\\{c:03d}' for c in b)


def read_name(m, at):
    labels, end, left = [], None, 128
    while True:
        left -= 1
        if left < 0:
            raise ValueError('loop')
        n = m[at]
        if n >= 192:
            end = at + 2 if end is None else end
            at = (n & 63) << 8 | m[at + 1]
        elif n == 0:
            return '.'.join(labels) or '.', at + 1 if end is None else end
        else:
            labels.append(text(m[at + 1:at + 1 + n]))
            at += 1 + n


def value(m, kind, at, size):
    d = m[at:at + size]
    if len(d) != size:
        raise ValueError('short')
    if kind in (1, 28):
        return socket.inet_ntop(socket.AF_INET if kind == 1 else socket.AF_INET6, d)
    if kind in (2, 5, 12):
        return read_name(m, at)[0]
    if kind == 15:
        return f'{struct.unpack("!H", d[:2])[0]} {read_name(m, at + 2)[0]}'
    if kind == 33:
        return ' '.join(map(str, struct.unpack('!HHH', d[:6]))) + ' ' + read_name(m, at + 6)[0]
    if kind == 6:
        a, p = read_name(m, at)
        b, p = read_name(m, p)
        return ' '.join([a, b, *map(str, struct.unpack('!5I', m[p:p + 20]))])
    if kind == 16:
        out, i = b'', 0
        while i < size:
            out += d[i + 1:i + 1 + d[i]]
            i += 1 + d[i]
        return text(out)
    if kind == 257:
        return f'{d[0]} {text(d[2:2 + d[1]])} "{text(d[2 + d[1]:])}"'
    return d.hex()


def parse(m, number, question):
    got, flags, questions, answers = struct.unpack('!HHHH', m[:8])
    if got != number or not flags & 0x8000 or questions != 1 or m[12:12 + len(question)].lower() != question.lower():
        return None
    at, out = 12 + len(question), []
    for _ in range(min(answers, 200)):
        name, at = read_name(m, at)
        kind, _, ttl, size = struct.unpack('!HHIH', m[at:at + 10])
        at += 10
        out.append({'name': name, 'type': NAMES.get(kind, f'TYPE{kind}'), 'ttl': ttl, 'value': value(m, kind, at, size)[:4000]})
        at += size
    return {'status': STATUS.get(flags & 15, f'RCODE{flags & 15}'), 'cut': bool(flags & 0x200), 'answers': out}


def over_tcp(dev, server, query):
    with tied(dev, socket.SOCK_STREAM) as s:
        s.settimeout(4)
        s.connect((server, 53))
        s.sendall(struct.pack('!H', len(query)) + query)
        b = b''
        while len(b) < 2 or len(b) < 2 + struct.unpack('!H', b[:2])[0]:
            more = s.recv(65537)
            if not more:
                raise OSError('closed')
            b += more
        return b[2:]


def lookup(dev, server, name, kind):
    question = encode(name) + struct.pack('!HH', TYPES[kind], 1)
    for _ in range(3):
        number = struct.unpack('!H', os.urandom(2))[0]
        # One question, recursion wanted, and answers of up to 1232 bytes
        query = struct.pack('!HHHHHH', number, 0x0100, 1, 0, 0, 1) + question + b'\0' + struct.pack('!HHIH', 41, 1232, 0, 0)
        with tied(dev, socket.SOCK_DGRAM) as s:
            s.connect((server, 53))
            start = time.perf_counter()
            until = start + 3
            try:
                s.send(query)
                while True:
                    s.settimeout(max(0.01, until - time.perf_counter()))
                    m = s.recv(4096)
                    ms = (time.perf_counter() - start) * 1000
                    # A cut answer may end in the middle of a record, so only its beginning counts.
                    if len(m) >= 12 and m[:2] == query[:2] and m[2] & 2:
                        start = time.perf_counter()
                        m = over_tcp(dev, server, query)
                        ms = (time.perf_counter() - start) * 1000
                    try:
                        r = parse(m, number, question)
                    except (ValueError, IndexError, struct.error):
                        return {'error': 'The DNS server sent an answer that can\'t be read'}
                    if r:
                        return {**r, 'ms': round(ms, 1)}
                    if time.perf_counter() > until:
                        break
            except OSError:  # no answer, or refused
                time.sleep(max(0, min(0.3, until - time.perf_counter())))
    return {'error': 'The DNS server did not answer'}


def main():
    job = json.load(sys.stdin)
    dev = job['dev']
    for ip in job.get('ping', []) + ([job['dns']['server']] if 'dns' in job else []):
        socket.inet_pton(socket.AF_INET, ip)
    try:
        return ping(dev, job['ping']) if 'ping' in job else lookup(dev, job['dns']['server'], job['dns']['name'], job['dns']['type'])
    except PermissionError:
        return {'error': 'Pings are not allowed here. In the container, run: systemctl restart vpngw-net'} if 'ping' in job else {'error': 'The tunnel can\'t be used for this'}
    except OSError:
        return {'error': 'The tunnel closed'}


if __name__ == '__main__':
    print(json.dumps(main()))
