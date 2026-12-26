import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const { UPDATE_OWNER, UPDATE_REPO, UPDATE_FEED_URL } = require(
  path.join(root, "electron", "updateFeed.js")
);

const releaseDir = path.join(root, "release");
const latestPath = path.join(releaseDir, "latest.yml");
if (!fs.existsSync(latestPath)) {
  console.error("Missing release/latest.yml. Build the setup file first.");
  process.exit(1);
}

const latest = fs.readFileSync(latestPath, "utf8");
const version = /^version:\s*(.+)$/m.exec(latest)?.[1]?.trim();
const setupName = /^path:\s*(.+)$/m.exec(latest)?.[1]?.trim();
if (!version || !setupName) {
  console.error("latest.yml is missing the version or setup file name.");
  process.exit(1);
}

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) {
  console.error("Set GH_TOKEN or GITHUB_TOKEN, then publish the GitHub release.");
  process.exit(1);
}

const files = ["latest.yml", setupName, `${setupName}.blockmap`];
const tag = `v${version}`;
const api = `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}`;

async function github(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  return { response, data };
}

let release = (await github(`${api}/releases/tags/${tag}`)).data;
if (!release?.id) {
  const created = await github(`${api}/releases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: tag,
      name: `Sama Mandi POS ${version}`,
      body: "Desktop update for Sama Mandi POS.",
      draft: false,
      prerelease: false,
    }),
  });
  if (!created.response.ok) {
    console.error(created.data?.message || "Could not create the GitHub release");
    process.exit(1);
  }
  release = created.data;
}

for (const fileName of files) {
  const filePath = path.join(releaseDir, fileName);
  if (!fs.existsSync(filePath)) {
    console.error(`Missing ${fileName}`);
    process.exit(1);
  }
  const existing = (release.assets || []).find((asset) => asset.name === fileName);
  if (existing) {
    const removed = await github(`${api}/releases/assets/${existing.id}`, { method: "DELETE" });
    if (!removed.response.ok) {
      console.error(`Could not replace ${fileName}`);
      process.exit(1);
    }
  }
  const body = fs.readFileSync(filePath);
  const uploaded = await github(
    `https://uploads.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/${release.id}/assets?name=${encodeURIComponent(fileName)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(body.length),
      },
      body,
    }
  );
  if (!uploaded.response.ok) {
    console.error(uploaded.data?.message || `Could not upload ${fileName}`);
    process.exit(1);
  }
  console.log(`Uploaded ${fileName}`);
}

console.log(`Update feed: ${UPDATE_FEED_URL}`);
