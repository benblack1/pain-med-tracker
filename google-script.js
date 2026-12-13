/**
 * Soothe (Pain Med Tracker) - Google Apps Script Backend
 * Supports:
 * - Independent per-medication intervals (e.g. Ibuprofen 6h, Acetaminophen 4h)
 * - Evening stool softener check-offs
 * - Edit, delete, undo, and profile rename syncing across devices
 * - Round management & caregiver logging ("Logged By")
 * - ntfy.sh push notification scheduling
 */

const LOGS_HEADER = ['Timestamp', 'ReadableDate', 'User', 'Medication', 'DoseMg', 'LoggedBy', 'Round'];
const MIN_VALID_EPOCH_MS = 946684800000;
const SCRIPT_VERSION = 2;

function doGet(e) {
  return handleRequest(e);
}

function doPost(e) {
  return handleRequest(e);
}

function handleRequest(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(15000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = ensureSheets(ss);
    const logsSheet = sheets.logs;
    const settingsSheet = sheets.settings;

    const action = (e && e.parameter && e.parameter.action) || 'read';
    const user = (e && e.parameter && e.parameter.user) ? e.parameter.user.trim() : 'Kaia';

    // 1. ADD DOSE
    if (action === 'add') {
      const med = e.parameter.med || 'Ibuprofen';
      const defaultDose = med === 'Stool Softener' ? 2 : 600;
      const dose = Number(e.parameter.dose) || defaultDose;
      const loggedBy = e.parameter.loggedBy || user;
      const round = Number(e.parameter.round) || 1;

      let timestamp = Date.now();
      if (e.parameter.passedTime) {
        const parsed = Number(e.parameter.passedTime);
        if (!isNaN(parsed) && parsed > 0) {
          timestamp = parsed;
        }
      }

      appendModernLogRow(ss, logsSheet, timestamp, user, med, dose, loggedBy, round);

      if (med !== 'Stool Softener') {
        scheduleNtfy(ss, user, med, timestamp);
      }
    }
    // 2. UNDO DOSE
    else if (action === 'undo') {
      const targetUser = e.parameter.user || user;
      const targetRound = e.parameter.round ? Number(e.parameter.round) : null;
      const targetTime = e.parameter.passedTime ? Number(e.parameter.passedTime) : null;
      const targetMed = e.parameter.med ? String(e.parameter.med) : null;
      if (targetTime) {
        deleteExactLog(logsSheet, targetUser, targetTime, targetMed);
      } else {
        deleteLastLog(logsSheet, targetUser, targetRound);
      }
    }
    // 3. DELETE SPECIFIC DOSE
    else if (action === 'deleteLog') {
      const targetUser = e.parameter.user || user;
      const targetTime = Number(e.parameter.passedTime);
      const targetMed = e.parameter.med ? String(e.parameter.med) : null;
      if (targetTime) {
        deleteExactLog(logsSheet, targetUser, targetTime, targetMed);
      }
    }
    // 4. EDIT SPECIFIC DOSE
    else if (action === 'editLog') {
      const targetUser = e.parameter.user || user;
      const originalTime = Number(e.parameter.originalTime);
      const newTime = Number(e.parameter.passedTime) || originalTime;
      const med = String(e.parameter.med || '');
      const newDose = Number(e.parameter.dose) || (med === 'Stool Softener' ? 2 : 600);
      if (originalTime) {
        editExactLog(ss, logsSheet, targetUser, originalTime, med, newTime, newDose);
      }
    }
    // 5. SAVE SETTINGS
    else if (action === 'saveSettings') {
      const intervalIbu = Number(e.parameter.intervalIbuHours) || 6;
      const intervalAceta = Number(e.parameter.intervalAcetaHours) || Number(e.parameter.intervalHours) || 4;
      const stoolOn =
        e.parameter.stoolSoftenerEnabled === undefined
          ? true
          : (e.parameter.stoolSoftenerEnabled === 'true' || e.parameter.stoolSoftenerEnabled === true);

      const userSettings = {
        user: user,
        doseIbu: Number(e.parameter.doseIbu) || 600,
        doseAceta: Number(e.parameter.doseAceta) || 600,
        limitIbu: Number(e.parameter.limitIbu) || 2400,
        limitAceta: Number(e.parameter.limitAceta) || 3600,
        intervalHours: intervalAceta,
        intervalIbuHours: intervalIbu,
        intervalAcetaHours: intervalAceta,
        stoolSoftenerEnabled: stoolOn,
        ntfyEnabled: e.parameter.ntfyEnabled === 'true' || e.parameter.ntfyEnabled === true,
        ntfyTopic: (e.parameter.ntfyTopic || '').trim(),
        activeRound: Number(e.parameter.activeRound) || 1
      };
      saveUserSettings(settingsSheet, userSettings);
    }
    // 6. RENAME PROFILE
    else if (action === 'renameUser') {
      const oldUser = (e.parameter.oldUser || '').trim();
      const newUser = (e.parameter.newUser || user).trim();
      if (oldUser && newUser && oldUser !== newUser) {
        renameUserInSheets(settingsSheet, logsSheet, oldUser, newUser);
      }
    }
    // 7. RESET ROUND
    else if (action === 'resetRound') {
      const current = getUserSettings(settingsSheet, user);
      current.activeRound = (current.activeRound || 1) + 1;
      saveUserSettings(settingsSheet, current);
    }
    // 8. DELETE USER PROFILE
    else if (action === 'deleteUser') {
      const targetUser = (e.parameter.targetUser || user).trim();
      deleteUserFromSettings(settingsSheet, targetUser);
    }
    // 9. TEST NTFY NOTIFICATION
    else if (action === 'testNtfy') {
      const topic = (e.parameter.ntfyTopic || '').trim();
      if (topic) {
        sendNtfyDirect(topic, 'Test notification from Soothe! Alerts are working.', 'Soothe Test');
      }
    }

    const allSettings = getAllSettings(settingsSheet);
    const usersList = Object.keys(allSettings);
    const logs = getLogs(ss, logsSheet);

    const payload = {
      success: true,
      scriptVersion: SCRIPT_VERSION,
      logs: logs,
      settings: allSettings,
      users: usersList
    };

    return ContentService.createTextOutput(JSON.stringify(payload))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      error: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function ensureSheets(ss) {
  let logs = ss.getSheetByName('Logs');
  let settings = ss.getSheetByName('Settings');
  const legacy = ss.getSheetByName('Sheet1');

  if (!logs) {
    if (legacy) {
      legacy.setName('Logs');
      logs = legacy;
    } else {
      logs = ss.insertSheet('Logs');
    }
  }

  ensureLogsSchema(ss, logs);

  if (!settings) {
    settings = ss.insertSheet('Settings');
    settings.appendRow([
      'User', 'DoseIbu', 'DoseAceta', 'LimitIbu', 'LimitAceta',
      'IntervalHours', 'NtfyEnabled', 'NtfyTopic', 'ActiveRound',
      'IntervalIbuHours', 'IntervalAcetaHours', 'StoolSoftenerEnabled'
    ]);

    saveUserSettings(settings, {
      user: 'Kaia',
      doseIbu: 600,
      doseAceta: 600,
      limitIbu: 2400,
      limitAceta: 3600,
      intervalHours: 4,
      intervalIbuHours: 6,
      intervalAcetaHours: 4,
      stoolSoftenerEnabled: true,
      ntfyEnabled: false,
      ntfyTopic: 'soothe-kaia-' + Math.floor(1000 + Math.random() * 9000),
      activeRound: 1
    });
  } else if (settings.getLastColumn() < 12) {
    settings.getRange(1, 10, 1, 3).setValues([
      ['IntervalIbuHours', 'IntervalAcetaHours', 'StoolSoftenerEnabled']
    ]);
  }

  return { logs: logs, settings: settings };
}

function deleteUserFromSettings(settingsSheet, targetUser) {
  const data = settingsSheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === targetUser.trim().toLowerCase()) {
      settingsSheet.deleteRow(i + 1);
      return;
    }
  }
}

function renameUserInSheets(settingsSheet, logsSheet, oldUser, newUser) {
  const sData = settingsSheet.getDataRange().getValues();
  const oldLower = oldUser.toLowerCase();
  for (let i = 1; i < sData.length; i++) {
    if (String(sData[i][0]).trim().toLowerCase() === oldLower) {
      settingsSheet.getRange(i + 1, 1).setValue(newUser);
    }
  }

  const lData = logsSheet.getDataRange().getValues();
  for (let i = 1; i < lData.length; i++) {
    if (String(lData[i][2]).trim().toLowerCase() === oldLower) {
      logsSheet.getRange(i + 1, 3).setValue(newUser);
    }
    if (String(lData[i][5]).trim().toLowerCase() === oldLower) {
      logsSheet.getRange(i + 1, 6).setValue(newUser);
    }
  }
}

function formatReadableDate(ss, timestampMs) {
  const tz = (ss && typeof ss.getSpreadsheetTimeZone === 'function' && ss.getSpreadsheetTimeZone()) ||
    (typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) ||
    'America/Denver';
  return Utilities.formatDate(new Date(Number(timestampMs)), tz, 'MMM d, yyyy h:mm a');
}

function extractValidTimestamp(val) {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) {
    const t = val.getTime();
    return !isNaN(t) && t > MIN_VALID_EPOCH_MS ? t : null;
  }
  if (typeof val === 'number') {
    return !isNaN(val) && isFinite(val) && val > MIN_VALID_EPOCH_MS ? val : null;
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s || s === 'Invalid Date') return null;
    if (/^-?\d+(\.\d+)?$/.test(s)) {
      const n = Number(s);
      return !isNaN(n) && isFinite(n) && n > MIN_VALID_EPOCH_MS ? n : null;
    }
    if (!/\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(s)) {
      return null;
    }
    const parsed = Date.parse(s);
    return !isNaN(parsed) && parsed > MIN_VALID_EPOCH_MS ? parsed : null;
  }
  return null;
}

function hasModernHeader(row) {
  if (!row || row.length < LOGS_HEADER.length) return false;
  for (let i = 0; i < LOGS_HEADER.length; i++) {
    if (String(row[i] || '').trim() !== LOGS_HEADER[i]) return false;
  }
  return true;
}

function isDataRow(row) {
  if (!row) return false;
  if (row[0] instanceof Date || row[1] instanceof Date) return true;
  return Boolean(
    extractValidTimestamp(row[0]) ||
    extractValidTimestamp(row[1]) ||
    extractValidTimestamp(row[2])
  );
}

function isEmptyLogRow(row) {
  if (!row || row.length === 0) return true;
  for (let i = 0; i < row.length; i++) {
    if (row[i] !== '' && row[i] !== null && row[i] !== undefined) return false;
  }
  return true;
}

function applyModernRowFormats(logsSheet, startRow, numRows) {
  if (numRows <= 0) return;
  logsSheet.getRange(startRow, 1, numRows, 1).setNumberFormat('0');
  logsSheet.getRange(startRow, 2, numRows, 3).setNumberFormat('@');
  logsSheet.getRange(startRow, 5, numRows, 1).setNumberFormat('0');
  logsSheet.getRange(startRow, 6, numRows, 1).setNumberFormat('@');
  logsSheet.getRange(startRow, 7, numRows, 1).setNumberFormat('0');
}

function parseLogRow(ss, row) {
  if (!row || isEmptyLogRow(row)) return null;
  const hasModernMed = String(row[3] || '').trim() !== '';

  if (hasModernMed) {
    const time = extractValidTimestamp(row[0]) || extractValidTimestamp(row[1]);
    if (!time) return null;
    const med = String(row[3]).trim();
    const defaultDose = med === 'Stool Softener' ? 2 : 600;
    const user = String(row[2] || 'Kaia').trim() || 'Kaia';
    const loggedBy = String(row[5] || user).trim() || user;
    return {
      time: time,
      readable: formatReadableDate(ss, time),
      user: user,
      med: med,
      dose: Number(row[4]) || defaultDose,
      loggedBy: loggedBy,
      round: Number(row[6]) || 1
    };
  }

  const legacyTime = extractValidTimestamp(row[2]) || extractValidTimestamp(row[0]);
  if (!legacyTime) return null;
  const legacyMed = String(row[1] || 'Ibuprofen').trim() || 'Ibuprofen';
  return {
    time: legacyTime,
    readable: formatReadableDate(ss, legacyTime),
    user: 'Kaia',
    med: legacyMed,
    dose: legacyMed === 'Stool Softener' ? 2 : 600,
    loggedBy: 'Kaia',
    round: 1
  };
}

function ensureLogsSchema(ss, logsSheet) {
  const lastRow = logsSheet.getLastRow();
  if (lastRow === 0) {
    const headerRange = logsSheet.getRange(1, 1, 1, LOGS_HEADER.length);
    headerRange.setNumberFormat('@');
    headerRange.setValues([LOGS_HEADER]);
    return;
  }

  const data = logsSheet.getDataRange().getValues();
  let needsMigration = !hasModernHeader(data[0]);

  if (!needsMigration) {
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (isEmptyLogRow(r)) continue;
      const colABad =
        r[0] instanceof Date ||
        typeof r[0] !== 'number' ||
        r[0] <= MIN_VALID_EPOCH_MS;
      const colBBad =
        r[1] instanceof Date ||
        typeof r[1] !== 'string' ||
        r[1].indexOf('GMT') !== -1 ||
        r[1] === 'Invalid Date' ||
        /:\d{2}:\d{2}/.test(r[1]);
      const colDBad = String(r[3] || '').trim() === '';
      if (colABad || colBBad || colDBad) {
        needsMigration = true;
        break;
      }
    }
  }

  if (!needsMigration) return;

  const startIdx = isDataRow(data[0]) ? 0 : 1;
  const migratedRows = [];

  for (let i = startIdx; i < data.length; i++) {
    const row = data[i];
    if (isEmptyLogRow(row)) continue;

    const workingRow = row.slice();
    const hasModernMed = String(workingRow[3] || '').trim() !== '';
    if (
      hasModernMed &&
      workingRow[0] instanceof Date &&
      isNaN(workingRow[0].getTime())
    ) {
      const cell = logsSheet.getRange(i + 1, 1);
      cell.setNumberFormat('0');
      SpreadsheetApp.flush();
      workingRow[0] = cell.getValue();
    }

    const parsed = parseLogRow(ss, workingRow);
    if (parsed) {
      migratedRows.push([
        parsed.time,
        parsed.readable,
        parsed.user,
        parsed.med,
        parsed.dose,
        parsed.loggedBy,
        parsed.round
      ]);
    }
  }

  const totalRowsToClear = Math.max(lastRow, 1 + migratedRows.length);
  const totalColsToClear = Math.max(LOGS_HEADER.length, logsSheet.getLastColumn());
  logsSheet.getRange(1, 1, totalRowsToClear, totalColsToClear).clearContent();

  const headerRange = logsSheet.getRange(1, 1, 1, LOGS_HEADER.length);
  headerRange.setNumberFormat('@');
  headerRange.setValues([LOGS_HEADER]);

  const maxRows = typeof logsSheet.getMaxRows === 'function'
    ? Math.max(logsSheet.getMaxRows(), 1 + migratedRows.length)
    : Math.max(lastRow, 1 + migratedRows.length);
  applyModernRowFormats(logsSheet, 2, maxRows - 1);
  SpreadsheetApp.flush();

  if (migratedRows.length > 0) {
    logsSheet.getRange(2, 1, migratedRows.length, LOGS_HEADER.length).setValues(migratedRows);
  }
}

function appendModernLogRow(ss, logsSheet, timestamp, user, med, dose, loggedBy, round) {
  const nextRow = Math.max(2, logsSheet.getLastRow() + 1);
  applyModernRowFormats(logsSheet, nextRow, 1);
  SpreadsheetApp.flush();
  logsSheet.getRange(nextRow, 1, 1, LOGS_HEADER.length).setValues([[
    Number(timestamp),
    formatReadableDate(ss, timestamp),
    user,
    med,
    Number(dose),
    loggedBy,
    Number(round)
  ]]);
}

function getLogs(ss, sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const data = sheet.getDataRange().getValues();
  const parsed = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (isEmptyLogRow(row)) continue;
    const item = parseLogRow(ss, row);
    if (item) {
      parsed.push(item);
    }
  }

  return parsed.reverse().slice(0, 200);
}

function deleteLastLog(sheet, targetUser, targetRound) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const rowUser = String(row[2] || 'Kaia');
    const rowRound = Number(row[6]) || 1;

    if (rowUser === targetUser && (targetRound === null || rowRound === targetRound)) {
      sheet.deleteRow(i + 1);
      return;
    }
  }
}

function deleteExactLog(sheet, targetUser, targetTime, targetMed) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const rowTime = extractValidTimestamp(row[0]) || extractValidTimestamp(row[1]);
    const rowUser = String(row[2] || '').trim();
    const rowMed = String(row[3] || '').trim();
    if (
      rowTime &&
      rowUser === targetUser &&
      Math.abs(rowTime - targetTime) < 2000 &&
      (!targetMed || rowMed === targetMed)
    ) {
      sheet.deleteRow(i + 1);
      return;
    }
  }
}

function editExactLog(ss, sheet, targetUser, originalTime, med, newTime, newDose) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const rowTime = extractValidTimestamp(row[0]) || extractValidTimestamp(row[1]);
    const rowUser = String(row[2] || '').trim();
    const rowMed = String(row[3] || '').trim();
    if (
      rowTime &&
      rowUser === targetUser &&
      Math.abs(rowTime - originalTime) < 2000 &&
      (!med || rowMed === med)
    ) {
      const colA = sheet.getRange(i + 1, 1);
      colA.setNumberFormat('0');

      const colB = sheet.getRange(i + 1, 2);
      colB.setNumberFormat('@');

      const colE = sheet.getRange(i + 1, 5);
      colE.setNumberFormat('0');

      SpreadsheetApp.flush();
      colA.setValue(Number(newTime));
      colB.setValue(formatReadableDate(ss, newTime));
      colE.setValue(Number(newDose));
      return;
    }
  }
}

function getAllSettings(settingsSheet) {
  const data = settingsSheet.getDataRange().getValues();
  const settings = {};

  if (data.length <= 1) return settings;

  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    const userName = String(r[0]).trim();
    if (!userName) continue;

    const legacyInterval = Number(r[5]) || 4;
    const intervalIbuHours = Number(r[9]) || 6;
    const intervalAcetaHours = Number(r[10]) || legacyInterval;
    const stoolRaw = r[11];
    const stoolSoftenerEnabled =
      stoolRaw === '' || stoolRaw === undefined
        ? true
        : (stoolRaw === true || stoolRaw === 'true');

    settings[userName] = {
      user: userName,
      doseIbu: Number(r[1]) || 600,
      doseAceta: Number(r[2]) || 600,
      limitIbu: Number(r[3]) || 2400,
      limitAceta: Number(r[4]) || 3600,
      intervalHours: intervalAcetaHours,
      intervalIbuHours: intervalIbuHours,
      intervalAcetaHours: intervalAcetaHours,
      stoolSoftenerEnabled: stoolSoftenerEnabled,
      ntfyEnabled: r[6] === true || r[6] === 'true',
      ntfyTopic: String(r[7] || ''),
      activeRound: Number(r[8]) || 1
    };
  }

  return settings;
}

function getUserSettings(settingsSheet, user) {
  const all = getAllSettings(settingsSheet);
  if (all[user]) return all[user];

  return {
    user: user,
    doseIbu: 600,
    doseAceta: 600,
    limitIbu: 2400,
    limitAceta: 3600,
    intervalHours: 4,
    intervalIbuHours: 6,
    intervalAcetaHours: 4,
    stoolSoftenerEnabled: true,
    ntfyEnabled: false,
    ntfyTopic: 'soothe-' + user.toLowerCase().replace(/[^a-z0-9]+/g, '') + '-' + Math.floor(1000 + Math.random() * 9000),
    activeRound: 1
  };
}

function saveUserSettings(settingsSheet, s) {
  const data = settingsSheet.getDataRange().getValues();
  let rowIdx = -1;

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === s.user.trim().toLowerCase()) {
      rowIdx = i + 1;
      break;
    }
  }

  const rowValues = [
    s.user,
    s.doseIbu,
    s.doseAceta,
    s.limitIbu,
    s.limitAceta,
    s.intervalAcetaHours || s.intervalHours || 4,
    s.ntfyEnabled,
    s.ntfyTopic,
    s.activeRound,
    s.intervalIbuHours || 6,
    s.intervalAcetaHours || s.intervalHours || 4,
    s.stoolSoftenerEnabled !== false
  ];

  if (rowIdx > 0) {
    settingsSheet.getRange(rowIdx, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    settingsSheet.appendRow(rowValues);
  }
}

function sendNtfyDirect(topic, message, title) {
  try {
    const url = 'https://ntfy.sh/' + encodeURIComponent(topic);
    UrlFetchApp.fetch(url, {
      method: 'post',
      headers: {
        'Title': title || 'Soothe',
        'Tags': 'pill,bell',
        'Priority': 'default'
      },
      payload: message,
      muteHttpExceptions: true
    });
  } catch (err) {
    Logger.log('ntfy error: ' + err);
  }
}

function scheduleNtfy(ss, user, lastMed, lastDoseTime) {
  try {
    if (lastMed === 'Stool Softener') return;

    const settingsSheet = ss.getSheetByName('Settings');
    if (!settingsSheet) return;

    const settings = getUserSettings(settingsSheet, user);
    if (!settings.ntfyEnabled || !settings.ntfyTopic) return;

    const isIbu = lastMed === 'Ibuprofen';
    const intervalHours = isIbu
      ? (Number(settings.intervalIbuHours) || 6)
      : (Number(settings.intervalAcetaHours) || 4);
    const doseMg = isIbu ? settings.doseIbu : settings.doseAceta;

    const nextTime = lastDoseTime + (intervalHours * 3600 * 1000);
    const delaySec = Math.round((nextTime - Date.now()) / 1000);
    if (delaySec < 10) return;

    const url = 'https://ntfy.sh/' + encodeURIComponent(settings.ntfyTopic);
    const bodyMessage = user + ' is eligible for ' + lastMed + ' (' + doseMg + 'mg) now.';

    UrlFetchApp.fetch(url, {
      method: 'post',
      headers: {
        'Title': 'Soothe: ' + lastMed + ' Ready (' + user + ')',
        'Tags': 'pill,alarm_clock',
        'Delay': delaySec.toString(),
        'Priority': 'high'
      },
      payload: bodyMessage,
      muteHttpExceptions: true
    });
  } catch (err) {
    Logger.log('Schedule ntfy error: ' + err);
  }
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    SCRIPT_VERSION: SCRIPT_VERSION,
    LOGS_HEADER: LOGS_HEADER,
    formatReadableDate: formatReadableDate,
    extractValidTimestamp: extractValidTimestamp,
    hasModernHeader: hasModernHeader,
    isDataRow: isDataRow,
    parseLogRow: parseLogRow,
    ensureLogsSchema: ensureLogsSchema,
    appendModernLogRow: appendModernLogRow,
    getLogs: getLogs,
    deleteExactLog: deleteExactLog,
    editExactLog: editExactLog
  };
}
