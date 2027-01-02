#!/usr/bin/env python3
"""Runs Ookla's own Speedtest tool for the controller. CMDvpn neither contains nor installs it: its license doesn't allow passing it on.

It has a user of its own, so that the routing and the firewall can keep it in one tunnel, whatever it tries, and so that it never gets near the
VPN keys. This listens on a Unix socket, keeps nothing and decides nothing. The controller only asks for a test after someone accepted Ookla's terms.
"""
import json
import os
import shutil
import socket
import socketserver
import ssl
import struct
import subprocess
import time
from http.server import BaseHTTPRequestHandler

SOCK = os.environ.get('OOKLA_SOCK', '/run/vpngw-speed/speed.sock')
PATH = os.environ.get('OOKLA_PATH', '/usr/local/bin:/usr/bin:/bin')
ENV = {'PATH': PATH, 'HOME': os.path.dirname(SOCK), 'LC_ALL': 'C.UTF-8'}
MISSING = {'error': 'Ookla Speedtest is not installed. Open it under Speed test providers to see how', 'missing': True}


def tool(*args, timeout):
    return subprocess.run([shutil.which('speedtest', path=PATH) or 'speedtest', *args], env=ENV, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)


def version():
    """Another tool has the same name: speedtest-cli, which isn't Ookla's."""
    try:
        first = tool('--version', timeout=10).stdout.decode(errors='replace').strip().split('\n')[0]
    except (OSError, subprocess.TimeoutExpired):
        return ''
    return first[:60] if 'Ookla' in first else ''


def read(out):
    """One JSON object per line: the result, and what went wrong."""
    said = []
    for line in out.decode(errors='replace').split('\n'):
        try:
            o = json.loads(line)
        except ValueError:
            o = {'error': line.split('[error]', 1)[1]} if '[error]' in line else None
        if not isinstance(o, dict):
            continue
        down = o.get('download')
        if o.get('type') == 'result' and isinstance(down, dict) and down.get('bandwidth', 0) > 0:
            return {'bps': down['bandwidth'] * 8, 'bytes': down.get('bytes', 0), 'ms': (o.get('ping') or {}).get('latency', 0)}
        why = str(o.get('error') or (o.get('message') if o.get('level') in ('error', 'warning') else '') or '').strip()
        if why and why not in said:  # the last one only sums up, and the reason comes before it
            said.append(why)
    if any('(403)' in x for x in said):  # its website does that to addresses it takes for robots
        return {'error': 'Ookla Speedtest failed: Ookla refuses the public address of this VPN (403)'}
    return {'error': f"Ookla Speedtest failed: {'; '.join(said)[:400]}" if said else 'Ookla Speedtest gave no result'}


def text(path, most=2000):
    try:
        with open(path, errors='replace') as f:
            return f.read(most).strip()
    except OSError as e:
        return f'cannot be read: {e.strerror}'


def asked(server, name):
    """The way musl asks, which most static programs use: for both kinds of address at once, from one socket."""
    question = b''.join(bytes([len(x)]) + x.encode() for x in name.split('.')) + b'\0'
    out, kinds = [], {1: 'A', 28: 'AAAA'}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.bind(('0.0.0.0', 0))
        start = time.monotonic()
        for k in kinds:
            s.sendto(struct.pack('!HHHHHH', k, 0x0100, 1, 0, 0, 0) + question + struct.pack('!HH', k, 1), (server, 53))
        while len(out) < 2 and time.monotonic() - start < 4:
            s.settimeout(max(0.01, start + 4 - time.monotonic()))
            try:
                m, sender = s.recvfrom(4096)
            except socket.timeout:
                break
            if len(m) >= 12:
                out.append(f'{kinds.get(m[1], "?")} from {sender[0]}:{sender[1]}: code {m[3] & 15}, {struct.unpack("!H", m[6:8])[0]} answers, {len(m)} bytes, {(time.monotonic() - start) * 1000:.0f} ms')
    return '; '.join(out) or 'no answer'


def tried(what, do):
    start = time.monotonic()
    try:
        r = do()
    except Exception as e:  # whatever it is, it is what we want to know
        r = f'{type(e).__name__}: {e}'
    return f'{what}: {r} ({(time.monotonic() - start) * 1000:.0f} ms)'


def source(to):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((to, 53))
        return s.getsockname()[0]


def secure(name):
    with socket.create_connection((name, 443), 6) as s, ssl.create_default_context().wrap_socket(s, server_hostname=name) as t:
        return f'{t.version()} with {t.getpeername()[0]}'


def kind():
    with open(shutil.which('speedtest', path=PATH), 'rb') as f:
        m = f.read(8192)
    return next((x.decode() for x in (b'ld-linux', b'ld-musl') if x in m), 'static') + f', {os.path.getsize(f.name)} bytes, {f.name}'


def why():
    """What the tool found here, looked at from its own place: as its user, in its service, while its way is open."""
    name, conf = 'www.speedtest.net', text('/etc/resolv.conf')
    servers = [x.split()[1] for x in conf.split('\n') if x.startswith('nameserver') and len(x.split()) > 1]
    out = [f'User {os.getuid()}, {version()}', tried('Program', kind), f'/etc/resolv.conf:\n{conf}', '/etc/hosts:\n' + text('/etc/hosts'), 'Names come from: ' + '; '.join(x for x in text('/etc/nsswitch.conf').split('\n') if x.startswith('hosts'))]
    for x in servers[:3]:
        out += [tried(f'Own address towards {x}', lambda: source(x)), tried(f'{name}, asked of {x}', lambda: asked(x, name))]
    out += [tried(f'{name}, looked up by the system', lambda: ', '.join(sorted({x[4][0] for x in socket.getaddrinfo(name, 443, proto=socket.IPPROTO_TCP)}))), tried(f'Secure connection to {name}', lambda: secure(name))]
    try:
        p = tool('--accept-license', '--accept-gdpr', '--format=json', '--progress=no', '-vvv', timeout=40)
        said = (p.stderr + b'\n' + p.stdout).decode(errors='replace').strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        said = f'{type(e).__name__}'
    return '\n'.join(out) + '\n\nThe tool, asked to say more:\n' + said[:20000]


def answer(job):
    now = version()
    if job.get('cmd') == 'version':
        return {'version': now}
    if not now:
        return MISSING
    if job.get('cmd') == 'why':
        return {'text': why()}
    try:
        p = tool('--accept-license', '--accept-gdpr', '--format=json', '--progress=no', timeout=80)
    except subprocess.TimeoutExpired:
        return {'error': 'Ookla Speedtest took too long'}
    return read(p.stdout + b'\n' + p.stderr)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            out = answer(json.loads(self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 10000))))
        except (OSError, ValueError):
            out = {'error': 'Ookla Speedtest could not be started'}
        out = json.dumps(out).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


if __name__ == '__main__':
    if os.path.exists(SOCK):
        os.remove(SOCK)
    with Server(SOCK, Handler) as s:
        os.chmod(SOCK, 0o660)
        s.serve_forever()
