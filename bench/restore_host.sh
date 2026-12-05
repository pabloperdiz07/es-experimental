#!/usr/bin/env bash
# Desfaz o bench/prepare_host.sh a partir do estado guardado em .estado-maquina/:
# governor e perfil de energia da CPU, suspensão automática do GNOME e containers que estavam rodando.
# Pode ser rodado também depois de reiniciar o computador (a suspensão do GNOME não volta sozinha).
set -euo pipefail
cd "$(dirname "$0")/.."

STATE=.estado-maquina
GOVERNORS=(/sys/devices/system/cpu/cpu*/cpufreq/scaling_governor)
GNOME_KEY=(org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type)

if [[ ! -d $STATE ]]; then
  echo "Nada a restaurar: $STATE/ não existe (a máquina não foi preparada ou já foi restaurada)."
  exit 0
fi

if [[ -s $STATE/governor.txt ]]; then
  gov=$(cat "$STATE/governor.txt")
  echo "Voltando o governor da CPU para $gov (o sudo pode pedir sua senha)..."
  echo "$gov" | sudo tee "${GOVERNORS[@]}" > /dev/null
fi
if [[ -s $STATE/power-profile.txt ]] && command -v powerprofilesctl > /dev/null; then
  powerprofilesctl set "$(cat "$STATE/power-profile.txt")"
fi
if [[ -s $STATE/gnome-sleep-ac.txt ]]; then
  gsettings set "${GNOME_KEY[@]}" "$(cat "$STATE/gnome-sleep-ac.txt")"
fi
if [[ -s $STATE/containers.txt ]]; then
  echo "Religando containers: $(paste -sd' ' "$STATE/containers.txt")"
  xargs -r docker start < "$STATE/containers.txt" > /dev/null
fi

rm -rf "$STATE"
echo
echo "Máquina restaurada:"
echo "  governor da CPU:            $(sort -u "${GOVERNORS[@]}" | paste -sd' ')"
echo "  suspensão automática (AC):  $(gsettings get "${GNOME_KEY[@]}" 2>/dev/null || echo '-')"
echo "  containers rodando:         $(docker ps --format '{{.Names}}' | paste -sd' ')"
