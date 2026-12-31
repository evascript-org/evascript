"use strict";
// This judge never supplies a label to the solver or to a generated module.
// Each idle slot could reduce a positive deficit. For a fixed total deficit,
// its two squares are minimized by the smallest absolute imbalance.
const assert = require("node:assert/strict");
const axis = [0,1,2,3,4];
const inputs = axis.flatMap(a=>axis.map(b=>[a,b]));
const outside = [[-1,0],[0,-1],[5,2],[2,5],[0.5,2],[],[3],[2,1,0]];
const equal = (x,y)=>x[0]===y[0] && x[1]===y[1];
const square = ([a,b],[x,y])=>(a-x)**2+(b-y)**2;

function inspect([a,b]) {
  const feasible = [];
  for (const x of axis) for (const y of axis) {
    if (x<=a && y<=b && x+y<=4) feasible.push([x,y]);
  }
  const full = feasible.filter(([x,y])=>x+y===Math.min(4,a+b));
  const gap = ([x,y])=>Math.abs((a-x)-(b-y));
  const minimum = Math.min(...full.map(gap));
  const tied = full.filter(t=>gap(t)===minimum);
  const optimum = [0,1].map(i=>tied.reduce((u,v)=>u[i]>v[i]?u:v));
  // Check the reasoning against every feasible pair, including idle slots.
  for (const [i,choice] of optimum.entries()) {
    for (const alt of feasible) {
      if (equal(alt,choice)) continue;
      const delta = square([a,b],alt)-square([a,b],choice);
      assert(delta>0 || (delta===0 && choice[i]>alt[i]));
    }
  }
  return {input:[a,b],feasible:feasible.length,optimum};
}
const grid = inputs.map(inspect);
const differences = grid.filter(({optimum:[a,b]})=>!equal(a,b));
const feasible = grid.reduce((n,v)=>n+v.feasible,0);
assert.equal(feasible,190);
assert.equal(differences.length,6);
assert.deepEqual(differences[0],{input:[1,4],feasible:9,optimum:[[1,3],[0,4]]});

function answers(priority) {
  assert(priority===0 || priority===1);
  return grid.map(r=>r.optimum[priority]).concat(outside.map(()=>null));
}
function validate(priority,rows) {
  assert.deepEqual(rows,answers(priority),"Decisions differ from the exhaustive objective or accepted an input outside the box");
}
// Rejudge every point that was fed back to the learner. A consistent final
// answer alone would not catch a false or mislabelled counterexample.
function feedback(priority,step,rules=["capacity","first","second"]) {
  const seen=new Set();
  assert(step.searched>=0 && step.searched<=500000);
  assert.equal(step.refinements.length,step.examples);
  for (const item of step.refinements) {
    const {input,expected,actual,kind}=item;
    assert(Array.isArray(input) && input.length===2);
    const row=grid.find(r=>equal(r.input,input));
    assert(row && !seen.has(row));
    assert.deepEqual(expected,row.optimum[priority]);
    if ((step.action==="created" || step.operation==="write") && !seen.size) {
      assert.equal(kind,"seed");
    } else if (actual===null) {
      assert.equal(kind,"output");
    } else {
      assert(Array.isArray(actual) && actual.length===2 && actual.every(n=>axis.includes(n)));
      assert.notDeepEqual(actual,expected);
      const [x,y]=actual;
      const rule=x+y>4?rules[0]:x>input[0]?rules[1]:y>input[1]?rules[2]:null;
      if (rule) assert.deepEqual([kind,item.rule],["constraint",rule]);
      else {
        const score=v=>[square(input,v),v[priority]];
        assert.equal(kind,"objective");
        assert.deepEqual(item.actualScores,score(actual));
        assert.deepEqual(item.expectedScores,score(expected));
        assert.equal(item.priority,square(input,expected)===square(input,actual)?2:1);
      }
    }
    seen.add(row);
  }
}
function summary() {
  return {inputs:inputs.length,outputs:axis.length**2,pairs:inputs.length*axis.length**2,
    feasible,invalidInputs:outside.length,prioritiesDiffer:differences.map(x=>x.input)};
}

if (require.main===module) {
  // Negative controls for the judge itself. No candidate is compiled here.
  for (const p of [0,1]) {
    assert.throws(()=>validate(p,answers(1-p)),assert.AssertionError);
    const broken=answers(p);
    broken[0]=[1,0];
    assert.throws(()=>validate(p,broken),assert.AssertionError);
    const unguarded=answers(p);
    unguarded[inputs.length]=[0,0];
    assert.throws(()=>validate(p,unguarded),assert.AssertionError);
  }
  console.log(JSON.stringify(summary()));
}
module.exports={inputs,outside,differences,summary,validate,feedback};
