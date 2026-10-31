import type { Metadata } from "next";
import "./globals.css";
import Link from "next/link";

export const metadata: Metadata = {
  title: "运维实战训练中心",
  description: "Linux / Git / Windows / Docker 多平台运维训练",
};

export default function Root_layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <head>
        <style dangerouslySetInnerHTML={{ __html: `
          :root {
            --font-geist-sans: 'Inter', system-ui, -apple-system, sans-serif;
            --font-geist-mono: 'Cascadia Code', 'JetBrains Mono', 'Fira Code', monospace;
          }
          /* 首屏加载优化 */
          body { margin: 0; background: #f6f4ec; }
          html[data-theme="dark"] body { background: #14161d; }
          .loading-skeleton {
            position: fixed; inset: 0; z-index: 9999;
            display: flex; align-items: center; justify-content: center;
            background: #f6f4ec; color: #2456a6;
            font-family: monospace; font-size: 14px;
          }
          .loading-skeleton::after {
            content: 'OPS CENTER';
            animation: pulse 1.5s ease-in-out infinite;
          }
          @keyframes pulse { 0%,100%{opacity:0.5} 50%{opacity:1} }
        `}} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground font-sans">
        {/* 首屏骨架：下一行内联脚本会立刻用 DOM 直接把它藏起来（防白屏），
            React 因此会提示「属性和服务端渲染的不一致」—— 用 suppressHydrationWarning 明确声明这是故意的 */}
        <div className="loading-skeleton" id="loading" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            if (localStorage.getItem('ops-center-theme') === 'dark') document.documentElement.dataset.theme = 'dark';
          } catch (e) {}
          document.getElementById('loading').style.display='none';
        ` }} />
        {/* 导航栏 */}
        <header className="sticky top-0 z-50 border-b border-border/50 bg-background/80 backdrop-blur-xl">
          <nav className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between">
            <Link href="/" className="flex items-center gap-3 group">
              <div className="relative">
                <span className="text-2xl">◈</span>
                <div className="absolute -inset-1 bg-primary/15 rounded-full blur-md opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
              <span className="font-bold text-lg text-foreground">
                <span className="text-neon-cyan">OPS</span> CENTER
              </span>
            </Link>
            <div className="flex items-center gap-1">
              <Link href="/" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                首页
              </Link>
              <Link href="/challenges" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                闯关
              </Link>
              <Link href="/quiz" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                练习本
              </Link>
              <Link href="/ai-bank" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                AI 题库
              </Link>
              <Link href="/wrong" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                错题本
              </Link>
              <Link href="/essay" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                面试
              </Link>
              <Link href="/settings" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-neon-cyan transition-colors rounded-lg hover:bg-secondary/50">
                ⚙ 设置
              </Link>
              <div className="ml-2 px-3 py-1.5 text-xs font-mono text-neon-cyan/70 bg-neon-cyan/5 border border-neon-cyan/20 rounded-md">
                v3.0
              </div>
            </div>
          </nav>
        </header>
        {/* 主内容 */}
        <main className="flex-1 relative">
          {children}
        </main>
        {/* 页脚 */}
        <footer className="border-t border-border/30 bg-card/50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-muted-foreground text-sm">
                <span className="text-neon-cyan">▸</span>
                <span>OPS CENTER</span>
                <span className="text-border">|</span>
                <span className="font-mono text-xs">MULTI-PLATFORM TRAINING</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground font-mono">
                <span className="flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-neon-green animate-pulse" />
                  SYSTEM ONLINE
                </span>
              </div>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
