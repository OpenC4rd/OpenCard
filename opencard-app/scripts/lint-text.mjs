/** 界面文案、文档和代码里都不用间隔号（U+00B7）；唯一的例外是排版用的中文标点表。 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const MIDDLE_DOT = '\u00b7'
const ALLOWED = new Set(['src/features/card-rendering/text-layout/layoutTextBlock.ts'])
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '.', '../docs'], { encoding: 'utf8' })
  .split('\0').filter(path => /\.(ts|vue|css|html|rs|md|mjs|json|svg|py)$/.test(path) && !ALLOWED.has(path))
const found = []
for (const path of new Set(files)) {
  let text
  try { text = readFileSync(path, 'utf8') } catch { continue } // 已删除、还没提交的文件
  text.split('\n').forEach((line, index) => { if (line.includes(MIDDLE_DOT)) found.push(`${path}:${index + 1}`) })
}
if (found.length) {
  console.error(`[lint:text] 不要用间隔号，改用逗号、括号或拆开显示：\n${found.join('\n')}`)
  process.exit(1)
}
console.log('[lint:text] pass')
