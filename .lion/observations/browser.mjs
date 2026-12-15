import {chromium} from "playwright"
import {strict as assert} from "node:assert"
import {pathToFileURL} from "node:url"
const browser=await chromium.launch({headless:true})
const dir=import.meta.dir+"/"
try{
 for(const width of [1420,390]){
  const page=await browser.newPage({viewport:{width,height:950}}),errors=[]
  page.on("pageerror",x=>errors.push(x.message))
  page.setDefaultTimeout(5000)
  await page.goto(pathToFileURL(dir+"lab.html").href)
  if(process.argv.includes("--preview"))await page.screenshot({path:dir+width+".png"})
  let cases=0
  for(const b of await page.locator('#tabs button').all()){
   await b.click()
   for(const v of [2,1,0]){
    await page.selectOption("#scope",{index:v})
    assert((await page.locator("#old").textContent()).length>50)
    if(v===2)JSON.parse(await page.locator("#old").textContent())
   }
   for(const s of await page.locator('#scenarios button').all()){
    await s.click()
    await page.click('#run')
    await page.waitForFunction(()=>document.querySelector("#note").textContent.startsWith("Reproduced"))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    cases++
   }
  }
  await page.click("#edit")
  await page.fill("#editBox",'["compare", ["fn", ["s"], "$s.pending"], "$init", "$queued"]')
  await page.click("#run")
  await page.waitForFunction(()=>document.querySelector("#note").textContent.startsWith("Custom result"))
  assert.deepEqual(JSON.parse(await page.locator("#after").textContent()),{verdict:"different",left:0,right:1})
  await page.fill("#editBox",'["compare",')
  await page.click("#run")
  assert.match(await page.locator("#note").textContent(),/Could not run/)
  await page.click("#reset")
  await page.click("#run")
  await page.waitForFunction(()=>document.querySelector("#note").textContent.startsWith("Reproduced"))
  await page.click("#guide");await page.click("#close")
  assert.equal(cases,10);assert.deepEqual(errors,[])
  console.log(JSON.stringify({width,cases,edited:true,syntaxErrorCaught:true,reset:true,errors}))
  await page.close()
 }
}finally{await browser.close()}
