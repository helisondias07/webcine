import assert from "node:assert/strict";
import test from "node:test";
import { LocalCopies } from "../../server/localCopies.ts";

const a="a".repeat(64);
const b="b".repeat(64);
test("local files verify equality without sending a token back",()=>{
  const copies=new LocalCopies();
  assert.deepEqual(copies.join("a",a),{ok:true,time:0,playing:false});
  assert.deepEqual(copies.join("b",b),{ok:false,different:true});
  assert.deepEqual(copies.join("b","movie.mp4"),{ok:false});
  assert.deepEqual(copies.join("b",a),{ok:true,time:0,playing:false});
  copies.exit("a");
  copies.exit("b");
  assert.equal(copies.active,false);
  assert.equal(copies.join("c",b).ok,true);
});
test("local files follow play pause seek reconnect and end of session",()=>{
  let t=0;const copies=new LocalCopies(()=>t);
  copies.join("a",a);copies.play();t+=3200;
  assert.deepEqual(copies.join("b",a),{ok:true,time:3.2,playing:true});
  copies.pause();t+=10000;copies.exit("b");
  assert.deepEqual(copies.join("b",a),{ok:true,time:3.2,playing:false});
  copies.seek(5);copies.play();t+=3000;copies.play();
  assert.deepEqual(copies.join("b",a),{ok:true,time:8,playing:true});
  copies.seek(0);copies.seek(NaN);t+=1500;
  assert.deepEqual(copies.join("b",a),{ok:true,time:1.5,playing:true});
  copies.clear(); assert.deepEqual(copies.join("a",b),{ok:true,time:0,playing:false});
});