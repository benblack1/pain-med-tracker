import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const L = require('../schedule-logic.js')

const HR = 3600 * 1000

test('Kaia defaults use Ibuprofen 600mg/6h and Acetaminophen 600mg/4h with stool softener enabled', () => {
  const cfg = L.createDefaultSettings('Kaia')
  assert.equal(cfg.user, 'Kaia')
  assert.equal(cfg.doseIbu, 600)
  assert.equal(cfg.limitIbu, 2400)
  assert.equal(cfg.intervalIbuHours, 6)
  assert.equal(cfg.doseAceta, 600)
  assert.equal(cfg.limitAceta, 3600)
  assert.equal(cfg.intervalAcetaHours, 4)
  assert.equal(cfg.stoolSoftenerEnabled, true)
})

test('offset schedule: 8am Ibuprofen leaves Acetaminophen ready now and Ibuprofen at 2pm', () => {
  const cfg = L.createDefaultSettings('Kaia')
  const t8am = new Date(2026, 11, 12, 8, 0, 0).getTime()
  const logs = [{ time: t8am, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 }]

  const sched = L.computeScheduleState(logs, cfg, t8am + 30 * 60_000)
  assert.equal(sched.hero.mode, 'one-ready')
  assert.equal(sched.hero.nextMed, 'Acetaminophen')
  assert.equal(sched.hero.otherMed, 'Ibuprofen')
  assert.equal(sched.hero.otherAt, t8am + 6 * HR)
  assert.equal(sched.acetaminophen.isReady, true)
  assert.equal(sched.ibuprofen.isReady, false)
})

test('offset schedule: 8am Ibuprofen + 10am Acetaminophen unlock together at 2pm (Either)', () => {
  const cfg = L.createDefaultSettings('Kaia')
  const t8am = new Date(2026, 11, 12, 8, 0, 0).getTime()
  const t10am = new Date(2026, 11, 12, 10, 0, 0).getTime()
  const logs = [
    { time: t10am, user: 'Kaia', med: 'Acetaminophen', dose: 600, round: 1 },
    { time: t8am, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
  ]

  const sched = L.computeScheduleState(logs, cfg, t10am + 60 * 60_000)
  assert.equal(sched.hero.mode, 'waiting')
  assert.equal(sched.hero.nextMed, 'Either')
  assert.equal(sched.hero.nextAt, t8am + 6 * HR)
  assert.equal(sched.hero.countdownMs, 3 * HR)
})

test('offset schedule: 2pm both taken unlocks Acetaminophen first at 6pm, Ibuprofen at 8pm', () => {
  const cfg = L.createDefaultSettings('Kaia')
  const t2pm = new Date(2026, 11, 12, 14, 0, 0).getTime()
  const logs = [
    { time: t2pm, user: 'Kaia', med: 'Acetaminophen', dose: 600, round: 1 },
    { time: t2pm, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
  ]

  const sched = L.computeScheduleState(logs, cfg, t2pm + 1 * HR)
  assert.equal(sched.hero.mode, 'waiting')
  assert.equal(sched.hero.nextMed, 'Acetaminophen')
  assert.equal(sched.hero.nextAt, t2pm + 4 * HR)
  assert.equal(sched.hero.otherMed, 'Ibuprofen')
  assert.equal(sched.hero.otherAt, t2pm + 6 * HR)
})

test('24-hour max limit blocks Ibuprofen after 2400mg until oldest dose expires at +24h', () => {
  const cfg = L.createDefaultSettings('Kaia')
  const t0 = new Date(2026, 11, 12, 0, 0, 0).getTime()
  const logs = [
    { time: t0 + 18 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0 + 12 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0 + 6 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
  ]

  // At +24h after t0, t0 dose expires -> back to 1800mg -> ready again; at +23h still blocked
  const blocked = L.computeScheduleState(logs, cfg, t0 + 23 * HR)
  assert.equal(blocked.ibuprofen.total24h, 2400)
  assert.equal(blocked.ibuprofen.atLimit, true)
  assert.equal(blocked.ibuprofen.isReady, false)
  assert.equal(blocked.ibuprofen.blockedByLimit, false) // 18h+6h === 24h!

  // If spaced 5h apart (0, 5, 10, 15h), cooldown finishes at 21h while 24h limit doesn't clear until 24h
  const compactLogs = [
    { time: t0 + 15 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0 + 10 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0 + 5 * HR, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
    { time: t0, user: 'Kaia', med: 'Ibuprofen', dose: 600, round: 1 },
  ]
  const limitBlocked = L.computeScheduleState(compactLogs, cfg, t0 + 22 * HR)
  assert.equal(limitBlocked.ibuprofen.isReady, false)
  assert.equal(limitBlocked.ibuprofen.blockedByLimit, true)
  assert.equal(limitBlocked.ibuprofen.nextEligibleAt, t0 + 24 * HR)

  const afterExpiry = L.computeScheduleState(compactLogs, cfg, t0 + 24 * HR)
  assert.equal(afterExpiry.ibuprofen.total24h, 1800)
  assert.equal(afterExpiry.ibuprofen.isReady, true)
})

test('stool softener tracks daily once-a-day state without affecting pain med countdowns or ntfy targets', () => {
  const cfg = L.createDefaultSettings('Kaia')
  const eveningToday = new Date(2026, 11, 12, 20, 15, 0).getTime()
  const logs = [{ time: eveningToday, user: 'Kaia', med: 'Stool Softener', dose: 2, round: 1 }]

  const schedToday = L.computeScheduleState(logs, cfg, eveningToday + 30 * 60_000)
  assert.equal(schedToday.stoolSoftener.takenToday, true)
  assert.equal(schedToday.hero.mode, 'fresh')
  assert.equal(schedToday.ibuprofen.isReady, true)
  assert.equal(schedToday.acetaminophen.isReady, true)

  const nextMorning = new Date(2026, 11, 13, 8, 0, 0).getTime()
  const schedTomorrow = L.computeScheduleState(logs, cfg, nextMorning)
  assert.equal(schedTomorrow.stoolSoftener.takenToday, false)

  assert.equal(L.getNextNtfyTarget('Stool Softener', eveningToday, cfg), null)
  assert.equal(L.getNextNtfyTarget('Ibuprofen', eveningToday, cfg).targetTime, eveningToday + 6 * HR)
  assert.equal(L.getNextNtfyTarget('Acetaminophen', eveningToday, cfg).targetTime, eveningToday + 4 * HR)
})

test('formatLogDate and formatTime12h produce compact Dec 13, 2026 and 12-hour AM/PM strings', () => {
  const tMorning = new Date(2026, 11, 13, 10, 48, 6).getTime()
  const tMidnight = new Date(2026, 11, 13, 0, 5, 0).getTime()
  const tNoon = new Date(2026, 11, 13, 12, 30, 0).getTime()
  const tAfternoon = new Date(2026, 11, 13, 14, 7, 0).getTime()

  assert.equal(L.formatLogDate(tMorning), 'Dec 13, 2026')
  assert.equal(L.formatTime12h(tMorning), '10:48 AM')
  assert.equal(L.formatTime12h(tMidnight), '12:05 AM')
  assert.equal(L.formatTime12h(tNoon), '12:30 PM')
  assert.equal(L.formatTime12h(tAfternoon), '2:07 PM')
  assert.equal(L.formatLogDate(null), '')
  assert.equal(L.formatTime12h('bad'), '')
})

test('sanitizeLogEntry preserves valid logs and recovers corrupted server date-in-med payloads', () => {
  const validTime = new Date(2026, 11, 13, 9, 15, 0).getTime()
  const valid = L.sanitizeLogEntry({
    time: validTime,
    readable: 'Dec 13, 2026 9:15 AM',
    user: 'Kaia',
    med: 'Acetaminophen',
    dose: 600,
    loggedBy: 'Ben',
    round: 2,
    pending: true,
  }, 'Kaia')

  assert.equal(valid.time, validTime)
  assert.equal(valid.med, 'Acetaminophen')
  assert.equal(valid.dose, 600)
  assert.equal(valid.loggedBy, 'Ben')
  assert.equal(valid.round, 2)
  assert.equal(valid.pending, true)
  assert.equal(valid.corruptedSchema, undefined)

  const corrupted = L.sanitizeLogEntry({
    time: 1797184893774,
    readable: 'Invalid Date',
    user: 'Kaia',
    med: 'Sun Dec 13 2026 10:48:06 GMT-0700 (Mountain Standard Time)',
    dose: 600,
    loggedBy: 'Kaia',
    round: 1,
  }, 'Kaia')

  assert.equal(corrupted.time, Date.parse('Sun Dec 13 2026 10:48:06 GMT-0700 (Mountain Standard Time)'))
  assert.equal(corrupted.med, 'Logged Dose')
  assert.equal(corrupted.corruptedSchema, true)
  assert.equal(corrupted.dose, 600)
})

test('sanitizeLogEntry recovers time: null + ISO readable date without falling back to Dec 31 1969', () => {
  assert.equal(L.MIN_VALID_EPOCH_MS, 946684800000)

  const recovered = L.sanitizeLogEntry({
    time: null,
    readable: '2026-12-13T15:50:00.000Z',
    user: 'Kaia',
    med: 'Acetaminophen',
    dose: 600,
    loggedBy: 'Kaia',
    round: 1,
  }, 'Kaia')

  assert.equal(recovered.time, Date.parse('2026-12-13T15:50:00.000Z'))
  assert.notEqual(recovered.time, 0)
  assert.equal(recovered.med, 'Acetaminophen')
  assert.equal(recovered.corruptedSchema, true)
})
