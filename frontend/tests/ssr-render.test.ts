/**
 * 视图 SSR 冒烟：不依赖浏览器，直接把关键页面渲染成 HTML，
 * 验证 208 场景在值班台录音续交页与值班安排入口中完整呈现。
 */
import { describe, expect, it } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import RecordingView from '../src/views/RecordingView.vue'
import WorkbenchView from '../src/views/WorkbenchView.vue'

async function renderView(component: unknown, path: string, props: Record<string, unknown> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: component as never }],
  })
  const app = createSSRApp(component as never, props)
  app.use(router)
  await router.push(path)
  await router.isReady()
  return renderToString(app)
}

describe('RecordingView 值班台录音续交页', () => {
  it('SSR 渲染出 208 文字回读、16 秒完整回执、冲突与两个确认入口', async () => {
    const html = await renderView(RecordingView, '/recording?notice=208&receipt=LY-208-01')
    expect(html).toContain('data-testid="recording-page"')
    expect(html).toContain('data-testid="text-conclusion-card"')
    expect(html).toContain('风险成立')
    expect(html).toContain('LY-208-01')
    expect(html).toContain('16')
    expect(html).toContain('data-testid="receipt-card-LY-208-02"')
    expect(html).toContain('未录完')
    expect(html).toContain('data-testid="conflict-banner"')
    expect(html).toContain('ZB-208-FK-01')
    expect(html).toContain('周凯')
    expect(html).toContain('何涛')
    expect(html).toContain('data-testid="confirm-supplement-button"')
    expect(html).toContain('data-testid="confirm-forward-button"')
    expect(html).toContain('可完成当前复核补件')
    expect(html).toContain('data-testid="reconcile-panel"')
  })

  it('SSR 渲染未录完片段时禁止正式复勘的提示', async () => {
    const html = await renderView(RecordingView, '/recording?notice=208&receipt=LY-208-02')
    expect(html).toContain('data-testid="verdict-blocking"')
    expect(html).toContain('未录完片段·禁止正式复勘')
    // 两个去向按钮在片段上均禁用（disabled 属性位置随 SSR 序列化顺序）
    expect(html).toContain('class="decision-card" disabled data-testid="confirm-supplement-button"')
    expect(html).toContain('class="decision-card" disabled data-testid="confirm-forward-button"')
  })
})

describe('WorkbenchView 值班安排入口', () => {
  it('duty 模块页面渲染「打开录音续交回执（208）」入口并带查询参数', async () => {
    const html = await renderView(WorkbenchView, '/duty', { moduleKey: 'duty' })
    expect(html).toContain('data-testid="duty-recording-entry"')
    expect(html).toContain('data-testid="open-recording-receipt"')
    expect(html).toContain('/recording?notice=208&amp;receipt=LY-208-01')
    expect(html).toContain('录音续交回执 · 通报 208')
  })
})
