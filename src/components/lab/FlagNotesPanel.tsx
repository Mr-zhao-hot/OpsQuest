"use client";

/* 参数笔记面板：学习助手里「-l -a -v 随机随查」的页签。
   顶部搜索框按「字母 / 命令 / 含义」实时过滤，块内每条都是「命令 → 含义 → 记忆钩子」。 */

import { useMemo, useState } from "react";
import { FLAG_NOTES, FLAG_NOTES_INTRO, GIT_FLAG_NOTES, WINDOWS_FLAG_NOTES, type FlagNote } from "@/lib/flag-notes";
import type { PlatformId } from "@/lib/platforms";

/** 按平台选参数笔记基库：git/windows 各有一套，docker 从 linux 基库里筛 docker 条目 */
function notesForPlatform(platform: PlatformId): FlagNote[] {
  if (platform === "git") return GIT_FLAG_NOTES;
  if (platform === "windows") return WINDOWS_FLAG_NOTES;
  if (platform === "docker") {
    return FLAG_NOTES
      .map((note) => ({ ...note, entries: note.entries.filter((entry) => entry.cmd.startsWith("docker") || entry.meaning.includes("Docker")) }))
      .filter((note) => note.entries.length > 0);
  }
  return FLAG_NOTES;
}

export default function FlagNotesPanel({ platform, commands = [] }: { platform: PlatformId; commands?: string[] }) {
  const [keyword, setKeyword] = useState("");

  /** 本关的命令串：用来判断哪些参数条目和当前章节相关 */
  const joined = useMemo(() => commands.join(" | ").toLowerCase(), [commands]);
  const isRelevant = (cmd: string) => {
    if (cmd.includes("？") || cmd.includes("?")) return false;
    const base = cmd.split(/\s+/).filter((w) => !w.startsWith("-")).slice(0, 2).join(" ").toLowerCase();
    return base.length > 0 && joined.includes(base);
  };

  const filtered = useMemo(() => {
    const base = notesForPlatform(platform);
    const kw = keyword.trim().toLowerCase();
    if (!kw) return base;
    return base.map((note) => ({
      ...note,
      entries: note.entries.filter((entry) =>
        note.flag.toLowerCase().includes(kw) ||
        entry.cmd.toLowerCase().includes(kw) ||
        entry.meaning.toLowerCase().includes(kw) ||
        entry.note.toLowerCase().includes(kw),
      ),
    })).filter((note) => note.entries.length > 0 || note.flag.toLowerCase().includes(kw));
  }, [platform, keyword]);

  return (
    <div className="space-y-3">
      <p className="text-[13px] leading-6 text-muted-foreground">{FLAG_NOTES_INTRO}</p>
      <input
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
        placeholder="搜字母（如 -l）或命令（如 grep）…"
        className="w-full rounded-lg border border-border bg-background/60 px-3 py-2 font-mono text-[13px] outline-none transition-colors focus:border-primary/60"
        autoComplete="off"
      />
      {commands.length > 0 && (() => {
        const relevant = filtered.flatMap((note) =>
          note.entries.filter((entry) => isRelevant(entry.cmd)).map((entry) => ({ flag: note.flag, ...entry })),
        );
        if (!relevant.length) return null;
        return (
          <div className="rounded-xl border-2 border-primary/40 bg-primary/5 p-3">
            <div className="mb-2 text-[13px] font-bold text-primary">🎯 本关用得到的参数</div>
            <div className="space-y-2">
              {relevant.map((entry) => (
                <div key={entry.cmd + entry.meaning} className="border-l-2 border-primary/40 pl-3">
                  <div className="font-mono text-[13px] font-bold text-foreground">
                    <span className="text-primary">{entry.flag}</span> · {entry.cmd}
                  </div>
                  <div className="text-[13px] leading-6 text-foreground/90">{entry.meaning}</div>
                  <div className="text-[12px] leading-5 text-muted-foreground">{entry.note}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {filtered.map((note) => (
        <div key={note.flag} className="rounded-xl border border-border bg-background/40 p-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-[14px] font-bold text-white">{note.flag}</span>
            <span className="text-[11px] text-muted-foreground">{note.entries.length} 种含义</span>
          </div>
          <div className="space-y-2">
            {note.entries.map((entry) => (
              <div key={entry.cmd} className="border-l-2 border-primary/30 pl-3">
                <div className="font-mono text-[13px] font-bold text-foreground">{entry.cmd}</div>
                <div className="text-[13px] leading-6 text-foreground/90">{entry.meaning}</div>
                <div className="text-[12px] leading-5 text-muted-foreground">{entry.note}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {filtered.length === 0 && <p className="text-[13px] text-muted-foreground">没搜到 —— 换个字母或命令试试。</p>}
    </div>
  );
}
