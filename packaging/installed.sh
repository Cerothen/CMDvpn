#!/bin/sh
# After the package is installed or updated. A machine that is already a gateway gets the new version's services at once.
set -e
if [ -e /etc/cmdvpn.conf ]; then exec bash /opt/vpngw/setup.sh --offline; fi
echo "CMDvpn is installed, but does nothing yet. To turn this machine into a VPN gateway, run as root: cmdvpn-setup"
