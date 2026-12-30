# SEOP tunel za PRODUKCIJU: uredsko racunalo -> jump host -> krilo-app-1 i krilo-app-2.
# AKD ne pusta strane IP-ove, pa SEOP promet s VM-ova izlazi kroz ovo racunalo.
# Jedna datoteka radi oboje:
#
#   Postava (jednom, PowerShell kao administrator):
#     powershell -ExecutionPolicy Bypass -File tunel-prod.ps1 -Postavi -Jump <javna adresa core-jump> -App1 <privatna adresa> -App2 <privatna adresa>
#
#   Rad (pokrecu ga zadaci "Travelo SEOP tunel krilo-app-1" i "... krilo-app-2"):
#     tunel-prod.ps1 -Vm krilo-app-1
#
# Kljuc nastaje na ovom racunalu i ne napusta ga. Ponovna postava ga ne mijenja.
# Adrese se ne upisuju u repozitorij - stoje samo u lokalnoj datoteci `config`.

param(
    [switch]$Postavi,
    [string]$Jump,
    [string]$App1,
    [string]$App2,
    # port na VM-u : AKD posluzitelj : port. Za REST dodati npr. '8443:<REST posluzitelj>:443'
    # (443 na VM-u drzi nginx).
    [string[]]$Proslijedi = @('7444:seop.akd.hr:7444'),
    [string]$Vm,
    [string]$Mapa = 'C:\ProgramData\Travelo\seop-tunnel-prod'
)

$ErrorActionPreference = 'Stop'
$ssh  = "$env:SystemRoot\System32\OpenSSH\ssh.exe"
$kljuc = "$Mapa\id_ed25519"
$cfg  = "$Mapa\config"
$vmovi = 'krilo-app-1', 'krilo-app-2'
# Kroz `powershell -File` popis stigne kao jedan tekst sa zarezima.
$Proslijedi = @($Proslijedi -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })

function Write-SshConfig {
    $m = $Mapa -replace '\\', '/'
    $s = $ssh -replace '\\', '/'
    $retci = @(
        'Host core-jump', "    HostName $Jump", '',
        'Host krilo-app-1', "    HostName $App1", '',
        'Host krilo-app-2', "    HostName $App2", '',
        'Host krilo-app-1 krilo-app-2',
        "    ProxyCommand $s -F `"$m/config`" -E `"$m/%n-jump.log`" -W %h:%p core-jump",
        '    ExitOnForwardFailure yes'
    )
    foreach ($p in $Proslijedi) {
        if ($p -notmatch '^(\d+):([A-Za-z0-9.-]+):(\d+)$') { throw "Neispravan zapis za -Proslijedi: $p" }
        $retci += "    RemoteForward 127.0.0.1:$($Matches[1]) $($Matches[2]):$($Matches[3])"
    }
    $retci += @('',
        'Host *', '    User seoptunel', "    IdentityFile `"$m/id_ed25519`"", '    IdentitiesOnly yes',
        "    UserKnownHostsFile `"$m/known_hosts`"", '    StrictHostKeyChecking accept-new',
        '    BatchMode yes', '    ConnectTimeout 20',
        '    ServerAliveInterval 30', '    ServerAliveCountMax 3')
    [IO.File]::WriteAllLines($cfg, [string[]]$retci)
}

if ($Postavi) {
    if (-not ($Jump -and $App1 -and $App2)) { throw 'Navedite -Jump, -App1 i -App2.' }
    $ja = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $ja.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Pokrenite PowerShell kao administrator.' }
    if (-not (Test-Path $ssh)) { throw 'Nema OpenSSH klijenta: Settings > System > Optional features > OpenSSH Client.' }

    # Stari zadaci se zaustavljaju da nova postava krene s novom konfiguracijom.
    foreach ($v in $vmovi) { Get-ScheduledTask -TaskName "Travelo SEOP tunel $v" -ErrorAction SilentlyContinue | Stop-ScheduledTask }

    New-Item -ItemType Directory -Force $Mapa | Out-Null
    # Samo SYSTEM i Administrators (SID-ovi, imena grupa su lokalizirana).
    icacls $Mapa /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Prava na mapi $Mapa nisu postavljena." }
    if ($PSCommandPath -ne "$Mapa\tunel-prod.ps1") { Copy-Item $PSCommandPath "$Mapa\tunel-prod.ps1" -Force }
    if (-not (Test-Path $kljuc)) {
        & "$env:SystemRoot\System32\OpenSSH\ssh-keygen.exe" -q -t ed25519 -N '""' -C 'seop-tunel-prod' -f $kljuc
        if ($LASTEXITCODE -ne 0) { throw 'Kljuc nije napravljen.' }
    }
    # ssh pod SYSTEM-om odbija kljuc na kojem ima prava jos netko; /reset ostavlja samo prava mape.
    icacls $kljuc /reset | Out-Null
    icacls $kljuc /setowner '*S-1-5-18' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Prava na kljucu nisu postavljena.' }
    Write-SshConfig

    # Bez ovih postavki Windows zadatak ugasi nakon 72 h, a na laptopu i na bateriji.
    $postavke = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
    foreach ($v in $vmovi) {
        $radnja = New-ScheduledTaskAction -Execute 'powershell.exe' `
            -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Mapa\tunel-prod.ps1`" -Vm $v"
        Register-ScheduledTask -TaskName "Travelo SEOP tunel $v" -Action $radnja -Settings $postavke `
            -Trigger (New-ScheduledTaskTrigger -AtStartup) -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
        Start-ScheduledTask -TaskName "Travelo SEOP tunel $v"
    }

    $javni = (Get-Content "$kljuc.pub" -Raw).Trim()
    $portovi = ($Proslijedi | ForEach-Object { "permitlisten=`"127.0.0.1:$($_.Split(':')[0])`"" }) -join ','
    Write-Host "`nZadaci su postavljeni. Upisite u /home/seoptunel/.ssh/authorized_keys:`n"
    Write-Host "1) na core-jump:`n"
    Write-Host "restrict,port-forwarding,permitopen=`"${App1}:22`",permitopen=`"${App2}:22`" $javni`n"
    Write-Host "2) na krilo-app-1 i krilo-app-2:`n"
    Write-Host "restrict,port-forwarding,$portovi,permitopen=`"127.0.0.1:1`" $javni`n"
    Write-Host 'Tunel se nakon toga spaja sam, najkasnije za pola minute.'
    return
}

if ($vmovi -notcontains $Vm) { throw "Navedite -Postavi ili -Vm $($vmovi -join ' | ')." }
$log = "$Mapa\$Vm.log"
while ($true) {
    foreach ($f in $log, "$Mapa\$Vm-jump.log") {
        if ((Test-Path $f) -and (Get-Item $f).Length -gt 5MB) { Move-Item $f "$f.stari" -Force }
    }
    Add-Content $log "$(Get-Date -Format s)  spajanje"
    & $ssh -N -F $cfg -E $log $Vm
    Add-Content $log "$(Get-Date -Format s)  veza pala (kod $LASTEXITCODE), ponovni pokusaj za 10 s"
    Start-Sleep 10
}
