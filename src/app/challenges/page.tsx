"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { levelsByPlatform, orderedLevels, platformCatalog, type PlatformId } from "@/lib/platforms";
import { loadProgress, PROGRESS_EVENT, resetProgress } from "@/lib/progress";
import { PlatformIcon } from "@/components/icons";

const platformOrder: PlatformId[] = ["linux", "git", "windows", "docker", "deploy"];

type DoneMap = Record<string, number[]>;
type PartialMap = Record<string, Record<string, string[]>>;

export default function ChallengesPage() {
  const [filter, setFilter] = useState<"all" | PlatformId>("all");
  const [done, setDone] = useState<DoneMap>({});
  const [partial, setPartial] = useState<PartialMap>({});
  /** 「清除进度」的二次确认：点一次变成确认按钮，再点才真的清 */
  const [confirmClear, setConfirmClear] = useState(false);
  const visiblePlatforms = filter === "all" ? platformOrder : [filter];

  useEffect(() => {
    const sync = () => {
      const all = loadProgress();
      const next: DoneMap = {};
      const nextPartial: PartialMap = {};
      for (const id of platformOrder) {
        next[id] = all[id]?.levels ?? [];
        nextPartial[id] = all[id]?.steps ?? {};
      }
      setDone(next);
      setPartial(nextPartial);
    };
    sync();
    window.addEventListener(PROGRESS_EVENT, sync);
    return () => window.removeEventListener(PROGRESS_EVENT, sync);
  }, []);

  const totalLevels = platformOrder.reduce((sum, id) => sum + levelsByPlatform[id].length, 0);
  const totalDone = platformOrder.reduce((sum, id) => sum + Math.min((done[id] ?? []).length, levelsByPlatform[id].length), 0);

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="mb-2 font-mono text-xs tracking-[0.24em] text-neon-cyan">OPS CENTER / QUEST MODE</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">闯关大厅</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">每关先看懂「为什么」，再自己把命令敲出来。卡住了可以看提示，进度会存在这台电脑上。</p>
          </div>
          <div className="flex items-center gap-2"><Badge className="badge-tech">{`${platformOrder.length} PLATFORMS`}</Badge><Badge variant="outline" className="border-border text-muted-foreground">{totalDone} / {totalLevels} 已通关</Badge></div>
        </div>

        {/* 刷题入口：不想敲命令的时候，先在这儿把概念过一遍 */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border border-neon-cyan/25 bg-card/60 p-4">
          <div>
            <p className="text-sm font-semibold">不想敲命令？先去练习本</p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">四选一，选完立刻出解析；题面里提到的文件在沙盒里都能 cat 到，答错还能一键跳到对应关卡动手练。成绩单独存，不影响这里的闯关进度。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/quiz"><Button size="sm" className="btn-tech">打开练习本 →</Button></Link>
            <Link href="/quiz?section=linux-basics&mode=basics"><Button size="sm" variant="outline" className="btn-tech-outline">基础理论专卷</Button></Link>
            <Link href="/quiz?mode=wrong"><Button size="sm" variant="outline" className="btn-tech-outline">只刷错题</Button></Link>
          </div>
        </div>

        <div className="mb-6 border border-border bg-card/60 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-muted-foreground">
            <span>总进度（已通关关卡）</span>
            <span className="text-neon-cyan">{totalLevels ? Math.round((totalDone / totalLevels) * 100) : 0}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-md bg-secondary">
            <div className="h-full rounded-md bg-gradient-to-r from-neon-green to-neon-cyan transition-all duration-700" style={{ width: `${totalLevels ? (totalDone / totalLevels) * 100 : 0}%` }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {confirmClear ? (
              <>
                <Button size="sm" variant="outline" className="border-red-500/40 text-red-400 hover:text-red-300" onClick={() => { resetProgress(); setConfirmClear(false); }}>
                  确定清除全部进度（5 个平台）
                </Button>
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirmClear(false)}>取消</Button>
              </>
            ) : (
              <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => setConfirmClear(true)} disabled={!totalDone}>
                🗑 清除进度
              </Button>
            )}
            <span className="text-[11px] text-muted-foreground">清掉以后所有关卡回到未通关，可以重新练；命令环境随时用训练页的「🔄 还原环境」单独还原。</span>
          </div>
        </div>

        <Tabs value={filter} onValueChange={(value) => setFilter(value as "all" | PlatformId)} className="w-full">
          <TabsList className="mb-6 border border-border bg-card/80 p-1">
            <TabsTrigger value="all">全部平台</TabsTrigger>
            {platformOrder.map((id) => <TabsTrigger key={id} value={id} className="flex items-center gap-1.5"><PlatformIcon platform={id} size={14} />{platformCatalog[id].shortName}</TabsTrigger>)}
          </TabsList>
          <TabsContent value={filter} className="mt-0">
            <div className="space-y-8">
              {visiblePlatforms.map((platform) => {
                const catalog = platformCatalog[platform];
                // 展示顺序 = 小题在前、大题压轴（id 与判定不变，只调显示顺序）
                const levels = orderedLevels(platform);
                const doneLevels = done[platform] ?? [];
                const finished = levels.filter((level) => doneLevels.includes(level.id)).length;
                return <section key={platform}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-neon-cyan/30 bg-neon-cyan/5 text-neon-cyan"><PlatformIcon platform={platform} size={20} /></span><div><h2 className="text-lg font-semibold">{catalog.name}</h2><p className="text-xs text-muted-foreground">{catalog.description} · 已通关 <span className="text-neon-green">{finished}</span>/{levels.length}</p></div></div>
                    <Link href={`/lab?platform=${platform}&mode=sandbox`}><Button variant="outline" size="sm" className="btn-tech-outline">进入自由沙盒 →</Button></Link>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    {levels.map((level) => {
                      const isDone = doneLevels.includes(level.id);
                      const started = (partial[platform]?.[String(level.id)] ?? []).length;
                      const pct = isDone ? 100 : Math.round((started / Math.max(level.steps.length, 1)) * 100);
                      return <Link key={level.id} href={`/lab?platform=${platform}&mode=quest&level=${level.id}`}><Card className={`card-tech group h-full cursor-pointer ${isDone ? "border-neon-green/40" : started ? "border-neon-cyan/40" : ""}`}><CardHeader className="pb-3"><div className="flex items-start justify-between"><div><Badge variant="outline" className="mb-3 border-neon-cyan/30 font-mono text-[10px] text-neon-cyan">MISSION {String(level.id).padStart(2, "0")}</Badge><CardTitle className="text-base group-hover:text-neon-cyan">{level.title}</CardTitle></div>{isDone ? <span className="text-neon-green text-sm">✓</span> : <span className="font-mono text-[10px] text-muted-foreground">{level.difficulty}/5</span>}</div></CardHeader><CardContent><CardDescription className="min-h-10 text-xs leading-5">{level.subtitle}</CardDescription><div className="mt-4 flex items-center justify-between text-[10px] font-mono text-muted-foreground"><span>{level.steps.length} OBJECTIVES</span><span className={isDone ? "text-neon-green" : "text-neon-cyan"}>{isDone ? "已通关 · 重练 →" : started ? `进行中 ${started}/${level.steps.length} · 继续 →` : "START →"}</span></div><Progress value={pct} className={`mt-2 h-1 bg-secondary [&>div]:bg-neon-cyan ${isDone ? "[&>div]:bg-neon-green" : ""}`} /></CardContent></Card></Link>;
                    })}
                  </div>
                </section>;
              })}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
