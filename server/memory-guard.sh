#!/bin/bash
set -euo pipefail
# Stop the API when the host has less than 180 MiB of available memory.
available=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
if (( available < 184320 )) && systemctl is-active --quiet meow-api; then
    logger -t meow-memory-guard 'Available RAM below 180 MiB; stopping meow-api. Manual restart required.'
    systemctl stop meow-api
fi
