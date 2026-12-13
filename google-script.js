/**
 * Soothe (Pain Med Tracker) - Google Apps Script Backend
 * Supports:
 * - Independent per-medication intervals (e.g. Ibuprofen 6h, Acetaminophen 4h)
 * - Evening stool softener check-offs
 * - Edit, delete, undo, and profile rename syncing across devices
 * - Round management & caregiver logging ("Logged By")
 * - ntfy.sh push notification scheduling
 */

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

      const readableDate = new Date(timestamp).toLocaleString();
      logsSheet.appendRow([timestamp, readableDate, user, med, dose, loggedBy, round]);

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
      const newDose = Number(e.parameter.dose) || 600;
      if (originalTime) {
        editExactLog(logsSheet, targetUser, originalTime, med, newTime, newDose);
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
    const logs = getLogs(logsSheet);

    const payload = {
      success: true,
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
      logs.appendRow(['Timestamp', 'ReadableDate', 'User', 'Medication', 'DoseMg', 'LoggedBy', 'Round']);
    }
  }

  if (logs.getLastRow() === 0) {
    logs.appendRow(['Timestamp', 'ReadableDate', 'User', 'Medication', 'DoseMg', 'LoggedBy', 'Round']);
  }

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

function getLogs(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const data = sheet.getDataRange().getValues();
  const header = data[0];
  const isModern = header[0] === 'Timestamp' && header.length >= 7;

  const rows = data.slice(1);
  const parsed = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0 || !row[0]) continue;

    if (isModern) {
      parsed.push({
        time: Number(row[0]),
        readable: row[1],
        user: String(row[2] || 'Kaia'),
        med: String(row[3] || 'Ibuprofen'),
        dose: Number(row[4]) || 600,
        loggedBy: String(row[5] || row[2] || 'Kaia'),
        round: Number(row[6]) || 1
      });
    } else {
      const timeVal = Number(row[2]) || new Date(row[0]).getTime() || Date.now();
      const medVal = String(row[1] || 'Ibuprofen');
      parsed.push({
        time: timeVal,
        readable: String(row[0]),
        user: 'Kaia',
        med: medVal,
        dose: medVal === 'Stool Softener' ? 2 : 600,
        loggedBy: 'Kaia',
        round: 1
      });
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
    const rowTime = Number(row[0]);
    const rowUser = String(row[2] || '').trim();
    const rowMed = String(row[3] || '').trim();
    if (
      rowUser === targetUser &&
      Math.abs(rowTime - targetTime) < 2000 &&
      (!targetMed || rowMed === targetMed)
    ) {
      sheet.deleteRow(i + 1);
      return;
    }
  }
}

function editExactLog(sheet, targetUser, originalTime, med, newTime, newDose) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const rowTime = Number(row[0]);
    const rowUser = String(row[2] || '').trim();
    const rowMed = String(row[3] || '').trim();
    if (
      rowUser === targetUser &&
      Math.abs(rowTime - originalTime) < 2000 &&
      (!med || rowMed === med)
    ) {
      sheet.getRange(i + 1, 1).setValue(newTime);
      sheet.getRange(i + 1, 2).setValue(new Date(newTime).toLocaleString());
      sheet.getRange(i + 1, 5).setValue(newDose);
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
