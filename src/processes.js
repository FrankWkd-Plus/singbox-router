/**
 * 运行中的进程清单 —— 规则页「从运行中的进程选择」用（btop 式进程树的数据源）
 *
 * 三个平台三条路：
 *   Linux   纯 fs 读 /proc，零子进程 fork
 *   macOS   没有 /proc，按需 fork 一次 ps（选择器打开才调，不进轮询热路径）
 *   Windows PowerShell CIM 查询，同样按需一次
 *
 * 沙箱/容器注意：进程可见性取决于命名空间/会话 —— 这正好也是特性：
 * 面板服务看到的，就是它的流量会遇到的那些进程。
 */
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { IS_MAC, IS_WIN } from './platform.js'

/**
 * 解析 /proc/<pid>/stat。comm 在括号里且可含空格与括号，
 * 所以按「第一个 ( 到最后一个 )」切，不能用空格 split。
 * 形如：`1234 (some name (x)) S 1 ...`，pid=1、comm=2、ppid=4（括号后从 state 数起）。
 */
function parseStat(text) {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 0 || close < 0 || close < open) return null
  const pid = Number(text.slice(0, open).trim())
  const name = text.slice(open + 1, close)
  const rest = text.slice(close + 2).split(' ') // 跳过 ") "，rest[0]=state, rest[1]=ppid
  const ppid = Number(rest[1])
  if (!Number.isInteger(pid) || !Number.isInteger(ppid)) return null
  return { pid, name, ppid }
}

/**
 * 全部用户态进程，按 pid 升序。
 */
export function listProcesses() {
  if (IS_WIN) return listWindows()
  if (IS_MAC) return listMac()
  return listLinux() // 其余 Unix（Linux / *BSD）读 /proc；没有 /proc 时自然返回空表
}

/**
 * PowerShell CIM 查询。注意 ConvertTo-Json 在结果只有一条时不返回数组，
 * 统一包一层再判断。
 */
function listWindows() {
  try {
    const out = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath | ConvertTo-Json -Compress'
      ],
      // 进程多的时候这段 JSON 轻松过兆，默认 1MB 的 maxBuffer 会 ENOBUFS —— 那样
      // 表现成"进程列表莫名其妙是空的"，很难查
      { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024 }
    )
    const data = JSON.parse(out)
    const arr = Array.isArray(data) ? data : [data]
    const procs = arr
      .filter((p) => Number.isFinite(Number(p.ProcessId)))
      .map((p) => ({
        pid: Number(p.ProcessId),
        ppid: Number(p.ParentProcessId) || 0,
        name: String(p.Name || ''),
        path: p.ExecutablePath || null
      }))
    procs.sort((a, b) => a.pid - b.pid)
    return procs
  } catch {
    return [] // PowerShell 不可用 / 被策略拦住 —— 前端提示「拿不到进程列表」
  }
}

/**
 * macOS：ps -axo。comm 列在 macOS 上给的是可执行文件路径（不像 Linux 是进程名），
 * 以 / 开头才当 path 用，否则按进程名处理。
 * System 进程（PID 0/1 的 launchd）没有可用路径，回退 name —— 树结构照常成立。
 */
function listMac() {
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8', timeout: 10000 })
    const procs = []
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)
      if (!m) continue
      const comm = m[3].trim()
      const isPath = comm.startsWith('/')
      procs.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        name: isPath ? comm.slice(comm.lastIndexOf('/') + 1) : comm,
        path: isPath ? comm : null
      })
    }
    procs.sort((a, b) => a.pid - b.pid)
    return procs
  } catch {
    return []
  }
}

/**
 * Linux：读 /proc。
 *
 * 内核线程的判据：cmdline 为空（内核线程没有命令行）且 exe 读不出来。
 * 两个条件都满足才跳过 —— 只满足后者的还可能是别的用户起的进程，得留着。
 *
 * 单个进程读一半就退出（readdir 和 read 之间它没了）是常态，跳过即可。
 */
function listLinux() {
  const out = []
  let entries
  try {
    entries = fs.readdirSync('/proc')
  } catch {
    return out
  }

  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue
    const dir = '/proc/' + entry
    try {
      const stat = parseStat(fs.readFileSync(dir + '/stat', 'utf8'))
      if (!stat) continue

      // exe 是符号链接，指向真实可执行文件。读不出（权限/已退出）为 null
      let path = null
      try {
        path = fs.readlinkSync(dir + '/exe')
      } catch {
        path = null
      }

      let cmdline = ''
      try {
        cmdline = fs.readFileSync(dir + '/cmdline', 'utf8')
      } catch {
        cmdline = ''
      }

      if (!cmdline && !path) continue // 内核线程

      out.push({ pid: stat.pid, ppid: stat.ppid, name: stat.name, path })
    } catch {
      // 进程在读到一半时退出 —— 下一次刷新自然就没了
    }
  }

  out.sort((a, b) => a.pid - b.pid)
  return out
}
