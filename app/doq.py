#!/usr/bin/env python3
"""DNS over QUIC (RFC 9250) for dns.js, which starts it when a server needs it and sends it one job a line.

Job, on stdin:  {"id": 1, "key": "a", "name": "dns.example", "ip": "192.0.2.1", "port": 853, "from": "", "q": "<base64>"}  or  {"reset": "a"}
Answer:         {"id": 1, "a": "<base64>"}  or  {"id": 1, "e": "why not"}
Nothing is looked up here. Jobs with the same key share a connection.
"""
import asyncio
import base64
import ipaddress
import json
import logging
import os
import re
import ssl
import struct
import sys
import warnings

from aioquic.asyncio.protocol import QuicConnectionProtocol
from aioquic.quic.configuration import QuicConfiguration
from aioquic.quic.connection import QuicConnection
from aioquic.quic.events import ConnectionTerminated, StreamDataReceived, StreamReset

CERTS = os.environ.get('NODE_EXTRA_CA_CERTS')  # the same extra authority as for the other kinds
PLACES = ('/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/cert.pem')
IDLE = 30.0
logging.getLogger('quic').setLevel(logging.CRITICAL)  # every error is in the answer already
warnings.simplefilter('ignore')


class Doq(QuicConnectionProtocol):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.jobs = {}
        self.why = ''
        self.dead = False

    def quic_event_received(self, event):
        if isinstance(event, StreamDataReceived) and event.stream_id in self.jobs:
            buf, done = self.jobs[event.stream_id]
            buf += event.data
            if len(buf) >= 2 and len(buf) >= 2 + struct.unpack('!H', buf[:2])[0]:
                del self.jobs[event.stream_id]
                if not done.done():
                    done.set_result(bytes(buf[2:2 + struct.unpack('!H', buf[:2])[0]]))
            elif event.end_stream or len(buf) > 65537:
                self.fail(event.stream_id, 'It is not a DNS server')
        elif isinstance(event, StreamReset):
            self.fail(event.stream_id, 'It refused the lookup')
        elif isinstance(event, ConnectionTerminated):
            self.dead = True
            self.why = reason(event)
            for s in list(self.jobs):
                self.fail(s, self.why)

    def fail(self, stream, why):
        _, done = self.jobs.pop(stream, (None, None))
        if done and not done.done():
            done.set_exception(RuntimeError(why))

    async def ask(self, q):
        stream = self._quic.get_next_available_stream_id()
        done = asyncio.get_running_loop().create_future()
        self.jobs[stream] = (bytearray(), done)
        self._quic.send_stream_data(stream, struct.pack('!H', len(q)) + q, end_stream=True)
        self.transmit()
        try:
            return await done
        finally:
            self.jobs.pop(stream, None)


def reason(event):
    code, text = event.error_code, event.reason_phrase or ''
    if code == 0x100 + 120:
        return "It doesn't offer DNS over QUIC"
    if 0x100 <= code < 0x200:
        return 'Its certificate is for another name' if any(x in text for x in ("doesn't match", 'ostname', 'subjectAltName')) else 'Its certificate is not trusted' if 'certificate' in text.lower() else 'The encryption failed'
    return 'It closed the connection'


def settings(name):
    c = QuicConfiguration(is_client=True, alpn_protocols=['doq'], idle_timeout=IDLE, server_name=name, verify_mode=ssl.CERT_REQUIRED)
    roots = next((p for p in PLACES if os.path.exists(p)), None)
    data = b''
    for p in (roots, CERTS):
        if p:
            with open(p, 'rb') as f:
                data += f.read()
    data = b''.join(x + b'\n' for x in re.findall(b'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', data, re.S))  # older versions of aioquic take nothing in between
    c.load_verify_locations(cadata=data)
    return c


open_ones = {}


async def connection(job):
    key = job['key']
    have = open_ones.get(key)
    if have and not (have.done() and (have.cancelled() or have.exception() or have.result().dead)):
        return await asyncio.shield(have)

    async def go():
        quic = QuicConnection(configuration=settings(job['name']))
        loop = asyncio.get_running_loop()
        at = (str(ipaddress.IPv4Address(job['ip'])), int(job['port']))
        # Not "connected", so the address it sends from must be given for any tunnel but the default.
        _, p = await loop.create_datagram_endpoint(lambda: Doq(quic), local_addr=(job['from'] or '0.0.0.0', 0))
        p.connect(at)
        try:
            await p.wait_connected()
        except ConnectionError:
            raise RuntimeError(p.why or 'It did not answer') from None
        return p
    task = open_ones[key] = asyncio.ensure_future(go())
    task.add_done_callback(lambda t: t.cancelled() or t.exception())
    return await asyncio.shield(task)


def reset(key):
    task = open_ones.pop(key, None)
    if not task:
        return
    if task.done() and not task.cancelled() and not task.exception():
        p = task.result()
        for s in list(p.jobs):
            p.fail(s, 'It closed the connection')
        p.close()
        p._transport.close()  # at once: nothing more may go through a tunnel that is no longer meant
    else:
        task.cancel()


async def serve(job):
    try:
        try:
            p = await connection(job)
            a = await p.ask(base64.b64decode(job['q']))
        except RuntimeError as e:
            if str(e) != 'It closed the connection':
                raise
            a = await (await connection(job)).ask(base64.b64decode(job['q']))  # servers close unused ones
        out = {'id': job['id'], 'a': base64.b64encode(a).decode()}
    except asyncio.CancelledError:
        out = {'id': job['id'], 'e': 'It closed the connection'}
    except RuntimeError as e:
        out = {'id': job['id'], 'e': str(e)}
    except OSError:
        out = {'id': job['id'], 'e': "It can't be reached through this VPN"}
    except Exception as e:  # noqa: BLE001
        print(f'{type(e).__name__}: {e}', file=sys.stderr, flush=True)
        out = {'id': job['id'], 'e': 'The encryption failed'}
    sys.stdout.write(json.dumps(out) + '\n')
    sys.stdout.flush()


async def main():
    loop = asyncio.get_running_loop()
    lines = asyncio.StreamReader(limit=1 << 20)
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(lines), sys.stdin)
    running = set()
    while True:
        line = await lines.readline()
        if not line:
            return
        job = json.loads(line)
        if 'reset' in job:
            reset(job['reset'])
            continue
        t = asyncio.ensure_future(serve(job))
        running.add(t)
        t.add_done_callback(running.discard)


if __name__ == '__main__':
    asyncio.run(main())
