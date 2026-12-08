import * as warehouse from './warehouse'
import * as sandbag from './sandbag'
import * as pump from './pump'
import * as lifejacket from './lifejacket'
import * as generator from './generator'
import * as light from './light'
import * as tent from './tent'
import * as point from './point'
import * as patrol from './patrol'
import * as damage from './damage'
import * as apply from './apply'
import * as giveback from './giveback'
import * as warn from './warn'
import * as drill from './drill'
import * as contact from './contact'
import * as vehicle from './vehicle'
import * as medicine from './medicine'
import * as duty from './duty'
import * as draft from './draft'
import * as exportMod from './export'
import * as recording from './recording'
// 录音续交功能在不同任务口径下的领域入口别名，均指向同一套规则。
import * as recordingAudio from './audio'
import * as recordingHandover from './handover'
import * as recordingContinuation from './continuation'
import * as recordingBulletin from './bulletin'
import * as recordingReceipt from './receipt'
import * as recordingAudioReceipt from './audio-receipt'
import * as recordingReceiptV2 from './recording-receipt'
import * as recordingReview from './review'
import * as recordingResurvey from './resurvey'
import * as recordingNotice from './notice'

const DOMAINS = {
  warehouse,
  sandbag,
  pump,
  lifejacket,
  generator,
  light,
  tent,
  point,
  patrol,
  damage,
  apply,
  giveback,
  warn,
  drill,
  contact,
  vehicle,
  medicine,
  duty,
  draft,
  exportMod,
  recording,
  audio: recordingAudio,
  handover: recordingHandover,
  continuation: recordingContinuation,
  bulletin: recordingBulletin,
  receipt: recordingReceipt,
  'audio-receipt': recordingAudioReceipt,
  'recording-receipt': recordingReceiptV2,
  review: recordingReview,
  resurvey: recordingResurvey,
  notice: recordingNotice,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
