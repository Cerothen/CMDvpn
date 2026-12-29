var e=`# Backups

After each change, the gateway keeps a backup of the settings. Changes within 10 seconds of each other share one.

## Roll back

Choose a backup and press **Roll back**. It shows what will change first, and can be undone the same way.

Backups are only on this gateway, with the keys, passwords and tokens in them encrypted. For a new container, or in case this one is lost, export a file.

## Export and import

**Export** makes one file with all settings. It asks for your web password.

> **Warning:** The file holds your VPN keys, passwords and alert tokens and isn't encrypted, so keep it somewhere safe.

**Import** replaces everything except the web password and the statistics. Clients keep their proxy passwords. On another network, check the clients' IP addresses afterwards.

The language and theme you chose belong to your browser and aren't in the file.
`;export{e as default};