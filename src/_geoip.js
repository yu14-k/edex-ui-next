// Minimal GeoLite2 downloader/open helper.
//
// Replaces `geolite2-redist`, which (a) pulls in a second copy of node-tar pinned
// to v7 (so the global tar security override cannot apply to it) and (b) uses the
// tar 7 streaming API `tar.x({cwd}).pipe(stream)`, which tar 8 rejects with
// "extract needs input or file".
//
// Doing it here keeps one tar version (the patched one), removes a dependency
// tree (got, rimraf, older tar), and makes the failure modes explicit.
"use strict";

const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const tar = require("tar");

// Same mirror geolite2-redist used; the files are public domain-ish GeoLite2
// redistributions used only for city-level coordinates on the globe.
const MIRROR = "https://raw.githubusercontent.com/GitSquared/node-geolite2-redist/master/redist/";
const DB_NAME = "GeoLite2-City";

function httpsGet(url, redirects) {
    const hops = redirects || 0;
    return new Promise((resolve, reject) => {
        if (hops > 5) return reject(new Error("too many redirects"));
        https.get(url, { headers: { "User-Agent": "eDEX-UI GeoIP" } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(httpsGet(res.headers.location, hops + 1));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
            }
            const chunks = [];
            res.on("data", c => chunks.push(c));
            res.on("end", () => resolve(Buffer.concat(chunks)));
            res.on("error", reject);
        }).on("error", reject);
    });
}

const sha384 = buf => crypto.createHash("sha384").update(buf).digest("hex");

// Downloads and verifies the database into `dir`, returning the .mmdb path.
// Throws on network/checksum failure; callers treat GeoIP as optional.
async function ensureDatabase(dir) {
    const target = path.join(dir, `${DB_NAME}.mmdb`);
    if (fs.existsSync(target) && fs.statSync(target).size > 0) return target;

    fs.mkdirSync(dir, { recursive: true });
    const [tgz, checksumText] = await Promise.all([
        httpsGet(`${MIRROR}${DB_NAME}.tar.gz`),
        httpsGet(`${MIRROR}${DB_NAME}.mmdb.sha384`)
    ]);

    const expected = String(checksumText).trim().split(/\s+/)[0].toLowerCase();
    const tmp = path.join(dir, ".extract-tmp");
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });

    try {
        // tar 8 requires an explicit input stream/buffer; filter+strip reproduce
        // geolite2-redist's behaviour (archive holds <DbName>_<date>/<DbName>.mmdb).
        await tar.extract({
            input: tgz,
            cwd: tmp,
            strip: 1,
            filter: p => path.basename(p).endsWith(".mmdb")
        });
        const extracted = fs.readdirSync(tmp).find(f => f.endsWith(".mmdb"));
        if (!extracted) throw new Error("archive did not contain an .mmdb file");

        const buf = fs.readFileSync(path.join(tmp, extracted));
        if (expected && sha384(buf) !== expected) {
            throw new Error("checksum mismatch for GeoLite2 database");
        }
        fs.renameSync(path.join(tmp, extracted), target);
        return target;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

module.exports = { ensureDatabase, DB_NAME };
