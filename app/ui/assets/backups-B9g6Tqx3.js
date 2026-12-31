var e=`# Backups

After each change, the gateway keeps a backup of the settings, for the newest 30 changes. Changes within 10 seconds of each other share one.

## Roll back

Choose a backup and press **Roll back**. It shows what will change first, and can be undone the same way.

- The VPN only reconnects if its own settings change. Client access changes at once.
- The web password, the statistics and the **All VPNs** switch stay as they are.
- You are warned if the older settings would lock out the device you are using.
- What you delete stays in the backups until 30 newer changes push it out.

Backups are only on this gateway, with the keys, passwords and tokens in them encrypted. For a new container, or in case this one is lost, export a file.

## Export and import

**Export** makes one file with all settings. It asks for your web password.

> **Warning:** The file holds your VPN keys, passwords and alert tokens and isn't encrypted, so keep it somewhere safe.

**Import** replaces everything except the web password and the statistics. Clients keep their proxy passwords. On another network, check the clients' IP addresses afterwards.

The language and theme you chose belong to your browser and aren't in the file.
`;export{e as default};