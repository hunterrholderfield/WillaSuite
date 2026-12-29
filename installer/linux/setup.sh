#!/bin/sh
# Installs the WillaSuite hub and the apps you choose. The packages follow the script.
set -eu

version="{{version}}"
# id|name|what it does
apps="{{apps}}"
intro="The WillaSuite hub is always installed. Which apps do you want with it?"

usage() {
  cat <<END
WillaSuite $version installer

  sh $0                          choose apps from a list
  sh $0 --all                    install the hub and every app
  sh $0 --apps willashop,willacut
                                 install the hub and these apps

Apps:
$(echo "$apps" | awk -F'|' '{ printf "  %-14s %s\n", $1, $3 }')
END
}

fail() {
  echo "$1" >&2
  if [ "${window:-}" ]; then zenity --error --title=WillaSuite --text="$1" 2>/dev/null || true; fi
  exit 1
}

ids=$(echo "$apps" | cut -d'|' -f1)
mode=ask
picked=""
while [ $# -gt 0 ]; do
  case $1 in
    --all) mode=given picked=$ids ;;
    --apps)
      [ $# -gt 1 ] || { usage >&2; exit 2; }
      mode=given picked=$(echo "$2" | tr ',' '\n')
      shift
      ;;
    -h | --help) usage; exit ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done
for id in $picked; do
  echo "$ids" | grep -qx -- "$id" || fail "There is no app called $id. Run with --help for the list."
done

[ "$(uname -m)" = x86_64 ] || fail "WillaSuite needs an x86-64 computer."
if command -v apt-get >/dev/null; then
  kind=deb
elif command -v dnf >/dev/null || command -v zypper >/dev/null; then
  kind=rpm
else
  fail "This installer works with apt, dnf and zypper. On this system, use the AppImage files from the download page instead."
fi

window=""
if [ $mode = ask ]; then
  # Each app becomes three arguments for the list: a tick or an id, a name, what it does.
  set --
  if { [ "${DISPLAY:-}" ] || [ "${WAYLAND_DISPLAY:-}" ]; } && command -v zenity >/dev/null; then
    window=yes
    while IFS='|' read -r id name about; do
      set -- "$@" TRUE "$id" "$name" "$about"
    done <<END
$apps
END
    picked=$(zenity --list --checklist --title="Install WillaSuite" --text="$intro" \
      --width=760 --height=500 --ok-label=Install --separator="
" --column="" --column=id --column=App --column="What it does" \
      --hide-column=2 --print-column=2 "$@" 2>/dev/null) || exit 1
  elif [ -t 0 ] && command -v whiptail >/dev/null; then
    while IFS='|' read -r id name about; do
      set -- "$@" "$name" "$about" ON
    done <<END
$apps
END
    names=$(whiptail --title "Install WillaSuite" --separate-output --ok-button Install \
      --checklist "$intro
Space ticks or unticks an app. Enter installs." 18 100 8 "$@" 3>&1 1>&2 2>&3) || exit 1
    picked=$(echo "$names" | tr '[:upper:]' '[:lower:]')
  elif [ -t 0 ]; then
    echo "$intro"
    while IFS='|' read -r id name about <&3; do
      printf '\n%s: %s\nInstall %s? [Y/n] ' "$name" "$about" "$name"
      read -r answer
      case $answer in [nN]*) ;; *) picked="$picked $id" ;; esac
    done 3<<END
$apps
END
  else
    usage >&2
    exit 2
  fi
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' INT TERM
start=$(awk '/^__PACKAGES__$/ { print NR + 1; exit }' "$0")
tail -n +"$start" "$0" | tar -x -C "$work"
# apt reads the packages as another user.
chmod 755 "$work"

set -- "$work/hub.$kind"
for id in $picked; do set -- "$@" "$work/$id.$kind"; done

if [ "$(id -u)" = 0 ]; then
  root=""
elif [ -t 0 ] && command -v sudo >/dev/null; then
  root=sudo
else
  root=pkexec
fi
if [ $kind = deb ]; then
  # With an old package list, what the apps need can no longer be downloaded. Both steps are
  # one command, so that the password is asked for once.
  $root sh -c 'apt-get update; exec apt-get install -y --reinstall --allow-downgrades "$@"' \
    sh "$@" || fail "The packages could not be installed."
elif command -v dnf >/dev/null; then
  $root dnf install -y "$@" || fail "The packages could not be installed."
else
  $root zypper --non-interactive install --allow-unsigned-rpm "$@" || fail "The packages could not be installed."
fi

echo "Done. Open WillaSuite from your app menu."
if [ "$window" ]; then
  zenity --info --title=WillaSuite --text="Done. Open WillaSuite from your app menu." 2>/dev/null || true
fi
exit 0
__PACKAGES__
