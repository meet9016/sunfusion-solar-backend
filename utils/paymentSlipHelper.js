const fs = require("fs");
const path = require("path");
const ejs = require("ejs");
const puppeteer = require("puppeteer");
const { round2, numberToIndianWords } = require("./invoiceHelper");
const { getCompanyProfileData } = require("./companyProfileHelper");

let slipBrowser = null;
const getBrowser = async () => {
  if (!slipBrowser || !slipBrowser.connected) {
    try {
      if (slipBrowser) {
        await slipBrowser.close().catch(() => {});
      }
    } catch (_) {}
    slipBrowser = await puppeteer.launch({
      headless: "new",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });
    slipBrowser.on("disconnected", () => {
      slipBrowser = null;
    });
  }
  return slipBrowser;
};

const readImageDataUri = (candidates) => {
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

const readLogoDataUri = () =>
  readImageDataUri([
    path.join(__dirname, "../pdfs/sunfusion-logo.png"),
    path.join(__dirname, "../pdfs/brochure/sunfusion-logo.jpg"),
    path.join(__dirname, "../../sunfusion-solar-admin/public/logo/sunfusion1.png"),
  ]);

const readScannerDataUri = () =>
  readImageDataUri([path.join(__dirname, "../pdfs/icici-scanner.png")]);

const formatSlipDate = (rawDate) => {
  if (!rawDate) return "";
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return String(rawDate);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

const formatRupees = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num)) return "0";
  const rounded = round2(num);
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.001;
  return rounded.toLocaleString("en-IN", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
};

const formatAmountInWordsTitle = (amount) => {
  return numberToIndianWords(amount).replace(/\bonly$/, "Only");
};

const generateNextSlipNo = async (LEAD) => {
  const leadsWithSlips = await LEAD.find({ "payments.0": { $exists: true } })
    .select("payments.slipNo")
    .lean();

  let maxNum = 0;
  let totalCount = 0;

  for (const l of leadsWithSlips) {
    const arr = Array.isArray(l.payments) ? l.payments : [];
    totalCount += arr.length;
    for (const p of arr) {
      if (p.slipNo) {
        const match = String(p.slipNo).match(/(\d+)$/);
        if (match) {
          const n = parseInt(match[1], 10);
          if (n > maxNum) maxNum = n;
        }
      }
    }
  }

  const nextNumber = Math.max(maxNum, totalCount) + 1;
  return `SF/${String(nextNumber).padStart(4, "0")}`;
};

const buildPaymentSlipViewData = ({ lead, payment, projectDetail, paymentIndex }) => {
  const payments = Array.isArray(lead.payments) ? lead.payments : [];
  const idx = typeof paymentIndex === "number" && paymentIndex >= 0
    ? paymentIndex
    : payments.findIndex((p) => String(p._id) === String(payment._id));

  const cumulativeUpToIdx = payments
    .slice(0, idx >= 0 ? idx + 1 : payments.length)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const amountReceived = round2(Number(payment.amount) || 0);
  const paidTillDate =
    payment.paidTillDate !== undefined && payment.paidTillDate !== null
      ? round2(Number(payment.paidTillDate))
      : round2(cumulativeUpToIdx);

  const totalProjectCost =
    payment.totalProjectCost !== undefined && payment.totalProjectCost !== null
      ? round2(Number(payment.totalProjectCost))
      : round2(Number(projectDetail?.projectAmount || lead.amount || paidTillDate));

  const balanceDue =
    payment.balanceDue !== undefined && payment.balanceDue !== null
      ? round2(Math.max(0, Number(payment.balanceDue)))
      : round2(Math.max(0, totalProjectCost - paidTillDate));

  const slipNo =
    payment.slipNo ||
    `SF/${String((idx >= 0 ? idx : 0) + 1).padStart(4, "0")}`;

  const siteParts = [lead.address, lead.city].filter((v) => v && String(v).trim());
  const defaultSiteAddress = siteParts.join(", ") || "-";

  const rawKw = payment.systemSize || lead.kwRequirement || "";
  const systemSizeDisplay = rawKw
    ? /kw/i.test(String(rawKw))
      ? String(rawKw)
      : `${rawKw} kWp`
    : "-";

  const formattedDate = formatSlipDate(payment.date || payment.createdAt || new Date());
  const bankAndDate = payment.bankName
    ? `${payment.bankName} | ${formattedDate}`
    : formattedDate;

  return {
    slipNo,
    date: formattedDate,
    customerName: payment.customerName || lead.fullName || "-",
    phone: payment.phone || lead.contact || "-",
    siteAddress: payment.siteAddress || defaultSiteAddress,
    projectRefNo: payment.projectRefNo || projectDetail?.leadRefrance || `SF-P${String((idx >= 0 ? idx : 0) + 1).padStart(3, "0")}`,
    systemSize: systemSizeDisplay,
    paymentStage: payment.paymentStage || (idx === 0 ? "ADVANCE" : "INSTALLMENT"),
    paymentMode: payment.mode || "-",
    txnRefNo: payment.txnRefNo || "-",
    bankAndDate,
    amountReceivedFormatted: formatRupees(amountReceived),
    totalProjectCostFormatted: formatRupees(totalProjectCost),
    paidTillDateFormatted: formatRupees(paidTillDate),
    balanceDueFormatted: formatRupees(balanceDue),
    amountInWords: payment.amountInWords || formatAmountInWordsTitle(amountReceived),
  };
};

const renderPaymentSlipPdfBuffer = async ({ lead, payment, projectDetail, paymentIndex }) => {
  let page = null;
  try {
    const templatePath = path.join(__dirname, "../views/paymentSlipTemplate.ejs");
    const company = await getCompanyProfileData();
    const logoDataUri = company.logoDataUri || readLogoDataUri();
    const scannerDataUri = readScannerDataUri();
    const slip = buildPaymentSlipViewData({ lead, payment, projectDetail, paymentIndex });

    const html = await ejs.renderFile(templatePath, {
      slip,
      company,
      logoDataUri,
      scannerDataUri,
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

    return {
      buffer: Buffer.from(pdfBuffer),
      slipNo: slip.slipNo,
    };
  } catch (error) {
    console.error("Payment Slip PDF error:", error);
    slipBrowser = null;
    throw error;
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
  }
};

module.exports = {
  formatSlipDate,
  formatRupees,
  formatAmountInWordsTitle,
  generateNextSlipNo,
  buildPaymentSlipViewData,
  renderPaymentSlipPdfBuffer,
};
