;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = api
  }
  root.SootheLogic = api
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const HOURS_MS = 3600 * 1000
  const DAY_MS = 24 * HOURS_MS
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const KNOWN_MEDS = ['Ibuprofen', 'Acetaminophen', 'Stool Softener']
  const MIN_VALID_EPOCH_MS = 946684800000 // 2000-01-01T00:00:00Z

  const KAIA_DEFAULTS = {
    user: 'Kaia',
    doseIbu: 600,
    limitIbu: 2400,
    intervalIbuHours: 6,
    doseAceta: 600,
    limitAceta: 3600,
    intervalAcetaHours: 4,
    stoolSoftenerEnabled: true,
    ntfyEnabled: false,
    activeRound: 1,
  }

  const PRESETS = {
    kaia: {
      label: 'Postpartum (Ibu 600mg/6h · Aceta 600mg/4h)',
      doseIbu: 600,
      limitIbu: 2400,
      intervalIbuHours: 6,
      doseAceta: 600,
      limitAceta: 3600,
      intervalAcetaHours: 4,
      stoolSoftenerEnabled: true,
    },
    standard: {
      label: 'Standard Adult (Ibu 400mg/6h · Aceta 500mg/4h)',
      doseIbu: 400,
      limitIbu: 2400,
      intervalIbuHours: 6,
      doseAceta: 500,
      limitAceta: 3000,
      intervalAcetaHours: 4,
      stoolSoftenerEnabled: false,
    },
    high: {
      label: 'Alternate High (Ibu 600mg/6h · Aceta 1000mg/6h)',
      doseIbu: 600,
      limitIbu: 3200,
      intervalIbuHours: 6,
      doseAceta: 1000,
      limitAceta: 4000,
      intervalAcetaHours: 6,
      stoolSoftenerEnabled: false,
    },
  }

  function createDefaultSettings(userName) {
    const name = (userName || 'Kaia').trim() || 'Kaia'
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'kaia'
    return {
      user: name,
      doseIbu: KAIA_DEFAULTS.doseIbu,
      limitIbu: KAIA_DEFAULTS.limitIbu,
      intervalIbuHours: KAIA_DEFAULTS.intervalIbuHours,
      doseAceta: KAIA_DEFAULTS.doseAceta,
      limitAceta: KAIA_DEFAULTS.limitAceta,
      intervalAcetaHours: KAIA_DEFAULTS.intervalAcetaHours,
      intervalHours: KAIA_DEFAULTS.intervalAcetaHours,
      stoolSoftenerEnabled: KAIA_DEFAULTS.stoolSoftenerEnabled,
      ntfyEnabled: false,
      ntfyTopic: 'soothe-' + slug + '-' + Math.floor(1000 + Math.random() * 9000),
      activeRound: 1,
    }
  }

  function normalizeUserSettings(raw, fallbackUser) {
    const base = createDefaultSettings((raw && raw.user) || fallbackUser)
    if (!raw || typeof raw !== 'object') return base

    const legacyInterval = Number(raw.intervalHours)
    const intervalIbuHours =
      Number(raw.intervalIbuHours) > 0
        ? Number(raw.intervalIbuHours)
        : base.intervalIbuHours
    const intervalAcetaHours =
      Number(raw.intervalAcetaHours) > 0
        ? Number(raw.intervalAcetaHours)
        : legacyInterval > 0
          ? legacyInterval
          : base.intervalAcetaHours

    return {
      user: String(raw.user || base.user).trim() || base.user,
      doseIbu: Number(raw.doseIbu) > 0 ? Number(raw.doseIbu) : base.doseIbu,
      limitIbu: Number(raw.limitIbu) > 0 ? Number(raw.limitIbu) : base.limitIbu,
      intervalIbuHours,
      doseAceta: Number(raw.doseAceta) > 0 ? Number(raw.doseAceta) : base.doseAceta,
      limitAceta: Number(raw.limitAceta) > 0 ? Number(raw.limitAceta) : base.limitAceta,
      intervalAcetaHours,
      intervalHours: intervalAcetaHours,
      stoolSoftenerEnabled:
        typeof raw.stoolSoftenerEnabled === 'boolean'
          ? raw.stoolSoftenerEnabled
          : raw.stoolSoftenerEnabled === 'false'
            ? false
            : raw.stoolSoftenerEnabled === 'true'
              ? true
              : base.stoolSoftenerEnabled,
      ntfyEnabled: raw.ntfyEnabled === true || raw.ntfyEnabled === 'true',
      ntfyTopic: raw.ntfyTopic ? String(raw.ntfyTopic).trim() : base.ntfyTopic,
      activeRound: Number(raw.activeRound) > 0 ? Number(raw.activeRound) : 1,
    }
  }

  function toLocalDateKey(ms) {
    const d = new Date(Number(ms))
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return y + '-' + m + '-' + day
  }

  function computeMedStatus(medLogs, doseMg, limitMg, intervalHours, now) {
    const sorted = medLogs
      .slice()
      .sort(function (a, b) {
        return Number(b.time) - Number(a.time)
      })
    const lastLog = sorted[0] || null

    const cutoff = now - DAY_MS
    const windowLogs = sorted.filter(function (log) {
      const t = Number(log.time)
      return t > cutoff && t <= now
    })

    let total24h = 0
    for (let i = 0; i < windowLogs.length; i++) {
      total24h += Number(windowLogs[i].dose) || doseMg
    }

    const pct24h = Math.min(100, Math.round((total24h / limitMg) * 100))
    const atLimit = total24h + doseMg > limitMg
    const cooldownUntil = lastLog ? Number(lastLog.time) + intervalHours * HOURS_MS : 0

    let limitClearAt = 0
    if (atLimit && windowLogs.length > 0) {
      const oldestFirst = windowLogs.slice().reverse()
      let remaining = total24h
      for (let i = 0; i < oldestFirst.length; i++) {
        const amt = Number(oldestFirst[i].dose) || doseMg
        remaining -= amt
        if (remaining + doseMg <= limitMg) {
          limitClearAt = Number(oldestFirst[i].time) + DAY_MS
          break
        }
      }
      if (limitClearAt === 0) {
        limitClearAt = Number(oldestFirst[0].time) + DAY_MS
      }
    }

    const nextEligibleAt = Math.max(cooldownUntil, limitClearAt)
    const isReady = nextEligibleAt <= now
    const waitMs = Math.max(0, nextEligibleAt - now)

    return {
      lastLog,
      total24h,
      limitMg,
      doseMg,
      intervalHours,
      pct24h,
      atLimit,
      blockedByLimit: !isReady && limitClearAt > cooldownUntil,
      cooldownUntil,
      limitClearAt,
      nextEligibleAt,
      isReady,
      waitMs,
    }
  }

  function computeScheduleState(userLogs, userCfg, now) {
    const currentNow = typeof now === 'number' ? now : Date.now()
    const cfg = normalizeUserSettings(userCfg)
    const logs = Array.isArray(userLogs) ? userLogs : []

    const painLogs = logs
      .filter(function (l) {
        return l.med === 'Ibuprofen' || l.med === 'Acetaminophen'
      })
      .slice()
      .sort(function (a, b) {
        return Number(b.time) - Number(a.time)
      })

    const stoolLogs = logs
      .filter(function (l) {
        return l.med === 'Stool Softener'
      })
      .slice()
      .sort(function (a, b) {
        return Number(b.time) - Number(a.time)
      })

    const ibuLogs = painLogs.filter(function (l) {
      return l.med === 'Ibuprofen'
    })
    const acetaLogs = painLogs.filter(function (l) {
      return l.med === 'Acetaminophen'
    })

    const ibuprofen = computeMedStatus(
      ibuLogs,
      cfg.doseIbu,
      cfg.limitIbu,
      cfg.intervalIbuHours,
      currentNow,
    )
    const acetaminophen = computeMedStatus(
      acetaLogs,
      cfg.doseAceta,
      cfg.limitAceta,
      cfg.intervalAcetaHours,
      currentNow,
    )

    let hero
    if (painLogs.length === 0) {
      hero = {
        mode: 'fresh',
        nextMed: 'Either',
        countdownMs: 0,
        nextAt: currentNow,
        otherMed: null,
        otherAt: null,
      }
    } else if (ibuprofen.isReady && acetaminophen.isReady) {
      const ibuLast = ibuprofen.lastLog ? Number(ibuprofen.lastLog.time) : 0
      const acetaLast = acetaminophen.lastLog ? Number(acetaminophen.lastLog.time) : 0
      const preferredMed = acetaLast <= ibuLast ? 'Acetaminophen' : 'Ibuprofen'
      hero = {
        mode: 'both-ready',
        nextMed: preferredMed,
        countdownMs: 0,
        nextAt: currentNow,
        otherMed: preferredMed === 'Ibuprofen' ? 'Acetaminophen' : 'Ibuprofen',
        otherAt: currentNow,
      }
    } else if (ibuprofen.isReady || acetaminophen.isReady) {
      const readyMed = ibuprofen.isReady ? 'Ibuprofen' : 'Acetaminophen'
      const waitingMed = ibuprofen.isReady ? 'Acetaminophen' : 'Ibuprofen'
      const waitingStatus = ibuprofen.isReady ? acetaminophen : ibuprofen
      hero = {
        mode: 'one-ready',
        nextMed: readyMed,
        countdownMs: 0,
        nextAt: currentNow,
        otherMed: waitingMed,
        otherAt: waitingStatus.nextEligibleAt,
        otherWaitMs: waitingStatus.waitMs,
      }
    } else {
      const diff = Math.abs(ibuprofen.nextEligibleAt - acetaminophen.nextEligibleAt)
      if (diff < 60_000) {
        const earliest = Math.min(ibuprofen.nextEligibleAt, acetaminophen.nextEligibleAt)
        hero = {
          mode: 'waiting',
          nextMed: 'Either',
          countdownMs: Math.max(0, earliest - currentNow),
          nextAt: earliest,
          otherMed: null,
          otherAt: null,
        }
      } else {
        const ibuFirst = ibuprofen.nextEligibleAt < acetaminophen.nextEligibleAt
        const firstStatus = ibuFirst ? ibuprofen : acetaminophen
        const secondStatus = ibuFirst ? acetaminophen : ibuprofen
        hero = {
          mode: 'waiting',
          nextMed: ibuFirst ? 'Ibuprofen' : 'Acetaminophen',
          countdownMs: firstStatus.waitMs,
          nextAt: firstStatus.nextEligibleAt,
          otherMed: ibuFirst ? 'Acetaminophen' : 'Ibuprofen',
          otherAt: secondStatus.nextEligibleAt,
          otherWaitMs: secondStatus.waitMs,
        }
      }
    }

    const todayKey = toLocalDateKey(currentNow)
    let todayStoolLog = null
    for (let i = 0; i < stoolLogs.length; i++) {
      if (toLocalDateKey(stoolLogs[i].time) === todayKey) {
        todayStoolLog = stoolLogs[i]
        break
      }
    }

    return {
      ibuprofen,
      acetaminophen,
      lastPainLog: painLogs[0] || null,
      hero,
      stoolSoftener: {
        enabled: cfg.stoolSoftenerEnabled,
        takenToday: Boolean(todayStoolLog),
        todayLog: todayStoolLog,
      },
    }
  }

  function getNextNtfyTarget(loggedMed, doseTime, userCfg) {
    if (loggedMed === 'Stool Softener') return null
    const cfg = normalizeUserSettings(userCfg)
    if (loggedMed === 'Ibuprofen') {
      return {
        med: 'Ibuprofen',
        dose: cfg.doseIbu,
        targetTime: Number(doseTime) + cfg.intervalIbuHours * HOURS_MS,
      }
    }
    if (loggedMed === 'Acetaminophen') {
      return {
        med: 'Acetaminophen',
        dose: cfg.doseAceta,
        targetTime: Number(doseTime) + cfg.intervalAcetaHours * HOURS_MS,
      }
    }
    return null
  }

  function formatCountdownHms(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000))
    const hours = Math.floor(totalSec / 3600)
    const mins = Math.floor((totalSec % 3600) / 60)
    const secs = totalSec % 60
    const pad = function (n) {
      return String(n).padStart(2, '0')
    }
    return pad(hours) + ':' + pad(mins) + ':' + pad(secs)
  }

  function formatWaitShort(ms) {
    const totalMins = Math.max(1, Math.ceil(ms / 60_000))
    const hours = Math.floor(totalMins / 60)
    const mins = totalMins % 60
    if (hours > 0) {
      return mins > 0 ? hours + 'h ' + mins + 'm' : hours + 'h'
    }
    return mins + 'm'
  }

  function formatLogDate(ms) {
    if (ms === null || ms === undefined || ms === '') return ''
    const d = new Date(Number(ms))
    if (isNaN(d.getTime())) return ''
    return MONTHS_SHORT[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear()
  }

  function formatTime12h(ms) {
    if (ms === null || ms === undefined || ms === '') return ''
    const d = new Date(Number(ms))
    if (isNaN(d.getTime())) return ''
    const rawH = d.getHours()
    const h = rawH % 12 || 12
    const m = String(d.getMinutes()).padStart(2, '0')
    const ampm = rawH >= 12 ? 'PM' : 'AM'
    return h + ':' + m + ' ' + ampm
  }

  function looksLikeDateString(str) {
    const s = typeof str === 'string' ? str.trim() : ''
    if (!s || KNOWN_MEDS.includes(s)) return false
    if (s === 'Invalid Date') return true
    if (/\bGMT[+-]?\d/i.test(s) || /\bUTC\b/i.test(s) || /^\d{4}-\d{2}-\d{2}T/.test(s)) return true
    if (/\d{1,2}:\d{2}/.test(s)) {
      const parsed = Date.parse(s)
      if (!isNaN(parsed) && parsed > MIN_VALID_EPOCH_MS) return true
    }
    return false
  }

  function sanitizeLogEntry(raw, fallbackUser) {
    const item = raw && typeof raw === 'object' ? raw : {}
    const rawMed = String(item.med || '').trim()
    const numTime = Number(item.time)
    const validRawTime = !isNaN(numTime) && numTime > MIN_VALID_EPOCH_MS ? numTime : null
    const parsedReadable = item.readable ? Date.parse(String(item.readable)) : NaN
    const validReadableTime = !isNaN(parsedReadable) && parsedReadable > MIN_VALID_EPOCH_MS ? parsedReadable : null

    let time
    let med
    let corruptedSchema = false

    if (looksLikeDateString(rawMed)) {
      const parsedMedTime = Date.parse(rawMed)
      time = !isNaN(parsedMedTime) && parsedMedTime > MIN_VALID_EPOCH_MS
        ? parsedMedTime
        : (validRawTime || Date.now())
      med = 'Logged Dose'
      corruptedSchema = true
    } else {
      if (validRawTime !== null) {
        time = validRawTime
      } else {
        time = validReadableTime || Date.now()
        corruptedSchema = true
      }
      med = rawMed || 'Ibuprofen'
    }

    const user = String(item.user || fallbackUser || 'Kaia').trim() || 'Kaia'
    const defaultDose = med === 'Stool Softener' ? 2 : 600
    const dose = Number(item.dose) > 0 ? Number(item.dose) : defaultDose
    const loggedBy = String(item.loggedBy || user).trim() || user
    const round = Number(item.round) > 0 ? Number(item.round) : 1

    const result = {
      time: time,
      user: user,
      med: med,
      dose: dose,
      loggedBy: loggedBy,
      round: round,
    }
    if (item.pending === true) {
      result.pending = true
    }
    if (corruptedSchema) {
      result.corruptedSchema = true
    }
    return result
  }

  return {
    MIN_VALID_EPOCH_MS,
    KAIA_DEFAULTS,
    PRESETS,
    createDefaultSettings,
    normalizeUserSettings,
    toLocalDateKey,
    computeMedStatus,
    computeScheduleState,
    getNextNtfyTarget,
    formatCountdownHms,
    formatWaitShort,
    formatLogDate,
    formatTime12h,
    looksLikeDateString,
    sanitizeLogEntry,
  }
})
