/**
 * cloudinaryService.js — Direct Cloudinary upload from browser with multi-cloud fallback
 * Supports primary cloud (`g2udlmgl` or `VITE_CLOUDINARY_CLOUD_NAME`) + backup cloud (`t3dkhv0z`)
 * and stamps 30-day TTL lifecycle metadata (`expiresAt = +30 days`).
 */

const PRIMARY_CLOUD = import.meta.env?.VITE_CLOUDINARY_CLOUD_NAME || 'g2udlmgl';
const BACKUP_CLOUD = 't3dkhv0z';
const PRIMARY_PRESET = import.meta.env?.VITE_CLOUDINARY_PRESET || 'zulora_unsigned';
const CLOUDINARY_TTL_DAYS = 30;
export const CLOUDINARY_TTL_MS = CLOUDINARY_TTL_DAYS * 24 * 60 * 60 * 1000;

function uploadSingleCloud(file, folder, onProgress, timeoutMs, cloudName, uploadPreset) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = callback => value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const resolveOnce = finish(resolve);
    const rejectOnce = finish(reject);
    const reportProgress = progress => {
      try { onProgress?.(progress); }
      catch (error) { console.warn('Cloudinary progress callback failed:', error); }
    };
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    if (folder) formData.append('folder', folder);
    formData.append('tags', 'zulora_30d_ttl');
    formData.append('context', `ttl_days=${CLOUDINARY_TTL_DAYS}`);

    const resourceType = file.type?.startsWith('video/') ? 'video'
      : file.type?.startsWith('image/') ? 'image'
      : 'raw';

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`);

    xhr.upload.addEventListener('progress', e => {
      if (e.lengthComputable) reportProgress({ percent: Math.round((e.loaded / e.total) * 100) });
    });

    timer = setTimeout(() => {
      xhr.abort();
      rejectOnce(new Error(`Cloudinary upload timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    xhr.onload = () => {
      clearTimeout(timer);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          if (!data.secure_url) throw new Error('Cloudinary did not return a secure file URL.');
          reportProgress({ percent: 100 });
          const now = Date.now();
          resolveOnce({
            url: data.secure_url,
            publicId: data.public_id,
            resourceType: data.resource_type,
            cloudName,
            width: data.width || 0,
            height: data.height || 0,
            bytes: data.bytes || file.size,
            format: data.format || '',
            createdAt: now,
            expiresAt: now + CLOUDINARY_TTL_MS,
          });
        } catch (error) {
          rejectOnce(error instanceof Error ? error : new Error('Cloudinary returned invalid JSON'));
        }
      } else {
        let msg = `Cloudinary HTTP ${xhr.status}`;
        try { msg = JSON.parse(xhr.responseText)?.error?.message || msg; } catch {}
        rejectOnce(new Error(msg));
      }
    };

    xhr.onerror = () => rejectOnce(new Error('Cloudinary network error'));
    xhr.onabort = () => rejectOnce(new Error('Cloudinary upload aborted'));
    try { xhr.send(formData); }
    catch (error) { rejectOnce(error instanceof Error ? error : new Error('Cloudinary upload could not start.')); }
  });
}

/**
 * Upload a File/Blob to Cloudinary with multi-cloud/preset fallback and 30-day TTL stamping.
 */
export async function uploadToCloudinary(file, folder = '', onProgress, timeoutMs = 90_000) {
  const attempts = [
    { cloudName: PRIMARY_CLOUD, preset: PRIMARY_PRESET },
    { cloudName: PRIMARY_CLOUD, preset: 'ml_default' },
    { cloudName: BACKUP_CLOUD, preset: PRIMARY_PRESET },
    { cloudName: BACKUP_CLOUD, preset: 'ml_default' },
  ].filter((item, idx, arr) =>
    item.cloudName && item.preset && arr.findIndex(x => x.cloudName === item.cloudName && x.preset === item.preset) === idx
  );

  let lastError;
  for (const { cloudName, preset } of attempts) {
    try {
      return await uploadSingleCloud(file, folder, onProgress, timeoutMs, cloudName, preset);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Cloudinary upload failed across configured presets.');
}

/**
 * Get optimized Cloudinary URL with transformations.
 */
export function getCloudinaryUrl(publicId, { width, height, quality = 'auto', format = 'auto', cloudName = PRIMARY_CLOUD } = {}) {
  const transforms = [
    width ? `w_${width}` : '',
    height ? `h_${height}` : '',
    `q_${quality}`,
    `f_${format}`
  ].filter(Boolean).join(',');
  return `https://res.cloudinary.com/${cloudName}/image/upload/${transforms}/${publicId}`;
}

/**
 * Purges expired (>30 days old) local gallery items cleanly for the active user.
 */
export function purgeExpiredLocalGalleryMedia(uid = 'guest') {
  if (typeof window === 'undefined') return 0;
  const now = Date.now();
  let removed = 0;
  for (const prefix of ['zulora_image_gallery_', 'zulora_video_gallery_', 'zulora_artifacts_gallery_']) {
    try {
      const key = `${prefix}${uid || 'guest'}`;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;
      const kept = list.filter(item => {
        const exp = Number(item?.expiresAt) || (Number(item?.createdAt) ? Number(item.createdAt) + CLOUDINARY_TTL_MS : 0);
        const expired = exp > 0 && exp <= now;
        if (expired) removed += 1;
        return !expired;
      });
      if (kept.length !== list.length) {
        window.localStorage.setItem(key, JSON.stringify(kept));
      }
    } catch { /* ignore */ }
  }
  return removed;
}
