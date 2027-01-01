@echo off
rem MGU demo (github.com/akakingj/myapp-demo): the MGU (iDrive 7) apps of a GitHub repository on this PC as in the car,
rem in one browser window - the centre display, the instrument cluster, the HUD.
rem Each start fetches the newest code of the demo and of the repositories you chose (into src\), then runs the demo.
rem Needs Node.js (nodejs.org, LTS) and Python 3 (python.org, "Add python.exe to PATH").
setlocal
cd /d "%~dp0"
title MGU demo

rem ---- the repositories: demo_repos.txt beside this file (asked for on the first start; edit it to change them,
rem      delete it to be asked again). Set here, these win over it: owner/name or https://github.com/ address, none = off
rem set APPS_REPO=cauliflowermossgrape/idrive7-apps
rem set APPS_BRANCH=main
rem set CLUSTER_REPO=none
rem set STYLES_REPO=none
rem set THEMES_REPO=none
rem set STORE_REPO=none
rem set ADAS_REPO=none

rem ---- a private repository: Git for Windows (a GitHub login the first time), or without git a GitHub token that
rem      can read it - one line in github_token.txt beside this file (sent to api.github.com only) ----

where node 1>NUL 2>NUL
if errorlevel 1 (
  echo Node.js is not installed or not on PATH: https://nodejs.org ^(LTS^)
  pause
  exit /b 1
)
node mgu_demo_update.js %*
pause
