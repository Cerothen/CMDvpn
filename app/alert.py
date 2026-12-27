#!/usr/bin/env python3
"""Sends alerts with Apprise, for the controller. Runs as its own user, and keeps and decides nothing.

It listens on a Unix socket and starts itself again for each alert, so that Apprise only takes up memory while it is needed.
What it may reach is up to the firewall: the internet through the VPN, and at home only the addresses of the alert services there.
"""
import json
import os
import subprocess
import sys

HOME = os.environ.get('APPRISE_HOME', '/opt/vpngw-apprise')
SOCK = os.environ.get('ALERT_SOCK', '/run/vpngw-alert/alert.sock')


def send(job):
    import logging
    import socket

    sys.path.insert(0, HOME)
    try:
        import apprise
    except ImportError as e:
        return {'error': f'Apprise is not installed ({e.name} is missing). See System', 'missing': True}

    # A server at home is known by its address there: whatever name is asked for, this is the answer, and nothing is looked up.
    look, fixed = socket.getaddrinfo, job.get('ip')

    def lookup(host, port, family=0, *a, **k):  # IPv6 is blocked, so trying it would only take time
        return look(fixed or host, port, socket.AF_INET, *a, **k)
    socket.getaddrinfo = lookup

    said = []

    class Keep(logging.Handler):
        def emit(self, record):
            said.append(record.getMessage())
    log = logging.getLogger('apprise')
    log.handlers = [Keep(logging.WARNING)]
    log.setLevel(logging.WARNING)
    log.propagate = False

    # No pictures, since the service would fetch those from somewhere else. A redirect could take a token to another server.
    asset = apprise.AppriseAsset(app_id='CMDvpn', app_desc='CMDvpn alerts', app_url='https://github.com/Cerothen/CMDvpn', image_url_mask='', image_url_logo='', http_redirects=False, async_mode=False, storage_mode='memory')
    try:
        target = apprise.Apprise.instantiate(job['url'], asset=asset, suppress_exceptions=False)
    except Exception as e:  # noqa: BLE001 - every service has errors of its own
        return {'error': str(e) or 'Apprise doesn\'t accept this'}
    if not target:
        return {'error': 'Apprise doesn\'t know this service, or something in the address is missing or wrong'}
    if job.get('check'):
        return {'ok': True, 'service': str(target.service_name)}
    target.socket_connect_timeout = target.socket_read_timeout = 12.0
    if target.notify(title=job['title'], body=job['body'], notify_type=job.get('type', 'info'), body_format='text'):
        return {'ok': True}
    return {'error': '. '.join(dict.fromkeys(s.strip().rstrip('.') for s in said))[:400] or 'The service did not accept the message'}


def serve():
    import socketserver
    from http.server import BaseHTTPRequestHandler

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 100000))
            try:
                p = subprocess.run([sys.executable, '-I', __file__, 'send'], input=body, stdout=subprocess.PIPE, timeout=45, check=True)
                json.loads(p.stdout)
                out = p.stdout
            except subprocess.TimeoutExpired:
                out = b'{"error": "The service did not answer in time"}'
            except (subprocess.CalledProcessError, ValueError):
                out = b'{"error": "Apprise stopped unexpectedly. See the log of vpngw-alert"}'
            self.send_response(200)
            self.send_header('Content-Length', str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        def log_message(self, *a):
            pass

    class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        daemon_threads = True

    if os.path.exists(SOCK):
        os.remove(SOCK)
    with Server(SOCK, Handler) as s:
        os.chmod(SOCK, 0o660)
        s.serve_forever()


if __name__ == '__main__':
    if sys.argv[1:] == ['send']:
        answer, real = None, sys.stdout
        sys.stdout = sys.stderr  # whatever a service prints is not the answer
        answer = send(json.load(sys.stdin))
        real.write(json.dumps(answer))
    else:
        serve()
