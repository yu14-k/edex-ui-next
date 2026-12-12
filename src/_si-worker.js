// eDEX-UI systeminformation worker (runs inside an Electron utilityProcess).
//
// One shared process replaced the old pool of 7 full Node processes (cluster):
// measuring showed each worker carried ~65-72 MB working set for the same
// syscall-bound work, so 7 of them cost ~470 MB with no throughput gain.
//
// Protocol is unchanged (see _multithread.js):
//   in : { id, type, arg }      (arg may be undefined for zero-arg calls)
//   out: { id, res }            (res is null when the call failed)
"use strict";

const si = require("systeminformation");

// Some systeminformation calls are expensive on Windows (they shell out):
// measured here `networkInterfaces` ~3.8 s, `processes` ~1.2 s, `currentLoad`
// ~0.5 s. The values that barely change (interfaces, CPU model, chassis, disks)
// were therefore re-fetched every poll, which is pure waste — and with a single
// shared worker a slow call also delays every call queued behind it.
//
// TTL cache for those "static-ish" calls. Anything time-sensitive (currentLoad,
// mem, networkStats, processes, fsStats, temperatures) is deliberately NOT cached.
const STATIC_TTL_MS = {
    system: 300 * 1000,
    bios: 300 * 1000,
    baseboard: 300 * 1000,
    chassis: 300 * 1000,
    cpu: 300 * 1000,
    cpuFlags: 300 * 1000,
    memLayout: 300 * 1000,
    graphics: 300 * 1000,
    osInfo: 300 * 1000,
    versions: 300 * 1000,
    users: 60 * 1000,
    networkInterfaces: 30 * 1000,
    blockDevices: 30 * 1000,
    diskLayout: 30 * 1000,
    fsSize: 15 * 1000,
    battery: 15 * 1000,
    networkGateway: 60 * 1000
};

const cache = new Map(); // key -> { at, value }

function cacheKey(type, arg) {
    return type + "|" + (typeof arg === "undefined" ? "" : JSON.stringify(arg));
}

// utilityProcess children get process.parentPort; fall back to process.send so
// the file also works under plain cluster/child_process if it is ever used that way.
const parent = process.parentPort || null;

function reply(payload) {
    try {
        if (parent) {
            parent.postMessage(payload);
        } else if (typeof process.send === "function") {
            process.send(JSON.stringify(payload));
        }
    } catch (e) {
        // Parent is gone (shutdown); nothing to do.
    }
}

function handle(msg) {
    const type = msg && msg.type;
    const id = msg && msg.id;

    if (typeof si[type] !== "function") {
        reply({ id, res: null });
        return;
    }

    const ttl = STATIC_TTL_MS[type];
    const key = cacheKey(type, msg.arg);
    if (ttl) {
        const hit = cache.get(key);
        if (hit && (Date.now() - hit.at) < ttl) {
            reply({ id, res: hit.value });
            return;
        }
    }

    // Invoke inside the promise chain: some si calls throw synchronously (bad
    // arguments, missing WMI on Windows) and that must not kill the worker loop.
    Promise.resolve()
        .then(() => (typeof msg.arg === "undefined") ? si[type]() : si[type](msg.arg))
        .then(res => {
        if (ttl && res !== null && res !== undefined) {
            cache.set(key, { at: Date.now(), value: res });
        }
        reply({ id, res });
    }).catch(err => {
        // Reply with null so the renderer promise settles instead of leaking
        reply({ id, res: null });
        console.warn(`systeminformation.${type} failed in worker: ${err && err.message ? err.message : err}`);
    });
}

if (parent) {
    parent.on("message", e => handle(e && e.data));
} else if (typeof process.on === "function") {
    process.on("message", raw => {
        let parsed;
        try {
            parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        } catch (e) {
            return;
        }
        handle(parsed);
    });
}

// A worker-side unhandled error must not take down the app; exit cleanly and let
// the controller decide whether to respawn.
process.on("uncaughtException", err => {
    const code = err && err.code;
    const msg = err && err.message ? err.message : String(err);
    if (code === "ERR_IPC_CHANNEL_CLOSED" || code === "EPIPE" || /Channel closed|EPIPE/.test(msg)) {
        process.exit(0);
    }
    console.error(`systeminformation worker fatal: ${msg}`);
    process.exit(1);
});
