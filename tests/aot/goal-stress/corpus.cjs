"use strict";
// Generate contracts, never implementations. The JS functions paired with
// each expression read named coordinates, independent of declaration order.
// A case depends only on (seed, index) so replay needs no generated files.
const fault=Symbol("out of range");
function checked(n) {
  return n < -536870912n||n>536870911n ? fault : Number(n);
}
function model(seed,index) {
  let u=(seed^Math.imul(index+1,0x9e3779b9))>>>0;
  function pick(lo,hi) {
    u=(Math.imul(u,1664525)+1013904223)>>>0;
    return lo+Math.floor((hi-lo+1)*u/4294967296);
  }
  function shuffle(xs) {
    for(let i=xs.length-1;i>0;i--) {
      const j=pick(0,i);
      [xs[i],xs[j]]=[xs[j],xs[i]];
    }
    return xs;
  }
  // The default 4096 cases traverse a permutation of the signed window.
  const lo=((Math.imul(index,1217)+seed)&4095)-2048;
  const n=pick(2,5),hi=lo+n,k=pick(lo+1,hi-1),scale=pick(1,4);
  const sign=pick(0,1)?1:-1, bias=pick(-7,7),span=pick(1,4),at=pick(-4,4);
  const edge=sign>0?536870911:-536870912;
  const plus=String(edge)+(sign>0?" + ":" - ");
  const shifted=v=>checked(BigInt(edge)+BigInt(sign)*BigInt(v));
  const ins=[["a",lo,hi]],outs=[["x",-span,span]],pre=[],rules=[],scores=[];
  const m={index,ins,outs,pre,rules,scores,limit:1000000,budget:50000};
  const assume=(id,text,fn)=>pre.push([id,text,fn]);
  const requireRule=(id,text,fn)=>rules.push([id,text,fn]);
  const objective=(dir,text,fn)=>scores.push([dir,text,fn]);
  const xRange=(a,b)=>{outs[0]=["x",a,b];};
  const two=()=>ins.push(["b",-1,1]);
  switch(index%20) {
    case 0: {
      m.family="affine";
      const t=scale*sign,v=a=>t*(a-k)+bias;
      xRange(Math.min(v(lo),v(hi))-1,Math.max(v(lo),v(hi))+1);
      requireRule("line","x = "+t+" * (a - "+k+") + "+bias,({a,x})=>x===v(a));
      break;
    }
    case 1: {
      m.family="clip";
      xRange(lo,hi);
      assume("gate","a != "+lo+" || a = "+hi,({a})=>a!==lo);
      requireRule("edge","x = "+(sign>0?"min":"max")+"(a, "+k+")",
        ({a,x})=>x===(sign>0?Math.min(a,k):Math.max(a,k)));
      break;
    }
    case 2: {
      m.family="priority";
      // Opposite priorities for two coordinates competing for the same units.
      xRange(0,n);outs.push(["y",0,n]);
      requireRule("ceiling","x + y <= a - "+lo,({x,y,a})=>x+y<=a-lo);
      objective(1,"x + y",({x,y})=>x+y);
      objective(1,"x",({x})=>x);
      objective(1,"y",({y})=>y);
      m.reversePrior=true;
      break;
    }
    case 3:
      m.family="tie";
      outs.push(["y",-1,1]);
      objective(sign,"x",({x})=>x);
      objective(1,"if(a = "+k+", 0, y)",({a,y})=>a===k?0:y);
      break;
    case 4:
      m.family="partition";
      requireRule("low","x >= 0",({x})=>x>=0);
      requireRule("cap","a != "+k+" or x < 0",({a,x})=>a!==k||x<0);
      requireRule("high","x <= "+span,({x})=>x<=span);
      if(sign>0) objective(sign,"x",({x})=>x);
      break;
    case 5:
      m.family="preOverflow";
      assume("overflow","if(a < "+k+", 0, "+plus+"(a - "+lo+")) = 0",
        ({a})=>a<k?true:shifted(a-lo));
      objective(sign,"x",({x})=>x);
      break;
    case 6:
      m.family="constraintOverflow";
      requireRule("cliff","if(a >= "+k+", "+plus+"x, x) = 0",({a,x})=>{
        const v=a>=k?shifted(x):x;
        return v===fault?fault:v===0;
      });
      break;
    case 7:
      m.family="losingOverflow";
      objective(-1,"x",({x})=>x);
      objective(1,"if(a > "+k+", 23171 * (23170 + x), x)",({a,x})=>
        a>k?checked(23171n*BigInt(23170+x)):x);
      break;
    case 8:
      m.family="searchBudget";
      xRange(lo,hi);outs.push(["y",0,n]);
      requireRule("copy","x = a",({a,x})=>x===a);
      requireRule("distance","y = x - "+lo,({x,y})=>y===x-lo);
      m.budget=pick(0,1);
      break;
    case 9:
      m.family="proofLimit";
      xRange(lo,hi);
      assume("except","a != "+k,({a})=>a!==k);
      requireRule("equal","x = a",({x,a})=>x===a);
      m.limit=[n*(n+1)-1,n,n*(n+1)][pick(0,2)];
      break;
    case 10:
      m.family="lazy";
      xRange(lo,hi);
      assume("safe","a <= "+hi+" or 536870911 + 1 = 0",({a})=>a<=hi);
      requireRule("copy","not (x != if(a >= "+lo+", a, 50000 * 50000))",({x,a})=>x===a);
      objective(sign,"if(x = a, x, -536870912 - 1)",({x})=>x);
      break;
    case 11:
      m.family="roundDown";
      xRange(-n,n);
      requireRule("ratio",scale+" * x <= a - "+k,({a,x})=>scale*x<=a-k);
      objective(1,"x",({x})=>x);
      break;
    case 12:
      m.family="guardChange";
      assume("different","a != "+k,({a})=>a!==k);
      objective(1,"x",({x})=>x);
      m.sameValues=true;
      break;
    case 13:
      m.family="empty";
      assume("empty","a > "+hi,({a})=>a>hi);
      requireRule("answer","x = "+bias,({x})=>x===bias);
      break;
    case 14: {
      m.family="wide";
      const width=pick(3,8),height=pick(3,8);
      for(let i=1;i<width;i++) ins.push(["b"+i,i-2,i===1?0:i-2]);
      xRange(0,n);
      requireRule("base","x = a - "+lo,({x,a})=>x===a-lo);
      for(let i=1;i<height;i++) {
        const y="y"+i;
        outs.push([y,i-2,i===1?0:i-2]);
        requireRule("r"+i,y+" = "+(i===1?"b1":i-2),p=>p[y]===(i===1?p.b1:i-2));
      }
      break;
    }
    case 15:
      // A partition can exist even when one arithmetic leaf is beyond
      // the learner's local frontier. Record each such missed solution.
      m.family="zone";m.bounded=true;
      two();xRange(at-1,at+1);
      requireRule("branch","x = if(a <= "+k+", b + "+at+", "+at+" - b)",
        ({a,b,x})=>x===(a<=k?b+at:at-b));
      break;
    case 16:
      m.family="signed";
      two();xRange(-2,2);
      assume("mixed","not (a = "+k+" and b = 1) && (b = 0 || a != "+hi+")",
        ({a,b})=>!(a===k&&b===1)&&(b===0||a!==hi));
      objective(-1,"(x - b - "+sign+") * (x - b - "+sign+")",({x,b})=>(x-b-sign)**2);
      break;
    case 17: {
      m.family="precedence";
      xRange(-n,n);
      const off=pick(1,5);
      for(let i=1;i<8;i++) objective(i%2?1:-1,i+" * a - "+off,({a})=>i*a-off);
      objective(-1,"(x - a + "+k+") * (x - a + "+k+")",({x,a})=>(x-a+k)**2);
      break;
    }
    case 18:
      m.family="mixed";
      two();outs.push(["y",0,2]);m.bounded=true;m.budget=pick(200,1200);
      requireRule("join","x + y <= max(0, a - "+k+" + b)",({a,b,x,y})=>x+y<=Math.max(0,a-k+b));
      objective(1,scale+" * x + "+bias+" * y",({x,y})=>scale*x+bias*y);
      objective(sign,"y",({y})=>y);
      objective(-1,"x",({x})=>x);
      break;
    case 19:
      m.family="nonlinear";
      two();m.bounded=true;m.budget=pick(15,500);
      requireRule("target","x = min("+span+", max("+(-span)+", (a - "+k+") * b + "+at+"))",
        ({a,b,x})=>x===Math.min(span,Math.max(-span,(a-k)*b+at)));
      break;
  }
  shuffle(ins);shuffle(outs);
  const declarations=ins.map(([id,l,h])=>"input "+id+" "+l+".."+h)
    .concat(outs.map(([id,l,h])=>"output "+id+" "+l+".."+h));
  const clause=(word,rows)=>rows.map(([label,text])=>word+" "+label+": "+text);
  const aims=rows=>rows.map(([dir,text])=>(dir===1?"maximize ":"minimize ")+text);
  const statements=[...clause("assume",pre),...clause("require",rules),...aims(scores)];
  m.body=statements.join("\n");
  const lines=[...declarations,...statements,"budget "+m.budget,"limit "+m.limit];
  if(pick(0,1)) lines.push(...lines.splice(0,declarations.length));
  m.text=lines.join("\n")+"\n";
  // Prior versions are real contracts. Reorder priorities or remove
  // constraints, solve, then check the resulting program under the change.
  m.before={...m,pre:[],rules:[],scores:[],limit:1000000,budget:50000};
  if(m.reversePrior) {
    m.before.rules=rules;
    m.before.scores=[scores[0],scores[2],scores[1]];
  } else {
    m.before.scores=outs.map(([id])=>[m.sameValues?1:pick(0,1)?1:-1,id,p=>p[id]]);
  }
  m.before.text=[...declarations,...clause("require",m.before.rules),...aims(m.before.scores)].join("\n")+"\n";
  return m;
}
module.exports={model,fault};
