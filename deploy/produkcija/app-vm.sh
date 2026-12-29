#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# TraveloApp produkcija — priprema app VM-a (krilo-app-1, krilo-app-2, ...)
#
# Pokretanje kao root, na svakom app VM-u:   bash app-vm.sh
#
# Sto radi:
#   - nadogradnja sustava, sat Europe/Zagreb + NTP
#   - nginx, git, Node 22 LTS, pm2, fail2ban, automatske sigurnosne nadogradnje
#   - SSH: root samo kljucem (VM je dostupan samo s jump hosta), bez lozinki
#   - korisnik `travelo` (pokrece aplikaciju) i mapa /opt/travelo
#   - GitHub deploy kljuc za `travelo` (samo citanje repozitorija) — javni dio
#     se na kraju ispise i dodaje u GitHub: repo -> Settings -> Deploy keys
#   - korisnik `seoptunel` za AKD tunel (bez ljuske) i /etc/hosts za SEOP
#
# Skripta se smije pokrenuti ponovno.
# ---------------------------------------------------------------------------
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Pokrenite kao root."; exit 1; }

echo "== 1/6 Sustav"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get -y -q upgrade
apt-get -y -q install nginx git fail2ban unattended-upgrades ca-certificates curl unzip
# Biblioteke za Chrome (puppeteer, PDF karata i racuna) — nazivi za Ubuntu 24.04.
# Bez njih Chrome ne starta: "error while loading shared libraries: libatk-1.0.so.0".
apt-get -y -q install libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcups2t64 \
  libasound2t64 libgtk-3-0t64 libnss3 libnspr4 libgbm1 libdrm2 libxkbcommon0 libxcomposite1 \
  libxdamage1 libxfixes3 libxrandr2 libpango-1.0-0 libcairo2 libdbus-1-3 fonts-liberation
timedatectl set-timezone Europe/Zagreb
timedatectl set-ntp true
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

echo "== 2/6 Node 22 LTS i pm2"
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get -y -q install nodejs
fi
command -v pm2 >/dev/null || npm i -g pm2
node -v; pm2 -v

echo "== 3/6 SSH"
cat > /etc/ssh/sshd_config.d/10-travelo.conf <<'EOF'
# TraveloApp app VM — dostupan samo s jump hosta (Cloud Firewall, tag jump)
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
X11Forwarding no
ClientAliveInterval 30
ClientAliveCountMax 3
EOF
sshd -t && systemctl reload ssh

echo "== 4/6 Korisnik travelo i /opt/travelo"
id travelo >/dev/null 2>&1 || adduser --disabled-password --gecos "" travelo
install -d -o travelo -g travelo /opt/travelo
install -d -m 700 -o travelo -g travelo /home/travelo/.ssh
if [ ! -f /home/travelo/.ssh/github_deploy ]; then
  sudo -u travelo ssh-keygen -t ed25519 -N "" -f /home/travelo/.ssh/github_deploy -C "deploy $(hostname)" -q
fi
cat > /home/travelo/.ssh/config <<'EOF'
Host github.com
    IdentityFile ~/.ssh/github_deploy
    IdentitiesOnly yes
EOF
chown travelo:travelo /home/travelo/.ssh/config; chmod 600 /home/travelo/.ssh/config
sudo -u travelo sh -c 'ssh-keyscan -t ed25519 github.com >> ~/.ssh/known_hosts 2>/dev/null; sort -u -o ~/.ssh/known_hosts ~/.ssh/known_hosts'

echo "== 5/6 AKD tunel: korisnik seoptunel i /etc/hosts"
id seoptunel >/dev/null 2>&1 || adduser --disabled-password --gecos "" --shell /usr/sbin/nologin seoptunel
install -d -m 700 -o seoptunel -g seoptunel /home/seoptunel/.ssh
touch /home/seoptunel/.ssh/authorized_keys
chown seoptunel:seoptunel /home/seoptunel/.ssh/authorized_keys; chmod 600 /home/seoptunel/.ssh/authorized_keys
grep -q 'seop.akd.hr' /etc/hosts || echo "127.0.0.1 seop.akd.hr demo-seop.akd.hr" >> /etc/hosts

echo "== 6/6 nginx: ugasen dok ne stigne konfiguracija"
rm -f /etc/nginx/sites-enabled/default
systemctl reload nginx || true

echo
echo "GOTOVO na $(hostname)."
echo
echo "Deploy kljuc — dodajte ga u GitHub: repo -> Settings -> Deploy keys -> Add deploy key"
echo "  Title: $(hostname)   Allow write access: NE"
echo
cat /home/travelo/.ssh/github_deploy.pub
