"use strict";
// Independent client model. Derive availability from the holders of each
// slot, never from a service response or a simulated database counter.
const {assert,run,hash,fs,path}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {isDeepStrictEqual:equal}=require("node:util");
function seats(state){
  const free={A:1,B:1};
  for(const {slot,status} of state.bookings.values()){
    if(status==="confirmed"){
      assert.equal(free[slot],1,"Model booked the same slot twice");
      free[slot]=0;
    }
  }
  return free;
}
const reject=error=>[error==="not-found"?404:409,{error}];
function apply(state,request){
  const {key,action,id}=request, known=state.receipts.get(key);
  if(known)return equal(known.input,request)?[200,{replayed:true,record:known.record}]:reject("key-conflict");
  const prior=state.bookings.get(id),previous=prior?.slot??null,slot=request.slot??previous;
  if(action==="book"&&prior)return reject("already-booked");
  if(action!=="book"&&!prior)return reject("not-found");
  if(prior?.status==="cancelled")return reject("already-cancelled");
  if(action==="reschedule"&&slot===previous)return reject("unchanged");
  if(action==="cancel"&&request.minutes<(request.member?720:1440))return reject("fee-required");
  const before=seats(state);
  if(action!=="cancel"&&!before[slot])return reject("full");
  const status=action==="cancel"?"cancelled":"confirmed";
  state.bookings.set(id,{slot,status,revision:1+(prior?.revision||0)});
  const record={key,action,id,slot,status,previous,before,after:seats(state)};
  state.receipts.set(key,{input:request,record});
  return [200,{replayed:false,record}];
}
function proposals(){
  // A fixed seed selects operations. Actual winners depend on scheduling.
  let seed=30,serial=0;
  const random=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return (seed>>>8)%n};
  const choose=xs=>xs[random(xs.length)];
  function next(state){
    const all=[...state.bookings.keys()],live=all.filter(id=>state.bookings.get(id).status==="confirmed");
    const i=serial++,action=random(10),key="K"+i;
    if(state.receipts.size&&action<2){
      const {input}=choose([...state.receipts.values()]);
      if(action===0)return Object.fromEntries(Object.entries(input).reverse());
      return {...input,id:"other-"+i};
    }
    let id=live.length&&random(5)>0?choose(live):choose(all);
    if(!live.length||action===2||action===3){
      const repeat=action===3&&id&&random(4)===0;
      return {action:"book",slot:choose(["A","B"]),id:repeat?id:"order-"+i,key};
    }
    if(random(10)===0)id="missing-"+i;
    if(action<=6)return {action:"reschedule",id,slot:choose(["A","B"]),key};
    return {action:"cancel",id,key,minutes:choose([719,720,1439,1440,1441]),member:!!random(2)};
  }
  return state=>{
    const a=next(state);
    return [a,random(6)===0?{...a}:next(state)];
  };
}
async function raceOrder(service,older,reader,cwd){
  fs.mkdirSync(cwd);
  const db=path.join(cwd,"appointments.db"),pair=proposals();
  let state={bookings:new Map(),receipts:new Map()};
  for(let block=0;block<4;block++){
    await serve(service,cwd,128,async left=>serve(service,cwd,128,async right=>{
      for(let i=0;i<64;i++){
        const [a,b]=pair(state);
        const responses=await Promise.all([left("/appointments",a),right("/appointments",b)]);
        const ab=structuredClone(state),ba=structuredClone(state);
        const first=[apply(ab,a),apply(ab,b)];
        const replyB=apply(ba,b),second=[apply(ba,a),replyB];
        const direct=equal(first,responses),reverse=equal(second,responses);
        assert(direct||reverse,"No serial order fits "+JSON.stringify({block,i,a,b,responses,first,second}));
        if(direct&&reverse)assert.deepEqual(ab,ba);
        state=direct?ab:ba;
        const expected=[200,seats(state)];
        assert.deepEqual(await Promise.all([left("/slots"),right("/slots")]),[expected,expected]);
      }
    }));
    const snapshot=JSON.parse(run(reader,[],0,{cwd})),count=state.receipts.size;
    const bookings=[...state.bookings.keys()].sort().map(id=>{
      const {slot,status,revision}=state.bookings.get(id);
      return [id,slot,status,revision];
    });
    assert.deepEqual(snapshot,{version:2,seats:seats(state),receipts:count,events:count,bookings});
    const digest=hash(fs.readFileSync(db));
    await serve(older,cwd,bookings.length,async req=>{
      for(const [id,slot,status] of bookings)
        assert.deepEqual(await req("/appointments/"+id),[200,{slot,status}]);
    });
    assert.equal(hash(fs.readFileSync(db)),digest);
  }
  console.log("Mixed reservations passed: 256 pairs, 512 seat reads and 4 durable state checks against a serial model.");
}
module.exports={raceOrder};
