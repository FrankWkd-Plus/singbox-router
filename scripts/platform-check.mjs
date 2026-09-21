/**
 * 平台适配冒烟测试 —— 在没有 macOS / Windows 机器的情况下验证多平台门控。
 *
 *   node scripts/platform-check.mjs            # 全部平台
 *   node scripts/platform-check.mjs darwin     # 只跑某一个
 *
 * 做法：每个平台起一个子进程，在**加载任何 src 模块之前**改写 process.platform，
 * 于是 platform.js 里的 IS_LINUX / IS_MAC / IS_WIN 就是那个平台的值，各模块按
 * 真实分支跑一遍。断言的是「门控有没有生效」，不是「那个平台上功能好不好用」——
 * TUN 在 macOS 上到底能不能跑，仍然只能在 macOS 上验。
 *
 * 两个刻意的取舍：
 *
 * 1. 只改写 process.platform，不改 node:path 的行为。子进程先把 node:path 静态
 *    import 进来（此时还是宿主平台的语义），再改写 —— 这样失败指向的是我们自己的
 *    平台判定，而不是路径分隔符。真机上的 path.win32 是另一回事（代码里统一用
 *    path.join，本来就与分隔符无关）。
 * 2. SBR_DATA_DIR 指向临时目录，绝不碰真实数据。
 *
 * 少数断言要宿主真的具备某个条件（装没装 gsettings），那些只在 want === 真实
 * 平台时才跑 —— 在 mac 上验伪装的 linux 当然没有 gsettings，那是宿主机的事实，
 * 不是门控错了。断言因此分成两层：平台常量层（全平台都跑）和宿主层（只跑本机）。
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ELF_BIN, MZ_BIN } from './fixtures/archives.mjs'

const SELF = fileURLToPath(import.meta.url)

/** 期望值表：每个平台应该表现成什么样 */
const CASES = [
  {
    platform: 'linux',
    label: 'Linux',
    releaseOs: 'linux',
    coreBin: 'sing-box',
    opener: null,
    tunReason: null, // 不该是 'platform'
    conflicts: null, // 照常检查
    termSupported: true,
    sysSupported: true,
    stale: null,
    iproute2: true
  },
  {
    platform: 'darwin',
    label: 'macOS',
    releaseOs: 'darwin',
    coreBin: 'sing-box',
    opener: 'open',
    tunReason: 'platform',
    conflicts: null, // macOS 有 POSIX 的 ps -eo
    termSupported: true,
    sysSupported: false,
    stale: [],
    iproute2: false
  },
  {
    platform: 'win32',
    label: 'Windows',
    releaseOs: 'windows',
    coreBin: 'sing-box.exe',
    opener: 'explorer',
    tunReason: 'platform',
    conflicts: [], // 没有 ps，直接不检查
    termSupported: false,
    sysSupported: false,
    stale: [],
    iproute2: false
  },
  {
    // 没见过的平台：自动下载内核必须明确拒绝，而不是拼出一个 404 的 URL
    platform: 'freebsd',
    label: 'freebsd',
    releaseOs: null,
    coreBin: 'sing-box',
    opener: null,
    tunReason: 'platform',
    conflicts: null,
    termSupported: true,
    sysSupported: false,
    stale: [],
    iproute2: false
  }
]

// ------------------------------------------------------------------ 子进程

/** 在子进程里跑一个平台的全部断言；抛错即失败 */
async function runChecks(want) {
  const expect = CASES.find((c) => c.platform === want)
  if (!expect) throw new Error(`没有 ${want} 的期望值`)

  // 先拿到宿主平台的 path 语义，再改写 process.platform（见文件头取舍 1）
  const { default: nodePath } = await import('node:path')
  void nodePath
  Object.defineProperty(process, 'platform', { value: want, configurable: true })

  const platform = await import('../src/platform.js')
  const core = await import('../src/core.js')
  const setup = await import('../src/setup.js')
  const store = await import('../src/store.js')
  const termproxy = await import('../src/termproxy.js')
  const sysproxy = await import('../src/sysproxy.js')
  const open = await import('../src/open.js')
  const processes = await import('../src/processes.js')
  const doctor = await import('../src/doctor.js')
  const { buildConfig } = await import('../src/config.js')

  const assert = (cond, msg) => {
    if (cond) return
    const e = new Error(msg)
    e.assertion = true
    throw e
  }

  // ---- platform.js 本身 ----
  assert(platform.PLATFORM === want, `PLATFORM 应为 ${want}，实际 ${platform.PLATFORM}`)
  assert(platform.PLATFORM_LABEL === expect.label, `PLATFORM_LABEL 应为 ${expect.label}`)
  assert(platform.RELEASE_OS === expect.releaseOs, `RELEASE_OS 应为 ${expect.releaseOs}`)
  assert(platform.CORE_BIN === expect.coreBin, `CORE_BIN 应为 ${expect.coreBin}`)
  assert(platform.OPENER === expect.opener, `OPENER 应为 ${expect.opener}`)

  // ---- TUN 能力判定 ----
  const cap = core.tunCapability()
  if (expect.tunReason) {
    assert(cap.ok === false, 'TUN 在非 Linux 上不该报 ok')
    assert(cap.reason === expect.tunReason, `TUN reason 应为 ${expect.tunReason}，实际 ${cap.reason}`)
    assert(typeof cap.hint === 'string' && cap.hint.length > 10, 'TUN 平台限制必须给出一条可读的说明')
  } else {
    assert(cap.reason !== 'platform', 'Linux 上不该走平台限制分支')
  }

  // ---- 进程相关 ----
  if (expect.conflicts) {
    assert(Array.isArray(core.globalProxyConflicts()), 'globalProxyConflicts 应返回数组')
    assert(core.globalProxyConflicts().length === 0, `${want} 上不该做冲突检查`)
  }
  if (expect.stale) {
    assert(core.staleTunState().length === 0, `${want} 上不该探测 TUN 残留`)
  }
  const procs = processes.listProcesses()
  assert(Array.isArray(procs), 'listProcesses 应返回数组')
  for (const p of procs.slice(0, 20)) {
    assert(Number.isInteger(p.pid) && p.pid >= 0, `进程 pid 应是整数：${JSON.stringify(p)}`)
    assert(Number.isInteger(p.ppid) && p.ppid >= 0, `进程 ppid 应是整数：${JSON.stringify(p)}`)
    assert(typeof p.name === 'string' && p.name.length > 0, `进程 name 应非空：${JSON.stringify(p)}`)
    assert(p.path === null || typeof p.path === 'string', `进程 path 应是字符串或 null：${JSON.stringify(p)}`)
  }

  // ---- 终端代理 ----
  const tp = termproxy.state()
  assert(tp.supported === expect.termSupported, `termproxy.supported 应为 ${expect.termSupported}`)
  assert(typeof tp.sourceLine === 'string' && tp.sourceLine.length > 0, 'sourceLine 必须给出一行可用的命令')
  if (want === 'win32') {
    assert(/^\$env:HTTP_PROXY=/.test(tp.sourceLine), `Windows 的 sourceLine 应是 PowerShell：${tp.sourceLine}`)
    assert(typeof tp.note === 'string' && tp.note.length > 0, 'Windows 上必须说明自动接管暂不可用')
    let threw = false
    try {
      termproxy.apply()
    } catch {
      threw = true
    }
    assert(threw, 'Windows 上 apply() 应明确拒绝，而不是静默什么都不做')
  } else {
    assert(/sbr_proxy_on/.test(tp.sourceLine), `非 Windows 的 sourceLine 应调 sbr_proxy_on：${tp.sourceLine}`)
    assert(Array.isArray(tp.shells) && tp.shells.length === 3, '应列出 bash / zsh / fish 三个 shell')
  }

  // ---- 系统代理 ----
  // supported 是纯平台判定（IS_LINUX），照常断言
  assert(sysproxy.state().supported === expect.sysSupported, `sysproxy.supported 应为 ${expect.sysSupported}`)
  if (!expect.sysSupported) {
    let threw = false
    try {
      await sysproxy.apply()
    } catch {
      threw = true
    }
    assert(threw, '非 Linux 上 sysproxy.apply() 应明确拒绝')
  }

  // ---- 内核下载：不认识的平台必须拒绝，而不是拼出一个 404 的 URL ----
  if (!expect.releaseOs) {
    let msg = ''
    try {
      await setup.downloadCore({})
    } catch (e) {
      msg = e.message
    }
    assert(/暂不支持/.test(msg), `不支持的平台应报「暂不支持」，实际：${msg || '(没有抛错)'}`)
    assert(!/https:\/\//.test(msg), '拒绝的话术里不该出现下载 URL')
  }

  // ---- 可执行文件魔数：各平台认的头不一样 ----
  // 这一段决定「下载下来的内核是不是这个平台能跑的东西」。Windows 认 MZ、
  // Linux 认 ELF、macOS 认 Mach-O —— 认错了要么装上一个跑不起来的文件，
  // 要么把好文件当错误页扔掉。macOS 那三种头在 Linux 上完全跑不到，只能这样验。
  const { looksLikeExecutable } = setup
  const machO64 = Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.alloc(60)])
  const machO32 = Buffer.concat([Buffer.from([0xce, 0xfa, 0xed, 0xfe]), Buffer.alloc(60)])
  const fatBin = Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe]), Buffer.alloc(60)])
  const expectMagic = {
    linux: { ELF_BIN: true, MZ_BIN: false, machO64: false, machO32: false, fatBin: false },
    darwin: { ELF_BIN: false, MZ_BIN: false, machO64: true, machO32: true, fatBin: true },
    win32: { ELF_BIN: false, MZ_BIN: true, machO64: false, machO32: false, fatBin: false },
    // 没见过的平台走到函数末尾的兜底分支（按 Windows 处理）。实际到不了这里 ——
    // downloadCore 在 RELEASE_OS 为 null 时就已经拒绝了，只是把行为钉住
    freebsd: { ELF_BIN: false, MZ_BIN: true, machO64: false, machO32: false, fatBin: false }
  }[want]
  const samples = { ELF_BIN, MZ_BIN, machO64, machO32, fatBin }
  for (const [name, want_] of Object.entries(expectMagic)) {
    assert(
      looksLikeExecutable(samples[name]) === want_,
      `${want} 上 ${name} 应${want_ ? '' : '不'}被认成可执行文件`
    )
  }
  assert(!looksLikeExecutable(Buffer.alloc(0)), '空 buffer 不该被认成可执行文件')
  assert(!looksLikeExecutable(Buffer.from([0x4d])), '只有一个字节不该被认成可执行文件')
  assert(!looksLikeExecutable(Buffer.from('<html>')), '错误页不该被认成可执行文件')

  // ---- 打开文件夹 ----
  // 非 Linux 上 graphicalEnv 是写死的 {display:true,bus:true,ok:true}，纯平台判定
  const g = open.graphicalEnv()
  assert(typeof g.ok === 'boolean' && typeof g.display === 'boolean', 'graphicalEnv 应返回布尔量')
  if (!platform.IS_LINUX) {
    assert(g.display === true && g.bus === true && g.ok === true, `${want} 上图形会话应恒为可达`)
  }

  // ---- 只对宿主平台成立的断言 ----
  // available() 除了看平台常量，还要宿主真的装了 gsettings。在 macOS 上跑本脚本时，
  // 伪装的 linux 子进程当然没有 gsettings —— 那是宿主机的事实，不是门控错了。
  // 所以只在「测的就是本机平台」时才断言，否则这个脚本一换机器就假失败，没人会再信它。
  if (want === process.platform) {
    assert(
      (await sysproxy.available()) === expect.sysSupported,
      `本机 sysproxy.available() 应为 ${expect.sysSupported}`
    )
  }

  // ---- 配置生成：iproute2 字段是 Linux 独有的 ----
  store.load()
  store.getState().settings.tunEnabled = true
  const tun = buildConfig().inbounds.find((i) => i.type === 'tun')
  assert(!!tun, '开了 TUN 就该生成 tun 入站')
  const hasIproute2 = 'iproute2_table_index' in tun
  assert(
    hasIproute2 === expect.iproute2,
    `${want} 上 iproute2 字段应${expect.iproute2 ? '' : '不'}存在（实际${hasIproute2 ? '存在' : '不存在'}）`
  )
  if (expect.iproute2) {
    assert(tun.iproute2_table_index === 2023, 'Linux 上表索引应为 2023（与 v2rayN 的 2022 错开）')
    assert(tun.iproute2_rule_index === 9100, 'Linux 上规则段应为 9100（与 v2rayN 的 9000 错开）')
  }
  store.getState().settings.tunEnabled = false

  // ---- doctor：检查项按平台裁剪，一键修动作跟着一起消失 ----
  const report = await doctor.run({})
  const ids = report.checks.map((c) => c.id)
  assert(ids.includes('termproxy'), 'termproxy 检查项全平台都该在')
  assert(ids.includes('graphical'), 'graphical 检查项全平台都该在')
  assert(ids.includes('node') && ids.includes('core'), '基础检查项全平台都该在')
  const linuxOnly = ['tun', 'stale-tun', 'escalation', 'sysproxy', 'desktop']
  for (const id of linuxOnly) {
    assert(
      ids.includes(id) === platform.IS_LINUX,
      `${id} 检查项应${platform.IS_LINUX ? '' : '不'}在 ${want} 上出现（实际${ids.includes(id) ? '在' : '不在'}）`
    )
  }
  assert(
    ids.includes('conflicts') === !platform.IS_WIN,
    `conflicts 检查项应${platform.IS_WIN ? '不' : ''}在 ${want} 上出现`
  )
  // 每个留在表里的检查项都得有完整字段，否则前端渲染出来是个空框
  for (const c of report.checks) {
    assert(typeof c.title === 'string' && c.title, `${c.id} 缺 title`)
    assert(['ok', 'info', 'warn', 'err'].includes(c.level), `${c.id} 的 level 非法：${c.level}`)
    // 文案里漏出 null / undefined 是最典型的一类翻车（比如某个平台常量没定义就直接拼进
    // 字符串），用户看到的是「没找到 null」这种不知所云的话
    for (const field of ['title', 'detail', 'more']) {
      if (typeof c[field] !== 'string') continue
      const leak = c[field].match(/\b(null|undefined|NaN)\b/)
      assert(!leak, `${c.id} 的 ${field} 里漏出了 ${leak && leak[0]}：${c[field]}`)
    }
    if (c.fix) {
      assert(
        doctor.FIX_ACTIONS.includes(c.fix.action),
        `${c.id} 给出的修复动作 ${c.fix.action} 不在白名单里 —— 点了必然报「没有实现」`
      )
      assert(typeof c.fix.label === 'string' && c.fix.label, `${c.id} 的修复按钮缺文案`)
    }
  }

  // ---- 报告可读 ----
  const text = doctor.textReport(report)
  assert(/排查报告/.test(text), '文本报告应含标题')
  assert(report.env.desktop && report.env.desktop !== 'undefined', `env.desktop 不该是空的：${report.env.desktop}`)
}

// ------------------------------------------------------------------ 驱动

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'))
  const cases = only.length ? CASES.filter((c) => only.includes(c.platform)) : CASES
  if (!cases.length) {
    console.error(`没有匹配的平台。可选：${CASES.map((c) => c.platform).join(' / ')}`)
    process.exit(2)
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sbr-platform-'))
  let failed = 0

  for (const c of cases) {
    const dataDir = path.join(tmpRoot, c.platform)
    fs.mkdirSync(dataDir, { recursive: true })
    process.stdout.write(`  ${c.label.padEnd(8)} `)
    try {
      execFileSync(process.execPath, [SELF], {
        env: { ...process.env, SBR_FAKE_PLATFORM: c.platform, SBR_DATA_DIR: dataDir },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60000
      })
      console.log('\x1b[32m✓\x1b[0m')
    } catch (e) {
      failed++
      // 断言失败只报一行（是哪条门控错了）；真崩了才把栈摊开，那时候栈才是有用的
      const raw = e.assertion ? e.message : String(e.stderr || e.stdout || e.message)
      console.log('\x1b[31m✗\x1b[0m')
      for (const l of raw.trim().split('\n').slice(0, 14)) console.log('      ' + l)
    }
  }

  // 临时目录按项目约定不删，移到回收站
  try {
    const trash = path.join(os.homedir(), '.trash')
    fs.mkdirSync(trash, { recursive: true })
    fs.renameSync(tmpRoot, path.join(trash, `sbr-platform-${Date.now()}`))
  } catch {
    // 搬不动就算了，临时目录本来也会被系统清理
  }

  if (failed) {
    console.log(`\n\x1b[31m${failed} / ${cases.length} 个平台未通过\x1b[0m`)
    process.exit(1)
  }
  console.log(`\n\x1b[32m${cases.length} 个平台全部门控正确\x1b[0m`)
}

// 子进程分支：SBR_FAKE_PLATFORM 有值就只跑断言，不再往下驱动
if (process.env.SBR_FAKE_PLATFORM) {
  try {
    await runChecks(process.env.SBR_FAKE_PLATFORM)
  } catch (e) {
    // 断言失败是一个已知的、单点的结论，只往 stderr 写一行；
    // 未被标记的异常（模块加载炸了、环境不对）才把栈留下来
    console.error(e && e.assertion ? e.message : (e && e.stack) || String(e))
    process.exit(1)
  }
} else {
  await main()
}