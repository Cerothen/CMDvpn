<#
.SYNOPSIS
Installs CMDvpn on Windows, as a small virtual machine in Hyper-V.
.DESCRIPTION
In PowerShell as administrator:
  irm https://raw.githubusercontent.com/Cerothen/CMDvpn/main/vm/windows.ps1 -OutFile cmdvpn.ps1; powershell -ExecutionPolicy Bypass -File cmdvpn.ps1
Needs Windows Pro, Enterprise, Education or Server, 64-bit, with Hyper-V turned on, and a cable to your home network: over Wi-Fi, other
devices usually can't reach a virtual machine. On Windows Home, use the .vmdk file of the release in VirtualBox (see docs/install.md).
.PARAMETER Ip
The gateway's address, such as 192.168.1.60/24. Outside your router's DHCP range.
.PARAMETER Router
Your router's address.
.PARAMETER WebPassword
Password for the web page, 10 or more characters.
.PARAMETER RootPassword
Password for the machine's own screen and SSH. Leave it out to allow neither.
.PARAMETER Switch
The Hyper-V switch to use. Without it, an external one is used, or made on the network card you choose.
.PARAMETER Version
A release such as v2026.12.27.1430. Without it, the newest.
.PARAMETER Disk
A cmdvpn-vm-*.vhdx.zip that you already have, instead of downloading it.
#>
param([string]$Ip, [string]$Router, [string]$WebPassword, [string]$RootPassword, [string]$Switch, [string]$Version, [string]$Disk, [string]$Name = 'CMDvpn', [switch]$Yes)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
function Fail($text) { Write-Host "Error: $text" -ForegroundColor Red; exit 1 }
function Ask($value, $question, $check, [switch]$Secret) {
  while ($true) {
    if (-not $value) {
      if ($Yes) { Fail "nothing was given for: $question" }
      if ($Secret) { $value = [Net.NetworkCredential]::new('', (Read-Host "$question" -AsSecureString)).Password; if ([Net.NetworkCredential]::new('', (Read-Host 'Type it again' -AsSecureString)).Password -cne $value) { Write-Host 'They did not match.'; $value = ''; continue } }
      else { $value = Read-Host $question }
    }
    $wrong = & $check $value; if (-not $wrong) { return $value }
    if ($Yes) { Fail "${question}: $wrong" }
    Write-Host $wrong -ForegroundColor Yellow; $value = ''
  }
}
$isIp = { param($x) $a = $null; $x -match '^\d+\.\d+\.\d+\.\d+$' -and [Net.IPAddress]::TryParse($x, [ref]$a) }
$goodIp = { param($x) $p = "$x" -split '/'; if ($p.Count -ne 2 -or -not (& $isIp $p[0]) -or $p[1] -notmatch '^\d+$' -or [int]$p[1] -lt 8 -or [int]$p[1] -gt 30) { 'Write it like 192.168.1.60/24' } }
$goodRouter = { param($x) if (-not (& $isIp $x)) { 'Write it like 192.168.1.1' } }
$goodPassword = { param($x) if ($x.Length -lt 10) { 'Use at least 10 characters.' } elseif ($x -match '[\r\n]') { 'Use one line.' } }

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Fail 'start PowerShell with "Run as administrator" and try again' }
if (-not (Get-Command New-VM -ErrorAction SilentlyContinue) -or -not (Get-Service vmms -ErrorAction SilentlyContinue)) {
  Fail "Hyper-V is not turned on. On Windows Pro, Enterprise or Education, run this, restart, and try again:`n  Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V -All`nWindows Home doesn't have it. Use VirtualBox there, see https://github.com/Cerothen/CMDvpn/blob/main/docs/install.md"
}
if (Get-VM -Name $Name -ErrorAction SilentlyContinue) { Fail "there already is a virtual machine called $Name. It updates itself, from its web page" }

$Ip = Ask $Ip 'Address for the gateway, such as 192.168.1.60/24' $goodIp
$Router = Ask $Router "Your router's address, such as 192.168.1.1" $goodRouter
$WebPassword = Ask $WebPassword 'Password for the web page' $goodPassword -Secret
if ($RootPassword) { $RootPassword = Ask $RootPassword 'Password for root' $goodPassword -Secret }
if (-not $Switch) {
  $external = @(Get-VMSwitch -SwitchType External)
  if ($external.Count) { $Switch = $external[0].Name }
  else {
    $cards = @(Get-NetAdapter -Physical | Where-Object Status -eq 'Up'); if (-not $cards.Count) { Fail 'no network card is connected' }
    $card = $cards | Where-Object { $_.PhysicalMediaType -notmatch '802.11' } | Select-Object -First 1; if (-not $card) { $card = $cards[0]; Write-Host 'Only Wi-Fi is connected. Other devices may not be able to reach the gateway over it.' -ForegroundColor Yellow }
    Write-Host "This makes a Hyper-V switch on $($card.Name) ($($card.InterfaceDescription)). Your network drops for a few seconds."
    if (-not $Yes -and (Read-Host 'Go on? [y/N]') -notmatch '^y') { Write-Host 'Nothing was changed.'; exit 1 }
    New-VMSwitch -Name 'CMDvpn network' -NetAdapterName $card.Name -AllowManagementOS $true | Out-Null; $Switch = 'CMDvpn network'
  }
}

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
$file = "cmdvpn-vm-$arch.vhdx.zip"; $folder = Join-Path (Get-VMHost).VirtualHardDiskPath $Name; $vhd = Join-Path $folder "$Name.vhdx"
if (Test-Path $vhd) { Fail "$vhd already exists. Move it away first" }
$temp = Join-Path ([IO.Path]::GetTempPath()) "cmdvpn-$PID"; New-Item -ItemType Directory $temp | Out-Null
try {
  if (-not $Disk) {
    [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
    $from = 'https://github.com/Cerothen/CMDvpn/releases/' + $(if ($Version) { "download/$Version" } else { 'latest/download' }); $Disk = Join-Path $temp $file
    Write-Host 'Downloading the virtual machine'
    Invoke-WebRequest -UseBasicParsing "$from/$file" -OutFile $Disk; Invoke-WebRequest -UseBasicParsing "$from/SHA256SUMS" -OutFile (Join-Path $temp 'sums')
    $want = Get-Content (Join-Path $temp 'sums') | Where-Object { $_.EndsWith("  $file") } | ForEach-Object { $_.Substring(0, 64) }
    if (-not $want -or (Get-FileHash $Disk -Algorithm SHA256).Hash -ne $want) { Fail 'the download does not match its checksum' }
  }
  Write-Host 'Making the virtual machine'
  Expand-Archive $Disk $temp; New-Item -ItemType Directory -Force $folder | Out-Null; Move-Item (Join-Path $temp '*.vhdx') $vhd
  # The answers go onto the boot partition. The first start reads them, sets everything up and deletes them.
  $disk0 = Mount-VHD $vhd -Passthru
  try {
    $boot = Get-Partition -DiskNumber $disk0.DiskNumber | Where-Object GptType -eq '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}'; $path = Join-Path $temp 'boot'; New-Item -ItemType Directory $path | Out-Null
    Add-PartitionAccessPath -DiskNumber $disk0.DiskNumber -PartitionNumber $boot.PartitionNumber -AccessPath $path
    $lines = @("IP=$Ip", "ROUTER=$Router", "WEB_PASSWORD=$WebPassword"); if ($RootPassword) { $lines += "ROOT_PASSWORD=$RootPassword" }
    [IO.File]::WriteAllText((Join-Path $path 'cmdvpn.txt'), (($lines -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
    Remove-PartitionAccessPath -DiskNumber $disk0.DiskNumber -PartitionNumber $boot.PartitionNumber -AccessPath $path
  } finally { Dismount-VHD $vhd }
  New-VM -Name $Name -Generation 2 -MemoryStartupBytes 1GB -VHDPath $vhd -SwitchName $Switch | Out-Null
  Set-VM -Name $Name -ProcessorCount ([Math]::Min(2, [Environment]::ProcessorCount)) -StaticMemory -AutomaticStartAction Start -AutomaticStopAction ShutDown -AutomaticCheckpointsEnabled $false
  Set-VMFirmware -VMName $Name -EnableSecureBoot Off
  # The gateway sends on what other devices sent, so Hyper-V must not insist on its own address.
  Set-VMNetworkAdapter -VMName $Name -MacAddressSpoofing On
  Start-VM -Name $Name
} finally { Remove-Item -Recurse -Force -LiteralPath $temp }
$address = ($Ip -split '/')[0]
Write-Host "Started. In about a minute, open https://$address and add your VPNs. The browser warns once, because the gateway made its own certificate."
Write-Host "It starts together with Windows. Its screen: vmconnect.exe localhost $Name"
