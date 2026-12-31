# Installing

Every way ends with the same gateway and web page. Both x86-64 and 64-bit ARM work. Give the gateway a fixed IP address.

| You have | Use |
|---|---|
| Proxmox | [The install script](#on-a-proxmox-host), on the host or [in a container](#in-a-container-you-made-yourself) |
| Debian or another Linux, on a machine only for this | [The package](#on-a-linux-machine-of-its-own) |
| A Linux server that already runs Docker | [Docker Compose](#in-docker) |
| Windows | [A small virtual machine](#on-windows) |

The newest features are in pre-releases before they reach a full release. The Linux packages and the virtual machine are so far only in a
pre-release. [All releases](https://github.com/Cerothen/CMDvpn/releases) lists both kinds.

## On a Proxmox host

In the host's shell, as root:

    bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"

It creates an unprivileged Debian 13 container and does the rest inside it. **Default** asks for a fixed IP, your router's
IP, a root password for SSH and a password for the web page. **Advanced** also asks for the ID, name, bridge, VLAN and storage.

It doesn't change the host's own settings. It downloads a Debian 13 template if you have none.

## In a container you made yourself

Run the same command in the container's console. If `curl` is missing there, use `wget`:

    bash -c "$(wget -qO- https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"

It recognises that it is in an LXC container and first checks that everything needed is set up. It shows how to fix
anything that is missing, and changes nothing until you agree. To only run the checks, put `--check` after the command.

Use a new container that does nothing else, because the gateway's firewall takes it over. It needs:

- Debian 13 and a fixed IP on `eth0`, preferably unprivileged, with 512 MB of memory and a 4 GB disk
- Nesting: `pct set CTID --features nesting=1`
- `/dev/net/tun`, for OpenVPN: `pct set CTID --dev0 /dev/net/tun,mode=0666`

Restart the container after changing either. Also set it to start at boot, which the host installer does for you.

That script won't install on anything else. For Docker, other Linux machines and Windows, see below.

## Without questions, or another version

Every question can be answered beforehand. These go in front of the command:

    YES=1 IP=192.168.1.60/24 GW=192.168.1.1 ROOT_PASSWORD=... WEB_PASSWORD=...

The others are `CTID`, `NAME`, `BRIDGE`, `VLAN`, `STORAGE` and `TEMPLATE_STORAGE`. `REF=v2026.12.27.1430` installs that release.

To install the development version, put `--branch=dev` after the command:

    bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)" --branch=dev

The installer of the version you chose then takes over. Without `--branch` you get `main`, which is the newest release.
You can also copy this folder to the host or container and run `bash install.sh`.

## Pre-releases

New features come out as a pre-release first, and may still have faults. To install one, look up its version under
[Releases](https://github.com/Cerothen/CMDvpn/releases), then:

- **Proxmox or your own container:** put `REF=` and the version in front of the command, such as `REF=v2026.12.30.0054`.
- **Linux package, virtual machine:** download the file from that release.
- **Docker:** add `VERSION=pre` to `.env`.

Turn on **Include pre-releases** under **System > Updates** to hear about later ones too.

## On a Linux machine of its own

A spare computer, a Raspberry Pi with a 64-bit system, or a virtual machine. It becomes the gateway and nothing else, because everything
it sends itself is blocked too, unless it goes through a VPN. Give it a fixed address first. Download the package from the
[newest release that has it](https://github.com/Cerothen/CMDvpn/releases), then:

    sudo apt install ./cmdvpn.deb                      # Debian 13, Ubuntu 25.04, Raspberry Pi OS 13, or newer
    sudo dnf install --nogpgcheck ./cmdvpn.rpm         # Fedora
    sudo pacman -U ./cmdvpn.pkg.tar.zst                # Arch
    sudo apk add --allow-untrusted ./cmdvpn.apk        # Alpine, with the community repository

    sudo cmdvpn-setup

Installing the package changes nothing yet. `cmdvpn-setup` checks the machine, says what is in the way and asks before it sets anything
up. `cmdvpn-setup --check` only checks. It turns off the system's own firewall, such as firewalld or ufw, because the gateway brings one,
and it refuses a machine that also runs Docker or virtual machines. It doesn't touch your SSH settings.

Removing the package keeps the settings in `/etc/vpngw`, `/etc/vpngw-web` and `/etc/vpngw-key`. Traffic stays blocked until you restart the
machine. On Fedora, SELinux can stay on, but that has not been tried yet.

## On Windows

Windows can't do what the gateway needs from its firewall, so there it runs in a small virtual machine: 1 GB of memory, up to 6 GB of disk. It
starts together with the computer, which has to stay on. Use a cable: over Wi-Fi, other devices often can't reach a virtual machine.

**Windows** Pro, Enterprise, Education or Server, with Hyper-V turned on. In PowerShell as administrator:

    irm https://raw.githubusercontent.com/Cerothen/CMDvpn/main/vm/windows.ps1 -OutFile cmdvpn.ps1
    powershell -ExecutionPolicy Bypass -File cmdvpn.ps1

**Windows Home, or any other virtual machine software:** download a disk from the [newest release that has it](https://github.com/Cerothen/CMDvpn/releases):
`cmdvpn-vm-amd64.vmdk` for VirtualBox or VMware, `.vhdx.zip` for Hyper-V, `.qcow2` for QEMU or Proxmox, and the `arm64` ones for ARM. Make
a 64-bit Debian machine with that disk, 1 GB of memory, **EFI turned on, Secure Boot off** and a **bridged** network. Its screen asks four questions
the first time it starts.

There is no Flatpak, because a Flatpak app may not control the system's firewall and network, and the kill switch depends on both.

## In Docker

On a Linux host with Docker Compose and a wired network connection. Docker Desktop and Wi-Fi don't work, because the gateway needs an address
of its own on your network. It runs on x86-64 and 64-bit ARM.

1. In an empty folder, download the compose file:

       curl -fsSLO https://github.com/Cerothen/CMDvpn/releases/latest/download/compose.yaml

2. Beside it, make a file named `.env`:

       GATEWAY_IP=192.168.1.60       # a free address, outside your router's DHCP range
       ROUTER_IP=192.168.1.1
       SUBNET=192.168.1.0/24
       HOST_INTERFACE=eth0           # the host's network port. "ip route show default" names it
       WEB_PASSWORD=...              # 10 or more characters. Remove this line after the first start

3. Run `docker compose up -d` and open `https://GATEWAY_IP`.

- Keep the settings in `compose.yaml` as they are. The kill switch depends on them, and the gateway won't start if it can't be sure of it.
- Docker warns that IPv4 forwarding is disabled. That is intended: the gateway turns it on itself once its firewall is up.
- The Docker host can't reach the gateway's address, and so can't use it. Other devices can. That is how macvlan networks work.
- The gateway doesn't work with `network_mode: service:cmdvpn`. Other containers can use the SOCKS5 proxy if they are on a network that reaches it.
- To run a certain version, add `VERSION=2026.12.27.1430` to `.env`, or `VERSION=pre` for the newest pre-release.

## After installing

Open `https://GATEWAY_IP`. Your browser warns about the certificate because the gateway made its own.

[Getting started](guide/getting-started.md) has the four steps to the first connected device. Look at **System** too: it lists anything missing
on the machine, and how to fix it.

## Updating and maintenance

Install updates under **System > Updates**, or see [Updates](guide/updates.md). [Commands](guide/commands.md) has everything for the
terminal: updating, logs, a new password, and getting back in after you locked yourself out.
