# 安全状态与告警处置说明

本文件记录 eDEX-UI Next 的安全现状，以及**每一条已关闭告警的处置理由**。
目的是让「安全页面是绿的」这件事可被核对，而不是靠印象。

最后更新：2.6.1 之前的安全归零轮次。

---

## 1. 依赖漏洞（`npm audit`）

口径：**两个 manifest 分别为 0**（根 = 构建链，`src/` = 运行时链）。
查询必须指向官方 registry —— npmmirror 不实现 `/-/npm/v1/security/advisories/bulk`。

```bash
npm audit --registry=https://registry.npmjs.org
cd src && npm audit --registry=https://registry.npmjs.org
```

### 1.1 做了什么

| 依赖 | 问题 | 处置 |
| --- | --- | --- |
| `electron-rebuild@3.2.9` | 官方弃用（"Please use @electron/rebuild"）且带 high 告警 | 换成 `@electron/rebuild@4.2.1`，提供同名 `electron-rebuild` bin，`install-windows` / `install-linux` 脚本无需改动 |
| `cross-spawn@7.0.6` | GHSA-ghv9-86vm-4v8m 等 3 条：Windows 批处理命令注入（**运行时链路**：`shell-env`/`username` → `execa` → `cross-spawn`） | `overrides` 强制 `^7.1.2`（根 + `src` 两处） |
| `tar` | node-tar 多条 symlink 逃逸 / 解包死锁（打包期与 GeoIP 解包均使用） | `overrides` 强制 `^8.1.7` |
| `glob` / `minimatch` / `brace-expansion` / `ip-address` | DoS、路径绕过等 | `overrides` 强制到修复版本 |
| `ws@8.22.2` | GHSA-37g9-w4hg-h9qr：无界 pong 响应导致内存耗尽 | 升级到 `^8.23.2` |
| `terser@5.51.2` | GHSA-6jpm-p5cq-9q44：sourcemap `sourcesContent` 泄露 | 升级到 `^5.51.4` |

### 1.2 现状

两个 manifest 的 `npm audit` 均为 **0 total**。
后续若因 `electron-builder` 升级等原因回涨，按 §3 的口径判断是否需要处置。

---

## 2. CodeQL 告警处置

仓库启用 CodeQL（`codeql-analysis.yml`，JS，push/PR/每周）。告警数必须为 0，
每条 dismiss 都要有书面理由（记录在 GitHub 的 dismissal comment 里，摘要如下）。

### 2.1 已修复（真修，不是 dismiss）

| 文件 | 规则 | 原状 | 修法 |
| --- | --- | --- | --- |
| `file-icons-generator.js` ×6 | `js/incomplete-sanitization` | 用 CSON 配置里的字符串拼出 `if (${match}.test(...))` 直接写进生成的 JS —— 配置内容可变成可执行代码 | 生成器改为输出**字符串字面量**：`new RegExp(JSON.stringify(source), JSON.stringify(flags))`；匹配串先做完整正则转义（`escapeRegExp`，不再只转义 `.`），icon 名也走 `JSON.stringify`。已用注入 payload 单测验证：`global.PWNED` 不会被设置 |
| `lib/fsutil.js:25` | `js/shell-command-injection-from-environment` | `spawnSync("cmd", ["/c","rmdir","/S","/Q", target])` —— 路径经 `cmd /c` 解析，是 shell 拼接面 | 删掉 shell 回退，改**纯 JS 递归删除**（`removeTree`：不跟随符号链接、深度上限 64、逐层校验、失败重试）。原先需要 shell 回退，是因为某些加固过的 Windows 环境 `fs.rmSync` 会「假成功」；JS 实现同样绕开该问题且无 shell |

### 2.2 按设计接受（dismiss）

| 文件 | 规则 | 理由 |
| --- | --- | --- |
| `src/classes/terminal.class.js` | `js/code-injection` | 该行把 WebSocket 收到的按键写入 PTY。**执行用户输入正是终端的功能**：这是终端模拟器而不是命令白名单工具。缓解措施已叠加：① socket 绑定 `127.0.0.1`；② `verifyClient` 校验 `Origin`（只接受本应用 `file://` 页面）；③ `verifyClient` 只允许一个客户端；④ 新增帧校验（仅接受 `string`/`Buffer`，拒收其他类型，单帧上限 1 MB）。把它「修掉」意味着终端不能用。 |

---

## 3. 评估后不修（附理由）

### 3.1 `electron-builder` 工具链

`app-builder-lib` / `dmg-builder` / `electron-builder-squirrel-windows` 存在 high 级告警。

- **不进安装包**：这些是打包期 devDependency，`build.files` 与 asar 内容均不含它们（已在 `app.asar` 清单里核对）。
- **无修复版本**：上游 `26.18.1` 仍在告警范围，`27.x` 尚为 alpha。为一条不影响末制品形态的告警降级整个打包链，风险大于收益。
- **结论**：记录在案，随 `electron-builder` 升级自然消除；不为此单独动作。

### 3.2 未签名二进制

发布产物未做 Authenticode / macOS 公证。原因与取舍见 `docs/WHY-UNSIGNED.md`（计划中）：
- SignPath 的 OSS 免费档要求**上游本身已发布签名构建**（上游从未签）+ 可验证声誉；
- Azure Trusted Signing 的公开信任证书**个人身份验证仅限美/加居民**；
- OV 证书年费 + 硬件 token 的成本，对一个以 GitHub 分发为主的 GPL fork 不成比例。

替代方案：Release 附带 `SHA256SUMS.txt`，并计划加 `actions/attest-build-provenance`，
让用户能 `gh attestation verify` 证明「这包由该 commit 的该 workflow 构建」。

---

## 4. 复查方式

```bash
# 依赖
npm audit --registry=https://registry.npmjs.org
(cd src && npm audit --registry=https://registry.npmjs.org)

# CodeQL（需要 repo 权限）
gh api repos/yu14-k/edex-ui-next/code-scanning/alerts \
  --jq '[.[] | select(.state=="open")] | length'

# 静态 + 真机
npm test
npm run test:probe
```
