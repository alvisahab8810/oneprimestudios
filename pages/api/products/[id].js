// pages/api/products/[id].js
import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import nextConnect from "next-connect";
import { logActivity } from "@/lib/logActivity";

const handler = nextConnect();

// GET single product by ID
handler.get(async (req, res) => {
  await dbConnect();
  const { id } = req.query;

  try {
    const product = await Product.findById(id).populate("category");

    if (!product) return res.status(404).json({ message: "Product not found" });

    return res.status(200).json(product);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

// DELETE product
handler.delete(async (req, res) => {
  await dbConnect();
  const { id } = req.query;

  try {
    const deleted = await Product.findByIdAndDelete(id);
    res.status(200).json({ message: "Product deleted" });
    if (deleted) {
      logActivity(req, "product_deleted",
        `Product "${deleted.name}" deleted`,
        { entity: "product", entityId: id, meta: { productName: deleted.name, slug: deleted.slug } }
      );
    }
    return;
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

export default handler;
