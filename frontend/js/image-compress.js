// =====================================================
//  image-compress.js — דחיסת צילום טופס לפני שליחה למודל
// =====================================================
// צילום טלפון הוא 3–8MB, ובקליטה של שטח השליחה איטית. מקטינים לצלע ארוכה
// של עד 2000 פיקסלים ו-JPEG באיכות 0.85: כתב יד בעברית על דף A4 נשאר חד
// (בערך 8–10 פיקסלים לגובה אות קטנה), והקובץ יורד לכמה מאות KB. אם עדיין
// גדול — מורידים איכות בהדרגה, אבל לא מתחת ל-0.7 ולא מקטינים מתחת ל-1600
// פיקסלים, כדי לא לפגוע ביכולת לקרוא את הכתב. הכיוון (EXIF) מתוקן.

export const MAX_SIDE = 2000;
export const MIN_SIDE = 1600;
export const TARGET_BYTES = 900 * 1024;

export function scaledSize(width, height, maxSide = MAX_SIDE) {
  const longest = Math.max(width, height);
  if (!longest || longest <= maxSide) return { width, height };
  const ratio = maxSide / longest;
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

const base64Bytes = base64 => Math.floor(base64.length * 3 / 4);

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* נופלים ל-Image */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// מחזיר { mimeType, base64, width, height, bytes, originalBytes }
export async function compressImageForReading(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('הקובץ אינו תמונה.');
  const bitmap = await decode(file);
  const sourceWidth = bitmap.width || bitmap.naturalWidth;
  const sourceHeight = bitmap.height || bitmap.naturalHeight;
  let side = MAX_SIDE;
  let quality = 0.85;
  for (let attempt = 0; attempt < 6; attempt++) {
    const { width, height } = scaledSize(sourceWidth, sourceHeight, side);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';             // רקע לבן לתמונות שקופות
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const base64 = canvas.toDataURL('image/jpeg', quality).split(',')[1] || '';
    const bytes = base64Bytes(base64);
    if (bytes <= TARGET_BYTES || (quality <= 0.7 && side <= MIN_SIDE)) {
      bitmap.close?.();
      return { mimeType: 'image/jpeg', base64, width, height, bytes, originalBytes: file.size };
    }
    if (quality > 0.7) quality = Math.max(0.7, quality - 0.05);
    else side = Math.max(MIN_SIDE, side - 200);
  }
  bitmap.close?.();
  throw new Error('דחיסת התמונה נכשלה.');
}
