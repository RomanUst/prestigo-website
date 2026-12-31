// The chat with the office. The only web view of the app: it shows the chat server's page and gets no token.
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'

import { CHAT_WAIT_MS, chatPage, chatSignal, identityScript, linkTarget, type HelpChat } from '@/core/help-chat'
import { driver } from '@/platform/driver'
import { callOffice, openLink } from '@/platform/links'
import { S } from '@/strings'
import { Button, Card, Problem, Screen, Spinner, Words } from '@/ui/kit'
import { color } from '@/ui/theme'

/** The bar above the page. The keyboard is measured from the top of the window. */
const HEADER = Platform.OS === 'ios' ? 44 : 56

export default function HelpScreen() {
  const { ride } = useLocalSearchParams<{ ride?: string }>()
  const [attempt, setAttempt] = useState(0)
  // Another try is another chat: nothing of the failed one goes along.
  return <Chat key={attempt} ride={ride ?? null} onRetry={() => setAttempt(attempt + 1)} />
}

function Chat({ ride, onRetry }: { ride: string | null; onRetry: () => void }) {
  const [chat, setChat] = useState<HelpChat | null>(null)
  const [state, setState] = useState<'opening' | 'open' | 'failed'>('opening')

  useEffect(() => {
    let left = false
    void driver.helpChat(ride).then(answer => {
      if (left) return
      if (answer === null || chatPage(answer) === null) setState('failed')
      else setChat(answer)
    })
    return () => {
      left = true
    }
  }, [ride])

  useEffect(() => {
    if (state !== 'opening') return
    const timer = setTimeout(() => setState('failed'), CHAT_WAIT_MS)
    return () => clearTimeout(timer)
  }, [state])

  if (state === 'failed') {
    return (
      <Screen>
        <Card>
          <Problem text={S.help.failed} />
          <Button label={S.common.callOffice} onPress={callOffice} />
          <Button kind="plain" label={S.common.tryAgain} onPress={onRetry} />
        </Card>
      </Screen>
    )
  }
  return (
    <View style={styles.fill}>
      {chat ? (
        <View
          style={styles.fill}
          pointerEvents={state === 'open' ? 'auto' : 'none'}
          accessibilityElementsHidden={state !== 'open'}
          importantForAccessibility={state === 'open' ? 'auto' : 'no-hide-descendants'}
        >
          <Page chat={chat} onState={setState} />
        </View>
      ) : null}
      {state === 'opening' ? (
        // Over the page: until the chat server knows the driver, a message would come from nobody.
        <View style={[StyleSheet.absoluteFill, styles.cover]}>
          <Spinner />
          <Words style={styles.center}>{S.help.opening}</Words>
        </View>
      ) : null}
    </View>
  )
}

function Page({ chat, onState }: { chat: HelpChat; onState: (state: 'opening' | 'open' | 'failed') => void }) {
  const insets = useSafeAreaInsets()
  const web = useRef<WebView<object>>(null)

  function onMessage({ nativeEvent }: WebViewMessageEvent) {
    const signal = chatSignal(chat, nativeEvent.url, nativeEvent.data)
    if (signal === 'loaded') {
      onState('opening')
      web.current?.injectJavaScript(identityScript(chat))
    } else if (signal !== null) onState(signal === 'ready' ? 'open' : 'failed')
  }

  /** Links of the chat, and files the office sent, open outside the app. */
  function leave(url: string) {
    if (linkTarget(chat, url) === 'outside') void openLink(url)
  }

  const failed = () => onState('failed')
  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={insets.top + HEADER}>
      <WebView<object>
        ref={web}
        source={{ uri: chatPage(chat) ?? 'about:blank' }}
        style={[styles.fill, { marginBottom: insets.bottom }]}
        // Nothing of the chat stays on the phone, and the next driver on it starts clean.
        incognito
        // Every address comes to the rule below. With a shorter list the package opens the others by itself.
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={request => {
          // A frame inside the page is not a link. Android does not tell, and gives the page's own links only.
          if (request.isTopFrame === false || linkTarget(chat, request.url) === 'stay') return true
          leave(request.url)
          return false
        }}
        onOpenWindow={({ nativeEvent }) => leave(nativeEvent.targetUrl)}
        mediaCapturePermissionGrantType="deny"
        onMessage={onMessage}
        onError={failed}
        onHttpError={({ nativeEvent }) => {
          // Android tells about every file of the page too.
          if (nativeEvent.url === chatPage(chat)) failed()
        }}
        onContentProcessDidTerminate={failed}
        onRenderProcessGone={failed}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.ground },
  cover: { backgroundColor: color.ground, justifyContent: 'center' },
  center: { textAlign: 'center' },
})
