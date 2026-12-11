const axios = require("axios");
const Lead = require("../model/lead");
const LeadStatus = require("../model/leadStatus");
const LeadSource = require("../model/leadSources");
const Staff = require("../model/staff");
const User = require("../model/user");
const Role = require("../model/role");
const City = require("../model/city");
const Notification = require("../model/notification");
const LeadLabel = require("../model/leadLabel");
const { incrementCount } = require("../utils/leadCountHelper");

/**
 * Maps Meta lead field data to our AccountMaster schema
 * Matches the fields used in /public-form
 */
const mapMetaFields = (fields) => {
  const mappedData = {
    address: {}
  };

  fields.forEach(field => {
    const name = field.name.toLowerCase();
    const value = field.values[0];

    // Mapping based on common Meta Lead Form field IDs
    if (name.includes("company")) {
      mappedData.companyName = value;
    } else if (name.includes("full_name") || name === "name") {
      mappedData.clientName = value;
    } else if (name.includes("phone") || name === "mobile") {
      // Ensure it has 91 prefix and is 12 digits for backend validation
      let phone = value.replace(/\D/g, "");
      if (phone.length === 10) {
        phone = "91" + phone;
      }
      mappedData.mobile = phone;
    } else if (name === "email") {
      mappedData.email = value;
    } else if (name === "website") {
      mappedData.website = value;
    } else if (name.includes("address")) {
      mappedData.address.line1 = value;
    } else if (name === "city") {
      mappedData.address.cityName = value;
    } else if (name === "state") {
      mappedData.address.stateName = value;
    } else if (name === "country") {
      mappedData.address.countryName = value;
    }
  });

  // Fallback if company name wasn't provided (since it's required in our schema)
  if (!mappedData.companyName) {
    mappedData.companyName = mappedData.clientName || "Facebook Lead";
  }

  return mappedData;
};

// GET /v1/api/meta/webhook - Verification for Meta
exports.verifyWebhook = (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode && token) {
    if (mode === "subscribe" && token === process.env.META_VERIFY_TOKEN) {
      console.log("META_WEBHOOK_VERIFIED ✅");
      return res.status(200).send(challenge);
    } else {
      console.log("META_WEBHOOK_VERIFICATION_FAILED ❌");
      return res.sendStatus(403);
    }
  }
};

// POST /v1/api/meta/webhook - Handling lead notifications
exports.handleWebhook = async (req, res) => {
  console.log("WEBHOOK BODY:", JSON.stringify(req.body, null, 2));
  const body = req.body;

  if (body.object === "page") {
    for (const entry of body.entry) {
      for (const change of entry.changes) {

        if (change.field === "leadgen") {

          const leadId = change.value.leadgen_id;
          console.log("Received New Facebook Lead ID:", leadId);

          try {

            const response = await axios.get(
              `https://graph.facebook.com/v25.0/${leadId}`,
              {
                params: {
                  access_token: process.env.META_ACCESS_TOKEN
                }
              }
            );

            const metaLead = response.data;

            console.log("Meta Lead Data:", metaLead);

            const accountData = mapMetaFields(metaLead.field_data || []);

            // Add extra meta fields
            accountData.metaLeadId = leadId;
            accountData.source = "facebook";
            accountData.metaRawData = metaLead; // store full response for debugging

            // Temporary fallback values
            if (!accountData.mobile) {
              accountData.mobile = "TEMP_" + Date.now();
            }

            if (!accountData.clientName) {
              accountData.clientName = "Facebook Lead";
            }

            if (!accountData.companyName) {
              accountData.companyName = "Facebook Lead";
            }

            // Avoid duplicate using leadId
            const existingLead = await Lead.findOne({
              metaLeadId: leadId
            });

            if (!existingLead) {

              const newAccount = await Lead.create(accountData);

              console.log("✅ Meta Lead Saved:", newAccount._id);

            } else {

              console.log("⚠️ Lead already exists:", leadId);

            }

          } catch (error) {

            console.error(
              "❌ Error fetching lead:",
              error.response ? error.response.data : error.message
            );

          }

        }

      }
    }

    return res.status(200).send("EVENT_RECEIVED");
  }

  res.sendStatus(404);
};

// GET /v1/api/meta/ping - Simple test to check if the route is reachable
exports.pingTest = (req, res) => {
  res.status(200).json({
    status: "Success",
    message: "Meta integration route is working correctly!",
    env_check: {
      verify_token_set: !!process.env.META_VERIFY_TOKEN,
      access_token_set: !!process.env.META_ACCESS_TOKEN
    }
  });
};

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const processSingleSheetLead = async (rawData = {}) => {
  // Normalize keys (trim whitespace, lowercase snake_case lookup helper)
  const data = {};
  Object.keys(rawData || {}).forEach((k) => {
    const cleanKey = String(k).trim();
    data[cleanKey] = rawData[k];
    data[cleanKey.toLowerCase()] = rawData[k];
  });

  const getField = (...keys) => {
    for (const k of keys) {
      const val = data[k] ?? data[k.toLowerCase()];
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        return String(val).trim();
      }
    }
    return "";
  };

  // 1. Resolve Lead Status ("CREATED" from Meta Sheets falls back to "New Lead")
  let status = null;
  const rawStatus = getField("lead_status", "status");
  if (rawStatus && !/^(created|new)$/i.test(rawStatus)) {
    status = await LeadStatus.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(rawStatus)}$`, "i") },
    });
  }
  if (!status) status = await LeadStatus.findOne({ name: { $regex: /^new lead$/i } });
  if (!status) status = await LeadStatus.findOne({ name: { $regex: /new|pending/i } });
  if (!status) status = await LeadStatus.findOne().sort({ order: 1 });

  // 2. Resolve Lead Source from `platform` (ig -> Instagram, fb -> Facebook, else Meta/Sheet)
  let platform = getField("platform");
  if (platform.toLowerCase() === "ig" || platform.toLowerCase().includes("insta")) {
    platform = "Instagram";
  } else if (platform.toLowerCase() === "fb" || platform.toLowerCase().includes("face")) {
    platform = "Facebook";
  }

  let source = null;
  if (platform) {
    source = await LeadSource.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(platform)}$`, "i") },
    });
    if (!source) {
      const lastSource = await LeadSource.findOne().sort({ order: -1 });
      const nextOrder = lastSource && typeof lastSource.order === "number" ? lastSource.order + 1 : 1;
      source = await LeadSource.create({
        name: platform.charAt(0).toUpperCase() + platform.slice(1).toLowerCase(),
        order: nextOrder,
      });
    }
  }
  if (!source) source = await LeadSource.findOne({ name: { $regex: /Meta|Facebook|Instagram|Sheet/i } });
  if (!source) source = await LeadSource.findOne().sort({ order: 1 });

  // 3. Resolve City ID from `in_which_city_do_you_want_to_install_the_solar_system?` or `city`
  const installCityRaw = getField(
    "in_which_city_do_you_want_to_install_the_solar_system?",
    "in_which_city_do_you_want_to_install_the_solar_system"
  );
  const metaCityRaw = getField("city");
  const rawCityCandidate = installCityRaw || metaCityRaw;

  let resolvedCityId = "";
  if (rawCityCandidate) {
    let cityDoc = await City.findOne({
      cityName: { $regex: new RegExp(`^${escapeRegex(rawCityCandidate)}$`, "i") },
      status: "active",
    });

    if (!cityDoc) {
      const allCities = await City.find({ status: "active" }).lean();
      const candLower = rawCityCandidate.toLowerCase();
      cityDoc = allCities.find(
        (c) =>
          c.cityName &&
          (candLower.includes(c.cityName.toLowerCase()) ||
            c.cityName.toLowerCase().includes(candLower))
      );
    }

    if (cityDoc) {
      resolvedCityId = String(cityDoc._id);
    }
  }

  // 4. Resolve default Assignee from User collection (matching Lead.assignedTo ref: "User")
  let assignee = null;
  const configuredAssigneeId = (process.env.META_DEFAULT_ASSIGNEE_ID || "").trim();
  if (configuredAssigneeId) {
    assignee = await User.findById(configuredAssigneeId).catch(() => null);
  }
  if (!assignee) {
    const salesOrAdminRoles = await Role.find({
      roleName: { $regex: /sales|admin/i },
    })
      .select("_id roleName")
      .lean();
    const roleIds = salesOrAdminRoles.map((r) => String(r._id));
    if (roleIds.length > 0) {
      assignee = await User.findOne({
        status: "active",
        department: { $in: roleIds },
      }).sort({ createdAt: 1 });
    }
  }
  if (!assignee) {
    assignee = await User.findOne({ status: "active" }).sort({ createdAt: 1 });
  }

  if (!status) {
    throw new Error("No LeadStatus found in DB. Please create a Lead Status first.");
  }

  // 5. Extract & normalize fields matching LeadSchema
  const leadId = getField("id", "metaLeadId") || `SL_${Date.now()}`;
  const fullName = getField("full_name", "fullName", "clientName", "name") || "Sheet Lead";
  const email = getField("email").toLowerCase();

  // Handle formats like "p:+919876543210" or "+91 98765 43210" -> 10-digit contact
  const rawPhone = getField("phone_number", "phone", "mobile", "contact");
  const phoneDigits = rawPhone.replace(/\D/g, "");
  const contact = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;

  // Skip Meta's dummy test lead placeholder rows (e.g. "<test lead: dummy data for full_name>")
  if (
    fullName.toLowerCase().includes("<test lead: dummy data") ||
    rawPhone.toLowerCase().includes("<test lead: dummy data")
  ) {
    console.log("⏭️ [SHEET-LEAD] Skipping Meta dummy test lead row:", leadId);
    return {
      success: true,
      skippedDummy: true,
      message: "Skipped Meta dummy test row",
    };
  }

  // Map `how_much_solar_capacity_do_you_want_to_install?` -> clean `kwRequirement`
  const rawKw = getField(
    "how_much_solar_capacity_do_you_want_to_install?",
    "how_much_solar_capacity_do_you_want_to_install",
    "kw_requirement",
    "kwRequirement"
  );
  const kwCleaned = rawKw
    ? rawKw
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .replace(/(\d+(?:\.\d+)?)\s*kw\b/gi, "$1 kW")
        .trim()
    : "";

  // Build informative Note from Meta campaign/form/custom fields
  const noteParts = [];
  const customNote = getField("note");
  if (customNote) noteParts.push(customNote);
  if (installCityRaw && metaCityRaw && installCityRaw.toLowerCase() !== metaCityRaw.toLowerCase()) {
    noteParts.push(`Install City: ${installCityRaw} | Profile City: ${metaCityRaw}`);
  } else if (rawCityCandidate && !resolvedCityId) {
    noteParts.push(`City: ${rawCityCandidate}`);
  }
  const campaignName = getField("campaign_name");
  const adsetName = getField("adset_name");
  const adName = getField("ad_name");
  const formName = getField("form_name");
  const isOrganic = getField("is_organic");
  const createdTime = getField("created_time");
  if (campaignName) noteParts.push(`Campaign: ${campaignName}`);
  if (adsetName) noteParts.push(`AdSet: ${adsetName}`);
  if (adName) noteParts.push(`Ad: ${adName}`);
  if (formName) noteParts.push(`Form: ${formName}`);
  if (platform) noteParts.push(`Platform: ${platform}`);
  if (isOrganic) noteParts.push(`Organic: ${isOrganic}`);
  if (createdTime) noteParts.push(`Meta Time: ${createdTime}`);

  // 6. Duplicate check by metaLeadId
  const existingByMetaId = await Lead.findOne({ metaLeadId: leadId });
  if (existingByMetaId) {
    console.log("⚠️ [SHEET-LEAD] Lead already exists (metaLeadId):", leadId);
    return {
      success: true,
      duplicate: true,
      message: "Lead already exists",
      leadId: existingByMetaId._id,
    };
  }

  // 7. Duplicate check by 10-digit contact number
  if (contact && contact.length === 10) {
    const existingByContact = await Lead.findOne({
      contact: { $regex: new RegExp(contact + "$") },
    });
    if (existingByContact) {
      if (!existingByContact.metaLeadId) {
        existingByContact.metaLeadId = leadId;
      }
      existingByContact.metaRawData = rawData;
      existingByContact.activities.push({
        message: `Re-submitted via Google Sheet (${source?.name || "Meta"}) [ID: ${leadId}]`,
        by: assignee?._id,
        date: new Date(),
      });
      if (noteParts.length > 0) {
        existingByContact.note = existingByContact.note
          ? `${existingByContact.note} | [Sheet Re-Inquiry]: ${noteParts.join(" | ")}`
          : noteParts.join(" | ");
      }
      await existingByContact.save();
      console.log("🔄 [SHEET-LEAD] Existing contact updated:", existingByContact._id);
      return {
        success: true,
        duplicate: true,
        updatedExisting: true,
        message: "Lead already exists (activity updated)",
        leadId: existingByContact._id,
      };
    }
  }

  // 8. Create Lead matching exact LeadSchema
  const accountData = {
    fullName,
    contact,
    email: email || undefined,
    kwRequirement: kwCleaned || undefined,
    address: rawCityCandidate || undefined,
    city: resolvedCityId || rawCityCandidate || undefined,
    leadStatus: status._id,
    leadrefrance: source ? String(source._id) : undefined,
    assignedTo: assignee ? assignee._id : undefined,
    createdBy: assignee ? assignee._id : undefined,
    metaLeadId: leadId,
    metaRawData: rawData,
    isActive: true,
    note: noteParts.join(" | ") || `Imported from Sheet at ${new Date().toISOString()}`,
    activities: [
      {
        message: `New Lead imported from Google Sheet (${source?.name || "Meta"})`,
        by: assignee ? assignee._id : undefined,
        date: new Date(),
      },
    ],
  };

  const newLead = await Lead.create(accountData);

  await incrementCount({
    statusId: newLead.leadStatus,
    sourceId: source ? source._id : undefined,
  });

  if (assignee?._id) {
    try {
      await Notification.create({
        recipient: assignee._id,
        title: "New Sheet Lead Received",
        message: `${newLead.fullName}${newLead.contact ? ` (${newLead.contact})` : ""} from ${source?.name || "Google Sheet"}`,
        type: "lead",
        relatedId: newLead._id,
        isRead: false,
      });
    } catch (notifErr) {
      console.warn("[SHEET-LEAD] Notification skipped:", notifErr.message);
    }
  }

  console.log("✅ Sheet Lead Saved:", newLead._id, newLead.fullName);
  return {
    success: true,
    created: true,
    leadId: newLead._id,
  };
};

exports.processSingleSheetLead = processSingleSheetLead;

// GET or POST /v1/api/meta/sync-sheet - Syncs leads directly from configured Google Sheet CSV URL
exports.syncGoogleSheet = async (req, res) => {
  try {
    const configuredSecret = (process.env.SHEET_WEBHOOK_SECRET || "").trim();
    if (configuredSecret) {
      const incomingSecret =
        req.headers["x-sheet-secret"] || req.query.secret || req.body?.secret || "";
      if (incomingSecret !== configuredSecret) {
        return res.status(403).json({
          success: false,
          error: "Invalid sheet webhook secret",
        });
      }
    }

    const { syncLeadsFromGoogleSheet } = require("../utils/googleSheetSync");
    const csvUrl = req.body?.csvUrl || req.query?.csvUrl || process.env.GOOGLE_SHEET_CSV_URL;
    const summary = await syncLeadsFromGoogleSheet(csvUrl);
    return res.status(200).json(summary);
  } catch (err) {
    console.error("❌ [SYNC-SHEET] Error:", err.message);
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
};

// POST /v1/api/meta/sheet-lead
exports.handleSheetLead = async (req, res) => {
  try {
    // Optional secret verification if SHEET_WEBHOOK_SECRET is configured in .env
    const configuredSecret = (process.env.SHEET_WEBHOOK_SECRET || "").trim();
    if (configuredSecret) {
      const incomingSecret =
        req.headers["x-sheet-secret"] ||
        req.query.secret ||
        req.body?.secret ||
        "";
      if (incomingSecret !== configuredSecret) {
        return res.status(403).json({
          success: false,
          error: "Invalid sheet webhook secret",
        });
      }
    }

    const payload = req.body;
    // Support batch sync (array of rows) or single row object
    const rowsList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.leads)
        ? payload.leads
        : [payload];

    if (rowsList.length === 1 && !Array.isArray(payload) && !Array.isArray(payload?.leads)) {
      const result = await processSingleSheetLead(rowsList[0]);
      return res.json(result);
    }

    const results = [];
    let created = 0;
    let duplicates = 0;
    let failed = 0;

    for (const row of rowsList) {
      try {
        const r = await processSingleSheetLead(row);
        results.push(r);
        if (r.created) created += 1;
        else duplicates += 1;
      } catch (rowErr) {
        failed += 1;
        results.push({ success: false, error: rowErr.message });
      }
    }

    return res.json({
      success: true,
      summary: { total: rowsList.length, created, duplicates, failed },
      results,
    });
  } catch (err) {
    console.error("❌ [SHEET-LEAD] Error:", err);
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
};
// POST /v1/api/meta/whatsapp-lead
exports.createWhatsappLead = async (req, res) => {
  try {
    console.log(req.body);
    
    const { fullName, contact, companyName, notes } = req.body;
 
    if (!fullName || !contact || !companyName) {
      return res.status(400).json({
        status: "Fail",
        message: "fullName, contact, and companyName are required",
      });
    }

    // 1. LeadStatus: "New Lead" find karo
    const leadStatus = await LeadStatus.findOne({
      name: { $regex: /^new lead$/i },
    });

    if (!leadStatus) {
      return res.status(400).json({
        status: "Fail",
        message: "Lead status 'New Lead' not found. Please create it first.",
      });
    }

    // 2. LeadSource: "WhatsApp" find karo, na ho to create karo
    let leadSource = await LeadSource.findOne({
      name: { $regex: /^whatsapp$/i },
    });

    if (!leadSource) {
      const lastSource = await LeadSource.findOne().sort({ order: -1 });
      const nextOrder = lastSource ? (lastSource.order || 0) + 1 : 1;
      leadSource = await LeadSource.create({ name: "WhatsApp", order: nextOrder });
    }

    // 3. Duplicate check by contact
    const existing = await Lead.findOne({ contact });
    if (existing) {
      return res.status(200).json({
        status: "Success",
        message: "Lead already exists",
        data: existing,
      });
    }

    // 4. Lead create karo
    const lead = await Lead.create({
      fullName,
      contact,
      companyName,
      email: `whatsapp_${contact}@placeholder.com`,
      note: notes || "",
      leadStatus: leadStatus._id,
      leadSource: leadSource._id,
    });

    await incrementCount({
      statusId: lead.leadStatus,
      sourceId: lead.leadSource,
    });

    return res.status(201).json({
      status: "Success",
      message: "WhatsApp lead created successfully",
      data: {
        ...lead.toObject(),
        leadStatus: { _id: leadStatus._id, name: leadStatus.name },
        leadSource: { _id: leadSource._id, name: leadSource.name },
      },
    });
  } catch (error) {
    return res.status(400).json({
      status: "Fail",
      message: error.message,
    });
  }
};


