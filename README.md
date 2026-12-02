# TX — Host-Isolated Web Platform & PostgreSQL API

Your tech solution for every sector across **farmS**, **Vmines**, **techx**, and **Biotx**.

## Architecture
- **Unified Host-Routed Server** (`backend/server.js`, default `PORT=8080`):
  - **Public Root (`PUBLIC_DOMAIN=localhost`)**: Serves the public landing page, user registration & service selection, farmS walk-around GPS & crop suitability, offline observation navigator, and public APIs. Returns `404 Not Found` for `/admin*` and `/api/admin*`.
  - **Admin Subdomain (`ADMIN_DOMAIN=admin.localhost`)**: Opens directly to the Admin Console/Login, blocks public landing pages (`index.html`), enforces host-only `HttpOnly; SameSite=Strict` cookies (`Secure` in production), restricts CORS/CSRF to `ADMIN_DOMAIN`, and sends `X-Robots-Tag: noindex, nofollow`.
- **Database**: PostgreSQL 16 (`pg`, `backend/db.js`)

## Local Development
1. Copy `.env.example` to `.env`.
2. Create the PostgreSQL database:
   ```bash
   psql -U postgres -c "CREATE USER tx_user WITH PASSWORD 'tx_pass';"
   psql -U postgres -c "CREATE DATABASE tx_limited OWNER tx_user;"
   psql -U postgres -c "GRANT ALL PRIVILEGES ON DATABASE tx_limited TO tx_user;"
   ```
3. Install & start:
   ```bash
   npm install
   npm start
   ```
4. Open:
   - **Public Website**: `http://localhost:8080`
   - **Admin Console**: `http://admin.localhost:8080` (default dev login: `admin` / `tx_admin_pass`)

## Production Deployment

### Option A: Docker Compose (Recommended)
```bash
export PUBLIC_DOMAIN=yourdomain.com
export ADMIN_DOMAIN=admin.yourdomain.com
export ADMIN_PASSWORD=your-strong-password
export SESSION_SECRET=your-long-random-secret
docker compose up -d --build
```

### Option B: Node.js + Reverse Proxy (Nginx / Caddy)
1. Set `NODE_ENV=production`, `PUBLIC_DOMAIN`, `ADMIN_DOMAIN`, `DATABASE_URL`, `ADMIN_PASSWORD`, and `SESSION_SECRET` in `.env`.
2. Terminate TLS at Nginx/Caddy and forward `Host` (or `X-Forwarded-Host`) and `X-Forwarded-Proto` to `127.0.0.1:8080`.
3. Run `npm start` (or manage with `systemd` / `pm2`).
