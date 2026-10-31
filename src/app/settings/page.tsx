"use client";

/* ═══════════════════════════════════════════════════════════════
   设置页 —— 排版：外观（双风格）+ 每日目标 + AI 出题配置 + 数据管理 + 使用说明。
   - 双风格：纸感浅色 / 墨色深色，选中立即生效并记在本机（刷新无白闪）
   - 每日目标：练习本学伴条按它显示进度
   - 数据管理：错题本 / AI 题库 / 面试留档 / 闯关进度一键导出备份、导入恢复
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { useRef, useState, useEffect, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Settings } from "@/components/icons";
import { PlatformIcon, Monitor, Moon, Download, Upload, Trash2, Eraser, Target, Sparkles } from "@/components/icons";
import {
  EMPTY_AI_CONFIG,
  getAIConfigSnapshot,
  saveAIConfig,
  subscribeAIConfig,
  testAIConnection,
  type AIConfig,
} from "@/lib/ai-quiz";
import { loadTheme, applyTheme, loadDailyGoal, saveDailyGoal, type ThemeMode } from "@/lib/prefs";
import { levelsByPlatform, platformCatalog, type PlatformId } from "@/lib/platforms";
import { loadProgress, PROGRESS_EVENT, resetPlatformProgress, resetProgress } from "@/lib/progress";

const platformOrder: PlatformId[] = ["linux", "git", "windows", "docker", "deploy"];

const BACKUP_KEYS = [
  "ops-center-progress-v1",
  "ops-center-quiz-v1",
  "ops-center-ai-bank-v1",
  "ops-center-essay-v1",
  "ops-center-daily-goal",
];

const THEME_META: { id: ThemeMode; name: string; desc: string; swatches: string[] }[] = [
  { id: "paper", name: "纸感浅色", desc: "淡灰黄网格纸 + 商务蓝，默认风格", swatches: ["#f6f4ec", "#fffdf6", "#2456a6", "#e2dcc8"] },
  { id: "dark", name: "墨色深色", desc: "深夜机房配色，夜间练习不刺眼", swatches: ["#14161d", "#1b1e27", "#6d9bea", "#2a2f3d"] },
];

export default function SettingsPage() {
  // ── AI 配置 ──
  const stored = useSyncExternalStore(subscribeAIConfig, getAIConfigSnapshot, () => EMPTY_AI_CONFIG);
  const [draft, setDraft] = useState<AIConfig | null>(null);
  const config = draft ?? stored;
  const setConfig = (next: AIConfig) => setDraft(next);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);

  // ── 双风格主题 ──
  const [theme, setTheme] = useState<ThemeMode>("paper");

  // ── 每日目标 ──
  const [goal, setGoal] = useState(20);
  const [goalSaved, setGoalSaved] = useState(false);

  // ── 数据管理 ──
  const fileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // ── 闯关进度 ──
  const [done, setDone] = useState<Record<string, number>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cleared, setCleared] = useState<string | null>(null);

  useEffect(() => {
    // 本机偏好与存档都在挂载后读取（推迟一拍，避免同步 setState 与 SSR 不一致）
    const timer = setTimeout(() => {
      setTheme(loadTheme());
      setGoal(loadDailyGoal());
      const all = loadProgress();
      const next: Record<string, number> = {};
      for (const id of platformOrder) next[id] = (all[id]?.levels ?? []).length;
      setDone(next);
    }, 0);
    window.addEventListener(PROGRESS_EVENT, sync);
    function sync() {
      const all = loadProgress();
      const next: Record<string, number> = {};
      for (const id of platformOrder) next[id] = (all[id]?.levels ?? []).length;
      setDone(next);
    }
    return () => {
      clearTimeout(timer);
      window.removeEventListener(PROGRESS_EVENT, sync);
    };
  }, []);

  useEffect(() => {
    if (!cleared) return;
    const timer = setTimeout(() => setCleared(null), 2600);
    return () => clearTimeout(timer);
  }, [cleared]);

  const totalDone = platformOrder.reduce((sum, id) => sum + Math.min(done[id] ?? 0, levelsByPlatform[id].length), 0);
  const totalLevels = platformOrder.reduce((sum, id) => sum + levelsByPlatform[id].length, 0);

  const doClear = (key: string) => {
    if (key === "all") {
      resetProgress();
      setCleared("全部平台的闯关进度已清除");
    } else {
      resetPlatformProgress(key as PlatformId);
      setCleared(`${platformCatalog[key as PlatformId].name} 的进度已清除`);
    }
    setConfirming(null);
  };

  const handleSave = () => {
    saveAIConfig(config);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    saveAIConfig(config);
    const result = await testAIConnection();
    setTestResult(result);
    setTesting(false);
  };

  const clearAIConfig = () => {
    try { window.localStorage.removeItem("ops-center-ai-config"); } catch { /* 忽略 */ }
    setDraft({ apiKey: "", baseUrl: "", model: "gpt-4o-mini" });
    setTestResult({ success: false, message: "AI 配置已清除 —— Key 与地址都从本机移除了" });
  };

  const pickTheme = (mode: ThemeMode) => {
    setTheme(mode);
    applyTheme(mode);
  };

  const handleGoal = (value: number) => {
    setGoal(value);
    saveDailyGoal(value);
    setGoalSaved(true);
    setTimeout(() => setGoalSaved(false), 1800);
  };

  const exportBackup = () => {
    const backup: Record<string, string> = { exportedAt: new Date().toISOString() };
    for (const key of BACKUP_KEYS) {
      const value = window.localStorage.getItem(key);
      if (value) backup[key] = value;
    }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ops-center-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Record<string, string>;
        let restored = 0;
        for (const key of BACKUP_KEYS) {
          if (typeof parsed[key] === "string") {
            window.localStorage.setItem(key, parsed[key]);
            restored += 1;
          }
        }
        if (!restored) {
          setImportMsg({ ok: false, text: "文件里没有可恢复的数据（缺关键存档）" });
          return;
        }
        setImportMsg({ ok: true, text: `已恢复 ${restored} 项存档，页面即将刷新…` });
        setTimeout(() => window.location.reload(), 1200);
      } catch {
        setImportMsg({ ok: false, text: "文件解析失败 —— 请选择之前导出的备份 JSON" });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* ── 标题 ── */}
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/25 bg-card shadow-sm"><Settings size={24} strokeWidth={1.8} className="text-primary" /></span>
          <div>
            <p className="mb-1 font-mono text-xs tracking-[0.24em] text-primary">OPS CENTER / 设置</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">设置</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">外观风格、每日目标、AI 出题配置与学习数据备份，全部只存在这台电脑的浏览器里。</p>
          </div>
        </div>

        {/* ── 第一排：外观 + 每日目标 ── */}
        <div className="grid gap-6 lg:grid-cols-2">
          {/* 双风格 */}
          <Card className="card-tech">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><Monitor size={17} className="text-primary" />双风格模式</CardTitle>
              <p className="text-xs text-muted-foreground">两套配色一键切换，选择记在本机，刷新不丢。</p>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {THEME_META.map((meta) => {
                const active = theme === meta.id;
                return (
                  <button
                    key={meta.id}
                    onClick={() => pickTheme(meta.id)}
                    className={`rounded-xl border-2 p-3 text-left transition-all ${active ? "border-primary shadow-[0_0_16px_rgba(36,86,166,0.18)]" : "border-border hover:border-primary/40"}`}
                  >
                    <div className="mb-2 flex gap-1">
                      {meta.swatches.map((c) => <span key={c} className="h-5 w-5 rounded-full border border-black/10" style={{ background: c }} />)}
                    </div>
                    <div className="flex items-center justify-between">
                      <b className="text-sm">{meta.name}</b>
                      {active && <Badge className="badge-tech text-[9px]">使用中</Badge>}
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{meta.desc}</p>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* 每日目标 */}
          <Card className="card-tech">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><Target size={17} className="text-primary" />每日练习目标</CardTitle>
              <p className="text-xs text-muted-foreground">练习本学伴条会按它显示「今日 x / 目标 y」—— 目标别定太高，能天天完成才是好目标。</p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                <Button size="sm" variant="outline" className="btn-tech-outline w-10 px-0 text-base" onClick={() => handleGoal(Math.max(1, goal - 5))}>−</Button>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={goal}
                  onChange={(e) => handleGoal(Number(e.target.value) || 1)}
                  className="w-24 text-center font-mono"
                />
                <Button size="sm" variant="outline" className="btn-tech-outline w-10 px-0 text-base" onClick={() => handleGoal(Math.min(500, goal + 5))}>＋</Button>
                <span className="text-sm text-muted-foreground">题 / 天</span>
                {goalSaved && <span className="ml-auto text-xs text-neon-green">✓ 已保存</span>}
              </div>
              <p className="font-mono text-[11px] text-muted-foreground">推荐：20 题/天 —— 一个月 600 题，足够把五大平台的知识点过一遍。</p>
            </CardContent>
          </Card>
        </div>

        {/* ── AI 出题设置 ── */}
        <Card className="card-tech">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle className="flex items-center gap-2 text-base"><Sparkles size={17} className="text-primary" />API 配置（出题 / 判卷 / 面试官共用）</CardTitle>
              <Badge variant="outline" className="border-border font-mono text-[10px]">OpenAI / Anthropic 双兼容</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm text-foreground">API Key</label>
              <Input type="password" value={config.apiKey} onChange={(e) => setConfig({ ...config, apiKey: e.target.value })} placeholder="sk-..." />
              <p className="text-xs text-muted-foreground">你的 API Key 仅保存在本地浏览器中，不会上传到任何服务器</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm text-foreground">Base URL</label>
                <Input type="text" value={config.baseUrl} onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })} placeholder="https://api.deepseek.com/anthropic" />
                <p className="text-xs text-muted-foreground">OpenAI 形态走 /chat/completions；Anthropic 形态（含 /anthropic 网关）走 /v1/messages</p>
              </div>
              <div className="space-y-2">
                <label className="text-sm text-foreground">模型名称</label>
                <Input type="text" value={config.model} onChange={(e) => setConfig({ ...config, model: e.target.value })} placeholder="gpt-4o-mini / deepseek-chat" />
                <p className="text-xs text-muted-foreground">例如：gpt-4o-mini、deepseek-chat、claude-sonnet-4-20250514</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button onClick={handleSave} className="btn-tech">{saved ? "✓ 已保存" : "保存配置"}</Button>
              <Button onClick={handleTest} variant="outline" className="btn-tech-outline" disabled={testing}>{testing ? "测试中..." : "测试连接"}</Button>
              <Button variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" onClick={clearAIConfig}><Eraser size={14} className="mr-1" />清除 AI 配置</Button>
            </div>
            {testResult && (
              <div className={`whitespace-pre-wrap rounded-lg border p-3 text-sm ${testResult.success ? "border-neon-green/30 bg-neon-green/5 text-neon-green" : "border-destructive/30 bg-destructive/5 text-destructive"}`}>
                {testResult.message}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── 数据管理 ── */}
        <Card className="card-tech">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><Download size={17} className="text-primary" />学习数据备份</CardTitle>
            <p className="text-xs text-muted-foreground">错题本、AI 题库、面试留档、闯关进度一键导出成 JSON；换电脑或清理浏览器前先备份一份。</p>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" className="btn-tech" onClick={exportBackup}><Download size={14} className="mr-1" />导出备份数据</Button>
              <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => fileRef.current?.click()}><Upload size={14} className="mr-1" />导入备份</Button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importBackup(f); e.target.value = ""; }} />
            </div>
            {importMsg && <p className={`text-sm ${importMsg.ok ? "text-neon-green" : "text-destructive"}`}>{importMsg.text}</p>}
          </CardContent>
        </Card>

        {/* ── 闯关进度 ── */}
        <Card className="card-tech">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">闯关进度</CardTitle>
            <p className="text-xs text-muted-foreground">已通关 {totalDone} / {totalLevels} 关。</p>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              {platformOrder.map((id) => (
                <div key={id} className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2">
                  <PlatformIcon platform={id} size={16} className="text-primary" />
                  <span className="flex-1 text-sm text-foreground">{platformCatalog[id].name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{done[id] ?? 0} / {levelsByPlatform[id].length}</span>
                  {confirming === id ? (
                    <span className="flex items-center gap-2">
                      <button className="rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-400" onClick={() => doClear(id)}>确定清除</button>
                      <button className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground" onClick={() => setConfirming(null)}>取消</button>
                    </span>
                  ) : (
                    <button className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition hover:border-red-500/40 hover:text-red-400 disabled:opacity-40" onClick={() => setConfirming(id)} disabled={!done[id]}>清除</button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              {confirming === "all" ? (
                <>
                  <button className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-400" onClick={() => doClear("all")}>确定清除全部进度（5 个平台）</button>
                  <button className="rounded-md border border-border px-3 py-2 text-sm text-muted-foreground" onClick={() => setConfirming(null)}>取消</button>
                </>
              ) : (
                <Button variant="outline" className="btn-tech-outline" onClick={() => setConfirming("all")} disabled={!totalDone}><Trash2 size={14} className="mr-1" />清除全部闯关进度</Button>
              )}
              {cleared && <span className="text-xs text-neon-green">✓ {cleared}</span>}
            </div>
          </CardContent>
        </Card>

        {/* ── 使用说明 ── */}
        <Card className="card-tech">
          <CardHeader className="pb-3"><CardTitle className="text-base">使用说明</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-foreground">
            <div className="flex gap-2"><span className="font-bold text-primary">1.</span><span>在上方填写你的 AI API Key 和 Base URL（双协议自动识别）</span></div>
            <div className="flex gap-2"><span className="font-bold text-primary">2.</span><span>点「测试连接」确认配置正确</span></div>
            <div className="flex gap-2"><span className="font-bold text-primary">3.</span><span>练习本：AI 出新题 / 针对易错题；面试间：AI 出简答 + 判卷留档；错题本：AI 薄弱点诊断</span></div>
            <div className="mt-2 rounded-lg border border-border bg-background p-3">
              <p className="mb-2 font-medium text-primary">支持的 API 服务商：</p>
              <ul className="space-y-1 text-muted-foreground">
                <li>• OpenAI — https://api.openai.com/v1</li>
                <li>• DeepSeek — https://api.deepseek.com/v1 或 …/anthropic</li>
                <li>• 通义千问 — https://dashscope.aliyuncs.com/compatible-mode/v1</li>
                <li>• Anthropic / Claude 网关 — 填到 /anthropic 那级</li>
                <li>• 其它 OpenAI / Anthropic 兼容网关</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <div className="pb-6">
          <Link href="/" className="text-sm text-muted-foreground hover:text-primary">← 返回首页</Link>
        </div>
      </div>
    </div>
  );
}
