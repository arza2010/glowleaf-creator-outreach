// Serves .demo/video on http://127.0.0.1:5050 (a secure origin, so the browser lets the page use your microphone)
// and opens the teleprompter. Supports Range requests so the video can play and seek.
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const dir = path.resolve(__dirname, "../../.demo/video");
const PORT = 5050;
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".mp4": "video/mp4", ".json": "application/json", ".wav": "audio/wav" };

http
  .createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? "/").split("?")[0]).replace(/^\/+/, "") || "record.html";
    const file = path.join(dir, path.basename(name));
    if (!fs.existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    const size = fs.statSync(file).size;
    const type = types[path.extname(file)] ?? "application/octet-stream";
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
      fs.createReadStream(file).pipe(res);
    }
  })
  .listen(PORT, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${PORT}/record.html`;
    console.log(`Teleprompter: ${url}\nPress Ctrl+C here when you are finished recording.`);
    if (process.platform === "darwin") execFile("open", [url]);
  });
