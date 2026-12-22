import assert from "node:assert/strict";
import { mock, test } from "node:test";
import initSqlJs from "sql.js";
import { gzipSync } from "node:zlib";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.QLEDA_DISABLE_LISTEN="true";
const SQL=await initSqlJs();
const db=new SQL.Database();
db.run(`
CREATE TABLE personal_tasks (id TEXT PRIMARY KEY,ownerId,title,description,date,priority,category,isPriority,completed,createdAt,updatedAt);
CREATE TABLE personal_test_subtasks (id TEXT PRIMARY KEY,ownerId,testTaskId,title,completed,createdAt,updatedAt);
CREATE INDEX idx_subtasks ON personal_test_subtasks(ownerId,testTaskId);
`);
const parentIds=[];
for(let i=1;i<=40;i++){
  const id="test-"+i;
  const month=9+Math.floor((i-1)/10);
  const date="2026-"+String(month).padStart(2,"0")+"-"+String(1+(i-1)%10).padStart(2,"0");
  db.run("INSERT INTO personal_tasks VALUES (?, 'bill', ?, 'Review notes', ?, 'medium', 'test', 0, 0, ?, ?)",[id,"Quiz "+i,date,date,date]);
  if(month!==12)continue;
  parentIds.push(id);
  for(let j=0;j<5;j++){
    const child=id+"-"+j;
    db.run("INSERT INTO personal_test_subtasks VALUES (?, 'bill', ?, ?, ?, ?, ?)",[child,id,child,j%2,date+"-"+j,date]);
    if(j!==3)db.run("INSERT INTO personal_tasks VALUES (?, ?, ?, '', ?, 'medium', 'homework', 0, 0, ?, ?)",
      ["subtask-calendar-"+child,j===4?"lan":"bill",child,date,date,date]);
  }
}
let statements=0;
async function all(sql,params){
  assert.match(sql,/^\s*SELECT/i);
  statements++;
  const q=db.prepare(sql);
  try{
    q.bind(params);
    const rows=[];
    while(q.step())rows.push(q.getAsObject());
    return rows;
  }finally{q.free();}
}
function forbidden(){throw Error("No writes in benchmark");}
mock.module(new URL("../dist/db.js",import.meta.url).href,{namedExports:{
  all,get:async(sql,params)=>(await all(sql,params))[0],createId:forbidden,run:forbidden,runTransaction:forbidden,databaseType:()=>"sqlite"
}});
const {app}=await import("../dist/server.js");
async function read(path,query){
  const route=app.router.stack.find(l=>l.route?.path===path && l.route.methods.get);
  let result;
  await route.route.stack[0].handle({query},{json:x=>{result=x;}},e=>{throw e;});
  assert.ok(result);
  return result;
}

const range={scope:"calendar",startDate:"2026-12-20",endDate:"2027-01-09",owner:"bill"};
for(const [id,owner,date,priority] of [
    ["first","bill",range.startDate,0],["last","bill",range.endDate,0],["past","bill","2026-12-19",0],
    ["future","bill","2027-01-10",0],["todo","bill","",1],["other","lan",range.startDate,0],
    ["in-range","bill",range.startDate,1],["private","lan","",1]
  ]) db.run("INSERT INTO personal_tasks VALUES (?,?,?,'',?,'medium','homework',?,0,?,?)",[id,owner,id,date,priority,date,date]);
test("workspace read matches two legacy queries across years, including undated priority tasks",async()=>{
  const url="/api/personal-tasks";
  const legacy=async()=>({
    calendar:await read(url,range),priority:await read(url,{scope:"priority",owner:"bill"})
  });
  const expected=await legacy();
  assert.deepEqual(expected.calendar.map(t=>t.id),["first","last"]);
  assert.deepEqual(expected.priority.map(t=>t.id),["todo","in-range"]);
  const counts=[];
  for(const load of [legacy,()=>read(url,{...range,includePriority:"1"})]){
    statements=0;
    for(let i=0;i<10;i++)assert.deepEqual(await load(),expected);
    counts.push(statements);
  }
  console.log({tenWorkspaceReads:counts});
  assert.deepEqual(counts,[20,10]);
  for(const params of [{month:"2027-01"},{...range,endDate:"2027-02-28"},{scope:"priority"}])
    await assert.rejects(read(url,{...params,includePriority:"1"}), /./);
});

test("warm loopback HTTP comparison: parallel calendar and priority vs workspace",async t=>{
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise((resolve,reject)=>server.once("listening",resolve).once("error",reject));
  const url="http://127.0.0.1:"+server.address().port+"/api/personal-tasks?owner=bill&scope=";
  const range="calendar&startDate=2026-12-01&endDate=2026-12-21";
  const metrics=[0,1].map(()=>({calls:0,bytes:0,sql:0,ms:[]}));
  async function run(merged) {
    const stats=metrics[Number(merged)];
    async function get(query) {
      const res=await fetch(url+query,{headers:{"Accept-Encoding":"gzip"}});
      assert.equal(res.status,200);
      stats.calls++;
      const size=Number(res.headers.get("content-length"));
      assert.ok(size>0);
      stats.bytes+=size;
      return res.json();
    }
    statements=0;
    const start=performance.now();
    const result=merged?await get(range+"&includePriority=1"):
      await Promise.all([get(range),get("priority")]).then(([calendar,priority])=>({calendar,priority}));
    stats.ms.push(performance.now()-start);
    stats.sql+=statements;
    return result;
  }
  assert.deepEqual(await run(false),await run(true));
  for(const stat of metrics) Object.assign(stat,{calls:0,bytes:0,sql:0,ms:[]});
  for(let i=0;i<10;i++)assert.deepEqual(await run(i%2===0),await run(i%2!==0));
  assert.deepEqual(metrics.map(m=>[m.calls,m.sql]),[[20,20],[10,10]]);
  console.log(JSON.stringify(metrics.map(({ms,...m})=>{
    ms.sort((a,b)=>a-b);
    return {...m,medianMs:(ms[4]+ms[5])/2,maxMs:ms[9]};
  })));
});

test("same ten visible tests and fifty subtasks with missing dates and an unrelated calendar",async t=>{
  t.after(()=>db.close());
  const endpoint="/api/personal-test-tasks";
  const previous=await read(endpoint,{months:"2026-09,2026-10,2026-11,2026-12",owner:"bill"});
  const upcoming=await read(endpoint,{fromDate:"2026-12-01",owner:"bill"});
  assert.deepEqual(upcoming,previous.filter(row=>row.date>="2026-12-01"));
  assert.equal(upcoming.length,10);
  const counts=[];
  let children;
  for(let i=0;i<10;i++){
    statements=0;
    children=await read("/api/personal-test-subtasks",{testTaskIds:parentIds.join(","),owner:"bill"});
    counts.push(statements);
    for(const id of parentIds){
      assert.deepEqual(children[id].map(c=>c.id),[0,2,4,1,3].map(j=>id+"-"+j));
      const date=upcoming.find(row=>row.id===id).date;
      assert.deepEqual(children[id].map(c=>c.date),[date,date,null,date,null]);
      assert.equal(children[id].some(c=>"ownerId" in c),false);
    }
  }
  const bytes=v=>Buffer.byteLength(JSON.stringify(v));
  const gzip=v=>gzipSync(JSON.stringify(v)).length;
  console.log(JSON.stringify({tenChildReads:counts.reduce((a,b)=>a+b),oldParents:bytes(previous),newParents:bytes(upcoming),
    oldParentsGzip:gzip(previous),newParentsGzip:gzip(upcoming),children:bytes(children),childrenGzip:gzip(children)}));
  assert.ok(counts.every(n=>n===2));
  statements=0;
  const single=await read("/api/personal-test-subtasks",{testTaskId:parentIds[0],owner:"bill"});
  assert.deepEqual(single,children[parentIds[0]]);
  assert.equal(statements,2);
});
