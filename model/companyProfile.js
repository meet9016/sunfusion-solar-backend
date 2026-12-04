const mongoose = require("mongoose");

const Schema = mongoose.Schema;

const CompanyProfileSchema = new Schema(
  {
    singletonKey: {
      type: String,
      default: "default",
      unique: true,
    },
    companyName: {
      type: String,
      required: true,
      trim: true,
      default: "SUNFUSION",
    },
    proprietorName: {
      type: String,
      required: true,
      trim: true,
      default: "Milankumar Bhagubhai Raval (Proprietor)",
    },
    address: {
      type: String,
      required: true,
      trim: true,
      default:
        "A-2, Sangam Township-1, LP Sawani Road, Behind CNG Pump,\nPal Palanpore Road, Surat, Gujarat - 394510",
    },
    gstin: {
      type: String,
      required: true,
      trim: true,
      default: "24FRUPR2266F1ZA",
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      default: "+91 8200802153",
    },
    email: {
      type: String,
      required: true,
      trim: true,
      default: "sunfusion17@gmail.com",
    },
    website: {
      type: String,
      required: true,
      trim: true,
      default: "https://www.sunnfusion.in",
    },
    logo: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

const COMPANY_PROFILE = mongoose.model("companyProfile", CompanyProfileSchema);
module.exports = COMPANY_PROFILE;
