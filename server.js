"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const root = __dirname;
const staticRoot = path.join(root, "dist");
const dataDirectory = path.join(root, "data");
const storageFile = path.join(dataDirectory, "cards.json");
const sharesDirectory = path.join(dataDirectory, "shares");
const maxBodyBytes = 128 * 1024 * 1024;
let projectWriteQueue = Promise.resolve();
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon"
};

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(value));
}

async function readProjects() {
  try {
    const contents = await fs.readFile(storageFile, "utf8");
    let data;
    try {
      data = JSON.parse(contents);
    } catch (error) {
      console.error("Saved cards JSON is invalid; starting with an empty project list.", error);
      return [];
    }
    return Array.isArray(data.projects) ? data.projects : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

async function saveProjects(request, response) {
  let data;
  try {
    data = JSON.parse(await readRequestBody(request));
  } catch (error) {
    sendJson(response, error.status || 400, { error: error.status ? error.message : "Request must contain valid JSON." });
    return;
  }
  if (!data || !Array.isArray(data.projects) || data.projects.length > 1000) {
    sendJson(response, 400, { error: "Expected a projects array with at most 1000 cards." });
    return;
  }
  if (data.projects.some((project) => !project || typeof project.id !== "string" || typeof project.name !== "string")) {
    sendJson(response, 400, { error: "Each card must have a string id and name." });
    return;
  }
  const write = projectWriteQueue.then(async () => {
    await fs.mkdir(dataDirectory, { recursive: true });
    const temporaryFile = storageFile + "." + require("node:crypto").randomUUID() + ".tmp";
    await fs.writeFile(temporaryFile, JSON.stringify({ projects: data.projects }), "utf8");
    await fs.rename(temporaryFile, storageFile);
  });
  projectWriteQueue = write.catch(() => {});
  await write;
  sendJson(response, 200, { saved: data.projects.length });
}

async function createShare(request, response) {
  let data;
  try {
    data = JSON.parse(await readRequestBody(request));
  } catch (error) {
    sendJson(response, error.status || 400, { error: error.status ? error.message : "Request must contain valid JSON." });
    return;
  }
  const project = data && data.project;
  if (!project || typeof project.id !== "string" || typeof project.name !== "string") {
    sendJson(response, 400, { error: "Expected a card project with a string id and name." });
    return;
  }
  const id = require("node:crypto").randomBytes(12).toString("hex");
  await fs.mkdir(sharesDirectory, { recursive: true });
  const shareFile = path.join(sharesDirectory, id + ".json");
  const temporaryFile = shareFile + "." + process.pid + ".tmp";
  await fs.writeFile(temporaryFile, JSON.stringify({ project }), "utf8");
  await fs.rename(temporaryFile, shareFile);
  sendJson(response, 201, { id });
}

async function readShare(response, id) {
  if (!/^[a-f0-9]{24}$/i.test(id)) {
    sendJson(response, 404, { error: "Shared card not found." });
    return;
  }
  try {
    const data = JSON.parse(await fs.readFile(path.join(sharesDirectory, id + ".json"), "utf8"));
    sendJson(response, 200, data);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendJson(response, 404, { error: "Shared card not found." });
      return;
    }
    throw error;
  }
}

async function serveStatic(request, response, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400);
    response.end("Bad request");
    return;
  }
  if (decodedPath === "/") decodedPath = "/index.html";
  const filePath = path.resolve(staticRoot, "." + decodedPath);
  if (!filePath.startsWith(staticRoot + path.sep)) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  try {
    const contents = await fs.readFile(filePath);
    const cacheControl = decodedPath.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : decodedPath === "/sw.js"
        ? "no-cache"
        : "no-cache";
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheControl
    });
    if (request.method === "HEAD") response.end();
    else response.end(contents);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500);
    response.end(error.code === "ENOENT" ? "Not found" : "Unable to read file");
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const shareMatch = url.pathname.match(/^\/api\/shares\/([a-f0-9]+)$/i);
  if (url.pathname === "/api/shares" && request.method === "POST") {
    try {
      await createShare(request, response);
    } catch (error) {
      console.error("Could not create shared card.", error);
      if (!response.headersSent) sendJson(response, 500, { error: "Could not create shared card." });
    }
    return;
  }
  if (shareMatch && request.method === "GET") {
    try {
      await readShare(response, shareMatch[1]);
    } catch (error) {
      console.error("Could not read shared card.", error);
      if (!response.headersSent) sendJson(response, 500, { error: "Could not read shared card." });
    }
    return;
  }
  if (url.pathname === "/api/shares" || shareMatch) {
    response.writeHead(405, { Allow: url.pathname === "/api/shares" ? "POST" : "GET" });
    response.end("Method not allowed");
    return;
  }
  if (url.pathname === "/api/cards") {
    if (request.method === "GET") {
      try {
        sendJson(response, 200, { projects: await readProjects() });
      } catch (error) {
        console.error("Could not read saved cards.", error);
        sendJson(response, 500, { error: "Could not read saved cards." });
      }
      return;
    }
    if (request.method === "PUT") {
      try {
        await saveProjects(request, response);
      } catch (error) {
        console.error("Could not save cards.", error);
        if (!response.headersSent) sendJson(response, 500, { error: "Could not save cards." });
      }
      return;
    }
    response.writeHead(405, { Allow: "GET, PUT" });
    response.end("Method not allowed");
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end("Method not allowed");
    return;
  }
  await serveStatic(request, response, url.pathname);
});

const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || "0.0.0.0";
server.listen(port, host, () => {
  console.log("Fold Studio is running on port " + port + " (host: " + host + ").");
});
