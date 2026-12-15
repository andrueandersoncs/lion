// A finite, pure experiment. Inputs are supplied as JSON. This is independent of Lion's evaluator.
export function evaluate(program,inputs={},limit=400){
 const fail=message=>{throw Error(message)}
 let fuel=250000
 const spend=()=>{if(--fuel<0)fail("Work allowance exhausted. No conclusion.")}
 const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x)
 const vector=x=>Array.isArray(x)?x:fail("Expected a list")
 const bool=x=>typeof x==="boolean"?x:fail("Expected a Boolean")
 const num=x=>Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER?x:fail("Expected a bounded finite number")
 const obj=x=>record(x)&&!behaviors.has(x)?x:fail("Expected a record")
 const field=(x,k)=>Object.hasOwn(obj(x),k)?x[k]:fail("Missing field "+k)
 const behaviors=new WeakMap()
 const norm=x=>{
   spend()
   if(Array.isArray(x))return x.map(norm)
   if(record(x))return Object.fromEntries(Object.keys(obj(x)).sort().map(k=>[k,norm(x[k])]))
   return x===null||typeof x==="string"||typeof x==="boolean"?x:num(x)
 }
 const key=x=>JSON.stringify(norm(x)),equal=(a,b)=>key(a)===key(b)
 const cmp=(a,b)=>a<b?-1:a>b?1:0
 const unique=xs=>[...new Map(xs.map(x=>[key(x),x])).entries()].sort((a,b)=>cmp(a[0],b[0])).map(t=>t[1])
 const call=(f,...args)=>typeof f==="function"?f(...args):fail("Expected a function")
 const machine=q=>behaviors.get(q)??fail("Expected an observation extended by follow")
 const open=n=>({verdict:"open",checked:n})
 // Ordinary functions see one value. Follow additionally observes all enabled labels and continuations.
 function compare(q,a,b){
   if(!behaviors.has(q)){
     const left=call(q,a),right=call(q,b)
     return equal(left,right)?{verdict:"same",value:left}:{verdict:"different",left,right}
   }
   const {read,next}=machine(q),queue=[[a,b,[]]],seen=new Set()
   for(const [x,y,path] of queue){
     const id=key([x,y])
     if(seen.has(id))continue
     if(seen.size>=limit)return open(seen.size)
     seen.add(id)
     const left=call(read,x),right=call(read,y)
     if(!equal(left,right))return {verdict:"different",path,left,right}
     const l=obj(call(next,x)),r=obj(call(next,y))
     const lx=Object.keys(l).sort(),rx=Object.keys(r).sort()
     if(!equal(lx,rx))return {verdict:"different",path,enabledLeft:lx,enabledRight:rx}
     for(const label of lx)queue.push([l[label],r[label],[...path,label]])
   }
   return {verdict:"same",checked:seen.size}
 }
 function classes(q,xs){
   const groups=[]
   outer:for(const x of vector(xs)){
     for(const g of groups){
       const c=compare(q,g[0],x)
       if(c.verdict==="open")return c
       if(c.verdict==="same"){g.push(x);continue outer}
     }
     groups.push([x])
   }
   return groups
 }
 function determines(q,r,xs){
   vector(xs)
   let checked=0,unfinished=false
   for(let i=0;i<xs.length;i++)for(let j=i+1;j<xs.length;j++){
     const a=compare(q,xs[i],xs[j])
     checked++
     if(a.verdict==="open"){unfinished=true;continue}
     if(a.verdict==="different")continue
     const b=compare(r,xs[i],xs[j])
     if(b.verdict==="different")return {verdict:"no",indices:[i,j],shared:a,difference:b}
     if(b.verdict==="open")unfinished=true
   }
   return unfinished?open(checked):{verdict:"yes",checked}
 }
 // One-way simulation of a visible transition predicate. Invisible transitions must be allowed explicitly.
 function refines(q,init,expected,allowed){
   const {read,next}=machine(q),seen=new Set(),queue=[[init,[]]]
   let transitions=0,stutters=0
   const initial=call(read,init)
   if(!equal(initial,expected))return {verdict:"no",path:[],initial,expected}
   for(const [s,path] of queue){
     const k=key(s)
     if(seen.has(k))continue
     if(seen.size>=limit)return open(seen.size)
     seen.add(k)
     const from=call(read,s)
     for(const [name,t] of Object.entries(obj(call(next,s)))){
       const to=call(read,t),trace=[...path,name]
       if(!bool(call(allowed,from,to)))return {verdict:"no",path:trace,from,to}
       transitions++
       if(equal(from,to))stutters++
       queue.push([t,trace])
     }
   }
   return {verdict:"yes",states:seen.size,transitions,stutters}
 }
 function reach(root,successors){
   const reached=new Map(),queue=[...vector(call(successors,root))]
   for(const n of queue){
     const k=key(n)
     if(reached.has(k))continue
     if(reached.size>=limit)fail("Reachability incomplete. No conclusion.")
     reached.set(k,n)
     queue.push(...vector(call(successors,n)))
   }
   return unique([...reached.values()])
 }
 const ops={
  "=":equal,"+":(a,b)=>num(num(a)+num(b)),"-":(a,b)=>num(num(a)-num(b)),
  "/":(a,b)=>num(num(a)/num(b)),"<":(a,b)=>num(a)<num(b),floor:a=>Math.floor(num(a)),
  get:field, list:(...args)=>args,concat:(a,b)=>[...vector(a),...vector(b)],
  distinct:xs=>unique(vector(xs)),count:xs=>vector(xs).length,
  sort:(xs,k)=>[...vector(xs)].sort((a,b)=>cmp(field(a,k),field(b,k))),
  sum:(xs,k)=>vector(xs).reduce((a,b)=>num(a+num(field(b,k))),0),
  group:(xs,k)=>{
   const groups=new Map()
   for(const row of vector(xs)){
    const v=field(row,k),id=key(v)
    if(!groups.has(id))groups.set(id,{key:v,items:[]})
    groups.get(id).items.push(row)
   }
   return [...groups.values()]
  },
  reach,compare,classes,determines,refines,
  follow:(read,next)=>{
    if(typeof read!=="function"||typeof next!=="function")fail("follow needs two functions")
    const token=Object.freeze({})
    behaviors.set(token,{read,next})
    return token
  }
 }
 function ev(x,env){
   spend()
   if(typeof x==="string"&&x.startsWith("$")){
     const [n,...path]=x.slice(1).split(".")
     if(!env.has(n))fail("Unbound name "+n)
     return path.reduce(field,env.get(n))
   }
   if(record(x))return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,ev(v,env)]))
   if(!Array.isArray(x))return x
   const [op,...args]=x,at=i=>ev(args[i],env)
   if(typeof op!=="string")fail("Use an operator or a named function at the head of a list")
   if(op==="quote"){if(args.length!==1)fail("quote takes one datum");return args[0]}
   if(op==="fn"){
     const names=vector(args[0])
     if(args.length!==2||names.length!==new Set(names).size)fail("Invalid fn")
     return (...values)=>{
       if(names.length!==values.length)fail("Wrong number of arguments")
       return ev(args[1],new Map([...env,...names.map((n,i)=>[n,values[i]])]))
     }
   }
   if(op==="let"){
     let local=env
     for(const [name,body] of args.slice(0,-1))local=new Map([...local,[name,ev(body,local)]])
     return ev(args.at(-1),local)
   }
   if(op==="for"){
     const out=[]
     function visit(i,local){
       spend()
       if(i===args.length-1){out.push(ev(args[i],local));return}
       const [n,f]=vector(args[i]),v=ev(f,local)
       if(n==="where"){if(bool(v))visit(i+1,local);return}
       for(const item of vector(v))visit(i+1,new Map([...local,[n,item]]))
     }
     visit(0,env)
     return out
   }
   if(op==="and")return args.every(x=>bool(ev(x,env)))
   if(op==="or")return args.some(x=>bool(ev(x,env)))
   if(op==="if"){if(args.length!==3)fail("if takes three arguments");return bool(at(0))?at(1):at(2)}
   if(op==="actions"){
     const labels=new Set(),moves=[]
     for(const [name,guard,successor] of args){
      if(typeof name!=="string"||labels.has(name))fail("Expected distinct action labels")
      labels.add(name)
      if(bool(ev(guard,env)))moves.push([name,ev(successor,env)])
     }
     return Object.fromEntries(moves)
   }
   const f=op.startsWith("$")?ev(op,env):Object.hasOwn(ops,op)?ops[op]:fail("Unknown operation "+op)
   if(!op.startsWith("$")&&op!=="list"&&args.length!==f.length)fail(op+" expects "+f.length+" arguments")
   return call(f,...args.map(a=>ev(a,env)))
 }
 if(!Number.isSafeInteger(limit)||limit<1)fail("Use a positive state bound")
 return norm(ev(program,new Map(Object.entries(norm(inputs)))))
}
