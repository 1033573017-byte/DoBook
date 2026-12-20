import { translate } from '../i18n/core'
import type { InterfaceLocale } from '../i18n/types'

export const OFFICIAL_HOMEPAGE_URL = 'https://github.com/1033573017-byte/DoBook'

export function getOfficialHomepageOpenError(locale: InterfaceLocale): string {
  return translate(locale, 'error.officialHomepageOpenFailed')
}
