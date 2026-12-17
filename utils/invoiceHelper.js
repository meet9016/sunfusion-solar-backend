const round2 = (num) => {
  const n = Number(num);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
};

const formatIndianNumber = (num, decimals = 2) => {
  const n = Number(num);
  if (!Number.isFinite(n)) return (0).toFixed(decimals);
  return n.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const formatQty = (qty) => {
  const n = Number(qty);
  if (!Number.isFinite(n)) return "0";
  // Keep up to 3 decimal places without trailing unnecessary zeros if integer, or exact decimal
  if (Number.isInteger(n)) return String(n);
  return String(parseFloat(n.toFixed(4)));
};

const formatInvoiceDate = (rawDate) => {
  if (!rawDate) return "";
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return String(rawDate);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const dd = String(d.getDate()).padStart(2, "0");
  const mmm = months[d.getMonth()];
  const yyyy = d.getFullYear();
  return `${dd}-${mmm}-${yyyy}`;
};

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];

const TENS = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
];

const convertBelowHundred = (n) => {
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return one ? `${TENS[ten]} ${ONES[one]}` : TENS[ten];
};

const convertBelowThousand = (n) => {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(convertBelowHundred(rest));
  return parts.join(" ");
};

const integerToIndianWords = (num) => {
  if (num === 0) return "Zero";
  let n = Math.floor(Math.abs(num));
  const parts = [];

  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);

  const lakh = Math.floor(n / 100000);
  n %= 100000;
  if (lakh > 0) parts.push(`${convertBelowHundred(lakh)} Lakh`);

  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (thousand > 0) parts.push(`${convertBelowHundred(thousand)} Thousand`);

  if (n > 0) parts.push(convertBelowThousand(n));

  return parts.join(" ").trim();
};

const numberToIndianWords = (amount) => {
  const safeVal = Math.max(0, round2(amount));
  const rupees = Math.floor(safeVal);
  const paise = Math.round((safeVal - rupees) * 100);

  const rupeeWords = integerToIndianWords(rupees);
  if (paise > 0) {
    const paiseWords = convertBelowHundred(paise);
    return `Rupees ${rupeeWords} and ${paiseWords} Paise only`;
  }
  return `Rupees ${rupeeWords} only`;
};

/**
 * Computes line item amounts and invoice summary totals:
 * - When `item.amount` is provided (inclusive of CGST + SGST):
 *   - cgstAmount = round2(amount * cgstPercent / 100)
 *   - sgstAmount = round2(amount * sgstPercent / 100)
 *   - taxable = round2(cgstAmount + sgstAmount)
 *   - rate = round2(Math.max(0, amount - taxable))
 *   - totalBeforeTax = round2(sum of item.rate)
 * - Otherwise (legacy rate-based input):
 *   - taxable = round2(qty * rate)
 *   - cgstAmount = round2(taxable * cgstPercent / 100)
 *   - sgstAmount = round2(taxable * sgstPercent / 100)
 *   - amount = round2(taxable + cgstAmount + sgstAmount)
 *   - totalBeforeTax = round2(sum of item.taxable)
 * - grandTotal = Math.round(totalBeforeTax + totalCgst + totalSgst)
 * - roundOff = round2(grandTotal - (totalBeforeTax + totalCgst + totalSgst))
 */
const calculateInvoiceTotals = (rawItems = []) => {
  const computedItems = rawItems.map((item) => {
    const qty = Number(item.qty) > 0 ? Number(item.qty) : 1;
    const cgstPercent = Number(item.cgstPercent) || 0;
    const sgstPercent = Number(item.sgstPercent) || 0;
    const hasInputAmount =
      item.amount !== undefined && item.amount !== null && String(item.amount).trim() !== "";

    let rate;
    let taxable;
    let cgstAmount;
    let sgstAmount;
    let amount;

    if (hasInputAmount) {
      amount = round2(Number(item.amount) || 0);
      cgstAmount = round2((amount * cgstPercent) / 100);
      sgstAmount = round2((amount * sgstPercent) / 100);
      taxable = round2(cgstAmount + sgstAmount);
      rate = round2(Math.max(0, amount - taxable));
    } else {
      rate = Number(item.rate) || 0;
      taxable = round2(qty * rate);
      cgstAmount = round2((taxable * cgstPercent) / 100);
      sgstAmount = round2((taxable * sgstPercent) / 100);
      amount = round2(taxable + cgstAmount + sgstAmount);
    }

    return {
      itemName: String(item.itemName || "").trim(),
      itemCode: String(item.itemCode || "").trim(),
      hsnSac: String(item.hsnSac || "").trim(),
      qty,
      unit: String(item.unit || "").trim(),
      rate,
      taxable,
      cgstPercent,
      sgstPercent,
      cgstAmount,
      sgstAmount,
      amount,
      _isAmountMode: hasInputAmount,
    };
  });

  const totalBeforeTax = round2(
    computedItems.reduce(
      (sum, item) => sum + (item._isAmountMode ? item.rate : item.taxable),
      0
    )
  );
  const items = computedItems.map(({ _isAmountMode, ...rest }) => rest);
  const totalCgst = round2(
    items.reduce((sum, item) => sum + item.cgstAmount, 0)
  );
  const totalSgst = round2(
    items.reduce((sum, item) => sum + item.sgstAmount, 0)
  );

  const rawGrandTotal = round2(totalBeforeTax + totalCgst + totalSgst);
  const grandTotal = Math.round(rawGrandTotal);
  const roundOff = round2(grandTotal - rawGrandTotal);
  const amountInWords = numberToIndianWords(grandTotal);

  return {
    items,
    totalBeforeTax,
    totalCgst,
    totalSgst,
    roundOff,
    grandTotal,
    amountInWords,
  };
};

const buildHsnSummary = (items = []) => {
  const map = new Map();
  for (const item of items) {
    const hsnSac = String(item.hsnSac || "").trim();
    const cgstPercent = Number(item.cgstPercent) || 0;
    const sgstPercent = Number(item.sgstPercent) || 0;
    const key = `${hsnSac}__${cgstPercent}__${sgstPercent}`;

    if (!map.has(key)) {
      map.set(key, {
        hsnSac,
        taxable: 0,
        cgstPercent,
        cgstAmount: 0,
        sgstPercent,
        sgstAmount: 0,
      });
    }
    const entry = map.get(key);
    entry.taxable = round2(entry.taxable + (Number(item.taxable) || 0));
    entry.cgstAmount = round2(entry.cgstAmount + (Number(item.cgstAmount) || 0));
    entry.sgstAmount = round2(entry.sgstAmount + (Number(item.sgstAmount) || 0));
  }
  return Array.from(map.values());
};

module.exports = {
  round2,
  formatIndianNumber,
  formatQty,
  formatInvoiceDate,
  numberToIndianWords,
  calculateInvoiceTotals,
  buildHsnSummary,
};
