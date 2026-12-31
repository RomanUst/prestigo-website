import { describe, expect, it } from 'vitest'

import { cachesFolder } from '@/apps/driver/src/core/folders'
import {
  offerPassengerLine,
  offersBadge,
  profileCounts,
  profileRows,
  rideRowText,
  savedLine,
  shiftMonth,
} from '@/apps/driver/src/core/lists'

import { row } from './fixtures/driver-app/core'

describe('lists', () => {
  it('counts offers up to nine', () => {
    expect([0, 1, 9, 10, 40].map(offersBadge)).toEqual([null, '1', '9', '9+', '9+'])
  })

  it('says when the shown data was saved', () => {
    const saved = Date.parse('2027-01-10T13:32:00Z')
    expect(savedLine(saved, Date.parse('2027-01-10T20:00:00Z'))).toBe('No connection. Saved at 14:32.')
    expect(savedLine(saved, Date.parse('2027-01-11T06:00:00Z'))).toBe('No connection. Saved on Sun 10 Jan at 14:32.')
  })

  it('goes from month to month over the year', () => {
    expect([shiftMonth('2027-01', -1), shiftMonth('2026-12', 1), shiftMonth('2027-05', 1)]).toEqual([
      '2026-12', '2027-01', '2027-06',
    ])
  })

  it('shows the badge, the test mark and the plate', () => {
    expect(rideRowText(row({ badge: 'en_route', plate: 'TEST 123' }))).toEqual({
      name: 'Test trip, Ride at 10:00',
      badges: [{ label: 'En route', tone: 'info' }, { label: 'TEST', tone: 'neutral' }],
      meta: 'Testa · TEST 123 · Business Class',
    })
    expect(rideRowText(row({ isTest: false, firstName: '' }))).toEqual({
      name: 'Ride at 10:00', badges: [], meta: 'Pending · Business Class',
    })
  })

  it.each(['something_new', 'constructor', 'toString'])('leaves out the unknown badge %s', badge => {
    expect(rideRowText(row({ badge, isTest: false })).badges).toEqual([])
  })

  it('writes the passenger line of an offer', () => {
    const offer = {
      assignmentId: 'a', pickupDate: '2027-01-10', dayLabel: 'Sun 10 Jan', time: '10:00', pickup: 'A', dropoff: 'B',
      firstName: 'Testa', vehicleLabel: 'First Class', feeLabel: null, isTest: false,
    }
    expect(offerPassengerLine(offer)).toBe('Passenger Testa · First Class')
    expect(offerPassengerLine({ ...offer, firstName: '' })).toBe('First Class')
  })

  it('shows the profile with a sign for what is missing', () => {
    const me = {
      name: 'Example Driver', phone: null, email: 'driver@example.com', vehicle: null, plate: null,
      ridesCompleted: 0, offersAcceptedPercent: null,
    }
    expect(profileRows(me).map(item => item.value)).toEqual(['—', 'driver@example.com', '—', 'Pending'])
    expect(profileCounts(me).map(item => item.value)).toEqual(['0', '—'])
    expect(profileCounts({ ...me, ridesCompleted: 12, offersAcceptedPercent: 0 }).map(item => item.value)).toEqual(['12', '0%'])
  })

  it('keeps the rides out of the folder that iCloud copies', () => {
    expect(cachesFolder('/var/mobile/Data/Application/X/Documents/SQLite')).toBe(
      '/var/mobile/Data/Application/X/Library/Caches/SQLite',
    )
    expect(cachesFolder('/somewhere/else')).toBeNull()
  })
})
