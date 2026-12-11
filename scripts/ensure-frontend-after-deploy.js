#!/usr/bin/env node
/**
 * After deploy: wait for Next to listen — do NOT restart on first failed probe
 * (1 vCPU VPS can take 2–3 minutes after `next start` before HTTP answers).
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execSync } = require('child_process');

const REPO_ROOT = path.join(__dirname, '..');
const NEXT_BUILD_ID = path.join(REPO_ROOT, 'client', '.next', 'BUILD_ID');
const UNHEALTHY_FLAG = path.join(REPO_ROOT, 'client', '.deploy-frontend-unhealthy');
const FRONTEND_PM2_NAME = 'kc-frontend';
const PORT = parseInt(process.env.KC_FRONTEND_PORT || '3001', 10);
const BACKEND_PORT = parseInt(process.env.KC_BACKEND_PORT || '4000', 10);
const BACKEND_PM2_NAME = 'kc-backend';
const WAIT_SEC = parseInt(process.env.KC_FRONTEND_WAIT_SEC || '180', 10);
const BOOT_GRACE_MS = parseInt(process.env.KC_FRONTEND_BOOT_GRACE_MS || '180000', 10);

function pm2List() {
    const raw = execSync('pm2 jlist', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(raw);
}

function frontendProc() {
    try {
        return pm2List().find((p) => p && p.name === FRONTEND_PM2_NAME) || null;
    } catch {
        return null;
    }
}

function processUptimeMs(proc) {
    const t = Number(proc?.pm2_env?.pm_uptime || 0);
    return t > 0 ? Date.now() - t : 0;
}

function httpProbePath(port, probePath) {
    return new Promise((resolve) => {
        const req = http.get(
            {
                hostname: '127.0.0.1',
                port,
                path: probePath,
                timeout: 8000,
            },
            (res) => {
                res.resume();
                resolve(res.statusCode && res.statusCode < 500);
            },
        );
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
            req.destroy();
            resolve(false);
        });
    });
}

function httpProbe() {
    return httpProbePath(PORT, '/');
}

function pm2Action(cmd) {
    execSync(cmd, { stdio: 'inherit' });
}

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

async function waitHealthy(deadlineMs) {
    const start = Date.now();
    while (Date.now() - start < deadlineMs) {
        if (await httpProbe()) return true;
        await sleep(3000);
    }
    return false;
}

function markHealthy() {
    try {
        if (fs.existsSync(UNHEALTHY_FLAG)) fs.unlinkSync(UNHEALTHY_FLAG);
    } catch {
        /* ignore */
    }
}

function markUnhealthy() {
    try {
        fs.writeFileSync(UNHEALTHY_FLAG, `${new Date().toISOString()}\n`, 'utf8');
    } catch {
        /* ignore */
    }
}

function stopFrontendCrashLoop() {
    try {
        execSync(`pm2 stop ${FRONTEND_PM2_NAME}`, { stdio: 'inherit' });
    } catch {
        /* ignore */
    }
}

async function ensureBackendListening() {
    const proc = (() => {
        try {
            return pm2List().find((p) => p && p.name === BACKEND_PM2_NAME) || null;
        } catch {
            return null;
        }
    })();
    if (!proc) return;

    const healthy = await httpProbePath(BACKEND_PORT, '/api/health');
    if (healthy) {
        console.log(`   ✓ API OK (127.0.0.1:${BACKEND_PORT}/api/health)`);
        return;
    }
    console.log(`   API not on 127.0.0.1:${BACKEND_PORT} — restarting ${BACKEND_PM2_NAME}…`);
    try {
        pm2Action(`pm2 restart ${BACKEND_PM2_NAME} --update-env`);
    } catch {
        pm2Action(`pm2 start ${BACKEND_PM2_NAME}`);
    }
    await sleep(3000);
    if (!(await httpProbePath(BACKEND_PORT, '/api/health'))) {
        console.error(`   ⚠️  ${BACKEND_PM2_NAME} still not answering /api/health — check pm2 logs.`);
    }
}

async function main() {
    if (process.platform === 'win32') {
        return;
    }

    await ensureBackendListening();

    if (!fs.existsSync(NEXT_BUILD_ID)) {
        console.error('');
        console.error('❌ Missing client/.next/BUILD_ID — Next cannot run in production.');
        console.error('   On VPS:  bash scripts/rebuild-frontend.sh');
        markUnhealthy();
        stopFrontendCrashLoop();
        process.exit(1);
    }

    if (!frontendProc()) {
        console.log(`   ⚠️  PM2 app "${FRONTEND_PM2_NAME}" not found — run: bash scripts/pm2-apply-kcjewellers.sh`);
        return;
    }

    let proc = frontendProc();
    const status = String(proc?.pm2_env?.status || '');
    const unstable =
        status === 'stopped' || status === 'stopping' || status === 'errored';

    if (unstable) {
        console.log(`   ${FRONTEND_PM2_NAME} is ${status || 'stopped'} — starting…`);
        try {
            pm2Action(`pm2 start ${FRONTEND_PM2_NAME} --update-env`);
        } catch {
            pm2Action(`pm2 restart ${FRONTEND_PM2_NAME} --update-env`);
        }
        await sleep(5000);
        proc = frontendProc();
    }

    if (await httpProbe()) {
        markHealthy();
        console.log(`   ✓ Storefront OK (127.0.0.1:${PORT})`);
        return;
    }

    const upMs = processUptimeMs(proc);
  const waitMs = Math.max(WAIT_SEC * 1000, BOOT_GRACE_MS);
  console.log(
        `   Next is still booting on 127.0.0.1:${PORT} (uptime ${Math.round(upMs / 1000)}s) — waiting up to ${Math.round(waitMs / 1000)}s (no restart)…`,
    );

    if (await waitHealthy(waitMs)) {
        markHealthy();
        console.log(`   ✓ Storefront OK (127.0.0.1:${PORT})`);
        return;
    }

    const unstableRestarts = Number(proc?.pm2_env?.unstable_restarts || 0);
    if (unstableRestarts > 3) {
        console.log(
            `   ${FRONTEND_PM2_NAME} may be crash-looping (unstable_restarts=${unstableRestarts}).`,
        );
        console.log('   Run: pm2 logs kc-frontend --lines 80');
        console.log('   Then: bash scripts/pm2-apply-kcjewellers.sh');
    }

    console.log(`   One restart after boot timeout…`);
    pm2Action(`pm2 restart ${FRONTEND_PM2_NAME} --update-env`);
    await sleep(8000);
    if (await waitHealthy(WAIT_SEC * 1000)) {
        markHealthy();
        console.log(`   ✓ Storefront OK after restart (127.0.0.1:${PORT})`);
        return;
    }

    const verifyScript = path.join(REPO_ROOT, 'scripts', 'verify-client-runtime.js');
    if (fs.existsSync(verifyScript)) {
        try {
            execSync('node scripts/verify-client-runtime.js --quick', {
                cwd: REPO_ROOT,
                stdio: 'pipe',
                encoding: 'utf8',
            });
        } catch (e) {
            const out = String(e.stderr || e.stdout || e.message || '');
            if (out.includes('node_modules')) {
                console.error('   Hint: cd client && npm ci, then bash scripts/rebuild-frontend.sh');
            }
        }
    }

    markUnhealthy();
    console.error('');
    console.error(`❌ ${FRONTEND_PM2_NAME} still not serving on port ${PORT} (nginx will show 502).`);
    console.error('   Run: pm2 logs kc-frontend --lines 100');
    console.error('   Fix: bash scripts/pm2-apply-kcjewellers.sh');
    process.exit(1);
}

main().catch((err) => {
    console.error(err);
    markUnhealthy();
    process.exit(1);
});