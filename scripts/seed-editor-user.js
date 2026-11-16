const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");

// Load environment from .env.local if present
const envLocalPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath)) {
  const envContent = fs.readFileSync(envLocalPath, "utf8");
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const EDITOR_EMAIL = "editor.beetrix360@beesocialpk.com";
const EDITOR_ID = "usr_editor_beetrix360";

async function main() {
  const password = (process.argv[2] || process.env.EDITOR_USER_PASSWORD || "Editor@360!").trim();
  if (!password) {
    console.error("Error: password cannot be empty.");
    process.exit(1);
  }

  const dataDir = path.join(process.cwd(), ".data");
  const storePath = path.join(dataDir, "content-store.json");

  let store = {};
  if (fs.existsSync(storePath)) {
    try {
      store = JSON.parse(fs.readFileSync(storePath, "utf8"));
    } catch (err) {
      console.error("Error: could not parse .data/content-store.json:", err.message);
      process.exit(1);
    }
  }

  const userKeys = Object.keys(store).filter((k) => k.startsWith("USER:"));
  const existing = userKeys.find(
    (k) => store[k]?.email?.toLowerCase() === EDITOR_EMAIL
  );

  if (existing) {
    console.log(`\nEditor user already exists: ${existing} (${store[existing].email})`);
    console.log("Nothing to do. Use scripts/reset-admin-password.js to change its password.\n");
    return;
  }

  const hasAdmin = userKeys.some((k) => store[k]?.role === "admin");
  if (!hasAdmin) {
    console.log(
      "\n[Warning] No admin user exists yet. The initial-admin seed only runs while the store is empty,\n" +
        "so create the admin first (set INITIAL_ADMIN_PASSWORD and log in / open Admin > Users),\n" +
        "or run: node scripts/reset-admin-password.js <adminEmail> <password>\n"
    );
  }

  const salt = await bcrypt.genSalt(10);
  const hash = await bcrypt.hash(password, salt);
  const editor = {
    id: EDITOR_ID,
    email: EDITOR_EMAIL,
    name: "Editor",
    role: "editor",
    passwordHash: hash,
    createdAt: new Date().toISOString(),
  };

  store[`USER:${EDITOR_ID}`] = editor;
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
  console.log(`[Local Store] Created Editor user in .data/content-store.json (key: USER:${EDITOR_ID})`);

  // Also write to DynamoDB if AWS environment is configured
  if (process.env.CONTENT_SOURCE === "dynamodb" || process.env.DYNAMODB_CONTENT_TABLE) {
    try {
      const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
      const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
      const tableName = process.env.DYNAMODB_CONTENT_TABLE || "Beetrix_Content";
      const region = process.env.DDB_REGION || process.env.AWS_REGION || "us-east-1";

      const ddbClient = new DynamoDBClient({ region });
      const docClient = DynamoDBDocumentClient.from(ddbClient);

      await docClient.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            pk: "USER",
            sk: EDITOR_ID,
            data: editor,
            updatedAt: new Date().toISOString(),
          },
        })
      );
      console.log(`[DynamoDB] Created Editor user in table "${tableName}"!`);
    } catch (err) {
      console.warn(
        "[DynamoDB] Note: Could not write directly (AWS credentials not active in local terminal):",
        err.message
      );
      console.log(
        "[DynamoDB] The app will auto-seed this user on its next login/users-page load instead."
      );
    }
  }

  console.log("\n=== Success ===");
  console.log(`Name:     Editor`);
  console.log(`Email:    ${EDITOR_EMAIL}`);
  console.log(`Role:     editor (can add/change media, cannot delete anything)`);
  console.log(`Password: ${password}`);
  console.log("\nYou can now log in at /admin/login\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
