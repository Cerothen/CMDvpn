var e=`# Port forwarding

Sends incoming connections on a VPN port to one of your clients. It only works if your VPN provider gives you an incoming port.

## Add a port

1. Open **Settings › Port forwarding** and press **New forwarded port**.
2. Choose TCP or UDP, as your provider or the app says.
3. Choose the client. It needs an IP address. The port is opened on the VPN that this client uses. **New client** makes one on the spot.
4. Enter the port from the provider.
5. Enter the port on the client if the app there uses another one.

> **Example:** Your provider gives you port 51413. An app on the media server listens on 8080. Enter 51413 as the port from the provider and 8080 as the port on the client.

Click a port in the list to change it. After you delete one, the client can no longer be reached through it. Deleting a client deletes its forwarded ports too.
`;export{e as default};