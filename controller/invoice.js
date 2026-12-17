const fs = require("fs");
const path = require("path");
const ejs = require("ejs");
const puppeteer = require("puppeteer");
const INVOICE = require("../model/invoice");
const {
  formatIndianNumber,
  formatQty,
  formatInvoiceDate,
  calculateInvoiceTotals,
  buildHsnSummary,
} = require("../utils/invoiceHelper");
const { getCompanyProfileData } = require("../utils/companyProfileHelper");

let invoiceBrowser = null;
const getBrowser = async () => {
  if (!invoiceBrowser || !invoiceBrowser.connected) {
    try {
      if (invoiceBrowser) {
        await invoiceBrowser.close().catch(() => {});
      }
    } catch (_) {}
    invoiceBrowser = await puppeteer.launch({
      headless: "new",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });
    invoiceBrowser.on("disconnected", () => {
      invoiceBrowser = null;
    });
  }
  return invoiceBrowser;
};

const readLogoDataUri = () => {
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

const validateInvoicePayload = (body) => {
  const billingAddress = String(body.billingAddress || "").trim();
  if (billingAddress.length < 5) {
    return "Billing Address must be at least 5 characters";
  }

  const sameAsBilling = Boolean(body.sameAsBilling);
  if (!sameAsBilling) {
    const shippingAddress = String(body.shippingAddress || "").trim();
    if (shippingAddress.length < 5) {
      return "Shipping Address must be at least 5 characters";
    }
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return "At least one invoice item is required";
  }

  for (let i = 0; i < body.items.length; i++) {
    const item = body.items[i] || {};
    const rowLabel = `Item #${i + 1}`;
    if (String(item.itemName || "").trim().length < 2) {
      return `${rowLabel}: Item name must be at least 2 characters`;
    }
    if (!/^\d{4,8}$/.test(String(item.hsnSac || "").trim())) {
      return `${rowLabel}: HSN / SAC must be 4 to 8 digits`;
    }
    if (item.qty !== undefined && item.qty !== null && String(item.qty).trim() !== "") {
      const qty = Number(item.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        return `${rowLabel}: Qty must be greater than 0`;
      }
    }
    if (!String(item.unit || "").trim()) {
      return `${rowLabel}: Unit is required`;
    }
    const hasAmount =
      item.amount !== undefined && item.amount !== null && String(item.amount).trim() !== "";
    if (hasAmount) {
      const amount = Number(item.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return `${rowLabel}: Amount must be 0 or greater`;
      }
    } else {
      const rate = Number(item.rate);
      if (!Number.isFinite(rate) || rate < 0) {
        return `${rowLabel}: Rate must be 0 or greater`;
      }
    }
    const cgstPercent = Number(item.cgstPercent);
    if (!Number.isFinite(cgstPercent) || cgstPercent < 0 || cgstPercent > 50) {
      return `${rowLabel}: CGST % must be between 0 and 50`;
    }
    const sgstPercent = Number(item.sgstPercent);
    if (!Number.isFinite(sgstPercent) || sgstPercent < 0 || sgstPercent > 50) {
      return `${rowLabel}: SGST % must be between 0 and 50`;
    }
  }

  return null;
};

const generateNextInvoiceNo = async () => {
  const latest = await INVOICE.findOne().sort({ createdAt: -1 }).select("invoiceNo");
  let nextNo = "SF0001";
  if (latest && latest.invoiceNo) {
    const match = latest.invoiceNo.match(/^(.*?)(\d+)$/);
    if (match) {
      const prefix = match[1] || "SF";
      const numPart = match[2];
      const nextNum = String(parseInt(numPart, 10) + 1).padStart(numPart.length, "0");
      nextNo = `${prefix}${nextNum}`;
    }
  }
  while (await INVOICE.exists({ invoiceNo: nextNo })) {
    const m = nextNo.match(/^(.*?)(\d+)$/);
    if (!m) break;
    nextNo = `${m[1]}${String(parseInt(m[2], 10) + 1).padStart(m[2].length, "0")}`;
  }
  return nextNo;
};

exports.createInvoice = async (req, res) => {
  try {
    const validationErr = validateInvoicePayload(req.body);
    if (validationErr) {
      return res.status(400).json({ status: "Fail", message: validationErr });
    }

    const invoiceNo = await generateNextInvoiceNo();
    const billingAddress = String(req.body.billingAddress).trim();
    const sameAsBilling = Boolean(req.body.sameAsBilling);
    const shippingAddress = sameAsBilling
      ? billingAddress
      : String(req.body.shippingAddress).trim();

    const totals = calculateInvoiceTotals(req.body.items);

    const created = await INVOICE.create({
      invoiceNo,
      invoiceDate: new Date(),
      billingAddress,
      sameAsBilling,
      shippingAddress,
      items: totals.items,
      totalBeforeTax: totals.totalBeforeTax,
      totalCgst: totals.totalCgst,
      totalSgst: totals.totalSgst,
      roundOff: totals.roundOff,
      grandTotal: totals.grandTotal,
      amountInWords: totals.amountInWords,
      createdBy: req.user?._id,
    });

    return res.status(201).json({
      status: "Success",
      message: "Invoice created successfully",
      data: created,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.getAllInvoices = async (req, res) => {
  try {
    const search = String(req.query.search || "").trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 10);
    const skip = (page - 1) * limit;

    const query = {};
    if (search) {
      const regex = { $regex: search, $options: "i" };
      query.$or = [
        { invoiceNo: regex },
        { billingAddress: regex },
        { shippingAddress: regex },
        { "items.itemName": regex },
        { "items.itemCode": regex },
        { "items.hsnSac": regex },
      ];
    }

    const totalRecords = await INVOICE.countDocuments(query);
    const invoices = await INVOICE.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    return res.status(200).json({
      status: "Success",
      message: "Invoices fetched successfully",
      pagination: {
        totalRecords,
        currentPage: page,
        totalPages: Math.ceil(totalRecords / limit),
        limit,
      },
      data: invoices,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.getInvoiceById = async (req, res) => {
  try {
    const invoice = await INVOICE.findById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ status: "Fail", message: "Invoice not found" });
    }
    return res.status(200).json({
      status: "Success",
      message: "Invoice fetched successfully",
      data: invoice,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.updateInvoice = async (req, res) => {
  try {
    const existing = await INVOICE.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ status: "Fail", message: "Invoice not found" });
    }

    const validationErr = validateInvoicePayload(req.body);
    if (validationErr) {
      return res.status(400).json({ status: "Fail", message: validationErr });
    }

    const billingAddress = String(req.body.billingAddress).trim();
    const sameAsBilling = Boolean(req.body.sameAsBilling);
    const shippingAddress = sameAsBilling
      ? billingAddress
      : String(req.body.shippingAddress).trim();

    const totals = calculateInvoiceTotals(req.body.items);

    const updated = await INVOICE.findByIdAndUpdate(
      req.params.id,
      {
        billingAddress,
        sameAsBilling,
        shippingAddress,
        items: totals.items,
        totalBeforeTax: totals.totalBeforeTax,
        totalCgst: totals.totalCgst,
        totalSgst: totals.totalSgst,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        amountInWords: totals.amountInWords,
      },
      { new: true, runValidators: true }
    );

    return res.status(200).json({
      status: "Success",
      message: "Invoice updated successfully",
      data: updated,
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.deleteInvoice = async (req, res) => {
  try {
    const deleted = await INVOICE.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ status: "Fail", message: "Invoice not found" });
    }
    return res.status(200).json({
      status: "Success",
      message: "Invoice deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({ status: "Fail", message: error.message });
  }
};

exports.downloadInvoicePdf = async (req, res) => {
  let page = null;
  try {
    const invoice = await INVOICE.findById(req.params.id).lean();
    if (!invoice) {
      return res.status(404).json({ status: "Fail", message: "Invoice not found" });
    }

    const templatePath = path.join(__dirname, "../views/invoiceTemplate.ejs");
    const company = await getCompanyProfileData();
    const logoDataUri = company.logoDataUri || readLogoDataUri();
    const hsnSummary = buildHsnSummary(invoice.items);
    const formattedDate = formatInvoiceDate(invoice.invoiceDate || invoice.createdAt);

    const html = await ejs.renderFile(templatePath, {
      invoice,
      company,
      hsnSummary,
      formattedDate,
      logoDataUri,
      fmt: (val) => formatIndianNumber(val, 2),
      fmtQty: formatQty,
    });

    const browser = await getBrowser();
    if (!browser.connected) {
      throw new Error("Puppeteer browser is disconnected");
    }

    page = await browser.newPage();
    await page.setContent(html, {
      waitUntil: "load",
      timeout: 30000,
    });

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
    });

    const safeFileNo = String(invoice.invoiceNo || "invoice").replace(/[^a-zA-Z0-9_-]/g, "_");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Invoice_${safeFileNo}.pdf"`);
    return res.send(Buffer.from(pdfBuffer));
  } catch (error) {
    console.error("Invoice PDF generation error:", error);
    invoiceBrowser = null;
    if (!res.headersSent) {
      return res.status(500).json({ status: "Fail", message: "Failed to generate invoice PDF" });
    }
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
  }
};
