#!/bin/sh
# Before the package is removed. Debian passes "remove" or "upgrade", Fedora 0 or 1, and Arch and Alpine a version, only when removing.
case "${1:-}" in upgrade|deconfigure|failed-upgrade|1) exit 0 ;; esac
[ ! -e /etc/cmdvpn.conf ] || bash /opt/vpngw/scripts.sh remove
