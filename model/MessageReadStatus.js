const mongoose = require("mongoose");

const messageReadStatusSchema = new mongoose.Schema(
  {
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      required: true,
    },

    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      required: true,
    },

    isRead: {
      type: Boolean,
      default: false,
    },

    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// One read-status record per employee per message
messageReadStatusSchema.index(
  { messageId: 1, employeeId: 1 },
  { unique: true },
);

module.exports = mongoose.model("MessageReadStatus", messageReadStatusSchema);
