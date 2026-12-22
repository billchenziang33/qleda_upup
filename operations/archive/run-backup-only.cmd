@echo off
setlocal
set "WORKDIR=%~dp0"
set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
set "ARCHIVE=%WORKDIR%qleda_task_archive_auto"
set "LOGDIR=%ARCHIVE%\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
echo ==== %DATE% %TIME% BACKUP ONLY ====>> "%LOGDIR%\qleda_archive_old_tasks.log"
"%NODE_EXE%" "%WORKDIR%qleda_archive_signed_20261222\windows.mjs" --backup-only "%ARCHIVE%" >> "%LOGDIR%\qleda_archive_old_tasks.log" 2>&1
set "RESULT=%ERRORLEVEL%"
>> "%LOGDIR%\qleda_archive_old_tasks.log" echo ExitCode=%RESULT%
exit /b %RESULT%
