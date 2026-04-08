require('dotenv').config();

const express = require('express');
const path = require('path');
const { BlobServiceClient } = require('@azure/storage-blob');
const { DefaultAzureCredential } = require('@azure/identity');

const app = express();
const PORT = process.env.PORT || 3000;

const STORAGE_ACCOUNT_NAME = process.env.AZURE_STORAGE_ACCOUNT_NAME;
const CONTAINER_NAME = process.env.AZURE_STORAGE_CONTAINER_NAME || 'media';

const ALLOWED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp',
  '.mp4', '.webm', '.mov', '.ogg'
]);

if (!STORAGE_ACCOUNT_NAME) {
  console.error('ERROR: AZURE_STORAGE_ACCOUNT_NAME environment variable is not set.');
  process.exit(1);
}

function getBlobServiceClient() {
  const credential = new DefaultAzureCredential();
  const blobServiceUrl = `https://${STORAGE_ACCOUNT_NAME}.blob.core.windows.net`;
  return new BlobServiceClient(blobServiceUrl, credential);
}

function isAllowedMediaFile(name) {
  const ext = path.extname(name).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

// Prevent path traversal: blob names must not contain '..' or start with '/'
function isSafeBlobName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    !name.includes('..') &&
    !name.startsWith('/') &&
    !name.startsWith('\\')
  );
}

app.use(express.static(path.join(__dirname, 'public')));

// GET /api/media — list all media blobs in the container
app.get('/api/media', async (req, res) => {
  try {
    const blobServiceClient = getBlobServiceClient();
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);

    const items = [];
    for await (const blob of containerClient.listBlobsFlat({ includeMetadata: true })) {
      if (!isAllowedMediaFile(blob.name)) continue;

      const ext = path.extname(blob.name).toLowerCase();
      const isVideo = ['.mp4', '.webm', '.mov', '.ogg'].includes(ext);

      items.push({
        name: blob.name,
        contentType: blob.properties.contentType || 'application/octet-stream',
        size: blob.properties.contentLength,
        lastModified: blob.properties.lastModified,
        isVideo,
        url: `/api/media/${encodeURIComponent(blob.name)}`
      });
    }

    res.json({ container: CONTAINER_NAME, total: items.length, items });
  } catch (err) {
    console.error('[/api/media] Error listing blobs:', err.message);
    res.status(500).json({ error: 'Failed to list media files.' });
  }
});

// GET /api/media/:blobName — stream a blob from storage
app.get('/api/media/:blobName', async (req, res) => {
  const blobName = decodeURIComponent(req.params.blobName);

  if (!isSafeBlobName(blobName) || !isAllowedMediaFile(blobName)) {
    return res.status(400).json({ error: 'Invalid or disallowed file name.' });
  }

  try {
    const blobServiceClient = getBlobServiceClient();
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(blobName);

    const properties = await blobClient.getProperties();
    const downloadResponse = await blobClient.download(0);

    res.setHeader('Content-Type', properties.contentType || 'application/octet-stream');
    res.setHeader('Content-Length', properties.contentLength);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    downloadResponse.readableStreamBody.pipe(res);
  } catch (err) {
    console.error(`[/api/media/${blobName}] Error streaming blob:`, err.message);
    if (err.statusCode === 404) {
      return res.status(404).json({ error: 'File not found.' });
    }
    res.status(500).json({ error: 'Failed to retrieve file.' });
  }
});

app.listen(PORT, () => {
  console.log(`\n  Azure Media Gallery`);
  console.log(`  -------------------`);
  console.log(`  URL:       http://localhost:${PORT}`);
  console.log(`  Account:   ${STORAGE_ACCOUNT_NAME}`);
  console.log(`  Container: ${CONTAINER_NAME}`);
  console.log(`  Auth:      DefaultAzureCredential (Managed Identity / Azure CLI)\n`);
});
