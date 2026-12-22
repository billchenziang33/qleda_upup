import test from "node:test";
import assert from "node:assert/strict";
import { digest } from "./client.mjs";
import { decodeRows, dependencyOrder, identifier, importSql, tableDDL, verifyReadback } from "./restore-check.mjs";

test("snapshot requires the right bytes, count, table fingerprint and column width",()=>{
  const raw=Buffer.from(JSON.stringify(["id",null,"notes\n中文",1]));
  const row={b:raw.toString("base64"),h:digest(raw)};
  const expected={n:1,sig:BigInt("0x"+row.h.slice(0,15)).toString(16).toUpperCase()};
  const records=decodeRows([row],expected,4);
  assert.deepEqual(records[0].values,JSON.parse(raw));
  assert.throws(()=>decodeRows([],expected,4),/count/);
  assert.throws(()=>decodeRows([{...row,b:"YQ=="}],expected,4),/digest/);
  assert.throws(()=>decodeRows([row],{...expected,sig:"0"},4),/fingerprint/);
  assert.throws(()=>decodeRows([row],expected,3),/row/);
  verifyReadback([{records}],row.h+"\n");
  assert.throws(()=>verifyReadback([{records}],row.h+"\n"+row.h),/differs/);
});

test("schema builder rejects unsupported metadata and encodes values as hex",()=>{
  const t={tn:"test",engine:"InnoDB",rowFormat:"Dynamic",collationName:"utf8mb4_general_ci",
    columns:[{fieldType:"text",name:"text",nullable:"YES",defaultValue:null}],
    indexes:[],foreignKeys:[],records:[{values:["\\x\n'; comment"]}]};
  assert.match(importSql([t]),/CONVERT\(X'[0-9a-f]+' USING utf8mb4\)/);
  assert.doesNotMatch(importSql([t]),/comment/);
  assert.throws(()=>identifier("not.valid"),/identifier/);
  assert.throws(()=>tableDDL({...t,columns:[{...t.columns[0],fieldType:"unsupported"}]}),/Unsupported/);
  const child={tn:"child",foreignKeys:[{parent:"test"}]};
  assert.deepEqual(dependencyOrder([child,t]),[t,child]);
  assert.throws(()=>dependencyOrder([child]),/Unresolved/);
});
