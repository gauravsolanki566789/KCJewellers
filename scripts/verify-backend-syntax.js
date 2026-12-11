#!/usr/bin/env node
/**
 * Fail fast before migrate/build if backend JS has syntax errors (prevents PM2 crash loops).
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function check(filePath) {
    const rel = path.relative(root, filePath);
    try {
        execSync(`node --check "${filePath}"`, { stdio: 'pipe' });
        return true;
    } catch (e) {
        console.error(`❌ Syntax error: ${rel}`);
        const msg = e.stderr?.toString() || e.message;
        if (msg) console.error(msg.trim());
        return false;
    }
}

function walkJs(dir) {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) out.push(...walkJs(p));
        else if (ent.name.endsWith('.js') && !ent.name.endsWith('.test.js')) out.push(p);
    }
    return out;
}

let ok = true;
ok = check(path.join(root, 'server.js')) && ok;
for (const dir of ['services', 'middleware', 'config', 'routes']) {
    for (const f of walkJs(path.join(root, dir))) {
        ok = check(f) && ok;
    }
}

if (!ok) {
    console.error('\nFix syntax errors before deploy. Backend will not listen on PORT until these pass.');
    process.exit(1);
}
console.log('✓ Backend JavaScript syntax OK');