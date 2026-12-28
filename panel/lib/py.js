'use strict';

/*
 * Tanvir Panel - Python egg
 *
 * Keep this file at  lib/py.js  next to the installer's index.js.
 * The installer uploads it to the panel (<panel>/lib/py.js) and the panel
 * loads it with require('./lib/py').
 *
 * What the egg does on every start (like the Pterodactyl Python egg):
 *   1. temp + pip cache live inside the server folder
 *   2. optional git clone / git pull (GIT_REPO, GIT_BRANCH, GIT_USERNAME, GIT_TOKEN, AUTO_UPDATE)
 *   3. creates a .venv, installs ADDITIONAL packages and requirements.txt
 *   4. runs  python -u <main file>
 * No package.json is ever needed.
 */

const STARTUP = [
  'echo "Python Egg by Tanvir Official"',
  'mkdir -p tmp pip_cache',
  'export TMPDIR="$PWD/tmp" TEMP="$PWD/tmp" TMP="$PWD/tmp" PIP_CACHE_DIR="$PWD/pip_cache"',
  'if [ "$USER_UPLOADED_FILES" != "1" ] && [ -n "$GIT_REPO" ]; then',
  '  if ! command -v git >/dev/null 2>&1; then',
  '    echo "[WARN] git is not installed on this VPS (apt install -y git)"',
  '  else',
  '    URL="$GIT_REPO"',
  '    if [ -n "$GIT_USERNAME" ] && [ -n "$GIT_TOKEN" ]; then URL="https://$GIT_USERNAME:$GIT_TOKEN@${GIT_REPO#https://}"; fi',
  '    if [ -d .git ]; then',
  '      if [ "$AUTO_UPDATE" = "1" ]; then echo "[INFO] git pull"; git pull; fi',
  '    else',
  '      echo "[INFO] Cloning $GIT_REPO"',
  '      rm -rf git_tmp_clone',
  '      if git clone ${GIT_BRANCH:+--branch "$GIT_BRANCH"} "$URL" git_tmp_clone; then cp -a git_tmp_clone/. . && rm -rf git_tmp_clone; else echo "[ERROR] git clone failed"; fi',
  '    fi',
  '  fi',
  'fi',
  'if [ ! -f "./$MAIN_FILE" ]; then',
  '  echo "[ERROR] $MAIN_FILE not found in this folder. Upload it in Files, or change the main file in Startup. Files here:"',
  '  ls',
  '  exit 1',
  'fi',
  'if ! command -v python3 >/dev/null 2>&1; then',
  '  echo "[ERROR] python3 is not installed on this VPS. Run: apt install -y python3 python3-venv python3-pip"',
  '  exit 1',
  'fi',
  'if [ ! -x .venv/bin/python ]; then',
  '  echo "[INFO] Creating virtual environment..."',
  '  rm -rf .venv',
  '  python3 -m venv .venv >/dev/null 2>&1 || { echo "[WARN] python3-venv is missing, using system Python"; rm -rf .venv; }',
  'fi',
  'if [ -x .venv/bin/python ]; then PY=.venv/bin/python; else PY=python3; fi',
  'pipi() {',
  '  if [ "$PY" = "python3" ]; then python3 -m pip install --no-cache-dir -U --user --break-system-packages "$@"; else "$PY" -m pip install --no-cache-dir -U "$@"; fi',
  '}',
  'if [ -n "$PY_UNPACKAGES" ]; then "$PY" -m pip uninstall -y $PY_UNPACKAGES || true; fi',
  'if [ -n "$PY_PACKAGES" ]; then',
  '  echo "[INFO] Installing $PY_PACKAGES"',
  '  pipi $PY_PACKAGES || { echo "[ERROR] pip install failed, read the lines above"; exit 1; }',
  'fi',
  'REQ="${REQUIREMENTS_FILE:-requirements.txt}"',
  'if [ -f "$REQ" ]; then',
  '  echo "[INFO] Installing packages from $REQ, please wait..."',
  '  pipi -r "$REQ" || { echo "[ERROR] pip install failed, read the lines above"; exit 1; }',
  '  echo "[OK] Packages installed"',
  'else',
  '  echo "[WARN] $REQ not found, skipping package install"',
  'fi',
  'exec "$PY" -u "./$MAIN_FILE" $PY_ARGS'
].join('\n');

module.exports = {
  id: 'python',
  label: 'Python',
  mainFile: 'main.py',
  startup: STARTUP,
  packagesPlaceholder: 'e.g. requests flask',

  isPython(app) {
    return !!app && app.type === 'python';
  },

  // a command written by any version of this egg
  isEggCommand(cmd) {
    return String(cmd || '').indexOf('Python Egg by Tanvir Official') !== -1;
  },

  // true when the saved command is empty, the Node.js one, or an egg command
  needsEggCommand(cmd) {
    return !cmd || String(cmd).indexOf('Node.js Egg') !== -1 || String(cmd).indexOf('npm install') !== -1 || this.isEggCommand(cmd);
  },

  // the panel exports these from the Startup variables
  prepareEnv(app, env) {
    env.MAIN_FILE = app.mainFile || 'main.py';
    env.REQUIREMENTS_FILE = app.requirementsFile || 'requirements.txt';
    env.PY_PACKAGES = app.nodePackages || '';
    env.PY_UNPACKAGES = app.unNodePackages || '';
    env.PY_ARGS = app.nodeArgs || '';
    env.GIT_REPO = app.gitRepo || '';
    env.GIT_BRANCH = app.gitBranch || '';
    env.GIT_USERNAME = app.gitUser || '';
    env.GIT_TOKEN = app.gitToken || '';
    env.USER_UPLOADED_FILES = app.userUploaded ? '1' : '0';
    env.AUTO_UPDATE = app.autoUpdate ? '1' : '0';
    env.PYTHONUNBUFFERED = '1';
    env.PIP_DISABLE_PIP_VERSION_CHECK = '1';
    return env;
  }
};
