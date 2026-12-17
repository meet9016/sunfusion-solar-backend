const mongoose = require("mongoose");
const Counter = require("./counter");

const { Schema } = mongoose;

const LeadSchema = new Schema(
  {
    leadNumber: {
      type: Number,
      unique: true,
      sparse: true,
      index: true,
    },

    fullName: {
      type: String,
    },

    contact: {
      type: String,
    },

    email: {
      type: String,
      lowercase: true,
    },

    kwRequirement: {
      type: String,
    },

    discomName: {
      type: String,
    },

    leadrefrance: {
      type: String,
    },

    address: {
      type: String,
    },

    city: {
      type: String,
    },

    locationLink: {
      type: String,
    },

    leadStatus: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "leadStatus",
    },

    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    leadLabel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "leadLabel",
    },
    projecttype: {
      type: String,
    },
    note: {
      type: String,
      trim: true,
    },
    lostReason: {
      type: String,
    },
    lostDate: {
      type: Date,
    },
    wonDate: {
      type: Date,
    },
    followUps: [
      {
        date: { type: Date },
        time: { type: String },
        note: { type: String, trim: true },
        staff: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    attachments: [
      {
        originalName: String,
        filename: String,
        path: String,
      },
    ],
    activities: [
      {
        message: { type: String },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        date: { type: Date, default: Date.now },
      }
    ],
    quotation: {
      date: Date,
      solarModule: String,
      inverter: String,
      options: [String],
      rows: [
        {
          title: String,
          values: [String]
        }
      ]
    },
    quotations: [
      {
        date: Date,
        solarModule: String,
        inverter: String,
        options: [String],
        rows: [
          {
            title: String,
            values: [String]
          }
        ]
      }
    ],
    isActive: {
      type: Boolean,
      default: true,
    },
    isVisitDone: {
      type: Boolean,
      default: false
    },
    isVisitCompleted: {
      type: Boolean,
      default: false
    },
    visitDate: {
      type: Date,
      default: null
    },
    visitNote: {
      type: String,
      trim: true
    },
    nextFollowupDate: {
      type: Date,
      default: null,
    },
    nextFollowupTime: {
      type: String,
      default: null,
    },
    lastFollowUp: {
      type: Date,
    },
    metaLeadId: {
      type: String,
      unique: true,
      sparse: true
    },
    metaRawData: {
      type: Object
    },
    paymentAmount: {
      type: Number,
      default: 0,
    },
    payments: [
      {
        slipNo: { type: String, trim: true },
        customerName: { type: String, trim: true },
        phone: { type: String, trim: true },
        siteAddress: { type: String, trim: true },
        projectRefNo: { type: String, trim: true },
        systemSize: { type: String, trim: true },
        paymentStage: { type: String, trim: true },
        amount: { type: Number, required: true },
        date: { type: Date, required: true },
        mode: {
          type: String,
          required: true,
          enum: ['Cash', 'GPay', 'Bank Transfer', 'UPI', 'Cheque', 'NEFT / RTGS'],
        },
        txnRefNo: { type: String, trim: true },
        bankName: { type: String, trim: true },
        totalProjectCost: { type: Number },
        paidTillDate: { type: Number },
        balanceDue: { type: Number },
        amountInWords: { type: String, trim: true },
        proof: {
          originalName: String,
          filename: String,
          path: String,
        },
        createdAt: { type: Date, default: Date.now }
      }
    ],
    assignedStock: [
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'product' },
        category: { type: mongoose.Schema.Types.ObjectId, ref: 'category' },
        quantity: { type: Number },
        date: { type: Date, default: Date.now }
      }
    ]
  },
  {
    timestamps: true,
  },
);

// Create indexes for performance
LeadSchema.index({ leadStatus: 1, createdAt: -1 });
LeadSchema.index({ assignedTo: 1, createdAt: -1 });
LeadSchema.index({ createdBy: 1, createdAt: -1 });
LeadSchema.index({ isActive: 1, createdAt: -1 });
LeadSchema.index({ nextFollowupDate: 1, nextFollowupTime: 1 });

// Text index for search fields
LeadSchema.index({ 
  fullName: 'text', 
  email: 'text', 
  contact: 'text', 
  kwRequirement: 'text', 
  discomName: 'text' 
});

// Auto-assign sequential permanent leadNumber (1, 2, 3...) when creating a new Lead
LeadSchema.pre("save", async function () {
  if (!this.isNew || (this.leadNumber !== undefined && this.leadNumber !== null)) {
    return;
  }

  let existingCounter = await Counter.findById("leadNumber").lean();
  if (!existingCounter) {
    const latestLead = await this.constructor
      .findOne({ leadNumber: { $exists: true, $ne: null } })
      .sort({ leadNumber: -1 })
      .select("leadNumber")
      .lean();
    const initialSeq = latestLead?.leadNumber || 0;
    await Counter.updateOne(
      { _id: "leadNumber" },
      { $setOnInsert: { seq: initialSeq } },
      { upsert: true }
    );
  }

  const counter = await Counter.findOneAndUpdate(
    { _id: "leadNumber" },
    { $inc: { seq: 1 } },
    { returnDocument: "after", upsert: true }
  );
  this.leadNumber = counter.seq;
});

const LEAD = mongoose.model("Lead", LeadSchema);
module.exports = LEAD;
