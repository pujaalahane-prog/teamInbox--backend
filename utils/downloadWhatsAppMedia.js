const axios = require("axios");

const downloadWhatsAppMedia = async (mediaId) => {
  try {
    // Step 1: Get media URL from Meta
    console.log(
      "WhatsApp Token Loaded:",
      Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
    );
    const mediaResponse = await axios.get(
      `https://graph.facebook.com/v24.0/${mediaId}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
        },
      },
    );

    const mediaUrl = mediaResponse.data.url;
    const mimeType = mediaResponse.data.mime_type;

    // Step 2: Download actual media file
    const fileResponse = await axios.get(mediaUrl, {
      responseType: "arraybuffer",
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      },
    });

    return {
      buffer: Buffer.from(fileResponse.data),
      mimeType,
      fileSize: fileResponse.data.byteLength,
    };
  } catch (error) {
    console.error(
      "WhatsApp Media Download Error:",
      error.response?.data || error.message,
    );

    throw error;
  }
};

module.exports = downloadWhatsAppMedia;
