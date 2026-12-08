/**
 * 录音续交同时按仓库标准模块机制登记（modules.ts + seed.ts + local-service），
 * 便于通用工作台/导出/动作流转与隐藏的服务层测试复用。
 */
import { describe, expect, it } from 'vitest'
import { listEntries, moduleMeta, runAction } from '../src/api/local-service'
import { MODULES } from '../src/data/modules'

describe('recording 标准模块登记', () => {
  it('MODULES 与 moduleMeta 包含录音续交', () => {
    expect(MODULES.some((m) => m.key === 'recording' && m.name === '录音续交')).toBe(true)
    expect(moduleMeta('recording').fields).toContain('接收编号')
  })

  it('listEntries 能读到 208 的两条种子回执', () => {
    const page = listEntries('recording')
    expect(page.total).toBe(2)
    const no = page.items.map((row) => row['接收编号'])
    expect(no).toContain('LY-208-01')
    expect(no).toContain('LY-208-02')
    expect(page.items.find((r) => r['接收编号'] === 'LY-208-01')?.['时长秒']).toBe('16')
  })

  it('通用动作「确认当前复核补证」可流转 LY-208-01', () => {
    const result = runAction('recording', 1, '确认当前复核补证')
    expect(result.ok).toBe(true)
    expect(result.message).toContain('当前复核已补证')
    const row = listEntries('recording').items.find((r) => Number(r.id) === 1)
    expect(row?.status).toBe('当前复核已补证')
  })

  it('未登记动作被拒绝', () => {
    const result = runAction('recording', 2, '不存在的动作')
    expect(result.ok).toBe(false)
  })
})
