import crypto from "node:crypto";
import { put } from "@vercel/blob";

export async function uploadListingPhotos(files: File[]) {
  // Finish uploads first; a failed upload must not publish an incomplete listing.
  const uploadedImages: { url: string; order: number }[] = [];
  for (const file of files) {
    const ext = (file.name.split(".").pop() || "jpg")
      .toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const blob = await put(crypto.randomUUID() + "." + ext, file, { access: "public" });
    uploadedImages.push({ url: blob.url, order: uploadedImages.length });
  }
  return uploadedImages;
}
