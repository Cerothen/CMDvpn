"""A DNS over QUIC server for the tests: doqd.py CERT KEY ADDRESS PORT UPSTREAM [asker]. Passes each question on to UPSTREAM (ip:port), as plain DNS over TCP.
With "asker", a line with the address that asked goes first."""
import asyncio
import struct
import sys

from aioquic.asyncio import serve
from aioquic.asyncio.protocol import QuicConnectionProtocol
from aioquic.quic.configuration import QuicConfiguration
from aioquic.quic.events import StreamDataReceived

cert, key, address, port, upstream, *asker = sys.argv[1:]
host, up_port = upstream.split(':')

running = set()


class Server(QuicConnectionProtocol):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.streams = {}

    def quic_event_received(self, event):
        if isinstance(event, StreamDataReceived):
            buf = self.streams.setdefault(event.stream_id, bytearray())
            buf += event.data
            if event.end_stream:
                t = asyncio.ensure_future(self.answer(event.stream_id, bytes(buf[2:])))
                running.add(t)
                t.add_done_callback(running.discard)

    async def answer(self, stream, q):
        r, w = await asyncio.open_connection(host, int(up_port), local_addr=(address, 0))
        if asker:
            w.write(self._quic._network_paths[0].addr[0].replace('::ffff:', '').encode() + b'\n')
        w.write(struct.pack('!H', len(q)) + q)
        a = await r.readexactly(struct.unpack('!H', await r.readexactly(2))[0])
        w.close()
        self._quic.send_stream_data(stream, struct.pack('!H', len(a)) + a, end_stream=True)
        self.transmit()


async def main():
    c = QuicConfiguration(is_client=False, alpn_protocols=['doq'])
    c.load_cert_chain(cert, key)
    await serve(address, int(port), configuration=c, create_protocol=Server)
    print('ready', flush=True)
    await asyncio.Future()

asyncio.run(main())
