'use strict';
// The solver and verifier are separate EvaScript programs. Never execute a
// decision just because a producer tagged it "ok". Both operate on local data.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {checkPlan}=require('./takeover.cjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const policy=file=>path.join(__dirname,'policy',file);
function checkedPolicy(eva,work,specPin) {
  const spec=policy('tests/takeover.json');
  const source=hash(fs.readFileSync(spec));
  if(specPin!==undefined) assert.equal(source,specPin,'unexpected specification');
  const raw=eva(['run','--tools',policy('main.eva'),'--',spec]);
  const candidate=JSON.parse(raw);
  assert.equal(candidate.status,'ok','no executable policy: '+candidate.status);
  assert.equal(candidate.specSha256,source,'solver used different input');
  const file=path.join(work,'takeover-evidence.json');
  fs.writeFileSync(file,raw,{flag:'wx',mode:0o600});
  let proof;
  try {
    const args=['run','--tools',policy('verify.eva'),'--',spec,file];
    if(specPin!==undefined) args.push('--pin',specPin);
    proof=JSON.parse(eva(args));
  } finally {
    fs.unlinkSync(file);
  }
  assert.equal(proof.schema,'evascript.policy-verification/v1');
  assert.equal(proof.verified,true,'verification refused: '+proof.code);
  assert.equal(proof.checks.hardConstraints,true);
  assert.equal(proof.checks.uniqueLocalBest,true);
  assert.equal(proof.checks.coverage,true);
  assert.equal(proof.specSha256,source);
  assert.equal(proof.resultSha256,hash(raw),'verifier audited different output');
  if(specPin!==undefined) assert.equal(proof.specPinned,true);
  return {result:candidate,proof,steps:checkPlan(candidate),source};
}
module.exports={checkedPolicy};
