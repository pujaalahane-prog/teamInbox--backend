const adminMiddleware = (req, res, next) => {
  if (!req.employee || req.employee.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Access denied. Admin permission required.",
    });
  }

  next();
};

module.exports = adminMiddleware;
