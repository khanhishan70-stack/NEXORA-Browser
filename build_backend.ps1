# Builds the standalone AI backend shipped to users, so their PC needs no Python at all.
# Output: "ai UI DESIGN\backend\backend-bin\nexo-backend.exe" (+ _internal).
# Run once before building a release ZIP; make_release_zip.ps1 ships backend-bin as-is.
$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
$backend = Join-Path $base 'ai UI DESIGN\backend'
$py = Join-Path $backend 'venv\Scripts\python.exe'

if (-not (Test-Path $py)) {
  throw "Backend venv not found at $py. Run launch.bat once (or: python -m venv `"$backend\venv`") first."
}

Push-Location $backend
try {
  Write-Host '[1/2] Building bundled backend with PyInstaller...'
  # pyautogui/pywin32 ARE needed (chat probes pyautogui for mouse commands, voice uses
  # pythoncom). PyInstaller's stock pywin32 hooks handle them correctly as long as the
  # venv's pywin32 matches the venv's Python (pywintypes312.dll for Python 3.12); a
  # mismatched pywin32 makes the build die with "Failed to retrieve attribute __file__".
  $exclude = @('tkinter', 'matplotlib', 'IPython', 'tensorflow', 'torch') |
    ForEach-Object { "--exclude-module=$_" }
  & $py -m PyInstaller --noconfirm --clean --onedir --name nexo-backend `
    --distpath backend-build\dist --workpath backend-build\work --specpath backend-build `
    @exclude app.py
  if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed (exit $LASTEXITCODE)" }

  $built = Join-Path $backend 'backend-build\dist\nexo-backend'
  if (-not (Test-Path (Join-Path $built 'nexo-backend.exe'))) {
    throw "Expected exe not found in $built"
  }

  $out = Join-Path $backend 'backend-bin'
  Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item $built $out -Recurse
  $mb = [math]::Round((Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
  Write-Host "[2/2] Bundled backend ready: $out ($mb MB)" -ForegroundColor Green
} finally {
  Pop-Location
}
