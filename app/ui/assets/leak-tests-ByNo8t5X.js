var e=`# Leak tests

Check that nothing gets out except through the VPN. A simulated client inside the gateway sends real traffic, just as a device would, while the VPN is used, cut off, switched or turned off.

![The leak tests](images/leaks.webp)

## Run a test

**Check now** tests the connection as it is and interrupts nothing.

> **Warning:** The other tests interrupt the VPN for all clients for up to a few minutes.

Run all of them before you point the first device at the gateway, and after changes to the container or your network.

Enter your home public IP, or a dynamic DNS name for it, under **Settings › Network**. Without it, the test can't tell whether DNS lookups come from home. See [Network](network.md).

## Results

Each result opens with the single checks and what they found. If one failed, take devices off this gateway until the tests pass, and look at [System](system.md) for a cause.

## Leak watch

A quick look every few minutes: is the kill switch complete, did the backup block catch anything, and do websites and DNS servers see the VPN. A leak test tries much harder.

## What it can't see

Check a real device once too. The tests can't see how a device itself is set up. See [Connecting a device](connecting-a-device.md#check-it).
`;export{e as default};