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
    // Stores WhatsApp message interaction details
    // These fields help manage message actions inside GPGS Connect.

    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null,
    },

    reactions: [
      {
        // Employee who reacted to the message
        employeeId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Employee",
        },

        // Selected emoji
        emoji: {
          type: String,
          required: true,
        },

        // Time when reaction was added
        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // Message pin information
    isPinned: {
      type: Boolean,
      default: false,
    },

    pinnedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
    },

    pinnedAt: {
      type: Date,
      default: null,
    },

    // Message star information
    isStarred: {
      type: Boolean,
      default: false,
    },

    starredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
    },

    starredAt: {
      type: Date,
      default: null,
    },

    // Message deletion information
    isDeleted: {
      type: Boolean,
      default: false,
    },

    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
    },

    deletedAt: {
      type: Date,
      default: null,
    },
  },

  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Message", messageSchema);
