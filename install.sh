#!/usr/bin/env bash
# =============================================================================
#  Tanvir Panel - direct VPS installer (like the Pterodactyl installer)
#
#  1) Upload these files to your GitHub repo:
#       install.sh
#       panel/index.js  panel/package.json  panel/lib/py.js  panel/logo/logo.jpg (logo is optional)
#  2) Put your repo address in REPO_RAW below (or pass TANVIR_RAW=...), then on the VPS run as root:
#       bash <(curl -fsSL https://raw.githubusercontent.com/YOUR_USER/YOUR_REPO/main/install.sh)
#
#  Run it with no argument for the menu, or:  install.sh install | update | status | restart | uninstall
# =============================================================================
set -u

REPO_RAW="${TANVIR_RAW:-https://raw.githubusercontent.com/tanvircocff-commits/Tanvir-panel/main}"
APP_DIR="${TANVIR_DIR:-/opt/tanvir-panel}"
APP_USER="tanvir"
UNIT_DIR="${UNIT_DIR:-/etc/systemd/system}"
CMD="${1:-menu}"

c_red=$'\e[31m'; c_grn=$'\e[32m'; c_ylw=$'\e[33m'; c_cyn=$'\e[36m'; c_bld=$'\e[1m'; c_off=$'\e[0m'
say()  { printf '%s\n' "${c_cyn}»${c_off} $*"; }
ok()   { printf '%s\n' "${c_grn}✔${c_off} $*"; }
warn() { printf '%s\n' "${c_ylw}!${c_off} $*"; }
die()  { printf '%s\n' "${c_red}✘ $*${c_off}" >&2; exit 1; }

if [ -t 0 ]; then TTY=/dev/stdin
elif (exec < /dev/tty) 2>/dev/null; then TTY=/dev/tty
else TTY=/dev/stdin; fi
ask() { # ask "question" "default" -> sets REPLY
  local q="$1" d="${2:-}" a=""
  if [ -n "$d" ]; then printf '%s [%s]: ' "$q" "$d" >&2; else printf '%s: ' "$q" >&2; fi
  read -r a < "$TTY" || a=""
  REPLY="${a:-$d}"
}

need_root() { [ "$(id -u)" = "0" ] || die "Run this as root (sudo -i), like the Pterodactyl installer."; }
have() { command -v "$1" >/dev/null 2>&1; }
rand_pass() { head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 14; }

public_ip() {
  local ip=""
  ip="$(curl -fsS -m 6 https://api.ipify.org 2>/dev/null || true)"
  [ -n "$ip" ] || ip="$(curl -fsS -m 6 https://ifconfig.me 2>/dev/null || true)"
  [ -n "$ip" ] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  printf '%s' "$ip"
}

listening_ports() { cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk 'NR>1 && $4=="0A" {n=split($2,a,":"); print a[n]}' | while read -r h; do printf '%d\n' "0x$h"; done; }
port_busy() { listening_ports | grep -qx "$1"; }
free_port() { local p="$1"; while port_busy "$p"; do p=$((p + 1)); done; printf '%s' "$p"; }

arch_name() {
  case "$(uname -m)" in
    x86_64) printf 'amd64' ;;
    aarch64|arm64) printf 'arm64' ;;
    *) die "This CPU type ($(uname -m)) is not supported." ;;
  esac
}

install_deps() {
  [ "${SKIP_DEPS:-0}" = "1" ] && return 0
  say "Installing packages (curl, python3, git)..."
  if have apt-get; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y >/dev/null 2>&1
    apt-get install -y curl ca-certificates openssl git python3 python3-venv python3-pip >/dev/null 2>&1 || warn "Some packages could not be installed."
  elif have dnf; then
    dnf install -y curl ca-certificates openssl git python3 python3-pip >/dev/null 2>&1 || warn "Some packages could not be installed."
  elif have yum; then
    yum install -y curl ca-certificates openssl git python3 python3-pip >/dev/null 2>&1 || warn "Some packages could not be installed."
  fi
  if ! have node || ! node -e 'process.exit(parseInt(process.versions.node)>=18?0:1)' 2>/dev/null; then
    say "Installing Node.js 22..."
    if have apt-get; then
      curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
      apt-get install -y nodejs >/dev/null 2>&1
    elif have dnf; then
      curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
      dnf install -y nodejs >/dev/null 2>&1
    elif have yum; then
      curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
      yum install -y nodejs >/dev/null 2>&1
    fi
  fi
  have node || die "Node.js could not be installed."
  node -e 'process.exit(parseInt(process.versions.node)>=18?0:1)' || die "Node.js 18 or newer is required (found $(node -v))."
  ok "Node.js $(node -v)"
}

download_files() {
  say "Downloading Tanvir Panel from $REPO_RAW ..."
  mkdir -p "$APP_DIR/lib" "$APP_DIR/logo"
  local f
  for f in index.js package.json lib/py.js; do
    curl -fsSL "$REPO_RAW/panel/$f" -o "$APP_DIR/$f.part" || die "Could not download panel/$f. Check REPO_RAW ($REPO_RAW) and that the file is in your repo."
    [ -s "$APP_DIR/$f.part" ] || die "panel/$f is empty."
    mv -f "$APP_DIR/$f.part" "$APP_DIR/$f"
  done
  if curl -fsSL "$REPO_RAW/panel/logo/logo.jpg" -o "$APP_DIR/logo/logo.jpg.part" 2>/dev/null && [ -s "$APP_DIR/logo/logo.jpg.part" ]; then
    mv -f "$APP_DIR/logo/logo.jpg.part" "$APP_DIR/logo/logo.jpg"
  else
    rm -f "$APP_DIR/logo/logo.jpg.part"
  fi
  ok "Panel files downloaded"
}

run_as_app() { # run a command as the panel user
  if [ "${SKIP_USER:-0}" = "1" ]; then bash -c "$1"; else su -s /bin/bash "$APP_USER" -c "$1"; fi
}

npm_install() {
  [ "${SKIP_NPM:-0}" = "1" ] && return 0
  say "Installing panel packages (npm)..."
  run_as_app "cd '$APP_DIR' && HOME='$APP_DIR' npm install --omit=dev --no-audit --no-fund" >/dev/null 2>&1 || die "npm install failed. Run it by hand: cd $APP_DIR && npm install"
  ok "Packages installed"
}

make_user() {
  [ "${SKIP_USER:-0}" = "1" ] && return 0
  id "$APP_USER" >/dev/null 2>&1 || useradd -r -m -d "$APP_DIR" -s /usr/sbin/nologin "$APP_USER" 2>/dev/null || useradd -r -d "$APP_DIR" -s /bin/false "$APP_USER"
}

fix_owner() { [ "${SKIP_USER:-0}" = "1" ] || chown -R "$APP_USER":"$APP_USER" "$APP_DIR"; }

open_firewall() { # open_firewall PORT... (single ports or a:b ranges)
  local p
  for p in "$@"; do
    if have ufw && ufw status 2>/dev/null | grep -qi "Status: active"; then ufw allow "$p/tcp" >/dev/null 2>&1; fi
    if have firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --permanent --add-port="${p/:/-}/tcp" >/dev/null 2>&1; fi
    if have iptables; then
      iptables -C INPUT -p tcp --dport "$p" -j ACCEPT >/dev/null 2>&1 || iptables -I INPUT -p tcp --dport "$p" -j ACCEPT >/dev/null 2>&1
    fi
  done
  if have firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --reload >/dev/null 2>&1; fi
}

write_env() { # PORT USER PASS NAME HOST
  local envfile="$APP_DIR/panel.env"
  {
    printf 'PORT=%s\n' "$1"
    printf 'ADMIN_USER="%s"\n' "$2"
    printf 'ADMIN_PASS="%s"\n' "$3"
    printf 'PANEL_NAME="%s"\n' "$4"
    printf 'PUBLIC_HOST="%s"\n' "$5"
  } > "$envfile"
  chmod 600 "$envfile"
  [ "${SKIP_USER:-0}" = "1" ] || chown "$APP_USER":"$APP_USER" "$envfile"
}

write_unit() { # name description exec [extra service lines...]
  local name="$1" desc="$2" exec="$3"; shift 3
  {
    printf '[Unit]\nDescription=%s\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\n' "$desc"
    local l; for l in "$@"; do printf '%s\n' "$l"; done
    printf 'ExecStart=%s\nRestart=always\nRestartSec=3\n\n[Install]\nWantedBy=multi-user.target\n' "$exec"
  } > "$UNIT_DIR/$name.service"
}

svc() { [ "${SKIP_SYSTEMD:-0}" = "1" ] && return 0; systemctl "$@"; }

start_panel() {
  local node_bin; node_bin="$(command -v node)"
  write_unit tanvir-panel "Tanvir Panel" "$node_bin $APP_DIR/index.js" \
    "User=$APP_USER" "WorkingDirectory=$APP_DIR" "EnvironmentFile=$APP_DIR/panel.env" \
    "Environment=HOME=$APP_DIR" "Environment=NODE_ENV=production" "KillMode=process"
  svc daemon-reload
  svc enable tanvir-panel >/dev/null 2>&1
  svc restart tanvir-panel
}

wait_health() { # PORT
  local i
  for i in $(seq 1 30); do
    if [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$1/health" 2>/dev/null)" = "200" ]; then return 0; fi
    sleep 1
  done
  return 1
}

host_domain() { # DOMAIN PORT
  local domain="$1" port="$2" a; a="$(arch_name)"
  local p
  for p in 80 443; do
    if port_busy "$p"; then die "Port $p is already used by another program (nginx/apache?). Stop it, or pick IP HOST / FREE DOMAIN HOST."; fi
  done
  if [ ! -x /usr/local/bin/caddy ]; then
    say "Downloading Caddy (automatic HTTPS)..."
    curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=$a" -o /usr/local/bin/caddy.part || die "Could not download Caddy."
    chmod +x /usr/local/bin/caddy.part && mv -f /usr/local/bin/caddy.part /usr/local/bin/caddy
  fi
  mkdir -p /var/lib/tanvir-caddy
  write_unit tanvir-caddy "Tanvir Panel HTTPS (Caddy)" "/usr/local/bin/caddy reverse-proxy --from $domain --to 127.0.0.1:$port" \
    "Environment=HOME=/var/lib/tanvir-caddy"
  svc daemon-reload
  svc enable tanvir-caddy >/dev/null 2>&1
  svc restart tanvir-caddy
  open_firewall 80 443
  local dns; dns="$(getent ahostsv4 "$domain" 2>/dev/null | awk '{print $1}' | head -n1)"
  if [ -z "$dns" ]; then warn "The domain does not resolve yet. Add an A record pointing to this server; HTTPS starts right after."
  elif [ "$dns" != "$(public_ip)" ]; then warn "The domain points to $dns, not to this server ($(public_ip)). Fix the A record; HTTPS starts right after."; fi
}

host_free() { # PORT
  local port="$1" a; a="$(arch_name)"
  if [ ! -x /usr/local/bin/cloudflared ]; then
    say "Downloading cloudflared (free trycloudflare.com link)..."
    curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$a" -o /usr/local/bin/cloudflared.part || die "Could not download cloudflared."
    chmod +x /usr/local/bin/cloudflared.part && mv -f /usr/local/bin/cloudflared.part /usr/local/bin/cloudflared
  fi
  write_unit tanvir-tunnel "Tanvir Panel free tunnel" "/usr/local/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$port" \
    "Environment=HOME=/var/lib/tanvir-caddy"
  mkdir -p /var/lib/tanvir-caddy
  svc daemon-reload
  svc enable tanvir-tunnel >/dev/null 2>&1
  svc restart tanvir-tunnel
  FREE_URL=""
  local i
  for i in $(seq 1 45); do
    FREE_URL="$(journalctl -u tanvir-tunnel -n 80 --no-pager 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n1)"
    [ -n "$FREE_URL" ] && break
    sleep 1
  done
}

banner() {
  local c1=$'\e[38;5;51m' c2=$'\e[38;5;45m' c3=$'\e[38;5;213m' c4=$'\e[38;5;226m' c5=$'\e[38;5;46m' b=$'\e[1m' o=$'\e[0m'
  printf '\n'
  printf '%s\n' "  ${c1}${b}══════════════════════════════════════════${o}"
  printf '%s\n' "   ${c4}${b}WEᒪᑕOᗰE ${c3}Tᴏ ${c2}Tᴀɴᴠɪʀ Pᴀɴᴇʟ${o}"
  printf '%s\n' "   ${c5}Pᴏᴡᴇʀᴇᴅ ʙʏ ${c3}${b}ᗪ-x-ᴛ${o}"
  printf '%s\n' "   ${c4}Bʀᴏᴛʜᴇʀ : ${c1}${b}Jᴀʜɪᴅ${o}"
  printf '%s\n' "  ${c1}${b}══════════════════════════════════════════${o}"
}

show_menu() {
  local y=$'\e[38;5;226m' g=$'\e[38;5;46m' r=$'\e[38;5;203m' c=$'\e[38;5;51m' o=$'\e[0m'
  printf '\n  %sWhat would you like to do?%s\n\n' "$c" "$o" >&2
  printf '   %s[1]%s Install Tanvir Panel\n'   "$g" "$o" >&2
  printf '   %s[2]%s Update Tanvir Panel\n'    "$y" "$o" >&2
  printf '   %s[3]%s Status and login info\n'  "$c" "$o" >&2
  printf '   %s[4]%s Restart the panel\n'      "$y" "$o" >&2
  printf '   %s[5]%s Uninstall Tanvir Panel\n' "$r" "$o" >&2
  printf '   %s[0]%s Exit\n\n'                 "$o" "$o" >&2
  ask "Input 0-5" ""
  case "$REPLY" in
    1) do_install ;;
    2) do_update ;;
    3) do_status ;;
    4) need_root; svc restart tanvir-panel; ok "Restarted." ;;
    5) do_uninstall ;;
    0|"") exit 0 ;;
    *) die "Choose a number from 0 to 5." ;;
  esac
}

do_install() {
  need_root
  case "$REPO_RAW" in *YOUR_USER*) die "Edit REPO_RAW at the top of install.sh (or run: TANVIR_RAW=https://raw.githubusercontent.com/USER/REPO/main bash install.sh).";; esac

  ask "Panel name" "Tanvir Panel"; local pname="$REPLY"
  ask "Login username" "admin"; local puser="$REPLY"
  local ppass=""
  while :; do
    ask "Login password (empty = random)" ""; ppass="$REPLY"
    [ -z "$ppass" ] && { ppass="$(rand_pass)"; break; }
    case "$ppass" in *[\"\'\\\$\ ]*) warn "Use letters, numbers and symbols, but no quotes, spaces, \$ or backslash."; continue;; esac
    [ "${#ppass}" -ge 6 ] && break
    warn "At least 6 characters."
  done
  printf '\n  1) IP HOST          http://YOUR-IP:PORT\n  2) DOMAIN HOST      https://your-domain (automatic HTTPS)\n  3) FREE DOMAIN HOST free trycloudflare.com link\n\n' >&2
  ask "Choose how to host the panel (1/2/3)" "1"; local mode="$REPLY"
  local domain=""
  case "$mode" in
    2) ask "Your domain (A record must point to this server)" ""; domain="$(printf '%s' "$REPLY" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')"
       printf '%s' "$domain" | grep -Eq '^[a-z0-9-]+(\.[a-z0-9-]+)+$' || die "That does not look like a domain." ;;
    1|3) : ;;
    *) die "Choose 1, 2 or 3." ;;
  esac
  ask "Panel port" "$(free_port 3000)"; local port="$REPLY"
  case "$port" in ''|*[!0-9]*) die "Port must be a number." ;; esac

  install_deps
  make_user
  download_files
  fix_owner
  npm_install
  local host; host="${TANVIR_HOST:-$(public_ip)}"
  write_env "$port" "$puser" "$ppass" "$pname" "$host"
  mkdir -p "$APP_DIR/data/files"; fix_owner
  open_firewall "$port" "2000:3000"
  start_panel
  say "Starting the panel..."
  wait_health "$port" || { warn "The panel did not answer on port $port. See: journalctl -u tanvir-panel -n 50"; }

  local url=""
  case "$mode" in
    1) url="http://$host:$port" ;;
    2) host_domain "$domain" "$port"; url="https://$domain" ;;
    3) host_free "$port"; url="${FREE_URL:-"(link not ready yet, run: tanvir-panel status)"}" ;;
  esac

  {
    printf 'Panel:     %s\nUsername:  %s\nPassword:  %s\nLocal:     http://127.0.0.1:%s\nFolder:    %s\n' "$url" "$puser" "$ppass" "$port" "$APP_DIR"
  } > "$APP_DIR/credentials.txt"
  chmod 600 "$APP_DIR/credentials.txt"
  if [ "${SKIP_SYSTEMD:-0}" != "1" ]; then
    curl -fsSL "$REPO_RAW/install.sh" -o /usr/local/bin/tanvir-panel 2>/dev/null && chmod +x /usr/local/bin/tanvir-panel
  fi
  echo
  ok "${c_bld}Tanvir Panel is installed${c_off}"
  cat "$APP_DIR/credentials.txt"
  echo
  [ "$mode" = "1" ] && warn "If the link does not open, allow TCP $port in your VPS provider firewall (security group)."
  [ "$mode" = "3" ] && warn "The free link changes when the tunnel restarts. Run 'tanvir-panel status' to see the current one."
  echo "Servers you create get ports 2000-3000 (open them in the provider firewall too if needed)."
  echo "Commands:  tanvir-panel status | restart | update | uninstall"
}

do_update() {
  need_root
  [ -d "$APP_DIR" ] || die "Tanvir Panel is not installed in $APP_DIR."
  download_files
  fix_owner
  npm_install
  svc restart tanvir-panel
  ok "Updated and restarted (your servers, users and files are kept)."
}

do_status() {
  [ -f "$APP_DIR/credentials.txt" ] || die "Tanvir Panel is not installed in $APP_DIR."
  svc is-active tanvir-panel 2>/dev/null | sed 's/^/panel service: /'
  have systemctl && systemctl is-active tanvir-caddy 2>/dev/null | sed 's/^/https service: /' | grep -v inactive
  local f; f="$(journalctl -u tanvir-tunnel -n 80 --no-pager 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n1)"
  [ -n "$f" ] && echo "free link: $f"
  cat "$APP_DIR/credentials.txt"
}

do_uninstall() {
  need_root
  [ -d "$APP_DIR" ] || die "Tanvir Panel is not installed in $APP_DIR."
  warn "This removes the panel, ALL servers, users and files in $APP_DIR."
  ask "Type DELETE to continue" ""
  [ "$REPLY" = "DELETE" ] || die "Cancelled."
  local s
  for s in tanvir-tunnel tanvir-caddy tanvir-panel; do
    svc disable --now "$s" >/dev/null 2>&1
    rm -f "$UNIT_DIR/$s.service"
  done
  svc daemon-reload
  # stop anything the servers left running inside the panel folder
  local c t
  for c in /proc/[0-9]*/cwd; do
    t="$(readlink "$c" 2>/dev/null)"
    case "$t" in "$APP_DIR"|"$APP_DIR"/*) kill -9 "$(basename "$(dirname "$c")")" 2>/dev/null ;; esac
  done
  rm -rf "$APP_DIR"
  [ "${SKIP_USER:-0}" = "1" ] || userdel "$APP_USER" 2>/dev/null
  ok "Tanvir Panel was removed."
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ] || [ -z "${BASH_SOURCE[0]:-}" ]; then
  banner
  case "$CMD" in
    menu) show_menu ;;
    install) do_install ;;
    update) do_update ;;
    status) do_status ;;
    restart) need_root; svc restart tanvir-panel; ok "Restarted." ;;
    uninstall) do_uninstall ;;
    *) die "Unknown command: $CMD (use install, update, status, restart, uninstall)" ;;
  esac
fi
