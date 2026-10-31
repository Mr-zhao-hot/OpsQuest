"use client";

/* ═══════════════════════════════════════════════════════════════
   练习本 —— 板块制四选一，选完立刻判对错并展开解析。
   - 板块大厅：按单元出题（Linux 基础 / 配置精读 / 排错实战 / Docker / Windows / K8s🔒 / Nginx🔒）
   - 做题页：铺满整页的练习本纸面，学伴条陪着你，键盘 1-4 / A-D / Enter
   - AI：错题本可「AI 分析薄弱点」；每个单元可「AI 出新题 / 针对易错题继续出」
     （走设置页配置的 OpenAI 兼容 API；没配 key 时自动落本地统计诊断）
   - 和闯关（/lab）零耦合：成绩存在 ops-center-quiz-v1，不影响闯关存档
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  BASIC_CATEGORIES,
  QUIZ_BANK,
  QUIZ_SECTIONS,
  questionsOf,
  questionsOfSection,
  sortByTier,
  sectionOfQuestion,
  type QuizQuestion,
  type QuizSection,
  type SectionId,
} from "@/lib/quiz-bank";
import { QUIZ_EVENT, recordQuizAnswer, resetQuizProgress, statsOf, wrongIds, type BuddyStats, type QuizProgress } from "@/lib/quiz-progress";
import { addAIBatch } from "@/lib/ai-bank";
import { generateQuestions, isAIConfigured } from "@/lib/ai-quiz";
import { DEFAULT_DAILY_GOAL, dailyGoalSnapshot, subscribePrefs } from "@/lib/prefs";
import { ConfigToast, EmptyState, StreakFlag } from "@/components/feedback";
import QuestionCard from "@/components/QuestionCard";
import { ArrowLeft, Brain, CheckCircle2, Eraser, Flame, NotebookPen, RefreshCw, SectionIcon, Sparkles, Target, Trash2, XCircle } from "@/components/icons";

const LETTERS = ["A", "B", "C", "D"];
const RANDOM_SIZE = 20;

/** 作答用的统一题目形态：题库题原样；AI 生成的题打散后挂 isAI 标记 */
type DisplayQuestion = {
  id: string;
  topic: string;
  q: string;
  options: string[];
  answer: number;
  explain: string;
  isAI: boolean;
  /** 题库题才有：解析里的延伸入口（去关卡练 / 沙盒 cat 文件） */
  source?: QuizQuestion;
};

/** 学伴短句：答对夸得克制，答错给方向 —— 像有人陪着你，不像机器在报数 */
const RIGHT_LINES = [
  "稳。这个点已经是你的了。",
  "漂亮，解析里那个坑你绕开了。",
  "继续保持，正确率就是这么一题一题攒出来的。",
  "又收掉一个知识点。",
];
const WRONG_LINES = [
  "没关系，先读一遍解析里另外三个选项错在哪 —— 考的往往就是那里。",
  "错得有价值：去对应的关卡敲一遍命令，印象比看十遍都深。",
  "这道题进错题本了，之后用「针对易错题继续出」再会一会它。",
  "慢就是快，读懂了再下一题。",
];

type DeckMode = "all" | "random" | "wrong" | "basics";

const MODE_LABEL: Record<DeckMode, string> = {
  all: "顺次全刷",
  random: `随机 ${RANDOM_SIZE} 题`,
  wrong: "只刷错题",
  basics: "基础理论专卷",
};

export default function QuizPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gradient-tech bg-tech-grid" />}>
      <QuizContent />
    </Suspense>
  );
}

function QuizContent() {
  const params = useSearchParams();
  const router = useRouter();

  // ── 进度与存档（客户端读，事件驱动刷新） ──
  const progressSnapshot = useSyncExternalStore(
    subscribeQuiz,
    () => {
      try { return window.localStorage.getItem("ops-center-quiz-v1") ?? "{}"; } catch { return "{}"; }
    },
    () => "{}",
  );
  // 全部从「同一份快照」纯派生：服务端渲染 "{}" 与客户端水合第一次渲染完全一致，不会 hydration 抖动
  const stored = useMemo<{ answers: QuizProgress; daily: Record<string, { done: number; right: number }>; streak: number; streakDay: string }>(() => {
    try {
      const parsed: unknown = JSON.parse(progressSnapshot);
      const obj = (parsed ?? {}) as { answers?: QuizProgress; daily?: Record<string, { done: number; right: number }>; streak?: number; streakDay?: string };
      if (!obj.answers) return { answers: (parsed ?? {}) as QuizProgress, daily: {}, streak: 0, streakDay: "" };
      return { answers: obj.answers ?? {}, daily: obj.daily ?? {}, streak: obj.streak ?? 0, streakDay: obj.streakDay ?? "" };
    } catch { return { answers: {}, daily: {}, streak: 0, streakDay: "" }; }
  }, [progressSnapshot]);
  const progress = stored.answers;
  const buddy = useMemo<BuddyStats>(() => {
    const day = new Date().toISOString().slice(0, 10);
    const stat = stored.daily[day] ?? { done: 0, right: 0 };
    return { todayDone: stat.done, todayRight: stat.right, streak: stored.streakDay === day ? stored.streak : 0 };
  }, [stored]);
  const stats = useMemo(() => statsOf(progress), [progress]);
  const wrongList = useMemo(() => wrongIds(), [progressSnapshot]);
  const wrongQuestions = useMemo(
    () => wrongList.map((id) => QUIZ_BANK.find((item) => item.id === id)).filter((item): item is QuizQuestion => Boolean(item)),
    [wrongList],
  );

  // ── URL 决定视图：带 section/cat/mode 直接进做题页，否则是板块大厅 ──
  const rawSection = params.get("section");
  const rawCat = params.get("cat");
  const rawMode = params.get("mode");
  const section = resolveSection(rawSection, rawCat);
  const catFilter = rawCat && QUIZ_SECTIONS.some((s) => s.categories?.includes(rawCat as never)) ? rawCat : null;
  const initialMode = (rawMode && ["all", "random", "wrong", "basics"].includes(rawMode) ? rawMode : null) as DeckMode | null;

  if (!section && !initialMode) {
    return <HomeView progress={progress} stats={stats} buddy={buddy} wrongQuestions={wrongQuestions} />;
  }
  return (
    <PracticeView
      section={section}
      catFilter={catFilter}
      initialMode={initialMode}
      progress={progress}
      buddy={buddy}
      wrongQuestions={wrongQuestions}
      onBack={() => router.replace("/quiz", { scroll: false })}
    />
  );
}

/** 兼容老链接：?cat=fhs 这种细分分类，映射到它所属的单元 */
function resolveSection(rawSection: string | null, rawCat: string | null): QuizSection | null {
  if (rawSection) {
    const found = QUIZ_SECTIONS.find((s) => s.id === rawSection);
    if (found) return found;
  }
  if (rawCat) {
    const owner = QUIZ_SECTIONS.find((s) => s.categories?.includes(rawCat as never));
    if (owner) return owner;
  }
  return null;
}

function subscribeQuiz(onChange: () => void) {
  window.addEventListener(QUIZ_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(QUIZ_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/* ═══════════════ 板块大厅 ═══════════════ */

function HomeView({ progress, buddy, wrongQuestions }: {
  progress: QuizProgress;
  stats: ReturnType<typeof statsOf>;
  buddy: BuddyStats;
  wrongQuestions: QuizQuestion[];
}) {
  // 每日目标来自设置页（本机偏好），服务端渲染固定用默认值，避免水合不一致
  const goalSnapshot = useSyncExternalStore(subscribePrefs, dailyGoalSnapshot, () => String(DEFAULT_DAILY_GOAL));
  const goal = Number(goalSnapshot) || DEFAULT_DAILY_GOAL;
  const goalPct = Math.min(100, Math.round((buddy.todayDone / goal) * 100));
  const goalDone = buddy.todayDone >= goal;

  const sectionStats = useMemo(() => QUIZ_SECTIONS.map((section) => {
    if (section.locked) return { section, total: 0, done: 0, wrong: 0 };
    const items = questionsOfSection(section.id as SectionId);
    const done = items.filter((item) => progress[item.id]?.correct).length;
    const wrong = items.filter((item) => progress[item.id] && !progress[item.id].correct).length;
    return { section, total: items.length, done, wrong };
  }), [progress]);

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* ── 标题 + 总成绩 ── */}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/25 bg-card shadow-sm"><NotebookPen size={24} strokeWidth={1.8} className="text-primary" /></span>
            <div>
              <p className="mb-1 font-mono text-xs tracking-[0.24em] text-primary">OPS CENTER / 练习本</p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">练习本</h1>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-muted-foreground">选一个单元开始。四选一，选完立刻看解析；答错的题会收进错题本，AI 帮你盯着薄弱点。</p>
            </div>
          </div>
        </div>

        {/* ── 学伴条：今天练了多少、连击几题、错题还剩几道 ── */}
        <div className="space-y-3 rounded-xl border border-border bg-card px-5 py-3 text-sm shadow-sm">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="flex items-center gap-2 text-muted-foreground"><Flame size={16} className="text-accent" />今日已练 <b className="text-foreground">{buddy.todayDone}</b> 题</span>
            <span className="flex items-center gap-2 text-muted-foreground"><Target size={16} className="text-neon-green" />当前连击 <b className="text-foreground">{buddy.streak}</b> 题</span>
            <span className="flex items-center gap-2 text-muted-foreground"><Eraser size={16} className="text-destructive" />错题本还剩 <b className="text-foreground">{wrongQuestions.length}</b> 道</span>
            <span className="ml-auto hidden text-xs text-muted-foreground sm:block">错题本与 AI 薄弱点分析在上方「错题本」入口；AI 生成的新题自动收进「AI 题库」</span>
          </div>
          {/* ── 每日目标进度（在设置页改） ── */}
          <div className="flex items-center gap-3 border-t border-border pt-2.5">
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">今日目标 {buddy.todayDone} / {goal}</span>
            <Progress value={goalPct} className="h-1.5 flex-1 bg-secondary [&>div]:bg-primary" />
            {goalDone ? (
              <Badge variant="outline" className="border-neon-green/40 font-mono text-[10px] text-neon-green">目标达成</Badge>
            ) : (
              <span className="shrink-0 text-[11px] text-muted-foreground">还差 {goal - buddy.todayDone} 题</span>
            )}
            <Link href="/settings" className="shrink-0 text-[11px] text-muted-foreground hover:text-primary">改目标</Link>
          </div>
        </div>

        {/* ── 单元（板块）── */}
        <div>
          <div className="mb-3 flex items-end justify-between">
            <h2 className="text-lg font-semibold">选择单元开始练习</h2>
            <Link href="/quiz?mode=random"><Button size="sm" variant="outline" className="btn-tech-outline"><RefreshCw size={14} className="mr-1" />随机 {RANDOM_SIZE} 题（全部单元）</Button></Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sectionStats.map(({ section, total, done, wrong }) => {
              const isLocked = Boolean(section.locked);
              const body = (
                <>
                  <div className="flex items-start justify-between">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-lg border ${isLocked ? "border-border bg-secondary text-muted-foreground" : "border-primary/25 bg-primary/5 text-primary"}`}>
                      <SectionIcon name={section.icon} size={22} />
                    </span>
                    {isLocked ? (
                      <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">即将上线</Badge>
                    ) : wrong > 0 ? (
                      <Badge variant="outline" className="border-destructive/30 font-mono text-[10px] text-destructive">错题 {wrong}</Badge>
                    ) : (
                      <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">{total} 题</Badge>
                    )}
                  </div>
                  <CardTitle className="mt-3 text-lg">{section.name}</CardTitle>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{section.blurb}</p>
                  {!isLocked && (
                    <div className="mt-3">
                      <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                        <span>掌握</span><span className={done === total ? "text-neon-green" : ""}>{done} / {total}</span>
                      </div>
                      <Progress value={total ? (done / total) * 100 : 0} className="h-1.5 bg-secondary [&>div]:bg-primary" />
                    </div>
                  )}
                </>
              );
              return isLocked ? (
                <Card key={section.id} className="card-tech opacity-70"><CardContent>{body}</CardContent></Card>
              ) : (
                <Link key={section.id} href={`/quiz?section=${section.id}`}>
                  <Card className="card-tech h-full transition-transform hover:-translate-y-0.5"><CardContent>{body}</CardContent></Card>
                </Link>
              );
            })}
          </div>
        </div>

        {/* ── 底部：清成绩（和闯关存档互不影响） ── */}
        <div className="flex flex-wrap items-center gap-3 pb-4">
          <Button
            size="sm"
            variant="outline"
            className="border-destructive/40 text-destructive hover:text-destructive"
            onClick={() => resetQuizProgress()}
          >
            <Trash2 size={14} className="mr-1" />清空练习成绩
          </Button>
          <span className="text-[11px] text-muted-foreground">只清练习记录（ops-center-quiz-v1），闯关进度一个字节都不动。</span>
        </div>
      </div>
    </div>
  );
}

/** 错题「去练」的跳转：有 level 回关卡，否则回所属单元 */
function practiceHref(question: QuizQuestion): string {
  const section = sectionOfQuestion(question);
  if (question.level !== undefined && section.platform) {
    return `/lab?platform=${section.platform}&mode=quest&level=${question.level}`;
  }
  return `/quiz?section=${section.id}`;
}

/* ═══════════════ 做题页（练习本纸面） ═══════════════ */

function PracticeView({ section, catFilter, initialMode, progress, buddy, wrongQuestions, onBack }: {
  section: QuizSection | null;
  catFilter: string | null;
  initialMode: DeckMode | null;
  progress: QuizProgress;
  buddy: BuddyStats;
  wrongQuestions: QuizQuestion[];
  onBack: () => void;
}) {
  const router = useRouter();
  const mode: DeckMode = initialMode ?? "all";
  /** 本轮卷子：题库卷 或 AI 生成卷 */
  const [aiBusy, setAiBusy] = useState<"new" | "drill" | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [needAI, setNeedAI] = useState(false);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [session, setSession] = useState<Record<string, boolean>>({});

  // ── 组卷：先算纯池子（渲染期），随机的洗牌放进 effect（Math.random 不许进渲染） ──
  const basePool: DisplayQuestion[] = useMemo(() => {
    let pool: QuizQuestion[];
    if (catFilter) pool = sortByTier(questionsOf(catFilter as never));
    else if (section) pool = sortByTier(questionsOfSection(section.id as SectionId));
    else pool = sortByTier(QUIZ_BANK);
    const asDisplay = pool.map(toDisplay);
    if (mode === "wrong") {
      const ids = new Set(wrongQuestions.map((item) => item.id));
      return asDisplay.filter((item) => ids.has(item.id));
    }
    if (mode === "basics") {
      const basics = new Set<string>(BASIC_CATEGORIES);
      return asDisplay.filter((item) => item.source && basics.has(item.source.category));
    }
    return asDisplay;
  }, [section, catFilter, mode, wrongQuestions]);

  // 随机卷的「发卷号」：换种子即换一张卷（确定性洗牌，Math.random 不进渲染）
  const [dealNo, setDealNo] = useState(0);
  const deck: DisplayQuestion[] = useMemo(() => {
    if (mode !== "random") return basePool;
    const seedSource = `${section?.id ?? "all"}|${catFilter ?? ""}|${dealNo}`;
    let seed = 0;
    for (let i = 0; i < seedSource.length; i += 1) seed = (seed * 131 + seedSource.charCodeAt(i)) % 2147483647;
    if (seed === 0) seed = 1;
    const rand = () => {
      seed ^= seed << 13;
      seed >>>= 0;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      seed >>>= 0;
      return seed / 4294967296;
    };
    const bag = [...basePool];
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    return bag.slice(0, RANDOM_SIZE);
  }, [mode, basePool, section, catFilter, dealNo]);

  const current = deck[index];
  const answered = Object.keys(session).length;
  const right = Object.values(session).filter(Boolean).length;
  const finished = deck.length > 0 && index >= deck.length;

  const pick = useCallback((choice: number) => {
    if (!current || picked !== null) return;
    const ok = choice === current.answer;
    setPicked(choice);
    setSession((prev) => (prev[current.id] === undefined ? { ...prev, [current.id]: ok } : prev));
    if (!current.isAI) recordQuizAnswer(current.id, choice, ok);
  }, [current, picked]);

  const next = useCallback(() => {
    if (!current || picked === null) return;
    setPicked(null);
    setIndex((n) => n + 1);
  }, [current, picked]);

  // 键盘：1-4 / A-D 选，Enter 下一题
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = event.key;
      const byNumber = ["1", "2", "3", "4"].indexOf(key);
      const byLetter = ["a", "b", "c", "d"].indexOf(key.toLowerCase());
      const choice = byNumber >= 0 ? byNumber : byLetter;
      if (choice >= 0) {
        event.preventDefault();
        pick(choice);
      } else if (key === "Enter") {
        event.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pick, next]);

  // ── AI 出题：两个选项（做新题 / 针对易错题）──
  const runAI = async (aiMode: "new" | "drill") => {
    // AI 出题必须真 AI —— 没配置就右上角提醒
    if (!isAIConfigured()) {
      setNeedAI(true);
      return;
    }
    setAiBusy(aiMode);
    setAiError(null);
    try {
      const wrongSamples = wrongQuestions.slice(0, 12).map((item) => ({ q: item.q, topic: item.topic }));
      const topics = section
        ? [...new Set(questionsOfSection(section.id as SectionId).map((item) => item.topic))]
        : ["目录结构", "短参数", "环境变量", "权限", "服务", "日志"];
      const generated = await generateQuestions({
        sectionName: section?.name ?? "综合运维",
        mode: aiMode,
        count: 8,
        topics,
        wrongSamples,
      });
      // 生成的题自动收进 AI 题库 —— 用户在题库里筛选（删不要的），留下的随时作答
      const rows = addAIBatch(generated, (section?.id ?? "linux-basics") as SectionId);
      router.push(`/ai-bank?batch=${rows[0]?.id.split("-")[1] ?? ""}`);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "AI 出题失败，请重试");
    } finally {
      setAiBusy(null);
    }
  };

  const backHome = () => {
    onBack();
  };

  const scopeLabel = section ? section.name : "全部单元";

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-6 sm:px-6">
      {buddy.streak >= 2 && <StreakFlag streak={buddy.streak} />}
      <div className="mx-auto max-w-6xl space-y-4">
        {/* ── 顶栏：返回 / 单元 / 模式 / 进度 ── */}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" className="btn-tech-outline" onClick={backHome}>
            <ArrowLeft size={14} className="mr-1" />板块大厅
          </Button>
          <Badge className="badge-tech">{scopeLabel}</Badge>
          <Badge variant="outline" className="border-border font-mono text-[10px]">{MODE_LABEL[mode]}{catFilter ? ` · ${catFilter}` : ""}</Badge>
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            {deck.length > 0 && <>第 {Math.min(index + 1, deck.length)} / {deck.length} 题 · </>}
            <span className="text-neon-green">对 {right}</span> · <span className="text-destructive">错 {answered - right}</span> · 连击 {buddy.streak}
          </span>
        </div>

        {/* ── 学伴条 + AI 出题入口（做新题 / 针对易错题） ── */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm shadow-sm">
          <span className="flex items-center gap-2 text-muted-foreground"><Flame size={15} className="text-accent" />今日 {buddy.todayDone} 题</span>
          <span className="hidden text-xs text-muted-foreground md:inline">
            {buddy.streak >= 5 ? `连对 ${buddy.streak} 题，状态在线 —— 保持这个节奏。` : "读题 → 选 → 看解析，一轮下来知识点就长在身上了。"}
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => runAI("new")} disabled={aiBusy !== null}>
              <Sparkles size={13} className="mr-1" />{aiBusy === "new" ? "生成中…" : "AI 出新题"}
            </Button>
            <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => runAI("drill")} disabled={aiBusy !== null}>
              <Sparkles size={13} className="mr-1" />{aiBusy === "drill" ? "生成中…" : "针对易错题继续出"}
            </Button>
          </div>
        </div>
        {aiError && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-2 text-sm text-destructive">
            {aiError}（没配 AI？去 <Link href="/settings" className="underline">设置</Link> 填 API，或直接刷题库里的 {QUIZ_BANK.length} 题）
          </p>
        )}

        {/* ── 空卷：极简居中 ── */}
        {deck.length === 0 && (
          <EmptyState
            tall
            text={mode === "wrong"
              ? "错题本里这个范围的题都消灭了 —— 回去练别的，错题答对一次就自动出本。"
              : "这个范围里没有题 —— 换个单元或模式试试。"}
            action={mode === "wrong"
              ? <Link href="/quiz"><Button className="btn-tech">打开练习本 →</Button></Link>
              : <Button className="btn-tech" onClick={backHome}>回板块大厅 →</Button>}
          />
        )}

        {/* ── 题目本体：统一 AI 题库卡片样式 ── */}
        {current && (
          <QuestionCard
            topic={current.topic}
            question={current.q}
            options={current.options}
            answer={current.answer}
            picked={picked}
            onPick={pick}
            explain={current.explain}
            fresh={false}
            badges={
              <>
                <span className="font-mono text-[11px] font-bold text-primary">No.{String(index + 1).padStart(2, "0")}</span>
                {current.isAI && <span className="rounded-md border border-primary/30 px-1.5 py-0.5 font-mono text-[10px] text-primary">AI 生成</span>}
                {progress[current.id] && !current.isAI && (
                  <span className="font-mono text-[10px] text-muted-foreground">历史：对 {progress[current.id].right} / 错 {progress[current.id].wrong}</span>
                )}
              </>
            }
            judgeNote={picked === current.answer ? RIGHT_LINES[index % RIGHT_LINES.length] : WRONG_LINES[index % WRONG_LINES.length]}
            judgeExtra={
              <>
                {current.source?.level !== undefined && section?.platform && (
                  <Link href={`/lab?platform=${section.platform}&mode=quest&level=${current.source.level}`}>
                    <Button size="sm" variant="outline" className="btn-tech-outline">去第 {current.source.level} 关练 →</Button>
                  </Link>
                )}
                {current.source?.file && (
                  <Link href="/lab?platform=linux&mode=sandbox">
                    <Button size="sm" variant="outline" className="btn-tech-outline">在沙盒里 cat <code className="ml-1 font-mono text-[11px]">{current.source.file}</code></Button>
                  </Link>
                )}
                <Button size="sm" className="btn-tech" onClick={next}>下一题 →</Button>
              </>
            }
          />
        )}
        {current && picked === null && (
          <p className="px-1 font-mono text-[11px] text-muted-foreground">键盘 1-4 或 A-D 选择 · Enter 下一题</p>
        )}

        {/* ── 本轮结算 ── */}
        {finished && (
          <Card className="card-tech">
            <CardHeader>
              <CardTitle className="text-lg">本轮结束 —— {scopeLabel} · 对 {right} / {answered}，正确率 {answered ? Math.round((right / answered) * 100) : 0}%</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {(() => {
                const wrongTopics = deck.filter((item) => session[item.id] === false && !item.isAI).map((item) => item.topic);
                const worst = wrongTopics[0];
                return worst ? (
                  <p className="text-sm text-muted-foreground">这轮 <b className="text-foreground">{worst}</b> 错了题 —— 下一轮点「针对易错题继续出」，让 AI 换个场景再考你一次。</p>
                ) : (
                  <p className="text-sm text-muted-foreground">全对 —— 换个单元继续，或者隔几天用随机卷回访防手生。</p>
                );
              })()}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => { setIndex(0); setPicked(null); setSession({}); setDealNo((n) => n + 1); }}><RefreshCw size={14} className="mr-1" />重刷本轮</Button>
                <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => router.replace(`/quiz?${section ? `section=${section.id}&` : ""}mode=random`)}>随机 {RANDOM_SIZE} 题 →</Button>
                <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => { router.replace("/quiz?mode=wrong"); }}>只刷错题</Button>
                <Link href="/challenges"><Button size="sm" variant="ghost" className="text-muted-foreground">去闯关大厅动手练 →</Button></Link>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

/** 题库题 → 展示形态 */
function toDisplay(item: QuizQuestion): DisplayQuestion {
  return { id: item.id, topic: item.topic, q: item.q, options: item.options, answer: item.answer, explain: item.explain, isAI: false, source: item };
}
