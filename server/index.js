import cors from "cors";
import express from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";

const app = express();
const port = process.env.PORT || 3001;
const upload = multer({ storage: multer.memoryStorage() });
const currentFilePath = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(currentFilePath), "..");
const distDir = path.join(rootDir, "dist");

app.use(cors());
app.use(express.json({ limit: "2mb" }));

function sanitizeName(value) {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/export", upload.array("images"), async (req, res) => {
  try {
    const pdfName = typeof req.body.pdfName === "string" ? req.body.pdfName : "document";
    const safePdfName = sanitizeName(pdfName.replace(/\.pdf$/i, "")) || "document";
    const downloadsDir = path.join(os.homedir(), "Downloads");
    const targetDir = path.join(downloadsDir, safePdfName);
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];

    await fs.mkdir(targetDir, { recursive: true });

    const savedFiles = [];

    for (const [index, file] of uploadedFiles.entries()) {
      const baseLabel = typeof req.body[`label_${index}`] === "string"
        ? req.body[`label_${index}`]
        : `${safePdfName}_q${index + 1}`;
      const filename = `${sanitizeName(baseLabel) || `${safePdfName}_q${index + 1}`}.png`;
      const outputPath = path.join(targetDir, filename);
      await fs.writeFile(outputPath, file.buffer);
      savedFiles.push(outputPath);
    }

    res.json({
      ok: true,
      folder: targetDir,
      files: savedFiles
    });
  } catch (error) {
    console.error("Export failed:", error);
    res.status(500).json({
      ok: false,
      message: "Failed to save exported question images."
    });
  }
});

app.use(express.static(distDir));

app.get("*", async (_req, res, next) => {
  try {
    await fs.access(path.join(distDir, "index.html"));
    res.sendFile(path.join(distDir, "index.html"));
  } catch {
    next();
  }
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
