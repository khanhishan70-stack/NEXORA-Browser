@echo off
setlocal
cd /d "%~dp0"

REM ============================================================
REM  NEXORA BROWSER - ONE-CLICK LAUNCHER
REM  Works from ANY folder (Desktop, Downloads, USB, any drive).
REM  Starts:  1) AI backend (bundled exe, else a venv)  2) Optional Ollama
REM           3) NEXORA Browser (the app starts the backend itself)
REM ============================================================

REM ---- Already open? Never start a second copy (two copies fight over the
REM AI backend and flash consoles in a loop). Windowless leftovers are
REM cleared so a fresh launch always starts clean.
tasklist /V /FI "IMAGENAME eq NEXORA.exe" 2>nul | findstr /c:"NEXORA Browser" >nul
if %ERRORLEVEL% EQU 0 (
  echo NEXORA Browser is already running - use the open window.
  echo If you see no window, end NEXORA in Task Manager and run this again.
  endlocal
  goto :eof
)
taskkill /F /IM NEXORA.exe >nul 2>&1
taskkill /F /IM electron.exe >nul 2>&1

echo ============================================
echo   NEXORA Browser - starting up
echo   Folder: %~dp0
echo ============================================
echo.

REM ---- Carry over an old install's data (new folder, first run only) ----
if exist "ai UI DESIGN\backend\.env" goto migrate_done
if exist "ai UI DESIGN\backend\neo_accounts" goto migrate_done
if exist "ai UI DESIGN\backend\memory" goto migrate_done
set CURDIR=%~dp0
if "%CURDIR:~-1%"=="\" set CURDIR=%CURDIR:~0,-1%
call :migrate_from "%USERPROFILE%\Downloads\NEXORA-Browser-Windows-x64\NEXORA Browser"
for /d %%D in ("%~dp0..\NEXORA*") do call :migrate_from "%%D"
:migrate_done

REM ---- Find the browser exe wherever it ended up ----
set "APPEXE="
if exist "%~dp0NEXORA-win32-x64\NEXORA.exe" set "APPEXE=%~dp0NEXORA-win32-x64\NEXORA.exe"
if not defined APPEXE if exist "%~dp0dist\NEXORA-win32-x64\NEXORA.exe" set "APPEXE=%~dp0dist\NEXORA-win32-x64\NEXORA.exe"
if not defined APPEXE if exist "%~dp0NEXORA.exe" set "APPEXE=%~dp0NEXORA.exe"
if not defined APPEXE if exist "%~dp0NEXORA Browser\NEXORA-win32-x64\NEXORA.exe" set "APPEXE=%~dp0NEXORA Browser\NEXORA-win32-x64\NEXORA.exe"
if not defined APPEXE for /d %%D in ("%~dp0*") do if exist "%%~fD\NEXORA.exe" set "APPEXE=%%~fD\NEXORA.exe"
if not defined APPEXE for /d %%D in ("%~dp0*") do if exist "%%~fD\NEXORA-win32-x64\NEXORA.exe" set "APPEXE=%%~fD\NEXORA-win32-x64\NEXORA.exe"

REM ---- [1/3] Use the bundled backend, else fix a venv copied from another PC ----
echo [1/3] Checking AI backend...
REM Bundled backend (PyInstaller): needs no Python, no pip, no internet. Preferred.
if exist "ai UI DESIGN\backend\backend-bin\nexo-backend.exe" goto bundled_backend
set "PYX=ai UI DESIGN\backend\venv\Scripts\python.exe"
"%PYX%" -c "import pydantic_core, PIL" >nul 2>&1
if %ERRORLEVEL% EQU 0 goto venv_ok
echo    Setting up the AI backend, one time only...
call :find_python
if defined PYBIN goto venv_make
echo    No Python found - installing it automatically (one time, free)...
where winget >nul 2>&1
if %ERRORLEVEL% NEQ 0 goto no_python
winget install -e --id Python.Python.3.13 --silent --accept-package-agreements --accept-source-agreements --disable-interactivity --scope user
call :find_python
if defined PYBIN goto venv_make
:no_python
echo.
echo    WARNING: Python could not be installed automatically. AI backend will be skipped.
echo    (The browser still opens - normal browsing works without it.
echo    Install Python 3.13 from https://www.python.org/downloads/
echo    then run this file again for the full AI chat experience.)
set SKIP_BACKEND=1
goto venv_done
:venv_make
if exist "ai UI DESIGN\backend\venv" rmdir /s /q "ai UI DESIGN\backend\venv"
"%PYBIN%" -m venv "ai UI DESIGN\backend\venv"
if %ERRORLEVEL% EQU 0 goto venv_install
set SKIP_BACKEND=1
goto venv_done
:venv_install
echo    Installing dependencies (needs internet, one time only)...
"%PYX%" -m pip install --upgrade pip >nul 2>&1
"%PYX%" -m pip install -r "ai UI DESIGN\backend\requirements.txt"
if %ERRORLEVEL% NEQ 0 echo    WARNING: some backend packages failed to install.
if not exist "%PYX%" set SKIP_BACKEND=1
"%PYX%" -c "import flask, pydantic_core, PIL" >nul 2>&1
if %ERRORLEVEL% NEQ 0 echo    WARNING: AI backend packages are incomplete - the browser will open but AI chat stays off. Install Python 3.13 from python.org and run this file again.
:venv_ok
echo    OK.
goto venv_done

:bundled_backend
echo    Bundled AI backend found - no Python installation needed.

:venv_done

REM ---- First-run backend config (never overwrite an existing .env) ----
if not exist "ai UI DESIGN\backend\.env" (
  if exist "ai UI DESIGN\backend\.env.example" copy /y "ai UI DESIGN\backend\.env.example" "ai UI DESIGN\backend\.env" >nul
  echo.
  echo    First run: created ai UI DESIGN\backend\.env from the template.
  echo    AI chat already works on the built-in free lane - no key needed.
  echo    Optional: a free Groq key gives faster replies. Get one at:
  echo    https://console.groq.com  -  paste it as GROQ_API_KEY=... in that .env, then rerun.
  echo    Browser, history, downloads and offline tools work without any key.
)

REM ---- [2/3] Offline AI (Ollama) - OPTIONAL, opt-in to save disk space ----
echo [2/3] Offline AI (Ollama) - optional...
if defined NEXO_SKIP_OLLAMA goto ollama_skip
netstat -an | findstr /c:":11434" | findstr /c:"LISTENING" >nul
if %ERRORLEVEL% EQU 0 goto ollama_running
if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto ollama_ask_start
goto ollama_ask_install

:ollama_running
echo    Ollama already running on :11434.
goto ollama_model_check

:ollama_ask_start
echo    Ollama is installed - starting it (no prompt needed).
start /min "Ollama server" "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve
set tries=0
goto wait_ollama

:ollama_ask_install
echo    Setting up the free offline AI (Ollama + a ~1.4 GB model, one time).
echo    This gives unlimited chat with no key and no internet needed afterwards.
echo    AI chat already works without it - press N to skip and save disk space.
choice /c YN /t 20 /d Y /n /m "   Set up the free offline AI now? [Y/N] (auto-yes in 20s): "
if errorlevel 2 goto ollama_skip
where winget >nul 2>&1
if %ERRORLEVEL% NEQ 0 goto ollama_manual
winget install -e --id Ollama.Ollama --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
if not exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto ollama_manual
echo    Launching Ollama...
start /min "Ollama server" "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve
set tries=0
goto wait_ollama

:wait_ollama
timeout /t 1 /nobreak >nul
set /a tries+=1
netstat -an | findstr /c:":11434" | findstr /c:"LISTENING" >nul
if %ERRORLEVEL% EQU 0 goto ollama_model_check
if %tries% LSS 30 goto wait_ollama
echo    WARNING: Ollama did not start within 30s.
goto ollama_done

:ollama_model_check
set OLLAMA_BIN=%LOCALAPPDATA%\Programs\Ollama\ollama.exe
if not exist "%OLLAMA_BIN%" set OLLAMA_BIN=ollama
"%OLLAMA_BIN%" list 2>nul | findstr /c:"qwen3:1.7b" >nul
if %ERRORLEVEL% EQU 0 goto ollama_ready
echo    Downloading the offline model qwen3:1.7b (~1.4 GB, one time)...
choice /c YN /t 20 /d Y /n /m "   Download it now? [Y/N] (auto-yes in 20s): "
if errorlevel 2 goto ollama_skip
"%OLLAMA_BIN%" pull qwen3:1.7b
goto ollama_ready

:ollama_ready
echo    Offline AI ready on :11434
goto ollama_done

:ollama_skip
echo    Offline AI skipped. Cloud AI + all browser features still work.
goto ollama_done

:ollama_manual
echo    WARNING: automatic install failed. Offline AI unavailable.
echo    Install from https://ollama.com then run: ollama pull qwen3:1.7b
goto ollama_done

:ollama_done

REM ---- [3/3] Launch NEXORA Browser (it starts the AI backend itself) ----
echo [3/3] Launching NEXORA Browser...
if not defined APPEXE goto no_app
if defined SKIP_BACKEND echo    (AI backend will be skipped - Python missing)
start "" "%APPEXE%"
echo    Started: %APPEXE%
echo.
echo    NEXORA Browser is opening. You can close this window.
goto done

:no_app
echo.
echo    ERROR: NEXORA.exe was not found next to this file.
echo    Expected: %~dp0NEXORA-win32-x64\NEXORA.exe
echo    If you just downloaded the ZIP, extract ALL files first
echo    (right click the ZIP -^> Extract All), then run this file again.
echo.
pause
goto done

:done
endlocal
goto :eof

REM ---- :find_python -> sets PYBIN to a REAL Python 3, else leaves it empty.
REM "where python" alone is NOT enough: Windows ships a fake Microsoft Store
REM alias also named python.exe. Only an interpreter reporting "Python 3.x"
REM (or a well-known install path) counts.
:find_python
set PYBIN=
where python >nul 2>&1
if %ERRORLEVEL% NEQ 0 goto findpy_paths
python --version 2>&1 | findstr /r /c:"^Python 3\." >nul
if %ERRORLEVEL% NEQ 0 goto findpy_paths
set PYBIN=python
goto findpy_done
:findpy_paths
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" set PYBIN=%LOCALAPPDATA%\Programs\Python\Python313\python.exe
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set PYBIN=%LOCALAPPDATA%\Programs\Python\Python312\python.exe
if exist "C:\Program Files\Python313\python.exe" set PYBIN=C:\Program Files\Python313\python.exe
if exist "C:\Program Files\Python312\python.exe" set PYBIN=C:\Program Files\Python312\python.exe
if exist "C:\Program Files (x86)\Python313\python.exe" set PYBIN=C:\Program Files (x86)\Python313\python.exe
:findpy_done
exit /b 0

REM ---- :migrate_from "folder" -> copies old user data in (never overwrites) ----
:migrate_from
set MIGSRC=%~1
if not defined MIGSRC exit /b 0
if /i "%MIGSRC%"=="%CURDIR%" exit /b 0
set MIGBACK=%MIGSRC%\ai UI DESIGN\backend
if not exist "%MIGBACK%\.env" if not exist "%MIGBACK%\neo_accounts" if not exist "%MIGBACK%\memory" exit /b 0
echo    Found your previous install, carrying over your data...
if not exist "ai UI DESIGN\backend\.env" if exist "%MIGBACK%\.env" copy /y "%MIGBACK%\.env" "ai UI DESIGN\backend\.env" >nul
for %%F in (neo_accounts memory vault documents rag_docs generated_code editor_assets) do (
  if not exist "ai UI DESIGN\backend\%%F" if exist "%MIGBACK%\%%F" xcopy /e /i /y /q "%MIGBACK%\%%F" "ai UI DESIGN\backend\%%F" >nul
)
echo    Done - accounts, keys, memory and documents carried over.
exit /b 0
