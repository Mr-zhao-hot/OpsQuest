/* ═══════════════════════════════════════════════════════════════
   AI Quiz Generation Engine — Dynamic challenge creation
   ═══════════════════════════════════════════════════════════════ */

import type { PlatformId, ChallengeLevel } from "./platforms";

// ─── Quiz Template Types ─────────────────────────────────────

export interface QuizTemplate {
  id: string;
  platform: PlatformId;
  scenario: string;
  description: string;
  requiredCommands: string[];
  difficulty: 1 | 2 | 3 | 4 | 5;
  context: string;
}

export interface AIConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

// ─── Predefined Scenario Templates ───────────────────────────

export const quizTemplates: QuizTemplate[] = [
  // Linux scenarios
  { id: "lin-disk-full", platform: "linux", scenario: "磁盘空间不足", description: "服务器磁盘报警，需要排查并清理大文件", requiredCommands: ["df", "find", "rm", "du"], difficulty: 4, context: "生产服务器 /data 分区使用率超过 95%，应用开始报错" },
  { id: "lin-service-down", platform: "linux", scenario: "服务无法启动", description: "nginx 服务启动失败，需要排查原因", requiredCommands: ["systemctl", "journalctl", "cat", "grep"], difficulty: 4, context: "网站无法访问，nginx 服务状态为 failed" },
  { id: "lin-permission", platform: "linux", scenario: "权限问题", description: "用户无法访问某些文件", requiredCommands: ["ls", "chmod", "chown", "su"], difficulty: 3, context: "新员工 student 无法读取 /data 下的配置文件" },
  { id: "lin-log-analysis", platform: "linux", scenario: "日志分析", description: "从大量日志中提取关键信息", requiredCommands: ["grep", "tail", "wc", "sort"], difficulty: 3, context: "需要从 nginx 访问日志中统计 404 错误数量" },
  { id: "lin-user-mgmt", platform: "linux", scenario: "用户管理", description: "创建新用户并配置权限", requiredCommands: ["useradd", "passwd", "chmod", "chown"], difficulty: 3, context: "需要为新入职的运维工程师创建账号" },
  { id: "lin-backup", platform: "linux", scenario: "备份恢复", description: "制定并执行备份策略", requiredCommands: ["tar", "cp", "cron", "find"], difficulty: 4, context: "需要对 /etc 和 /home 进行每日增量备份" },
  { id: "lin-network", platform: "linux", scenario: "网络故障", description: "排查网络连接问题", requiredCommands: ["ip", "ss", "ping", "traceroute"], difficulty: 4, context: "服务器无法连接外部网络，但内网正常" },
  { id: "lin-process", platform: "linux", scenario: "进程异常", description: "查找并处理异常进程", requiredCommands: ["ps", "top", "kill", "lsof"], difficulty: 3, context: "服务器 CPU 使用率突然飙升到 100%" },
  { id: "lin-ssh-config", platform: "linux", scenario: "SSH 配置", description: "修改 SSH 安全配置", requiredCommands: ["cat", "vim", "systemctl", "chmod"], difficulty: 3, context: "安全审计要求修改 SSH 端口并禁用 root 登录" },
  { id: "lin-disk-mount", platform: "linux", scenario: "磁盘挂载", description: "添加新磁盘并挂载使用", requiredCommands: ["fdisk", "mkfs", "mount", "fstab"], difficulty: 4, context: "服务器新增了一块 100GB 数据盘需要挂载到 /data" },

  // Git scenarios
  { id: "git-conflict", platform: "git", scenario: "合并冲突", description: "解决分支合并冲突", requiredCommands: ["git merge", "git status", "git add", "git commit"], difficulty: 4, context: "两个开发者同时修改了 app.js 的同一行" },
  { id: "git-rollback", platform: "git", scenario: "版本回滚", description: "回滚到之前的稳定版本", requiredCommands: ["git log", "git revert", "git reset"], difficulty: 4, context: "新提交引入了严重 bug，需要紧急回滚" },
  { id: "git-branch-strategy", platform: "git", scenario: "分支策略", description: "实施 GitFlow 分支策略", requiredCommands: ["git branch", "git switch", "git merge"], difficulty: 3, context: "团队需要规范化的分支管理流程" },
  { id: "git-cherry-pick", platform: "git", scenario: "紧急修复", description: "从开发分支拣选紧急修复", requiredCommands: ["git cherry-pick", "git log", "git branch"], difficulty: 4, context: "main 分支需要紧急修复，但 fix 在 develop 分支上" },
  { id: "git-bisect", platform: "git", scenario: "Bug 定位", description: "用 bisect 二分查找引入 bug 的提交", requiredCommands: ["git bisect", "git log", "git show"], difficulty: 5, context: "测试发现最近某个提交引入了回归 bug" },
  { id: "git-submodule", platform: "git", scenario: "子模块管理", description: "管理项目依赖的子模块", requiredCommands: ["git submodule", "git clone", "git pull"], difficulty: 4, context: "项目依赖一个共享库，需要作为子模块引入" },
  { id: "git-stash-workflow", platform: "git", scenario: "工作流中断", description: "临时切换分支处理紧急任务", requiredCommands: ["git stash", "git switch", "git stash pop"], difficulty: 3, context: "正在开发新功能时需要切换分支处理 hotfix" },
  { id: "git-tag-release", platform: "git", scenario: "版本发布", description: "为发布版本打标签", requiredCommands: ["git tag", "git push", "git log"], difficulty: 2, context: "v2.0 版本准备发布，需要打标签" },

  // Windows scenarios
  { id: "win-service-fail", platform: "windows", scenario: "服务故障", description: "Windows 服务启动失败排查", requiredCommands: ["Get-Service", "Get-EventLog", "Start-Service"], difficulty: 4, context: "IIS 服务无法启动，网站无法访问" },
  { id: "win-disk-cleanup", platform: "windows", scenario: "磁盘清理", description: "清理 Windows 临时文件释放空间", requiredCommands: ["Get-Volume", "Get-ChildItem", "Remove-Item"], difficulty: 3, context: "C 盘空间不足，需要清理不需要的文件" },
  { id: "win-event-analysis", platform: "windows", scenario: "事件分析", description: "分析 Windows 事件日志", requiredCommands: ["Get-EventLog", "Get-WinEvent", "Select-String"], difficulty: 4, context: "服务器频繁蓝屏，需要从事件日志找原因" },
  { id: "win-network-diag", platform: "windows", scenario: "网络诊断", description: "排查 Windows 网络问题", requiredCommands: ["Test-Connection", "Get-NetIPConfiguration", "Get-NetTCPConnection"], difficulty: 3, context: "服务器间歇性无法访问外部网站" },
  { id: "win-perf-monitor", platform: "windows", scenario: "性能监控", description: "监控系统性能指标", requiredCommands: ["Get-Counter", "Get-Process", "Get-ComputerInfo"], difficulty: 4, context: "用户反馈应用响应缓慢" },
  { id: "win-user-admin", platform: "windows", scenario: "用户管理", description: "管理本地用户和组", requiredCommands: ["Get-LocalUser", "Get-LocalGroup", "New-LocalUser"], difficulty: 3, context: "需要创建新的管理员账号" },
  { id: "win-firewall", platform: "windows", scenario: "防火墙配置", description: "配置 Windows 防火墙规则", requiredCommands: ["Get-NetFirewallRule", "New-NetFirewallRule"], difficulty: 4, context: "需要开放特定端口允许外部访问" },
  { id: "win-scheduled-task", platform: "windows", scenario: "计划任务", description: "创建自动化计划任务", requiredCommands: ["Get-ScheduledTask", "Register-ScheduledTask"], difficulty: 3, context: "需要每天凌晨自动备份数据库" },

  // Docker scenarios
  { id: "docker-deploy", platform: "docker", scenario: "应用部署", description: "部署完整的微服务应用", requiredCommands: ["docker build", "docker run", "docker network", "docker volume"], difficulty: 5, context: "需要部署前端、后端、数据库三个容器" },
  { id: "docker-debug", platform: "docker", scenario: "容器调试", description: "排查容器运行异常", requiredCommands: ["docker logs", "docker exec", "docker inspect", "docker stats"], difficulty: 4, context: "容器启动后立即退出，需要排查原因" },
  { id: "docker-cleanup", platform: "docker", scenario: "资源清理", description: "清理 Docker 无用资源", requiredCommands: ["docker system df", "docker system prune", "docker rmi"], difficulty: 3, context: "服务器磁盘空间不足，Docker 占用了大量空间" },
  { id: "docker-network", platform: "docker", scenario: "网络隔离", description: "实现容器间网络隔离", requiredCommands: ["docker network create", "docker run --network", "docker network inspect"], difficulty: 4, context: "需要将前端和后端容器放在不同网络中" },
  { id: "docker-compose-deploy", platform: "docker", scenario: "Compose 部署", description: "用 Docker Compose 部署多服务", requiredCommands: ["docker compose up", "docker compose ps", "docker compose logs"], difficulty: 4, context: "使用 docker-compose.yml 部署完整应用栈" },
  { id: "docker-volume-mgmt", platform: "docker", scenario: "数据持久化", description: "管理容器数据持久化", requiredCommands: ["docker volume create", "docker run -v", "docker volume inspect"], difficulty: 3, context: "数据库容器需要持久化存储数据" },
  { id: "docker-security", platform: "docker", scenario: "安全加固", description: "加固容器安全配置", requiredCommands: ["docker run --read-only", "docker run --user", "docker inspect"], difficulty: 4, context: "安全审计要求容器以非 root 用户运行" },
  { id: "docker-swarm", platform: "docker", scenario: "集群管理", description: "管理 Docker Swarm 集群", requiredCommands: ["docker swarm init", "docker service create", "docker service ls"], difficulty: 5, context: "需要将应用扩展到多个节点运行" },
];

// ─── AI Configuration Management ─────────────────────────────

const STORAGE_KEY = "ops-center-ai-config";

/** 没有配置时的默认值（同一个对象引用，给 useSyncExternalStore 当快照用） */
export const EMPTY_AI_CONFIG: AIConfig = { apiKey: "", baseUrl: "", model: "gpt-4o-mini" };

/** 配置变化事件：设置页保存后通知所有读配置的界面 */
export const AI_CONFIG_EVENT = "ops-center-ai-config-change";

export function loadAIConfig(): AIConfig {
  if (typeof window === "undefined") return EMPTY_AI_CONFIG;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved);
  } catch {}
  return EMPTY_AI_CONFIG;
}

export function saveAIConfig(config: AIConfig): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  window.dispatchEvent(new Event(AI_CONFIG_EVENT));
}

/** useSyncExternalStore 要求快照引用稳定，所以解析结果缓存起来 */
let cachedSnapshot: AIConfig = EMPTY_AI_CONFIG;
let cachedRaw: string | null = null;

export function getAIConfigSnapshot(): AIConfig {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSnapshot = loadAIConfig();
  }
  return cachedSnapshot;
}

export function subscribeAIConfig(onChange: () => void): () => void {
  window.addEventListener(AI_CONFIG_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(AI_CONFIG_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function isAIConfigured(): boolean {
  const config = loadAIConfig();
  return Boolean(config.apiKey && config.baseUrl);
}

// ─── AI Quiz Generation ──────────────────────────────────────

export async function generateQuiz(
  platform: PlatformId,
  difficulty: 1 | 2 | 3 | 4 | 5,
  customScenario?: string,
): Promise<ChallengeLevel | null> {
  const config = loadAIConfig();
  if (!config.apiKey || !config.baseUrl) {
    throw new Error("请先在设置中配置 AI API Key 和 Base URL");
  }

  // Pick a random template for the platform/difficulty
  const matchingTemplates = quizTemplates.filter(
    t => t.platform === platform && Math.abs(t.difficulty - difficulty) <= 1
  );
  const template = customScenario
    ? { ...matchingTemplates[0] || quizTemplates[0], scenario: customScenario }
    : matchingTemplates[Math.floor(Math.random() * matchingTemplates.length)] || quizTemplates[0];

  const prompt = `你是一个运维培训系统的出题专家。请根据以下场景生成一个命令行挑战关卡。

平台: ${platform}
难度: ${difficulty}/5
场景: ${template.scenario}
描述: ${template.description}
上下文: ${template.context}
必须包含的命令: ${template.requiredCommands.join(", ")}

请严格按以下 JSON 格式返回（不要返回其他内容）：
{
  "title": "关卡标题",
  "subtitle": "一句话描述",
  "difficulty": ${difficulty},
  "icon": "一个emoji图标",
  "steps": [
    {
      "id": "step-1",
      "title": "步骤标题",
      "prompt": "完成后显示的教学说明",
      "hint": "给用户的提示",
      "command": "期望的命令",
      "action": "action-tag"
    }
  ]
}

要求：
1. 生成 3-6 个步骤
2. 每个步骤的 command 必须是 ${platform} 平台支持的命令
3. 步骤之间有逻辑递进关系
4. prompt 中包含教学性的解释
5. hint 给出明确的命令提示
6. difficulty 必须是 ${difficulty}`;

  const content = await chatCompletion(config, prompt, 0.8, 8192);

  // Extract JSON from response
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("AI 返回的内容不是有效的 JSON");
  }

  const parsed = JSON.parse(jsonMatch[0]);

  // Validate and construct ChallengeLevel
  return {
    id: Date.now(),
    title: parsed.title || template.scenario,
    subtitle: parsed.subtitle || template.description,
    difficulty: (parsed.difficulty || difficulty) as 1 | 2 | 3 | 4 | 5,
    icon: parsed.icon || "🤖",
    steps: (parsed.steps || []).map((s: { id: string; title: string; prompt: string; hint: string; command: string; action: string }, i: number) => ({
      id: s.id || `ai-step-${i + 1}`,
      title: s.title || `步骤 ${i + 1}`,
      prompt: s.prompt || "",
      hint: s.hint || s.command || "",
      command: s.command || "",
      action: s.action || `ai-step-${i + 1}`,
    })),
  };
}

export async function testAIConnection(): Promise<{ success: boolean; message: string }> {
  const config = loadAIConfig();
  if (!config.apiKey || !config.baseUrl) {
    return { success: false, message: "请先填写 API Key 和 Base URL" };
  }
  try {
    // max_tokens 给足：思考型模型（thinking 块）小额度会在思考阶段就被截断，正文块根本没生成
    const { protocol } = await chatWithProtocol(config, "ping", 0, 1024);
    const label = protocol === "anthropic" ? "Anthropic（/v1/messages）" : "OpenAI（/chat/completions）";
    return { success: true, message: `连接成功（${label}）！出题、判卷、薄弱点分析都已就绪。` };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : "连接失败：未知错误" };
  }
}

// ─── Random template selection for offline mode ──────────────

export function getRandomTemplate(platform: PlatformId, difficulty?: number): QuizTemplate {
  const filtered = quizTemplates.filter(
    t => t.platform === platform && (difficulty === undefined || Math.abs(t.difficulty - difficulty) <= 1)
  );
  return filtered[Math.floor(Math.random() * filtered.length)] || quizTemplates[0];
}

export function getTemplatesByPlatform(platform: PlatformId): QuizTemplate[] {
  return quizTemplates.filter(t => t.platform === platform);
}

// ─── AI 练习出题 + 薄弱点分析（练习本用） ─────────────────────

export type AIQuestion = {
  id: string;
  topic: string;
  q: string;
  options: string[];
  answer: number;
  explain: string;
};

export type TopicStat = { topic: string; attempts: number; right: number };

export type WeakReport = {
  summary: string;
  weakTopics: { topic: string; accuracy: number; attempts: number; advice: string }[];
  source: "ai" | "local";
};

export type GenerateMode = "new" | "drill";

/**
 * AI 出题（练习本的两个入口共用）：
 * - mode "new"   —— 出这个单元的新题（不重复学生做错过的坑，拓宽覆盖面）
 * - mode "drill" —— 针对易错题：把错题和知识点喂给 AI，生成同知识点的变式题
 * 生成结果走题包同款 schema，前端按 schema 校验，坏题直接丢弃。
 */
export async function generateQuestions(opts: {
  sectionName: string;
  mode: GenerateMode;
  count: number;
  topics: string[];
  wrongSamples?: { q: string; topic: string }[];
}): Promise<AIQuestion[]> {
  const config = loadAIConfig();
  if (!config.apiKey || !config.baseUrl) {
    throw new Error("请先在设置中配置 AI API Key 和 Base URL");
  }
  const isDrill = opts.mode === "drill";
  const wrongLines = (opts.wrongSamples ?? []).slice(0, 12).map((w) => `- 【${w.topic}】${w.q}`).join("\n");
  const prompt = `你是运维训练平台「OPS CENTER」的出题专家。请为练习本的「${opts.sectionName}」单元出 ${opts.count} 道四选一选择题。

${isDrill ? `学生在以下题目上反复出错，请围绕同样的知识点出「变式题」（换个场景考同一个坑，不要照抄原题）：
${wrongLines}
` : `本单元覆盖的知识点：${opts.topics.join("、")}。请均匀覆盖这些知识点，不要集中在某一个。
`}
出题规矩：
1. 只考真实存在的命令语法和文件（Linux/Docker/Windows 真实行为），不要编造不存在的命令或文件
2. 每题正好 4 个选项，选项互不重复、互不包含
3. explain 必须说清「为什么对」和「另外三个分别错在哪」
4. 题干具体、有场景感，不要出「以下哪个是正确的」这种空泛题
5. topic 用两三个字的中文知识点名（如「镜像」「systemctl」「iptables」）

严格按下面的 JSON 数组格式返回，不要返回任何其它文字：
[
  { "topic": "知识点", "q": "题干", "options": ["正确项", "错项", "错项", "错项"], "answer": 0, "explain": "解析" }
]`;

  const content: string = await chatCompletion(config, prompt, 0.8, 8192);
  const jsonMatch = content.match(/[[{][\s\S]*[\]}]/);
  if (!jsonMatch) throw new Error("AI 返回的内容不是有效的 JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    throw new Error("AI 返回的 JSON 解析失败，请重试");
  }
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<Partial<AIQuestion>>;
  const stamp = Date.now().toString(36);
  const out: AIQuestion[] = [];
  rows.forEach((row, i) => {
    const ok =
      row.q && Array.isArray(row.options) && row.options.length === 4 &&
      new Set(row.options).size === 4 && row.options.every((o) => typeof o === "string" && o.trim()) &&
      typeof row.answer === "number" && row.answer >= 0 && row.answer <= 3 && row.explain;
    if (!ok) return;
    out.push({
      id: `ai-${stamp}-${i}`,
      topic: String(row.topic || "综合"),
      q: String(row.q),
      options: (row.options as string[]).map((o) => String(o)),
      answer: row.answer as number,
      explain: String(row.explain),
    });
  });
  if (!out.length) throw new Error("AI 生成的题目都不合格，请重试");
  return out;
}

/**
 * 薄弱点分析：有 AI 配置时让 AI 结合统计数据写诊断；
 * 没配置时调用方用 localWeakReport() 兜底，功能不缺席。
 */
export async function analyzeWeakPoints(
  stats: TopicStat[],
  wrongSamples: { q: string; topic: string }[],
): Promise<WeakReport> {
  const config = loadAIConfig();
  const lines = stats
    .filter((s) => s.attempts > 0)
    .map((s) => `- ${s.topic}: 做过 ${s.attempts} 次，答对 ${s.right} 次（正确率 ${Math.round((s.right / s.attempts) * 100)}%）`)
    .join("\n");
  const wrongLines = wrongSamples.slice(0, 15).map((w) => `- 【${w.topic}】${w.q}`).join("\n");

  if (config.apiKey && config.baseUrl) {
    const prompt = `你是运维教练。学生练习数据如下（知识点: 正确率），错题样本附后。
请输出 JSON（不要其它文字）：
{ "summary": "两三句总体诊断（语气务实，像资深同事点评）",
  "weakTopics": [ { "topic": "知识点名（必须从学生做过的知识点里选）", "advice": "一句具体的补强建议，可以建议回哪一关动手练或用哪种题继续练" } ] }
最多列 3 个最薄弱的知识点，按严重程度排序。

统计数据：
${lines || "- （还没有作答记录）"}

错题样本：
${wrongLines || "- （错题本是空的）"}`;
    try {
      const content: string = await chatCompletion(config, prompt, 0.4, 4096);
      {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as { summary?: string; weakTopics?: { topic?: string; advice?: string }[] };
          const byTopic = new Map(stats.map((s) => [s.topic, s]));
          const weakTopics = (parsed.weakTopics ?? [])
            .filter((w) => w.topic)
            .slice(0, 3)
            .map((w) => {
              const stat = byTopic.get(String(w.topic));
              return {
                topic: String(w.topic),
                accuracy: stat ? stat.right / Math.max(1, stat.attempts) : 0,
                attempts: stat?.attempts ?? 0,
                advice: String(w.advice || "把相关题目再过一遍，并回到对应关卡动手敲一遍。"),
              };
            });
          if (weakTopics.length) {
            return { summary: String(parsed.summary || "").trim(), weakTopics, source: "ai" };
          }
        }
      }
    } catch {
      /* AI 失败就落到本地统计版 */
    }
  }
  return localWeakReport(stats, wrongSamples);
}

/** 没配 AI（或 AI 失败）时的本地统计版诊断：纯规则，够用且诚实 */
export function localWeakReport(stats: TopicStat[], wrongSamples: { q: string; topic: string }[]): WeakReport {
  const attempted = stats.filter((s) => s.attempts > 0);
  if (!attempted.length) {
    return { summary: "还没有作答记录 —— 先做一轮，这里会告诉你薄弱点在哪。", weakTopics: [], source: "local" };
  }
  const ranked = attempted
    .map((s) => ({ ...s, accuracy: s.right / s.attempts }))
    .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts);
  const weak = ranked.slice(0, 3).filter((s) => s.accuracy < 1);
  const overall = attempted.reduce((n, s) => n + s.right, 0) / attempted.reduce((n, s) => n + s.attempts, 0);
  const summary = wrongSamples.length
    ? `总体正确率 ${Math.round(overall * 100)}%，错题本里还有 ${wrongSamples.length} 道没消灭 —— 下面这些知识点错得最集中，建议先用「针对易错题继续出」把错题变式过一遍。`
    : `总体正确率 ${Math.round(overall * 100)}%，错题本是空的。继续保持，隔几天用「随机出题」回访防手生。`;
  return {
    summary,
    weakTopics: weak.map((s) => ({
      topic: s.topic,
      accuracy: s.accuracy,
      attempts: s.attempts,
      advice: s.accuracy < 0.5
        ? "错误率过半：建议回对应关卡动手敲一遍命令，再用「针对易错题继续出」巩固。"
        : "正确率偏低：优先重做这个知识点的错题，读解析里另外三个选项错在哪。",
    })),
    source: "local",
  };
}

// ─── AI 面试官（简答题）：出题与判卷都走真 AI，没配置就不提供服务 ──

export type EssayQuestion = { topic: string; q: string; keyPoints: string[] };

export type EssayVerdict = "excellent" | "pass" | "fail";

export type EssayGrade = {
  verdict: EssayVerdict;
  score: number;
  comment: string;
  strengths: string[];
  missing: string[];
};

/** 面试出题：围绕单元知识点出一道简答/场景题（附标准要点，判卷时对答案用，不展示给学生） */
export async function generateEssayQuestion(sectionName: string, topics: string[]): Promise<EssayQuestion> {
  const config = loadAIConfig();
  if (!config.apiKey || !config.baseUrl) {
    throw new Error("请先在设置中配置 AI API Key 和 Base URL");
  }
  const prompt = `你是资深运维面试官，正在给「${sectionName}」方向的候选人出简答题。
知识点池（从中挑一个）：${topics.join("、")}。

出题要求：
- 考「原理 + 场景」，题干 2-3 句，比如「线上出现了某现象，请解释原因并说明你会怎么处理」
- 一段 150-400 字的回答能覆盖；不要出只需要背一句定义的题
- keyPoints 写 3-5 条「参考答案要点」，每条一句话（判卷时对照用）

严格返回 JSON（不要其它文字）：
{ "topic": "知识点（两三个字的中文）", "q": "题干", "keyPoints": ["要点1", "要点2", "要点3"] }`;
  const data = await chatCompletion(config, prompt, 0.8, 4096);
  const parsed = parseJson(data) as Partial<EssayQuestion>;
  if (!parsed.q || !Array.isArray(parsed.keyPoints) || !parsed.keyPoints.length) {
    throw new Error("AI 出题格式不对，请重试");
  }
  return {
    topic: String(parsed.topic || sectionName),
    q: String(parsed.q),
    keyPoints: parsed.keyPoints.map((k) => String(k)),
  };
}

/** 判卷：像面试官一样点评候选人的回答 —— 必须真 AI 给结论 */
export async function gradeEssayAnswer(question: EssayQuestion, answer: string): Promise<EssayGrade> {
  const config = loadAIConfig();
  if (!config.apiKey || !config.baseUrl) {
    throw new Error("请先在设置中配置 AI API Key 和 Base URL");
  }
  const prompt = `你是资深运维面试官，正在点评一位候选人的简答题作答。

题目【${question.topic}】：${question.q}

参考答案要点：
${question.keyPoints.map((k) => `- ${k}`).join("\n")}

候选人回答：
"""
${answer.trim().slice(0, 3000)}
"""

评分标准：85-100 优秀（要点全覆盖且有自己理解）；60-84 通过（核心要点答到，有遗漏）；0-59 不通过（核心概念错误或答非所问）。
comment 像真实面试官的口头点评：先说答对了什么（肯定要具体），再指出遗漏或错误，最后给一句提升建议，120 字以内。

严格返回 JSON（不要其它文字）：
{ "verdict": "excellent" | "pass" | "fail", "score": 0-100 的整数, "comment": "点评", "strengths": ["答对的重点"], "missing": ["遗漏或讲错的重点"] }`;
  const data = await chatCompletion(config, prompt, 0.3, 4096);
  const parsed = parseJson(data) as Partial<EssayGrade>;
  const verdict = parsed.verdict;
  if (verdict !== "excellent" && verdict !== "pass" && verdict !== "fail") {
    throw new Error("AI 判卷格式不对，请重试");
  }
  return {
    verdict,
    score: typeof parsed.score === "number" ? Math.max(0, Math.min(100, Math.round(parsed.score))) : 0,
    comment: String(parsed.comment || "").trim() || "（面试官这次没给出点评）",
    strengths: (parsed.strengths ?? []).map((x) => String(x)),
    missing: (parsed.missing ?? []).map((x) => String(x)),
  };
}

// ─── 双协议传输层 ─────────────────────────────────────────────
// 同一套配置同时兼容两种 API 形态，按 Base URL 自动识别、失败自动换另一套重试：
//   OpenAI 兼容    → POST {base}/chat/completions，Authorization: Bearer
//   Anthropic 兼容 → POST {base}/v1/messages，x-api-key + anthropic-version
// 像小米 MiMo 这种网关（…/anthropic）填进 Base URL 就直接能用。

type Protocol = "anthropic" | "openai";

/** URL 里带 anthropic/claude 字样的按 Anthropic 协议优先，其余 OpenAI 优先 */
export function detectAIProtocol(baseUrl: string): Protocol {
  return /anthropic|claude/i.test(baseUrl) ? "anthropic" : "openai";
}

/** 万能文本提取：不同网关返回的 JSON 形态五花八门，把已知的都认一遍 */
function extractText(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const obj = data as {
    error?: { message?: string };
    content?: unknown;
    choices?: Array<{ message?: { content?: unknown }; text?: string }>;
    output_text?: unknown;
  };
  // 网关把错误包成 200 + {"error":{...}}：必须当失败处理，不能当成空回复
  if (typeof obj.error?.message === "string" && obj.error.message.trim()) {
    throw new Error(`网关返回错误：${obj.error.message}`);
  }
  // Anthropic 形态：content 是内容块数组（也可能直接是字符串）
  if (Array.isArray(obj.content)) {
    const text = obj.content
      .map((block) => (typeof block === "string" ? block : typeof (block as { text?: unknown })?.text === "string" ? (block as { text: string }).text : ""))
      .join("");
    if (text.trim()) return text;
  }
  if (typeof obj.content === "string" && obj.content.trim()) return obj.content;
  // OpenAI 形态：choices[0].message.content（字符串或内容块数组），或老版 completions 的 choices[0].text
  const choice = obj.choices?.[0];
  if (choice) {
    const msgContent = choice.message?.content;
    if (typeof msgContent === "string" && msgContent.trim()) return msgContent;
    if (Array.isArray(msgContent)) {
      const text = msgContent.map((block) => (typeof (block as { text?: unknown })?.text === "string" ? (block as { text: string }).text : "")).join("");
      if (text.trim()) return text;
    }
    if (typeof choice.text === "string" && choice.text.trim()) return choice.text;
  }
  // OpenAI Responses API 形态
  if (typeof obj.output_text === "string" && obj.output_text.trim()) return obj.output_text;
  return "";
}

/** 读响应：解析 JSON 失败或解析后没有文本时，把原始响应片段带进报错（方便看出网关到底回了什么） */
async function readContent(response: Response, protocol: Protocol): Promise<string> {
  const raw = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`HTTP ${response.status} 但响应不是 JSON（开头：${raw.slice(0, 140) || "空"}）`);
  }
  const text = extractText(data);
  if (!text.trim()) {
    const stop = (data as { stop_reason?: string })?.stop_reason;
    if (stop === "max_tokens") {
      throw new Error("回答被 max_tokens 截断（这个模型先花额度思考）—— 把调用方 max_tokens 调大或换个非思考型模型");
    }
    throw new Error(`HTTP ${response.status} 但没解析出文本（响应开头：${raw.slice(0, 140) || "空"}）`);
  }
  return text;
}

/** 非 2xx 响应：把状态码和网关的解释原文一起抛出来（401/403 时网关通常会说明为什么拒） */
async function failWithStatus(response: Response): Promise<never> {
  let raw = "";
  try { raw = (await response.text()).slice(0, 160); } catch { /* 忽略 */ }
  const gateway = raw ? ` —— 网关说：${raw}` : "";
  if (response.status === 401 || response.status === 403) {
    throw new Error(`HTTP ${response.status}（鉴权被拒）${gateway}`);
  }
  throw new Error(`HTTP ${response.status} ${response.statusText}${gateway}`);
}

async function callOpenAI(config: AIConfig, prompt: string, temperature: number, maxTokens: number): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sanitizeKey(config.apiKey)}` },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: prompt }],
        temperature,
        max_tokens: maxTokens,
      }),
    });
  } catch {
    throw new Error("网络不通或被浏览器跨域(CORS)拦截 —— 这个地址大概率不是 OpenAI 形态，属正常，等另一协议的结果");
  }
  if (!response.ok) await failWithStatus(response);
  return readContent(response, "openai");
}

/** Key 的粘贴清理：去首尾空白、成对引号，以及误抄进来的 Bearer 前缀 */
function sanitizeKey(key: string): string {
  return key.trim().replace(/^["']+|["']+$/g, "").replace(/^bearer\s+/i, "");
}

async function callAnthropic(config: AIConfig, prompt: string, temperature: number, maxTokens: number): Promise<string> {
  let response: Response;
  const key = sanitizeKey(config.apiKey);
  try {
    response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/v1/messages`, {
      method: "POST",
      // x-api-key 是 Anthropic 标准；再带一份 Bearer —— 不少网关只认其中一种
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "Authorization": `Bearer ${key}`,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: maxTokens,
        temperature,
        messages: [{ role: "user", content: prompt }],
      }),
    });
  } catch {
    throw new Error("网络不通或被浏览器跨域(CORS)拦截");
  }
  if (!response.ok) await failWithStatus(response);
  return readContent(response, "anthropic");
}

/** 带协议探测的调用：优先按 URL 判断，失败自动换另一套协议再试一次 */
async function chatWithProtocol(config: AIConfig, prompt: string, temperature: number, maxTokens: number): Promise<{ text: string; protocol: Protocol }> {
  // 进门先清理粘贴残留：URL/Key 的首尾空白、Key 的引号与误带前缀
  const clean: AIConfig = { ...config, baseUrl: config.baseUrl.trim(), apiKey: sanitizeKey(config.apiKey), model: config.model.trim() };
  // 最常见的填反：把 Base URL 填进了 Key 栏（Key 以 http 开头）—— 直接给一句能落地的话
  if (/^https?:\/\//i.test(clean.apiKey)) {
    throw new Error("API Key 和 Base URL 填反了 —— Key 栏里是网址。请换成：Key 填 sk-… 开头的令牌，Base URL 填 https:// 开头的接口地址");
  }
  if (!/^https?:\/\//i.test(clean.baseUrl)) {
    throw new Error("Base URL 应该是 https:// 开头的接口地址（例如 https://api.deepseek.com/anthropic）—— 现在只有 Key 栏里有那个网址");
  }
  const primary = detectAIProtocol(clean.baseUrl);
  const order: Protocol[] = primary === "anthropic" ? ["anthropic", "openai"] : ["openai", "anthropic"];
  const errors: string[] = [];
  for (const protocol of order) {
    // 思考型模型会把额度先花在思考上：一旦被 max_tokens 截断，就在同协议下翻倍额度重试
    let attemptTokens = maxTokens;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const text = protocol === "anthropic"
          ? await callAnthropic(clean, prompt, temperature, attemptTokens)
          : await callOpenAI(clean, prompt, temperature, attemptTokens);
        if (text.trim()) return { text, protocol };
        errors.push(`${protocol}: 返回为空`);
        break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("max_tokens 截断") && attemptTokens < 32768) {
          attemptTokens = Math.min(attemptTokens * 2, 32768);
          continue;
        }
        errors.push(`${protocol}: ${msg}`);
        break;
      }
    }
  }
  throw new Error(`AI 请求失败（OpenAI 与 Anthropic 两种协议都试过）→ ${errors.join("；")}${allAuthRejected(errors) ? "\n两个都是 401/403 = 网关不认这个 Key：检查 Key 是否复制完整、是否已过期；个别网关的 Key 需要在控制台单独开通模型权限。" : ""}`);
}

/** 任一跳 401/403 → 鉴权问题，给一条能落地的检查清单（另一跳可能是 404/500，不影响判断） */
function allAuthRejected(errors: string[]): boolean {
  return errors.some((e) => /HTTP 40[13]/.test(e));
}

/** chat 调用（面试/出题/分析共用）：双协议自动兼容 */
async function chatCompletion(config: AIConfig, prompt: string, temperature: number, maxTokens: number): Promise<string> {
  return (await chatWithProtocol(config, prompt, temperature, maxTokens)).text;
}

/** 从回复里抠 JSON（容忍 ```json 包裹和前后废话） */
function parseJson(content: string): unknown {
  const match = content.match(/[{[][\s\S]*[}\]]/);
  if (!match) throw new Error("AI 返回的内容不是有效的 JSON");
  return JSON.parse(match[0]);
}
