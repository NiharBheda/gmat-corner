@echo off
title GMAT Corner — Sync & Launch
cd /d "C:\Users\nihar\.gemini\antigravity\scratch\gmat-corner-app"

echo Compiling mocks from Obsidian GMAT_2026\_inbox...
node build.js
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)

echo Opening GMAT Corner...
start "" "C:\Users\nihar\.gemini\antigravity\scratch\gmat-corner-app\index.html"
