var e=`# Sign-in

This page is protected by the web password. You can also sign in with a provider of your own.

## Web password

Change it under **Application › Settings › Password**. Changing it signs everyone out.

If you forget it, run this in the container:

\`\`\`
cmdvpn password
\`\`\`

Exporting settings asks for the web password, even when signing in with it is turned off.

## Single sign-on

Lets you sign in with an OIDC provider, such as Authentik, Authelia or Keycloak.

1. At the provider, create a client with the redirect address shown under **Application › Settings › Single sign-on**.
2. Enter the issuer, client ID and client secret from the provider.
3. Enter who may sign in, as users or groups. Nobody else can.
4. Press **Save**. The gateway checks that the provider answers.

Your web password keeps working too, unless you turn it off.

For a provider at home, also enter the local IP address of whatever answers HTTPS for it, such as your reverse proxy. Without that, the provider is reached through the VPN, so you can't sign in that way while no VPN works.

## Turn the password off

First sign in through the provider. Then turn off **Allow signing in with the password**. If the provider stops working later, run this in the container:

\`\`\`
cmdvpn password-on
\`\`\`

Changing the single sign-on settings also turns the password back on.

## A device can't open the page

A [client](clients.md) with an IP or MAC address can't open this page. If you locked yourself out that way, run \`cmdvpn unlock\` in the container.
`;export{e as default};