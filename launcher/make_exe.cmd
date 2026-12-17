@echo off
rem make_exe.cmd - MGU_Demo.exe beside this file: double-click it instead of mgu_demo.bat (it runs mgu_demo.bat, so
rem each start still fetches the newest code first). Built with the C# compiler every Windows 10 / 11 has
rem (.NET Framework 4, csc.exe) from MGU_Demo.cs: nothing to download for it.
rem
rem   make_exe.cmd            MGU_Demo.exe (Node.js and Python 3 from the PC, as mgu_demo.bat needs them)
rem   make_exe.cmd portable   the same, and Node.js (the newest 22 LTS, its SHA-256 checked) into node\ and Python 3.12
rem                           (the embeddable zip) into python\ beside it: the folder then runs on a PC with neither
rem                           installed - copy the whole folder. Downloads about 40 MB from nodejs.org and python.org.
setlocal EnableExtensions
cd /d "%~dp0"
title MGU demo - MGU_Demo.exe

if not exist "MGU_Demo.cs" ( echo MGU_Demo.cs is not beside this file. & pause & exit /b 1 )
if not exist "mgu_demo.bat" ( echo mgu_demo.bat is not beside this file: put make_exe.cmd in the launcher folder. & pause & exit /b 1 )

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo The C# compiler of .NET Framework 4 was not found ^(csc.exe^). Windows 10 / 11 have it:
  echo   Control Panel ^> Programs ^> Turn Windows features on or off ^> .NET Framework 4.8 Advanced Services
  pause
  exit /b 1
)

if exist "MGU_Demo.exe" del /q "MGU_Demo.exe" 2>NUL
"%CSC%" /nologo /target:exe /platform:anycpu /codepage:65001 /optimize+ /out:MGU_Demo.exe MGU_Demo.cs
if errorlevel 1 ( echo. & echo MGU_Demo.exe was not built ^(see above^). & pause & exit /b 1 )
echo MGU_Demo.exe built.

if /i not "%~1"=="portable" goto done

rem ---- Node.js: the newest 22 LTS for Windows x64, its SHA-256 against nodejs.org's list ----
set "NODEURL=https://nodejs.org/dist/latest-v22.x"
set "T=%TEMP%\mgu_demo_portable"
if exist "%T%" rmdir /s /q "%T%"
mkdir "%T%"
curl.exe -fsSL -o "%T%\SHASUMS256.txt" "%NODEURL%/SHASUMS256.txt" || ( echo nodejs.org could not be reached. & goto fail )
set "NODEZIP="
for /f "tokens=1,2" %%a in ('findstr /r /c:"node-v[0-9.]*-win-x64\.zip" "%T%\SHASUMS256.txt"') do ( set "NODESUM=%%a" & set "NODEZIP=%%b" )
if not defined NODEZIP ( echo The Windows zip was not in nodejs.org's list. & goto fail )
echo Node.js: %NODEZIP%
curl.exe -fL -o "%T%\%NODEZIP%" "%NODEURL%/%NODEZIP%" || ( echo The download failed. & goto fail )
certutil -hashfile "%T%\%NODEZIP%" SHA256 | findstr /i /x /c:"%NODESUM%" >NUL || ( echo The download's SHA-256 does not match nodejs.org's: not used. & goto fail )
tar -xf "%T%\%NODEZIP%" -C "%T%" || ( echo The zip could not be unpacked. & goto fail )
if exist "node" rmdir /s /q "node"
move "%T%\%NODEZIP:.zip=%" "node" >NUL || ( echo node\ could not be made. & goto fail )

rem ---- Python 3.12 (the embeddable zip: the standard library, nothing to install) ----
set "PYVER=3.12.10"
set "PYZIP=python-%PYVER%-embed-amd64.zip"
echo Python: %PYZIP%
curl.exe -fL -o "%T%\%PYZIP%" "https://www.python.org/ftp/python/%PYVER%/%PYZIP%" || ( echo The download failed. & goto fail )
if exist "python" rmdir /s /q "python"
mkdir "python"
tar -xf "%T%\%PYZIP%" -C "python" || ( echo The zip could not be unpacked. & goto fail )
rem (its ._pth file shuts out the script's own folder: the apps' build imports its helpers from there - so it goes)
del /q "python\python*._pth" 2>NUL

rmdir /s /q "%T%" 2>NUL
echo.
echo node\ and python\ are beside MGU_Demo.exe: copy the whole folder to run it on another PC.

:done
echo.
echo Done: double-click MGU_Demo.exe to run the demo.
pause
exit /b 0

:fail
rmdir /s /q "%T%" 2>NUL
echo.
echo Portable Node.js / Python were not set up. MGU_Demo.exe itself is built and uses the PC's own.
pause
exit /b 1
