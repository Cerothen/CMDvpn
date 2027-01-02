var e=`# Alerts

Send you a message when something needs you, so that you don't have to look at this page.

![The list of alerts](images/alerts.webp)

## Add an alert

1. Press **New alert** and choose the service, such as ntfy, Telegram, Discord, Fluxer or email.
2. Fill in what the service needs, such as a topic or a token.
3. Under **Tell me when**, choose what you want to hear about.
4. Press **Save**, then **Send test** in the list to see if it arrives.

If your service isn't listed, choose **Custom**. It takes an Apprise URL, which covers more than a hundred services.

## What you are told

| Event | When |
| --- | --- |
| A leak is caught | The leak watch or a leak test found something wrong |
| All VPNs are down | No VPN works, and when one works again. The same for a [group](groups.md) that clients are bound to |
| The VPN switches | The gateway, or a group, went to another VPN by itself |
| A new device is waiting for approval | Once for each device |
| A new version is out | Once for each version, and how an automatic update went |

You get one message for each event, not one for every check or try. The leak tests interrupt the VPN on purpose, so only the leaks they find are sent. The messages are in English.

## While no VPN works

A service on the internet is only reached through the VPN. What happens while no VPN works is sent once one does, for up to three days.

To hear about an outage while it lasts, use a service at home, such as your own ntfy, Gotify, Fluxer or Home Assistant. It is reached directly on your network. If you enter it by name, add its local IP address.

## What the service sees

The service you choose sees the text: names of your VPNs, and the IP and MAC addresses of new devices. Your home address is left out.

Tokens, passwords and webhook addresses are stored encrypted and are never shown again.
`;export{e as default};