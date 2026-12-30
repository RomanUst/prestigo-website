import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { PRIVACY_URL } from '@/config'
import { canVerify, resendClock } from '@/core/sign-in-form'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'
import { callOffice, openLink } from '@/platform/links'
import { S } from '@/strings'
import { Button, Field, Notice, Screen, Words } from '@/ui/kit'
import { color } from '@/ui/theme'
import { VersionLine } from '@/ui/version-line'
import { Wordmark } from '@/ui/wordmark'

export default function SignInScreen() {
  const [form] = useState(driver.signInForm)
  const state = useWatched(form)
  const session = useWatched(driver.session)
  const [now, setNow] = useState(Date.now)
  const clock = resendClock(state, now)

  useEffect(() => () => form.close(), [form])
  useEffect(() => {
    if (state.step !== 'code') return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [state.step, state.resendAt])

  return (
    <Screen top>
      <Wordmark />
      {session.phase === 'signed_out' && session.ended ? <Notice kind="info">{S.signIn.ended}</Notice> : null}

      {state.step === 'email' ? (
        <>
          <Words as="display">{S.signIn.heading}</Words>
          <Words ink={color.muted}>{S.signIn.intro}</Words>
          <Field
            key="email"
            label={S.signIn.email}
            value={state.email}
            onChangeText={form.setEmail}
            error={state.error}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="username"
            returnKeyType="send"
            maxLength={254}
            editable={state.busy === null}
            onSubmitEditing={() => void form.send()}
          />
          <Button
            label={state.busy === 'send' ? S.common.sending : S.signIn.sendCode}
            busy={state.busy === 'send'}
            onPress={() => void form.send()}
          />
        </>
      ) : (
        <>
          <Words as="display">{S.signIn.codeHeading}</Words>
          <Words ink={color.muted}>{S.signIn.codeIntro(state.email.trim())}</Words>
          {/* The key makes it a new field: only a new one takes the focus. */}
          <Field
            key="code"
            label={S.signIn.code}
            value={state.code}
            onChangeText={form.setCode}
            error={state.error}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            autoFocus
            editable={state.busy === null}
          />
          <Button
            label={state.busy === 'verify' ? S.signIn.submitting : S.signIn.submit}
            busy={state.busy === 'verify'}
            off={!canVerify(state)}
            onPress={() => void form.verify()}
          />
          {state.resent ? <Notice kind="ok">{S.signIn.resent}</Notice> : null}
          <Button
            kind="text"
            label={state.busy === 'resend' ? S.common.sending : clock === null ? S.signIn.resend : S.signIn.resendIn(clock)}
            off={clock !== null || state.busy !== null}
            onPress={() => void form.resend()}
          />
          <Button kind="text" label={S.signIn.otherEmail} off={state.busy !== null} onPress={form.otherEmail} />
        </>
      )}

      <View>
        <Words as="label" ink={color.muted}>
          {S.signIn.help}
        </Words>
        <Button kind="text" label={S.common.callOffice} onPress={callOffice} />
        <Button kind="text" label={S.common.privacy} onPress={() => void openLink(PRIVACY_URL)} />
        <VersionLine />
      </View>
    </Screen>
  )
}
