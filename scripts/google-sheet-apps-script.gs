/**
 * Sun Fusion Solar CRM - Google Sheet Auto Lead Sync Script
 *
 * Sheet URL: https://docs.google.com/spreadsheets/d/1TrREh2rpHq6xAaUcEsjT6fIvhBcvwEiNz_-DRpZ-jLc/edit
 *
 * SETUP STEPS:
 * 1. Google Sheet open karein -> Extensions -> Apps Script par click karein.
 * 2. Purana code hatakar yeh poora code paste karein aur Save (Ctrl+S) karein.
 * 3. `WEBHOOK_URL` ko apni live backend URL par set rehne dein
 *    (ya local testing ke liye ngrok URL daalein).
 * 4. Left menu me "Triggers" (ghadi jaisa icon) -> "+ Add Trigger" par click karein:
 *    - Trigger 1 (Instant): Function = `syncNewLeadsToCRM`, Event source = `From spreadsheet`, Event type = `On change`
 *    - Trigger 2 (Backup):  Function = `syncNewLeadsToCRM`, Event source = `Time-driven`, Type = `Minutes timer`, Interval = `Every minute` (ya `Every 5 minutes`)
 * 5. Sheet reload karke upar menu `Sun Fusion CRM -> Sync New Leads Now` se test karein.
 */

var CONFIG = {
  WEBHOOK_URL: "https://localhost:5000/api/v1/api/meta/sheet-lead",
  // Optional: agar backend .env me SHEET_WEBHOOK_SECRET set kiya hai to yahan same secret daalein
  WEBHOOK_SECRET: "",
  SHEET_NAME: "", // Blank chhodein to active/first tab (gid=0) use hoga
  SYNC_STATUS_HEADER: "CRM_Sync_Status"
};

/**
 * Custom menu in Google Sheet toolbar
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Sun Fusion CRM")
    .addItem("Sync New Leads Now", "syncNewLeadsToCRM")
    .addItem("Setup Auto Triggers (1-Min + OnChange)", "setupAutoTriggers")
    .addToUi();
}

/**
 * One-click trigger installer (optional)
 */
function setupAutoTriggers() {
  var ss = SpreadsheetApp.getActive();
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === "syncNewLeadsToCRM") {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger("syncNewLeadsToCRM")
    .forSpreadsheet(ss)
    .onChange()
    .create();

  ScriptApp.newTrigger("syncNewLeadsToCRM")
    .timeBased()
    .everyMinutes(1)
    .create();

  SpreadsheetApp.getUi().alert("Auto triggers successfully set! Har nayi lead automatic CRM me sync hogi.");
}

/**
 * Reads all unsynced rows and pushes them to CRM backend
 */
function syncNewLeadsToCRM() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    Logger.log("Another sync is already running.");
    return;
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = CONFIG.SHEET_NAME ? ss.getSheetByName(CONFIG.SHEET_NAME) : ss.getSheets()[0];
    if (!sheet) return;

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2 || lastCol < 1) return;

    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || "").trim();
    });

    // Ensure CRM_Sync_Status tracking column exists
    var syncColIdx = headers.indexOf(CONFIG.SYNC_STATUS_HEADER);
    if (syncColIdx === -1) {
      syncColIdx = lastCol;
      sheet.getRange(1, syncColIdx + 1).setValue(CONFIG.SYNC_STATUS_HEADER);
      headers.push(CONFIG.SYNC_STATUS_HEADER);
      lastCol = lastCol + 1;
    }

    var allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var syncedCount = 0;

    for (var i = 0; i < allValues.length; i++) {
      var row = allValues[i];
      var rowNum = i + 2;
      var syncCellVal = String(row[syncColIdx] || "").trim();

      // Skip already synced rows
      if (syncCellVal.indexOf("SYNCED") === 0) {
        continue;
      }

      // Build payload object mapped by header names
      var payload = {};
      var hasLeadData = false;

      for (var c = 0; c < headers.length; c++) {
        if (c === syncColIdx) continue;
        var header = headers[c];
        if (!header) continue;
        var val = row[c];
        if (val instanceof Date) {
          val = val.toISOString();
        }
        payload[header] = val !== undefined && val !== null ? String(val).trim() : "";
        if (
          (header === "full_name" || header === "phone_number" || header === "id") &&
          payload[header] !== ""
        ) {
          hasLeadData = true;
        }
      }

      if (!hasLeadData) continue;

      if (!payload.id) {
        payload.id = "GS_ROW_" + rowNum;
      }

      var options = {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      };

      if (CONFIG.WEBHOOK_SECRET) {
        options.headers = { "x-sheet-secret": CONFIG.WEBHOOK_SECRET };
      }

      var response = UrlFetchApp.fetch(CONFIG.WEBHOOK_URL, options);
      var code = response.getResponseCode();
      var bodyText = response.getContentText();

      if (code >= 200 && code < 300) {
        var parsed = {};
        try {
          parsed = JSON.parse(bodyText);
        } catch (e) {}

        if (parsed.success) {
          var statusLabel = parsed.duplicate
            ? "SYNCED (EXISTS: " + (parsed.leadId || "") + ")"
            : "SYNCED (" + (parsed.leadId || "OK") + ")";
          sheet.getRange(rowNum, syncColIdx + 1).setValue(statusLabel);
          syncedCount++;
        } else {
          sheet.getRange(rowNum, syncColIdx + 1).setValue("ERR: " + (parsed.error || bodyText));
        }
      } else {
        sheet.getRange(rowNum, syncColIdx + 1).setValue("HTTP_" + code);
        Logger.log("Row " + rowNum + " failed (" + code + "): " + bodyText);
      }
    }

    Logger.log("Total newly synced rows: " + syncedCount);
  } finally {
    lock.releaseLock();
  }
}
