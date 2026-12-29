#!/usr/bin/env bash
# Decides which apps the Installers workflow builds. Reads changed file paths, one per
# line, and prints a JSON list of app folders. With "all", prints every app.
#
#   apps/<app>/src-tauri/**  that app
#   crates/**, Cargo.toml    every app, because they all compile it
#   Cargo.lock               every app, but only when nothing above changed: a new or
#                            edited app changes it too, and that app is built anyway
#   this workflow            the hub, as a trial run, when nothing above changed
set -euo pipefail

every=()
for config in apps/*/src-tauri/tauri.conf.json; do
  app=${config#apps/}
  every+=("${app%%/*}")
done

print_list() {
  local list
  list=$(printf '"%s",' "$@")
  echo "[${list%,}]"
}

if [[ ${1:-} == all ]]; then
  print_list "${every[@]}"
  exit
fi

shared=false lock=false workflow=false
touched=" "
while IFS= read -r path; do
  case $path in
    apps/*/src-tauri/*)
      app=${path#apps/}
      touched+="${app%%/*} "
      ;;
    crates/* | Cargo.toml) shared=true ;;
    Cargo.lock) lock=true ;;
    .github/*) workflow=true ;;
  esac
done

picked=()
for app in "${every[@]}"; do
  if $shared || [[ $touched == *" $app "* ]]; then picked+=("$app"); fi
done

if ((${#picked[@]} == 0)); then
  if $lock; then
    picked=("${every[@]}")
  elif $workflow; then
    picked=(hub)
  fi
fi

if ((${#picked[@]})); then print_list "${picked[@]}"; else echo "[]"; fi
