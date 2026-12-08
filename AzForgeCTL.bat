@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1

set "REPO_ROOT=%~dp0"
set "ENTRY=%REPO_ROOT%tools\AzForgeCTL\__main__.py"

if defined AZFORGE_HOME (
    set "AZ_HOME=%AZFORGE_HOME%"
) else (
    set "AZ_HOME=%USERPROFILE%\.bazkamaz"
)

set "MANAGED_PY=%AZ_HOME%\toolchains\python\python.exe"
if not exist "%MANAGED_PY%" goto :try_py_launcher
"%MANAGED_PY%" -B "%ENTRY%" %*
exit /b %ERRORLEVEL%

:try_py_launcher
where py >nul 2>&1
if errorlevel 1 goto :try_python
py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 goto :try_python
py -3 -B "%ENTRY%" %*
exit /b %ERRORLEVEL%

:try_python
where python >nul 2>&1
if errorlevel 1 goto :missing_python
python -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 goto :missing_python
python -B "%ENTRY%" %*
exit /b %ERRORLEVEL%

:missing_python
echo.
echo [AzForgeCTL] Python 3.10+ not found in PATH or "%MANAGED_PY%".
echo [STUB] Auto-download of portable Python Embeddable into "%AZ_HOME%\toolchains\python\" is disabled in scaffold mode.
echo Install Python 3.10+ (https://www.python.org/downloads/) and run AzForgeCTL.bat again.
echo.
if "%~1"=="" pause
exit /b 1
