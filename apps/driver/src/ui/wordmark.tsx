import { S } from '@/strings'

import { Words } from './kit'
import { color } from './theme'

export function Wordmark({ large = false }: { large?: boolean }) {
  return (
    <Words
      as={large ? 'heading' : 'strong'}
      accessibilityRole="text"
      ink={color.link}
      style={{ letterSpacing: 6, textAlign: 'center' }}
      maxFontSizeMultiplier={1.2}
    >
      {S.wordmark}
    </Words>
  )
}
