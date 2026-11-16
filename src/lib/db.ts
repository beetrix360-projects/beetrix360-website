import { RAW_REDIRECT_MAP } from "./redirect-map";
import "server-only";
import staticMediaSeed from "../content/media-placements.seed.json";
import staticIaSeed from "../content/ia-v2.seed.json";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  DeleteCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import fs from "fs";
import path from "path";
import type { PageRecordV2, RedirectRecord, NavigationRecord } from "./types";

// Initialize AWS DynamoDB Document Client
const region =
  process.env.DDB_REGION ||
  process.env.AWS_REGION ||
  process.env.AWS_DEFAULT_REGION ||
  "us-east-1";

const accessKeyId =
  process.env.APP_AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
const secretAccessKey =
  process.env.APP_AWS_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;

const hasExplicitCreds = !!(accessKeyId && secretAccessKey);
const isDynamoDbEnabled = process.env.CONTENT_SOURCE === "dynamodb";

const rawClient =
  hasExplicitCreds || isDynamoDbEnabled || !!process.env.AWS_EXECUTION_ENV
    ? new DynamoDBClient({
        region,
        credentials: hasExplicitCreds
          ? {
              accessKeyId: accessKeyId!,
              secretAccessKey: secretAccessKey!,
            }
          : undefined, // AWS SDK automatically uses IAM Service Role when undefined
        // Fail fast instead of hanging indefinitely: without these timeouts a
        // stalled connection to DynamoDB blocks API routes until the browser
        // gives up ("Failed to fetch" / QUIC_NETWORK_IDLE_TIMEOUT).
        requestHandler: new NodeHttpHandler({
          connectionTimeout: 5_000, // 5s to establish TCP/TLS connection
          requestTimeout: 15_000, // 15s for the server to respond
        }),
        maxAttempts: 2, // 1 retry max (~20s worst case per operation)
      })
    : null;

export const ddbDocClient = rawClient
  ? DynamoDBDocumentClient.from(rawClient, {
      marshallOptions: { removeUndefinedValues: true },
    })
  : null;

export const TABLE_NAME = process.env.DYNAMODB_CONTENT_TABLE || "Beetrix_Content";

/**
 * Local file and in-memory fallback for seamless local development and serverless runtimes.
 * If running on a read-only serverless filesystem (Vercel, AWS Lambda, Amplify SSR),
 * it seamlessly maintains state in memory without throwing EROFS errors.
 */
const DATA_DIR = path.join(process.cwd(), ".data");
const LOCAL_STORE_FILE = path.join(DATA_DIR, "content-store.json");

let localMemoryCache: Record<string, any> | null = null;

function ensureLocalStore(): Record<string, any> {
  if (localMemoryCache) {
    return localMemoryCache;
  }

  // 1. Try reading from existing local store file if available
  try {
    if (fs.existsSync(LOCAL_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_STORE_FILE, "utf-8"));
      // Ensure media placements seed is merged if missing from local store
      const hasMedia = Object.keys(parsed).some((k) => k.startsWith("MEDIA_PLACEMENT:"));
      if (!hasMedia && staticMediaSeed) {
        Object.assign(parsed, staticMediaSeed);
      }
      localMemoryCache = parsed;
      return parsed;
    }
  } catch {
    // Read fallback
  }

  // 2. Seed default content from existing src/content
  const seed: Record<string, any> = {};
  try {
    const hp = path.join(process.cwd(), "src/content/homepage.json");
    if (fs.existsSync(hp)) {
      seed["PAGE#home:CONTENT"] = JSON.parse(fs.readFileSync(hp, "utf-8"));
    }
    const ss = path.join(process.cwd(), "src/content/site-structure.json");
    if (fs.existsSync(ss)) {
      seed["SITE#config:STRUCTURE"] = JSON.parse(fs.readFileSync(ss, "utf-8"));
    }
    const site = path.join(process.cwd(), "src/content/site.json");
    if (fs.existsSync(site)) {
      seed["SITE#config:SETTINGS"] = JSON.parse(fs.readFileSync(site, "utf-8"));
    }
    const seedData = (staticIaSeed as any) || (fs.existsSync(path.join(process.cwd(), "src/content/ia-v2.seed.json")) ? JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/content/ia-v2.seed.json"), "utf-8")) : null);
    if (seedData) {
      if (seedData.navigation) {
        seed["SITE#config:NAVIGATION"] = seedData.navigation;
      }
      if (Array.isArray(seedData.pages)) {
        for (const page of seedData.pages) {
          if (page && page.path) {
            seed[`PAGE:${normalizePath(page.path)}`] = page;
          }
        }
      }
    }

    // Seed all 4,600+ media placements on fresh cloud deployments
    if (staticMediaSeed) {
      Object.assign(seed, staticMediaSeed);
    }
  } catch (err) {
    console.error("Failed to seed initial local content store:", err);
  }

  localMemoryCache = seed;

  // 3. Attempt to persist to disk if environment allows (local dev); safely ignore in read-only serverless
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_STORE_FILE, JSON.stringify(seed, null, 2), "utf-8");
  } catch {
    // Read-only filesystem in serverless environments (e.g. Vercel, AWS Lambda)
  }

  return seed;
}

function writeLocalStore(data: Record<string, any>) {
  localMemoryCache = data;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_STORE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch {
    // Read-only filesystem safety catch
  }
}

/**
 * Universal getItem: tries DynamoDB, falls back to local JSON store.
 */
export async function getDbItem<T>(pk: string, sk: string): Promise<T | null> {
  if (ddbDocClient && process.env.CONTENT_SOURCE === "dynamodb") {
    try {
      const res = await ddbDocClient.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: { pk, sk },
        })
      );
      if (res.Item) {
        return (res.Item.data ?? res.Item) as T;
      }
    } catch (err) {
      console.warn(`[DynamoDB Get Error ${pk}/${sk}]: Falling back to local store`, err);
    }
  }

  const store = ensureLocalStore();
  const key = `${pk}:${sk}`;
  return (store[key] as T) || null;
}

/**
 * Universal putItem: tries DynamoDB, also writes to local store.
 */
export async function putDbItem(pk: string, sk: string, data: any): Promise<void> {
  const store = ensureLocalStore();
  store[`${pk}:${sk}`] = data;
  writeLocalStore(store);

  if (ddbDocClient && process.env.CONTENT_SOURCE === "dynamodb") {
    try {
      await ddbDocClient.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            pk,
            sk,
            data,
            updatedAt: new Date().toISOString(),
          },
        })
      );
    } catch (err) {
      console.error(`[DynamoDB Put Error ${pk}/${sk}]:`, err);
    }
  }
}

/**
 * Universal queryByPk: finds all items with matching partition key.
 */
export async function queryDbByPk<T>(pk: string): Promise<T[]> {
  if (ddbDocClient && process.env.CONTENT_SOURCE === "dynamodb") {
    try {
      const allItems: any[] = [];
      let exclusiveStartKey: Record<string, any> | undefined = undefined;

      do {
        const res: any = await ddbDocClient.send(
          new QueryCommand({
            TableName: TABLE_NAME,
            KeyConditionExpression: "pk = :pk",
            ExpressionAttributeValues: { ":pk": pk },
            ExclusiveStartKey: exclusiveStartKey,
          })
        );
        if (res.Items) {
          allItems.push(...res.Items);
        }
        exclusiveStartKey = res.LastEvaluatedKey;
      } while (exclusiveStartKey);

      return allItems.map((item) => {
        const unwrapped =
          item && item.data && typeof item.data === "object"
            ? { ...item.data }
            : item && typeof item === "object"
            ? { ...item }
            : item;
        if (unwrapped && typeof unwrapped === "object" && !unwrapped.path && item.sk) {
          unwrapped.path = item.sk;
        }
        return unwrapped as T;
      });
    } catch (err) {
      console.warn(`[DynamoDB Query Error ${pk}]: Falling back to local store`, err);
    }
  }

  const store = ensureLocalStore();
  const prefix = `${pk}:`;
  const results: T[] = [];
  for (const [k, v] of Object.entries(store)) {
    if (k.startsWith(prefix)) {
      const unwrapped = v && typeof v === "object" ? { ...v } : v;
      if (unwrapped && typeof unwrapped === "object" && !unwrapped.path) {
        unwrapped.path = k.slice(prefix.length);
      }
      results.push(unwrapped as T);
    }
  }
  return results;
}

/**
 * Universal deleteItem.
 */
export async function deleteDbItem(pk: string, sk: string): Promise<void> {
  const store = ensureLocalStore();
  delete store[`${pk}:${sk}`];
  writeLocalStore(store);

  if (ddbDocClient && process.env.CONTENT_SOURCE === "dynamodb") {
    try {
      await ddbDocClient.send(
        new DeleteCommand({
          TableName: TABLE_NAME,
          Key: { pk, sk },
        })
      );
    } catch (err) {
      console.error(`[DynamoDB Delete Error ${pk}/${sk}]:`, err);
    }
  }
}

// ============================================================================
// IA v2 Domain Methods (Pages, Redirects, Navigation)
// ============================================================================

export function normalizePath(p: string): string {
  if (!p) return "/";
  let clean = p.trim();
  if (!clean.startsWith("/")) clean = "/" + clean;
  if (clean.length > 1 && clean.endsWith("/")) clean = clean.slice(0, -1);
  return clean;
}

/**
 * Retrieve a page by its normalized full path (e.g. /seo/local-seo).
 */
export async function getPageByPath(rawPath: string): Promise<PageRecordV2 | null> {
  const normalized = normalizePath(rawPath);
  const custom = await getDbItem<PageRecordV2>("PAGE", normalized);
  if (custom && custom.path) {
    return custom;
  }
  if (staticIaSeed && Array.isArray((staticIaSeed as any).pages)) {
    const match = (staticIaSeed as any).pages.find((p: any) => normalizePath(p.path) === normalized);
    if (match) return match as PageRecordV2;
  }
  return null;
}

/**
 * Retrieve all pages.
 */
export async function getAllPages(): Promise<PageRecordV2[]> {
  const pageMap = new Map<string, PageRecordV2>();

  // 1. Always seed all baseline pages (all 159 pages, guaranteed!)
  const seedPages = Array.isArray((staticIaSeed as any)?.pages)
    ? (staticIaSeed as any).pages
    : [];
  for (const p of seedPages) {
    if (p && p.path) {
      pageMap.set(normalizePath(p.path), { ...p });
    }
  }

  // 2. Overlay any database custom edits or additions from DynamoDB / local store
  try {
    const dbPages = await queryDbByPk<PageRecordV2>("PAGE");
    if (Array.isArray(dbPages)) {
      for (const p of dbPages) {
        if (p && typeof p === "object" && typeof p.path === "string" && p.path.trim().length > 0) {
          const norm = normalizePath(p.path);
          const existing = pageMap.get(norm);
          const merged: PageRecordV2 = {
            ...(existing || {}),
            ...p,
          } as PageRecordV2;
          if (!merged.seo) merged.seo = {} as any;
          if (!merged.seo.robots) merged.seo.robots = { index: true, follow: true };
          if (!merged.seo.indexLock) {
            merged.seo.robots.index = true;
            merged.seo.robots.follow = true;
            merged.published = true;
          }
          pageMap.set(norm, merged);
        }
      }
    }
  } catch (err) {
    console.warn("[getAllPages] Error merging DB pages:", err);
  }

  return Array.from(pageMap.values());
}

/**
 * Save or update a page by its full path.
 */
export async function savePage(page: PageRecordV2): Promise<void> {
  const normalized = normalizePath(page.path);
  page.path = normalized;
  page.updatedAt = new Date().toISOString();
  await putDbItem("PAGE", normalized, page);
}

/**
 * Delete a page by its full path.
 */
export async function deletePageByPath(rawPath: string): Promise<void> {
  const normalized = normalizePath(rawPath);
  await deleteDbItem("PAGE", normalized);
}

/**
 * Retrieve a 301/308 redirect record for a given path.
 */
export async function getRedirect(rawPath: string): Promise<RedirectRecord | null> {
  const normalized = normalizePath(rawPath);
  const custom = await getDbItem<RedirectRecord>("REDIRECT", normalized);
  if (custom && custom.to) {
    return custom;
  }
  const legacy = RAW_REDIRECT_MAP[normalized];
  if (legacy) {
    return {
      from: normalized,
      to: legacy.to,
      status: 301,
      createdAt: "2026-10-31T00:00:00.000Z",
    };
  }
  return null;
}

/**
 * Retrieve all redirect records.
 */
export async function getAllRedirects(): Promise<RedirectRecord[]> {
  const custom = await queryDbByPk<RedirectRecord>("REDIRECT");
  const valid = custom.filter((r) => r && typeof r.from === "string" && typeof r.to === "string");
  if (valid.length > 0) {
    return valid;
  }
  return Object.entries(RAW_REDIRECT_MAP).map(([from, target]) => ({
    from,
    to: target.to,
    status: 301,
    createdAt: "2026-10-31T00:00:00.000Z",
  }));
}

/**
 * Save a 301 redirect record.
 * Refuses self-referential / identity redirects (source === target).
 */
export async function saveRedirect(redirect: RedirectRecord): Promise<void> {
  const from = normalizePath(redirect.from);
  const to = normalizePath(redirect.to);

  // Programmatic refusal of identity redirects
  if (from === to) {
    console.warn(`[Redirect Skipped] Identity redirect ignored: ${from} -> ${to}`);
    return;
  }

  const record: RedirectRecord = {
    from,
    to,
    status: redirect.status || 301,
    createdAt: redirect.createdAt || new Date().toISOString(),
  };

  await putDbItem("REDIRECT", from, record);
}

/**
 * Delete a redirect record by source path.
 */
export async function deleteRedirect(rawFrom: string): Promise<void> {
  const normalized = normalizePath(rawFrom);
  await deleteDbItem("REDIRECT", normalized);
}

/**
 * Retrieve the current navigation record.
 */
function normalizeNavigationRecord(nav: NavigationRecord): NavigationRecord {
  if (!nav || !Array.isArray(nav.menus)) return nav;

  let pageMap: Map<string, any> | null = null;
  const getPageMap = () => {
    if (!pageMap) {
      pageMap = new Map();
      if (staticIaSeed && Array.isArray((staticIaSeed as any).pages)) {
        for (const p of (staticIaSeed as any).pages) {
          if (p.path) pageMap.set(p.path, p);
        }
      }
    }
    return pageMap;
  };

  return {
    ...nav,
    menus: nav.menus.map((menu) => {
      const bottomBarLinks = Array.isArray(menu.bottomBarLinks)
        ? menu.bottomBarLinks
            .map((link: any) => {
              if (typeof link === "string") {
                const p = getPageMap().get(link);
                return {
                  label: p ? p.menuLabel || p.h1 : link.split("/").pop()?.replace(/-/g, " ") || link,
                  path: link,
                };
              }
              if (link && typeof link === "object") {
                const path = link.path || "";
                const p = path ? getPageMap().get(path) : null;
                return {
                  label: link.label || (p ? p.menuLabel || p.h1 : path.split("/").pop()?.replace(/-/g, " ") || "Link"),
                  path,
                };
              }
              return null;
            })
            .filter((l): l is { label: string; path: string } => Boolean(l && l.path))
        : [];

      const groups = Array.isArray(menu.groups)
        ? menu.groups.map((group) => ({
            ...group,
            items: Array.isArray(group.items)
              ? group.items.map((it: any) => {
                  if (it && typeof it === "object" && !("dynamic" in it)) {
                    const path = it.path || "";
                    const p = path ? getPageMap().get(path) : null;
                    return {
                      pageId: it.pageId || p?.id || "",
                      label: it.label || (p ? p.menuLabel || p.h1 : path.split("/").pop()?.replace(/-/g, " ") || "Page"),
                      path,
                    };
                  }
                  return it;
                })
              : [],
          }))
        : [];

      return {
        ...menu,
        bottomBarLinks,
        groups,
      };
    }),
  };
}

export async function getNavigation(): Promise<NavigationRecord | null> {
  const custom = await getDbItem<NavigationRecord>("SITE#config", "NAVIGATION");
  if (custom && Array.isArray(custom.menus) && custom.menus.length > 0) {
    return normalizeNavigationRecord(custom);
  }
  if (staticIaSeed && (staticIaSeed as any).navigation && Array.isArray((staticIaSeed as any).navigation.menus)) {
    return normalizeNavigationRecord((staticIaSeed as any).navigation as NavigationRecord);
  }
  return null;
}

/**
 * Retrieve the previous navigation record backup.
 */
export async function getPreviousNavigation(): Promise<NavigationRecord | null> {
  const prev = await getDbItem<NavigationRecord>("SITE#config", "NAVIGATION#previous");
  return prev ? normalizeNavigationRecord(prev) : null;
}

/**
 * Save the navigation record.
 */
export async function saveNavigation(nav: NavigationRecord): Promise<void> {
  nav.updatedAt = new Date().toISOString();
  await putDbItem("SITE#config", "NAVIGATION", nav);
}

/**
 * Save the navigation record with an automatic backup of the previous version.
 * Stores previous version at SITE#config:NAVIGATION#previous.
 * Stamps updatedBy and updatedAt on the new record.
 */
export async function saveNavigationWithBackup(
  nav: NavigationRecord,
  updatedBy?: string
): Promise<void> {
  const current = await getNavigation();
  if (current) {
    await putDbItem("SITE#config", "NAVIGATION#previous", current);
  }
  nav.updatedAt = new Date().toISOString();
  if (updatedBy) {
    nav.updatedBy = updatedBy;
  }
  await putDbItem("SITE#config", "NAVIGATION", nav);
}

/**
 * Restore the previous navigation record backup.
 * Swaps previous to current and current to previous.
 * Stamps updatedBy and updatedAt.
 */
export async function restorePreviousNavigation(
  restoredBy?: string
): Promise<NavigationRecord | null> {
  const previous = await getPreviousNavigation();
  if (!previous) {
    throw new Error("No previous navigation version found to restore.");
  }
  const current = await getNavigation();
  if (current) {
    await putDbItem("SITE#config", "NAVIGATION#previous", current);
  }
  previous.updatedAt = new Date().toISOString();
  if (restoredBy) {
    previous.updatedBy = restoredBy;
  }
  await putDbItem("SITE#config", "NAVIGATION", previous);
  return previous;
}

/**
 * Universal export of all records across all partition keys (PAGE, REDIRECT, SITE#config, PAGE#home, USER).
 * Used for full backups on local and DynamoDB stores.
 */
export async function exportAllDbRecords(): Promise<Record<string, any>> {
  if (process.env.CONTENT_SOURCE === "dynamodb") {
    if (!ddbDocClient) {
      throw new Error("[Backup Abort] CONTENT_SOURCE=dynamodb but DynamoDB DocumentClient is not initialized.");
    }
    const map: Record<string, any> = {};
    let lastEvaluatedKey: Record<string, any> | undefined = undefined;
    try {
      do {
        const res: any = await ddbDocClient.send(
          new ScanCommand({
            TableName: TABLE_NAME,
            ExclusiveStartKey: lastEvaluatedKey,
          })
        );
        if (res.Items) {
          for (const item of res.Items) {
            const key = `${item.pk}:${item.sk}`;
            map[key] = item.data ?? item;
          }
        }
        lastEvaluatedKey = res.LastEvaluatedKey;
      } while (lastEvaluatedKey);
      return map;
    } catch (err: any) {
      throw new Error(`[Backup Abort] Failed to scan DynamoDB table "${TABLE_NAME}" during backup: ${err?.message || err}`);
    }
  }

  const store = ensureLocalStore();
  return JSON.parse(JSON.stringify(store));
}


