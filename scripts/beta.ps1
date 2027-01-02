# A beta of the real app on your own phone: same app ID, same key, every feature, installed over the one that's there (its
# data stays). Nothing is published, so nobody else gets it. Run it on the PC that makes the releases (it has the key),
# with the phone on USB and USB debugging on.   ./scripts/beta.ps1 -Version 1.8.38
# Over USB because Play Protect blocks downloaded APKs that use notification access ("Music from other apps"):
# https://developers.google.com/android/play-protect/warning-dev-guidance
# The next release needs a higher version than the beta: Android refuses an older one over it.
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$id = 'com.you.lyricdock'
# The certificate every release so far was signed with. Another key can't update the installed app.
$cert = '95e8402a1ac36fbd3c912753f813e7f5b0ea5e4fbb3521bb4b9c17ef292eb8dd'

& "$PSScriptRoot\build-apk.ps1" -Release -Version $Version
$apk = "$root\android\build\LyricDock-beta-$Version.apk"
Copy-Item "$root\android\build\lite\lyricdock.apk" $apk -Force

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$root\.tools\sdk" }
$bt = (Get-ChildItem "$sdk\build-tools" | Sort-Object Name | Select-Object -Last 1).FullName
$signed = (java -jar "$bt\lib\apksigner.jar" verify --print-certs $apk) -join "`n"
if ($signed -notmatch $cert) { throw "This PC's key is not the one the releases are signed with, so the phone would refuse the update. Nothing was installed." }

$adb = & "$PSScriptRoot\find-adb.ps1"
$phones = @(& $adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '^(\S+)\s+device$' } | ForEach-Object { ($_ -split '\s+')[0] })
if ($phones.Count -ne 1) { throw "Connect one phone over USB with USB debugging on, and allow this PC on its screen (found $($phones.Count)). The signed APK is ready: $apk" }
# -r: update in place, data kept. Never uninstalls.
& $adb -s $phones[0] install -r $apk
if ($LASTEXITCODE) { throw 'The phone refused it (see above). The installed app was not changed.' }
& $adb -s $phones[0] shell dumpsys package $id | Select-String 'versionName' | Select-Object -First 1
Write-Host "Beta $Version is on the phone, over the normal app."
