const sharp = require("sharp");
const COMPANY_PROFILE = require("../model/companyProfile");
const { getCompanyProfileData } = require("../utils/companyProfileHelper");

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

exports.getCompanyProfile = async (req, res) => {
  try {
    const profile = await getCompanyProfileData();
    return res.status(200).json({
      status: "Success",
      message: "Company profile fetched successfully",
      data: profile,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.updateCompanyProfile = async (req, res) => {
  try {
    const companyName = String(req.body.companyName || "").trim();
    const proprietorName = String(req.body.proprietorName || "").trim();
    const address = String(req.body.address || "").trim();
    const gstin = String(req.body.gstin || "").trim().toUpperCase();
    const phone = String(req.body.phone || "").trim();
    const email = String(req.body.email || "").trim();
    const website = String(req.body.website || "").trim();
    const resetLogo = String(req.body.resetLogo || "") === "true";

    if (companyName.length < 2) {
      return res.status(400).json({ status: "Fail", message: "Company Name is required" });
    }
    if (proprietorName.length < 2) {
      return res.status(400).json({ status: "Fail", message: "Proprietor Name is required" });
    }
    if (address.length < 5) {
      return res.status(400).json({ status: "Fail", message: "Address must be at least 5 characters" });
    }
    if (!GSTIN_REGEX.test(gstin)) {
      return res.status(400).json({ status: "Fail", message: "Valid 15-character GSTIN is required" });
    }
    if (phone.length < 8) {
      return res.status(400).json({ status: "Fail", message: "Valid Phone number is required" });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ status: "Fail", message: "Valid Email is required" });
    }
    if (!website) {
      return res.status(400).json({ status: "Fail", message: "Website is required" });
    }

    const updateFields = {
      singletonKey: "default",
      companyName,
      proprietorName,
      address,
      gstin,
      phone,
      email,
      website,
    };

    if (req.file) {
      if (!req.file.mimetype || !req.file.mimetype.startsWith("image/")) {
        return res.status(400).json({ status: "Fail", message: "Only image files are allowed for logo" });
      }
      if (req.file.size > 5 * 1024 * 1024) {
        return res.status(400).json({ status: "Fail", message: "Logo file size must be under 5MB" });
      }

      try {
        const optimizedBuffer = await sharp(req.file.buffer)
          .resize({ width: 600, height: 220, fit: "inside", withoutEnlargement: true })
          .png()
          .toBuffer();
        updateFields.logo = `data:image/png;base64,${optimizedBuffer.toString("base64")}`;
      } catch (_) {
        updateFields.logo = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
      }
    } else if (resetLogo) {
      updateFields.logo = "";
    }

    await COMPANY_PROFILE.findOneAndUpdate(
      { singletonKey: "default" },
      { $set: updateFields },
      { upsert: true, new: true, runValidators: true }
    );

    const updatedProfile = await getCompanyProfileData();
    return res.status(200).json({
      status: "Success",
      message: "Company profile updated successfully",
      data: updatedProfile,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};
