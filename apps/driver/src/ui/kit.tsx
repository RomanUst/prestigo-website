// The few parts all screens are made of.
import { useEffect, useState, type ReactNode } from 'react'
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { S } from '@/strings'

import { TARGET, TRIP_TARGET, color, radius, space, tone, type, type Tone, type TypeName } from './theme'

type WordsProps = TextProps & { as?: TypeName; ink?: string }

export function Words({ as = 'body', ink = color.text, style, ...rest }: WordsProps) {
  const header = as === 'heading' || as === 'display'
  return <Text accessibilityRole={header ? 'header' : undefined} {...rest} style={[type[as], { color: ink }, style]} />
}

/** The iPhone keeps a scrolling page off the clock, the tab bar and the keyboard by itself; on Android the page does it. */
const IOS = Platform.OS === 'ios'
/** The bar above a page on Android: the keyboard is measured from the top of the window, the page from below the bar. */
const HEADER = 56

/** Android reads a live region by itself, the iPhone has to be told. */
function useAnnounce(text: string | undefined) {
  useEffect(() => {
    if (IOS && text) AccessibilityInfo.announceForAccessibility(text)
  }, [text])
}

/** A scrolling page. `top`: the screen has no bar of its own above the page. */
export function Screen({ children, top = false, onPull }: { children: ReactNode; top?: boolean; onPull?: () => Promise<void> }) {
  const insets = useSafeAreaInsets()
  const [pulling, setPulling] = useState(false)
  async function pull() {
    setPulling(true)
    await onPull?.().catch(() => undefined)
    setPulling(false)
  }
  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding" enabled={!IOS} keyboardVerticalOffset={top ? 0 : insets.top + HEADER}>
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.page,
          { paddingTop: top && !IOS ? insets.top + space.m : space.m },
          { paddingBottom: IOS ? space.xxl : insets.bottom + space.xxl },
        ]}
        refreshControl={
          onPull ? <RefreshControl refreshing={pulling} onRefresh={() => void pull()} tintColor={color.main} /> : undefined
        }
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>
}

interface ButtonProps {
  label: string
  onPress: () => void
  kind?: 'main' | 'plain' | 'text'
  /** What a screen reader says, when the label alone is not enough. */
  name?: string
  hint?: string
  off?: boolean
  busy?: boolean
  tall?: boolean
}

export function Button({ label, onPress, kind = 'main', name, hint, off = false, busy = false, tall = false }: ButtonProps) {
  const disabled = off || busy
  const ink = kind === 'main' ? color.onMain : kind === 'text' ? color.link : color.text
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tall && styles.tall,
        kind === 'main' && styles.main,
        kind === 'plain' && styles.plain,
        disabled && styles.off,
        pressed && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator color={ink} /> : null}
      <Words as="strong" ink={ink} style={styles.center}>
        {label}
      </Words>
    </Pressable>
  )
}

export function Field({ label, error, ...input }: TextInputProps & { label: string; error?: string | null }) {
  return (
    <View style={styles.tight}>
      <Words as="label" ink={color.muted}>
        {label}
      </Words>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={color.muted}
        {...input}
        style={[styles.field, input.multiline && styles.lines, input.style]}
      />
      {error ? <Problem text={error} /> : null}
    </View>
  )
}

/** An error below what it belongs to. It is read aloud when it appears. */
export function Problem({ text }: { text: string }) {
  useAnnounce(text)
  return (
    <Words accessibilityRole="alert" accessibilityLiveRegion="polite" ink={tone.danger.text}>
      {text}
    </Words>
  )
}

interface NoticeProps {
  kind: Tone
  title?: string
  /** What is read aloud when it is neither the title nor the text itself. */
  say?: string
  children: ReactNode
}

export function Notice({ kind, title, say, children }: NoticeProps) {
  // A neutral notice is part of the page: it is read where it stands.
  useAnnounce(kind === 'neutral' ? undefined : (say ?? title ?? (typeof children === 'string' ? children : undefined)))
  const { ground, text } = tone[kind]
  return (
    <View style={[styles.notice, { backgroundColor: ground }]} accessibilityLiveRegion="polite">
      {title ? (
        <Words as="strong" ink={text}>
          {title}
        </Words>
      ) : null}
      {typeof children === 'string' ? <Words ink={text}>{children}</Words> : children}
    </View>
  )
}

export function Badge({ label, kind }: { label: string; kind: Tone }) {
  return (
    <View style={[styles.badge, { backgroundColor: tone[kind].ground }]}>
      <Words as="label" ink={tone[kind].text}>
        {label}
      </Words>
    </View>
  )
}

/** A caption with its lines below. */
export function Row({ caption, lines }: { caption: string; lines: string[] }) {
  return (
    <View accessible accessibilityLabel={`${caption}: ${lines.join(', ')}`}>
      <Words as="label" ink={color.muted}>
        {caption}
      </Words>
      {lines.map((line, index) => (
        <Words key={index} selectable>
          {line}
        </Words>
      ))}
    </View>
  )
}

/** Comes after 300 ms, so that a quick answer does not flash. */
export function Spinner() {
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 300)
    return () => clearTimeout(timer)
  }, [])
  return (
    <View style={styles.spinner}>
      {late ? <ActivityIndicator size="large" color={color.main} accessibilityLabel={S.common.loading} /> : null}
    </View>
  )
}

/** Nothing could be loaded and nothing is saved. */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <Card>
      <Problem text={S.common.loadFailed} />
      <Button label={S.common.tryAgain} kind="plain" onPress={onRetry} />
    </Card>
  )
}

interface SheetProps {
  title: string
  children?: ReactNode
  yes: string
  onYes: () => void
  /** Left out: the sheet has one button only. */
  no?: string
  onClose: () => void
  sending?: boolean
}

/** A question from the bottom of the screen. */
export function Sheet({ title, children, yes, onYes, no, onClose, sending = false }: SheetProps) {
  const insets = useSafeAreaInsets()
  const close = () => {
    if (!sending) onClose()
  }
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.veil}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.l }]} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.sheetPage} alwaysBounceVertical={false}>
            <Words as="heading">{title}</Words>
            {children}
            <Button label={yes} onPress={onYes} busy={sending} tall />
            {no ? <Button label={no} kind="plain" onPress={close} off={sending} /> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.ground },
  page: { paddingHorizontal: space.m, gap: space.m, flexGrow: 1 },
  card: {
    backgroundColor: color.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.m,
    gap: space.m,
  },
  button: {
    minHeight: TARGET,
    borderRadius: radius.button,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.s,
  },
  tall: { minHeight: TRIP_TARGET },
  main: { backgroundColor: color.main },
  plain: { borderWidth: 1, borderColor: color.strongLine },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
  center: { textAlign: 'center', flexShrink: 1 },
  tight: { gap: space.xs },
  field: {
    minHeight: TARGET,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.strongLine,
    borderRadius: radius.button,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    fontSize: type.body.fontSize,
    color: color.text,
  },
  lines: { minHeight: 96, textAlignVertical: 'top' },
  notice: { borderRadius: radius.card, padding: space.m, gap: space.s },
  badge: { borderRadius: radius.button, paddingHorizontal: space.s, paddingVertical: 2, alignSelf: 'flex-start' },
  spinner: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  veil: { flex: 1, justifyContent: 'flex-end', backgroundColor: color.veil },
  sheet: {
    maxHeight: '90%',
    backgroundColor: color.card,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
  },
  sheetPage: { padding: space.l, paddingBottom: 0, gap: space.m },
})
