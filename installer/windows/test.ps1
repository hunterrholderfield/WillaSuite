# Installs a few apps, then everything, on a throwaway Windows machine.
param([Parameter(Mandatory)] [string] $Setup)
$ErrorActionPreference = "Stop"
$Setup = (Resolve-Path $Setup).Path
$desktop = [Environment]::GetFolderPath("Desktop")

function Install([string[]] $Options) {
  $process = Start-Process $Setup -ArgumentList (@("/S") + $Options) -PassThru
  if (-not $process.WaitForExit(300000)) { throw "The installer did not finish: $Options" }
  $process.ExitCode
}
function Installed([string] $Name) {
  Test-Path "$env:LOCALAPPDATA\$Name\$($Name.ToLower()).exe"
}
function Check([bool] $Fine, [string] $What) {
  if (-not $Fine) { throw "Failed: $What" }
  Write-Host "Fine: $What"
}

Check ((Install "/APPS=willashop,willapages") -eq 0) "installs chosen apps"
foreach ($name in "WillaSuite", "WillaShop", "WillaPages") { Check (Installed $name) "$name is there" }
Check (-not (Installed "WillaCut")) "WillaCut was left out"
Check (Test-Path "$desktop\WillaSuite.lnk") "the hub has a desktop icon"
Check (-not (Test-Path "$desktop\WillaShop.lnk")) "the apps have none"

# An open app must not be closed by the installer.
$shop = Start-Process "$env:LOCALAPPDATA\WillaShop\willashop.exe" -PassThru
Start-Sleep 5
Check (-not $shop.HasExited) "WillaShop opens"
Check ((Install "/APPS=willashop,willacut") -eq 2) "stops while WillaShop is open"
$shop.Refresh()
Check (-not $shop.HasExited) "WillaShop stays open"
Check (-not (Installed "WillaCut")) "nothing was installed"
Stop-Process -Id $shop.Id -Force
$shop.WaitForExit()
Start-Sleep 2

Check ((Install @()) -eq 0) "installs everything"
foreach ($name in "WillaDraw", "WillaEffects", "WillaCut", "WillaSound", "WillaToon", "WillaPDF", "WillaPhoto") { Check (Installed $name) "$name is there" }
