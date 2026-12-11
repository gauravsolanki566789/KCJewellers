#!/usr/bin/env node
/**
 * Quick checks before trusting a skipped Next build on VPS.
 */
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const CLIENT = path.join(REPO, 'client');
const BUILD_ID = path.join(CLIENT, '.next', 'BUILD_ID');

function fail(msg) {
    if (process.argv.includes('--quiet')) {
        process.exit(1);
    }
    console.error(msg);
    process.exit(1);
}

function main() {
    const quick = process.argv.includes('--quick');

    if (!fs.existsSync(BUILD_ID)) {
        fail('❌ Missing client/.next/BUILD_ID');
    }

    let pkg;
    try {
        pkg = JSON.parse(fs.readFileSync(path.join(CLIENT, 'package.json'), 'utf8'));
    } catch {
        fail('❌ Cannot read client/package.json');
    }

    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const name of Object.keys(deps)) {
        const modDir = path.join(CLIENT, 'node_modules', name);
        if (!fs.existsSync(modDir)) {
            fail(`❌ Missing client/node_modules/${name} (run: cd client && npm ci)`);
        }
    }

    if (quick) {
        process.exit(0);
    }

    try {
        // eslint-disable-next-line import/no-extraneous-dependencies, global-require
        require(path.join(CLIENT, 'node_modules', 'next', 'package.json'));
    } catch {
        fail('❌ next is not installed in client/node_modules');
    }

    console.log('✓ Client runtime prerequisites OK');
}

main();