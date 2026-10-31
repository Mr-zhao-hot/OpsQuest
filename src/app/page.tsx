"use client";

import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { platformCatalog, levelsByPlatform, type PlatformId } from "@/lib/platforms";
import { QUIZ_BANK, QUIZ_SECTIONS } from "@/lib/quiz-bank";
import { NotebookPen } from "@/components/icons";

const platforms: PlatformId[] = ["linux", "git", "windows", "docker", "deploy"];
const accents: Record<PlatformId, string> = {
  linux: "border-neon-cyan/30 hover:border-neon-cyan/70",
  git: "border-amber-400/30 hover:border-amber-400/70",
  windows: "border-blue-400/30 hover:border-blue-400/70",
  docker: "border-neon-purple/30 hover:border-neon-purple/70",
  deploy: "border-neon-green/30 hover:border-neon-green/70",
};
const colors: Record<PlatformId, string> = {
  linux: "text-neon-cyan",
  git: "text-amber-700",
  windows: "text-blue-700",
  docker: "text-neon-purple",
  deploy: "text-neon-green",
};

export default function Home() {
  // 关卡数/题数都从数据里算：以后加关加题，首页文案自己跟着走（不用再手工改数字）
  const totalMissions = platforms.reduce((sum, id) => sum + levelsByPlatform[id].length, 0);
  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid">
      <section className="px-4 pb-6 pt-10 sm:px-6">
        <div className="mx-auto max-w-6xl">
          {/* A4 横板：左边大标题讲这是什么，右边一块真终端屏 —— 整张就是一页「运维作业纸」 */}
          <div className="a4-sheet">
            <div className="grid h-full grid-cols-1 gap-6 py-9 pl-[72px] pr-8 md:grid-cols-[1.02fr_0.98fr] md:py-0 md:pl-[84px] md:pr-10">
              <div className="flex flex-col justify-center">
                <p className="mb-3 font-mono text-[11px] tracking-[0.24em] text-primary">OPS CENTER · 运维训练平台</p>
                <h1 className="text-4xl font-bold leading-[1.15] tracking-tight sm:text-5xl">
                  在模拟机房里<br />
                  <span className="text-primary">练成真运维</span>
                </h1>
                <p className="mt-4 max-w-md text-[15px] leading-7 text-muted-foreground">
                  Linux、Git、Windows、Docker、部署实战五大平台，一台不会弄坏的安全机器。每条命令都看得见后果：任务卡告诉你做什么，状态图告诉你改了什么，练习本和 AI 面试官帮你把知识焊牢。
                </p>
                <div className="mt-7 flex flex-wrap gap-2.5">
                  <Link href="/challenges"><Button className="btn-tech px-5">进入闯关大厅 →</Button></Link>
                  <Link href="/quiz"><Button variant="outline" className="btn-tech-outline px-5"><NotebookPen size={15} className="mr-1.5 inline" />练习本（{QUIZ_BANK.length} 题）</Button></Link>
                  <Link href="/essay"><Button variant="outline" className="btn-tech-outline px-5">AI 面试官 →</Button></Link>
                </div>
              </div>
              {/* 右半张 A4：嵌一块黑终端，像贴在纸上的一块屏幕 */}
              <div className="flex items-center">
                <div className="w-full overflow-hidden rounded-xl border border-[#d5cdb4] bg-[#101418] shadow-[0_14px_36px_rgba(40,34,16,0.35)]">
                  <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                    <span className="ml-2 font-mono text-[11px] text-white/50">student@ops-lab</span>
                  </div>
                  <div className="space-y-1.5 p-4 font-mono text-[12.5px] leading-6">
                    <p><span className="text-[#4ade80]">$</span> <span className="text-[#7cb7ff]">ops</span> status --all</p>
                    <p className="text-[#4ade80]">✓ linux     quest ready</p>
                    <p className="text-[#fbbf24]">✓ git       graph ready</p>
                    <p className="text-[#7cb7ff]">✓ windows   powershell ready</p>
                    <p className="text-[#4ade80]">✓ docker    runtime ready</p>
                    <p className="text-[#4ade80]">✓ deploy    pipeline ready</p>
                    <p className="pt-2 text-white/45">{`${platforms.length} platforms · ${totalMissions} missions · 0 host access`}</p>
                    <p><span className="text-[#7cb7ff]">$</span> <span className="animate-terminal-blink text-white">█</span></p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="mb-7 flex items-end justify-between"><div><p className="font-mono text-xs tracking-widest text-muted-foreground">{"// PLATFORMS"}</p><h2 className="mt-2 text-2xl font-semibold">选择你的训练平台</h2></div><Badge className="badge-tech">QUEST + SANDBOX</Badge></div>
        <div className="grid gap-4 md:grid-cols-2">
          {platforms.map((platform) => { const meta=platformCatalog[platform]; const levels=levelsByPlatform[platform]; return <Card key={platform} className={`card-tech group ${accents[platform]}`}><CardHeader><div className="flex items-start justify-between"><div className={`flex h-12 w-12 items-center justify-center rounded-lg border border-current/20 bg-background/60 font-mono text-2xl ${colors[platform]}`}>{meta.icon}</div><Badge variant="outline" className="border-border font-mono text-[10px]">{levels.length} MISSIONS</Badge></div><CardTitle className={`mt-4 text-xl ${colors[platform]}`}>{meta.name}</CardTitle><p className="text-sm text-muted-foreground">{meta.description}</p></CardHeader><CardContent><div className="mb-4 flex flex-wrap gap-1.5">{meta.commands.slice(0,5).map((cmd)=><code key={cmd} className="border border-border bg-background/60 text-[10px] text-muted-foreground">{cmd}</code>)}</div><div className="flex gap-2"><Link href={`/lab?platform=${platform}&mode=quest&level=1`} className="flex-1"><Button className="w-full btn-tech">闯关模式</Button></Link><Link href={`/lab?platform=${platform}&mode=sandbox`} className="flex-1"><Button variant="outline" className="w-full btn-tech-outline">自由沙盒</Button></Link></div></CardContent></Card>; })}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-14 sm:px-6">
        <Card className="card-tech border-neon-cyan/30">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-mono text-xs tracking-widest text-muted-foreground">{"// QUIZ MODE"}</p>
                <CardTitle className="mt-2 text-2xl">{`练习本：${QUIZ_BANK.length} 道四选一，${QUIZ_SECTIONS.filter((s) => !s.locked).length} 个单元`}</CardTitle>
                <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">不想敲命令的时候也能练：按单元出题 —— Linux 基础、配置文件精读、排错实战、Docker、Windows，选完立刻出解析；答错的题自动进错题本，AI 会分析你的薄弱点、还能针对易错题继续出题。</p>
              </div>
              <Badge className="badge-tech">不是闯关，是练习</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="mb-5 flex flex-wrap gap-1.5">
              {QUIZ_SECTIONS.map((section) => (
                <Link key={section.id} href={section.locked ? "/quiz" : `/quiz?section=${section.id}`} className={`border border-border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-neon-cyan/50 hover:text-neon-cyan ${section.locked ? "opacity-60" : ""}`}>
                  {section.name}{section.locked ? "（即将上线）" : ""}
                </Link>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/quiz"><Button className="btn-tech">打开练习本 →</Button></Link>
              <Link href="/quiz?section=linux-basics"><Button variant="outline" className="btn-tech-outline">Linux 基础单元</Button></Link>
              <Link href="/quiz?section=docker"><Button variant="outline" className="btn-tech-outline">Docker 单元</Button></Link>
              <Link href="/quiz?section=windows"><Button variant="outline" className="btn-tech-outline">Windows 单元</Button></Link>
              <Link href="/quiz?mode=wrong"><Button variant="outline" className="btn-tech-outline">只刷错题</Button></Link>
            </div>
            <p className="mt-3 font-mono text-[11px] text-muted-foreground">键盘 1-4 / A-D 选择，Enter 下一题 · 错题自动进 AI 错题本 · 成绩存在本机（ops-center-quiz-v1），和闯关存档互不影响</p>
          </CardContent>
        </Card>
      </section>

      <section className="border-y border-border bg-card/30 px-4 py-14 sm:px-6"><div className="mx-auto max-w-6xl"><div className="mb-7"><p className="font-mono text-xs tracking-widest text-muted-foreground">{"// WORKFLOW"}</p><h2 className="mt-2 text-2xl font-semibold">统一的实战方式</h2></div><div className="grid gap-4 md:grid-cols-4">{[{icon:"01",title:"选择平台",text:"从 Linux、Git、Windows、Docker、部署实战中选择"},{icon:"02",title:"进入任务",text:"每个平台都有渐进式闯关路线"},{icon:"03",title:"执行操作",text:"在安全的虚拟终端中完成命令"},{icon:"04",title:"观察变化",text:"状态图和时间线解释你的每一步"}].map((item)=><div key={item.icon} className="border-l border-neon-cyan/30 pl-4"><span className="font-mono text-sm text-neon-cyan">{item.icon}</span><h3 className="mt-3 font-semibold">{item.title}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{item.text}</p></div>)}</div></div></section>

      <section className="px-4 py-16 text-center sm:px-6"><p className="font-mono text-xs tracking-widest text-muted-foreground">{"// READY WHEN YOU ARE"}</p><h2 className="mt-3 text-3xl font-semibold">从一条命令开始</h2><p className="mx-auto mt-3 max-w-xl text-sm text-muted-foreground">这是教学模拟环境，不会连接真实主机。大胆实验，放心犯错，把运维知识真正练成肌肉记忆。</p><Link href="/challenges"><Button className="btn-tech mt-7 px-8">打开任务大厅 →</Button></Link></section>
    </div>
  );
}
