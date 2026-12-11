require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const connectDB = require("../config/db");
const { syncLeadsFromGoogleSheet } = require("../utils/googleSheetSync");

(async () => {
  try {
    await connectDB();
    const summary = await syncLeadsFromGoogleSheet();
    console.log("Sync Summary:", JSON.stringify(summary, null, 2));
    process.exit(0);
  } catch (err) {
    console.error("Sync failed:", err);
    process.exit(1);
  }
})();
