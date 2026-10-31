"use client";

/* ═══════════════════════════════════════════════════════════════
   AI 题库 —— 铺满屏幕的模块卡片墙（一行 6 个），点模块卡片弹出 2/3 屏抽屉：
   抽屉里可以「AI 出新题 / 变式训练」（生成的题自动入库、整批标「刚生成」），
   一行行展示该模块所有 AI 题；点任意一题当场作答，不满意随手删除。
   未来 Python / AI 等新模块生成的题也会自动归类到这里（section 泛化为字符串）。
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { Suspense, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { QUIZ_SECTIONS } from "@/lib/quiz-bank";
import { addAIBatch, aiBankStatsOf, clearAIBank, recordAIAnswer, removeAIQuestion, subscribeAIBank, type AIStoredQuestion } from "@/lib/ai-bank";
import { generateQuestions, isAIConfigured } from "@/lib/ai-quiz";
import { ArrowLeft, SectionIcon, Sparkles, Trash2 } from "@/components/icons";
import { ConfigToast, EmptyState } from "@/components/feedback";
import SideDrawer from "@/components/SideDrawer";
import QuestionCard from "@/components/QuestionCard";

/** 与题库同一套确定性打散：存的题正确项恒在第一位，展示时按 id 打散 */
function scramble(id: string, options: string[], answer: number): { options: string[]; answer: number } {
  let seed = 0;
  for (let i = 0; i < id.length; i += 1) seed = (seed * 131 + id.charCodeAt(i)) % 2147483647;
  if (seed === 0) seed = 1;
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
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((k) => options[k]), answer: order.indexOf(answer) };
}

export default function AIBankPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gradient-tech bg-tech-grid" />}>
      <AIBankContent />
    </Suspense>
  );
}

function snapshot(): string {
  try { return window.localStorage.getItem("ops-center-ai-bank-v1") ?? "[]"; } catch { return "[]"; }
}

function AIBankContent() {
  const params = useSearchParams();
  const batchParam = params.get("batch");

  const bankSnapshot = useSyncExternalStore(subscribeAIBank, snapshot, () => "[]");
  const bank = useMemo<AIStoredQuestion[]>(() => {
    try {
      const parsed: unknown = JSON.parse(bankSnapshot);
      return Array.isArray(parsed) ? (parsed as AIStoredQuestion[]) : [];
    } catch { return []; }
  }, [bankSnapshot]);
  const stats = useMemo(() => aiBankStatsOf(bank), [bank]);

  const [openSection, setOpenSection] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [needAI, setNeedAI] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  /** 最新入库批次（生成完自动标记，抽屉里整批亮「刚生成」） */
  const [freshBatch, setFreshBatch] = useState<string | null>(batchParam);

  /** 抽屉里该模块的题（按时间倒序，最新一批天然在前） */
  const openedQuestions = useMemo(() => {
    if (!openSection) return [];
    return bank.filter((item) => item.section === openSection).sort((a, b) => b.createdAt - a.createdAt);
  }, [openSection, bank]);

  const generate = useCallback(async (mode: "new" | "drill") => {
    if (!isAIConfigured()) {
      setNeedAI(true);
      return;
    }
    if (!openSection) return;
    setBusy(true);
    setError(null);
    try {
      const section = QUIZ_SECTIONS.find((s) => s.id === openSection);
      const generated = await generateQuestions({
        sectionName: section?.name ?? openSection,
        mode,
        count: 8,
        topics: ["综合"],
      });
      const rows = addAIBatch(generated, openSection);
      setFreshBatch(rows[0]?.id.split("-")[1] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI 出题失败，请重试");
    } finally {
      setBusy(false);
    }
  }, [openSection]);

  const isFresh = (item: AIStoredQuestion) => freshBatch !== null && item.id.startsWith(`ai-${freshBatch}-`);
  const openedSectionMeta = QUIZ_SECTIONS.find((s) => s.id === openSection);
  const openableSections = QUIZ_SECTIONS.filter((s) => !s.locked);

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-5 py-8 sm:px-8">
      <ConfigToast open={needAI} onClose={() => setNeedAI(false)} />
      <div className="space-y-6">
        {/* ── 标题 ── */}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/25 bg-card shadow-sm"><Sparkles size={24} strokeWidth={1.8} className="text-primary" /></span>
            <div>
              <p className="mb-1 font-mono text-xs tracking-[0.24em] text-primary">OPS CENTER / AI 题库</p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">AI 题库</h1>
              <p className="mt-2 max-w-3xl text-sm leading-7 text-muted-foreground">点模块卡片打开抽屉：抽屉里让 AI 出题（自动入库、整批标「刚生成」），一行行过题，不满意的随手删。</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="badge-tech">{`${stats.total} 题`}</Badge>
            {stats.answered > 0 && <Badge variant="outline" className="border-border font-mono text-[10px]">已答 {stats.answered} · 对 {stats.right} / 错 {stats.wrong}</Badge>}
          </div>
        </div>

        {/* ── 模块卡片墙：一行 6 个，左右留间距 ── */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-6">
          {openableSections.map((section) => {
            const count = bank.filter((item) => item.section === section.id).length;
            return (
              <button key={section.id} className="text-left" onClick={() => setOpenSection(section.id)}>
                <Card className="card-tech h-full transition-transform hover:-translate-y-0.5">
                  <CardContent className="pt-5">
                    <div className="flex items-start justify-between">
                      <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-primary/25 bg-primary/5 text-primary"><SectionIcon name={section.icon} size={19} /></span>
                      {count > 0 ? <Badge variant="outline" className="border-border font-mono text-[11px]">{count}</Badge> : <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">空</Badge>}
                    </div>
                    <CardTitle className="mt-3 text-[15px]">{section.name}</CardTitle>
                    <p className="mt-1 flex items-center text-[11px] text-muted-foreground">打开抽屉出题 / 做题 <Sparkles size={11} className="ml-0.5" /></p>
                  </CardContent>
                </Card>
              </button>
            );
          })}
        </div>

        {/* ── 底部 ── */}
        <div className="flex flex-wrap items-center gap-3 pb-4">
          {bank.length > 0 && (confirmClear ? (
            <>
              <Button size="sm" variant="outline" className="border-destructive/50 text-destructive" onClick={() => { clearAIBank(); setConfirmClear(false); setFreshBatch(null); }}><Trash2 size={14} className="mr-1" />确认清空全部 AI 题</Button>
              <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirmClear(false)}>取消</Button>
            </>
          ) : (
            <Button size="sm" variant="outline" className="border-destructive/40 text-destructive hover:text-destructive" onClick={() => setConfirmClear(true)}><Trash2 size={14} className="mr-1" />清空 AI 题库</Button>
          ))}
          <Link href="/quiz" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary"><ArrowLeft size={14} />回练习本</Link>
        </div>
      </div>

      {/* ── 抽屉：模块内出题 + 一行行做题 ── */}
      <SideDrawer
        open={Boolean(openSection)}
        onClose={() => setOpenSection(null)}
        title={`AI 题库 · ${openedSectionMeta?.name ?? openSection ?? ""}`}
        subtitle={`${openedQuestions.length} 题 · 抽屉里可直接让 AI 出新题，点任意一题作答`}
      >
        <div className="space-y-4">
          {/* 出题入口 */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
            <Button size="sm" className="btn-tech" onClick={() => void generate("new")} disabled={busy}>
              <Sparkles size={13} className="mr-1" />{busy ? "AI 生成中…" : "AI 出 8 道新题"}
            </Button>
            <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => void generate("drill")} disabled={busy}>
              变式训练
            </Button>
            {freshBatch && <span className="ml-auto font-mono text-[11px] text-primary">最新一批已自动入库 ✓</span>}
          </div>
          {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}

          {openedQuestions.length === 0 ? (
            <EmptyState text="这个模块还没有 AI 题 —— 点上面的按钮让 AI 出一批，生成完自动出现在下面。" />
          ) : (
            openedQuestions.map((item) => (
              <AIBankRow key={item.id} item={item} fresh={isFresh(item)} />
            ))
          )}
        </div>
      </SideDrawer>
    </div>
  );
}

/** 抽屉里的一行 AI 题：点开就地作答，附删除（统一卡片样式） */
function AIBankRow({ item, fresh }: { item: AIStoredQuestion; fresh: boolean }) {
  const view = useMemo(() => scramble(item.id, item.options, item.answer), [item.id, item.options, item.answer]);
  const [picked, setPicked] = useState<number | null>(null);

  const pick = (choice: number) => {
    if (picked !== null) return;
    setPicked(choice);
    recordAIAnswer(item.id, choice === view.answer);
  };

  return (
    <QuestionCard
      topic={item.topic}
      question={item.q}
      options={view.options}
      answer={view.answer}
      picked={picked}
      onPick={pick}
      explain={item.explain}
      fresh={fresh}
      badges={
        <>
          {fresh && <span className="rounded-md bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">刚生成</span>}
          {(item.right + item.wrong > 0) && <span className="font-mono text-[10px] text-muted-foreground">作答：对 {item.right} / 错 {item.wrong}</span>}
        </>
      }
      headerRight={
        <button
          className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
          onClick={() => removeAIQuestion(item.id)}
        >
          <Trash2 size={12} />删除
        </button>
      }
      judgeExtra={
        <button className="text-xs text-muted-foreground hover:text-primary" onClick={() => setPicked(null)}>再答一次</button>
      }
    />
  );
}
