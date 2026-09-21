/**
 * 平台常量 —— 全项目唯一的平台判断入口。
 *
 * 各模块一律用下面这几个常量门控，不直接写 process.platform 字符串 ——
 * 改判定时只动这一个文件。
 *
 * 各平台的功能边界见 README「平台支持」矩阵：Linux 全功能；
 * macOS / Windows 目前是核心面板（订阅 / 节点 / 规则 / 每节点端口 /
 * 进程选择器 / 内核下载启停 / 终端代理），TUN、系统代理接管、托盘、
 * 开机自启这些深度集成只在 Linux 上可用，别处由常量门控住并给出替代方案。
 */
export const PLATFORM = process.platform

export const IS_LINUX = PLATFORM === 'linux'
export const IS_MAC = PLATFORM === 'darwin'
export const IS_WIN = PLATFORM === 'win32'

/** 给 UI / doctor 报告用的友好名 */
export const PLATFORM_LABEL =
  { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[PLATFORM] || PLATFORM

// ------------------------------------------------------- 由平台派生的常量

/** 内核可执行文件名（Windows 带 .exe）。core.js 找它、setup.js 下它，两处必须是同一个名字 */
export const CORE_BIN = IS_WIN ? 'sing-box.exe' : 'sing-box'

/**
 * GitHub release 资产名里的 OS 段（按 sing-box 的叫法）。
 * 不认识的平台为 null —— 调用方据此明确拒绝自动下载，而不是拼出一个 404 的 URL。
 */
export const RELEASE_OS = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[PLATFORM] || null

/** 打开文件管理器 / 目录用的系统命令 */
export const OPENER = IS_WIN ? 'explorer' : IS_MAC ? 'open' : null
