import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const executable = resolve(root, "cast-bridge", "native-host", "bin", "CineShieldNativeHost.exe");
const host = spawn(executable, [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const request = Buffer.from(JSON.stringify({ command: "ensure" }));
const header = Buffer.alloc(4);
header.writeUInt32LE(request.length);
host.stdin.write(Buffer.concat([header, request]));

const chunks = [];
for await (const chunk of host.stdout) {
  chunks.push(chunk);
  const data = Buffer.concat(chunks);
  if (data.length < 4) continue;
  const length = data.readUInt32LE(0);
  if (data.length < length + 4) continue;
  const response = JSON.parse(data.subarray(4, length + 4).toString("utf8"));
  if (!response.ok) throw new Error(response.error || "El host nativo no inició el puente");
  console.log(JSON.stringify(response));
  host.stdin.end();
  break;
}
