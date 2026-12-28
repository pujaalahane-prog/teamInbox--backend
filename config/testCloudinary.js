require("dotenv").config();

const cloudinary = require("./cloudinary");

const testCloudinaryConnection = async () => {
  try {
    console.log("Cloud Name Available:", !!process.env.CLOUDINARY_CLOUD_NAME);

    const result = await cloudinary.api.ping();

    console.log("Cloudinary Connected Successfully:", result);
  } catch (error) {
    console.error("Cloudinary Connection Failed:", error.message);
  }
};

testCloudinaryConnection();
