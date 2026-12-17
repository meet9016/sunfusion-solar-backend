require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const connectDB = require("../config/db");
const LEAD = require("../model/lead");
const Counter = require("../model/counter");

async function backfillLeadNumbers() {
  await connectDB();

  const existingMaxDoc = await LEAD.findOne({ leadNumber: { $exists: true, $ne: null } })
    .sort({ leadNumber: -1 })
    .select("leadNumber")
    .lean();

  let nextNum = (existingMaxDoc?.leadNumber || 0) + 1;

  const leadsMissingNumber = await LEAD.find({
    $or: [{ leadNumber: { $exists: false } }, { leadNumber: null }],
  })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id fullName createdAt")
    .lean();

  if (leadsMissingNumber.length > 0) {
    const bulkOps = leadsMissingNumber.map((lead) => ({
      updateOne: {
        filter: { _id: lead._id },
        update: { $set: { leadNumber: nextNum++ } },
      },
    }));
    await LEAD.bulkWrite(bulkOps);
  }

  const finalMaxDoc = await LEAD.findOne({ leadNumber: { $exists: true, $ne: null } })
    .sort({ leadNumber: -1 })
    .select("leadNumber")
    .lean();
  const finalMax = finalMaxDoc?.leadNumber || 0;

  await Counter.findOneAndUpdate(
    { _id: "leadNumber" },
    { $set: { seq: finalMax } },
    { upsert: true, returnDocument: "after" }
  );

  console.log({
    backfilledCount: leadsMissingNumber.length,
    totalCounterSeq: finalMax,
  });
  process.exit(0);
}

backfillLeadNumbers().catch((err) => {
  console.error("Backfill error:", err);
  process.exit(1);
});
