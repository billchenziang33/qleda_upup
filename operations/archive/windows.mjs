import { generateKeyPairSync, createPrivateKey, createPublicKey } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { archiveBatch, createClient } from "./client.mjs";

function dpapi(bytes, protect) {
  if (process.platform !== "win32") throw Error("Windows user protection required");
  const ps = join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const action = protect ? "Protect" : "Unprotect";
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$plain=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$out=[Security.Cryptography.ProtectedData]::" + action + "($plain,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Write([Convert]::ToBase64String($out))"
  ].join("\n");
  const result = spawnSync(ps, ["-NoProfile","-NonInteractive","-Command",script], {
    input: bytes.toString("base64"), encoding:"utf8", timeout:20000, windowsHide:true
  });
  if (result.status !== 0 || !result.stdout) throw Error("Windows key protection failed");
  return Buffer.from(result.stdout, "base64");
}

export function checkDPAPI() {
  const sample = Buffer.from("archive-self-test");
  if (!dpapi(dpapi(sample,true),false).equals(sample)) throw Error("DPAPI round-trip failed");
}

async function run() {
  const [mode, root, ...extra] = process.argv.slice(2);
  if (mode === "--self-test") { checkDPAPI(); return; }
  const keyDir = join(process.env.LOCALAPPDATA,"QULEDA-Archive");
  const secretFile = join(keyDir,"archive-key.dpapi");
  const verifierFile = join(keyDir,"archive-verifier.pem");
  if (mode === "--init") {
    await mkdir(keyDir,{recursive:true});
    const pair = generateKeyPairSync("ed25519");
    const encoded = pair.privateKey.export({type:"pkcs8",format:"der"});
    const sealed = dpapi(encoded,true);
    if (!dpapi(sealed,false).equals(encoded)) throw Error("Key verification failed");
    await writeFile(secretFile,sealed,{flag:"wx",mode:0o600});
    await writeFile(verifierFile,pair.publicKey.export({type:"spki",format:"pem"}),{flag:"wx"});
    return;
  }
  const includeNextDay = extra.length === 1 && extra[0] === "--include-next-day";
  if (mode !== "--backup-only" || !root || (extra.length && !includeNextDay)) throw Error("Backup-only mode and directory required");
  const key = createPrivateKey({key:dpapi(await readFile(secretFile),false),format:"der",type:"pkcs8"});
  if (!createPublicKey(key).equals(createPublicKey(await readFile(verifierFile)))) throw Error("Verifier mismatch");
  const result = await archiveBatch({root:resolve(root),request:createClient(key),requireReadOnly:true,includeNextDay});
  console.log(JSON.stringify({time:new Date().toISOString(),mode,...result}));
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  run().catch(error=>{
    // Keep task content, account paths and key material out of the scheduler log.
    const message = /^Archive \w+ HTTP \d{3}$/.test(error.message) ? error.message : error.code || error.name;
    console.error(JSON.stringify({time:new Date().toISOString(),error:message,complete:false}));
    process.exitCode=1;
  });
}
