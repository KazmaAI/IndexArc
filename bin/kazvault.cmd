@echo off
if exist "%~dp0indexarc.exe" (
  "%~dp0indexarc.exe" %*
) else (
  node "%~dp0indexarc.mjs" %*
)
