import sharp from "sharp";

export async function encodeProfilePhoto(file: File) {
  if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
    throw new Error("Wybierz zdjęcie JPG, PNG lub WebP o rozmiarze do 5 MB.");
  }
  try {
    const source = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 24_000_000, failOn: "error" });
    const metadata = await source.metadata();
    if (!metadata.format || !["jpeg","png","webp"].includes(metadata.format) || (metadata.pages ?? 1) !== 1) throw new Error("unsupported");
    // Re-encode without file metadata, including GPS coordinates.
    return await source.rotate().resize(512,512,{fit:"cover"}).webp({quality:82}).toBuffer();
  } catch {
    throw new Error("Nie można odczytać zdjęcia. Wybierz inny plik JPG, PNG lub WebP.");
  }
}
