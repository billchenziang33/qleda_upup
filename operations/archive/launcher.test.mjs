import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Windows backup launcher logs and propagates success and failure", {skip:process.platform !== "win32"}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),"qleda launcher "));
  const runtime=join(dir,"qleda_archive_signed_20261222");
  const archive=join(dir,"qleda_task_archive_auto");
  await mkdir(runtime);
  await copyFile(new URL("./run-backup-only.cmd",import.meta.url),join(dir,"run.cmd"));
  // No key, network or production script in the fixture.
  await writeFile(join(runtime,"windows.mjs"),[
    'import assert from "node:assert/strict";',
    'import {realpathSync} from "node:fs";',
    'assert.deepEqual(process.argv.slice(2,3),["--backup-only"]);',
    'assert.equal(process.argv.length,4);',
    'assert.equal(realpathSync.native(process.argv[3]),realpathSync.native(process.env.EXPECT_ROOT));',
    'console.log("read-only fixture");',
    'process.exitCode=Number(process.env.FIXTURE_EXIT);'
  ].join("\n"));
  for (const code of [0,1]) {
    const run=spawnSync(process.env.ComSpec,["/d","/c","run.cmd"],{
      cwd:dir, windowsHide:true, encoding:"utf8", timeout:15000,
      env:{...process.env,EXPECT_ROOT:archive,FIXTURE_EXIT:String(code)}
    });
    const log=await readFile(join(archive,"logs","qleda_archive_old_tasks.log"),"utf8");
    assert.equal(run.status,code,log.slice(-1300));
    assert.deepEqual(log.trim().split(/\r?\n/).slice(-2),["read-only fixture","ExitCode="+code]);
  }
});
