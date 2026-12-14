#!/usr/bin/env node
/**
 * Stable hash for "does client/.next match current client/package-lock.json?"
 * Used by deploy.sh when git pull happens before ./deploy.sh (same HEAD, new files on disk).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const LOCK = path.join(REPO, 'client', 'package-lock.json');
const NEXT_CONFIG = path.join(REPO, 'client', 'next.config.ts');

function fileHash(p) {
    if (!fs.existsSync(p)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function fingerprint() {
    const h = crypto.createHash('sha256');
    h.update(fileHash(LOCK));
    h.update('|');
    h.update(fileHash(NEXT_CONFIG));
    return h.digest('hex');
}

function storedFingerprint() {
    const p = path.join(REPO, 'client', '.next', 'DEPLOY_FINGERPRINT');
    if (!fs.existsSync(p)) return '';
    return fs.readFileSync(p, 'utf8').trim();
}

function gitHead() {
    try {
        return require('child_process')
            .execSync('git rev-parse HEAD', { cwd: REPO, encoding: 'utf8' })
            .trim();
    } catch {
        return '';
    }
}

function writeFingerprint() {
    const dir = path.join(REPO, 'client', '.next');
    if (!fs.existsSync(dir)) return;
    const fp = fingerprint();
    fs.writeFileSync(path.join(dir, 'DEPLOY_FINGERPRINT'), `${fp}\n`, 'utf8');
    const head = gitHead();
    if (head) {
        fs.writeFileSync(path.join(dir, 'DEPLOY_GIT_REF'), `${head}\n`, 'utf8');
    }
}

const cmd = process.argv[2];
if (cmd === 'write') {
    writeFingerprint();
    process.exit(0);
}
if (cmd === 'match') {
    const cur = fingerprint();
    const stored = storedFingerprint();
    if (!stored) process.exit(2);
    process.exit(cur === stored ? 0 : 1);
}
if (cmd === 'print') {
    console.log(fingerprint());
    process.exit(0);
}

console.error('Usage: node scripts/client-deploy-fingerprint.js print|match|write');
process.exit(1);