#!/usr/bin/env node
/**
 * Decides what deploy.sh should do (fast vs full client build, backend restart).
 * Writes human-readable reasons for VPS logs.
 *
 * Usage:
 *   node scripts/deploy-plan.js --json [fromRef] [toRef] [deployFromRef]
 *   node scripts/deploy-plan.js --shell [fromRef] [toRef] [deployFromRef]
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const CLIENT = path.join(REPO, 'client');
const BUILD_ID = path.join(CLIENT, '.next', 'BUILD_ID');
const DEPLOY_GIT_REF_FILE = path.join(CLIENT, '.next', 'DEPLOY_GIT_REF');
const FINGERPRINT_FILE = path.join(CLIENT, '.next', 'DEPLOY_FINGERPRINT');
const STATE_PATH = path.join(REPO, '.deploy', 'state.json');
const UNHEALTHY = path.join(CLIENT, '.deploy-frontend-unhealthy');
const BUILD_IN_PROGRESS = path.join(CLIENT, '.deploy-client-build-in-progress');

const LOCK = path.join(CLIENT, 'package-lock.json');
const NEXT_CONFIG = path.join(CLIENT, 'next.config.ts');

function sh(cmd) {
    try {
        return execSync(cmd, { cwd: REPO, encoding: 'utf8' }).trim();
    } catch {
        return '';
    }
}

function headRef() {
    return sh('git rev-parse HEAD');
}

function fileHash(p) {
    if (!fs.existsSync(p)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function lockFingerprint() {
    const h = crypto.createHash('sha256');
    h.update(fileHash(LOCK));
    h.update('|');
    h.update(fileHash(NEXT_CONFIG));
    return h.digest('hex');
}

function gitDiffNameOnly(from, to) {
    if (!from || !to || from === to) return [];
    const out = sh(`git diff --name-only ${from} ${to}`);
    return out ? out.split('\n').filter(Boolean) : [];
}

function unionFiles(lists) {
    const s = new Set();
    for (const list of lists) {
        for (const f of list) s.add(f);
    }
    return [...s];
}

function matches(pathRe, files) {
    return files.some((f) => pathRe.test(f));
}

function loadState() {
    try {
        return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    } catch {
        return null;
    }
}

function readDeployGitRef() {
    try {
        return fs.readFileSync(DEPLOY_GIT_REF_FILE, 'utf8').trim();
    } catch {
        return '';
    }
}

function readStoredFingerprint() {
    try {
        return fs.readFileSync(FINGERPRINT_FILE, 'utf8').trim();
    } catch {
        return '';
    }
}

function forceEnv(name) {
    const v = String(process.env[name] || '').toLowerCase();
    return v === '1' || v === 'true' || v === 'yes';
}

function main() {
    const mode = process.argv[2] === '--shell' || process.argv[2] === '--json' ? process.argv[2] : '--json';
    const argBase = mode === '--json' ? 3 : 3;
    const prevRef = process.argv[argBase] || '';
    const newRef = process.argv[argBase + 1] || headRef();
    const deployFromRef = process.argv[argBase + 2] || process.env.KC_DEPLOY_FROM_REF || '';

    const head = newRef || headRef();
    const state = loadState();
    const lastSuccessRef = state?.gitRef || '';

    const changedSinceFetch = unionFiles([
        gitDiffNameOnly(deployFromRef, head),
        gitDiffNameOnly(prevRef && prevRef !== head ? prevRef : '', head),
    ]);

    const changedSinceLastDeploy =
        lastSuccessRef && lastSuccessRef !== head ? gitDiffNameOnly(lastSuccessRef, head) : changedSinceFetch;

    const changed = unionFiles([changedSinceFetch, changedSinceLastDeploy]);

    const reasons = [];
    let clientBuild = 0;
    let clientInstall = 0;
    let clientClean = 0;
    let backendRestart = 1;
    let rootNpmCi = 0;
    let frontendStop = 0;

    const forceBuild = forceEnv('KC_FORCE_CLIENT_BUILD');
    const forceClean = forceEnv('KC_FORCE_CLIENT_CLEAN');

    if (forceBuild) {
        clientBuild = 1;
        clientInstall = 1;
        reasons.push('KC_FORCE_CLIENT_BUILD=1');
    }
    if (forceClean) {
        clientClean = 1;
        reasons.push('KC_FORCE_CLIENT_CLEAN=1');
    }

    if (fs.existsSync(UNHEALTHY)) {
        clientBuild = 1;
        clientInstall = 1;
        reasons.push('prior frontend unhealthy flag');
    }
    if (fs.existsSync(BUILD_IN_PROGRESS) || fs.existsSync(path.join(CLIENT, '.deploy-client-build-in-progress'))) {
        clientBuild = 1;
        clientInstall = 1;
        reasons.push('prior client build did not finish');
    }

    if (!fs.existsSync(BUILD_ID)) {
        clientBuild = 1;
        if (!fs.existsSync(path.join(CLIENT, 'node_modules'))) clientInstall = 1;
        reasons.push('missing client/.next/BUILD_ID');
    } else if (fs.existsSync(path.join(CLIENT, '.next')) && !fs.readFileSync(BUILD_ID, 'utf8').trim()) {
        clientBuild = 1;
        reasons.push('empty BUILD_ID');
    }

    const builtRef = readDeployGitRef();
    if (fs.existsSync(BUILD_ID) && builtRef && builtRef !== head) {
        clientBuild = 1;
        reasons.push(`client build is for ${builtRef.slice(0, 8)}, HEAD is ${head.slice(0, 8)}`);
    } else if (fs.existsSync(BUILD_ID) && !builtRef && lastSuccessRef && lastSuccessRef !== head) {
        clientBuild = 1;
        reasons.push('no DEPLOY_GIT_REF stamp on .next (will rebuild once)');
    }

    const fp = lockFingerprint();
    const storedFp = readStoredFingerprint();
    if (fs.existsSync(BUILD_ID) && storedFp && storedFp !== fp) {
        clientBuild = 1;
        clientInstall = 1;
        clientClean = 1;
        reasons.push('package-lock or next.config changed since last client build');
    }

    if (clientBuild === 0 && changed.length > 0) {
        if (matches(/^client\//, changed)) {
            clientBuild = 1;
            reasons.push('client/ changed in git range');
        }
        if (matches(/^client\/package(-lock)?\.json/, changed)) {
            clientInstall = 1;
            clientClean = 1;
        }
        if (matches(/^client\/next\.config/, changed)) {
            clientClean = 1;
        }
    }

    if (clientBuild === 0 && changed.length === 0 && lastSuccessRef && lastSuccessRef !== head) {
        clientBuild = 1;
        reasons.push('HEAD differs from last successful deploy record');
    }

    if (clientBuild === 1 && !fs.existsSync(path.join(CLIENT, 'node_modules'))) {
        clientInstall = 1;
        reasons.push('missing client/node_modules');
    }

    if (matches(/^package(-lock)?\.json/, changed)) {
        rootNpmCi = 1;
        backendRestart = 1;
        reasons.push('root package.json changed');
    }

    if (matches(/^(server\.js|services\/|migrations\/|middleware\/|routes\/|scripts\/)/, changed)) {
        backendRestart = 1;
        reasons.push('backend paths changed');
    } else if (changed.length > 0 && !matches(/^client\//, changed)) {
        const onlyDocs = changed.every((f) =>
            /^(README\.md|\.cursor|deploy\.sh|\.deploy\/)/.test(f),
        );
        if (!onlyDocs) backendRestart = 1;
    }

    if (lastSuccessRef && lastSuccessRef !== head) {
        backendRestart = 1;
    }

    // Every deploy runs migrations — reload backend so it picks up any env + code together.
    if (backendRestart === 0) {
        backendRestart = 1;
        reasons.push('always refresh kc-backend after migrate');
    }

    if (clientBuild === 1) {
        frontendStop = 1;
    }

    if (clientBuild === 0 && reasons.length === 0) {
        reasons.push('client build current — fast path');
    }

    const plan = {
        gitHead: head,
        lastSuccessRef: lastSuccessRef || null,
        changedCount: changed.length,
        changedSample: changed.slice(0, 12),
        clientBuild,
        clientInstall,
        clientClean,
        backendRestart,
        rootNpmCi,
        frontendStop,
        reasons: [...new Set(reasons)],
    };

    if (mode === '--shell') {
        const esc = (s) => String(s).replace(/'/g, "'\\''");
        console.log(`DEPLOY_PLAN_HEAD='${esc(plan.gitHead)}'`);
        console.log(`DEPLOY_CLIENT_BUILD=${plan.clientBuild}`);
        console.log(`DEPLOY_CLIENT_INSTALL=${plan.clientInstall}`);
        console.log(`DEPLOY_CLIENT_CLEAN=${plan.clientClean}`);
        console.log(`DEPLOY_BACKEND_RESTART=${plan.backendRestart}`);
        console.log(`DEPLOY_ROOT_NPM_CI=${plan.rootNpmCi}`);
        console.log(`DEPLOY_FRONTEND_STOP=${plan.frontendStop}`);
        console.log(`DEPLOY_REASONS='${esc(plan.reasons.join('; '))}'`);
        return;
    }

    console.log(JSON.stringify(plan, null, 2));
}

main();