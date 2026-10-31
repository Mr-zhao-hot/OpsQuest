/* ═══════════════════════════════════════════════════════════════
   Linux Virtual Filesystem Engine — Tree-based with permissions
   ═══════════════════════════════════════════════════════════════ */

// ─── Types ───────────────────────────────────────────────────

export type FsNodeType = 'file' | 'dir' | 'symlink';

export interface FsNode {
  name: string;
  type: FsNodeType;
  content?: string;
  children?: Map<string, FsNode>;
  owner: string;
  group: string;
  mode: number; // octal, e.g. 0o755
  size: number;
  modified: Date;
  target?: string; // symlink target
  /** 压缩包文件里真正存着的内容树（tar -zxvf 时用它把文件还原出来） */
  payload?: FsNode;
}

export interface LinuxUser {
  name: string;
  uid: number;
  groups: string[];
  home: string;
  shell: string;
  password?: string;
}

export interface LinuxGroup {
  name: string;
  gid: number;
  members: string[];
}

export interface MountEntry {
  device: string;
  fs: string;
  size: string;
  mountPoint: string;
  used?: string;
  avail?: string;
  usePercent?: string;
}

// ─── Constants ───────────────────────────────────────────────

export const TEACHING_PASSWORD = 'linuxquest';

export const DEFAULT_USERS: Record<string, LinuxUser> = {
  root: { name: 'root', uid: 0, groups: ['root'], home: '/root', shell: '/bin/bash', password: TEACHING_PASSWORD },
  student: { name: 'student', uid: 1000, groups: ['student', 'sudo', 'developers'], home: '/home/student', shell: '/bin/bash', password: TEACHING_PASSWORD },
};

export const DEFAULT_GROUPS: Record<string, LinuxGroup> = {
  root: { name: 'root', gid: 0, members: [] },
  sudo: { name: 'sudo', gid: 27, members: ['student'] },
  'www-data': { name: 'www-data', gid: 33, members: [] },
  student: { name: 'student', gid: 1000, members: ['student'] },
  developers: { name: 'developers', gid: 1500, members: ['student'] },
};

export const DEFAULT_MOUNTS: Record<string, MountEntry> = {
  '/': { device: '/dev/sda1', fs: 'ext4', size: '50G', mountPoint: '/', used: '12G', avail: '35G', usePercent: '26%' },
  '/data': { device: '/dev/sdb1', fs: 'ext4', size: '100G', mountPoint: '/data', used: '85G', avail: '10G', usePercent: '90%' },
};

export const DEFAULT_ENV: Record<string, string> = {
  HOME: '/home/student',
  USER: 'student',
  LOGNAME: 'student',
  SHELL: '/bin/bash',
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  PWD: '/home/student',
  LANG: 'en_US.UTF-8',
  TERM: 'xterm-256color',
  HOSTNAME: 'ops-lab-linux',
  PS1: '\\u@\\h:\\w\\$ ',
};

// ─── Permission helpers ──────────────────────────────────────

const S_IRUSR = 0o400; const S_IWUSR = 0o200; const S_IXUSR = 0o100;
const S_IRGRP = 0o040; const S_IWGRP = 0o020; const S_IXGRP = 0o010;
const S_IROTH = 0o004; const S_IWOTH = 0o002; const S_IXOTH = 0o001;
const S_ISVTX = 0o1000; // sticky bit

export function modeToString(mode: number): string {
  const chars = ['-','-','-','-','-','-','-','-','-'];
  if (mode & S_IRUSR) chars[0] = 'r';
  if (mode & S_IWUSR) chars[1] = 'w';
  if (mode & S_IXUSR) chars[2] = 'x';
  if (mode & S_IRGRP) chars[3] = 'r';
  if (mode & S_IWGRP) chars[4] = 'w';
  if (mode & S_IXGRP) chars[5] = 'x';
  if (mode & S_IROTH) chars[6] = 'r';
  if (mode & S_IWOTH) chars[7] = 'w';
  if (mode & S_IXOTH) chars[8] = 'x';
  if (mode & S_ISVTX) chars[8] = chars[8] === 'x' ? 't' : 'T';
  // type prefix
  return chars.join('');
}

export function parseMode(input: string, current: number): number {
  // Numeric: 644, 755, etc.
  if (/^[0-7]{3,4}$/.test(input)) {
    return parseInt(input, 8);
  }
  // Symbolic: +x, u+r, g-w, a+rwx, etc.
  let mode = current;
  const parts = input.split(',');
  for (const part of parts) {
    const m = part.match(/^([ugoa]*)([+-=])([rwx]+)$/);
    if (!m) continue;
    const [, who, op, perms] = m;
    let bits = 0;
    if (perms.includes('r')) bits |= 0o444;
    if (perms.includes('w')) bits |= 0o222;
    if (perms.includes('x')) bits |= 0o111;
    // scope to who
    let mask = 0;
    const whoArr = who || 'a';
    for (const c of whoArr) {
      if (c === 'u' || c === 'a') mask |= 0o700;
      if (c === 'g' || c === 'a') mask |= 0o070;
      if (c === 'o' || c === 'a') mask |= 0o007;
    }
    bits &= mask;
    if (op === '+') mode |= bits;
    else if (op === '-') mode &= ~bits;
    else if (op === '=') { mode = (mode & ~mask) | bits; }
  }
  return mode;
}

// ─── Permission checks ───────────────────────────────────────

function getUserClass(node: FsNode, user: LinuxUser): 'owner' | 'group' | 'other' {
  if (user.name === node.owner) return 'owner';
  if (user.groups.includes(node.group)) return 'group';
  return 'other';
}

function checkBit(mode: number, userClass: string, bit: 'r' | 'w' | 'x'): boolean {
  const offset = userClass === 'owner' ? 6 : userClass === 'group' ? 3 : 0;
  const bitVal = bit === 'r' ? 4 : bit === 'w' ? 2 : 1;
  return Boolean((mode >> offset) & bitVal);
}

export type AccessOp = 'read' | 'write' | 'exec' | 'enter';

/** 统一入口：所有命令都走这里判权限，不再各写一套 */
export function access(node: FsNode, user: LinuxUser, op: AccessOp): boolean {
  if (user.uid === 0) return true; // root 绕过普通权限
  if (op === 'enter' && node.type !== 'dir') return false;
  const bit = op === 'read' ? 'r' : op === 'write' ? 'w' : 'x';
  return checkBit(node.mode, getUserClass(node, user), bit);
}

export function canRead(node: FsNode, user: LinuxUser): boolean {
  return access(node, user, 'read');
}

export function canWrite(node: FsNode, user: LinuxUser): boolean {
  return access(node, user, 'write');
}

export function canExec(node: FsNode, user: LinuxUser): boolean {
  return access(node, user, 'exec');
}

export function canEnter(node: FsNode, user: LinuxUser): boolean {
  return access(node, user, 'enter');
}

export function isStickyProtected(dir: FsNode): boolean {
  return dir.type === 'dir' && Boolean(dir.mode & S_ISVTX);
}

// ─── Unified path probe ──────────────────────────────────────

export type ProbeError = 'missing' | 'denied' | 'notdir' | 'notfile';

export interface ProbeResult {
  node: FsNode | null;
  error: ProbeError | null;
}

/**
 * 一次算清「路径是否存在 + 是不是要的类型 + 有没有权限」。
 * need 传 null 表示只检查存在性（如 chown / chmod 只要求是自己的东西）。
 */
export function probe(
  root: FsNode,
  path: string,
  user: LinuxUser,
  need: AccessOp | 'list' | 'file' | null,
  home?: string,
): ProbeResult {
  const chain = resolveChain(root, path, home);
  if (!chain) return { node: null, error: 'missing' };
  const node = chain[chain.length - 1];
  // 路径上有任何一级目录进不去（例如 /root 是 700），一律 Permission denied
  if (!chainTraversable(chain, user)) return { node, error: 'denied' };
  if (!need) return { node, error: null };
  if (need === 'list') {
    if (node.type !== 'dir') return { node, error: 'notdir' };
    return access(node, user, 'read') ? { node, error: null } : { node, error: 'denied' };
  }
  if (need === 'file' && node.type === 'dir') return { node, error: 'notfile' };
  if (need === 'enter' && node.type !== 'dir') return { node, error: 'notdir' };
  // 'file' 只要求「能读」—— 读文件看的是 r 位，不是 x 位
  const op: AccessOp = need === 'file' ? 'read' : need;
  return access(node, user, op) ? { node, error: null } : { node, error: 'denied' };
}

/** 目标目录是否可写（新建 / 删除 / 重命名都要先过这一关） */
export function probeParentWritable(
  root: FsNode,
  path: string,
  user: LinuxUser,
): ProbeResult {
  const info = getParentNode(root, path);
  if (!info) return { node: null, error: 'missing' };
  return access(info.parent, user, 'write') ? { node: info.parent, error: null } : { node: info.parent, error: 'denied' };
}

/** 删除文件时的 sticky bit 判定（/tmp 里只能删自己的） */
export function canRemoveFrom(parent: FsNode, node: FsNode, user: LinuxUser): boolean {
  if (user.uid === 0) return true;
  if (!isStickyProtected(parent)) return true;
  return node.owner === user.name;
}

// ─── Path resolution ─────────────────────────────────────────

export function resolvePath(cwd: string, target: string, home: string): string {
  // Always expand ~ in cwd
  let realCwd = cwd;
  if (realCwd === '~') realCwd = home;
  else if (realCwd.startsWith('~/')) realCwd = home + realCwd.slice(1);

  if (!target) return normalizePath(realCwd);
  // ~ expansion in target
  if (target === '~' || target === '~/') return normalizePath(home);
  if (target.startsWith('~/')) return normalizePath(home + target.slice(1));
  // absolute
  if (target.startsWith('/')) return normalizePath(target);
  // relative
  return normalizePath(realCwd + '/' + target);
}

export function normalizePath(path: string): string {
  if (!path) return '/';
  const parts = path.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') { stack.pop(); continue; }
    stack.push(part);
  }
  return '/' + stack.join('/');
}

export function pathJoin(...parts: string[]): string {
  return normalizePath(parts.join('/'));
}

export function dirname(path: string): string {
  const n = normalizePath(path);
  const idx = n.lastIndexOf('/');
  if (idx <= 0) return '/';
  return n.slice(0, idx);
}

export function basename(path: string): string {
  const n = normalizePath(path);
  const idx = n.lastIndexOf('/');
  return n.slice(idx + 1) || '/';
}

export function pathToDisplay(path: string, home: string): string {
  if (path === home) return '~';
  if (path.startsWith(home + '/')) return '~' + path.slice(home.length);
  return path;
}

export function displayToPath(display: string, home: string): string {
  if (display === '~') return home;
  if (display.startsWith('~/')) return home + display.slice(1);
  return display;
}

// ─── Node operations ─────────────────────────────────────────

/**
 * 和 getNode 完全一样的解析过程，但把沿途经过的每一级都收集起来。
 * 有了它才能判断「路径上的每一级目录是否都允许进入」——
 * 真机上 /root 是 700，哪怕 /root/.bashrc 自己是 644，普通用户也读不到它。
 */
function resolveChain(root: FsNode, path: string, home = '/home/student'): FsNode[] | null {
  let p = path;
  if (p === '~' || p === '~/') p = home;
  else if (p.startsWith('~/')) p = home + p.slice(1);
  const n = normalizePath(p);
  const chain: FsNode[] = [root];
  if (n === '/') return chain;
  const parts = n.split('/').filter(Boolean);
  let current = root;
  for (let i = 0; i < parts.length; i += 1) {
    if (current.type !== 'dir' || !current.children) return null;
    const child = current.children.get(parts[i]);
    if (!child) return null;
    if (child.type === 'symlink' && child.target) {
      const baseDir = '/' + parts.slice(0, i).join('/');
      const targetPath = child.target.startsWith('/')
        ? child.target
        : normalizePath(baseDir + '/' + child.target);
      const target = getNode(root, targetPath, home);
      if (!target) return null;
      current = target;
    } else {
      current = child;
    }
    chain.push(current);
  }
  return chain;
}

/** 路径上的每一级目录都必须能「进入」（x 位）；最后一级由调用方自己判定 */
function chainTraversable(chain: FsNode[], user: LinuxUser): boolean {
  if (user.uid === 0) return true;
  for (let i = 0; i < chain.length - 1; i += 1) {
    if (chain[i].type !== 'dir') return false;
    if (!access(chain[i], user, 'exec')) return false;
  }
  return true;
}

export function getNode(root: FsNode, path: string, home = '/home/student'): FsNode | null {
  const chain = resolveChain(root, path, home);
  return chain ? chain[chain.length - 1] : null;
}

export function getParentNode(root: FsNode, path: string): { parent: FsNode; name: string } | null {
  const dir = dirname(path);
  const name = basename(path);
  const parent = getNode(root, dir);
  if (!parent || parent.type !== 'dir') return null;
  return { parent, name };
}

export function setNode(root: FsNode, path: string, node: FsNode): boolean {
  const info = getParentNode(root, path);
  if (!info) return false;
  if (!info.parent.children) info.parent.children = new Map();
  info.parent.children.set(info.name, node);
  return true;
}

export function deleteNode(root: FsNode, path: string): boolean {
  const info = getParentNode(root, path);
  if (!info || !info.parent.children) return false;
  return info.parent.children.delete(info.name);
}

export function makeDir(root: FsNode, path: string, owner: string, group: string, mode: number): FsNode | null {
  const info = getParentNode(root, path);
  if (!info) return null;
  if (!info.parent.children) info.parent.children = new Map();
  if (info.parent.children.has(info.name)) return info.parent.children.get(info.name)!;
  const dir: FsNode = {
    name: info.name, type: 'dir', children: new Map(),
    owner, group, mode, size: 4096, modified: new Date(),
  };
  info.parent.children.set(info.name, dir);
  return dir;
}

export function makeDirs(root: FsNode, path: string, owner: string, group: string, mode: number): FsNode | null {
  const n = normalizePath(path);
  const parts = n.split('/').filter(Boolean);
  let current = root;
  for (const part of parts) {
    if (current.type !== 'dir') return null;
    if (!current.children) current.children = new Map();
    if (!current.children.has(part)) {
      current.children.set(part, {
        name: part, type: 'dir', children: new Map(),
        owner, group, mode, size: 4096, modified: new Date(),
      });
    }
    current = current.children.get(part)!;
  }
  return current;
}

export function makeFile(root: FsNode, path: string, content: string, owner: string, group: string, mode: number): FsNode | null {
  const info = getParentNode(root, path);
  if (!info) return null;
  if (!info.parent.children) info.parent.children = new Map();
  const file: FsNode = {
    name: info.name, type: 'file', content,
    owner, group, mode, size: content.length, modified: new Date(),
  };
  info.parent.children.set(info.name, file);
  return file;
}

export function makeSymlink(root: FsNode, path: string, target: string, owner: string, group: string): FsNode | null {
  const info = getParentNode(root, path);
  if (!info) return null;
  if (!info.parent.children) info.parent.children = new Map();
  const link: FsNode = {
    name: info.name, type: 'symlink', target,
    owner, group, mode: 0o777, size: target.length, modified: new Date(),
  };
  info.parent.children.set(info.name, link);
  return link;
}

export function copyNode(node: FsNode, newName?: string): FsNode {
  const copy: FsNode = {
    name: newName || node.name,
    type: node.type,
    content: node.content,
    owner: node.owner,
    group: node.group,
    mode: node.mode,
    size: node.size,
    modified: new Date(),
    target: node.target,
  };
  if (node.children) {
    copy.children = new Map();
    for (const [k, v] of node.children) {
      copy.children.set(k, copyNode(v));
    }
  }
  if (node.payload) copy.payload = copyNode(node.payload);
  return copy;
}

// ─── Directory listing ───────────────────────────────────────

export function formatSize(bytes: number, human: boolean): string {
  if (!human) return String(bytes);
  if (bytes < 1024) return bytes + '';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'K';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + 'M';
  return (bytes / (1024 * 1024 * 1024)).toFixed(1) + 'G';
}

export interface LsEntry {
  name: string;
  type: FsNodeType;
  mode: string;
  owner: string;
  group: string;
  size: string;
  modified: string;
  isHidden: boolean;
  /** 软链接的指向，只在长格式里以 "name -> target" 的形式显示，短格式不显示 */
  arrow?: string;
}

/**
 * ls -l 的时间列。真机 GNU coreutils 的默认 locale（C/POSIX）打的是
 * "Sep 10 08:32" 这种英文月名——不能跟着浏览器语言变，否则中文环境下
 * `ls -l` 会打出「9月10日 08:32」，一眼就不像真机。
 */
export function formatLsDate(date: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n: number) => String(n).padStart(2, '0');
  // 超过半年的按真机习惯显示年份，否则显示时分
  const now = new Date();
  const old = Math.abs(now.getTime() - date.getTime()) > 180 * 24 * 3600 * 1000;
  const tail = old ? String(date.getFullYear()).padStart(5, ' ') : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${months[date.getMonth()]} ${String(date.getDate()).padStart(2, ' ')} ${tail}`;
}

export function listDir(
  node: FsNode,
  showHidden: boolean,
  longFormat: boolean,
  human: boolean,
): LsEntry[] {
  if (node.type !== 'dir' || !node.children) return [];
  const entries: LsEntry[] = [];
  const stamp = formatLsDate(node.modified);
  if (showHidden) {
    // 真机 ls -a 会把 . 和 .. 也列出来，这两个目录的含义本身就是考点
    for (const name of ['.', '..']) {
      entries.push({
        name: name + '/',
        type: 'dir',
        mode: 'd' + modeToString(node.mode),
        owner: node.owner,
        group: node.group,
        size: formatSize(node.size, human),
        modified: stamp,
        isHidden: true,
      });
    }
  }
  for (const [, child] of node.children) {
    if (!showHidden && child.name.startsWith('.')) continue;
    entries.push({
      name: child.name + (child.type === 'dir' ? '/' : ''),
      type: child.type,
      mode: (child.type === 'dir' ? 'd' : child.type === 'symlink' ? 'l' : '-') + modeToString(child.mode),
      arrow: child.type === 'symlink' && child.target ? ` -> ${child.target}` : undefined,
      owner: child.owner,
      group: child.group,
      size: formatSize(child.size, human),
      modified: formatLsDate(child.modified),
      isHidden: child.name.startsWith('.'),
    });
  }
  // sort: dirs first, then alphabetical（. 和 .. 永远排最前）
  entries.sort((a, b) => {
    const rank = (n: string) => (n === './' ? 0 : n === '../' ? 1 : 2);
    if (rank(a.name) !== rank(b.name)) return rank(a.name) - rank(b.name);
    if (a.name === './' || a.name === '../') return 0;
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entries;
}

export function formatLsLong(entries: LsEntry[]): string[] {
  return entries.map(e =>
    `${e.mode}  ${e.owner.padEnd(8)} ${e.group.padEnd(8)} ${e.size.padStart(6)} ${e.modified} ${e.name}${e.arrow || ''}`
  );
}

export function formatLsShort(entries: LsEntry[]): string {
  return entries.map(e => e.name).join('  ');
}

// ─── File search ─────────────────────────────────────────────

export function findFiles(root: FsNode, path: string, opts: {
  name?: string;
  /** 真机 -type 可选项：f 普通文件、d 目录、l 软链接（教学里三种够用） */
  type?: 'file' | 'dir' | 'symlink';
  user?: string;
  size?: string; // e.g. "+1M", "-100K"
  perm?: string;
  /** 传入执行者后，无权进入的目录会像真机一样记进 denied 并跳过 */
  asUser?: LinuxUser;
  denied?: string[];
}): string[] {
  const results: string[] = [];
  const node = getNode(root, path, opts.asUser?.home);
  if (!node) return results;

  function walk(current: FsNode, currentPath: string) {
    const matchesName = !opts.name || minimatch(current.name, opts.name);
    const matchesType = !opts.type || current.type === opts.type;
    const matchesUser = !opts.user || current.owner === opts.user;
    const matchesPerm = !opts.perm || modeToString(current.mode) === opts.perm || (current.mode & parseInt(opts.perm, 8)) !== 0;
    const matchesSize = !opts.size || checkSize(current.size, opts.size);

    if (matchesName && matchesType && matchesUser && matchesPerm && matchesSize) {
      results.push(currentPath);
    }
    if (current.type === 'dir' && current.children) {
      for (const [name, child] of current.children) {
        const childPath = currentPath === '/' ? '/' + name : currentPath + '/' + name;
        if (child.type === 'dir' && opts.asUser && !access(child, opts.asUser, 'enter')) {
          opts.denied?.push(childPath);
          continue;
        }
        walk(child, childPath);
      }
    }
  }

  walk(node, path);
  return results;
}

function minimatch(name: string, pattern: string): boolean {
  const regex = '^' + pattern.replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  return new RegExp(regex).test(name);
}

function checkSize(size: number, spec: string): boolean {
  const m = spec.match(/^([+-])(\d+)([kKmMgG]?)$/);
  if (!m) return false;
  const [, op, numStr, unit] = m;
  let num = parseInt(numStr);
  if (unit === 'k' || unit === 'K') num *= 1024;
  if (unit === 'm' || unit === 'M') num *= 1024 * 1024;
  if (unit === 'g' || unit === 'G') num *= 1024 * 1024 * 1024;
  if (op === '+') return size > num;
  return size < num;
}

// ─── grep ────────────────────────────────────────────────────

export function grepFile(
  root: FsNode,
  path: string,
  pattern: string,
  ignoreCase: boolean,
  showLineNum: boolean,
  asUser?: LinuxUser,
): string[] | null {
  const node = getNode(root, path, asUser?.home);
  if (!node || node.type !== 'file' || node.content === undefined) return null;
  if (asUser && !access(node, asUser, 'read')) return null;
  const lines = node.content.split('\n');
  const results: string[] = [];
  const flags = ignoreCase ? 'i' : '';
  const re = new RegExp(pattern, flags);
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) {
      const prefix = showLineNum ? `${i + 1}:` : '';
      results.push(prefix + lines[i]);
    }
  }
  return results;
}

export function grepRecursive(
  root: FsNode,
  path: string,
  pattern: string,
  ignoreCase: boolean,
  showLineNum: boolean,
  asUser?: LinuxUser,
  denied?: string[],
): string[] {
  const results: string[] = [];
  const node = getNode(root, path, asUser?.home);
  if (!node) return results;
  function walk(current: FsNode, currentPath: string) {
    if (current.type === 'file' && current.content !== undefined) {
      if (asUser && !access(current, asUser, 'read')) {
        denied?.push(currentPath);
        return;
      }
      const flags = ignoreCase ? 'i' : '';
      const re = new RegExp(pattern, flags);
      const lines = current.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          const prefix = showLineNum ? `${currentPath}:${i + 1}:` : `${currentPath}:`;
          results.push(prefix + lines[i]);
        }
      }
    }
    if (current.type === 'dir' && current.children) {
      for (const [name, child] of current.children) {
        if (name.startsWith('.')) continue;
        const childPath = currentPath === '/' ? '/' + name : currentPath + '/' + name;
        if (child.type === 'dir' && asUser && !access(child, asUser, 'enter')) {
          denied?.push(childPath);
          continue;
        }
        walk(child, childPath);
      }
    }
  }
  walk(node, path);
  return results;
}

// ─── Filesystem Tree Clone ───────────────────────────────────

export function cloneTree(node: FsNode): FsNode {
  const clone: FsNode = {
    name: node.name,
    type: node.type,
    content: node.content,
    owner: node.owner,
    group: node.group,
    mode: node.mode,
    size: node.size,
    modified: new Date(node.modified.getTime()),
    target: node.target,
  };
  if (node.children) {
    clone.children = new Map();
    for (const [k, v] of node.children) {
      clone.children.set(k, cloneNode(v));
    }
  }
  return clone;
}

function cloneNode(node: FsNode): FsNode {
  const c: FsNode = {
    name: node.name, type: node.type, content: node.content,
    owner: node.owner, group: node.group, mode: node.mode,
    size: node.size, modified: new Date(node.modified.getTime()), target: node.target,
  };
  if (node.children) {
    c.children = new Map();
    for (const [k, v] of node.children) c.children.set(k, cloneNode(v));
  }
  return c;
}

// ─── Build Initial Filesystem Tree ───────────────────────────

export function buildInitialTree(): FsNode {
  const R = 'root'; const S = 'student';
  const dir = (name: string, mode: number, owner: string = R, group: string = R): FsNode =>
    ({ name, type: 'dir', children: new Map(), owner, group, mode, size: 4096, modified: new Date() });
  const file = (name: string, content: string, mode: number = 0o644, owner: string = R, group: string = R): FsNode =>
    ({ name, type: 'file', content, owner, group, mode, size: content.length, modified: new Date() });
  const link = (name: string, target: string, owner: string = R, group: string = R): FsNode =>
    ({ name, type: 'symlink', target, owner, group, mode: 0o777, size: target.length, modified: new Date() });
  /** 大文件：磁盘上很大，但只给一段预览内容，避免把终端刷爆 */
  const sparse = (name: string, preview: string, bytes: number, mode: number = 0o640, owner: string = R, group: string = R): FsNode => {
    const f = file(name, preview, mode, owner, group);
    f.size = bytes;
    return f;
  };
  const MB = 1024 * 1024;

  // Helper to add children
  function add(parent: FsNode, ...children: FsNode[]) {
    if (!parent.children) parent.children = new Map();
    for (const c of children) parent.children.set(c.name, c);
    return parent;
  }

  // ── Root ──
  const root = dir('/', 0o755);

  // ── /bin ──
  const bin = dir('bin', 0o755);
  add(bin,
    file('ls', '#!/bin/sh\n# ls command'), file('cat', '#!/bin/sh\n# cat command'),
    file('cp', '#!/bin/sh\n# cp command'), file('mv', '#!/bin/sh\n# mv command'),
    file('rm', '#!/bin/sh\n# rm command'), file('mkdir', '#!/bin/sh\n# mkdir command'),
    file('chmod', '#!/bin/sh\n# chmod command'), file('chown', '#!/bin/sh\n# chown command'),
    file('ln', '#!/bin/sh\n# ln command'), file('ps', '#!/bin/sh\n# ps command'),
    file('grep', '#!/bin/sh\n# grep command'), file('find', '#!/bin/sh\n# find command'),
    file('head', '#!/bin/sh\n# head command'), file('tail', '#!/bin/sh\n# tail command'),
    file('echo', '#!/bin/sh\n# echo command'), file('touch', '#!/bin/sh\n# touch command'),
    file('tar', '#!/bin/sh\n# tar command'), file('df', '#!/bin/sh\n# df command'),
    file('mount', '#!/bin/sh\n# mount command'), file('umount', '#!/bin/sh\n# umount command'),
    file('su', '#!/bin/sh\n# su command'), file('sudo', '#!/bin/sh\n# sudo command'),
    file('bash', '#!/bin/sh\n# bash shell'), file('sh', '#!/bin/sh\n# sh shell'),
  );

  // ── /sbin ──
  const sbin = dir('sbin', 0o755);
  add(sbin,
    file('systemctl', '#!/bin/sh\n# systemctl'), file('reboot', '#!/bin/sh\n# reboot'),
    file('poweroff', '#!/bin/sh\n# poweroff'), file('shutdown', '#!/bin/sh\n# shutdown'),
    file('fdisk', '#!/bin/sh\n# fdisk'), file('sysctl', '#!/bin/sh\n# sysctl'),
    file('ifconfig', '#!/bin/sh\n# ifconfig'), file('ip', '#!/bin/sh\n# ip'),
  );

  // ── /boot ──
  const boot = dir('boot', 0o755);
  const grub = dir('grub', 0o755);
  add(grub, file('grub.cfg', '# GRUB configuration\nset default=0\nset timeout=5'));
  add(boot,
    file('vmlinuz-5.15.0-generic', '[kernel binary]', 0o644),
    file('initrd.img-5.15.0-generic', '[initramfs image]', 0o644),
    grub,
  );

  // ── /dev ──
  const dev = dir('dev', 0o755);
  add(dev,
    file('null', '', 0o666), file('zero', '', 0o666), file('random', '', 0o666),
    file('sda', '[block device: 50GB disk]', 0o660),
    file('sda1', '[block device: 50GB partition → /]', 0o660),
    file('sda2', '[block device: 2GB swap partition]', 0o660),
    file('sdb', '[block device: 100GB disk]', 0o660),
    file('sdb1', '[block device: 100GB partition → /data]', 0o660),
    file('sdc', '[block device: USB drive 16GB]', 0o660),
    file('sdc1', '[block device: USB drive 16GB partition]', 0o660),
    file('sdd', '[block device: 200GB business data disk]', 0o660),
    file('sdd1', '[block device: 200GB partition → /srv in the outage labs]', 0o660),
    file('sde', '[block device: 500GB spare SSD]', 0o660),
    file('sde1', '[block device: 500GB spare SSD partition]', 0o660),
    file('tty0', '[terminal device]', 0o620),
    file('console', '[console device]', 0o620),
  );

  // ── /etc ──
  const etc = dir('etc', 0o755);
  const ssh = dir('ssh', 0o755);
  add(ssh,
    file('sshd_config', '# OpenSSH Server Configuration\nPort 22\nPermitRootLogin prohibit-password\nPasswordAuthentication yes'),
    file('ssh_config', '# OpenSSH Client Configuration\nHost *\n  ForwardAgent no'),
  );
  const nginxConf = dir('nginx', 0o755);
  const sitesAvailable = dir('sites-available', 0o755);
  add(sitesAvailable, file('default', '# default virtual host\nserver {\n  listen 80 default_server;\n  root /var/www/html;\n}'));
  const sitesEnabled = dir('sites-enabled', 0o755);
  add(sitesEnabled, link('default', '/etc/nginx/sites-available/default'));
  add(nginxConf,
    file('nginx.conf', 'user www-data;\nworker_processes auto;\nevents { worker_connections 1024; }\nhttp {\n  include /etc/nginx/mime.types;\n  server {\n    listen 80;\n    server_name localhost;\n    root /var/www/html;\n  }\n}', 0o644, R, R),
    file('mime.types', 'types {\n  text/html html htm;\n  text/css css;\n  application/javascript js;\n}'),
    sitesAvailable, sitesEnabled,
  );
  const cronDir = dir('cron.d', 0o755);
  add(cronDir, file('sysstat', '*/5 * * * * root /usr/lib/sysstat/sa1 1 1'));
  add(etc,
    file('hostname', 'ops-lab-linux'),
    file('hosts', '127.0.0.1\tlocalhost\n127.0.1.1\tops-lab-linux\n::1\tlocalhost ip6-localhost ip6-loopback'),
    file('passwd', 'root:x:0:0:root:/root:/bin/bash\nstudent:x:1000:1000:Student:/home/student:/bin/bash\nwww-data:x:33:33:www-data:/var/www:/usr/sbin/nologin'),
    file('shadow', 'root:$6$rounds=656000$...:19000:0:99999:7:::\nstudent:$6$rounds=656000$...:19000:0:99999:7:::', 0o640),
    file('group', 'root:x:0:\nsudo:x:27:student\nwww-data:x:33:\nstudent:x:1000:student\ndevelopers:x:1500:student'),
    file('fstab', '# /etc/fstab: static file system information\n/dev/sda1\t/\text4\tdefaults\t0\t1\n/dev/sdb1\t/data\text4\tdefaults\t0\t2\ntmpfs\t/tmp\ttmpfs\tdefaults\t0\t0'),
    file('sudoers', '# /etc/sudoers\nroot\tALL=(ALL:ALL) ALL\nstudent\tALL=(ALL:ALL) ALL', 0o440),
    file('os-release', 'PRETTY_NAME="Ubuntu 22.04.3 LTS"\nNAME="Ubuntu"\nVERSION_ID="22.04"\nID=ubuntu\nVERSION_CODENAME=jammy'),
    file('resolv.conf', 'nameserver 8.8.8.8\nnameserver 8.8.4.4\nsearch ops-lab.local'),
    file('profile', '# /etc/profile: system-wide .profile\nexport PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\numask 022'),
    file('environment', 'PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"'),
    file('crontab', '# /etc/crontab\nSHELL=/bin/sh\nPATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin\n\n# m h dom mon dow user\tcommand\n25 6\t* * *\troot\ttest -x /usr/sbin/anacron || ( cd / && run-parts --report /etc/cron.daily )'),
    file('issue', 'Ubuntu 22.04.3 LTS \\n \\l\n\nOps Lab Training Environment'),
    file('motd', 'Welcome to Ops Lab!\nThis is a training environment for Linux system administration.\nType "help" for available commands.'),
    ssh, nginxConf, cronDir,
  );

  // ── /home ──
  const home = dir('home', 0o755);
  const studentDir = dir('student', 0o755, S, S);
  const documents = dir('documents', 0o755, S, S);
  add(documents,
    file('notes.txt', 'Ops Onboarding Notes\n\n1. Filesystem: everything is a file\n2. Permissions: chmod / chown\n3. Processes: ps / top / systemctl\n4. Networking: ip / ss / netstat\n5. Log analysis: /var/log/\n6. Shell scripting: bash\n7. User management: useradd / usermod\n8. Disk management: df / du / fdisk\n\nProgress: in progress...', 0o644, S, S),
    file('hello.txt', 'Hello, Linux!\nWelcome to the ops training lab.\nThis file is owned by student.', 0o644, S, S),
  );
  const projects = dir('projects', 0o755, S, S);
  const app = dir('app', 0o755, S, S);
  add(app,
    file('main.py', '#!/usr/bin/env python3\n"""Ops Lab Application"""\n\nimport os\nimport sys\n\ndef main():\n    print("Hello from Ops Lab!")\n    return 0\n\nif __name__ == "__main__":\n    sys.exit(main())', 0o755, S, S),
    file('config.ini', '[server]\nhost = 0.0.0.0\nport = 8080\ndebug = false\n\n[database]\ndbname = opsdb\nuser = dbadmin\npassword = s3cret', 0o644, S, S),
    file('README.md', '# Ops Lab Application\n\nA training application for ops engineers.\n\n## Usage\n\n```bash\npython3 main.py\n```', 0o644, S, S),
  );
  add(projects, app);
  const downloads = dir('downloads', 0o755, S, S);
  add(downloads,
    // 故意不给执行位：第 7 关要用 chmod +x 真的把它加上去
    file('game.sh', '#!/bin/bash\necho "This is an executable script!"\necho "Current date: $(date)"\necho "User: $(whoami)"', 0o644, S, S),
    file('archive.tar.gz', '[binary: tar.gz archive data]', 0o644, S, S),
  );
  const desktop = dir('desktop', 0o755, S, S);
  add(desktop, file('todo.txt', '# TODO List\n\n- [ ] Learn the basic Linux commands\n- [ ] Practice file permissions\n- [ ] Get comfortable with systemctl\n- [ ] Learn shell scripting\n- [ ] Understand basic networking\n- [ ] Clear every challenge level', 0o644, S, S));

  add(studentDir, documents, projects, downloads, desktop,
    file('.bashrc', '# ~/.bashrc: executed by bash for non-login shells.\n\n# If not running interactively, don\'t do anything\ncase $- in\n    *i*) ;;\n      *) return;;\nesac\n\n# History settings\nHISTSIZE=1000\nHISTFILESIZE=2000\nHISTCONTROL=ignoreboth\n\n# Shell options\nshopt -s histappend\nshopt -s checkwinsize\n\n# Prompt\nPS1=\'\\[\\e[0;36m\\]\\u@\\h:\\w\\$\\[\\e[0m\\] \'\n\n# Aliases\nalias ll=\'ls -alF\'\nalias la=\'ls -A\'\nalias l=\'ls -CF\'\nalias grep=\'grep --color=auto\'\n\n# Custom variables\nexport EDITOR=vim\nexport VISUAL=vim', 0o644, S, S),
    file('.bash_profile', '# ~/.bash_profile\n\n# Source .bashrc if it exists\nif [ -f "$HOME/.bashrc" ]; then\n    . "$HOME/.bashrc"\nfi\n\n# User specific environment\nPATH="$HOME/.local/bin:$PATH"\nexport PATH', 0o644, S, S),
    file('.profile', '# ~/.profile: executed by the command interpreter for login shells.\n\n# if running bash\nif [ -n "$BASH_VERSION" ]; then\n    if [ -f "$HOME/.bashrc" ]; then\n        . "$HOME/.bashrc"\n    fi\nfi\n\n# set PATH\nif [ -d "$HOME/bin" ] ; then\n    PATH="$HOME/bin:$PATH"\nfi', 0o644, S, S),
    file('.bash_logout', '# ~/.bash_logout: executed when a login shell exits.\n\n# Clear the terminal on logout\nclear', 0o644, S, S),
    file('.gitconfig', '[user]\n\tname = Student\n\temail = student@ops-lab.local\n[core]\n\teditor = vim\n[color]\n\tui = auto\n[alias]\n\tst = status\n\tco = checkout\n\tbr = branch\n\tci = commit', 0o644, S, S),
  );
  add(home, studentDir);

  // ── /root ──
  const rootHome = dir('root', 0o700);
  add(rootHome,
    file('.bashrc', '# ~/.bashrc for root\n\n# Prompt with red indicator\nPS1=\'\\[\\e[0;31m\\]\\u@\\h:\\w#\\[\\e[0m\\] \'\n\n# Aliases\nalias ll=\'ls -alF\'\nalias la=\'ls -A\'\n\n# Safety\nalias rm=\'rm -i\'\nalias cp=\'cp -i\'\nalias mv=\'mv -i\'', 0o644),
    file('.bash_profile', '# ~/.bash_profile for root\nif [ -f "$HOME/.bashrc" ]; then\n    . "$HOME/.bashrc"\nfi\nexport PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"', 0o644),
    file('.profile', '# ~/.profile for root\nif [ -f "$HOME/.bashrc" ]; then\n    . "$HOME/.bashrc"\nfi', 0o644),
  );

  // ── /lib ──
  const lib = dir('lib', 0o755);
  const modules = dir('modules', 0o755);
  const kernelModules = dir('5.15.0-generic', 0o755);
  add(kernelModules, file('kernel/net/netfilter.ko', '[kernel module]', 0o644));
  add(modules, kernelModules);
  add(lib,
    file('libc.so.6', '[GNU C Library]', 0o755),
    file('libpthread.so.0', '[POSIX Threads Library]', 0o755),
    file('libdl.so.2', '[Dynamic Linking Library]', 0o755),
    modules,
  );

  // ── /media, /mnt, /opt ──
  const media = dir('media', 0o755);
  const mnt = dir('mnt', 0o755);
  const usb = dir('usb', 0o755);
  add(mnt, usb);
  const opt = dir('opt', 0o755);

  // ── /proc ──
  const proc = dir('proc', 0o555);
  add(proc,
    file('cpuinfo', 'processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Xeon(R) CPU E5-2686 v4 @ 2.30GHz\ncpu MHz\t\t: 2300.068\ncache size\t: 46080 KB\ncpu cores\t: 4\nbogomips\t: 4600.13\n\nprocessor\t: 1\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Xeon(R) CPU E5-2686 v4 @ 2.30GHz\ncpu MHz\t\t: 2300.068', 0o444),
    file('meminfo', 'MemTotal:        8167880 kB\nMemFree:         2152740 kB\nMemAvailable:    5346820 kB\nBuffers:          204800 kB\nCached:          2580480 kB\nSwapTotal:       2097148 kB\nSwapFree:        2097148 kB', 0o444),
    file('version', 'Linux version 5.15.0-generic (buildd@lcy01-amd64-020) (gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0, GNU ld (GNU Binutils for Ubuntu) 2.38) #62-Ubuntu SMP'),
    file('uptime', '123456.78 234567.89', 0o444),
    file('loadavg', '0.15 0.25 0.30 2/186 3456', 0o444),
    file('mounts', 'rootfs / rootfs rw 0 0\n/dev/sda1 / ext4 rw,relatime,errors=remount-ro 0 0\n/dev/sdb1 /data ext4 rw,relatime 0 0\ntmpfs /dev/shm tmpfs rw,nosuid,nodev 0 0\nproc /proc proc rw,nosuid,nodev,noexec,relatime 0 0', 0o444),
    file('swaps', 'Filename\t\t\t\tType\t\tSize\tUsed\tPriority\n/dev/sda2                               partition\t2097148\t0\t-2', 0o444),
    file('filesystems', 'nodev\tsysfs\nnodev\ttmpfs\nnodev\tbdev\nnodev\tproc\nnodev\tcgroup\n\text3\n\text4\n\txfs', 0o444),
  );

  // ── /run ──
  const run = dir('run', 0o755);
  add(run, file('sshd.pid', '1234', 0o644));

  // ── /sys ──
  const sys = dir('sys', 0o555);
  const sysClass = dir('class', 0o555);
  const sysBlock = dir('block', 0o555);
  const sysDevices = dir('devices', 0o555);
  add(sys, sysClass, sysBlock, sysDevices);

  // ── /tmp ──
  const tmp = dir('tmp', 0o1777); // sticky bit
  tmp.owner = 'root'; tmp.group = 'root';

  // ── /usr ──
  const usr = dir('usr', 0o755);
  const usrBin = dir('bin', 0o755);
  const usrSbin = dir('sbin', 0o755);
  const usrLib = dir('lib', 0o755);
  const usrLocal = dir('local', 0o755);
  const usrShare = dir('share', 0o755);
  const man = dir('man', 0o755);
  add(usrShare, man);
  const usrInclude = dir('include', 0o755);
  // /usr/local/bin：管理员自己写的巡检脚本都住这儿 —— 定时任务行里调用的就是这些绝对路径。
  // 有了这几个真文件，「cron 里为什么必须写绝对路径」「cat 一下看看这任务到底干啥」才教得下去。
  const usrLocalBin = dir('bin', 0o755);
  add(usrLocalBin,
    file('check-disk.sh', '#!/bin/sh\n# /usr/local/bin/check-disk.sh - warn when a filesystem passes 85%\n'
      + 'set -eu\n'
      + 'df -h\n'
      + 'echo "check-disk: reported filesystem usage"\n', 0o755),
    file('daily-check.sh', '#!/bin/sh\n# /usr/local/bin/daily-check.sh - morning sweep, runs at 09:00 on workdays\n'
      + 'set -eu\n'
      + 'df -h / && echo "daily-check: done"\n', 0o755),
    file('backup.sh', '#!/bin/sh\n# /usr/local/bin/backup.sh - weekly backup of the payment directory\n'
      + 'set -eu\n'
      + 'mkdir -p /var/backups\n'
      + 'echo "backup: /srv/payment -> /var/backups/payment-$(date +%F).tar.gz"\n', 0o755),
    file('health-check.sh', '#!/bin/sh\n# /usr/local/bin/health-check.sh - curl the local health endpoint every 10 minutes\n'
      + 'set -eu\n'
      + 'ss -lnt | grep -q ":80 " && echo "health-check: web port is listening"\n', 0o755),
    file('disk-check.sh', '#!/bin/sh\n# /usr/local/bin/disk-check.sh - du on the data directory\n'
      + 'set -eu\n'
      + 'du -sh /data 2>/dev/null || true\n', 0o755),
    file('alert-check.sh', '#!/bin/sh\n# /usr/local/bin/alert-check.sh - scan logs for new errors\n'
      + 'set -eu\n'
      + 'grep -c ERROR /var/log/app.log 2>/dev/null || echo "alert-check: no app.log yet"\n', 0o755),
    file('login-audit.sh', '#!/bin/sh\n# /usr/local/bin/login-audit.sh - count failed logins from the auth log\n'
      + 'set -eu\n'
      + 'grep -c Failed /var/log/auth.log 2>/dev/null || echo "login-audit: no auth.log yet"\n', 0o755),
    file('migration-verify.sh', '#!/bin/sh\n# /usr/local/bin/migration-verify.sh - confirm the new disk is mounted with data on it\n'
      + 'set -eu\n'
      + 'mountpoint -q /data && echo "migration-verify: /data is mounted"\n', 0o755),
  );
  // /usr/sbin：root 的运维脚本（root 的计划表每天 3 点调的那个）
  const usrSbinExtra = file('check-updates.sh', '#!/bin/sh\n# /usr/sbin/check-updates.sh - root job: list pending package updates\n'
    + 'set -eu\n'
    + 'echo "check-updates: no pending updates"\n', 0o755);
  add(usrSbin, usrSbinExtra);
  // /usr/lib/systemd/system：软件包自带的 unit 都住这儿（第 53 关要逐段读它）。
  // 文件正文不带路径注释 —— `systemctl cat` 打出来的那行 `# /usr/lib/...` 是命令自己加的
  const systemdDir = dir('systemd', 0o755);
  const systemdSystem = dir('system', 0o755);
  add(systemdSystem,
    file('check-disk.service',
      '[Unit]\nDescription=Disk usage check\nAfter=local-fs.target\n\n'
      + '[Service]\nType=oneshot\nUser=root\nWorkingDirectory=/usr/local\nExecStart=/usr/local/bin/check-disk.sh\nStandardOutput=journal\n'
      + '# NOTE: a oneshot unit runs once and exits, so Restart= does not apply here\n'
      + '#       (Restart= belongs to long-running services, e.g. Type=simple)\n\n'
      + '[Install]\nWantedBy=multi-user.target'),
  );
  add(systemdDir, systemdSystem);
  add(usrLib, systemdDir);
  add(usrLocal, usrLocalBin);
  add(usr, usrBin, usrSbin, usrLib, usrLocal, usrShare, usrInclude);

  // ── /var ──
  const varDir = dir('var', 0o755);
  const varLog = dir('log', 0o755);
  const nginxLog = dir('nginx', 0o755);
  add(nginxLog,
    file('access.log', '192.168.1.100 - - [10/Sep/2026:08:12:33 +0000] "GET / HTTP/1.1" 200 612\n192.168.1.100 - - [10/Sep/2026:08:12:34 +0000] "GET /style.css HTTP/1.1" 200 1234\n192.168.1.101 - - [10/Sep/2026:08:13:01 +0000] "GET /api/status HTTP/1.1" 200 45\n10.0.0.5 - - [10/Sep/2026:08:14:22 +0000] "POST /login HTTP/1.1" 401 154\n10.0.0.5 - - [10/Sep/2026:08:14:25 +0000] "POST /login HTTP/1.1" 200 892'),
    file('error.log', '2026/09/10 08:10:15 [error] 1234#0: *1 connect() failed (111: Connection refused)\n2026/09/10 08:11:22 [warn] 1234#0: *5 upstream server temporarily disabled\n2026/09/10 08:12:01 [error] 1234#0: *8 open() "/var/www/html/missing" failed (2: No such file)\n2026/09/10 08:13:45 [info] 1234#0: graceful shutdown'),
  );
  add(varLog,
    file('syslog', 'Sep 10 08:00:01 ops-lab CRON[1234]: (root) CMD (test -x /usr/sbin/anacron)\nSep 10 08:01:15 ops-lab systemd[1]: Starting Daily apt activities...\nSep 10 08:01:30 ops-lab systemd[1]: Started Daily apt activities.\nSep 10 08:05:00 ops-lab sshd[2345]: Accepted publickey for student from 192.168.1.100\nSep 10 08:10:15 ops-lab kernel: [12345.678] eth0: link up, speed 1000 Mb/s'),
    file('auth.log', 'Sep 10 08:05:00 ops-lab sshd[2345]: Accepted publickey for student from 192.168.1.100 port 52340 ssh2\nSep 10 08:12:33 ops-lab sudo: student : TTY=pts/0 ; PWD=/home/student ; USER=root ; COMMAND=/bin/systemctl status nginx\nSep 10 08:15:01 ops-lab CRON[3456]: pam_unix(cron:session): session opened for user root\nSep 10 08:16:40 ops-lab sshd[3457]: Failed password for invalid user admin from 203.0.113.7 port 40122 ssh2\nSep 10 08:16:42 ops-lab sshd[3457]: Failed password for root from 203.0.113.7 port 40124 ssh2\nSep 10 08:16:44 ops-lab sshd[3457]: Failed password for root from 203.0.113.7 port 40126 ssh2\nSep 10 08:16:44 ops-lab sshd[3457]: Failed password for root from 203.0.113.7 port 40126 ssh2'),
    file('kern.log', 'Sep 10 08:00:00 ops-lab kernel: [12345.000] Linux version 5.15.0-generic\nSep 10 08:00:01 ops-lab kernel: [12345.123] Command line: BOOT_IMAGE=/boot/vmlinuz-5.15.0-generic\nSep 10 08:00:02 ops-lab kernel: [12346.456] Memory: 8167880k/9437184k available\nSep 10 08:10:15 ops-lab kernel: [13456.789] eth0: link up, speed 1000 Mb/s'),
    file('dpkg.log', '2026-09-01 10:00:15 install nginx:amd64 <none> 1.18.0-6ubuntu14.5\n2026-09-01 10:00:16 status half-installed nginx:amd64 1.18.0-6ubuntu14.5\n2026-09-01 10:00:17 status installed nginx:amd64 1.18.0-6ubuntu14.5\n2026-09-05 14:30:22 upgrade openssh-server:amd64 1:8.9p1-3 1:8.9p1-3ubuntu0.3'),
    file('dmesg', '[    0.000000] Linux version 5.15.0-generic\n[    0.123456] Command line: BOOT_IMAGE=/boot/vmlinuz-5.15.0-generic\n[    1.234567] Memory: 8167880k available\n[    2.345678] CPU: Intel(R) Xeon(R) CPU E5-2686 v4 @ 2.30GHz\n[    5.678901] eth0: link up, speed 1000 Mb/s', 0o640),
    nginxLog,
  );
  const varRun = dir('run', 0o755);
  add(varRun, file('sshd.pid', '1234', 0o644));
  const varTmp = dir('tmp', 0o1777);
  const varCache = dir('cache', 0o755);
  const varLib = dir('lib', 0o755);
  const journalDir = dir('journal', 0o755, 'root', 'systemd-journal');
  add(journalDir,
    sparse('system.journal', '[systemd journal binary log]\n-- Logs begin at Wed 2026-08-05 08:00:01 UTC --\nSep 10 08:10:15 ops-lab kernel: eth0: link up\n[binary content omitted...]', 1200 * MB, 0o640, 'root', 'systemd-journal'),
  );
  add(varLog, journalDir);
  // ── /var/spool/cron/crontabs：用户计划表真的落在磁盘上（crontab -l/-e/-r 都读写这两个文件） ──
  // 目录 1730 = sticky + 属主 root 全权，其它人连「这台机器上有哪些用户的计划表」都列不出来
  //（真机上 /var/spool/cron/crontabs 就是 1730 root:crontab，crontab 命令本身是 setgid 才能进去）
  const varSpool = dir('spool', 0o755);
  const varSpoolCron = dir('cron', 0o755);
  const crontabsDir = dir('crontabs', 0o1730);
  add(crontabsDir,
    // 第 14 关「查看定时任务」的参考结果就是这一行 —— 升级成真状态机以后判定照样成立
    file('student', '*/5 * * * * /usr/local/bin/check-disk.sh', 0o600, S, S),
    file('root', '0 3 * * * /usr/sbin/check-updates.sh', 0o600),
  );
  add(varSpoolCron, crontabsDir);
  add(varSpool, varSpoolCron);
  add(varDir, varLog, varRun, varTmp, varCache, varLib, varSpool);

  // ── /data (mount point for /dev/sdb1) ──
  const data = dir('data', 0o755);
  const dataBackups = dir('backups', 0o755, 'root', 'root');
  add(dataBackups,
    file('backup_2026-09-01.tar.gz', '[tar.gz archive: 1.2GB]', 0o640, 'root', 'root'),
    file('backup_2026-09-05.tar.gz', '[tar.gz archive: 1.3GB]', 0o640, 'root', 'root'),
    file('backup_2026-09-09.tar.gz', '[tar.gz archive: 1.4GB]', 0o640, 'root', 'root'),
  );
  const dataUploads = dir('uploads', 0o755, 'www-data', 'www-data');
  add(dataUploads,
    file('user_avatar_001.jpg', '[JPEG image: 128KB]', 0o644, 'www-data', 'www-data'),
    file('user_avatar_002.jpg', '[JPEG image: 96KB]', 0o644, 'www-data', 'www-data'),
    file('document_scan.pdf', '[PDF document: 2.4MB]', 0o644, 'www-data', 'www-data'),
  );
  add(data,
    sparse('database.db', '[SQLite database: 2.1GB -- business data, do not touch]', 2100 * MB, 0o640, 'www-data', 'www-data'),
    sparse('big.log', '[1.8GB application log -- the culprit behind the disk alert]\nSep 10 08:12:01 ops-lab app[2233]: request id=88213 handled in 42ms\nSep 10 08:12:02 ops-lab app[2233]: request id=88214 handled in 39ms\n[12 million more lines omitted...]', 1800 * MB),
    dataBackups, dataUploads,
  );

  // ── Assemble root ──
  add(root, bin, sbin, boot, dev, etc, home, rootHome, lib, media, mnt, opt, proc, run, sys, tmp, usr, varDir, data);

  return root;
}

// ─── USB Device Simulation ───────────────────────────────────

export function buildUsbTree(): FsNode {
  const dir = (name: string, mode: number): FsNode =>
    ({ name, type: 'dir', children: new Map(), owner: 'root', group: 'root', mode, size: 4096, modified: new Date() });
  const file = (name: string, content: string, mode: number = 0o644): FsNode =>
    ({ name, type: 'file', content, owner: 'root', group: 'root', mode, size: content.length, modified: new Date() });
  function add(parent: FsNode, ...children: FsNode[]) {
    if (!parent.children) parent.children = new Map();
    for (const c of children) parent.children.set(c.name, c);
    return parent;
  }

  const root = dir('/', 0o755);
  add(root,
    file('photo.jpg', '[JPEG image: 3.2MB - vacation photo]', 0o644),
    file('photo2.png', '[PNG image: 1.8MB - screenshot]', 0o644),
    file('backup.zip', '[ZIP archive: 45MB - project backup]', 0o644),
    file('readme.txt', 'USB Drive\nSanDisk Ultra 16GB\nFAT32 filesystem\n\nContents:\n- photo.jpg (vacation photos)\n- backup.zip (project backup)', 0o644),
  );
  return root;
}

// ─── Process simulation ──────────────────────────────────────

export interface ProcessInfo {
  pid: number;
  user: string;
  cpu: string;
  mem: string;
  vsz: string;
  rss: string;
  tty: string;
  stat: string;
  start: string;
  time: string;
  command: string;
}

export function getProcessList(services: Record<string, string>): ProcessInfo[] {
  const procs: ProcessInfo[] = [
    { pid: 1, user: 'root', cpu: '0.0', mem: '0.4', vsz: '169492', rss: '9520', tty: '?', stat: 'Ss', start: '08:00', time: '0:02', command: '/sbin/init' },
    { pid: 2, user: 'root', cpu: '0.0', mem: '0.0', vsz: '0', rss: '0', tty: '?', stat: 'S', start: '08:00', time: '0:00', command: '[kthreadd]' },
    { pid: 456, user: 'root', cpu: '0.0', mem: '0.1', vsz: '72304', rss: '3040', tty: '?', stat: 'Ss', start: '08:00', time: '0:00', command: '/usr/sbin/cron -f' },
    { pid: 567, user: 'root', cpu: '0.0', mem: '0.2', vsz: '102400', rss: '5120', tty: '?', stat: 'Ss', start: '08:00', time: '0:01', command: '/usr/sbin/sshd -D' },
    { pid: 789, user: 'student', cpu: '0.1', mem: '0.5', vsz: '21504', rss: '4096', tty: 'pts/0', stat: 'Ss', start: '08:05', time: '0:00', command: '-bash' },
  ];
  if (services['nginx'] === 'Running') {
    procs.push(
      { pid: 1001, user: 'root', cpu: '0.0', mem: '0.3', vsz: '128000', rss: '6144', tty: '?', stat: 'Ss', start: '08:10', time: '0:00', command: 'nginx: master process /usr/sbin/nginx' },
      { pid: 1002, user: 'www-data', cpu: '0.0', mem: '0.2', vsz: '132000', rss: '4096', tty: '?', stat: 'S', start: '08:10', time: '0:00', command: 'nginx: worker process' },
      { pid: 1003, user: 'www-data', cpu: '0.0', mem: '0.2', vsz: '132000', rss: '4096', tty: '?', stat: 'S', start: '08:10', time: '0:00', command: 'nginx: worker process' },
    );
  }
  if (services['sshd'] === 'Running') {
    // sshd already in base list
  }
  return procs;
}

export function formatProcessTable(procs: ProcessInfo[]): string {
  const header = 'USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND';
  const lines = procs.map(p =>
    `${p.user.padEnd(10)} ${String(p.pid).padStart(5)} ${p.cpu.padStart(4)} ${p.mem.padStart(4)} ${p.vsz.padStart(7)} ${p.rss.padStart(5)} ${p.tty.padEnd(8)} ${p.stat.padEnd(4)} ${p.start} ${p.time.padStart(5)} ${p.command}`
  );
  return [header, ...lines].join('\n');
}

// ─── Top simulation ──────────────────────────────────────────

export function formatTopOutput(procs: ProcessInfo[], services: Record<string, string>, fullCommand: boolean): string {
  const now = new Date();
  const timeStr = now.toTimeString().slice(0, 8);
  const running = procs.filter(p => p.stat.includes('R')).length;
  const sleeping = procs.length - running;

  const header = `top - ${timeStr} up 34 days,  2:15,  1 user,  load average: 0.15, 0.25, 0.30
Tasks: ${procs.length} total,   ${running} running, ${sleeping} sleeping,   0 stopped,   0 zombie
%Cpu(s):  2.3 us,  1.1 sy,  0.0 ni, 96.3 id,  0.2 wa,  0.0 hi,  0.1 si,  0.0 st
MiB Mem :   7976.4 total,   2101.5 free,   3045.2 used,   2829.7 buff/cache
MiB Swap:   2048.0 total,   2048.0 free,      0.0 used.   4635.1 avail Mem

    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND`;

  const lines = procs.slice(0, 10).map(p => {
    const cmd = fullCommand ? p.command : p.command.split('/').pop() || p.command;
    return `${String(p.pid).padStart(7)} ${p.user.padEnd(9)} 20   0 ${p.vsz.padStart(7)}${p.rss.padStart(7)}${String(3040).padStart(6)} ${p.stat.charAt(0)}  ${p.cpu.padStart(4)}  ${p.mem.padStart(4)}  ${p.time.padStart(7)} ${cmd}`;
  });

  return [header, ...lines].join('\n');
}

// ─── /proc dynamic content ───────────────────────────────────

export function getProcContent(procPath: string): string | null {
  const cpuinfo = `processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Xeon(R) CPU E5-2686 v4 @ 2.30GHz\ncpu MHz\t\t: 2300.068\ncache size\t: 46080 KB\ncpu cores\t: 4\nbogomips\t: 4600.13\n\nprocessor\t: 1\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Xeon(R) CPU E5-2686 v4 @ 2.30GHz\ncpu MHz\t\t: 2300.068`;
  const meminfo = `MemTotal:        8167880 kB\nMemFree:         2152740 kB\nMemAvailable:    5346820 kB\nBuffers:          204800 kB\nCached:          2580480 kB\nSwapTotal:       2097148 kB\nSwapFree:        2097148 kB`;
  const version = 'Linux version 5.15.0-generic (buildd@lcy01-amd64-020) (gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0)';
  const uptime = `${(Date.now() / 1000 - 86400 * 34).toFixed(2)} ${(Date.now() / 1000).toFixed(2)}`;
  const loadavg = '0.15 0.25 0.30 2/186 3456';

  const map: Record<string, string> = {
    '/proc/cpuinfo': cpuinfo,
    '/proc/meminfo': meminfo,
    '/proc/version': version,
    '/proc/uptime': uptime,
    '/proc/loadavg': loadavg,
  };
  return map[procPath] ?? null;
}
