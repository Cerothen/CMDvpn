var e=`# Saved logins

A username and password that several VPNs from the same provider share. Save the login once, then choose it for each VPN.

![The list of saved logins](images/logins.webp)

## Add a login

1. Open **VPNs › Saved logins** and press **New saved login**.
2. Enter the username and password from your provider.
3. Under **Used by**, link the VPNs that use it.

You can also make one while you add a VPN: press **New saved login** beside its **Login** field.

To turn the login of a VPN you already have into a saved one, open that VPN and press **Share this login**. You don't need to enter the password again.

Only OpenVPN files that ask for a username and password need a login. WireGuard files hold a key instead.

## Change or delete it

When you change a saved login, every VPN that uses it gets the new one. If the VPN in use is one of them, it reconnects.

Deleting a saved login interrupts nothing. The VPNs that used it keep it as their own.

Passwords are stored encrypted and are never shown again.
`;export{e as default};