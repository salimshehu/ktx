# VPS Hosting & GitHub Auto-Deploy Guide

Every push to `main` runs the unit test suite on GitHub Actions and automatically deploys the updated stack to your monthly VPS with zero manual SSH steps.

## 1. Rent a Monthly VPS & Point Your Domain
- **Recommended specs**: Ubuntu 24.04 LTS, 2 vCPU, 2–4 GB RAM (Hetzner, DigitalOcean, Vultr, Linode, etc.).
- In your domain DNS, create two **A records** pointing to your VPS public IP:
  - `yourdomain.com` → `<VPS_IP>`
  - `admin.yourdomain.com` → `<VPS_IP>`

## 2. One-Time VPS Setup
SSH into your VPS and run:
```bash
curl -fsSL https://raw.githubusercontent.com/salimshehu/ktx/main/deploy/vps-bootstrap.sh | bash
nano /opt/tx-platform/.env   # set PUBLIC_DOMAIN, ADMIN_DOMAIN, ADMIN_PASSWORD
cd /opt/tx-platform
docker compose -f docker-compose.prod.yml up -d --build
```
Caddy will automatically provision free **Let's Encrypt HTTPS** certificates for both `yourdomain.com` and `admin.yourdomain.com`.

## 3. Connect GitHub → VPS Auto-Deploy
In your GitHub repository **Settings → Secrets and variables → Actions**, add:
- `VPS_HOST` — your VPS IP address
- `VPS_USER` — SSH user (e.g. `root` or `ubuntu`)
- `VPS_SSH_KEY` — your private SSH key (`~/.ssh/id_ed25519`)

Optional secrets:
- `VPS_PORT` (defaults to `22`)
- `VPS_APP_DIR` (defaults to `/opt/tx-platform`)

From then on, whenever you push updates to `main`, GitHub Actions runs `node --test backend/*.test.js` and automatically deploys the new version live to the internet.
