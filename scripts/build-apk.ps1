# Gradle-free APK build: aapt2 + javac + d8 + zipalign + apksigner. No Gradle daemon needed.
#   ./scripts/build-apk.ps1            development build: debuggable (WebView inspection + the adb link)
#   ./scripts/build-apk.ps1 -Release   what users get (release.ps1): not debuggable, no adb link
#   -Version 1.8.38            this version instead of extension/version.json's (beta.ps1)
param([switch]$Release, [string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$root\.tools\sdk" }
$bt = (Get-ChildItem "$sdk\build-tools" | Sort-Object Name | Select-Object -Last 1).FullName
$jar = "$sdk\platforms\android-34\android.jar"
$app = "$root\android\app\src\main"
$out = "$root\android\build\lite"
# Runtime deps: reuse Gradle's cache if this machine has one, else fetch from Maven Central once.
$libDir = "$root\.tools\libs"
$libs = foreach ($d in @(
        @{ g = 'org/java-websocket'; a = 'Java-WebSocket'; v = '1.5.7'; sha = '28d8392a882660e636603c0a72d3e1ed5da1993210214645754e93655c0d806a' },
        @{ g = 'org/slf4j'; a = 'slf4j-api'; v = '2.0.6'; sha = '2f2a92d410b268139d7d63b75ed25e21995cfe4100c19bf23577cfdbc8077bda' })) {
    $name = "$($d.a)-$($d.v).jar"
    $cached = Get-ChildItem "$env:USERPROFILE\.gradle\caches\modules-2\files-2.1" -Recurse -Filter $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cached) { $cached.FullName; continue }
    New-Item -ItemType Directory -Force $libDir | Out-Null
    if (-not (Test-Path "$libDir\$name")) {
        Invoke-WebRequest "https://repo1.maven.org/maven2/$($d.g)/$($d.a)/$($d.v)/$name" -OutFile "$libDir\$name"
    }
    # It goes into the app: only the file that was looked at.
    if ((Get-FileHash "$libDir\$name" -Algorithm SHA256).Hash -ne $d.sha) { throw "$name has a wrong checksum: delete it from $libDir and build again" }
    "$libDir\$name"
}

# Android's standard debug key; Android Studio creates it too - make it if this machine never ran one.
$ks = "$env:USERPROFILE\.android\debug.keystore"
if (-not (Test-Path $ks)) {
    New-Item -ItemType Directory -Force (Split-Path $ks) | Out-Null
    keytool -genkeypair -keystore $ks -storepass android -keypass android -alias androiddebugkey `
        -dname 'CN=Android Debug,O=Android,C=US' -keyalg RSA -keysize 2048 -validity 10000
}

Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$out\gen", "$out\classes" | Out-Null

# Package name + version into the manifest. One version for everything: extension/version.json.
$vj = Get-Content "$root\extension\version.json" -Raw | ConvertFrom-Json
$ver = if ($vj.beta -and [version]$vj.beta -gt [version]$vj.version) { $vj.beta } else { $vj.version } # a beta build carries the beta version
if ($Version) { $ver = $Version }
$parts = $ver.Split('.') | ForEach-Object { [int]$_ }
$code = $parts[0] * 10000 + $parts[1] * 100 + $parts[2]
$manifest = (Get-Content "$app\AndroidManifest.xml" -Raw) -replace '<manifest\s', "<manifest package=`"com.you.lyricdock`" android:versionCode=`"$code`" android:versionName=`"$ver`" "
Set-Content "$out\AndroidManifest.xml" $manifest

& "$bt\aapt2.exe" compile --dir "$app\res" -o "$out\res.zip"
& "$bt\aapt2.exe" link -I $jar --manifest "$out\AndroidManifest.xml" -A "$app\assets" --java "$out\gen" `
    --min-sdk-version 26 --target-sdk-version 34 @(if (-not $Release) { '--debug-mode' }) -o "$out\base.apk" "$out\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 link failed' }

$src = @(Get-ChildItem "$app\java", "$out\gen" -Recurse -Filter *.java | ForEach-Object FullName)
# -g and -parameters: without them d8 8.x NPEs on inner classes and, from JDK 21, on unnamed synthetic parameters.
javac -nowarn -g -parameters -source 8 -target 8 -bootclasspath $jar -cp ($libs -join ';') -d "$out\classes" @src 2>&1 | Where-Object { $_ -notmatch 'warning' }
if ($LASTEXITCODE) { throw 'javac failed' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
# d8 8.x crashes on Java 9+ module-info / multi-release entries in the library jars: dex stripped copies.
$dexLibs = foreach ($l in $libs) {
    $copy = "$out\$(Split-Path $l -Leaf)"
    Copy-Item $l $copy
    $z = [IO.Compression.ZipFile]::Open($copy, 'Update')
    @($z.Entries | Where-Object { $_.FullName -match 'module-info\.class$|^META-INF/versions/' }) | ForEach-Object { $_.Delete() }
    $z.Dispose()
    $copy
}
$classes = @(Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object FullName)
# The .bat wrappers split paths with spaces ("VS Code Works"), so run the jars directly.
java -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --debug --min-api 26 --lib $jar --output $out @classes @dexLibs
if ($LASTEXITCODE) { throw 'd8 failed' }

$zip = [IO.Compression.ZipFile]::Open("$out\base.apk", 'Update')
[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$out\classes.dex", 'classes.dex')
$zip.Dispose()

& "$bt\zipalign.exe" -f -p 4 "$out\base.apk" "$out\aligned.apk"
# Signing: your own release key when LYRICDOCK_KEYSTORE (+ LYRICDOCK_KS_PASS, LYRICDOCK_KEY_ALIAS) is set - keep that
# keystore out of the repo (secrets/ is gitignored). Otherwise Android's standard debug key (well-known password).
# Android only installs an update signed with the same key as the installed app: switching keys means a reinstall.
if ($env:LYRICDOCK_KEYSTORE) {
    if (-not (Test-Path $env:LYRICDOCK_KEYSTORE)) { throw "LYRICDOCK_KEYSTORE not found: $env:LYRICDOCK_KEYSTORE" }
    java -jar "$bt\lib\apksigner.jar" sign --ks $env:LYRICDOCK_KEYSTORE --ks-pass env:LYRICDOCK_KS_PASS --key-pass env:LYRICDOCK_KS_PASS `
        --ks-key-alias ($env:LYRICDOCK_KEY_ALIAS ?? 'lyricdock') --out "$out\lyricdock.apk" "$out\aligned.apk"
} else {
    java -jar "$bt\lib\apksigner.jar" sign --ks $ks --ks-pass pass:android --key-pass pass:android `
        --ks-key-alias androiddebugkey --out "$out\lyricdock.apk" "$out\aligned.apk"
}
if ($LASTEXITCODE) { throw 'apksigner failed' }
Write-Host "built $out\lyricdock.apk"
