#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# TraveloApp produkcija — postava jump hosta (core-jump)
#
# Jedini stroj sa SSH-om prema internetu. Prijava: SSH kljuc + 2FA kod (TOTP).
# Ostali VM-ovi primaju SSH samo s njega (Cloud Firewall, izvor = tag `jump`).
#
# Pokretanje (kao root, odmah nakon izrade dropleta, kljuc dodan pri izradi):
#   bash jump-host.sh <admin_korisnik>          npr.  bash jump-host.sh nfilipec
#
# Skripta na kraju pokrene google-authenticator: skenirajte QR kod aplikacijom
# (Google Authenticator, Microsoft Authenticator, 1Password...) i spremite
# rezervne kodove. SSH se ponovno ucitava tek nakon toga.
#
# NE ZATVARAJTE trenutnu root sesiju dok u DRUGOM prozoru ne provjerite novu
# prijavu (ssh core-jump -> trazi kod). Ako nesto ne valja: DO -> Droplet ->
# Recovery Console.
# ---------------------------------------------------------------------------
set -euo pipefail

ADMIN="${1:?Navedite admin korisnika, npr. bash jump-host.sh nfilipec}"
[ "$(id -u)" -eq 0 ] || { echo "Pokrenite kao root."; exit 1; }
[ -s /root/.ssh/authorized_keys ] || { echo "/root/.ssh/authorized_keys je prazan — droplet mora imati SSH kljuc."; exit 1; }

echo "== 1/7 Sustav i paketi"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get -y -q upgrade
apt-get -y -q install libpam-google-authenticator fail2ban unattended-upgrades
timedatectl set-timezone Europe/Zagreb
timedatectl set-ntp true          # 2FA kodovi ovise o tocnom satu

echo "== 2/7 Admin korisnik: $ADMIN"
id "$ADMIN" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$ADMIN"
usermod -aG sudo "$ADMIN"
# bez lozinke na racunu: sudo ne trazi lozinku (ulaz je vec kljuc + 2FA)
echo "$ADMIN ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$ADMIN"
chmod 440 "/etc/sudoers.d/90-$ADMIN"
install -d -m 700 -o "$ADMIN" -g "$ADMIN" "/home/$ADMIN/.ssh"
install -m 600 -o "$ADMIN" -g "$ADMIN" /root/.ssh/authorized_keys "/home/$ADMIN/.ssh/authorized_keys"

echo "== 3/7 Korisnik za AKD tunel (seoptunel) — bez ljuske, samo prosljedivanje"
id seoptunel >/dev/null 2>&1 || useradd -m -s /usr/sbin/nologin seoptunel
install -d -m 700 -o seoptunel -g seoptunel /home/seoptunel/.ssh
touch /home/seoptunel/.ssh/authorized_keys
chown seoptunel:seoptunel /home/seoptunel/.ssh/authorized_keys
chmod 600 /home/seoptunel/.ssh/authorized_keys
# Kljuc uredskog racunala upisuje se kasnije, u obliku:
#   restrict,port-forwarding,permitopen="<privatni IP krilo-app-1>:22",permitopen="<privatni IP krilo-app-2>:22" ssh-ed25519 AAAA... seop-tunel

echo "== 4/7 PAM: 2FA umjesto lozinke"
PAM=/etc/pam.d/sshd
cp -n "$PAM" "$PAM.travelo-orig"
sed -i 's/^@include common-auth/# @include common-auth  (travelo: bez lozinke, samo 2FA)/' "$PAM"
grep -q pam_google_authenticator "$PAM" || \
  sed -i '1i auth required pam_google_authenticator.so' "$PAM"

echo "== 5/7 sshd: kljuc + 2FA, bez roota i lozinki"
cat > /etc/ssh/sshd_config.d/10-travelo.conf <<EOF
# TraveloApp jump host — ucitava se prije 50-cloud-init.conf (prva vrijednost vrijedi)
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication yes
UsePAM yes
AuthenticationMethods publickey,keyboard-interactive
AllowUsers $ADMIN seoptunel
X11Forwarding no
AllowAgentForwarding no
MaxAuthTries 3
LoginGraceTime 30
ClientAliveInterval 60
ClientAliveCountMax 3

# AKD tunel radi bez covjeka: samo kljuc, bez terminala i naredbi
Match User seoptunel
    AuthenticationMethods publickey
    PermitTTY no
    ForceCommand /usr/sbin/nologin
EOF
sshd -t

echo "== 6/7 fail2ban i automatske sigurnosne nadogradnje"
cat > /etc/fail2ban/jail.d/travelo-sshd.conf <<'EOF'
[sshd]
enabled  = true
backend  = systemd
maxretry = 4
findtime = 10m
bantime  = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

echo
echo "== 7/7 2FA za $ADMIN — skenirajte QR kod i SPREMITE rezervne kodove"
echo
# -t TOTP, -d bez ponovne uporabe koda, -f bez pitanja, -r/-R najvise 3 pokusaja u 30 s, -w 3 tolerancija sata
sudo -u "$ADMIN" -H google-authenticator -t -d -f -r 3 -R 30 -w 3
[ -s "/home/$ADMIN/.google_authenticator" ] || { echo "2FA nije postavljen — SSH NIJE promijenjen."; exit 1; }

sshd -t
systemctl reload ssh
echo
echo "GOTOVO. NE zatvarajte ovu sesiju."
echo "U drugom prozoru provjerite:  ssh core-jump   (trazi 2FA kod)"
echo "Tek kad to radi, ovu sesiju mozete zatvoriti. Root prijava je od sada iskljucena."
