# Soothe — Postpartum Medication Rotation Tracker

A calm, 1-tap Progressive Web App designed alongside **Nuzzle** for tracking offset pain medication schedules and daily postpartum care — synced cleanly across devices via Google Sheets.

**Live App:** [https://benblack1.github.io/pain-med-tracker/](https://benblack1.github.io/pain-med-tracker/)

---

## Features

- **Independent Offset Intervals:** Tracks **Ibuprofen (default 600 mg every 6h, 2400 mg/24h max)** and **Acetaminophen (default 600 mg every 4h, 3600 mg/24h max)** independently so you always see whichever medication unlocks next — and when each one is ready.
- **Evening Stool Softener Row:** Optional slim daily reminder (`2 tablets once daily in the evening`), toggled cleanly in Settings and never mixed into the pain-med timers.
- **Warm Lullaby Design (Warm Day + 3 AM OLED Night):** Matches Nuzzle's low-glare `#FAF7F2` day canvas and pitch-black `#000000` night palette with auto iPhone appearance sync + 1-tap Sun/Moon toggle.
- **Zero-Friction Recovery:** `+ Log past` for backdating doses, tap any row to edit time/amount or delete, and an 8-second **Undo** toast after every tap.
- **Single-Profile Simplicity:** Defaults cleanly to **Kaia** with no bottom switcher clutter until you choose to add another person in Settings.
- **Cross-Device Sync + Push Reminders:** Syncs logs & settings via Google Apps Script and schedules exact per-med reminders via [ntfy.sh](https://ntfy.sh).

---

## Setup & Upgrading Google Apps Script (Optional, ~30 Seconds)

Existing `add`, `undo`, and `saveSettings` calls keep working with your current Apps Script deployment immediately. To also sync **edited doses, deleted rows, profile renames, separate 6h/4h intervals, and stool softener check-offs** across phones:

1. Open your Google Sheet → **Extensions > Apps Script**.
2. Paste [`google-script.js`](./google-script.js) into the script editor and save.
3. Click **Deploy > Manage Deployments** → Pencil icon → **New Version** → **Deploy**.

## Install on iPhone

1. Open [https://benblack1.github.io/pain-med-tracker/](https://benblack1.github.io/pain-med-tracker/) in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
