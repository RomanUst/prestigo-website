import { useRouter } from 'expo-router'
import { useEffect } from 'react'

import type { Offer } from '@shared/driver-api'

import { offerPassengerLine, savedLine } from '@/core/lists'
import { driver } from '@/platform/driver'
import { useNow, useRefresh, useSeen, useWatched } from '@/platform/hooks'
import { S } from '@/strings'
import { Badge, Button, Card, LoadFailed, Notice, Problem, Row, Screen, Sheet, Spinner, Words } from '@/ui/kit'
import { color, tone } from '@/ui/theme'

const BANNER_MS = 8_000

const offerIds = (offers: Offer[] | null) => offers?.map(offer => offer.assignmentId) ?? []

export default function OffersScreen() {
  const router = useRouter()
  const { data, failed, loadedAt } = useWatched(driver.offers)
  const { dialog, sending, error, banner, gone } = useWatched(driver.answers)
  const now = useNow()
  useRefresh(driver.refresh)
  useSeen('offers', data, offerIds(data))

  useEffect(() => {
    if (banner === null || banner.tone === 'warn') return
    const timer = setTimeout(driver.answers.clearBanner, BANNER_MS)
    return () => clearTimeout(timer)
  }, [banner])

  const offers = data?.filter(offer => !gone.includes(offer.assignmentId)) ?? null
  const rideId = banner?.openRideId

  return (
    <Screen top onPull={driver.refresh}>
      <Words as="display">{S.tabs.offers}</Words>
      <Words ink={color.muted}>{S.offers.intro}</Words>

      {banner ? (
        <Notice kind={banner.tone} say={banner.text}>
          <Words ink={tone[banner.tone].text}>{banner.text}</Words>
          {rideId ? (
            <Button
              kind="plain"
              label={S.offers.openRide}
              onPress={() => router.push({ pathname: '/ride/[id]', params: { id: rideId } })}
            />
          ) : null}
        </Notice>
      ) : null}

      {offers === null ? (
        failed ? <LoadFailed onRetry={() => void driver.refresh()} /> : <Spinner />
      ) : (
        <>
          {failed && loadedAt !== null ? <Notice kind="warn">{savedLine(loadedAt, now)}</Notice> : null}
          {offers.length === 0 ? (
            <Card>
              <Words as="heading">{S.offers.empty}</Words>
              <Words ink={color.muted}>{S.offers.emptyBody}</Words>
            </Card>
          ) : (
            offers.map(offer => <OfferCard key={offer.assignmentId} offer={offer} />)
          )}
        </>
      )}

      {dialog ? (
        <Sheet
          title={dialog.answer === 'accepted' ? S.offers.acceptTitle : S.offers.declineTitle}
          yes={dialog.answer === 'accepted' ? S.offers.acceptYes : S.offers.declineYes}
          no={dialog.answer === 'accepted' ? S.common.notYet : S.offers.keep}
          onYes={() => void driver.answers.confirm()}
          onClose={driver.answers.cancel}
          sending={sending}
        >
          {dialog.answer === 'accepted' ? (
            <>
              <Words>{S.offers.acceptBody(S.offers.when(dialog.offer.dayLabel, dialog.offer.time))}</Words>
              {dialog.offer.feeLabel ? <Words as="strong">{S.offers.feeLine(dialog.offer.feeLabel)}</Words> : null}
            </>
          ) : (
            <Words>{S.offers.declineBody}</Words>
          )}
          {error ? <Problem text={error} /> : null}
        </Sheet>
      ) : null}
    </Screen>
  )
}

function OfferCard({ offer }: { offer: Offer }) {
  return (
    <Card>
      {offer.isTest ? <Badge label={S.test} kind="neutral" /> : null}
      <Words as="heading">{S.offers.when(offer.dayLabel, offer.time)}</Words>
      {offer.feeLabel ? <Row caption={S.offers.fee} lines={[offer.feeLabel]} /> : null}
      <Row caption={S.trip.pickup} lines={[offer.pickup]} />
      <Row caption={S.trip.dropoff} lines={[offer.dropoff]} />
      <Words ink={color.muted}>{offerPassengerLine(offer)}</Words>
      <Button label={S.offers.accept} onPress={() => driver.answers.ask(offer, 'accepted')} />
      <Button kind="plain" label={S.offers.decline} onPress={() => driver.answers.ask(offer, 'declined')} />
    </Card>
  )
}
