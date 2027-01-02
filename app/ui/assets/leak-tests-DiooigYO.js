var e=`# Leak tests

Check that nothing gets out except through the VPN. A simulated client inside the gateway sends real traffic, just as a device would, while the VPN is used, cut off, switched or turned off.

![The leak tests](images/leaks.webp)

## Run a test

**Check now** tests the connection as it is and interrupts nothing.

> **Warning:** The other tests, except **Groups**, interrupt the VPN for all clients for up to a few minutes.

Run all of them before you point the first device at the gateway, and after changes to the container or your network.

Enter your home public IP, or a dynamic DNS name for it, under **Gateway › Settings › Network**. Without it, the test can't tell whether DNS lookups come from home. See [Network](network.md).

## Results

Each result opens with the single checks and what they found. If one failed, take devices off this gateway until the tests pass, and look at [System](system.md) for a cause.

**Mark as false alarm** is for a result that you looked into and judged to be harmless. It stays in the history but no longer counts as a leak: not on the dashboard, and not for a monitor that reads \`/health\`. **Count it again** takes it back. New findings are always reported.

**View log** shows what the gateway logged from a minute before a failed test, and its routes and firewall right after, with a button to copy it all. The leak watch has the same. The newest 30 are kept, on the gateway only.

## Groups

Two tests are about clients that are bound to a [group](groups.md) or a single VPN. A client of a group that comes out through any other VPN counts as a leak.

- **Groups** sends traffic as a client of each group and VPN in use, and checks that websites see the address of the right one. It also checks that a client without any available VPN gets nothing. It interrupts nobody, and is part of the scheduled leak check.
- **Group VPN fails** cuts the tunnel of each group in use. Its clients may only go on through another VPN of the same group. Afterwards they go back.

## Leak watch

A quick look every few minutes: is the kill switch complete, did the backup block catch anything, do websites and DNS servers see the VPN, and are the clients of each group sent to its own VPN. A leak test tries much harder.

If part of the lock in the routing was gone, the numbers after **Missing** are the routing rules that were put back. The firewall blocks traffic on its own in the meantime.

## What it can't see

Check a real device once too. The tests can't see how a device itself is set up. See [Connecting a device](connecting-a-device.md#check-it).
`;export{e as default};