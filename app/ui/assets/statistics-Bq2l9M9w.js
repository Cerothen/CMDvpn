var e=`# Statistics

How much data went through the gateway, and which VPNs and clients moved it. Data, time in use and connections are counted for each day.

![The statistics of the last days](images/statistics.webp)

Choose the period at the top. It stays the same while you change tabs.

## Leak watch

If the [leak watch](leak-tests.md) found problems in this period, click its card to see each one: when it was, the VPN in use and what was wrong. The **⋮** menu of a problem has its log and **Mark as false alarm**, which takes it out of the count.

## VPNs

A group that uses [several VPNs at once](groups.md#use-several-vpns-at-once) shows its speed now at the top, and what each of its VPNs carries.

**Time in use** is how long a VPN was the one carrying client traffic. Open a VPN for its speed tests, the public addresses it has had, and when it was in use.

## Clients

Open a client for its data on each day and when it used which VPN. If it uses several at once, its data is split by what each of them carried at that time, which is close but not exact.

## Hostnames

The names clients looked up. They come from the DNS lookups clients send through or to this gateway, and from the proxies. Repeats within 10 seconds count once. Only names are counted, never pages or contents.

Browsers and apps that encrypt their DNS lookups (DoH or DoT) are missing, and so are names a device still remembers.

## What is kept

Hostnames are kept for 7 days and the other statistics for 365. The [activity](activity.md) is kept for 90 days and the application log for 7. Under **Gateway › Settings › Statistics** you can change that, and choose whether hostnames are counted at all. You can also leave out a single client, in its own window.

- Turning counting off keeps what is there until it expires or you delete it.
- Deleting a client deletes its statistics too.
- Everything is kept on the gateway only, in \`/etc/vpngw/stats\`.
`;export{e as default};