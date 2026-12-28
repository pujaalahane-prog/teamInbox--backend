require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const http = require("http");
const { Server } = require("socket.io");

const connectDB = require("./config/db");
const whatsappRoutes = require("./routes/whatsappRoutes");
const employeeRoutes = require("./routes/employeeRoutes");
const jwt = require("jsonwebtoken");
const Employee = require("./model/Employee");
const app = express();

// Middleware
app.use(helmet());

app.use(
  cors({
    origin: ["http://localhost:5173", "http://localhost:5174"],
    credentials: true,
  }),
);

app.use(express.json());

// Routes
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/employees", employeeRoutes);
// Health Check
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "GPGS Connect Backend is Running",
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "GPGS Connect API Working",
    database: "Connected",
  });
});

// Create HTTP Server
const server = http.createServer(app);

// Initialize Socket.IO
const io = new Server(server, {
  cors: {
    origin: "http://localhost:5174",
    credentials: true,
    methods: ["GET", "POST"],
  },
});
// Socket.IO Employee Authentication
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Authentication token missing"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const employee = await Employee.findOne({
      _id: decoded.employeeId,
      isActive: true,
    }).select("_id name email");

    if (!employee) {
      return next(new Error("Employee not found or inactive"));
    }

    socket.data.employee = {
      employeeId: employee._id.toString(),
      name: employee.name,
      email: employee.email,
    };

    next();
  } catch (error) {
    console.error("Socket Authentication Error:", error.message);
    next(new Error("Invalid or expired authentication token"));
  }
});
// Socket Connection
// Authenticated Employee Socket Connection
io.on("connection", (socket) => {
  const employee = socket.data.employee;

  // Individual employee room
  socket.join(`employee:${employee.employeeId}`);

  // Shared inbox room
  socket.join("employees");

  console.log("Employee Connected:", {
    name: employee.name,
    employeeId: employee.employeeId,
    socketId: socket.id,
  });

  socket.on("disconnect", (reason) => {
    console.log("Employee Disconnected:", {
      name: employee.name,
      reason,
    });
  });
});
// Make Socket.IO accessible in controllers
app.set("io", io);

// Start Server
const PORT = process.env.PORT || 5001;

const startServer = async () => {
  try {
    await connectDB();

    server.listen(PORT, () => {
      console.log(`GPGS Connect Server running on port ${PORT}`);
      console.log("Socket.IO Server Ready");
    });
  } catch (error) {
    console.error("Server Startup Error:", error);
    process.exit(1);
  }
};

startServer();
