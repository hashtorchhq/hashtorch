#!/usr/bin/env bash
# Deploy the Hashtorch site + API to the VPS (https://hashtorch.com).
#   ./deploy.sh          upload web/, src/ and the public data, restart hashtorch-web
#   ./deploy.sh --setup  first time: node deps, systemd unit, nginx (http); then run ./finish-https.sh
# Nothing secret is uploaded: no keys, no data/private.
set -euo pipefail
IP=203.194.113.116; HOST="${HOST:-root@$IP}"; R=/opt/hashtorch; DOMAIN=hashtorch.com; PORT=5963
cd "$(dirname "$0")"

ssh "$HOST" "mkdir -p $R/web $R/src $R/data $R/engine"
rsync -az --delete --exclude .DS_Store web/ "$HOST:$R/web/"
rsync -az src/server.mjs "$HOST:$R/src/"
rsync -az data/ladder.json data/deploy-mainnet.json "$HOST:$R/data/"

if [ "${1:-}" = "--setup" ]; then
ssh "$HOST" "cat > $R/engine/package.json <<'PKG'
{ \"name\": \"hashtorch-server\", \"private\": true, \"dependencies\": { \"ethers\": \"6.17.0\" } }
PKG
cd $R/engine && npm install --omit=dev --silent --no-audit --no-fund
cat > /etc/systemd/system/hashtorch-web.service <<UNIT
[Unit]
Description=Hashtorch site + API (https://$DOMAIN)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$R
Environment=HOST=127.0.0.1
Environment=PORT=$PORT
ExecStart=/usr/bin/node $R/src/server.mjs
Restart=always
RestartSec=5
DynamicUser=yes
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT
mkdir -p /var/www/hashtorch
cat > /etc/nginx/conf.d/$DOMAIN.conf <<'CONF'
# hashtorch.com: Hashtorch site + API (node on 127.0.0.1:$PORT), http only until the certificate exists
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN www.$DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/hashtorch; }
    location / { proxy_pass http://127.0.0.1:$PORT; proxy_http_version 1.1; proxy_set_header Host \$host; }
}
CONF
systemctl daemon-reload && systemctl enable --now hashtorch-web && nginx -t 2>&1 | tail -1 && systemctl reload nginx"
fi

ssh "$HOST" "systemctl restart hashtorch-web && for i in \$(seq 1 40); do curl -sf -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 1; done; systemctl is-active hashtorch-web && curl -s -o /dev/null -w 'local %{http_code}\n' http://127.0.0.1:$PORT/"
echo "Deployed. https://$DOMAIN"
