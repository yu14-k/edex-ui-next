// Shared filesystem helpers for the build scripts.
"use strict";

const fs = require("fs");
const path = require("path");

// Deepest directory depth we will walk before giving up. A runaway symlink loop
// or a pathological tree should fail loudly rather than hang the build.
const MAX_DEPTH = 64;

// Recursive delete with verification + retry.
//
// History: this used to fall back to `spawnSync("cmd", ["/c", "rmdir", ...])`
// because Node's own `fs.rmSync` can return success while leaving the tree in
// place on some hardened Windows setups. Passing an arbitrary path through
// `cmd /c` is a shell-injection sink (and CodeQL flagged it), so the fallback is
// now implemented in pure JS: walk the tree, unlink bottom-up, verify, retry.
//
// The walk is deliberately conservative:
//   * it never follows symlinks (a link is removed, not traversed),
//   * it is bounded by MAX_DEPTH,
//   * every removal is re-checked, so a "silent success" is caught and retried.
function removeTree(target, depth) {
    const d = depth || 0;
    if (d > MAX_DEPTH) {
        throw new Error(`Refusing to delete ${target}: maximum depth exceeded (possible symlink loop)`);
    }
    let entries;
    try {
        entries = fs.readdirSync(target, { withFileTypes: true });
    } catch (e) {
        // Already gone, or unreadable: nothing to do at this level.
        return;
    }
    for (const entry of entries) {
        const child = path.join(target, entry.name);
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
            removeTree(child, d + 1);
        } else {
            // Files, symlinks, sockets etc. are all removed as directory entries.
            try {
                fs.unlinkSync(child);
            } catch (e) {
                if (e && e.code !== "ENOENT") throw e;
            }
        }
    }
    try {
        fs.rmdirSync(target);
    } catch (e) {
        if (e && e.code !== "ENOENT") throw e;
    }
}

function rmrf(target) {
    if (!fs.existsSync(target)) return;

    try {
        fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (e) {
        // fall through to the pure-JS walker
    }

    if (fs.existsSync(target)) {
        removeTree(target);
    }

    if (fs.existsSync(target)) {
        throw new Error(
            `Could not remove ${target} (fs.rmSync and the JS walker both left it in place). ` +
            `Close any program using it and retry.`
        );
    }
}

// Recursive copy.
// NOTE: `fs.cpSync` is unreliable in this environment (it silently copies nothing
// on some hardened Windows setups, like `fs.rmSync` does for deletes), so this is
// implemented with readdirSync + copyFileSync, which do work.
function copyTree(from, to, opts) {
    const skip = (opts && opts.skip) || [];
    if (skip.indexOf(path.basename(from)) !== -1) return;
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (skip.indexOf(entry.name) !== -1) continue;
        const srcPath = path.join(from, entry.name);
        const destPath = path.join(to, entry.name);
        if (entry.isDirectory()) {
            copyTree(srcPath, destPath, opts);
        } else if (entry.isSymbolicLink()) {
            fs.copyFileSync(fs.realpathSync(srcPath), destPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

module.exports = { rmrf, copyTree, removeTree };
