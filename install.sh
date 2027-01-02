#!/usr/bin/env bash
set -euo pipefail

BIN_DIR="${HOME:-}/.local/bin"
LAUNCHER="${BIN_DIR}/multichat"
DATA_HOME="${XDG_DATA_HOME:-${HOME:-}/.local/share}"
APP_ROOT="${DATA_HOME}/multichat"
APP_DIR="${APP_ROOT}/app"
APPLICATIONS_DIR="${DATA_HOME}/applications"
DESKTOP_FILE="${APPLICATIONS_DIR}/multichat.desktop"
ICON_THEME_DIR="${DATA_HOME}/icons/hicolor"
ICON_DIR="${ICON_THEME_DIR}/512x512/apps"
ICON_FILE="${ICON_DIR}/multichat.png"
APPIMAGE_URL="${MULTICHAT_APPIMAGE_URL:-https://github.com/colinlevine/multichat/releases/latest/download/multichat-linux-x64.AppImage}"
ICON_URL="${MULTICHAT_ICON_URL:-https://raw.githubusercontent.com/colinlevine/multichat/main/build/icon.png}"

tmp_dir=""
new_dir=""
cleanup() {
  if [ -n "${tmp_dir}" ]; then rm -rf "${tmp_dir}"; fi
  if [ -n "${new_dir}" ]; then rm -rf "${new_dir}"; fi
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Install or upgrade multichat for the current Linux user (no sudo, no fuse2).

Options:
  -u, --uninstall  Remove multichat, its launcher, desktop entry, and icon
  -h, --help       Show this help message and exit
EOF
}

die() { echo "Error: $*" >&2; exit 1; }

shell_quote() {
  local s="$1" sq="'" rep="'\"'\"'"
  printf "'%s'" "${s//${sq}/${rep}}"
}

xdg_exec_quote() {
  local s="$1" out="" i ch
  local reserved='[[:space:]"'\''\><~|&;$*?#()`]'
  s="${s//%/%%}"
  if [[ "${s}" =~ ${reserved} ]]; then
    for ((i = 0; i < ${#s}; i++)); do
      ch="${s:i:1}"
      case "${ch}" in
        \\) out+='\\\\' ;;
        \"|\$|\`) out+="\\\\${ch}" ;;
        *) out+="${ch}" ;;
      esac
    done
    printf '"%s"' "${out}"
  else
    printf '%s' "${s}"
  fi
}

validate_paths() {
  [ -n "${HOME:-}" ] || die "HOME is not set."
  case "${HOME}${DATA_HOME}" in
    *$'\n'*|*$'\r'*) die "HOME and XDG_DATA_HOME must not contain newlines." ;;
  esac
}

download_file() {
  local url="$1" dest="$2"
  case "${url}" in
    https://*) curl --proto '=https' --tlsv1.2 -fsSL "${url}" -o "${dest}" ;;
    file://*) curl --proto '=file' -fsSL "${url}" -o "${dest}" ;;
    *) die "refusing insecure download URL '${url}' (only https:// is allowed)." ;;
  esac
}

refresh_caches() {
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${APPLICATIONS_DIR}" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${ICON_THEME_DIR}" >/dev/null 2>&1 || true
  fi
}

uninstall_app() {
  validate_paths
  rm -f "${LAUNCHER}" "${DESKTOP_FILE}" "${ICON_FILE}"
  rm -rf "${APP_ROOT}"
  refresh_caches
  echo "multichat has been uninstalled."
}

check_environment() {
  local os_name="${MULTICHAT_OS:-$(uname -s)}"
  local arch_name="${MULTICHAT_ARCH:-$(uname -m)}"
  local uid="${MULTICHAT_EUID:-${EUID:-$(id -u)}}"

  validate_paths
  if [ "${uid}" -eq 0 ] && [ "${MULTICHAT_ALLOW_ROOT:-0}" != "1" ]; then
    die "do not run as root/sudo; this installer installs per-user under ~/.local."
  fi
  [ "${os_name}" = "Linux" ] || die "unsupported OS '${os_name}'. This installer only supports Linux x86_64."
  case "${arch_name}" in
    x86_64|amd64) ;;
    *) die "unsupported architecture '${arch_name}'. This installer only supports x86_64 (amd64)." ;;
  esac
  command -v curl >/dev/null 2>&1 || die "'curl' is required to install multichat."
}

install_icon() {
  local candidate
  mkdir -p "${ICON_DIR}"
  for candidate in \
    "${APP_DIR}/multichat.png" \
    "${APP_DIR}/usr/share/icons/hicolor/512x512/apps/multichat.png" \
    "${APP_DIR}/usr/share/icons/hicolor/0x0/apps/multichat.png" \
    "${APP_DIR}/build/icon.png"; do
    if [ -f "${candidate}" ]; then
      cp -L "${candidate}" "${ICON_FILE}"
      return 0
    fi
  done
  download_file "${ICON_URL}" "${ICON_FILE}"
}

install_app() {
  local extracted entry_name old_dir quoted_entry quoted_launcher
  check_environment

  tmp_dir="$(mktemp -d)"
  echo "Downloading multichat..."
  download_file "${APPIMAGE_URL}" "${tmp_dir}/multichat.AppImage"
  chmod +x "${tmp_dir}/multichat.AppImage"

  echo "Extracting AppImage..."
  (cd "${tmp_dir}" && ./multichat.AppImage --appimage-extract >/dev/null)

  extracted="${tmp_dir}/squashfs-root"
  [ -d "${extracted}" ] || die "AppImage extraction did not produce squashfs-root."
  if [ -x "${extracted}/AppRun" ]; then
    entry_name="AppRun"
  elif [ -x "${extracted}/multichat" ]; then
    entry_name="multichat"
  else
    die "extracted AppImage is missing an executable AppRun or multichat entrypoint."
  fi

  mkdir -p "${APP_ROOT}" "${BIN_DIR}" "${APPLICATIONS_DIR}"
  new_dir="${APP_ROOT}/app.new.$$"
  old_dir="${APP_ROOT}/app.old.$$"
  rm -rf "${new_dir}" "${old_dir}"
  cp -a "${extracted}" "${new_dir}"

  if [ -e "${APP_DIR}" ]; then mv "${APP_DIR}" "${old_dir}"; fi
  if ! mv "${new_dir}" "${APP_DIR}"; then
    if [ -e "${old_dir}" ] && [ ! -e "${APP_DIR}" ]; then mv "${old_dir}" "${APP_DIR}" || true; fi
    die "failed to activate extracted multichat directory."
  fi
  new_dir=""
  rm -rf "${old_dir}"

  install_icon

  quoted_entry="$(shell_quote "${APP_DIR}/${entry_name}")"
  cat > "${LAUNCHER}.tmp.$$" <<EOF
#!/usr/bin/env bash
exec ${quoted_entry} "\$@"
EOF
  chmod 0755 "${LAUNCHER}.tmp.$$"
  mv "${LAUNCHER}.tmp.$$" "${LAUNCHER}"

  quoted_launcher="$(xdg_exec_quote "${LAUNCHER}")"
  cat > "${DESKTOP_FILE}.tmp.$$" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=multichat
GenericName=Multi-Platform Stream Chat
Comment=Real-time multi-stream chat viewer for Twitch, YouTube, and X
Exec=${quoted_launcher} %U
Icon=multichat
Terminal=false
Categories=Network;Chat;
Keywords=twitch;youtube;x;chat;stream;obs;
StartupWMClass=multichat
StartupNotify=true
EOF
  mv "${DESKTOP_FILE}.tmp.$$" "${DESKTOP_FILE}"

  refresh_caches
  echo "Installed multichat to ${APP_DIR}."
  case ":${PATH:-}:" in
    *":${BIN_DIR}:"*) ;;
    *) echo "Note: ${BIN_DIR} is not in PATH (desktop app launcher works immediately); add: export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
}

mode="install"
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    -u|--uninstall) mode="uninstall" ;;
    *) echo "Error: unknown option '$1'" >&2; usage >&2; exit 1 ;;
  esac
  shift
done

if [ "${mode}" = "uninstall" ]; then uninstall_app; else install_app; fi
