"use client";

import { useMemo, useState } from "react";
import { BookOpen, FlaskConical, RotateCcw } from "@/components/icons";
import { searchGuide } from "@/lib/command-guide";
import { platformCatalog, type PlatformId } from "@/lib/platforms";

interface Props {
  platform: PlatformId;
  onReset: () => void;
  onFillCommand: (command: string) => void;
}

export default function SandboxSidebar({ platform, onReset, onFillCommand }: Props) {
  const [keyword, setKeyword] = useState("");
  const catalog = platformCatalog[platform];
  const groups = useMemo(() => searchGuide(platform, keyword), [platform, keyword]);
  const hits = groups.reduce((sum, group) => sum + group.items.length, 0);
  const starters = catalog.commands.filter((command) => !command.includes(" ")).slice(0, 10);

  return (
    <aside className="lab-side">
      <div className="lab-panel" style={{ animation: "labFadeUp .45s ease backwards" }}>
        <div className="lab-panel-head"><span className="flex items-center gap-1.5"><FlaskConical size={13} />自由沙盒 · {catalog.name}</span></div>
        <p style={{ fontSize: 12.5, lineHeight: 1.75, color: "var(--lab-dim)" }}>
          这里没有任务和判定，全部命令自由使用 —— 大胆试、随便删。<br />
          搞砸了就点下面一键还原，环境立刻回到初始状态。
        </p>
        <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 6 }}>
          {starters.map((command) => (
            <button key={command} className="lab-btn-fill" onClick={() => onFillCommand(command)}>$ {command}</button>
          ))}
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="lab-btn" onClick={onReset}><RotateCcw size={12} />一键还原沙盒</button>
        </div>
      </div>

      <div className="lab-panel" style={{ animation: "labFadeUp .45s ease .05s backwards" }}>
        <div className="lab-panel-head"><span className="flex items-center gap-1.5"><BookOpen size={13} />命令速查手册</span><span><b>{hits}</b> 条</span></div>
        <input
          className="lab-search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜命令 / 用途 / 例子，如 tar、进程、权限"
          autoComplete="off"
        />
        <div style={{ maxHeight: 420, overflowY: "auto", paddingRight: 2 }}>
          {groups.map((group) => (
            <div key={group.category}>
              <div className="lab-man-cat">{group.category}</div>
              {group.items.map((item) => (
                <div key={item.cmd} className="lab-man-item">
                  <div className="mc">$ {item.cmd}</div>
                  <div className="md">{item.desc}</div>
                  {item.example && <div className="me">例：{item.example}</div>}
                </div>
              ))}
            </div>
          ))}
          {!hits && <div className="lab-empty">没有匹配「{keyword}」的命令，换个词试试（tar / 进程 / 权限 / 网络）</div>}
        </div>
      </div>

    </aside>
  );
}
