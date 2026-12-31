// Some phone makers stop an app in the background, and its alerts with it. The
// way out is in the phone's settings, and it differs by maker (PUSH-03).
import { S } from '../strings'

const MAKERS: [RegExp, keyof typeof S.alerts.makers][] = [
  [/xiaomi|redmi|poco/i, 'xiaomi'],
  [/huawei|honor/i, 'huawei'],
  [/samsung/i, 'samsung'],
  [/oneplus/i, 'oneplus'],
  [/oppo|realme/i, 'oppo'],
  [/vivo|iqoo/i, 'vivo'],
]

/** The steps for this maker, or null when its phones need none. */
export function phoneHelp(maker: string | null): string[] | null {
  const known = MAKERS.find(([name]) => maker !== null && name.test(maker))
  return known === undefined ? null : [...S.alerts.makers[known[1]], S.alerts.lockInRecents]
}
