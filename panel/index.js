'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const py = require('./lib/py');
const { spawn, spawnSync, execFile } = require('child_process');
const express = require('express');
const multer = require('multer');
let AdmZip = null;
try { AdmZip = require('adm-zip'); } catch (e) {}

const PANEL_NAME = process.env.PANEL_NAME || 'Tanvir Panel';
const PORT = Number(process.env.PORT || 3000);
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'tanvir123';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'files');
const LOG_DIR = path.join(DATA_DIR, 'logs');
const APPS_FILE = path.join(DATA_DIR, 'apps.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const PANEL_LOG = path.join(LOG_DIR, 'panel.log');

const FILES_ROOT = path.resolve(
  process.env.FILES_ROOT ||
  (fs.existsSync('/home/container') ? '/home/container' : UPLOAD_DIR)
);

for (const d of [DATA_DIR, UPLOAD_DIR, LOG_DIR, FILES_ROOT]) {
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
}

function _d(s) {
  return String(s).replace(/§\{/g, '$' + '{');
}

// ✅ FIXED STARTUP COMMAND: handles ts-node safely and prevents /usr/local/bin/ directory error
var DEFAULT_STARTUP_COMMAND = _d(
  "ESC=$(printf '\\033'); printf \"§{ESC}c\"; echo -e \"\\n§{ESC}[1;36m✨ Node.js Egg by Tanvir Official ✨§{ESC}[0m\\n\"; " +
  "if [[ -d .git ]] && [[ \"0\" == \"1\" ]]; then git pull; fi; " +
  "if [[ ! -z \"§{UNNODE_PACKAGES}\" ]]; then npm uninstall §{UNNODE_PACKAGES}; fi; " +
  "if [[ ! -z \"§{NODE_PACKAGES}\" ]]; then npm install §{NODE_PACKAGES}; fi; " +
  "if [ -f /home/container/package.json ]; then npm install; fi; " +
  "if [[ \"0\" == \"1\" ]]; then " +
  "if [[ -z \"§{MANUAL_COMMAND}\" ]]; then " +
  "echo -e \"\\n§{ESC}[0;31m[ERROR FATAL] Mode Command Manual AKTIF, tetapi kolom 'Command Manual' KOSONG!§{ESC}[0m\\n§{ESC}[0;33mSilakan isi perintah yang ingin dijalankan terlebih dahulu, atau MATIKAN mode 'Gunakan Command Manual'-nya.§{ESC}[0m\\n\"; exit 1; " +
  "else eval \"§{MANUAL_COMMAND}\"; fi; " +
  "else " +
  "if [[ \"1\" == \"1\" ]] && [ -f /home/container/package.json ] && node -e \"const p=require('/home/container/package.json'); process.exit((p.scripts && p.scripts.start) ? 0 : 1);\" 2>/dev/null; then npm start; " +
  "elif [[ \"§{MAIN_FILE}\" == *.js ]]; then node \"/home/container/§{MAIN_FILE}\" §{NODE_ARGS}; " +
  "elif command -v ts-node >/dev/null 2>&1; then ts-node --esm \"/home/container/§{MAIN_FILE}\" §{NODE_ARGS}; " +
  "else echo -e \"\\n§{ESC}[0;31m[FATAL] ts-node not found and main file is not .js. Please install ts-node globally (npm i -g ts-node) or set MAIN_FILE to a .js file.§{ESC}[0m\"; exit 1; fi; " +
  "fi"
);

function readJson(f, fb) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fb; }
}
function writeJson(f, v) {
  fs.writeFileSync(f, JSON.stringify(v, null, 2));
}
function esc(v) {
  return String(v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function log() {
  var line = '[' + new Date().toISOString() + '] ' + Array.prototype.slice.call(arguments).map(function (a) {
    return typeof a === 'string' ? a : JSON.stringify(a);
  }).join(' ');
  console.log(line);
  try { fs.appendFileSync(PANEL_LOG, line + '\n'); } catch (e) {}
}
function tail(f, n) {
  if (!fs.existsSync(f)) return '';
  var fd = fs.openSync(f, 'r');
  try {
    var size = fs.fstatSync(fd).size;
    var len = Math.min(size, 600 * 1024);
    var buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    var text = buf.toString('utf8');
    if (size > len) text = text.slice(text.indexOf('\n') + 1);
    return text.split('\n').slice(-n).join('\n');
  } finally {
    fs.closeSync(fd);
  }
}
function memMb() {
  try {
    var r = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
    if (r !== 'max') {
      var v = Number(r);
      if (isFinite(v) && v > 0) return Math.floor(v / 1024 / 1024);
    }
  } catch (e) {}
  try {
    var r2 = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim();
    var v2 = Number(r2);
    if (isFinite(v2) && v2 > 0 && v2 < 1e15) return Math.floor(v2 / 1024 / 1024);
  } catch (e) {}
  return Math.round(os.totalmem() / 1024 / 1024);
}
function freeMb() {
  return Math.round(os.freemem() / 1024 / 1024);
}

function getSettings() {
  var s = readJson(SETTINGS_FILE, null);
  if (!s || typeof s !== 'object') {
    s = { defaultStartup: DEFAULT_STARTUP_COMMAND };
    writeJson(SETTINGS_FILE, s);
  }
  if (!s.defaultStartup) s.defaultStartup = DEFAULT_STARTUP_COMMAND;
  return s;
}
function saveSettings(s) {
  writeJson(SETTINGS_FILE, s);
}

function getApps() {
  var a = readJson(APPS_FILE, []);
  return Array.isArray(a) ? a : [];
}
function setApps(a) {
  writeJson(APPS_FILE, a);
}

var running = new Map();

function listeningPorts() {
  var used = {};
  ['/proc/net/tcp', '/proc/net/tcp6'].forEach(function (f) {
    try {
      fs.readFileSync(f, 'utf8').split('\n').slice(1).forEach(function (line) {
        var p = line.trim().split(/\s+/);
        if (p[3] === '0A') used[parseInt(p[1].split(':')[1], 16)] = true;
      });
    } catch (e) {}
  });
  return used;
}

function usedPorts() {
  var used = listeningPorts();
  getApps().forEach(function (a) { if (a.port) used[a.port] = true; });
  return used;
}

var PORTS_FILE = path.join(DATA_DIR, 'ports.json');

function parsePorts(text) {
  var out = [], seen = {};
  String(text || '').split(/[\s,;]+/).forEach(function (t) {
    var m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(t);
    if (!m) return;
    var a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 5000) return;
    for (var p = a; p <= b && p <= 65535; p++) {
      if (p > 0 && !seen[p]) { seen[p] = true; out.push(p); }
    }
  });
  return out;
}

function portList() {
  var list = parsePorts(readJson(PORTS_FILE, {}).text);
  if (list.length) return list;
  for (var p = 2000; p <= 3000; p++) list.push(p);
  return list;
}

function allocPort() {
  var used = usedPorts();
  var list = portList();
  for (var i = 0; i < list.length; i++) {
    if (!used[list[i]] && list[i] !== PORT) return list[i];
  }
  return 0;
}

function ensurePort(a) {
  if (a.port) return;
  a.port = allocPort();
  setApps(getApps().map(function (x) { if (x.id === a.id) x.port = a.port; return x; }));
}

function createApp(data) {
  var settings = getSettings();
  var id = 'app_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  var app = {
    id: id,
    name: data.name || 'unnamed',
    command: data.command || settings.defaultStartup || DEFAULT_STARTUP_COMMAND,
    startupCommand: data.startupCommand || data.command || settings.defaultStartup || DEFAULT_STARTUP_COMMAND,
    cwd: data.cwd || FILES_ROOT,
    mainFile: data.mainFile || 'index.js',
    nodeArgs: data.nodeArgs || '',
    nodePackages: data.nodePackages || '',
    unNodePackages: data.unNodePackages || '',
    manualCommand: data.manualCommand || '',
    autoStart: data.autoStart === true || data.autoStart === 'true' || data.autoStart === 'on',
    port: allocPort(),
    createdAt: new Date().toISOString()
  };
  var apps = getApps();
  apps.push(app);
  setApps(apps);
  return app;
}

function fixCommand(cmd) {
  // old saved commands point to /home/container, which may not exist on this VPS
  return String(cmd || '').split('/home/container/').join('./');
}

function hasStartScript(dir) {
  var p = readJson(path.join(dir, 'package.json'), null);
  return !!(p && p.scripts && p.scripts.start);
}

function findAppDir(base, mainFile) {
  if (fs.existsSync(path.join(base, mainFile)) || hasStartScript(base)) return base;
  var queue = [{ dir: base, depth: 0 }];
  while (queue.length) {
    var cur = queue.shift();
    var entries = [];
    try { entries = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (e) {}
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.charAt(0) === '.') continue;
      if (cur.dir === FILES_ROOT && e.name === 'servers') continue;
      var sub = path.join(cur.dir, e.name);
      if (fs.existsSync(path.join(sub, mainFile))) return sub;
      if (cur.depth < 1) queue.push({ dir: sub, depth: cur.depth + 1 });
    }
  }
  return null;
}

var SAFE_STARTUP = [
  'echo "Node.js Egg by Tanvir Official"',
  'if [ -x node_modules/.bin/pm2 ]; then node_modules/.bin/pm2 kill >/dev/null 2>&1; fi',
  'if [ -n "$UNNODE_PACKAGES" ]; then npm uninstall $UNNODE_PACKAGES; fi',
  'if [ -n "$NODE_PACKAGES" ]; then npm install $NODE_PACKAGES; fi',
  'if [ ! -f package.json ] && [ -f requirements.txt ]; then',
  '  echo "[HINT] This looks like a Python project. Open Startup and set the Egg to Python."',
  'fi',
  'if [ -f package.json ]; then',
  '  echo "[INFO] Installing packages from package.json, please wait..."',
  '  npm install --no-audit --no-fund || { echo "[ERROR] npm install failed, read the lines above"; exit 1; }',
  '  echo "[OK] Packages installed"',
  'else',
  '  echo "[WARN] package.json not found in this folder:"; ls',
  'fi',
  'if [ -f package.json ] && node -e "var p=require(process.cwd()+String.fromCharCode(47)+\'package.json\');process.exit(p.scripts&&p.scripts.start?0:1)"; then',
  '  exec npm start',
  'else',
  '  exec node "./$MAIN_FILE" $NODE_ARGS',
  'fi'
].join('\n');

// the old egg command (or any command with a syntax error) is replaced by SAFE_STARTUP
function pickCommand(cmd) {
  if (!cmd || cmd.indexOf('Node.js Egg') !== -1) return SAFE_STARTUP;
  if (spawnSync('/bin/bash', ['-n', '-c', cmd]).status !== 0) return SAFE_STARTUP;
  return cmd;
}

// writes whole lines only, so long output from stdout and stderr never gets cut in the middle
function lineWriter(out) {
  var dec = new (require('string_decoder').StringDecoder)('utf8');
  var buf = '';
  var timer = null;
  function flush() {
    clearTimeout(timer);
    if (buf) { out.write(buf); buf = ''; }
  }
  return {
    write: function (chunk) {
      buf += dec.write(chunk);
      var i = buf.lastIndexOf('\n');
      if (i !== -1) {
        out.write(buf.slice(0, i + 1));
        buf = buf.slice(i + 1);
      }
      clearTimeout(timer);
      if (buf) timer = setTimeout(flush, 250);
    },
    flush: flush
  };
}

function startApp(id) {
  var apps = getApps();
  var app = apps.find(function (a) { return a.id === id; });
  if (!app) throw new Error('App not found');
  if (running.has(id)) return app;
  if (app.diskLimit && diskUsage(app.cwd) > app.diskLimit * 1048576) {
    fs.writeFileSync(path.join(LOG_DIR, id + '.log'), '[ERROR] Disk limit reached. Ask the admin for more space.\n');
    return app;
  }

  var logFile = path.join(LOG_DIR, id + '.log');
  var out = fs.createWriteStream(logFile, { flags: 'w' });

  var cmdToRun = app.startupCommand || app.command || getSettings().defaultStartup || DEFAULT_STARTUP_COMMAND;
  if (py.isPython(app) && !app.customCommand) cmdToRun = py.startup;
  if (!py.isPython(app) && py.isEggCommand(cmdToRun)) cmdToRun = DEFAULT_STARTUP_COMMAND;
  var baseDir = app.cwd && fs.existsSync(app.cwd) ? app.cwd : FILES_ROOT;
  var mainFile = app.mainFile || (py.isPython(app) ? py.mainFile : 'index.js');
  var cwdToUse = findAppDir(baseDir, mainFile);
  if (!cwdToUse) {
    var found = [];
    try { found = fs.readdirSync(baseDir); } catch (e) {}
    out.end('\n[ERROR] ' + mainFile + ' not found in ' + baseDir + '\nFiles there: ' + (found.join(', ') || '(empty)') + '\nUpload your bot in the Files tab, or change Main File in the Startup tab.\n');
    return app;
  }
  cmdToRun = pickCommand(fixCommand(cmdToRun));
  out.write('\n[OK] Running in ' + cwdToUse + '\n');

  var env = Object.assign({}, process.env, {
    MAIN_FILE: app.mainFile || 'index.js',
    NODE_ARGS: app.nodeArgs || '',
    NODE_PACKAGES: app.nodePackages || '',
    UNNODE_PACKAGES: app.unNodePackages || '',
    MANUAL_COMMAND: app.manualCommand || app.command || ''
  });

  if (py.isPython(app)) py.prepareEnv(app, env);
  ensurePort(app);
  if (app.port && listeningPorts()[app.port]) {
    var freePort = allocPort();
    if (freePort) {
      app.port = freePort;
      setApps(getApps().map(function (x) { if (x.id === app.id) x.port = freePort; return x; }));
    }
  }
  if (!app.port) {
    out.end('\n[ERROR] No free port left. Add more ports in Dashboard > Port list.\n');
    return app;
  }
  env.PORT = String(app.port);
  out.write('[INFO] Server port: ' + app.port + ' (your bot must listen on process.env.PORT)\n');
  env.SERVER_PORT = String(app.port);
  if (process.env.PUBLIC_HOST) env.SERVER_IP = process.env.PUBLIC_HOST;
  env.FORCE_COLOR = '1';
  env.npm_config_color = 'always';
  delete env.ADMIN_USER;
  delete env.ADMIN_PASS;
  env.PATH = path.dirname(process.execPath) + ':' + (env.PATH || '/usr/local/bin:/usr/bin:/bin');
  env.PM2_HOME = path.join(DATA_DIR, 'pm2', id);
  env.PANEL_APP_ID = id;

  var child = spawn('/bin/bash', ['-c', cmdToRun], {
    cwd: cwdToUse,
    env: env,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  var writers = [lineWriter(out), lineWriter(out)];
  child.stdout.on('data', function (d) { writers[0].write(d); });
  child.stderr.on('data', function (d) { writers[1].write(d); });
  child.on('close', function (code) {
    writers[0].flush();
    writers[1].flush();
    out.end('\n[INFO] Process stopped (exit code ' + code + ')\n');
  });

  child.on('error', function (err) {
    log('App spawn error', id, err.message);
    running.delete(id);
  });
  child.on('exit', function (code) {
    running.delete(id);
    log('App exited', id, 'code=' + code);
  });

  running.set(id, { child: child, app: app, logFile: logFile, cwd: cwdToUse, env: env, startedAt: Date.now() });
  log('App started', id, 'pid=' + child.pid);
  return app;
}

function stopApp(id) {
  var entry = running.get(id);
  if (!entry) return false;
  var pm2 = path.join(entry.cwd, 'node_modules', '.bin', 'pm2');
  if (fs.existsSync(pm2)) execFile(pm2, ['kill'], { cwd: entry.cwd, env: entry.env }, function () {});
  var pid = entry.child.pid;
  try { process.kill(-pid, 'SIGTERM'); } catch (e) {}
  setTimeout(function () {
    try { process.kill(-pid, 'SIGKILL'); } catch (e) {}
  }, 2500);
  return true;
}

function deleteApp(id) {
  stopApp(id);
  setApps(getApps().filter(function (a) { return a.id !== id; }));
}

/* -------------------------------------------------------------------------- */
/* Safe File Manager Helpers                                                  */
/* -------------------------------------------------------------------------- */

function normalizeRel(rel) {
  if (!rel) return '';
  var cleaned = String(rel).replace(/\\/g, '/').replace(/^\/+/, '').trim();
  var parts = cleaned.split('/').filter(function (p) { return p && p !== '.'; });
  if (parts.indexOf('..') !== -1) return '';
  return parts.join('/');
}

function hidesServers(root) {
  return root === FILES_ROOT && !!currentFileApp;
}

function resolveInsideRoot(rel, rootOverride) {
  var safeRel = normalizeRel(rel);
  var root = rootOverride || currentRoot || FILES_ROOT;
  if (hidesServers(root) && /^servers(\/|$)/.test(safeRel)) throw new Error('Path outside root');
  var full = path.resolve(root, safeRel);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Path outside root');
  }
  if (root !== FILES_ROOT) {
    var probe = full;
    while (!fs.existsSync(probe)) probe = path.dirname(probe);
    var real = fs.realpathSync(probe);
    var realRoot = fs.realpathSync(root);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new Error('Path outside root');
  }
  return { rel: safeRel, full: full };
}

function resolveInsideDir(dirRel, targetRel) {
  var combined = normalizeRel((dirRel ? dirRel + '/' : '') + String(targetRel || ''));
  return resolveInsideRoot(combined);
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function copyRecursive(src, dest) {
  var stat = fs.lstatSync(src);
  if (stat.isDirectory()) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    var entries = fs.readdirSync(src);
    for (var i = 0; i < entries.length; i++) {
      copyRecursive(path.join(src, entries[i]), path.join(dest, entries[i]));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function addPathToZip(zip, fullPath, zipBase) {
  var stat = fs.lstatSync(fullPath);
  if (stat.isDirectory()) {
    var entries = fs.readdirSync(fullPath);
    if (entries.length === 0) {
      zip.addFile(zipBase + '/', Buffer.alloc(0));
    } else {
      for (var i = 0; i < entries.length; i++) {
        addPathToZip(zip, path.join(fullPath, entries[i]), zipBase + '/' + entries[i]);
      }
    }
  } else {
    zip.addLocalFile(fullPath, path.dirname(zipBase), path.basename(zipBase));
  }
}

function listDir(relDir) {
  var resolved = resolveInsideRoot(relDir);
  if (!fs.existsSync(resolved.full)) return { rel: '', full: currentRoot || FILES_ROOT, items: [] };
  if (!fs.statSync(resolved.full).isDirectory()) return { rel: '', full: currentRoot || FILES_ROOT, items: [] };

  var entries = fs.readdirSync(resolved.full, { withFileTypes: true });
  if (hidesServers(currentRoot || FILES_ROOT) && !resolved.rel) {
    entries = entries.filter(function (e) { return e.name !== 'servers'; });
  }
  var items = entries.map(function (e) {
    var fullPath = path.join(resolved.full, e.name);
    var st = null;
    try { st = fs.lstatSync(fullPath); } catch (err) {}
    var isDir = e.isDirectory();
    return {
      name: e.name,
      rel: normalizeRel((resolved.rel ? resolved.rel + '/' : '') + e.name),
      isDir: isDir,
      size: st ? st.size : 0,
      sizeText: isDir ? '-' : formatSize(st ? st.size : 0),
      mtime: st ? st.mtime.toISOString() : '',
      mode: st ? (st.mode & 0o777).toString(8).padStart(3, '0') : '644'
    };
  }).sort(function (a, b) {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { rel: resolved.rel, full: resolved.full, items: items };
}

function listFiles() {
  try {
    var res = listDir('');
    return res.items.map(function (i) {
      return { name: i.name, size: i.size, mtime: i.mtime, isDir: i.isDir };
    });
  } catch (e) {
    return [];
  }
}

/* -------------------------------------------------------------------------- */
/* Express App & Middleware                                                   */
/* -------------------------------------------------------------------------- */

var app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

var upload = multer({
  storage: multer.diskStorage({
    destination: function (req, _f, cb) {
      try {
        var target = resolveInsideRoot(req.query.dir || (req.body && req.body.dir) || '', req.root || null);
        fs.mkdirSync(target.full, { recursive: true });
        cb(null, target.full);
      } catch (e) {
        cb(e);
      }
    },
    filename: function (_r, file, cb) {
      var safe = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, safe);
    }
  }),
  limits: { fileSize: 500 * 1024 * 1024 }
});

var SECRET_FILE = path.join(DATA_DIR, 'secret.key');
var SECRET = '';
try { SECRET = fs.readFileSync(SECRET_FILE, 'utf8'); } catch (e) {}
if (!SECRET) {
  SECRET = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 });
}

var USERS_FILE = path.join(DATA_DIR, 'users.json');
var currentUser = null;
var currentPath = '';
var currentRoot = null;
var currentPerms = null;
var currentFileApp = null;

function getUsers() { return readJson(USERS_FILE, []); }

function hashPass(pass, salt) {
  return crypto.scryptSync(String(pass), salt, 32).toString('hex');
}

function secretOf(name) {
  if (name === ADMIN_USER) return ADMIN_PASS;
  var u = getUsers().find(function (x) { return x.email === name; });
  return u ? u.hash : null;
}

function sign(exp, name) {
  return crypto.createHmac('sha256', SECRET).update(exp + ':' + name + ':' + secretOf(name)).digest('hex');
}

function userOf(req) {
  var m = new RegExp('(?:^|;\\s*)tp_session_' + PORT + '=(\\d+)\\.([\\w-]+)\\.([a-f0-9]{64})').exec(req.headers.cookie || '');
  if (!m || Number(m[1]) < Date.now()) return null;
  var name = Buffer.from(m[2], 'base64url').toString();
  if (secretOf(name) === null) return null;
  if (!crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(sign(m[1], name)))) return null;
  return { name: name, admin: name === ADMIN_USER, role: roleOf(name) };
}

function checkLogin(name, pass) {
  if (name === ADMIN_USER) return pass === ADMIN_PASS ? ADMIN_USER : null;
  var email = name.trim().toLowerCase();
  var u = getUsers().find(function (x) { return x.email === email; });
  return u && hashPass(pass, u.salt) === u.hash ? u.email : null;
}

function userRecord(name) {
  return getUsers().find(function (u) { return u.email === name; }) || null;
}

function roleOf(name) {
  if (name === ADMIN_USER) return 'owner';
  var u = userRecord(name);
  return u ? (u.role === 'admin' ? 'admin' : 'user') : null;
}

function appById(id) {
  return getApps().find(function (a) { return a.id === id; }) || null;
}

// 'full' = owner, or an admin on a server that admin created; 'view' = admin with the view right on someone else's server;
// 'user' = the server was given to this user
function accessOf(a) {
  if (!currentUser || !a) return null;
  if (currentUser.admin) return 'full';
  if (currentUser.role === 'admin') {
    if (a.owner === currentUser.name) return 'full';
    var u = userRecord(currentUser.name);
    return u && u.viewOthers ? 'view' : null;
  }
  return a.owner === currentUser.name ? 'user' : null;
}

function canPower(a) {
  var l = accessOf(a);
  return l === 'full' || l === 'user';
}

function visibleApps() {
  var apps = getApps();
  if (!currentUser || currentUser.admin) return apps;
  return apps.filter(function (a) { return !!accessOf(a); });
}

function fileApp(name) {
  var servers = path.join(FILES_ROOT, 'servers') + path.sep;
  return getApps().find(function (a) {
    var p = a.perms || {};
    return a.owner === name && (p.view || p.upload || p.delete || p.edit || p.archive || p.download) &&
      a.cwd && path.resolve(a.cwd).startsWith(servers) && fs.existsSync(a.cwd);
  }) || null;
}

function canDo(p) {
  return !!currentUser && (currentUser.admin || !!(currentPerms && currentPerms[p]));
}

function fileNeed(req) {
  var p = req.path;
  if (req.method === 'GET') {
    if (p === '/files') return ['any'];
    if (p === '/files/edit') return ['view'];
    if (p === '/download' || p.indexOf('/download/') === 0) return ['view', 'download'];
    return null;
  }
  if (req.method !== 'POST') return null;
  if (p === '/api/upload') return ['upload'];
  if (p === '/api/files/delete' || /^\/api\/files\/[^/]+\/delete$/.test(p)) return ['view', 'delete'];
  if (['/api/files/mkdir', '/api/files/create', '/api/files/edit', '/api/files/rename', '/api/files/move', '/api/files/copy', '/api/files/chmod'].indexOf(p) !== -1) return ['view', 'edit'];
  if (p === '/api/files/archive' || p === '/api/files/unarchive') return ['view', 'archive'];
  return null;
}

// normal users: console and power buttons of their own servers, plus only the file rights the admin gave
function isAccountRoute(req) {
  return (req.method === 'GET' && req.path === '/account') ||
    (req.method === 'POST' && (req.path === '/api/account/password' || req.path === '/api/account/email'));
}

function limitAdmin(req, res, next) {
  var p = req.path;
  var deny = function () { return res.status(403).send('Not allowed'); };
  var need = fileNeed(req);
  if (need) {
    var ok = !!currentPerms && need.every(function (k) { return k === 'any' || currentPerms[k]; });
    return ok ? next() : deny();
  }
  if (req.method === 'GET' && (p === '/' || p === '/console')) return next();
  if (isAccountRoute(req)) return next();
  if (req.method === 'GET' && p === '/users') return next();
  if (req.method === 'POST' && (p === '/api/apps' || p === '/api/users')) return next();
  var m = /^\/api\/apps\/([\w-]+)\/(start|stop|restart|delete|input)$/.exec(p);
  if (req.method === 'POST' && m) return accessOf(appById(m[1])) === 'full' ? next() : deny();
  if (req.method === 'GET' && (p === '/api/logs' || p === '/api/stats' || p === '/activity')) {
    return accessOf(appById(String(req.query.app || ''))) ? next() : deny();
  }
  if (req.method === 'GET' && p === '/startup') return accessOf(appById(String(req.query.app || ''))) === 'full' ? next() : deny();
  if (req.method === 'POST' && p === '/api/startup') return accessOf(appById(String(req.body.appId || ''))) === 'full' ? next() : deny();
  return deny();
}

function limitUser(req, res, next) {
  if (currentUser.admin) return next();
  if (currentUser.role === 'admin') return limitAdmin(req, res, next);
  var need = fileNeed(req);
  if (need) {
    var ok = !!currentPerms && need.every(function (k) { return k === 'any' || currentPerms[k]; });
    return ok ? next() : res.status(403).send('Not allowed');
  }
  var id = null;
  var m = /^\/api\/apps\/([\w-]+)\/(start|stop|restart)$/.exec(req.path);
  if (req.method === 'POST' && m) id = m[1];
  if (req.method === 'GET' && (req.path === '/api/logs' || req.path === '/api/stats' || req.path === '/activity' || req.path === '/startup')) id = req.query.app;
  if (req.method === 'POST' && req.path === '/api/startup') id = String(req.body.appId || '');
  if (req.method === 'GET' && req.path === '/console') return next();
  if (isAccountRoute(req)) return next();
  if (typeof id === 'string' && visibleApps().some(function (a) { return a.id === id; })) return next();
  if (req.method === 'GET' && req.path === '/') return res.redirect('/console');
  return res.status(403).send('Not allowed');
}

function loginHtml(failed) {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Login - ' + esc(PANEL_NAME) + '</title><style>',
    '*{box-sizing:border-box}',
    'body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px 12px;font-family:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e5e7eb;background:#334150}',
    'h1{margin:0 0 22px;font-size:34px;font-weight:500;text-align:center;color:#e5e7eb}',
    '.box{width:100%;max-width:520px;padding:24px;border-radius:8px;background:#fff;color:#374151;box-shadow:0 10px 30px rgba(0,0,0,.35)}',
    '.mark{display:flex;align-items:center;justify-content:center;margin:6px 0 26px;min-height:120px}',
    '.mark img{max-width:230px;max-height:230px;object-fit:contain}',
    '.mark b{width:96px;height:96px;border-radius:24px;display:flex;align-items:center;justify-content:center;font-size:48px;color:#fff;background:linear-gradient(135deg,#3b82f6,#8b5cf6)}',
    'label{display:block;margin:0 0 8px;font-size:14px;letter-spacing:.03em;text-transform:uppercase;color:#4b5563}',
    'input{width:100%;margin-bottom:22px;padding:16px;font-size:16px;color:#111827;background:#fff;border:2px solid #cbd5e1;border-radius:6px;outline:none}',
    'input:focus{border-color:#3b82f6}',
    'button{width:100%;padding:18px;font-size:17px;color:#fff;background:#3b82f6;border:1px solid #2563eb;border-radius:6px;cursor:pointer}',
    'button:hover{background:#2563eb}',
    '.err{margin:0 0 18px;padding:12px;border-radius:6px;font-size:14px;color:#991b1b;background:#fee2e2}',
    '.foot{margin-top:22px;font-size:13px;color:#8b98a8;text-align:center}',
    '</style></head><body>',
    '<h1>Login to Continue</h1>',
    '<form class="box" method="post" action="/login">',
    '<div class="mark"><b id="lt">T</b><img src="/logo.jpg" alt="" onload="document.getElementById(\'lt\').style.display=\'none\'" onerror="this.remove()"></div>',
    (failed ? '<p class="err">Wrong username or password. Try again.</p>' : ''),
    '<label for="u">Username or Email</label>',
    '<input id="u" type="text" name="username" autocomplete="username" autocapitalize="none" required>',
    '<label for="p">Password</label>',
    '<input id="p" type="password" name="password" autocomplete="current-password" required>',
    '<button type="submit">Lᴏɢɪɴ</button>',
    '</form>',
    '<div class="foot">Tᴀɴᴠɪʀ-Hᴏꜱᴛɪɴɢ • 2026 • Aʟʟ Rɪɢʜᴛ Rᴇꜱᴇʀᴠᴇᴅ</div>',
    '</body></html>'
  ].join('');
}

function requireLogin(req, res, next) {
  currentUser = userOf(req);
  currentPath = req.path;
  currentRoot = null;
  currentPerms = null;
  if (currentUser && currentUser.role === 'user') {
    var fa = fileApp(currentUser.name);
    if (fa) { currentRoot = path.resolve(fa.cwd); currentPerms = fa.perms; }
  }
  currentFileApp = null;
  if (currentUser && (currentUser.admin || currentUser.role === 'admin') && /^\/(files|download|api\/files|api\/upload)/.test(req.path)) {
    var faId = null;
    if (req.path === '/files' && req.query.app !== undefined) {
      faId = String(req.query.app);
      if (faId) res.cookie('tp_fa_' + PORT, faId, { httpOnly: true, sameSite: 'lax' });
      else res.clearCookie('tp_fa_' + PORT);
    } else {
      var fm = new RegExp('(?:^|;\\s*)tp_fa_' + PORT + '=([\\w-]+)').exec(req.headers.cookie || '');
      if (fm) faId = fm[1];
    }
    var fApp = faId ? appById(faId) : null;
    if (currentUser.role === 'admin') {
      var servers = path.join(FILES_ROOT, 'servers') + path.sep;
      var usable = function (a) { return a && accessOf(a) && a.cwd && path.resolve(a.cwd).startsWith(servers) && fs.existsSync(a.cwd); };
      if (!usable(fApp)) fApp = getApps().filter(usable).sort(function (x, y) { return (accessOf(y) === 'full') - (accessOf(x) === 'full'); })[0] || null;
      if (fApp) {
        currentFileApp = fApp;
        currentRoot = path.resolve(fApp.cwd);
        currentPerms = accessOf(fApp) === 'full'
          ? { view: true, upload: true, delete: true, edit: true, archive: true, download: true }
          : { view: true };
      }
    } else if (fApp && fApp.cwd && fs.existsSync(fApp.cwd)) {
      currentFileApp = fApp;
      currentRoot = path.resolve(fApp.cwd);
    }
  }
  req.root = currentRoot;
  req.perms = currentPerms;
  if (currentUser) return next();
  if (req.path.indexOf('/api/') === 0) return res.status(401).send('Login required');
  return res.redirect('/login');
}

/* -------------------------------------------------------------------------- */
/* CSS & Layout (Colorful Pterodactyl-inspired UI)                            */
/* -------------------------------------------------------------------------- */

var CSS = [
  ':root{--bg:#0f172a;--bg2:#1e293b;--surface:#1e293b;--surface2:#273549;--border:#334155;--text:#f1f5f9;--muted:#94a3b8;--primary:#3b82f6;--primary2:#2563eb;--ok:#22c55e;--bad:#ef4444;--warn:#f59e0b;--purple:#a855f7;--cyan:#06b6d4}',
  '*{box-sizing:border-box}',
  'html,body{margin:0;background:#0f172a;color:#f1f5f9;font-family:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px}',
  'header{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:16px;padding:12px 20px;background:rgba(15,23,42,.95);backdrop-filter:blur(10px);border-bottom:1px solid #334155;flex-wrap:wrap}',
  '.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:16px;color:#fff;text-decoration:none}',
  '.logo{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#3b82f6,#8b5cf6);display:inline-flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:14px;box-shadow:0 0 12px rgba(59,130,246,.5)}',
  'nav{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap}',
  'nav a{color:#94a3b8;text-decoration:none;padding:7px 13px;border-radius:8px;font-weight:600;font-size:13px;transition:.15s;border:1px solid transparent}',
  'nav a:hover{background:#1e293b;color:#fff}',
  'nav a.active{color:#60a5fa;background:#1e3a8a44;border-color:#3b82f655}',
  'main{max-width:1200px;margin:0 auto;padding:20px}',
  'h1{margin:0 0 4px;font-size:22px;font-weight:800;color:#fff}',
  'h2{margin:26px 0 10px;font-size:15px;font-weight:700;color:#e2e8f0}',
  '.muted{color:#94a3b8}',
  '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:16px 0}',
  '.card{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:14px;box-shadow:0 4px 14px rgba(0,0,0,.25)}',
  '.card .k{color:#94a3b8;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}',
  '.card .v{font-size:20px;font-weight:800;margin:6px 0 2px;color:#fff}',
  '.card .s{color:#94a3b8;font-size:12px}',
  '.panel{background:#1e293b;border:1px solid #334155;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.25);overflow:hidden;margin-bottom:16px}',
  '.panel.pad{padding:16px}',
  '.panel-head{padding:12px 16px;background:#172033;border-bottom:1px solid #334155;font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#94a3b8;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px}',
  'table{width:100%;border-collapse:collapse}',
  'th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #334155;font-size:13px;vertical-align:middle}',
  'th{color:#94a3b8;font-weight:700;background:#172033;font-size:11px;text-transform:uppercase;letter-spacing:.04em}',
  'tr:last-child td{border-bottom:none}',
  'tr:hover td{background:#243044}',
  'code{background:#0f172a;padding:2px 6px;border-radius:5px;font-size:12px;color:#38bdf8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
  '.pill{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;line-height:1.2}',
  '.pill.ok{color:#4ade80;background:#14532d88;border:1px solid #22c55e55}',
  '.pill.bad{color:#f87171;background:#7f1d1d88;border:1px solid #ef444455}',
  'button,.btn{display:inline-flex;align-items:center;gap:4px;padding:7px 12px;border-radius:8px;border:1px solid #475569;background:#334155;color:#f8fafc;text-decoration:none;cursor:pointer;font-size:12.5px;font-weight:600;margin:2px;font-family:inherit;transition:.15s}',
  'button:hover,.btn:hover{background:#475569;border-color:#64748b}',
  'button.primary,.btn.primary{background:linear-gradient(135deg,#3b82f6,#2563eb);color:#fff;border-color:#3b82f6}',
  'button.primary:hover,.btn.primary:hover{filter:brightness(1.1)}',
  'button.success,.btn.success{background:linear-gradient(135deg,#22c55e,#16a34a);color:#fff;border-color:#22c55e}',
  'button.warn,.btn.warn{background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;border-color:#f59e0b}',
  'button.danger,.btn.danger{background:linear-gradient(135deg,#ef4444,#dc2626);color:#fff;border-color:#ef4444}',
  'button.purple,.btn.purple{background:linear-gradient(135deg,#a855f7,#7c3aed);color:#fff;border-color:#a855f7}',
  'button.sm,.btn.sm{padding:4px 8px;font-size:11.5px;border-radius:6px}',
  '.inline{display:inline}',
  '.stack{display:grid;gap:10px;max-width:100%}',
  'input[type=text],input[type=number],input[type=file],input[type=password],select,textarea{width:100%;padding:9px 11px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-family:inherit;font-size:13px}',
  'input:focus,select:focus,textarea:focus{outline:none;border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.25)}',
  'label{font-size:12.5px;color:#cbd5e1}',
  'pre.console{background:#090d16;color:#e2e8f0;border-radius:10px;padding:14px;overflow:auto;height:60vh;font-size:12.5px;line-height:1.55;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid #1e293b}',
  '.empty{padding:24px;text-align:center;color:#94a3b8}',
  '.hero{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px}',
  '.badge{background:#1e3a8a;color:#93c5fd;border:1px solid #3b82f6;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:700}',
  '.breadcrumbs{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:10px 14px;background:#172033;border-bottom:1px solid #334155;font-size:13px}',
  '.breadcrumbs a{color:#60a5fa;text-decoration:none;font-weight:600}',
  '.breadcrumbs span{color:#94a3b8}',
  '.toolbar{display:flex;gap:6px;flex-wrap:wrap;padding:12px 14px;background:#1b263b;border-bottom:1px solid #334155;align-items:center}',
  '.file-row-actions{display:flex;gap:4px;flex-wrap:wrap}',
  '.modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:100;display:none;align-items:center;justify-content:center;padding:16px}',
  '.modal-bg.open{display:flex}',
  '.modal{background:#1e293b;border:1px solid #475569;border-radius:12px;max-width:480px;width:100%;padding:18px;box-shadow:0 10px 30px rgba(0,0,0,.6)}',
  '.modal h3{margin:0 0 12px;font-size:16px;color:#fff}',
  '.modal .actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}',
  '.console-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 14px;background:#172033;border-bottom:1px solid #334155}',
  '.log-line{display:block;white-space:pre-wrap;word-break:break-word}',
  '.tag-msg{background:#06b6d4;color:#000;padding:1px 5px;border-radius:4px;font-weight:800;font-size:11px}',
  '.tag-cmd{background:#a855f7;color:#fff;padding:1px 5px;border-radius:4px;font-weight:800;font-size:11px}',
  '.tag-ok{background:#22c55e;color:#000;padding:1px 5px;border-radius:4px;font-weight:800;font-size:11px}',
  '.tag-err{background:#ef4444;color:#fff;padding:1px 5px;border-radius:4px;font-weight:800;font-size:11px}',
  '.dots{font-size:22px;line-height:1;padding:4px 12px;background:transparent;border-color:transparent}',
  '.menu{display:none;position:fixed;z-index:90;min-width:200px;max-height:80vh;overflow:auto;background:#fff;border-radius:10px;padding:6px;box-shadow:0 14px 40px rgba(0,0,0,.6)}',
  '.menu.open{display:block}',
  '.menu .btn.btn{display:flex;width:100%;margin:0;padding:11px 14px;background:#fff;color:#334155;border:0;border-radius:6px;font-size:14px;filter:none}',
  '.menu .btn.btn:hover{background:#e2e8f0}',
  '.menu .btn.btn.danger{color:#dc2626}',
  '.toolbar form{flex-wrap:wrap;max-width:100%}',
  '#bulk{display:none;gap:6px;flex-wrap:wrap;width:100%}',
  '.editor{position:relative;height:65vh;background:#0a0a14;border:1px solid #475569;border-radius:10px;overflow:hidden}',
  '.editor pre,.editor textarea{position:absolute;inset:0;margin:0;padding:12px;border:0;border-radius:0;width:100%;height:100%;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;scrollbar-gutter:stable;overflow:auto;tab-size:2;letter-spacing:0;text-align:left}',
  '.editor pre{color:#f8fafc;pointer-events:none;overflow:hidden}',
  '.editor.on textarea{color:transparent;background:transparent;caret-color:#fde047;padding-left:calc(12px + 4em)}',
  '.editor pre{counter-reset:ln}',
  '.editor .ln{display:block;counter-increment:ln;padding-left:4em;text-indent:-4em}',
  '.editor .ln:before{content:counter(ln);display:inline-block;width:3.2em;margin-right:.8em;text-align:right;color:#64748b;text-indent:0;user-select:none}',
  '.hk{color:#fde047}.hs{color:#4ade80}.hn{color:#fb923c}.hf{color:#67e8f9}.hc{color:#7c8598}',
  'header.top{flex-wrap:nowrap;gap:12px;padding:10px 14px}',
  '.brand{margin-right:auto;min-width:0;white-space:nowrap;font-size:17px}',
  '.logo{position:relative;overflow:hidden}.logo b{font-weight:900}.logo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}',
  '.hbtn{background:transparent;border:0;color:#cbd5e1;cursor:pointer;padding:6px;display:flex;flex-direction:column;align-items:center;text-decoration:none;font:inherit;flex:none}',
  '.hbtn:hover{color:#fff}',
  '.lo small{font-size:9px;letter-spacing:.08em;margin-top:2px;color:#94a3b8}',
  '.drawer{position:fixed;top:0;bottom:0;left:0;width:310px;max-width:86vw;transform:translateX(-105%);transition:transform .2s;background:#1b1735;border-right:1px solid #2a2450;z-index:60;overflow:auto}',
  '.drawer.open{transform:none}',
  '.drawer .dt{font-size:20px;text-align:center;padding:22px 20px;color:#e7e3ff;background:#241e47;border-bottom:1px solid #2a2450}',
  '.drawer .dsec{padding:14px 22px;font-size:14px;color:#7d77a8;background:#16122c}',
  '.drawer a{display:flex;align-items:center;gap:16px;padding:17px 22px;color:#d6d2f0;text-decoration:none;font-size:18px;border-left:4px solid transparent}',
  '.drawer a .di{width:24px;display:flex;justify-content:center;color:#9a93d0;font-size:20px;flex:none}',
  '.drawer a:hover{background:#221c42;color:#fff}',
  '.drawer a.on{background:#120f26;border-left-color:#a855f7;color:#fff}',
  '.scrim{display:none;position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:55}',
  '.scrim.show{display:block}',
  '.spanel{display:none;position:fixed;top:62px;left:10px;right:10px;max-width:440px;margin-left:auto;max-height:70vh;overflow:auto;background:#1e293b;border:1px solid #334155;border-radius:12px;z-index:70;padding:6px;box-shadow:0 14px 40px rgba(0,0,0,.6)}',
  '.spanel.open{display:block}',
  '.sitem{display:flex;align-items:center;gap:12px;padding:12px;border-radius:10px;color:#f1f5f9;text-decoration:none}',
  '.sitem:hover{background:#273549}',
  '.sn{flex:1;min-width:0;font-weight:700}.sn small{display:block;color:#94a3b8;font-weight:400;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dot{width:10px;height:10px;border-radius:50%;flex:none}.dot.on{background:#22c55e}.dot.off{background:#ef4444}',
  '.tag{font-size:10px;font-weight:800;padding:3px 8px;border-radius:6px;letter-spacing:.06em;color:#fff}',
  '.tag.admin{background:#7c3aed}.tag.owner{background:#d97706}.tag.user{background:#2563eb}',
  '.stabs{display:flex;gap:4px;overflow-x:auto;margin:0 0 14px;border-bottom:1px solid #334155;align-items:center}',
  '.stabs a{padding:11px 14px;color:#94a3b8;text-decoration:none;font-weight:600;border-bottom:2px solid transparent;white-space:nowrap}',
  '.stabs a.active{color:#38bdf8;border-bottom-color:#38bdf8}',
  '.sname{font-weight:800;margin-right:10px;white-space:nowrap}',
  'body.dash{background:#2c3a4b;min-height:100vh}',
  '.dash header{background:rgba(58,74,93,.97);border-color:#4c5d73}',
  '.dash .card,.dash .panel{background:#3a4a5d;border-color:#4c5d73}',
  '.dash input,.dash textarea,.dash select{background:#2a3645;border-color:#4c5d73}',
  '.dash footer{color:#a9b6c6}',
  'body.dash{background:#35424f}',
  '.dash header{background:#18212b;border-bottom:1px solid #10161d}',
  '.dash .stabs{background:#3d4b59;margin:0 -16px 16px;padding:0 16px;border:0}',
  '.dash .stabs a{color:#c2ccd6}.dash .stabs a.active{color:#fff;border-bottom-color:#22b8cf}',
  '.dash .sname{color:#fff}',
  '.dash .panel,.dash .card{background:#3d4b59;border:0;border-radius:6px}',
  '.dash pre.console{background:#0b0f14;border:0;border-radius:6px}',
  'pre.console{white-space:pre-wrap!important;word-break:break-word;overflow-wrap:anywhere;overflow-x:hidden!important}',
  '.dash .stat{background:#3d4b59;border-left:4px solid #22b8cf}',
  '#cmdRow{background:#0b0f14;border-radius:0 0 6px 6px;flex-wrap:nowrap;gap:10px;padding:10px}',
  '#cmdRow:before{content:"»";font-size:24px;color:#cbd5e1;padding:0 4px}',
  '#cmdRow input{background:transparent;border:0;color:#e5e7eb;flex:1}',
  '.estat{margin:8px 2px 0;font-size:13px;color:#aab4c0}',
  '.pbtn{display:flex;align-items:center;justify-content:center;text-align:center;border:0;border-radius:5px;padding:14px 10px;font-size:16px;font-weight:700;color:#fff;cursor:pointer;width:100%}',
  '.pbtn.grey{background:#64748b;margin-bottom:12px}.pbtn.blue{background:#2563eb}',
  '.prow{display:flex;gap:12px;margin-bottom:14px}.prow>*{flex:1;margin:0}',
  '.crumbrow{display:flex;align-items:center;gap:14px;padding:6px 4px 12px}.crumbrow input{width:auto;margin:0}',
  '.crumbrow .breadcrumbs{background:transparent;border:0;padding:0}',
  '.frow{display:flex;align-items:center;gap:14px;padding:14px;background:#46535f;border-radius:4px;margin-bottom:6px}',
  '.frow input[type=checkbox]{width:auto;margin:0}',
  '.fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.fname a{font-weight:600}',
  '.fmeta{color:#aab4c0;font-size:12px}',
  '.dash form button.primary,.dash .stack button,.dash .uform .btn,.dash .acc .btn{padding:14px 24px;font-size:16px;font-weight:600;border-radius:5px}',
  '.acch{margin:26px 0 12px;color:#9aa8b8;font-weight:500}',
  '.acc{display:grid;gap:8px}.acc label{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#cbd5e1;margin-top:8px}',
  '.acc input{background:#51606f;border:1px solid #64748b;color:#fff;border-radius:6px;padding:14px}',
  '.acc small{color:#aab4c0}',
  '.vcard{margin:0 0 16px;border-radius:6px;overflow:hidden}',
  '.vcard h4{margin:0;padding:14px 16px;background:#1f2933;color:#cbd5e1;font-size:14px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid #151b22}',
  '.vcard .vb{padding:16px;background:#3d4b59}',
  '.vcard small{display:block;margin-top:10px;color:#aab4c0;font-size:13px;line-height:1.45}',
  '.vcard input[type=text],.vcard input[type=password],.vcard select,.vcard textarea{width:100%;background:#51606f;border:1px solid #64748b;color:#fff;border-radius:6px;padding:12px}',
  '.vcard input:disabled,.vcard select:disabled{opacity:.7}',
  '.rd{padding:12px;background:#2b3641;border-radius:6px;color:#e5e7eb}.rd.mono{font-family:ui-monospace,Menlo,monospace;font-size:13px;word-break:break-all}',
  '.sw{position:relative;display:inline-block;width:52px;height:28px}.sw input{opacity:0;width:0;height:0}',
  '.sw span{position:absolute;inset:0;background:#6b7a8a;border-radius:14px;transition:.15s}',
  '.sw span:before{content:"";position:absolute;width:22px;height:22px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.15s}',
  '.sw input:checked+span{background:#2563eb}.sw input:checked+span:before{transform:translateX(24px)}',
  '.ulist{display:grid;gap:10px}',
  '.ucard{display:flex;align-items:center;gap:14px;padding:14px 16px;background:#1e293b;border:1px solid #334155;border-radius:14px;color:#f1f5f9;text-decoration:none}',
  '.ucard:hover{border-color:#60a5fa;background:#243347}',
  '.av{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;background:linear-gradient(135deg,#3b82f6,#8b5cf6);flex:none}',
  '.ui{flex:1;min-width:0}.ui b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ui small{color:#94a3b8}',
  '.go{font-size:24px;color:#94a3b8}',
  '.uform{display:grid;gap:12px;margin:12px 0}',
  '.chips{display:flex;flex-wrap:wrap;gap:8px}',
  '.chip{display:flex;align-items:center;gap:6px;padding:8px 12px;background:#0f172a;border:1px solid #334155;border-radius:999px;font-size:13px}',
  '.chip input{width:auto;margin:0}',
  'nav a.ico{font-size:18px;padding:5px 12px}',
  '.power{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;width:100%}',
  '.power button{width:100%;padding:14px 6px;border:0;border-radius:5px;color:#fff;font-size:15px;font-weight:700;cursor:pointer}',
  '.p-start{background:#2563eb}.p-restart{background:#4b5563}.p-stop{background:#dc2626}',
  '.power button:disabled{opacity:.45;cursor:default}',
  '.stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}',
  '.stat{background:#1e293b;border-left:4px solid #8b5cf6;border-radius:8px;padding:12px 14px;min-width:0}',
  '.stat span{display:block;color:#94a3b8;font-size:12px}',
  '.stat b{display:block;font-size:15px;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  'footer{text-align:center;color:#94a3b8;font-size:12.5px;padding:24px 12px}',
  '@media(max-width:720px){header{padding:10px 12px}main{padding:12px}.hide-mobile{display:none}}'
].join('');

var FOOTER = 'Tᴀɴᴠɪʀ Pᴀɴᴇʟ • © 2026';

function filesHref(a) {
  return currentUser && currentUser.role === 'user' ? '/files' : '/files?app=' + encodeURIComponent(a.id);
}

function filesApp() {
  if (currentUser && currentUser.role === 'user') return fileApp(currentUser.name);
  return currentFileApp;
}

function serverTabs(a, active) {
  if (!a) return '';
  var owner = currentUser && currentUser.admin;
  var level = owner ? 'full' : accessOf(a);
  var servers = path.join(FILES_ROOT, 'servers') + path.sep;
  var files = owner || (currentUser.role === 'admin' ? !!level && !!a.cwd && path.resolve(a.cwd).startsWith(servers) : !!currentPerms);
  var tabs = [['Console', '/console?app=' + encodeURIComponent(a.id)]];
  if (files) tabs.push(['Files', filesHref(a)]);
  tabs.push(['Activity', '/activity?app=' + encodeURIComponent(a.id)]);
  if (owner || level === 'full' || level === 'user') tabs.push(['Startup', '/startup?app=' + encodeURIComponent(a.id)]);
  return '<div class="stabs"><span class="sname">' + esc(a.name) + '</span>' + tabs.map(function (t) {
    return '<a href="' + t[1] + '" class="' + (t[0] === active ? 'active' : '') + '">' + t[0] + '</a>';
  }).join('') + '</div>';
}

var ICONS = {
  avatar: '<svg viewBox="0 0 32 32" width="30" height="30"><defs><linearGradient id="avg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a855f7"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><circle cx="16" cy="16" r="15" fill="url(#avg)"/><circle cx="11.5" cy="13" r="2" fill="#fff"/><circle cx="20.5" cy="13" r="2" fill="#fff"/><path d="M9.5 19.5c1.6 3.2 4 4.5 6.5 4.5s4.9-1.3 6.5-4.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  layers: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>',
  out: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>'
};

function serverListHtml() {
  var admin = currentUser && currentUser.admin;
  var items = visibleApps().map(function (a) {
    var tag = a.createdBy ? '<span class="tag admin">ADMIN</span>' : (a.owner ? '<span class="tag user">USER</span>' : '<span class="tag owner">OWNER</span>');
    return '<a class="sitem" href="/console?app=' + encodeURIComponent(a.id) + '"><span class="dot ' + (running.has(a.id) ? 'on' : 'off') + '"></span>' +
      '<span class="sn">' + esc(a.name) + '<small>' + (a.owner && admin ? esc(a.owner) + ' · ' : (a.createdBy && admin ? esc(a.createdBy) + ' · ' : '')) + 'Port ' + esc(a.port || '-') + '</small></span>' + tag + '</a>';
  }).join('') || '<div class="muted" style="padding:14px">No servers yet</div>';
  return '<div class="spanel" id="spanel">' + items + '</div>';
}

var DI = {
  tool: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/></svg>',
  pad: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="11" rx="5"/><path d="M7 10v5M4.5 12.5h5"/><circle cx="16" cy="11.5" r="1"/><circle cx="18.5" cy="14" r="1"/></svg>',
  users: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  shield: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  db: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>'
};

function drawerLink(href, icon, label, on, newTab) {
  return '<a href="' + href + '"' + (newTab ? ' target="_blank"' : '') + ' class="' + (on ? 'on' : '') + '"><span class="di">' + icon + '</span>' + scText(label) + '</a>';
}

function drawerHtml() {
  var p = currentPath || '/';
  var owner = !!currentUser.admin;
  var out = ['<aside class="drawer" id="drawer"><div class="dt">' + scText(PANEL_NAME) + '</div>'];
  out.push('<div class="dsec">' + scText('Basic Administration') + '</div>');
  out.push(drawerLink('/', '🏠', 'Overview', p === '/'));
  if (owner) {
    out.push(drawerLink('/startup', DI.tool, 'Startup', p === '/startup'));
    out.push(drawerLink('/api-keys', DI.pad, 'Application API', p === '/api-keys'));
  }
  out.push('<div class="dsec">' + scText('Management') + '</div>');
  out.push(drawerLink('/users', DI.users, 'Users', p === '/users' || p.indexOf('/users/') === 0));
  if (owner) {
    out.push(drawerLink('/admins', DI.shield, 'Admin Create', p === '/admins'));
    out.push('<div class="dsec">' + scText('Service Management') + '</div>');
    out.push(drawerLink('/api/status', DI.db, 'JSON Status', false, true));
  }
  out.push('</aside>');
  return out.join('');
}

function headerHtml() {
  var staff = currentUser && (currentUser.admin || currentUser.role === 'admin');
  return [
    '<header class="top">',
    staff ? '<button class="hbtn" id="menuBtn" aria-label="Menu">' + ICONS.menu + '</button>' : '',
    '<a class="brand" href="' + (currentUser && currentUser.role === 'user' ? '/console' : '/') + '"><span class="logo"><b>T</b><img src="/logo.jpg" alt="" onerror="this.remove()"></span>' + scText(PANEL_NAME) + '</a>',
    '<button class="hbtn" id="srvBtn" aria-label="Servers">' + ICONS.layers + '</button>',
    '<a class="hbtn" href="/account" aria-label="Account">' + ICONS.avatar + '</a>',
    '<a class="hbtn lo" href="/logout" aria-label="Logout">' + ICONS.out + '<small>Lᴏɢᴏᴜᴛ</small></a>',
    '</header>',
    staff ? drawerHtml() : '',
    '<div class="scrim" id="scrim"></div>',
    serverListHtml()
  ].join('');
}

function confirmScript() {
  window.askConfirm = function (name, ok) {
    var bg = document.createElement('div');
    bg.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px';
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;max-width:420px;background:#2f3b48;color:#e5e7eb;border-radius:8px;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,.6);font-family:inherit';
    var title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:600;margin-bottom:8px';
    title.textContent = 'Aʀᴇ Yᴏᴜ Sᴜʀᴇ Dᴇʟᴇᴛᴇ';
    var file = document.createElement('div');
    file.style.cssText = 'font-family:ui-monospace,Menlo,monospace;word-break:break-all;margin:0 0 20px;color:#fca5a5';
    file.textContent = name + ' ?';
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';
    function btn(label, bgc) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'border:0;border-radius:5px;padding:12px 20px;font-size:15px;font-weight:600;color:#fff;cursor:pointer;background:' + bgc;
      return b;
    }
    var no = btn('Cᴀɴᴄᴇʟ', '#64748b');
    var yes = btn('Dᴇʟᴇᴛᴇ', '#dc2626');
    no.onclick = function () { bg.remove(); };
    yes.onclick = function () { bg.remove(); ok(); };
    bg.onclick = function (e) { if (e.target === bg) bg.remove(); };
    row.appendChild(no);
    row.appendChild(yes);
    box.appendChild(title);
    box.appendChild(file);
    box.appendChild(row);
    bg.appendChild(box);
    document.body.appendChild(bg);
  };
  window.askForm = function (form, name) {
    askConfirm(name, function () { form.submit(); });
    return false;
  };
}

function headerScript() {
  var drawer = document.getElementById('drawer');
  var scrim = document.getElementById('scrim');
  var sp = document.getElementById('spanel');
  function closeAll() {
    if (drawer) drawer.classList.remove('open');
    sp.classList.remove('open');
    scrim.classList.remove('show');
  }
  var mb = document.getElementById('menuBtn');
  if (mb) mb.onclick = function () { closeAll(); drawer.classList.add('open'); scrim.classList.add('show'); };
  document.getElementById('srvBtn').onclick = function () {
    var was = sp.classList.contains('open');
    closeAll();
    if (!was) { sp.classList.add('open'); scrim.classList.add('show'); }
  };
  scrim.onclick = closeAll;
}

function navHtml(title) {
  function link(href, label, name) {
    return '<a href="' + href + '" class="' + (title === name ? 'active' : '') + '">' + label + '</a>';
  }
  if (currentUser && !currentUser.admin) {
    return link('/console', '🖥 Console', 'Console') + (currentPerms ? link('/files', '📁 Files', 'Files') : '') +
      '<a href="/logout" class="ico" title="Logout" aria-label="Logout">⏻</a>';
  }
  return link('/', 'Dashboard', 'Dashboard') + link('/files', 'Files', 'Files') + link('/console', 'Console', 'Console') +
    link('/startup', 'Startup', 'Startup') + link('/users', 'Users', 'Users') + '<a href="/logout">Logout</a>';
}

function permStyle() {
  if (!currentUser || currentUser.admin) return '';
  var css = currentUser.role === 'user' ? '#cmdRow{display:none}' : '';
  if (!canDo('edit')) css += "button[onclick*=\"'mkdir'\"],button[onclick*=\"'newfile'\"],button[onclick*=\"bulkAction('move')\"],button[onclick*=\"bulkAction('copy')\"],form[action=\"/api/files/edit\"] button[type=submit]{display:none}";
  if (!canDo('archive')) css += "button[onclick*=\"bulkAction('archive')\"]{display:none}";
  if (!canDo('delete')) css += "button[onclick*=\"bulkAction('delete')\"]{display:none}";
  if (!canDo('upload')) css += 'form[action^="/api/upload"]{display:none}';
  if (!canDo('download')) css += 'a[href^="/download"]{display:none}';
  return '<style>' + css + '</style>';
}

var SC_MAP = { a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 'ꜱ', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ' };

function scText(t) {
  return t.split(/(&[#\w]+;)/).map(function (part, i) {
    if (i % 2) return part;
    return part.replace(/[A-Za-z]+/g, function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1).replace(/[A-Za-z]/g, function (c) { return SC_MAP[c.toLowerCase()]; });
    });
  }).join('');
}

// button texts look like  Cʀᴇᴀᴛᴇ Sᴇʀᴠᴇʀ  everywhere (never inside <script>)
function smallCapsButtons(html) {
  return html.split(/(<script[\s\S]*?<\/script>)/).map(function (seg, i) {
    if (i % 2) return seg;
    return seg
      .replace(/(<button\b[^>]*>)([^<]+)(<\/button>)/g, function (m, a, t, c) { return a + scText(t) + c; })
      .replace(/(<a\b[^>]*class="[^"]*\bbtn\b[^"]*"[^>]*>)([^<]+)(<\/a>)/g, function (m, a, t, c) { return a + scText(t) + c; });
  }).join('');
}

function layout(title, body) {
  return smallCapsButtons(layoutRaw(title, body));
}

function layoutRaw(title, body) {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + esc(title) + ' - ' + esc(PANEL_NAME) + '</title>',
    '<style>' + CSS + '</style>',
    '</head>',
    '<body class="dash">',
    headerHtml(),
    '<main>' + body + '</main>',
    '<footer>' + FOOTER + '</footer>',
    '<script>(' + headerScript.toString() + ')()</script>',
    '<script>(' + confirmScript.toString() + ')()</script>',
    permStyle(),
    '</body>',
    '</html>'
  ].join('\n');
}

function varCard(title, inner, help) {
  return '<div class="vcard"><h4>' + title + '</h4><div class="vb">' + inner + (help ? '<small>' + help + '</small>' : '') + '</div></div>';
}

function startupHtml(selectedAppId, saved) {
  var owner = !!currentUser.admin;
  var apps = visibleApps().filter(function (a) { var l = owner ? 'full' : accessOf(a); return l === 'full' || l === 'user'; });
  var t = apps.find(function (a) { return a.id === selectedAppId; }) || (owner ? null : apps[0] || null);
  if (!t) return globalStartupHtml(selectedAppId, saved);

  var level = owner ? 'full' : accessOf(t);
  var isPy = py.isPython(t);
  var canVars = level === 'full';
  var dis = function (ok) { return ok ? '' : ' disabled'; };
  var main = t.mainFile || (isPy ? py.mainFile : 'index.js');
  var text = function (name, val, ok, type) {
    return '<input type="' + (type || 'text') + '" name="' + name + '" value="' + esc(val || '') + '"' + dis(ok) + '>';
  };
  var toggle = function (name, on, ok) {
    return '<label class="sw"><input type="checkbox" name="' + name + '"' + (on ? ' checked' : '') + dis(ok) + '><span></span></label>';
  };
  var summary = isPy
    ? 'python -u ./' + main + '   (requirements: ' + (t.requirementsFile || 'requirements.txt') + ')'
    : (t.nodeArgs ? 'node ' + t.nodeArgs + ' ./' + main : 'npm start  /  node ./' + main);
  var cmdText = isPy ? (t.customCommand ? (t.startupCommand || t.command || '') : py.startup) : (t.startupCommand || t.command || '');

  var vars = isPy ? [
    varCard('Git repo address', text('gitRepo', t.gitRepo, canVars), 'Git repo to clone I.E. https://github.com/user/repo_name'),
    varCard('Git branch', text('gitBranch', t.gitBranch, canVars), 'What branch to pull from github. Default is blank to pull the repo default branch'),
    varCard('User uploaded files', toggle('userUploaded', t.userUploaded, canVars), 'Skip all the install stuff if you are letting a user upload files. Off = false (default)'),
    varCard('Auto update', toggle('autoUpdate', t.autoUpdate, canVars), 'Pull the latest files on startup when using a GitHub repo.'),
    varCard('App py file', text('mainFile', main, true), 'The file that starts the App.'),
    varCard('Additional python packages', text('nodePackages', t.nodePackages, canVars), 'Install additional python packages. Use spaces to separate'),
    varCard('Git username', text('gitUser', t.gitUser, canVars), 'Username to auth with git.'),
    varCard('Git access token', text('gitToken', t.gitToken, canVars, 'password'), 'Password to use with git. It is best practice to use a Personal Access Token.'),
    varCard('Requirements file', text('requirementsFile', t.requirementsFile || 'requirements.txt', canVars), 'If there are other requirements files to choose from.')
  ] : [
    varCard('Main file', text('mainFile', main, true), 'The file that starts the App.'),
    varCard('Node args', text('nodeArgs', t.nodeArgs, canVars), 'Extra arguments for node.'),
    varCard('Additional node packages', text('nodePackages', t.nodePackages, canVars), 'Install additional node packages. Use spaces to separate'),
    varCard('Uninstall node packages', text('unNodePackages', t.unNodePackages, canVars), 'Packages to remove on start. Use spaces to separate')
  ];

  return layout('Startup', [
    serverTabs(t, 'Startup'),
    '<div class="hero"><div><h1>Startup</h1></div></div>',
    (saved ? '<div class="panel pad" style="border-color:#22c55e;background:#14532d55">✅ Saved</div>' : ''),
    '<form method="post" action="/api/startup">',
    '<input type="hidden" name="appId" value="' + esc(t.id) + '">',
    canVars ? '<input type="hidden" name="varsForm" value="1">' : '',
    varCard('Egg',
      owner
        ? '<select name="type"><option value="node"' + (isPy ? '' : ' selected') + '>Node.js</option><option value="python"' + (isPy ? ' selected' : '') + '>Python</option></select>'
        : '<div class="rd">' + (isPy ? 'Python' : 'Node.js') + '</div>',
      owner ? 'Change the egg when this server runs a different kind of bot. Save, then press Restart.' : 'Only the panel owner can change the egg.'),
    varCard('Startup command',
      owner
        ? '<textarea name="startupCommand" rows="8" style="font-family:ui-monospace,Menlo,monospace">' + esc(cmdText) + '</textarea>'
        : '<div class="rd mono">' + esc(summary) + '</div>',
      owner ? 'Leave it as it is to use the egg\'s own command.' : ''),
    '<h2>Variables</h2>',
    vars.join(''),
    '<div><button class="primary" type="submit">💾 Save</button></div>',
    '</form>',
  ].join(''));
}

function eggChange(v) {
  var e = EGG[v];
  var f = document.querySelector('form[action="/api/apps"]');
  f.elements.command.value = e.startup;
  f.elements.mainFile.value = e.main;
  f.elements.nodePackages.placeholder = e.pk;
}

function dashboardHtml(msg) {
  var own = !!(currentUser && currentUser.admin);
  var apps = visibleApps().map(function (a) {
    var r = running.get(a.id);
    return { app: a, running: !!r, pid: r && r.child ? r.child.pid : null };
  });

  var rows = apps.map(function (x) {
    var a = x.app;
    return [
      '<tr>',
      '<td><strong>' + esc(a.name) + '</strong>' + (py.isPython(a) ? ' <span class="tag user">PY</span>' : '') + '<br><code>' + esc(a.id) + '</code></td>',
      '<td class="hide-mobile"><code>' + esc((a.startupCommand || a.command || '').slice(0, 48)) + (String(a.startupCommand || a.command || '').length > 48 ? '...' : '') + '</code><br><span class="muted" style="font-size:11px">Main: ' + esc(a.mainFile || 'index.js') + '</span></td>',
      '<td><span class="pill ' + (x.running ? 'ok' : 'bad') + '">' + (x.running ? 'RUNNING · PID ' + x.pid : 'STOPPED') + '</span></td>',
      '<td style="white-space:nowrap">',
      '<form class="inline" method="post" action="/api/apps/' + encodeURIComponent(a.id) + '/start"><button class="success sm">▶ Start</button></form>',
      '<form class="inline" method="post" action="/api/apps/' + encodeURIComponent(a.id) + '/restart"><button class="warn sm">↻ Restart</button></form>',
      '<form class="inline" method="post" action="/api/apps/' + encodeURIComponent(a.id) + '/stop"><button class="sm">■ Stop</button></form>',
      '<a class="btn primary sm" href="/console?app=' + encodeURIComponent(a.id) + '">Console</a>',
      '<a class="btn sm" href="/startup?app=' + encodeURIComponent(a.id) + '">Edit</a>',
      '<form class="inline" method="post" action="/api/apps/' + encodeURIComponent(a.id) + '/delete" onsubmit="return askForm(this,\'' + esc(a.name) + '\')"><button class="danger sm">🗑 Delete</button></form>',
      '</td>',
      '</tr>'
    ].join('');
  }).join('');

  var ports = portList();
  var usedNow = usedPorts();
  var freePorts = ports.filter(function (p) { return !usedNow[p] && p !== PORT; }).length;
  var savedPorts = readJson(PORTS_FILE, {}).text || '';
  return layout('Dashboard', [
    msg ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(msg) + '</div>' : '',
    '<div class="hero">',
    '<div>',
    '<h1>' + esc(PANEL_NAME) + '</h1>',
    '</div>',
    '<span class="badge">LIVE · ' + apps.length + ' SERVERS</span>',
    '</div>',
    '<div class="grid">',
    '<div class="card"><div class="k">RAM</div><div class="v">' + memMb() + ' MB</div><div class="s">Free ' + freeMb() + ' MB</div></div>',
    '<div class="card"><div class="k">Uptime</div><div class="v">' + Math.floor(process.uptime()) + 's</div><div class="s">PID ' + process.pid + '</div></div>',
    '<div class="card"><div class="k">Hosted Servers</div><div class="v">' + apps.length + '</div><div class="s">' + apps.filter(function (x) { return x.running; }).length + ' running</div></div>',
    '<div class="card"><div class="k">Node.js</div><div class="v">' + esc(process.version) + '</div><div class="s">' + esc(os.platform()) + '/' + esc(os.arch()) + '</div></div>',
    '</div>',
    '<h2>Servers (' + apps.length + ')</h2>',
    '<div class="panel">' + (rows ? '<div style="overflow-x:auto"><table><thead><tr><th>Name</th><th class="hide-mobile">Startup / Main</th><th>Status</th><th>Actions</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty">No servers yet. Create one below.</div>') + '</div>',
    own ? '<h2>Port list</h2>' : '',
    own ? '<form method="post" action="/api/ports" class="panel pad stack">' : '',
    own ? '<p class="muted" style="margin:0">One port or range per line, like <code>2000-2100</code> or <code>2200</code>. New servers take the next free port from this list. Empty = 2000-3000.</p>' : '',
    own ? '<textarea id="portText" name="ports" rows="4" placeholder="2000-2100">' + esc(savedPorts) + '</textarea>' : '',
    own ? '<input type="file" accept=".txt,text/plain" onchange="var f=this.files[0];if(f){var r=new FileReader();r.onload=function(){document.getElementById(\'portText\').value=r.result};r.readAsText(f)}">' : '',
    own ? '<div class="muted">' + freePorts + ' free of ' + ports.length + ' ports</div>' : '',
    own ? '<div><button class="primary" type="submit">💾 Save port list</button></div>' : '',
    own ? '</form>' : '',
    '<h2>Create server</h2>',
    '<div class="panel pad">',
    '<form method="post" action="/api/apps" class="stack">',
    '<label>Which type of panel to select?</label>',
    '<select name="type" onchange="eggChange(this.value)"><option value="node">Node.js</option><option value="python">Python</option></select>',
    '<input type="text" name="name" placeholder="Server name (e.g. tanvir / rafi / mybot)" required>',
    '<label>Startup Command (editable):</label>',
    '<textarea name="command" rows="4" required>' + esc(getSettings().defaultStartup || DEFAULT_STARTUP_COMMAND) + '</textarea>',
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">',
    '<div><label>Main File (MAIN_FILE)</label><input type="text" name="mainFile" value="index.js" placeholder="index.js"></div>',
    own ? '<div><label>Working Directory (cwd)</label><input type="text" name="cwd" value="' + esc(FILES_ROOT) + '" placeholder="/home/container"></div>' : '',
    '</div>',
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">',
    '<div><label>NODE_PACKAGES</label><input type="text" name="nodePackages" placeholder="e.g. axios chalk"></div>',
    '<div><label>UNNODE_PACKAGES</label><input type="text" name="unNodePackages" placeholder="optional"></div>',
    '</div>',
    '<input type="email" name="owner" placeholder="' + (own ? 'Server owner Gmail (optional, create user first)' : 'Give this server to one of your users (Gmail, optional)') + '">',
    own ? '<input type="number" min="0" name="memoryLimit" placeholder="Memory limit MB (empty = unlimited)">' : '',
    own ? '<input type="number" min="0" name="diskLimit" placeholder="Disk limit MB (empty = unlimited)">' : '',
    '<label><input type="checkbox" name="autoStart" value="true"> Auto-start on boot</label>',
    '<div><button class="primary" type="submit">+ Create server</button></div>',
    '<script>var EGG=' + JSON.stringify({
      node: { startup: getSettings().defaultStartup || DEFAULT_STARTUP_COMMAND, main: 'index.js', pk: 'e.g. axios chalk' },
      python: { startup: py.startup, main: py.mainFile, pk: py.packagesPlaceholder }
    }).replace(/</g, '\\u003c') + ';' + eggChange.toString() + '</script>',
    '</form>',
    '</div>',
  ].join(''));
}

function filesHtml(relDir, message) {
  if (currentUser && !currentUser.admin && !canDo('view')) {
    return layout('Files', [
      serverTabs(fileApp(currentUser.name), 'Files'),
      '<div class="hero"><div><h1>File Manager</h1></div></div>',
      (message ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(message) + '</div>' : ''),
      '<div class="panel pad">',
      canDo('upload')
        ? '<p class="muted">You can upload files here. The file list is hidden.</p><form method="post" action="/api/upload?dir=" enctype="multipart/form-data" class="stack"><input type="file" name="file" multiple required><button class="btn success" type="submit">⬆ Upload</button></form>'
        : '<p class="muted">You do not have access to files.</p>',
      '</div>'
    ].join(''));
  }
  var current;
  try {
    current = listDir(relDir);
  } catch (e) {
    current = listDir('');
  }
  var rel = current.rel;
  var parts = rel ? rel.split('/') : [];
  var rootApp = filesApp();
  var crumbs = ['<a href="/files">/ ' + esc(rootApp ? rootApp.name : 'home') + '</a>'];
  var acc = '';
  for (var i = 0; i < parts.length; i++) {
    acc = acc ? acc + '/' + parts[i] : parts[i];
    crumbs.push('<span>/</span><a href="/files?dir=' + encodeURIComponent(acc) + '">' + esc(parts[i]) + '</a>');
  }

  var rows = current.items.map(function (f) {
    var icon = f.isDir ? '📁' : (/\.(zip|tar|gz|tgz|rar|7z)$/i.test(f.name) ? '🗜️' : '📄');
    var isArchive = /\.(zip|tar|tar\.gz|tgz)$/i.test(f.name);
    var nameHtml = f.isDir
      ? '<a href="/files?dir=' + encodeURIComponent(f.rel) + '" style="color:#60a5fa;font-weight:700;text-decoration:none">' + icon + ' ' + esc(f.name) + '</a>'
      : '<a href="/files/edit?path=' + encodeURIComponent(f.rel) + '" style="color:#f8fafc;font-weight:600;text-decoration:none">' + icon + ' ' + esc(f.name) + '</a>';

    var actions = [
      f.isDir ? '' : '<a class="btn sm primary" href="/files/edit?path=' + encodeURIComponent(f.rel) + '">✎ Edit</a>',
      '<button class="btn sm" onclick="openPrompt(\'Rename\',\'' + esc(f.rel) + '\',\'rename\',\'' + esc(f.name) + '\')">Rename</button>',
      '<button class="btn sm" onclick="openPrompt(\'Move to directory\',\'' + esc(f.rel) + '\',\'move\',\'\')">Move</button>',
      '<button class="btn sm" onclick="openPrompt(\'Copy to directory\',\'' + esc(f.rel) + '\',\'copy\',\'\')">Copy</button>',
      '<button class="btn sm" onclick="openPrompt(\'Permissions (e.g. 755)\',\'' + esc(f.rel) + '\',\'chmod\',\'' + esc(f.mode) + '\')">Permissions</button>',
      '<button class="btn sm warn" onclick="openPrompt(\'Archive as (e.g. backup.zip)\',\'' + esc(f.rel) + '\',\'archive\',\'' + esc(f.name) + '.zip\')">Archive</button>',
      isArchive ? '<button class="btn sm success" onclick="doPost(\'/api/files/unarchive\',{dir:\'' + esc(rel) + '\',path:\'' + esc(f.rel) + '\'})">Unarchive</button>' : '',
      f.isDir ? '' : '<a class="btn sm" href="/download?path=' + encodeURIComponent(f.rel) + '">Download</a>',
      '<button class="btn sm danger" onclick="askConfirm(\'' + esc(f.name) + '\',function(){doPost(\'/api/files/delete\',{dir:\'' + esc(rel) + '\',paths:[\'' + esc(f.rel) + '\']})})">Delete</button>'
    ].filter(Boolean).filter(function (h) {
      if (/'rename'|'move'|'copy'|'chmod'|✎ Edit/.test(h)) return canDo('edit');
      if (/'archive'|\/api\/files\/unarchive/.test(h)) return canDo('archive');
      if (/\/api\/files\/delete/.test(h)) return canDo('delete');
      if (/\/download\?path/.test(h)) return canDo('download');
      return true;
    }).join(' ');

    return [
      '<div class="frow">',
      '<input type="checkbox" class="file-check" value="' + esc(f.rel) + '">',
      '<span class="fname">' + nameHtml + '</span>',
      '<span class="fmeta hide-mobile">' + esc(f.sizeText) + ' · ' + esc(f.mtime ? f.mtime.replace('T', ' ').slice(0, 16) : '') + '</span>',
      '<button type="button" class="dots" aria-label="File actions">⋯</button><div class="menu">' + actions + '</div>',
      '</div>'
    ].join('');
  }).join('');

  return layout('Files', [
    serverTabs(filesApp(), 'Files'),
    '<div class="hero"><div><h1>File Manager</h1></div></div>',
    (message ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(message) + '</div>' : ''),
    '<div class="fm">',
    '<button class="pbtn grey" onclick="openPrompt(\'Create Directory\',\'' + esc(rel) + '\',\'mkdir\',\'\')">Create Directory</button>',
    '<div class="prow">',
    '<form method="post" action="/api/upload?dir=' + encodeURIComponent(rel) + '" enctype="multipart/form-data"><input type="file" name="file" multiple hidden onchange="this.form.submit()"><button type="button" class="pbtn blue" onclick="this.form.file.click()">Upload</button></form>',
    '<button class="pbtn blue" onclick="openPrompt(\'New File Name\',\'' + esc(rel) + '\',\'newfile\',\'newfile.js\')">New File</button>',
    '</div>',
    '<div id="bulk">',
    '<button class="btn warn" onclick="bulkAction(\'archive\')">🗜 Archive Selected</button>',
    '<button class="btn" onclick="bulkAction(\'move\')">Move Selected</button>',
    '<button class="btn" onclick="bulkAction(\'copy\')">Copy Selected</button>',
    '<button class="btn danger" onclick="bulkAction(\'delete\')">🗑 Delete Selected</button>',
    '</div>',
    '<div class="crumbrow"><input type="checkbox" onclick="toggleAll(this)"><div class="breadcrumbs">' + crumbs.join(' ') + '</div></div>',
    (rows || '<div class="empty">This directory is empty.</div>'),
    '</div>',
    '<div class="modal-bg" id="modalBg"><div class="modal"><h3 id="modalTitle">Action</h3><input type="text" id="modalInput"><div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="submitModal()">Confirm</button></div></div></div>',
    '<script>',
    'var _modal={rel:"",action:"",val:""};',
    'var CURRENT_DIR=' + JSON.stringify(rel) + ';',
    'function toggleAll(cb){document.querySelectorAll(".file-check").forEach(function(c){c.checked=cb.checked;});}',
    'function getChecked(){var a=[];document.querySelectorAll(".file-check:checked").forEach(function(c){a.push(c.value);});return a;}',
    'function openModal(title,val){document.getElementById("modalTitle").textContent=title;document.getElementById("modalInput").value=val||"";document.getElementById("modalBg").classList.add("open");}',
    'function closeModal(){document.getElementById("modalBg").classList.remove("open");}',
    'function openPrompt(title,rel,action,defVal){_modal={rel:rel,action:action};openModal(title,defVal);}',
    'async function doPost(url,body){var r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!r.ok){alert(await r.text());}else{location.reload();}}',
    'async function submitModal(){var v=document.getElementById("modalInput").value.trim();closeModal();if(!v)return;var a=_modal.action;if(a==="rename"){await doPost("/api/files/rename",{dir:CURRENT_DIR,path:_modal.rel,newName:v});}else if(a==="move"){await doPost("/api/files/move",{dir:CURRENT_DIR,paths:[_modal.rel],targetDir:v});}else if(a==="copy"){await doPost("/api/files/copy",{dir:CURRENT_DIR,paths:[_modal.rel],targetDir:v});}else if(a==="chmod"){await doPost("/api/files/chmod",{path:_modal.rel,mode:v});}else if(a==="archive"){await doPost("/api/files/archive",{dir:CURRENT_DIR,paths:[_modal.rel],name:v});}else if(a==="mkdir"){await doPost("/api/files/mkdir",{dir:CURRENT_DIR,name:v});}else if(a==="newfile"){await doPost("/api/files/create",{dir:CURRENT_DIR,name:v});}}',
    'async function bulkAction(act){var paths=getChecked();if(!paths.length){alert("Select at least one file/folder first.");return;}if(act==="delete"){askConfirm(paths.length===1?paths[0]:paths.length+" items",function(){doPost("/api/files/delete",{dir:CURRENT_DIR,paths:paths});});}else{askInput(act,paths,function(v){if(act==="archive"&&!v)return;doPost("/api/files/"+act,act==="archive"?{dir:CURRENT_DIR,paths:paths,name:v}:{dir:CURRENT_DIR,paths:paths,targetDir:v});});}}',
    '</script>',
    '<script>(' + filesMenuScript.toString() + ')()</script>'
  ].join('\n'));
}

function filesMenuScript() {
  window.askConfirm = function (name, ok) {
    var bg = document.createElement('div');
    bg.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px';
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;max-width:420px;background:#2f3b48;color:#e5e7eb;border-radius:8px;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,.6);font-family:inherit';
    var title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:600;margin-bottom:8px';
    title.textContent = 'Aʀᴇ Yᴏᴜ Sᴜʀᴇ Dᴇʟᴇᴛᴇ';
    var file = document.createElement('div');
    file.style.cssText = 'font-family:ui-monospace,Menlo,monospace;word-break:break-all;margin:0 0 20px;color:#fca5a5';
    file.textContent = name + ' ?';
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';
    function btn(label, bgc) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'border:0;border-radius:5px;padding:12px 20px;font-size:15px;font-weight:600;color:#fff;cursor:pointer;background:' + bgc;
      return b;
    }
    var no = btn('Cᴀɴᴄᴇʟ', '#64748b');
    var yes = btn('Dᴇʟᴇᴛᴇ', '#dc2626');
    no.onclick = function () { bg.remove(); };
    yes.onclick = function () { bg.remove(); ok(); };
    bg.onclick = function (e) { if (e.target === bg) bg.remove(); };
    row.appendChild(no);
    row.appendChild(yes);
    box.appendChild(title);
    box.appendChild(file);
    box.appendChild(row);
    bg.appendChild(box);
    document.body.appendChild(bg);
  };
  window.askInput = function (kind, items, ok) {
    var T = {
      move: ['Aʀᴇ Yᴏᴜ Sᴜʀᴇ Tᴏ Mᴏᴠᴇ', 'Mᴏᴠᴇ Tᴏ Fᴏʟᴅᴇʀ', '#2563eb', 'Eᴍᴘᴛʏ = ᴛʜɪꜱ ꜱᴇʀᴠᴇʀ\'ꜱ ᴍᴀɪɴ ꜰᴏʟᴅᴇʀ'],
      copy: ['Aʀᴇ Yᴏᴜ Sᴜʀᴇ Tᴏ Cᴏᴘʏ', 'Cᴏᴘʏ Tᴏ Fᴏʟᴅᴇʀ', '#16a34a', 'Eᴍᴘᴛʏ = ᴛʜɪꜱ ꜱᴇʀᴠᴇʀ\'ꜱ ᴍᴀɪɴ ꜰᴏʟᴅᴇʀ'],
      archive: ['Aʀᴇ Yᴏᴜ Sᴜʀᴇ Tᴏ Aʀᴄʜɪᴠᴇ', 'Aʀᴄʜɪᴠᴇ Nᴀᴍᴇ', '#d97706', '']
    }[kind];
    var bg = document.createElement('div');
    bg.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px';
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;max-width:440px;background:#2f3b48;color:#e5e7eb;border-radius:8px;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,.6);font-family:inherit';
    function el(tag, css, text) {
      var e = document.createElement(tag);
      e.style.cssText = css;
      if (text) e.textContent = text;
      return e;
    }
    var names = items.slice(0, 3).join(', ') + (items.length > 3 ? '  +' + (items.length - 3) + ' more' : '');
    var input = el('input', 'width:100%;padding:13px;border-radius:6px;border:1px solid #64748b;background:#51606f;color:#fff;font-size:16px;margin-bottom:6px;box-sizing:border-box');
    input.type = 'text';
    input.value = kind === 'archive' ? 'archive.zip' : '';
    input.placeholder = kind === 'archive' ? 'archive.zip' : 'folder/path';
    function btn(label, bgc) {
      var b = el('button', 'border:0;border-radius:5px;padding:12px 22px;font-size:15px;font-weight:600;color:#fff;cursor:pointer;background:' + bgc, label);
      b.type = 'button';
      return b;
    }
    var no = btn('Cᴀɴᴄᴇʟ', '#64748b');
    var yes = btn('Yᴇꜱ', T[2]);
    var row = el('div', 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px');
    no.onclick = function () { bg.remove(); };
    yes.onclick = function () { var v = input.value.trim(); bg.remove(); ok(v); };
    input.onkeydown = function (e) { if (e.key === 'Enter') yes.click(); };
    bg.onclick = function (e) { if (e.target === bg) bg.remove(); };
    row.appendChild(no);
    row.appendChild(yes);
    box.appendChild(el('div', 'font-size:18px;font-weight:600;margin-bottom:8px', T[0]));
    box.appendChild(el('div', 'font-family:ui-monospace,Menlo,monospace;word-break:break-all;margin-bottom:16px;color:#93c5fd', names + ' ?'));
    box.appendChild(el('div', 'font-size:12px;letter-spacing:.04em;color:#cbd5e1;margin-bottom:8px', T[1]));
    box.appendChild(input);
    if (T[3]) box.appendChild(el('div', 'font-size:12px;color:#aab4c0', T[3]));
    box.appendChild(row);
    bg.appendChild(box);
    document.body.appendChild(bg);
    input.focus();
  };

  var origPrompt = window.openPrompt;
  window.openPrompt = function (title, rel, action, defVal) {
    if (action === 'move' || action === 'copy' || action === 'archive') {
      askInput(action, [rel], function (v) {
        if (action === 'archive' && !v) return;
        doPost('/api/files/' + action, action === 'archive' ? { dir: CURRENT_DIR, paths: [rel], name: v } : { dir: CURRENT_DIR, paths: [rel], targetDir: v });
      });
      return;
    }
    origPrompt(title, rel, action, defVal);
  };

  function closeAll() {
    document.querySelectorAll('.menu.open').forEach(function (m) { m.classList.remove('open'); });
  }
  document.addEventListener('click', function (e) {
    var dots = e.target.closest('.dots');
    var menu = dots && dots.nextElementSibling;
    var wasOpen = menu && menu.classList.contains('open');
    closeAll();
    if (!menu || wasOpen) return;
    menu.classList.add('open');
    var r = dots.getBoundingClientRect();
    menu.style.left = Math.max(8, r.right - menu.offsetWidth) + 'px';
    menu.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  });
  window.addEventListener('scroll', closeAll);
  document.addEventListener('change', function () {
    var any = document.querySelector('.file-check:checked');
    document.getElementById('bulk').style.display = any ? 'flex' : 'none';
  });
}

function editFileHtml(rel, content) {
  return layout('Files', [
    serverTabs(filesApp(), 'Files'),
    '<div class="hero"><h1>✎ Edit File</h1><a class="btn" href="/files?dir=' + encodeURIComponent(path.dirname(rel) === '.' ? '' : path.dirname(rel)) + '">← Back to Files</a></div>',
    '<div class="panel pad">',
    '<p class="muted">Editing: <code>' + esc(rel) + '</code></p>',
    '<form method="post" action="/api/files/edit" class="stack">',
    '<input type="hidden" name="path" value="' + esc(rel) + '">',
    '<div class="editor"><pre id="hl" aria-hidden="true"></pre><textarea id="code" name="content"' + (canDo('edit') ? '' : ' readonly') + ' wrap="soft" spellcheck="false" autocapitalize="off" autocomplete="off">\n' + esc(content) + '</textarea></div>',
    '<div><button class="primary" type="submit">💾 Save Changes</button></div>',
    '</form></div>',
    '<script>(' + editorScript.toString() + ')()</script>'
  ].join(''));
}

function editorScript() {
  var ta = document.getElementById('code');
  var pre = document.getElementById('hl');
  var re = /(\/\*[\s\S]*?\*\/|(?<![:\\\w])\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60)|\b(const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|try|catch|finally|throw|async|await|import|export|from|default|typeof|instanceof|this|true|false|null|undefined|require|module|def|print)\b|\b(\d+(?:\.\d+)?)\b|([A-Za-z_$][\w$]*)(?=\()/g;
  var cls = ['hc', 'hs', 'hk', 'hn', 'hf'];
  function safe(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function sync() { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; }
  function paint() {
    var src = ta.value;
    var on = src.length < 300000;
    ta.parentNode.classList.toggle('on', on);
    if (!on) { pre.textContent = ''; return; }
    var lines = [''];
    function add(text, c) {
      var parts = text.split('\n');
      for (var k = 0; k < parts.length; k++) {
        if (k > 0) lines.push('');
        if (parts[k]) lines[lines.length - 1] += c ? '<span class="' + c + '">' + safe(parts[k]) + '</span>' : safe(parts[k]);
      }
    }
    var last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(src))) {
      var i = 1;
      while (m[i] === undefined) i++;
      add(src.slice(last, m.index), '');
      add(m[0], cls[i - 1]);
      last = re.lastIndex;
    }
    add(src.slice(last), '');
    pre.innerHTML = lines.map(function (l) { return '<span class="ln">' + l + '</span>'; }).join('');
    sync();
  }
  var waiting = false;
  ta.addEventListener('input', function () {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(function () { waiting = false; paint(); });
  });
  ta.addEventListener('scroll', sync);
  paint();
}

function apiKeysHtml(msg, newKey) {
  var keys = readJson(APIKEYS_FILE, []);
  var rows = keys.map(function (k) {
    return '<div class="stat" style="margin-bottom:10px"><b>' + esc(k.desc) + '</b><span>Created ' + esc(k.created.slice(0, 16).replace('T', ' ')) +
      ' · Last used ' + (k.last ? esc(k.last.slice(0, 16).replace('T', ' ')) : 'never') + '</span>' +
      '<form method="post" action="/api-keys/delete" onsubmit="return askForm(this,\'' + esc(k.desc) + '\')" style="margin-top:8px"><input type="hidden" name="id" value="' + esc(k.id) + '"><button class="btn danger sm">Delete</button></form></div>';
  }).join('') || '<div class="panel pad muted">No API keys yet.</div>';
  return layout('Application API', [
    '<div class="hero"><div><h1>Application API</h1></div></div>',
    msg ? '<div class="panel pad" style="border-color:#ef4444;background:#7f1d1d55">' + esc(msg) + '</div>' : '',
    newKey ? '<div class="panel pad" style="border-color:#22c55e;background:#14532d55"><b>Your new API key (shown only once, copy it now):</b><pre style="white-space:pre-wrap;word-break:break-all;user-select:all;margin:8px 0 0">' + esc(newKey) + '</pre></div>' : '',
    '<form method="post" action="/api-keys" class="panel pad uform">',
    '<h2 style="margin:0">Create API key</h2>',
    '<input type="text" name="description" minlength="2" maxlength="50" placeholder="Description (2-50 characters)" required>',
    '<button class="btn primary" style="padding:12px">Generate</button>',
    '</form>',
    '<h2>Keys (' + keys.length + ')</h2>', rows,
    '<h2>Use it</h2>',
    '<div class="panel pad"><pre style="white-space:pre-wrap;margin:0;font-size:12px">Authorization: Bearer YOUR_KEY\n\nGET    /api/application/servers\nPOST   /api/application/servers   {name, owner, memoryLimit, diskLimit}\nDELETE /api/application/servers/ID\nPOST   /api/application/servers/ID/power   {signal: start|stop|restart}\nGET    /api/application/users\nPOST   /api/application/users   {email, password}\nDELETE /api/application/users/EMAIL</pre></div>'
  ].join(''));
}

function usersHtml(msg) {
  var isOwner = !!currentUser.admin;
  var apps = getApps();
  var list = getUsers().filter(function (u) { return isOwner || (u.role !== 'admin' && u.createdBy === currentUser.name); });
  var cards = list.map(function (u) {
    var n = apps.filter(function (a) { return u.role === 'admin' ? a.createdBy === u.email : a.owner === u.email; }).length;
    var inner = '<span class="av">' + esc(u.email.charAt(0).toUpperCase()) + '</span><span class="ui"><b>' + esc(u.email) +
      '</b><small>' + (u.role === 'admin' ? 'ADMIN · ' : 'USER · ') + n + (n === 1 ? ' server' : ' servers') + '</small></span>' + (isOwner ? '<span class="go">›</span>' : '');
    return isOwner ? '<a class="ucard" href="/users/view?email=' + encodeURIComponent(u.email) + '">' + inner + '</a>' : '<div class="ucard">' + inner + '</div>';
  }).join('') || '<div class="panel pad muted">No users yet. Create the first one above.</div>';
  return layout('Users', [
    '<div class="hero"><div><h1>👤 Users</h1></div></div>',
    msg ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(msg) + '</div>' : '',
    '<form method="post" action="/api/users" class="panel pad uform">',
    '<h2 style="margin:0">Create user</h2>',
    '<input type="email" name="email" placeholder="user@gmail.com" required>',
    '<input type="text" name="password" placeholder="Password (6+ characters)" autocomplete="off" required>',
    isOwner ? '<select name="role"><option value="user">User (runs the server you give)</option><option value="admin">Admin (creates own servers)</option></select>' : '',
    '<button class="btn primary" style="padding:12px">+ Create account</button>',
    '</form>',
    '<h2>' + (isOwner ? 'All users' : 'Your users') + ' (' + list.length + ')</h2>',
    '<div class="ulist">' + cards + '</div>'
  ].join(''));
}

function adminViewHtml(rec, msg) {
  var servers = getApps().filter(function (a) { return a.createdBy === rec.email; });
  var list = servers.map(function (a) {
    return '<div class="panel pad" style="margin:8px 0"><b>' + esc(a.name) + '</b> <span class="muted">Port ' + esc(a.port || '-') + ' · ' + (running.has(a.id) ? 'RUNNING' : 'STOPPED') + '</span></div>';
  }).join('') || '<div class="panel pad muted">This admin has not created a server yet.</div>';
  return layout('Users', [
    '<div class="hero"><div><h1>' + esc(rec.email) + '</h1><span class="tag admin">ADMIN</span></div><a class="btn" href="/users">← Users</a></div>',
    msg ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(msg) + '</div>' : '',
    '<form method="post" action="/api/users/viewothers" class="panel pad uform">',
    '<input type="hidden" name="email" value="' + esc(rec.email) + '">',
    '<label class="chip"><input type="checkbox" name="viewOthers"' + (rec.viewOthers ? ' checked' : '') + '> View other servers, including the ones this admin gave to users (console and files, read only)</label>',
    '<div class="muted" style="font-size:12px">Off = this admin can never open a server he did not create. His own servers are always fully his.</div>',
    '<button class="btn primary">💾 Save</button>',
    '</form>',
    '<h2>Servers created by this admin</h2>', list,
    '<form method="post" action="/api/users/role" style="margin-top:18px"><input type="hidden" name="email" value="' + esc(rec.email) + '"><input type="hidden" name="role" value="user"><button class="btn">Make user</button></form>',
    '<form method="post" action="/api/users/delete" onsubmit="return askForm(this,\'' + esc(rec.email) + '\')" style="margin-top:18px"><input type="hidden" name="email" value="' + esc(rec.email) + '"><button class="btn danger">Delete admin</button></form>'
  ].join(''));
}

function userViewHtml(email, msg) {
  var rec = userRecord(email);
  if (rec && rec.role === 'admin') return adminViewHtml(rec, msg);
  var servers = getApps().filter(function (a) { return a.owner === email; });
  var labels = [['view', 'View files'], ['download', 'Download'], ['upload', 'Upload'], ['delete', 'Delete'], ['edit', 'Edit / create / rename'], ['archive', 'Archive / unarchive']];
  var cards = servers.map(function (a) {
    var p = a.perms || {};
    var boxes = labels.map(function (l) {
      return '<label class="chip"><input type="checkbox" name="' + l[0] + '"' + (p[l[0]] ? ' checked' : '') + '> ' + l[1] + '</label>';
    }).join('');
    return '<form method="post" action="/api/users/perms" class="panel pad uform">' +
      '<input type="hidden" name="email" value="' + esc(email) + '"><input type="hidden" name="appId" value="' + esc(a.id) + '">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>' + esc(a.name) + '</b><span class="muted">Port ' + esc(a.port || '-') + ' · ' + (running.has(a.id) ? 'RUNNING' : 'STOPPED') + '</span></div>' +
      '<div class="muted" style="font-size:12px">Without View the user cannot see or open any file (upload only). Delete, Edit, Archive and Download also need View.</div><div class="chips">' + boxes + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary">💾 Save access</button>' +
      '<a class="btn" href="/files?app=' + esc(a.id) + '">📁 Open files</a></div></form>';
  }).join('') || '<div class="panel pad muted">No server yet. Create a server on the Dashboard and put this Gmail in Server owner.</div>';
  return layout('Users', [
    '<div class="hero"><div><h1>' + esc(email) + '</h1></div><a class="btn" href="/users">← Users</a></div>',
    msg ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(msg) + '</div>' : '',
    '<h2>Servers</h2>', cards,
    '<form method="post" action="/api/users/role" style="margin-top:18px"><input type="hidden" name="email" value="' + esc(email) + '"><input type="hidden" name="role" value="admin"><button class="btn primary">Make admin</button></form>',
    '<form method="post" action="/api/users/delete" onsubmit="return askForm(this,\'' + esc(email) + '\')" style="margin-top:18px"><input type="hidden" name="email" value="' + esc(email) + '"><button class="btn danger">Delete user</button></form>'
  ].join(''));
}

function consoleHtml(selectedAppId) {
  var apps = visibleApps();
  var current = apps.find(function (a) { return a.id === selectedAppId; }) || apps[0] || null;
  var currentId = current ? current.id : '';

  var options = apps.map(function (a) {
    var r = running.get(a.id);
    return '<option value="' + esc(a.id) + '"' + (a.id === currentId ? ' selected' : '') + '>' + esc(a.name) + ' (' + (r ? 'RUNNING' : 'STOPPED') + ')</option>';
  }).join('');

  return layout('Console', [
    serverTabs(current, 'Console'),
    '<div class="hero"><div><h1>🖥 Server Console</h1></div></div>',
    '<div class="panel">',
    '<div class="console-controls">',
    '<select id="appSelect" style="max-width:240px" onchange="location.href=\'/console?app=\'+encodeURIComponent(this.value)">' + (options || '<option value="">No servers</option>') + '</select>',
    '<div class="power"' + (canPower(current) || !current ? '' : ' style="display:none"') + '>',
    '<form method="post" action="/api/apps/' + encodeURIComponent(currentId) + '/start"><button class="p-start">Start</button></form>',
    '<form method="post" action="/api/apps/' + encodeURIComponent(currentId) + '/restart"><button class="p-restart">Restart</button></form>',
    '<form method="post" action="/api/apps/' + encodeURIComponent(currentId) + '/stop"><button class="p-stop">Stop</button></form>',
    '</div>',
    '</div>',
    '<pre class="console" id="log">Loading console logs...</pre>',
    '<div id="cmdRow" class="toolbar" style="border-top:1px solid #334155;border-bottom:none">',
    '<input type="text" id="cmdInput" placeholder="Type command to send to server stdin..." style="flex:1;min-width:180px">',
    '<button class="btn primary" onclick="sendCmd()">Send Command</button>',
    '</div>',
    '</div>',
    '<script>',
    'var APP_ID=' + JSON.stringify(currentId) + ';',
    ansiToHtmlClient.toString().replace('ansiToHtmlClient', 'ansiToHtml'),
    'async function refresh(){',
    '  try{',
    '    var url="/api/logs"+(APP_ID?"?app="+encodeURIComponent(APP_ID):"");',
    '    var r=await fetch(url);var t=await r.text();',
    '    var el=document.getElementById("log");',
    '    var atEnd=el.scrollTop+el.clientHeight>=el.scrollHeight-60;',
    '    el.innerHTML=ansiToHtml(t)||"No logs yet.";',
    '    if(atEnd||!el.dataset.seen){el.scrollTop=el.scrollHeight;el.dataset.seen="1";}',
    '  }catch(e){}',
    '}',
    'document.addEventListener("keydown",function(e){if(e.key==="Enter"&&e.target&&e.target.id==="cmdInput"){e.preventDefault();sendCmd();}});',
    'async function sendCmd(){',
    '  var inp=document.getElementById("cmdInput");var v=inp.value.trim();if(!v||!APP_ID)return;',
    '  inp.value="";',
    '  var r=await fetch("/api/apps/"+encodeURIComponent(APP_ID)+"/input",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({input:v})});',
    '  var j={};try{j=await r.json();}catch(e){}',
    '  if(!j.ok){var old=inp.placeholder;inp.placeholder=(j.error||"Could not send");setTimeout(function(){inp.placeholder=old;},3500);}',
    '  var el=document.getElementById("log");el.dataset.seen="";',
    '  refresh();',
    '}',
    'setInterval(refresh,1500);refresh();',
    '</script>',
    '<div class="stats">',
    ['Address', 'Uptime', 'CPU Load', 'Memory', 'Disk', 'Network (Inbound)', 'Network (Outbound)'].map(function (n, i) {
      return '<div class="stat"><span>' + n + '</span><b id="st' + i + '">-</b></div>';
    }).join(''),
    '</div>',
    '<script>(' + statsScript.toString() + ')(' + JSON.stringify(currentId) + ')</script>'
  ].join(''));
}

function ansiToHtmlClient(text) {
  var s = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  s = s.replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, '');
  s = s.replace(/\[MSG\]|\bMSG\b/g, '<span class="tag-msg">MSG</span>');
  s = s.replace(/\[CMD\]|\bCMD\b/g, '<span class="tag-cmd">CMD</span>');
  s = s.replace(/\b(ERROR|FATAL)\b/g, '<span class="tag-err">$1</span>');
  s = s.replace(/\b(OK|SUCCESS|STARTED)\b/g, '<span class="tag-ok">$1</span>');
  var colors = { 30: '#64748b', 31: '#ef4444', 32: '#22c55e', 33: '#f59e0b', 34: '#3b82f6', 35: '#a855f7', 36: '#06b6d4', 37: '#ffffff',
    90: '#94a3b8', 91: '#f87171', 92: '#4ade80', 93: '#fbbf24', 94: '#60a5fa', 95: '#c084fc', 96: '#22d3ee', 97: '#ffffff' };
  var bold = false, color = '';
  var out = '';
  s.split(/\x1b\[([0-9;]*)m/).forEach(function (part, i) {
    if (i % 2 === 0) {
      if (!part) return;
      var st = 'color:' + (color || '#ffffff') + (bold ? ';font-weight:700' : '');
      out += (bold || color) ? '<span style="' + st + '">' + part + '</span>' : part;
      return;
    }
    (part || '0').split(';').forEach(function (c) {
      c = Number(c);
      if (c === 0) { bold = false; color = ''; }
      else if (c === 1) bold = true;
      else if (c === 22) bold = false;
      else if (c === 39) color = '';
      else if (colors[c]) color = colors[c];
    });
  });
  return out;
}

function statsScript(id) {
  function size(b) {
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GiB';
    return (b / 1048576).toFixed(2) + ' MiB';
  }
  function set(i, v) { document.getElementById('st' + i).textContent = v; }
  function toast(t) {
    var d = document.createElement('div');
    d.textContent = t;
    d.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:#111827;color:#fff;padding:11px 20px;border-radius:8px;z-index:400;box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:15px';
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 1400);
  }
  var box = document.getElementById('st0').parentNode;
  box.style.cursor = 'pointer';
  box.title = 'Click to copy';
  box.onclick = function () {
    var txt = document.getElementById('st0').textContent;
    var ok = function () { toast('Copied: ' + txt); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      var done = false;
      try { done = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      if (done) ok(); else toast('Copy failed');
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(txt).then(ok, fallback);
    } else {
      fallback();
    }
  };
  async function load() {
    try {
      var s = await (await fetch('/api/stats?app=' + encodeURIComponent(id))).json();
      var u = s.uptime;
      set(0, (s.host || location.hostname) + (s.port ? ':' + s.port : ''));
      set(1, s.running ? Math.floor(u / 3600) + 'h ' + Math.floor(u / 60) % 60 + 'm ' + u % 60 + 's' : 'Offline');
      set(2, s.cpu.toFixed(2) + '% / ∞');
      set(3, size(s.memory) + ' / ' + (s.memoryLimit ? size(s.memoryLimit) : '∞'));
      set(4, size(s.disk) + ' / ' + (s.diskLimit ? size(s.diskLimit) : '∞'));
      var p = document.querySelectorAll('.power button');
      if (p.length === 3) { p[0].disabled = s.running; p[2].disabled = !s.running; }
      set(5, size(s.netIn));
      set(6, size(s.netOut));
    } catch (e) {}
    setTimeout(load, 3000);
  }
  load();
}

var cpuSeen = {};
var diskSeen = {};

setInterval(function () {
  getApps().forEach(function (a) {
    var entry = running.get(a.id);
    if (!entry || !a.memoryLimit) return;
    if (appUsage(a.id, true).memory <= a.memoryLimit * 1048576) return;
    fs.appendFile(entry.logFile, '\n[ERROR] Memory limit ' + a.memoryLimit + ' MB exceeded, server stopped\n', function () {});
    stopApp(a.id);
  });
}, 5000);

function appUsage(id, memoryOnly) {
  var ticks = 0, memory = 0;
  var pids = [];
  try { pids = fs.readdirSync('/proc').filter(function (p) { return /^\d+$/.test(p); }); } catch (e) {}
  pids.forEach(function (p) {
    try {
      if (fs.readFileSync('/proc/' + p + '/environ', 'utf8').split('\0').indexOf('PANEL_APP_ID=' + id) === -1) return;
      var st = fs.readFileSync('/proc/' + p + '/stat', 'utf8');
      var f = st.slice(st.lastIndexOf(')') + 2).split(' ');
      ticks += Number(f[11]) + Number(f[12]);
      var m = /VmRSS:\s+(\d+)/.exec(fs.readFileSync('/proc/' + p + '/status', 'utf8'));
      if (m) memory += Number(m[1]) * 1024;
    } catch (e) {}
  });
  var now = Date.now();
  var old = cpuSeen[id];
  if (!memoryOnly) cpuSeen[id] = { ticks: ticks, time: now };
  var cpu = old && now > old.time ? Math.max(0, ticks - old.ticks) / ((now - old.time) / 1000) : 0;
  return { cpu: cpu, memory: memory };
}

function netUsage() {
  var inn = 0, out = 0;
  try {
    fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).forEach(function (line) {
      var p = line.trim().split(/[:\s]+/);
      if (p.length < 10 || p[0] === 'lo') return;
      inn += Number(p[1]);
      out += Number(p[9]);
    });
  } catch (e) {}
  return { netIn: inn, netOut: out };
}

function diskUsage(dir) {
  var c = diskSeen[dir] || (diskSeen[dir] = { size: 0, time: 0 });
  if (Date.now() - c.time > 60000) {
    c.time = Date.now();
    execFile('du', ['-sk', dir], function (_err, stdout) {
      var kb = parseInt(stdout, 10);
      if (kb) c.size = kb * 1024;
    });
  }
  return c.size;
}

function globalStartupHtml(selectedAppId, saved) {
  var apps = visibleApps().filter(function (a) { return currentUser.admin || accessOf(a) === 'full'; });
  var settings = getSettings();
  var current = apps.find(function (a) { return a.id === selectedAppId; }) || (currentUser.admin ? null : apps[0] || null);
  var cmdVal = current ? (current.startupCommand || current.command || '') : settings.defaultStartup;

  return layout('Startup', [
    serverTabs(current, 'Startup'),
    '<div class="hero"><div><h1>⚙ Startup Command (Editable)</h1></div></div>',
    (saved ? '<div class="panel pad" style="border-color:#22c55e;background:#14532d55">✅ Startup command saved successfully!</div>' : ''),
    '<div class="panel pad">',
    '<form method="post" action="/api/startup" class="stack">',
    '<label>Select Server (or Global Default):</label>',
    '<select name="appId">',
    currentUser.admin ? '<option value="">-- Global Default Startup Command --</option>' : '',
    apps.map(function (a) {
      return '<option value="' + esc(a.id) + '"' + (current && current.id === a.id ? ' selected' : '') + '>' + esc(a.name) + ' (' + esc(a.id) + ')</option>';
    }).join(''),
    '</select>',
    '<label>Startup Command:</label>',
    '<textarea name="startupCommand" rows="10" style="font-family:ui-monospace,Menlo,monospace">' + esc(cmdVal) + '</textarea>',
    '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">',
    '<div><label>Main File (MAIN_FILE)</label><input type="text" name="mainFile" value="' + esc(current ? (current.mainFile || 'index.js') : 'index.js') + '"></div>',
    '<div><label>NODE_ARGS</label><input type="text" name="nodeArgs" value="' + esc(current ? (current.nodeArgs || '') : '') + '"></div>',
    '<div><label>NODE_PACKAGES</label><input type="text" name="nodePackages" value="' + esc(current ? (current.nodePackages || '') : '') + '"></div>',
    '</div>',
    '<div><button class="primary" type="submit">💾 Save Startup Command</button></div>',
    '</form>',
    '</div>'
  ].join(''));
}

/* -------------------------------------------------------------------------- */
/* Routes                                                                     */
/* -------------------------------------------------------------------------- */

app.get('/health', function (_req, res) {
  res.json({ ok: true, name: PANEL_NAME, version: '2.0.0' });
});

app.get('/logo.jpg', function (req, res) {
  var f = path.join(__dirname, 'logo', 'logo.jpg');
  fs.readFile(f, function (err, buf) {
    if (err) return res.status(404).end();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.end(buf);
  });
});

app.get('/login', function (req, res) {
  if (userOf(req)) return res.redirect('/');
  res.type('html').send(loginHtml(req.query.failed === '1'));
});

app.post('/login', function (req, res) {
  var name = checkLogin(String(req.body.username || ''), String(req.body.password || ''));
  if (!name) {
    return setTimeout(function () { res.redirect('/login?failed=1'); }, 1000);
  }
  var exp = String(Date.now() + 7 * 24 * 60 * 60 * 1000);
  var value = exp + '.' + Buffer.from(name).toString('base64url') + '.' + sign(exp, name);
  res.cookie('tp_session_' + PORT, value, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 24 * 60 * 60 * 1000
  });
  res.redirect('/');
});

app.get('/logout', function (_req, res) {
  res.clearCookie('tp_session_' + PORT);
  res.redirect('/login');
});

var APIKEYS_FILE = path.join(DATA_DIR, 'apikeys.json');

function newApiKey() {
  var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  var bytes = crypto.randomBytes(24);
  var out = 'Tanvir-panel';
  for (var i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function hashKey(k) { return crypto.createHash('sha256').update(String(k)).digest('hex'); }

function apiServer(a) {
  return { id: a.id, name: a.name, owner: a.owner || null, port: a.port || null, running: running.has(a.id), memoryLimit: a.memoryLimit || 0, diskLimit: a.diskLimit || 0 };
}

app.use(function (req, res, next) {
  if (req.path.indexOf('/api/application/') !== 0) return next();
  var m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  var keys = readJson(APIKEYS_FILE, []);
  var key = m && keys.find(function (k) { return k.hash === hashKey(m[1]); });
  if (!key) return res.status(401).json({ error: 'Invalid API key' });
  key.last = new Date().toISOString();
  writeJson(APIKEYS_FILE, keys);

  var seg = req.path.split('/').slice(3).filter(Boolean);
  var body = req.body || {};
  if (seg[0] === 'servers' && !seg[1] && req.method === 'GET') return res.json(getApps().map(apiServer));
  if (seg[0] === 'servers' && !seg[1] && req.method === 'POST') {
    var owner = String(body.owner || '').trim().toLowerCase();
    if (!body.name) return res.status(422).json({ error: 'name is required' });
    if (owner && !getUsers().some(function (u) { return u.email === owner; })) return res.status(422).json({ error: 'owner user does not exist' });
    var created = createApp({ name: String(body.name), command: body.command, mainFile: body.mainFile, autoStart: body.autoStart });
    var apps = getApps();
    var saved = apps.find(function (a) { return a.id === created.id; });
    saved.owner = owner;
    saved.memoryLimit = Math.max(0, parseInt(body.memoryLimit, 10) || 0);
    saved.diskLimit = Math.max(0, parseInt(body.diskLimit, 10) || 0);
    saved.cwd = path.join(FILES_ROOT, 'servers', saved.id);
    fs.mkdirSync(saved.cwd, { recursive: true });
    setApps(apps);
    return res.status(201).json(apiServer(saved));
  }
  var target = seg[0] === 'servers' && seg[1] ? getApps().find(function (a) { return a.id === seg[1]; }) : null;
  if (seg[0] === 'servers' && seg[1] && !seg[2] && req.method === 'GET') {
    return target ? res.json(apiServer(target)) : res.status(404).json({ error: 'server not found' });
  }
  if (seg[0] === 'servers' && seg[1] && !seg[2] && req.method === 'DELETE') {
    if (!target) return res.status(404).json({ error: 'server not found' });
    stopApp(target.id);
    deleteApp(target.id);
    return res.json({ ok: true });
  }
  if (seg[0] === 'servers' && seg[1] && seg[2] === 'power' && req.method === 'POST') {
    if (!target) return res.status(404).json({ error: 'server not found' });
    var sig = String(body.signal || '');
    if (sig === 'start') startApp(target.id);
    else if (sig === 'stop') stopApp(target.id);
    else if (sig === 'restart') { stopApp(target.id); setTimeout(function () { try { startApp(target.id); } catch (e) {} }, 3000); }
    else return res.status(422).json({ error: 'signal must be start, stop or restart' });
    return res.json({ ok: true });
  }
  if (seg[0] === 'users' && !seg[1] && req.method === 'GET') {
    return res.json(getUsers().map(function (u) { return { email: u.email }; }));
  }
  if (seg[0] === 'users' && !seg[1] && req.method === 'POST') {
    var email = String(body.email || '').trim().toLowerCase();
    var pass = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || pass.length < 6) return res.status(422).json({ error: 'valid email and 6+ character password required' });
    var users = getUsers();
    if (email === ADMIN_USER.toLowerCase() || users.some(function (u) { return u.email === email; })) return res.status(409).json({ error: 'user exists' });
    var salt = crypto.randomBytes(16).toString('hex');
    users.push({ email: email, salt: salt, hash: hashPass(pass, salt), role: body.role === 'admin' ? 'admin' : 'user' });
    writeJson(USERS_FILE, users);
    return res.status(201).json({ email: email });
  }
  if (seg[0] === 'users' && seg[1] && req.method === 'DELETE') {
    var em = decodeURIComponent(seg[1]).toLowerCase();
    writeJson(USERS_FILE, getUsers().filter(function (u) { return u.email !== em; }));
    setApps(getApps().map(function (a) { if (a.owner === em) a.owner = ''; return a; }));
    return res.json({ ok: true });
  }
  return res.status(404).json({ error: 'unknown endpoint' });
});

app.use(requireLogin);
app.use(limitUser);

var ACTIVITY_FILE = path.join(DATA_DIR, 'activity.json');
var ACTIVITY_NAMES = {
  'file.open': 'Opened file', 'file.download': 'Downloaded file', 'file.upload': 'Uploaded file', 'file.delete': 'Deleted',
  'directory.create': 'Created directory', 'file.create': 'Created file', 'file.write': 'Saved file', 'file.rename': 'Renamed',
  'file.move': 'Moved', 'file.copy': 'Copied', 'file.chmod': 'Changed permissions', 'file.archive': 'Archived', 'file.unarchive': 'Unarchived',
  'server.start': 'Started server', 'server.stop': 'Stopped server', 'server.restart': 'Restarted server'
};

function activityEvent(req) {
  var p = req.path;
  var m = /^\/api\/apps\/([\w-]+)\/(start|stop|restart)$/.exec(p);
  if (req.method === 'POST' && m) return { action: 'server.' + m[2], appId: m[1] };
  var fa = filesApp();
  var appId = fa ? fa.id : '';
  if (req.method === 'GET' && p === '/files/edit') return { action: 'file.open', appId: appId };
  if (req.method === 'GET' && (p === '/download' || p.indexOf('/download/') === 0)) return { action: 'file.download', appId: appId };
  if (req.method !== 'POST') return null;
  var map = { '/api/upload': 'file.upload', '/api/files/delete': 'file.delete', '/api/files/mkdir': 'directory.create', '/api/files/create': 'file.create',
    '/api/files/edit': 'file.write', '/api/files/rename': 'file.rename', '/api/files/move': 'file.move', '/api/files/copy': 'file.copy',
    '/api/files/chmod': 'file.chmod', '/api/files/archive': 'file.archive', '/api/files/unarchive': 'file.unarchive' };
  if (map[p]) return { action: map[p], appId: appId };
  if (/^\/api\/files\/[^/]+\/delete$/.test(p)) return { action: 'file.delete', appId: appId };
  return null;
}

app.use(function (req, res, next) {
  var ev = activityEvent(req);
  if (!ev) return next();
  var who = currentUser.name;
  var ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim();
  res.on('finish', function () {
    if (res.statusCode >= 400) return;
    var b = req.body || {};
    var detail = req.query.path || b.path || b.name || (b.paths ? String(b.paths) : '') || req.query.dir || b.dir || '';
    if (ev.action === 'file.upload' && Array.isArray(req.files)) detail = req.files.map(function (f) { return f.originalname; }).join(', ');
    var list = readJson(ACTIVITY_FILE, []);
    list.push({ t: new Date().toISOString(), user: who, app: ev.appId, action: ev.action, detail: String(detail).slice(0, 200), ip: ip });
    writeJson(ACTIVITY_FILE, list.slice(-1500));
  });
  next();
});

app.get('/activity', function (req, res) {
  var id = String(req.query.app || '');
  var a = getApps().find(function (x) { return x.id === id; }) || null;
  var list = readJson(ACTIVITY_FILE, []).filter(function (e) { return !id || e.app === id; }).slice(-150).reverse();
  var rows = list.map(function (e) {
    return '<tr><td style="white-space:nowrap">' + esc(e.t.slice(0, 19).replace('T', ' ')) + '</td><td>' + esc(e.user === ADMIN_USER ? 'admin' : e.user) +
      '</td><td>' + esc(ACTIVITY_NAMES[e.action] || e.action) + '</td><td style="word-break:break-all"><code>' + esc(e.detail) + '</code></td><td class="hide-mobile">' + esc(e.ip) + '</td></tr>';
  }).join('');
  res.type('html').send(layout('Activity', [
    serverTabs(a, 'Activity'),
    '<div class="hero"><div><h1>Activity</h1></div></div>',
    '<div class="panel">' + (rows ? '<div style="overflow-x:auto"><table><thead><tr><th>Time</th><th>User</th><th>Event</th><th>Details</th><th class="hide-mobile">IP</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty">No activity yet.</div>') + '</div>'
  ].join('')));
});

app.post('/api/ports', function (req, res) {
  var text = String(req.body.ports || '').slice(0, 20000);
  writeJson(PORTS_FILE, { text: text });
  res.redirect('/?msg=' + encodeURIComponent('Port list saved (' + parsePorts(text).length + ' ports)'));
});

app.get('/api-keys', function (_req, res) {
  res.type('html').send(apiKeysHtml('', ''));
});

app.post('/api-keys', function (req, res) {
  var desc = String(req.body.description || '').trim();
  if (desc.length < 2 || desc.length > 50) return res.type('html').send(apiKeysHtml('Description must be 2 to 50 characters', ''));
  var key = newApiKey();
  var keys = readJson(APIKEYS_FILE, []);
  keys.push({ id: crypto.randomBytes(4).toString('hex'), desc: desc, hash: hashKey(key), created: new Date().toISOString(), last: null });
  writeJson(APIKEYS_FILE, keys);
  res.type('html').send(apiKeysHtml('', key));
});

app.post('/api-keys/delete', function (req, res) {
  var id = String(req.body.id || '');
  writeJson(APIKEYS_FILE, readJson(APIKEYS_FILE, []).filter(function (k) { return k.id !== id; }));
  res.redirect('/api-keys');
});

function issueSession(req, res, name) {
  var exp = String(Date.now() + 7 * 24 * 60 * 60 * 1000);
  res.cookie('tp_session_' + PORT, exp + '.' + Buffer.from(name).toString('base64url') + '.' + sign(exp, name), {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

function accountHtml(msg, bad) {
  var owner = currentUser.admin;
  var role = owner ? 'Owner' : (currentUser.role === 'admin' ? 'Admin' : 'User');
  var form = function (action, inner, button) {
    return '<form method="post" action="' + action + '" class="acc">' + inner + '<div><button class="btn primary" type="submit">' + button + '</button></div></form>';
  };
  var field = function (label, name, type, value, help) {
    return '<label>' + label + '</label><input type="' + type + '" name="' + name + '"' + (value ? ' value="' + esc(value) + '"' : '') + ' autocomplete="off" required>' + (help ? '<small>' + help + '</small>' : '');
  };
  return layout('Account', [
    '<div class="stabs"><a class="active" href="/account">Account</a></div>',
    msg ? '<div class="panel pad" style="border-color:' + (bad ? '#ef4444' : '#22c55e') + ';background:' + (bad ? '#7f1d1d55' : '#14532d55') + '">' + esc(msg) + '</div>' : '',
    '<h2 class="acch">Your account</h2>',
    '<div class="panel pad acc"><label>Login</label><div class="rd">' + esc(currentUser.name) + '</div><small>Role: ' + role + '</small></div>',
    owner
      ? '<div class="panel pad muted">The owner login is set when the panel is installed, so it cannot be changed here.</div>'
      : [
          '<h2 class="acch">Update Password</h2>',
          form('/api/account/password',
            field('Current password', 'current', 'password') +
            field('New password', 'password', 'password', '', 'Your new password should be at least 8 characters in length and unique to this website.') +
            field('Confirm new password', 'confirm', 'password'), 'Update Password'),
          '<h2 class="acch">Update Email Address</h2>',
          form('/api/account/email',
            field('Email', 'email', 'email', currentUser.name) +
            field('Confirm password', 'password', 'password'), 'Update Email')
        ].join('')
  ].join(''));
}

app.get('/account', function (req, res) {
  res.type('html').send(accountHtml(String(req.query.msg || ''), req.query.bad === '1'));
});

app.post('/api/account/password', function (req, res) {
  var back = function (m, bad) { return res.type('html').send(accountHtml(m, bad)); };
  if (currentUser.admin) return back('The owner login cannot be changed here.', true);
  var users = getUsers();
  var rec = users.find(function (u) { return u.email === currentUser.name; });
  var b = req.body || {};
  if (!rec || hashPass(String(b.current || ''), rec.salt) !== rec.hash) return back('Current password is wrong.', true);
  if (String(b.password || '').length < 8) return back('The new password must be at least 8 characters.', true);
  if (b.password !== b.confirm) return back('The new password and its confirmation do not match.', true);
  rec.salt = crypto.randomBytes(16).toString('hex');
  rec.hash = hashPass(String(b.password), rec.salt);
  writeJson(USERS_FILE, users);
  issueSession(req, res, rec.email);
  currentUser = { name: rec.email, admin: false, role: rec.role === 'admin' ? 'admin' : 'user' };
  return back('Password updated.', false);
});

app.post('/api/account/email', function (req, res) {
  var back = function (m, bad) { return res.type('html').send(accountHtml(m, bad)); };
  if (currentUser.admin) return back('The owner login cannot be changed here.', true);
  var users = getUsers();
  var rec = users.find(function (u) { return u.email === currentUser.name; });
  var b = req.body || {};
  var email = String(b.email || '').trim().toLowerCase();
  if (!rec || hashPass(String(b.password || ''), rec.salt) !== rec.hash) return back('Password is wrong.', true);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return back('Enter a valid email address.', true);
  if (email !== rec.email && (email === ADMIN_USER.toLowerCase() || users.some(function (u) { return u.email === email; }))) return back('This email is already used.', true);
  var old = rec.email;
  rec.email = email;
  writeJson(USERS_FILE, users);
  // servers and history follow the account, so the owner keeps full control of them
  setApps(getApps().map(function (a) {
    if (a.owner === old) a.owner = email;
    if (a.createdBy === old) a.createdBy = email;
    return a;
  }));
  try {
    writeJson(ACTIVITY_FILE, readJson(ACTIVITY_FILE, []).map(function (e) { if (e.user === old) e.user = email; return e; }));
  } catch (e) {}
  issueSession(req, res, email);
  currentUser = { name: email, admin: false, role: rec.role === 'admin' ? 'admin' : 'user' };
  return back('Email updated.', false);
});

function adminsHtml(msg) {
  var users = getUsers();
  var row = function (u, role) {
    return '<div class="ucard"><span class="av">' + esc(u.email.charAt(0).toUpperCase()) + '</span><span class="ui"><b>' + esc(u.email) + '</b><small>' + (u.role === 'admin' ? 'ADMIN' : 'USER') + '</small></span>' +
      '<form method="post" action="/api/users/role" style="margin:0"><input type="hidden" name="email" value="' + esc(u.email) + '"><input type="hidden" name="role" value="' + role + '"><button class="btn ' + (role === 'admin' ? 'primary' : '') + '">' + (role === 'admin' ? 'Make admin' : 'Make user') + '</button></form></div>';
  };
  var admins = users.filter(function (u) { return u.role === 'admin'; });
  var plain = users.filter(function (u) { return u.role !== 'admin'; });
  return layout('Users', [
    '<div class="hero"><div><h1>Admin Create</h1></div></div>',
    msg ? '<div class="panel pad" style="border-color:#3b82f6;background:#1e3a8a55">' + esc(msg) + '</div>' : '',
    '<form method="post" action="/api/users" class="panel pad uform">',
    '<h2 style="margin:0">Create admin</h2>',
    '<input type="hidden" name="role" value="admin">',
    '<input type="email" name="email" placeholder="admin@gmail.com" required>',
    '<input type="text" name="password" placeholder="Password (6+ characters)" autocomplete="off" required>',
    '<button class="btn primary" style="padding:12px">+ Create admin</button>',
    '</form>',
    '<h2>Make a user an admin (' + plain.length + ')</h2>',
    '<div class="ulist">' + (plain.map(function (u) { return row(u, 'admin'); }).join('') || '<div class="panel pad muted">No users yet.</div>') + '</div>',
    '<h2>Admins (' + admins.length + ')</h2>',
    '<div class="ulist">' + (admins.map(function (u) { return row(u, 'user'); }).join('') || '<div class="panel pad muted">No admins yet.</div>') + '</div>'
  ].join(''));
}

app.get('/admins', function (req, res) {
  res.type('html').send(adminsHtml(String(req.query.msg || '')));
});

app.post('/api/users/role', function (req, res) {
  var users = getUsers();
  var u = users.find(function (x) { return x.email === String(req.body.email || ''); });
  var role = req.body.role === 'admin' ? 'admin' : 'user';
  var msg = 'User not found';
  if (u) {
    u.role = role;
    writeJson(USERS_FILE, users);
    msg = u.email + ' is now ' + (role === 'admin' ? 'an admin' : 'a user');
  }
  res.redirect('/admins?msg=' + encodeURIComponent(msg));
});

app.get('/users/view', function (req, res) {
  var email = String(req.query.email || '');
  if (!getUsers().some(function (u) { return u.email === email; })) return res.redirect('/users');
  res.type('html').send(userViewHtml(email, String(req.query.msg || '')));
});

app.post('/api/users/viewothers', function (req, res) {
  var email = String(req.body.email || '');
  var users = getUsers();
  var u = users.find(function (x) { return x.email === email && x.role === 'admin'; });
  if (u) { u.viewOthers = !!req.body.viewOthers; writeJson(USERS_FILE, users); }
  res.redirect('/users/view?email=' + encodeURIComponent(email) + '&msg=Saved');
});

app.post('/api/users/perms', function (req, res) {
  var email = String(req.body.email || '');
  var apps = getApps();
  var a = apps.find(function (x) { return x.id === String(req.body.appId || '') && x.owner === email; });
  if (a) {
    var b = req.body;
    a.perms = { view: !!(b.view || b.delete || b.edit || b.archive || b.download), upload: !!b.upload, delete: !!b.delete, edit: !!b.edit, archive: !!b.archive, download: !!b.download };
    setApps(apps);
  }
  res.redirect('/users/view?email=' + encodeURIComponent(email) + '&msg=Access+saved');
});

app.get('/users', function (req, res) {
  res.type('html').send(usersHtml(String(req.query.msg || '')));
});

app.post('/api/users', function (req, res) {
  var email = String(req.body.email || '').trim().toLowerCase();
  var pass = String(req.body.password || '');
  var users = getUsers();
  var msg = 'User created';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || pass.length < 6) msg = 'Enter a valid Gmail and a password of 6+ characters';
  else if (email === ADMIN_USER.toLowerCase() || users.some(function (u) { return u.email === email; })) msg = 'This user already exists';
  else {
    var salt = crypto.randomBytes(16).toString('hex');
    var rec = { email: email, salt: salt, hash: hashPass(pass, salt), role: currentUser.admin && req.body.role === 'admin' ? 'admin' : 'user' };
    if (!currentUser.admin) rec.createdBy = currentUser.name;
    users.push(rec);
    writeJson(USERS_FILE, users);
  }
  res.redirect('/users?msg=' + encodeURIComponent(msg));
});

app.post('/api/users/delete', function (req, res) {
  var email = String(req.body.email || '');
  writeJson(USERS_FILE, getUsers().filter(function (u) { return u.email !== email; }));
  setApps(getApps().map(function (a) { if (a.owner === email) a.owner = ''; return a; }));
  res.redirect('/users?msg=User+deleted');
});

app.get('/', function (req, res) { res.type('html').send(dashboardHtml(String(req.query.msg || ''))); });
app.get('/files', function (req, res) {
  res.type('html').send(filesHtml(req.query.dir || '', req.query.msg || ''));
});

app.get('/files/edit', function (req, res) {
  try {
    var target = resolveInsideRoot(req.query.path || '');
    if (!fs.existsSync(target.full) || fs.statSync(target.full).isDirectory()) {
      return res.status(404).send('File not found');
    }
    var content = fs.readFileSync(target.full, 'utf8');
    res.type('html').send(editFileHtml(target.rel, content));
  } catch (e) {
    res.status(400).send(e.message);
  }
});

app.get('/console', function (req, res) {
  res.type('html').send(consoleHtml(req.query.app || ''));
});

app.get('/startup', function (req, res) {
  res.type('html').send(startupHtml(req.query.app || '', req.query.saved === '1'));
});

app.get('/api/status', function (_req, res) {
  res.json({
    name: PANEL_NAME,
    version: '2.0.0',
    uptimeSec: Math.floor(process.uptime()),
    ramMb: memMb(),
    freeMb: freeMb(),
    filesRoot: FILES_ROOT,
    apps: getApps().map(function (a) {
      var r = running.get(a.id);
      return Object.assign({}, a, { running: !!r, pid: r && r.child ? r.child.pid : null });
    })
  });
});

app.get('/api/files', function (_req, res) { res.json(listFiles()); });

app.post('/api/upload', upload.array('file', 30), function (req, res) {
  res.redirect('/files?dir=' + encodeURIComponent(req.query.dir || '') + '&msg=' + encodeURIComponent('Uploaded successfully'));
});

app.get('/download', function (req, res) {
  try {
    var target = resolveInsideRoot(req.query.path || '');
    if (!fs.existsSync(target.full)) return res.status(404).send('File not found');
    if (fs.statSync(target.full).isDirectory()) {
      return res.status(400).send('Cannot download a directory directly; archive it first.');
    }
    return res.download(target.full, path.basename(target.full));
  } catch (e) {
    return res.status(400).send(e.message);
  }
});

app.get('/download/:name', function (req, res) {
  try {
    var target = resolveInsideRoot(req.params.name);
    if (!fs.existsSync(target.full)) return res.status(404).send('File not found');
    return res.download(target.full, path.basename(target.full));
  } catch (e) {
    return res.status(400).send(e.message);
  }
});

/* ---- File Manager API ---- */

app.post('/api/files/mkdir', function (req, res) {
  try {
    var dir = resolveInsideRoot(req.body.dir || '');
    var target = resolveInsideDir(dir.rel, req.body.name);
    fs.mkdirSync(target.full, { recursive: true });
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/create', function (req, res) {
  try {
    var dir = resolveInsideRoot(req.body.dir || '');
    var target = resolveInsideDir(dir.rel, req.body.name);
    fs.mkdirSync(path.dirname(target.full), { recursive: true });
    fs.writeFileSync(target.full, req.body.content || '', 'utf8');
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/edit', function (req, res) {
  try {
    var target = resolveInsideRoot(req.body.path || '');
    fs.writeFileSync(target.full, req.body.content || '', 'utf8');
    var parent = path.dirname(target.rel);
    res.redirect('/files?dir=' + encodeURIComponent(parent === '.' ? '' : parent) + '&msg=' + encodeURIComponent('File saved'));
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/rename', function (req, res) {
  try {
    var dir = resolveInsideRoot(req.body.dir || '');
    var src = resolveInsideRoot(req.body.path || '');
    var newName = path.basename(String(req.body.newName || '').trim());
    if (!newName) return res.status(400).send('New name required');
    var dest = path.join(path.dirname(src.full), newName);
    fs.renameSync(src.full, dest);
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/move', function (req, res) {
  try {
    var paths = Array.isArray(req.body.paths) ? req.body.paths : [req.body.path];
    var targetDir = resolveInsideRoot(req.body.targetDir || '');
    fs.mkdirSync(targetDir.full, { recursive: true });
    for (var i = 0; i < paths.length; i++) {
      var src = resolveInsideRoot(paths[i]);
      if (!fs.existsSync(src.full)) continue;
      var dest = path.join(targetDir.full, path.basename(src.full));
      fs.renameSync(src.full, dest);
    }
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/copy', function (req, res) {
  try {
    var paths = Array.isArray(req.body.paths) ? req.body.paths : [req.body.path];
    var targetDir = resolveInsideRoot(req.body.targetDir || '');
    fs.mkdirSync(targetDir.full, { recursive: true });
    for (var i = 0; i < paths.length; i++) {
      var src = resolveInsideRoot(paths[i]);
      if (!fs.existsSync(src.full)) continue;
      var dest = path.join(targetDir.full, path.basename(src.full));
      copyRecursive(src.full, dest);
    }
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/chmod', function (req, res) {
  try {
    var src = resolveInsideRoot(req.body.path || '');
    var mode = parseInt(String(req.body.mode || '644'), 8);
    if (isNaN(mode)) return res.status(400).send('Invalid mode');
    fs.chmodSync(src.full, mode);
    res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/archive', function (req, res) {
  try {
    var dir = resolveInsideRoot(req.body.dir || '');
    var paths = Array.isArray(req.body.paths) ? req.body.paths : [req.body.path];
    var name = path.basename(String(req.body.name || 'archive.zip'));
    if (!/\.(zip|tar\.gz|tgz|tar)$/i.test(name)) name += '.zip';

    var outPath = path.join(dir.full, name);
    if (/\.zip$/i.test(name)) {
      if (AdmZip) {
        var zip = new AdmZip();
        for (var i = 0; i < paths.length; i++) {
          var item = resolveInsideRoot(paths[i]);
          if (fs.existsSync(item.full)) {
            addPathToZip(zip, item.full, path.basename(item.full));
          }
        }
        zip.writeZip(outPath);
        return res.json({ ok: true });
      }
      return res.status(500).send('adm-zip not installed');
    } else {
      var args = ['-czf', outPath, '-C', dir.full].concat(paths.map(function (p) { return path.basename(p); }));
      execFile('tar', args, function (err) {
        if (err) return res.status(500).send(err.message);
        res.json({ ok: true });
      });
    }
  } catch (e) { res.status(400).send(e.message); }
});

app.post('/api/files/unarchive', function (req, res) {
  try {
    var dir = resolveInsideRoot(req.body.dir || '');
    var src = resolveInsideRoot(req.body.path || '');
    var target = req.body.targetDir ? resolveInsideDir(dir.rel, req.body.targetDir) : dir;
    fs.mkdirSync(target.full, { recursive: true });

    if (/\.zip$/i.test(src.full)) {
      if (!AdmZip) return res.status(500).send('adm-zip not installed');
      var zip = new AdmZip(src.full);
      zip.extractAllTo(target.full, true);
      return res.json({ ok: true });
    }
    if (/\.(tar\.gz|tgz)$/i.test(src.full)) {
      return execFile('tar', ['-xzf', src.full, '-C', target.full], function (err) {
        if (err) return res.status(500).send(err.message);
        res.json({ ok: true });
      });
    }
    if (/\.tar$/i.test(src.full)) {
      return execFile('tar', ['-xf', src.full, '-C', target.full], function (err) {
        if (err) return res.status(500).send(err.message);
        res.json({ ok: true });
      });
    }
    return res.status(400).send('Unsupported archive format');
  } catch (e) { res.status(400).send(e.message); }
});

function deleteFileHandler(req, res) {
  try {
    var paths = Array.isArray(req.body.paths) ? req.body.paths : (req.params.name ? [req.params.name] : [req.body.path]);
    for (var i = 0; i < paths.length; i++) {
      var src = resolveInsideRoot(paths[i]);
      // never delete a server's root folder or the folder that holds all servers
      if (!src.rel || src.full === path.join(FILES_ROOT, 'servers')) return res.status(400).send('Choose a file or folder to delete');
      if (fs.existsSync(src.full)) {
        fs.rmSync(src.full, { recursive: true, force: true });
      }
    }
    if (req.method === 'DELETE') return res.json({ ok: true });
    return res.json({ ok: true });
  } catch (e) { res.status(400).send(e.message); }
}

app.post('/api/files/delete', deleteFileHandler);
app.post('/api/files/:name/delete', function (req, res) {
  req.body = { paths: [req.params.name] };
  deleteFileHandler(req, res);
});
app.delete('/api/files/:name', function (req, res) {
  req.body = { paths: [req.params.name] };
  deleteFileHandler(req, res);
});

app.get('/api/stats', function (req, res) {
  var id = String(req.query.app || '');
  var entry = running.get(id);
  var saved = getApps().find(function (a) { return a.id === id; });
  var dir = entry ? entry.cwd : (saved && saved.cwd && fs.existsSync(saved.cwd) ? saved.cwd : FILES_ROOT);
  var use = appUsage(id);
  var net = netUsage();
  res.json({
    running: !!entry,
    host: process.env.PUBLIC_HOST || '',
    port: saved ? saved.port || 0 : 0,
    uptime: entry ? Math.floor((Date.now() - entry.startedAt) / 1000) : 0,
    cpu: use.cpu,
    memory: use.memory,
    disk: diskUsage(dir),
    memoryLimit: saved ? (saved.memoryLimit || 0) * 1048576 : 0,
    diskLimit: saved ? (saved.diskLimit || 0) * 1048576 : 0,
    netIn: net.netIn,
    netOut: net.netOut
  });
});

app.get('/api/logs', function (req, res) {
  var appId = req.query.app;
  var file = appId
    ? path.join(LOG_DIR, String(appId).replace(/[^a-zA-Z0-9_.-]/g, '_') + '.log')
    : PANEL_LOG;
  if (!fs.existsSync(file) && appId) file = PANEL_LOG;
  res.type('text/plain').send(tail(file, 2000));
});

/* ---- Startup Command API ---- */

function cleanName(v, def) {
  v = String(v === undefined ? '' : v).trim();
  return /^[\w][\w.\-\/]{0,120}$/.test(v) && v.indexOf('..') === -1 ? v : def;
}

function cleanText(v, re, max, def) {
  v = String(v === undefined ? '' : v).trim();
  return v.length <= max && re.test(v) ? v : def;
}

app.post('/api/startup', function (req, res) {
  try {
    var b = req.body || {};
    var appId = String(b.appId || '');
    var owner = !!currentUser.admin;
    if (!appId) {
      if (!owner) return res.status(403).send('Not allowed');
      var gs = getSettings();
      gs.defaultStartup = String(b.startupCommand || '');
      saveSettings(gs);
      return res.redirect('/startup?saved=1');
    }
    var apps = getApps();
    var t = apps.find(function (a) { return a.id === appId; });
    if (!t) return res.redirect('/startup');
    var level = owner ? 'full' : accessOf(t);
    if (level !== 'full' && level !== 'user') return res.status(403).send('Not allowed');

    // everybody who can open this page may change the main file
    if (b.mainFile !== undefined) t.mainFile = cleanName(b.mainFile, t.mainFile || (py.isPython(t) ? py.mainFile : 'index.js'));

    // admins (on their own servers) and the owner may change the other variables
    if (level === 'full') {
      var pk = /^[\w.\-<>=!~,\[\]@:\/+ ]*$/;
      if (b.nodeArgs !== undefined) t.nodeArgs = cleanText(b.nodeArgs, /^[\w .\-=:,\/@]*$/, 200, t.nodeArgs || '');
      if (b.nodePackages !== undefined) t.nodePackages = cleanText(b.nodePackages, pk, 300, t.nodePackages || '');
      if (b.unNodePackages !== undefined) t.unNodePackages = cleanText(b.unNodePackages, pk, 300, t.unNodePackages || '');
      if (b.requirementsFile !== undefined) t.requirementsFile = cleanName(b.requirementsFile, t.requirementsFile || 'requirements.txt');
      if (b.gitRepo !== undefined) t.gitRepo = cleanText(b.gitRepo, /^(https?:\/\/[^\s'"\x60$;&|<>]+)?$/, 300, t.gitRepo || '');
      if (b.gitBranch !== undefined) t.gitBranch = cleanText(b.gitBranch, /^[\w.\-\/]*$/, 100, t.gitBranch || '');
      if (b.gitUser !== undefined) t.gitUser = cleanText(b.gitUser, /^[\w.\-@]*$/, 100, t.gitUser || '');
      if (b.gitToken !== undefined) t.gitToken = cleanText(b.gitToken, /^[\w.\-=]*$/, 200, t.gitToken || '');
      if (b.varsForm) {
        t.userUploaded = !!b.userUploaded;
        t.autoUpdate = !!b.autoUpdate;
      }
    }

    // the egg and the startup command belong to the owner
    if (owner) {
      var oldType = t.type === 'python' ? 'python' : 'node';
      var newType = b.type === 'python' || b.type === 'node' ? b.type : oldType;
      if (newType !== oldType) {
        var oldMain = oldType === 'python' ? py.mainFile : 'index.js';
        t.type = newType;
        t.customCommand = false;
        if (!b.mainFile || t.mainFile === oldMain) t.mainFile = newType === 'python' ? py.mainFile : 'index.js';
        t.command = t.startupCommand = newType === 'python' ? py.startup : (getSettings().defaultStartup || DEFAULT_STARTUP_COMMAND);
      } else if (b.startupCommand !== undefined) {
        var cmd = String(b.startupCommand);
        if (newType === 'python') {
          var same = cmd.trim() === py.startup.trim() || py.isEggCommand(cmd);
          t.customCommand = !same && !!cmd.trim();
          t.command = t.startupCommand = t.customCommand ? cmd : py.startup;
        } else {
          t.command = t.startupCommand = cmd;
        }
      }
    }
    setApps(apps);
    return res.redirect('/startup?app=' + encodeURIComponent(appId) + '&saved=1');
  } catch (e) {
    res.status(400).send(e.message);
  }
});

/* ---- Apps API ---- */

app.get('/api/apps', function (_req, res) {
  res.json(getApps().map(function (a) {
    var r = running.get(a.id);
    return Object.assign({}, a, { running: !!r, pid: r && r.child ? r.child.pid : null });
  }));
});

app.post('/api/apps', function (req, res) {
  var body = req.body || {};
  if (body.type === 'python' && py.needsEggCommand(body.command)) body.command = py.startup;
  if (!body.command) return res.status(400).send('command is required');
  var isOwner = currentUser.admin;
  var asked = String(body.owner || '').trim().toLowerCase();
  var owner = isOwner ? asked : (asked || currentUser.name);
  var ownerOk = !owner || (!isOwner && owner === currentUser.name) ||
    getUsers().some(function (u) { return u.email === owner && u.role !== 'admin' && (isOwner || u.createdBy === currentUser.name); });
  if (!ownerOk) {
    return res.redirect('/users?msg=' + encodeURIComponent('Create user ' + owner + ' first, then create the server'));
  }
  var type = body.type === 'python' ? 'python' : 'node';
  if (type === 'python' && py.needsEggCommand(body.command)) body.command = py.startup;
  var created = createApp({
    name: body.name || 'unnamed',
    command: body.command,
    startupCommand: body.command,
    cwd: isOwner ? (body.cwd || FILES_ROOT) : FILES_ROOT,
    mainFile: body.mainFile || (type === 'python' ? py.mainFile : 'index.js'),
    nodeArgs: body.nodeArgs || '',
    nodePackages: body.nodePackages || '',
    unNodePackages: body.unNodePackages || '',
    autoStart: body.autoStart
  });
  var apps = getApps();
  var saved = apps.find(function (a) { return a.id === created.id; });
  saved.owner = owner;
  saved.type = type;
  if (!isOwner) saved.createdBy = currentUser.name;
  saved.memoryLimit = isOwner ? Math.max(0, parseInt(body.memoryLimit, 10) || 0) : 0;
  saved.diskLimit = isOwner ? Math.max(0, parseInt(body.diskLimit, 10) || 0) : 0;
  if (saved.cwd === FILES_ROOT || !isOwner) {
    saved.cwd = path.join(FILES_ROOT, 'servers', saved.id);
    fs.mkdirSync(saved.cwd, { recursive: true });
  }
  setApps(apps);
  if (created.autoStart) {
    try { startApp(created.id); } catch (e) { log('Auto-start failed', e.message); }
  }
  return res.redirect('/');
});

app.post('/api/apps/:id/start', function (req, res) {
  try { startApp(req.params.id); return res.redirect(req.headers.referer || '/'); }
  catch (e) { return res.status(400).send(e.message); }
});

app.post('/api/apps/:id/stop', function (req, res) {
  stopApp(req.params.id);
  return res.redirect(req.headers.referer || '/');
});

app.post('/api/apps/:id/restart', function (req, res) {
  try {
    stopApp(req.params.id);
    setTimeout(function () {
      try { startApp(req.params.id); } catch (e) { log('Restart failed', e.message); }
    }, 1500);
    return res.redirect(req.headers.referer || '/');
  } catch (e) {
    return res.status(400).send(e.message);
  }
});

app.post('/api/apps/:id/input', function (req, res) {
  var entry = running.get(req.params.id);
  if (!entry || !entry.child || !entry.child.stdin) {
    return res.status(400).json({ ok: false, error: 'Server not running' });
  }
  try {
    var line = String(req.body.input || '');
    entry.child.stdin.write(line + '\n');
    fs.appendFile(entry.logFile, '> ' + line + '\n', function () {});
    return res.json({ ok: true });
  } catch (e) {
    return res.status(400).json({ ok: false, error: e.message });
  }
});

app.post('/api/apps/:id/delete', function (req, res) {
  deleteApp(req.params.id);
  return res.redirect('/');
});

app.delete('/api/apps/:id', function (req, res) {
  deleteApp(req.params.id);
  return res.json({ ok: true });
});

app.use(function (error, _req, res, _next) {
  log('HTTP error', error.message);
  res.status(500).send('Internal server error: ' + error.message);
});

function separateServerFolders() {
  var apps = getApps();
  var seen = {};
  var changed = false;
  apps.slice().sort(function (a, b) { return String(a.createdAt || '').localeCompare(String(b.createdAt || '')); }).forEach(function (a) {
    var key = path.resolve(a.cwd || FILES_ROOT);
    if (!seen[key]) { seen[key] = a.id; return; }
    a.cwd = path.join(FILES_ROOT, 'servers', a.id);
    fs.mkdirSync(a.cwd, { recursive: true });
    changed = true;
  });
  if (changed) setApps(apps);
}
separateServerFolders();

var server = app.listen(PORT, '0.0.0.0', function () {
  log(PANEL_NAME + ' v2.0.0 listening on 0.0.0.0:' + PORT);
  for (var i = 0; i < getApps().length; i++) {
    var a = getApps()[i];
    if (a.autoStart && !running.has(a.id)) {
      try { startApp(a.id); } catch (e) { log('Auto-start failed', a.id, e.message); }
    }
  }
});

server.on('error', function (err) {
  log('Server listen error:', err.message);
});

process.on('unhandledRejection', function (r) {
  log('Unhandled rejection', r && r.message ? r.message : String(r));
});
process.on('uncaughtException', function (e) {
  log('Uncaught exception', e.message);
});
