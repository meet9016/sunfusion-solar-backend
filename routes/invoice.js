const express = require("express");
const router = express.Router();
const invoiceController = require("../controller/invoice");
const authMiddleware = require("../middleware/auth");

router.post("/", authMiddleware, invoiceController.createInvoice);
router.get("/", authMiddleware, invoiceController.getAllInvoices);
router.get("/:id/pdf", authMiddleware, invoiceController.downloadInvoicePdf);
router.get("/:id", authMiddleware, invoiceController.getInvoiceById);
router.put("/:id", authMiddleware, invoiceController.updateInvoice);
router.delete("/:id", authMiddleware, invoiceController.deleteInvoice);

module.exports = router;
