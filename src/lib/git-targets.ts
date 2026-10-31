/* ═══════════════════════════════════════════════════════════════
   Git 训练目标 —— 先选一个目标，再进关卡。
   30 个关卡平铺在一起学生不知道从哪下手，按「练什么」分成 5 组：
   点一个目标，左边就只列这个目标里的关卡，进度也是按目标算的。
   ═══════════════════════════════════════════════════════════════ */

import { levelsByPlatform, type ChallengeLevel } from "./platforms";

export interface GitTarget {
  id: string;
  name: string;
  icon: string;
  /** 这个目标要练的命令 */
  desc: string;
  /** 练完能达到什么程度（给学生一个明确的终点） */
  outcome: string;
  /** 目标包含的关卡 id，按学习顺序排列 */
  levelIds: number[];
}

export const gitTargets: GitTarget[] = [
  {
    id: "basics",
    name: "Git 入门",
    icon: "🌱",
    desc: "init · add · commit · status · diff · config · restore",
    outcome: "能独立完成第一次提交，并读懂 git status 输出的每一行。",
    levelIds: [1, 2, 6, 7, 10, 16, 28, 29],
  },
  {
    id: "branch",
    name: "分支开发",
    icon: "⑂",
    desc: "branch · switch · merge · rebase · cherry-pick · 冲突解决与逃生",
    outcome: "能在分支上开发、合并回主线，并亲手解决/放弃一次冲突。",
    levelIds: [3, 4, 11, 12, 13, 17, 25, 31, 32],
  },
  {
    id: "remote",
    name: "远程协作",
    icon: "↗",
    desc: "remote · push · pull · clone · worktree",
    outcome: "能配置远程仓库、推送本地成果、拉取团队更新。",
    levelIds: [5, 19, 20],
  },
  {
    id: "maintain",
    name: "进阶维护",
    icon: "🛠",
    desc: "stash · tag · blame · reflog · bisect · hooks · 子模块 · gc · log/diff 高级",
    outcome: "出问题时能自己定位、回退、清理仓库。",
    levelIds: [8, 9, 14, 15, 18, 21, 22, 23, 24, 26, 27],
  },
  {
    id: "final",
    name: "综合实战",
    icon: "📡",
    desc: "从零开始 → 分支开发 → 合并 → 推送 → 打标签发布",
    outcome: "一次跑完真实项目的完整 Git 流程。",
    levelIds: [30],
  },
];

/** 目标里的关卡（按 levelIds 的顺序，找不到的自动跳过） */
export function targetLevels(target: GitTarget): ChallengeLevel[] {
  const all = levelsByPlatform.git;
  return target.levelIds
    .map((id) => all.find((level) => level.id === id))
    .filter((level): level is ChallengeLevel => !!level);
}

export function findGitTarget(id: string | null | undefined): GitTarget | null {
  if (!id) return null;
  return gitTargets.find((target) => target.id === id) ?? null;
}

/**
 * 这一关属于哪个训练目标。
 * 闯关大厅里直接点某一关（URL 带 level）时用来自动认领目标，
 * 这样「点 Git 进目标卡」和「点具体某一关」都不会走进死胡同。
 */
export function findTargetByLevel(levelId: number): GitTarget | null {
  return gitTargets.find((target) => target.levelIds.includes(levelId)) ?? null;
}
