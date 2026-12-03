// pages/api/admin/product-activity.js — product activity numbers for the activity log page.
// GET ?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD
// Returns catalogue counts (current), totals per action in the date range,
// and a per-user breakdown (added / updated / deleted / status changes).
import dbConnect from "@/lib/dbConnect";
import ActivityLog from "@/models/ActivityLog";
import Product from "@/models/Product";
import Admin from "@/models/Admin";
import { verifyJWT } from "@/lib/verifyJWT";

const PRODUCT_ACTIONS = ["product_added", "product_updated", "product_deleted", "product_status_changed"];

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  await dbConnect();

  // Same access rule as the activity log itself: admins only
  const token = req.cookies.admin_auth;
  if (!token) return res.status(401).json({ message: "Unauthorized" });
  const decoded = verifyJWT(token);
  if (!decoded) return res.status(401).json({ message: "Unauthorized" });
  const admin = await Admin.findById(decoded.id, { role: 1 }).lean();
  if (!admin || admin.role !== "admin") {
    return res.status(403).json({ message: "Admins only" });
  }

  try {
    const { dateFrom, dateTo } = req.query;
    const match = { action: { $in: PRODUCT_ACTIONS } };
    if (dateFrom || dateTo) {
      match.createdAt = {};
      if (dateFrom) {
        const start = new Date(dateFrom);
        if (!isNaN(start)) match.createdAt.$gte = start;
      }
      if (dateTo) {
        const end = new Date(dateTo);
        if (!isNaN(end)) {
          end.setHours(23, 59, 59, 999);
          match.createdAt.$lte = end;
        }
      }
      if (!Object.keys(match.createdAt).length) delete match.createdAt;
    }

    const [total, published, draft, rows] = await Promise.all([
      Product.countDocuments({}),
      Product.countDocuments({ status: "published" }),
      Product.countDocuments({ status: "draft" }),
      ActivityLog.aggregate([
        { $match: match },
        {
          $group: {
            _id: { adminId: "$adminId", adminName: "$adminName", adminEmail: "$adminEmail", action: "$action" },
            count: { $sum: 1 },
            lastAt: { $max: "$createdAt" },
          },
        },
      ]),
    ]);

    const totals = Object.fromEntries(PRODUCT_ACTIONS.map((a) => [a, 0]));
    const users = new Map();
    for (const r of rows) {
      const { adminId, adminName, adminEmail, action } = r._id;
      totals[action] = (totals[action] || 0) + r.count;
      const key = adminId ? String(adminId) : `name:${adminName || "Unknown"}`;
      if (!users.has(key)) {
        users.set(key, {
          adminId: adminId ? String(adminId) : "",
          adminName: adminName || "Unknown",
          adminEmail: adminEmail || "",
          added: 0, updated: 0, deleted: 0, statusChanged: 0, total: 0,
          lastAt: null,
        });
      }
      const u = users.get(key);
      if (action === "product_added") u.added += r.count;
      else if (action === "product_updated") u.updated += r.count;
      else if (action === "product_deleted") u.deleted += r.count;
      else if (action === "product_status_changed") u.statusChanged += r.count;
      u.total += r.count;
      if (!u.lastAt || r.lastAt > u.lastAt) u.lastAt = r.lastAt;
    }

    const byUser = [...users.values()].sort((a, b) => b.total - a.total);

    return res.json({
      catalogue: { total, published, draft },
      totals,
      byUser,
    });
  } catch (err) {
    console.error("Product activity stats error:", err);
    return res.status(500).json({ message: "Could not load product activity." });
  }
}
