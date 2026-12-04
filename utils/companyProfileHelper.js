const fs = require("fs");
const path = require("path");
const COMPANY_PROFILE = require("../model/companyProfile");

const DEFAULT_PROFILE = {
  companyName: "SUNFUSION",
  proprietorName: "Milankumar Bhagubhai Raval (Proprietor)",
  address:
    "A-2, Sangam Township-1, LP Sawani Road, Behind CNG Pump,\nPal Palanpore Road, Surat, Gujarat - 394510",
  gstin: "24FRUPR2266F1ZA",
  phone: "+91 8200802153",
  email: "sunfusion17@gmail.com",
  website: "https://www.sunnfusion.in",
};

const getDefaultLogoDataUri = () => {
  const candidates = [
    path.join(__dirname, "../pdfs/sunfusion-logo.png"),
    path.join(__dirname, "../pdfs/brochure/sunfusion-logo.jpg"),
    path.join(__dirname, "../../sunfusion-solar-admin/public/logo/sunfusion1.png"),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === ".png" ? "image/png" : "image/jpeg";
      const base64 = fs.readFileSync(filePath).toString("base64");
      return `data:${mime};base64,${base64}`;
    }
  }
  return "";
};

const getCompanyProfileData = async () => {
  const doc = await COMPANY_PROFILE.findOne({ singletonKey: "default" }).lean();
  const merged = {
    companyName: doc?.companyName || DEFAULT_PROFILE.companyName,
    proprietorName: doc?.proprietorName || DEFAULT_PROFILE.proprietorName,
    address: doc?.address || DEFAULT_PROFILE.address,
    gstin: doc?.gstin || DEFAULT_PROFILE.gstin,
    phone: doc?.phone || DEFAULT_PROFILE.phone,
    email: doc?.email || DEFAULT_PROFILE.email,
    website: doc?.website || DEFAULT_PROFILE.website,
    logo: doc?.logo || "",
    hasCustomLogo: Boolean(doc?.logo),
    logoDataUri: doc?.logo || getDefaultLogoDataUri(),
  };
  return merged;
};

module.exports = {
  DEFAULT_PROFILE,
  getDefaultLogoDataUri,
  getCompanyProfileData,
};
