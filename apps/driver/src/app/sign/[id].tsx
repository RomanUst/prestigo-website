import { useKeepAwake } from 'expo-keep-awake'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'

import { signFontSize } from '@/core/trip-view'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'
import { S } from '@/strings'
import { Button, Words } from '@/ui/kit'
import { color, space } from '@/ui/theme'
import { Wordmark } from '@/ui/wordmark'

/** The board to hold up: the phone is turned on its side, the name fills it, the screen stays on. */
export default function SignScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const feed = driver.trip(id)
  const { data } = useWatched(feed)
  const { width, height } = useWindowDimensions()
  useKeepAwake('sign')
  useEffect(() => {
    if (feed.get().data === null) void feed.refresh()
  }, [feed])

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'))
  const text = data?.trip?.nameSign?.trim()
  if (!text) {
    return (
      <View style={styles.paper}>
        <Words>{S.sign.notAvailable}</Words>
        <Button kind="plain" label={S.common.close} onPress={close} />
      </View>
    )
  }

  const long = height - space.xxl * 2
  const short = width - space.m * 2
  return (
    <Pressable
      style={styles.paper}
      onPress={close}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={S.sign.hint}
    >
      <View style={[styles.turned, { width: long, height: short }]}>
        <Wordmark large />
        <View style={styles.name}>
          <Text allowFontScaling={false} style={[styles.ink, { fontSize: signFontSize(text, long, short - 110) }]}>
            {text}
          </Text>
        </View>
        <Words as="label" ink={color.muted} maxFontSizeMultiplier={1.2} style={styles.center}>
          {S.sign.hint}
        </Words>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  paper: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m, backgroundColor: color.card },
  turned: { transform: [{ rotate: '90deg' }], justifyContent: 'space-between' },
  name: { flex: 1, justifyContent: 'center' },
  ink: { color: color.text, fontWeight: '600', textAlign: 'center' },
  center: { textAlign: 'center' },
})
