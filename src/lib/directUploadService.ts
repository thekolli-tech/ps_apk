/**
 * Direct-to-Storage Resumable Upload Service
 *
 * Implements Google Drive API v3 resumable chunked upload protocol from browser.
 * Bypasses Vercel serverless gateway request body limits (4.5 MB), supporting up to 700 MB.
 */

export interface UploadProgressInfo {
  bytesUploaded: number;
  totalBytes: number;
  percent: number;
  status: 'INITIATING' | 'UPLOADING' | 'VERIFYING' | 'SUCCESS' | 'ERROR';
  message?: string;
}

export interface DirectUploadOptions {
  file: File;
  mediaCategory: 'VIDEO' | 'AUDIO' | 'IMAGE';
  purpose?: 'BROADCAST' | 'PROGRAM' | 'TESTIMONIAL';
  type?: string;
  title: string;
  summary?: string;
  thumbnailUrl?: string;
  category?: string;
  duration?: string;
  tags?: any;
  status?: 'PUBLISHED' | 'DRAFT' | 'PENDING_APPROVAL';
  clientName?: string;
  clientRole?: string;
  location?: string;
  chunkSizeBytes?: number;
  onProgress?: (progress: UploadProgressInfo) => void;
  signal?: AbortSignal;
}

export interface DirectUploadResult {
  success: boolean;
  mediaId: string;
  mediaUrl: string;
  storageKey: string;
  fileSize: number;
  mimeType: string;
  md5Checksum?: string;
  magicBytesVerified?: boolean;
}

// Default chunk size is 10 MB (must be multiple of 256 KB = 262,144 bytes for Google Drive)
const DEFAULT_CHUNK_SIZE = 10 * 1024 * 1024; // 10,485,760 bytes = 40 * 256 KB

/**
 * Uploads a large media file directly to Google Drive (or mock storage in local dev/test)
 * using the resumable chunked protocol.
 */
export async function uploadFileDirectly(options: DirectUploadOptions): Promise<DirectUploadResult> {
  const {
    file,
    mediaCategory,
    purpose = 'BROADCAST',
    type,
    title,
    summary,
    thumbnailUrl,
    category,
    duration,
    tags,
    status,
    clientName,
    clientRole,
    location,
    chunkSizeBytes = DEFAULT_CHUNK_SIZE,
    onProgress,
    signal
  } = options;

  if (!file) throw new Error('File is required for upload.');
  if (!title || !title.trim()) throw new Error('Title is required for upload.');

  // Google Drive requires chunk size to be an exact multiple of 256 KB (262,144 bytes)
  const GOOGLE_DRIVE_CHUNK_UNIT = 256 * 1024;
  const effectiveChunkSize = Math.max(
    GOOGLE_DRIVE_CHUNK_UNIT,
    Math.floor((chunkSizeBytes || DEFAULT_CHUNK_SIZE) / GOOGLE_DRIVE_CHUNK_UNIT) * GOOGLE_DRIVE_CHUNK_UNIT
  );

  const reportProgress = (
    bytesUploaded: number,
    progressStatus: UploadProgressInfo['status'],
    message?: string
  ) => {
    if (!onProgress) return;
    const percent = Math.min(100, Math.round((bytesUploaded / file.size) * 100));
    onProgress({
      bytesUploaded,
      totalBytes: file.size,
      percent,
      status: progressStatus,
      message
    });
  };

  reportProgress(0, 'INITIATING', 'Initializing secure upload session...');

  // Step 1: Request Upload Intent from Property Studio server
  const intentRes = await fetch('/api/media/upload-intent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      contentType: file.type || 'video/mp4',
      fileSizeBytes: file.size,
      mediaCategory,
      purpose,
      title: title.trim()
    }),
    signal
  });

  const intentData = await intentRes.json();
  if (!intentRes.ok || !intentData.allowed) {
    throw new Error(intentData.error || 'Failed to initialize upload session.');
  }

  const { uploadId, uploadUrl, storageKey, isMockProvider } = intentData;
  if (!uploadId || !uploadUrl) {
    throw new Error('Upload session response missing required uploadId or uploadUrl.');
  }

  // Handle abort signal by calling abort endpoint
  let isAborted = false;
  let activeXhr: XMLHttpRequest | null = null;

  const handleAbort = async () => {
    isAborted = true;
    if (activeXhr) {
      activeXhr.abort();
    }
    try {
      await fetch(`/api/media/upload-abort/${uploadId}`, { method: 'POST' });
    } catch (_e) {}
  };

  if (signal) {
    signal.addEventListener('abort', handleAbort, { once: true });
  }

  let createdFileId: string | null = null;

  try {
    reportProgress(0, 'UPLOADING', 'Starting direct transfer...');

    // If file is smaller than chunk size, upload in single request
    if (file.size <= effectiveChunkSize) {
      createdFileId = await uploadSingleChunk({
        url: uploadUrl,
        blob: file,
        contentType: file.type || 'video/mp4',
        totalSize: file.size,
        onProgress: (loaded) => reportProgress(loaded, 'UPLOADING'),
        setXhr: (xhr) => { activeXhr = xhr; },
        signal
      });
    } else {
      // Chunked upload
      let start = 0;
      let retries = 0;
      const MAX_RETRIES = 3;

      while (start < file.size) {
        if (signal?.aborted || isAborted) throw new Error('Upload aborted by user.');

        const end = Math.min(start + effectiveChunkSize, file.size);
        const chunk = file.slice(start, end);

        try {
          const chunkResult = await uploadResumableChunk({
            url: uploadUrl,
            chunk,
            start,
            end: end - 1,
            totalSize: file.size,
            contentType: file.type || 'video/mp4',
            onProgress: (loadedInChunk) => {
              reportProgress(start + loadedInChunk, 'UPLOADING');
            },
            setXhr: (xhr) => { activeXhr = xhr; },
            signal
          });

          if (chunkResult.completed) {
            createdFileId = chunkResult.fileId || null;
            start = file.size;
            break;
          } else {
            start = chunkResult.nextOffset || end;
            retries = 0; // Reset retries on successful chunk
          }
        } catch (chunkErr: any) {
          if (signal?.aborted || isAborted) throw chunkErr;
          retries++;
          if (retries > MAX_RETRIES) {
            throw new Error(`Upload failed after ${MAX_RETRIES} retries: ${chunkErr.message}`);
          }

          // Query session status to discover how many bytes server actually received
          try {
            const sessionRes = await fetch(`/api/media/upload-session/${uploadId}`);
            if (sessionRes.ok) {
              const sessionInfo = await sessionRes.json();
              if (sessionInfo.completed) {
                createdFileId = sessionInfo.storageKey || null;
                start = file.size;
                break;
              }
              if (typeof sessionInfo.bytesUploaded === 'number' && sessionInfo.bytesUploaded > start) {
                start = sessionInfo.bytesUploaded;
              }
            }
          } catch (_queryErr) {}

          // Backoff before retry
          await new Promise((resolve) => setTimeout(resolve, 1000 * Math.pow(2, retries)));
        }
      }
    }

    reportProgress(file.size, 'VERIFYING', 'Verifying upload in Google Drive storage...');

    // Step 3: Complete upload on server and create persistent media item
    const completeRes = await fetch('/api/media/upload-complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadId,
        fileId: createdFileId || storageKey,
        title: title.trim(),
        summary: summary?.trim(),
        thumbnail: thumbnailUrl?.trim(),
        type: type || (purpose === 'TESTIMONIAL' ? 'FEATURED_TESTIMONIAL_VIDEO' : (purpose === 'PROGRAM' ? 'PROGRAM_ACADEMY_VIDEO' : 'MASTERCLASS')),
        category,
        duration,
        tags,
        status: status || 'PUBLISHED',
        purpose,
        clientName,
        clientRole,
        location
      }),
      signal
    });

    const completeData = await completeRes.json();
    if (!completeRes.ok) {
      throw new Error(completeData.error || 'Server storage verification failed.');
    }

    reportProgress(file.size, 'SUCCESS', 'Upload verified and live!');

    return {
      success: true,
      mediaId: completeData.mediaId,
      mediaUrl: completeData.mediaUrl,
      storageKey: completeData.storageKey || storageKey,
      fileSize: completeData.fileSize || file.size,
      mimeType: completeData.mimeType || file.type,
      md5Checksum: completeData.md5Checksum,
      magicBytesVerified: completeData.magicBytesVerified
    };
  } catch (err: any) {
    reportProgress(0, 'ERROR', err.message || 'Upload failed');
    throw err;
  } finally {
    if (signal) {
      signal.removeEventListener('abort', handleAbort);
    }
  }
}

/**
 * Uploads a single blob / chunk via XHR.
 */
function uploadSingleChunk(params: {
  url: string;
  blob: Blob;
  contentType: string;
  totalSize: number;
  onProgress?: (loaded: number) => void;
  setXhr?: (xhr: XMLHttpRequest) => void;
  signal?: AbortSignal;
}): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (params.setXhr) params.setXhr(xhr);

    xhr.open('PUT', params.url, true);
    if (params.totalSize > 0) {
      xhr.setRequestHeader('Content-Range', `bytes 0-${params.totalSize - 1}/${params.totalSize}`);
    }
    xhr.setRequestHeader('Content-Type', params.contentType);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && params.onProgress) {
        params.onProgress(e.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve(data.id || data.driveFileId || null);
        } catch {
          resolve(null);
        }
      } else {
        reject(new Error(`Storage returned status ${xhr.status}: ${xhr.statusText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network connection failed during upload.'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload transfer aborted.'));
    };

    if (params.signal) {
      params.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    xhr.send(params.blob);
  });
}

/**
 * Uploads a chunk to a Google Drive resumable session URI with Content-Range.
 */
function uploadResumableChunk(params: {
  url: string;
  chunk: Blob;
  start: number;
  end: number;
  totalSize: number;
  contentType: string;
  onProgress?: (loaded: number) => void;
  setXhr?: (xhr: XMLHttpRequest) => void;
  signal?: AbortSignal;
}): Promise<{ completed: boolean; fileId?: string; nextOffset?: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (params.setXhr) params.setXhr(xhr);

    xhr.open('PUT', params.url, true);
    xhr.setRequestHeader('Content-Range', `bytes ${params.start}-${params.end}/${params.totalSize}`);
    xhr.setRequestHeader('Content-Type', params.contentType);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && params.onProgress) {
        params.onProgress(e.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        // Upload complete!
        try {
          const data = JSON.parse(xhr.responseText);
          resolve({ completed: true, fileId: data.id || data.driveFileId });
        } catch {
          resolve({ completed: true });
        }
      } else if (xhr.status === 308) {
        // Resume Incomplete - parse Range header if returned
        const range = xhr.getResponseHeader('Range');
        if (range) {
          const match = range.match(/bytes=0-(\d+)/);
          if (match) {
            const lastByte = parseInt(match[1], 10);
            resolve({ completed: false, nextOffset: lastByte + 1 });
            return;
          }
        }
        resolve({ completed: false, nextOffset: params.end + 1 });
      } else {
        reject(new Error(`Storage chunk upload returned status ${xhr.status}: ${xhr.statusText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during chunk upload.'));
    };

    xhr.onabort = () => {
      reject(new Error('Chunk upload aborted.'));
    };

    if (params.signal) {
      params.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    xhr.send(params.chunk);
  });
}
