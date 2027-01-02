#!/usr/bin/env python3
"""Runs Ookla's own Speedtest tool for the controller. CMDvpn neither contains nor installs it: its license doesn't allow passing it on.

It has a user of its own, so that the routing and the firewall can keep it in one tunnel, whatever it tries, and so that it never gets near the
VPN keys. This listens on a Unix socket, keeps nothing and decides nothing. The controller only asks for a test after someone accepted Ookla's terms.
"""
import json
import os
import shutil
import socketserver
import subprocess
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


def answer(job):
    now = version()
    if job.get('cmd') == 'version':
        return {'version': now}
    if not now:
        return MISSING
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
