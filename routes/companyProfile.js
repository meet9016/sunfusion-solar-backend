const express = require("express");
const router = express.Router();
const createUploader = require("../utils/multer");
const upload = createUploader("images/CompanyLogo");
const companyProfileController = require("../controller/companyProfile");
const authMiddleware = require("../middleware/auth");

router.get("/", authMiddleware, companyProfileController.getCompanyProfile);
router.put("/", authMiddleware, upload.single("logo"), companyProfileController.updateCompanyProfile);

module.exports = router;
