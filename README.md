# StreetControl — Sistema de Cobrança de Boxes

## Estrutura do Projeto

```
streetcontrol/
├── backend/
│   ├── server.js          # API Express + SQLite
│   └── package.json
├── frontend/
│   └── www/
│       └── index.html     # App web completo (SPA)
├── ecosystem.config.js    # PM2 config
├── nginx.conf             # Nginx template
├── deploy.sh              # Deploy automático
└── README.md
```

## Deploy no VPS Linux (Ubuntu 20.04/22.04)

### 1. Copiar para o servidor
```bash
scp -r streetcontrol/ root@SEU_IP:/tmp/
```

### 2. Conectar e rodar o deploy
```bash
ssh root@SEU_IP
cd /tmp/streetcontrol
chmod +x deploy.sh
bash deploy.sh
```

### 3. SSL com Let's Encrypt (recomendado)
```bash
apt install certbot python3-certbot-nginx -y
certbot --nginx -d streetcontrol.streetonline.com.br
```

---

## Acesso

- **URL:** http://streetcontrol.streetonline.com.br
- **Admin:** admin@streetonline.com.br / Street@99100

---

## Funcionalidades

### Para Cobradores
- ✅ Login com controle de acesso (30 dias)
- ✅ Registrar pagamento com foto do comprovante
- ✅ Selecionar Quadra (A, B, C, D) e Box
- ✅ Escolher semana (1ª a 5ª)
- ✅ Gerar recibo automático
- ✅ Enviar comprovante via WhatsApp (abre o app)

### Para Administradores
- ✅ Dashboard com gráficos por semana e quadra
- ✅ Gerenciar usuários (criar, bloquear, desbloquear, renovar)
- ✅ Bloqueio automático após 30 dias (configurável)
- ✅ Renovar acesso (+30/60/90/180/365 dias)
- ✅ Relatório semanal (1ª a 5ª semana) por quadra
- ✅ Relatório por quadra com status de cada box
- ✅ Histórico completo de pagamentos
- ✅ Gerenciar boxes e locatários

---

## Comandos Úteis

```bash
# Ver status
pm2 status

# Ver logs em tempo real
pm2 logs streetcontrol

# Reiniciar app
pm2 restart streetcontrol

# Parar app
pm2 stop streetcontrol

# Backup do banco de dados
cp /var/www/streetcontrol/streetcontrol.db ~/backup-$(date +%Y%m%d).db
```

---

## Banco de Dados

SQLite em `/var/www/streetcontrol/streetcontrol.db`

**Tabelas:**
- `users` — Usuários com controle de acesso e expiração
- `quadras` — Quadras A, B, C, D
- `boxes` — Boxes por quadra com locatários
- `payments` — Pagamentos com comprovante e semana

**Dados iniciais criados automaticamente:**
- Quadras A, B, C, D
- 20 boxes por quadra (80 boxes total)
- Usuário admin

---

## Segurança
- JWT para autenticação (24h de validade)
- Senhas com bcrypt hash
- Licença por data (bloqueio automático)
- Upload limitado a 10MB por comprovante
# streetcontrol
