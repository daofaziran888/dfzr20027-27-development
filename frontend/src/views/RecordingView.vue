<template>
  <section class="rec-page" data-testid="recording-page">
    <header class="page-head">
      <div>
        <h2>录音续交回执</h2>
        <p class="page-desc">
          按通报号接收手机现场短录音；文字观察与音频回执分开持久化，锁屏恢复或重新进入后仍可从原接收编号续交、复查，并与值班办理的实际接收对账。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="resume-reload-button" type="button" @click="reload">恢复前台重新读取</button>
        <button class="btn ghost" data-testid="reset-scenario-button" type="button" @click="resetScenario">重置 208 场景</button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="card in statCards" :key="card.label" class="stat-card">
        <span class="stat-label">{{ card.label }}</span>
        <strong class="stat-value">{{ card.value }}</strong>
      </article>
    </div>

    <div class="rec-panel" data-testid="text-readback-panel">
      <form class="rec-notice-bar" @submit.prevent="readNotice">
        <label class="notice-field">
          <span>通报号（按原通报号回读文字核查）</span>
          <input v-model="noticeInput" data-testid="notice-input" placeholder="例如：208 / 通报208 / TB-208" />
        </label>
        <button class="btn primary" data-testid="read-text-button" type="submit">回读文字核查</button>
      </form>
      <div v-if="text" class="text-card" data-testid="text-conclusion-card">
        <div class="text-card-head">
          <span class="badge ok" data-testid="text-readback-ok">文字结论已送出 · 按通报 {{ text.noticeNo }} 回读一致</span>
          <span class="muted small">{{ stringOf(text['核查人']) }} · 送出 {{ stringOf(text['送出时间']) || stringOf(text.sentAt) }}</span>
        </div>
        <h3>{{ stringOf(text.title) }}</h3>
        <p class="conclusion" data-testid="text-conclusion">{{ text.conclusion }}</p>
        <p class="muted small">原文字风险结论单独持久化并锁定；音频补件只挂接录音回执，不改动原文字结论。</p>
      </div>
      <p v-else class="error-text" data-testid="text-missing">未按通报号「{{ noticeInput }}」回读到文字核查结论。</p>
    </div>

    <div class="rec-grid">
      <div class="rec-panel">
        <div class="panel-title">
          <h3>音频回执（{{ bundle.receipts.length }}）</h3>
          <button class="btn" data-testid="reupload-same-button" type="button" :disabled="!selectedReceipt" @click="reuploadSelected">
            重传同一段录音
          </button>
        </div>
        <div class="receipt-list" data-testid="receipt-list">
          <button
            v-for="row in bundle.receipts"
            :key="row.receiptNo"
            type="button"
            class="receipt-card"
            :class="{ active: row.receiptNo === selectedNo, fragment: !row.complete }"
            :data-testid="`receipt-card-${row.receiptNo}`"
            @click="selectReceipt(row.receiptNo)"
          >
            <div class="rc-head">
              <strong data-testid="receipt-no">{{ row.receiptNo }}</strong>
              <span class="badge" :class="row.complete ? 'ok' : 'bad'">
                {{ row.complete ? `完整 ${row.durationSec} 秒` : `未录完 ${row.durationSec} 秒` }}
              </span>
            </div>
            <div class="rc-meta">{{ row.title }} · 通报 {{ row.noticeNo }} · {{ row.audioType }}</div>
            <div class="rc-meta small">状态：{{ row.status }} · 指纹 {{ shortFp(row.fingerprint) }} · 再次续交 {{ row.reuploadCount }} 次</div>
          </button>
        </div>

        <form class="register-form" data-testid="register-recording-form" @submit.prevent="registerRecording">
          <h4>登记 / 续交短录音材料</h4>
          <div class="reg-grid">
            <label>通报号
              <input v-model="reg.noticeNo" data-testid="reg-notice" placeholder="208" />
            </label>
            <label>录音名称
              <input v-model="reg.title" data-testid="reg-name" placeholder="例如：208 复核录音" />
            </label>
            <label>时长（秒）
              <input v-model.number="reg.durationSec" data-testid="reg-duration" type="number" min="0" step="1" />
            </label>
            <label class="check-line">
              <input v-model="reg.complete" data-testid="reg-complete" type="checkbox" />
              已录完（完整录音）
            </label>
            <label class="wide">音频指纹（同一段真录音重传填相同指纹，即沿用原接收编号）
              <input v-model="reg.fingerprint" data-testid="reg-fingerprint" placeholder="留空则按名称/时长/大小组合识别" />
            </label>
            <label class="wide">音频文件（选择后自动读取时长与指纹）
              <input data-testid="reg-file" type="file" accept="audio/*" @change="onFilePicked" />
            </label>
          </div>
          <button class="btn primary" data-testid="register-recording-button" type="submit">接收录音回执（分别持久化）</button>
        </form>
      </div>

      <div class="rec-panel" data-testid="verdict-panel">
        <template v-if="verdict">
          <div class="panel-title">
            <h3>值班核对：{{ verdict.receiptNo || '—' }}</h3>
            <span
              class="badge"
              :class="verdict.supplementEligible ? 'ok' : verdict.alreadySupplemented || verdict.alreadySigned ? 'ok' : verdict.complete ? 'warn' : 'bad'"
              data-testid="verdict-badge"
            >
              {{
                verdict.supplementEligible
                  ? '可完成当前复核补件'
                  : verdict.alreadySupplemented
                    ? '已完成当前复核补证'
                    : verdict.alreadySigned
                      ? '复勘已签收'
                      : verdict.complete
                        ? '完整录音·待提交去向确认'
                        : '未录完片段·禁止正式复勘'
              }}
            </span>
          </div>

          <p class="verdict-line" data-testid="verdict-summary">
            时长 <b>{{ verdict.durationSec }} 秒</b> · 完整度
            <b :class="verdict.complete ? 'ok-text' : 'error-text'">{{ verdict.complete ? '完整' : '未录完' }}</b> ·
            当前状态 <b>{{ verdict.status }}</b>
          </p>

          <ul v-if="verdict.blocking.length" class="block-list" data-testid="verdict-blocking">
            <li v-for="block in verdict.blocking" :key="block" class="error-text">{{ block }}</li>
          </ul>

          <div v-if="verdict.conflict" class="conflict-banner" data-testid="conflict-banner">
            <strong>⚠ 同一份录音续交冲突</strong>
            <p>{{ verdict.conflictReason }}</p>
            <p v-if="verdict.authorization" class="small">
              调度授权（{{ verdict.authorization.authorizer }}）：{{ verdict.authorization.note || '完整音频可作为当前复核补证，也可转下一轮单独复勘；未录完片段不得签字。' }}
            </p>
          </div>

          <div class="review-readback" data-testid="current-review-state">
            <span>原文字核查回读：</span>
            <b v-if="verdict.currentReview.found" class="ok-text">
              已按通报 {{ verdict.noticeNo }} 回读（{{ verdict.currentReview.conclusionStatus }}），结论锁定、不随补件改变
            </b>
            <b v-else class="error-text">未回读到文字结论</b>
          </div>

          <div class="decision-grid">
            <button
              type="button"
              class="decision-card"
              :disabled="!verdict.options[0]?.allowed"
              data-testid="confirm-supplement-button"
              @click="openDecision('supplement-current')"
            >
              <strong>① 核对通过：作为当前复核补证</strong>
              <span>{{ verdict.options[0]?.note }}</span>
              <em v-if="verdict.options[0]?.reason" class="error-text">{{ verdict.options[0].reason }}</em>
            </button>
            <button
              type="button"
              class="decision-card"
              :disabled="!verdict.options[1]?.allowed"
              data-testid="confirm-forward-button"
              @click="openDecision('forward-next-resurvey')"
            >
              <strong>② 从回执送下一轮单独复勘</strong>
              <span>{{ verdict.options[1]?.note }}</span>
              <em v-if="verdict.options[1]?.reason" class="error-text">{{ verdict.options[1].reason }}</em>
            </button>
          </div>

          <div
            v-if="verdict.alreadyForwarded || verdict.alreadySigned || selectedReceipt?.status === '已转下一轮复勘'"
            class="sign-box"
            data-testid="sign-box"
          >
            <h4>下一轮复勘实际经办人签收</h4>
            <p class="small">
              复勘工作 <b>{{ verdict.nextResurvey.workNo }}</b> · 实际经办人：
              <b data-testid="next-handler">{{ verdict.nextResurvey.handler || '未指定' }}</b>
              <template v-if="verdict.alreadySigned"> · 已签收完成</template>
            </p>
            <div class="sign-row">
              <input v-model="signActor" data-testid="sign-actor" :placeholder="`经办人姓名（应为 ${verdict.nextResurvey.handler ?? '实际经办人'}）`" />
              <button class="btn primary" data-testid="sign-resurvey-button" type="button" @click="doSign">经办人签收复勘</button>
            </div>
          </div>

          <p v-if="message" class="rec-message" :class="{ error: messageError }" role="status" data-testid="recording-message">
            {{ message }}
          </p>
        </template>
        <p v-else class="muted">请从左侧选择一份录音续交回执进行核对。</p>
      </div>
    </div>

    <div class="rec-grid bottom-grid">
      <div class="rec-panel">
        <div class="panel-title"><h3>值班确认台账</h3></div>
        <div class="ledger" data-testid="confirmation-ledger">
          <article v-for="item in bundle.confirmations" :key="`${item.confirmationNo}-${item.at}`" class="ledger-item">
            <strong>{{ item.confirmationNo }} · {{ kindLabel(item.kind) }}</strong>
            <p>{{ item.message }}</p>
            <small>{{ item.at }} · 提交人 {{ item.actor }}<template v-if="item.authorizer"> · 授权人 {{ item.authorizer }}</template></small>
          </article>
          <p v-if="!bundle.confirmations.length" class="muted">尚未提交值班确认；在上方核对回执后选择对应去向。</p>
        </div>
      </div>

      <div class="rec-panel" data-testid="reconcile-panel">
        <div class="panel-title">
          <h3>与值班办理实际接收对账</h3>
          <span class="badge" :class="reconcile.aligned ? 'ok' : 'bad'" data-testid="reconcile-badge">
            {{ reconcile.aligned ? '接收对得上' : '存在不一致' }}
          </span>
        </div>
        <ul class="recon-list">
          <li v-for="match in reconcile.matches" :key="match.receiptNo" :data-testid="`recon-${match.receiptNo}`">
            <b>{{ match.receiptNo }}</b>（{{ match.state }}）：{{ match.detail }}
          </li>
        </ul>
        <p class="small muted" data-testid="pending-summary">
          仍未交回 / 未办结材料 {{ reconcile.pendingMaterials.length }} 份；未录完片段 {{ reconcile.fragments.length }} 份已隔离，不进入正式复勘。
        </p>
        <p v-if="lastResumeAt" class="small muted">本次进入 / 恢复读取时间：{{ lastResumeAt }}</p>
      </div>
    </div>

    <div v-if="decisionModal" class="modal-backdrop" data-testid="decision-modal" @click.self="decisionModal = null">
      <form class="modal rec-modal" data-testid="decision-form" @submit.prevent="submitDecision">
        <h3>{{ decisionModal.kind === 'supplement-current' ? '提交确认：作为当前复核补证' : '提交确认：转下一轮单独复勘' }}</h3>
        <p class="muted">
          <template v-if="decisionModal.kind === 'supplement-current'">
            核对回执 {{ decisionModal.receiptNo }}：完整录音可完成通报 {{ verdict?.noticeNo }} 当前复核的补件，原文字风险结论保持不变。
          </template>
          <template v-else>
            回执 {{ decisionModal.receiptNo }} 转入下一轮单独复勘工作 {{ verdict?.nextResurvey.workNo }}，提交后须等待实际经办人
            {{ verdict?.nextResurvey.handler ?? '（未指定）' }} 用完整音频核验签收。
          </template>
        </p>
        <label class="create-field">
          <span>值班提交人</span>
          <input v-model="decisionActor" data-testid="decision-actor" />
        </label>
        <label class="create-field">
          <span>原复核调度人（授权）</span>
          <input v-model="decisionAuthorizer" data-testid="decision-authorizer" />
        </label>
        <label class="create-field">
          <span>确认备注</span>
          <input v-model="decisionNote" data-testid="decision-note" placeholder="可选" />
        </label>
        <p v-if="modalError" class="error-text" data-testid="decision-error">{{ modalError }}</p>
        <div class="page-actions">
          <button class="btn" type="button" @click="decisionModal = null">取消</button>
          <button class="btn primary" data-testid="decision-submit" type="submit">提交对应确认</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'

import {
  getHandoverBundle,
  reuploadSameRecording,
  resetRecordingScenarioData,
  signNextResurvey,
  submitHandoverDecision,
  submitRecording,
} from '@/api/recording-service'
import {
  evaluateReceipt,
  findTextByNotice,
  normalizeNoticeNo,
  domainSnapshot,
  reconcileHandover as reconcileBundle,
  type DecisionKind,
  type HandoverBundle,
} from '@/domain/recording'

const route = useRoute()

const bundle = ref<HandoverBundle>(getHandoverBundle())
const noticeInput = ref(String(route.query.notice ?? '208'))
const selectedNo = ref(String(route.query.receipt ?? 'LY-208-01'))
const message = ref('')
const messageError = ref(false)
const modalError = ref('')
const lastResumeAt = ref('')
const signActor = ref('周凯')

const decisionModal = ref<{ kind: DecisionKind; receiptNo: string } | null>(null)
const decisionActor = ref('周凯')
const decisionAuthorizer = ref('何涛')
const decisionNote = ref('')

const reg = reactive({
  noticeNo: '208',
  title: '',
  durationSec: 16,
  complete: true,
  fingerprint: '',
})

const text = computed(() => findTextByNotice(bundle.value.texts, noticeInput.value))
const selectedReceipt = computed(() => bundle.value.receipts.find((row) => row.receiptNo === selectedNo.value) ?? null)
const verdict = computed(() => (selectedNo.value ? evaluateReceipt(bundle.value, selectedNo.value) : null))
const reconcile = computed(() => reconcileBundle(bundle.value))
const snapshot = computed(() => domainSnapshot(bundle.value))

const statCards = computed(() => [
  { label: '待值班核对', value: snapshot.value.awaitingDuty },
  { label: '完整录音', value: snapshot.value.completeReceipts },
  { label: '未录完片段', value: snapshot.value.incompleteFragments },
  { label: '已补证当前复核', value: snapshot.value.supplemented },
  { label: '转复勘待经办', value: snapshot.value.forwarded },
  { label: '复勘已签收', value: snapshot.value.signed },
])

function stringOf(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function shortFp(fp: string): string {
  if (!fp) return '—'
  return fp.length > 22 ? `${fp.slice(0, 10)}…${fp.slice(-8)}` : fp
}

function kindLabel(kind: string): string {
  if (kind === 'supplement-current') return '当前复核补证确认'
  if (kind === 'forward-next-resurvey') return '转下一轮单独复勘确认'
  if (kind === 'resurvey-signoff') return '复勘经办人签收'
  return kind
}

function notify(text: string, error = false) {
  message.value = text
  messageError.value = error
}

function reload() {
  bundle.value = getHandoverBundle()
  lastResumeAt.value = new Date().toLocaleString('zh-CN', { hour12: false })
  if (!bundle.value.receipts.some((row) => row.receiptNo === selectedNo.value)) {
    selectedNo.value = bundle.value.receipts[0]?.receiptNo ?? ''
  }
}

function readNotice() {
  const normalized = normalizeNoticeNo(noticeInput.value)
  if (!normalized) {
    notify('请输入要回读的通报号', true)
    return
  }
  noticeInput.value = normalized
  const target = findTextByNotice(bundle.value.texts, normalized)
  if (target) {
    const primary = bundle.value.receipts.find((row) => normalizeNoticeNo(row.noticeNo) === normalized)
    if (primary) selectedNo.value = primary.receiptNo
    notify(`已按原通报号 ${normalized} 回读文字核查结论`)
  } else {
    notify(`未按通报号 ${normalized} 回读到文字核查`, true)
  }
}

function selectReceipt(receiptNo: string) {
  selectedNo.value = receiptNo
  message.value = ''
  messageError.value = false
}

function applyOutcome(result: { ok: boolean; message: string }) {
  reload()
  notify(result.message, !result.ok)
}

function reuploadSelected() {
  if (!selectedNo.value) return
  const result = reuploadSameRecording(selectedNo.value, { actor: decisionActor.value || '现场' })
  applyOutcome(result)
}

function onFilePicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!reg.fingerprint) reg.fingerprint = `file:${file.name}:${file.size}:${file.lastModified}`
  const url = URL.createObjectURL(file)
  const audio = new Audio()
  audio.preload = 'metadata'
  audio.onloadedmetadata = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      reg.durationSec = Math.round(audio.duration)
    }
    URL.revokeObjectURL(url)
  }
  audio.onerror = () => URL.revokeObjectURL(url)
  audio.src = url
}

function registerRecording() {
  if (!reg.noticeNo.trim()) {
    notify('请填写通报号', true)
    return
  }
  const result = submitRecording({
    通报编号: reg.noticeNo.trim(),
    录音名称: reg.title.trim() || `${reg.noticeNo.trim()} 通报录音`,
    时长秒: Number(reg.durationSec) || 0,
    完整: reg.complete,
    音频指纹: reg.fingerprint.trim() || undefined,
    actor: decisionActor.value || '现场核查员',
  })
  if (result.ok && result.data?.receiptNo) {
    selectedNo.value = result.data.receiptNo
    reg.title = ''
    reg.fingerprint = ''
  }
  applyOutcome(result)
}

function openDecision(kind: DecisionKind) {
  if (!selectedNo.value) return
  modalError.value = ''
  decisionModal.value = { kind, receiptNo: selectedNo.value }
  decisionActor.value = verdict.value?.nextResurvey.handler || '周凯'
  decisionAuthorizer.value = verdict.value?.authorization?.authorizer || '何涛'
  decisionNote.value = ''
}

function submitDecision() {
  if (!decisionModal.value) return
  modalError.value = ''
  const result = submitHandoverDecision({
    receiptNo: decisionModal.value.receiptNo,
    decision: decisionModal.value.kind,
    actor: decisionActor.value.trim(),
    authorizer: decisionAuthorizer.value.trim(),
    note: decisionNote.value.trim(),
  })
  if (!result.ok) {
    modalError.value = result.message
    return
  }
  decisionModal.value = null
  applyOutcome(result)
}

function doSign() {
  if (!selectedNo.value) return
  const result = signNextResurvey({ receiptNo: selectedNo.value, actor: signActor.value.trim() })
  applyOutcome(result)
}

function resetScenario() {
  bundle.value = resetRecordingScenarioData()
  noticeInput.value = '208'
  selectedNo.value = 'LY-208-01'
  signActor.value = '周凯'
  message.value = '已重置为 208 通报场景：16 秒完整复核录音、旧手机未录完片段与已领取的下一轮复勘工作'
  messageError.value = false
}

function handleVisibility() {
  if (document.visibilityState === 'visible') reload()
}

onMounted(() => {
  reload()
  window.addEventListener('visibilitychange', handleVisibility)
  window.addEventListener('pageshow', reload)
})

onUnmounted(() => {
  window.removeEventListener('visibilitychange', handleVisibility)
  window.removeEventListener('pageshow', reload)
})
</script>

<style scoped>
.rec-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.rec-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px 18px;
}
.panel-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.panel-title h3 {
  margin: 0;
  font-size: 16px;
}
.badge {
  display: inline-block;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.badge.ok {
  background: #e3f2e8;
  color: #17603a;
}
.badge.bad {
  background: #fde7e7;
  color: #a22b28;
}
.badge.warn {
  background: #fdf0dd;
  color: #9a5b12;
}
.muted {
  color: var(--muted);
}
.small {
  font-size: 12px;
}
.ok-text {
  color: #17603a;
}
.error-text {
  color: #b42318;
}
.rec-notice-bar {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  flex-wrap: wrap;
}
.notice-field {
  flex: 1;
  min-width: 260px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
  font-weight: 600;
}
.notice-field input {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 9px 10px;
}
.text-card {
  margin-top: 14px;
  border: 1px solid #b9d6c4;
  background: #f4faf6;
  border-radius: 10px;
  padding: 14px 16px;
}
.text-card-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}
.text-card h3 {
  margin: 10px 0 6px;
  font-size: 17px;
}
.conclusion {
  margin: 0 0 8px;
  line-height: 1.75;
  white-space: pre-wrap;
}
.rec-grid {
  display: grid;
  grid-template-columns: minmax(340px, 460px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.bottom-grid {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}
.receipt-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 420px;
  overflow-y: auto;
  padding-right: 4px;
}
.receipt-card {
  text-align: left;
  width: 100%;
  border: 1px solid var(--border);
  background: #fbfdfb;
  border-radius: 10px;
  padding: 10px 12px;
  cursor: pointer;
  min-height: 0;
  color: inherit;
  font: inherit;
}
.receipt-card:hover {
  border-color: #708c70;
}
.receipt-card.active {
  border-color: #175849;
  box-shadow: 0 0 0 2px rgb(23 88 73 / 18%);
  background: #f1f7f2;
}
.receipt-card.fragment {
  border-style: dashed;
  background: #fff8f5;
}
.rc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.rc-meta {
  font-size: 13px;
  margin-top: 4px;
  color: #33483f;
  overflow-wrap: anywhere;
}
.register-form {
  margin-top: 14px;
  border-top: 1px dashed var(--border);
  padding-top: 12px;
}
.register-form h4 {
  margin: 0 0 8px;
  font-size: 14px;
}
.reg-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 10px;
}
.reg-grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
  font-weight: 600;
}
.reg-grid label.wide {
  grid-column: 1 / -1;
}
.reg-grid label.check-line {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  justify-content: flex-start;
  font-size: 13px;
  color: #1f2937;
}
.reg-grid input[type='text'],
.reg-grid input:not([type]) {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 7px 9px;
}
.reg-grid input[type='number'],
.reg-grid input[type='file'] {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 6px 8px;
  background: #fff;
}
.verdict-line {
  margin: 6px 0 10px;
  font-size: 14px;
}
.block-list {
  margin: 0 0 10px;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
}
.conflict-banner {
  border: 1px solid #e0b36b;
  background: #fff7e8;
  border-radius: 10px;
  padding: 10px 14px;
  margin: 10px 0;
}
.conflict-banner p {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.65;
}
.review-readback {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
  font-size: 13px;
  background: #eef4f0;
  border-radius: 8px;
  padding: 9px 12px;
  margin: 10px 0;
}
.decision-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin: 12px 0;
}
.decision-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  border: 1px solid #9fc3b2;
  background: #f6fbf8;
  border-radius: 10px;
  padding: 12px;
  cursor: pointer;
  font: inherit;
  color: inherit;
  min-height: 40px;
}
.decision-card:hover:not(:disabled) {
  border-color: #175849;
  box-shadow: 0 2px 10px rgb(23 88 73 / 12%);
}
.decision-card:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.decision-card strong {
  font-size: 14px;
  color: #163e32;
}
.decision-card span {
  font-size: 12.5px;
  line-height: 1.6;
  color: #40564d;
}
.decision-card em {
  font-style: normal;
  font-size: 12px;
}
.sign-box {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  background: #f8faf9;
  margin-top: 10px;
}
.sign-box h4 {
  margin: 0 0 6px;
  font-size: 14px;
}
.sign-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
}
.sign-row input {
  flex: 1;
  min-width: 160px;
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px 10px;
}
.rec-message {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #e7f3ec;
  color: #17603a;
  font-size: 13px;
  line-height: 1.6;
}
.rec-message.error {
  background: #fdecec;
  color: #a22b28;
}
.ledger {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 360px;
  overflow-y: auto;
}
.ledger-item {
  border-left: 3px solid #708c70;
  background: #f8faf8;
  border-radius: 0 8px 8px 0;
  padding: 8px 12px;
}
.ledger-item p {
  margin: 4px 0;
  font-size: 13px;
  line-height: 1.6;
}
.ledger-item small {
  color: var(--muted);
}
.recon-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  line-height: 1.6;
}
.rec-modal {
  width: min(620px, 100%);
}
@media (max-width: 980px) {
  .rec-grid,
  .bottom-grid {
    grid-template-columns: 1fr;
  }
  .decision-grid {
    grid-template-columns: 1fr;
  }
}
</style>
