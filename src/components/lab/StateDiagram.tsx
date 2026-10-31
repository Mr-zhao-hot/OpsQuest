"use client";

import type { ShellState, PlatformId } from "@/lib/platforms";
import { Cog, Folder, Globe, Lock, Package, Search, Shield } from "lucide-react";
import { getNode, pathToDisplay, modeToString, listDir } from "@/lib/linux-fs";

interface Props {
  state: ShellState;
  focus: string;
  platform: PlatformId;
}

function Zone({ active, children, title, className = "" }: { active: boolean; children: React.ReactNode; title: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border p-3 transition-all duration-300 ${active ? "border-[#2456a6] bg-[rgba(36,86,166,0.06)] shadow-[0_0_20px_rgba(36,86,166,0.12)]" : "border-[#e0d9c3] bg-[#f3efe1]"} ${className}`}>
      <div className={`text-[10px] font-mono mb-2 ${active ? "text-[#2456a6]" : "text-[#a89f85]"}`}>{title}</div>
      <div className="font-mono text-[11px] leading-relaxed">{children}</div>
    </div>
  );
}

/** 三套防火墙工具的说法不一样，但底下是同一张内核规则表 —— 这张图就是要让学生看见这件事 */
function FirewallZone({ state }: { state: ShellState }) {
  const fw = state.firewall;
  if (!fw) return <div className="text-[#a89f85]">无防火墙数据</div>;

  const listeners = state.listeners || [];

  // 按规则「从哪来」分色：ufw 蓝、iptables 橙、firewalld 绿
  const originColor: Record<string, string> = { ufw: "#2456a6", iptables: "#a97e22", firewalld: "#2f7d4f" };

  // runtime 是「现在在内核里」，permanent 是「重启后还在」—— 两回事，必须分开标
  function persistTag(rule: { runtime: boolean; permanent: boolean }) {
    if (rule.runtime && rule.permanent) return { text: "生效·永久", color: "#2f7d4f" };
    if (rule.runtime) return { text: "生效·重启丢", color: "#a97e22" };
    return { text: "未生效·已落盘", color: "#c2453a" };
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className={fw.enabled ? "text-[#2f7d4f]" : "text-[#c2453a]"}>
          {fw.enabled ? "● 内核在挡" : "○ 没在挡"}
        </span>
        <span className="text-[#7d755f]">
          默认入站 <span className={fw.defaultIncoming === "deny" ? "text-[#c2453a]" : "text-[#a97e22]"}>{fw.defaultIncoming.toUpperCase()}</span>
        </span>
        <span className="text-[#7d755f]">
          出站 <span className="text-[#2f7d4f]">{fw.defaultOutgoing.toUpperCase()}</span>
        </span>
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="text-[#7d755f]">端口在听：</span>
        {listeners.length ? listeners.map((l) => (
          <span key={`${l.proto}${l.port}`} className="text-[#2c2a24]">
            {l.proto}/{l.port}<span className="text-[#a89f85]"> {l.process}</span>
          </span>
        )) : <span className="text-[#a89f85]">(没有进程在监听)</span>}
      </div>

      <div className="border-t border-[#e0d9c3] pt-2">
        <div className="text-[#7d755f] mb-1">内核规则表 · {fw.rules.length} 条</div>
        {fw.rules.length ? fw.rules.map((rule, i) => {
          const tag = persistTag(rule);
          const label = rule.service ? rule.service : rule.port ? (rule.proto === "any" ? rule.port : `${rule.port}/${rule.proto}`) : "any";
          return (
            // 侧栏窄：来源单独占一行，不然 203.0.113.0/24 这种关键网段会被截掉
            <div key={i} className="border-b border-[#e7e1cc] py-0.5 last:border-0">
              <div className="flex items-baseline gap-2">
                <span className={`w-12 shrink-0 ${rule.action === "ALLOW" ? "text-[#2f7d4f]" : "text-[#c2453a]"}`}>{rule.action}</span>
                <span className="flex-1 truncate text-[#2c2a24]">{label}</span>
                <span className="shrink-0" style={{ color: originColor[rule.origin] || "#7d755f" }}>{rule.origin}</span>
                <span className="shrink-0" style={{ color: tag.color }}>{tag.text}</span>
              </div>
              <div className="pl-14 text-[#7d755f] break-all">来源 {rule.from}</div>
            </div>
          );
        }) : <div className="text-[#a89f85]">(规则表是空的 —— 所有入站都按默认策略走)</div>}
      </div>
    </div>
  );
}

function FileTree({ state }: { state: ShellState }) {
  const root = state.linuxFs;
  if (!root) return <div className="text-[#a89f85]">无文件系统数据</div>;

  const cwd = state.cwd === "~" ? (state.users?.[state.currentUser || "student"]?.home || "/home/student") : state.cwd;
  const node = getNode(root, cwd);
  if (!node || node.type !== "dir" || !node.children) return <div className="text-[#a89f85]">目录为空</div>;

  const entries = listDir(node, true, false, false);
  const displayCwd = pathToDisplay(cwd, state.users?.[state.currentUser || "student"]?.home || "/home/student");

  return (
    <div>
      <div className="text-[#2456a6] text-[10px] mb-1">{displayCwd}/</div>
      {entries.slice(0, 20).map((e, i) => (
        <div key={i} className={`flex items-center gap-1 ${e.type === "dir" ? "text-[#2456a6]" : e.isHidden ? "text-[#b3a98d]" : "text-[#7d755f]"}`}>
          <span className="w-3 text-center">{e.type === "dir" ? "📁" : e.isHidden ? "·" : "📄"}</span>
          <span>{e.name}</span>
          {e.type === "symlink" && <span className="text-[#a97e22]">→</span>}
        </div>
      ))}
      {entries.length > 20 && <div className="text-[#a89f85] text-[10px]">... 还有 {entries.length - 20} 项</div>}
    </div>
  );
}

function FileContent({ state }: { state: ShellState }) {
  const root = state.linuxFs;
  if (!root) return null;

  const cwd = state.cwd === "~" ? (state.users?.[state.currentUser || "student"]?.home || "/home/student") : state.cwd;
  const node = getNode(root, cwd);
  if (!node || node.type !== "dir" || !node.children) return null;

  for (const [, child] of node.children) {
    if (child.type === "file" && child.content) {
      const lines = child.content.split("\n").slice(0, 8);
      return (
        <div>
          <div className="text-[#2456a6] text-[10px] mb-1">{child.name} ({child.owner}:{child.group} {modeToString(child.mode)})</div>
          {lines.map((l, i) => (
            <div key={i} className="text-[#7d755f]">{l || " "}</div>
          ))}
          {child.content.split("\n").length > 8 && <div className="text-[#a89f85]">...</div>}
        </div>
      );
    }
  }
  return null;
}

function PermissionInfo({ state }: { state: ShellState }) {
  const root = state.linuxFs;
  if (!root) return null;
  const cwd = state.cwd === "~" ? (state.users?.[state.currentUser || "student"]?.home || "/home/student") : state.cwd;
  const node = getNode(root, cwd);
  if (!node) return null;
  const user = state.currentUser || "student";
  return (
    <div className="space-y-1">
      <div className="text-[#7d755f]">目录: <span className="text-[#2c2a24]">{pathToDisplay(cwd, state.users?.[user]?.home || "/home/student")}</span></div>
      <div className="text-[#7d755f]">权限: <span className="text-[#a97e22]">{modeToString(node.mode)}</span></div>
      <div className="text-[#7d755f]">所有者: <span className="text-[#2c2a24]">{node.owner}:{node.group}</span></div>
      <div className="text-[#7d755f]">用户: <span className={user === "root" ? "text-[#c2453a]" : "text-[#2f7d4f]"}>{user}</span></div>
    </div>
  );
}

export default function StateDiagram({ state, focus, platform }: Props) {
  if (platform === "linux") {
    const pathActive = focus.includes("path") || focus.includes("cd") || focus === "filesystem";
    const permActive = focus.includes("permission") || focus.includes("chmod") || focus.includes("chown") || focus === "identity" || focus === "file";
    const sysActive = focus.includes("service") || focus.includes("disk") || focus.includes("process") || focus.includes("network") || focus === "system";
    const fwActive = focus.includes("firewall") || focus.includes("ufw") || focus.includes("iptables") || focus.includes("network");

    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <Zone active={pathActive} title={<span className="flex items-center gap-1.5"><Folder size={12} />文件系统</span>}>
          <FileTree state={state} />
        </Zone>
        <Zone active={permActive} title={<span className="flex items-center gap-1.5"><Lock size={12} />权限 & 内容</span>}>
          <PermissionInfo state={state} />
          <div className="mt-2 border-t border-[#e0d9c3] pt-2">
            <FileContent state={state} />
          </div>
        </Zone>
        <Zone active={sysActive} title={<span className="flex items-center gap-1.5"><Cog size={12} />系统状态</span>}>
          <div className="space-y-1">
            <div className="text-[#7d755f]">服务:</div>
            {Object.entries(state.services || {}).map(([name, status]) => (
              <div key={name} className="flex items-center gap-1">
                <span className={status === "Running" ? "text-[#2f7d4f]" : "text-[#c2453a]"}>●</span>
                <span className="text-[#2c2a24]">{name}</span>
                <span className="text-[#a89f85]">{status}</span>
              </div>
            ))}
            {state.mounts && (
              <>
                <div className="text-[#7d755f] mt-2">挂载:</div>
                {Object.entries(state.mounts).map(([mp, m]) => (
                  <div key={mp} className="text-[#7d755f]">{m.device} → {mp} ({m.usePercent || "-"})</div>
                ))}
              </>
            )}
          </div>
        </Zone>
        <Zone active={fwActive} title={<span className="flex items-center gap-1.5"><Shield size={12} />防火墙 · ufw / iptables / firewalld 共用的一张内核规则表</span>} className="md:col-span-3">
          <FirewallZone state={state} />
        </Zone>
      </div>
    );
  }

  if (platform === "git") {
    const workActive = focus.includes("work") || focus.includes("git-edit");
    const stageActive = focus.includes("stage") || focus.includes("git-add");
    const localActive = focus.includes("local") || focus.includes("git-commit");
    const remoteActive = focus.includes("remote") || focus.includes("git-push");
    const tracked = Object.keys(state.files);
    const branches = Object.entries(state.branches || {});

    return (
      <div>
        {/* 四个区从左到右就是文件的流向：工作区 →(add)→ 暂存区 →(commit)→ 本地仓库 →(push)→ 远程仓库 */}
        <div className="lab-flow">
          <span>工作区</span><i>add →</i>
          <span>暂存区</span><i>commit →</i>
          <span>本地仓库</span><i>push →</i>
          <span>远程仓库</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Zone active={workActive} title={`工作区 · ${tracked.length} 个文件`}>
            {tracked.length ? tracked.map(f => (
              <div key={f} className={`lab-diagram-card ${state.modified.includes(f) ? "text-[#a97e22]" : "text-[#7d755f]"}`}>
                {state.modified.includes(f) ? "* " : "  "}{f}
              </div>
            )) : <div className="text-[#a89f85]">(空)</div>}
          </Zone>
          <Zone active={stageActive} title={`暂存区 · ${state.staged.length} 个待提交`}>
            {state.staged.length ? state.staged.map(f => (
              <div key={f} className="lab-diagram-card text-[#2f7d4f]">✓ {f}</div>
            )) : <div className="text-[#a89f85]">(空 · 用 git add 放进来)</div>}
          </Zone>
          <Zone active={localActive} title={`本地仓库 · ${state.commits.length} 次提交`}>
            <div className="text-[#a97e22] mb-1">[{state.branch}]</div>
            {state.commits.length ? state.commits.slice(-3).reverse().map(c => (
              <div key={c.hash} className="lab-diagram-card text-[#7d755f]">{c.hash.slice(0, 7)} {c.message}</div>
            )) : <div className="text-[#a89f85]">(还没有提交)</div>}
            {branches.length > 1 && (
              <div className="text-[#a89f85] mt-1">分支: {branches.map(([name]) => name).join(", ")}</div>
            )}
          </Zone>
          <Zone active={remoteActive} title="远程仓库">
            {state.remote
              ? <div className="text-[#2f7d4f]">origin → {state.remote}</div>
              : <div className="text-[#a89f85]">(未配置 · 用 git remote add)</div>}
            {state.remote && <div className="text-[#a89f85] mt-1">推送: git push -u origin {state.branch}</div>}
          </Zone>
        </div>
      </div>
    );
  }

  if (platform === "deploy") {
    /* 部署平台这张图要回答一个具体问题：「外面的人为什么打不开我的站点」。
       所以从右往左是一条能自己走通的链路 —— 构建产物 → 进程在不在听 → nginx 怎么转发 →
       外部请求落到哪个 location、拿到几几几。每一格都是 state 里现读的，不是写死的。 */
    const apps = Object.values(state.deployApps || {});
    const sites = state.deploySites || [];
    const listeners = state.listeners || [];
    const isListening = (port: number) => listeners.some((l) => l.port === port);
    const nginxUp = (state.services || {}).nginx === "Running";

    const buildActive = focus === "build";
    const procActive = focus === "services" || focus === "processes" || focus === "system";
    const siteActive = focus === "file" || focus === "filesystem";
    const reqActive = focus === "network";
    const testTag = state.deployNginxTest
      ? state.deployNginxTest.ok
        ? { text: "配置校验：通过", color: "#2f7d4f" }
        : { text: "配置校验：失败", color: "#c2453a" }
      : { text: "配置校验：还没跑过 nginx -t", color: "#7d755f" };

    return (
      /* 这里是竖着排的一列，不是别的平台那种三栏 —— 这张图挂在侧栏里（宽度只有三百来像素），
         分成三栏之后每栏只剩一百来像素：unit 文件名、java -jar 那条启动命令、反代目标端口
         全都会被截成「java -jar t…」，而这张图存在的意义就是「一眼看出端口对不对」。
         竖着排反而更像一条流水线：产物 → 进程 → nginx → 外部请求，从上往下走。 */
      <div className="grid grid-cols-1 gap-2">
        <Zone active={buildActive} title={<span className="flex items-center gap-1.5"><Package size={12} />应用 & 产物 · {apps.length} 个</span>}>
          {apps.length ? apps.map((app) => (
            <div key={app.unit} className="border-b border-[#e7e1cc] py-0.5 last:border-0">
              <div className="flex items-baseline gap-2">
                <span className={app.status === "Running" ? "text-[#2f7d4f]" : "text-[#a89f85]"}>{app.status === "Running" ? "●" : "○"}</span>
                <span className="flex-1 break-all text-[#2c2a24]">{app.unit}</span>
                <span className="shrink-0 text-[#a89f85]">{app.kind}</span>
              </div>
              <div className="break-all text-[#7d755f]">{app.dir}</div>
              <div className="break-all text-[#a89f85]">{app.start}</div>
            </div>
          )) : <div className="text-[#a89f85]">(还没有应用 —— 先构建、再写 unit)</div>}
        </Zone>

        <Zone active={procActive} title={<span className="flex items-center gap-1.5"><Cog size={12} />进程 & 端口</span>}>
          <div className="text-[#7d755f]">服务:</div>
          {Object.entries(state.services || {}).map(([name, status]) => (
            <div key={name} className="flex items-center gap-1">
              <span className={status === "Running" ? "text-[#2f7d4f]" : "text-[#c2453a]"}>●</span>
              <span className="text-[#2c2a24]">{name}</span>
              <span className="text-[#a89f85]">{status}</span>
            </div>
          ))}
          <div className="mt-2 border-t border-[#e0d9c3] pt-2 text-[#7d755f]">在听的端口:</div>
          {listeners.length ? listeners.map((l) => (
            <div key={`${l.proto}${l.port}`} className="text-[#2c2a24]">
              {l.proto}/{l.port} <span className="text-[#a89f85]">{l.process} {l.pid}</span>
            </div>
          )) : <div className="text-[#a89f85]">(没有任何进程在听)</div>}
          {!nginxUp && <div className="mt-1 text-[#a97e22]">nginx 没跑 —— 80 端口上暂时没人接客</div>}
        </Zone>

        <Zone active={siteActive} title={<span className="flex items-center gap-1.5"><Globe size={12} />nginx 站点</span>}>
          <div className="mb-1" style={{ color: testTag.color }}>{testTag.text}</div>
          {sites.length ? sites.map((site, i) => (
            <div key={`${site.file}-${i}`} className="border-b border-[#e7e1cc] py-0.5 last:border-0">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 break-all text-[#2456a6]">{site.file.replace("/etc/nginx/conf.d/", "")}</span>
                <span className="shrink-0 text-[#7d755f]">:{site.listen}</span>
              </div>
              <div className="break-all text-[#2c2a24]">location {site.location}</div>
              {site.proxyPass && <div className="break-all text-[#a97e22]">→ 反代 {site.proxyPass.host}:{site.proxyPass.port}</div>}
              {site.alias && <div className="break-all text-[#7d755f]">→ alias {site.alias}</div>}
              {!site.alias && site.root && <div className="break-all text-[#7d755f]">→ root {site.root}</div>}
              {site.tryFiles && <div className="break-all text-[#a89f85]">→ try_files … {site.tryFiles}</div>}
            </div>
          )) : <div className="text-[#a89f85]">(/etc/nginx/conf.d 里还没有站点配置)</div>}
        </Zone>

        <Zone active={reqActive} title={<span className="flex items-center gap-1.5"><Search size={12} />外部请求会看到什么（nginx 现在跑没跑 + 上游在不在听，一眼看出是 502 还是 200）</span>}>
          {sites.length ? sites.map((site, i) => {
            let result = { text: "404 Not Found（这个 location 没有 root 也没有 proxy_pass）", color: "#a97e22" };
            if (!nginxUp) {
              result = { text: "connection refused（nginx 没跑，请求根本没到）", color: "#c2453a" };
            } else if (site.proxyPass) {
              result = isListening(site.proxyPass.port)
                ? { text: `200 —— 上游 ${site.proxyPass.port} 在听，请求被转过去了`, color: "#2f7d4f" }
                : { text: `502 Bad Gateway —— 上游 ${site.proxyPass.port} 没人听（connection refused）`, color: "#c2453a" };
            } else if (site.alias || site.root) {
              result = { text: "静态文件：按 root/alias 去文件系统里真找，找得到 200、找不到 404", color: "#2456a6" };
            }
            return (
              <div key={`${site.file}-req-${i}`} className="flex flex-wrap items-baseline gap-x-3 border-b border-[#e7e1cc] py-0.5 last:border-0">
                <span className="text-[#2c2a24]">{site.serverName}{site.listen === 80 ? "" : `:${site.listen}`}{site.location === "/" ? "/" : site.location}</span>
                <span style={{ color: result.color }}>{result.text}</span>
              </div>
            );
          }) : <div className="text-[#a89f85]">(没有站点，外部请求没东西可打)</div>}
        </Zone>
      </div>
    );
  }

  if (platform === "docker") {
    return (
      <div className="grid grid-cols-3 gap-2">
        <Zone active={focus.includes("images") || focus.includes("docker-build")} title="镜像">
          {Object.entries(state.images).map(([name, img]) => (
            <div key={name} className="text-[#2f7d4f]">{name}:{img.tag}</div>
          ))}
          {!Object.keys(state.images).length && <div className="text-[#a89f85]">(无镜像)</div>}
        </Zone>
        <Zone active={focus.includes("container")} title="容器">
          {Object.entries(state.containers).map(([name, c]) => (
            <div key={name} className={c.status === "running" ? "text-[#2f7d4f]" : "text-[#c2453a]"}>
              ● {name} ({c.image}) {c.ports || ""}
            </div>
          ))}
          {!Object.keys(state.containers).length && <div className="text-[#a89f85]">(无容器)</div>}
        </Zone>
        <Zone active={focus.includes("network") || focus.includes("volume")} title="网络 & 卷">
          <div className="text-[#7d755f]">网络: {state.networks.join(", ")}</div>
          <div className="text-[#7d755f]">卷: {state.volumes.length ? state.volumes.join(", ") : "(无)"}</div>
        </Zone>
      </div>
    );
  }

  // Windows
  return (
    <div className="grid grid-cols-3 gap-2">
      <Zone active={focus.includes("path") || focus.includes("filesystem")} title="文件系统">
        <div className="text-[#2456a6]">{state.cwd}</div>
        {Object.keys(state.files).slice(0, 5).map(f => <div key={f} className="text-[#7d755f]">{f}</div>)}
      </Zone>
      <Zone active={focus.includes("service")} title="服务">
        {Object.entries(state.services).map(([name, s]) => (
          <div key={name} className={s === "Running" ? "text-[#2f7d4f]" : "text-[#c2453a]"}>{s === "Running" ? "●" : "○"} {name}</div>
        ))}
      </Zone>
      <Zone active={focus.includes("process") || focus.includes("network")} title="进程 & 网络">
        <div className="text-[#7d755f]">powershell, explorer, chrome</div>
        <div className="text-[#7d755f] mt-1">192.168.1.100:80,443,3389</div>
      </Zone>
    </div>
  );
}
