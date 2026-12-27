"use strict";
// Inspect the exact Git index. Never print the detected secret or its line.
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const git = (args, input) => execFileSync("git", args, {
  cwd:root, input, maxBuffer:32 * 1024 * 1024, windowsHide:true
});

const approved = new Map([
  ["bootstrap/eva-1.0-windows-x64.exe", "0e6e985761e63465feafdf31b05064e825ed2d836447d83af8c6746a788e19b2"],
  ["examples/viewer/assets/EvaView.ico", "cdc6a74c5ddeee9dac56b8427cc8c9b5289a95266de4644a7160875103c8a511"]
]);
const forbiddenPath = /(?:^|\/)(?:\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.netrc|_netrc|\.codex|\.idea|\.vscode|\.vs|\.DS_Store|Thumbs\.db|desktop\.ini|local\.properties|\.gradle|\.cxx|node_modules|__pycache__|id_(?:rsa|ecdsa|ed25519)|secrets?|credentials?(?:\..*)?|auth\.json|bin|out|archive|dist|build|target)(?:\/|$)|\.(?:tar|7z|zip|gz|exe|wasm|so|apk|aab|apks|idsig|keystore|dll|elf|pdb|obj|dmp|bmp|png|har|log|db|sqlite3?|pcap|local|key|pem|p12|pfx|jks|kdbx|ovpn)$/i;
const checks = [
  ["study response", /"ticket"\s*:\s*"[a-f0-9]{64}-[1-5]-[1-4]"/i],
  ["private study output", /"schema"\s*:\s*"evascript\.study(?:-key)?\/v1"/i],
  ["private key", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i],
  ["service token", /\b(?:gh[pousr]_[0-9a-zA-Z]{30,}|github_pat_[0-9a-zA-Z_]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[0-9A-Za-z_-]{24,}|xox[baprs]-[0-9A-Za-z-]{20,})/],
  ["embedded URL credentials", /https?:\/\/[^/\s:@]+:[^/\s@]+@/i],
  ["authorization value", /\b(?:basic|bearer)[ \t]+[a-zA-Z0-9_.+/=-]{18,}/i],
  ["literal secret", /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passphrase|private[_-]?key)\s*["']?\s*[:=]\s*["'][^"'\r\n]{8,}["']/i],
  ["profile path", /(?:\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]+|\/(?:home|Users|Volumes)\/[^\s/]+\/|file:\/\/\/[A-Za-z]:\/)/i],
  ["email address", /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i],
  ["private network address", /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ["invisible direction control", /[\u202A-\u202E\u2066-\u2069]/]
];

const entries = git(["ls-files","--stage","-z"]).toString("utf8").split("\0").filter(Boolean)
  .map(line => {
    const m = /^100(?:644|755) ([a-f0-9]{40,64}) 0\t([^\r\n\t]+)$/.exec(line);
    if (!m) throw Error("Only ordinary, resolved files are accepted");
    return {hash:m[1], name:m[2]};
  });
if (!entries.length) throw Error("Empty index");
const blobs = git(["cat-file","--batch"], entries.map(e => e.hash+"\n").join(""));
const decoder = new TextDecoder("utf-8", {fatal:true});
let offset=0, failed=0;
for (const {name, hash} of entries) {
  const boundary=blobs.indexOf(10,offset);
  const [id,type,size]=blobs.subarray(offset,boundary).toString("ascii").split(" ");
  if (id!==hash || type!=="blob" || !/^\d+$/.test(size)) throw Error("Unexpected Git object");
  const data=blobs.subarray(boundary+1,boundary+1+Number(size));
  offset=boundary+2+Number(size);
  const report = (reason, hide=false) => {
    failed++;
    console.error((hide ? "Tracked filename" : name)+": "+reason);
  };
  if (checks.some(([,pattern]) => pattern.test(name))) { report("sensitive filename",true); continue; }
  if (approved.has(name)) {
    if (createHash("sha256").update(data).digest("hex")!==approved.get(name)) report("unreviewed binary change");
    approved.delete(name);
    continue;
  }
  if (forbiddenPath.test(name)) { report("local path or build output",true); continue; }
  if (/\.(?:db|sqlite3?)-(?:journal|wal|shm|mj[^/]*)$/i.test(name) ||
      /(?:^|\/)observer\/P[1-5]-T[1-4]-(?:start|decision)\.json$/i.test(name)) {
    report("database sidecar or study record",true); continue;
  }
  if (data.length>1024*1024 || data.includes(0)) { report("unexpected large or binary file"); continue; }
  let text;
  try { text=decoder.decode(data); } catch { report("expected UTF-8 text"); continue; }
  for (const [label,pattern] of checks) if (pattern.test(text)) report(label);
}
if (approved.size) throw Error("A required bootstrap or icon file is missing");
if (failed) throw Error(failed+" finding(s). Review the index locally before publishing.");
console.log("Checked "+entries.length+" tracked files, including two pinned binary inputs.");
