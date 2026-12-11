#!/bin/bash
# Double-click this file in Finder to start the IPO Management app.
cd "$(dirname "$0")"
# Make the tools installed by the Node.js and Docker installers visible.
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
if ! docker info >/dev/null 2>&1 && [ -d /Applications/Docker.app ]; then
  echo "Starting Docker Desktop…"
  open -a Docker
  for i in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
fi
bash ./start-mac.sh "$@"
echo
read -n 1 -s -r -p "Press any key to close this window."
