// Disable eval()
window.eval = function () {
    throw new Error("eval() is disabled for security reasons.");
};
// Security helper :)
window._escapeHtml = text => {
    let map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    // Coerce non-strings (numbers/booleans/undefined/null) before escaping
    return String(text == null ? "" : text).replace(/[&<>"']/g, m => {return map[m];});
};
window._encodePathURI = uri => {
    return encodeURI(uri).replace(/#/g, "%23");
};
window._purifyCSS = str => {
    if (typeof str === "undefined") return "";
    if (typeof str !== "string") {
        str = str.toString();
    }
    return str.replace(/[<]/g, "");
};
// Sanitize a single CSS *value* (font name / color) before interpolating it into
// a <style> block. Legitimate values never contain these characters, but a
// third-party theme file could otherwise break out of the declaration.
window._sanitizeCSSValue = str => {
    if (str == null) return "";
    return String(str).replace(/[<>{};`\\"'\r\n]/g, "");
};
window._delay = ms => {
    return new Promise((resolve, reject) => {
        setTimeout(resolve, ms);
    });
};

// Robust JSON config reader: a corrupted/half-written config file must not brick
// startup. On parse failure the broken file is preserved as "<file>.bak" and the
// caller's default is written back so the next launch is healthy again.
window._readJsonConfig = (file, fallback) => {
    let raw = null;
    try {
        if (fs.existsSync(file)) {
            raw = fs.readFileSync(file, {encoding: "utf-8"});
            return JSON.parse(raw);
        }
    } catch (e) {
        console.warn(`Invalid config file ${file}, restoring defaults:`, e && e.message ? e.message : e);
        try {
            if (typeof raw === "string") fs.writeFileSync(file + ".bak", raw, "utf-8");
        } catch (err) {
            // best effort only
        }
    }
    try {
        fs.writeFileSync(file, JSON.stringify(fallback, "", 4), "utf-8");
    } catch (e) {
        console.warn(`Could not write default config ${file}:`, e && e.message ? e.message : e);
    }
    return fallback;
};

// Initiate basic error handling
window.onerror = (msg, path, line, col, error) => {
    try {
        document.getElementById("boot_screen").innerHTML += `${window._escapeHtml(error)} :  ${window._escapeHtml(msg)}<br/>==> at ${window._escapeHtml(path)}  ${line}:${col}`;
    } catch (e) {}
    // Surface renderer errors to the main process log for diagnosis
    try {
        if (window.__edex) window.__edex.ipc.send("log", "error", `[renderer] ${error} : ${msg} at ${path}:${line}`);
    } catch (e) {}
};
window.addEventListener("unhandledrejection", ev => {
    try {
        if (window.__edex) {
            const reason = ev && ev.reason;
            const detail = (reason && reason.stack) ? reason.stack : reason;
            window.__edex.ipc.send("log", "error", `[renderer] unhandledrejection: ${detail}`);
        }
    } catch (e) {}
});

// Renderer runs sandboxed (contextIsolation, no nodeIntegration). All Node
// access goes through the curated bridge exposed by preload.js as window.__edex.
const path = window.__edex.path;
const fs = window.__edex.fs;
const os = window.__edex.os;
const ipc = window.__edex.ipc;
const services = window.__edex.services;
const helpers = window.__edex.helpers;

let settingsDir, themesDir, keyboardsDir, fontsDir, settingsFile, shortcutsFile, lastWindowStateFile, layoutFile, profilesDir;

async function initPaths() {
    settingsDir = await services.app.getPath("userData");
    themesDir = path.join(settingsDir, "themes");
    keyboardsDir = path.join(settingsDir, "keyboards");
    fontsDir = path.join(settingsDir, "fonts");
    settingsFile = path.join(settingsDir, "settings.json");
    shortcutsFile = path.join(settingsDir, "shortcuts.json");
    lastWindowStateFile = path.join(settingsDir, "lastWindowState.json");
    layoutFile = path.join(settingsDir, "layout.json");
    profilesDir = path.join(settingsDir, "profiles");

    // Declarative layout: which module lives in which column, column widths and
    // terminal width. A missing file means "use the historical default layout";
    // a malformed file is normalised (unknown modules dropped, widths clamped)
    // instead of blank-screening the UI.
    window.layout = (function () {
        const raw = window._readJsonConfig(layoutFile, null);
        if (raw === null) {
            // First run: write the defaults out so the file is discoverable/editable.
            try {
                fs.writeFileSync(layoutFile, JSON.stringify(window.EDEX_LAYOUT.DEFAULT_LAYOUT, "", 4), "utf-8");
            } catch (e) {
                console.warn("Could not write default layout.json:", e && e.message ? e.message : e);
            }
            return JSON.parse(JSON.stringify(window.EDEX_LAYOUT.DEFAULT_LAYOUT));
        }
        const result = window.EDEX_LAYOUT.normalize(raw);
        result.warnings.forEach(w => console.warn("[layout] " + w));
        window.layoutWarnings = result.warnings;
        return result.layout;
    })();

    // Load config (tolerant: a corrupted file falls back to defaults instead of
    // aborting the whole UI boot). The defaults come from the main process so
    // there is exactly one definition of them.
    const cfgDefaults = await services.config.defaults().catch(e => {
        console.warn("Could not fetch default config from main:", e && e.message ? e.message : e);
        return null;
    });
    const FALLBACK_SETTINGS = {
        shell: (process.platform === "win32") ? "powershell.exe" : "bash",
        shellArgs: '',
        cwd: settingsDir,
        keyboard: "en-US",
        theme: "tron",
        termFontSize: 15,
        audio: true,
        audioVolume: 1.0,
        disableFeedbackAudio: false,
        clockHours: 24,
        pingAddr: "1.1.1.1",
        port: 3000,
        nointro: false,
        nocursor: false,
        forceFullscreen: true,
        allowWindowed: false,
        excludeThreadsFromToplist: true,
        hideDotfiles: false,
        fsListView: false,
        experimentalGlobeFeatures: false,
        experimentalFeatures: false
    };
    window.settings = window._readJsonConfig(settingsFile, (cfgDefaults && cfgDefaults.settings) || FALLBACK_SETTINGS);
    window.shortcuts = window._readJsonConfig(shortcutsFile, (cfgDefaults && cfgDefaults.shortcuts) || []);

    // Merge shortcuts added by newer versions into an existing user config, so
    // upgrades pick up new actions (e.g. SCREENSHOT) without deleting the file.
    if (cfgDefaults && Array.isArray(cfgDefaults.shortcuts) && Array.isArray(window.shortcuts)) {
        const known = new Set(window.shortcuts.map(s => s && s.action));
        let added = 0;
        cfgDefaults.shortcuts.forEach(def => {
            if (!known.has(def.action)) {
                window.shortcuts.push(def);
                added++;
            }
        });
        if (added > 0) {
            try {
                fs.writeFileSync(shortcutsFile, JSON.stringify(window.shortcuts, "", 4), "utf-8");
                console.log(`Added ${added} new default shortcut(s) to shortcuts.json`);
            } catch (e) {
                console.warn("Could not persist new shortcuts:", e && e.message ? e.message : e);
            }
        }
    }
    window.lastWindowState = window._readJsonConfig(lastWindowStateFile,
        (cfgDefaults && cfgDefaults.lastWindowState) || { useFullscreen: true });

    // Load CLI parameters
    let argv = await services.app.getArgv();
    window.settings.nointroOverride = argv.includes("--nointro");
    window.settings.nocursorOverride = argv.includes("--nocursor");

    // Retrieve theme override (hotswitch)
    ipc.once("getThemeOverride", (theme) => {
        if (theme !== null) {
            window.settings.theme = theme;
            window.settings.nointroOverride = true;
        }
        // A broken/unknown theme must not abort the boot: fall back to the
        // built-in default before giving up.
        const themeNames = [window.settings.theme, "tron", "apollo"];
        let loaded = false;
        for (const name of themeNames) {
            try {
                _loadTheme(JSON.parse(fs.readFileSync(path.join(themesDir, name + ".json"), "utf-8")));
                window.settings.theme = name;
                loaded = true;
                break;
            } catch (e) {
                console.warn(`Theme "${name}" could not be loaded:`, e && e.message ? e.message : e);
            }
        }
        if (!loaded) console.error("No usable theme found, keeping current styles.");
    });
    ipc.send("getThemeOverride");
    // Same for keyboard override/hotswitch
    ipc.once("getKbOverride", (layout) => {
        if (layout !== null) {
            window.settings.keyboard = layout;
            window.settings.nointroOverride = true;
        }
    });
    ipc.send("getKbOverride");
}

initPaths();

// Load UI theme
window._loadTheme = theme => {

    if (document.querySelector("style.theming")) {
        document.querySelector("style.theming").remove();
    }

    // Load fonts
    let mainFont = new FontFace(theme.cssvars.font_main, `url("${path.join(fontsDir, theme.cssvars.font_main.toLowerCase().replace(/ /g, '_')+'.woff2').replace(/\\/g, '/')}")`);
    let lightFont = new FontFace(theme.cssvars.font_main_light, `url("${path.join(fontsDir, theme.cssvars.font_main_light.toLowerCase().replace(/ /g, '_')+'.woff2').replace(/\\/g, '/')}")`);
    let termFont = new FontFace(theme.terminal.fontFamily, `url("${path.join(fontsDir, theme.terminal.fontFamily.toLowerCase().replace(/ /g, '_')+'.woff2').replace(/\\/g, '/')}")`);

    document.fonts.add(mainFont);
    document.fonts.load("12px "+theme.cssvars.font_main);
    document.fonts.add(lightFont);
    document.fonts.load("12px "+theme.cssvars.font_main_light);
    document.fonts.add(termFont);
    document.fonts.load("12px "+theme.terminal.fontFamily);

    document.querySelector("head").innerHTML += `<style class="theming">
    :root {
        --font_main: "${window._sanitizeCSSValue(theme.cssvars.font_main)}";
        --font_main_light: "${window._sanitizeCSSValue(theme.cssvars.font_main_light)}";
        --font_mono: "${window._sanitizeCSSValue(theme.terminal.fontFamily)}";
        --color_r: ${window._sanitizeCSSValue(theme.colors.r)};
        --color_g: ${window._sanitizeCSSValue(theme.colors.g)};
        --color_b: ${window._sanitizeCSSValue(theme.colors.b)};
        --color_black: ${window._sanitizeCSSValue(theme.colors.black)};
        --color_light_black: ${window._sanitizeCSSValue(theme.colors.light_black)};
        --color_grey: ${window._sanitizeCSSValue(theme.colors.grey)};

        /* Used for error and warning modals */
        --color_red: ${window._sanitizeCSSValue(theme.colors.red) || "red"};
        --color_yellow: ${window._sanitizeCSSValue(theme.colors.yellow) || "yellow"};
    }

    body {
        font-family: var(--font_main), sans-serif;
        cursor: ${(window.settings.nocursorOverride || window.settings.nocursor) ? "none" : "default"} !important;
    }

    * {
   	   ${(window.settings.nocursorOverride || window.settings.nocursor) ? "cursor: none !important;" : ""}
	}

    ${window._purifyCSS(theme.injectCSS || "")}
    </style>`;

    window.theme = theme;
    window.theme.r = theme.colors.r;
    window.theme.g = theme.colors.g;
    window.theme.b = theme.colors.b;

    // Hot switching: re-style live modules instead of reloading the page.
    // A reload tears down the terminal (new websocket, lost scrollback) so every
    // theme change used to feel like a restart.
    if (typeof window._restyleModules === "function") {
        try { window._restyleModules(theme); } catch (e) {
            console.warn("Theme restyle failed for live modules:", e && e.message ? e.message : e);
        }
    }
};

// Re-apply theme-dependent styling on already-instantiated modules. Each module
// owns its own DOM/canvas, so a theme swap has to reach them individually.
window._restyleModules = theme => {
    const rgb = `rgb(${theme.r},${theme.g},${theme.b})`;

    // xterm: colours + font come from the theme object
    Object.keys(window.term || {}).forEach(key => {
        const t = window.term[key];
        if (!t || !t.term || !t.term.options) return;
        try {
            t.term.options.theme = {
                foreground: theme.terminal.foreground,
                background: theme.terminal.background,
                cursor: theme.terminal.cursor,
                cursorAccent: theme.terminal.cursorAccent,
                selection: theme.terminal.selection
            };
        } catch (e) { /* terminal disposed */ }
    });

    // Smoothie charts (cpuinfo / conninfo) draw with an explicit stroke colour.
    // The colour lives on each series' copy of the presentation options, which is
    // what SmoothieChart reads at draw time (`chart.seriesSet[i].options`).
    const restyleChart = chart => {
        if (!chart || !Array.isArray(chart.seriesSet)) return;
        chart.seriesSet.forEach(s => {
            if (s && s.options) s.options.strokeStyle = rgb;
        });
    };
    Object.keys(window.mods || {}).forEach(key => {
        const mod = window.mods[key];
        if (!mod) return;
        (mod.charts || []).forEach(restyleChart);
        // Modules may expose their own restyle hook (filesystem icon tint)
        if (typeof mod.restyle === "function") {
            try { mod.restyle(theme); } catch (e) {
                console.warn(`Module "${key}" restyle failed:`, e && e.message ? e.message : e);
            }
        }
    });

    // The 3D globe bakes its colours into the encom-globe instance at construction
    // (baseColor / markerColor / pinColor), and rebuilding it mid-session would
    // drop the live connection pins. Its palette therefore follows a reload — this
    // is the one module that does not hot-switch, and we say so instead of lying.
    // (Guarded: _loadTheme also runs during boot, before window.mods exists.)
    if (window.mods && window.mods.globe && window.mods.globe.globe) {
        window.globeThemeStale = true;
    }
};

// Switch theme without reloading the page: reads themes/<name>.json and applies it.
// Returns true on success so callers (probe, command palette) can assert on it.
window.applyThemeByName = name => {
    try {
        const file = path.join(themesDir, String(name).replace(/\.json$/, "") + ".json");
        const theme = JSON.parse(fs.readFileSync(file, "utf-8"));
        _loadTheme(theme);
        window.settings.theme = name;
        return true;
    } catch (e) {
        console.warn("applyThemeByName failed:", e && e.message ? e.message : e);
        return false;
    }
};

// ── Profiles ────────────────────────────────────────────────────────────────
// A profile is a named bundle of layout + theme + keyboard, stored as
// userData/profiles/<name>.json. Switching applies the theme live; layout and
// keyboard need the module set / keymap rebuilt, so those take a restart —
// the UI says which is which rather than silently half-applying.
window.listProfiles = () => {
    try {
        if (!fs.existsSync(profilesDir)) return [];
        return fs.readdirSync(profilesDir)
            .filter(f => f.endsWith(".json"))
            .map(f => f.replace(/\.json$/, ""));
    } catch (e) {
        console.warn("listProfiles failed:", e && e.message ? e.message : e);
        return [];
    }
};

window.readProfile = name => {
    try {
        const file = path.join(profilesDir, String(name).replace(/\.json$/, "") + ".json");
        const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
        return {
            name,
            theme: raw.theme || window.settings.theme,
            keyboard: raw.keyboard || window.settings.keyboard,
            layout: raw.layout || null,
            modules: raw.modules || {}
        };
    } catch (e) {
        console.warn(`readProfile("${name}") failed:`, e && e.message ? e.message : e);
        return null;
    }
};

window.saveProfile = (name, payload) => {
    try {
        if (!fs.existsSync(profilesDir)) fs.mkdirSync(profilesDir, { recursive: true });
        const file = path.join(profilesDir, String(name).replace(/\.json$/, "") + ".json");
        fs.writeFileSync(file, JSON.stringify(payload, "", 4), "utf-8");
        return true;
    } catch (e) {
        console.warn(`saveProfile("${name}") failed:`, e && e.message ? e.message : e);
        return false;
    }
};

// Apply a profile: theme hot-switches; layout is written to layout.json so the
// next launch honours it; the keyboard layout is recorded in settings.json.
window.applyProfile = name => {
    const p = window.readProfile(name);
    if (!p) return false;

    const applied = { theme: false, layout: false, keyboard: false, restartRequired: false };

    if (p.theme && typeof window.applyThemeByName === "function") {
        applied.theme = window.applyThemeByName(p.theme);
        if (applied.theme) window.settings.theme = p.theme;
    }
    if (p.layout) {
        const result = window.EDEX_LAYOUT.normalize(p.layout);
        window.layout = result.layout;
        try {
            fs.writeFileSync(layoutFile, JSON.stringify(result.layout, "", 4), "utf-8");
            applied.layout = true;
            // Column widths can be applied live, module membership cannot.
            if (typeof window.applyLayoutGeometry === "function") window.applyLayoutGeometry();
            const placed = result.layout.columns.left.modules.concat(result.layout.columns.right.modules);
            const live = Object.keys(window.mods || {});
            applied.restartRequired = live.some(m => placed.indexOf(m) === -1) || placed.some(m => live.indexOf(m) === -1);
        } catch (e) {
            console.warn("applyProfile: layout write failed:", e && e.message ? e.message : e);
        }
    }
    if (p.keyboard && p.keyboard !== window.settings.keyboard) {
        window.settings.keyboard = p.keyboard;
        applied.keyboard = true;
        applied.restartRequired = true;
    }
    if (typeof window.saveSettingsQuietly === "function") window.saveSettingsQuietly();
    return applied;
};

// Persist settings.json without the "written to disk" status line (used when a
// profile or shortcut changes them programmatically).
window.saveSettingsQuietly = () => {
    try {
        fs.writeFileSync(settingsFile, JSON.stringify(window.settings, "", 4), "utf-8");
        return true;
    } catch (e) {
        console.warn("Could not write settings.json:", e && e.message ? e.message : e);
        return false;
    }
};

// Profile picker: lists userData/profiles/*.json, applies one, and can snapshot
// the current look into a new profile (so a user can save "my setup").
window.openProfilePicker = () => {
    if (document.getElementById("profilePicker")) return;
    const profiles = window.listProfiles();
    const current = window.settings.profile || "(none)";

    const rows = profiles.length === 0
        ? `<tr><td colspan="2"><i>No profiles yet. Save the current setup to create one.</i></td></tr>`
        : profiles.map(p => `<tr>
                <td><strong>${window._escapeHtml(p)}</strong>${p === current ? " <i>(active)</i>" : ""}</td>
                <td><button data-profile="${window._escapeHtml(p)}">Apply</button></td>
            </tr>`).join("");

    new Modal({
        type: "custom",
        title: "Profiles",
        html: `<table id="profilePicker">
                    <tr><th>Profile</th><th>Action</th></tr>
                    ${rows}
                </table>
                <br>
                <label for="profileNewName">Save current setup as:</label>
                <input type="text" id="profileNewName" placeholder="e.g. work, streaming, minimal">
                <h6 id="profileStatus">Folder: ${window._escapeHtml(profilesDir)}</h6>`,
        buttons: [
            {label: "Delete", action: () => { /* handled per-row */ }},
            {label: "Close", action: () => {}}
        ]
    }, () => { window.keyboard.attach(); });

    document.querySelectorAll("#profilePicker button[data-profile]").forEach(btn => {
        btn.addEventListener("click", () => {
            const name = btn.getAttribute("data-profile");
            const result = window.applyProfile(name);
            window.settings.profile = name;
            window.saveSettingsQuietly();
            const status = document.getElementById("profileStatus");
            if (status) {
                status.innerText = result
                    ? `Applied "${name}"` + (result.restartRequired ? " (restart for module/keyboard changes)" : "")
                    : `Could not apply "${name}"`;
            }
        });
    });

    const nameInput = document.getElementById("profileNewName");
    if (nameInput) {
        nameInput.addEventListener("change", () => {
            const name = nameInput.value.trim();
            if (!name) return;
            const ok = window.saveProfile(name, {
                theme: window.settings.theme,
                keyboard: window.settings.keyboard,
                layout: window.layout,
                modules: window.layout.modules || {}
            });
            const status = document.getElementById("profileStatus");
            if (status) status.innerText = ok ? `Saved profile "${name}" — reopen to apply` : `Could not save "${name}"`;
        });
    }
};

function initGraphicalErrorHandling() {
    window.edexErrorsModals = [];
    window.onerror = (msg, path, line, col, error) => {
        let errorModal = new Modal({
            type: "error",
            title: window._escapeHtml(error),
            message: `${window._escapeHtml(msg)}<br/>        at ${window._escapeHtml(path)}  ${line}:${col}`
        });
        window.edexErrorsModals.push(errorModal);

        ipc.send("log", "error", `${error}: ${msg}`);
        ipc.send("log", "debug", `at ${path} ${line}:${col}`);
    };
}

function waitForFonts() {
    return new Promise(resolve => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            resolve();
        };
        // Safety timeout: never hang the UI on font loading (headless/offline)
        setTimeout(finish, 4000);

        if (document.readyState !== "complete" || document.fonts.status !== "loaded") {
            document.addEventListener("readystatechange", () => {
                if (document.readyState === "complete") {
                    if (document.fonts.status === "loaded") {
                        finish();
                    } else {
                        document.fonts.onloadingdone = () => {
                            if (document.fonts.status === "loaded") finish();
                        };
                    }
                }
            });
        } else {
            finish();
        }
    });
}

// A proxy function used to add multithreading to systeminformation calls - see backend process manager @ _multithread.js
function initSystemInformationProxy() {

    // Central polling policy. Previously every module ran its own setInterval at
    // its own period (9 timers, ~7 si calls/second, always at full speed even
    // when the window was hidden or unfocused). Modules now ask the scheduler for
    // a cadence and the scheduler backs off when nobody is looking.
    const POLL = {
        foreground: 1,     // multiplier at normal speed
        blurred: 3,        // window not focused
        hidden: 8          // minimized / on another workspace
    };
    window._pollState = { mode: "foreground", multiplier: 1, hidden: false, focused: true };

    function currentMultiplier() {
        if (window._pollState.hidden) return POLL.hidden;
        if (!window._pollState.focused) return POLL.blurred;
        return POLL.foreground;
    }

    window.edexPollScale = () => currentMultiplier();

    function applyFocusState() {
        window._pollState.hidden = document.hidden === true;
        window._pollState.focused = document.hasFocus ? document.hasFocus() : true;
        const m = currentMultiplier();
        if (window._pollState.multiplier !== m) {
            window._pollState.multiplier = m;
            window._pollState.mode = window._pollState.hidden ? "hidden" : (window._pollState.focused ? "foreground" : "blurred");
        }
    }
    applyFocusState();
    document.addEventListener("visibilitychange", applyFocusState);
    window.addEventListener("focus", applyFocusState);
    window.addEventListener("blur", applyFocusState);

    // Timer registry: modules register a "tick" interval; the scheduler fires
    // them at interval * multiplier, so state changes take effect immediately
    // without touching each module's own code.
    window._pollTimers = [];
    window.registerPollTimer = (fn, intervalMs) => {
        const entry = { fn, intervalMs, elapsed: 0, paused: false };
        window._pollTimers.push(entry);
        return entry;
    };
    window.clearPollTimer = entry => {
        const i = window._pollTimers.indexOf(entry);
        if (i !== -1) window._pollTimers.splice(i, 1);
    };

    let lastSchedulerTick = Date.now();
    setInterval(() => {
        const now = Date.now();
        const delta = now - lastSchedulerTick;
        lastSchedulerTick = now;
        const mult = currentMultiplier();
        for (const entry of window._pollTimers) {
            if (entry.paused) continue;
            entry.elapsed += delta;
            if (entry.elapsed >= entry.intervalMs * mult) {
                entry.elapsed = 0;
                try { entry.fn(); } catch (e) { console.warn("poll timer failed:", e && e.message ? e.message : e); }
            }
        }
    }, 200);

    window.si = new Proxy({}, {
        apply: () => {throw new Error("Cannot use sysinfo proxy directly as a function")},
        set: () => {throw new Error("Cannot set a property on the sysinfo proxy")},
        get: (target, prop, receiver) => {
            return function(...args) {
                let callback = (typeof args[args.length - 1] === "function") ? true : false;

                return new Promise((resolve, reject) => {
                    let id = helpers.nanoid();
                    // A failed/dropped worker reply must still settle the promise,
                    // otherwise the calling module silently stops updating forever.
                    // 30s (not 10s): a cold `networkInterfaces` on Windows takes ~4s,
                    // and at startup several slow calls queue behind each other.
                    const timer = setTimeout(() => {
                        ipc.off && ipc.off("systeminformation-reply-" + id);
                        resolve(null);
                    }, 30000);
                    ipc.once("systeminformation-reply-"+id, (res) => {
                        clearTimeout(timer);
                        if (callback) {
                            args[args.length - 1](res);
                        }
                        resolve(res);
                    });
                    ipc.send("systeminformation-call", prop, id, ...args);
                });
            };
        }
    });
}

let i = 0;
let edexVersion = "";
window.edexVersion = edexVersion;
// Boot sequence starts once config paths are resolved asynchronously
initPaths().then(async () => {
    // Init audio now that window.settings is available
    window.audioManager = new AudioManager();

    // See #223
    services.app.focus();
    edexVersion = await services.app.getVersion();
    window.edexVersion = edexVersion;

    // Global shortcuts need the shortcuts list, loaded during initPaths
    window.registerKeyboardShortcuts();

    if (window.settings.nointro || window.settings.nointroOverride) {
        initGraphicalErrorHandling();
        initSystemInformationProxy();
        document.getElementById("boot_screen").remove();
        document.body.setAttribute("class", "");
        waitForFonts().then(initUI);
    } else {
        displayLine();
    }
}).catch(e => {
    document.getElementById("boot_screen").innerHTML += `Failed to initialize: ${window._escapeHtml(e)}<br/>`;
});

// Startup boot log
function displayLine() {
    let bootScreen = document.getElementById("boot_screen");
    // `__dirname` does not exist in the sandboxed renderer; use the bridge-provided base path
    let log = fs.readFileSync(path.join(window.__edexFsBase, "assets", "misc", "boot_log.txt"), "utf-8").split('\n');

    function isArchUser() {
        return os.platform() === "linux"
                && fs.existsSync("/etc/os-release")
                && fs.readFileSync("/etc/os-release").toString().includes("arch");
    }

    if (typeof log[i] === "undefined") {
        setTimeout(displayTitleScreen, 300);
        return;
    }

    if (log[i] === "Boot Complete") {
        window.audioManager.granted.play();
    } else {
        window.audioManager.stdout.play();
    }
    bootScreen.innerHTML += log[i]+"<br/>";
    i++;

    switch(true) {
        case i === 2:
            bootScreen.innerHTML += `eDEX-UI Kernel version ${edexVersion} boot at ${Date().toString()}; root:xnu-1699.22.73~1/RELEASE_X86_64`;
        case i === 4:
            setTimeout(displayLine, 500);
            break;
        case i > 4 && i < 25:
            setTimeout(displayLine, 30);
            break;
        case i === 25:
            setTimeout(displayLine, 400);
            break;
        case i === 42:
            setTimeout(displayLine, 300);
            break;
        case i > 42 && i < 82:
            setTimeout(displayLine, 25);
            break;
        case i === 83:
            if (isArchUser())
                bootScreen.innerHTML += "btw i use arch<br/>";
            setTimeout(displayLine, 25);
            break;
        case i >= log.length-2 && i < log.length:
            setTimeout(displayLine, 300);
            break;
        default:
            setTimeout(displayLine, Math.pow(1 - (i/1000), 3)*25);
    }
}

// Show "logo" and background grid
async function displayTitleScreen() {
    let bootScreen = document.getElementById("boot_screen");
    if (bootScreen === null) {
        bootScreen = document.createElement("section");
        bootScreen.setAttribute("id", "boot_screen");
        bootScreen.setAttribute("style", "z-index: 9999999");
        document.body.appendChild(bootScreen);
    }
    bootScreen.innerHTML = "";
    window.audioManager.theme.play();

    await _delay(400);

    document.body.setAttribute("class", "");
    bootScreen.setAttribute("class", "center");
    bootScreen.innerHTML = "<h1>eDEX-UI</h1>";
    let title = document.querySelector("section > h1");

    await _delay(200);

    document.body.setAttribute("class", "solidBackground");

    await _delay(100);

    title.setAttribute("style", `background-color: rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});border-bottom: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(300);

    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(100);

    title.setAttribute("style", "");
    title.setAttribute("class", "glitch");

    await _delay(500);

    document.body.setAttribute("class", "");
    title.setAttribute("class", "");
    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(1000);
    if (window.term) {
        bootScreen.remove();
        return true;
    }
    initGraphicalErrorHandling();
    initSystemInformationProxy();
    waitForFonts().then(() => {
        bootScreen.remove();
        initUI();
    });
}

// Returns the user's desired display name
async function getDisplayName() {
    let user = settings.username || null;
    if (user)
        return user;

    try {
        user = await services.username();
    } catch (e) {}

    return user;
}

// Create the UI's html structure and initialize the terminal client and the keyboard
async function initUI() {
    document.body.innerHTML += `<section class="mod_column" id="mod_column_left">
        <h3 class="title"><p>PANEL</p><p>SYSTEM</p></h3>
    </section>
    <section id="main_shell" style="height:0%;width:0%;opacity:0;margin-bottom:30vh;" augmented-ui="bl-clip tr-clip exe">
        <h3 class="title" style="opacity:0;"><p>TERMINAL</p><p>MAIN SHELL</p></h3>
        <h1 id="main_shell_greeting"></h1>
    </section>
    <section class="mod_column" id="mod_column_right">
        <h3 class="title"><p>PANEL</p><p>NETWORK</p></h3>
    </section>`;

    await _delay(10);

    window.audioManager.expand.play();
    document.getElementById("main_shell").setAttribute("style", "height:0%;margin-bottom:30vh;");

    await _delay(500);

    document.getElementById("main_shell").setAttribute("style", "margin-bottom: 30vh;");
    document.querySelector("#main_shell > h3.title").setAttribute("style", "");

    await _delay(700);

    document.getElementById("main_shell").setAttribute("style", "opacity: 0;");
    document.body.innerHTML += `
    <section id="filesystem" style="width: 0px;" class="${window.settings.hideDotfiles ? "hideDotfiles" : ""} ${window.settings.fsListView ? "list-view" : ""}">
    </section>
    <section id="keyboard" style="opacity:0;">
    </section>`;
    window.keyboard = new Keyboard({
        layout: path.join(keyboardsDir, settings.keyboard+".json"),
        container: "keyboard"
    });

    await _delay(10);

    document.getElementById("main_shell").setAttribute("style", "");

    await _delay(270);

    let greeter = document.getElementById("main_shell_greeting");

    getDisplayName().then(user => {
        if (user) {
            greeter.innerHTML += `Welcome back, <em>${window._escapeHtml(user)}</em>`;
        } else {
            greeter.innerHTML += "Welcome back";
        }
    });

    greeter.setAttribute("style", "opacity: 1;");

    document.getElementById("filesystem").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("class", "animation_state_1");
    window.audioManager.keyboard.play();

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "animation_state_1 animation_state_2");

    await _delay(1000);

    greeter.setAttribute("style", "opacity: 0;");

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "");

    await _delay(400);

    greeter.remove();

    // Initialize modules (each isolated so one failure doesn't break the UI)
    window.mods = {};

    const initModule = (name, factory) => {
        try {
            window.mods[name] = factory();
        } catch (e) {
            console.warn(`Module "${name}" failed to initialize:`, e && e.message ? e.message : e);
        }
    };

    // A visible window draws constantly, and the heaviest modules (3D globe,
    // per-core charts) repaint on every poll tick even when nobody can see them.
    // Suspend their timers while the page is hidden, resume when it is visible
    // again — this is what makes "minimized eDEX-UI" stop burning CPU.
    window._setModulesPaused = paused => {
        (window._pollTimers || []).forEach(entry => { entry.paused = paused; });
        Object.keys(window.mods || {}).forEach(key => {
            const mod = window.mods[key];
            if (!mod) return;
            try {
                if (paused && typeof mod.pause === "function") mod.pause();
                if (!paused && typeof mod.resume === "function") mod.resume();
            } catch (e) {
                console.warn(`Module "${key}" pause/resume failed:`, e && e.message ? e.message : e);
            }
        });
        // Evidence for the perf work: this shows up in the main-process log so a
        // "why is eDEX still busy while minimized" report can be checked.
        try { ipc.send("log", "info", `[perf] modules ${paused ? "paused" : "resumed"} (hidden=${document.hidden})`); } catch (e) {}
    };
    document.addEventListener("visibilitychange", () => {
        window._setModulesPaused(document.hidden === true);
    });

    // The renderer does not get `visibilitychange` when the window is minimized on
    // this Electron build (measured: 0 events), so the main process reports
    // minimize/hide/blur explicitly. Both sources feed the same pause switch.
    if (services.win.onHidden) services.win.onHidden(() => {
        window._pollState.hidden = true;
        window._setModulesPaused(true);
    });
    if (services.win.onVisible) services.win.onVisible(() => {
        window._pollState.hidden = false;
        window._setModulesPaused(document.hidden === true);
    });
    if (services.win.onBlur) services.win.onBlur(() => { window._pollState.focused = false; });
    if (services.win.onFocus) services.win.onFocus(() => { window._pollState.focused = true; });

    // Modules are instantiated from the declarative layout instead of a hard-coded
    // list: column membership, order and visibility all come from layout.json.
    // An unknown/misspelled module name was already filtered by the normaliser,
    // and a factory that throws is isolated (the rest of the UI keeps working).
    const MODULE_FACTORIES = {
        clock: (parent) => new Clock(parent),
        sysinfo: (parent) => new Sysinfo(parent),
        hardwareInspector: (parent) => new HardwareInspector(parent),
        cpuinfo: (parent) => new Cpuinfo(parent),
        ramwatcher: (parent) => new RAMwatcher(parent),
        toplist: (parent) => new Toplist(parent),
        netstat: (parent) => new Netstat(parent),
        globe: (parent) => new LocationGlobe(parent),
        conninfo: (parent) => new Conninfo(parent)
    };

    const applyLayoutGeometry = () => {
        const layout = window.layout;
        const root = document.documentElement;
        const left = layout.columns.left.width;
        const right = layout.columns.right.width;
        const term = layout.terminal.width;
        // Inline values beat the stylesheet, so no CSS edit is needed.
        root.style.setProperty("--edex-col-left-width", left + "%");
        root.style.setProperty("--edex-col-right-width", right + "%");
        root.style.setProperty("--edex-term-width", term + "%");
        const leftEl = document.getElementById("mod_column_left");
        const rightEl = document.getElementById("mod_column_right");
        const shellEl = document.getElementById("main_shell");
        if (leftEl) leftEl.style.width = left + "%";
        if (rightEl) rightEl.style.width = right + "%";
        if (shellEl) shellEl.style.width = term + "%";
        if (window.term && window.term[window.currentTerm] && typeof window.term[window.currentTerm].fit === "function") {
            try { window.term[window.currentTerm].fit(); } catch (e) { /* not ready yet */ }
        }
    };
    window.applyLayoutGeometry = applyLayoutGeometry;

    const placeModules = () => {
        const layout = window.layout;
        const columnIds = { left: "mod_column_left", right: "mod_column_right" };
        for (const col of ["left", "right"]) {
            for (const name of layout.columns[col].modules) {
                const factory = MODULE_FACTORIES[name];
                if (!factory) {
                    console.warn(`[layout] no factory for module "${name}"`);
                    continue;
                }
                // Parent column is passed in, so a module moves columns purely by
                // editing layout.json — no code change required.
                initModule(name, () => factory(columnIds[col]));
            }
        }
        applyLayoutGeometry();
    };

    placeModules();

    // Fade-in animations
    document.querySelectorAll(".mod_column").forEach(e => {
        e.setAttribute("class", "mod_column activated");
    });
    let i = 0;
    let left = document.querySelectorAll("#mod_column_left > div");
    let right = document.querySelectorAll("#mod_column_right > div");
    let x = setInterval(() => {
        if (!left[i] && !right[i]) {
            clearInterval(x);
        } else {
            window.audioManager.panels.play();
            if (left[i]) {
                left[i].setAttribute("style", "animation-play-state: running;");
            }
            if (right[i]) {
                right[i].setAttribute("style", "animation-play-state: running;");
            }
            i++;
        }
    }, 500);

    await _delay(100);

    // Initialize the terminal
    let shellContainer = document.getElementById("main_shell");
    shellContainer.innerHTML += `
        <ul id="main_shell_tabs">
            <li id="shell_tab0" class="active"><p>MAIN SHELL</p></li>
            <li id="shell_tab1"><p>EMPTY</p></li>
            <li id="shell_tab2"><p>EMPTY</p></li>
            <li id="shell_tab3"><p>EMPTY</p></li>
            <li id="shell_tab4"><p>EMPTY</p></li>
        </ul>
        <div id="main_shell_innercontainer">
            <pre id="terminal0" class="active"></pre>
            <pre id="terminal1"></pre>
            <pre id="terminal2"></pre>
            <pre id="terminal3"></pre>
            <pre id="terminal4"></pre>
        </div>`;
    // Bind tab clicks via a delegated listener (removes inline onclick, see #S3)
    document.getElementById("main_shell_tabs").addEventListener("click", e => {
        let li = e.target.closest("li[id^='shell_tab']");
        if (li) {
            let num = Number(li.id.replace("shell_tab", ""));
            if (!isNaN(num)) window.focusShellTab(num);
        }
    });
    window.term = {
        0: new Terminal({
            role: "client",
            parentId: "terminal0",
            port: window.settings.port || 3000
        })
    };
    window.currentTerm = 0;
    window.term[0].onprocesschange = p => {
        document.getElementById("shell_tab0").innerHTML = `<p>MAIN - ${window._escapeHtml(p)}</p>`;
    };
    // Prevent losing hardware keyboard focus on the terminal when using touch keyboard
    window.onmouseup = e => {
        if (!window.keyboard.linkedToTerm) return;
        // Only refocus the terminal if focus isn't already inside it and the
        // click didn't land on an interactive element (input/select/modal).
        let t = window.term[window.currentTerm];
        if (!t || !t.term) return;
        let ae = document.activeElement;
        let clickedInsideTerm = e.target && (e.target.closest ? e.target.closest(".xterm") : false);
        let clickedInteractive = e.target && e.target.tagName && /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName);
        if (clickedInsideTerm || clickedInteractive) return;
        if (!(ae && ae.closest && ae.closest(".xterm"))) {
            t.term.focus();
        }
    };
    window.term[0].term.writeln("\033[1m"+`Welcome to eDEX-UI v${edexVersion} - Electron v${window.__edex.versions.electron}`+"\033[0m");

    await _delay(100);

    window.fsDisp = new FilesystemDisplay({
        parentId: "filesystem"
    });

    await _delay(200);

    document.getElementById("filesystem").setAttribute("style", "opacity: 1;");

    // Resend terminal CWD to fsDisp if we're hot reloading
    if (window.performance.navigation.type === 1) {
        window.term[window.currentTerm].resendCWD();
    }

    await _delay(200);

    window.updateCheck = new UpdateChecker();
}

window.themeChanger = theme => {
    // Hot-switch when possible: reloading tears down the terminal websocket and
    // loses scrollback, so it is only kept as a fallback for a broken theme file.
    if (typeof window.applyThemeByName === "function" && window.applyThemeByName(theme)) {
        ipc.send("setThemeOverride", theme);
        return true;
    }
    ipc.send("setThemeOverride", theme);
    setTimeout(() => {
        window.location.reload(true);
    }, 100);
    return false;
};

window.remakeKeyboard = layout => {
    document.getElementById("keyboard").innerHTML = "";
    window.keyboard = new Keyboard({
        layout: path.join(keyboardsDir, layout+".json" || settings.keyboard+".json"),
        container: "keyboard"
    });
    ipc.send("setKbOverride", layout);
};

window.focusShellTab = number => {
    window.audioManager.folder.play();

    if (number !== window.currentTerm && window.term[number]) {
        window.currentTerm = number;

        document.querySelectorAll(`ul#main_shell_tabs > li:not(:nth-child(${number+1}))`).forEach(e => {
            e.setAttribute("class", "");
        });
        document.getElementById("shell_tab"+number).setAttribute("class", "active");

        document.querySelectorAll(`div#main_shell_innercontainer > pre:not(:nth-child(${number+1}))`).forEach(e => {
            e.setAttribute("class", "");
        });
        document.getElementById("terminal"+number).setAttribute("class", "active");

        window.term[number].fit();
        window.term[number].term.focus();
        window.term[number].resendCWD();

        window.fsDisp.followTab();
    } else if (number > 0 && number <= 4 && window.term[number] !== null && typeof window.term[number] !== "object") {
        window.term[number] = null;

        document.getElementById("shell_tab"+number).innerHTML = "<p>LOADING...</p>";
        ipc.send("ttyspawn", "true");
        // preload strips the IPC event, so the reply is the first argument
        ipc.once("ttyspawn-reply", (r) => {
            if (r.startsWith("ERROR")) {
                document.getElementById("shell_tab"+number).innerHTML = "<p>ERROR</p>";
            } else if (r.startsWith("SUCCESS")) {
                let port = Number(r.substr(9));

                window.term[number] = new Terminal({
                    role: "client",
                    parentId: "terminal"+number,
                    port
                });

                window.term[number].onclose = e => {
                    delete window.term[number].onprocesschange;
                    document.getElementById("shell_tab"+number).innerHTML = "<p>EMPTY</p>";
                    document.getElementById("terminal"+number).innerHTML = "";
                    window.term[number].term.dispose();
                    delete window.term[number];
                    window.useAppShortcut("PREVIOUS_TAB");
                };

                window.term[number].onprocesschange = p => {
                    document.getElementById("shell_tab"+number).innerHTML = `<p>#${number+1} - ${window._escapeHtml(p)}</p>`;
                };

                document.getElementById("shell_tab"+number).innerHTML = `<p>::${port}</p>`;
                setTimeout(() => {
                    window.focusShellTab(number);
                }, 500);
            }
        });
    }
};

// Settings editor
window.openSettings = async () => {
    if (document.getElementById("settingsEditor")) return;

    // Build lists of available keyboards, themes, monitors
    let keyboards = "", themes = "", monitors = "", ifaces = "";
    fs.readdirSync(keyboardsDir).forEach(kb => {
        if (!kb.endsWith(".json")) return;
        kb = kb.replace(".json", "");
        if (kb === window.settings.keyboard) return;
        keyboards += `<option>${window._escapeHtml(kb)}</option>`;
    });
    fs.readdirSync(themesDir).forEach(th => {
        if (!th.endsWith(".json")) return;
        th = th.replace(".json", "");
        if (th === window.settings.theme) return;
        themes += `<option>${window._escapeHtml(th)}</option>`;
    });
    let displays = await services.screen.getAllDisplays();
    for (let i = 0; i < displays.length; i++) {
        if (i !== window.settings.monitor) monitors += `<option>${i}</option>`;
    }
    let nets = await window.si.networkInterfaces();
    // A slow/failed si call resolves to null; the settings panel must still open.
    (Array.isArray(nets) ? nets : []).forEach(net => {
        if (net && net.iface && net.iface !== window.mods.netstat.iface) ifaces += `<option>${window._escapeHtml(net.iface)}</option>`;
    });

    // Unlink the tactile keyboard from the terminal emulator to allow filling in the settings fields
    window.keyboard.detach();

    new Modal({
        type: "custom",
        title: `Settings <i>(v${edexVersion})</i>`,
        html: `<table id="settingsEditor">
                    <tr>
                        <th>Key</th>
                        <th>Description</th>
                        <th>Value</th>
                    </tr>
                    <tr>
                        <td>shell</td>
                        <td>The program to run as a terminal emulator</td>
                        <td><input type="text" id="settingsEditor-shell" value="${window._escapeHtml(window.settings.shell)}"></td>
                    </tr>
                    <tr>
                        <td>shellArgs</td>
                        <td>Arguments to pass to the shell</td>
                        <td><input type="text" id="settingsEditor-shellArgs" value="${window._escapeHtml(window.settings.shellArgs || '')}"></td>
                    </tr>
                    <tr>
                        <td>cwd</td>
                        <td>Working Directory to start in</td>
                        <td><input type="text" id="settingsEditor-cwd" value="${window._escapeHtml(window.settings.cwd)}"></td>
                    </tr>
                    <tr>
                        <td>env</td>
                        <td>Custom shell environment override</td>
                        <td><input type="text" id="settingsEditor-env" value="${window._escapeHtml(window.settings.env)}"></td>
                    </tr>
                    <tr>
                        <td>username</td>
                        <td>Custom username to display at boot</td>
                        <td><input type="text" id="settingsEditor-username" value="${window._escapeHtml(window.settings.username)}"></td>
                    </tr>
                    <tr>
                        <td>keyboard</td>
                        <td>On-screen keyboard layout code</td>
                        <td><select id="settingsEditor-keyboard">
                            <option>${window._escapeHtml(window.settings.keyboard)}</option>
                            ${keyboards}
                        </select></td>
                    </tr>
                    <tr>
                        <td>theme</td>
                        <td>Name of the theme to load</td>
                        <td><select id="settingsEditor-theme">
                            <option>${window._escapeHtml(window.settings.theme)}</option>
                            ${themes}
                        </select></td>
                    </tr>
                    <tr>
                        <td>termFontSize</td>
                        <td>Size of the terminal text in pixels</td>
                        <td><input type="number" id="settingsEditor-termFontSize" value="${window._escapeHtml(window.settings.termFontSize)}"></td>
                    </tr>
                    <tr>
                        <td colspan="3" class="settingsEditor-section">Layout <i>(layout.json — applies immediately)</i></td>
                    </tr>
                    <tr>
                        <td>columns.left.width</td>
                        <td>Left panel column width, in % of the viewport (10–30)</td>
                        <td><input type="number" min="10" max="30" step="0.5" id="settingsEditor-layoutLeft" value="${window._escapeHtml(window.layout.columns.left.width)}"> %</td>
                    </tr>
                    <tr>
                        <td>columns.right.width</td>
                        <td>Right panel column width, in % of the viewport (10–30)</td>
                        <td><input type="number" min="10" max="30" step="0.5" id="settingsEditor-layoutRight" value="${window._escapeHtml(window.layout.columns.right.width)}"> %</td>
                    </tr>
                    <tr>
                        <td>terminal.width</td>
                        <td>Terminal width, in % of the viewport (40–80)</td>
                        <td><input type="number" min="40" max="80" step="0.5" id="settingsEditor-layoutTerm" value="${window._escapeHtml(window.layout.terminal.width)}"> %</td>
                    </tr>
                    <tr>
                        <td>modules.left</td>
                        <td>Modules shown in the left column (comma-separated, in order)</td>
                        <td><input type="text" id="settingsEditor-layoutModulesLeft" value="${window._escapeHtml(window.layout.columns.left.modules.join(", "))}"></td>
                    </tr>
                    <tr>
                        <td>modules.right</td>
                        <td>Modules shown in the right column (comma-separated, in order)</td>
                        <td><input type="text" id="settingsEditor-layoutModulesRight" value="${window._escapeHtml(window.layout.columns.right.modules.join(", "))}"></td>
                    </tr>
                    <tr>
                        <td colspan="3" class="settingsEditor-hint">
                            Known modules: ${window._escapeHtml(window.EDEX_LAYOUT.KNOWN_MODULES.join(", "))}.
                            Removing a module from both lists hides it. Restart required for module changes;
                            widths apply immediately. File: <code>${window._escapeHtml(layoutFile)}</code>
                        </td>
                    </tr>
                    <tr>
                        <td>audio</td>
                        <td>Activate audio sound effects</td>
                        <td><select id="settingsEditor-audio">
                            <option>${window._escapeHtml(window.settings.audio)}</option>
                            <option>${window._escapeHtml(!window.settings.audio)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>audioVolume</td>
                        <td>Set default volume for sound effects (0.0 - 1.0)</td>
                        <td><input type="number" id="settingsEditor-audioVolume" value="${window._escapeHtml(window.settings.audioVolume || '1.0')}"></td>
                    </tr>
                    <tr>
                        <td>disableFeedbackAudio</td>
                        <td>Disable recurring feedback sound FX (input/output, mostly)</td>
                        <td><select id="settingsEditor-disableFeedbackAudio">
                            <option>${window._escapeHtml(window.settings.disableFeedbackAudio)}</option>
                            <option>${window._escapeHtml(!window.settings.disableFeedbackAudio)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>port</td>
                        <td>Local port to use for UI-shell connection</td>
                        <td><input type="number" id="settingsEditor-port" value="${window._escapeHtml(window.settings.port)}"></td>
                    </tr>
                    <tr>
                        <td>pingAddr</td>
                        <td>IPv4 address to test Internet connectivity</td>
                        <td><input type="text" id="settingsEditor-pingAddr" value="${window._escapeHtml(window.settings.pingAddr || "1.1.1.1")}"></td>
                    </tr>
                    <tr>
                        <td>clockHours</td>
                        <td>Clock format (12/24 hours)</td>
                        <td><select id="settingsEditor-clockHours">
                            <option>${(window.settings.clockHours === 12) ? "12" : "24"}</option>
                            <option>${(window.settings.clockHours === 12) ? "24" : "12"}</option>
                        </select></td>
                    <tr>
                        <td>monitor</td>
                        <td>Which monitor to spawn the UI in (defaults to primary display)</td>
                        <td><select id="settingsEditor-monitor">
                            ${(typeof window.settings.monitor !== "undefined") ? "<option>"+window._escapeHtml(window.settings.monitor)+"</option>" : ""}
                            ${monitors}
                        </select></td>
                    </tr>
                    <tr>
                        <td>nointro</td>
                        <td>Skip the intro boot log and logo${(window.settings.nointroOverride) ? " (Currently overridden by CLI flag)" : ""}</td>
                        <td><select id="settingsEditor-nointro">
                            <option>${window._escapeHtml(window.settings.nointro)}</option>
                            <option>${window._escapeHtml(!window.settings.nointro)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>nocursor</td>
                        <td>Hide the mouse cursor${(window.settings.nocursorOverride) ? " (Currently overridden by CLI flag)" : ""}</td>
                        <td><select id="settingsEditor-nocursor">
                            <option>${window._escapeHtml(window.settings.nocursor)}</option>
                            <option>${window._escapeHtml(!window.settings.nocursor)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>iface</td>
                        <td>Override the interface used for network monitoring</td>
                        <td><select id="settingsEditor-iface">
                            <option>${window._escapeHtml(window.mods.netstat.iface)}</option>
                            ${ifaces}
                        </select></td>
                    </tr>
                    <tr>
                        <td>allowWindowed</td>
                        <td>Allow using F11 key to set the UI in windowed mode</td>
                        <td><select id="settingsEditor-allowWindowed">
                            <option>${window._escapeHtml(window.settings.allowWindowed)}</option>
                            <option>${window._escapeHtml(!window.settings.allowWindowed)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>keepGeometry</td>
                        <td>Try to keep a 16:9 aspect ratio in windowed mode</td>
                        <td><select id="settingsEditor-keepGeometry">
                            <option>${(window.settings.keepGeometry === false) ? 'false' : 'true'}</option>
                            <option>${(window.settings.keepGeometry === false) ? 'true' : 'false'}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>excludeThreadsFromToplist</td>
                        <td>Display threads in the top processes list</td>
                        <td><select id="settingsEditor-excludeThreadsFromToplist">
                            <option>${window._escapeHtml(window.settings.excludeThreadsFromToplist)}</option>
                            <option>${window._escapeHtml(!window.settings.excludeThreadsFromToplist)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>hideDotfiles</td>
                        <td>Hide files and directories starting with a dot in file display</td>
                        <td><select id="settingsEditor-hideDotfiles">
                            <option>${window._escapeHtml(window.settings.hideDotfiles)}</option>
                            <option>${window._escapeHtml(!window.settings.hideDotfiles)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>fsListView</td>
                        <td>Show files in a more detailed list instead of an icon grid</td>
                        <td><select id="settingsEditor-fsListView">
                            <option>${window._escapeHtml(window.settings.fsListView)}</option>
                            <option>${window._escapeHtml(!window.settings.fsListView)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>experimentalGlobeFeatures</td>
                        <td>Toggle experimental features for the network globe</td>
                        <td><select id="settingsEditor-experimentalGlobeFeatures">
                            <option>${window._escapeHtml(window.settings.experimentalGlobeFeatures)}</option>
                            <option>${window._escapeHtml(!window.settings.experimentalGlobeFeatures)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>experimentalFeatures</td>
                        <td>Toggle Chrome's experimental web features (DANGEROUS)</td>
                        <td><select id="settingsEditor-experimentalFeatures">
                            <option>${window._escapeHtml(window.settings.experimentalFeatures)}</option>
                            <option>${window._escapeHtml(!window.settings.experimentalFeatures)}</option>
                        </select></td>
                    </tr>
                </table>
                <h6 id="settingsEditorStatus">Loaded values from memory</h6>
                <br>`,
        buttons: [
            {label: "Open in External Editor", action:() => { services.shell.openPath(settingsFile); services.win.minimize(); }},
            {label: "Open layout.json", action:() => { services.shell.openPath(layoutFile); services.win.minimize(); }},
            {label: "Save to Disk", action:() => window.writeSettingsFile()},
            {label: "Reload UI", action:() => window.location.reload(true)},
            {label: "Restart eDEX", action:() => { services.app.relaunch(); services.app.quit(); }}
        ]
    }, () => {
        // Link the keyboard back to the terminal
        window.keyboard.attach();

        // Focus back on the term
        window.term[window.currentTerm].term.focus();
    });
};

window.writeFile = (path) => {
    fs.writeFile(path, document.getElementById("fileEdit").value, "utf-8", () => {
        document.getElementById("fedit-status").innerHTML = "<i>File saved.</i>";
    });
};

// Persist a layout edit: normalise (clamp widths, drop unknown modules), write
// layout.json, and apply the geometry live. Module membership changes need a
// restart because modules hold timers/websockets, which is stated in the panel.
window.writeLayoutFile = input => {
    const result = window.EDEX_LAYOUT.normalize(input);
    result.warnings.forEach(w => console.warn("[layout] " + w));
    window.layoutWarnings = result.warnings;
    window.layout = result.layout;
    try {
        fs.writeFileSync(layoutFile, JSON.stringify(result.layout, "", 4), "utf-8");
    } catch (e) {
        new Modal({
            type: "error",
            title: "Could not save layout.json",
            message: window._escapeHtml(e && e.message ? e.message : String(e))
        });
        return result;
    }
    if (typeof window.applyLayoutGeometry === "function") window.applyLayoutGeometry();
    if (result.warnings.length > 0) {
        new Modal({
            type: "warning",
            title: "Layout saved with adjustments",
            message: result.warnings.map(w => window._escapeHtml(w)).join("<br>")
        });
    }
    return result;
};

window.writeSettingsFile = () => {
    // Layout values live in layout.json, not settings.json: collect and normalise
    // them first so a bad input is clamped instead of being written verbatim.
    const layoutInput = {
        version: 1,
        columns: {
            left: {
                width: Number(document.getElementById("settingsEditor-layoutLeft").value),
                modules: String(document.getElementById("settingsEditor-layoutModulesLeft").value)
                    .split(",").map(s => s.trim()).filter(Boolean)
            },
            right: {
                width: Number(document.getElementById("settingsEditor-layoutRight").value),
                modules: String(document.getElementById("settingsEditor-layoutModulesRight").value)
                    .split(",").map(s => s.trim()).filter(Boolean)
            }
        },
        terminal: { width: Number(document.getElementById("settingsEditor-layoutTerm").value) },
        modules: window.layout.modules
    };
    window.writeLayoutFile(layoutInput);

    const previousTheme = window.settings.theme;

    window.settings = {
        shell: document.getElementById("settingsEditor-shell").value,
        shellArgs: document.getElementById("settingsEditor-shellArgs").value,
        cwd: document.getElementById("settingsEditor-cwd").value,
        env: document.getElementById("settingsEditor-env").value,
        username: document.getElementById("settingsEditor-username").value,
        keyboard: document.getElementById("settingsEditor-keyboard").value,
        theme: document.getElementById("settingsEditor-theme").value,
        termFontSize: Number(document.getElementById("settingsEditor-termFontSize").value),
        audio: (document.getElementById("settingsEditor-audio").value === "true"),
        audioVolume: Number(document.getElementById("settingsEditor-audioVolume").value),
        disableFeedbackAudio: (document.getElementById("settingsEditor-disableFeedbackAudio").value === "true"),
        pingAddr: document.getElementById("settingsEditor-pingAddr").value,
        clockHours: Number(document.getElementById("settingsEditor-clockHours").value),
        port: Number(document.getElementById("settingsEditor-port").value),
        monitor: Number(document.getElementById("settingsEditor-monitor").value),
        nointro: (document.getElementById("settingsEditor-nointro").value === "true"),
        nocursor: (document.getElementById("settingsEditor-nocursor").value === "true"),
        iface: document.getElementById("settingsEditor-iface").value,
        allowWindowed: (document.getElementById("settingsEditor-allowWindowed").value === "true"),
        forceFullscreen: window.settings.forceFullscreen,
        keepGeometry: (document.getElementById("settingsEditor-keepGeometry").value === "true"),
        excludeThreadsFromToplist: (document.getElementById("settingsEditor-excludeThreadsFromToplist").value === "true"),
        hideDotfiles: (document.getElementById("settingsEditor-hideDotfiles").value === "true"),
        fsListView: (document.getElementById("settingsEditor-fsListView").value === "true"),
        experimentalGlobeFeatures: (document.getElementById("settingsEditor-experimentalGlobeFeatures").value === "true"),
        experimentalFeatures: (document.getElementById("settingsEditor-experimentalFeatures").value === "true")
    };

    Object.keys(window.settings).forEach(key => {
        if (window.settings[key] === "undefined") {
            delete window.settings[key];
        }
    });

    fs.writeFileSync(settingsFile, JSON.stringify(window.settings, "", 4));
    document.getElementById("settingsEditorStatus").innerText = "New values written to settings.json file at "+new Date().toTimeString();

    // Apply a theme change made in the panel immediately (no reload needed).
    if (previousTheme !== window.settings.theme && typeof window.applyThemeByName === "function") {
        if (window.applyThemeByName(window.settings.theme)) {
            document.getElementById("settingsEditorStatus").innerText += " — theme applied live";
        } else {
            document.getElementById("settingsEditorStatus").innerText += " — theme could not be applied; reload required";
        }
    }
};

window.toggleFullScreen = async () => {
    let useFullscreen = !(await services.win.isFullScreen());
    services.win.setFullScreen(useFullscreen);

    //Update settings
    window.lastWindowState["useFullscreen"] = useFullscreen;

    fs.writeFileSync(lastWindowStateFile, JSON.stringify(window.lastWindowState, "", 4));
};

// Display available keyboard shortcuts and custom shortcuts helper
window.openShortcutsHelp = () => {
    if (document.getElementById("settingsEditor")) return;

    const shortcutsDefinition = {
        "COPY": "Copy selected buffer from the terminal.",
        "PASTE": "Paste system clipboard to the terminal.",
        "NEXT_TAB": "Switch to the next opened terminal tab (left to right order).",
        "PREVIOUS_TAB": "Switch to the previous opened terminal tab (right to left order).",
        "TAB_X": "Switch to terminal tab <strong>X</strong>, or create it if it hasn't been opened yet.",
        "SETTINGS": "Open the settings editor.",
        "SHORTCUTS": "List and edit available keyboard shortcuts.",
        "FUZZY_SEARCH": "Search for entries in the current working directory.",
        "FS_LIST_VIEW": "Toggle between list and grid view in the file browser.",
        "FS_DOTFILES": "Toggle hidden files and directories in the file browser.",
        "KB_PASSMODE": "Toggle the on-screen keyboard's \"Password Mode\", which allows you to safely<br>type sensitive information even if your screen might be recorded (disable visual input feedback).",
        "DEV_DEBUG": "Open Chromium Dev Tools, for debugging purposes.",
        "DEV_RELOAD": "Trigger front-end hot reload.",
        "SCREENSHOT": "Save a PNG screenshot of the interface (saved under your Pictures folder)."
    };

    let appList = "";
    window.shortcuts.filter(e => e.type === "app").forEach(cut => {
        let action = (cut.action.startsWith("TAB_")) ? "TAB_X" : cut.action;

        appList += `<tr>
                        <td>${(cut.enabled) ? 'YES' : 'NO'}</td>
                        <td><input disabled type="text" maxlength=25 value="${cut.trigger}"></td>
                        <td>${shortcutsDefinition[action]}</td>
                    </tr>`;
    });

    let customList = "";
    window.shortcuts.filter(e => e.type === "shell").forEach(cut => {
        customList += `<tr>
                            <td>${(cut.enabled) ? 'YES' : 'NO'}</td>
                            <td><input disabled type="text" maxlength=25 value="${cut.trigger}"></td>
                            <td>
                                <input disabled type="text" placeholder="Run terminal command..." value="${cut.action}">
                                <input disabled type="checkbox" name="shortcutsHelpNew_Enter" ${(cut.linebreak) ? 'checked' : ''}>
                                <label for="shortcutsHelpNew_Enter">Enter</label>
                            </td>
                        </tr>`;
    });

    window.keyboard.detach();
    new Modal({
        type: "custom",
        title: `Available Keyboard Shortcuts <i>(v${edexVersion})</i>`,
        html: `<h5>Using either the on-screen or a physical keyboard, you can use the following shortcuts:</h5>
                <details open id="shortcutsHelpAccordeon1">
                    <summary>Emulator shortcuts</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>Enabled</th>
                            <th>Trigger</th>
                            <th>Action</th>
                        </tr>
                        ${appList}
                    </table>
                </details>
                <br>
                <details id="shortcutsHelpAccordeon2">
                    <summary>Custom command shortcuts</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>Enabled</th>
                            <th>Trigger</th>
                            <th>Command</th>
                        <tr>
                       ${customList}
                    </table>
                </details>
                <br>`,
        buttons: [
            {label: "Open Shortcuts File", action:() => { services.shell.openPath(shortcutsFile); services.win.minimize(); }},
            {label: "Reload UI", action:() => window.location.reload(true)},
        ]
    }, () => {
        window.keyboard.attach();
        window.term[window.currentTerm].term.focus();
    });

    let wrap1 = document.getElementById('shortcutsHelpAccordeon1');
    let wrap2 = document.getElementById('shortcutsHelpAccordeon2');

    wrap1.addEventListener('toggle', e => {
        wrap2.open = !wrap1.open;
    });

    wrap2.addEventListener('toggle', e => {
        wrap1.open = !wrap2.open;
    });
};

window.useAppShortcut = action => {
    switch(action) {
        case "COPY":
            window.term[window.currentTerm].clipboard.copy();
            return true;
        case "PASTE":
            window.term[window.currentTerm].clipboard.paste();
            return true;
        case "NEXT_TAB":
                if (window.term[window.currentTerm+1]) {
                    window.focusShellTab(window.currentTerm+1);
                } else if (window.term[window.currentTerm+2]) {
                    window.focusShellTab(window.currentTerm+2);
                } else if (window.term[window.currentTerm+3]) {
                    window.focusShellTab(window.currentTerm+3);
                } else if (window.term[window.currentTerm+4]) {
                    window.focusShellTab(window.currentTerm+4);
                } else {
                    window.focusShellTab(0);
                }
            return true;
        case "PREVIOUS_TAB":
                let i = window.currentTerm || 4;
                if (window.term[i] && i !== window.currentTerm) {
                    window.focusShellTab(i);
                } else if (window.term[i-1]) {
                    window.focusShellTab(i-1);
                } else if (window.term[i-2]) {
                    window.focusShellTab(i-2);
                } else if (window.term[i-3]) {
                    window.focusShellTab(i-3);
                } else if (window.term[i-4]) {
                    window.focusShellTab(i-4);
                }
            return true;
        case "TAB_1":
            window.focusShellTab(0);
            return true;
        case "TAB_2":
            window.focusShellTab(1);
            return true;
        case "TAB_3":
            window.focusShellTab(2);
            return true;
        case "TAB_4":
            window.focusShellTab(3);
            return true;
        case "TAB_5":
            window.focusShellTab(4);
            return true;
        case "SETTINGS":
            window.openSettings();
            return true;
        case "SHORTCUTS":
            window.openShortcutsHelp();
            return true;
        case "FUZZY_SEARCH":
            window.activeFuzzyFinder = new FuzzyFinder();
            return true;
        case "FS_LIST_VIEW":
            window.fsDisp.toggleListview();
            return true;
        case "FS_DOTFILES":
            window.fsDisp.toggleHidedotfiles();
            return true;
        case "KB_PASSMODE":
            window.keyboard.togglePasswordMode();
            return true;
        case "DEV_DEBUG":
            services.win.toggleDevTools();
            return true;
        case "DEV_RELOAD":
            window.location.reload(true);
            return true;
        case "PROFILE":
            window.openProfilePicker();
            return true;
        case "SCREENSHOT":
            // Built-in capture: OS snipping tools can show a black surface over a
            // fullscreen GPU-composited window, so the app can screenshot itself.
            services.app.screenshot().then(file => {
                new Modal({
                    type: "info",
                    title: "Screenshot saved",
                    message: `<p>Saved to:</p><p><code>${window._escapeHtml(file)}</code></p>`
                });
            }).catch(e => {
                new Modal({
                    type: "error",
                    title: "Screenshot failed",
                    message: window._escapeHtml(e && e.message ? e.message : String(e))
                });
            });
            return true;
        default:
            console.warn(`Unknown "${action}" app shortcut action`);
            return false;
    }
};

// Global keyboard shortcuts
// Shortcuts are registered in the main process (globalShortcut lives there);
// triggers are forwarded back here and dispatched against the action map.
let _shortcutActions = {};
services.shortcut.unregisterAll();

window.registerKeyboardShortcuts = () => {
    _shortcutActions = {};
    let triggers = [];
    window.shortcuts.forEach(cut => {
        if (!cut.enabled) return;

        if (cut.type === "app") {
            if (cut.action === "TAB_X") {
                for (let i = 1; i <= 5; i++) {
                    let trigger = cut.trigger.replace("X", i);
                    triggers.push(trigger);
                    _shortcutActions[trigger] = () => { window.useAppShortcut(`TAB_${i}`) };
                }
            } else {
                triggers.push(cut.trigger);
                _shortcutActions[cut.trigger] = () => { window.useAppShortcut(cut.action) };
            }
        } else if (cut.type === "shell") {
            triggers.push(cut.trigger);
            _shortcutActions[cut.trigger] = () => {
                let fn = (cut.linebreak) ? "writelr" : "write";
                window.term[window.currentTerm][fn](cut.action);
            };
        } else {
            console.warn(`${cut.trigger} has unknown type`);
        }
    });
    triggers.forEach(trigger => services.shortcut.register(trigger));
};

// Dispatch forwarded shortcut triggers from the main process
window.__edex.ipc.on("edex:shortcut:triggered", (trigger) => {
    if (_shortcutActions[trigger]) _shortcutActions[trigger]();
});

// Initial registration happens inside initPaths().then() once shortcuts are loaded;
// the focus handler below guards against the not-yet-loaded case.

// See #361
window.addEventListener("focus", () => {
    if (window.shortcuts) window.registerKeyboardShortcuts();
});

window.addEventListener("blur", () => {
    services.shortcut.unregisterAll();
});

// Prevent showing menu, exiting fullscreen or app with keyboard shortcuts
document.addEventListener("keydown", e => {
    // NOTE: Alt alone is deliberately NOT swallowed any more — blocking it also
    // broke OS-level combos such as Alt+PrtScn and some screenshot tools.
    if (e.code.startsWith("Alt") && e.ctrlKey && e.shiftKey) {
        e.preventDefault();
    }
    if (e.key === "F11" && !settings.allowWindowed) {
        e.preventDefault();
    }
    if (e.code === "KeyD" && e.ctrlKey) {
        e.preventDefault();
    }
    if (e.code === "KeyA" && e.ctrlKey) {
        e.preventDefault();
    }
});

// Fix #265
window.addEventListener("keyup", e => {
    if (os.platform() === "win32" && e.key === "F4" && e.altKey === true) {
        services.app.quit();
    }
});

// Fix double-tap zoom on touchscreens
services.win.setVisualZoomLevelLimits(1, 1);

// Resize terminal with window
window.onresize = () => {
    if (typeof window.currentTerm !== "undefined") {
        if (typeof window.term[window.currentTerm] !== "undefined") {
            window.term[window.currentTerm].fit();
        }
    }
};

// See #413
window.resizeTimeout = null;
services.win.onResize(() => {
    if (settings.keepGeometry === false) return;
    clearTimeout(window.resizeTimeout);
    window.resizeTimeout = setTimeout(async () => {
        if (await services.win.isFullScreen()) return false;
        if (await services.win.isMaximized()) {
            services.win.unmaximize();
            services.win.setFullScreen(true);
            return false;
        }

        let size = await services.win.getSize();

        if (size[0] >= size[1]) {
            services.win.setSize(size[0], parseInt(size[0] * 9 / 16));
        } else {
            services.win.setSize(size[1], parseInt(size[1] * 9 / 16));
        }
    }, 100);
});

services.win.onLeaveFullScreen(() => {
    services.win.setSize(960, 540);
});
