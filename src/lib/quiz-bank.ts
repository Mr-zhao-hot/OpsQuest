/* ═══════════════════════════════════════════════════════════════
   练习题库 —— 加载器 + 单元（板块）定义
   ────────────────────────────────────────────────────────────────
   题目本体全部住在 src/data/quiz/*.json 题包里：
   - 以后 AI 生成题目 / 用户笔记出题，只要对着题包 JSON 的 schema 生成，
     新文件放进 data/quiz/ 并在下面 PACKS 里注册一行，题目自动进题库。
   - 题包 schema（answer 永远写 0 = 正确项放第一位，展示时按 id 确定性打散）：
     {
       "pack": "docker", "title": "Docker 容器",
       "questions": [{
         "id": "docker-001",        // 全库唯一，分类前缀+序号
         "category": "docker",      // 细分类（掌握度按它统计）
         "topic": "镜像",            // 知识点（AI 薄弱点分析按它聚合）
         "q": "题干",
         "options": ["正确项","错项","错项","错项"],
         "answer": 0,
         "explain": "为什么对 + 另外三个错在哪",
         "level": 3                 // 可选：关联的训练关卡，答错可去练
       }]
     }
   - 只写模拟世界里真实存在的文件/命令（老房规）。
   ═══════════════════════════════════════════════════════════════ */

import linuxCore from "@/data/quiz/linux-core.json";
import dockerPack from "@/data/quiz/docker.json";
import windowsPack from "@/data/quiz/windows.json";

export type QuizCategoryId =
  | "config"
  | "cron"
  | "flags"
  | "fhs"
  | "env"
  | "files"
  | "perms"
  | "text"
  | "search"
  | "proc"
  | "net"
  | "disk"
  | "log"
  | "archive"
  | "vim"
  | "trouble"
  | "security"
  | "docker"
  | "windows";

export type QuizCategory = {
  id: QuizCategoryId;
  name: string;
  icon: string;
  /** 分类说明：一句话讲清这类题在练什么 */
  blurb: string;
  /**
   * 0 = 基础理论（目录含义、参数含义、环境变量这类一问一答的小题）
   * 1 = 进阶练习（单个工具的组合用法）
   * 2 = 压轴大题（配置文件精读、给现象选下一步的排错实战）
   * 「顺次全刷」按它排：小题在前、大题压轴。
   */
  tier: 0 | 1 | 2;
};

/** 练习本的单元（板块）：点一个单元进去做题；locked 的先占位等笔记出题 */
export type SectionId = "linux-basics" | "config-files" | "troubleshooting" | "docker" | "windows" | "k8s" | "nginx" | "python";

export type QuizSection = {
  id: SectionId;
  name: string;
  /** lucide 图标名（在 icons.tsx 里映射成组件） */
  icon: string;
  blurb: string;
  /** 这个单元包含哪些细分类 */
  categories?: QuizCategoryId[];
  /** 锁定单元：题目还没上架，先亮个预告 */
  locked?: boolean;
  /** 关联的训练平台（「去这关练」的跳转目标） */
  platform?: "linux" | "docker" | "windows";
};

export const QUIZ_SECTIONS: QuizSection[] = [
  { id: "linux-basics", name: "Linux 基础", icon: "Terminal", blurb: "目录结构、环境变量、短参数、文件权限、进程网络 —— 全部一问一答的小题", categories: ["fhs", "env", "flags", "files", "perms", "text", "search", "vim", "proc", "net", "disk", "log", "archive", "cron", "security"], platform: "linux" },
  { id: "config-files", name: "配置文件精读", icon: "ScrollText", blurb: "passwd 七列、fstab 六列、sudoers 四段、systemd unit 三段 —— 逐字段读懂", categories: ["config"], platform: "linux" },
  { id: "troubleshooting", name: "排错实战", icon: "Siren", blurb: "磁盘 97%、网站打不开、SSH 被爆破…… 给现象选下一步", categories: ["trouble"], platform: "linux" },
  { id: "docker", name: "Docker 容器", icon: "Container", blurb: "镜像、容器生命周期、数据卷、网络、Compose、Swarm 与排错", categories: ["docker"], platform: "docker" },
  { id: "windows", name: "Windows 运维", icon: "AppWindow", blurb: "PowerShell、服务、进程、事件日志、磁盘与计划任务", categories: ["windows"], platform: "windows" },
  { id: "k8s", name: "Kubernetes", icon: "Boxes", blurb: "Pod / Deployment / Service —— 题目制作中，等着你的笔记来出题", locked: true },
  { id: "nginx", name: "Nginx", icon: "Network", blurb: "location 匹配、反代与 502、日志与限流 —— 题目制作中", locked: true },
  { id: "python", name: "Python · AI", icon: "Bot", blurb: "Python 与大语言模型时代的运维 —— 题目制作中，等你的笔记来出题", locked: true },
];

export type QuizQuestion = {
  /** "fstab-07" —— 分类前缀 + 序号 */
  id: string;
  category: QuizCategoryId;
  /** 知识点（如「镜像」「服务」）：错题本与 AI 薄弱点分析按它聚合 */
  topic: string;
  q: string;
  /** 固定四个选项 */
  options: [string, string, string, string];
  /** 正确项下标 */
  answer: 0 | 1 | 2 | 3;
  /** 解析：为什么对、另外三个错在哪 */
  explain: string;
  /** 关联的真实文件（在模拟机器上真的存在），答错时可以去 cat 它 */
  file?: string;
  /** 关联关卡 id：答错了可以回这一关动手练 */
  level?: number;
  /** 所属单元（QUIZ_SECTIONS 的 id） */
  section: SectionId;
};

export const QUIZ_CATEGORIES: QuizCategory[] = [
  { id: "fhs", name: "目录结构", icon: "🗂", blurb: "/etc /var /usr /srv /opt 各自装什么、什么不该往里面放", tier: 0 },
  { id: "env", name: "环境变量", icon: "🔧", blurb: "PATH / HOME / export、三种「环境配置文件」的作用域", tier: 0 },
  { id: "flags", name: "短参数专项", icon: "🔤", blurb: "同一个 -l -a -h -v -r 在不同命令后面的不同含义", tier: 0 },
  { id: "files", name: "文件与目录", icon: "📁", blurb: "ls / cp / mv / rm / mkdir / ln -s 的日常", tier: 0 },
  { id: "perms", name: "权限与用户", icon: "🔐", blurb: "rwx、644/755、chmod / chown、su 与 sudo", tier: 0 },
  { id: "docker", name: "Docker 容器", icon: "📦", blurb: "镜像、容器生命周期、数据卷、网络、Compose 与排错", tier: 1 },
  { id: "windows", name: "Windows 运维", icon: "🪟", blurb: "PowerShell、服务、进程、日志、磁盘与计划任务", tier: 1 },
  { id: "text", name: "文本处理", icon: "✂️", blurb: "cat / head / tail / wc / sort / uniq / cut", tier: 1 },
  { id: "search", name: "搜索查找", icon: "🔍", blurb: "grep 与 find 的常用姿势和常用坑", tier: 1 },
  { id: "vim", name: "vim 与分页器", icon: "📖", blurb: "i / Esc / :wq / :s，以及 less 的键盘", tier: 1 },
  { id: "proc", name: "进程与服务", icon: "⚙️", blurb: "ps / top / kill / systemctl 看和管进程", tier: 1 },
  { id: "net", name: "网络与端口", icon: "🌐", blurb: "ss / ping / curl、端口在听是什么意思", tier: 1 },
  { id: "disk", name: "磁盘与内存", icon: "💽", blurb: "df / du / mount / free、人读单位与精确值", tier: 1 },
  { id: "log", name: "日志分析", icon: "📋", blurb: "从日志里把根因捞出来", tier: 1 },
  { id: "archive", name: "打包压缩", icon: "🧰", blurb: "tar 的 -c -x -t -z -C 和「先备份再动手」", tier: 1 },
  { id: "cron", name: "定时任务", icon: "⏰", blurb: "五个时间字段、-l -e -r -u、用户表与系统表的列差异", tier: 1 },
  { id: "security", name: "安全加固", icon: "🛡", blurb: "收紧权限、封禁来源、审计登录", tier: 1 },
  { id: "config", name: "配置文件格式", icon: "📄", blurb: "passwd 七列、fstab 六列、unit 三段、nginx.conf 的层级 —— 逐字段读懂", tier: 2 },
  { id: "trouble", name: "排错实战", icon: "🚒", blurb: "给一个现象，选出正确的下一步", tier: 2 },
];

/** 选项顺序打散。
 *  题包里正确项固定写在第一位（answer: 0）—— 出题最省事，AI 对着 schema 生成也不容易写错答案；
 *  展示前按 id 做一次确定性置换：
 *   ① 正确选项的位置是散开的（不然一套题刷下来全是 A，等于没在考）
 *   ② 用 id 当种子 ⇒ 服务端渲染与客户端水合拿到同一个顺序，不会有 hydration 抖动
 */
function scrambleOptions(
  id: string,
  options: [string, string, string, string],
  answer: number,
): { options: [string, string, string, string]; answer: 0 | 1 | 2 | 3 } {
  let seed = 0;
  for (let i = 0; i < id.length; i += 1) seed = (seed * 131 + id.charCodeAt(i)) % 2147483647;
  if (seed === 0) seed = 1; // xorshift 的种子不能是 0，否则永远是 0
  const next = () => {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  const order = [0, 1, 2, 3];
  for (let i = 3; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const swap = order[i];
    order[i] = order[j];
    order[j] = swap;
  }
  return {
    options: order.map((k) => options[k]) as [string, string, string, string],
    answer: order.indexOf(answer) as 0 | 1 | 2 | 3,
  };
}

type RawRow = {
  id: string;
  category: string;
  topic?: string;
  q: string;
  options: string[];
  answer: number;
  explain: string;
  file?: string;
  level?: number;
};

type RawPack = { pack: string; title: string; questions: RawRow[] };

/** linux-core 一个题包装着三个单元的题：按分类反查它属于哪个单元 */
function sectionOfCategory(category: string): SectionId {
  const owner = QUIZ_SECTIONS.find((s) => s.categories?.includes(category as QuizCategoryId));
  return (owner?.id ?? "linux-basics") as SectionId;
}

/** 校验并适配一条原始题：schema 不合规矩的直接跳过（个别坏题不能把整个练习本拖死） */
function adaptRow(row: RawRow): QuizQuestion | null {
  const problems: string[] = [];
  if (!row.id) problems.push("缺 id");
  if (!row.q) problems.push("缺题干");
  if (!Array.isArray(row.options) || row.options.length !== 4) problems.push("选项不是 4 个");
  else if (new Set(row.options).size !== 4 || row.options.some((o) => !String(o).trim())) problems.push("选项为空或重复");
  if (!Number.isInteger(row.answer) || row.answer < 0 || row.answer > 3) problems.push("answer 越界");
  if (!row.explain || !row.explain.trim()) problems.push("缺解析");
  if (problems.length) {
    if (typeof console !== "undefined") console.warn(`[quiz-bank] 跳过不合格题目 ${row.id || "(无 id)"}: ${problems.join("、")}`);
    return null;
  }
  const category = row.category as QuizCategoryId;
  const mixed = scrambleOptions(row.id, row.options as [string, string, string, string], row.answer);
  const question: QuizQuestion = {
    id: row.id,
    category,
    topic: row.topic || category,
    q: row.q,
    ...mixed,
    explain: row.explain,
    section: sectionOfCategory(category),
  };
  if (row.file) question.file = row.file;
  if (row.level !== undefined) question.level = row.level;
  return question;
}

function loadPack(pack: RawPack): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  const seen = new Set<string>();
  for (const row of pack.questions) {
    if (seen.has(row.id)) {
      if (typeof console !== "undefined") console.warn(`[quiz-bank] 重复题目 id 被跳过: ${row.id}`);
      continue;
    }
    seen.add(row.id);
    const adapted = adaptRow(row);
    if (adapted) out.push(adapted);
  }
  return out;
}

/** 以后加新题包：JSON 丢进 src/data/quiz/ + import + 这里加一行，题目自动进库 */
const PACKS: RawPack[] = [linuxCore, dockerPack, windowsPack] as RawPack[];

export const QUIZ_BANK: QuizQuestion[] = PACKS.flatMap(loadPack);

export function questionsOf(category: QuizCategoryId): QuizQuestion[] {
  return QUIZ_BANK.filter((item) => item.category === category);
}

/** 某个单元的全部题目 */
export function questionsOfSection(section: SectionId): QuizQuestion[] {
  return QUIZ_BANK.filter((item) => item.section === section);
}

/** 基础理论专卷的范围：目录含义、参数含义、环境变量这些「一问一答」的小题 */
export const BASIC_CATEGORIES: QuizCategoryId[] = ["fhs", "env", "flags", "files", "perms"];

/** 按分类 tier 稳定排序：基础小题在前、排错实战压轴；同分类内保持声明顺序 */
export function sortByTier(questions: QuizQuestion[]): QuizQuestion[] {
  const tierOf = new Map(QUIZ_CATEGORIES.map((c) => [c.id, c.tier]));
  return questions
    .map((q, i) => ({ q, i }))
    .sort((a, b) => (tierOf.get(a.q.category) ?? 1) - (tierOf.get(b.q.category) ?? 1) || a.i - b.i)
    .map(({ q }) => q);
}

/** 题目 → 所在单元（找不到归 linux-basics 兜底） */
export function sectionOfQuestion(question: QuizQuestion): QuizSection {
  return QUIZ_SECTIONS.find((s) => s.id === question.section) ?? QUIZ_SECTIONS[0];
}
