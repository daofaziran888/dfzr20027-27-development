/**
 * 录音续交服务：把纯领域规则（src/domain/recording.ts）与分开持久化的
 * 存储层（src/data/recording-store.ts）接起来。Vue 页面只依赖这里的函数。
 */
import { recordingStore, resetRecordingScenario } from '@/data/recording-store'
import * as recording from '@/domain/recording'
import type {
  ActionOutcome,
  AudioReceipt,
  DecisionParams,
  HandoverBundle,
  HandoverConfirmation,
  ReceiptVerdict,
  ReconcileResult,
  SignOffParams,
  SubmitRecordingInput,
} from '@/domain/recording'

export type {
  HandoverBundle,
  HandoverConfirmation,
  AudioReceipt,
  ReceiptVerdict,
  ReconcileResult,
  DecisionParams,
  SignOffParams,
  SubmitRecordingInput,
  ActionOutcome,
}

export function getHandoverBundle(): HandoverBundle {
  return recordingStore.load()
}

export function saveHandoverBundle(bundle: HandoverBundle): void {
  recordingStore.save(bundle)
}

/** 按原通报号回读文字核查结论（默认 208）。 */
export function readTextConclusion(noticeNo: string | number = recording.NOTICE_208) {
  const bundle = recordingStore.load()
  return recording.findTextByNotice(bundle.texts, noticeNo)
}

/** 打开录音续交回执并核对去向。 */
export function openReceipt(receiptNo: string): ReceiptVerdict {
  const bundle = recordingStore.load()
  return recording.evaluateReceipt(bundle, receiptNo)
}

/** 按通报号核对其主回执（值班台从「值班安排」带 208 进入时使用）。 */
export function evaluateNotice(noticeNo: string | number = recording.NOTICE_208): ReceiptVerdict {
  const bundle = recordingStore.load()
  return recording.evaluateNotice(bundle, noticeNo)
}

export function evaluateReceipt(receiptRef: string | AudioReceipt): ReceiptVerdict {
  const bundle = recordingStore.load()
  return recording.evaluateReceipt(bundle, receiptRef)
}

/** 接收新短录音；同一段真录音重传会复用原接收编号。 */
export function submitRecording(input: SubmitRecordingInput): ActionOutcome<{ receiptNo: string; reused: boolean }> {
  const bundle = recordingStore.load()
  const result = recording.submitAudioReceipt(bundle, input)
  if (result.ok && result.bundle) recordingStore.save(result.bundle)
  return result as ActionOutcome<{ receiptNo: string; reused: boolean }>
}

/** 从原编号再次续交同一段录音（锁屏恢复 / 重传场景）。 */
export function reuploadSameRecording(
  receiptNo: string,
  options: { actor?: string; note?: string } = {},
): ActionOutcome<{ receiptNo: string; reused: boolean }> {
  const bundle = recordingStore.load()
  const result = recording.reuploadSameRecording(bundle, receiptNo, options)
  if (result.ok && result.bundle) recordingStore.save(result.bundle)
  return result as ActionOutcome<{ receiptNo: string; reused: boolean }>
}

/** 值班台提交核对确认：当前复核补证 或 转下一轮单独复勘。 */
export function submitHandoverDecision(params: DecisionParams): ActionOutcome<HandoverConfirmation> {
  const bundle = recordingStore.load()
  const result = recording.confirmDecision(bundle, params)
  if (result.ok && result.bundle) recordingStore.save(result.bundle)
  return result as ActionOutcome<HandoverConfirmation>
}

/** 下一轮复勘实际经办人签收（完整音频 + 经办人身份双校验）。 */
export function signNextResurvey(params: SignOffParams): ActionOutcome<HandoverConfirmation> {
  const bundle = recordingStore.load()
  const result = recording.signResurvey(bundle, params)
  if (result.ok && result.bundle) recordingStore.save(result.bundle)
  return result as ActionOutcome<HandoverConfirmation>
}

/** 与值班办理的实际接收对账。 */
export function reconcileHandover(): ReconcileResult {
  return recording.reconcileHandover(recordingStore.load())
}

/** 恢复前台 / 重新进入时仍未交回的材料。 */
export function pendingMaterials(): AudioReceipt[] {
  return recording.pendingReceipts(recordingStore.load().receipts)
}

export function recordingSnapshot() {
  return recording.domainSnapshot(recordingStore.load())
}

/** 重置回题目给定的 208 场景（演示 / 回归用）。 */
export function resetRecordingScenarioData(): HandoverBundle {
  return resetRecordingScenario()
}

export { recording }
