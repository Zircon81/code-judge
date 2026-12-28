@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Keep this wrapper ASCII. The Node console handles Unicode, prompts and colors.
rem Stops the registered server and its DNS listener; keeps fixed-domain configuration.
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js 18+ is required. Install Node.js LTS from https://nodejs.org/
    if "%~1"=="" pause
    popd
    exit /b 1
)
if not exist "tools\launcher.mjs" (
    echo [ERROR] Missing tools\launcher.mjs. Restore the complete project folder.
    if "%~1"=="" pause
    popd
    exit /b 1
)
node.exe "tools\launcher.mjs" stop %*
set "result=%errorlevel%"
popd
exit /b %result%
