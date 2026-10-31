/* ═══════════════════════════════════════════════════════════════
   任务判定 —— 学生必须真正敲出「对的命令」才算完成
   规则：
   1. 完全一致 → 通过
   2. 命令名一致 + 所有「必需参数」都出现 → 通过（多写参数/flag 视为更好）
   3. 路径参数按「学生敲命令时所在的目录」展开成绝对路径再比：
      站起来敲 cat documents/notes.txt，和先 cd documents 再敲 cat notes.txt，
      摸到的是同一个文件 —— 算做到同一件事
   4. 其他情况一律不通过
      —— 这样学生不能靠「跑一条同族的其它命令」蒙过任务。
   5. 【新】步骤定义了 outcome（结果断言）时，**只看结果**，不再看命令：
      命令执行完之后检查「世界变成什么样了」，只要结果对了就算做到 ——
      用 `less` 还是 `cat`、`start` 还是 `restart`、`ll` 还是 `ls -l`，都无所谓。
      可断言的东西：文件/目录是否存在、内容是否一致、权限、所有者、软链接、
      这条命令打印了什么（output）、服务最终状态（service）、环境变量（env）、
      当前目录（cwd）、当前身份（user）、挂载点（mounted）。
      只有「结果没法观察」的步骤（例如 vim 怎么打开文件、cd - 回到上一个目录）
      才保留命令匹配判定 —— 那些步骤的 outcome 字段留空。
   ═══════════════════════════════════════════════════════════════ */

import type { ChallengeStep, StepOutcome, ShellState, ShellLine } from "./platforms";
import { firewallOutcomeSatisfied, deployOutcomeSatisfied, crontabOutcomeSatisfied } from "./platforms";
import { getNode, type FsNode } from "./linux-fs";

/** 去掉 sudo 前缀、压平空白、统一小写，方便比较 */
function normalize(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^sudo\s+/, "");
}

function isOptionalFlag(arg: string): boolean {
  return /^-[A-Za-z0-9]/.test(arg);
}

/** 同一个意思的写法，允许互相替代（~ 的各种表达、一个 flag 的两种写法） */
const ARG_ALIASES: Record<string, string[]> = {
  "~": ["", "~", "/home/student", "$home"],
  "/home/student": ["~", "$home"],
  // ps aux --sort=-%cpu 和 ps aux --sort -%cpu 在真机上是同一个意思
  "--sort=-%cpu": ["--sort -%cpu"],
  "--sort=-%mem": ["--sort -%mem"],
};

const stripSlash = (s: string) => s.replace(/\/+$/, "");

/**
 * 把路径按「当前所在目录」展开成绝对路径。
 * 只做字符串处理：不查文件系统、不追软链接 ——
 * 所以 cat ~/hosts-link 和 cat /etc/hosts 依旧是两回事，第 27 关的考点绕不过去。
 * Windows 路径统一小写（真机不区分大小写）。
 */
function toAbsolute(arg: string, cwd: string, home: string): string {
  const tidy = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const windows = /^[A-Za-z]:/.test(tidy(arg.trim()));
  let path = arg.trim().replace(/\\/g, "/");
  if (path === "~" || path === "~/") path = tidy(home);
  else if (path.startsWith("~/")) path = tidy(home) + path.slice(1);

  const absolute = path.startsWith("/") || /^[A-Za-z]:/.test(path);
  const base = absolute ? "" : tidy(cwd);
  const stack: string[] = [];
  for (const part of (base ? `${base}/${path}` : path).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { stack.pop(); continue; }
    stack.push(part);
  }
  // 从家目录（绝对路径）往下走的，结果也是绝对路径 —— 开头的斜杠不能丢
  const rooted = absolute || (!windows && base.startsWith("/"));
  const joined = rooted && !windows ? `/${stack.join("/")}` : stack.join("/");
  return windows ? joined.toLowerCase() : joined;
}

/**
 * 必需参数是否出现 —— 按「词」比较，不做子串匹配，
 * 否则 mkdir lab 会被 mkdir lab2 蒙过去。
 */
function argSatisfied(arg: string, typedParts: string[], home: string, cwd: string): boolean {
  const target = stripSlash(arg);
  const tokens = typedParts.map(stripSlash);
  // ./ 前缀是多余的（./documents 和 documents 指同一个地方），统一剥掉再比
  const normTokens = tokens.map((t) => t.replace(/^\.\//, ""));

  if (normTokens.includes(target)) return true;

  // ~/x 与 /home/student/x 指的是同一个位置
  if (target.startsWith("~/") && normTokens.includes(home + target.slice(1))) return true;
  if (target.startsWith(home + "/") && normTokens.includes("~" + target.slice(home.length))) return true;

  // 同一个文件的两种写法：标准答案里的路径按关卡起点（家目录）展开，
  // 学生敲的那个按「他敲这条命令时所在的目录」展开，展开后一致就是同一个文件。
  // 于是「先 cd 进去再干活」和「带全路径一次干完」等价，两种写法都算对。
  if (arg.includes("/") || arg.includes("\\") || arg.startsWith("~")) {
    const want = toAbsolute(arg, home, home);
    if (normTokens.some((part) => toAbsolute(part, cwd, home) === want)) return true;
  }

  const aliases = ARG_ALIASES[arg];
  if (!aliases) return false;
  // 跨词的等价写法：`--sort -%cpu` 拆成了两个词，得拼起来看
  if (aliases.some((alias) => alias.includes(" ") && normTokens.join(" ").includes(alias))) return true;
  return aliases.some((alias) => (alias === "" ? normTokens.length === 1 : normTokens.includes(stripSlash(alias))));
}

/**
 * 处理 `cmd1 && cmd2` 这种链 —— 学生很可能是「先 cd 再干活」。
 * 返回链上最后一段命令，以及把前面几段 cd 都走完之后所在的目录。
 */
function lastOfChain(raw: string, home: string, cwd: string): { command: string; cwd: string } {
  const segments = raw.split("&&").map((s) => s.trim()).filter(Boolean);
  let virtualCwd = cwd;
  for (const seg of segments.slice(0, -1)) {
    const cd = seg.match(/^cd(?:\s+(.+))?$/);
    if (!cd) continue;
    const target = (cd[1] || "~").trim();
    if (target === "-") continue; // cd - 要看 OLDPWD，这里不猜
    virtualCwd = toAbsolute(target, virtualCwd, home);
  }
  return { command: segments.at(-1) || raw, cwd: virtualCwd };
}

/**
 * 判断学生输入的命令是否完成了这一步。
 * @param step 关卡步骤（含标准命令）
 * @param raw 学生实际输入
 * @param home 当前用户家目录，用于 ~ 的等价比较
 * @param cwd 学生敲这条命令时所在的目录，用于把路径参数展开成绝对路径
 */
export function stepMatchesCommand(step: ChallengeStep, raw: string, home = "/home/student", cwd = home): boolean {
  const typedRaw = normalize(raw);
  const expected = normalize(step.command);
  if (!typedRaw || !expected) return false;
  if (typedRaw === expected) return true;

  // 先看 && 链的最后一段：把前面的 cd 走完再判定
  const { command: typed, cwd: effectiveCwd } = lastOfChain(typedRaw, home, cwd);
  if (typed === expected) return true;

  const typedParts = typed.split(" ");
  const expectedParts = expected.split(" ");

  // 命令名必须一致（cd 只认 cd，不接受 cp）
  if (typedParts[0] !== expectedParts[0]) return false;

  const requiredArgs = expectedParts.slice(1).filter((arg) => !isOptionalFlag(arg));
  if (!requiredArgs.length) {
    // 只要求命令名（例如 pwd、ls -a、echo）
    return true;
  }
  return requiredArgs.every((arg) => argSatisfied(arg, typedParts, home, effectiveCwd));
}

/** docker compose / docker system 这类两级命令，展示时保留两级 */
const SUBCOMMANDS: Record<string, string[]> = {
  docker: ["compose", "system", "volume", "network", "container", "image", "service", "swarm"],
  git: ["remote", "stash", "submodule"],
};

/** 从命令里取出工具名，用于「本关工具」展示与速查匹配 */
export function commandNameOf(command: string): string {
  const parts = normalize(command).split(" ").filter(Boolean);
  if (!parts.length) return "";
  const head = parts[0];
  const subs = SUBCOMMANDS[head];
  if (subs && parts[1] && subs.includes(parts[1])) return `${head} ${parts[1]}`;
  return head;
}

// ═══════════════════════════════════════════════════════════════
//  结果判定 —— 不看学生用什么命令，只看执行完之后「世界变成什么样了」
// ═══════════════════════════════════════════════════════════════

/** 把 linuxFs 里的 octal mode（如 0o755）转成真机 ls -l 看到的 "drwxr-xr-x" */
function modeToString(type: FsNode["type"], mode: number): string {
  const prefix = type === "dir" ? "d" : type === "symlink" ? "l" : "-";
  const perms = [((mode >> 6) & 7), ((mode >> 3) & 7), (mode & 7)];
  return prefix + perms.map((p) => ((p & 4) ? "r" : "-") + ((p & 2) ? "w" : "-") + ((p & 1) ? "x" : "-")).join("");
}

/** 路径相对家目录展开成绝对路径（outcome 里写的 path 都是相对于 ~ 的，如 "documents/hello.txt"；"~" 就是家目录本身） */
function homeAbs(p: string, home: string): string {
  const h = home.replace(/\/+$/, "");
  if (p === "~" || p === "~/") return h;
  if (p.startsWith("~/")) return `${h}/${p.slice(2)}`;
  if (p.startsWith("/")) return p;
  return `${h}/${p}`;
}

/**
 * 取路径最后一段的节点本身，**不跟着软链接走**。
 * getNode 会一路解析软链接跳到目标，判「这个链接指向哪」时必须看链接本身。
 * 中间几级的软链接照旧跟着走（真机也是这么解析的）。
 */
function getRawNode(root: FsNode, path: string, home: string, depth = 0): FsNode | null {
  if (depth > 8) return null;
  const parts = homeAbs(path, home).split("/").filter(Boolean);
  if (!parts.length) return root;
  let current: FsNode = root;
  for (let i = 0; i < parts.length; i += 1) {
    if (current.type !== "dir" || !current.children) return null;
    const child = current.children.get(parts[i]);
    if (!child) return null;
    if (i === parts.length - 1) return child;
    if (child.type === "symlink" && child.target) {
      const baseDir = `/${parts.slice(0, i).join("/")}`;
      const target = child.target.startsWith("/") ? child.target : `${baseDir}/${child.target}`;
      const next = getRawNode(root, target, home, depth + 1);
      if (!next) return null;
      current = next;
    } else {
      current = child;
    }
  }
  return current;
}

/**
 * 执行完一条命令后，检查这一步的「结果断言」是否满足。
 * @param outcome  断言 DSL
 * @param state    命令执行完的最新状态（linuxFs 是树根）
 * @param output   刚才那条命令打印出来的行（查看/搜索类断言读它）
 * @param home     当前用户家目录，用于把相对路径展开成绝对路径
 */
export function outcomeSatisfied(
  outcome: StepOutcome,
  state: ShellState,
  output: ShellLine[] = [],
  home = "/home/student",
): boolean {
  const fs = state.linuxFs;

  const check = (o: StepOutcome): boolean => {
    switch (o.kind) {
      case "file": {
        if (!fs) return false;
        const node = getNode(fs, homeAbs(o.path, home), home);
        if (!node || node.type !== "file") return false;
        if (o.contains != null) return (node.content ?? "").includes(o.contains);
        return true;
      }
      case "file-gone": {
        if (!fs) return false;
        const node = getNode(fs, homeAbs(o.path, home), home);
        return !node; // 不存在 = 任务完成了（rm / mv 走了）
      }
      case "dir": {
        if (!fs) return false;
        const node = getNode(fs, homeAbs(o.path, home), home);
        return !!node && node.type === "dir";
      }
      case "same": {
        if (!fs) return false;
        const srcNode = getNode(fs, homeAbs(o.src, home), home);
        const dstNode = getNode(fs, homeAbs(o.dst, home), home);
        if (!srcNode || !dstNode) return false;
        return (srcNode.content ?? "") === (dstNode.content ?? "");
      }
      case "perm": {
        if (!fs) return false;
        const node = getNode(fs, homeAbs(o.path, home), home);
        if (!node) return false;
        return modeToString(node.type, node.mode) === o.mode;
      }
      case "owner": {
        if (!fs) return false;
        const node = getNode(fs, homeAbs(o.path, home), home);
        return !!node && node.owner === o.user;
      }
      case "symlink": {
        if (!fs) return false;
        const node = getRawNode(fs, o.path, home);
        if (!node || node.type !== "symlink") return false;
        return (node.target ?? "") === o.target;
      }
      case "cwd": {
        // 「人现在站在哪」—— cd / cd ~ / cd - 这类任务真正的结果
        const want = homeAbs(o.path, home).replace(/\/+$/, "") || "/";
        const now = (state.cwd || home).replace(/\/+$/, "") || "/";
        return now === want;
      }
      case "user": {
        // 当前身份（su 之后是 root，exit 之后回到 student）—— 不看是不是用 su 切的
        return (state.currentUser || "student") === o.name;
      }
      case "mounted": {
        // 挂载点真的挂上了 —— 用 mount / mount -t 还是别的方式都无所谓
        const entry = state.mounts?.[homeAbs(o.path, home)];
        if (!entry) return false;
        return o.device == null || entry.device === o.device;
      }
      case "output": {
        // 只看这条命令打印了什么 —— 用 cat 还是 less、用 grep 还是 awk 都无所谓
        const printed = output.map((line) => line.text);
        const wanted = o.contains == null ? [] : Array.isArray(o.contains) ? o.contains : [o.contains];
        const banned = o.notContains == null ? [] : Array.isArray(o.notContains) ? o.notContains : [o.notContains];
        const all = printed.join("\n");
        if (o.lines != null && printed.length !== o.lines) return false;
        // 「不能出现」的断言是给「确认已经清干净了」用的（比如 iptables 里误封的网段没了）
        if (banned.length && banned.some((needle) => all.includes(needle))) return false;
        if (!wanted.length) return o.lines != null || banned.length > 0;
        return wanted.every((needle) =>
          o.exact
            ? printed.some((line) => line.trim() === needle)
            : all.includes(needle),
        );
      }
      case "service": {
        // 只认最终状态，不认学生用了 start / restart / enable 还是别的路径
        return state.services?.[o.name] === o.status;
      }
      case "env": {
        const value = state.env?.[o.key];
        if (value == null) return false;
        return o.value == null || value === o.value;
      }
      case "pager": {
        // 分页器（less / more）的操作账本：翻了几屏、搜了什么、按没按 q —— 键不是命令，账本才是结果
        const log = state.pagerLog;
        if (!log) return false;
        if (o.cmd && log.cmd !== o.cmd) return false;
        if (o.opened && !(log.opened || "").endsWith(o.opened)) return false;
        if (o.pagedDown != null && (log.pagedDown ?? 0) < o.pagedDown) return false;
        if (o.pagedUp != null && (log.pagedUp ?? 0) < o.pagedUp) return false;
        if (o.nextMatch != null && (log.nextMatch ?? 0) < o.nextMatch) return false;
        if (o.jumpedEnd && !log.jumpedEnd) return false;
        if (o.jumpedTop && !log.jumpedTop) return false;
        if (o.exited && !log.exited) return false;
        if (o.searched && !(log.searched || []).includes(o.searched)) return false;
        if (o.ignored && !(log.ignored || []).includes(o.ignored)) return false;
        return true;
      }
      case "firewall": {
        // 防火墙规则表：ufw / firewalld / iptables 哪一套写出来的都认，只看结果
        return firewallOutcomeSatisfied(state, o);
      }
      case "http":
      case "listener":
      case "port-free": {
        // 部署实战：请求真的发出去看返回什么 / 端口上有人听、还是被清空了
        return deployOutcomeSatisfied(o, state);
      }
      case "crontab": {
        // 定时任务：计划表文件（/var/spool/cron/crontabs/<用户>）里现在到底有几条什么任务
        return crontabOutcomeSatisfied(state, o);
      }
      case "all": {
        return o.of.every(check);
      }
    }
    return false;
  };
  return check(outcome);
}

/**
 * 「这条命令真的把世界改成要求的样子了吗？」
 *
 * 只看执行完的状态是不够的：像 `cd ~`（家目录）这种断言在关卡一开始就已经成立，
 * 学生随手敲个 `ls` 也会被判过关。所以还要回头看一眼「执行之前是不是已经是这样了」——
 * 之前就已经满足的，说明这条命令没做事，不算数；命令本身对不对由 stepMatchesCommand 兜底。
 *
 * @param before 这条命令执行之前的状态
 * @param after  执行之后的状态
 * @param output 这条命令打印出来的行
 */
export function outcomeAchieved(
  step: ChallengeStep,
  before: ShellState,
  after: ShellState,
  output: ShellLine[] = [],
  home = "/home/student",
): boolean {
  if (!step.outcome) return false;
  if (!outcomeSatisfied(step.outcome, after, output, home)) return false;
  // 打印类断言（output）本来就跟命令绑定：before 没输出，天然不会「之前就满足」
  return !outcomeSatisfied(step.outcome, before, [], home);
}
