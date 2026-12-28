const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    whatsappMessageId: {
      type: String,
      unique: true,
      sparse: true,
    },

    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },

    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },

    from: {
      type: String,
      required: true,
    },

    to: {
      type: String,
      default: "",
    },

    messageType: {
      type: String,
      default: "text",
    },

    message: {
      type: String,
      default: "",
    },

    timestamp: {
      type: String,
      default: "",
    },

    direction: {
      type: String,
      enum: ["incoming", "outgoing"],
      default: "incoming",
    },

    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
    },

    status: {
      type: String,
      enum: ["pending", "sent", "delivered", "read", "failed"],
      default: "pending",
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Message", messageSchema);
