const multer = require('multer');
const sharp = require('sharp');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const ExpressError = require('./ExpressError');
const cloudinary = require('cloudinary').v2;
const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.COLOUD_NAME;
cloudinary.config({ cloud_name: cloudName, api_key: process.env.CLOUDINARY_API_KEY || process.env.CLOUDE_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET || process.env.CLOUDE_API_SECRET });
exports.upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 6, fields: 100 }, fileFilter(req, file, cb) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(new ExpressError(400, 'Only JPEG, PNG and WebP images are supported.'));
  cb(null, true);
} }).array('image', 6);
exports.deleteImages = async images => {
  for (const image of images || []) {
    try {
      if (cloudName && image.filename) await cloudinary.uploader.destroy(image.filename, { resource_type: 'image' });
      else if (image.url?.startsWith('/uploads/')) await fs.unlink(path.join(__dirname, '../public', image.url));
    } catch (error) {
      console.error('Uploaded image cleanup failed:', error.message);
    }
  }
};
exports.saveImages = async files => {
  const result = [];
  try {
    for (const file of files || []) {
      let buffer;
      try { buffer = await sharp(file.buffer, { limitInputPixels: 25000000 }).rotate().resize(1600, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(); }
      catch { throw new ExpressError(400, 'Upload a valid JPEG, PNG or WebP image (maximum 25 megapixels).'); }
      if (cloudName) {
        const uploaded = await new Promise((resolve, reject) => cloudinary.uploader.upload_stream({ folder: 'NobiVilla', resource_type: 'image' }, (err, data) => err ? reject(err) : resolve(data)).end(buffer));
        result.push({ url: uploaded.secure_url, filename: uploaded.public_id });
      } else {
        if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_UPLOADS !== 'true') throw new ExpressError(503, 'Image storage is not configured.');
        const filename = `${crypto.randomUUID()}.webp`;
        await fs.mkdir(path.join(__dirname, '../public/uploads'), { recursive: true });
        await fs.writeFile(path.join(__dirname, '../public/uploads', filename), buffer);
        result.push({ url: `/uploads/${filename}`, filename });
      }
    }
  } catch (error) {
    await exports.deleteImages(result);
    throw error;
  }
  return result;
};
