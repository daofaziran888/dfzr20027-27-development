/**
 * 录音续交流程的本地持久化。
 *
 * 关键约定：文字观察（按通报号送出的文字核查结论）与音频回执分别持久化到
 * 不同的 localStorage 键，互不覆盖；值班工作与确认台账再各占一个键。
 * 页面恢复前台 / 重新进入时重新读取，仍未交回的材料可以从原接收编号续交或复查。
 *
 * 浏览器里使用 window.localStorage；在 vitest(node) 等无 localStorage 环境下
 * 退化为进程内内存存储，也可以通过 createRecordingStore(customStorage) 注入。
 */
import { createScenarioBundle, type HandoverBundle } from '@/domain/recording'

export const TEXT_STORE_KEY = 'flood-control-patrol:text-observations'
export const AUDIO_STORE_KEY = 'flood-control-patrol:audio-receipts'
export const DUTY_WORK_STORE_KEY = 'flood-control-patrol:duty-works'
export const CONFIRMATION_STORE_KEY = 'flood-control-patrol:handover-confirmations'

export const RECORDING_STORAGE_KEYS = {
  text: TEXT_STORE_KEY,
  audio: AUDIO_STORE_KEY,
  dutyWorks: DUTY_WORK_STORE_KEY,
  confirmations: CONFIRMATION_STORE_KEY,
} as const

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

function globalStorage(): StorageLike | null {
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage
    if (candidate && typeof candidate.getItem === 'function' && typeof candidate.setItem === 'function') {
      return candidate
    }
  } catch {
    // 某些沙箱环境访问 localStorage 会抛异常，走内存兜底。
  }
  return null
}

function readSlice<T>(storage: StorageLike, key: string, fallback: T): T {
  const raw = storage.getItem(key)
  if (raw === null || raw === undefined || raw === '') return cloneJson(fallback)
  try {
    return JSON.parse(raw) as T
  } catch {
    return cloneJson(fallback)
  }
}

function writeSlice<T>(storage: StorageLike, key: string, value: T): void {
  storage.setItem(key, JSON.stringify(value))
}

export interface RecordingStore {
  readonly storage: StorageLike
  load(): HandoverBundle
  save(bundle: HandoverBundle): void
  reset(): HandoverBundle
  clear(): void
}

/**
 * 创建一个录音续交存储。四个切片分开读写：
 * 文字结论 / 音频回执 / 值班工作 / 确认台账。
 */
export function createRecordingStore(customStorage?: StorageLike): RecordingStore {
  const storage: StorageLike = customStorage ?? globalStorage() ?? memoryStorage()

  function load(): HandoverBundle {
    const seed = createScenarioBundle()
    return {
      texts: readSlice(storage, TEXT_STORE_KEY, seed.texts),
      receipts: readSlice(storage, AUDIO_STORE_KEY, seed.receipts),
      works: readSlice(storage, DUTY_WORK_STORE_KEY, seed.works),
      confirmations: readSlice(storage, CONFIRMATION_STORE_KEY, seed.confirmations),
    }
  }

  function save(bundle: HandoverBundle): void {
    writeSlice(storage, TEXT_STORE_KEY, bundle.texts)
    writeSlice(storage, AUDIO_STORE_KEY, bundle.receipts)
    writeSlice(storage, DUTY_WORK_STORE_KEY, bundle.works)
    writeSlice(storage, CONFIRMATION_STORE_KEY, bundle.confirmations)
  }

  function reset(): HandoverBundle {
    const seed = createScenarioBundle()
    save(seed)
    return cloneJson(seed)
  }

  function clear(): void {
    for (const key of Object.values(RECORDING_STORAGE_KEYS)) {
      storage.removeItem?.(key)
    }
  }

  return { storage, load, save, reset, clear }
}

/** 应用默认单例（浏览器 localStorage，node 下内存）。 */
export const recordingStore: RecordingStore = createRecordingStore()

/** 测试 / 演示用：把默认单例重置回 208 场景种子。 */
export function resetRecordingScenario(): HandoverBundle {
  return recordingStore.reset()
}
