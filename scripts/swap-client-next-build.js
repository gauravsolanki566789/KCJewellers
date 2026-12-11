#!/usr/bin/env node
/**
 * Legacy: deploy builds directly into client/.next (no .next-staging swap).
 */
const fs = require('fs');
const path = require('path');

const CLIENT = path.join(__dirname, '..', 'client');
const LIVE = path.join(CLIENT, '.next');

function main() {
    if (process.platform === 'win32') {
        return;
    }
    if (!fs.existsSync(path.join(LIVE, 'BUILD_ID'))) {
        console.error('❌ client/.next/BUILD_ID missing — run bash scripts/rebuild-frontend.sh');
        process.exit(1);
    }
    console.log('   ✓ Production build at client/.next');
}

if (require.main === module) {
    main();
}

module.exports = { main };