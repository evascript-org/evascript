"use strict";
// node tests/aot/x64-expr.cjs path/to/eva.exe
// Compare raw, unboxed results from a real Windows host with BigInt. Never
// route these values through the language's boxed number representation.
const {area,assert,run,compiler}=require("./workspace.cjs");
const {src,write,clean,file}=area("x64-expr");
const cases=[];
const signed=(n,v)=>BigInt.asIntN(n,BigInt(v));
const sample=(expr,value)=>cases.push({expr,value:signed(64,value)});
const pair=(op,a,b)=>`(${op} ${a} ${b})`;
const values=[
  ["-2147483648",-2147483648n],["-129",-129n],["-128",-128n],["-1",-1n],
  ["0",0n],["1",1n],["127",127n],["128",128n],["65537",65537n],
  ["2147483647",2147483647n],["wide",-(1n<<63n)],["high",(1n<<62n)+19n]
];
for(const [a,x] of values){
  for(const b of [1,2,4,8,16,64,128,256,65536,1048576,3,80,-9]){
    sample(pair("quot",a,b),x/BigInt(b));
    sample(pair("%",a,b),x%BigInt(b));
  }
  for(const b of [-1,0,1,8,31,32,63]){
    sample(pair("shl",a,b),signed(32,x<<BigInt(b&31)));
    sample(pair("shr",a,b),BigInt.asUintN(32,x)>>BigInt(b&31));
  }
  for(const [b,y] of values){
    for(const [op,v] of [["+",x+y],["-",x-y],["*",x*y],["band",signed(32,x&y)],
                         ["bor",signed(32,x|y)],["bxor",signed(32,x^y)]]){
      sample(pair(op,a,b),v);
    }
    for(const [op,v] of [["<",x<y],["<=",x<=y],["=",x===y],[">=",x>=y],[">",x>y]]){
      const test=pair(op,a,b);
      sample(test,v);
      sample(`(if ${test} -13 71)`,v?-13:71);
      sample(`(if ${test} (+ high 2) (- high 2))`,(1n<<62n)+(v?21n:17n));
    }
  }
}
for(const d of [-257,-128,-1,0,1,127,128,511]){
  for(const [bits,value] of [[8,-1],[32,-129],[64,(1n<<62n)+19n]]){
    const input=bits===64?"high":String(value);
    sample(`(s${bits} (+ p ${d}) ${input})`,value);
    sample(`(m${bits} (+ ${d} p))`,bits===8?255:value);
  }
}
// Aliasing, call order, free names, short-circuiting, shadowing and tail
// edges. In particular, do not elide an unused argument with side effects.
sample("(m8 X-EMBED)",90);
sample("(let [X-OFF 900] (x-free 3))",10);
sample("(let [a 11 b 21] (x-diff b a))",10);
sample("(s32 p 0)",0);
sample("(x-diff (x-bump p) (x-bump p))",-1);
sample("(x-double (x-bump p))",6);
sample("(x-skip (x-bump p) (x-bump p))",4);
sample("(m32 p)",5);
sample("(and 0 (x-bump p))",0);
sample("(or 1 (x-bump p))",1);
sample("(if (m32 p) (m32 p) (x-bump p))",5);
sample("(x-read (do (x-bump p) p) 0)",6);
sample("(s32 (do (x-bump p) p) (x-bump p))",8);
sample("(m32 p)",8);
sample("(x-write p 4 high)",(1n<<62n)+19n);
sample("(x-read p 4)",19);
sample("(x-stride 0 100 7 30000)",30000*3+100-30000*129+7);
sample("(x-swap 2 9 10001)",92);
sample("(x-shadow 4 3)",16);
sample("(x-even 14)",1);
sample("(x-odd 14)",0);
try{
  write("x.eva","Z");
  write("main.eva","(x-host)");
  const make=body=>`
    (embed X-EMBED "./x.eva")
    (def X-OFF 7)
    (fn x-free [n] (+ X-OFF n))
    (fn x-diff [a b] (- a b))
    (fn x-double [a] (+ a a))
    (fn x-skip [a b] a)
    (fn x-read [base off] (m32 (+ base off)))
    (fn x-write [base off v] (s32 (+ base off) v))
    (fn x-bump [p] (s32 p (+ 1 (m32 p))))
    (fn x-stride [i j k n]
      (if n (x-stride (+ 3 i) (- j 129) k (- n 1)) (+ i (+ j k))))
    (fn x-swap [a b n] (if n (x-swap b a (- n 1)) (+ (* a 10) b)))
    (fn x-shadow [a n] (if n (let [a (+ a 3)] (x-shadow (+ a 1) (- n 1))) a))
    (fn x-even [n] (if n (x-odd (- n 1)) 1))
    (fn x-odd [n] (if n (x-even (- n 1)) 0))
    (fn x-entry [args]
      (let [buf (rt-alloc ${cases.length*8}) p (+ (rt-alloc 1024) 384)
            wide (* -2147483648 (* 65536 65536)) high (+ (* 1073741824 (* 65536 65536)) 19)]
        ${body}
        (stdout buf ${cases.length*8}) 0))
    (expose x-host x-entry 0)`;
  const build=["build","--host",src("host.eva"),src("main.eva"),"-o",file("x.exe")];
  write("host.eva",make(cases.map(({expr},i)=>`(s64 (+ buf ${8*i}) ${expr})`).join("\n")));
  run(compiler,build);
  const data=run(file("x.exe"),[],0,{encoding:null});
  assert.equal(data.length,cases.length*8);
  cases.forEach(({expr,value},i)=>assert.equal(data.readBigInt64LE(8*i),value,expr));
  for(const [expr,diagnostic] of [
    ["(m32 (+ p))",/Wrong number/],["(x-read p)",/Wrong number/],
    ["(if (< 1) 7 3)",/Wrong number/],["(x-skip 1 missing-value)",/Unknown value/],
    ["(x-skip 1 12x)",/Invalid integer/]
  ]){
    write("host.eva",make(expr));
    assert.match(run(compiler,build,1),diagnostic);
  }
  // The linker replaces TT-TARGETS after parsing. Folding the initial
  // zero loses captured sources on indirect calls, even for equal inputs.
  assert.match(run(compiler,["run","tests/aot/trace.eva"]),/Trace passed/);
  console.log(`x64 systems: ${cases.length} values, 5 rejection checks and linked trace passed`);
}finally{clean()}
