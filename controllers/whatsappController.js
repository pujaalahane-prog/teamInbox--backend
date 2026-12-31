const Message = require("../model/Message");
const Customer = require("../model/Customer");
const Conversation = require("../model/Conversation");
const Employee = require("../model/Employee");
const MessageReadStatus = require("../model/MessageReadStatus");
const axios = require("axios");
const mongoose = require("mongoose");
// Process incoming WhatsApp media and upload it to Cloudinary
const processIncomingMedia = require("../utils/processIncomingMedia");

// Access saved attachments to prevent duplicate uploads
const Attachment = require("../model/Attachment");

// Handle multipart/form-data uploads to Meta WhatsApp API
const FormData = require("form-data");

// Upload outgoing WhatsApp attachments to Cloudinary
const uploadToCloudinary = require("../utils/uploadToCloudinary");

// ========================================
// META WEBHOOK VERIFICATION - GET
// ========================================
exports.verifyWebhook = (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    console.log("WhatsApp Webhook Verified Successfully");

    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
};

// ========================================
// RECEIVE WHATSAPP MESSAGE - POST
// ========================================


exports.receiveMessage = async (req, res) => {
  try {
    // Read the incoming webhook payload from Meta
    const body = req.body;

    // Accept only WhatsApp Business Account webhooks
    if (body.object !== "whatsapp_business_account") {
      return res.sendStatus(404);
    }

    // Process all webhook entries
    const entries = body.entry || [];

    for (const entry of entries) {
      // Read all changes inside the current entry
      const changes = entry.changes || [];

      for (const change of changes) {
        // Extract webhook data
        const value = change.value || {};

        // Extract incoming messages and delivery statuses separately
        const messages = value.messages || [];
        const statuses = value.statuses || [];

        // Get Socket.IO instance for realtime employee notifications
        const io = req.app.get("io");

        // ==========================================
        // 1. PROCESS WHATSAPP DELIVERY STATUS
        // ==========================================

        // Process delivery updates independently of incoming messages
        for (const status of statuses) {
          const updatedMessage = await Message.findOneAndUpdate(
            {
              whatsappMessageId: status.id,
            },
            {
              $set: {
                status: status.status,
              },
            },
            {
              new: true,
            },
          );

          if (updatedMessage) {
            // Log the updated WhatsApp delivery status
            console.log("WhatsApp Delivery Status Updated:", {
              messageId: status.id,
              status: status.status,
              recipient: status.recipient_id,
            });

            // Notify all connected employees about status changes
            if (io) {
              io.emit("message_status_updated", {
                messageId: updatedMessage._id,
                whatsappMessageId: status.id,
                status: status.status,
                recipient: status.recipient_id,
              });
            }
          } else {
            console.log("Message not found for status update:", status.id);
          }
        }

        // ==========================================
        // 2. PROCESS INCOMING WHATSAPP MESSAGES
        // ==========================================

        for (const msg of messages) {
          // Find the WhatsApp contact associated with this sender
          const contact = (value.contacts || []).find(
            (item) => item.wa_id === msg.from,
          );

          // Extract the customer's WhatsApp profile name
          const customerName = contact?.profile?.name || "";

          // Extract text or media caption from the incoming message
          const messageText =
            msg.text?.body ||
            msg.image?.caption ||
            msg.video?.caption ||
            msg.document?.caption ||
            msg.audio?.caption ||
            "";

          // Identify supported incoming media types
          const supportedMediaTypes = ["image", "video", "document", "audio"];

          const isMediaMessage = supportedMediaTypes.includes(msg.type);

          // ==========================================
          // 3. FIND OR CREATE CUSTOMER
          // ==========================================

          const customer = await Customer.findOneAndUpdate(
            {
              phoneNumber: msg.from,
            },
            {
              $set: {
                whatsappUserId: msg.from,
                ...(customerName ? { name: customerName } : {}),
              },
            },
            {
              new: true,
              upsert: true,
              setDefaultsOnInsert: true,
            },
          );

          // ==========================================
          // 4. FIND OR CREATE CONVERSATION
          // ==========================================

          let conversation = await Conversation.findOne({
            customerId: customer._id,
            status: "open",
          });

          // Create a new conversation if no open conversation exists
          if (!conversation) {
            conversation = await Conversation.create({
              customerId: customer._id,
              status: "open",
            });
          }

          // ==========================================
          // 5. PREVENT DUPLICATE MESSAGE PROCESSING
          // ==========================================

          const existingMessage = await Message.findOne({
            whatsappMessageId: msg.id,
          });

          if (existingMessage) {
            // If media upload failed earlier, retry it when Meta resends the webhook
            if (isMediaMessage) {
              const existingAttachment = await Attachment.findOne({
                messageId: existingMessage._id,
              });

              // Upload media only when its attachment does not exist
              if (!existingAttachment) {
                await processIncomingMedia(
                  msg,
                  customer._id,
                  existingMessage._id,
                );

                console.log("Incoming Media Retry Successful:", msg.id);
              }
            }

            // Do not create the same WhatsApp message again
            continue;
          }

          // ==========================================
          // 6. SAVE INCOMING MESSAGE
          // ==========================================

          const savedMessage = await Message.create({
            whatsappMessageId: msg.id,
            customerId: customer._id,
            conversationId: conversation._id,
            from: msg.from,
            to: value.metadata?.display_phone_number || "",
            messageType: msg.type || "unknown",
            message: messageText,
            timestamp: msg.timestamp || "",
            direction: "incoming",
            status: "delivered",
          });

          // ==========================================
          // 7. DOWNLOAD AND UPLOAD MEDIA
          // ==========================================

          let savedAttachment = null;

          // Process only supported media messages
          if (isMediaMessage) {
            // Download the file from Meta and upload it to Cloudinary
            savedAttachment = await processIncomingMedia(
              msg,
              customer._id,
              savedMessage._id,
            );

            console.log("Incoming Media Uploaded Successfully:", {
              type: msg.type,
              mediaId: msg[msg.type]?.id,
              fileUrl: savedAttachment.fileUrl,
            });
          }

          // ==========================================
          // 8. UPDATE CONVERSATION
          // ==========================================

          // Use a readable label when a media message has no caption
          const conversationMessage =
            messageText || `[${msg.type || "unknown"}]`;

          conversation.lastMessage = conversationMessage;

          // Convert the WhatsApp Unix timestamp into JavaScript Date
          conversation.lastMessageAt = msg.timestamp
            ? new Date(Number(msg.timestamp) * 1000)
            : new Date();

          await conversation.save();

          // ==========================================
          // 9. CREATE INDIVIDUAL EMPLOYEE READ STATUS
          // ==========================================

          // Get all active employees
          const employees = await Employee.find({
            isActive: true,
          }).select("_id");

          // Create an unread status for every active employee
          if (employees.length > 0) {
            const operations = employees.map((employee) => ({
              updateOne: {
                filter: {
                  messageId: savedMessage._id,
                  employeeId: employee._id,
                },
                update: {
                  $setOnInsert: {
                    messageId: savedMessage._id,
                    employeeId: employee._id,
                    isRead: false,
                    readAt: null,
                  },
                },
                upsert: true,
              },
            }));

            // Save all employee read statuses in one database operation
            await MessageReadStatus.bulkWrite(operations);
          }

          // ==========================================
          // 10. UPDATE CUSTOMER LAST MESSAGE TIME
          // ==========================================

          customer.lastMessageAt = conversation.lastMessageAt;
          await customer.save();

          // ==========================================
          // 11. SEND REALTIME SOCKET NOTIFICATION
          // ==========================================

          if (io) {
            // Notify connected employees about the new incoming message
            io.emit("new_message", {
              messageId: savedMessage._id,
              conversationId: conversation._id,
              customerId: customer._id,
              customerName: customer.name,
              from: msg.from,
              message: messageText,
              messageType: msg.type || "unknown",
              direction: "incoming",
              createdAt: savedMessage.createdAt,

              // Include uploaded attachment details for media messages
              attachment: savedAttachment
                ? {
                    _id: savedAttachment._id,
                    fileName: savedAttachment.fileName,
                    fileType: savedAttachment.fileType,
                    mimeType: savedAttachment.mimeType,
                    fileUrl: savedAttachment.fileUrl,
                    fileSize: savedAttachment.fileSize,
                  }
                : null,
            });
          }

          // ==========================================
          // 12. LOG SUCCESSFUL MESSAGE PROCESSING
          // ==========================================

          console.log("Incoming WhatsApp Message Saved:", {
            customer: customerName || msg.from,
            type: msg.type,
            message: messageText,
            attachmentUploaded: Boolean(savedAttachment),
            employeeReadStatuses: employees.length,
          });
        }
      }
    }

    // Acknowledge successful webhook processing to Meta
    return res.sendStatus(200);
  } catch (error) {
    // Log webhook errors for debugging
    console.error("WhatsApp Webhook Error:", error);

    // Return an error so Meta can retry webhook delivery
    return res.sendStatus(500);
  }
};





exports.sendMessage = async (req, res) => {
  try {
const { to, message } = req.body;

const employeeId = req.employee.employeeId;

    if (!to || !message || !employeeId) {
      return res.status(400).json({
        success: false,
        message: "Phone number, message and employeeId are required",
      });
    }

    // 1. Find Employee
    const employee = await Employee.findOne({
      _id: employeeId,
      isActive: true,
    });

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Active employee not found",
      });
    }

    // 2. Find Customer
    const customer = await Customer.findOne({
      phoneNumber: to,
    });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found. Customer must message us first.",
      });
    }

    // 3. Find Open Conversation
    let conversation = await Conversation.findOne({
      customerId: customer._id,
      status: "open",
    });

    if (!conversation) {
      conversation = await Conversation.create({
        customerId: customer._id,
        status: "open",
      });
    }

    // 4. Send WhatsApp Message
    const response = await axios.post(
      `https://graph.facebook.com/v27.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: {
          body: message,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
      },
    );

    // 5. Get WhatsApp Message ID
    const whatsappMessageId = response.data.messages?.[0]?.id;

    // 6. Save Outgoing Message
    const savedMessage = await Message.create({
      whatsappMessageId,
      customerId: customer._id,
      conversationId: conversation._id,
      from: process.env.WHATSAPP_PHONE_NUMBER_ID,
      to,
      messageType: "text",
      message,
      timestamp: Math.floor(Date.now() / 1000).toString(),
      direction: "outgoing",
      employeeId: employee._id,
      status: "sent",
    });

    // 7. Update Conversation
    conversation.lastMessage = message;
    conversation.lastMessageAt = new Date();
    await conversation.save();

    // 8. Update Customer
    customer.lastMessageAt = new Date();
    await customer.save();

    // 9. Create Employee Read Status
    const employees = await Employee.find({
      isActive: true,
    }).select("_id");

    if (employees.length > 0) {
      await MessageReadStatus.bulkWrite(
        employees.map((item) => ({
          updateOne: {
            filter: {
              messageId: savedMessage._id,
              employeeId: item._id,
            },
            update: {
              $setOnInsert: {
                messageId: savedMessage._id,
                employeeId: item._id,
                isRead: item._id.equals(employee._id),
                readAt: item._id.equals(employee._id) ? new Date() : null,
              },
            },
            upsert: true,
          },
        })),
      );
    }

    // 10. Notify Connected Employees
    const io = req.app.get("io");

    if (io) {
      io.emit("new_message", {
        messageId: savedMessage._id,
        conversationId: conversation._id,
        customerId: customer._id,
        customerName: customer.name,
        from: savedMessage.from,
        to,
        message,
        direction: "outgoing",
        employeeId: employee._id,
        employeeName: employee.name,
        status: "sent",
        createdAt: savedMessage.createdAt,
      });
    }

    return res.status(200).json({
      success: true,
      message: "WhatsApp message sent and saved successfully",
      data: savedMessage,
    });
  } catch (error) {
    console.error(
      "WhatsApp Send Error:",
      error.response?.data || error.message,
    );

    return res.status(500).json({
      success: false,
      message: "Failed to send WhatsApp message",
      error: error.response?.data || error.message,
    });
  }
};



// ========================================
// GET ALL CONVERSATIONS - SHARED INBOX
// ========================================

exports.getConversations = async (req, res) => {
  try {
    const employeeId = req.employee.employeeId;

    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const skip = (page - 1) * limit;

    // 1. Fetch open conversations
    const [conversations, total] = await Promise.all([
      Conversation.find({ status: "open" })
        .populate(
          "customerId",
          "name phoneNumber whatsappUserId profilePicture"
        )
        .sort({ lastMessageAt: -1, updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      Conversation.countDocuments({ status: "open" }),
    ]);

    // 2. Get conversation IDs
    const conversationIds = conversations.map((item) => item._id);

    // 3. Get unread incoming messages for logged-in employee
    const unreadStatuses = conversationIds.length
      ? await MessageReadStatus.aggregate([
          {
            $match: {
              employeeId: new mongoose.Types.ObjectId(employeeId),
              isRead: false,
            },
          },
          {
            $lookup: {
              from: "messages",
              localField: "messageId",
              foreignField: "_id",
              as: "message",
            },
          },
          { $unwind: "$message" },
          {
            $match: {
              "message.direction": "incoming",
              "message.conversationId": { $in: conversationIds },
            },
          },
          {
            $group: {
              _id: "$message.conversationId",
              unreadCount: { $sum: 1 },
            },
          },
        ])
      : [];

    // 4. Create unread count lookup
    const unreadMap = new Map(
      unreadStatuses.map((item) => [
        item._id.toString(),
        item.unreadCount,
      ])
    );

    // 5. Prepare response
    const formattedConversations = conversations.map((conversation) => ({
      ...conversation,
      unreadCount: unreadMap.get(conversation._id.toString()) || 0,
    }));

    return res.status(200).json({
      success: true,
      message: "Conversations fetched successfully",
      data: formattedConversations,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get Conversations Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch conversations",
    });
  }
};





 // ========================================
// GET CONVERSATION MESSAGE HISTORY
// ========================================

exports.getConversationMessages = async (req, res) => {
  try {
    // Get conversation ID from request parameters
    const { conversationId } = req.params;

    // Calculate pagination values
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const skip = (page - 1) * limit;

    // 1. Validate Conversation ID
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID",
      });
    }

    // 2. Find Conversation and populate customer details
    const conversation = await Conversation.findById(conversationId)
      .populate("customerId", "name phoneNumber whatsappUserId profilePicture")
      .lean();

    // Return error if conversation does not exist
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found",
      });
    }

    // 3. Fetch Messages and Total Count
    const [messages, total] = await Promise.all([
      Message.find({ conversationId })
        .populate("employeeId", "name email")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      Message.countDocuments({ conversationId }),
    ]);

    // 4. Extract message IDs for attachment lookup
    const messageIds = messages.map((message) => message._id);

    // 5. Fetch all attachments linked to these messages
    const attachments = messageIds.length
      ? await Attachment.find({
          messageId: { $in: messageIds },
        }).lean()
      : [];

    // 6. Group attachments by their message ID
    const attachmentMap = new Map();

    attachments.forEach((attachment) => {
      const messageId = attachment.messageId.toString();

      // Initialize an empty attachment array for each message
      if (!attachmentMap.has(messageId)) {
        attachmentMap.set(messageId, []);
      }

      // Add the attachment to its corresponding message
      attachmentMap.get(messageId).push(attachment);
    });

    // 7. Attach media details to every message
    const messagesWithAttachments = messages.map((message) => ({
      ...message,
      attachments: attachmentMap.get(message._id.toString()) || [],
    }));

    // 8. Reverse messages for chronological display
    messagesWithAttachments.reverse();

    // 9. Return conversation, messages and attachments
    return res.status(200).json({
      success: true,
      message: "Conversation messages fetched successfully",
      data: {
        conversation,
        messages: messagesWithAttachments,
      },
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total,
      },
    });
  } catch (error) {
    // Log errors for debugging
    console.error("Get Conversation Messages Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch conversation messages",
    });
  }
};



// Mark all incoming messages as read for logged-in employee
exports.markConversationAsRead = async (req, res) => {
  try {
    const { conversationId } = req.params;
    const employeeId = req.employee.employeeId;

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID",
      });
    }

    const messages = await Message.find({
      conversationId,
      direction: "incoming",
    }).select("_id");

    const operations = messages.map((message) => ({
      updateOne: {
        filter: {
          messageId: message._id,
          employeeId,
        },
        update: {
          $set: {
            isRead: true,
            readAt: new Date(),
          },
        },
        upsert: true,
      },
    }));

    if (operations.length > 0) {
      await MessageReadStatus.bulkWrite(operations);
    }

    const io = req.app.get("io");

    io.to(`employee:${employeeId}`).emit("conversation_read", {
      conversationId,
      employeeId,
    });

    return res.status(200).json({
      success: true,
      message: "Conversation marked as read",
      readCount: messages.length,
    });
  } catch (error) {
    console.error("Mark Conversation Read Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to mark conversation as read",
    });
  }
};
// ========================================
// MARK MESSAGE AS READ - PER EMPLOYEE
// ========================================

exports.markMessageAsRead = async (req, res) => {
  try {
    const { messageId } = req.params;
    const employeeId = req.employee.employeeId;

    // 1. Validate Message ID
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid message ID",
      });
    }

    // 2. Verify Active Employee
    const employee = await Employee.findOne({
      _id: employeeId,
      isActive: true,
    }).select("_id");

    if (!employee) {
      return res.status(401).json({
        success: false,
        message: "Active employee not found",
      });
    }

    // 3. Find Incoming Message
    const message = await Message.findOne({
      _id: messageId,
      direction: "incoming",
    });

    if (!message) {
      return res.status(404).json({
        success: false,
        message: "Incoming message not found",
      });
    }

    // 4. Update Only Logged-in Employee's Read Status
    const readStatus = await MessageReadStatus.findOneAndUpdate(
      {
        messageId: message._id,
        employeeId: employee._id,
      },
      {
        $set: {
          isRead: true,
          readAt: new Date(),
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      }
    );

    // 5. Notify Connected Employees
    const io = req.app.get("io");

    if (io) {
      io.emit("message_read_by_employee", {
        messageId: message._id,
        conversationId: message.conversationId,
        employeeId: employee._id,
        isRead: true,
        readAt: readStatus.readAt,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Message marked as read successfully",
      data: readStatus,
    });
  } catch (error) {
    console.error("Mark Message Read Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to mark message as read",
    });
  }
};



// ========================================
// GET UNREAD MESSAGE COUNT - PER EMPLOYEE
// ========================================

exports.getUnreadCount = async (req, res) => {
  try {
    const employeeId = req.employee.employeeId;

    // 1. Verify Active Employee
    const employee = await Employee.findOne({
      _id: employeeId,
      isActive: true,
    }).select("_id");

    if (!employee) {
      return res.status(401).json({
        success: false,
        message: "Active employee not found",
      });
    }

    // 2. Count Unread Incoming Messages
    const result = await MessageReadStatus.aggregate([
      {
        $match: {
          employeeId: employee._id,
          isRead: false,
        },
      },
      {
        $lookup: {
          from: "messages",
          localField: "messageId",
          foreignField: "_id",
          as: "message",
        },
      },
      {
        $unwind: "$message",
      },
      {
        $match: {
          "message.direction": "incoming",
        },
      },
      {
        $count: "unreadCount",
      },
    ]);

    const unreadCount = result[0]?.unreadCount || 0;

    return res.status(200).json({
      success: true,
      message: "Unread count fetched successfully",
      data: {
        unreadCount,
      },
    });
  } catch (error) {
    console.error("Get Unread Count Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch unread count",
    });
  }
};


// Send WhatsApp media attachments (image, video, audio and document)
exports.sendMediaMessage = async (req, res) => {
  try {
    // Get recipient number and optional caption from frontend
    const { to, caption = "" } = req.body;

    // Get logged-in employee ID from authentication middleware
    const employeeId = req.employee.employeeId;

    // Check whether a file was uploaded
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please select a file to send.",
      });
    }

    // Validate required recipient and employee details
    if (!to || !employeeId) {
      return res.status(400).json({
        success: false,
        message: "Phone number and employee ID are required.",
      });
    }

    // Identify WhatsApp media type using MIME type
    const mimeType = req.file.mimetype;

    let messageType = "";

    if (mimeType.startsWith("image/")) {
      messageType = "image";
    } else if (mimeType.startsWith("video/")) {
      messageType = "video";
    } else if (mimeType.startsWith("audio/")) {
      messageType = "audio";
    } else if (
      mimeType === "application/pdf" ||
      mimeType.startsWith("application/") ||
      mimeType.startsWith("text/")
    ) {
      messageType = "document";
    } else {
      return res.status(400).json({
        success: false,
        message: "Unsupported attachment type.",
      });
    }

    // Find active employee
    const employee = await Employee.findOne({
      _id: employeeId,
      isActive: true,
    });

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Active employee not found.",
      });
    }

    // Find customer by WhatsApp phone number
    const customer = await Customer.findOne({
      phoneNumber: to,
    });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found. Customer must message us first.",
      });
    }

    // Find or create an open conversation
    let conversation = await Conversation.findOne({
      customerId: customer._id,
      status: "open",
    });

    if (!conversation) {
      conversation = await Conversation.create({
        customerId: customer._id,
        status: "open",
      });
    }

    // Select Cloudinary resource type based on attachment MIME type
    const cloudinaryResourceType =
      messageType === "image"
        ? "image"
        : messageType === "video" || messageType === "audio"
          ? "video"
          : "raw";

    // Upload attachment to Cloudinary
    const cloudinaryResult = await uploadToCloudinary(
      req.file.buffer,
      {
        resource_type: cloudinaryResourceType,
        folder: "gpgs-connect/whatsapp-media",
        // Keep the original filename for document uploads
        ...(messageType === "document"
          ? {
              public_id: req.file.originalname.replace(/\.[^/.]+$/, ""),
            }
          : {}),
      }
    );

    // Prepare multipart form data for Meta media upload
    const form = new FormData();

    form.append("messaging_product", "whatsapp");

    form.append("file", req.file.buffer, {
      filename: req.file.originalname,
      contentType: mimeType,
    });

    // Upload media to Meta WhatsApp Cloud API
    const mediaResponse = await axios.post(
      `https://graph.facebook.com/v27.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/media`,
      form,
      {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          ...form.getHeaders(),
        },
        maxBodyLength: Infinity,
      }
    );

    // Get Meta media ID
    const whatsappMediaId = mediaResponse.data.id;

    // Prepare WhatsApp message payload
    const mediaPayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: messageType,
      [messageType]: {
        id: whatsappMediaId,
      },
    };

    // Add caption to supported media types
    if (
      caption.trim() &&
      ["image", "video", "document"].includes(messageType)
    ) {
      mediaPayload[messageType].caption = caption.trim();
    }

    // Add original filename for documents
    if (messageType === "document") {
      mediaPayload.document.filename = req.file.originalname;
    }

    // Send media message to customer through WhatsApp
    const whatsappResponse = await axios.post(
      `https://graph.facebook.com/v27.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      mediaPayload,
      {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
      }
    );

    // Extract WhatsApp message ID
    const whatsappMessageId =
      whatsappResponse.data.messages?.[0]?.id;

    // Prepare conversation's last message text
    const lastMessage =
      caption.trim() ||
      `[${messageType.charAt(0).toUpperCase() + messageType.slice(1)}]`;

    // Save outgoing message in MongoDB
    const savedMessage = await Message.create({
      whatsappMessageId,
      customerId: customer._id,
      conversationId: conversation._id,
      from: process.env.WHATSAPP_PHONE_NUMBER_ID,
      to,
      messageType,
      message: caption.trim(),
      timestamp: Math.floor(Date.now() / 1000).toString(),
      direction: "outgoing",
      employeeId: employee._id,
      status: "sent",
    });

    // Save attachment details in MongoDB
    const savedAttachment = await Attachment.create({
      messageId: savedMessage._id,
      customerId: customer._id,
      fileName: req.file.originalname,
      fileType: messageType,
      mimeType,
      fileUrl: cloudinaryResult.secure_url,
      fileSize: req.file.size,
      whatsappMediaId,
    });

    // Update conversation's latest message
    conversation.lastMessage = lastMessage;
    conversation.lastMessageAt = new Date();
    await conversation.save();

    // Update customer's latest message time
    customer.lastMessageAt = new Date();
    await customer.save();

    // Create individual read status for every active employee
    const employees = await Employee.find({
      isActive: true,
    }).select("_id");

    if (employees.length > 0) {
      await MessageReadStatus.bulkWrite(
        employees.map((item) => ({
          updateOne: {
            filter: {
              messageId: savedMessage._id,
              employeeId: item._id,
            },
            update: {
              $setOnInsert: {
                messageId: savedMessage._id,
                employeeId: item._id,
                isRead: item._id.equals(employee._id),
                readAt: item._id.equals(employee._id)
                  ? new Date()
                  : null,
              },
            },
            upsert: true,
          },
        }))
      );
    }

    // Notify all connected employees through Socket.IO
    const io = req.app.get("io");

    if (io) {
      io.emit("new_message", {
        messageId: savedMessage._id,
        conversationId: conversation._id,
        customerId: customer._id,
        customerName: customer.name,
        from: savedMessage.from,
        to,
        message: caption.trim(),
        messageType,
        direction: "outgoing",
        employeeId: employee._id,
        employeeName: employee.name,
        status: "sent",
        attachment: savedAttachment,
        createdAt: savedMessage.createdAt,
      });
    }

    // Return saved message and attachment details
    return res.status(200).json({
      success: true,
      message: "WhatsApp attachment sent successfully.",
      data: {
        ...savedMessage.toObject(),
        attachment: savedAttachment,
      },
    });
  } catch (error) {
    // Log Meta API, Cloudinary or database errors
    console.error(
      "WhatsApp Media Send Error:",
      error.response?.data || error.message
    );

    return res.status(500).json({
      success: false,
      message: "Failed to send WhatsApp attachment.",
      error: error.response?.data || error.message,
    });
  }
};

// ========================================
// STAR / UNSTAR WHATSAPP MESSAGE
// ========================================

exports.toggleStarMessage = async (req, res) => {
  try {
    // Get message ID from route parameters
    const { messageId } = req.params;

    // Get logged-in employee ID
    const employeeId = req.employee.employeeId;

    // Validate message ID
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid message ID",
      });
    }

    // Verify that the employee is active
    const employee = await Employee.findOne({
      _id: employeeId,
      isActive: true,
    }).select("_id");

    if (!employee) {
      return res.status(401).json({
        success: false,
        message: "Active employee not found",
      });
    }

    // Find the selected message
    const message = await Message.findById(messageId);

    if (!message) {
      return res.status(404).json({
        success: false,
        message: "Message not found",
      });
    }

    // Toggle the current star status
    // Toggle the current star status
    message.isStarred = !message.isStarred;

    // Save which employee starred the message
    message.starredBy = message.isStarred ? employeeId : null;

    // Save the star/unstar timestamp
    message.starredAt = message.isStarred ? new Date() : null;

    await message.save();

    // Notify connected employees about the star status change
    const io = req.app.get("io");

    if (io) {
      io.emit("message_star_updated", {
        messageId: message._id,
        conversationId: message.conversationId,
        isStarred: message.isStarred,
        employeeId: employee._id,
      });
    }

    return res.status(200).json({
      success: true,
      message: message.isStarred
        ? "Message starred successfully"
        : "Message unstarred successfully",
      data: {
        _id: message._id,
        isStarred: message.isStarred,
      },
    });
  } catch (error) {
    console.error("Toggle Star Message Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update message star status",
    });
  }
};

// ========================================
// GET ALL STARRED WHATSAPP MESSAGES
// ========================================

exports.getStarredMessages = async (req, res) => {
  try {
    // Pagination
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(
      Math.max(Number(req.query.limit) || 20, 1),
      100,
    );
    const skip = (page - 1) * limit;

    // Fetch starred messages and total count
    const [messages, total] = await Promise.all([
      Message.find({ isStarred: true })
        .populate("customerId", "name phoneNumber profilePicture")
        .populate("employeeId", "name email")
        .populate("starredBy", "name email")
        .sort({ starredAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      Message.countDocuments({ isStarred: true }),
    ]);

    // Get attachment details for starred messages
    const messageIds = messages.map((message) => message._id);

    const attachments = messageIds.length
      ? await Attachment.find({
          messageId: { $in: messageIds },
        }).lean()
      : [];

    // Group attachments by message ID
    const attachmentMap = new Map();

    attachments.forEach((attachment) => {
      const messageId = attachment.messageId.toString();

      if (!attachmentMap.has(messageId)) {
        attachmentMap.set(messageId, []);
      }

      attachmentMap.get(messageId).push(attachment);
    });

    // Include attachments in each starred message
    const messagesWithAttachments = messages.map((message) => ({
      ...message,
      attachments: attachmentMap.get(message._id.toString()) || [],
    }));

    return res.status(200).json({
      success: true,
      message: "Starred messages fetched successfully",
      data: messagesWithAttachments,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total,
      },
    });
  } catch (error) {
    console.error("Get Starred Messages Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch starred messages",
    });
  }
};