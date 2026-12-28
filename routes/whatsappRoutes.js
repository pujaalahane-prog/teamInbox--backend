const express = require("express");

const router = express.Router();

const {
  verifyWebhook,
  receiveMessage,
  sendMessage,
  sendMediaMessage,
  getConversations,
  getConversationMessages,
  markMessageAsRead,
  getUnreadCount,
  markConversationAsRead,
} = require("../controllers/whatsappController");
const authMiddleware = require("../middleware/authMiddleware");

// Import WhatsApp media upload middleware
const whatsappUpload = require("../middleware/whatsappUpload");

// Meta Webhook Verification
router.get("/webhook", verifyWebhook);

// Receive Incoming WhatsApp Messages
router.post("/webhook", receiveMessage);

router.post("/send-message", authMiddleware, sendMessage);
// Send WhatsApp media (image, video, audio or PDF)
router.post(
  "/send-media",
  authMiddleware,
  whatsappUpload.single("file"),
  sendMediaMessage
);
// Get Shared Inbox Conversations
router.get("/conversations", authMiddleware, getConversations);
// Get Conversation Message History
router.get(
  "/conversations/:conversationId/messages",
  authMiddleware,
  getConversationMessages
);
// Mark Message as Read
router.patch(
  "/conversations/:conversationId/read-all",
  authMiddleware,
  markConversationAsRead,
);
// Get Employee Unread Message Count
router.get(
  "/unread-count",
  authMiddleware,
  getUnreadCount
);
module.exports = router;
