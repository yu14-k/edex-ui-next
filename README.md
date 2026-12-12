> ## 🔀 这是 eDEX-UI 的维护分支
>
> 本仓库基于 [GitSquared/edex-ui](https://github.com/GitSquared/edex-ui)（原作者 **Gabriel 'Squared' SAILLARD**，GPL-3.0；上游已于 2021-10 归档）。
> 本分支在原版基础上做了以下改动：
>
> - **迁移到 Electron 45.7（Chromium M156）**，原版为 Electron 12，已停止维护
> - **安全加固**：`contextIsolation` + 白名单 preload 桥（移除 `nodeIntegration`）、移除 `@electron/remote`、IPC 发送方白名单与入参校验、清理 DOM 注入点、收紧 CSP、终端 WebSocket 仅绑 `127.0.0.1` 并校验 Origin
> - **资源占用**：系统信息采集进程从 7 个降到 1 个，窗口隐藏/最小化时暂停渲染（实测内存 −35%、后台 CPU −69%）
> - **可定制化**：声明式 `layout.json`（模块归属/列宽/终端宽度）、21 套主题热切换（不重载页面、终端不断连）、可切换的 profile
> - **质量闸门**：17 项真机运行时探针 + 主题/键盘布局 JSON schema 校验 + CodeQL，每次发版自动执行
> - 提供 **Windows x64** 与 **Linux x64** 构建产物
>
> **下载**：见上方按钮，或使用本仓库的 [Releases](https://github.com/yu14-k/edex-ui-next/releases) 页面。
> 安装包**未签名**，Windows 首次运行会出现 SmartScreen 提示 —— 这是没有代码签名证书的正常现象，点「更多信息 → 仍要运行」即可。每个 Release 附带 `SHA256SUMS.txt` 可校验完整性。
>
> **定制**：[docs/CUSTOMIZATION.md](docs/CUSTOMIZATION.md) 说明布局、主题、profile 的写法。
>
> **许可与署名**：沿用 **GPL-3.0**，原始版权归原作者所有（见 [LICENSE](LICENSE)）；本分支的修改同样以 GPL-3.0 发布。
<p align="center">
  <br>
  <img alt="Logo" src="media/logo.png">
  <br><br>
  <!-- Badges point at THIS repository. The fork text used to link to the archived
       upstream releases, so clicking "Download" installed a 2021 build. -->
  <a href="https://github.com/yu14-k/edex-ui-next/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/yu14-k/edex-ui-next?style=popout"></a>
  <a href="https://github.com/yu14-k/edex-ui-next/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/yu14-k/edex-ui-next/total?style=popout"></a>
  <a href="https://github.com/yu14-k/edex-ui-next/actions/workflows/probe.yml"><img alt="Runtime probe" src="https://github.com/yu14-k/edex-ui-next/actions/workflows/probe.yml/badge.svg"></a>
  <a href="https://github.com/yu14-k/edex-ui-next/actions/workflows/codeql-analysis.yml"><img alt="CodeQL" src="https://github.com/yu14-k/edex-ui-next/actions/workflows/codeql-analysis.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0-blue"></a>
  <br>
  <a href="https://github.com/yu14-k/edex-ui-next/releases/latest/download/eDEX-UI-Windows-x64.exe" target="_blank"><img alt="Download for Windows" src="https://badgen.net/badge/Download/Windows/?color=blue&icon=windows&label"></a>
  <a href="https://github.com/yu14-k/edex-ui-next/releases/latest/download/eDEX-UI-Linux-x86_64.AppImage" target="_blank"><img alt="Download for Linux" src="https://badgen.net/badge/Download/Linux%20x64/?color=orange&icon=terminal&label"></a>
  <br>
  <a href="https://github.com/yu14-k/edex-ui-next/releases"><strong><i>Upstream (GitSquared/edex-ui) was archived in Oct 2021 — this fork continues it</i></strong></a>
  <br><br><br>
</p>

eDEX-UI is a fullscreen, cross-platform terminal emulator and system monitor that looks and feels like a sci-fi computer interface.

---

<a href="https://youtu.be/BGeY1rK19zA">
  <img align="right" width="400" alt="Demo on YouTube" src="media/youtube-demo-teaser.gif">
</a>

Heavily inspired from the [TRON Legacy movie effects](https://web.archive.org/web/20170511000410/http://jtnimoy.com/blogs/projects/14881671) (especially the [Board Room sequence](https://gmunk.com/TRON-Board-Room)), the eDEX-UI project was originally meant to be *"[DEX-UI](https://github.com/seenaburns/dex-ui) with less « art » and more « distributable software »"*.

While keeping a futuristic look and feel, it strives to maintain a certain level of functionality and to be usable in real-life scenarios, with the larger goal of bringing science-fiction UXs to the mainstream.

<br>

It might or might not be a joke taken too seriously.


---

<p align="center">
  <em>Jump to: <br><a href="#features">Features</a> — <a href="#screenshots">Screenshots</a> — <a href="#qa">Questions & Answers</a> — <strong><a href="#how-do-i-get-it">Download</a></strong> — <a href="#featured-in">Featured In</a> — <a href="#useful-commands-for-the-nerds">Contributor Instructions</a> — <a href="#credits">Credits</a></em>
</p>

## Support

This fork is maintained by **yu14-k**. The original project by Gabriel 'Squared' SAILLARD is archived; credit and licensing remain with him.

If you find this fork useful, the most valuable support is a star, an issue with a clean reproduction, or a pull request. Bug reports and build fixes matter more here than donations.

## Features

**Terminal**
- Real PTY-backed terminal emulator: tabs, colours, mouse events, `curses`-like applications, search, copy/paste.

**Monitoring**
- Real-time CPU (per core), RAM/swap, process list, disk usage, network throughput, active connections, GeoIP, plus a 3D globe of live connections.

**Customisation** — see [docs/CUSTOMIZATION.md](docs/CUSTOMIZATION.md)
- `layout.json`: which module lives in which column and in what order, plus column and terminal widths.
- 21 built-in themes, switchable **live** (no page reload, the terminal stays connected).
- Named profiles bundling theme + keyboard + layout, switchable at runtime.
- 19 on-screen keyboard layouts; optional sound effects; touch-screen support.

**Engineering**
- Windows x64 and Linux x64 builds produced and published by CI whenever the version changes.
- 17-assertion runtime probe plus JSON-schema validation of every theme and keyboard layout on each push.
- Electron 45 (Chromium M156) with `contextIsolation` and a curated preload bridge.

## Screenshots
![Default screenshot](media/screenshot_default.png)

_[neofetch](https://github.com/dylanaraps/neofetch) on eDEX-UI 2.2 with the default "tron" theme & QWERTY keyboard_

![Blade screenshot](media/screenshot_blade.png)

_Checking out available themes in [eDEX's config dir](https://github.com/GitSquared/edex-ui/wiki/userData) with [`ranger`](https://github.com/ranger/ranger) on eDEX-UI 2.2 with the "blade" theme_

![Disrupted screenshot](media/screenshot_disrupted.png)

_[cmatrix](https://github.com/abishekvashok/cmatrix) on eDEX-UI 2.2 with the experimental "tron-disrupted" theme, and the user-contributed DVORAK keyboard_

![Horizon screenshot](media/screenshot_horizon.png)

_Editing eDEX-UI source code with `nvim` on eDEX-UI 2.2 with the custom [`horizon-full`](https://github.com/GitSquared/horizon-edex-theme) theme_

## Q&A

#### How do I get it?

Download from the badges at the top of this page, or from this repository's [Releases](https://github.com/yu14-k/edex-ui-next/releases). Windows x64 and Linux x64 are published; macOS is not built here (no build environment — PRs welcome).

Release binaries are **unsigned**: Windows shows a SmartScreen prompt on first run (*More info → Run anyway*), and Linux needs `chmod +x` on the AppImage. Every release ships a `SHA256SUMS.txt`:

```bash
# Linux
sha256sum -c SHA256SUMS.txt

# Windows (PowerShell)
Get-FileHash .\eDEX-UI-Windows-x64.exe -Algorithm SHA256
```

#### I have a problem!

Open an issue in **this** repository: <https://github.com/yu14-k/edex-ui-next/issues>. The upstream repository is archived, so issues filed there will not be seen. Include your OS, the app version, and the relevant log lines.

#### Can I change the layout, or hide modules?

Yes. `layout.json` in the user data directory decides which module goes in which column, in what order, and the column/terminal widths. See [docs/CUSTOMIZATION.md](docs/CUSTOMIZATION.md). A module removed from both columns is simply not instantiated.

#### Can you disable the keyboard / the filesystem display?

Remove the corresponding entry from `layout.json` (modules: `clock`, `sysinfo`, `hardwareInspector`, `cpuinfo`, `ramwatcher`, `toplist`, `netstat`, `globe`, `conninfo`). The on-screen keyboard follows the keyboard-layout setting; themes that hide it (`tron-notype`) still exist.

#### Why is the file browser saying "Tracking Failed"? (Windows only)

On Linux and macOS eDEX follows your terminal's working directory to show the current folder. That is not possible on Windows, so the file browser falls back to a "detached" mode: you can still browse and click files to insert their path into the terminal.

#### Can this run on a Raspberry Pi / ARM device?

No arm64 build is published from this fork. Building from source on the target is the supported path; see [this comment](https://github.com/GitSquared/edex-ui/issues/313#issuecomment-443465345) for the general approach.

#### Is this repo actively maintained?

Yes. This is an actively maintained fork of the archived upstream. Security fixes, dependency updates and feature work land here, and releases are built and published automatically by CI when the version changes.

#### How did you make this?

The upstream author documented his process in [#272](https://github.com/GitSquared/edex-ui/issues/272). This fork's changes are documented in [docs/](docs/): `UPGRADE_2.4.0.md` (engine migration), `CUSTOMIZATION.md` (layout/theme/profile), `SECURITY-TRIAGE.md` (how security alerts were handled), `RELEASING.md` (build and release pipeline).

#### This is so cool.

That credit goes to the original author, [Gabriel 'Squared' SAILLARD](https://gaby.dev). This fork only keeps it running.


<img width="220" src="https://78.media.tumblr.com/35d4ef4447e0112f776b629bffd99188/tumblr_mk4gf8zvyC1s567uwo1_500.gif" />


## Featured in...
- [Linux Uprising Blog](https://www.linuxuprising.com/2018/11/edex-ui-fully-functioning-sci-fi.html)
- [My post on r/unixporn](https://www.reddit.com/r/unixporn/comments/9ysbx7/oc_a_little_project_that_ive_been_working_on/)
- [Korben article (in french)](https://korben.info/une-interface-futuriste-pour-vos-ecrans-tactiles.html)
- [Hacker News](https://news.ycombinator.com/item?id=18509828)
- [This tweet that made me smile](https://twitter.com/mikemaccana/status/1065615451940667396)
- [BoingBoing article](https://boingboing.net/2018/11/23/simulacrum-sf.html) - Apparently i'm a "French hacker"
- [OReilly 4 short links](https://www.oreilly.com/ideas/four-short-links-23-november-2018)
- [Hackaday](https://hackaday.com/2018/11/23/look-like-a-movie-hacker/)
- [Developpez.com (another french link)](https://www.developpez.com/actu/234808/Une-application-de-bureau-ressemble-a-une-interface-d-ordinateur-de-science-fiction-inspiree-des-effets-du-film-TRON-Legacy/)
- [GitHub Blog's Release Radar November 2018](https://blog.github.com/2018-12-21-release-radar-november-2018/)
- [opensource.com Productive Tools for 2019](https://opensource.com/article/19/1/productivity-tool-edex-ui)
- [O'Reilly 4 short links (again)](https://www.oreilly.com/radar/four-short-links-7-july-2020/)
- [LinuxLinks](https://www.linuxlinks.com/linux-candy-edex-ui-sci-fi-computer-terminal-emulator-system-monitor/)
- [Linux For Everyone (Youtube)](https://www.youtube.com/watch?v=gbzqCAjm--g)
- [BestOfJS Rising Stars 2020](https://risingstars.js.org/2020/en#edex-ui)
- [The Geek Freaks (Youtube/German)](https://youtu.be/TSjMIeLG0Sk)
- [JSNation Open Source Awards 2021](https://osawards.com/javascript/#nominees) (Nominee - Fun Side Project of the Year)


## Useful commands for the nerds

**IMPORTANT NOTE:** the following instructions are meant for running eDEX from the latest unoptimized, unreleased, development version. If you'd like to get stable software instead, refer to [these](#how-do-i-get-it) instructions.

#### Starting from source:
on *nix systems (You'll need the Xcode command line tools on macOS):
- clone the repository
- `npm run install-linux`
- `npm run start`

on Windows:
- start cmd or powershell **as administrator**
- clone the repository
- `npm run install-windows`
- `npm run start`

#### Building
Note: Due to native modules, you can only build targets for the host OS you are using.

```bash
npm install            # root build toolchain
npm run pack-windows   # or pack-linux / pack-darwin
npm run build-windows  # or build-linux / build-darwin
```

`pack-*` copies `src/` into `prebuild-src/`, regenerates the browser vendor bundles, minifies, and installs the app's own dependencies. `build-*` then produces distributable assets in `dist/`. Full details, including the CI pipeline, are in [docs/RELEASING.md](docs/RELEASING.md).

#### Tests

```bash
npm test            # syntax, manifests, theme/layout schemas (no display needed)
npm run test:probe  # boots the real app and asserts 17 UI/runtime behaviours
npm run test:all    # both
```

The probe is what CI runs on every push ([probe.yml](.github/workflows/probe.yml)), so the badge above means the app actually launched and worked — not just that it compiled.

#### Getting the bleeding edge
Every push produces build artifacts on [GitHub Actions](https://github.com/yu14-k/edex-ui-next/actions/workflows/build-binaries.yaml). Releases are created automatically when `package.json`'s version changes on `main`.

## Credits
eDEX-UI's source code was originally written by [Squared](https://github.com/GitSquared); the upstream project was archived in October 2021. This fork migrates it to a supported Electron release and continues maintenance.

[PixelyIon](https://github.com/PixelyIon) helped me get started with Windows compatibility and offered some precious advice when I started to work on this project seriously.

[IceWolf](https://soundcloud.com/iamicewolf) composed the sound effects on v2.1.x and above. He makes really cool stuff, check out his music!

## Thanks
Of course, eDEX would never have existed if the original author hadn't stumbled upon the amazing work of [Seena](https://github.com/seenaburns) on [r/unixporn](https://reddit.com/r/unixporn).

This project uses a bunch of open-source libraries; see [the dependency graph](https://github.com/yu14-k/edex-ui-next/network/dependencies).

Particular thanks to the developers behind [xterm.js](https://github.com/xtermjs/xterm.js), [systeminformation](https://github.com/sebhildebrandt/systeminformation) and [SmoothieCharts](https://github.com/joewalnes/smoothie).

Huge thanks to [Rob "Arscan" Scanlon](https://github.com/arscan) for the fantastic [ENCOM Globe](https://github.com/arscan/encom-globe), also inspired by the TRON: Legacy movie, and for distributing it freely.

## Licensing

Licensed under **GPL-3.0** — see [LICENSE](LICENSE).

Original work © 2017-2021 Gabriel 'Squared' SAILLARD. Modifications in this fork are released under the same license.

Dependency lists: `package.json` (root = build toolchain) and `src/package.json` (runtime).
