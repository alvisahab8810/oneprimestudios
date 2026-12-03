import nextConnect from "next-connect";
import multer from "multer";
import path from "path";
import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import Category from "@/models/Category";
import { logActivity } from "@/lib/logActivity";
import { diffProduct, summarizeChanges } from "@/lib/productChanges";
import { parseLowStockThreshold } from "@/lib/stockRules";
import { parseDeliveryZones, parsePincodeList } from "@/lib/deliveryZones";

const uploadDir = path.join(process.cwd(), "public/uploads/products");

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/\s+/g, "-");
    cb(null, `${Date.now()}-${safeName}`);
  },
});

const upload = multer({ storage });

const handler = nextConnect({
  onError(err, req, res) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  },
});

handler.use(
  upload.fields([
    { name: "mainImage", maxCount: 1 },
    { name: "gallery", maxCount: 20 },
  ])
);

handler.put(async (req, res) => {
  await dbConnect();
  const { id } = req.query;

  try {
    const product = await Product.findById(id);
    if (!product) return res.status(404).json({ message: "Product not found" });

    const safeParse = (str, def) => {
      try {
        return str ? JSON.parse(str) : def;
      } catch {
        return def;
      }
    };

    const {
      name,
      slug,
      shortDescription,
      description,
      ourSpecialization,
      importantNotes,
      categoryId,
      basePrice,
      salePrice,
      stock,
      stockStatus,
      minOrderQty,
      lowStockThreshold,
      isFeatured,

      noReturns,
      noExchange,
      dispatchDays,
      freeDelivery,
      freeDeliveryPincodes,
      gstPercent,
      hsnCode,      // NEW: HSN/SAC code
      shipping,     // NEW: courier package details (JSON string)
      attributes,
      pricingTiers,
      cityPrices,
      deliveryZones,  // NEW: PIN codes this product can be delivered to
      b2bOptions,
      b2cOptions,
      productFor,
      status,
      existingGallery,
    } = req.body;

    // Audience and publish state are only written when the value is a real
    // option, so a stray field can never push the product out of its enum.
    const PRODUCT_FOR = ["b2b", "b2c", "both"];
    const PRODUCT_STATUS = ["published", "draft"];

    // 🔥 SLUG VALIDATION
    if (slug) {
      const slugExists = await Product.findOne({
        slug: slug,
        _id: { $ne: product._id },
      });

      if (slugExists) {
        return res.status(400).json({
          message: "Slug already taken. Please choose another.",
        });
      }
    }

    // 🔥 MAIN IMAGE
    let finalMainImage = product.mainImage;
    if (req.files?.mainImage?.[0]) {
      finalMainImage = `/uploads/products/${req.files.mainImage[0].filename}`;
    }

    // 🔥 GALLERY MERGING
    let oldGallery = [];
    if (existingGallery) {
      oldGallery = existingGallery.split(",").filter(Boolean);
    }

    let newGallery = [];
    if (req.files?.gallery) {
      newGallery = req.files.gallery.map(
        (f) => `/uploads/products/${f.filename}`
      );
    }

    const finalGallery = [...oldGallery, ...newGallery];

    // 🔥 CATEGORY VALIDATION
    const category = await Category.findById(categoryId);
    if (!category)
      return res.status(400).json({ message: "Invalid category selected" });

    // 🔥 FINAL PAYLOAD
    const updateData = {
      name,
      slug,
      shortDescription,
      description,
      ourSpecialization,
      importantNotes,
      mainImage: finalMainImage,
      gallery: finalGallery,
      category: category._id,
      // Left blank means "no price set yet", stored as 0 rather than NaN
      basePrice: basePrice ? Number(basePrice) : 0,
      salePrice: salePrice ? Number(salePrice) : undefined,
      stock: stock ? Number(stock) : 0,
      stockStatus,
      minOrderQty: Number(minOrderQty),
      // Blank means "use the site default", so it is stored as null, not 0
      lowStockThreshold: parseLowStockThreshold(lowStockThreshold),
      isFeatured: isFeatured === "true" || isFeatured === true,

      // Sold as final: no cancellation, return or refund on this product
      noReturns: noReturns === "true" || noReturns === true,
      noExchange: noExchange === "true" || noExchange === true,
      // Working days before dispatch; anything unreadable falls back to 2
      dispatchDays: Number.isFinite(Number(dispatchDays)) && dispatchDays !== "" && dispatchDays !== undefined
        ? Math.min(30, Math.max(0, Math.round(Number(dispatchDays))))
        : 2,
      freeDelivery: freeDelivery === "true" || freeDelivery === true,
      // Empty list means free everywhere; listed PIN codes limit it to those
      freeDeliveryPincodes: parsePincodeList(freeDeliveryPincodes),
      gstPercent: gstPercent ? Number(gstPercent) : 0,
      hsnCode: hsnCode || "",  // NEW
      shipping: safeParse(shipping, product.shipping || {}),  // NEW
      attributes: safeParse(attributes, []),
      pricingTiers: safeParse(pricingTiers, []),
      cityPrices: safeParse(cityPrices, []),
      // Unset, or a list-based rule with an empty list, means "deliver everywhere"
      deliveryZones: parseDeliveryZones(deliveryZones),
      b2bOptions: safeParse(b2bOptions, {}),
      b2cOptions: safeParse(b2cOptions, {}),
      productFor: PRODUCT_FOR.includes(productFor) ? productFor : product.productFor || "both",
      status: PRODUCT_STATUS.includes(status) ? status : product.status || "draft",
    };

    const updatedProduct = await Product.findByIdAndUpdate(id, updateData, {
      new: true,
    });

    res.status(200).json(updatedProduct);

    // Record which fields changed (old value -> new value) for the activity log
    try {
      const before = product.toObject();
      const after = updatedProduct.toObject();
      let oldCategory = "";
      if (String(before.category || "") !== String(after.category || "")) {
        const oldCat = before.category ? await Category.findById(before.category, { name: 1 }).lean() : null;
        oldCategory = oldCat?.name || "";
      }
      const changes = diffProduct(before, after, { oldCategory, newCategory: category.name });
      await logActivity(req, "product_updated",
        `Product "${updatedProduct.name}" updated: ${summarizeChanges(changes)}`,
        { entity: "product", entityId: id, meta: { productName: updatedProduct.name, slug: updatedProduct.slug, changes } }
      );
    } catch (logErr) {
      console.error("Product update log error:", logErr.message);
    }
  } catch (err) {
    console.error("Update product error:", err);
    res.status(500).json({ message: err.message });
  }
});

export const config = { api: { bodyParser: false } };
export default handler;
