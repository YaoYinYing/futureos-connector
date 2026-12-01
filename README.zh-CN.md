# futureos-connector

[English](README.md) | 简体中文

一个 [magpie](https://usemagpie.ai) **agent 插件**：让 FutureOS 在 magpie 的 **Agents** 页面
里拥有自己独立的一行——用 FutureOS 的名字、FutureOS 的图标，用量也记在它自己名下，
而不是记在它的 HTTP 客户端自称的名字下面。

## 为什么需要它

magpie 按请求携带的 API key 把调用归属到某个 agent。FutureOS 用自己的 JSON 文件保存
provider 配置，所以这个插件写了一个 provider，指向 magpie 的网关并带上
`magpie-futureos` 这个 key——magpie 会把用该 key 发出的每个请求都记成 `futureos`。
在开发它的这台机器上实测：FutureOS 发起的一次运行落在 `~/.config/magpie/usage.jsonl` 里，
记为 `"agent":"futureos"`、`"req":"group/levin-power"`。

同一个 key 也让 magpie 的 Agents 页、模型选择器和用量页为它有一行、一个名字和一个图标，
于是 FutureOS 和别的 agent 一样可以被选择、被计量。

## 安装

**不要用 magpie 自带的插件浏览器安装本插件。** magpie 的 *Plugins → 添加插件* 只把包装
下来就结束了：`slot.js` 被 pin 之前 agent 模块会拒绝加载，而 magpie 没有办法去执行这个
pin。结果是插件显示为「已安装」，`magpie plugin` 里报错（“didn't load: not pinned yet”），
Agents 页没有 FutureOS 这一行。下面这些脚本做的就是这一步——而且它们还要在 FutureOS 里
建 provider，那是任何插件都做不到的。

### 先退出 FutureOS

FutureOS 的 Agent 是 `models.json` 和 `auth.json` 的唯一写入者。在它运行时写进去的
provider，会在它下一次保存时丢掉，所以安装脚本一旦发现 FutureOS 的 socket 有人在应答
就会停下。关掉 FutureOS 的窗口，它内嵌的 Agent 也会一起退出。

### macOS 和 Linux

```sh
curl -fsSL https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.sh | sh
```

需要 Node.js 18+（`node --version`）。请在终端里跑，不要塞进别的 app 的沙箱里。

Linux 上 magpie 的命令行是 release 里的 `magpie-cli-linux-amd64`：把它按 `magpie` 或
`magpie-cli` 的名字放进 PATH，或者丢到 `~/.local/bin`，或者用 `MAGPIE=/path/to/magpie-cli`
指定。

### Windows

PowerShell：

```powershell
irm https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.ps1 | iex
```

因为这一行是用 `iex` 执行的，带不了参数；想要 `-List`、`-DryRun`、`-NoModels`、`-Force`、
`-Link`、`-Magpie`、`-Spec` 就克隆一次：

```powershell
git clone https://github.com/YaoYinYing/futureos-connector.git
cd futureos-connector
powershell -ExecutionPolicy Bypass -File .\install.ps1 -List     # 现在配成了什么样
powershell -ExecutionPolicy Bypass -File .\install.ps1           # 配置并 pin
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Link     # 顺便生成 `magpie` 命令
```

**`install.ps1` 还没有在真实的 Windows 机器上跑过。** FutureOS 确实有 Windows 版本
（它文档里写了 macOS、Windows、Linux），这个脚本用的是同样的步骤和同样的
`%USERPROFILE%\.future\agent` 路径，但请当作「已审查、未验证」。有真机验证的是
macOS/Linux 那个脚本。

### 安装脚本写了什么

FutureOS 把这件事拆在三个文件里，而 magpie 只写一个，所以另外两个由安装脚本写。

| 文件 | 写入内容 | 之后由谁写 |
| --- | --- | --- |
| `~/.future/agent/models.json` | **一个 provider** `magpie`：`api: openai-completions`、`baseUrl: http://127.0.0.1:3425/v1`，以及 magpie 的模型目录作为模型列表（每个名字前缀是它的渠道） | FutureOS 的 Agent——要重新同步就再跑一次安装脚本 |
| `~/.future/agent/auth.json` | `magpie: { type: "api_key", key: "magpie-futureos" }` | 安装脚本 |
| `~/.future/agent/settings.json` | `defaultModel`，以及 pin 进 `slot.js` 的路径 | magpie，在你选模型时 |

每次写入都会在旁边留一份 `*.bak-<时间戳>`，值本来就对时不会写。文件是合并而不是替换：
你原有的 provider、key 和设置都保持原样。

## 模型是怎么被选中的

FutureOS 用一个字符串表示默认模型：`defaultModel`，拼法是 `"<provider>/<模型 id>"`。
而 magpie 会把它选中的**裸模型 id** 写到插件声明的那个路径上。正因为两种拼法不同，这个插件
会写两个键：

| `settings.json` 里的键 | 值 | 谁读它 |
| --- | --- | --- |
| `defaultModel` | `magpie/group/levin-power` | FutureOS，在会话开始时 |
| `magpieModel` | `group/levin-power` | magpie 的 Agents 行（显示、以及读回当前模型） |

## 只加一个 provider，以及模型列表为什么必须存在

连接器只往 FutureOS 里加**一个** provider——`magpie`，指向网关——绝不把 magpie 的渠道
变成一个个 provider。渠道是会变的；一旦作为「结构」写进别的应用的配置，每次变动都要做迁移。

模型**列表**是另一回事，这是 FutureOS 的约束，不是这里的选择。在 FutureOS 2.1.2 上实测：

- FutureOS 不会把未声明的模型 id 透传给网关。把 `defaultModel` 指向 provider 里没有的 id，
  调用会回退到该 provider 的第一个模型，然后失败（`"req":"sentinel"`、`"served":null`）。
- provider 的模型列表是**Agent 启动时**读取的。Agent 运行期间直接改磁盘上的 `models.json`，
  不重启就不生效。

所以列表必须写下来，而且不可能是实时视图。它是**派生数据**，不是结构：一个 provider、
magpie 的原样 id、渠道放在每个模型的**名字**里：

| id（magpie 实际路由的） | 名字（选择器里显示的） |
| --- | --- |
| `auto/Qwen` | `auto: Qwen` |
| `west-lake-ts/Qwen` | `west-lake-ts: Qwen` |
| `ollivander/Qwen` | `ollivander: Qwen` |
| `west-lake-local-tunnel/Qwen` | `west-lake-local-tunnel: Qwen` |

渠道放在**最前面**，因为 FutureOS 会截断长名字（`DeepSeek V4.1 Flash 1…`）——放后缀的话，
被截掉的正好是渠道。也不能用 `·`：FutureOS 会直接拒绝这种名字
（`failed to save …: provider model name is invalid or too long`，中文同理）。

magpie 目录变化时重跑一次脚本刷新列表即可；FutureOS 里别的东西都不动，magpie 下线的模型
会从选择器里消失，而不是留下一个死 provider。

`magpieModel` 不是 FutureOS 的设置；FutureOS 会原样保留不认识的键，而你在
`magpie futureos default` 断开时，magpie 会把它删掉。magpie 写过的每个键都会被记住，
断开时逐个还原。

## 使用流程

1. **一条命令安装** —— `install.sh`（见下）。它会装插件、把 magpie 的 provider 写进
   FutureOS，并记住 FutureOS 安装前的样子。
2. **magpie → Agents → FutureOS 那一行 → 选一个模型或路由组。** 那一行列的是 magpie
   自己的目录，所以 `group/…`、`auto/…` 这些组和单个模型都在里面。
3. **启动 FutureOS，直接用。** 你选的模型就是 `defaultModel`。
4. **在 FutureOS 里换模型** —— 它自己的选择器会列出 magpie 的全部模型，每个名字前面是该模型
   来自的渠道（`west-lake-ts: Qwen`、`auto: DeepSeek V4.1 Flash 1017`）。选中后下一条消息
   就生效，**不用重启**；magpie 那一行也会跟着变，因为两边读的是同一个键。
5. **退出 FutureOS 后还原** —— 在 FutureOS 关闭的前提下：

   ```sh
   sh install.sh --uninstall      # Windows: .\install.ps1 -Uninstall
   ```

   它会移除插件、本连接器的 provider 与 key，并把 `settings.json`、`models.json`、
   `auth.json` 恢复成安装前的原样——如果 FutureOS 本来没有这些文件，就删掉（即出厂状态）。

   **只跑 `magpie futureos default` 不够** —— 实测：它确实把 `defaultModel` 还原成 `""`，
   而且即使 FutureOS 正在运行，这个值也不会被它改写；但之后再跑一次，请求仍然走了 magpie
   （`"req":"group/levin-power"`），因为 provider 和它的 57 个模型还在 `models.json` 里，
   FutureOS 会回退到其中一个 magpie 模型。magpie 的断开只能还原「插件指定的那一个文件」里的
   键，provider 在另一个文件里。要完整还原请用 `--uninstall`。

## 手动安装

只在调试安装过程时用。在 magpie 界面里加插件是不够的（见上文），所以下面这几步就是
安装脚本真正做的事：

```sh
magpie plugin add github:YaoYinYing/futureos-connector
node ~/.config/magpie/plugins/node_modules/futureos-connector/tools/pin-slot.mjs
magpie plugin off futureos-connector
magpie plugin on  futureos-connector
```

留意 magpie 用的两个名字。**包名** `futureos-connector` 是给 `plugin add/off/on/list`
用的；**agent id** `futureos` 才是选模型时用的：

```sh
magpie futureos group/levin-power   # 给这个 agent 选一个模型
magpie futureos                     # 看当前用的模型
magpie futureos default             # 断开，还原 FutureOS 的设置
```

provider 那部分也可以用 FutureOS 自己的 CLI 做，桌面端 Providers 页做的就是同一件事——
想核对安装脚本写的是不是一回事，可以用它：

```sh
future models provider set magpie --name magpie --api openai-completions \
  --base-url http://127.0.0.1:3425/v1 --key magpie-futureos
future models providers --json      # 看 hasApiKey: true 和模型列表
```

这条命令需要 FutureOS 的 Agent 在运行——而那种情况下写 provider 本来就是它的事，
不是安装脚本的事。

## 为什么需要 `pin-slot`

magpie 的 agent 插件跑在 magpie 自己进程内的 `moejs` 里——没有 Node、没有 `fs`、
没有 `process.env`、也没法执行命令。它们**只能写一个 JSON 文件里已经存在的键路径**。
而 FutureOS 的配置是三个文件，其中只有 `settings.json` 里有 magpie 运行时该改的东西。

其余部分由 `tools/pin-slot.mjs` 做一次：

| 命令 | 作用 |
| --- | --- |
| `node tools/pin-slot.mjs` | 建立/刷新 `magpie` provider、同步 magpie 的模型目录、写入 key、pin `settings.json` |
| `--list` | 打印路径、provider、key 和模型数量 |
| `--dry-run` | 只说会改什么，不写任何东西 |
| `--no-models` | 不动 provider 的模型列表 |
| `--force` | 即使 FutureOS 在运行也写；并覆盖指向别处的同名 `magpie` provider |
| `--gateway <url>` | magpie 的网关，默认 `http://127.0.0.1:3425/v1` |
| `--key <key>` | agent key，默认 `magpie-futureos` |
| `--dir <path>` | FutureOS 的家目录不是 `~/.future` 时指定（或用 `FUTURE_HOME`） |

有一个细节它不交给运气：**`defaultModel` 必须在 magpie 第一次写它之前就存在于
`settings.json` 里。** magpie 会记住每个键在写入前的值并还原，而原本不存在的键，断开后
会变成一个值而不是消失——在 magpie 0.1.5085 上实测：magpie 创建的键，断开后仍留在
`settings.json` 里。所以安装脚本在键缺失时会补上 `"defaultModel": ""`；FutureOS 把空串
读作「没有默认模型」，这本来就是这个键缺失时的含义。

## 局限

- **模型列表是快照。** magpie 的模型目录在安装时被复制进 FutureOS，因为 FutureOS 不会透传
  未声明的 id，而且只在 Agent 启动时读一次 provider 的列表。magpie 之后新增的模型和渠道
  都不在里面，除非你重跑一次安装脚本（先退出 FutureOS）。Agents 行仍然能选到它们，
  只是 FutureOS 找不到。
- **渠道写在模型名里。** 那是 FutureOS 除 id 之外唯一为单个模型显示的文字，而 `·` 和中文会被
  拒绝，所以写成 `west-lake-ts: Qwen` 而不是 `Qwen · west-lake-ts`。
- **`magpieModel` 是一个多余的键。** FutureOS 会忽略不认识的设置键，magpie 断开时也会删掉
  它——但如果 FutureOS 哪天改成用强类型结构整体重写 `settings.json` 而不是合并，这个键就
  会消失，magpie 那一行也就显示不出当前模型。`defaultModel` 本身是 FutureOS 的真设置，
  不受影响。
- **不带价格。** magpie 的 `/v1/models` 给的是每 token 的价格和它自己的币种，而 FutureOS
  要的是每 100 万 token 的价格；猜错币种会让每次请求的费用标签都是错的，所以连接器只复制
  名称、上下文窗口、最大输出、是否支持图片和 reasoning 标记。
- **provider 必须用 `openai-completions`。** FutureOS 只接受 `openai-completions`、
  `openai-responses` 和 `anthropic`；`openai` 会被拒绝为
  “unsupported provider API type”。连接器用 `openai-completions`，也就是 magpie 网关
  为 `/v1/chat/completions` 提供的协议。
- **FutureOS 自己的选择器里还能看到别的 provider。** 这个插件不隐藏也不删除其它 provider，
  它只是加了一个，并把默认模型指向它。
- **在 magpie 里断开 ≠ 卸载。** magpie 的断开只还原它写过的键（包括 `defaultModel`），
  这部分是可靠的（未观察到 FutureOS 侧改写它）。但它删不掉 `models.json` 里的 provider，
  所以 FutureOS 仍会列出 magpie 的模型，并回退到其中一个（实测：`defaultModel` 为空时
  `"req":"group/levin-power"`）。要彻底移除并还原文件，用 `install.sh --uninstall`。
- **选择器里的模型是 magpie 目录的快照。** 已列出的模型在 FutureOS 内切换立即生效；
  magpie 之后新增的模型，需要重跑一次安装器（先退出 FutureOS）才会出现。
- **一个 agent，一个 provider id。** 连接器占用 provider id `magpie`。如果你已经有一个
  同名但指向别处的 provider，它会拒绝，除非你传 `--force`。

## 已验证

macOS 27.0.1（arm64）、FutureOS 2.1.2（`com.futureos.desktop`，Developer ID：Future Gene
Technology (hangzhou) Co., Ltd）、magpie 0.1.5085、Node 26.12.0：

- FutureOS 此前从未配置过：没有 `models.json`、没有 `settings.json`、没有 `auth.json`
  ——正是全新安装的情况。
- `node tools/pin-slot.mjs` 用 magpie `/v1/models` 的 64 个模型建好了 `magpie` provider，
  把 key 写进 `auth.json`，并 pin 了 `SETTINGS = "~/.future/agent/settings.json"`。
  FutureOS 的 Agent 在这个配置上启动，列出该 provider 且 `hasApiKey: true`。
- `magpie plugin add` + `plugin on` → `magpie ls` 出现 FutureOS 行，指向
  `~/.future/agent/settings.json`。
- `magpie futureos group/levin-power` → `settings.json` 多了
  `"defaultModel": "magpie/group/levin-power"` 和 `"magpieModel": "group/levin-power"`；
  `magpie futureos` 能显示该模型。
- 在 FutureOS 的 Agent 运行时，`future run --no-wait "Reply with exactly: ok"` 在
  `~/.config/magpie/usage.jsonl` 产生一条 `"agent":"futureos"`、
  `"req":"group/levin-power"`、`"served":"deepseek-flash"`——整条链路成立：
  FutureOS → magpie 网关 → 后面的模型。
- `magpie futureos default` 把 `settings.json` **逐字节还原**（与连接前的副本 `cmp`：
  完全一致），多余的 `magpieModel` 也消失了。
- 不 pin 时，插件拒绝加载，`magpie ls` 没有 FutureOS 行。

之后在**出厂状态**的 FutureOS 上把五步全跑了一遍（macOS 27.0.1、FutureOS 2.1.2、
magpie 0.1.5085，`~/.future/agent` 里 `settings.json` / `models.json` / `auth.json`
三个文件都不存在）：

- `curl …/install.sh | sh` → 插件装上、provider `magpie` 建好（57 个模型）、快照记录下
  三个文件原本都不存在。
- `magpie futureos group/levin-power` → `defaultModel` = `magpie/group/levin-power`。
- 跑一次：`"req":"group/levin-power"`、`"served":"deepseek-flash"`、`"agent":"futureos"`。
- **Agent 不重启的情况下切换**（写的就是 FutureOS 选择器写的那个键）：改成
  `magpie/auto/Qwen` → 下一次 `"served":"Qwen"`；再改成 `magpie/west-lake-ts/Qwen` →
  下一次 `"req":"west-lake-ts/Qwen"`，全程没有重启。
- `magpie futureos default` → `settings.json` 回到 `{"defaultModel": ""}`。
- `sh install.sh --uninstall` → 三个文件被删除（出厂态）、插件移除、`magpie ls` 里没有
  FutureOS 行。另外在沙箱里带着用户自有 provider 测过：三个文件都**逐字节**还原。

把渠道区分开这件事试了三次，每次都是由实测决定的（magpie 0.1.5085）：按渠道拆 provider
（`magpie-west-lake-ts`）端到端是通的——`defaultModel: "magpie-west-lake-ts/west-lake-ts/Qwen"`，
跑一次得到 `"agent":"futureos"`、`"req":"west-lake-ts/Qwen"`——但它把 magpie 会变的结构
写进了 FutureOS。而「单个槽位模型 + 插件每次连接改写它」不可行：`models.json` 的改动不重启
Agent 不生效，等于每换一次模型都要重启 FutureOS。最终交付的是：一个 provider，渠道写在模型名里
——57 个 id、0 个重名，用 `magpie/group/levin-power` 跑一次得到
`"req":"group/levin-power"`、`"agent":"futureos"`。

构建过程中踩到、并且已经修掉的两个坑，留给后来人：用本地目录
`magpie plugin add ./dir` 安装时 `package.json` 必须有 `main`；`icon-data.js` 里长
`data:` URI 必须写成一行，moejs 不接受跨行的字符串字面量。

## 图标

`icon-data.js` 里存着 FutureOS 应用图标的 128 px PNG（`data:` URI），取自
`FutureOS.app/Contents/Resources/icon.icns`；`icon.png` 是同一张图，供本 README 和仓库
卡片使用。magpie 会把它解码一次到 `~/.config/magpie/icons/<hash>.png`，然后用在 agent 行、
模型选择器和用量页上。

图标是 FutureOS 的应用图标，归 FutureOS 所有；放在这里只是为了给 FutureOS 自己那一行
贴标签，与其它 magpie agent 的做法一致。如果你要发布分支版本，请换成自己的图。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
