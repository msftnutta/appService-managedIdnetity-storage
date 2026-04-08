# Azure Media Gallery

A Node.js web application that retrieves images and videos from **Azure Blob Storage** using **Managed Identity** — no passwords, no connection strings, no secrets.

---

## Table of Contents

- [What You Will Build](#what-you-will-build)
- [How It All Connects](#how-it-all-connects)
- [Authentication Deep Dive](#authentication-deep-dive)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Part 1 — Local Development Setup](#part-1--local-development-setup)
- [Part 2 — Azure Storage Account Setup](#part-2--azure-storage-account-setup)
- [Part 3 — Upload Sample Media](#part-3--upload-sample-media)
- [Part 4 — Deploy to Azure App Service](#part-4--deploy-to-azure-app-service)
- [Part 5 — Enable Managed Identity](#part-5--enable-managed-identity)
- [API Reference](#api-reference)
- [Troubleshooting](#troubleshooting)

---

## What You Will Build

```
Browser  →  Azure App Service (Node.js)  →  Azure Blob Storage
                  ↑
          Managed Identity token
          (no passwords needed)
```

The App Service talks to Blob Storage using its own **system-assigned managed identity**. Azure issues a short-lived token automatically — you never handle credentials.

---

## How It All Connects

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as App Service<br/>(Node.js)
    participant E as Azure Entra ID<br/>(Token Issuer)
    participant S as Azure Blob Storage

    B->>A: GET /api/media
    A->>E: Request token for<br/>storage.azure.com<br/>(via Managed Identity)
    E-->>A: Bearer token (JWT)
    A->>S: List blobs<br/>Authorization: Bearer <token>
    S-->>A: Blob list
    A-->>B: JSON { items: [...] }

    B->>A: GET /api/media/sunset.svg
    A->>E: Request token (cached)
    E-->>A: Bearer token
    A->>S: Download blob
    S-->>A: Binary stream
    A-->>B: image/svg+xml stream
```

---

## Authentication Deep Dive

This is the heart of the passwordless approach. Here is exactly which lines of code do the work.

### Step 1 — Import `DefaultAzureCredential`

```js
// server.js  line 6
const { DefaultAzureCredential } = require('@azure/identity');
```

`DefaultAzureCredential` is a **credential chain**. It tries multiple authentication methods in order and uses the first one that succeeds:

| Priority | Environment | Method used |
|---|---|---|
| 1 | Local (dev) | `az login` (Azure CLI) |
| 2 | Local (dev) | Visual Studio Code sign-in |
| 3 | Azure App Service | **System-assigned Managed Identity** |
| 4 | Azure App Service | User-assigned Managed Identity |
| 5 | CI/CD | Environment variables (`AZURE_CLIENT_ID`, etc.) |

You write the same code for local dev **and** production. The credential chain handles the rest automatically.

### Step 2 — Create a `BlobServiceClient` with the credential

```js
// server.js  lines 24-28
function getBlobServiceClient() {
  const credential = new DefaultAzureCredential();          // ← credential chain
  const blobServiceUrl = `https://${STORAGE_ACCOUNT_NAME}.blob.core.windows.net`;
  return new BlobServiceClient(blobServiceUrl, credential); // ← pass credential, not a key
}
```

The `BlobServiceClient` receives the credential object but does **not** call it yet. The token is only requested the moment an actual storage operation runs, and is then cached and refreshed automatically.

### Step 3 — The SDK acquires a token automatically

```js
// server.js  lines 51-65  (list blobs)
const blobServiceClient = getBlobServiceClient();
const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);

for await (const blob of containerClient.listBlobsFlat()) {
  // ↑ This call internally does:
  //   1. credential.getToken("https://storage.azure.com/.default")
  //   2. Adds  Authorization: Bearer <token>  to the HTTP request
  //   3. Calls  https://<account>.blob.core.windows.net/<container>?comp=list
}
```

```js
// server.js  lines 88-95  (download blob)
const blobClient = containerClient.getBlobClient(blobName);
const properties  = await blobClient.getProperties();   // ← token acquired here
const downloadResponse = await blobClient.download(0);  // ← token reused (cached)

downloadResponse.readableStreamBody.pipe(res);          // ← stream to browser
```

The storage container **does not need public access**. The managed identity token acts as the key.

---

## Project Structure

```
appservice-storage-managedidentity/
│
├── server.js               ← Express server + Azure Storage API
├── package.json
├── .env.example            ← Environment variable template
├── .gitignore
│
├── public/                 ← Static frontend (served by Express)
│   ├── index.html          ← Gallery UI shell
│   ├── css/
│   │   └── styles.css      ← Dark glass-morphism theme
│   └── js/
│       └── gallery.js      ← Filter, lightbox, keyboard navigation
│
└── sample-media/           ← SVG images ready to upload
    ├── aurora.svg
    ├── sunset.svg
    ├── nebula.svg
    ├── neon-city.svg
    ├── ocean-waves.svg
    ├── hexagon-grid.svg
    └── moonlit-forest.svg
```

---

## Prerequisites

| Tool | Minimum version | Check |
|---|---|---|
| Node.js | 22.0.0 | `node --version` |
| Azure CLI | 2.60+ | `az --version` |
| Azure subscription | — | [portal.azure.com](https://portal.azure.com) |

---

## Part 1 — Local Development Setup

### 1.1 Clone and install

```bash
cd appservice-storage-managedidentity
npm install
```

### 1.2 Create your `.env` file

```bash
cp .env.example .env
```

Open `.env` and fill in your storage account name:

```env
AZURE_STORAGE_ACCOUNT_NAME=mystorageaccount
AZURE_STORAGE_CONTAINER_NAME=media
PORT=3000
```

> `AZURE_STORAGE_ACCOUNT_NAME` is the only required value.

### 1.3 Sign in with Azure CLI

```bash
az login
```

This is how `DefaultAzureCredential` authenticates locally. It reads the token from the Azure CLI cache — no environment variables needed.

### 1.4 Start the server

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000).

---

## Part 2 — Azure Storage Account Setup

### 2.1 Create a resource group and storage account

```bash
RESOURCE_GROUP="rg-media-gallery"
LOCATION="eastus"
STORAGE_ACCOUNT="mystorageaccount"   # must be globally unique, 3-24 lowercase chars
CONTAINER="media"

# Create resource group
az group create \
  --name $RESOURCE_GROUP \
  --location $LOCATION

# Create storage account (no public blob access)
az storage account create \
  --name $STORAGE_ACCOUNT \
  --resource-group $RESOURCE_GROUP \
  --location $LOCATION \
  --sku Standard_LRS \
  --kind StorageV2 \
  --allow-blob-public-access false

# Create a private container
az storage container create \
  --name $CONTAINER \
  --account-name $STORAGE_ACCOUNT \
  --auth-mode login
```

> `--allow-blob-public-access false` ensures blobs are never publicly accessible. Only the managed identity (or your Azure CLI) can read them.

### 2.2 Grant yourself Storage Blob Data Reader (local dev only)

```bash
# Get your own user object ID
USER_OBJECT_ID=$(az ad signed-in-user show --query id -o tsv)

az role assignment create \
  --role "Storage Blob Data Reader" \
  --assignee $USER_OBJECT_ID \
  --scope "/subscriptions/$(az account show --query id -o tsv)/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Storage/storageAccounts/$STORAGE_ACCOUNT"
```

This lets `DefaultAzureCredential` → Azure CLI path access the storage when running locally.

---

## Part 3 — Upload Sample Media

### 3.1 Upload all sample SVGs

```bash
az storage blob upload-batch \
  --account-name $STORAGE_ACCOUNT \
  --destination $CONTAINER \
  --source ./sample-media \
  --auth-mode login
```

### 3.2 Verify the upload

```bash
az storage blob list \
  --account-name $STORAGE_ACCOUNT \
  --container-name $CONTAINER \
  --auth-mode login \
  --output table
```

Now restart your local server and the gallery should display all 7 images.

---

## Part 4 — Deploy to Azure App Service

### 4.1 Create an App Service Plan and Web App

```bash
APP_NAME="app-media-gallery"   # must be globally unique
PLAN_NAME="plan-media-gallery"

# Create App Service Plan (Linux, Node 22)
az appservice plan create \
  --name $PLAN_NAME \
  --resource-group $RESOURCE_GROUP \
  --location $LOCATION \
  --sku B1 \
  --is-linux

# Create Web App
az webapp create \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --plan $PLAN_NAME \
  --runtime "NODE:22-lts"
```

### 4.2 Set Application Settings

```bash
az webapp config appsettings set \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --settings \
    AZURE_STORAGE_ACCOUNT_NAME=$STORAGE_ACCOUNT \
    AZURE_STORAGE_CONTAINER_NAME=$CONTAINER \
    NODE_ENV=production
```

These replace the `.env` file on Azure. The app reads them as `process.env.*` at runtime.

### 4.3 Deploy the code

```bash
# Zip deploy (simplest approach)
zip -r deploy.zip . --exclude "node_modules/*" --exclude ".env" --exclude ".git/*"

az webapp deploy \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --src-path deploy.zip \
  --type zip
```

---

## Part 5 — Enable Managed Identity

This is where passwordless auth comes together on Azure.

### 5.1 Enable System-Assigned Managed Identity on the Web App

```bash
az webapp identity assign \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP
```

This creates a service principal in Azure Entra ID that represents your web app. Note the `principalId` in the output — you will need it next.

```json
{
  "principalId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "tenantId":    "yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy",
  "type":        "SystemAssigned"
}
```

### 5.2 Grant the Managed Identity access to Blob Storage

```bash
PRINCIPAL_ID=$(az webapp identity show \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --query principalId -o tsv)

az role assignment create \
  --role "Storage Blob Data Reader" \
  --assignee $PRINCIPAL_ID \
  --scope "/subscriptions/$(az account show --query id -o tsv)/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Storage/storageAccounts/$STORAGE_ACCOUNT"
```

### 5.3 Verify it works

```bash
# Tail the live logs
az webapp log tail \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP
```

Open `https://<app-name>.azurewebsites.net` — the gallery loads images directly from your private storage container using the managed identity token. No keys, no secrets.

---

## How Everything Connects (Architecture Summary)

```mermaid
flowchart TD
    subgraph Local["Local Development"]
        CLI["az login\n(Azure CLI)"]
        DEV["Node.js\nserver.js"]
    end

    subgraph Azure["Azure"]
        subgraph AppService["App Service"]
            WEB["Node.js\nserver.js"]
            MI["System-Assigned\nManaged Identity"]
        end

        subgraph AAD["Azure Entra ID"]
            TOKEN["Token Issuer\nstorage.azure.com"]
        end

        subgraph Storage["Azure Blob Storage"]
            CONTAINER["media container\n(private)"]
        end
    end

    BROWSER["Browser"]

    CLI -->|"credential chain\npicks up CLI token"| DEV
    DEV -->|"BlobServiceClient\n+ DefaultAzureCredential"| Storage

    BROWSER -->|"GET /api/media"| WEB
    MI -->|"token request"| TOKEN
    TOKEN -->|"Bearer JWT"| MI
    WEB -->|"Authorization: Bearer ..."| CONTAINER
    CONTAINER -->|"blob stream"| WEB
    WEB -->|"image/svg+xml"| BROWSER

    style MI fill:#6366f1,color:#fff
    style TOKEN fill:#0ea5e9,color:#fff
    style CONTAINER fill:#10b981,color:#fff
```

---

## API Reference

### `GET /api/media`

Lists all media files in the container.

**Response**
```json
{
  "container": "media",
  "total": 7,
  "items": [
    {
      "name": "aurora.svg",
      "contentType": "image/svg+xml",
      "size": 2048,
      "lastModified": "2026-04-08T10:00:00.000Z",
      "isVideo": false,
      "url": "/api/media/aurora.svg"
    }
  ]
}
```

### `GET /api/media/:blobName`

Streams a single blob back to the browser.

- Returns `400` if the file name is unsafe or has a disallowed extension.
- Returns `404` if the blob does not exist.
- Returns `200` with correct `Content-Type` and streams the binary data.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `AZURE_STORAGE_ACCOUNT_NAME is not set` | Missing `.env` | Copy `.env.example` to `.env` and fill in values |
| `AuthenticationRequiredError` locally | Not logged in | Run `az login` |
| `403 AuthorizationPermissionMismatch` | Missing role | Assign `Storage Blob Data Reader` to your user or managed identity |
| Container shows empty gallery | No blobs uploaded | Run `az storage blob upload-batch` from Part 3 |
| 403 on App Service | Managed identity not granted | Re-run the `az role assignment create` in Part 5.2 |
| Role assignment just added, still 403 | RBAC propagation delay | Wait 1-2 minutes and retry |
