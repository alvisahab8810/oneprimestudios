import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import { logActivity } from "@/lib/logActivity";

export default async function handler(req, res) {
  await dbConnect();
  const { id } = req.query;

  if (req.method === "PUT") {
    const { status } = req.body;
    const before = await Product.findById(id, { status: 1 }).lean();
    const product = await Product.findByIdAndUpdate(
      id,
      { status },
      { new: true }
    );
    if (!product)
      return res.status(404).json({ success: false, message: "Product not found" });

    res.json({ success: true, data: product });

    if (before?.status !== product.status) {
      logActivity(req, "product_status_changed",
        `Product "${product.name}" status changed to ${product.status}`,
        {
          entity: "product",
          entityId: id,
          meta: {
            productName: product.name,
            slug: product.slug,
            changes: [{ field: "status", label: "Status", from: before?.status || "—", to: product.status || "—" }],
          },
        }
      );
    }
    return;
  }

  res.status(405).json({ success: false, message: "Method not allowed" });
}
