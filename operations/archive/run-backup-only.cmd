@echo off
setlocal
set "WORKDIR=%~dp0"
set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
set "ARCHIVE=%WORKDIR%qleda_task_archive_auto"
set "LOGDIR=%ARCHIVE%\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
echo ==== %DATE% %TIME% BACKUP ONLY ====>> "%LOGDIR%\qleda_archive_old_tasks.log"
"%NODE_EXE%" "%WORKDIR%qleda_archive_old_tasks.mjs" >> "%LOGDIR%\qleda_archive_old_tasks.log" 2>&1
set "RESULT=%ERRORLEVEL%"
echo ExitCode=%RESULT%>> "%LOGDIR%\qleda_archive_old_tasks.log"
exit /b %RESULT%
