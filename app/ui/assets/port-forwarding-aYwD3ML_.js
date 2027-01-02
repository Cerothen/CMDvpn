var e=`# Port forwarding

Sends incoming connections to one of your clients: from the internet through a VPN, or from your home network to an [isolated client](isolated-clients.md).

## From the VPN

This only works if your VPN provider gives you an incoming port.

1. Open **Gateway › Settings › Port forwarding** and press **New forwarded port**.
2. Leave **From** on **The VPN**, and choose TCP or UDP, as your provider or the app says.
3. Choose the client. It needs an IP address. The port is opened on the VPN that this client uses. **New client** makes one on the spot.
4. Enter the port from the provider.
5. Enter the port on the client if the app there uses another one.

> **Example:** Your provider gives you port 51413. An app on the media server listens on 8080. Enter 51413 as the port from the provider and 8080 as the port on the client.

## From your home network

An isolated client can't be reached from home, except through the ports you forward to it. They open at the gateway's address.

1. Press **New forwarded port** and set **From** to **Home network**.
2. Choose the client and the protocol.
3. Enter a port on the gateway, such as 8443. The gateway's own ports can't be used.
4. Enter the port on the client if it is another one.
5. To let only some devices in, enter their addresses under **Only from these addresses**.

> **Example:** The web page of an isolated service listens on 8080, and the gateway is at 192.168.1.5. Forward 8443 to 8080, and open \`http://192.168.1.5:8443\`.

These ports also work while the VPN is down. They close when the client is switched off. The client sees the address of the device that connects, but can't connect back to it.

## Change or delete a port

Click a port in the list to change it. After you delete one, the client can no longer be reached through it. Deleting a client deletes its forwarded ports too.
`;export{e as default};