#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║         STREETCONTROL — DEPLOY SCRIPT VPS LINUX             ║
# ║         Execute como root: bash deploy.sh                   ║
# ╚══════════════════════════════════════════════════════════════╝

set -e
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
log(){ echo -e "${GREEN}[✔] $1${NC}"; }
warn(){ echo -e "${YELLOW}[!] $1${NC}"; }
err(){ echo -e "${RED}[✘] $1${NC}"; exit 1; }
info(){ echo -e "${BLUE}[→] $1${NC}"; }

echo -e "${BLUE}"
echo "╔══════════════════════════════════════════════════╗"
echo "║        STREETCONTROL — Sistema de Cobrança       ║"
echo "║              Deploy Automático VPS               ║"
echo "╚══════════════════════════════════════════════════╝"
echo -e "${NC}"

APP_DIR="/var/www/streetcontrol"
LOG_DIR="/var/log/streetcontrol"
DOMAIN="streetcontrol.streetonline.com.br"
PORT=3014

# ── 1. Check root ──
[[ $EUID -ne 0 ]] && err "Execute como root: sudo bash deploy.sh"

# ── 2. Update & dependencies ──
info "Atualizando sistema..."
apt-get update -qq
apt-get install -y -qq curl nginx ufw git build-essential python3 > /dev/null
log "Sistema atualizado"

# ── 3. Node.js 20 ──
if ! command -v node &>/dev/null; then
  info "Instalando Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - > /dev/null
  apt-get install -y -qq nodejs > /dev/null
  log "Node.js $(node -v) instalado"
else
  log "Node.js já instalado: $(node -v)"
fi

# ── 4. PM2 ──
if ! command -v pm2 &>/dev/null; then
  info "Instalando PM2..."
  npm install -g pm2 --silent
  log "PM2 instalado"
else
  log "PM2 já instalado"
fi

# ── 5. Create directories ──
info "Criando diretórios..."
mkdir -p "$APP_DIR/backend"
mkdir -p "$APP_DIR/frontend/www"
mkdir -p "$APP_DIR/uploads/receipts"
mkdir -p "$LOG_DIR"
log "Diretórios criados"

# ── 6. Copy files ──
info "Copiando arquivos da aplicação..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cp -r "$SCRIPT_DIR/backend/"* "$APP_DIR/backend/"
cp -r "$SCRIPT_DIR/frontend/www/"* "$APP_DIR/frontend/www/"
cp "$SCRIPT_DIR/ecosystem.config.js" "$APP_DIR/"

# Fix ecosystem path
sed -i "s|/var/www/streetcontrol|$APP_DIR|g" "$APP_DIR/ecosystem.config.js"

log "Arquivos copiados"

# ── 7. Install NPM deps ──
info "Instalando dependências Node.js..."
cd "$APP_DIR/backend"
npm install --production --silent
log "Dependências instaladas"

# ── 8. Permissions ──
chown -R www-data:www-data "$APP_DIR" 2>/dev/null || chown -R $USER:$USER "$APP_DIR"
chmod -R 755 "$APP_DIR"
chmod -R 777 "$APP_DIR/uploads"
chmod -R 777 "$LOG_DIR"
log "Permissões configuradas"

# ── 9. Firewall ──
info "Configurando firewall..."
ufw allow ssh > /dev/null 2>&1 || true
ufw allow 80 > /dev/null 2>&1 || true
ufw allow 443 > /dev/null 2>&1 || true
ufw allow $PORT > /dev/null 2>&1 || true
ufw --force enable > /dev/null 2>&1 || true
log "Firewall configurado"

# ── 10. Nginx ──
info "Configurando Nginx..."
cat > /etc/nginx/sites-available/streetcontrol << NGINX_EOF
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 20M;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
    location /uploads {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
    }
    gzip on;
    gzip_types text/plain text/css application/json application/javascript;
}
NGINX_EOF

ln -sf /etc/nginx/sites-available/streetcontrol /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
nginx -t && systemctl reload nginx
log "Nginx configurado"

# ── 11. PM2 start ──
info "Iniciando aplicação com PM2..."
cd "$APP_DIR"
pm2 delete streetcontrol 2>/dev/null || true
pm2 start ecosystem.config.js
pm2 save
pm2 startup | tail -1 | bash 2>/dev/null || true
log "Aplicação iniciada no PM2"

# ── 12. Summary ──
echo ""
echo -e "${GREEN}╔══════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║           DEPLOY CONCLUÍDO COM SUCESSO!              ║${NC}"
echo -e "${GREEN}╠══════════════════════════════════════════════════════╣${NC}"
echo -e "${GREEN}║  URL:    http://$DOMAIN     ║${NC}"
echo -e "${GREEN}║  Porta:  $PORT                                           ║${NC}"
echo -e "${GREEN}║  DB:     $APP_DIR/streetcontrol.db          ║${NC}"
echo -e "${GREEN}╠══════════════════════════════════════════════════════╣${NC}"
echo -e "${GREEN}║  LOGIN ADMIN:                                        ║${NC}"
echo -e "${GREEN}║  Email:  admin@streetonline.com.br                   ║${NC}"
echo -e "${GREEN}║  Senha:  Street@99100                                ║${NC}"
echo -e "${GREEN}╠══════════════════════════════════════════════════════╣${NC}"
echo -e "${GREEN}║  PRÓXIMOS PASSOS:                                    ║${NC}"
echo -e "${GREEN}║  SSL: certbot --nginx -d $DOMAIN  ║${NC}"
echo -e "${GREEN}║  Logs: pm2 logs streetcontrol                        ║${NC}"
echo -e "${GREEN}║  Status: pm2 status                                  ║${NC}"
echo -e "${GREEN}╚══════════════════════════════════════════════════════╝${NC}"
