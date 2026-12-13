import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function installAppsScriptGlobals() {
  globalThis.Utilities = {
    formatDate(date, tz, pattern) {
      assert.equal(pattern, 'MMM d, yyyy h:mm a')
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz || 'America/Denver',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).formatToParts(date)
      const map = {}
      for (const p of parts) map[p.type] = p.value
      return `${map.month} ${map.day}, ${map.year} ${map.hour}:${map.minute} ${map.dayPeriod.toUpperCase()}`
    },
  }
  globalThis.Session = {
    getScriptTimeZone() {
      return 'America/Denver'
    },
  }
  globalThis.SpreadsheetApp = {
    flush() {},
  }
}

class MockRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet
    this.row = row
    this.col = col
    this.numRows = numRows
    this.numCols = numCols
  }

  setNumberFormat(fmt) {
    this.sheet.writeCount++
    for (let r = this.row; r < this.row + this.numRows; r++) {
      for (let c = this.col; c < this.col + this.numCols; c++) {
        this.sheet.ensureCell(r, c)
        const cell = this.sheet.grid[r - 1][c - 1]
        cell.format = fmt
        if (fmt === '0' && cell.rawNumeric !== undefined) {
          cell.pendingFlushNumeric = cell.rawNumeric
        }
      }
    }
    return this
  }

  getValue() {
    this.sheet.ensureCell(this.row, this.col)
    return this.sheet.grid[this.row - 1][this.col - 1].value
  }

  getValues() {
    const out = []
    for (let r = this.row; r < this.row + this.numRows; r++) {
      const rowArr = []
      for (let c = this.col; c < this.col + this.numCols; c++) {
        this.sheet.ensureCell(r, c)
        rowArr.push(this.sheet.grid[r - 1][c - 1].value)
      }
      out.push(rowArr)
    }
    return out
  }

  setValue(val) {
    this.sheet.writeCount++
    this.sheet.ensureCell(this.row, this.col)
    this.sheet.grid[this.row - 1][this.col - 1].value = val
    delete this.sheet.grid[this.row - 1][this.col - 1].rawNumeric
    return this
  }

  setValues(values) {
    this.sheet.writeCount++
    for (let r = 0; r < this.numRows; r++) {
      for (let c = 0; c < this.numCols; c++) {
        this.sheet.ensureCell(this.row + r, this.col + c)
        const cell = this.sheet.grid[this.row + r - 1][this.col + c - 1]
        cell.value = values[r][c]
        delete cell.rawNumeric
        delete cell.pendingFlushNumeric
      }
    }
    return this
  }

  clearContent() {
    this.sheet.writeCount++
    for (let r = this.row; r < this.row + this.numRows; r++) {
      for (let c = this.col; c < this.col + this.numCols; c++) {
        if (this.sheet.grid[r - 1] && this.sheet.grid[r - 1][c - 1]) {
          this.sheet.grid[r - 1][c - 1].value = ''
          delete this.sheet.grid[r - 1][c - 1].rawNumeric
          delete this.sheet.grid[r - 1][c - 1].pendingFlushNumeric
        }
      }
    }
    return this
  }
}

class MockSheet {
  constructor(initialRows = []) {
    this.writeCount = 0
    this.grid = initialRows.map((row) =>
      row.map((cell) => {
        if (cell && typeof cell === 'object' && !(cell instanceof Date) && 'value' in cell) {
          return { ...cell }
        }
        return { value: cell, format: 'General' }
      }),
    )
  }

  ensureCell(row, col) {
    while (this.grid.length < row) {
      this.grid.push([])
    }
    for (let r = 0; r < this.grid.length; r++) {
      while (this.grid[r].length < col) {
        this.grid[r].push({ value: '', format: 'General' })
      }
    }
  }

  getLastRow() {
    for (let r = this.grid.length - 1; r >= 0; r--) {
      const hasContent = this.grid[r].some((c) => c.value !== '' && c.value !== null && c.value !== undefined)
      if (hasContent) return r + 1
    }
    return 0
  }

  getLastColumn() {
    let maxCol = 0
    for (const row of this.grid) {
      if (row.length > maxCol) maxCol = row.length
    }
    return maxCol
  }

  getMaxRows() {
    return Math.max(20, this.grid.length)
  }

  getRange(row, col, numRows = 1, numCols = 1) {
    return new MockRange(this, row, col, numRows, numCols)
  }

  getDataRange() {
    const lr = Math.max(1, this.getLastRow())
    const lc = Math.max(1, this.getLastColumn())
    return new MockRange(this, 1, 1, lr, lc)
  }

  deleteRow(rowIndex) {
    this.writeCount++
    this.grid.splice(rowIndex - 1, 1)
  }

  flushNumericRecoveries() {
    for (const row of this.grid) {
      for (const cell of row) {
        if (cell.pendingFlushNumeric !== undefined) {
          cell.value = cell.pendingFlushNumeric
          delete cell.pendingFlushNumeric
          delete cell.rawNumeric
        }
      }
    }
  }

  getFormat(row, col) {
    return this.grid[row - 1][col - 1].format
  }

  getValuesSnapshot() {
    const lr = this.getLastRow()
    return this.grid.slice(0, lr).map((row) => row.map((c) => c.value))
  }
}

class MockSpreadsheet {
  constructor(tz = 'America/Denver') {
    this.tz = tz
  }

  getSpreadsheetTimeZone() {
    return this.tz
  }
}

installAppsScriptGlobals()
const GS = require('../google-script.js')

test('ensureLogsSchema migrates live legacy-header + Invalid Date Col A bug and is idempotent', () => {
  const exactMs = 1797184086432 // 2026-12-13 10:48:06.432 MST
  const colBDate = new Date('2026-12-13T17:48:06.000Z')
  const sheet = new MockSheet([
    ['Date', 'Medication', 'Timestamp'],
    [
      { value: new Date(NaN), format: 'M/d/yyyy H:mm:ss', rawNumeric: exactMs },
      { value: colBDate, format: 'M/d/yyyy H:mm:ss' },
      'Kaia',
      'Ibuprofen',
      600,
      'Kaia',
      1,
    ],
  ])
  globalThis.SpreadsheetApp = {
    flush() {
      sheet.flushNumericRecoveries()
    },
  }
  const ss = new MockSpreadsheet('America/Denver')

  GS.ensureLogsSchema(ss, sheet)

  const rows = sheet.getValuesSnapshot()
  assert.deepEqual(rows[0], GS.LOGS_HEADER)
  assert.equal(rows[1][0], exactMs)
  assert.equal(rows[1][1], 'Dec 13, 2026 10:48 AM')
  assert.equal(rows[1][2], 'Kaia')
  assert.equal(rows[1][3], 'Ibuprofen')
  assert.equal(rows[1][4], 600)
  assert.equal(rows[1][5], 'Kaia')
  assert.equal(rows[1][6], 1)

  assert.equal(GS.SCRIPT_VERSION, 2)
  assert.equal(sheet.getFormat(2, 1), '0')
  assert.equal(sheet.getFormat(2, 2), '@')
  assert.equal(sheet.getFormat(5, 1), '0')
  assert.equal(sheet.getFormat(5, 2), '@')

  const logs = GS.getLogs(ss, sheet)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].time, exactMs)
  assert.equal(logs[0].readable, 'Dec 13, 2026 10:48 AM')
  assert.equal(logs[0].med, 'Ibuprofen')

  // Second run must perform zero writes
  sheet.writeCount = 0
  GS.ensureLogsSchema(ss, sheet)
  assert.equal(sheet.writeCount, 0)
})

test('ensureLogsSchema preserves mixed legacy 3-column rows and modern 7-column rows', () => {
  const legacyTime = Date.parse('2026-12-12T15:30:00-07:00')
  const modernTime = Date.parse('2026-12-13T10:48:00-07:00')

  const sheet = new MockSheet([
    ['Timestamp', 'Medication', 'Epoch'],
    [{ value: new Date(legacyTime), format: 'M/d/yyyy H:mm:ss' }, 'Acetaminophen', legacyTime],
    [modernTime, 'Sun Dec 13 2026 10:48:00 GMT-0700 (Mountain Standard Time)', 'Kaia', 'Ibuprofen', 600, 'Ben', 2],
  ])
  globalThis.SpreadsheetApp = { flush() {} }
  const ss = new MockSpreadsheet('America/Denver')

  GS.ensureLogsSchema(ss, sheet)

  const logs = GS.getLogs(ss, sheet)
  assert.equal(logs.length, 2)
  assert.equal(logs[0].time, modernTime)
  assert.equal(logs[0].readable, 'Dec 13, 2026 10:48 AM')
  assert.equal(logs[0].med, 'Ibuprofen')
  assert.equal(logs[0].loggedBy, 'Ben')
  assert.equal(logs[0].round, 2)

  assert.equal(logs[1].time, legacyTime)
  assert.equal(logs[1].readable, 'Dec 12, 2026 3:30 PM')
  assert.equal(logs[1].med, 'Acetaminophen')
  assert.equal(logs[1].dose, 600)
})

test('ensureLogsSchema preserves data in row 1 when sheet has no header', () => {
  const row1Time = Date.parse('2026-12-13T08:15:00-07:00')
  const sheet = new MockSheet([
    [{ value: new Date(row1Time), format: 'M/d/yyyy' }, 'Ibuprofen', row1Time],
  ])
  globalThis.SpreadsheetApp = { flush() {} }
  const ss = new MockSpreadsheet('America/Denver')

  GS.ensureLogsSchema(ss, sheet)

  const rows = sheet.getValuesSnapshot()
  assert.deepEqual(rows[0], GS.LOGS_HEADER)
  assert.equal(rows.length, 2)
  assert.equal(rows[1][0], row1Time)
  assert.equal(rows[1][1], 'Dec 13, 2026 8:15 AM')
  assert.equal(rows[1][3], 'Ibuprofen')
})

test('appendModernLogRow, editExactLog, and deleteExactLog set formats and match accurately', () => {
  const sheet = new MockSheet([])
  globalThis.SpreadsheetApp = { flush() {} }
  const ss = new MockSpreadsheet('America/Denver')

  GS.ensureLogsSchema(ss, sheet)
  const t1 = Date.parse('2026-12-13T08:00:00-07:00')
  const t2 = Date.parse('2026-12-13T10:30:00-07:00')
  const t2Edited = Date.parse('2026-12-13T10:45:00-07:00')

  GS.appendModernLogRow(ss, sheet, t1, 'Kaia', 'Ibuprofen', 600, 'Kaia', 1)
  GS.appendModernLogRow(ss, sheet, t2, 'Kaia', 'Acetaminophen', 600, 'Ben', 1)

  assert.equal(sheet.getFormat(2, 1), '0')
  assert.equal(sheet.getFormat(2, 2), '@')
  assert.equal(sheet.getFormat(3, 1), '0')
  assert.equal(sheet.getFormat(3, 2), '@')

  GS.editExactLog(ss, sheet, 'Kaia', t2, 'Acetaminophen', t2Edited, 500)
  let logs = GS.getLogs(ss, sheet)
  assert.equal(logs[0].time, t2Edited)
  assert.equal(logs[0].readable, 'Dec 13, 2026 10:45 AM')
  assert.equal(logs[0].dose, 500)

  GS.deleteExactLog(sheet, 'Kaia', t1, 'Ibuprofen')
  logs = GS.getLogs(ss, sheet)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].med, 'Acetaminophen')
})

test('ensureLogsSchema recovers Col B ISO/Date when Col A Invalid Date has no flush recovery', () => {
  const sheet = new MockSheet([
    GS.LOGS_HEADER,
    [
      { value: new Date(NaN), format: 'M/d/yyyy H:mm:ss' },
      { value: new Date('2026-12-13T15:50:00.000Z'), format: 'M/d/yyyy H:mm:ss' },
      'Kaia',
      'Acetaminophen',
      600,
      'Kaia',
      1,
    ],
  ])
  globalThis.SpreadsheetApp = { flush() {} }
  const ss = new MockSpreadsheet('America/Denver')

  GS.ensureLogsSchema(ss, sheet)

  const rows = sheet.getValuesSnapshot()
  assert.equal(rows[1][0], 1797177000000)
  assert.equal(rows[1][1], 'Dec 13, 2026 8:50 AM')
  assert.equal(sheet.getFormat(2, 1), '0')
  assert.equal(sheet.getFormat(2, 2), '@')
  assert.equal(sheet.getFormat(5, 1), '0')
  assert.equal(sheet.getFormat(5, 2), '@')
})
