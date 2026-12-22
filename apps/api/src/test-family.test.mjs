import assert from "node:assert/strict";
import { mock, test } from "node:test";
import initSqlJs from "sql.js";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.QLEDA_DISABLE_LISTEN="true";
const SQL=await initSqlJs();
const db=new SQL.Database();
db.run(`
CREATE TABLE personal_tasks (id TEXT PRIMARY KEY,ownerId,title,category,isPriority);
CREATE TABLE personal_test_subtasks (id TEXT PRIMARY KEY,ownerId,testTaskId);
INSERT INTO personal_tasks VALUES ('exam','bill','Quiz','test',0),('subtask-calendar-a','bill','A','homework',0),
 ('subtask-calendar-b','lan','B','homework',0),('unrelated','bill','C','homework',0);
INSERT INTO personal_test_subtasks VALUES ('a','bill','exam'),('b','lan','exam'),('c','bill','exam'),('old','bill','missing');
`);
const get=async (sql,params)=>{
  const q=db.prepare(sql);
  try{q.bind(params);return q.step()?q.getAsObject():undefined;}finally{q.free();}
};
let fail=false;
async function runTransaction(steps){
  db.run("BEGIN");
  try{
    for(const step of steps){
      if(fail && step.sql.startsWith("DELETE FROM personal_test_subtasks"))throw Error("synthetic interruption");
      db.run(step.sql,step.params);
    }
    db.run("COMMIT");
  }catch(e){db.run("ROLLBACK");throw e;}
}
const unexpected=()=>{throw Error("Unexpected external operation");};
mock.module(new URL("../dist/db.js",import.meta.url).href,{namedExports:{
  get,runTransaction,all:unexpected,run:unexpected,createId:unexpected,databaseType:()=>"sqlite"
}});
const {app}=await import("../dist/server.js");
const remove=app.router.stack.find(l=>l.route?.path==="/api/personal-tasks/:taskId" && l.route.methods.delete).route.stack[0].handle;
const ids=t=>db.exec("SELECT id FROM "+t+" ORDER BY id")[0].values.flat();
test("only an explicit owner deletion removes the family; partial failure rolls back all rows",async t=>{
  t.after(()=>db.close());
  const response={status(n){this.code=n;return this;},send(){},json(){}};
  const invoke=owner=>remove({params:{taskId:"exam"},query:{owner}},response,error=>{throw error;});
  await invoke("lan");
  assert.equal(response.code,404);
  fail=true;
  await assert.rejects(invoke("bill"),/synthetic interruption/);
  assert.deepEqual(ids("personal_tasks"),["exam","subtask-calendar-a","subtask-calendar-b","unrelated"]);
  assert.deepEqual(ids("personal_test_subtasks"),["a","b","c","old"]);
  fail=false;
  await invoke("bill");
  assert.equal(response.code,204);
  assert.deepEqual(ids("personal_tasks"),["subtask-calendar-b","unrelated"]);
  assert.deepEqual(ids("personal_test_subtasks"),["b","old"]);
});
