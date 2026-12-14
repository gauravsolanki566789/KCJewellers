#!/usr/bin/env node
/** Record successful deploy for deploy-plan.js fast-path decisions. */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const DIR = path.join(REPO, '.deploy');
const STATE_PATH = path.join(DIR, 'state.json');

function headRef() {
    return execSync('git rev-parse HEAD', { cwd: REPO, encoding: 'utf8' }).trim();
}

function main() {
    const clientBuild = process.argv[2] === '1';
    const head = headRef();
    let prev = null;
    try {
        prev = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    } catch {
        /* ignore */
    }
    const state = {
        gitRef: head,
        deployedAt: new Date().toISOString(),
        clientBuilt: clientBuild,
        prevGitRef: prev?.gitRef || null,
    };
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, 'utf8');

    if (fs.existsSync(path.join(REPO, 'client', '.next', 'BUILD_ID'))) {
        try {
            execSync('node scripts/client-deploy-fingerprint.js write', { cwd: REPO, stdio: 'ignore' });
        } catch {
            /* ignore */
        }
    }
}

main();