const multer = require("multer");

// Store uploaded files temporarily in memory before processing
const storage = multer.memoryStorage();

// Allow image, video, audio and PDF attachments
const fileFilter = (req, file, callback) => {
  const allowedTypes = [
    /^image\//,
    /^video\//,
    /^audio\//,
    /^application\/pdf$/,
  ];

  const isAllowed = allowedTypes.some((type) => type.test(file.mimetype));

  if (isAllowed) {
    return callback(null, true);
  }

  return callback(
    new Error("Only image, video, audio and PDF files are allowed."),
  );
};

// Configure Multer upload middleware
const whatsappUpload = multer({
  storage,
  fileFilter,

  // Initial upload limit: 16 MB
  limits: {
    fileSize: 16 * 1024 * 1024,
  },
});

// Export middleware for WhatsApp media routes
module.exports = whatsappUpload;
