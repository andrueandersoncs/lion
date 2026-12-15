import {readFileSync,writeFileSync} from "node:fs"
const o=[]
const observe=(source,question,value,quote)=>o.push({id:"o"+(1+o.length),source,question,value,quote})
observe("map",{inventory:"matches reflexion"},true,'"ok":true,"anchors":40,"edges":27,"issues":0')
observe("map",{inventory:"manifest edges outside model"},true,'["@lionlang/metrics -> @lionlang/cli","dependencies"]')
observe("map",{project:"project_link and register_link both populated"},true,'Links 26948 3828')
observe("map",{proofs:"multiple gap relations"},true,'Receipt files and gap relations 22 21')
const probes={
  causes:['same why different costs','"sameWhy":35,"costDiff":28,"editsDiff":35'],
  observations:['stable row lost proof','"calls":0,"oldReplay":false,"fresh":true'],
  partial:['binding affects proof',['"viaName":{"proof":{"kind":"trivial","value":true},"proved":true}', '"verdict":"incomplete"', '"viaName":false,"inline":false']],
  semantics:['spelling affects closure',['"blocked":["high","ok"]','"blocked":["item/high"]','"assumptions":[["item/high","a"]]', '"proved":false,"replay":false']],
  surfaces:['observation repeated',['"observations":2','"absent":["r",2]']],
  history:['time axes differ',['"asOf1":["A"],"checkout1":[],"latest":["B"]','"asOf1":["B"],"checkout1":[],"latest":["B"]']],
  archive:['checkpoint differences','"itemsAdded":218,"itemsRemoved":1,"itemsChanged":68,"linksAdded":4144,"linksRemoved":18'],
  restore:['equality depends on view',['"sameProjectViews":true,"sameBaseFacts":false','"itemsOk":true,"linksOk":true,"baseOk":true,"originalLog":9,"restoredLog":0']],
  projection:['roles restored','"roles":3828,"rolesOk":true,"txLog":0'],
  generator:['dispatch disagreement','"k:toString":6,"k:valueOf":6,"k:constructor":6,"k:hasOwnProperty":6,"k:toLocaleString":6'],
  refs:['selector mismatch',['database ?tx=1 [["A","current"]]','store ?tx=1 []']],
  contracts:['impact mismatch',['"summary":["A"]','"fact":["impacted_service","B","message","consumer_removed"']],
  grammar:['grammar mismatch',['"mode":"query","add_read_yes_bad":[false,true,false,true]','MalformedFormError']],
  coverage:['checked source inventory',['packages 13 indexed files 1986','Non-test under src 561']],
  links:['projection collision',['"from":"S15","to":"K04","role":"references"','"from":"S15","to":"K04","role":"traces_to"']],
  plans:['optimal vs incomplete',['"status":"optimal","cost":2,"visited":5','"status":"incomplete","cost":2,"visited":4']],
  arch:['workflow stale','Unrecognized flag: --reflexion'],
  integrity:['inventory scope','Coverage does not imply correctness.']
}
for(const [k,[topic,quote]] of Object.entries(probes))observe(k,{witness:topic},true,quote)
observe("surfaces",{witness:"MCP double encoding"},true,'"decoded":"Object","decodedPartial":"Exact"')
observe("semantics",{witness:"lambda contract changes scope"},true,['"tail":"local","strict":"local"','"typed":true,"tail":"local","error":"UndefinedYetError'])
observe("semantics",{witness:"varargs refused"},true,['"params":"args","strict":[1,2]','malformed: lambda'])
observe("observations",{witness:"membership ignores duplicates"},true,'{"find":[1,1],"changes":0}')
observe("surfaces",{witness:"quoted text flagged"},true,'{"program":["quote","typesafe/models"],"usesTypeSafeBindings":true}')
for (const x of o) for(const q of [x.quote].flat())if(!readFileSync(import.meta.dir+"/seen/"+x.source+".txt","utf8").includes(q))throw Error(q)
writeFileSync(import.meta.dir+"/notes/02.json",JSON.stringify({observations:o},null,2))
