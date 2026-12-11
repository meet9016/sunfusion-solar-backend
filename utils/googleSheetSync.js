const axios = require("axios");
const Lead = require("../model/lead");

let isSyncRunning = false;
let syncIntervalHandle = null;

/**
 * RFC-4180 compliant CSV parser (handles quoted commas, escaped quotes, CRLF/LF, BOM)
 */
const parseCsv = (csvText = "") => {
  const cleanText = String(csvText).replace(/^\uFEFF/, "");
  const rows = [];
  let currentRow = [];
  let currentVal = "";
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentVal += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentVal += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentVal);
        currentVal = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentVal);
        rows.push(currentRow);
        currentRow = [];
        currentVal = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentVal);
        rows.push(currentRow);
        currentRow = [];
        currentVal = "";
      } else {
        currentVal += ch;
      }
    }
  }

  if (currentVal.length > 0 || currentRow.length > 0) {
    currentRow.push(currentVal);
    rows.push(currentRow);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => String(h || "").trim());
  const records = [];

  for (let r = 1; r < rows.length; r++) {
    const rowArr = rows[r];
    if (!rowArr || rowArr.every((cell) => String(cell || "").trim() === "")) {
      continue;
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (key) {
        obj[key] = rowArr[c] !== undefined ? String(rowArr[c]).trim() : "";
      }
    }
    records.push(obj);
  }

  return records;
};

/**
 * Fetches Google Sheet CSV and imports any new leads into CRM Lead collection
 */
const syncLeadsFromGoogleSheet = async (customCsvUrl) => {
  const csvUrl = (customCsvUrl || process.env.GOOGLE_SHEET_CSV_URL || "").trim();
  if (!csvUrl) {
    throw new Error("GOOGLE_SHEET_CSV_URL is not configured in .env");
  }

  if (isSyncRunning) {
    return {
      success: true,
      skipped: true,
      message: "Sync is already in progress",
    };
  }

  isSyncRunning = true;
  try {
    const response = await axios.get(csvUrl, {
      timeout: 15000,
      responseType: "text",
    });

    const parsedRows = parseCsv(response.data);
    if (parsedRows.length === 0) {
      return {
        success: true,
        totalRows: 0,
        created: 0,
        duplicates: 0,
        skippedDummy: 0,
        failed: 0,
      };
    }

    // Batch lookup already-imported metaLeadIds for fast O(1) filtering
    const allIds = parsedRows.map((r) => r.id).filter(Boolean);
    const existingDocs = await Lead.find({ metaLeadId: { $in: allIds } })
      .select("metaLeadId")
      .lean();
    const existingIdSet = new Set(existingDocs.map((d) => String(d.metaLeadId)));

    // Reverse order so oldest sheet rows insert first and newest sheet lead ends up on top (createdAt DESC)
    const rowsOldestFirst = [...parsedRows].reverse();

    const { processSingleSheetLead } = require("../controller/meta");
    let created = 0;
    let duplicates = 0;
    let updatedExisting = 0;
    let skippedDummy = 0;
    let failed = 0;
    const errors = [];

    for (const row of rowsOldestFirst) {
      if (row.id && existingIdSet.has(String(row.id))) {
        duplicates += 1;
        continue;
      }

      try {
        const res = await processSingleSheetLead(row);
        if (res.skippedDummy) {
          skippedDummy += 1;
        } else if (res.created) {
          created += 1;
        } else if (res.updatedExisting) {
          updatedExisting += 1;
          duplicates += 1;
        } else {
          duplicates += 1;
        }
      } catch (err) {
        failed += 1;
        errors.push({ id: row.id || row.full_name, error: err.message });
      }
    }

    if (created > 0 || updatedExisting > 0) {
      console.log(
        `📊 [GOOGLE-SHEET-SYNC] Total: ${parsedRows.length} | Created: ${created} | Updated Existing: ${updatedExisting} | Skipped Dummy: ${skippedDummy} | Failed: ${failed}`
      );
    }

    return {
      success: true,
      totalRows: parsedRows.length,
      created,
      updatedExisting,
      duplicates,
      skippedDummy,
      failed,
      errors: errors.length > 0 ? errors : undefined,
    };
  } finally {
    isSyncRunning = false;
  }
};

/**
 * Starts background auto-sync scheduler if GOOGLE_SHEET_AUTO_SYNC=true
 */
const startGoogleSheetAutoSync = () => {
  if (process.env.GOOGLE_SHEET_AUTO_SYNC !== "true") {
    return;
  }
  if (!process.env.GOOGLE_SHEET_CSV_URL) {
    console.warn("[GOOGLE-SHEET-SYNC] GOOGLE_SHEET_CSV_URL is missing in .env");
    return;
  }
  if (syncIntervalHandle) {
    return;
  }

  const intervalMs = Math.max(
    15000,
    parseInt(process.env.GOOGLE_SHEET_SYNC_INTERVAL_MS || "60000", 10) || 60000
  );

  console.log(
    `🔄 [GOOGLE-SHEET-SYNC] Auto-sync enabled (checking every ${Math.round(intervalMs / 1000)}s)`
  );

  // Initial sync shortly after DB connection initializes
  setTimeout(() => {
    syncLeadsFromGoogleSheet().catch((err) => {
      console.error("❌ [GOOGLE-SHEET-SYNC] Initial sync error:", err.message);
    });
  }, 5000);

  syncIntervalHandle = setInterval(() => {
    syncLeadsFromGoogleSheet().catch((err) => {
      console.error("❌ [GOOGLE-SHEET-SYNC] Scheduled sync error:", err.message);
    });
  }, intervalMs);
};

module.exports = {
  parseCsv,
  syncLeadsFromGoogleSheet,
  startGoogleSheetAutoSync,
};
