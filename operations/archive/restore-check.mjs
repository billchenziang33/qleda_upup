import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { digest } from "./client.mjs";

export function identifier(value) {
  if (typeof value !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) throw Error("Unsupported identifier");
  return "`" + value + "`";
}

export function decodeRows(rows, expected, width) {
  if (rows.length !== expected.n) throw Error("Row count mismatch");
  let aggregate = 0n;
  const result = rows.map(({b,h}) => {
    const bytes = Buffer.from(b,"base64");
    if (digest(bytes) !== h || bytes.toString("base64") !== b) throw Error("Row digest mismatch");
    aggregate ^= BigInt("0x"+h.slice(0,15));
    const values = JSON.parse(bytes.toString("utf8"));
    if (!Array.isArray(values) || values.length !== width ||
        values.some(v=>v!==null && typeof v!=="string" && !Number.isFinite(v))) throw Error("Unsupported row");
    return {values,h};
  });
  if (aggregate.toString(16).toUpperCase() !== expected.sig) throw Error("Table fingerprint mismatch");
  return result;
}

export async function readSnapshot(dir) {
  const integrity = {};
  async function json(file) {
    const bytes = await readFile(join(dir,file));
    integrity[file] = digest(bytes);
    return JSON.parse(bytes.toString("utf8"));
  }
  const info = await json("capture.json");
  const schema = await json("schema.json");
  const names = schema.tables.map(t=>t.tn);
  if (info.version!==1 || names.length!==15 || new Set(names).size!==names.length ||
      names.length!==info.tables.length || names.some(t=>!info.tables.some(s=>s.t===t))) throw Error("Incomplete schema");
  const tables = [];
  for (const table of schema.tables) {
    const {tn} = table;
    identifier(tn);
    const subset = key => schema[key].filter(c=>c.tn===tn);
    const columns = subset("columns");
    const records = decodeRows(await json(tn+".json"),info.tables.find(s=>s.t===tn),columns.length);
    tables.push({...table,columns,records,indexes:subset("indexes"),foreignKeys:subset("foreignKeys")});
  }
  const objects = await json("objects.json");
  const base = await realpath(join(dir,"objects"));
  const keys = new Set();
  let bytes = 0;
  for (const item of objects) {
    const {key,size,etag} = item;
    if (!key.startsWith("qleda/") || key.includes("\\") || key.includes(":") ||
        key.split("/").some(p=>!p||p==="."||p==="..") || keys.has(key.toLowerCase())) throw Error("Invalid object path");
    keys.add(key.toLowerCase());
    const file = await realpath(join(base,key.slice(6)));
    if (!file.startsWith(base+sep)) throw Error("Object outside snapshot");
    const data = await readFile(file);
    // Only the single-part MD5 ETags used in this capture are supported.
    if (data.length!==size || createHash("md5").update(data).digest("hex")!==etag) throw Error("Object mismatch");
    integrity[key] = digest(data);
    bytes += data.length;
  }
  return {tables,integrity,counts:{tables:tables.length,rows:tables.reduce((n,t)=>n+t.records.length,0),objects:keys.size,bytes}};
}

export function dependencyOrder(tables) {
  const placed = new Set();
  const order = [];
  while (order.length < tables.length) {
    const table = tables.find(t=>!placed.has(t.tn) && t.foreignKeys.every(f=>placed.has(f.parent)));
    if (!table) throw Error("Unresolved table dependency");
    placed.add(table.tn);
    order.push(table);
  }
  return order;
}

// Build only the types present in QLEDA. Never execute SQL text from the archive.
export function tableDDL(table) {
  const q = identifier;
  if (table.engine!=="InnoDB" || table.optionsText || table.rowFormat!=="Dynamic") throw Error("Unsupported table");
  const specs = table.columns.map(c=>{
    if (c.extra || !/^(varchar\([1-9][0-9]*\)|longtext|text|tinyint|int|bigint|double)$/.test(c.fieldType)) throw Error("Unsupported field");
    const charset = c.charsetName ? " CHARACTER SET "+q(c.charsetName)+" COLLATE "+q(c.collationName) : "";
    if (c.defaultValue!==null && !/^(0|1|pending)$/.test(c.defaultValue)) throw Error("Unsupported default");
    const defaultSql = c.defaultValue===null ? "" : " DEFAULT '"+c.defaultValue+"'";
    return q(c.name)+" "+c.fieldType+charset+(c.nullable==="NO" ? " NOT NULL" : " NULL")+defaultSql;
  });
  for (const [name,fields] of Object.entries(Object.groupBy(table.indexes,i=>i.name))) {
    if (fields.some(i=>i.kind!=="BTREE" || i.partLength || i.ordering!=="A" || i.visible!=="YES")) throw Error("Unsupported index");
    const kind = name==="PRIMARY" ? "PRIMARY KEY" : (fields[0].nonUnique ? "KEY " : "UNIQUE KEY ")+q(name);
    specs.push(kind+" ("+fields.sort((a,b)=>a.pos-b.pos).map(i=>q(i.field)).join(",")+")");
  }
  for (const fk of table.foreignKeys) {
    if (fk.updateRule!=="NO ACTION" || fk.deleteRule!=="CASCADE") throw Error("Unsupported reference");
    specs.push("CONSTRAINT "+q(fk.name)+" FOREIGN KEY ("+q(fk.field)+") REFERENCES "+q(fk.parent)+" ("+q(fk.parentField)+") ON DELETE CASCADE");
  }
  return "CREATE TABLE "+q(table.tn)+" ("+specs.join(",")+") ENGINE=InnoDB ROW_FORMAT=DYNAMIC COLLATE="+q(table.collationName)+";";
}

export function importSql(tables) {
  const value = v => v===null ? "NULL" : typeof v==="string" ? "CONVERT(X'"+Buffer.from(v).toString("hex")+"' USING utf8mb4)" : String(v);
  const sql = [];
  for (const t of dependencyOrder(tables)) {
    sql.push(tableDDL(t));
    for (const row of t.records) sql.push("INSERT INTO "+identifier(t.tn)+" VALUES ("+row.values.map(value).join(",")+");");
  }
  return sql.join("\n");
}

export function readbackSql(tables) {
  return tables.map(t=>"SELECT SHA2(JSON_ARRAY("+t.columns.map(c=>identifier(c.name)).join(",")+"),256) FROM "+identifier(t.tn)+
    " ORDER BY "+identifier(t.indexes.find(i=>i.name==="PRIMARY").field)+";").join("\n");
}

export function verifyReadback(tables,output) {
  const actual = output.trim().split(/\r?\n/);
  const expected = tables.flatMap(t=>t.records.map(r=>r.h));
  if (actual.length!==expected.length || expected.some((h,i)=>actual[i]!==h)) throw Error("Restored row differs");
}
