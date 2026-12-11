/**
 * PM2 on VPS: /var/www/kcjewellers
 *   bash scripts/pm2-apply-kcjewellers.sh
 *
 * Nginx should proxy to http://127.0.0.1:3001 (Next) and API to PORT 4000.
 */
const path = require('path');

const ROOT = process.env.KC_REPO_ROOT || '/var/www/kcjewellers';
const CLIENT = path.join(ROOT, 'client');
const NEXT_BIN = path.join(CLIENT, 'node_modules/next/dist/bin/next');

module.exports = {
  apps: [
    {
      name: 'kc-backend',
      script: 'server.js',
      cwd: ROOT,
      node_args: '--max-old-space-size=768',
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
      },
      autorestart: true,
      max_memory_restart: '850M',
      restart_delay: 5000,
      exp_backoff_restart_delay: 200,
      max_restarts: 20,
      min_uptime: '30s',
      listen_timeout: 30000,
      kill_timeout: 10000,
    },
    {
      name: 'kc-frontend',
      script: NEXT_BIN,
      args: 'start -H 127.0.0.1 -p 3001',
      cwd: CLIENT,
      interpreter: 'node',
      node_args: '--max-old-space-size=576',
      env: {
        NODE_ENV: 'production',
        PORT: '3001',
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: '3001',
      },
      autorestart: true,
      max_memory_restart: '650M',
      restart_delay: 8000,
      exp_backoff_restart_delay: 500,
      max_restarts: 15,
      min_uptime: '45s',
      listen_timeout: 180000,
      kill_timeout: 15000,
    },
  ],
};