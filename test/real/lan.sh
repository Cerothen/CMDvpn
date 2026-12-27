#!/usr/bin/env bash
# The network service of the made-up container: waits for the card and gives it its address.
until [ -e /sys/class/net/eth0 ]; do sleep .02; done
ip link set lo up; ip addr add 192.168.50.60/24 dev eth0; ip link set eth0 up; ip route add default via 192.168.50.1
