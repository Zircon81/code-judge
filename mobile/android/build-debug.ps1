$ErrorActionPreference = 'Stop'

Set-Location $PSScriptRoot

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }

$tools = "$sdk\build-tools\35.0.0"

$platform = "$sdk\platforms\android-35\android.jar"

$deps = 'build/deps'

$work = 'build/manual'

$libs = 'app/libs'

New-Item -ItemType Directory -Force -Path "$work/classes","$work/dex","$work/generated","$work/res/raw",$deps,$libs | Out-Null

if (!(Test-Path "$tools\aapt2.exe") -or !(Test-Path $platform)) { throw "未找到 Android SDK 35 构建工具：$sdk" }

function Invoke-Native {

    param([string]$Label, [scriptblock]$Action)

    $previous = $ErrorActionPreference

    $ErrorActionPreference = 'Continue'

    try { & $Action 2>&1 | ForEach-Object { "$_" } }

    finally { $ErrorActionPreference = $previous }

    if ($LASTEXITCODE -ne 0) { throw "$Label 失败（退出码 $LASTEXITCODE）" }

}

# 构建前同步并内置三端共用的离线工作台，安装后无需联网加载。

Invoke-Native '生成内置离线工作台' { node ../../tools/build-client-bundles.mjs }

# 依赖库优先使用仓库内置的 app/libs（已内置，构建时无须访问外网 Maven）。

foreach ($lib in @('webkit','core')) {

    $vendored = "$libs/androidx-$lib.jar"

    if (!(Test-Path $vendored)) {

        if (!(Test-Path "$deps/$lib/classes.jar")) {

            $version = if ($lib -eq 'webkit') { '1.12.1' } else { '1.13.1' }

            Invoke-Native "下载 $lib" { curl.exe -fLsS --retry 2 -o "$deps/$lib.zip" "https://dl.google.com/dl/android/maven2/androidx/$lib/$lib/$version/$lib-$version.aar" }

            Expand-Archive "$deps/$lib.zip" "$deps/$lib" -Force

        }

        Copy-Item "$deps/$lib/classes.jar" $vendored

    }

}

if (!(Test-Path "$libs/zxing.jar")) {

    if (!(Test-Path "$deps/zxing.jar")) {

        Invoke-Native '下载 zxing' { curl.exe -fLsS --retry 2 -o "$deps/zxing.jar" https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar }

    }

    Copy-Item "$deps/zxing.jar" "$libs/zxing.jar"

}

if (!(Test-Path "$libs/androidx-annotation.jar")) {

    if (!(Test-Path "$deps/androidx-annotation.jar")) {

        Invoke-Native '下载 androidx.annotation' { curl.exe -fLsS --retry 2 -o "$deps/androidx-annotation.jar" https://dl.google.com/dl/android/maven2/androidx/annotation/annotation-jvm/1.8.2/annotation-jvm-1.8.2.jar }

    }

    Copy-Item "$deps/androidx-annotation.jar" "$libs/androidx-annotation.jar"

}

if (!(Test-Path "$deps/kotlin-stdlib.jar")) {

    Invoke-Native '下载 kotlin-stdlib' { curl.exe -fLsS --retry 2 -o "$deps/kotlin-stdlib.jar" https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/2.0.21/kotlin-stdlib-2.0.21.jar }

}

Copy-Item ../../data/certs/ca.cer "$work/res/raw/judge_ca.cer"

Invoke-Native 'aapt2 编译资源' { & "$tools/aapt2.exe" compile --dir app/src/main/res -o "$work/app.zip" }

Invoke-Native 'aapt2 编译 CA 资源' { & "$tools/aapt2.exe" compile --dir "$work/res" -o "$work/ca.zip" }

Invoke-Native 'aapt2 链接清单' { & "$tools/aapt2.exe" link -I $platform --manifest app/src/main/AndroidManifest.xml -A app/src/main/assets --min-sdk-version 26 --target-sdk-version 35 --version-code 4 --version-name 0.3.1 --java "$work/generated" -o "$work/unsigned.apk" "$work/app.zip" "$work/ca.zip" }

$jars = @("$libs/androidx-webkit.jar","$libs/androidx-core.jar","$libs/zxing.jar")
$compileOnlyJars = @("$libs/androidx-annotation.jar","$deps/kotlin-stdlib.jar")

$sources = (Get-ChildItem app/src/main/java,"$work/generated" -Recurse -Filter '*.java').FullName

Invoke-Native 'javac 编译' { javac "-J-Duser.language=en" -encoding UTF-8 --release 17 -cp (($jars + $compileOnlyJars + $platform) -join ';') -d "$work/classes" $sources }

Invoke-Native 'jar 打包' { jar cf "$work/app.jar" -C "$work/classes" . }

Invoke-Native 'd8 生成 dex' { & "$tools/d8.bat" --min-api 26 --lib $platform --output "$work/dex" "$work/app.jar" $jars }

Invoke-Native '写入 dex' { jar uf "$work/unsigned.apk" -C "$work/dex" classes.dex }

Invoke-Native 'zipalign 对齐' { & "$tools/zipalign.exe" -f 4 "$work/unsigned.apk" "$work/aligned.apk" }

Invoke-Native 'apksigner 签名' { & "$tools/apksigner.bat" sign --ks "$env:USERPROFILE\.android\debug.keystore" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out build/CodeJudge-debug.apk "$work/aligned.apk" }

Invoke-Native 'apksigner 验证' { & "$tools/apksigner.bat" verify build/CodeJudge-debug.apk }

Write-Host "已生成 Android 调试包：$PSScriptRoot\build\CodeJudge-debug.apk"

