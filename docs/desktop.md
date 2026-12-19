# MyDataDev 桌面版开发与发行说明

桌面版使用 Electron 承载现有 React 页面，并将生产前端、Spring Boot 可执行 JAR 和精简 Java Runtime 一起打入安装包。用户安装后直接打开 MyDataDev 即可使用，不需要另外安装 Node.js、Java，也不需要分别启动前后端。

## 与 Web 模式的关系

两种运行方式会长期并存：

- Web 模式仍按 `backend` 和 `frontend` 的原有方式开发、部署，默认后端端口为 `8080`。
- 桌面模式只监听本机 `127.0.0.1:5173`，应用窗口和 MCP 共用该入口。
- 两种模式使用不同的元数据库和文件目录，连接、密码、Agent、API Key、审计、SQL 历史、备份任务与备份文件均不会自动共享。
- 桌面版同一时间只允许运行一个实例。关闭窗口会隐藏到托盘；从托盘退出或操作系统退出应用时，内置后端会先执行优雅关闭。

如果 Web 开发服务器或其他程序占用了 `5173`，桌面版不会接管或终止该进程，而会提示先释放端口。

## 桌面数据目录

**升级到元数据库 V34 前，请从托盘退出应用并备份桌面数据目录。** 新版首次启动时会自动删除内置 AI 助手的配置、加密模型密钥、连接共享策略、业务词典和用量记录。MCP 设置、数据库凭据和历史审计记录会保留。

正式桌面版按操作系统保存独立数据：

| 系统 | 默认目录 |
| --- | --- |
| macOS | `~/Library/Application Support/MyDataDev` |
| Windows | `%LOCALAPPDATA%\MyDataDev` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/MyDataDev` |

目录中的主要内容包括：

- `data/`：H2 元数据库，保存连接配置、Agent、审计和任务等本地状态。
- `backups/`：桌面版生成的备份文件。
- `exports/`：定时导出任务的产物；每个任务只保留最近若干份。
- `sql-files/`：SQL 文件执行所需的本地文件。
- `logs/`：Spring Boot 和桌面启动器日志。
- `desktop-secret.json`：经操作系统安全存储加密后的桌面密钥，不包含明文密钥。

macOS 使用 Keychain，Windows 使用 DPAPI，Linux 使用可用的 Secret Service。Linux 环境退化到 Electron 的 `basic_text` 存储后，应用会显示安全提醒，并将密钥文件权限限制为当前用户可读写。如果已有密钥无法解密，应用会停止启动，不会静默生成新密钥导致已保存的数据库密码失效。

桌面主进程只在内存中解开密钥，并通过内置后端进程的标准输入传递一次；密钥不会放入子进程环境变量或命令行参数。后端读完即关闭该输入通道。

## MCP 接入

桌面应用运行时，MCP 地址固定为：

```text
http://localhost:5173/mcp
```

在桌面页面右上角进入 **MCP** 设置，创建 Agent、选择允许查询的连接并复制 API Key，再按照页面内帮助配置 Codex CLI 或其他 AI agent。由于桌面版与 Web 模式不共享数据，在 Web 模式创建的 Agent API Key 不能直接用于桌面版，反之亦然。

隐藏桌面窗口不会停止 MCP；只有明确退出 MyDataDev 才会停止 MCP 和内置后端。

## 开发环境

需要准备：

- Node.js 22 或兼容版本
- Java 17 JDK（必须包含 `jlink`）
- Maven 3.9 或兼容版本

首次安装前端和桌面端依赖：

```bash
cd frontend
npm install

cd ../desktop
npm install
```

启动桌面开发模式：

```bash
cd desktop
npm run dev
```

该命令会编排 Spring Boot、Vite 和 Electron。开发数据固定写入 `desktop/.dev-data`，不会读取正式桌面数据或 Web 模式数据；后端开发端口为 `8080`，页面仍由 `5173` 提供。

运行桌面端测试和类型检查：

```bash
cd desktop
npm test
npm run build:main
```

## 本机打包

桌面安装包必须在目标操作系统上原生构建。资源准备过程会依次构建生产前端、用 Maven `desktop` profile 生成包含静态页面的 Spring Boot JAR、生成图标，再通过当前 JDK 的 `jlink` 创建随应用分发的 Java Runtime。

只生成可运行应用目录：

```bash
cd desktop
npm run package
```

生成当前平台的安装包：

```bash
cd desktop
npm run make
```

第一版发行目标为：

| 系统 | 架构 | 安装包 |
| --- | --- | --- |
| macOS | arm64、x64 | DMG |
| Windows | x64 | Setup.exe |
| Linux | x64 | DEB、RPM |

Linux 构建机还需要 `fakeroot` 和 `rpm`。生成物位于 `desktop/out`；正式发行流水线会将安装包整理到 `desktop/release-assets`。

## GitHub Actions 发布

`.github/workflows/release.yml` 在四种原生 runner 上并行构建。构建步骤写在 `.github/workflows/package.yml` 里，夜间回归每晚在 main 上跑同一份（只是不上传），打包问题因此不必等到打 tag 才发现。各平台不再重跑测试（tag 所在提交的 CI 结论由 `verify-ci` 作业核对），只生成安装包，并启动未安装的应用进行首页与 MCP 未认证烟测，再上传产物。同一个工作流还有一个 `web` 作业构建 Web 发行包，详见 [Web 部署说明](web-deploy.md)。

发版前先更新 [CHANGELOG.md](../CHANGELOG.md)：新增一节对应版本，写清新增、变更、修复，以及**升级注意**（尤其是会让不合规配置启动失败的校验）。发布说明从这里取，而不是让读者去翻 git log。

项目的 `backend/pom.xml`、`frontend/package.json`、`desktop/package.json` 和 `cli/package.json` 版本必须一致。推送同版本标签即可创建 GitHub Release，例如当前版本为 `1.0.3` 时：

```bash
git tag -a v1.0.3 -m "发布 MyDataDev 1.0.3：<一句话概括这一版>"
git push origin v1.0.3
```

标签用附注标签（`-a`），与历史版本保持一致。标签一推送就会触发发布；不要为了改标签强推同名标签，那会把四个平台重新构建一遍，并用字节不同的新文件覆盖已经发布的安装包（`SHA256SUMS` 随之改变）。

标签构建成功后会发布四个平台的安装包和 Web 发行包，并附带：

- `SHA256SUMS.txt`：全部文件的校验和。
- `MyDataDev-<版本>-sbom.spdx.json`：依赖清单，由 `web` 作业扫描实际发出的 Web JAR 与前端、桌面端 lockfile 生成，覆盖打进 JAR 的 Java 依赖和前端、桌面端的运行时 npm 依赖。某个依赖爆出漏洞时，用它判断哪些版本受影响。**不含**桌面安装包自带的 Electron 与 Java 运行时：Electron 在 lockfile 里是开发依赖，扫描器默认跳过；Java 运行时由 jlink 在构建时生成，不在任何清单里。判断这两者的影响范围时，要按对应版本的 `desktop/package.json` 与构建所用的 JDK 核对。
- 构建来源证明：`release` 作业在发布前为每个文件签发 GitHub attestation，写明文件出自哪个仓库、提交与工作流运行。用户可用 `gh attestation verify <文件> --repo tanner-sh/MyDataDev` 核对。校验和与安装包放在同一处，防不住替换；证明的签名不在 Release 里，可以独立核对。

也可以从 Actions 页面手动运行工作流；手动运行只保存构建产物（含 SBOM），不创建 Release，也不签发证明。

## 更新检查

桌面端启动后会查一次 GitHub 的最新 Release（`desktop/src/update-check.ts`），有新版本就弹一个提示，点「打开下载页」跳到浏览器。

**只查、只提示，不下载也不安装。** 自动更新要代码签名和一个更新服务器，而当前是未签名发行（见下一节）—— 静默替换一个未签名的应用既做不到也不该做。

几处刻意的取舍：

- 整段吞异常，也不 await：离线、GitHub 不通、被限流都是最正常不过的结果，为它弹错误框或拖慢启动都是本末倒置。超时 5 秒。
- 草稿与预发布不提示。
- 开发模式（`MYDATADEV_DESKTOP_DEV_SERVER_URL` 存在时）不提示：本地版本号本来就可能落后于已发布的 tag。
- 版本比较按数字逐段比，不比字符串 —— `0.10.0` 比 `0.9.0` 新，这是这件事里唯一容易出错的地方，`update-check.test.ts` 盯着它。

## 无 Apple 开发者账号的发布策略

当前流水线不使用付费的 Apple Developer ID。macOS 应用会在打包时完成全量 ad-hoc 签名，确保 Electron、内嵌 Java Runtime 和应用资源构成一个签名结构完整的 `.app`。这会消除 `code has no resources but signature indicates they must be present` 这类产物自身的签名结构错误，但 ad-hoc 签名不能证明开发者身份，也不包含 Apple 公证。Gatekeeper 仍可能根据 macOS 版本显示“无法验证开发者”或“应用已损坏”。

- macOS 用户首次启动仍会被 Gatekeeper 阻止。确认下载文件的 SHA-256 与 Release 中的 `SHA256SUMS.txt` 一致后，先尝试打开一次，再进入“系统设置 → 隐私与安全性”点击“仍要打开”。
- 如果系统没有显示“仍要打开”，可在确认校验和后仅移除 MyDataDev 的下载隔离标记：

  ```bash
  sudo xattr -dr com.apple.quarantine "/Applications/MyDataDev.app"
  open "/Applications/MyDataDev.app"
  ```

- Windows 可能显示 SmartScreen 警告，用户需要确认来源后继续运行。
- Linux DEB/RPM 未使用发行仓库签名，应通过 Release 中的 `SHA256SUMS.txt` 校验下载文件，并可用 `gh attestation verify` 核对来源。

每次 macOS 构建都会对 DMG 内的应用执行 `codesign --verify --deep --strict`，并检查 bundle ID、ad-hoc 签名和资源密封。当前策略不能提供“下载后直接双击”的无警告体验；如果未来需要面向非开发用户无提示分发，仍需改为 Apple Developer ID 签名和公证。
