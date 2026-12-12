class UpdateChecker {
    constructor() {
        let services = window.__edex.services;

        this._failed = false;
        // Which asset the running platform would want.
        this._assetPattern = (process.platform === "win32")
            ? /^eDEX-UI-Windows-x64\.exe$/
            : /\.AppImage$/;

        services.update.check().then(release => {
            if (!release || !release.tag_name) {
                // Failed or no data
                window.__edex.ipc.send("log", "note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
                return;
            }
            try {
                let current = "";
                // Version is resolved asynchronously in _renderer.js; read from the cached value
                current = (window.edexVersion) ? window.edexVersion : "";
                let tagName = String(release.tag_name).replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
                // The main process resolves the repo slug from package.json, so forks
                // point at their own releases instead of the upstream project's.
                let downloadUrl = (typeof release.html_url === "string" && release.html_url.startsWith("https://github.com/"))
                    ? release.html_url
                    : (release.releasesUrl || "https://github.com");

                if (tagName.slice(1) === current) {
                    window.__edex.ipc.send("log", "info", "UpdateChecker: Running latest version.");
                } else if (Number(tagName.slice(1).replace(/\./g, "")) < Number(String(current).replace("-pre", "").replace(/\./g, ""))) {
                    window.__edex.ipc.send("log", "info", "UpdateChecker: Running an unreleased, development version.");
                } else {
                    const asset = (release.assets || []).find(a => this._assetPattern.test(a.name));
                    const buttons = [];
                    if (asset) {
                        buttons.push({
                            label: `Download ${asset.name}`,
                            action: () => this.download(asset, tagName)
                        });
                    }
                    buttons.push({ label: "Open Download Page", action: () => { services.shell.openExternal(downloadUrl); } });

                    new Modal({
                        type: "custom",
                        title: "New version available",
                        html: `eDEX-UI <strong>${tagName}</strong> is available.` +
                            (asset ? `<br/>You can download the installer here and verify it against the release checksum.` : `<br/>Head over to GitHub to download it.`),
                        buttons
                    });
                    window.__edex.ipc.send("log", "info", `UpdateChecker: New version ${release.tag_name} available.`);
                }
            } catch (e) {
                window.__edex.ipc.send("log", "debug", `UpdateChecker error: ${e}`);
            }
        }).catch(e => {
            window.__edex.ipc.send("log", "note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
        });
    }

    // Assisted (not silent) update: download, verify the SHA-256 against the
    // release's SHA256SUMS.txt, then tell the user where the file is.
    download(asset, tagName) {
        const services = window.__edex.services;
        const modal = new Modal({
            type: "custom",
            title: "Downloading update",
            html: `<p>${window._escapeHtml(asset.name)}</p><p><i>Downloading and verifying…</i></p>`
        });

        services.update.download(asset.url, asset.name).then(result => {
            const ok = result && result.verified === true;
            const unknown = result && result.verified === null;
            const detail = ok
                ? "SHA-256 matches the published checksum."
                : unknown
                    ? "Checksum could not be fetched — verify manually before running."
                    : "CHECKSUM MISMATCH — do not run this file.";
            new Modal({
                type: ok ? "info" : "error",
                title: ok ? "Update downloaded" : "Update downloaded (unverified)",
                html: `<p>${window._escapeHtml(detail)}</p><p><code>${window._escapeHtml(result ? result.path : "")}</code></p>`,
                buttons: [{ label: "Show in folder", action: () => { services.shell.showItemInFolder(result ? result.path : ""); } }]
            });
        }).catch(e => {
            new Modal({
                type: "error",
                title: "Download failed",
                message: window._escapeHtml(e && e.message ? e.message : String(e))
            });
        });
    }
}

module.exports = {
    UpdateChecker
};
