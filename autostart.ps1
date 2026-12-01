# Richtet den Ticker als unsichtbaren Hintergrund-Start bei der Windows-Anmeldung ein
# bzw. entfernt ihn wieder (Parameter -Entfernen).
param([switch]$Entfernen)

$name = 'TT-Ticker'
$ordner = $PSScriptRoot

if ($Entfernen) {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Autostart entfernt und Ticker beendet.'
    return
}

$node = (Get-Command node -ErrorAction Stop).Source
$befehl = "cd /d `"$ordner`" && `"$node`" ticker.mjs --dauerhaft >> ticker.log 2>&1"
$aktion = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless cmd.exe /c `"$befehl`"" -WorkingDirectory $ordner
$ausloeser = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$einstellungen = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $name -Action $aktion -Trigger $ausloeser -Settings $einstellungen `
    -Description 'Push-Nachrichten bei neuen Tischtennis-Spielstaenden (tt-ticker)' -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host 'Autostart eingerichtet. Der Ticker laeuft jetzt im Hintergrund und startet bei jeder Anmeldung neu.'
Write-Host "Protokoll: $ordner\ticker.log"
