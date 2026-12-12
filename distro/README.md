# 分发清单（winget / scoop / AUR）

这三个文件是**提交给各包管理器的源清单**，不是自动生效的。版本号与 SHA256 必须与
对应的 GitHub Release 一致。

| 渠道 | 文件 | 提交方式 |
| --- | --- | --- |
| winget | `winget/yu14-k.eDEX-UI-Next.yaml`（locale）、`winget/yu14-k.eDEX-UI-Next.installer.yaml` | 向 [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) 提 PR，路径 `manifests/y/yu14-k/eDEX-UI-Next/<version>/` |
| scoop | `scoop/edex-ui-next.json` | 自建桶（`scoop bucket add`）或向 [ScoopInstaller/Extras](https://github.com/ScoopInstaller/Extras) 提 PR |
| AUR | `aur/PKGBUILD` | 推送到 `ssh://aur@aur.archlinux.org/edex-ui-next.git` |

## 每次发版要更新的值

```bash
# 新版本的 SHA256（Windows 安装包）
curl -sL https://github.com/yu14-k/edex-ui-next/releases/download/v<VER>/SHA256SUMS.txt
```

- `winget/...installer.yaml`：`PackageVersion`、`InstallerUrl` 里的版本、`InstallerSha256`
- `scoop/edex-ui-next.json`：`version`、`url` 里的版本、`hash`
- `aur/PKGBUILD`：`pkgver`

winget 的 `autoupdate`（scoop 里叫 `checkver`/`autoupdate`）已经配好，之后多数版本
可以靠工具自动 bump。

## 为什么没有自动提交

- **winget**：必须提 PR 到 `microsoft/winget-pkgs`，并过它的验证流水线（检查安装包可静默安装
  且版本匹配）。这需要一次人工确认的 PR，不能由发版脚本完成。
- **AUR**：需要你的 AUR 账号 SSH 密钥，仓库里不应放私钥。
- **scoop**：官方 Extras 桶的收录需要 PR 审核；自建桶可以立刻生效，命令见下。

```powershell
# 自建桶（立刻可用，无需审核）
scoop bucket add edex-next https://github.com/yu14-k/scoop-bucket
scoop install edex-next/edex-ui-next
```

## 上游公告（未完成）

计划中还有一步：在 `GitSquared/edex-ui` 的 discussions 留一条维护分支说明。
实测该仓库 discussions **已随归档变为只读**，`AddDiscussionComment` 返回
`FORBIDDEN`，因此这一步无法由脚本完成。替代曝光路径是上面三个包管理器，
以及在自己的仓库 README / Release 说明里写清楚"上游已归档、此分支在维护"。
