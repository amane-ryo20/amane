#!/bin/bash
# Server-side deploy script (run by the forced SSH command on the Raspberry Pi).
# Copy to the server and point the authorized_keys command= at it.
set -euo pipefail

APP_DIR=/home/snakeblanket/amane
PM2_ID=5
APP_NAME=amane
PM2=/usr/bin/pm2

# Non-interactive SSH has a minimal PATH; make bun available for installs and pm2's interpreter.
export PATH="$HOME/.bun/bin:$PATH"

cd "$APP_DIR"

# Prevent two deploys running at once.
exec 9>/tmp/amane-deploy.lock
flock -n 9 || { echo "Another deploy is running" >&2; exit 1; }

before=$(git rev-parse HEAD)
git pull --ff-only
after=$(git rev-parse HEAD)
echo "Deploying $before -> $after"

bun install --frozen-lockfile

# --update-env picks up the new PATH and any env changes from pm2.config.cjs / shell.
"$PM2" restart "$PM2_ID" --update-env

# Register slash commands (tsx src/deploy-commands.ts).
bun run deploy

# Give the process time to crash if it is going to (bad code, missing env, etc.).
sleep 8

"$PM2" list

# Fail the deploy if the app is not online, or restarted itself again after our restart.
status=$("$PM2" jlist | node -e '
  const l = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const a = l.find(p => p.pm_id === Number(process.argv[1]) && p.name === process.argv[2]);
  if (!a) { console.log("missing"); process.exit(0); }
  const up = Date.now() - a.pm2_env.pm_uptime;
  console.log(a.pm2_env.status === "online" && up >= 7000 ? "ok" : a.pm2_env.status + " uptime=" + up + "ms");
' "$PM2_ID" "$APP_NAME")

if [ "$status" != "ok" ]; then
  echo "Deploy FAILED: $APP_NAME is not stable ($status). Recent logs:" >&2
  "$PM2" logs "$PM2_ID" --lines 30 --nostream >&2 || true
  exit 1
fi

echo "Deploy OK: $APP_NAME stable"
