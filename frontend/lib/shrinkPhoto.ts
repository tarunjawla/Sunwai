// Big enough to see a pothole, small enough for a weak connection.
const LONGEST_SIDE = 1280;

/** Phones take photos of several MB; this sends a JPEG of a few hundred KB. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/jpeg", 0.75));
  } catch {
    // Some formats (like HEIC on older browsers) can't be drawn: send it as it is.
    return file;
  }
}
