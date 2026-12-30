const express = require("express");
const router = express.Router();

const {
  loginEmployee,
  createEmployee,
  getAllEmployees,
  getEmployeeById,
  updateEmployee,
  updateEmployeeStatus,
  deleteEmployee,
} = require("../controllers/employeeController");

const authMiddleware = require("../middleware/authMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");

// Public Login
router.post("/login", loginEmployee);

// Admin Only - Employee Management
router.post("/", authMiddleware, adminMiddleware, createEmployee);
router.get("/", authMiddleware, adminMiddleware, getAllEmployees);
router.get("/:id", authMiddleware, adminMiddleware, getEmployeeById);
router.put("/:id", authMiddleware, adminMiddleware, updateEmployee);
router.patch(
  "/:id/status",
  authMiddleware,
  adminMiddleware,
  updateEmployeeStatus,
);
router.delete("/:id", authMiddleware, adminMiddleware, deleteEmployee);

module.exports = router;

// const express = require("express");
// const router = express.Router();

// const {
//   loginEmployee,
//   createEmployee,
//   getAllEmployees,
//   getEmployeeById,
//   updateEmployee,
//   updateEmployeeStatus,
//   deleteEmployee,
// } = require("../controllers/employeeController");
// // Employee Login
// router.post("/login", loginEmployee);
// // Employee CRUD routes
// router.post("/", createEmployee);
// router.get("/", getAllEmployees);
// router.get("/:id", getEmployeeById);
// router.put("/:id", updateEmployee);
// router.patch("/:id/status", updateEmployeeStatus);
// router.delete("/:id", deleteEmployee);

// module.exports = router;
