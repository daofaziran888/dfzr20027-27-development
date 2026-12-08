/**
 * 手机现场「通报录音续交」模块（public/desk 静态页专用，无构建步骤）。
 *
 * 与 Vue 值班台 src/domain/recording.ts 使用同一套业务口径：
 * - 文字核查结论与音频回执分别持久化：文字/回执元数据走与值班台相同的
 *   localStorage 键（同源 /desk 与 /recording 共享），音频二进制另存 IndexedDB；
 * - 同一段真录音按音频指纹复用原接收编号；
 * - 未录完片段不得参与正式复勘；
 * - 恢复前台 / 重新进入时重新读取，仍可从原编号续交或复查。
 */
import { $, notify } from './client.js'

export const TEXT_STORE_KEY = 'flood-control-patrol:text-observations'
export const AUDIO_STORE_KEY = 'flood-control-patrol:audio-receipts'
export const DUTY_WORK_STORE_KEY = 'flood-control-patrol:duty-works'
export const CONFIRMATION_STORE_KEY = 'flood-control-patrol:handover-confirmations'
const AUDIO_DB_NAME = 'field-audio-v1'
const AUDIO_STORE = 'audioReceipts'

// ---------------------------------------------------------------------------
// 纯规则（与 src/domain/recording.ts 对齐）
// ---------------------------------------------------------------------------

export function normalizeNoticeNo(value) {
  if (value === null || value === undefined) return ''
  let s = String(value).trim()
  if (!s) return ''
  s = s.replace(/^[\s#]+/, '')
  s = s.replace(
    /^((通报编号|通报号|通报|通告|通知|公告|现场核查|bulletin|notice|notification|no|num|tb|db)\s*[:：\-_．.]?\s*)+/i,
    '',
  )
  s = s.replace(/\s*(通报编号|通报号|通报|通告|通知|号)$/u, '')
  return s.replace(/[\s:：\-_．.#]/g, '')
}

export function parseDurationSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value * 1000) / 1000
  const raw = value === undefined || value === null ? '' : String(value).trim()
  if (!raw) return 0
  const cnMinute = raw.match(/(\d+(?:\.\d+)?)\s*分(?:钟)?/)
  const cnSecond = raw.match(/(\d+(?:\.\d+)?)\s*秒/)
  if (cnMinute || cnSecond) {
    return Math.round(((cnMinute ? Number(cnMinute[1]) : 0) * 60 + (cnSecond ? Number(cnSecond[1]) : 0)) * 1000) / 1000
  }
  const clock = raw.match(/^(\d+):([0-5]?\d)$/)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const match = raw.match(/(\d+(?:\.\d+)?)/)
  return match ? Number(match[1]) : 0
}

function boolToken(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const t = value.trim().toLowerCase()
    if (['true', '1', 'yes', 'y', '是', '完整', '已录完', '录完', 'complete', 'completed', 'finished', 'done'].includes(t)) return true
    if (['false', '0', 'no', 'n', '否', '未录完', '没录完', '中断', '片段', '不完整', 'incomplete', 'partial', 'interrupted'].includes(t)) return false
    if (t.includes('未录完') || t.includes('中断') || t.includes('片段') || t.includes('incomplete')) return false
    if (t.includes('完整') || t.includes('录完') || t.includes('complete')) return true
  }
  return null
}

export function completenessOf(input) {
  const r = input && typeof input === 'object' ? input : {}
  for (const key of ['完整', '是否完整', '录音完整', '已录完', '录完', 'complete', 'completed', 'isComplete', 'finished']) {
    if (r[key] !== undefined && r[key] !== null && r[key] !== '') {
      const parsed = boolToken(r[key])
      if (parsed !== null) return parsed
    }
  }
  const statusFlag = boolToken(r['状态'] ?? r.status ?? r.state)
  if (statusFlag !== null) return statusFlag
  const expected = parseDurationSeconds(r['应有时长'] ?? r.expectedDurationSec)
  const actual = parseDurationSeconds(r['时长秒'] ?? r['时长'] ?? r.durationSec ?? r.duration)
  if (expected > 0 && actual > 0 && actual < expected) return false
  return true
}

function pick(r, keys) {
  for (const k of keys) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== '') return r[k]
  }
  return undefined
}

export function audioFingerprintOf(input) {
  const r = input && typeof input === 'object' ? input : {}
  const explicit = pick(r, ['音频指纹', '录音指纹', '指纹', 'audioFingerprint', 'fingerprint', 'hash', 'checksum', 'audioId', 'recordingId'])
  if (explicit !== undefined && String(explicit).trim()) return String(explicit)
  const notice = normalizeNoticeNo(pick(r, ['通报编号', '通报号', 'noticeNo', 'notice']))
  const name = String(pick(r, ['录音名称', '音频名称', '名称', 'title', 'audioName', 'fileName']) ?? '').trim()
  const size = pick(r, ['文件大小', 'fileSize', 'size']) ?? ''
  const duration = parseDurationSeconds(pick(r, ['时长秒', '时长', 'durationSec', 'duration']))
  return `composite:${notice}|${name}|${duration}|${size}`
}

export function sameRecording(a, b) {
  const fa = audioFingerprintOf(a)
  const fb = audioFingerprintOf(b)
  if (fa && fb && !fa.startsWith('composite:||') && !fb.startsWith('composite:||')) {
    const ea = pick(a ?? {}, ['音频指纹', '录音指纹', '指纹', 'audioFingerprint', 'fingerprint', 'hash', 'audioId'])
    const eb = pick(b ?? {}, ['音频指纹', '录音指纹', '指纹', 'audioFingerprint', 'fingerprint', 'hash', 'audioId'])
    if (ea && eb) return String(ea) === String(eb)
    if (fa === fb) return true
  }
  const noA = String(pick(a ?? {}, ['接收编号', 'receiptNo']) ?? '')
  const noB = String(pick(b ?? {}, ['接收编号', 'receiptNo']) ?? '')
  return !!noA && noA === noB && normalizeNoticeNo(pick(a ?? {}, ['通报编号', 'noticeNo'])) === normalizeNoticeNo(pick(b ?? {}, ['通报编号', 'noticeNo']))
}

// ---------------------------------------------------------------------------
// 208 场景种子（与 Vue 端 createScenarioBundle 保持同一批编号与指纹）
// ---------------------------------------------------------------------------

export function createSeedBundle() {
  return {
    texts: [
      {
        id: 'TXT-208',
        通报编号: '208',
        通报号: '通报208',
        noticeNo: '208',
        title: '208号通报手机现场核查文字结论',
        conclusion:
          '按208号通报赴北江大桥下游左岸现场核查：水位较昨日上涨0.6米，左岸沙袋垛未见冲损，水泵试运行正常；风险结论为「风险成立·高风险」，需加密巡堤并待命复核。文字结论已于 2026-12-08 09:42 按通报号208送出。',
        结论状态: '已送出',
        status: '已送出',
        核查人: '何涛',
        inspector: '何涛',
        原复核调度人: '何涛',
        scheduler: '何涛',
        送出时间: '2026-12-08 09:42',
        sentAt: '2026-12-08T09:42:00+08:00',
        immutable: true,
      },
    ],
    works: [
      {
        workNo: 'ZB-208-FK-01',
        工作编号: 'ZB-208-FK-01',
        通报编号: '208',
        noticeNo: '208',
        工作类型: '事后证据再查（下一轮单独复勘）',
        kind: 'next-resurvey',
        状态: '已领取',
        status: '已领取',
        领取人: '周凯',
        经办人: '周凯',
        handler: '周凯',
        authorizer: '何涛',
        authorizedDecisions: ['supplement-current', 'forward-next-resurvey'],
      },
    ],
    receipts: [
      {
        receiptNo: 'LY-208-01',
        接收编号: 'LY-208-01',
        noticeNo: '208',
        通报编号: '208',
        title: '208复核录音（16秒完整复核段）',
        录音名称: '208复核录音（16秒完整复核段）',
        fingerprint: 'fp-208-review-16s-true-recording',
        音频指纹: 'fp-208-review-16s-true-recording',
        durationSec: 16,
        时长秒: 16,
        complete: true,
        完整: true,
        audioType: '复核录音',
        录音类型: '复核录音',
        source: '手机现场核查 · 复核录音补交',
        来源: '手机现场',
        fileSize: 245760,
        文件大小: 245760,
        status: '待值班核对',
        状态: '待值班核对',
        actor: '何涛',
        createdAt: '2026-12-08T10:15:00+08:00',
        updatedAt: '2026-12-08T11:02:00+08:00',
        reuploadCount: 0,
        events: [
          { at: '2026-12-08T10:15:00+08:00', type: '接收', actor: '何涛', note: '16秒复核录音随208核查补交，生成原接收编号 LY-208-01' },
          { at: '2026-12-08T11:02:00+08:00', type: '续交', actor: '现场手机', note: '打开旧复核接收时被系统锁屏；解锁恢复后再次续交同一段录音' },
        ],
      },
      {
        receiptNo: 'LY-208-02',
        接收编号: 'LY-208-02',
        noticeNo: '208',
        通报编号: '208',
        title: '旧手机锁屏中断片段（未录完）',
        录音名称: '旧手机锁屏中断片段（未录完）',
        fingerprint: 'fp-208-oldphone-interrupted-fragment',
        音频指纹: 'fp-208-oldphone-interrupted-fragment',
        durationSec: 6,
        时长秒: 6,
        complete: false,
        完整: false,
        audioType: '现场片段',
        录音类型: '现场片段',
        source: '旧手机 · 锁屏中断',
        来源: '旧手机',
        fileSize: 92160,
        文件大小: 92160,
        status: '未录完片段',
        状态: '未录完片段',
        actor: '现场核查员',
        createdAt: '2026-12-08T10:58:00+08:00',
        updatedAt: '2026-12-08T10:58:00+08:00',
        reuploadCount: 0,
        events: [
          { at: '2026-12-08T10:58:00+08:00', type: '中断', actor: '旧手机', note: '录音过程中系统锁屏，仅留下6秒未录完片段' },
        ],
      },
    ],
    confirmations: [],
  }
}

// ---------------------------------------------------------------------------
// localStorage 分片（与 Vue 值班台同键同形）
// ---------------------------------------------------------------------------

function readSlice(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null || raw === '') return JSON.parse(JSON.stringify(fallback))
    return JSON.parse(raw)
  } catch {
    return JSON.parse(JSON.stringify(fallback))
  }
}

function writeSlice(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch (err) {
    notify('回执写入本机失败，请检查存储空间', true)
    return false
  }
}

export function loadBundle() {
  const seed = createSeedBundle()
  return {
    texts: readSlice(TEXT_STORE_KEY, seed.texts),
    receipts: readSlice(AUDIO_STORE_KEY, seed.receipts),
    works: readSlice(DUTY_WORK_STORE_KEY, seed.works),
    confirmations: readSlice(CONFIRMATION_STORE_KEY, seed.confirmations),
  }
}

export function saveBundle(bundle) {
  writeSlice(TEXT_STORE_KEY, bundle.texts)
  writeSlice(AUDIO_STORE_KEY, bundle.receipts)
  writeSlice(DUTY_WORK_STORE_KEY, bundle.works)
  writeSlice(CONFIRMATION_STORE_KEY, bundle.confirmations)
}

export function findTextByNotice(texts, noticeNo) {
  const target = normalizeNoticeNo(noticeNo)
  return (texts ?? []).find((t) => normalizeNoticeNo(t['通报编号'] ?? t.noticeNo) === target)
}

export function pendingReceipts(receipts) {
  const closed = new Set(['当前复核已补证', '复勘已签收', '已拒收'])
  return receipts.filter((r) => !closed.has(r.status))
}

function nextReceiptNo(notice, receipts) {
  let max = 0
  for (const r of receipts) {
    const m = String(r.receiptNo ?? '').match(new RegExp(`^LY-${notice.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`))
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `LY-${notice}-${String(max + 1).padStart(2, '0')}`
}

/** 接收/续交：同指纹（或同原编号）的真录音复用原接收编号。 */
export function submitAudioReceipt(bundle, input, at = new Date().toISOString()) {
  const next = JSON.parse(JSON.stringify(bundle))
  const record = input && typeof input === 'object' ? input : {}
  const noticeNo = normalizeNoticeNo(record['通报编号'] ?? record.noticeNo)
  if (!noticeNo) return { ok: false, message: '缺少通报号：短录音必须按通报编号接收（如 208）' }
  const durationSec = parseDurationSeconds(record['时长秒'] ?? record.durationSec ?? record.duration)
  const complete = completenessOf(record)
  const fingerprint = audioFingerprintOf(record)
  const existing = next.receipts.find((r) => normalizeNoticeNo(r.noticeNo) === noticeNo && sameRecording(r, { ...record, fingerprint, durationSec, complete }))
  if (existing) {
    existing.reuploadCount = (existing.reuploadCount ?? 0) + 1
    existing.updatedAt = at
    existing.events = existing.events ?? []
    existing.events.push({ at, type: '再次续交', actor: record.actor ?? existing.actor ?? '现场手机', note: `同一段真录音重传，沿用原接收编号 ${existing.receiptNo}` })
    return { ok: true, reused: true, bundle: next, receiptNo: existing.receiptNo, message: `同一段录音重传，仍使用原接收编号 ${existing.receiptNo}` }
  }
  const receiptNo = String(record['接收编号'] ?? record.receiptNo ?? '') || nextReceiptNo(noticeNo, next.receipts)
  const receipt = {
    receiptNo,
    接收编号: receiptNo,
    noticeNo,
    通报编号: noticeNo,
    title: String(record['录音名称'] ?? record.title ?? `${noticeNo} 通报录音`),
    录音名称: String(record['录音名称'] ?? record.title ?? `${noticeNo} 通报录音`),
    fingerprint,
    音频指纹: fingerprint,
    durationSec,
    时长秒: durationSec,
    complete,
    完整: complete,
    audioType: String(record['录音类型'] ?? record.audioType ?? '复核录音'),
    录音类型: String(record['录音类型'] ?? record.audioType ?? '复核录音'),
    source: String(record['来源'] ?? record.source ?? '手机现场'),
    来源: String(record['来源'] ?? record.source ?? '手机现场'),
    fileSize: Number(record.fileSize ?? record['文件大小'] ?? 0) || undefined,
    status: complete ? '待值班核对' : '未录完片段',
    状态: complete ? '待值班核对' : '未录完片段',
    actor: String(record.actor ?? '现场核查员'),
    createdAt: at,
    updatedAt: at,
    reuploadCount: 0,
    events: [{ at, type: '接收', actor: String(record.actor ?? '现场核查员'), note: `短录音材料按通报 ${noticeNo} 分别入音频回执` }],
  }
  next.receipts.push(receipt)
  return {
    ok: true,
    reused: false,
    bundle: next,
    receiptNo,
    message: `短录音已按通报 ${noticeNo} 接收，接收编号 ${receiptNo}${complete ? '' : '（未录完片段，不得参与正式复勘）'}`,
  }
}

// ---------------------------------------------------------------------------
// IndexedDB：音频二进制单独存储（与文字观察的 observations 库分开）
// ---------------------------------------------------------------------------

let audioDbPromise = null
function audioDb() {
  if (audioDbPromise) return audioDbPromise
  audioDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('本机不支持 IndexedDB'))
      return
    }
    const req = indexedDB.open(AUDIO_DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(AUDIO_STORE)) {
        req.result.createObjectStore(AUDIO_STORE, { keyPath: 'receiptNo' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return audioDbPromise
}

export async function putAudioBlob(receiptNo, blob, meta = {}) {
  try {
    const db = await audioDb()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite')
      tx.objectStore(AUDIO_STORE).put({ receiptNo, blob, storedAt: new Date().toISOString(), ...meta })
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error || new Error('音频写入失败'))
    })
  } catch (err) {
    // 元数据已进 localStorage，二进制失败不阻断续交流程。
    console.warn('audio blob persist failed', err)
  }
}

// ---------------------------------------------------------------------------
// 页面接线
// ---------------------------------------------------------------------------

let bundle = loadBundle()
let pendingBlob = null // { blob, durationSec, source }

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
}

function renderText() {
  const notice = $('rec-notice')?.value.trim() || '208'
  const text = findTextByNotice(bundle.texts, notice)
  const box = $('rec-text')
  if (!box) return
  if (!text) {
    box.innerHTML = `<p class="rec-text-missing">未按通报号「${escapeHtml(notice)}」回读到文字核查结论。</p>`
    return
  }
  box.innerHTML = `
    <div class="rec-text-card" data-testid="desk-text-card">
      <div class="rec-text-head">
        <span class="rec-badge ok">文字结论已送出 · 按通报 ${escapeHtml(text.noticeNo)} 回读</span>
        <small>${escapeHtml(text.核查人 ?? text.inspector ?? '')} · ${escapeHtml(text.送出时间 ?? text.sentAt ?? '')}</small>
      </div>
      <strong>${escapeHtml(text.title ?? '文字核查结论')}</strong>
      <p>${escapeHtml(text.conclusion ?? '')}</p>
      <small class="rec-muted">文字观察单独持久化；音频补件不改写该结论。</small>
    </div>`
}

function renderReceipts() {
  const box = $('rec-receipts')
  const count = $('rec-pending-count')
  const pending = pendingReceipts(bundle.receipts)
  if (count) count.textContent = String(pending.length)
  if (!box) return
  if (!bundle.receipts.length) {
    box.innerHTML = '<p class="rec-empty">尚无录音续交回执。</p>'
    return
  }
  box.innerHTML = bundle.receipts
    .map((r) => {
      const cls = r.complete ? 'rec-receipt' : 'rec-receipt fragment'
      const badge = r.complete
        ? `<span class="rec-badge ok">完整 ${escapeHtml(r.durationSec)} 秒</span>`
        : `<span class="rec-badge bad">未录完 ${escapeHtml(r.durationSec)} 秒</span>`
      const confirmed = ['当前复核已补证', '复勘已签收'].includes(r.status)
      return `
      <article class="${cls}" data-receipt="${escapeHtml(r.receiptNo)}" data-testid="desk-receipt-${escapeHtml(r.receiptNo)}">
        <div class="rec-receipt-head">
          <strong>${escapeHtml(r.receiptNo)}</strong>
          ${badge}
        </div>
        <p class="rec-receipt-meta">${escapeHtml(r.title ?? '')} · 通报 ${escapeHtml(r.noticeNo)} · ${escapeHtml(r.status)}</p>
        <p class="rec-receipt-meta small">指纹 ${escapeHtml(String(r.fingerprint ?? '').slice(0, 24))} · 再次续交 ${r.reuploadCount ?? 0} 次</p>
        <div class="rec-receipt-actions">
          <button type="button" class="secondary rec-reupload" data-reupload="${escapeHtml(r.receiptNo)}">续交同一段录音（沿用原编号）</button>
          ${confirmed ? '<span class="rec-badge ok">值班已接收办结</span>' : '<span class="rec-badge warn">待值班核对</span>'}
        </div>
      </article>`
    })
    .join('')
  box.querySelectorAll('[data-reupload]').forEach((btn) => {
    btn.addEventListener('click', () => reupload(btn.getAttribute('data-reupload')))
  })
}

function renderAll() {
  bundle = loadBundle()
  renderText()
  renderReceipts()
}

function persist(next) {
  bundle = next
  saveBundle(bundle)
  renderReceipts()
  renderText()
}

function reupload(receiptNo) {
  const receipt = bundle.receipts.find((r) => r.receiptNo === receiptNo)
  if (!receipt) return
  const result = submitAudioReceipt(
    bundle,
    {
      通报编号: receipt.noticeNo,
      接收编号: receipt.receiptNo,
      音频指纹: receipt.fingerprint,
      录音名称: receipt.title,
      时长秒: receipt.durationSec,
      完整: receipt.complete,
      文件大小: receipt.fileSize,
      actor: '现场手机',
    },
  )
  if (!result.ok) {
    notify(result.message, true)
    return
  }
  persist(result.bundle)
  notify(result.message)
}

function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : 0
      URL.revokeObjectURL(url)
      resolve(duration)
    }
    audio.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(0)
    }
    audio.src = url
  })
}

let recorder = null
let recordChunks = []
let recordStartedAt = 0
let recordStream = null

async function toggleRecording() {
  const btn = $('rec-record')
  if (recorder && recorder.state === 'recording') {
    recorder.stop()
    return
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    notify('此设备/浏览器不支持直接录音，请选择音频文件或手工填写时长与完整标记', true)
    return
  }
  try {
    recordStream = await navigator.mediaDevices.getUserMedia({ audio: true })
    recordChunks = []
    recorder = new MediaRecorder(recordStream)
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) recordChunks.push(event.data)
    }
    recorder.onstop = async () => {
      const durationSec = Math.max(1, Math.round((Date.now() - recordStartedAt) / 1000))
      const blob = new Blob(recordChunks, { type: recorder.mimeType || 'audio/webm' })
      recordStream?.getTracks().forEach((t) => t.stop())
      pendingBlob = { blob, durationSec, source: 'mic' }
      const durationInput = $('rec-duration')
      if (durationInput) durationInput.value = String(durationSec)
      const completeBox = $('rec-complete')
      if (completeBox) completeBox.checked = true
      const state = $('rec-record-state')
      if (state) state.textContent = `已录制约 ${durationSec} 秒，可提交续交`
      if (btn) {
        btn.textContent = '开始录音'
        btn.classList.remove('recording')
      }
      recorder = null
    }
    recorder.onerror = () => {
      pendingBlob = null
      const state = $('rec-record-state')
      if (state) state.textContent = '录音中断，未形成完整文件'
      notify('录音发生中断，请改用完整录音或登记为未录完片段', true)
      recordStream?.getTracks().forEach((t) => t.stop())
      recorder = null
      if (btn) btn.textContent = '开始录音'
    }
    recorder.start()
    recordStartedAt = Date.now()
    if (btn) {
      btn.textContent = '停止并完成录音'
      btn.classList.add('recording')
    }
    const state = $('rec-record-state')
    if (state) state.textContent = '正在录音……再次点击按钮停止'
    notify('开始录制复核短录音')
  } catch (err) {
    notify(`无法启动录音：${err.message || '麦克风不可用'}；可选择音频文件`, true)
  }
}

async function submitRecordingForm() {
  const notice = ($('rec-notice')?.value || '208').trim()
  const title = ($('rec-name')?.value || '').trim()
  const duration = Number($('rec-duration')?.value) || pendingBlob?.durationSec || 0
  const complete = $('rec-complete')?.checked !== false
  const fingerprintInput = ($('rec-fingerprint')?.value || '').trim()
  const fileInput = $('rec-file')
  const file = fileInput?.files?.[0]
  const fingerprint =
    fingerprintInput ||
    (pendingBlob ? `mic:${notice}:${pendingBlob.durationSec}:${pendingBlob.blob.size}` : '') ||
    (file ? `file:${file.name}:${file.size}:${file.lastModified}` : '')

  const result = submitAudioReceipt(bundle, {
    通报编号: notice,
    录音名称: title || `${notice} 通报复核录音`,
    时长秒: duration,
    完整: complete,
    音频指纹: fingerprint || undefined,
    文件大小: pendingBlob?.blob?.size ?? file?.size,
    actor: '现场手机',
  })
  if (!result.ok) {
    notify(result.message, true)
    return
  }
  persist(result.bundle)
  if (pendingBlob?.blob) await putAudioBlob(result.receiptNo, pendingBlob.blob, { durationSec })
  if (file) await putAudioBlob(result.receiptNo, file, { durationSec, fileName: file.name })
  pendingBlob = null
  if (fileInput) fileInput.value = ''
  if ($('rec-name')) $('rec-name').value = ''
  if ($('rec-fingerprint')) $('rec-fingerprint').value = ''
  notify(result.message)
}

export function initRecording() {
  if (!$('rec-notice')) return
  renderAll()

  $('rec-read')?.addEventListener('click', () => {
    renderText()
    const notice = normalizeNoticeNo($('rec-notice').value || '208')
    $('rec-notice').value = notice
    notify(`已按通报号 ${notice} 回读文字核查`)
  })
  $('rec-notice')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      renderText()
    }
  })
  $('rec-record')?.addEventListener('click', toggleRecording)
  $('rec-submit')?.addEventListener('click', () => {
    submitRecordingForm().catch((err) => notify(err.message || '提交失败', true))
  })
  $('rec-file')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    const duration = await probeDuration(file)
    if (duration && $('rec-duration')) $('rec-duration').value = String(duration)
    if ($('rec-complete')) $('rec-complete').checked = true
    if ($('rec-fingerprint') && !$('rec-fingerprint').value) {
      $('rec-fingerprint').value = `file:${file.name}:${file.size}:${file.lastModified}`
    }
    const state = $('rec-record-state')
    if (state) state.textContent = `已选择文件 ${file.name}${duration ? `，时长约 ${duration} 秒` : ''}`
  })
  $('rec-refresh')?.addEventListener('click', () => {
    renderAll()
    notify('已恢复读取本机与值班台回执状态')
  })

  // 锁屏恢复 / 回到前台 / 页面重新显示时重新读取，能查到仍未交回的材料。
  const resume = () => renderAll()
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resume()
  })
  window.addEventListener('pageshow', resume)
  window.addEventListener('focus', resume)
}
