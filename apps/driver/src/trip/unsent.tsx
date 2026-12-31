// What the driver has to know about his taps: not sent yet, or not taken.
import { useOutboxOf } from '@/trip/use-outbox'
import { noticeLines, unsentLine } from '@/core/trip-actions'
import { driver } from '@/platform/driver'
import { useNow } from '@/platform/hooks'
import { S } from '@/strings'
import { Button, Notice, Words } from '@/ui/kit'
import { tone } from '@/ui/theme'

/** The actions of one trip, or of all trips. */
export function UnsentCard({ assignmentId }: { assignmentId?: string }) {
  const { entries, unsafe } = useOutboxOf(assignmentId)
  const now = useNow()
  // The first attempt takes a moment: the card comes when it failed, or when the phone cannot keep the action.
  const waiting = entries.filter(entry => entry.attempts > 0)
  if (waiting.length === 0 && !unsafe) return null
  return (
    <Notice kind="warn" title={S.unsent.title}>
      {waiting.map(entry => (
        <Words key={entry.id} ink={tone.warn.text}>
          {unsentLine(entry, now)}
        </Words>
      ))}
      <Words ink={tone.warn.text}>{unsafe ? S.unsent.unsafe : S.unsent.body}</Words>
      <Button kind="plain" label={S.common.tryAgain} onPress={driver.outbox.retry} />
    </Notice>
  )
}

export function NoticeCards({ assignmentId }: { assignmentId?: string }) {
  const { notices } = useOutboxOf(assignmentId)
  const now = useNow()
  return notices.map(notice => (
    <Notice key={notice.id} kind={notice.kind === 'late' ? 'info' : 'danger'} title={S.notices.title}>
      {noticeLines(notice, now).map((line, index) => (
        <Words key={index} selectable ink={notice.kind === 'late' ? tone.info.text : tone.danger.text}>
          {line}
        </Words>
      ))}
      <Button kind="plain" label={S.notices.ok} onPress={() => void driver.outbox.dismiss(notice.id)} />
    </Notice>
  ))
}
