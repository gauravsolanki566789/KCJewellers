#!/usr/bin/env node
/**
 * Atomically promote client/.next-staging → client/.next (called from deploy.sh on Linux VPS).
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const CLIENT = path.join(REPO, 'client');
const LIVE = path.join(CLIENT, '.next');
const STAGING = path.join(CLIENT, '.next-staging');
const PREV = path.join(CLIENT, '.next-prev');
const FRONTEND = 'kc-frontend';

function exists(p) {
    return fs.existsSync(p);
}

function rmrf(p) {
    if (!exists(p)) return;
    fs.rmSync(p, { recursive: true, force: true });
}

function main() {
    if (process.platform === 'win32') {
        console.log('   swap-client-next-build: skip on Windows');
        return;
    }
    if (!exists(path.join(STAGING, 'BUILD_ID'))) {
        console.error('❌ client/.next-staging/BUILD_ID missing — build did not finish.');
        process.exit(1);
    }

    try {
        execSync(`pm2 stop ${FRONTEND}`, { stdio: 'inherit' });
    } catch {
        /* may already be stopped */
    }

    rmrf(PREV);
    if (exists(LIVE)) {
        fs.renameSync(LIVE, PREV);
    }
    fs.renameSync(STAGING, LIVE);
    rmrf(PREV);

    console.log('   ✓ Swapped .next-staging → .next');
    try {
        execSync('node scripts/client-deploy-fingerprint.js write', {
            cwd: REPO,
            stdio: 'ignore',
        });
    } catch {
        /* non-fatal */
    }
}

if (require.main === module) {
    main();
}

module.exports = { main };