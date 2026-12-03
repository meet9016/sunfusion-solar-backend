const mongoose = require("mongoose");

const Schema = mongoose.Schema;

const InvoiceItemSchema = new Schema(
  {
    itemName: {
      type: String,
      required: [true, "Item is required"],
      trim: true,
    },
    itemCode: {
      type: String,
      required: [true, "Item code is required"],
      trim: true,
    },
    hsnSac: {
      type: String,
      required: [true, "HSN / SAC is required"],
      trim: true,
    },
    qty: {
      type: Number,
      required: [true, "Qty is required"],
      min: [0.0001, "Qty must be greater than 0"],
    },
    unit: {
      type: String,
      required: [true, "Unit is required"],
      trim: true,
    },
    rate: {
      type: Number,
      required: [true, "Rate is required"],
      min: [0, "Rate cannot be negative"],
    },
    taxable: {
      type: Number,
      required: true,
      min: 0,
    },
    cgstPercent: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    sgstPercent: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    cgstAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    sgstAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: true }
);

const InvoiceSchema = new Schema(
  {
    invoiceNo: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    invoiceDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
    billingAddress: {
      type: String,
      required: [true, "Billing Address is required"],
      trim: true,
    },
    sameAsBilling: {
      type: Boolean,
      default: true,
    },
    shippingAddress: {
      type: String,
      required: [true, "Shipping Address is required"],
      trim: true,
    },
    items: {
      type: [InvoiceItemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "At least one invoice item is required",
      },
    },
    totalBeforeTax: {
      type: Number,
      required: true,
      default: 0,
    },
    totalCgst: {
      type: Number,
      required: true,
      default: 0,
    },
    totalSgst: {
      type: Number,
      required: true,
      default: 0,
    },
    roundOff: {
      type: Number,
      required: true,
      default: 0,
    },
    grandTotal: {
      type: Number,
      required: true,
      default: 0,
    },
    amountInWords: {
      type: String,
      required: true,
      default: "Rupees Zero only",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Staff",
    },
  },
  { timestamps: true }
);

const INVOICE = mongoose.model("invoice", InvoiceSchema);
module.exports = INVOICE;
