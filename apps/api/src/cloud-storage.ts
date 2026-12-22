export type StoredFileKind = "uploads" | "print-jobs" | "exports";

export interface CloudStorageDriver {
  upload(cloudPath: string, bytes: Buffer): Promise<void>;
  download(cloudPath: string): Promise<Buffer | null>;
  delete(cloudPath: string): Promise<void>;
}

export function getCloudPath(kind: StoredFileKind, name: string) {
  if (!name || name === "." || name === ".." || /[\\/\u0000-\u001f]/.test(name)) {
    throw new Error("Invalid stored file name");
  }
  return `qleda/${kind}/${name}`;
}

export function createStoredFileStore(driver: CloudStorageDriver) {
  return {
    write(kind: StoredFileKind, name: string, bytes: Buffer) {
      return driver.upload(getCloudPath(kind, name), Buffer.from(bytes));
    },
    read(kind: StoredFileKind, name: string) {
      return driver.download(getCloudPath(kind, name));
    },
    delete(kind: StoredFileKind, name: string) {
      return driver.delete(getCloudPath(kind, name));
    }
  };
}

type CloudBaseApp = {
  uploadFile(input: { cloudPath: string; fileContent: Buffer }): Promise<unknown>;
  downloadFile(input: { fileID: string }): Promise<{ fileContent: Buffer | Uint8Array }>;
  deleteFile(input: { fileList: string[] }): Promise<unknown>;
};

type CloudBaseSdk = {
  init(input: { env: string; accessKey: string }): CloudBaseApp;
};

function createCloudBaseDriver(envId: string, bucket: string, apiKey: string): CloudStorageDriver {
  let appPromise: Promise<CloudBaseApp> | undefined;
  const getApp = async () => {
    const packageName: string = "@cloudbase/node-sdk";
    appPromise ??= import(packageName).then((module: unknown) => {
      const imported = module as { default?: unknown };
      const sdk = (imported.default ?? imported) as CloudBaseSdk;
      return sdk.init({ env: envId, accessKey: apiKey });
    });
    return appPromise;
  };
  const fileId = (cloudPath: string) => `cloud://${envId}.${bucket}/${cloudPath}`;

  return {
    async upload(cloudPath, bytes) {
      const app = await getApp();
      await app.uploadFile({ cloudPath, fileContent: bytes });
    },
    async download(cloudPath) {
      const app = await getApp();
      try {
        const result = await app.downloadFile({ fileID: fileId(cloudPath) });
        return Buffer.from(result.fileContent);
      } catch (error) {
        const errorCode = (error as { code?: unknown; errCode?: unknown }).code ??
          (error as { errCode?: unknown }).errCode;
        if (errorCode === "STORAGE_FILE_NOT_FOUND" || errorCode === "FILE_NOT_EXIST") return null;
        throw error;
      }
    },
    async delete(cloudPath) {
      const app = await getApp();
      await app.deleteFile({ fileList: [fileId(cloudPath)] });
    }
  };
}

let storedFileStorePromise: Promise<ReturnType<typeof createStoredFileStore> | null> | undefined;

async function getStoredFileStore() {
  storedFileStorePromise ??= Promise.resolve().then(() => {
    const envId = process.env.CLOUDBASE_ENV_ID;
    const bucket = process.env.CLOUDBASE_STORAGE_BUCKET;
    const apiKey = process.env.CLOUDBASE_APIKEY;
    if (!envId || !bucket || !apiKey) return null;
    return createStoredFileStore(createCloudBaseDriver(envId, bucket, apiKey));
  });
  return storedFileStorePromise;
}

export async function writeStoredFile(kind: StoredFileKind, name: string, bytes: Buffer) {
  const store = await getStoredFileStore();
  if (!store) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("CloudBase Storage is required for persistent production files");
    }
    return false;
  }
  await store.write(kind, name, bytes);
  return true;
}

export async function readStoredFile(kind: StoredFileKind, name: string) {
  return (await getStoredFileStore())?.read(kind, name) ?? null;
}

export async function deleteStoredFile(kind: StoredFileKind, name: string) {
  const store = await getStoredFileStore();
  if (!store) return false;
  await store.delete(kind, name);
  return true;
}
