/**
 * 归档夹具 —— 给 scripts/selftest.mjs 验 tarFind / zipFind 用。
 *
 * 这些字节**不是**用项目自己的代码生成的，而是 Python 的 zipfile / tarfile
 * （两套独立实现）产出的真实 .zip / .tar.gz。这一点很关键：自己写夹具去喂
 * 自己写的解析器，同一个理解错误会同时出现在两边，测了个寂寞。
 *
 * 结构照着 sing-box 真实 release 包的形状搭，五个特征缺一不可：
 *   - 目标可执行文件不在根目录，而在 sing-box-<版本>-<os>-<arch>/ 子目录里
 *   - 前面有个目录项（zip 是零长度条目，tar 是 DIRTYPE）—— 必须被跳过而不是命中
 *   - zip 里混了一个 method 0（stored）条目，确保两条解压分支都被走到
 *   - zip 的 EOCD 后面还跟了一段归档注释，逼着解析器从尾部往回找签名
 *   - 末尾那条 README.md 是最后一个条目，覆盖「遍历到尽头」的情况
 *
 * 生成脚本（Python 3，见 git 历史里的 scripts 说明；要点是**所有时间戳都钉死**，
 * 否则 zipfile 会给条目盖当前时间、gzip 头也带 MTIME，每次生成字节都不同）：
 *
 *   TS = (2026, 9, 21, 0, 0, 0)
 *   rnd = random.Random(20260921)
 *   blob = lambda n, head: head + bytes(rnd.randrange(256) for _ in range(n))
 *   ELF = blob(48, b'\x7fELF\x02\x01\x01\x00\x02\x00\x3e\x00')
 *   MZ  = blob(48, b'MZ\x90\x00\x03\x00\x00\x00')
 *   LIC = blob(64, b'GPL-3.0\n')
 *
 *   with zipfile.ZipFile(z, 'w') as f:
 *       zi = zipfile.ZipInfo(name, date_time=TS)     # 每条都显式给，别用 writestr(str, ...)
 *       f.writestr(zi, data)
 *       f.comment = b'built by goreleaser'
 *
 *   with tarfile.open(fileobj=raw, mode='w') as f:   # 先写裸 tar
 *       ti = tarfile.TarInfo(name); ti.mtime = 0
 *       f.addfile(ti, io.BytesIO(data))
 *   gz = gzip.compress(raw.getvalue(), mtime=0)      # 再自己压，MTIME 钉成 0
 *
 * 生成后跑两遍比对，字节必须一致 —— 不可复现的夹具会烂掉。
 *
 * 注意 blob(n, head) 是 head + n 个随机字节，所以 LICENSE 实际长 72 而不是 64。
 * 夹具常量本身就是基准，别手算长度。
 */

/** 假内核的字节，用于比对解出来的内容是否一字不差 */
export const ELF_BIN = Buffer.from(
  'f0VMRgIBAQACAD4AexJhJxdQwrJgqackt5Ijz2UOZdmS7UAR3hyIYNn8aF1XH0anysMXYmMU4z/5F/GS',
  'base64'
)

export const MZ_BIN = Buffer.from(
  'TVqQAAMAAABg0kQTXqPDBAFA6HZQxkVcPbBQxIfEiE0KXXIFT7I5pI3o8YcmaTfkzvhDkJFiIYU=',
  'base64'
)

/** LICENSE 的原文：在 zip 里是 stored、在 tar 里是普通文件，两边共用同一段字节 */
export const LICENSE_BIN = Buffer.from(
  'R1BMLTMuMAob4leR9KU0GzoaRnlsifIbwpee5kYAfw3AHyHmZYrhn8Ze/sqvxNsrVc/EJLWQPdfprnN6+jwXIgc2 ' +
  'AplN/Frl',
  'base64'
)

/** sing-box-1.12.0-windows-amd64.zip：目录项 + stored LICENSE + deflate sing-box.exe + README */
export const ZIP_BIN = Buffer.from(
  'UEsDBBQAAAAAAAAANV0AAAAAAAAAAAAAAAAeAAAAc2luZy1ib3gtMS4xMi4wLXdpbmRvd3MtYW1kNjQvUEsDBBQA ' +
  'AAAAAAAANV3StfcHSAAAAEgAAAAlAAAAc2luZy1ib3gtMS4xMi4wLXdpbmRvd3MtYW1kNjQvTElDRU5TRUdQTC0z ' +
  'LjAKG+JXkfSlNBs6GkZ5bInyG8KXnuZGAH8NwB8h5mWK4Z/GXv7Kr8TbK1XPxCS1kD3X6a5zevo8FyIHNgKZTfxa ' +
  '5VBLAwQUAAAAAAAAADVdgsc7SDgAAAA4AAAAKgAAAHNpbmctYm94LTEuMTIuMC13aW5kb3dzLWFtZDY0L3Npbmct ' +
  'Ym94LmV4ZU1akAADAAAAYNJEE16jwwQBQOh2UMZFXD2wUMSHxIhNCl1yBU+yOaSN6PGHJmk35M74Q5CRYiGFUEsD ' +
  'BBQAAAAAAAAANV3wVZAfCwAAAAsAAAAnAAAAc2luZy1ib3gtMS4xMi4wLXdpbmRvd3MtYW1kNjQvUkVBRE1FLm1k ' +
  'IyBzaW5nLWJveApQSwECFAMUAAAAAAAAADVdAAAAAAAAAAAAAAAAHgAAAAAAAAAAAAAAgAEAAAAAc2luZy1ib3gt ' +
  'MS4xMi4wLXdpbmRvd3MtYW1kNjQvUEsBAhQDFAAAAAAAAAA1XdK19wdIAAAASAAAACUAAAAAAAAAAAAAAIABPAAA ' +
  'AHNpbmctYm94LTEuMTIuMC13aW5kb3dzLWFtZDY0L0xJQ0VOU0VQSwECFAMUAAAAAAAAADVdgsc7SDgAAAA4AAAA ' +
  'KgAAAAAAAAAAAAAAgAHHAAAAc2luZy1ib3gtMS4xMi4wLXdpbmRvd3MtYW1kNjQvc2luZy1ib3guZXhlUEsBAhQD ' +
  'FAAAAAAAAAA1XfBVkB8LAAAACwAAACcAAAAAAAAAAAAAAIABRwEAAHNpbmctYm94LTEuMTIuMC13aW5kb3dzLWFt ' +
  'ZDY0L1JFQURNRS5tZFBLBQYAAAAABAAEAEwBAACXAQAAEwBidWlsdCBieSBnb3JlbGVhc2Vy',
  'base64'
)

/** sing-box-1.12.0-linux-amd64.tar.gz：目录项 + LICENSE + sing-box + README */
export const TGZ_BIN = Buffer.from(
  'H4sIAAAAAAACAyvOzEvXTcqv0DXUMzTSM9DNycwrrdBNzE0xM9FnoBIwAAJzU1MwDQToNCbb0MjI1IxBwZSBDqC0 ' +
  'uCSxCGg9w8gExXji38fT2dUv2JXm8W9oiB7/xuD4NxiNf5oD9wAfXWM9Ay7pR+ETvyw1kbaScqvM6fwkfWj6vGdu ' +
  'DPW8B+QVn6V2PZx/LO7fqfVHbmuHnj+isnWC7fWX64qrftmIK7GbMc30/RP1lGEUDLv8D5OjeflvboKe/82NjUfz ' +
  'Pz1AvauPGxMjIwMTgx1DtVCiunjAoU0JK5erbJ+kfD6VL/XmpLcOgvdkOhJu/smIDZd3W37qsHhSsshj+5/iHyeN ' +
  '5p7hnf+DXB1dfF31clNonf8NjdHzv6mx0Wj+pwdQVoClAK7RzDAKRsEoGAWjYBSMglEwCkbBKBgFo2AUjIJRMApG ' +
  'wSgYBaNgFIyCUTAKRsEQBwC9rVbfACgAAA==',
  'base64'
)
