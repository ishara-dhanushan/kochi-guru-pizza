import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command
} from "@aws-sdk/client-s3";
import MenuItem, { IMenuItem } from "@models/MenuItem";
import config from "@config/index";
import {
  getManagedR2Key,
  getReferencedR2Key,
  isManagedR2Key
} from "@utils/r2Paths";

const r2Client = new S3Client({
  region: "auto",
  endpoint: `https://${config.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY
  }
});

const BUCKET_NAME = config.R2_BUCKET_NAME;
const PUBLIC_DOMAIN = config.R2_PUBLIC_DOMAIN;
const UPLOAD_PREFIX = config.R2_UPLOAD_PREFIX;

export const uploadToR2 = async (file: Express.Multer.File) => {
  const now = new Date();
  const slTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const timestamp = slTime
    .toISOString()
    .replace(/T/, "_")
    .replace(/\..+/, "")
    .replace(/[-:]/g, "");

  const MIME_MAP: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  const extension = MIME_MAP[file.mimetype] || "jpg";
  const fileName = `${UPLOAD_PREFIX}menu_image_${timestamp}.${extension}`;

  await r2Client.send(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: fileName,
      Body: file.buffer,
      ContentType: file.mimetype
    })
  );

  return `${PUBLIC_DOMAIN}/${fileName}`;
};

export const deleteFromR2 = async (url: string) => {
  const key = getManagedR2Key(url, PUBLIC_DOMAIN, UPLOAD_PREFIX);
  if (!key) {
    throw new Error("Invalid image path: Access denied to this directory");
  }

  await r2Client.send(
    new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key
    })
  );

  return { success: true };
};

export const reconcileStorage = async (dryRun: boolean = false) => {
  const bucketKeys: string[] = [];
  let continuationToken: string | undefined;
  let listedObjects;

  do {
    listedObjects = await r2Client.send(
      new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: UPLOAD_PREFIX,
        ContinuationToken: continuationToken
      })
    );

    const keys = listedObjects.Contents?.map((obj) => obj.Key) || [];
    // Defend against an unexpected listing response as well as the S3 prefix filter.
    bucketKeys.push(
      ...keys.filter(
        (key): key is string => !!key && isManagedR2Key(key, UPLOAD_PREFIX)
      )
    );
    continuationToken = listedObjects.NextContinuationToken;
    if (listedObjects.IsTruncated && !continuationToken) {
      throw new Error("Incomplete R2 object listing");
    }
  } while (listedObjects.IsTruncated);
  const menuItems = (await MenuItem.find()) as IMenuItem[];

  const activeImages = new Set<string>();
  menuItems.forEach((item: IMenuItem) => {
    if (item.images && Array.isArray(item.images)) {
      item.images.forEach((imgUrl) => {
        const key = getReferencedR2Key(imgUrl, PUBLIC_DOMAIN, UPLOAD_PREFIX);
        if (key) activeImages.add(key);
      });
    }
  });

  const orphanedKeys = bucketKeys.filter((key) => !activeImages.has(key));
  const deletedCount: string[] = [];

  if (!dryRun) {
    for (const key of orphanedKeys) {
      if (!isManagedR2Key(key, UPLOAD_PREFIX)) continue;
      await r2Client.send(
        new DeleteObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key
        })
      );
      deletedCount.push(key);
    }
  }

  return {
    orphanedCount: orphanedKeys.length,
    deletedCount: deletedCount.length,
    orphanedFiles: dryRun ? orphanedKeys : deletedCount,
    dryRun
  };
};
