"use client";

/* 统一图标出口：全站 UI 一律从 lucide 取图标（去 emoji 化）。
   练习单元 / 平台的 icon 存的是字符串名，在这里映射成组件。 */

import {
  AppWindow,
  ArrowLeft,
  BookOpen,
  Boxes,
  Brain,
  CheckCircle2,
  ChevronRight,
  Cog,
  Container,
  Download,
  Eraser,
  Flag,
  Flame,
  FlaskConical,
  Folder,
  GitBranch,
  Globe,
  Lightbulb,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  Network,
  NotebookPen,
  Package,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Shield,
  Siren,
  Sparkles,
  Target,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";

/** 练习单元的字符串图标名 → 组件（QUIZ_SECTIONS.icon） */
export const SECTION_ICONS: Record<string, LucideIcon> = {
  Terminal,
  ScrollText,
  Siren,
  Container,
  AppWindow,
  Boxes,
  Network,
  Bot: NotebookPen,
};

/** 平台 → lucide 图标（闯关大厅 / 训练场顶栏 / 侧栏关卡头统一用） */
export const PLATFORM_ICONS: Record<string, LucideIcon> = {
  linux: Terminal,
  git: GitBranch,
  windows: AppWindow,
  docker: Container,
  deploy: Rocket,
};

export function SectionIcon({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  const Icon = SECTION_ICONS[name] ?? NotebookPen;
  return <Icon size={size} className={className} strokeWidth={1.8} />;
}

export function PlatformIcon({ platform, size = 20, className }: { platform: string; size?: number; className?: string }) {
  const Icon = PLATFORM_ICONS[platform] ?? Terminal;
  return <Icon size={size} className={className} strokeWidth={1.8} />;
}

export {
  AppWindow,
  ArrowLeft,
  BookOpen,
  Boxes,
  Brain,
  CheckCircle2,
  ChevronRight,
  Cog,
  Container,
  Download,
  Eraser,
  Flag,
  Flame,
  FlaskConical,
  Folder,
  GitBranch,
  Globe,
  Lightbulb,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  Network,
  NotebookPen,
  Package,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Shield,
  Siren,
  Sparkles,
  Target,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  XCircle,
};
