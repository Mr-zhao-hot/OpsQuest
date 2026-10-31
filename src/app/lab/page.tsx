"use client";

import { Suspense, useCallback, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import LabShell from "@/components/lab/LabShell";
import { findGitTarget, findTargetByLevel, targetLevels, type GitTarget } from "@/lib/git-targets";
import { orderedLevels, type PlatformId } from "@/lib/platforms";

export default function LabPage() {
  return <Suspense fallback={<div className="min-h-screen bg-[#000]" />}><LabContent /></Suspense>;
}

function LabContent() {
  const params = useSearchParams();
  const rawPlatform = params.get("platform") || "linux";
  const platform: PlatformId = ["linux", "git", "windows", "docker", "deploy"].includes(rawPlatform) ? rawPlatform as PlatformId : "linux";
  const mode = params.get("mode") === "sandbox" ? "sandbox" : "quest";
  const urlLevelId = Number(params.get("level") || 0);
  // 目标从 URL 里来；闯关大厅直接点某一关（带 level）时，按这一关反查它属于哪个目标
  const target = platform === "git"
    ? findGitTarget(params.get("target")) ?? (urlLevelId ? findTargetByLevel(urlLevelId) : null)
    : null;

  return (
    <ShellStage
      key={`${platform}-${target?.id ?? "all"}-${mode}-${urlLevelId}`}
      platform={platform}
      mode={mode}
      target={target}
      initialLevelId={urlLevelId}
    />
  );
}

/** 命令行阶段：一个训练目标 = 一个独立的舞台（换目标 / 换关卡都整块重来，环境互不污染） */
function ShellStage({ platform, mode, target, initialLevelId }: {
  platform: PlatformId;
  mode: "quest" | "sandbox";
  target: GitTarget | null;
  initialLevelId: number;
}) {
  const router = useRouter();
  // 目标内的关卡池：选了目标就只在这个池子里走，「下一关」不会跳到目标外面
  const pool = target ? targetLevels(target) : undefined;
  // 没选目标时按平台的展示顺序走：linux 小题在前、剧情大题压轴（id 与判定不变）
  const levels = pool?.length ? pool : orderedLevels(platform);
  const [currentLevelId, setCurrentLevelId] = useState(
    () => (levels.some((item) => item.id === initialLevelId) ? initialLevelId : levels[0].id),
  );
  const currentLevel = levels.find((item) => item.id === currentLevelId) || levels[0];
  const query = `platform=${platform}&mode=quest${target ? `&target=${target.id}` : ""}`;

  const handleNextLevel = useCallback(() => {
    const currentIndex = levels.findIndex((item) => item.id === currentLevelId);
    if (currentIndex < levels.length - 1) {
      const next = levels[currentIndex + 1];
      setCurrentLevelId(next.id);
      router.replace(`/lab?${query}&level=${next.id}`, { scroll: false });
    }
  }, [currentLevelId, levels, query, router]);

  const handleBack = useCallback(() => {
    // 统一回闯关地图（选目标的中转页已删除；?target= 深链仍然有效）
    router.push("/challenges");
  }, [router]);

  return (
    <LabShell
      platform={platform}
      mode={mode}
      level={mode === "quest" ? currentLevel : undefined}
      levelPool={pool}
      poolLabel={target?.name}
      onBack={handleBack}
      onNextLevel={handleNextLevel}
    />
  );
}
