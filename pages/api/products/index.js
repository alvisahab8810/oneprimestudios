

// pages/api/products/index.js
import nextConnect from "next-connect";
import multer from "multer";
import path from "path";
import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import Category from "@/models/Category";
import { resolveAudience, visibleFor } from "@/lib/audience";
import { parseLowStockThreshold } from "@/lib/stockRules";
import { parseDeliveryZones, parsePincodeList } from "@/lib/deliveryZones";
import { logActivity } from "@/lib/logActivity";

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
  onNoMatch(req, res) {
    res.status(405).json({ message: "Method not allowed" });
  },
});



handler.get(async (req, res) => {
  await dbConnect();
  try {
    const { userType, search } = req.query;

    const { popular } = req.query;
    let filter = { status: "published" };

    // Visibility by audience. A product marked "both" belongs to each side, so it
    // is included alongside the side-specific one. The audience comes from the
    // login cookie — ?userType= alone must not unlock the other side's catalogue.
    filter.productFor = { $in: visibleFor(resolveAudience(req, userType)) };

    // Filter popular products only (for homepage slider)
    if (popular === "true") {
      filter.isPopular = true;
    }

    // 🔥 SEARCH FILTER
    if (search && search.trim() !== "") {
      filter.name = { $regex: search, $options: "i" };
    }

    const products = await Product.find(filter).populate("category");
    res.status(200).json(products);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});



// 🔹 POST new product
handler.post(
  upload.fields([
    { name: "mainImage", maxCount: 1 },
    { name: "gallery", maxCount: 10 },
  ]),
  async (req, res) => {
    await dbConnect();
    try {
      const {
        name,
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
        hsnCode,         // NEW: HSN/SAC code
        shipping,        // NEW: courier package details (JSON string)
        productFor,
        status,
        b2bOptions,
        b2cOptions,
        attributes,
        pricingTiers,
        cityPrices,
        deliveryZones,  // NEW: PIN codes this product can be delivered to
      } = req.body;

      // Base price is optional — a product can be saved before its price is set
      if (!name || !categoryId) {
        return res
          .status(400)
          .json({ message: "name and categoryId are required" });
      }

      const category = await Category.findById(categoryId);
      if (!category)
        return res.status(400).json({ message: "Invalid category" });

      const mainImage = req.files?.mainImage?.[0]
        ? `/uploads/products/${req.files.mainImage[0].filename}`
        : "";
      const gallery = (req.files?.gallery || []).map(
        (f) => `/uploads/products/${f.filename}`
      );

      const safeParse = (str, def) => {
        try {
          return str ? JSON.parse(str) : def;
        } catch {
          return def;
        }
      };

      const parsedAttributes = safeParse(attributes, []);

      // 🔥 Ensure uploadRules.imageDimensions is included
parsedAttributes.forEach(attr => {
  if (attr.type === "upload") {
    attr.uploadRules = attr.uploadRules || {};

    // Normalize acceptTypes (strip dots, lowercase)
    if (attr.uploadRules.acceptTypes) {
      attr.uploadRules.acceptTypes = attr.uploadRules.acceptTypes
        .map(t => t.toLowerCase().replace(".", ""));
    }

    // 🔥 If admin submitted imageDimensions, keep it
    if (!attr.uploadRules.imageDimensions && attr.imageDimensions) {
      attr.uploadRules.imageDimensions = attr.imageDimensions;
    }
  }
});

      const parsedB2B = safeParse(b2bOptions, {});
      const parsedB2C = safeParse(b2cOptions, {});
      const parsedTiers = safeParse(pricingTiers, []);
      const parsedCityPrices = safeParse(cityPrices, []);

      const slugify = (text = "") =>
        text
          .toString()
          .toLowerCase()
          .trim()
          .replace(/\s+/g, "-")
          .replace(/[^\w\-]+/g, "")
          .replace(/\-\-+/g, "-");

      let slug = slugify(name);
      let suffix = 1;
      while (await Product.findOne({ slug })) slug = `${slug}-${suffix++}`;

      const product = await Product.create({
        name,
        slug,
        shortDescription,
        description,
        ourSpecialization,
        importantNotes,
        mainImage,
        gallery,
        category: category._id,
        // Left blank means "no price set yet", stored as 0 rather than NaN
        basePrice: basePrice ? Number(basePrice) : 0,
        salePrice: salePrice ? Number(salePrice) : undefined,
        stock: stock ? Number(stock) : 0,
        stockStatus: stockStatus || "in_stock",
        minOrderQty: minOrderQty ? Number(minOrderQty) : 1,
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
        hsnCode: hsnCode || "",             // NEW
        shipping: safeParse(shipping, {}),  // NEW
        productFor: ["b2b", "b2c", "both"].includes(productFor) ? productFor : "both",
        // Anything other than an explicit "published" stays a draft
        status: status === "published" ? "published" : "draft",

        attributes: parsedAttributes,
        pricingTiers: parsedTiers,
        cityPrices: parsedCityPrices,
        // Unset, or a list-based rule with an empty list, means "deliver everywhere"
        deliveryZones: parseDeliveryZones(deliveryZones),
        b2bOptions: parsedB2B,
        b2cOptions: parsedB2C,
      });

      res.status(201).json(product);
      logActivity(req, "product_added",
        `Product "${product.name}" added`,
        {
          entity: "product",
          entityId: String(product._id),
          meta: {
            productName: product.name,
            slug: product.slug,
            category: category.name,
            basePrice: product.basePrice,
            stock: product.stock,
            status: product.status,
          },
        }
      );
    } catch (err) {
      console.error("Product create error:", err);
      res.status(500).json({ message: err.message });
    }
  }
);

export const config = { api: { bodyParser: false } };
export default handler;





// // pages/api/products/index.js
// import nextConnect from "next-connect";
// import multer from "multer";
// import path from "path";
// import dbConnect from "@/lib/dbConnect";
// import Product from "@/models/Product";
// import Category from "@/models/Category";

// const uploadDir = path.join(process.cwd(), "public/uploads/products");

// const storage = multer.diskStorage({
//   destination: uploadDir,
//   filename: (req, file, cb) => {
//     const safeName = file.originalname.replace(/\s+/g, "-");
//     cb(null, `${Date.now()}-${safeName}`);
//   },
// });
// const upload = multer({ storage });

// const handler = nextConnect({
//   onError(err, req, res) {
//     console.error(err);
//     res.status(500).json({ message: "Server error" });
//   },
//   onNoMatch(req, res) {
//     res.status(405).json({ message: "Method not allowed" });
//   },
// });

// // 🔹 GET all products (with userType filter)
// handler.get(async (req, res) => {
//   await dbConnect();
//   try {
//     const { userType } = req.query; // partner / customer
// let filter = { status: "published" }; // add this line

// if (userType === "partner") {
//   filter["b2bOptions.enabled"] = true;
// } else if (userType === "customer") {
//   filter["b2cOptions.enabled"] = true;
// }


//     const products = await Product.find(filter).populate("category");
//     res.status(200).json(products);
//   } catch (err) {
//     res.status(500).json({ message: err.message });
//   }
// });

// // 🔹 POST new product
// handler.post(
//   upload.fields([
//     { name: "mainImage", maxCount: 1 },
//     { name: "gallery", maxCount: 10 },
//   ]),
//   async (req, res) => {
//     await dbConnect();
//     try {
//       const {
//         name,
//         shortDescription,
//         description,
//         ourSpecialization,
//         importantNotes,
//         categoryId,
//         basePrice,
//         salePrice,
//         stock,
//         stockStatus,
//         minOrderQty,
//         isFeatured,
//         b2bOptions,
//         b2cOptions,
//         attributes,
//         pricingTiers,
//       } = req.body;

//       if (!name || !categoryId || basePrice === undefined) {
//         return res
//           .status(400)
//           .json({ message: "name, categoryId, and basePrice are required" });
//       }

//       const category = await Category.findById(categoryId);
//       if (!category)
//         return res.status(400).json({ message: "Invalid category" });

//       const mainImage = req.files?.mainImage?.[0]
//         ? `/uploads/products/${req.files.mainImage[0].filename}`
//         : "";
//       const gallery = (req.files?.gallery || []).map(
//         (f) => `/uploads/products/${f.filename}`
//       );

//       const safeParse = (str, def) => {
//         try {
//           return str ? JSON.parse(str) : def;
//         } catch {
//           return def;
//         }
//       };

//       const parsedAttributes = safeParse(attributes, []);
//       const parsedB2B = safeParse(b2bOptions, {});
//       const parsedB2C = safeParse(b2cOptions, {});
//       const parsedTiers = safeParse(pricingTiers, []);

//       const slugify = (text = "") =>
//         text
//           .toString()
//           .toLowerCase()
//           .trim()
//           .replace(/\s+/g, "-")
//           .replace(/[^\w\-]+/g, "")
//           .replace(/\-\-+/g, "-");

//       let slug = slugify(name);
//       let suffix = 1;
//       while (await Product.findOne({ slug })) slug = `${slug}-${suffix++}`;

//       const product = await Product.create({
//         name,
//         slug,
//         shortDescription,
//         description,
//         ourSpecialization,
//         importantNotes,
//         mainImage,
//         gallery,
//         category: category._id,
//         basePrice: Number(basePrice),
//         salePrice: salePrice ? Number(salePrice) : undefined,
//         stock: stock ? Number(stock) : 0,
//         stockStatus: stockStatus || "in_stock",
//         minOrderQty: minOrderQty ? Number(minOrderQty) : 1,
//         isFeatured: isFeatured === "true" || isFeatured === true,
//         attributes: parsedAttributes,
//         pricingTiers: parsedTiers,
//         b2bOptions: parsedB2B,
//         b2cOptions: parsedB2C,
//       });

//       res.status(201).json(product);
//     } catch (err) {
//       console.error("Product create error:", err);
//       res.status(500).json({ message: err.message });
//     }
//   }
// );

// export const config = { api: { bodyParser: false } };
// export default handler;


