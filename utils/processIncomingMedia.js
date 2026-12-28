const downloadWhatsAppMedia = require("./downloadWhatsAppMedia");
const uploadToCloudinary = require("./uploadToCloudinary");
const Attachment = require("../model/Attachment");

// Process incoming WhatsApp media and store it on Cloudinary
const processIncomingMedia = async (msg, customerId, messageId) => {
  try {
    // Identify the incoming WhatsApp media type
    const mediaType = msg.type;

    // Get media details from the corresponding message object
    const mediaData = msg[mediaType];

    // Stop processing if the webhook has no media ID
    if (!mediaData?.id) {
      throw new Error("WhatsApp media ID is missing.");
    }

    // Download the original media file from WhatsApp
    const downloadedMedia = await downloadWhatsAppMedia(mediaData.id);

    // Prepare Cloudinary upload options
    const uploadOptions = {
      resource_type: "auto",
      folder: "gpgs-connect/whatsapp-media",
    };

    // Upload the downloaded file to Cloudinary
    const cloudinaryResult = await uploadToCloudinary(
      downloadedMedia.buffer,
      uploadOptions,
    );

    // Extract the original filename for document attachments
    const fileName = mediaData.filename || `${mediaType}_${Date.now()}`;

    // Save attachment details in MongoDB
    const attachment = await Attachment.create({
      messageId,
      customerId,
      fileName,
      fileType: mediaType,
      mimeType: downloadedMedia.mimeType,
      fileUrl: cloudinaryResult.secure_url,
      fileSize: downloadedMedia.fileSize,
      whatsappMediaId: mediaData.id,
    });

    // Return saved attachment details to the controller
    return attachment;
  } catch (error) {
    // Log the error and pass it to the calling controller
    console.error("Incoming Media Processing Error:", error.message);
    throw error;
  }
};

module.exports = processIncomingMedia;
