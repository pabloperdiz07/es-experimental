#!/usr/bin/env bash
# Prepara o host para as medições e guarda o estado anterior em .estado-maquina/, que o restore_host.sh usa
# para desfazer tudo. Nada aqui apaga dados:
#   - outros containers são só parados (docker stop); volumes e dados ficam intactos;
#   - o governor da CPU volta sozinho ao padrão se o computador for reiniciado;
#   - a suspensão automática do GNOME é desligada e religada pelo restore_host.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

STATE=.estado-maquina
GOVERNORS=(/sys/devices/system/cpu/cpu*/cpufreq/scaling_governor)
GNOME_KEY=(org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type)

if [[ -d $STATE ]]; then
  echo "A máquina já está preparada ($STATE/ existe). Para recomeçar, rode antes: bench/restore_host.sh"
  exit 1
fi

ac=$(cat /sys/class/power_supply/{AC,ADP}*/online 2>/dev/null | head -1 || true)
if [[ $ac != 1 ]]; then
  echo "O notebook não está na tomada. Ligue o carregador e rode de novo."
  exit 1
fi

mkdir -p "$STATE"

# 1. Outros containers (os do experimento, shop-*, são gerenciados pelo runner).
docker ps --format '{{.Names}}' | grep -vE '^shop-(monolith|micro)' > "$STATE/containers.txt" || true
if [[ -s $STATE/containers.txt ]]; then
  echo "Parando outros containers (dados preservados): $(paste -sd' ' "$STATE/containers.txt")"
  xargs -r docker stop -t 60 < "$STATE/containers.txt" > /dev/null
fi

# 2. Suspensão automática do GNOME na tomada (o padrão suspende após 15 min sem uso).
if command -v gsettings > /dev/null && gsettings get "${GNOME_KEY[@]}" > /dev/null 2>&1; then
  gsettings get "${GNOME_KEY[@]}" > "$STATE/gnome-sleep-ac.txt"
  gsettings set "${GNOME_KEY[@]}" 'nothing'
fi

# 3. Governor da CPU: frequência fixa no máximo, para a CPU por requisição não variar com a carga.
cat "${GOVERNORS[0]}" > "$STATE/governor.txt"
if command -v powerprofilesctl > /dev/null; then powerprofilesctl get > "$STATE/power-profile.txt" || true; fi
echo "Trocando o governor da CPU para performance (o sudo vai pedir sua senha)..."
echo performance | sudo tee "${GOVERNORS[@]}" > /dev/null

others=$(docker ps --format '{{.Names}}' | grep -cvE '^shop-(monolith|micro)' || true)
echo
echo "Máquina preparada:"
echo "  governor da CPU:            $(sort -u "${GOVERNORS[@]}" | paste -sd' ')"
echo "  suspensão automática (AC):  $(gsettings get "${GNOME_KEY[@]}" 2>/dev/null || echo '-')"
echo "  outros containers rodando:  $others"
echo "  na tomada:                  sim"
echo
echo "Para desfazer: bench/restore_host.sh"
