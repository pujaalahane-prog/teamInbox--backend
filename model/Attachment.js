const mongoose = require("mongoose");

const attachmentSchema = new mongoose.Schema(
  {
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      required: true,
    },

    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },

    fileName: {
      type: String,
      default: "",
    },

    fileType: {
      type: String,
      enum: ["image", "video", "document", "audio", "other"],
      default: "other",
    },

    mimeType: {
      type: String,
      default: "",
    },

    fileUrl: {
      type: String,
      required: true,
    },

    fileSize: {
      type: Number,
      default: 0,
    },

    whatsappMediaId: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Attachment", attachmentSchema);
